// Prozedurale Streckengenerierung (nur Mathematik, keine Three.js-Objekte).
//
// Ablauf:
//  1. Kontrollpunkte sternförmig um den Ursprung würfeln (Winkel steigend => einfache Schleife).
//  2. Geschlossenen, zentripetalen Catmull-Rom-Spline hindurchlegen und gleichmäßig abtasten.
//  3. Prüfen: Länge, minimaler Kurvenradius, Mindestabstand nicht benachbarter Streckenteile
//     (=> keine Überschneidung, auch nicht der Leitplanken). Zu enge Kurven werden durch Glätten
//     der Kontrollpunkte entschärft; scheitert das, wird deterministisch neu gewürfelt.
//  4. Start/Ziel auf die längste Gerade legen.

export const ROAD_HALF_WIDTH = 7;      // Fahrbahn 14 m breit
export const CURB_WIDTH = 1.4;
export const BARRIER_OFFSET = 13.5;    // Leitplanke, gemessen von der Mittellinie
export const MIN_RADIUS = 30;          // engster erlaubter Kurvenradius (Mittellinie)
export const MIN_SEPARATION = 2 * BARRIER_OFFSET + 14; // Abstand zweier Streckenteile
const SAMPLE_SPACING = 2;              // Meter zwischen zwei Stützpunkten

export function generateTrack(rng) {
  for (let attempt = 0; attempt < 400; attempt++) {
    const ctrl = randomControlPoints(rng);
    for (let relax = 0; relax < 8; relax++) {
      const samples = buildSamples(ctrl);
      const verdict = validate(samples);
      if (verdict.ok) return finalize(samples, attempt);
      if (verdict.reason !== 'radius') break; // Überschneidung/Länge: neu würfeln
      relaxAt(ctrl, samples, verdict.index);
    }
  }
  // Notfall (praktisch unerreichbar): ein sicheres Oval.
  const ctrl = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctrl.push({ x: Math.cos(a) * 260, z: Math.sin(a) * 150 });
  }
  return finalize(buildSamples(ctrl), -1);
}

function randomControlPoints(rng) {
  const n = rng.int(9, 15);
  const baseR = rng.float(180, 270);
  const stretch = rng.float(0.75, 1.3);
  const rot = rng.float(0, Math.PI * 2);
  const radii = [];
  for (let i = 0; i < n; i++) {
    // Gelegentlich stark nach innen gezogene Punkte erzeugen Haarnadeln/Schikanen.
    radii.push(baseR * (rng.chance(0.22) ? rng.float(0.35, 0.55) : rng.float(0.7, 1.08)));
  }
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = ((i + rng.float(-0.32, 0.32)) / n) * Math.PI * 2;
    const r = radii[i];
    const x = Math.cos(a) * r * stretch;
    const z = Math.sin(a) * r / stretch;
    pts.push({
      x: x * Math.cos(rot) - z * Math.sin(rot),
      z: x * Math.sin(rot) + z * Math.cos(rot),
    });
  }
  if (rng.chance(0.5)) pts.reverse(); // Fahrtrichtung variieren
  return pts;
}

/** Zentripetaler Catmull-Rom (alpha = 0.5) – erzeugt keine Schlaufen/Spitzen zwischen Punkten. */
function catmullRomClosed(ctrl, perSegment) {
  const out = [];
  const n = ctrl.length;
  const tj = (ti, a, b) => ti + Math.max(1e-4, Math.sqrt(Math.hypot(b.x - a.x, b.z - a.z)));
  for (let i = 0; i < n; i++) {
    const p0 = ctrl[(i - 1 + n) % n], p1 = ctrl[i], p2 = ctrl[(i + 1) % n], p3 = ctrl[(i + 2) % n];
    const t0 = 0, t1 = tj(t0, p0, p1), t2 = tj(t1, p1, p2), t3 = tj(t2, p2, p3);
    for (let k = 0; k < perSegment; k++) {
      const t = t1 + ((t2 - t1) * k) / perSegment;
      const lerp = (pa, pb, ta, tb) => {
        const u = (t - ta) / (tb - ta);
        return { x: pa.x + (pb.x - pa.x) * u, z: pa.z + (pb.z - pa.z) * u };
      };
      const a1 = lerp(p0, p1, t0, t1), a2 = lerp(p1, p2, t1, t2), a3 = lerp(p2, p3, t2, t3);
      const b1 = lerp(a1, a2, t0, t2), b2 = lerp(a2, a3, t1, t3);
      out.push(lerp(b1, b2, t1, t2));
    }
  }
  return out;
}

