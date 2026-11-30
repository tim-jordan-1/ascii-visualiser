const { app, net } = require('electron');
const { spawn, execFileSync, spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const APP_DATA = process.env.PP_APP_DATA || app.getPath('userData');
const P = {
  data: APP_DATA,
  tracks: path.join(APP_DATA, 'tracks'),
  env: path.join(APP_DATA, 'env'),
  python: path.join(APP_DATA, 'python'),
  uvCache: path.join(APP_DATA, 'uv-cache'),
  models: path.join(APP_DATA, 'models'),
  bin: path.join(APP_DATA, 'bin'),
  logs: path.join(APP_DATA, 'logs'),
  engineJson: path.join(APP_DATA, 'engine.json'),
  engine: app.isPackaged ? path.join(process.resourcesPath, 'engine') : path.join(ROOT, 'engine'),
  bundledBin: app.isPackaged ? path.join(process.resourcesPath, 'bin') : path.join(ROOT, 'vendor', 'bin'),
};
fs.mkdirSync(P.logs, { recursive: true });
fs.mkdirSync(P.tracks, { recursive: true });

function log(...a) {
  try { fs.appendFileSync(path.join(P.logs, 'shell.log'), `${new Date().toISOString()} ${a.join(' ')}\n`); } catch {}
}

const envPython = () => process.env.PP_PYTHON || path.join(P.env, 'bin', 'python');
const lockHash = () => crypto.createHash('sha256').update(fs.readFileSync(path.join(P.engine, 'uv.lock'))).digest('hex');
const GB = 1024 ** 3;
const YTDLP_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos';

const state = { ready: false, running: false, error: null };
let emit = () => {};

function checkReady() {
  if (process.env.PP_PYTHON) return true;
  try {
    return JSON.parse(fs.readFileSync(P.engineJson, 'utf8')).hash === lockHash() && fs.existsSync(envPython());
  } catch { return false; }
}

function uvPath() {
  const b = path.join(P.bundledBin, 'uv');
  return fs.existsSync(b) ? b : 'uv';
}

function run(cmd, args, opts, onLine) {
  return new Promise((resolve, reject) => {
    const c = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    for (const s of [c.stdout, c.stderr]) {
      let buf = '';
      s.on('data', (d) => {
        out += d;
        buf += d;
        const parts = buf.split(/\r?\n/);
        buf = parts.pop();
        parts.forEach((l) => l.trim() && onLine && onLine(l));
      });
    }
    c.on('error', reject);
    c.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${path.basename(cmd)} exited ${code}: ${out.trim().split('\n').slice(-3).join(' | ')}`))));
  });
}

async function doSetup() {
  const free = fs.statfsSync(P.data);
  if (free.bavail * free.bsize < 3 * GB) throw new Error('Not enough disk space. Setup needs at least 3 GB free.');
  let pct = 2, steps = 0;
  const send = (line, p) => { if (p != null) pct = p; log('setup:', line); emit({ line, pct }); };
  const env = {
    ...process.env,
    UV_PYTHON_INSTALL_DIR: P.python, UV_CACHE_DIR: P.uvCache, UV_PROJECT_ENVIRONMENT: P.env, UV_PYTHON_PREFERENCE: 'only-managed', NO_COLOR: '1',
  };
  send('Installing the audio engine (one time, a few minutes)', 2);
  await run(uvPath(), ['sync', '--frozen', '--python', '3.12'], { cwd: P.engine, env }, (l) => {
    if (/^\s*(Prepared|Installed|Downloaded)\b/.test(l)) steps++;
    send(l, Math.min(85, 5 + steps * 4));
  });
  send('Linking ffmpeg', 88);
  const ff = (await run(path.join(P.env, 'bin', 'python'), [path.join(P.engine, 'ffmpeg_path.py')], { env })).trim().split('\n').pop();
  fs.mkdirSync(P.bin, { recursive: true });
  const link = path.join(P.bin, 'ffmpeg');
  fs.rmSync(link, { force: true });
  fs.symlinkSync(ff, link);
  send('Downloading yt-dlp', 92);
  const res = await fetch(YTDLP_URL);
  if (!res.ok) throw new Error(`yt-dlp download failed: HTTP ${res.status}`);
  const yt = path.join(P.bin, 'yt-dlp');
  fs.writeFileSync(yt, Buffer.from(await res.arrayBuffer()));
  fs.chmodSync(yt, 0o755);
  send('Cleaning up', 97);
  await run(uvPath(), ['cache', 'prune'], { env }).catch((e) => log('uv cache prune failed:', e.message));
  fs.writeFileSync(P.engineJson, JSON.stringify({ hash: lockHash(), at: Date.now() }));
}

async function start() {
  if (state.running) return;
  state.error = null;
  if (checkReady()) {
    state.ready = true;
    emit({ ready: true, pct: 100 });
    const yt = path.join(P.bin, 'yt-dlp');
    if (fs.existsSync(yt) && net.isOnline()) run(yt, ['-U'], { env: process.env }).catch((e) => log('yt-dlp -U failed:', e.message));
    return;
  }
  state.ready = false;
  state.running = true;
  try {
    await doSetup();
    state.ready = true;
    emit({ ready: true, pct: 100 });
  } catch (e) {
    state.error = e.message;
    log('setup error:', e.message);
    emit({ error: e.message });
  } finally {
    state.running = false;
  }
}

function removeEngineData() {
  for (const d of [P.env, P.python, P.uvCache, P.models, P.bin, P.engineJson]) fs.rmSync(d, { recursive: true, force: true });
  state.ready = !!process.env.PP_PYTHON;
}

module.exports = {
  P, log, state, start, removeEngineData, envPython,
  onEvent: (f) => { emit = f; },
  status: () => ({ ...state }),
};
