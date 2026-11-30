// The game server's brain: who is signed in, matchmaking, running each match by the shared rules,
// staging shootouts, turn clocks and bot opponents. It knows nothing about sockets or HTTP;
// index.js feeds it messages and gives each connection a send() function, so tests can drive it directly.
import { newGame, act, resolveBattle, other, SIDE_NAME } from '../webapp/shared/engine.js';
import { aiAction, aiFinishTurn } from '../webapp/shared/ai.js';
import { autoDuel } from '../webapp/shared/duelrules.js';
import { makeRng } from '../webapp/shared/rng.js';
import { CONFIG } from '../webapp/shared/config.js';
import { REGIONS } from '../webapp/shared/map.js';
import { verifyInitData } from './auth.js';
import { LiveDuel } from './duelref.js';

const BOT_NAMES = ['Dusty Rhodes', 'One-Eyed Jack', 'Black Bart', 'Calamity Kate', 'Silas Crowe', 'Old Man Tully', 'Belle Hawkins', 'Doc Mercer'];
const MAX_OPEN_MATCHES = 8;
const clean = (text, max = 24) => String(text || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max);
const SIDES = ['R', 'F', 'any'];

export class Hub {
  constructor({ store, telegram = null, botToken = '', devAuth = false, now = Date.now, log = () => {} }) {
    this.store = store; this.tg = telegram; this.botToken = botToken; this.devAuth = devAuth; this.now = now; this.log = log;
    this.conns = new Set();
    this.queue = [];                 // people waiting for an opponent: { user, side, conn, since }
    this.fights = new Map();         // match id -> the shootout being staged or fought
    this.botTimers = new Map();
    this.cfg = CONFIG.online;
    this.repair();
  }
  get users() { return this.store.data.users; }
  get matches() { return this.store.data.matches; }

  // After a restart: settle shootouts that were cut off, and forget stale matches.
  repair() {
    const t = this.now();
    for (const m of Object.values(this.matches)) {
      if (m.status === 'active' && m.state && m.state.battle) { resolveBattle(m.state, autoDuel(m.state.battle, makeRng(m.state.battle.seed))); if (m.state.winner) m.status = 'over'; }
      const age = t - (m.updated || m.created || 0);
      if ((m.status === 'over' && age > 7 * 864e5) || (m.status === 'waiting' && age > 3 * 864e5)) delete this.matches[m.id];
    }
    this.store.dirty();
  }

  // ---- Connections ------------------------------------------------------------------------
  connect(send) {
    const conn = { send, user: null, viewing: null, active: true, count: 0, windowAt: 0 };
    this.conns.add(conn);
    return conn;
  }
  disconnect(conn) {
    this.conns.delete(conn);
    this.queue = this.queue.filter((q) => q.conn !== conn);
    if (conn.user && conn.viewing) this.leftMatch(conn, conn.viewing);
  }
  connsOf(userId, matchId = null) {
    const out = [];
    for (const c of this.conns) if (c.user && c.user.id === userId && (matchId === null || (c.viewing === matchId && c.active))) out.push(c);
    return out;
  }
  sideOf(match, userId) { return match.players.R && match.players.R.id === userId ? 'R' : match.players.F && match.players.F.id === userId ? 'F' : null; }
  online(match, side) { const p = match.players[side]; return !!p && !p.bot && this.connsOf(p.id, match.id).length > 0; }

  handle(conn, m) {
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    // Crude flood guard: nobody needs more than 60 messages a second.
    const t = this.now();
    if (t - conn.windowAt > 1000) { conn.windowAt = t; conn.count = 0; }
    if (++conn.count > 60) return;
    if (m.t === 'ping') return conn.send({ t: 'pong' });
    if (m.t === 'hello') return this.hello(conn, m);
    if (!conn.user) return conn.send({ t: 'denied', reason: 'Not signed in.' });
    const reply = (extra) => { if (m.rid !== undefined) conn.send({ t: 'reply', rid: m.rid, ...extra }); };
    switch (m.t) {
      case 'queue': return this.enqueue(conn, SIDES.includes(m.side) ? m.side : 'any');
      case 'unqueue': this.queue = this.queue.filter((q) => q.conn !== conn); return;
      case 'create': return reply(this.createPrivate(conn, SIDES.includes(m.side) ? m.side : 'any'));
      case 'join': return reply(this.join(conn, clean(m.code, 12).toUpperCase()));
      case 'list': return conn.send({ t: 'matches', matches: this.listFor(conn.user) });
      case 'open': return this.open(conn, String(m.match));
      case 'close': { const was = conn.viewing; conn.viewing = null; if (was) this.leftMatch(conn, was); return; }
      case 'presence': { conn.active = m.active !== false; if (!conn.active && conn.viewing) this.leftMatch(conn, conn.viewing, true); return; }
      case 'act': return reply(this.action(conn, String(m.match), m.action));
      case 'duel_answer': return this.duelAnswer(conn, String(m.match), m);
      case 'duel_ready': return this.duelReady(conn, String(m.match), m);
      case 'duel_result': return this.duelResult(conn, String(m.match), m);
      case 'ds': case 'shot': return this.duelTraffic(conn, String(m.match), m);
      default: return;
    }
  }

