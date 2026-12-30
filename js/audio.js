// Tiny WebAudio synth: engine, wind, nitro, impacts, pickups. Everything is guarded so a missing/blocked context never throws.
export class GameAudio {
  constructor() { this.ctx = null; this.on = true; this.last = {}; }

  init() {
    try {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      const c = (this.ctx = new AC());
      this.master = c.createGain(); this.master.gain.value = this.on ? 0.5 : 0; this.master.connect(c.destination);
      // engine
      this.eng = c.createGain(); this.eng.gain.value = 0;
      this.f = c.createBiquadFilter(); this.f.type = 'lowpass'; this.f.frequency.value = 900; this.f.Q.value = 2;
      this.o1 = c.createOscillator(); this.o1.type = 'sawtooth'; this.o2 = c.createOscillator(); this.o2.type = 'square';
      const g2 = c.createGain(); g2.gain.value = 0.35;
      this.o1.connect(this.f); this.o2.connect(g2); g2.connect(this.f); this.f.connect(this.eng); this.eng.connect(this.master);
      this.o1.start(); this.o2.start();
      // noise bed (wind / nitro)
      const len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
      const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
      this.wf = c.createBiquadFilter(); this.wf.type = 'bandpass'; this.wf.frequency.value = 700; this.wf.Q.value = 0.6;
      this.wind = c.createGain(); this.wind.gain.value = 0; src.connect(this.wf); this.wf.connect(this.wind); this.wind.connect(this.master); src.start();
      this.nit = c.createGain(); this.nit.gain.value = 0;
      const ns = c.createBufferSource(); ns.buffer = buf; ns.loop = true; const hf = c.createBiquadFilter(); hf.type = 'highpass'; hf.frequency.value = 1800;
      ns.connect(hf); hf.connect(this.nit); this.nit.connect(this.master); ns.start();
    } catch (e) { this.ctx = null; }
  }

  setOn(on) { this.on = on; if (this.master) this.master.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.05); }

  /** Called every frame while driving. */
  engine(kmh, throttle, nitro, active) {
    if (!this.ctx) return; const t = this.ctx.currentTime;
    if (!active) { this.eng.gain.setTargetAtTime(0, t, 0.1); this.wind.gain.setTargetAtTime(0, t, 0.1); this.nit.gain.setTargetAtTime(0, t, 0.1); return; }
    const gears = [0, 55, 105, 155, 205, 255, 330]; let g = 0; while (g < 5 && kmh > gears[g + 1]) g++;
    const rpm = 0.22 + 0.78 * Math.min(1, (kmh - gears[g]) / (gears[g + 1] - gears[g]));
    const f = 48 + rpm * 150 + (throttle > 0 ? 12 : 0);
    this.o1.frequency.setTargetAtTime(f, t, 0.04); this.o2.frequency.setTargetAtTime(f * 0.5, t, 0.04);
    this.f.frequency.setTargetAtTime(500 + rpm * 1600 + (throttle > 0 ? 700 : 0), t, 0.05);
    this.eng.gain.setTargetAtTime(0.12 + 0.1 * (throttle > 0 ? 1 : 0.3) + rpm * 0.05, t, 0.06);
    this.wind.gain.setTargetAtTime(Math.min(0.16, (kmh / 320) * (kmh / 320) * 0.2), t, 0.1); this.wf.frequency.setTargetAtTime(500 + kmh * 4, t, 0.1);
    this.nit.gain.setTargetAtTime(nitro ? 0.09 : 0, t, 0.05);
  }

  tone(freq, dur, vol = 0.2, type = 'sine', slide = 0) {
    if (!this.ctx || !this.on) return; const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }
  noise(dur, vol, freq = 1200, type = 'lowpass') {
    if (!this.ctx || !this.on || !this.noiseBuf) return; const c = this.ctx, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noiseBuf; f.type = type; f.frequency.value = freq; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + dur + 0.02);
  }
  throttleOk(k, ms) { const n = performance.now(); if (this.last[k] && n - this.last[k] < ms) return false; this.last[k] = n; return true; }

  beep(go) { this.tone(go ? 880 : 440, go ? 0.5 : 0.18, 0.25, 'square'); }
  hit(power) { if (!this.throttleOk('hit', 90)) return; this.noise(0.25, Math.min(0.5, 0.12 + power * 0.03), 500 + power * 40); this.tone(90, 0.2, Math.min(0.35, 0.1 + power * 0.02), 'sine', -50); }
  boom(k) { if (!this.throttleOk('boom', 120)) return; this.noise(1.6, 0.75 * k, 420); this.noise(0.35, 0.5 * k, 2400); this.tone(70, 0.9, 0.5 * k, 'sine', -45); }
  pickup() { this.tone(660, 0.1, 0.16, 'triangle'); setTimeout(() => this.tone(990, 0.14, 0.14, 'triangle'), 70); }
  zap() { this.noise(0.4, 0.3, 3000, 'highpass'); this.tone(1400, 0.35, 0.12, 'sawtooth', -1100); }
  launch() { this.noise(0.5, 0.3, 1500, 'bandpass'); this.tone(900, 0.4, 0.12, 'sawtooth', -650); }
  bolt() { this.tone(1500, 0.12, 0.10, 'square', -900); this.noise(0.12, 0.14, 4000, 'highpass'); }
  drop() { this.tone(240, 0.16, 0.2, 'triangle', -120); }
  warn(k) { if (!this.throttleOk('warn', 420 - 280 * k)) return; this.tone(1250, 0.09, 0.14, 'square'); }
  repair() { [520, 780, 1040].forEach((f, i) => setTimeout(() => this.tone(f, 0.16, 0.13, 'sine'), i * 80)); }
  select() { this.tone(700, 0.05, 0.08, 'triangle'); }
  wave() { this.tone(160, 0.6, 0.3, 'sawtooth', -110); this.noise(0.5, 0.25, 400); }
  shield() { this.tone(500, 0.35, 0.14, 'sine', 500); }
  rewind() { if (!this.throttleOk('rew', 210)) return; this.noise(0.3, 0.16, 900 + Math.random() * 1400, 'bandpass'); this.tone(180 + Math.random() * 60, 0.26, 0.10, 'sawtooth', 620); }
  resume() { this.tone(1100, 0.5, 0.16, 'sine', -820); this.noise(0.5, 0.22, 700, 'bandpass'); }
  lap() { this.tone(740, 0.12, 0.18, 'square'); setTimeout(() => this.tone(1100, 0.2, 0.18, 'square'), 120); }
  finish() { [660, 880, 1100, 1320].forEach((f, i) => setTimeout(() => this.tone(f, 0.25, 0.2, 'triangle'), i * 120)); }
  click() { this.tone(520, 0.05, 0.08, 'square'); }
}
