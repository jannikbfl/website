// Prozedurale Welt: Höhenfeld mit Hügeln und Tälern, Fluss, Strecke von Start nach Ziel,
// Brücken und Hindernisse. Reine Daten – das Rendern übernehmen environment.js und
// trackScene.js. Alles hängt nur vom Seed ab (=> für alle Spieler identisch).
//
// Ablauf:
//  1. Natürliches Gelände aus fraktalem Rauschen (Hügel 5–30 m).
//  2. Fluss quer durch die Karte: Flussbett, flache Aue wechselnder Breite, dahinter Talhänge.
//     Dazu zufällig verstreute Kuppen und abschnittsweise Uferwälle (enden am Wasser mit einer Kante).
//  3. Strecke: Catmull-Rom-Spline von einer Kartenseite zur anderen. Geprüft werden Kurvenradius,
//     Abstand nicht benachbarter Streckenteile, Kartenrand und dass der Fluss mindestens einmal
//     ungefähr rechtwinklig überquert wird (=> Brücke).
//  4. Höhenprofil der Straße: geglättetes Gelände, max. 7 % Steigung, Brücken über dem Wasser.
//  5. Das Gelände wird entlang der Straße eingeebnet (Böschungen).
//  6. Bäume und Felsen.
// Abkürzungen (z. B. über eine Uferkuppe über den Fluss springen) sind nicht eingeplant – sie
// ergeben sich nur, wenn Straße, Hügel und Fluss zufällig passend liegen.
import { Random } from './rng.js';
import {
  Track, ROAD_HALF_WIDTH, MIN_RADIUS, catmullRomOpen, resampleOpen, smoothOpen, computeFrames,
} from './track.js';

export const WORLD_SIZE = 1800;          // Kantenlänge der Karte (m), Mittelpunkt = Ursprung
export const WATER_LEVEL = 0;
export const GRID_RES = 2;               // Auflösung des Höhenfelds (m)
const HALF = WORLD_SIZE / 2;
const N = WORLD_SIZE / GRID_RES;         // Zellen pro Kante
const SHOULDER = 16;                     // eingeebneter Bereich beidseits der Mittellinie
const BLEND = 42;                        // Übergang zur Natur danach (flache Böschungen)
const START_RUNUP = 40;                  // Strecke vor der Startlinie (Startaufstellung)
const FINISH_RUNOFF = 90;                // Auslauf hinter der Ziellinie
const BRIDGE_MIN_Y = 3.2;                // Fahrbahn über Brücken mindestens so hoch über dem Wasser
const MAX_GRADE = 0.07;

// ------------------------------------------------------------------ Rauschen
function valueNoise(seed) {
  const hash = (ix, iz) => {
    let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
  return (x, z) => {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = x - ix, fz = z - iz;
    const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
    const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
    return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
  };
}

function fbm(noise, x, z, octaves) {
  let sum = 0, amp = 1, f = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += noise(x * f + o * 17.3, z * f - o * 9.1) * amp;
    norm += amp; amp *= 0.5; f *= 2.03;
  }
  return sum / norm;
}

const smoothstep = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ------------------------------------------------------------------ Gitter-Hilfen
class Grid {
  constructor(fill = 0) {
    this.data = new Float32Array((N + 1) * (N + 1)).fill(fill);
  }
  idx(ix, iz) { return iz * (N + 1) + ix; }
  /** Bilineare Abfrage in Weltkoordinaten. */
  sample(x, z) {
    const gx = Math.max(0, Math.min(N - 1e-4, (x + HALF) / GRID_RES));
    const gz = Math.max(0, Math.min(N - 1e-4, (z + HALF) / GRID_RES));
    const ix = Math.floor(gx), iz = Math.floor(gz);
    const fx = gx - ix, fz = gz - iz;
    const d = this.data, i = iz * (N + 1) + ix;
    const a = d[i], b = d[i + 1], c = d[i + N + 1], e = d[i + N + 2];
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + e) * fx * fz;
  }
  /** Ruft fn(ix, iz, x, z, index) für alle Gitterpunkte im Radius r um (x, z) auf. */
  stamp(x, z, r, fn) {
    const x0 = Math.max(0, Math.floor((x - r + HALF) / GRID_RES)), x1 = Math.min(N, Math.ceil((x + r + HALF) / GRID_RES));
    const z0 = Math.max(0, Math.floor((z - r + HALF) / GRID_RES)), z1 = Math.min(N, Math.ceil((z + r + HALF) / GRID_RES));
    for (let iz = z0; iz <= z1; iz++) {
      const wz = iz * GRID_RES - HALF;
      for (let ix = x0; ix <= x1; ix++) fn(ix, iz, ix * GRID_RES - HALF, wz, iz * (N + 1) + ix);
    }
  }
}

