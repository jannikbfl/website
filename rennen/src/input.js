// Tastatur (WASD + Pfeile) mit weichem Lenken, plus Gamepad und Touch.

const KEYMAP = {
  KeyW: 'up', ArrowUp: 'up',
  KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  Space: 'handbrake',
};

export class Input {
  constructor() {
    this.keys = new Set();
    this.steer = 0;
    this.listeners = {};
    this.enabled = true;
    this.touch = null; // optional: TouchControls (siehe touch.js)
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return; // Namenseingabe nicht stören
      const k = KEYMAP[e.code];
      if (k) { this.keys.add(k); e.preventDefault(); }
      if (!e.repeat) this.emit('press', e.code, e);
    });
    window.addEventListener('keyup', (e) => {
      const k = KEYMAP[e.code];
      if (k) this.keys.delete(k);
    });
    window.addEventListener('blur', () => this.keys.clear());
  }

  on(evt, fn) { (this.listeners[evt] ||= []).push(fn); }
  emit(evt, ...args) { for (const fn of this.listeners[evt] || []) fn(...args); }

  /** Liefert den aktuellen Steuerzustand (Lenkung zeitlich geglättet). */
  read(dt) {
    let throttle = this.keys.has('up') ? 1 : 0;
    let brake = this.keys.has('down') ? 1 : 0;
    let handbrake = this.keys.has('handbrake');
    let target = (this.keys.has('left') ? 1 : 0) - (this.keys.has('right') ? 1 : 0);

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp) continue;
      const ax = gp.axes[0] || 0;
      if (Math.abs(ax) > 0.12) target = -ax;
      if (gp.buttons[7]?.value > 0.05) throttle = Math.max(throttle, gp.buttons[7].value);
      if (gp.buttons[6]?.value > 0.05) brake = Math.max(brake, gp.buttons[6].value);
      if (gp.buttons[0]?.pressed || gp.buttons[1]?.pressed) handbrake = true;
    }
    const t = this.touch?.read();
    if (t) {
      throttle = Math.max(throttle, t.throttle);
      brake = Math.max(brake, t.brake);
      if (t.steer) target = t.steer;
      handbrake = handbrake || t.handbrake;
    }
    if (!this.enabled) { throttle = brake = 0; target = 0; handbrake = false; }
    // Tastaturlenkung weich ein-/ausblenden
    const rate = target === 0 ? 7 : Math.sign(target) !== Math.sign(this.steer) ? 9 : 4.5;
    this.steer += Math.max(-rate * dt, Math.min(rate * dt, target - this.steer));
    return { throttle, brake, steer: this.steer, handbrake };
  }
}
