const { spawn, execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { P, state, envPython, log } = require('./setup');

const ID = /^[a-f0-9]{10}$/;
const PCT = /(\d+(?:\.\d+)?)%/g;
const SPANS = { download: [5, 10], separate: [15, 55] };
let cur = null; // {id, dir, child, cancelled}
let emit = () => {};

const sha = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 10);
const trackJson = (id) => path.join(P.tracks, id, 'track.json');

function jobPath() {
  const dev = process.env.PP_PYTHON ? ':/opt/homebrew/bin' : ''; // dev fallback for ffmpeg
  return [P.bin, P.bundledBin, '/usr/bin:/bin'].join(':') + dev;
}

function readStatus(dir) {
  let s;
  try { s = JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8')); } catch { return null; }
  const span = SPANS[s.stage];
  if (span) {
    try {
      const f = path.join(dir, 'log.txt');
      const fd = fs.openSync(f, 'r');
      const size = fs.fstatSync(fd).size, n = Math.min(size, 4000), b = Buffer.alloc(n);
      fs.readSync(fd, b, 0, n, size - n);
      fs.closeSync(fd);
      const m = [...b.toString('utf8').matchAll(PCT)];
      if (m.length) s.pct = span[0] + Math.round(span[1] * Math.min(100, parseFloat(m[m.length - 1][1])) / 100);
    } catch {}
  }
  return s;
}

function killGroup(sig) { try { process.kill(-cur.child.pid, sig); } catch {} }

async function analyse({ url, path: file } = {}) {
  let key;
  if (url != null) {
    let u;
    try { u = new URL(url); } catch { return { error: 'bad link' }; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: 'bad link' };
    key = String(url);
  } else if (file) {
    try {
      const st = fs.statSync(file);
      if (!st.isFile()) return { error: 'bad file' };
      fs.accessSync(file, fs.constants.R_OK);
      key = `${file}${st.size}${st.mtimeMs}`;
    } catch { return { error: 'bad file' }; }
  } else return { error: 'bad link' };
  if (!state.ready) return { error: 'not ready' };
  if (cur) return { error: 'busy' };
  const id = sha(key);
  const dir = path.join(P.tracks, id);
  if (fs.existsSync(trackJson(id))) return { id, cached: true };
  fs.mkdirSync(dir, { recursive: true });
  const out = fs.openSync(path.join(dir, 'spawn.txt'), 'w');
  const child = spawn(envPython(), [path.join(P.engine, 'analyse.py'), dir, ...(url != null ? ['--url', url] : ['--file', file])], {
    detached: true,
    stdio: ['ignore', out, out],
    cwd: P.engine,
    env: { ...process.env, PATH: jobPath(), TORCH_HOME: path.join(P.models, 'torch'), HF_HOME: path.join(P.models, 'hf'), PYTORCH_ENABLE_MPS_FALLBACK: '1' },
  });
  fs.closeSync(out);
  const job = (cur = { id, dir, child, cancelled: false, last: '' });
  const send = (ev) => { const j = JSON.stringify(ev); if (j !== job.last) { job.last = j; emit(ev); } };
  const poll = () => {
    const s = readStatus(dir);
    if (s) send({ id, stage: s.stage, pct: s.pct, msg: s.msg, error: s.error || undefined });
    return s;
  };
  send({ id, stage: 'queued', pct: 0, msg: 'starting' });
  const timer = setInterval(poll, 250);
  job.exited = new Promise((resolve) => {
    const fin = (code, err) => {
      clearInterval(timer);
      cur = null;
      if (!job.cancelled) {
        const s = poll();
        if (!s || (s.stage !== 'done' && s.stage !== 'error')) {
          const ok = code === 0 && fs.existsSync(trackJson(id));
          send({ id, stage: ok ? 'done' : 'error', pct: ok ? 100 : (s ? s.pct : 0), error: ok ? undefined : (err || `engine exited with code ${code}`) });
        }
      }
      resolve();
    };
    child.on('error', (e) => fin(-1, e.message));
    child.on('exit', (code) => fin(code));
  });
  return { id };
}

async function cancel() {
  if (!cur) return;
  const job = cur;
  job.cancelled = true;
  killGroup('SIGTERM');
  const t = setTimeout(() => killGroup('SIGKILL'), 3000);
  await job.exited;
  clearTimeout(t);
  killGroup('SIGKILL'); // sweep stragglers in the group
  fs.rmSync(job.dir, { recursive: true, force: true });
  emit({ id: job.id, stage: 'error', pct: 0, error: 'cancelled' });
}

// Called on before-quit. Returns after SIGKILL deadline.
async function shutdown() {
  if (!cur) return;
  const job = cur;
  killGroup('SIGTERM');
  const t = setTimeout(() => killGroup('SIGKILL'), 3000);
  await Promise.race([job.exited, new Promise((r) => setTimeout(r, 3200))]);
  clearTimeout(t);
}

function cleanIncomplete() {
  for (const id of fs.readdirSync(P.tracks)) {
    if (ID.test(id) && !fs.existsSync(trackJson(id))) fs.rmSync(path.join(P.tracks, id), { recursive: true, force: true });
  }
}

function dirBytes(d) {
  let n = 0;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    n += e.isDirectory() ? dirBytes(p) : fs.statSync(p).size;
  }
  return n;
}

function library() {
  const rows = [];
  for (const id of fs.readdirSync(P.tracks)) {
    if (!ID.test(id)) continue;
    try {
      const f = trackJson(id);
      const t = JSON.parse(fs.readFileSync(f, 'utf8'));
      rows.push({ id, title: t.title, duration: t.duration, bytes: dirBytes(path.join(P.tracks, id)), at: fs.statSync(f).mtimeMs });
    } catch {}
  }
  return rows.sort((a, b) => b.at - a.at).map(({ at, ...r }) => r);
}

function deleteTrack(id) {
  if (!ID.test(id) || (cur && cur.id === id)) return;
  fs.rmSync(path.join(P.tracks, id), { recursive: true, force: true });
}

function diagnostics(versions) {
  const tail = (f, n) => { try { return fs.readFileSync(f, 'utf8').split('\n').slice(-n).join('\n'); } catch { return '(none)'; } };
  let latest = null, at = 0;
  try {
    for (const id of fs.readdirSync(P.tracks)) {
      const f = path.join(P.tracks, id, 'log.txt');
      if (fs.existsSync(f) && fs.statSync(f).mtimeMs > at) { at = fs.statSync(f).mtimeMs; latest = f; }
    }
  } catch {}
  return `${versions}\n\n--- shell.log (last 200 lines) ---\n${tail(path.join(P.logs, 'shell.log'), 200)}\n\n--- latest job log.txt${latest ? ` (${path.basename(path.dirname(latest))})` : ''} (last 200 lines) ---\n${latest ? tail(latest, 200) : '(none)'}\n`;
}

module.exports = { analyse, cancel, shutdown, cleanIncomplete, library, deleteTrack, diagnostics, onEvent: (f) => { emit = f; } };
