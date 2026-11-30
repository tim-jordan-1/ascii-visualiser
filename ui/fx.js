// Right-hand effects on the mix. One node each, in series after the stems' master or the demo's output:
// input -> high-pass -> low-pass -> high shelf -> dest, plus two sends (tempo-synced delay, reverb) that return into
// input, and a drive stage (drive -> driveOut) the caller routes drums and bass through on their way to its own master. Levels follow the finger convention:
// 1 = straight finger = effect out of the way, 0 = curled = full effect.
export const FX = [
  { finger: 'index', key: 'lowpass', label: 'low-pass' },
  { finger: 'middle', key: 'highpass', label: 'high-pass' },
  { finger: 'ring', key: 'delay', label: 'delay' },
  { finger: 'pinky', key: 'reverb', label: 'reverb' },
  { finger: 'thumb', key: 'drive', label: 'drive' },
];
const RAMP = 0.03;

export class Fx {
  constructor(ctx, dest) {
    this.ctx = ctx; this.state = { lowpass: 1, highpass: 1, delay: 1, reverb: 1, drive: 1, bright: 1 };
    this.input = ctx.createGain();
    this.hp = ctx.createBiquadFilter(); this.hp.type = 'highpass'; this.hp.frequency.value = 20; this.hp.Q.value = 0.7;
    this.lp = ctx.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 18000; this.lp.Q.value = 0.9;
    this.shelf = ctx.createBiquadFilter(); this.shelf.type = 'highshelf'; this.shelf.frequency.value = 3000; this.shelf.gain.value = 0;
    this.input.connect(this.hp).connect(this.lp).connect(this.shelf).connect(dest);
    // Drive: a pre-gain into a fixed tanh curve. The curve's small-signal slope is K / tanh(K), so driveOut starts at
    // tanh(K) / K: with the thumb straight the drums pass at unity and uncoloured. More pre-gain, more saturation,
    // and the output is pulled back by 1 / sqrt(pre) so louder drive is not just louder.
    this.drive = ctx.createGain(); this.shaper = ctx.createWaveShaper(); this.driveOut = ctx.createGain();
    const K = 3, n = 1024, curve = new Float32Array(n); for (let i = 0; i < n; i++) { const x = i * 2 / (n - 1) - 1; curve[i] = Math.tanh(K * x) / Math.tanh(K); }
    this.shaper.curve = curve; this.shaper.oversample = '2x'; this.unity = Math.tanh(K) / K; this.driveOut.gain.value = this.unity;
    this.drive.connect(this.shaper).connect(this.driveOut); // the caller connects driveOut, so its master level still applies
    // Delay send: dotted eighth at the track's tempo, feedback 0.35, darkened by a 4 kHz low-pass.
    this.sendDelay = ctx.createGain(); this.sendDelay.gain.value = 0;
    this.dly = ctx.createDelay(2); this.fb = ctx.createGain(); this.fb.gain.value = 0.35;
    const dark = ctx.createBiquadFilter(); dark.type = 'lowpass'; dark.frequency.value = 4000;
    this.sendDelay.connect(this.dly).connect(dark).connect(this.fb).connect(this.dly); dark.connect(this.input);
    // Reverb send: a generated 1.8 s stereo impulse with an exponential tail.
    this.sendReverb = ctx.createGain(); this.sendReverb.gain.value = 0;
    this.rev = ctx.createConvolver(); this.rev.buffer = Fx.impulse(ctx, 1.8); this.sendReverb.connect(this.rev).connect(this.input);
    this.setBpm(120);
  }
  static impulse(ctx, seconds) {
    const len = Math.floor(ctx.sampleRate * seconds), b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.4); }
    return b;
  }
  setBpm(bpm) { this.dly.delayTime.setTargetAtTime(0.75 * 60 / Math.max(40, bpm), this.ctx.currentTime, RAMP); }
  // key: one of FX[].key or 'bright'; level 0..1.
  set(key, level) {
    const t = this.ctx.currentTime, v = Math.min(1, Math.max(0, level)); this.state[key] = v;
    if (key === 'lowpass') this.lp.frequency.setTargetAtTime(300 * Math.pow(60, v), t, RAMP); // 300 Hz closed, 18 kHz open
    else if (key === 'highpass') this.hp.frequency.setTargetAtTime(1500 * Math.pow(20 / 1500, v), t, RAMP); // 1.5 kHz closed, 20 Hz open
    else if (key === 'delay') this.sendDelay.gain.setTargetAtTime(0.6 * (1 - v), t, RAMP);
    else if (key === 'reverb') this.sendReverb.gain.setTargetAtTime(0.8 * (1 - v), t, RAMP);
    else if (key === 'drive') { const pre = 1 + 11 * (1 - v); this.drive.gain.setTargetAtTime(pre, t, RAMP); this.driveOut.gain.setTargetAtTime(this.unity / Math.sqrt(pre), t, RAMP); }
    else if (key === 'bright') this.shelf.gain.setTargetAtTime(-12 + 14 * v, t, RAMP); // hand low = dark, hand high = +2 dB
  }
  // One mono line for the page: current cutoffs, sends, drive and shelf.
  describe() {
    const s = this.state, hz = f => f >= 1000 ? (f / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : Math.round(f) + '';
    return `LP ${hz(300 * Math.pow(60, s.lowpass))}  HP ${hz(1500 * Math.pow(20 / 1500, s.highpass))}  DLY ${Math.round((1 - s.delay) * 100)}  REV ${Math.round((1 - s.reverb) * 100)}  DRV ${Math.round((1 - s.drive) * 100)}  BRI ${(-12 + 14 * s.bright).toFixed(0)}dB`;
  }
}
