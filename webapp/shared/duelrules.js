// The bookkeeping of one shootout, shared by the browser (fights against AI gunmen), the server
// (live fights between two players) and the dice-free auto-resolver.
//
// Each side brings up to six men; every man carries one chambered round. A hit drops one man.
// Dead men take their unfired rounds with them. A fort's wall soaks up the first hit on its garrison.
import { CONFIG } from './config.js';

export function newDuel({ atk, def, shield }) {
  return {
    atk0: atk, def0: def,
    men: { atk, def },
    bullets: { atk, def },
    shield: shield ? CONFIG.fortShield : 0,
    over: false,
    reason: null, // 'cleared' | 'repulsed' | 'spent' | 'time' | 'left'
  };
}

// A side pulls the trigger. Returns false if it had nothing to fire.
export function duelFire(d, side) {
  if (d.over || d.men[side] <= 0 || d.bullets[side] <= 0) return false;
  d.bullets[side]--;
  return true;
}

// A round lands on `target` ('atk' | 'def'). Returns what happened, or null if it could not land.
export function duelHit(d, target) {
  if (d.over || d.men[target] <= 0) return null;
  if (target === 'def' && d.shield > 0) { d.shield--; return { absorbed: true, wiped: false }; }
  d.men[target]--;
  d.bullets[target] = Math.min(d.bullets[target], d.men[target]);
  const wiped = d.men[target] === 0;
  if (wiped) duelEnd(d, target === 'def' ? 'cleared' : 'repulsed');
  return { absorbed: false, wiped };
}

export function duelEnd(d, reason) {
  if (!d.over) { d.over = true; d.reason = reason; }
}

export const duelSpent = (d) => d.bullets.atk <= 0 && d.bullets.def <= 0;

export function duelResult(d) {
  return { atkLost: d.atk0 - d.men.atk, defLost: d.def0 - d.men.def, reason: d.reason };
}

// Let the men still standing finish the fight on their own. `rand` returns [0, 1).
// Used when the clock runs out, and to settle whole fights nobody plays in person.
export function fightOut(d, rand, odds = CONFIG.auto) {
  let guard = 64;
  while (!d.over && guard-- > 0) {
    const a = d.bullets.atk > 0, b = d.bullets.def > 0;
    if (!a && !b) break;
    const atkShoots = a && (!b || rand() < 0.5);
    if (atkShoots) {
      duelFire(d, 'atk');
      if (rand() < odds.atkHit) duelHit(d, 'def');
    } else {
      duelFire(d, 'def');
      if (rand() < odds.defHit) duelHit(d, 'atk');
    }
    // Attackers with empty guns fall back; the garrison gets one parting shot.
    if (!d.over && d.bullets.atk <= 0 && d.bullets.def > 0) {
      duelFire(d, 'def');
      if (rand() < odds.defHit * 0.6) duelHit(d, 'atk');
      break;
    }
  }
  duelEnd(d, 'spent');
  return duelResult(d);
}

// Settle a whole fight with no one at the trigger.
export function autoDuel(battle, rand, odds = CONFIG.auto) {
  return fightOut(newDuel(battle), rand, odds);
}
