// Prozeduraler Motorsound über die Web Audio API. Startet erst nach einer Nutzeraktion.

export class EngineAudio {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem('dc-muted') === '1';
  }

  /** Muss aus einem Tasten-/Klick-Handler heraus aufgerufen werden. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);

    // Motor: zwei Sägezähne + Rechteck eine Oktave tiefer, durch Tiefpass
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.Q.value = 4;
    this.engineFilter.frequency.value = 600;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 2.2); }
    shaper.curve = curve;
    this.oscs = [];
    for (const [type, mul, gain] of [['sawtooth', 1, 0.5], ['sawtooth', 1.006, 0.35], ['square', 0.5, 0.35]]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = 40;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g).connect(shaper);
      o.start();
      this.oscs.push({ o, mul });
    }
    shaper.connect(this.engineFilter).connect(this.engineGain).connect(this.master);

    // Reifenquietschen: gefiltertes Rauschen
    const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = noiseBuf;
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    noise.loop = true;
    this.skidFilter = ctx.createBiquadFilter();
    this.skidFilter.type = 'bandpass';
    this.skidFilter.frequency.value = 1700;
    this.skidFilter.Q.value = 7;
    this.skidGain = ctx.createGain();
    this.skidGain.gain.value = 0;
    noise.connect(this.skidFilter).connect(this.skidGain).connect(this.master);
    // Fahrtwind / Abrollgeräusch
    const noise2 = ctx.createBufferSource();
    noise2.buffer = noiseBuf;
    noise2.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 500;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    noise2.connect(this.windFilter).connect(this.windGain).connect(this.master);
    noise.start();
    noise2.start(0, 0.7);
  }

  setMuted(m) {
    this.muted = m;
    localStorage.setItem('dc-muted', m ? '1' : '0');
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.55, this.ctx.currentTime, 0.05);
  }

  /** Pro Frame: Drehzahl, Gaspedal, Rutschen (m/s), Geschwindigkeit (m/s), aktiv? */
  update(rpm, throttle, slip, speed, surface, active) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const base = rpm / 60 * 1.5; // 3-Zylinder-Feeling: Grundton aus Drehzahl
    for (const { o, mul } of this.oscs) o.frequency.setTargetAtTime(base * mul, t, 0.03);
    this.engineFilter.frequency.setTargetAtTime(380 + throttle * 1400 + rpm * 0.12, t, 0.05);
    this.engineGain.gain.setTargetAtTime(active ? 0.16 + throttle * 0.16 : 0.07, t, 0.08);
    const offroad = surface === 'grass' || surface === 'dirt';
    const skid = active && (surface === 'asphalt' || surface === 'curb') ? Math.min(1, Math.max(0, (slip - 2.5) / 6)) : 0;
    this.skidGain.gain.setTargetAtTime(skid * 0.22, t, 0.05);
    this.skidFilter.frequency.setTargetAtTime(1500 + Math.min(speed, 50) * 12, t, 0.1);
    const roll = active ? Math.min(1, speed / 60) : 0;
    this.windGain.gain.setTargetAtTime(roll * (offroad ? 0.35 : surface === 'air' ? 0.2 : 0.12), t, 0.1);
    this.windFilter.frequency.setTargetAtTime(offroad ? 900 : 380 + speed * 8, t, 0.1);
  }

  /** Kurzer, dumpfer Schlag bei Aufprall oder harter Landung. */
  thump(strength) {
    if (!this.ctx || strength < 1.5) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 420;
    const g = ctx.createGain();
    const vol = Math.min(1, strength / 15) * 0.9;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 0.4);
  }

  /** Platscher beim Sturz ins Wasser: gefiltertes Rauschen mit fallender Tonhöhe. */
  splash() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 0.8;
    f.frequency.setValueAtTime(2200, t);
    f.frequency.exponentialRampToValueAtTime(260, t + 0.9);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.8, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 1.2);
  }

  /** Countdown-Piepser: hoch = GO. */
  beep(high) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = high ? 1320 : 660;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (high ? 0.6 : 0.25));
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.7);
  }
}
