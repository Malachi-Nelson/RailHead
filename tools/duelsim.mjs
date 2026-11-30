// Computer gunman against computer gunman, with no graphics: checks that the street AI always
// finishes a fight and measures how well it shoots.   Usage: node tools/duelsim.mjs [fights] [atkLevel] [defLevel]
import { makeArena, rayCover, rayBody } from '../webapp/shared/arena.js';
import { newDuel, duelFire, duelHit, duelEnd, duelResult, fightOut } from '../webapp/shared/duelrules.js';
import { createBrain } from '../webapp/js/duel/brain.js';
import { makeRng } from '../webapp/shared/rng.js';
import { REGIONS, REGION_IDS } from '../webapp/shared/map.js';
import { CONFIG } from '../webapp/shared/config.js';

export function botDuel({ seed, place, atk = 6, def = 6, levels = { atk: 'normal', def: 'normal' } }) {
  const region = REGIONS[place];
  const arena = makeArena(place, region.biome, !!region.fort);
  const rand = makeRng(seed);
  const d = newDuel({ atk, def, shield: false });
  const D = CONFIG.duel, dt = 1 / 30;
  const side = {};
  for (const role of ['atk', 'def']) side[role] = { brain: createBrain({ arena, role, level: levels[role], rand, spawn: arena.spawns[role] }), cock: D.cockMs, invuln: 0, shots: 0, hits: 0 };
  let timeLeft = D.seconds, grace = -1, steps = 0;
  while (!d.over) {
    steps++;
    for (const role of ['atk', 'def']) {
      const me = side[role], other = role === 'atk' ? 'def' : 'atk', them = side[other];
      me.cock = Math.min(D.cockMs, me.cock + dt * 1000); me.invuln = Math.max(0, me.invuln - dt * 1000);
      if (d.men[role] <= 0) continue;
      me.brain.update(dt, {
        foe: them.brain, live: true, timeLeft, total: D.seconds, bullets: d.bullets[role], ready: me.cock >= D.cockMs,
        fire: (o, dir) => {
          if (!duelFire(d, role)) return;
          me.cock = 0; me.shots++;
          const tb = rayBody(o, dir, them.brain.x, them.brain.z, them.brain.low);
          if (tb < rayCover(arena, o, dir).t && them.invuln <= 0) { me.hits++; duelHit(d, other); them.invuln = D.invulnMs; them.brain.hurt(); }
        },
      });
    }
    timeLeft -= dt;
    if (d.bullets.atk <= 0 && d.bullets.def <= 0) duelEnd(d, 'spent');
    else if (d.bullets.atk <= 0) { if (grace < 0) grace = D.graceMs / 1000; grace -= dt; if (grace <= 0) duelEnd(d, 'spent'); }
    if (timeLeft <= 0 && !d.over) { const left = { atk: d.bullets.atk, def: d.bullets.def }; fightOut(d, rand); duelEnd(d, 'time'); return { ...duelResult(d), timedOut: true, left, side, seconds: D.seconds }; }
  }
  return { ...duelResult(d), timedOut: false, left: { atk: d.bullets.atk, def: d.bullets.def }, side, seconds: D.seconds - timeLeft };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] || 400), levels = { atk: process.argv[3] || 'normal', def: process.argv[4] || 'normal' };
  const places = REGION_IDS.filter((id) => REGIONS[id].side === 'F');
  const tot = { atkShots: 0, atkHits: 0, defShots: 0, defHits: 0, timeouts: 0, secs: 0, atkLost: 0, defLost: 0, cleared: 0, unfired: 0 };
  for (let i = 0; i < n; i++) {
    const r = botDuel({ seed: 1000 + i * 31, place: places[i % places.length], atk: 6, def: 6, levels });
    tot.atkShots += r.side.atk.shots; tot.atkHits += r.side.atk.hits; tot.defShots += r.side.def.shots; tot.defHits += r.side.def.hits;
    tot.timeouts += r.timedOut ? 1 : 0; tot.secs += r.seconds; tot.atkLost += r.atkLost; tot.defLost += r.defLost; tot.cleared += r.defLost === 6 ? 1 : 0;
    tot.unfired += r.timedOut ? r.left.atk + r.left.def : 0;
  }
  const pct = (a, b) => (b ? (100 * a / b).toFixed(0) + '%' : '-');
  console.log(`${n} fights, 6 against 6, attacker ${levels.atk} / defender ${levels.def}`);
  console.log(`attacker: ${(tot.atkShots / n).toFixed(1)} shots a fight, ${pct(tot.atkHits, tot.atkShots)} hit;  defender: ${(tot.defShots / n).toFixed(1)} shots, ${pct(tot.defHits, tot.defShots)} hit`);
  console.log(`average losses: attackers ${(tot.atkLost / n).toFixed(2)}, defenders ${(tot.defLost / n).toFixed(2)}; street cleared in ${pct(tot.cleared, n)}`);
  console.log(`average length ${(tot.secs / n).toFixed(1)}s; ran out the clock in ${pct(tot.timeouts, n)} (with ${(tot.unfired / Math.max(1, tot.timeouts)).toFixed(1)} rounds unfired)`);
}
