// Arcade-Fahrphysik in der Ebene (x/z) + Kollision mit den Leitplanken.
//
// Idee: Die Fahrtrichtung (heading) dreht sich per Lenkung. Der Geschwindigkeitsvektor
// "hinkt" hinterher und wird durch begrenzte Seitenhaftung (m/s²) zur neuen Richtung gezogen.
// Ist die Haftung erschöpft (zu schnell in der Kurve, Handbremse), rutscht das Auto => Drift.
import { ROAD_HALF_WIDTH, CURB_WIDTH, BARRIER_OFFSET } from './track.js';

const WHEELBASE = 2.76;
const MAX_SPEED = 75;         // m/s ≈ 270 km/h (theoretisch)
const ENGINE_ACCEL = 12.5;    // m/s² bei niedriger Geschwindigkeit
const BRAKE_DECEL = 24;
const REVERSE_MAX = 13;
const GRIP = 19;              // Seitenhaftung m/s² (Arcade: ~1,9 g)
const CAR_HALF_WIDTH = 1.05;
const WALL_LIMIT = BARRIER_OFFSET - 0.35 - CAR_HALF_WIDTH;
const GEAR_TOP = [0, 15, 26, 37, 48, 60, 80]; // obere Grenze je Gang in m/s

export class CarPhysics {
  constructor(track) {
    this.track = track;
    this.state = {
      x: 0, z: 0, heading: 0, vx: 0, vz: 0, yawRate: 0, steer: 0,
      forwardSpeed: 0, lateralSpeed: 0, accelLong: 0, accelLat: 0,
      rpm: 900, gear: 1, braking: false, handbrake: false, throttle: 0,
      surface: 'asphalt', bump: 0, slip: 0, trackIndex: -1, s: 0, lateral: 0,
      wrongWay: false, impact: 0,
    };
  }

  /** Setzt das Auto an Bogenlänge s auf die Strecke (Mitte, in Fahrtrichtung). */
  placeAt(s, lateral = 0) {
    const p = this.track.atDistance(s);
    const st = this.state;
    st.x = p.x + p.nx * lateral;
    st.z = p.z + p.nz * lateral;
    st.heading = Math.atan2(p.tx, p.tz);
    st.vx = st.vz = st.yawRate = st.steer = 0;
    st.forwardSpeed = st.lateralSpeed = st.accelLat = st.accelLong = 0;
    st.trackIndex = -1;
    const pr = this.track.project(st.x, st.z, -1);
    st.trackIndex = pr.index;
    st.s = pr.s;
    st.lateral = pr.lateral;
  }

  /** Reset (Taste R): zurück auf die Mittellinie an der aktuellen Stelle. */
  resetToTrack() {
    const pr = this.track.project(this.state.x, this.state.z, this.state.trackIndex);
    this.placeAt(pr.s, 0);
  }

