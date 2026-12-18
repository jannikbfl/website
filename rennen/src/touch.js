// Touch-Steuerung für Smartphones/Tablets: Lenk-Pad links, Gas/Bremse/Drift rechts.
// Mehrere Finger gleichzeitig werden über Pointer-IDs verfolgt.

export function isTouchDevice() {
  return window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0 && 'ontouchstart' in window;
}

export class TouchControls {
  constructor(root) {
    this.root = root;
    this.state = { left: false, right: false, up: false, down: false, handbrake: false };
    this.autoGas = localStorage.getItem('dc-autogas') === '1';
    this.active = false;
    this.pointers = new Map(); // pointerId -> Element unter dem Finger

    root.addEventListener('pointerdown', (e) => this.onDown(e));
    root.addEventListener('pointermove', (e) => this.onMove(e));
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      root.addEventListener(t, (e) => this.onUp(e));
    }
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('blur', () => { this.pointers.clear(); this.recompute(); });
  }

  setActive(on) {
    this.active = on;
    this.root.classList.toggle('hidden', !on);
    if (!on) { this.pointers.clear(); this.recompute(); }
  }

  setAutoGas(on) {
    this.autoGas = on;
    localStorage.setItem('dc-autogas', on ? '1' : '0');
  }

  /** Taste unter einem Bildschirmpunkt. Im Lenk-Pad entscheidet die Hälfte (Finger darf gleiten). */
  hit(x, y) {
    const el = document.elementFromPoint(x, y);
    const pad = el?.closest?.('[data-pad]');
    if (pad) {
      const r = pad.getBoundingClientRect();
      return x < r.left + r.width / 2 ? 'left' : 'right';
    }
    return el?.closest?.('[data-key]')?.dataset.key || null;
  }

  onDown(e) {
    e.preventDefault();
    try { this.root.setPointerCapture(e.pointerId); } catch { /* synthetische Events */ }
    this.pointers.set(e.pointerId, this.hit(e.clientX, e.clientY));
    this.recompute();
  }

  onMove(e) {
    if (!this.pointers.has(e.pointerId)) return;
    e.preventDefault();
    const prev = this.pointers.get(e.pointerId);
    const next = this.hit(e.clientX, e.clientY);
    // Lenken darf zwischen links/rechts wechseln; Pedale bleiben gedrückt, solange der Finger nicht aufs Lenk-Pad rutscht.
    if (prev === 'left' || prev === 'right' || next === 'left' || next === 'right') {
      this.pointers.set(e.pointerId, next ?? prev);
      this.recompute();
    }
  }

  onUp(e) {
    if (!this.pointers.delete(e.pointerId)) return;
    this.recompute();
  }

  recompute() {
    const s = this.state;
    s.left = s.right = s.up = s.down = s.handbrake = false;
    for (const k of this.pointers.values()) if (k && k in s) s[k] = true;
    for (const el of this.root.querySelectorAll('[data-key], [data-side]')) {
      const k = el.dataset.key || el.dataset.side;
      el.classList.toggle('pressed', !!s[k]);
    }
  }

  /** Beitrag zur Steuerung (wird in Input.read mit Tastatur/Gamepad kombiniert). */
  read() {
    if (!this.active) return null;
    const s = this.state;
    return {
      throttle: s.up || (this.autoGas && !s.down) ? 1 : 0,
      brake: s.down ? 1 : 0,
      steer: (s.left ? 1 : 0) - (s.right ? 1 : 0),
      handbrake: s.handbrake,
    };
  }
}
