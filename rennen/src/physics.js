// Arcade-Fahrphysik: Fahrdynamik in der Ebene (x/z) wie gehabt, dazu Höhe (y) über dem Gelände.
//
// Idee: Die Fahrtrichtung (heading) dreht sich per Lenkung. Der Geschwindigkeitsvektor
// "hinkt" hinterher und wird durch begrenzte Seitenhaftung (m/s²) zur neuen Richtung gezogen.
// Ist die Haftung erschöpft (zu schnell in der Kurve, Handbremse), rutscht das Auto => Drift.
//
// Vertikal: Das Auto folgt dem Boden, solange der Boden nicht schneller wegfällt, als die
// Schwerkraft es nach unten zieht – sonst hebt es ab (Kuppe, Uferkante). Hänge beschleunigen
// bzw. bremsen. Auf Brücken begrenzen Geländer, sonst gibt es keine Leitplanken mehr.
import { ROAD_HALF_WIDTH, CURB_WIDTH } from './track.js';
import { WATER_LEVEL, WORLD_SIZE } from './world.js';

const WHEELBASE = 2.76;
const MAX_SPEED = 75;         // m/s ≈ 270 km/h (theoretisch)
const ENGINE_ACCEL = 12.5;    // m/s² bei niedriger Geschwindigkeit
const BRAKE_DECEL = 24;
const REVERSE_MAX = 13;
const GRIP = 19;              // Seitenhaftung m/s² (Arcade: ~1,9 g)
const G = 9.81;
const CAR_RADIUS = 1.35;      // für Hindernisse
const CAR_HALF_WIDTH = 1.05;
const CONTACT_TOL = 0.15;     // so dicht über dem Boden gilt das Auto noch als aufgesetzt
export const BRIDGE_RAIL = ROAD_HALF_WIDTH + 1.6;   // Geländer-Abstand zur Mitte
const RAIL_LIMIT = BRIDGE_RAIL - 0.2 - CAR_HALF_WIDTH;
const ROAD_EDGE = ROAD_HALF_WIDTH + CURB_WIDTH;
const WORLD_LIMIT = WORLD_SIZE / 2 - 12;
const GEAR_TOP = [0, 15, 26, 37, 48, 60, 80]; // obere Grenze je Gang in m/s

const SURFACES = {
  //            Haftung  Motor  Rollwiderstand  Luft/Boden (·v²)
  asphalt: { grip: 1, engine: 1, roll: 0.6, quad: 0.0011 },
  curb: { grip: 0.92, engine: 1, roll: 0.6, quad: 0.0011 },
  grass: { grip: 0.55, engine: 0.6, roll: 1.6, quad: 0.0045 },  // ≈ 110 km/h Spitze
  water: { grip: 0.2, engine: 0.1, roll: 9, quad: 0.05 },
};

export class CarPhysics {
  constructor(track, world) {
    this.track = track;
    this.world = world;
    this.curbMask = null;
    this.state = {
      x: 0, y: 0, z: 0, vy: 0, heading: 0, vx: 0, vz: 0, yawRate: 0, steer: 0,
      pitch: 0, roll: 0,
      forwardSpeed: 0, lateralSpeed: 0, accelLong: 0, accelLat: 0,
      rpm: 900, gear: 1, braking: false, handbrake: false, throttle: 0,
      surface: 'asphalt', bump: 0, slip: 0, trackIndex: -1, s: 0, lateral: 0,
      wrongWay: false, impact: 0, groundY: 0, slopeAlong: 0, slopeSide: 0,
      airborne: false, airTime: 0, landing: 0, jumpFrom: null, jumpDistance: 0,
      inWater: false, lastSafeS: 0, onRoad: true,
    };
  }

  /** Setzt das Auto an Bogenlänge s auf die Strecke (in Fahrtrichtung). */
  placeAt(s, lateral = 0) {
    const p = this.track.atDistance(s);
    const st = this.state;
    st.x = p.x + p.nx * lateral;
    st.z = p.z + p.nz * lateral;
    st.heading = Math.atan2(p.tx, p.tz);
    st.vx = st.vz = st.vy = st.yawRate = st.steer = 0;
    st.forwardSpeed = st.lateralSpeed = st.accelLat = st.accelLong = 0;
    st.airborne = false; st.airTime = 0; st.inWater = false; st.jumpFrom = null;
    st.landing = 0; st.impact = 0;
    const pr = this.track.project(st.x, st.z, -1);
    st.trackIndex = pr.index;
    st.s = pr.s;
    st.lateral = pr.lateral;
    st.lastSafeS = pr.s;
    const g = this.ground(st.x, st.z, pr);
    st.y = st.groundY = g.y;
    st.pitch = Math.atan(this.roadGrade(pr.index));
    st.roll = 0;
  }