  hello(conn, m) {
    let who = null;
    if (typeof m.initData === 'string' && m.initData && this.botToken) {
      const data = verifyInitData(m.initData, this.botToken);
      if (data && data.user && data.user.id) who = { id: 'tg' + data.user.id, chat: data.user.id, name: clean(data.user.first_name || data.user.username || 'Stranger') || 'Stranger' };
    } else if (m.guest && this.devAuth) {
      const gid = clean(m.guest.id, 20).replace(/[^\w-]/g, '');
      if (gid) who = { id: 'guest-' + gid, chat: null, name: clean(m.guest.name) || 'Guest' };
    }
    if (!who) return conn.send({ t: 'denied', reason: this.botToken ? 'Open the game inside Telegram to play online.' : 'This server has no bot token yet, so nobody can sign in.' });
    const user = this.users[who.id] || (this.users[who.id] = { id: who.id, name: who.name, chat: who.chat, wins: 0, losses: 0, created: this.now() });
    user.name = who.name; user.chat = who.chat; user.seen = this.now();
    this.store.dirty();
    conn.user = user;
    conn.send({
      t: 'welcome', user: { id: user.id, name: user.name, wins: user.wins, losses: user.losses },
      bot: this.tg ? this.tg.username : null, invite: this.tg && this.tg.hasMainApp ? 'startapp' : 'start',
      matches: this.listFor(user),
    });
  }

  // ---- Lists and views ----------------------------------------------------------------------
  summary(match, userId) {
    const me = this.sideOf(match, userId), foe = match.players[other(me)];
    return {
      id: match.id, status: match.status, me, foe: foe ? foe.name : null, code: match.status === 'waiting' ? match.code : null,
      turn: match.state ? match.state.turn : 1, yourTurn: match.status === 'active' && match.state.active === me, winner: match.state ? match.state.winner : null, updated: match.updated,
    };
  }
  listFor(user) {
    return Object.values(this.matches).filter((m) => this.sideOf(m, user.id) && (m.status !== 'over' || this.now() - m.updated < 864e5))
      .sort((a, b) => b.updated - a.updated).slice(0, 12).map((m) => this.summary(m, user.id));
  }
  view(match, userId) {
    const p = (side) => (match.players[side] ? { name: match.players[side].name, bot: !!match.players[side].bot, online: this.online(match, side) } : null);
    return { id: match.id, status: match.status, code: match.code || null, me: this.sideOf(match, userId), players: { R: p('R'), F: p('F') }, state: match.state, deadline: match.status === 'active' ? match.deadline : null };
  }
  broadcast(match, events = []) {
    for (const c of this.conns) if (c.user && c.viewing === match.id && this.sideOf(match, c.user.id)) c.send({ t: 'match', match: this.view(match, c.user.id), events });
  }
  pushLists(match) {
    for (const side of ['R', 'F']) { const p = match.players[side]; if (p && !p.bot) for (const c of this.connsOf(p.id)) c.send({ t: 'matches', matches: this.listFor(c.user) }); }
  }
  openCount(user) { return Object.values(this.matches).filter((m) => m.status !== 'over' && this.sideOf(m, user.id)).length; }

