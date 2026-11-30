// Audio side: band analysis with onsets and a beat grid, LRC lyrics, and a demo synth loop so the page works with no files.

const BANDS = { kick: [40, 110], snare: [1500, 4000], hats: [7000, 16000], bass: [60, 250], fill: [300, 1500], voice: [300, 3400] };
export const SECTIONS = ['Intro', 'Verse', 'Chorus', 'Drop', 'Outro'];
export const FINGERS = ['index', 'middle', 'ring', 'pinky', 'thumb']; // row order: kick snare hats bass fill

// Band energies from one AnalyserNode on the master bus. shortcut: band energy stands in for stem separation, upgrade to a stem model when the rows must be exact.
export class Analyser {
  constructor(ctx) {
    this.ctx = ctx;
    this.node = ctx.createAnalyser(); this.node.fftSize = 2048; this.node.smoothingTimeConstant = 0.2;
    this.buf = new Float32Array(this.node.frequencyBinCount);
    this.hz = ctx.sampleRate / this.node.fftSize;
    this.mean = {}; this.env = {}; this.last = {};
    for (const b in BANDS) { this.mean[b] = 0; this.env[b] = 0; this.last[b] = -1e9; }
    this.kicks = []; this.bpm = 120; this.phase = 0; this.hasGrid = false;
    this.spec = new Float32Array(64);
  }
  band(lo, hi) {
    let s = 0, n = 0;
    for (let i = Math.max(1, Math.floor(lo / this.hz)); i < Math.min(this.buf.length, Math.ceil(hi / this.hz)); i++) { s += Math.pow(10, this.buf[i] / 20); n++; }
    return n ? s / n : 0;
  }
  // Call every animation frame. Returns {hit: {band: bool}, env: {band: 0..1}, voice, pitch, spec}.
  // Levels are relative to a slow-decaying peak so quiet and loud mixes draw the same.
  rel(e, win = 42) { return Math.min(1, Math.max(0, (20 * Math.log10(e + 1e-12) - this.peak + win) / win)); }
  // Call every animation frame. Returns {hit: {band: bool}, env: {band: 0..1}, voice, pitch, spec}.
  read(now) {
    this.node.getFloatFrequencyData(this.buf);
    let mx = -200;
    for (let i = 1; i < this.buf.length; i++) if (this.buf[i] > mx) mx = this.buf[i];
    this.peak = Math.max((this.peak === undefined ? -60 : this.peak) - 0.05, mx, -90);
    const hit = {};
    for (const b in BANDS) {
      const e = this.band(BANDS[b][0], BANDS[b][1]);
      const m = this.mean[b] = this.mean[b] * 0.96 + e * 0.04;
      const ratio = m > 1e-9 ? e / m : 0;
      const isHit = ratio > 1.9 && now - this.last[b] > 90 && this.rel(e) > 0.15;
      if (isHit) this.last[b] = now;
      hit[b] = isHit;
      this.env[b] = Math.max(this.env[b] * 0.82, isHit ? 1 : 0, this.rel(e) * 0.7);
    }
    if (hit.kick) this.onKick(now);
    // Voice: level of the 300..3400 Hz band, weighted by how much of the mix sits there.
    const v = this.band(300, 3400), all = this.band(40, 16000);
    const voice = this.rel(v) * Math.min(1, all > 1e-12 ? v / all : 0);
    let best = -1e9, bi = 0;
    for (let i = Math.floor(150 / this.hz); i < Math.floor(1000 / this.hz); i++) if (this.buf[i] > best) { best = this.buf[i]; bi = i; }
    const pitch = Math.min(1, Math.max(0, (Math.log2(bi * this.hz) - Math.log2(150)) / (Math.log2(1000) - Math.log2(150))));
    // 64 log-spaced columns 80 Hz..8 kHz for the terrain.
    for (let i = 0; i < 64; i++) this.spec[i] = this.rel(this.band(80 * Math.pow(100, i / 64), 80 * Math.pow(100, (i + 1) / 64)), 56);
    return { hit, env: this.env, voice, pitch, spec: this.spec };
  }
  // Beat grid from kick onsets: the median interval folded into 70..180 BPM, phase from the last kick.
  onKick(now) {
    this.kicks.push(now); if (this.kicks.length > 24) this.kicks.shift();
    if (this.kicks.length < 4) return;
    const iv = [];
    for (let i = 1; i < this.kicks.length; i++) { let d = this.kicks[i] - this.kicks[i - 1]; while (d < 333) d *= 2; while (d > 857) d /= 2; iv.push(d); }
    iv.sort((a, b) => a - b);
    const med = iv[iv.length >> 1];
    this.bpm = Math.round(60000 / med); this.hasGrid = true;
    // Keep the beat count continuous when the phase moves.
    const beatBefore = this.beatAt(now);
    this.period = med; this.phase = now - Math.round(beatBefore) * med;
  }
  beatAt(now) { return (now - this.phase) / (this.period || 60000 / this.bpm); }
}