// ------------------------------------------------------------------ Welt
export class World {
  constructor(rng) {
    this.size = WORLD_SIZE;
    this.half = HALF;
    this.gridRes = GRID_RES;
    this.gridN = N;
    this.waterLevel = WATER_LEVEL;
    this.height = new Grid();
    this.riverDist = new Grid(Infinity);   // Abstand zur Flussmitte
    this.riverHalfW = new Grid(10);        // halbe Flussbreite am nächsten Flusspunkt
    this.riverPlain = new Grid(30);        // Breite der flachen Aue am nächsten Flusspunkt
    this.roadDist = new Grid(Infinity);    // Abstand zur Straßenmitte

    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    this.buildNaturalTerrain(rng.fork('terrain'));
    this.river = this.buildRiver(rng.fork('river'));
    this.carveRiver();
    this.addHills(rng.fork('hills'));
    this.track = this.buildTrack(rng.fork('track'));
    this.buildRoadProfile();
    this.flattenRoad();
    this.colliders = [];
    this.colliderGrid = new Map();
    this.placeVegetation(rng.fork('plants'));
    this.buildTimeMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
  }

  // ---------------- 1. Natürliches Gelände
  buildNaturalTerrain(rng) {
    const big = valueNoise(rng.int(1, 1e9));
    const detail = valueNoise(rng.int(1, 1e9));
    const ridge = valueNoise(rng.int(1, 1e9));
    const amp = rng.float(20, 30);
    const d = this.height.data;
    for (let iz = 0; iz <= N; iz++) {
      const z = iz * GRID_RES - HALF;
      for (let ix = 0; ix <= N; ix++) {
        const x = ix * GRID_RES - HALF;
        const n = fbm(big, x / 430, z / 430, 4) * 0.5 + 0.5;            // 0..1
        const r = 1 - Math.abs(ridge(x / 260, z / 260));                // Bergrücken
        const hills = Math.pow(Math.max(0, n), 1.35) * amp + r * r * 6;
        d[iz * (N + 1) + ix] = 5 + hills + detail(x / 55, z / 55) * 2.2;
      }
    }
  }

  // ---------------- 2. Fluss
  buildRiver(rng) {
    const ang = rng.float(0, Math.PI * 2);
    const dx = Math.cos(ang), dz = Math.sin(ang);
    const px = -dz, pz = dx;
    const ctrl = [];
    const steps = 7;
    for (let i = 0; i <= steps; i++) {
      const along = -HALF - 120 + (i / steps) * (WORLD_SIZE + 240);
      const lat = (i === 0 || i === steps ? rng.float(-200, 200) : rng.float(-230, 230));
      ctrl.push({ x: dx * along + px * lat, z: dz * along + pz * lat });
    }
    const pts = smoothOpen(resampleOpen(catmullRomOpen(ctrl, 30), 2), 4);
    const samples = computeFrames(pts);
    const base = rng.float(8, 11);
    const wob = rng.float(0, 10), p1 = rng.float(0, 10), p2 = rng.float(0, 10);
    for (const s of samples) {
      s.halfW = base + Math.sin(s.s / 90 + wob) * 1.5 + Math.sin(s.s / 37) * 0.8;
      // Breite der flachen Flussaue (je Ufer), wechselt entlang des Flusses
      const k = Math.max(0, Math.min(1, 0.5 + 0.45 * Math.sin(s.s / 210 + p1) + 0.3 * Math.sin(s.s / 97 + p2)));
      s.plain = 12 + 58 * k;
    }
    // Abstandsfeld stempeln: nah genau (jeder Stützpunkt), weit grob (jeder 3.)
    const stampRiver = (s, reach) => {
      this.riverDist.stamp(s.x, s.z, reach, (ix, iz, x, z, i) => {
        const dd = Math.hypot(x - s.x, z - s.z);
        if (dd < this.riverDist.data[i]) {
          this.riverDist.data[i] = dd; this.riverHalfW.data[i] = s.halfW; this.riverPlain.data[i] = s.plain;
        }
      });
    };
    for (const s of samples) stampRiver(s, 30);
    for (let k = 0; k < samples.length; k += 3) stampRiver(samples[k], 170);
    return { samples };
  }