  /** Reset (Taste R / nach dem Wasser): zurück auf die Straße an die letzte sichere Stelle. */
  resetToTrack() {
    const st = this.state;
    const pr = this.track.project(st.x, st.z, st.trackIndex);
    // Abseits der Straße: zurück zum Punkt, an dem man sie verlassen hat
    const s = pr.distance > ROAD_EDGE + 1 || st.inWater ? st.lastSafeS : pr.s;
    this.placeAt(Math.max(0, s), 0);
  }

  roadGrade(i) {
    const a = this.track.sample(i - 2), b = this.track.sample(i + 2);
    return (b.y - a.y) / Math.max(1, b.s - a.s);
  }

  /** Bodenhöhe und -art an (x,z). pr = Projektion auf die Strecke. */
  ground(x, z, pr) {
    const lat = Math.abs(pr.lateral);
    if (pr.bridge ? lat <= BRIDGE_RAIL + 0.3 : lat <= ROAD_EDGE + 0.3) {
      const curb = lat > ROAD_HALF_WIDTH + 0.2 && !pr.bridge && this.curbMask?.[pr.index];
      return { y: pr.y, road: true, surface: lat <= ROAD_HALF_WIDTH + 0.2 || pr.bridge ? 'asphalt' : curb ? 'curb' : 'grass' };
    }
    const y = this.world.groundHeight(x, z);
    if (y < WATER_LEVEL - 0.3) return { y, road: false, surface: 'water' };
    return { y, road: false, surface: 'grass' };
  }

