// Seeded RNG (mulberry32). Its whole state is one uint32 kept in AuctionState.rngState,
// so an auction can be saved, sent to another device and resumed with identical results.

export function seedFrom(seed: number | string): number {
  if (typeof seed === 'number') return seed >>> 0;
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Uniform float in [0, 1). Advances s.rngState. */
export function next(s: { rngState: number }): number {
  let t = (s.rngState = (s.rngState + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const rand = (s: { rngState: number }, a: number, b: number) => a + next(s) * (b - a);

/** Standard normal sample (Box–Muller). */
export function gauss(s: { rngState: number }): number {
  let u = 0;
  while (u === 0) u = next(s);
  const v = next(s);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
