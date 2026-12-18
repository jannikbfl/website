// Deterministische Zufallszahlen: gleicher Seed => gleiche Strecke, weltweit.

/** Mulberry32: kleiner, schneller 32-Bit-PRNG. Liefert Zahlen in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Macht aus einem beliebigen String einen 32-Bit-Seed (cyrb53, auf 32 Bit gekürzt). */
export function hashString(str) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h1 ^ h2) >>> 0;
}

/** Heutiges Datum in UTC als YYYY-MM-DD. */
export function utcDateString(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

/** Komfort-Wrapper mit Hilfsfunktionen rund um einen PRNG. */
export class Random {
  constructor(seed) {
    this.next = mulberry32(seed);
  }
  float(min = 0, max = 1) {
    return min + (max - min) * this.next();
  }
  int(min, maxInclusive) {
    return Math.floor(this.float(min, maxInclusive + 1));
  }
  chance(p) {
    return this.next() < p;
  }
  pick(arr) {
    return arr[Math.floor(this.next() * arr.length)];
  }
  /** Unabhängiger Unter-Generator, damit z. B. Deko-Änderungen die Streckenform nicht beeinflussen. */
  fork(label) {
    return new Random(hashString(label + ':' + Math.floor(this.next() * 4294967296)));
  }
}

/**
 * Beschreibt eine Strecke: Daily (Datum) oder Übung (Zahl).
 * id ist der Schlüssel für die Bestenliste.
 */
export function makeTrackDescriptor(mode, value) {
  if (mode === 'daily') {
    const date = value || utcDateString();
    const seed = hashString('biefel-daily-circuit:' + date);
    return { mode, id: date, seed, label: 'Daily ' + date, short: seedTag(seed) };
  }
  const n = (value >>> 0) || ((Math.random() * 1e9) >>> 0);
  const seed = hashString('biefel-practice:' + n);
  return { mode: 'practice', id: 'practice-' + n, practiceNumber: n, seed, label: 'Übung #' + n, short: seedTag(seed) };
}

function seedTag(seed) {
  return seed.toString(36).toUpperCase().padStart(7, '0').slice(-5);
}