  /**
   * input: { throttle 0..1, brake 0..1, steer -1..1 (links +), handbrake bool }
   * Gibt die Stärke eines Aufpralls (Geländer, Baum, Landung) zurück (0 = keiner).
   */
  step(input, dt) {
    const st = this.state;
    const sinH = Math.sin(st.heading), cosH = Math.cos(st.heading);
    let vf = st.vx * sinH + st.vz * cosH;
    const absV = Math.abs(vf);
    const air = st.airborne;
    st.landing = 0;

    // --- Untergrund ---
    const surf = SURFACES[st.surface] || SURFACES.asphalt;

    // --- Lenkung: geschwindigkeitsabhängiger Einschlag ---
    const maxSteer = 0.62 / (1 + absV * 0.065);
    const targetSteer = input.steer * maxSteer;
    st.steer += (targetSteer - st.steer) * Math.min(1, dt * (input.steer ? 7 : 10));

    const hb = input.handbrake && absV > 3 && !air;
    if (!air) {
      let yawTarget = (vf * Math.tan(st.steer)) / WHEELBASE;
      const yawLimit = (GRIP * surf.grip * (hb ? 2.0 : 1.18)) / Math.max(absV, 5);
      yawTarget = Math.max(-yawLimit, Math.min(yawLimit, yawTarget));
      if (hb) yawTarget *= 1.25;
      st.yawRate += (yawTarget - st.yawRate) * Math.min(1, dt * (hb ? 4.5 : 9));
    } else {
      st.yawRate *= Math.max(0, 1 - dt * 1.5);   // in der Luft dreht sich das Auto kaum
    }
    st.heading += st.yawRate * dt;

    // --- Geschwindigkeit in Fahrzeugkoordinaten (nach Drehung) ---
    const fx = Math.sin(st.heading), fz = Math.cos(st.heading);
    const sx = fz, sz = -fx; // Querrichtung
    vf = st.vx * fx + st.vz * fz;
    let vl = st.vx * sx + st.vz * sz;

    let newVf = vf;
    st.braking = false;
    if (!air) {
      // --- Längsdynamik ---
      let a = 0;
      if (input.throttle > 0) {
        if (vf < -0.5) { a += BRAKE_DECEL * input.throttle; st.braking = true; }
        else {
          const r = Math.max(0, vf) / MAX_SPEED;
          a += ENGINE_ACCEL * surf.engine * input.throttle * Math.max(0, 1 - r * r);
        }
      }
      if (input.brake > 0) {
        if (vf > 0.5) { a -= BRAKE_DECEL * input.brake * (0.55 + 0.45 * surf.grip); st.braking = true; }
        else if (vf > -REVERSE_MAX) a -= 7 * input.brake;
      }
      // Hangabtrieb
      a -= G * st.slopeAlong;
      vl -= G * st.slopeSide * 0.6 * dt;
      if (hb) a -= Math.sign(vf) * 7;
      newVf = vf + a * dt;
      // Roll- und Luftwiderstand
      const dragDv = (surf.roll + surf.quad * vf * vf) * dt;
      if (Math.abs(newVf) <= dragDv && !input.throttle && !input.brake && Math.abs(st.slopeAlong) < 0.04) newVf = 0;
      else newVf -= Math.sign(newVf) * Math.min(Math.abs(newVf), dragDv);

      // --- Seitenhaftung (begrenzt => Driften) ---
      const latGrip = GRIP * surf.grip * (hb ? 0.32 : 1) * (input.throttle && absV < 12 ? 0.9 : 1);
      const corr = Math.min(Math.abs(vl), latGrip * dt);
      vl -= Math.sign(vl) * corr;
      newVf -= Math.sign(newVf) * Math.min(Math.abs(newVf), Math.abs(vl) * 0.35 * dt);
    } else {
      newVf -= Math.sign(newVf) * Math.min(Math.abs(newVf), 0.0008 * vf * vf * dt);
    }

    st.accelLong = (newVf - vf) / Math.max(dt, 1e-4);
    st.accelLat = air ? 0 : vf * st.yawRate;
    st.forwardSpeed = newVf;
    st.lateralSpeed = vl;
    st.slip = air ? 0 : Math.abs(vl);
    st.handbrake = hb;
    st.throttle = input.throttle;
    st.vx = fx * newVf + sx * vl;
    st.vz = fz * newVf + sz * vl;

    const prevX = st.x, prevZ = st.z, prevY = st.y;
    st.x += st.vx * dt;
    st.z += st.vz * dt;

    // --- Strecke, Geländer, Hindernisse ---
    let pr = this.track.project(st.x, st.z, st.trackIndex);
    st.impact = 0;
    this.collideRails(pr);
    this.collideObstacles();
    this.collideBounds();
    pr = this.track.project(st.x, st.z, pr.index);
    st.trackIndex = pr.index;
    st.s = pr.s;
    st.lateral = pr.lateral;

    // --- Vertikal ---
    let g = this.ground(st.x, st.z, pr);
    // Fast senkrechte Stufe vor dem Auto (Damm, Uferkante von unten): das ist eine Wand,
    // keine Rampe – zurück auf die alte Position und abprallen.
    const moved = Math.hypot(st.x - prevX, st.z - prevZ);
    const rise = g.y - Math.max(prevY, st.y);
    if (rise > 0.35 && rise > moved * 1.2) {
      const [wx, wz] = g.road ? [st.x - prevX, st.z - prevZ] : this.world.gradient(st.x, st.z, 1);
      const wl = Math.hypot(wx, wz) || 1;
      st.x = prevX; st.z = prevZ;
      this.bounce(wx / wl, wz / wl, null, 0.2);
      pr = this.track.project(st.x, st.z, pr.index);
      st.trackIndex = pr.index; st.s = pr.s; st.lateral = pr.lateral;
      g = this.ground(st.x, st.z, pr);
    }
    st.groundY = g.y;
    // Vertikalgeschwindigkeit des Bodens unter dem Auto aus der Hangneigung (nicht aus der
    // Höhendifferenz zum letzten Schritt: kleine Stufen wie Straßenrand oder Curb würden das
    // Auto sonst in die Luft katapultieren).
    let gradX, gradZ;
    if (g.road) {
      const grade = this.roadGrade(pr.index);
      gradX = grade * pr.tx; gradZ = grade * pr.tz;
    } else {
      [gradX, gradZ] = this.world.gradient(st.x, st.z, 1.5);
      // Federung: steilere Flanken heben das Auto nicht stärker an als ~38°
      const gl = Math.hypot(gradX, gradZ);
      if (gl > 0.8) { gradX *= 0.8 / gl; gradZ *= 0.8 / gl; }
    }
    const groundVy = Math.max(-25, Math.min(25, gradX * st.vx + gradZ * st.vz));
    st.vy -= G * dt;
    st.y += st.vy * dt;
    if (air) {
      if (st.y <= g.y) {
        // Landung: Aufprallgeschwindigkeit relativ zum (evtl. geneigten) Boden
        const hit = Math.max(0, groundVy - st.vy);
        st.landing = hit;
        if (st.jumpFrom) st.jumpDistance = Math.hypot(st.x - st.jumpFrom.x, st.z - st.jumpFrom.z);
        if (hit > 8) {
          const loss = Math.max(0.8, 1 - (hit - 8) * 0.02);
          st.vx *= loss; st.vz *= loss;
        }
        st.impact = Math.max(st.impact, hit * 0.8);
        st.y = g.y;
        st.vy = Math.min(groundVy, 12);
        st.airborne = false;
        st.airTime = 0;
      } else {
        st.airTime += dt;
      }
    } else if (st.y <= g.y || groundVy >= st.vy - 0.3) {
      // Boden trägt das Auto (fällt nicht schneller weg als die Schwerkraft zieht)
      st.y = g.y;
      st.vy = groundVy;
    } else if (st.y - g.y > CONTACT_TOL) {
      // Boden fällt schneller weg => abheben (Kuppe, Uferkante)
      st.airborne = true;
      st.airTime = dt;
      st.jumpFrom = { x: st.x, z: st.z, s: st.s };
      st.jumpDistance = 0;
    }

    // Untergrund & Hangneigung für den nächsten Schritt
    st.surface = st.airborne ? 'air' : g.surface;
    st.onRoad = g.road && !st.airborne;
    st.slopeAlong = gradX * fx + gradZ * fz;
    st.slopeSide = g.road ? 0 : gradX * sx + gradZ * sz;
    // Wasser: Auto versinkt => Rücksetzen übernimmt das Spiel
    st.inWater = !st.airborne && st.y < WATER_LEVEL + 0.25 && g.surface === 'water'
      || st.y < WATER_LEVEL - 0.4;
    if (st.onRoad && st.surface === 'asphalt' && Math.abs(pr.lateral) < ROAD_HALF_WIDTH) st.lastSafeS = pr.s;

    // Karosserie-Neigung (nur Optik)
    let pitchT, rollT;
    if (st.airborne) {
      pitchT = Math.atan2(st.vy, Math.max(4, Math.abs(newVf))) * 0.6;
      rollT = st.roll * 0.98;
    } else {
      pitchT = Math.atan(st.slopeAlong);
      rollT = Math.atan(st.slopeSide);
    }
    const k = Math.min(1, dt * (st.airborne ? 2.5 : 12));
    st.pitch += (pitchT - st.pitch) * k;
    st.roll += (rollT - st.roll) * k;

    const v = Math.hypot(st.vx, st.vz);
    st.bump = st.surface === 'curb' ? Math.sin(performance.now() * 0.09) * 0.02 * Math.min(1, v / 10)
      : st.surface === 'grass' ? (Math.random() - 0.5) * 0.035 * Math.min(1, v / 15) : 0;

    // Falsche Richtung? (nur auf der Straße sinnvoll)
    const dirDot = fx * pr.tx + fz * pr.tz;
    st.wrongWay = st.onRoad && dirDot < -0.4 && newVf > 4;

    // Drehzahl & Gang für Sound/HUD
    const spd = Math.abs(newVf);
    if (newVf < -0.5) { st.gear = 'R'; st.rpm = 1500 + spd / REVERSE_MAX * 4500; }
    else {
      let gear = 1;
      while (gear < 6 && spd > GEAR_TOP[gear]) gear++;
      const lo = gear === 1 ? 0 : GEAR_TOP[gear - 1] * 0.62, hi = GEAR_TOP[gear];
      st.gear = gear;
      st.rpm = 1100 + Math.min(1, Math.max(0, (spd - lo) / (hi - lo))) * 6600;
      if (input.throttle && (spd < 3 || st.airborne)) st.rpm = Math.max(st.rpm, 2600 + input.throttle * (st.airborne ? 4200 : 1800));
    }
    return st.impact;
  }