  /**
   * input: { throttle 0..1, brake 0..1, steer -1..1 (links +), handbrake bool }
   * Gibt die Stärke eines Leitplanken-Einschlags zurück (0 = keiner).
   */
  step(input, dt) {
    const st = this.state;
    const sinH = Math.sin(st.heading), cosH = Math.cos(st.heading);
    let vf = st.vx * sinH + st.vz * cosH;
    const absV = Math.abs(vf);

    // --- Untergrund ---
    const surf = st.surface;
    const gripMul = surf === 'grass' ? 0.55 : surf === 'curb' ? 0.92 : 1;
    const engineMul = surf === 'grass' ? 0.6 : 1;

    // --- Lenkung: geschwindigkeitsabhängiger Einschlag ---
    const maxSteer = 0.62 / (1 + absV * 0.065);
    const targetSteer = input.steer * maxSteer;
    st.steer += (targetSteer - st.steer) * Math.min(1, dt * (input.steer ? 7 : 10));

    let yawTarget = (vf * Math.tan(st.steer)) / WHEELBASE;
    const hb = input.handbrake && absV > 3;
    const yawLimit = (GRIP * gripMul * (hb ? 2.0 : 1.18)) / Math.max(absV, 5);
    yawTarget = Math.max(-yawLimit, Math.min(yawLimit, yawTarget));
    if (hb) yawTarget *= 1.25;
    st.yawRate += (yawTarget - st.yawRate) * Math.min(1, dt * (hb ? 4.5 : 9));
    st.heading += st.yawRate * dt;

    // --- Geschwindigkeit in Fahrzeugkoordinaten (nach Drehung) ---
    const fx = Math.sin(st.heading), fz = Math.cos(st.heading);
    const sx = fz, sz = -fx; // Querrichtung
    vf = st.vx * fx + st.vz * fz;
    let vl = st.vx * sx + st.vz * sz;

    // --- Längsdynamik ---
    let a = 0;
    st.braking = false;
    if (input.throttle > 0) {
      if (vf < -0.5) { a += BRAKE_DECEL * input.throttle; st.braking = true; }
      else {
        const r = Math.max(0, vf) / MAX_SPEED;
        a += ENGINE_ACCEL * engineMul * input.throttle * Math.max(0, 1 - r * r);
      }
    }
    if (input.brake > 0) {
      if (vf > 0.5) { a -= BRAKE_DECEL * input.brake; st.braking = true; }
      else if (vf > -REVERSE_MAX) a -= 7 * input.brake;
    }
    // Rollwiderstand + Luftwiderstand
    const drag = (surf === 'grass' ? 2.2 + 0.012 * vf * vf : 0.6 + 0.0011 * vf * vf);
    if (hb) a -= Math.sign(vf) * 7;
    let newVf = vf + a * dt;
    const dragDv = drag * dt;
    if (Math.abs(newVf) <= dragDv && !input.throttle && !input.brake) newVf = 0;
    else newVf -= Math.sign(newVf) * Math.min(Math.abs(newVf), dragDv);

    // --- Seitenhaftung (begrenzt => Driften) ---
    const latGrip = GRIP * gripMul * (hb ? 0.32 : 1) * (input.throttle && absV < 12 ? 0.9 : 1);
    const corr = Math.min(Math.abs(vl), latGrip * dt);
    vl -= Math.sign(vl) * corr;
    // Rutschen kostet Tempo
    newVf -= Math.sign(newVf) * Math.min(Math.abs(newVf), Math.abs(vl) * 0.35 * dt);

    st.accelLong = (newVf - vf) / Math.max(dt, 1e-4);
    st.accelLat = vf * st.yawRate;
    st.forwardSpeed = newVf;
    st.lateralSpeed = vl;
    st.slip = Math.abs(vl);
    st.handbrake = hb;
    st.throttle = input.throttle;
    st.vx = fx * newVf + sx * vl;
    st.vz = fz * newVf + sz * vl;

    st.x += st.vx * dt;
    st.z += st.vz * dt;

    // --- Strecke / Kollision ---
    const pr = this.track.project(st.x, st.z, st.trackIndex);
    st.impact = 0;
    if (Math.abs(pr.lateral) > WALL_LIMIT) {
      const side = Math.sign(pr.lateral);
      const pen = Math.abs(pr.lateral) - WALL_LIMIT;
      // Wandnormale (zeigt von der Strecke weg)
      const nx = pr.nx * side, nz = pr.nz * side;
      st.x -= nx * pen;
      st.z -= nz * pen;
      const vn = st.vx * nx + st.vz * nz;
      if (vn > 0) {
        const restitution = 0.32;
        st.vx -= (1 + restitution) * vn * nx;
        st.vz -= (1 + restitution) * vn * nz;
        // Reibung entlang der Wand
        const fric = Math.max(0.55, 1 - vn * 0.03);
        st.vx *= fric; st.vz *= fric;
        // Auto etwas parallel zur Wand drehen
        const tangentHeading = Math.atan2(pr.tx, pr.tz);
        let dh = tangentHeading - st.heading;
        dh = Math.atan2(Math.sin(dh), Math.cos(dh));
        if (Math.abs(dh) > Math.PI / 2) dh = Math.atan2(Math.sin(dh + Math.PI), Math.cos(dh + Math.PI));
        st.heading += dh * Math.min(1, vn * 0.04);
        st.yawRate *= 0.3;
        st.impact = vn;
      }
      pr.lateral = side * WALL_LIMIT;
    }
    st.trackIndex = pr.index;
    st.s = pr.s;
    st.lateral = pr.lateral;
    const absLat = Math.abs(pr.lateral);
    const curbHere = absLat > ROAD_HALF_WIDTH && absLat < ROAD_HALF_WIDTH + CURB_WIDTH && this.curbMask?.[pr.index];
    st.surface = absLat <= ROAD_HALF_WIDTH + 0.2 ? 'asphalt' : curbHere ? 'curb' : 'grass';
    const v = Math.hypot(st.vx, st.vz);
    st.bump = st.surface === 'curb' ? Math.sin(performance.now() * 0.09) * 0.02 * Math.min(1, v / 10)
      : st.surface === 'grass' ? (Math.random() - 0.5) * 0.03 * Math.min(1, v / 15) : 0;

    // Falsche Richtung?
    const dirDot = fx * pr.tx + fz * pr.tz;
    st.wrongWay = dirDot < -0.4 && newVf > 4;

    // Drehzahl & Gang für Sound/HUD
    const spd = Math.abs(newVf);
    if (newVf < -0.5) { st.gear = 'R'; st.rpm = 1500 + spd / REVERSE_MAX * 4500; }
    else {
      let g = 1;
      while (g < 6 && spd > GEAR_TOP[g]) g++;
      const lo = g === 1 ? 0 : GEAR_TOP[g - 1] * 0.62, hi = GEAR_TOP[g];
      st.gear = g;
      st.rpm = 1100 + Math.min(1, Math.max(0, (spd - lo) / (hi - lo))) * 6600;
      if (input.throttle && spd < 3) st.rpm = Math.max(st.rpm, 2600 + input.throttle * 1800);
    }
    return st.impact;
  }
}
