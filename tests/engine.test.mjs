import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, act, resolveBattle, income, railroad, reach, ownedBy, attackSizes, isSafe, EAST_PORTS, WEST_PORTS, FORTS, room } from '../webapp/shared/engine.js';
import { REGIONS, REGION_IDS } from '../webapp/shared/map.js';
import { CONFIG } from '../webapp/shared/config.js';
import { aiAction, aiFinishTurn, plannedRoute } from '../webapp/shared/ai.js';
import { newDuel, duelFire, duelHit, duelResult, autoDuel } from '../webapp/shared/duelrules.js';
import { makeRng } from '../webapp/shared/rng.js';
import { playOut } from '../tools/sim.mjs';

const placeAll = (s) => { while (s.phase === 'reinforce') { const a = aiAction(s); assert.equal(act(s, s.active, a).ok, true); } };
const give = (s, id, side, men) => { s.regions[id] = { o: side, t: men }; };

test('map: 43 territories, symmetric borders, the four forts wall off the far West', () => {
  assert.equal(REGION_IDS.length, 43);
  for (const id of REGION_IDS) for (const a of REGIONS[id].adj) assert.ok(REGIONS[a].adj.includes(id), `${id}-${a}`);
  assert.equal(EAST_PORTS.length, 9); assert.equal(WEST_PORTS.length, 4); assert.deepEqual(FORTS.sort(), ['CO', 'NM', 'WY', 'YS']);
  // Without passing through a fort territory, no route from any eastern port reaches any Pacific port.
  for (const from of EAST_PORTS) {
    const seen = new Set([from]); const q = [from];
    while (q.length) for (const n of REGIONS[q.pop()].adj) if (!seen.has(n) && !REGIONS[n].fort) { seen.add(n); q.push(n); }
    for (const w of WEST_PORTS) assert.ok(!seen.has(w), `${from} reaches ${w} around the forts`);
  }
});

test('setup: random termini on opposite coasts, Railmen east, Frontiersmen west, same seed same game', () => {
  const starts = new Set(), ends = new Set();
  for (let seed = 1; seed <= 200; seed++) {
    const s = newGame({ seed });
    assert.ok(EAST_PORTS.includes(s.start)); assert.ok(WEST_PORTS.includes(s.end));
    starts.add(s.start); ends.add(s.end);
    assert.equal(s.regions[s.start].o, 'R'); assert.equal(s.regions[s.end].o, 'F');
    assert.equal(s.active, 'R'); assert.equal(s.phase, 'reinforce'); assert.equal(s.toPlace, income(s, 'R').total);
    for (const id of REGION_IDS) assert.ok(s.regions[id].t >= 1 && s.regions[id].t <= CONFIG.maxGarrison);
  }
  assert.equal(starts.size, 9); assert.equal(ends.size, 4);
  assert.deepEqual(newGame({ seed: 77 }), newGame({ seed: 77 }));
});

test('reinforce: must place before fighting, own land only, twelve men at most', () => {
  const s = newGame({ seed: 3 });
  assert.equal(act(s, 'F', { type: 'place', region: 'KS', n: 1 }).ok, false, 'not your turn');
  assert.equal(act(s, 'R', { type: 'attack', from: 'MO', to: 'KS' }).ok, false, 'place first');
  assert.equal(act(s, 'R', { type: 'endTurn' }).ok, false);
  assert.equal(act(s, 'R', { type: 'place', region: 'KS', n: 1 }).ok, false, 'enemy land');
  assert.equal(act(s, 'R', { type: 'place', region: 'MO', n: 99 }).ok, false);
  assert.equal(act(s, 'R', { type: 'place', region: 'MO', n: 0 }).ok, false);
  assert.equal(act(s, 'R', { type: 'place', region: 'MO', n: 1.5 }).ok, false);
  s.regions.MO.t = 11;
  assert.equal(act(s, 'R', { type: 'place', region: 'MO', n: 2 }).ok, false, 'over the cap');
  assert.equal(act(s, 'R', { type: 'place', region: 'MO', n: 1 }).ok, true);
  const left = s.toPlace;
  assert.equal(act(s, 'R', { type: 'place', region: 'IA', n: left }).ok, true);
  assert.equal(s.phase, 'attack');
});

