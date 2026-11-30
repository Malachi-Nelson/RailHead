// Plays whole matches bot-against-bot with dice-free auto-resolved shootouts, to sanity-check the
// rules and the numbers in webapp/shared/config.js.   Usage: npm run sim -- [games] [atkHit] [defHit]
import { newGame, act, resolveBattle, ownedBy, railroad } from '../webapp/shared/engine.js';
import { aiAction } from '../webapp/shared/ai.js';
import { autoDuel } from '../webapp/shared/duelrules.js';
import { makeRng } from '../webapp/shared/rng.js';
import { CONFIG } from '../webapp/shared/config.js';

export function playOut(seed, odds = CONFIG.auto, rules = {}) {
  const state = newGame({ seed, rules });
  const rand = makeRng(seed ^ 0x5bd1e995);
  let steps = 0, battles = 0, firstDone = null, cuts = 0, lowR = 99;
  while (!state.winner) {
    if (++steps > 200000) throw new Error(`seed ${seed}: no end after ${steps} steps`);
    const a = aiAction(state);
    const res = act(state, state.active, a);
    if (!res.ok) throw new Error(`seed ${seed}: AI made an illegal move ${JSON.stringify(a)}: ${res.error}`);
    if (state.battle) {
      battles++;
      const out = resolveBattle(state, autoDuel(state.battle, rand, odds));
      for (const e of out.events) { if (e.k === 'lineDone' && firstDone === null) firstDone = state.turn; if (e.k === 'lineCut') cuts++; }
      lowR = Math.min(lowR, ownedBy(state, 'R').length);
    }
  }
  return { winner: state.winner, reason: state.winReason, turn: state.turn, battles, firstDone, cuts, lowR,
    held: { R: ownedBy(state, 'R').length, F: ownedBy(state, 'F').length }, gap: railroad(state).gap, start: state.start, end: state.end };
}

// Deep-merge overrides into the shared CONFIG so a tuning idea can be tried without editing files:
//   npm run sim -- 300 '{"income":{"R":{"base":3}}}'
function merge(into, from) {
  for (const [k, v] of Object.entries(from)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) merge(into[k] ??= {}, v); else into[k] = v;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const games = Number(process.argv[2] || 200);
  if (process.argv[3]) merge(CONFIG, JSON.parse(process.argv[3]));
  const odds = CONFIG.auto;
  const out = [];
  const t0 = Date.now();
  for (let i = 1; i <= games; i++) out.push(playOut(i * 7919, odds));
  const rw = out.filter((o) => o.winner === 'R');
  const med = (xs) => { const s = xs.slice().sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
  const avg = (xs) => (xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1) : '-');
  console.log(`${games} games in ${((Date.now() - t0) / 1000).toFixed(1)}s, hit odds attacker ${odds.atkHit} / defender ${odds.defHit}`);
  console.log(`Railmen win ${(100 * rw.length / games).toFixed(0)}%   Frontiersmen win ${(100 * (games - rw.length) / games).toFixed(0)}%`);
  console.log(`Railmen wins: median turn ${med(rw.map((o) => o.turn))}, fastest ${Math.min(...rw.map((o) => o.turn))}, slowest ${Math.max(...rw.map((o) => o.turn))}`);
  console.log(`line first completed: median turn ${med(out.filter((o) => o.firstDone).map((o) => o.firstDone))} (in ${out.filter((o) => o.firstDone).length} games); cut ${avg(out.map((o) => o.cuts))} times per game`);
  console.log(`shootouts per game: ${avg(out.map((o) => o.battles))}; per turn: ${(out.reduce((a, o) => a + o.battles, 0) / out.reduce((a, o) => a + o.turn, 0)).toFixed(1)}`);
  console.log(`games where the Railmen were ever pushed below 20 territories: ${out.filter((o) => o.lowR < 20).length}`);
  console.log(`at the end, when Frontiersmen win: Railmen hold ${avg(out.filter((o) => o.winner === 'F').map((o) => o.held.R))} territories, gap ${avg(out.filter((o) => o.winner === 'F').map((o) => o.gap))}`);
  const hist = {}; for (const o of rw) { const b = Math.floor((o.turn - 1) / 25) * 25 + 1; hist[`${b}-${b + 24}`] = (hist[`${b}-${b + 24}`] || 0) + 1; }
  console.log('Railmen wins by turn:', hist);
  const reasons = {}; for (const o of out) reasons[o.reason] = (reasons[o.reason] || 0) + 1;
  console.log('endings:', reasons);
}
