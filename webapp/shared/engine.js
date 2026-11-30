// The rules of RailHead. Pure functions over a plain JSON state: no DOM, no network, no clocks.
// The browser runs this for practice games; the server runs the very same code for online matches.
import { REGIONS, REGION_IDS } from './map.js';
import { CONFIG } from './config.js';
import { rngInt, rngPick } from './rng.js';

export const SIDES = ['R', 'F'];
export const SIDE_NAME = { R: 'Railmen', F: 'Frontiersmen' };
export const other = (side) => (side === 'R' ? 'F' : 'R');

export const EAST_PORTS = REGION_IDS.filter((id) => REGIONS[id].coast === 'E');
export const WEST_PORTS = REGION_IDS.filter((id) => REGIONS[id].coast === 'W');
export const FORTS = REGION_IDS.filter((id) => REGIONS[id].fort);

// The States the Railmen start with (see CONFIG.safeHomeland).
export const isSafe = (id) => CONFIG.safeHomeland && REGIONS[id].side === 'R';

// ---- Map distances (in territories), computed once ------------------------------------------
const DIST = {};
for (const from of REGION_IDS) {
  const d = { [from]: 0 }; const queue = [from];
  for (let i = 0; i < queue.length; i++) for (const n of REGIONS[queue[i]].adj) if (!(n in d)) { d[n] = d[queue[i]] + 1; queue.push(n); }
  DIST[from] = d;
}
export const distance = (a, b) => DIST[a][b];

// ---- Setup ----------------------------------------------------------------------------------
export function newGame({ seed = 1, names = {}, rules = {} } = {}) {
  const state = {
    v: 1,
    rng: seed | 0,
    rules: { turnLimit: CONFIG.turnLimit, holdTurns: CONFIG.holdTurns, ...rules },
    names: { R: names.R || 'Railmen', F: names.F || 'Frontiersmen' },
    turn: 1,
    active: 'R',
    phase: 'reinforce',
    toPlace: 0,
    movesLeft: 0,
    attacks: 0,
    regions: {},
    start: null,
    end: null,
    line: { complete: false, held: 0 },
    walls: [],           // forts whose wall has already taken an assault this turn
    battle: null,
    battleSeq: 0,
    winner: null,
    winReason: null,
    log: [],
    stats: { R: { won: 0, lost: 0, killed: 0, fell: 0 }, F: { won: 0, lost: 0, killed: 0, fell: 0 } },
  };
  state.start = rngPick(state, EAST_PORTS);
  state.end = rngPick(state, WEST_PORTS);

  for (const id of REGION_IDS) {
    const def = REGIONS[id];
    const side = def.side;
    const s = CONFIG.setup[side];
    const front = def.adj.some((a) => REGIONS[a].side !== side);
    let men = front ? s.front : s.interior;
    if (side === 'F' && def.fort) men = Math.max(men, s.fort);
    if (id === state.start || id === state.end) men = Math.max(men, s.port);
    state.regions[id] = { o: side, t: men };
  }
  updateLine(state);
  beginTurn(state, []);
  return state;
}

// ---- Queries --------------------------------------------------------------------------------
export const ownedBy = (state, side) => REGION_IDS.filter((id) => state.regions[id].o === side);

export function income(state, side) {
  const mine = ownedBy(state, side);
  const inc = CONFIG.income[side];
  const out = { base: inc.base, land: Math.floor(mine.length / inc.perRegions), forts: mine.filter((id) => REGIONS[id].fort).length * CONFIG.fortIncome };
  out.total = out.base + out.land + out.forts;
  return out;
}

// Everything a side can reach from `from` through its own territory.
export function reach(state, from, side = state.regions[from].o) {
  const seen = new Set();
  if (state.regions[from].o !== side) return seen;
  seen.add(from); const queue = [from];
  for (let i = 0; i < queue.length; i++) for (const n of REGIONS[queue[i]].adj) {
    if (!seen.has(n) && state.regions[n].o === side) { seen.add(n); queue.push(n); }
  }
  return seen;
}