test('attack: six chambers at most, one man stays home, a hit drops a man, survivors walk in', () => {
  const s = newGame({ seed: 3 }); placeAll(s);
  give(s, 'MO', 'R', 10); give(s, 'KS', 'F', 4);
  assert.deepEqual(attackSizes(s, 'MO', 'KS'), { atk: 6, def: 4, shield: false });
  assert.equal(act(s, 'R', { type: 'attack', from: 'MO', to: 'CO' }).ok, false, 'not adjacent');
  assert.equal(act(s, 'R', { type: 'attack', from: 'MO', to: 'IL' }).ok, false, 'own land');
  assert.equal(act(s, 'R', { type: 'attack', from: 'MO', to: 'KS' }).ok, true);
  assert.equal(s.battle.atk, 6); assert.equal(s.battle.def, 4);
  assert.equal(act(s, 'R', { type: 'endTurn' }).ok, false, 'shootout pending');
  const out = resolveBattle(s, { atkLost: 2, defLost: 4 });
  assert.equal(out.took, true);
  assert.deepEqual(s.regions.KS, { o: 'R', t: 4 });   // 6 went in, 2 fell, 4 walk in
  assert.equal(s.regions.MO.t, 4);                     // 10 - 6
  assert.equal(s.battle, null);
});

test('attack: a repulsed attack costs men and changes nothing else; results are clamped', () => {
  const s = newGame({ seed: 3 }); placeAll(s);
  give(s, 'MO', 'R', 5); give(s, 'KS', 'F', 9);
  act(s, 'R', { type: 'attack', from: 'MO', to: 'KS' });
  assert.deepEqual([s.battle.atk, s.battle.def], [4, 6]);
  const out = resolveBattle(s, { atkLost: 99, defLost: -3 });
  assert.equal(out.took, false);
  assert.deepEqual(s.regions.MO, { o: 'R', t: 1 }); assert.deepEqual(s.regions.KS, { o: 'F', t: 9 });
  assert.equal(act(s, 'R', { type: 'attack', from: 'MO', to: 'KS' }).ok, false, 'one man cannot attack');
  // Both sides wiped at once: the last defender stands.
  give(s, 'MO', 'R', 3); give(s, 'KS', 'F', 2);
  act(s, 'R', { type: 'attack', from: 'MO', to: 'KS' });
  resolveBattle(s, { atkLost: 2, defLost: 2 });
  assert.deepEqual(s.regions.KS, { o: 'F', t: 1 }); assert.equal(s.regions.MO.t, 1);
});

test('forts: the wall soaks up a hit in the first assault each turn only', () => {
  const s = newGame({ seed: 3 }); placeAll(s);
  give(s, 'KS', 'R', 12); give(s, 'CO', 'F', 6);
  assert.equal(attackSizes(s, 'KS', 'CO').shield, true);
  act(s, 'R', { type: 'attack', from: 'KS', to: 'CO' });
  assert.equal(s.battle.shield, true);
  resolveBattle(s, { atkLost: 1, defLost: 1 });
  assert.equal(attackSizes(s, 'KS', 'CO').shield, false);
  act(s, 'R', { type: 'attack', from: 'KS', to: 'CO' });
  assert.equal(s.battle.shield, false);
  resolveBattle(s, { atkLost: 0, defLost: 0 });
  act(s, 'R', { type: 'endTurn' });
  assert.equal(s.walls.length, 0, 'walls stand again next turn');
  const d = newDuel({ atk: 3, def: 2, shield: true });
  assert.deepEqual(duelHit(d, 'def'), { absorbed: true, wiped: false });
  assert.equal(d.men.def, 2);
  duelHit(d, 'def'); assert.equal(d.men.def, 1);
});

test('homeland: the Frontiersmen cannot attack the States', () => {
  const s = newGame({ seed: 3 }); placeAll(s); act(s, 'R', { type: 'endTurn' }); placeAll(s);
  give(s, 'KS', 'F', 12); give(s, 'MO', 'R', 1);
  assert.equal(isSafe('MO'), true); assert.equal(isSafe('KS'), false);
  const r = act(s, 'F', { type: 'attack', from: 'KS', to: 'MO' });
  assert.equal(r.ok, false); assert.match(r.error, /beyond the reach/);
});

