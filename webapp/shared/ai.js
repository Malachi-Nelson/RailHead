// A computer opponent for the strategic map. Stateless: given a game state it returns the single
// next action for the side to move. Used for practice games, for bots in matchmaking, and to
// finish a turn for a player whose clock ran out.
import { REGIONS, REGION_IDS } from './map.js';
import { CONFIG } from './config.js';
import { railroad, reach, attackSizes, distance, income, room, isSafe } from './engine.js';

const MAX_ATTACKS = 10;

const enemiesOf = (state, id) => REGIONS[id].adj.filter((a) => state.regions[a].o !== state.regions[id].o);
const byMenDesc = (state) => (a, b) => state.regions[b].t - state.regions[a].t;

// How hard could `id` be hit next turn: the biggest neighbouring enemy stack, plus a little for the rest.
function threat(state, id) {
  if (isSafe(id)) return 0;
  const stacks = enemiesOf(state, id).map((a) => state.regions[a].t - 1).sort((a, b) => b - a);
  if (!stacks.length) return 0;
  return stacks[0] + 0.3 * stacks.slice(1).reduce((s, n) => s + n, 0);
}

// The cheapest corridor for the track from the eastern terminus to the Pacific one, treating
// enemy garrisons (and forts) as cost. Returns the list of territories, both ends included.
export function plannedRoute(state) {
  const cost = (id) => {
    const r = state.regions[id];
    return r.o === 'R' ? 0.25 : 2 + r.t + (REGIONS[id].fort ? 2 : 0);
  };
  const best = { [state.start]: cost(state.start) }, prev = {}, done = new Set();
  for (;;) {
    let at = null;
    for (const id in best) if (!done.has(id) && (at === null || best[id] < best[at])) at = id;
    if (at === null || at === state.end) break;
    done.add(at);
    for (const n of REGIONS[at].adj) {
      const c = best[at] + cost(n);
      if (!(n in best) || c < best[n]) { best[n] = c; prev[n] = at; }
    }
  }
  const path = [];
  for (let at = state.end; at; at = prev[at]) path.unshift(at);
  return path;
}

// Would the finished line survive if `id` fell?
function isCritical(state, id) {
  const r = state.regions[id];
  const keep = r.o; r.o = 'F';
  const broken = !railroad(state).complete;
  r.o = keep;
  return broken;
}

// Place up to `n` men on the first territory in `wanted` that has room; if none has, as near to
// the first choice as possible.
function place(state, side, wanted, n) {
  const want = wanted.filter(Boolean);
  let id = want.find((x) => room(state, x) > 0);
  if (!id) {
    const anchor = want[0];
    const open = REGION_IDS.filter((x) => state.regions[x].o === side && room(state, x) > 0);
    open.sort((a, b) => (anchor ? distance(a, anchor) - distance(b, anchor) : 0) || (enemiesOf(state, b).length - enemiesOf(state, a).length));
    id = open[0];
  }
  if (!id) return { type: 'endTurn' };
  return { type: 'place', region: id, n: Math.max(1, Math.min(Math.floor(n), state.toPlace, room(state, id))) };
}

// One troop move from a safe interior territory toward where men are needed.
function moveAction(state, side, wanted) {
  if (state.movesLeft < 1) return null;
  let src = null;
  for (const id of REGION_IDS) {
    const r = state.regions[id];
    if (r.o !== side || r.t < 3 || enemiesOf(state, id).length) continue;
    if (src === null || r.t > state.regions[src].t) src = id;
  }
  if (!src) return null;
  const linked = reach(state, src, side);
  const dest = wanted.find((id) => id && id !== src && linked.has(id) && room(state, id) > 0);
  if (!dest) return null;
  return { type: 'move', from: src, to: dest, n: Math.min(state.regions[src].t - 1, room(state, dest)) };
}

// Should `from` open fire on `to`? Enough guns for this shootout, and enough men around to finish the job.
function worthAttacking(state, from, to, { bold = false } = {}) {
  const R = state.regions;
  if (R[from].t < 2) return false;
  const size = attackSizes(state, from, to);
  const around = REGIONS[to].adj.filter((a) => R[a].o === R[from].o).reduce((s, a) => s + R[a].t - 1, 0);
  if (size.atk >= 3 && R[to].t <= 2) return true;
  const edge = size.atk - size.def - (size.shield ? 1 : 0);
  if (bold) return edge >= 0 && around >= R[to].t;
  // An even fight is worth it only as part of a massed assault that can be seen through.
  return (edge >= 1 && around >= R[to].t + 2) || (edge >= 0 && around >= 1.6 * R[to].t + 2);
}