// The railroad: the Railmen's chain of territories out of the eastern terminus.
// path: territories the track runs through so far; railhead: its western tip;
// gap: enemy territories still between the railhead and the Pacific terminus (0 when complete).
export function railroad(state) {
  const { start, end } = state;
  if (state.regions[start].o !== 'R') return { complete: false, path: [], railhead: null, gap: distance(start, end) + 1 };
  const prev = { [start]: null }; const queue = [start];
  for (let i = 0; i < queue.length; i++) for (const n of REGIONS[queue[i]].adj) {
    if (!(n in prev) && state.regions[n].o === 'R') { prev[n] = queue[i]; queue.push(n); }
  }
  let tip = start;
  if (end in prev) tip = end;
  else for (const id of queue) if (distance(id, end) < distance(tip, end)) tip = id; // first found = fewest links from start
  const path = [];
  for (let at = tip; at; at = prev[at]) path.unshift(at);
  return { complete: tip === end, path, railhead: tip, gap: tip === end ? 0 : distance(tip, end) };
}

function updateLine(state) {
  const was = state.line.complete;
  const now = railroad(state).complete;
  state.line.complete = now;
  if (!now) state.line.held = 0;
  return was === now ? null : { k: now ? 'lineDone' : 'lineCut' };
}

// Room left in a territory before it is full.
export const room = (state, id) => Math.max(0, CONFIG.maxGarrison - state.regions[id].t);

export function attackSizes(state, from, to) {
  const shield = !!REGIONS[to].fort && !state.walls.includes(to);
  return {
    atk: Math.min(CONFIG.cylinder, state.regions[from].t - 1),
    def: Math.min(CONFIG.cylinder, state.regions[to].t),
    shield,
  };
}

export function canAttack(state, side, from, to) {
  const a = state.regions[from], d = state.regions[to];
  if (!a || !d) return 'No such territory.';
  if (a.o !== side) return 'Those are not your men.';
  if (d.o === side) return 'You already hold that territory.';
  if (isSafe(to) && side === 'F') return 'The States are beyond the reach of the Frontiersmen.';
  if (!REGIONS[from].adj.includes(to)) return 'Those territories do not touch.';
  if (a.t < 2) return 'One man must stay behind, so you need at least two to attack.';
  return null;
}

export function attackTargets(state, from) {
  const side = state.regions[from].o;
  if (state.regions[from].t < 2) return [];
  return REGIONS[from].adj.filter((to) => state.regions[to].o !== side && !(isSafe(to) && side === 'F'));
}

// ---- Turn structure -------------------------------------------------------------------------
function log(state, events, ev) {
  ev.t = state.turn;
  events.push(ev);
  state.log.push(ev);
  if (state.log.length > 80) state.log.splice(0, state.log.length - 80);
}

function win(state, events, side, reason) {
  if (state.winner) return;
  state.winner = side; state.winReason = reason; state.battle = null;
  log(state, events, { k: 'win', side, reason });
}

function beginTurn(state, events) {
  const side = state.active;
  if (side === 'R' && state.line.complete) {
    state.line.held++;
    log(state, events, { k: 'lineHeld', held: state.line.held, need: state.rules.holdTurns });
    if (state.line.held >= state.rules.holdTurns) return win(state, events, 'R', 'line');
  }
  const space = ownedBy(state, side).reduce((sum, id) => sum + room(state, id), 0);
  state.toPlace = Math.min(income(state, side).total, space);
  state.phase = state.toPlace > 0 ? 'reinforce' : 'attack';
  state.movesLeft = CONFIG.moves;
  state.attacks = 0;
  state.walls = [];
  log(state, events, { k: 'turn', side, men: state.toPlace });
}

function endTurn(state, events) {
  if (state.active === 'R') state.active = 'F';
  else {
    state.turn++;
    state.active = 'R';
    if (state.turn > state.rules.turnLimit) { state.turn = state.rules.turnLimit; return win(state, events, 'F', 'funding'); }
  }
  beginTurn(state, events);
}

const fail = (error) => ({ ok: false, error, events: [] });
const isCount = (n) => Number.isInteger(n) && n > 0;