  /** Geländer an Brücken: Auto prallt ab. */
  collideRails(pr) {
    const st = this.state;
    if (!pr.bridge) return;
    const lat = Math.abs(pr.lateral);
    if (lat <= RAIL_LIMIT || lat > BRIDGE_RAIL + 1.2) return;   // weiter draußen: nicht von der Brücke aus
    if (st.y > pr.y + 1.4) return;                               // drüber hinweg geflogen
    const side = Math.sign(pr.lateral);
    const pen = lat - RAIL_LIMIT;
    const nx = pr.nx * side, nz = pr.nz * side;
    st.x -= nx * pen;
    st.z -= nz * pen;
    this.bounce(nx, nz, Math.atan2(pr.tx, pr.tz), 0.32);
  }

  /** Bäume, Lampen, Tribüne … */
  collideObstacles() {
    const st = this.state;
    for (const c of this.world.collidersNear(st.x, st.z)) {
      if (c.top != null && st.y > c.top) continue;
      if (c.type === 'box') {
        const dx = st.x - c.x, dz = st.z - c.z;
        const u = dx * c.ca + dz * c.sa, v = -dx * c.sa + dz * c.ca;
        const cu = Math.max(-c.hx, Math.min(c.hx, u)), cv = Math.max(-c.hz, Math.min(c.hz, v));
        const du = u - cu, dv = v - cv;
        const d = Math.hypot(du, dv);
        if (d >= CAR_RADIUS) continue;
        let nu, nv, pen;
        if (d > 1e-4) { nu = du / d; nv = dv / d; pen = CAR_RADIUS - d; }
        else {   // Mittelpunkt in der Box: kürzester Weg hinaus
          const ex = c.hx - Math.abs(u), ez = c.hz - Math.abs(v);
          if (ex < ez) { nu = Math.sign(u) || 1; nv = 0; pen = ex + CAR_RADIUS; }
          else { nu = 0; nv = Math.sign(v) || 1; pen = ez + CAR_RADIUS; }
        }
        const nx = nu * c.ca - nv * c.sa, nz = nu * c.sa + nv * c.ca;
        st.x += nx * pen; st.z += nz * pen;
        this.bounce(-nx, -nz, null, 0.25);
      } else {
        const dx = st.x - c.x, dz = st.z - c.z;
        const d = Math.hypot(dx, dz), min = c.r + CAR_RADIUS;
        if (d >= min || d < 1e-4) continue;
        const nx = dx / d, nz = dz / d;
        st.x += nx * (min - d); st.z += nz * (min - d);
        this.bounce(-nx, -nz, null, 0.25);
      }
    }
  }