// ---- Railmen: drive a corridor to the Pacific and keep it standing --------------------------
function railmen(state) {
  const R = state.regions;
  const route = plannedRoute(state);
  const target = route.find((id) => R[id].o !== 'R') || null;
  const exposed = REGION_IDS.filter((id) => R[id].o === 'R' && enemiesOf(state, id).length);
  const onRoute = new Set(route);

  let thrust = target;   // the enemy territory to hit next
  let bases = target ? REGIONS[target].adj.filter((a) => R[a].o === 'R').sort(byMenDesc(state)) : [];
  if (target && !bases.length) {
    // Cut off from the route (the terminus itself has fallen): fight back toward it from the nearest stack.
    const near = exposed.slice().sort((a, b) => (distance(a, target) - distance(b, target)) || (R[b].t - R[a].t))[0];
    if (near) {
      thrust = enemiesOf(state, near).sort((a, b) => (distance(a, target) - distance(b, target)) || (R[a].t - R[b].t))[0];
      bases = REGIONS[thrust].adj.filter((a) => R[a].o === 'R').sort(byMenDesc(state));
    }
  }

  // Home territory the Frontiersmen have overrun: take it back before pushing on.
  const invaded = REGION_IDS.filter((id) => R[id].o === 'F' && REGIONS[id].side === 'R').sort((a, b) => R[a].t - R[b].t);
  const liberators = invaded.length ? REGIONS[invaded[0]].adj.filter((a) => R[a].o === 'R').sort(byMenDesc(state)) : [];

  // Men each exposed territory should keep at home. Links of the line matter most.
  const guard = (id) => (onRoute.has(id) ? (state.line.complete ? 1.15 : 0.8) : 0.6);
  const deficit = (id) => Math.min(CONFIG.maxGarrison, Math.ceil(threat(state, id) * guard(id)) + 1) - R[id].t;
  const needy = exposed.filter((id) => deficit(id) > 0)
    .sort((a, b) => (deficit(b) + (onRoute.has(b) ? 2 : 0)) - (deficit(a) + (onRoute.has(a) ? 2 : 0)));

  if (state.phase === 'reinforce') {
    if (state.line.complete) {
      const links = exposed.filter((id) => onRoute.has(id) && isCritical(state, id));
      const pool = (links.length ? links : exposed).slice().sort((a, b) => (R[a].t - threat(state, a)) - (R[b].t - threat(state, b)));
      return place(state, 'R', pool, 2);
    }
    // Shore up first, but always keep a share of the turn's men for the advance.
    const forDefence = state.toPlace - Math.ceil(income(state, 'R').total * 0.45);
    const short = needy.filter((id) => !bases.includes(id));
    if (liberators.length && forDefence > 0) return place(state, 'R', liberators, forDefence);
    if (short.length && forDefence > 0) return place(state, 'R', short, Math.min(forDefence, deficit(short[0])));
    return place(state, 'R', [...bases, ...route.filter((id) => R[id].o === 'R').reverse()], state.toPlace);
  }

  if (state.phase === 'attack' && state.attacks < MAX_ATTACKS) {
    for (const lost of invaded) for (const from of REGIONS[lost].adj.filter((a) => R[a].o === 'R').sort(byMenDesc(state))) {
      if (worthAttacking(state, from, lost, { bold: true })) return { type: 'attack', from, to: lost };
    }
    if (thrust) for (const from of bases) if (worthAttacking(state, from, thrust, { bold: state.line.complete })) return { type: 'attack', from, to: thrust };
    // Clear weak garrisons sitting on the flank of the line.
    if (!state.line.complete) {
      let pick = null;
      for (const from of exposed) {
        if (R[from].t < 6) continue;
        for (const to of enemiesOf(state, from)) {
          if (R[from].t - 1 < 2 * R[to].t + (REGIONS[to].fort ? 2 : 1)) continue;
          if (!REGIONS[to].adj.some((x) => onRoute.has(x) && R[x].o === 'R')) continue;
          if (!pick || R[to].t > R[pick.to].t) pick = { type: 'attack', from, to };
        }
      }
      if (pick) return pick;
    }
  }
  return moveAction(state, 'R', [...needy, ...bases]) || { type: 'endTurn' };
}