// Apply one player action. Returns { ok, error?, events }.
export function act(state, side, action) {
  if (!action || typeof action !== 'object') return fail('Bad action.');
  if (state.winner) return fail('The match is over.');
  const events = [];

  if (action.type === 'resign') {
    if (!SIDES.includes(side)) return fail('Bad side.');
    win(state, events, other(side), action.forfeit ? 'forfeit' : 'resign');
    return { ok: true, events };
  }
  if (side !== state.active) return fail('It is not your turn.');
  if (state.battle) return fail('A shootout is under way.');

  switch (action.type) {
    case 'place': {
      const r = state.regions[action.region];
      if (state.phase !== 'reinforce') return fail('Reinforcements are already placed.');
      if (!r || r.o !== side) return fail('Pick one of your own territories.');
      if (!isCount(action.n) || action.n > state.toPlace) return fail('You do not have that many men to place.');
      if (action.n > room(state, action.region)) return fail(`A territory holds at most ${CONFIG.maxGarrison} men.`);
      r.t += action.n; state.toPlace -= action.n;
      log(state, events, { k: 'place', side, region: action.region, n: action.n });
      if (state.toPlace === 0) state.phase = 'attack';
      return { ok: true, events };
    }
    case 'attack': {
      if (state.phase !== 'attack') return fail(state.phase === 'reinforce' ? 'Place your reinforcements first.' : 'The fighting is done for this turn.');
      const why = canAttack(state, side, action.from, action.to);
      if (why) return fail(why);
      const size = attackSizes(state, action.from, action.to);
      state.battle = { id: ++state.battleSeq, from: action.from, to: action.to, side, ...size, seed: rngInt(state, 0x7fffffff) };
      if (size.shield) state.walls.push(action.to);
      state.attacks++;
      log(state, events, { k: 'attack', side, from: action.from, to: action.to, atk: size.atk, def: size.def });
      return { ok: true, events };
    }
    case 'endAttack': {
      if (state.phase !== 'attack') return fail('Nothing to finish.');
      state.phase = 'move';
      return { ok: true, events };
    }
    case 'move': {
      if (state.phase === 'reinforce') return fail('Place your reinforcements first.');
      const a = state.regions[action.from], b = state.regions[action.to];
      if (!a || !b || a.o !== side || b.o !== side || action.from === action.to) return fail('Pick two of your own territories.');
      if (state.movesLeft < 1) return fail('You have already moved men this turn.');
      if (!isCount(action.n) || action.n > a.t - 1) return fail('One man must stay behind.');
      if (action.n > room(state, action.to)) return fail(`A territory holds at most ${CONFIG.maxGarrison} men.`);
      if (!reach(state, action.from, side).has(action.to)) return fail('There is no route through your own territory.');
      a.t -= action.n; b.t += action.n; state.movesLeft--; state.phase = 'move';
      log(state, events, { k: 'move', side, from: action.from, to: action.to, n: action.n });
      return { ok: true, events };
    }
    case 'endTurn': {
      if (state.phase === 'reinforce') return fail('Place your reinforcements first.');
      endTurn(state, events);
      return { ok: true, events };
    }
    default:
      return fail('Unknown action.');
  }
}

// Record the outcome of the pending shootout: how many men each side lost.
export function resolveBattle(state, { atkLost, defLost }) {
  const b = state.battle;
  if (!b || state.winner) return fail('No shootout to settle.');
  const events = [];
  const from = state.regions[b.from], to = state.regions[b.to];
  const clamp = (n, hi) => Math.max(0, Math.min(hi, Number.isFinite(n) ? Math.floor(n) : 0));
  atkLost = clamp(atkLost, b.atk);
  defLost = clamp(defLost, b.def);
  // If every attacker fell, nobody is left to walk in: the last defender stands.
  if (atkLost === b.atk && defLost >= to.t) defLost = to.t - 1;

  const atkSide = b.side, defSide = other(b.side);
  from.t -= atkLost; to.t -= defLost;
  state.stats[atkSide].killed += defLost; state.stats[atkSide].fell += atkLost;
  state.stats[defSide].killed += atkLost; state.stats[defSide].fell += defLost;
  state.battle = null;

  const took = to.t === 0;
  let moved = 0;
  if (took) {
    moved = b.atk - atkLost;
    to.o = atkSide; to.t = moved; from.t -= moved;
    state.stats[atkSide].won++; state.stats[defSide].lost++;
  }
  log(state, events, { k: 'battle', side: atkSide, from: b.from, to: b.to, atkLost, defLost, took, moved });

  if (took) {
    const change = updateLine(state);
    if (change) log(state, events, change);
    if (ownedBy(state, defSide).length === 0) win(state, events, atkSide, 'elimination');
  }
  return { ok: true, events, took };
}

// Small, safe-to-share description of a match for lists.
export function summary(state) {
  const rr = railroad(state);
  return {
    turn: state.turn, turnLimit: state.rules.turnLimit, active: state.active, phase: state.phase,
    winner: state.winner, winReason: state.winReason,
    start: state.start, end: state.end, lineComplete: state.line.complete, held: state.line.held, gap: rr.gap,
    regions: { R: ownedBy(state, 'R').length, F: ownedBy(state, 'F').length },
  };
}
