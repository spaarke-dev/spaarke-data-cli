/**
 * Deterministic randomness and day arithmetic for the source-shaped generator.
 *
 * Everything the generator emits is a pure function of (profile, seed, table, row index),
 * so the same seed gives byte-identical output and a row can be recomputed on demand
 * (a duplicate contact re-derives its original; a child row re-derives its parent).
 * No runtime dependency: the PRNG is mulberry32 and the hashing is a murmur-style mixer.
 */

/** 32-bit avalanche mixer. Combines two unsigned 32-bit values into one. */
export function mix32(a: number, b: number): number {
  let h = (a ^ Math.imul((b ^ 0x9e3779b9) >>> 0, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}

/** FNV-1a hash of a string (used to turn table and stream names into salts). */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Seeded PRNG (mulberry32). */
export class Rng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** Uniform float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Uniform integer in [lo, hi] (inclusive). */
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }
}

/** A stream for one named purpose, independent of every other stream. */
export function streamRng(seed: number, stream: string): Rng {
  const r = new Rng(mix32(seed >>> 0, hashString(stream)));
  r.next();
  return r;
}

/** The stream for one row of one table: stateless, so any row can be recomputed. */
export function rowRng(seed: number, salt: number, index: number): Rng {
  const r = new Rng(mix32(mix32(seed >>> 0, salt), index));
  r.next();
  return r;
}

function gcd(a: number, b: number): number {
  while (b !== 0) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

/**
 * A bijection on [0, size): i -> (i * mult + add) mod size with mult coprime to size.
 * Used to deal exact quotas (a precise closed share, a precise type split, unique names)
 * in a scattered order instead of in blocks.
 */
export function makePermutation(size: number, key: number): (i: number) => number {
  if (size <= 1) return () => 0;
  key = key >>> 0;
  let mult = Math.max(1, Math.floor(size * 0.6180339887) + (key % 97) * 2 + 1);
  while (gcd(mult, size) !== 1) mult++;
  const add = key % size;
  return (i: number) => (i * mult + add) % size;
}

// ─── Day arithmetic (days since 1970-01-01, proleptic Gregorian) ─────────────

export function daysFromCivil(y: number, m: number, d: number): number {
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function civilFromDays(days: number): { y: number; m: number; d: number } {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return { y: y + (m <= 2 ? 1 : 0), m, d };
}

export function pad(n: number, width: number): string {
  const s = String(n);
  return s.length >= width ? s : "0".repeat(width - s.length) + s;
}

export function dayToIso(day: number): string {
  const { y, m, d } = civilFromDays(day);
  return `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
}

export function isoToDay(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return daysFromCivil(y, m, d);
}
