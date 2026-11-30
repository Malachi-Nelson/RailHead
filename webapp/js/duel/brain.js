// The computer gunman: he keeps cover between you and him, rises or steps out to shoot after a
// visible moment of aiming, ducks back, and now and then runs for better ground.
import { ARENA, clearLine, slide } from '../../shared/arena.js';

const LEVELS = {
  easy: { aim: 1.2, sigma: 0.052, hide: [1.7, 3.3], again: 0.1, react: 1.0 },
  normal: { aim: 0.88, sigma: 0.033, hide: [1.0, 2.4], again: 0.28, react: 0.6 },
  hard: { aim: 0.62, sigma: 0.021, hide: [0.6, 1.6], again: 0.45, react: 0.32 },
};

const eyeOf = (who) => [who.x, who.low ? ARENA.eyeLow : ARENA.eye, who.z];
const chestOf = (who) => [who.x, who.low ? 0.7 : 1.15, who.z];
const headOf = (who) => [who.x, who.low ? 1.0 : 1.6, who.z];

export function createBrain({ arena, role, level = 'normal', rand, spawn }) {
  const L = LEVELS[level] || LEVELS.normal;
  const covers = arena.boxes.filter((b) => b.h >= 1.1);
  const bot = { x: spawn.x, z: spawn.z, yaw: spawn.yaw, pitch: 0, low: false, aim: 0, speed: 0, state: 'go' };
  let cover = null, dest = null, peek = null, timer = 0, seen = 0, blind = 0, stuck = 0, fails = 0, shotsThisRise = 0, age = 0, checkT = 0, exposed = 0;

  const gauss = () => Math.sqrt(-2 * Math.log(1 - rand() * 0.999999)) * Math.cos(2 * Math.PI * rand());
  const free = (x, z) => Math.abs(x) < ARENA.halfW - 0.5 && Math.abs(z) < ARENA.halfL - 0.5
    && arena.boxes.every((b) => Math.abs(x - b.x) > b.w / 2 + ARENA.radius || Math.abs(z - b.z) > b.d / 2 + ARENA.radius);

  // Where to stand so `box` is between me and the foe.
  function hidePoint(box, foe) {
    let dx = box.x - foe.x, dz = box.z - foe.z; const len = Math.hypot(dx, dz) || 1; dx /= len; dz /= len;
    const reach = Math.abs(dx) * box.w / 2 + Math.abs(dz) * box.d / 2 + 0.72;
    return [box.x + dx * reach, box.z + dz * reach, dx, dz];
  }
  // What part of the foe can be hit from a given stance, if any.
  function target(foe, from) {
    const eye = from || eyeOf(bot);
    if (clearLine(arena, eye, chestOf(foe))) return chestOf(foe);
    if (clearLine(arena, eye, headOf(foe))) return headOf(foe);
    return null;
  }
  // The spots beside tall cover from which a shot is possible.
  function peekSpots(box, hp) {
    const px = -hp[3], pz = hp[2], half = Math.abs(px) * box.w / 2 + Math.abs(pz) * box.d / 2 + 0.8;
    return [1, -1].map((s) => [hp[0] + px * half * s, hp[1] + pz * half * s]).filter(([x, z]) => free(x, z));
  }
  // Could I get a shot at him from this piece of cover?
  function shotFrom(box, hp, foe) {
    if (box.h < 1.7) return !!target(foe, [hp[0], ARENA.eye, hp[1]]);
    return peekSpots(box, hp).some(([x, z]) => target(foe, [x, ARENA.eye, z]));
  }
  function chooseCover(foe, ctx) {
    const pressure = role === 'atk' ? Math.min(1, 1 - ctx.timeLeft / ctx.total + 0.15) : 0;
    const ideal = role === 'atk' ? 15 - pressure * 7 : 14;
    let best = null, top = -Infinity;
    for (const b of covers) {
      if (b === cover) continue;
      const hp = hidePoint(b, foe), [hx, hz] = hp;
      if (!free(hx, hz)) continue;
      const dFoe = Math.hypot(hx - foe.x, hz - foe.z);
      if (dFoe < 5.5) continue;
      const walk = Math.hypot(hx - bot.x, hz - bot.z);
      const own = role === 'atk' ? hz : -hz;                       // positive = my own half of the street
      const score = -walk * 0.45 - Math.abs(dFoe - ideal) * 0.5 + (role === 'def' ? own * 0.1 : 0)
        + (ctx.bullets > 0 && shotFrom(b, hp, foe) ? 5 : 0) + rand() * 2.5;
      if (score > top) { top = score; best = b; }
    }
    return best;
  }
  function relocate(foe, ctx) {
    const next = chooseCover(foe, ctx);
    if (!next) { bot.state = 'hide'; timer = 0.8; return; }
    cover = next; const h = hidePoint(cover, foe); dest = [h[0], h[1]];
    bot.state = 'go'; bot.low = false; bot.aim = 0; stuck = 0; fails = 0;
  }
  function stepToward(tx, tz, speed, dt) {
    const dx = tx - bot.x, dz = tz - bot.z, len = Math.hypot(dx, dz);
    if (len < 0.08) { bot.speed = 0; return true; }
    const step = Math.min(len, speed * dt);
    const [nx, nz] = slide(arena, bot.x, bot.z, (dx / len) * step, (dz / len) * step);
    const moved = Math.hypot(nx - bot.x, nz - bot.z);
    bot.x = nx; bot.z = nz; bot.speed = moved / Math.max(dt, 1e-4);
    if (moved < step * 0.35) stuck += dt; else stuck = Math.max(0, stuck - dt);
    return false;
  }
  const face = (tx, tz, dt, rate = 9) => {
    const want = Math.atan2(-(tx - bot.x), -(tz - bot.z));
    let d = want - bot.yaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    bot.yaw += d * Math.min(1, dt * rate);
  };

  bot.hurt = () => { bot.state = 'hurt'; timer = 0.55; bot.aim = 0; };

  // ctx: { foe: {x, z, low, speed}, live, timeLeft, total, bullets, ready, fire(origin, dir) }
  bot.update = (dt, ctx) => {
    const foe = ctx.foe;
    age += dt; timer -= dt;
    if (!ctx.live) { face(foe.x, foe.z, dt, 4); bot.speed = 0; return; }
    if (!cover && bot.state !== 'hurt') relocate(foe, ctx);
    const hp = cover ? hidePoint(cover, foe) : [bot.x, bot.z, 0, 1];
    const tallCover = cover && cover.h >= 1.7;

    switch (bot.state) {
      case 'go': {
        face(dest[0], dest[1], dt);
        const there = stepToward(dest[0], dest[1], ARENA.speed * 0.92, dt);
        if (there || stuck > 0.7) { bot.state = 'hide'; bot.low = !tallCover; timer = L.hide[0] * 0.6 + rand() * 0.8; bot.speed = 0; }
        break;
      }
      case 'hide': {
        bot.low = !tallCover; bot.aim = 0;
        stepToward(hp[0], hp[1], ARENA.speedLow, dt);              // keep the cover between us as he moves
        face(foe.x, foe.z, dt, 5);
        checkT -= dt;
        if (checkT <= 0) {
          checkT = 0.2;
          const caught = clearLine(arena, eyeOf(foe), [bot.x, bot.low ? 0.6 : 1.1, bot.z]);
          exposed = caught ? exposed + 0.2 : 0;
        }
        const hurry = role === 'atk' && ctx.timeLeft < ctx.total * 0.45;
        if (exposed > L.react) { exposed = 0; if (ctx.bullets > 0) { bot.state = 'rise'; timer = 0.9; peek = null; shotsThisRise = 0; } else relocate(foe, ctx); break; }
        if (timer <= 0) {
          if (ctx.bullets <= 0) { timer = 1.2; if (rand() < 0.3) relocate(foe, ctx); break; }
          if (fails >= 2) { relocate(foe, ctx); break; }
          bot.state = 'rise'; timer = 0.95; shotsThisRise = 0;
          // Behind tall cover, step out to whichever side gives a shot.
          peek = null;
          if (tallCover) {
            const spots = peekSpots(cover, hp);
            if (rand() < 0.5) spots.reverse();
            peek = spots.find(([x, z]) => target(foe, [x, ARENA.eye, z])) || spots[0] || null;
          }
          if (hurry) timer *= 0.8;
        }
        break;
      }
      case 'rise': {
        bot.low = false;
        if (peek) stepToward(peek[0], peek[1], ARENA.speed * 0.7, dt); else bot.speed = 0;
        face(foe.x, foe.z, dt, 10);
        if (timer < 0.7 && target(foe)) { bot.state = 'aim'; timer = L.aim * (shotsThisRise ? 0.7 : 1); seen = 0; blind = 0; }
        else if (timer <= 0) { fails++; bot.state = 'duck'; timer = 0.2; }
        break;
      }
      case 'aim': {
        bot.aim = 1; bot.speed = 0;
        const t = target(foe);
        if (t) { blind = 0; face(t[0], t[2], dt, 12); bot.pitch = Math.atan2(t[1] - ARENA.eye, Math.hypot(t[0] - bot.x, t[2] - bot.z)); } else blind += dt;
        if (blind > 0.55) { bot.state = 'duck'; timer = 0.2; fails++; break; }
        if (timer <= 0 && t && ctx.ready) {
          const eye = eyeOf(bot);
          const d = [t[0] - eye[0], t[1] - eye[1], t[2] - eye[2]];
          const yaw = Math.atan2(d[0], d[2]), pit = Math.atan2(d[1], Math.hypot(d[0], d[2]));
          const wobble = L.sigma * (1 + Math.min(1.4, (foe.speed || 0) / ARENA.speed) * 1.15) * (shotsThisRise ? 1.25 : 1);
          const y2 = yaw + gauss() * wobble, p2 = pit + gauss() * wobble * 0.7;
          ctx.fire(eye, [Math.sin(y2) * Math.cos(p2), Math.sin(p2), Math.cos(y2) * Math.cos(p2)]);
          shotsThisRise++; fails = 0;
          bot.state = 'fired'; timer = 0.3;
        }
        break;
      }
      case 'fired': {
        if (timer <= 0) {
          if (ctx.bullets > 0 && shotsThisRise < 2 && rand() < L.again && target(foe)) { bot.state = 'aim'; timer = L.aim * 0.7; }
          else { bot.state = 'duck'; timer = 0.2; }
        }
        break;
      }
      case 'duck': {
        bot.aim = 0; bot.low = !tallCover;
        stepToward(hp[0], hp[1], ARENA.speed * 0.7, dt);
        if (timer <= 0) {
          const roam = role === 'atk' ? 0.45 : 0.2;
          if (rand() < roam || fails >= 2) relocate(foe, ctx);
          else { bot.state = 'hide'; timer = L.hide[0] + rand() * (L.hide[1] - L.hide[0]); if (role === 'atk' && ctx.timeLeft < ctx.total * 0.45) timer *= 0.55; }
        }
        break;
      }
      case 'hurt': {
        bot.speed = 0; bot.aim = 0;
        if (timer <= 0) { bot.state = 'duck'; timer = 0.15; }
        break;
      }
      default: bot.state = 'hide';
    }
  };
  return bot;
}