test('moving men: one move a turn, through own land only, never emptying or overfilling', () => {
  const s = newGame({ seed: 3 }); placeAll(s);
  give(s, 'NY', 'R', 8); give(s, 'MO', 'R', 3);
  assert.equal(act(s, 'R', { type: 'move', from: 'NY', to: 'KS', n: 2 }).ok, false);
  assert.equal(act(s, 'R', { type: 'move', from: 'NY', to: 'MO', n: 8 }).ok, false, 'one stays');
  give(s, 'MO', 'R', 10);
  assert.equal(act(s, 'R', { type: 'move', from: 'NY', to: 'MO', n: 3 }).ok, false, 'over the cap');
  assert.equal(act(s, 'R', { type: 'move', from: 'NY', to: 'MO', n: 2 }).ok, true);
  assert.equal(s.regions.MO.t, 12); assert.equal(s.regions.NY.t, 6); assert.equal(s.phase, 'move');
  assert.equal(act(s, 'R', { type: 'move', from: 'NY', to: 'PA', n: 1 }).ok, false, 'second move');
  assert.equal(act(s, 'R', { type: 'attack', from: 'MO', to: 'KS' }).ok, false, 'fighting is over');
  // An island of your own land is not reachable.
  const t = newGame({ seed: 3 }); placeAll(t);
  give(t, 'UT', 'R', 5);
  assert.equal(reach(t, 'UT').has('MO'), false);
  assert.equal(act(t, 'R', { type: 'move', from: 'UT', to: 'MO', n: 1 }).ok, false);
});

test('railroad: the chain must be unbroken from terminus to terminus', () => {
  const s = newGame({ seed: 5 });
  const route = plannedRoute(s);
  assert.equal(route[0], s.start); assert.equal(route.at(-1), s.end);
  assert.equal(railroad(s).complete, false);
  const west = route.filter((id) => s.regions[id].o === 'F');
  for (const id of west.slice(0, -1)) give(s, id, 'R', 2);
  let rr = railroad(s);
  assert.equal(rr.complete, false); assert.equal(rr.gap, 1); assert.equal(rr.railhead, west.at(-2));
  give(s, west.at(-1), 'R', 2);
  rr = railroad(s);
  assert.equal(rr.complete, true); assert.equal(rr.path[0], s.start); assert.equal(rr.path.at(-1), s.end);
  for (let i = 1; i < rr.path.length; i++) assert.ok(REGIONS[rr.path[i - 1]].adj.includes(rr.path[i]));
});

test('victory: the Railmen win by holding the finished line for three turns', () => {
  const s = newGame({ seed: 5 }); placeAll(s);
  const west = plannedRoute(s).filter((id) => s.regions[id].o === 'F');
  for (const id of west.slice(0, -1)) give(s, id, 'R', 12);
  const last = west.at(-1), from = west.at(-2) || REGIONS[last].adj.find((a) => s.regions[a].o === 'R');
  give(s, last, 'F', 1);
  act(s, 'R', { type: 'attack', from, to: last });
  const ev = resolveBattle(s, { atkLost: 0, defLost: 1 }).events;
  assert.ok(ev.some((e) => e.k === 'lineDone')); assert.equal(s.line.complete, true); assert.equal(s.line.held, 0);
  for (let i = 1; i <= 3; i++) {
    assert.equal(s.winner, null);
    act(s, 'R', { type: 'endTurn' });
    aiFinishTurn(s, (a) => act(s, 'F', a));            // Frontiersmen place and pass
    if (i < 3) { assert.equal(s.line.held, i); placeAll(s); }
  }
  assert.equal(s.winner, 'R'); assert.equal(s.winReason, 'line');
});

test('victory: cutting the line resets the count', () => {
  const s = newGame({ seed: 5 }); placeAll(s);
  const west = plannedRoute(s).filter((id) => s.regions[id].o === 'F');
  for (const id of west) give(s, id, 'R', 2);
  s.line.complete = true; s.line.held = 2;
  act(s, 'R', { type: 'endTurn' }); placeAll(s);
  const link = west.find((id) => REGIONS[id].adj.some((a) => s.regions[a].o === 'F'));
  const from = REGIONS[link].adj.find((a) => s.regions[a].o === 'F');
  give(s, from, 'F', 8); give(s, link, 'R', 1);
  act(s, 'F', { type: 'attack', from, to: link });
  const ev = resolveBattle(s, { atkLost: 0, defLost: 1 }).events;
  assert.ok(ev.some((e) => e.k === 'lineCut'));
  assert.equal(s.line.complete, false); assert.equal(s.line.held, 0);
  act(s, 'F', { type: 'endTurn' });
  assert.equal(s.winner, null);
});

