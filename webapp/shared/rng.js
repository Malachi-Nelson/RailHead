// Small deterministic random numbers. Game state carries its own generator state (`state.rng`),
// so a match replays identically on the server and in the browser.
export function rngNext(holder) {
  let t = (holder.rng = (holder.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const rngInt = (holder, n) => Math.floor(rngNext(holder) * n);
export const rngPick = (holder, list) => list[rngInt(holder, list.length)];

// A standalone generator: const rand = makeRng(seed); rand() -> [0, 1)
export function makeRng(seed) {
  const holder = { rng: seed | 0 };
  return () => rngNext(holder);
}

export function hashString(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h | 0;
}