  carveRiver() {
    const h = this.height.data, rd = this.riverDist.data, rw = this.riverHalfW.data, rp = this.riverPlain.data;
    for (let i = 0; i < h.length; i++) {
      const d = rd[i];
      if (d > 170) continue;
      const hw = rw[i], F = rp[i];
      let side;
      if (d < hw) side = WATER_LEVEL - 0.6 - 2.2 * (1 - (d / hw) ** 2);          // Flussbett
      else if (d < hw + F) side = WATER_LEVEL + 0.7 + (d - hw) * 0.02;            // flache Aue
      else side = WATER_LEVEL + 0.7 + F * 0.02 + (d - hw - F) * 0.3;              // Talhang
      const w = smoothstep(hw + F, hw + F + 80, d);
      const target = side * (1 - w) + h[i] * w;
      if (target < h[i]) h[i] = target;
    }
  }

  // ---------------- 2b. Kuppen und Uferhügel
  // Zufällig verstreute Hügel; manche liegen am Flussufer und enden dort mit einer Kante.
  // Ob davon einer zufällig so liegt, dass man von der Straße aus über den Fluss springen
  // kann, entscheidet allein der Zufall – nichts wird dafür gezielt platziert.
  addHills(rng) {
    const RS = this.river.samples;
    const hills = [];
    for (let i = 0; i < 150; i++) {
      hills.push({ x: rng.float(-HALF, HALF), z: rng.float(-HALF, HALF), r: rng.float(18, 42), h: rng.float(2, 6.5) });
    }
    for (let i = 0; i < 110; i++) {
      const p = RS[rng.int(0, RS.length - 1)];
      const off = (rng.chance(0.5) ? 1 : -1) * (p.halfW + rng.float(4, 40));
      hills.push({ x: p.x + p.nx * off, z: p.z + p.nz * off, r: rng.float(12, 30), h: rng.float(2.5, 8) });
    }
    const h = this.height.data, rd = this.riverDist.data, rw = this.riverHalfW.data;
    // Uferwälle: abschnittsweise auf einer Flussseite, zufällige Länge/Höhe/Abstand zum Wasser
    const levee = new Float32Array(h.length);
    for (const sideSign of [1, -1]) {
      let k = rng.int(0, 120);
      while (k < RS.length) {
        const len = rng.int(30, 130);                 // Stützpunkte à 2 m
        const height = rng.float(1.5, 4.8), gap = rng.float(2, 7), width = rng.float(7, 13);
        for (let j = k; j < Math.min(RS.length, k + len); j += 2) {
          const p = RS[j];
          const ends = Math.min(1, (j - k) / 12, (k + len - j) / 12);   // weich auslaufen
          const crest = p.halfW + gap;
          this.height.stamp(p.x + p.nx * sideSign * crest, p.z + p.nz * sideSign * crest, width + 3, (ix, iz, x, z, i) => {
            const d = (x - p.x) * p.nx * sideSign + (z - p.z) * p.nz * sideSign;   // Abstand zur Flussmitte auf dieser Seite
            const t = (d - crest) / width;
            if (d <= 0 || t <= -1 || t >= 1) return;
            const bank = smoothstep(rw[i] + 0.5, rw[i] + 3, rd[i]);
            const v = height * ends * (1 - t * t) * (1 - t * t) * bank;
            if (v > levee[i]) levee[i] = v;
          });
        }
        k += len + rng.int(40, 260);
      }
    }
    for (let i = 0; i < h.length; i++) h[i] += levee[i];
    for (const k of hills) {
      const ang = rng.float(0, Math.PI), stretch = rng.float(1, 1.8);
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const reach = k.r * stretch;
      this.height.stamp(k.x, k.z, reach, (ix, iz, x, z, i) => {
        const dx = x - k.x, dz = z - k.z;
        const u = (dx * ca + dz * sa) / reach, v = (-dx * sa + dz * ca) / k.r;
        const d2 = u * u + v * v;
        if (d2 >= 1) return;
        // am Ufer bricht der Hügel ab (Kante zum Wasser)
        const bank = smoothstep(rw[i] + 1, rw[i] + 5, rd[i]);
        h[i] += k.h * (1 - d2) * (1 - d2) * bank;
      });
    }
  }

