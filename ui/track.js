// Stem playback for an analysed track. Five components, one per left finger:
// index = kick (drums below 150 Hz), middle = tops (drums above 150 Hz), ring = bass, pinky = vocals, thumb = other.
// Each component has its own gain (the finger's gate) and its own meter. All stems start on the same clock so they stay in sync.

export const COMPONENTS = [
  { finger: 'index', key: 'kick', glyph: 'K', label: 'kick' },
  { finger: 'middle', key: 'tops', glyph: 'T', label: 'snare & hats' },
  { finger: 'ring', key: 'bass', glyph: 'B', label: 'bass' },
  { finger: 'pinky', key: 'vocals', glyph: 'V', label: 'vocals' },
  { finger: 'thumb', key: 'other', glyph: 'O', label: 'keys & guitar' },
];

// Onset and level of one signal, relative to its own slow-decaying peak.
export class Meter {
  constructor(ctx) {
    this.node = ctx.createAnalyser(); this.node.fftSize = 1024; this.node.smoothingTimeConstant = 0.1;
    this.buf = new Float32Array(this.node.frequencyBinCount); this.hz = ctx.sampleRate / this.node.fftSize;
    this.mean = 0; this.env = 0; this.last = -1e9; this.peak = -80; this.spec = new Float32Array(64);
  }
  band(lo, hi) {
    let s = 0, n = 0;
    for (let i = Math.max(1, Math.floor(lo / this.hz)); i < Math.min(this.buf.length, Math.ceil(hi / this.hz)); i++) { s += Math.pow(10, this.buf[i] / 20); n++; }
    return n ? s / n : 0;
  }
  rel(e, win = 42) { return Math.min(1, Math.max(0, (20 * Math.log10(e + 1e-12) - this.peak + win) / win)); }
  read(now, withSpec) {
    this.node.getFloatFrequencyData(this.buf);
    // The component's own loudness, relative to its own slow-decaying peak, so a quiet bass row reads like a loud drum row.
    const e = this.band(30, 16000), db = 20 * Math.log10(e + 1e-12);
    this.peak = Math.max(this.peak - 0.03, db, -100);
    const m = this.mean = this.mean * 0.94 + e * 0.06;
    const hit = m > 1e-12 && e / m > 1.6 && now - this.last > 90 && this.rel(e, 30) > 0.35;
    if (hit) this.last = now;
    this.env = Math.max(this.env * 0.82, hit ? 1 : 0, this.rel(e, 30) * 0.7);
    let best = -1e9, bi = 0;
    for (let i = Math.floor(150 / this.hz); i < Math.floor(1000 / this.hz); i++) if (this.buf[i] > best) { best = this.buf[i]; bi = i; }
    const pitch = Math.min(1, Math.max(0, (Math.log2(bi * this.hz + 1) - Math.log2(150)) / (Math.log2(1000) - Math.log2(150))));
    if (withSpec) {
      let mx = -200; for (let i = 1; i < this.buf.length; i++) if (this.buf[i] > mx) mx = this.buf[i];
      this.binPeak = Math.max((this.binPeak === undefined ? -60 : this.binPeak) - 0.05, mx, -90);
      for (let i = 0; i < 64; i++) { const b = 20 * Math.log10(this.band(80 * Math.pow(100, i / 64), 80 * Math.pow(100, (i + 1) / 64)) + 1e-12); this.spec[i] = Math.min(1, Math.max(0, (b - this.binPeak + 56) / 56)); }
    }
    return { hit, env: this.env, level: this.rel(e, 30), pitch, spec: this.spec };
  }
}

