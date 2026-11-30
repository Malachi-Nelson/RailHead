// A match as the screen sees it. Two kinds share one interface:
//   LocalMatch   practice against the computer; the rules run in this browser
//   OnlineMatch  the server runs the rules; this object relays actions and state
// Both emit 'state' (state, events, extra) and call two hooks the screen provides:
//   hooks.duel(spec)   -> Promise<{ atkLost, defLost }>   play a shootout
//   hooks.offer(info)  -> Promise<boolean>               "defend it yourself?"
import { newGame, act, resolveBattle, other, SIDE_NAME } from '../shared/engine.js';
import { aiAction } from '../shared/ai.js';
import { autoDuel } from '../shared/duelrules.js';
import { makeRng } from '../shared/rng.js';
import { REGIONS } from '../shared/map.js';
import { store, settings } from './platform.js';
import { wait } from './ui.js';

class Emitter {
  constructor() { this._subs = {}; }
  on(evt, fn) { (this._subs[evt] ||= []).push(fn); return () => { this._subs[evt] = this._subs[evt].filter((f) => f !== fn); }; }
  emit(evt, ...args) { for (const fn of this._subs[evt] || []) fn(...args); }
}

// What the shootout screen needs to stage a fight.
export function duelSpec(state, battle, { role, mySide, mode, names, difficulty }) {
  const region = REGIONS[battle.to];
  return {
    mode, role, mySide, difficulty,
    atk: battle.atk, def: battle.def, shield: !!battle.shield,
    reserve: Math.max(0, state.regions[battle.to].t - battle.def),   // defenders who are not in this shootout
    seed: battle.seed, battleId: battle.id,
    place: { id: battle.to, name: region.name, biome: region.biome, fort: region.fort || null },
    from: REGIONS[battle.from].name,
    names,
  };
}

const BOT_NAMES = { R: 'The Company', F: 'The Territory' };

export class LocalMatch extends Emitter {
  constructor({ side = 'R', seed = (Math.random() * 0x7fffffff) | 0, difficulty = settings.difficulty, saved = null } = {}) {
    super();
    this.online = false;
    this.me = saved ? saved.me : side;
    this.foe = other(this.me);
    this.difficulty = saved ? saved.difficulty : difficulty;
    this.state = saved ? saved.state : newGame({ seed, names: { [this.me]: 'You', [other(this.me)]: BOT_NAMES[other(this.me)] } });
    this.rand = makeRng((this.state.rng ^ 0x2545f491) | 0);
    this.hooks = { duel: async () => null, offer: async () => false };
    this.stopped = false; this.aiBusy = false;
  }
  get myTurn() { return !this.state.winner && this.state.active === this.me; }
  get names() { return this.state.names; }
  get deadline() { return null; }

  start() {
    this.emit('state', this.state, [], {});
    if (!this.myTurn) this.runAi();
  }

  async act(action) {
    const res = act(this.state, this.me, action);
    if (!res.ok) return res;
    this.changed(res.events, {});
    if (this.state.battle) await this.fight('atk');
    if (!this.state.winner && this.state.active === this.foe) this.runAi();
    return res;
  }

  async fight(role) {
    const battle = this.state.battle;
    const spec = duelSpec(this.state, battle, {
      role, mySide: this.me, mode: 'ai', difficulty: this.difficulty,
      names: { me: 'You', foe: this.names[this.foe] },
    });
    let inPerson = true, result = null;
    if (role === 'def') inPerson = settings.defend && await this.hooks.offer({ spec, ms: 0 });
    if (inPerson) result = await this.hooks.duel(spec);
    if (!result) { inPerson = false; result = autoDuel(battle, this.rand); }
    if (this.stopped) return;
    const out = resolveBattle(this.state, result);
    this.changed(out.events, { fought: { battle, role, inPerson, atkLost: result.atkLost, defLost: result.defLost, took: out.took } });
  }