// LRC: [mm:ss.xx] lines, optional <mm:ss.xx> word tags. Returns [{t (ms), word}] sorted.
export function parseLrc(text) {
  const out = [], lines = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.match(/^((?:\[\d+:\d+(?:\.\d+)?\])+)(.*)$/); if (!m) continue;
    const tags = [...m[1].matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    for (const tg of tags) lines.push({ t: (+tg[1] * 60 + +tg[2]) * 1000, body: m[2].trim() });
  }
  lines.sort((a, b) => a.t - b.t);
  lines.forEach((ln, i) => {
    const end = i + 1 < lines.length ? lines[i + 1].t : ln.t + 4000;
    const tagged = [...ln.body.matchAll(/<(\d+):(\d+(?:\.\d+)?)>\s*([^<]+)/g)];
    if (tagged.length) { for (const w of tagged) out.push({ t: (+w[1] * 60 + +w[2]) * 1000, word: w[3].trim() }); return; }
    const words = ln.body.split(/\s+/).filter(Boolean);
    words.forEach((w, k) => out.push({ t: ln.t + (end - ln.t) * k / words.length, word: w }));
  });
  return out.sort((a, b) => a.t - b.t);
}

// Demo loop: 120 BPM, 20 bars in five 4-bar movements. Layers gate the voices, so the left hand changes what you hear.
export class DemoTrack {
  constructor(ctx, dest) {
    this.ctx = ctx; this.out = ctx.createGain(); this.out.gain.value = 0.8; this.out.connect(dest);
    this.bpm = 120; this.bar = 0; this.sec = 0; this.want = 0; this.level = 0.8;
    this.layers = { index: 1, middle: 1, ring: 1, pinky: 1, thumb: 1 }; // 0..1 per finger
    this.bars = []; this.words = []; this.timer = null; this.next = 0; this.startAt = 0;
    const nb = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = nb.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = nb;
    this.lyric = 'hold the line till the morning comes around'.split(' ');
  }
  static sectionAt(bar) { const b = ((bar % 20) + 20) % 20; return b < 4 ? 0 : b < 8 ? 1 : b < 12 ? 2 : b < 16 ? 3 : 4; }
  start() {
    if (this.timer) return;
    this.next = this.ctx.currentTime + 0.1; this.startAt = this.next;
    this.timer = setInterval(() => this.schedule(), 25); this.schedule();
  }
  stop() { clearInterval(this.timer); this.timer = null; }
  queue(sec) { this.want = sec; }
  schedule() {
    const barLen = 240 / this.bpm;
    while (this.next < this.ctx.currentTime + 0.2) {
      if (this.want !== this.sec) { this.sec = this.want; this.bar = this.sec * 4; }
      this.bars.push({ t: this.next, bar: this.bar, sec: this.sec }); if (this.bars.length > 8) this.bars.shift();
      this.scheduleBar(this.next, this.bar);
      this.next += barLen; this.bar++; this.sec = DemoTrack.sectionAt(this.bar); this.want = this.sec;
    }
  }
  // Position from the scheduled bars: {bar, beat (0..4 float), sec, bpm}.
  pos() {
    const t = this.ctx.currentTime, barLen = 240 / this.bpm;
    let cur = this.bars[0];
    for (const b of this.bars) if (b.t <= t) cur = b;
    if (!cur) return { bar: 0, beat: 0, sec: 0, bpm: this.bpm, next: this.want };
    return { bar: cur.bar, beat: Math.min(3.999, (t - cur.t) / barLen * 4), sec: cur.sec, bpm: this.bpm, next: this.want };
  }
  osc(type, freq, t, dur, gain, dest, slideTo) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(dest || this.out); o.start(t); o.stop(t + dur + 0.02);
  }
  burst(t, dur, gain, type, freq, q) {
    const s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = this.noise; f.type = type; f.frequency.value = freq; f.Q.value = q || 1;
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(this.out); s.start(t); s.stop(t + dur + 0.02);
  }
  scheduleBar(t0, bar) {
    const sec = DemoTrack.sectionAt(bar), beat = 60 / this.bpm, L = this.layers, lv = 0.5 + 0.5 * this.level;
    const gain = [0.45, 0.7, 0.9, 1.0, 0.5][sec] * lv;
    const chords = [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]], chord = chords[bar % 4], root = 110;
    const hz = n => root * Math.pow(2, n / 12);
    for (let b = 0; b < 4; b++) {
      const t = t0 + b * beat;
      if (L.index > 0.01 && (b % 2 === 0 || sec === 3)) this.osc('sine', 150, t, 0.25, 0.9 * gain * L.index, null, 40);
      if (L.middle > 0.01 && b % 2 === 1 && sec > 0) this.burst(t, 0.18, 0.5 * gain * L.middle, 'bandpass', 2200, 0.8);
      if (L.ring > 0.01 && sec > 0) for (let h = 0; h < 2; h++) this.burst(t + h * beat / 2, 0.05, 0.25 * gain * L.ring, 'highpass', 8000);
      if (L.pinky > 0.01 && sec > 0 && sec < 4) this.osc('sawtooth', hz(chord[0]) / 2, t, beat * 0.9, 0.35 * gain * L.pinky, this.lowpass(t, beat));
      if (L.thumb > 0.01 && bar % 4 === 3 && b === 3) for (let k = 0; k < 4; k++) this.burst(t + k * beat / 4, 0.08, 0.4 * gain * L.thumb, 'bandpass', 600 + k * 250, 2);
    }
    // Pad: chord tones as triangles for the whole bar.
    for (const n of chord) this.osc('triangle', hz(n + 12), t0, beat * 4, 0.08 * gain);
    // Voice in verse and chorus: a saw through two formant filters, one word per half bar.
    if (sec === 1 || sec === 2) {
      const mel = [0, 2, 4, 7, 4, 2, 0, -1];
      for (let w = 0; w < 2; w++) {
        const t = t0 + w * beat * 2, wi = (bar * 2 + w) % this.lyric.length;
        this.voice(t, beat * 1.6, hz(mel[(bar * 2 + w) % 8] + 24), 0.3 * gain);
        this.words.push({ t: t, word: this.lyric[wi] }); if (this.words.length > 40) this.words.shift();
      }
    }
  }
  lowpass(t, dur) {
    const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(200, t + dur);
    f.connect(this.out); return f;
  }
  voice(t, dur, freq, gain) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain(), vib = this.ctx.createOscillator(), vg = this.ctx.createGain();
    o.type = 'sawtooth'; o.frequency.value = freq; vib.frequency.value = 5.5; vg.gain.value = freq * 0.012; vib.connect(vg).connect(o.frequency);
    g.gain.setValueAtTime(0.001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.06); g.gain.setValueAtTime(gain, t + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    for (const [fq, q] of [[700, 6], [1250, 7], [2600, 8]]) { const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = fq; f.Q.value = q; o.connect(f).connect(g); }
    g.connect(this.out); o.start(t); vib.start(t); o.stop(t + dur + 0.02); vib.stop(t + dur + 0.02);
  }
  // Words sung so far, as [{t ms since page clock origin}] is not needed: the app reads ctx time directly.
  currentWords() { const t = this.ctx.currentTime; return this.words.filter(w => w.t <= t).map(w => w.word); }
}