export class StemPlayer {
  // fx: an Fx instance. Drums and bass pass through its drive into master; vocals and other also feed its delay and
  // reverb sends through sendLevel, so the master level (left hand height) scales the wet signal too.
  constructor(ctx, fx) {
    this.ctx = ctx; this.fx = fx; this.master = ctx.createGain(); this.master.connect(fx.input);
    this.sendLevel = ctx.createGain(); this.sendLevel.connect(fx.sendDelay); this.sendLevel.connect(fx.sendReverb);
    fx.driveOut.connect(this.master);
    this.gates = {}; this.meters = {}; this.buffers = {}; this.sources = [];
    for (const c of COMPONENTS) {
      const g = ctx.createGain(), m = new Meter(ctx);
      g.connect(m.node);
      if (c.key === 'vocals' || c.key === 'other') { m.node.connect(this.master); m.node.connect(this.sendLevel); }
      else m.node.connect(fx.drive);
      this.gates[c.key] = g; this.meters[c.key] = m;
    }
    this.playing = false; this.offset = 0; this.startedAt = 0; this.track = null;
  }
  async load(track, base, onProgress) {
    this.track = track; this.buffers = {}; this.fx.setBpm(track.bpm);
    const names = Object.keys(track.stems); let done = 0;
    await Promise.all(names.map(async n => {
      const res = await fetch(base + track.stems[n]); const ab = await res.arrayBuffer();
      this.buffers[n] = await this.ctx.decodeAudioData(ab); done++; onProgress && onProgress(done / names.length);
    }));
  }
  // Route one stem buffer into a gate, optionally through a filter.
  _src(name, gate, filter) {
    const s = this.ctx.createBufferSource(); s.buffer = this.buffers[name];
    if (filter) { const f = this.ctx.createBiquadFilter(); f.type = filter; f.frequency.value = 150; s.connect(f).connect(gate); }
    else s.connect(gate);
    this.sources.push(s); return s;
  }
  play(offset = this.offset) {
    this.stop(); this.offset = Math.max(0, Math.min(offset, this.duration()));
    this._src('drums', this.gates.kick, 'lowpass'); this._src('drums', this.gates.tops, 'highpass');
    this._src('bass', this.gates.bass); this._src('vocals', this.gates.vocals); this._src('other', this.gates.other);
    const t0 = this.ctx.currentTime + 0.05;
    for (const s of this.sources) s.start(t0, this.offset);
    this.startedAt = t0; this.playing = true;
  }
  pause() { if (!this.playing) return; this.offset = this.time(); this.stop(); }
  stop() { for (const s of this.sources) { try { s.stop(); } catch (e) { /* not started */ } } this.sources = []; this.playing = false; }
  seek(t) { const was = this.playing; this.offset = t; if (was) this.play(t); }
  time() { return this.playing ? this.offset + Math.max(0, this.ctx.currentTime - this.startedAt) : this.offset; }
  duration() { return this.track ? this.track.duration : 0; }
  // v: 0..1 (a boolean still works). A 20 ms ramp, so a moving finger sounds like a fader and not a click.
  setGate(key, v) { const g = this.gates[key].gain, t = this.ctx.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(+v, t + 0.02); }
  setLevel(v) { this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); this.sendLevel.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }
  // Undo the wiring into the shared Fx before this player is dropped.
  release() { this.stop(); this.master.disconnect(); this.sendLevel.disconnect(); this.fx.driveOut.disconnect(this.master); for (const k of ['kick', 'tops', 'bass']) this.meters[k].node.disconnect(this.fx.drive); }
  // Position on the analysed grid: {bar, beat (0..4 float), sec, bpm, beatIdx}.
  pos() {
    const t = this.time(), T = this.track, B = T.beats, D = T.downbeats;
    const idx = (arr, x) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo - 1; };
    const bi = idx(B, t), di = idx(D, t);
    const beatIn = bi >= 0 && di >= 0 ? bi - idx(B, D[di]) : 0;
    const frac = bi >= 0 && bi + 1 < B.length ? (t - B[bi]) / (B[bi + 1] - B[bi]) : 0;
    const sec = Math.max(0, T.sections.findLastIndex(s => s.start <= t));
    return { bar: Math.max(0, di), beat: Math.min(3.999, Math.max(0, beatIn % 4) + frac), sec, bpm: T.bpm, beatIdx: bi, t };
  }
}