  // ---------------- 3. Strecke
  buildTrack(rng) {
    let best = null, fallback = null;
    for (let attempt = 0; attempt < 900; attempt++) {
      const ctrl = this.randomTrackControls(rng);
      for (let relax = 0; relax < 6; relax++) {
        const pts = smoothOpen(resampleOpen(catmullRomOpen(ctrl, 40), 2), 3);
        const samples = computeFrames(pts);
        const v = this.validateTrack(samples);
        // Strecken mit mehreren Flussquerungen bevorzugen (abwechslungsreicher)
        if (v.ok && v.crossings < 2 && attempt < 450) {
          if (!fallback) fallback = { samples, attempt };
          break;
        }
        if (v.ok) {
          return new Track(samples, { startS: START_RUNUP, finishS: samples[samples.length - 1].s - FINISH_RUNOFF, attempts: attempt });
        }
        if (v.reason === 'radius') { relaxControls(ctrl, samples, v.index); continue; }
        if (v.reason === 'river' && !best && v.soft) best = samples; // Notlösung ohne Flussbedingung
        break;
      }
    }
    if (fallback) {
      const S = fallback.samples;
      return new Track(S, { startS: START_RUNUP, finishS: S[S.length - 1].s - FINISH_RUNOFF, attempts: fallback.attempt });
    }
    const samples = best || computeFrames(smoothOpen(resampleOpen(catmullRomOpen(
      [{ x: -HALF + 150, z: 0 }, { x: 0, z: 120 }, { x: HALF - 150, z: 0 }], 60), 2), 3));
    return new Track(samples, { startS: START_RUNUP, finishS: samples[samples.length - 1].s - FINISH_RUNOFF, attempts: -1 });
  }

