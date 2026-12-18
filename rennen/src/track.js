// Streckengeometrie: Spline-Hilfen und die Track-Klasse (offene Strecke Start → Ziel).
// Reine Mathematik ohne Three.js, damit sich alles auch in Node testen lässt.

export const ROAD_HALF_WIDTH = 7;      // Fahrbahn 14 m breit
export const CURB_WIDTH = 1.4;
export const MIN_RADIUS = 30;          // engster erlaubter Kurvenradius (Mittellinie)
export const SAMPLE_SPACING = 2;       // Meter zwischen zwei Stützpunkten

/** Zentripetaler Catmull-Rom (alpha = 0.5) durch offene Punktliste (Endpunkte werden gespiegelt). */
export function catmullRomOpen(ctrl, perSegment = 40) {
  const n = ctrl.length;
  const pts = [
    { x: 2 * ctrl[0].x - ctrl[1].x, z: 2 * ctrl[0].z - ctrl[1].z },
    ...ctrl,
    { x: 2 * ctrl[n - 1].x - ctrl[n - 2].x, z: 2 * ctrl[n - 1].z - ctrl[n - 2].z },
  ];
  const out = [];
  const tj = (ti, a, b) => ti + Math.max(1e-4, Math.sqrt(Math.hypot(b.x - a.x, b.z - a.z)));
  for (let i = 1; i < pts.length - 2; i++) {
    const p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2];
    const t0 = 0, t1 = tj(t0, p0, p1), t2 = tj(t1, p1, p2), t3 = tj(t2, p2, p3);
    const last = i === pts.length - 3;
    for (let k = 0; k < perSegment + (last ? 1 : 0); k++) {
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

/** Offene Polylinie gleichmäßig nach Bogenlänge abtasten. */
export function resampleOpen(dense, spacing = SAMPLE_SPACING) {
  const cum = [0];
  for (let i = 1; i < dense.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(dense[i].x - dense[i - 1].x, dense[i].z - dense[i - 1].z));
  }
  const total = cum[cum.length - 1];
  const count = Math.max(2, Math.round(total / spacing) + 1);
  const out = [];
  let j = 0;
  for (let i = 0; i < count; i++) {
    const s = (i / (count - 1)) * total;
    while (j < dense.length - 2 && cum[j + 1] < s) j++;
    const a = dense[j], b = dense[j + 1];
    const u = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
    out.push({ x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u });
  }
  return out;
}

/** Leicht glätten (Endpunkte bleiben fest). */
export function smoothOpen(pts, passes = 3) {
  for (let pass = 0; pass < passes; pass++) {
    pts = pts.map((p, i) => {
      if (i === 0 || i === pts.length - 1) return p;
      const a = pts[i - 1], b = pts[i + 1];
      return { x: p.x * 0.5 + (a.x + b.x) * 0.25, z: p.z * 0.5 + (a.z + b.z) * 0.25 };
    });
  }
  return pts;
}

/** Tangente, Normale (links), Bogenlänge und signierte Krümmung je Stützpunkt. */
export function computeFrames(pts) {
  const n = pts.length;
  const samples = [];
  let s = 0;
  for (let i = 0; i < n; i++) {
    const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(n - 1, i + 1)], p = pts[i];
    let tx = next.x - prev.x, tz = next.z - prev.z;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl; tz /= tl;
    if (i > 0) s += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
    samples.push({ x: p.x, z: p.z, y: 0, tx, tz, nx: -tz, nz: tx, s, curvature: 0, bridge: false });
  }
  const k = 4;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - k)], b = pts[i], c = pts[Math.min(n - 1, i + k)];
    const ab = Math.hypot(b.x - a.x, b.z - a.z);
    const bc = Math.hypot(c.x - b.x, c.z - b.z);
    const ca = Math.hypot(a.x - c.x, a.z - c.z);
    const cross = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
    const denom = ab * bc * ca;
    samples[i].curvature = denom > 1e-9 ? (2 * cross) / denom : 0;
  }
  return samples;
}