  async runAi() {
    if (this.aiBusy) return;
    this.aiBusy = true;
    try {
      while (!this.stopped && !this.state.winner && this.state.active === this.foe) {
        const next = aiAction(this.state);
        await wait(next && next.type === 'attack' ? 900 : next && next.type === 'place' ? 420 : 600);
        if (this.stopped) break;
        let res = next ? act(this.state, this.foe, next) : { ok: false };
        if (!res.ok) res = act(this.state, this.foe, { type: 'endTurn' });   // never let a bad AI move stall the game
        if (!res.ok) break;
        this.changed(res.events, {});
        if (this.state.battle) await this.fight('def');
      }
    } finally { this.aiBusy = false; }
  }

  changed(events, extra) {
    if (this.state.winner) store.del('practice');
    else if (!this.state.battle) store.set('practice', { v: 1, me: this.me, difficulty: this.difficulty, state: this.state });
    this.emit('state', this.state, events, extra);
  }

  resign() { const res = act(this.state, this.me, { type: 'resign' }); if (res.ok) this.changed(res.events, {}); }
  leave() { this.stopped = true; }

  static saved() {
    const s = store.get('practice');
    return s && s.v === 1 && s.state && !s.state.winner && !s.state.battle ? s : null;
  }
}

// The server is the referee; this object mirrors what it says.
export class OnlineMatch extends Emitter {
  constructor(net, matchId) {
    super();
    this.online = true;
    this.net = net; this.id = matchId;
    this.state = null; this.me = null; this.foe = null; this.info = null;
    this.hooks = { duel: async () => null, offer: async () => false };
    this.stopped = false; this.duelBusy = false;
    this.off = [
      net.on('match', (m, events, extra) => { if (m.id === this.id) this.accept(m, events || [], extra || {}); }),
      net.on('duel_offer', (msg) => { if (msg.match === this.id) this.onOffer(msg); }),
      net.on('duel_start', (msg) => { if (msg.match === this.id) this.onDuel(msg); }),
      net.on('open', () => { if (!this.stopped) net.send({ t: 'open', match: this.id }); }),
    ];
  }
  get myTurn() { return !!this.state && !this.state.winner && this.info.status === 'active' && this.state.active === this.me; }
  get names() { return this.state ? this.state.names : { R: '', F: '' }; }
  get deadline() { return this.info ? this.info.deadline : null; }

  start() { this.net.send({ t: 'open', match: this.id }); }

  accept(m, events, extra) {
    this.info = m; this.state = m.state; this.me = m.me; this.foe = other(m.me);
    this.emit('state', this.state, events, extra);
  }

  async act(action) {
    const res = await this.net.request({ t: 'act', match: this.id, action });
    return res || { ok: false, error: 'No answer from the server.' };
  }

  async onOffer(msg) {
    const spec = duelSpec(this.state, msg.battle, { role: 'def', mySide: this.me, mode: 'pvp', names: { me: 'You', foe: this.names[this.foe] } });
    const yes = settings.defend && await this.hooks.offer({ spec, ms: msg.ms });
    this.net.send({ t: 'duel_answer', match: this.id, battle: msg.battle.id, accept: !!yes });
  }

  async onDuel(msg) {
    if (this.duelBusy) return;
    this.duelBusy = true;
    try {
      const spec = duelSpec(this.state, msg.battle, {
        role: msg.role, mySide: this.me, mode: msg.mode, difficulty: 'normal',
        names: { me: 'You', foe: this.names[this.foe] },
      });
      spec.net = this.net; spec.matchId = this.id;
      const result = await this.hooks.duel(spec);
      // Against AI gunmen this browser kept the score and reports it; in a live duel the server already knows.
      if ((!result || result.mode === 'ai') && !this.stopped) this.net.send({ t: 'duel_result', match: this.id, battle: msg.battle.id, result: result || null });
    } finally { this.duelBusy = false; }
  }

  resign() { this.net.send({ t: 'act', match: this.id, action: { type: 'resign' } }); }
  leave() { this.stopped = true; this.net.send({ t: 'close', match: this.id }); this.off.forEach((f) => f()); }
}

export { SIDE_NAME };