  randomTrackControls(rng) {
    const ang = rng.float(0, Math.PI * 2);
    const dx = Math.cos(ang), dz = Math.sin(ang), px = -dz, pz = dx;
    const span = HALF - 170;
    const n = rng.int(7, 10);
    const ctrl = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const along = -span + t * 2 * span + (i > 0 && i < n ? rng.float(-40, 40) : 0);
      const edge = i === 0 || i === n;
      const lat = edge ? rng.float(-220, 220) : rng.float(-300, 300);
      ctrl.push({ x: dx * along + px * lat, z: dz * along + pz * lat });
    }
    // Vor dem Start ein Stück Gerade für die Startaufstellung
    const a = ctrl[0], b = ctrl[1];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    ctrl.unshift({ x: a.x - (b.x - a.x) / l * 70, z: a.z - (b.z - a.z) / l * 70 });
    return ctrl;
  }

  validateTrack(samples) {
    const n = samples.length;
    const L = samples[n - 1].s;
    if (L < 1700 || L > 2900) return { ok: false, reason: 'length' };
    const lim = HALF - 70;
    for (const p of samples) if (Math.abs(p.x) > lim || Math.abs(p.z) > lim) return { ok: false, reason: 'bounds' };
    let worst = -1, worstK = 0;
    for (let i = 0; i < n; i++) {
      const k = Math.abs(samples[i].curvature);
      if (k > worstK) { worstK = k; worst = i; }
    }
    if (worstK > 1 / MIN_RADIUS) return { ok: false, reason: 'radius', index: worst };
    // Getrennte Streckenteile brauchen Abstand (sonst kollidieren die Böschungen).
    const minSq = 85 * 85;
    for (let i = 0; i < n; i += 3) {
      for (let j = i + 3; j < n; j += 3) {
        if (samples[j].s - samples[i].s < 220) continue;
        const ddx = samples[j].x - samples[i].x, ddz = samples[j].z - samples[i].z;
        if (ddx * ddx + ddz * ddz < minSq) return { ok: false, reason: 'overlap' };
      }
    }
    // Flussquerungen: zusammenhängende Abschnitte im Flussbett
    const crossings = [];
    let inRiver = false, runStart = 0;
    for (let i = 0; i < n; i++) {
      const d = this.riverDist.sample(samples[i].x, samples[i].z);
      const hw = this.riverHalfW.sample(samples[i].x, samples[i].z);
      const wet = d < hw + 2;
      if (wet && !inRiver) { inRiver = true; runStart = i; }
      if (!wet && inRiver) { inRiver = false; crossings.push([runStart, i]); }
      // Straße darf nicht längs am Ufer entlang laufen
      if (!wet && d < hw + ROAD_HALF_WIDTH + 4) {
        const nearCrossing = crossings.length && i - crossings[crossings.length - 1][1] < 12;
        let ahead = false;
        for (let k = 1; k <= 12 && i + k < n; k++) {
          if (this.riverDist.sample(samples[i + k].x, samples[i + k].z) < hw + 2) { ahead = true; break; }
        }
        if (!nearCrossing && !ahead) return { ok: false, reason: 'river', soft: false };
      }
    }
    if (inRiver) return { ok: false, reason: 'river', soft: false };
    if (crossings.length < 1 || crossings.length > 3) return { ok: false, reason: 'river', soft: crossings.length === 0 };
    const finishS = L - FINISH_RUNOFF;
    let lastS = -Infinity;
    for (const [a, b] of crossings) {
      const s = samples[a].s;
      if (s < START_RUNUP + 150 || s > finishS - 150) return { ok: false, reason: 'river', soft: false };
      if (s - lastS < 180) return { ok: false, reason: 'river', soft: false };
      lastS = s;
      if (samples[b].s - samples[a].s > 60) return { ok: false, reason: 'river', soft: false }; // zu schräg
    }
    return { ok: true, crossings: crossings.length };
  }

  // ---------------- 4. Höhenprofil der Straße
  buildRoadProfile() {
    const S = this.track.samples, n = S.length;
    let h = S.map((p) => this.height.sample(p.x, p.z));
    const box = (arr, r) => arr.map((_, i) => {
      let sum = 0, c = 0;
      for (let k = -r; k <= r; k++) { const j = i + k; if (j >= 0 && j < n) { sum += arr[j]; c++; } }
      return sum / c;
    });
    h = box(box(h, 30), 30);
    // Brückenabschnitte (inkl. etwas Rand)
    const wet = S.map((p) => this.riverDist.sample(p.x, p.z) < this.riverHalfW.sample(p.x, p.z) + 9);
    for (let i = 0; i < n; i++) {
      let b = false;
      for (let k = -3; k <= 3 && !b; k++) b = wet[Math.max(0, Math.min(n - 1, i + k))];
      S[i].bridge = b;
    }
    const minH = (i) => (S[i].bridge ? WATER_LEVEL + BRIDGE_MIN_Y : WATER_LEVEL + 1.6);
    for (let i = 0; i < n; i++) h[i] = Math.max(h[i], minH(i));
    // Steigung begrenzen (nur anheben => Dämme vor Brücken)
    for (let i = 1; i < n; i++) h[i] = Math.max(h[i], h[i - 1] - MAX_GRADE * (S[i].s - S[i - 1].s));
    for (let i = n - 2; i >= 0; i--) h[i] = Math.max(h[i], h[i + 1] - MAX_GRADE * (S[i + 1].s - S[i].s));
    h = box(h, 4);
    for (let i = 0; i < n; i++) S[i].y = Math.max(h[i], minH(i));
    // Startaufstellung und Ziel möglichst eben
    this.track = new Track(S, { startS: this.track.startS, finishS: this.track.finishS, attempts: this.track.generationAttempts });
  }

  /** Nächster Streckenpunkt (Brute Force, nur für die Generierung). */
  nearestTrack(x, z) {
    let best = 0, bd = Infinity;
    const S = this.track.samples;
    for (let i = 0; i < S.length; i += 2) {
      const d = (S[i].x - x) ** 2 + (S[i].z - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return { index: best, dist: Math.sqrt(bd), s: S[best].s };
  }

  // ---------------- 6. Straße einebnen
  flattenRoad() {
    const S = this.track.samples;
    const reach = SHOULDER + BLEND;
    const nearest = new Int32Array(this.roadDist.data.length).fill(-1);
    const rd = this.roadDist.data;
    for (let k = 0; k < S.length; k++) {
      const p = S[k];
      this.roadDist.stamp(p.x, p.z, reach, (ix, iz, x, z, i) => {
        const d = Math.hypot(x - p.x, z - p.z);
        if (d < rd[i]) { rd[i] = d; nearest[i] = k; }
      });
    }
    const h = this.height.data, rv = this.riverDist.data, rw = this.riverHalfW.data;
    for (let i = 0; i < h.length; i++) {
      const k = nearest[i];
      if (k < 0) continue;
      const p = S[k], d = rd[i];
      // Unter Brücken bleibt der Fluss frei
      if (p.bridge && rv[i] < rw[i] + 0.5) continue;
      // Höhe entlang der Straße interpolieren (sonst Treppenstufen zwischen den Stützpunkten)
      const ix = i % (N + 1), iz = (i / (N + 1)) | 0;
      const along = (ix * GRID_RES - HALF - p.x) * p.tx + (iz * GRID_RES - HALF - p.z) * p.tz;
      const q = S[Math.max(0, Math.min(S.length - 1, k + (along >= 0 ? 1 : -1)))];
      const ds = Math.abs(q.s - p.s) || 1;
      const roadY = p.y + (q.y - p.y) * Math.min(1, Math.abs(along) / ds) - 0.08;
      if (d <= SHOULDER) { h[i] = roadY; continue; }
      const w = 1 - smoothstep(SHOULDER, reach, d);
      h[i] = h[i] * (1 - w) + roadY * w;
    }
  }

  // ---------------- 7. Bäume und Felsen (Hindernisse – auf allen Geräten gleich)
  placeVegetation(rng) {
    const track = this.track, RS = this.river.samples;
    const trees = [];
    const tryTree = (x, z) => {
      if (!this.isFree(x, z)) return;
      const scale = rng.float(0.75, 1.45);
      const y = this.groundHeight(x, z) - 0.3;
      const pine = rng.chance(y > 22 ? 0.85 : 0.5);
      const trunkH = (pine ? 2.2 : 3.2) * scale;
      trees.push({ x, z, y, scale, pine, trunkH });
      this.addCollider({ type: 'circle', x, z, r: 0.4 * scale, top: y + trunkH + 3 * scale });
    };
    // Dicht an der Strecke (sichtbar beim Fahren)
    for (let tries = 0; trees.length < 520 && tries < 4000; tries++) {
      const smp = track.sample(rng.int(0, track.count - 1));
      const off = (rng.chance(0.5) ? 1 : -1) * rng.float(24, 150);
      tryTree(smp.x + smp.nx * off + rng.float(-6, 6), smp.z + smp.nz * off + rng.float(-6, 6));
    }
    // Ufergehölz
    for (let tries = 0; trees.length < 680 && tries < 2000; tries++) {
      const p = RS[rng.int(0, RS.length - 1)];
      const off = (rng.chance(0.5) ? 1 : -1) * (p.halfW + rng.float(7, 30));
      tryTree(p.x + p.nx * off, p.z + p.nz * off);
    }
    // Verstreute Wäldchen in der ganzen Landschaft
    for (let tries = 0; trees.length < 1150 && tries < 5000; tries++) {
      const cx = rng.float(-HALF, HALF), cz = rng.float(-HALF, HALF);
      const cluster = rng.int(1, 6);
      for (let c = 0; c < cluster; c++) tryTree(cx + rng.float(-14, 14), cz + rng.float(-14, 14));
    }
    this.trees = trees;

    const rocks = [];
    for (let tries = 0; rocks.length < 160 && tries < 6000; tries++) {
      const x = rng.float(-HALF, HALF), z = rng.float(-HALF, HALF);
      const [gx, gz] = this.gradient(x, z, 3);
      const rd = this.riverDist.sample(x, z) - this.riverHalfW.sample(x, z);
      // bevorzugt an Hängen und am Fluss
      if (Math.hypot(gx, gz) < 0.3 && rd > 25 && !rng.chance(0.15)) continue;
      if (!this.isFree(x, z, 20)) continue;
      const scale = rng.float(0.6, 2.6);
      const y = this.groundHeight(x, z) + scale * 0.15;
      rocks.push({ x, z, y, scale });
      if (scale > 0.9) this.addCollider({ type: 'circle', x, z, r: scale * 0.95, top: y + scale * 0.8 });
    }
    this.rocks = rocks;
  }

  // ------------------------------------------------------------------ Abfragen
  /** Geländehöhe (ohne Brücken). */
  groundHeight(x, z) { return this.height.sample(x, z); }

  /** Gradient (dh/dx, dh/dz) per zentraler Differenz. */
  gradient(x, z, e = 1) {
    return [
      (this.height.sample(x + e, z) - this.height.sample(x - e, z)) / (2 * e),
      (this.height.sample(x, z + e) - this.height.sample(x, z - e)) / (2 * e),
    ];
  }

  isWater(x, z) { return this.height.sample(x, z) < WATER_LEVEL - 0.15; }

  // ------------------------------------------------------------------ Hindernisse
  addCollider(c) {
    this.colliders.push(c);
    const r = c.type === 'box' ? Math.hypot(c.hx, c.hz) : c.r;
    const cs = 16;
    for (let gx = Math.floor((c.x - r) / cs); gx <= Math.floor((c.x + r) / cs); gx++) {
      for (let gz = Math.floor((c.z - r) / cs); gz <= Math.floor((c.z + r) / cs); gz++) {
        const key = gx * 100003 + gz;
        if (!this.colliderGrid.has(key)) this.colliderGrid.set(key, []);
        this.colliderGrid.get(key).push(c);
      }
    }
  }

  collidersNear(x, z) {
    const key = Math.floor(x / 16) * 100003 + Math.floor(z / 16);
    return this.colliderGrid.get(key) || [];
  }

  /** Ist ein Punkt frei für Deko (nicht Straße, nicht Wasser)? */
  isFree(x, z, roadClear = SHOULDER + 6) {
    if (Math.abs(x) > HALF - 5 || Math.abs(z) > HALF - 5) return false;
    if (this.roadDist.sample(x, z) < roadClear) return false;
    if (this.riverDist.sample(x, z) < this.riverHalfW.sample(x, z) + 4) return false;
    return true;
  }
}

/** Entschärft eine zu enge Kurve: nächstgelegene Kontrollpunkte Richtung Nachbarmittel ziehen. */
function relaxControls(ctrl, samples, index) {
  const p = samples[index];
  let best = 1, bestD = Infinity;
  for (let i = 1; i < ctrl.length - 1; i++) {
    const d = Math.hypot(ctrl[i].x - p.x, ctrl[i].z - p.z);
    if (d < bestD) { bestD = d; best = i; }
  }
  for (const off of [0, -1, 1]) {
    const i = best + off;
    if (i <= 0 || i >= ctrl.length - 1) continue;
    const a = ctrl[i - 1], b = ctrl[i + 1], c = ctrl[i];
    const w = off === 0 ? 0.45 : 0.2;
    c.x += ((a.x + b.x) / 2 - c.x) * w;
    c.z += ((a.z + b.z) / 2 - c.z) * w;
  }
}

export function generateWorld(seed) {
  return new World(new Random(seed));
}
