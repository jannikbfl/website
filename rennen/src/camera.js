// Verfolger-, Motorhauben- und Orbit-Kamera.
import * as THREE from 'three';

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.mode = 'chase';          // 'chase' | 'hood'
    this.pos = new THREE.Vector3(0, 5, -10);
    this.look = new THREE.Vector3();
    this.orbitAngle = 0;
    this.shake = 0;
    this.baseFov = 62;
    this.aspect = 16 / 9;
    this._v = new THREE.Vector3();
    this.ground = null;           // (x, z) => Geländehöhe; Kamera bleibt darüber
  }

  toggle() { this.mode = this.mode === 'chase' ? 'hood' : 'chase'; }

  snapBehind(st) {
    const fx = Math.sin(st.heading), fz = Math.cos(st.heading);
    const y = st.y || 0;
    this.pos.set(st.x - fx * 8, y + 3.2, st.z - fz * 8);
    this.look.set(st.x + fx * 4, y + 1, st.z + fz * 4);
  }

  addShake(amount) { this.shake = Math.min(1, this.shake + amount); }

  /** Langsames Kreisen ums Auto (Startbildschirm, Ziel). */
  orbit(st, dt) {
    this.orbitAngle += dt * 0.16;
    const a = st.heading + this.orbitAngle;
    const y = st.y || 0;
    const target = this._v.set(st.x + Math.sin(a) * 9.5, y + 2.6 + Math.sin(this.orbitAngle * 0.7) * 0.6, st.z + Math.cos(a) * 9.5);
    this.pos.lerp(target, 1 - Math.exp(-dt * 3));
    if (this.ground) this.pos.y = Math.max(this.pos.y, this.ground(this.pos.x, this.pos.z) + 1.0);
    this.look.set(st.x, y + 0.8, st.z);
    this.apply(62, dt);
  }

  follow(st, dt) {
    const speed = Math.hypot(st.vx, st.vz);
    const fx = Math.sin(st.heading), fz = Math.cos(st.heading);
    if (this.mode === 'hood') {
      const cp = Math.cos(st.pitch || 0), sp = Math.sin(st.pitch || 0);
      this.pos.set(st.x + fx * 0.95 * cp, st.y + 1.2 + st.bump + 0.95 * sp, st.z + fz * 0.95 * cp);
      this.look.set(st.x + fx * 20 * cp, st.y + 0.85 + 20 * sp, st.z + fz * 20 * cp);
      this.apply(74 + Math.min(10, speed * 0.14), dt, true);
      return;
    }
    // Richtung zwischen Fahrzeugachse und Bewegungsrichtung (zeigt Drifts schön)
    let dx = fx, dz = fz;
    if (speed > 3) {
      const mx = st.vx / speed, mz = st.vz / speed;
      const w = st.forwardSpeed < 0 ? 0 : 0.35;
      dx = fx * (1 - w) + mx * w; dz = fz * (1 - w) + mz * w;
      const l = Math.hypot(dx, dz); dx /= l; dz /= l;
    }
    const dist = 7.2 + Math.min(2.2, speed * 0.03);
    const height = 2.6 + Math.min(0.8, speed * 0.01);
    const target = this._v.set(st.x - dx * dist, st.y + height, st.z - dz * dist);
    this.pos.lerp(target, 1 - Math.exp(-dt * 6.5));
    // Höhe etwas träger nachführen (Sprünge wirken so größer), aber nie unter das Gelände
    this.pos.y += (st.y + height - this.pos.y) * (1 - Math.exp(-dt * (st.airborne ? 4 : 10)));
    if (this.ground) this.pos.y = Math.max(this.pos.y, this.ground(this.pos.x, this.pos.z) + 1.2);
    const lookAhead = 3.5 + Math.min(4, speed * 0.05);
    this.look.lerp(this._v.set(st.x + fx * lookAhead, st.y + 1.05, st.z + fz * lookAhead), 1 - Math.exp(-dt * 12));
    this.apply(this.baseFov + Math.min(16, speed * 0.24), dt);
  }

  apply(fov, dt, instantFov = false) {
    const cam = this.camera;
    cam.position.copy(this.pos);
    if (this.shake > 0) {
      const s = this.shake * 0.35;
      cam.position.x += (Math.random() - 0.5) * s;
      cam.position.y += (Math.random() - 0.5) * s;
      this.shake = Math.max(0, this.shake - dt * 2.5);
    }
    cam.lookAt(this.look);
    // Hochformat: vertikales FOV so vergrößern, dass seitlich genug Strecke sichtbar bleibt.
    if (this.aspect < 1.3) {
      const t = Math.tan(THREE.MathUtils.degToRad(fov) / 2) * (1.3 / this.aspect);
      fov = Math.min(100, THREE.MathUtils.radToDeg(2 * Math.atan(t)));
    }
    const k = instantFov ? 1 : 1 - Math.exp(-dt * 3);
    const nf = cam.fov + (fov - cam.fov) * k;
    if (Math.abs(nf - cam.fov) > 0.01) { cam.fov = nf; cam.updateProjectionMatrix(); }
  }
}