function buildSamples(ctrl) {
  const dense = catmullRomClosed(ctrl, 60);
  // Gleichmäßig nach Bogenlänge neu abtasten.
  const cum = [0];
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1], b = dense[i % dense.length];
    cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const total = cum[dense.length];
  const count = Math.max(64, Math.round(total / SAMPLE_SPACING));
  let pts = [];
  let j = 0;
  for (let i = 0; i < count; i++) {
    const s = (i / count) * total;
    while (cum[j + 1] < s) j++;
    const a = dense[j], b = dense[(j + 1) % dense.length];
    const u = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
    pts.push({ x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u });
  }
  // Leicht glätten, damit der Krümmungsverlauf weich wird.
  for (let pass = 0; pass < 3; pass++) {
    pts = pts.map((p, i) => {
      const a = pts[(i - 1 + count) % count], b = pts[(i + 1) % count];
      return { x: p.x * 0.5 + (a.x + b.x) * 0.25, z: p.z * 0.5 + (a.z + b.z) * 0.25 };
    });
  }
  return computeFrames(pts);
}

function computeFrames(pts) {
  const n = pts.length;
  const samples = [];
  let s = 0;
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n], next = pts[(i + 1) % n], p = pts[i];
    let tx = next.x - prev.x, tz = next.z - prev.z;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl; tz /= tl;
    if (i > 0) s += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
    // Normale zeigt nach links (in Fahrtrichtung gesehen).
    samples.push({ x: p.x, z: p.z, tx, tz, nx: -tz, nz: tx, s, curvature: 0 });
  }
  const closing = Math.hypot(pts[0].x - pts[n - 1].x, pts[0].z - pts[n - 1].z);
  const length = s + closing;
  // Signierte Krümmung über Umkreis dreier Punkte im Abstand k.
  const k = 4;
  for (let i = 0; i < n; i++) {
    const a = pts[(i - k + n) % n], b = pts[i], c = pts[(i + k) % n];
    const ab = Math.hypot(b.x - a.x, b.z - a.z);
    const bc = Math.hypot(c.x - b.x, c.z - b.z);
    const ca = Math.hypot(a.x - c.x, a.z - c.z);
    const cross = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
    const denom = ab * bc * ca;
    samples[i].curvature = denom > 1e-9 ? (2 * cross) / denom : 0;
  }
  samples.length_ = length;
  return samples;
}

function validate(samples) {
  const n = samples.length;
  const length = samples.length_;
  if (length < 1100 || length > 2700) return { ok: false, reason: 'length' };
  let worst = -1, worstK = 0;
  for (let i = 0; i < n; i++) {
    const k = Math.abs(samples[i].curvature);
    if (k > worstK) { worstK = k; worst = i; }
  }
  if (worstK > 1 / MIN_RADIUS) return { ok: false, reason: 'radius', index: worst };
  // Mindestabstand zwischen Streckenteilen, die entlang der Strecke weit auseinanderliegen.
  const step = 2;
  const minArc = 130; // Meter Bogenlänge; näher beieinander regelt bereits der Kurvenradius
  const minSq = MIN_SEPARATION * MIN_SEPARATION;
  for (let i = 0; i < n; i += step) {
    const a = samples[i];
    for (let j = i + step; j < n; j += step) {
      let arc = Math.abs(samples[j].s - a.s);
      arc = Math.min(arc, length - arc);
      if (arc < minArc) continue;
      const dx = samples[j].x - a.x, dz = samples[j].z - a.z;
      if (dx * dx + dz * dz < minSq) return { ok: false, reason: 'overlap' };
    }
  }
  return { ok: true };
}

/** Entschärft eine zu enge Kurve: nächstgelegene Kontrollpunkte Richtung Nachbarmittel ziehen. */
function relaxAt(ctrl, samples, index) {
  const p = samples[index];
  let best = 0, bestD = Infinity;
  ctrl.forEach((c, i) => {
    const d = Math.hypot(c.x - p.x, c.z - p.z);
    if (d < bestD) { bestD = d; best = i; }
  });
  const n = ctrl.length;
  for (const off of [0, -1, 1]) {
    const i = (best + off + n) % n;
    const a = ctrl[(i - 1 + n) % n], b = ctrl[(i + 1) % n], c = ctrl[i];
    const w = off === 0 ? 0.45 : 0.2;
    c.x += ((a.x + b.x) / 2 - c.x) * w;
    c.z += ((a.z + b.z) / 2 - c.z) * w;
  }
}