// ---- Frontiersmen: hold the passes, and cut the line wherever it is thin --------------------
function frontiersmen(state) {
  const R = state.regions;
  const rr = railroad(state);
  const route = plannedRoute(state);
  const ahead = route.filter((id) => R[id].o !== 'R');           // what the Railmen still need, nearest first
  const target = ahead[0] || null;
  const exposed = REGION_IDS.filter((id) => R[id].o === 'F' && enemiesOf(state, id).length);
  const track = new Set(rr.path);
  const deficit = (id) => Math.min(CONFIG.maxGarrison, Math.ceil(threat(state, id) * 0.75) + 1) - R[id].t;

  // Places to hit the Railmen.
  const strikes = [];
  for (const from of exposed) for (const to of enemiesOf(state, from)) {
    if (isSafe(to)) continue;
    const onTrack = track.has(to);
    const critical = state.line.complete && onTrack && isCritical(state, to);
    let want = 0;
    if (critical) want += 6; else if (onTrack) want += 2;
    if (REGIONS[to].side === 'F') want += 1;      // frontier land to take back
    if (to === state.start) want += 2;
    strikes.push({ from, to, want, critical });
  }
  const massAt = (to) => REGIONS[to].adj.filter((a) => R[a].o === 'F').reduce((s, a) => s + R[a].t - 1, 0);

  if (state.phase === 'reinforce') {
    if (state.line.complete && strikes.length) {
      // All hands to wherever the line is easiest to break.
      const score = (s) => massAt(s.to) + state.toPlace - R[s.to].t + s.want;
      const best = strikes.slice().sort((a, b) => score(b) - score(a))[0];
      const stagers = REGIONS[best.to].adj.filter((a) => R[a].o === 'F').sort(byMenDesc(state));
      return place(state, 'F', stagers, state.toPlace);
    }
    const weight = (id) => deficit(id) + (id === target ? 3 : 0) + (REGIONS[id].fort ? 1 : 0);
    const needy = exposed.filter((id) => deficit(id) > 0).sort((a, b) => weight(b) - weight(a));
    if (needy.length) return place(state, 'F', needy, Math.max(1, deficit(needy[0])));
    // Nothing is short: deepen the next few territories on the Railmen's road, then mass to strike.
    const depth = ahead.slice(0, 3).filter((id) => R[id].o === 'F' && R[id].t < 6);
    if (depth.length) return place(state, 'F', depth, 6 - R[depth[0]].t);
    const staging = strikes.slice().sort((a, b) => (b.want * 3 + R[b.from].t - R[b.to].t) - (a.want * 3 + R[a.from].t - R[a.to].t))[0];
    return place(state, 'F', [staging && staging.from, ...exposed.slice().sort(byMenDesc(state)), ...ahead], state.toPlace);
  }

  if (state.phase === 'attack' && state.attacks < MAX_ATTACKS) {
    let pick = null, top = -Infinity;
    for (const s of strikes) {
      if (!worthAttacking(state, s.from, s.to, { bold: s.critical })) continue;
      if (!s.critical && s.want === 0 && R[s.from].t - 1 - R[s.to].t < 3) continue;
      const size = attackSizes(state, s.from, s.to);
      // Do not strip the garrison the Railmen are about to hit, unless the line is already finished.
      if (!s.critical && s.from === target && R[s.from].t - size.atk < 3) continue;
      const v = size.atk - size.def + s.want;
      if (v > top) { top = v; pick = { type: 'attack', from: s.from, to: s.to }; }
    }
    if (pick) return pick;
  }
  const wanted = exposed.slice().sort((a, b) => deficit(b) - deficit(a));
  return moveAction(state, 'F', wanted) || { type: 'endTurn' };
}

// The next action for whichever side is to move.
export function aiAction(state) {
  if (state.winner || state.battle) return null;
  const action = state.active === 'R' ? railmen(state) : frontiersmen(state);
  if (action.type === 'endTurn' && state.phase === 'reinforce') {
    // Nothing sensible found but men remain: put them anywhere there is room.
    return place(state, state.active, REGION_IDS.filter((id) => state.regions[id].o === state.active), state.toPlace);
  }
  return action;
}

// For a player whose clock ran out: place what is left sensibly and pass, without attacking.
export function aiFinishTurn(state, apply) {
  let guard = 80;
  while (!state.winner && !state.battle && state.phase === 'reinforce' && guard-- > 0) {
    const a = aiAction(state);
    if (!a || a.type !== 'place') break;
    apply(a);
  }
  if (!state.winner && !state.battle && state.phase !== 'reinforce') apply({ type: 'endTurn' });
}
