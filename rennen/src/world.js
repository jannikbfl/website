// Prozedurale Welt: Höhenfeld mit Hügeln und Tälern, Fluss, Strecke von Start nach Ziel,
// Brücken, Sprunghügel und Hindernisse. Reine Daten – das Rendern übernehmen environment.js
// und trackScene.js. Alles hängt nur vom Seed ab (=> für alle Spieler identisch).
//
// Ablauf:
//  1. Natürliches Gelände aus fraktalem Rauschen (Hügel 5–30 m).
//  2. Fluss quer durch die Karte, mit Flussbett und breitem Tal eingegraben.
//  3. Strecke: Catmull-Rom-Spline von einer Kartenseite zur anderen. Geprüft werden Kurvenradius,
//     Abstand nicht benachbarter Streckenteile, Kartenrand und dass der Fluss mindestens einmal
//     ungefähr rechtwinklig überquert wird (=> Brücke).
//  4. Höhenprofil der Straße: geglättetes Gelände, max. 7 % Steigung, Brücken über dem Wasser.
//  5. Sprunghügel: Wo die Straße auf beiden Ufern nah am Fluss verläuft und ein Sprung eine
//     Abkürzung wäre, entsteht (mit Zufall) ein Hügel mit Absprungkante am Ufer.
//  6. Das Gelände wird entlang der Straße eingeebnet (Böschungen), danach Bäume und Felsen.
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
const BLEND = 22;                        // Übergang zur Natur danach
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
    this.roadDist = new Grid(Infinity);    // Abstand zur Straßenmitte
    this.rampMask = new Grid(0);           // 0..1: Sprunghügel (Erdboden)

    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    this.buildNaturalTerrain(rng.fork('terrain'));
    this.river = this.buildRiver(rng.fork('river'));
    this.carveRiver();
    this.track = this.buildTrack(rng.fork('track'));
    this.buildRoadProfile();
    this.ramps = this.placeRamps();
    this.flattenRoad();
    this.colliders = [];
    this.colliderGrid = new Map();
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
    const wob = rng.float(0, 10);
    for (const s of samples) s.halfW = base + Math.sin(s.s / 90 + wob) * 1.5 + Math.sin(s.s / 37) * 0.8;
    // Abstandsfeld stempeln
    const reach = 70;
    for (const s of samples) {
      this.riverDist.stamp(s.x, s.z, reach, (ix, iz, x, z, i) => {
        const dd = Math.hypot(x - s.x, z - s.z);
        if (dd < this.riverDist.data[i]) { this.riverDist.data[i] = dd; this.riverHalfW.data[i] = s.halfW; }
      });
    }
    return { samples };
  }

  carveRiver() {
    const h = this.height.data, rd = this.riverDist.data, rw = this.riverHalfW.data;
    for (let i = 0; i < h.length; i++) {
      const d = rd[i];
      if (d > 70) continue;
      const hw = rw[i];
      let side;
      if (d < hw) side = WATER_LEVEL - 0.6 - 2.2 * (1 - (d / hw) ** 2);      // Flussbett
      else side = WATER_LEVEL + 0.25 + (d - hw) * 0.26;                       // Ufer/Talhang
      const w = smoothstep(hw + 5, hw + 58, d);
      const target = side * (1 - w) + h[i] * w;
      if (target < h[i]) h[i] = target;
    }
  }

  // ---------------- 3. Strecke
  buildTrack(rng) {
    let best = null, fallback = null;
    // An manchen Tagen führt die Straße in einer Schleife zur Brücke und auf der anderen Seite
    // zurück. Wer dort geradeaus über den Hügel am Ufer fährt, springt über den Fluss.
    const wantDetour = rng.chance(0.7);
    this.detour = null;
    for (let attempt = 0; attempt < 900; attempt++) {
      const detour = wantDetour && attempt < 600 ? this.detourControls(rng) : null;
      if (wantDetour && attempt < 600 && !detour) continue;
      const ctrl = detour ? detour.ctrl : this.randomTrackControls(rng);
      for (let relax = 0; relax < 6; relax++) {
        const pts = smoothOpen(resampleOpen(catmullRomOpen(ctrl, 40), 2), 3);
        const samples = computeFrames(pts);
        const v = this.validateTrack(samples);
        if (v.ok && !detour && v.crossings < 2 && attempt < 450) {
          if (!fallback) fallback = { samples, attempt };
          break;
        }
        if (v.ok) {
          this.detour = detour;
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

  /** Kontrollpunkte mit Brücken-Schleife: ufer A -> entlang zur Brücke -> ufer B zurück. */
  detourControls(rng) {
    const RS = this.river.samples;
    const k = rng.int(Math.floor(RS.length * 0.25), Math.floor(RS.length * 0.75));
    const R = RS[k];
    const lim = HALF - 260;
    if (Math.abs(R.x) > lim || Math.abs(R.z) > lim) return null;
    // Fluss soll hier ruhig verlaufen
    for (let j = k - 80; j <= k + 80; j += 4) {
      const q = RS[Math.max(0, Math.min(RS.length - 1, j))];
      if (Math.abs(q.curvature) > 1 / 170) return null;
    }
    const sA = rng.chance(0.5) ? 1 : -1;
    const dirU = rng.chance(0.5) ? 1 : -1;
    const hw = R.halfW;
    const O = hw + rng.float(66, 76);
    const L = rng.float(150, 210);
    const P = (u, v) => ({ x: R.x + R.tx * u * dirU + R.nx * v * sA, z: R.z + R.tz * u * dirU + R.nz * v * sA });
    const clampP = (p) => ({ x: Math.max(-HALF + 130, Math.min(HALF - 130, p.x)), z: Math.max(-HALF + 130, Math.min(HALF - 130, p.z)) });
    const ctrl = [];
    // Anfahrt von weit her auf Ufer A
    const far1 = rng.float(450, 750), far2 = rng.float(450, 750);
    ctrl.push(clampP(P(rng.float(-260, 260), O + far1)));
    ctrl.push(clampP(P(rng.float(-160, 160), O + far1 * 0.5 + rng.float(-40, 40))));
    ctrl.push(P(0, O + 130));
    ctrl.push(P(0, O));                       // Ecke: geradeaus geht's zum Sprunghügel
    ctrl.push(P(L * 0.5, O));
    ctrl.push(P(L, O * 0.45));
    ctrl.push(P(L + 4, 0));                   // Brücke
    ctrl.push(P(L, -O * 0.45));
    ctrl.push(P(L * 0.5, -O));
    ctrl.push(P(0, -O));
    ctrl.push(P(0, -O - 130));
    ctrl.push(clampP(P(rng.float(-160, 160), -O - far2 * 0.5 + rng.float(-40, 40))));
    ctrl.push(clampP(P(rng.float(-260, 260), -O - far2)));
    const a = ctrl[0], b = ctrl[1];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    if (l < 60) return null;
    ctrl.unshift({ x: a.x - (b.x - a.x) / l * 70, z: a.z - (b.z - a.z) / l * 70 });
    return { ctrl, R: { x: R.x, z: R.z }, nx: R.nx * sA, nz: R.nz * sA, hw, O, L };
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

  // ---------------- 5. Sprunghügel
  // Gesucht werden zwei Streckenpunkte auf verschiedenen Flussufern, die sich nahe sind, auf der
  // Straße aber weit auseinanderliegen. Dazwischen wird am Ufer ein Hügel mit Absprungkante
  // angelegt. Ob es ihn gibt, entscheidet zusätzlich der Zufall – nicht jeder Tag hat einen.
  placeRamps() {
    const d = this.detour;
    if (!d) return [];
    // Absprungkante kurz vor dem Wasser auf Ufer A, Richtung quer über den Fluss
    const dirX = -d.nx, dirZ = -d.nz;
    let crestV = d.hw + 3;
    // tatsächliche Wasserkante entlang der Linie suchen (Fluss ist nicht exakt gerade)
    for (let v = d.hw + 30; v > 0; v -= 1) {
      const x = d.R.x + d.nx * v, z = d.R.z + d.nz * v;
      if (this.riverDist.sample(x, z) < this.riverHalfW.sample(x, z)) { crestV = v + 3; break; }
    }
    const crest = { x: d.R.x + d.nx * crestV, z: d.R.z + d.nz * crestV };
    const base = { x: crest.x - dirX * 32, z: crest.z - dirZ * 32 };
    if (this.nearestTrack(base.x, base.z).dist < ROAD_HALF_WIDTH + 12) return [];
    if (this.nearestTrack(crest.x, crest.z).dist < SHOULDER + BLEND) return [];
    // Flugstrecke über Wasser messen
    let wetLen = 0;
    for (let t = 0; t < 60; t += 1) {
      const x = crest.x + dirX * t, z = crest.z + dirZ * t;
      if (this.riverDist.sample(x, z) < this.riverHalfW.sample(x, z)) wetLen++;
    }
    if (wetLen < 8 || wetLen > 28) return [];
    const from = this.nearestTrack(base.x, base.z), to = this.nearestTrack(crest.x + dirX * 60, crest.z + dirZ * 60);
    const r = { x: crest.x, z: crest.z, dirX, dirZ, gain: to.s - from.s - 90, fromS: from.s, toS: to.s, water: wetLen };
    this.stampRamp(r);
    return [r];
  }

  stampRamp(r) {
    // Anlauf (gerade, je nach Gelände bergab oder bergauf) + Kicker mit ~21° Absprungwinkel.
    // Die Kante liegt mindestens 3,8 m über dem Ufer.
    const len = 32, kick = 9, halfWidth = 7, lip = 0.4;
    const baseX = r.x - r.dirX * len, baseZ = r.z - r.dirZ * len;
    const base = this.height.sample(baseX, baseZ);
    // Anlauf höchstens leicht bergab, sonst hebt das Auto schon vor dem Kicker ab
    const top = Math.max(Math.max(this.height.sample(r.x, r.z), WATER_LEVEL + 0.5) + 3.8, base - 3);
    const m1 = (top - base - lip * kick / 2) / (len - kick / 2);
    const c = (lip - m1) / (2 * kick);
    r.base = base;
    r.crestY = top;
    const px = -r.dirZ, pz = r.dirX;
    const h = this.height.data, m = this.rampMask.data;
    this.height.stamp(r.x - r.dirX * len / 2, r.z - r.dirZ * len / 2, len, (ix, iz, x, z, i) => {
      const u = (x - r.x) * r.dirX + (z - r.z) * r.dirZ;      // <0: vor der Kante
      const v = (x - r.x) * px + (z - r.z) * pz;
      if (u < -len - 8 || u > 3) return;
      const side = 1 - smoothstep(halfWidth - 2, halfWidth + 5, Math.abs(v));
      if (side <= 0) return;
      if (u <= 0) {
        const xx = Math.max(0, u + len);                       // 0..len ab Anlaufbeginn
        const lin = len - kick;
        const t = xx <= lin ? base + m1 * xx
          : base + m1 * lin + m1 * (xx - lin) + c * (xx - lin) ** 2;
        const w = side * smoothstep(-len - 8, -len + 2, u);
        h[i] = h[i] * (1 - w) + t * w;
        m[i] = Math.max(m[i], side * smoothstep(-len - 4, -len + 6, u));
      } else {
        const t = top - u * 2.4;                                 // steile Kante zum Ufer
        const w = side * (1 - u / 3);
        const target = h[i] * (1 - w) + t * w;
        if (target > h[i]) h[i] = target;
        m[i] = Math.max(m[i], side);
      }
    });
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
      if (p.bridge && rv[i] < rw[i] + 9) continue;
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

  /** Ist ein Punkt frei für Deko (nicht Straße, nicht Wasser, nicht Sprunghügel)? */
  isFree(x, z, roadClear = SHOULDER + 6) {
    if (Math.abs(x) > HALF - 5 || Math.abs(z) > HALF - 5) return false;
    if (this.roadDist.sample(x, z) < roadClear) return false;
    if (this.riverDist.sample(x, z) < this.riverHalfW.sample(x, z) + 4) return false;
    if (this.rampMask.sample(x, z) > 0.01) return false;
    for (const r of this.ramps) {
      // Flugbahn und Landezone frei halten
      const u = (x - r.x) * r.dirX + (z - r.z) * r.dirZ;
      const v = (x - r.x) * -r.dirZ + (z - r.z) * r.dirX;
      if (u > -45 && u < 80 && Math.abs(v) < 16) return false;
    }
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