export class Track {
  /**
   * samples: Stützpunkte mit {x, y, z, tx, tz, nx, nz, s, curvature, bridge}
   * startS / finishS: Bogenlänge der Start- und Ziellinie.
   */
  constructor(samples, { startS, finishS, attempts = 0 }) {
    this.samples = samples;
    this.count = samples.length;
    this.length = samples[samples.length - 1].s;
    this.startS = startS;
    this.finishS = finishS;
    this.raceLength = finishS - startS;
    this.generationAttempts = attempts;
    let corners = 0, inCorner = false, minR = Infinity;
    for (const p of samples) {
      if (p.s < startS || p.s > finishS) continue;
      const k = Math.abs(p.curvature);
      if (k > 0) minR = Math.min(minR, 1 / k);
      if (!inCorner && k > 1 / 90) { corners++; inCorner = true; }
      else if (inCorner && k < 1 / 160) inCorner = false;
    }
    this.cornerCount = corners;
    this.minRadius = minR;
    let ymin = Infinity, ymax = -Infinity;
    for (const p of samples) { ymin = Math.min(ymin, p.y); ymax = Math.max(ymax, p.y); }
    this.heightRange = ymax - ymin;
    this.bridgeCount = 0;
    for (let i = 1; i < samples.length; i++) if (samples[i].bridge && !samples[i - 1].bridge) this.bridgeCount++;
  }

  sample(i) {
    return this.samples[Math.max(0, Math.min(this.count - 1, i))];
  }

  /** Punkt + Rahmen bei Bogenlänge s (linear interpoliert, an den Enden begrenzt). */
  atDistance(s) {
    s = Math.max(0, Math.min(this.length, s));
    let lo = 0, hi = this.count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.samples[mid].s <= s) lo = mid; else hi = mid - 1;
    }
    const a = this.samples[lo], b = this.sample(lo + 1);
    const segLen = b.s - a.s;
    const u = segLen > 0 ? (s - a.s) / segLen : 0;
    const tx = a.tx + (b.tx - a.tx) * u, tz = a.tz + (b.tz - a.tz) * u;
    const tl = Math.hypot(tx, tz) || 1;
    return {
      x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u,
      tx: tx / tl, tz: tz / tl, nx: -tz / tl, nz: tx / tl, index: lo, bridge: a.bridge,
    };
  }

  /**
   * Projiziert eine Position auf die Mittellinie.
   * hint: zuletzt bekannter Index (Suche im Fenster ±window); -1 => komplette Suche.
   * Liegt das Ergebnis der Fenstersuche weit weg (Abkürzung, Sprung), wird komplett gesucht.
   */
  project(x, z, hint = -1, window = 30) {
    const n = this.count;
    let best = 0, bestD = Infinity;
    const scan = (from, to) => {
      for (let i = Math.max(0, from); i <= Math.min(n - 1, to); i++) {
        const p = this.samples[i];
        const d = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (d < bestD) { bestD = d; best = i; }
      }
    };
    if (hint < 0) scan(0, n - 1);
    else {
      scan(hint - window, hint + window);
      if (bestD > 30 * 30) scan(0, n - 1);
    }
    let res = null;
    for (const i0 of [best - 1, best]) {
      if (i0 < 0 || i0 >= n - 1) continue;
      const a = this.samples[i0], b = this.samples[i0 + 1];
      const ex = b.x - a.x, ez = b.z - a.z;
      const len2 = ex * ex + ez * ez || 1;
      let u = ((x - a.x) * ex + (z - a.z) * ez) / len2;
      u = Math.max(0, Math.min(1, u));
      const px = a.x + ex * u, pz = a.z + ez * u;
      const d = (x - px) ** 2 + (z - pz) ** 2;
      if (!res || d < res.d) {
        const segLen = Math.sqrt(len2);
        const tx = ex / segLen, tz = ez / segLen;
        res = { d, index: u < 0.5 ? i0 : i0 + 1, u, px, pz, tx, tz, nx: -tz, nz: tx,
          s: a.s + segLen * u, y: a.y + (b.y - a.y) * u, bridge: a.bridge || b.bridge };
      }
    }
    res.lateral = (x - res.px) * res.nx + (z - res.pz) * res.nz;
    res.distance = Math.sqrt(res.d);
    res.curvature = this.samples[res.index].curvature;
    return res;
  }
}