  // ---- Making matches -----------------------------------------------------------------------
  newMatch(players, code = null) {
    const t = this.now();
    const match = { id: this.store.nextId('m'), code, status: 'waiting', players, state: null, created: t, updated: t, deadline: null, missed: { R: 0, F: 0 } };
    // The board is dealt at once, so someone waiting for a friend can already study the map.
    const name = (side) => (players[side] ? players[side].name : 'Your opponent');
    match.state = newGame({ seed: (Math.random() * 0x7fffffff) | 0, names: { R: name('R'), F: name('F') } });
    this.matches[match.id] = match;
    return match;
  }
  begin(match) {
    match.status = 'active';
    match.state.names = { R: match.players.R.name, F: match.players.F.name };
    match.updated = this.now();
    this.turnBegan(match, match.state.active);
    this.store.dirty();
    this.log(`match ${match.id}: ${match.players.R.name} (Railmen) v ${match.players.F.name} (Frontiersmen)`);
    this.kickBot(match);
  }
  seat(user) { return { id: user.id, name: user.name }; }

  enqueue(conn, side) {
    const user = conn.user;
    this.queue = this.queue.filter((q) => q.user.id !== user.id);
    if (this.openCount(user) >= MAX_OPEN_MATCHES) return conn.send({ t: 'error', msg: 'You have too many matches open. Finish or give up one first.' });
    const fits = (a, b) => a === 'any' || b === 'any' || a !== b;
    const i = this.queue.findIndex((q) => this.conns.has(q.conn) && fits(q.side, side));
    if (i < 0) { this.queue.push({ user, side, conn, since: this.now() }); return conn.send({ t: 'queued' }); }
    const them = this.queue.splice(i, 1)[0];
    let mine = side;
    if (mine === 'any') mine = them.side === 'any' ? (Math.random() < 0.5 ? 'R' : 'F') : other(them.side);
    const match = this.newMatch({ [mine]: this.seat(user), [other(mine)]: this.seat(them.user) });
    this.begin(match);
    for (const c of [conn, them.conn]) c.send({ t: 'matched', match: match.id });
    this.pushLists(match);
  }
  seatBot(entry) {
    const side = entry.side === 'any' ? (Math.random() < 0.5 ? 'R' : 'F') : entry.side;
    const name = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)];
    const match = this.newMatch({ [side]: this.seat(entry.user), [other(side)]: { id: 'bot', name, bot: true } });
    this.begin(match);
    entry.conn.send({ t: 'matched', match: match.id });
    this.pushLists(match);
  }

  createPrivate(conn, side) {
    if (this.openCount(conn.user) >= MAX_OPEN_MATCHES) return { ok: false, error: 'You have too many matches open. Finish or give up one first.' };
    const mine = side === 'any' ? (Math.random() < 0.5 ? 'R' : 'F') : side;
    let code;
    do { code = Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join(''); } while (Object.values(this.matches).some((m) => m.code === code));
    const match = this.newMatch({ [mine]: this.seat(conn.user), [other(mine)]: null }, code);
    this.store.dirty();
    return { ok: true, match: match.id, code };
  }
  join(conn, code) {
    const match = Object.values(this.matches).find((m) => m.code === code);
    if (!match) return { ok: false, error: 'That invitation was not found.' };
    if (this.sideOf(match, conn.user.id)) return { ok: true, match: match.id };
    if (match.status !== 'waiting') return { ok: false, error: 'That match has already started with someone else.' };
    if (this.openCount(conn.user) >= MAX_OPEN_MATCHES) return { ok: false, error: 'You have too many matches open. Finish or give up one first.' };
    const empty = match.players.R ? 'F' : 'R';
    match.players[empty] = this.seat(conn.user);
    this.begin(match);
    this.broadcast(match, []); this.pushLists(match);
    const host = match.players[other(empty)];
    if (!this.online(match, other(empty))) this.notify(host, `${conn.user.name} took up your challenge in RailHead. ${match.state.active === other(empty) ? 'It is your move.' : 'They move first.'}`);
    return { ok: true, match: match.id };
  }

  open(conn, id) {
    const match = this.matches[id];
    if (!match || !this.sideOf(match, conn.user.id)) return conn.send({ t: 'error', msg: 'That match was not found.' });
    conn.viewing = id; conn.active = true;
    conn.send({ t: 'match', match: this.view(match, conn.user.id), events: [] });
    this.kickBot(match);
  }

  // ---- Playing ------------------------------------------------------------------------------
  action(conn, id, action) {
    const match = this.matches[id];
    const side = match && this.sideOf(match, conn.user.id);
    if (!side) return { ok: false, error: 'That match was not found.' };
    if (match.status !== 'active') return { ok: false, error: match.status === 'waiting' ? 'Waiting for your opponent to join.' : 'The match is over.' };
    if (!action || typeof action !== 'object') return { ok: false, error: 'Bad action.' };
    if (this.fights.has(id) && action.type !== 'resign') return { ok: false, error: 'A shootout is under way.' };
    const safe = { type: String(action.type), region: action.region, from: action.from, to: action.to, n: action.n };
    for (const k of ['region', 'from', 'to']) if (safe[k] !== undefined && !REGIONS[safe[k]]) return { ok: false, error: 'No such territory.' };
    const res = act(match.state, side, safe);
    if (!res.ok) return { ok: false, error: res.error };
    match.missed[side] = 0;
    if (safe.type === 'resign') this.dropFight(match);
    else if (match.state.active === side) match.deadline = this.now() + this.cfg.liveTurnMs;   // keep moving once you have started
    if (match.state.battle) this.stageFight(match);
    this.changed(match, res.events);
    return { ok: true };
  }

  changed(match, events) {
    match.updated = this.now();
    this.store.dirty();
    for (const e of events) if (e.k === 'turn') this.turnBegan(match, e.side);
    if (match.state.winner && match.status !== 'over') this.finish(match);
    this.broadcast(match, events);
    this.pushLists(match);
    this.kickBot(match);
  }
  turnBegan(match, side) {
    const p = match.players[side];
    const here = this.online(match, side);
    match.deadline = this.now() + (here || p.bot ? this.cfg.liveTurnMs : this.cfg.awayTurnMs);
    if (!p.bot && !here && match.state.turn > 1) this.notify(p, `Your move in RailHead against ${match.players[other(side)].name}. Turn ${match.state.turn} of ${match.state.rules.turnLimit}.`);
  }
  finish(match) {
    match.status = 'over'; match.deadline = null;
    this.dropFight(match);
    const s = match.state;
    for (const side of ['R', 'F']) {
      const p = match.players[side];
      if (p.bot) continue;
      const u = this.users[p.id];
      if (u) { if (s.winner === side) u.wins++; else u.losses++; }
      if (!this.online(match, side)) this.notify(p, s.winner === side ? `You won your RailHead match against ${match.players[other(side)].name}.` : `${match.players[other(side)].name} won your RailHead match. The ${SIDE_NAME[s.winner]} carried it.`);
    }
    this.log(`match ${match.id} over: ${SIDE_NAME[s.winner]} win (${s.winReason}) on turn ${s.turn}`);
  }
  notify(player, text) {
    const u = player && this.users[player.id];
    if (this.tg && u && u.chat) this.tg.notify(u.chat, text);
  }

  // ---- Bots ---------------------------------------------------------------------------------
  kickBot(match) {
    if (match.status !== 'active' || this.fights.has(match.id) || this.botTimers.has(match.id)) return;
    const p = match.players[match.state.active];
    if (!p || !p.bot) return;
    const watched = this.online(match, other(match.state.active));
    const timer = setTimeout(() => { this.botTimers.delete(match.id); this.botStep(match); }, watched ? 750 : 25);
    if (timer.unref) timer.unref();
    this.botTimers.set(match.id, timer);
  }
  botStep(match) {
    if (match.status !== 'active' || this.fights.has(match.id)) return;
    const side = match.state.active;
    if (!match.players[side].bot) return;
    const a = aiAction(match.state);
    let res = a ? act(match.state, side, a) : { ok: false };
    if (!res.ok) res = act(match.state, side, { type: 'endTurn' });
    if (!res.ok) return;
    if (match.state.battle) this.stageFight(match);
    this.changed(match, res.events);
  }

  // ---- The clock ------------------------------------------------------------------------------
  tick() {
    const t = this.now();
    for (const q of this.queue.slice()) {
      if (!this.conns.has(q.conn)) { this.queue = this.queue.filter((x) => x !== q); continue; }
      if (this.cfg.botAfterMs > 0 && t - q.since >= this.cfg.botAfterMs) { this.queue = this.queue.filter((x) => x !== q); this.seatBot(q); }
    }
    for (const match of Object.values(this.matches)) {
      if (match.status !== 'active' || this.fights.has(match.id) || !match.deadline || t < match.deadline) continue;
      const side = match.state.active;
      if (match.players[side].bot) { this.kickBot(match); continue; }
      // The player's clock ran out: place what they had left for them and pass, or call the match.
      const events = [];
      const apply = (a) => { const r = act(match.state, side, a); if (r.ok) events.push(...r.events); return r; };
      match.missed[side]++;
      if (match.missed[side] >= this.cfg.missedTurnsToForfeit) apply({ type: 'resign', forfeit: true });
      else aiFinishTurn(match.state, apply);
      if (!events.length) { match.deadline = t + this.cfg.liveTurnMs; continue; }
      this.changed(match, events);
    }
  }

  // ---- Shootouts ------------------------------------------------------------------------------
  // Who fights it? A present defender is asked; an absent or unwilling one is played by AI gunmen
  // in the attacker's browser; with no human at either trigger the men settle it themselves.
  stageFight(match) {
    const battle = match.state.battle;
    const atkSide = battle.side, defSide = other(atkSide);
    const atkBot = !!match.players[atkSide].bot, defBot = !!match.players[defSide].bot;
    const fight = { id: battle.id, battle, phase: 'new', role: null, reporter: null, timer: null, ready: new Set(), duel: null, began: this.now(), atkSide, defSide };
    this.fights.set(match.id, fight);
    const defHere = !defBot && this.online(match, defSide);
    if (atkBot && !defHere) return this.later(match, fight, 0, () => this.settle(match, null));
    if (defHere) {
      fight.phase = 'offer';
      for (const c of this.connsOf(match.players[defSide].id, match.id)) c.send({ t: 'duel_offer', match: match.id, battle, ms: this.cfg.offerMs });
      return this.later(match, fight, this.cfg.offerMs + 1500, () => this.offerAnswered(match, fight, false));
    }
    this.toAi(match, fight, atkSide);
  }
  later(match, fight, ms, fn) {
    clearTimeout(fight.timer);
    fight.timer = setTimeout(() => { if (this.fights.get(match.id) === fight) fn(); }, ms);
    if (fight.timer.unref) fight.timer.unref();
  }
  // One player fights AI gunmen in their own browser and reports the outcome.
  toAi(match, fight, side) {
    const p = match.players[side];
    const conns = p.bot ? [] : this.connsOf(p.id, match.id);
    if (!conns.length) return this.settle(match, null);
    fight.phase = 'ai'; fight.reporter = side; fight.role = side === fight.atkSide ? 'atk' : 'def';
    for (const c of conns) c.send({ t: 'duel_start', match: match.id, battle: fight.battle, mode: 'ai', role: fight.role });
    this.later(match, fight, (CONFIG.duel.seconds + 45) * 1000, () => this.settle(match, null));
  }
  duelAnswer(conn, id, m) {
    const match = this.matches[id], fight = this.fights.get(id);
    if (!match || !fight || fight.phase !== 'offer' || m.battle !== fight.id || this.sideOf(match, conn.user.id) !== fight.defSide) return;
    this.offerAnswered(match, fight, m.accept === true);
  }
  offerAnswered(match, fight, accept) {
    const atkP = match.players[fight.atkSide];
    const atkHere = !atkP.bot && this.online(match, fight.atkSide);
    if (!accept) return atkHere ? this.toAi(match, fight, fight.atkSide) : this.settle(match, null);
    if (!atkHere) return this.toAi(match, fight, fight.defSide);       // a bot (or a vanished attacker) is coming: defend against AI gunmen
    // Both players are here: a live duel. Wait for both screens to be ready.
    fight.phase = 'pvpWait';
    for (const side of [fight.atkSide, fight.defSide]) {
      for (const c of this.connsOf(match.players[side].id, match.id)) c.send({ t: 'duel_start', match: match.id, battle: fight.battle, mode: 'pvp', role: side === fight.atkSide ? 'atk' : 'def' });
    }
    this.later(match, fight, 20000, () => {
      // Someone never got their screen up: whoever is ready fights AI gunmen instead.
      const side = fight.ready.has(fight.atkSide) ? fight.atkSide : fight.ready.has(fight.defSide) ? fight.defSide : null;
      if (!side) return this.settle(match, null);
      fight.phase = 'ai'; fight.reporter = side; fight.role = side === fight.atkSide ? 'atk' : 'def';
      for (const c of this.connsOf(match.players[side].id, match.id)) c.send({ t: 'duel_go', match: match.id, mode: 'ai', in: CONFIG.duel.countdownMs, seconds: CONFIG.duel.seconds });
      this.later(match, fight, (CONFIG.duel.seconds + 45) * 1000, () => this.settle(match, null));
    });
  }
  duelReady(conn, id, m) {
    const match = this.matches[id], fight = this.fights.get(id);
    const side = match && this.sideOf(match, conn.user.id);
    if (!fight || !side || fight.phase !== 'pvpWait' || m.battle !== fight.id) return;
    fight.ready.add(side); fight.conn ||= {}; fight.conn[side] = conn;
    if (fight.ready.size < 2) return;
    clearTimeout(fight.timer);
    fight.phase = 'pvp';
    const roleOf = (s) => (s === fight.atkSide ? 'atk' : 'def');
    const sideOfRole = { atk: fight.atkSide, def: fight.defSide };
    fight.duel = new LiveDuel({
      battle: fight.battle, now: this.now,
      send: (role, msg) => { const c = fight.conn[sideOfRole[role]]; if (c && this.conns.has(c)) c.send({ ...msg, match: id }); },
      onEnd: (result) => {
        for (const s of [fight.atkSide, fight.defSide]) { const c = fight.conn[s]; if (c && this.conns.has(c)) c.send({ t: 'duel_end', match: id, result }); }
        this.settle(match, result);
      },
    });
    fight.roleOf = roleOf;
    fight.duel.start();
  }
  duelTraffic(conn, id, m) {
    const fight = this.fights.get(id);
    if (!fight || fight.phase !== 'pvp' || !fight.duel) return;
    const side = fight.conn[fight.atkSide] === conn ? fight.atkSide : fight.conn[fight.defSide] === conn ? fight.defSide : null;
    if (!side) return;
    if (m.t === 'ds') fight.duel.state(fight.roleOf(side), m.s); else fight.duel.shot(fight.roleOf(side), m);
  }
  duelResult(conn, id, m) {
    const match = this.matches[id], fight = this.fights.get(id);
    if (!match || !fight || fight.phase !== 'ai' || m.battle !== fight.id || this.sideOf(match, conn.user.id) !== fight.reporter) return;
    const b = fight.battle, r = m.result;
    // Accept only an outcome the rules allow: nobody loses more men than the other side had rounds.
    const ok = r && Number.isInteger(r.atkLost) && Number.isInteger(r.defLost)
      && r.atkLost >= 0 && r.atkLost <= Math.min(b.atk, b.def)
      && r.defLost >= 0 && r.defLost <= Math.min(b.def, Math.max(0, b.atk - (b.shield ? CONFIG.fortShield : 0)));
    this.settle(match, ok ? { atkLost: r.atkLost, defLost: r.defLost } : null);
  }
  // A player stopped watching the match (closed it, lost the connection, or switched away).
  leftMatch(conn, id, backgrounded = false) {
    const match = this.matches[id], fight = this.fights.get(id);
    if (!match || !fight || !conn.user) return;
    const side = this.sideOf(match, conn.user.id);
    if (!side || this.connsOf(conn.user.id, id).length > 0) return;
    if (fight.phase === 'pvp' && fight.duel && !backgrounded) fight.duel.leave();
    else if (fight.phase === 'offer' && side === fight.defSide) this.offerAnswered(match, fight, false);
    // Walking out of a fight against AI gunmen does not buy a second try: the men finish it themselves.
    else if (fight.phase === 'ai' && side === fight.reporter && !backgrounded) this.later(match, fight, 4000, () => this.settle(match, null));
  }
  dropFight(match) {
    const fight = this.fights.get(match.id);
    if (!fight) return;
    clearTimeout(fight.timer);
    this.fights.delete(match.id);
    if (fight.duel && !fight.duel.done) { fight.duel.onEnd = () => {}; fight.duel.leave(); }
  }
  // Record the outcome (or, with no result, let the men settle it) and carry on with the turn.
  settle(match, result) {
    const fight = this.fights.get(match.id);
    if (!fight || match.status !== 'active' || !match.state.battle) { this.fights.delete(match.id); return; }
    clearTimeout(fight.timer);
    this.fights.delete(match.id);
    const out = resolveBattle(match.state, result || autoDuel(match.state.battle, makeRng(match.state.battle.seed)));
    if (!match.players[match.state.active].bot) match.deadline = this.now() + this.cfg.liveTurnMs;
    this.changed(match, out.events);
  }

  stop() {
    for (const t of this.botTimers.values()) clearTimeout(t);
    for (const [id] of this.fights) this.dropFight(this.matches[id]);
    this.store.flush();
  }
}