  collideBounds() {
    const st = this.state;
    for (const axis of ['x', 'z']) {
      const v = st[axis];
      if (Math.abs(v) <= WORLD_LIMIT) continue;
      const side = Math.sign(v);
      st[axis] = side * WORLD_LIMIT;
      this.bounce(axis === 'x' ? side : 0, axis === 'z' ? side : 0, null, 0.3);
    }
  }

  /** Reflektiert die Geschwindigkeit an einer Wand mit Normale (nx,nz) (zeigt in die Wand). */
  bounce(nx, nz, tangentHeading, restitution) {
    const st = this.state;
    const vn = st.vx * nx + st.vz * nz;
    if (vn <= 0) return;
    st.vx -= (1 + restitution) * vn * nx;
    st.vz -= (1 + restitution) * vn * nz;
    const fric = Math.max(0.55, 1 - vn * 0.03);
    st.vx *= fric; st.vz *= fric;
    if (tangentHeading != null) {
      let dh = tangentHeading - st.heading;
      dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      if (Math.abs(dh) > Math.PI / 2) dh = Math.atan2(Math.sin(dh + Math.PI), Math.cos(dh + Math.PI));
      st.heading += dh * Math.min(1, vn * 0.04);
    } else {
      // frontal gegen ein Hindernis: Fahrtrichtung folgt dem neuen Bewegungsvektor ein Stück
      const v = Math.hypot(st.vx, st.vz);
      if (v > 1) {
        let dh = Math.atan2(st.vx, st.vz) - st.heading;
        dh = Math.atan2(Math.sin(dh), Math.cos(dh));
        if (Math.abs(dh) < Math.PI / 2) st.heading += dh * 0.3;
      }
    }
    st.yawRate *= 0.3;
    st.impact = Math.max(st.impact, vn);
  }
}