test('victory: the Frontiersmen win when the funding runs out after the last turn', () => {
  const s = newGame({ seed: 9, rules: { turnLimit: 3 } });
  for (let i = 0; i < 6; i++) { assert.equal(s.winner, null); aiFinishTurn(s, (a) => act(s, s.active, a)); }
  assert.equal(s.winner, 'F'); assert.equal(s.winReason, 'funding'); assert.equal(s.turn, 3);
  assert.equal(act(s, 'R', { type: 'endTurn' }).ok, false);
});

test('resigning hands the match to the other side', () => {
  const s = newGame({ seed: 9 });
  assert.equal(act(s, 'F', { type: 'resign' }).ok, true);
  assert.equal(s.winner, 'R'); assert.equal(s.winReason, 'resign');
});

test('shootout bookkeeping: bullets are men, dead men take unfired rounds with them', () => {
  const d = newDuel({ atk: 6, def: 2, shield: false });
  assert.equal(duelFire(d, 'atk'), true); assert.equal(d.bullets.atk, 5);
  duelHit(d, 'atk'); assert.equal(d.men.atk, 5); assert.equal(d.bullets.atk, 5);   // the spent man fell
  duelHit(d, 'atk'); assert.equal(d.bullets.atk, 4);
  duelHit(d, 'def'); const last = duelHit(d, 'def');
  assert.equal(last.wiped, true); assert.equal(d.over, true); assert.equal(d.reason, 'cleared');
  assert.equal(duelFire(d, 'atk'), false);
  assert.deepEqual(duelResult(d), { atkLost: 2, defLost: 2, reason: 'cleared' });
  const rand = makeRng(42);
  for (let i = 0; i < 2000; i++) {
    const b = { atk: 1 + (i % 6), def: 1 + ((i * 7) % 6), shield: i % 3 === 0 };
    const r = autoDuel(b, rand);
    assert.ok(r.atkLost >= 0 && r.atkLost <= b.atk && r.defLost >= 0 && r.defLost <= b.def);
  }
});

test('fuzz: random play never breaks the rules of the board', () => {
  const rand = makeRng(2024);
  const pick = (xs) => xs[Math.floor(rand() * xs.length)];
  for (let g = 0; g < 30; g++) {
    const s = newGame({ seed: 1000 + g, rules: { turnLimit: 25 } });
    for (let step = 0; step < 1500 && !s.winner; step++) {
      const side = rand() < 0.9 ? s.active : (s.active === 'R' ? 'F' : 'R');
      const kinds = ['place', 'attack', 'attack', 'move', 'endAttack', 'endTurn', 'junk'];
      const k = pick(kinds);
      let a = { type: k };
      if (k === 'place') a = { type: k, region: pick(REGION_IDS), n: 1 + Math.floor(rand() * 4) };
      if (k === 'attack') { const from = pick(REGION_IDS); a = { type: k, from, to: pick(REGIONS[from].adj) }; }
      if (k === 'move') a = { type: k, from: pick(REGION_IDS), to: pick(REGION_IDS), n: 1 + Math.floor(rand() * 5) };
      act(s, side, a);
      if (s.battle) resolveBattle(s, autoDuel(s.battle, rand));
      if (s.phase === 'reinforce' && rand() < 0.3) placeAll(s);
      for (const id of REGION_IDS) {
        const r = s.regions[id];
        assert.ok(r.o === 'R' || r.o === 'F'); assert.ok(Number.isInteger(r.t) && r.t >= 1 && r.t <= CONFIG.maxGarrison, `${id} has ${r.t}`);
        if (isSafe(id)) assert.equal(r.o, 'R');
        assert.ok(room(s, id) >= 0);
      }
      assert.equal(s.line.complete, railroad(s).complete);
      assert.equal(ownedBy(s, 'R').length + ownedBy(s, 'F').length, 43);
    }
  }
});

test('bots: whole matches finish legally, and both sides can win', () => {
  let r = 0, f = 0;
  for (let i = 1; i <= 40; i++) { const o = playOut(i * 104729); if (o.winner === 'R') r++; else f++; assert.ok(o.turn <= CONFIG.turnLimit); }
  assert.ok(r >= 8 && f >= 8, `Railmen ${r}, Frontiersmen ${f}`);
});
