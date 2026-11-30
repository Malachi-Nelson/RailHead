// The street where a shootout happens. Pure data and geometry, no graphics: the browser draws it,
// and the server uses the very same layout to check that a claimed hit was possible.
//
// Axes: x across the street (-HALF_W..HALF_W), z along it. Attackers start at +z, defenders at -z.
// Cover is a list of upright boxes. Layouts are point-symmetric, so neither end is better ground.
import { makeRng, hashString } from './rng.js';

export const ARENA = {
  halfW: 11, halfL: 15,
  body: 0.32,            // half-width of a gunman
  radius: 0.42,          // how close a gunman's centre can get to cover
  tall: 1.78, low: 1.12, // height standing / ducked
  eye: 1.62, eyeLow: 1.0,
  speed: 4.3, speedLow: 2.0,
};

// kind: [width (x), depth (z), height]
const KINDS = {
  wagon: [3.4, 1.7, 1.9], crates: [1.5, 1.5, 1.45], barrels: [1.4, 1.3, 1.2], hay: [2.1, 1.3, 1.3], trough: [2.6, 0.9, 0.95],
  rock: [2.5, 2.1, 1.9], rockS: [1.6, 1.4, 1.2], logs: [3.0, 1.1, 1.15], well: [1.7, 1.7, 1.25], wall: [3.2, 0.5, 2.5], cart: [2.3, 1.4, 1.35],
};
const SETS = {
  town: { home: ['wagon', 'crates'], mid: ['barrels', 'crates', 'trough', 'hay', 'cart', 'barrels'], centre: ['well', 'wagon'] },
  plains: { home: ['wagon', 'hay'], mid: ['hay', 'crates', 'cart', 'rockS', 'barrels', 'logs'], centre: ['wagon', 'hay'] },
  desert: { home: ['rock', 'wagon'], mid: ['rockS', 'rock', 'crates', 'barrels', 'rockS', 'cart'], centre: ['rock', 'well'] },
  mountain: { home: ['rock', 'logs'], mid: ['rockS', 'logs', 'rock', 'crates', 'rockS', 'barrels'], centre: ['rock', 'logs'] },
};

export function makeArena(placeId, biome = 'town', fort = false) {
  const rand = makeRng(hashString('arena:' + placeId));
  const set = SETS[biome] || SETS.town;
  const boxes = [];
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const box = (kind, x, z, turn = false) => {
    const [w, d, h] = KINDS[kind];
    return { kind, x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, w: turn ? d : w, d: turn ? w : d, h, turn };
  };
  const clear = (b, gap = 1.7) => boxes.every((o) => Math.abs(o.x - b.x) > (o.w + b.w) / 2 + gap || Math.abs(o.z - b.z) > (o.d + b.d) / 2 + gap);
  const addPair = (b) => {
    const twin = { ...b, x: -b.x, z: -b.z };
    if (!clear(b) || !clear(twin) || Math.abs(b.x) + b.w / 2 > ARENA.halfW - 0.6) return false;
    // A piece near the centre line must not collide with its own mirror image.
    if (Math.abs(b.x * 2) < b.w + 1.7 && Math.abs(b.z * 2) < b.d + 1.7) return false;
    boxes.push(b, twin);
    return true;
  };

  // Home cover a few steps in front of each starting spot.
  addPair(box(pick(set.home), 2.6 + rand() * 1.6, 8.4 + rand() * 1.0));
  addPair(box(pick(['crates', 'barrels', biome === 'town' || biome === 'plains' ? 'hay' : 'rockS']), -(3.6 + rand() * 2.4), 9.3 + rand() * 1.4));
  // A fort gives its garrison two stretches of palisade with a gate between.
  if (fort) { boxes.push(box('wall', -4.3, -6.4), box('wall', 4.3, -6.4), box('wall', -7.6, -6.4), box('wall', 7.6, -6.4)); }
  // The middle of the street.
  if (rand() < 0.75) { const c = box(pick(set.centre), (rand() - 0.5) * 1.2, 0, rand() < 0.5); c.x = 0; if (clear(c)) boxes.push(c); }
  let tries = 0, pairs = 0;
  const want = 3 + Math.floor(rand() * 2);
  while (pairs < want && tries++ < 60) {
    const b = box(pick(set.mid), (rand() * 2 - 1) * 8.6, 1.3 + rand() * 5.4, rand() < 0.35);
    if (addPair(b)) pairs++;
  }
  const spawns = { atk: { x: 0, z: 12.4, yaw: 0 }, def: { x: 0, z: -12.4, yaw: Math.PI } };
  return { place: placeId, biome, fort, boxes, spawns };
}

// ---- Geometry shared by browser and server --------------------------------------------------

// Distance along the ray (origin o, unit direction d) to an upright box, or Infinity.
export function rayBox(o, d, cx, cz, w, dep, h, y0 = 0) {
  let t0 = 0, t1 = Infinity;
  const lo = [cx - w / 2, y0, cz - dep / 2], hi = [cx + w / 2, y0 + h, cz + dep / 2];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) { if (o[i] < lo[i] || o[i] > hi[i]) return Infinity; continue; }
    let a = (lo[i] - o[i]) / d[i], b = (hi[i] - o[i]) / d[i];
    if (a > b) { const s = a; a = b; b = s; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return Infinity;
  }
  return t0;
}

// Nearest cover (or the ground) struck by a ray. Returns { t, kind } with t = Infinity for open sky.
export function rayCover(arena, o, d) {
  let t = Infinity, kind = null;
  for (const b of arena.boxes) { const tb = rayBox(o, d, b.x, b.z, b.w, b.d, b.h); if (tb < t) { t = tb; kind = b.kind; } }
  if (d[1] < -1e-6) { const tg = -o[1] / d[1]; if (tg < t) { t = tg; kind = 'ground'; } }
  return { t, kind };
}

// Distance along the ray to a gunman standing at (x, z), or Infinity. `low` = ducked.
export function rayBody(o, d, x, z, low) {
  return rayBox(o, d, x, z, ARENA.body * 2, ARENA.body * 2, low ? ARENA.low : ARENA.tall);
}

// Is there a clear line from point a to point b ([x, y, z] each)?
export function clearLine(arena, a, b) {
  const v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-6) return true;
  const d = [v[0] / len, v[1] / len, v[2] / len];
  for (const c of arena.boxes) if (rayBox(a, d, c.x, c.z, c.w, c.d, c.h) < len - 0.05) return false;
  return true;
}

// Move a gunman by (dx, dz), sliding along cover and the edges of the street. Returns [x, z].
export function slide(arena, x, z, dx, dz) {
  const r = ARENA.radius;
  const blocked = (px, pz) => {
    if (Math.abs(px) > ARENA.halfW - r || Math.abs(pz) > ARENA.halfL - r) return true;
    for (const b of arena.boxes) if (Math.abs(px - b.x) < b.w / 2 + r && Math.abs(pz - b.z) < b.d / 2 + r) return true;
    return false;
  };
  let nx = x + dx, nz = z + dz;
  if (blocked(nx, z)) nx = x;
  if (blocked(nx, nz)) nz = z;
  return [nx, nz];
}
