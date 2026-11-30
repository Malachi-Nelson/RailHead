// Referee for a live shootout between two players. Each browser moves its own gunman and says
// when it fired and whether it thinks it hit; the referee keeps the score, and only accepts a
// hit that was possible: the shooter had a round, the hammer was back, the target was near the
// line of fire a moment ago, and no cover stood in the way.
import { makeArena, rayBox, rayCover, ARENA } from '../webapp/shared/arena.js';
import { newDuel, duelFire, duelHit, duelEnd, duelResult, fightOut } from '../webapp/shared/duelrules.js';
import { makeRng } from '../webapp/shared/rng.js';
import { REGIONS } from '../webapp/shared/map.js';
import { CONFIG } from '../webapp/shared/config.js';

const num = (n, lo, hi) => typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi;
const other = (role) => (role === 'atk' ? 'def' : 'atk');

export class LiveDuel {
  // send(role, message) delivers to that player; onEnd(result) is called exactly once.
  constructor({ battle, send, onEnd, now = Date.now }) {
    const place = REGIONS[battle.to];
    this.arena = makeArena(battle.to, place.biome, !!place.fort);
    this.d = newDuel(battle);
    this.rand = makeRng((battle.seed ^ 0x3c6ef372) | 0);
    this.send = send; this.onEnd = onEnd; this.now = now;
    this.D = CONFIG.duel;
    this.track = { atk: [], def: [] };           // recent positions each player reported
    this.lastShot = { atk: 0, def: 0 };
    this.safeUntil = { atk: 0, def: 0 };
    this.goAt = 0; this.endAt = 0; this.graceAt = 0; this.spentAt = 0;
    this.timer = null; this.done = false;
  }

  start() {
    const t = this.now();
    this.goAt = t + this.D.countdownMs;
    this.endAt = this.goAt + this.D.seconds * 1000;
    for (const role of ['atk', 'def']) this.send(role, { t: 'duel_go', mode: 'pvp', in: this.D.countdownMs, seconds: this.D.seconds });
    this.timer = setInterval(() => this.tick(), 100);
  }

  // A player reports where they are: [x, z, yaw, pitch, flags].
  state(role, s) {
    if (this.done || !Array.isArray(s) || s.length < 5) return;
    if (!num(s[0], -ARENA.halfW - 1, ARENA.halfW + 1) || !num(s[1], -ARENA.halfL - 1, ARENA.halfL + 1) || !num(s[2], -1e4, 1e4) || !num(s[3], -2, 2)) return;
    const list = this.track[role];
    list.push({ at: this.now(), x: s[0], z: s[1], low: !!(s[4] & 1) });
    if (list.length > 24) list.shift();
    this.send(other(role), { t: 'ds', s: [s[0], s[1], s[2], s[3], s[4] | 0] });
  }

  shot(role, msg) {
    const t = this.now(), d = this.d;
    if (this.done || d.over || t < this.goAt || t > this.endAt) return;
    if (t - this.lastShot[role] < this.D.cockMs - 90) return;
    const o = msg.o, dir = msg.d;
    if (!Array.isArray(o) || !Array.isArray(dir) || o.length !== 3 || dir.length !== 3 || !o.every((n) => num(n, -60, 60)) || !dir.every((n) => num(n, -1.01, 1.01))) return;
    const len = Math.hypot(dir[0], dir[1], dir[2]);
    if (len < 0.5) return;
    const u = [dir[0] / len, dir[1] / len, dir[2] / len];
    if (!duelFire(d, role)) return;
    this.lastShot[role] = t;
    for (const r of ['atk', 'def']) this.send(r, { t: 'shot', by: role, o, d: u, bullets: d.bullets });
    if (msg.hit === true) this.claim(role, o, u, t);
    if (d.bullets.atk <= 0 && d.bullets.def <= 0 && !d.over) this.spentAt = t + 900;
    else if (d.bullets.atk <= 0 && !d.over && !this.graceAt) this.graceAt = t + this.D.graceMs;
  }

  claim(role, o, u, t) {
    const target = other(role), d = this.d;
    if (t < this.safeUntil[target] || d.men[target] <= 0) return;
    // The shot must start where the shooter actually is, at head height.
    const me = this.track[role][this.track[role].length - 1];
    if (!me || Math.hypot(o[0] - me.x, o[2] - me.z) > 2.5 || o[1] < 0.7 || o[1] > 1.9) return;
    // It must pass through where the target stood within the last moments, before any cover.
    const cover = rayCover(this.arena, o, u).t;
    const recent = this.track[target].filter((s) => t - s.at < 650);
    const slack = 0.45;
    const ok = recent.some((s) => {
      const tb = rayBox(o, u, s.x, s.z, (ARENA.body + slack) * 2, (ARENA.body + slack) * 2, (s.low ? ARENA.low : ARENA.tall) + 0.25);
      return tb < cover + 0.6;
    });
    if (!ok) return;
    const r = duelHit(d, target);
    if (!r) return;
    this.safeUntil[target] = t + this.D.invulnMs;
    for (const side of ['atk', 'def']) this.send(side, { t: 'hit', target, absorbed: r.absorbed, men: d.men, bullets: d.bullets, shield: d.shield });
    if (d.over) this.finish();
  }

  tick() {
    if (this.done) return;
    const t = this.now(), d = this.d;
    if (d.over) return this.finish();
    if (this.spentAt && t >= this.spentAt) { duelEnd(d, 'spent'); return this.finish(); }
    if (this.graceAt && t >= this.graceAt) { duelEnd(d, 'spent'); return this.finish(); }
    if (t >= this.endAt) { fightOut(d, this.rand); duelEnd(d, 'time'); return this.finish(); }
  }

  // A player dropped out of the street: the fight stops where it stands.
  leave() { if (!this.done) { duelEnd(this.d, 'left'); this.finish(); } }

  finish() {
    if (this.done) return;
    this.done = true;
    clearInterval(this.timer);
    this.onEnd(duelResult(this.d));
  }
}
