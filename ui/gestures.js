// Camera hands: MediaPipe Hand Landmarker (CDN), eased landmarks in page space, continuous finger curl per finger,
// and the performance mapping. Both hands work the same way: how far each finger is curled is a continuous value,
// straight = 1, curled into the palm = 0. Left fingers set component levels, right fingers set effect amounts
// (curled = effect in). Left wrist height sets the master level, right wrist height the brightness.

const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const ORDER = ['index', 'middle', 'ring', 'pinky', 'thumb'];

const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// How open each finger is, 0 (curled into the palm) to 1 (straight), from the tip's reach past the knuckle.
// Ratios of distances within the hand, so the value does not change with the distance to the camera.
const OPEN = { index: [8, 5, 1.05, 1.7], middle: [12, 9, 1.05, 1.75], ring: [16, 13, 1.05, 1.7], pinky: [20, 17, 1.05, 1.55] }; // tip, mcp, folded ratio, straight ratio
export function fingerOpen(lm) {
  const W = lm[0], out = {}, c = (v, lo, hi) => Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  for (const f in OPEN) { const [t, m, lo, hi] = OPEN[f]; out[f] = c(d(lm[t], W) / d(lm[m], W), lo, hi); }
  out.thumb = c(d(lm[4], lm[17]) / d(lm[5], lm[17]), 1.0, 1.9);
  return out;
}
// Dead zones at both ends, so a straight finger is exactly full and a curled one exactly silent.
export const openToLevel = o => o <= 0.1 ? 0 : o >= 0.9 ? 1 : (o - 0.1) / 0.8;

// Which hand is which. With two hands the one further left on the mirrored page is the left hand, whatever the
// label says: MediaPipe's handedness is trained on selfie frames and mislabels often enough to drop a hand.
export function sides(dets) {
  if (dets.length >= 2) { const [a, b] = dets.slice(0, 2); return a.x <= b.x ? ['L', 'R'] : ['R', 'L']; }
  return dets.map(h => (h.label === 'Left' ? 'R' : 'L'));
}

export class Gestures {
  // video: hidden <video>. onEvent(type, payload): 'layer' {finger, level} and 'level' {value} from the left hand,
  // 'fx' {finger, level} and 'bright' {value} from the right hand. Levels are 0..1.
  constructor(video, onEvent) {
    this.video = video; this.onEvent = onEvent;
    this.smoothMs = 120; // easing of the curl values; higher is steadier, lower is quicker
    this.hands = { L: null, R: null }; // {pts: [[x,y]*21], open, sent, conf, wristY}
    this.running = false; this.fps = 0; this.conf = 0;
    this.frames = 0; this.fpsAt = 0;
  }
  async start() {
    if (!this.lm) {
      const vision = await import(MP + '/vision_bundle.mjs');
      const files = await vision.FilesetResolver.forVisionTasks(MP + '/wasm');
      this.lm = await vision.HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL, delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5 });
    }
    this.stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false });
    this.video.srcObject = this.stream; await this.video.play();
    this.running = true; this.lastTs = -1; this.lastNow = performance.now();
    const loop = () => { if (!this.running) return; this.frame(); this.video.requestVideoFrameCallback ? this.video.requestVideoFrameCallback(loop) : requestAnimationFrame(loop); };
    loop();
  }
  stop() {
    this.running = false;
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.video.srcObject = null; this.hands = { L: null, R: null };
  }
  // Camera frame (4:3) covers the viewport, mirrored like a mirror.
  toPage(p) {
    const W = innerWidth, H = innerHeight, s = Math.max(W / 640, H / 480), w = 640 * s, h = 480 * s;
    return [(W - w) / 2 + (1 - p.x) * w, (H - h) / 2 + p.y * h];
  }
  frame() {
    const now = performance.now(), ts = Math.max(this.lastTs + 1, Math.round(now)); this.lastTs = ts;
    const dt = Math.min(80, now - this.lastNow); this.lastNow = now;
    const res = this.lm.detectForVideo(this.video, ts);
    this.frames++; if (now - this.fpsAt > 1000) { this.fps = this.frames; this.frames = 0; this.fpsAt = now; }
    const seen = { L: false, R: false }, k = 1 - Math.exp(-dt / 60), k2 = 1 - Math.exp(-dt / this.smoothMs);
    let conf = 0;
    const dets = res.landmarks.map((lm, i) => ({ lm, label: res.handedness[i][0].categoryName, score: res.handedness[i][0].score, x: this.toPage(lm[0])[0] }));
    const which = sides(dets);
    dets.forEach(({ lm, score }, i) => {
      const side = which[i];
      if (!side || seen[side]) return; seen[side] = true; conf = Math.max(conf, score);
      const pts = lm.map(p => this.toPage(p));
      let h = this.hands[side];
      if (!h) h = this.hands[side] = { pts, open: fingerOpen(lm), sent: {}, conf: 0 };
      else for (let j = 0; j < 21; j++) { h.pts[j][0] += (pts[j][0] - h.pts[j][0]) * k; h.pts[j][1] += (pts[j][1] - h.pts[j][1]) * k; }
      h.conf = score; h.wristY = lm[0].y;
      const o = fingerOpen(lm), type = side === 'L' ? 'layer' : 'fx';
      for (const f of ORDER) {
        h.open[f] += (o[f] - h.open[f]) * k2;
        const level = openToLevel(h.open[f]);
        if (Math.abs(level - (h.sent[f] ?? -1)) > 0.01) { h.sent[f] = level; this.onEvent(type, { finger: f, level }); }
      }
    });
    for (const s in seen) if (!seen[s]) this.hands[s] = null;
    this.conf = conf;
    // Wrist heights, sent only when they move, so the audio params are not re-targeted every frame.
    const send = (side, type, value) => { const h = this.hands[side]; if (h && Math.abs(value - (h.sentY ?? -1)) > 0.005) { h.sentY = value; this.onEvent(type, { value }); } };
    if (this.hands.L) send('L', 'level', Math.min(1, Math.max(0.4, 1.25 - 1.3 * this.hands.L.wristY)));
    if (this.hands.R) send('R', 'bright', Math.min(1, Math.max(0, 1.25 - 1.3 * this.hands.R.wristY)));
  }
}