function finalize(samples, attempt) {
  const n = samples.length;
  // Start/Ziel: Mitte des längsten Abschnitts mit geringer Krümmung.
  const window = 45; // ~90 m
  let bestI = 0, bestScore = Infinity;
  const prefix = [0];
  for (let i = 0; i < n * 2; i++) prefix.push(prefix[i] + Math.abs(samples[i % n].curvature));
  for (let i = 0; i < n; i++) {
    const score = prefix[i + window] - prefix[i];
    if (score < bestScore) { bestScore = score; bestI = (i + Math.floor(window * 0.62)) % n; }
  }
  const rotated = samples.slice(bestI).concat(samples.slice(0, bestI)).map((p) => ({ ...p }));
  const length = samples.length_;
  let s = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) s += Math.hypot(rotated[i].x - rotated[i - 1].x, rotated[i].z - rotated[i - 1].z);
    rotated[i].s = s;
  }
  return new Track(rotated, length, attempt);
}

export class Track {
  constructor(samples, length, attempt) {
    this.samples = samples;
    this.length = length;
    this.count = samples.length;
    this.generationAttempts = attempt;
    // Kennzahlen für die Anzeige
    let corners = 0, inCorner = false, minR = Infinity;
    for (const p of samples) {
      const k = Math.abs(p.curvature);
      if (k > 0) minR = Math.min(minR, 1 / k);
      if (!inCorner && k > 1 / 90) { corners++; inCorner = true; }
      else if (inCorner && k < 1 / 160) inCorner = false;
    }
    this.cornerCount = corners;
    this.minRadius = minR;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of samples) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    this.bounds = { minX, maxX, minZ, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2,
      radius: Math.hypot(maxX - minX, maxZ - minZ) / 2 };
  }

  sample(i) {
    const n = this.count;
    return this.samples[((i % n) + n) % n];
  }

  /** Punkt + Rahmen bei Bogenlänge s (linear interpoliert). */
  atDistance(s) {
    const L = this.length;
    s = ((s % L) + L) % L;
    let lo = 0, hi = this.count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.samples[mid].s <= s) lo = mid; else hi = mid - 1;
    }
    const a = this.samples[lo], b = this.sample(lo + 1);
    const segLen = (lo === this.count - 1 ? L : b.s) - a.s;
    const u = segLen > 0 ? (s - a.s) / segLen : 0;
    const tx = a.tx + (b.tx - a.tx) * u, tz = a.tz + (b.tz - a.tz) * u;
    const tl = Math.hypot(tx, tz) || 1;
    return {
      x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u,
      tx: tx / tl, tz: tz / tl, nx: -tz / tl, nz: tx / tl, index: lo,
    };
  }

  /**
   * Projiziert eine Position auf die Mittellinie.
   * hint: zuletzt bekannter Index (Suche im Fenster ±window); -1 => komplette Suche.
   */
  project(x, z, hint = -1, window = 30) {
    const n = this.count;
    let best = 0, bestD = Infinity;
    const scan = (i) => {
      const p = this.sample(i);
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bestD) { bestD = d; best = ((i % n) + n) % n; }
    };
    if (hint < 0) for (let i = 0; i < n; i++) scan(i);
    else for (let i = hint - window; i <= hint + window; i++) scan(i);

    // Genauer: auf das bessere der beiden angrenzenden Segmente projizieren.
    let res = null;
    for (const i0 of [best - 1, best]) {
      const a = this.sample(i0), b = this.sample(i0 + 1);
      const ex = b.x - a.x, ez = b.z - a.z;
      const len2 = ex * ex + ez * ez || 1;
      let u = ((x - a.x) * ex + (z - a.z) * ez) / len2;
      u = Math.max(0, Math.min(1, u));
      const px = a.x + ex * u, pz = a.z + ez * u;
      const d = (x - px) ** 2 + (z - pz) ** 2;
      if (!res || d < res.d) {
        const idx = ((i0 % n) + n) % n;
        const segLen = Math.sqrt(len2);
        const tx = ex / segLen, tz = ez / segLen;
        res = { d, index: idx, u, px, pz, tx, tz, nx: -tz, nz: tx,
          s: (this.samples[idx].s + segLen * u) % this.length };
      }
    }
    res.lateral = (x - res.px) * res.nx + (z - res.pz) * res.nz;
    res.distance = Math.sqrt(res.d);
    res.curvature = this.samples[res.index].curvature;
    return res;
  }
}
