// Print Performer proof of concept. Wires audio analysis, gestures and the outline hands into the F layout.
// Three sources: a song link or file analysed by the desktop shell (window.bridge) into stems (the real thing), a plain file played as one mix, and a synth demo.
import { Analyser, DemoTrack, parseLrc, SECTIONS, FINGERS } from './audio.js';
import { StemPlayer, COMPONENTS } from './track.js';
import { Gestures } from './gestures.js';
import { HandLayer } from './hands.js';
import { Tour } from './onboard.js';
import { Fx, FX } from './fx.js';

const $ = id => document.getElementById(id);
const B = window.bridge; // the Electron preload bridge; missing in a plain browser
const RAMP = '_.-=+*#%@';
const TICK = 50; // ms per lane column (20 fps)
const ROMAN = ['I.', 'II.', 'III.', 'IV.', 'V.'];
const DEMO_LEGEND = [['K kick', 'index'], ['S snare', 'middle'], ['h hats', 'ring'], ['B bass', 'pinky'], ['* fill', 'thumb']];

const st = {
  layers: { index: 1, middle: 1, ring: 1, pinky: 1, thumb: 1 }, // 0..1 per left finger: how open it is
  fx: { index: 1, middle: 1, ring: 1, pinky: 1, thumb: 1 }, // 0..1 per right finger: 1 = effect out of the way
  level: 0.8, want: null, sec: 0, quant: 'bar', playing: false, mode: null, // 'demo' | 'file' | 'stems'
  cols: 110, hist: [], lyrics: [], log: [], take: 1, pendingSeek: null, lastBar: -1, lastBeat: -1, track: null, base: '',
};

// --- audio graph -----------------------------------------------------------
let ctx, analyser, fx, demo, media, audioEl, player, cues = [];
function ensureCtx() {
  if (ctx) return;
  ctx = new AudioContext(); analyser = new Analyser(ctx); analyser.node.connect(ctx.destination);
  fx = new Fx(ctx, analyser.node); // the right hand's effects, shared by the demo and the stems
}
function stopAll() {
  if (demo) { demo.stop(); demo.out.disconnect(); demo = null; }
  if (audioEl) { audioEl.pause(); media.disconnect(); audioEl = null; }
  if (player) { player.release(); player = null; }
  st.playing = false; st.hist = []; st.want = null; st.sec = 0; st.pendingSeek = null; st.track = null;
}
function startDemo() {
  ensureCtx(); stopAll();
  demo = new DemoTrack(ctx, fx.input); demo.layers = st.layers; demo.level = st.level; fx.setBpm(demo.bpm);
  demo.out.connect(fx.sendDelay); demo.out.connect(fx.sendReverb); // one mix, so the sends take all of it
  st.mode = 'demo'; st.lyrics = []; $('title').textContent = 'demo-mix (synth)'; $('scrub').disabled = true;
  setLegend(DEMO_LEGEND); setMovements(SECTIONS.map((n, i) => [n, null]));
  play(true); tour.check();
}
function loadFile(file) {
  ensureCtx(); stopAll();
  audioEl = new Audio(URL.createObjectURL(file));
  media = ctx.createMediaElementSource(audioEl); media.connect(analyser.node);
  audioEl.addEventListener('loadedmetadata', () => { cues = SECTIONS.map((_, i) => audioEl.duration * i / 5); });
  st.mode = 'file'; $('title').textContent = file.name.replace(/\.[^.]+$/, ''); $('scrub').disabled = false;
  setLegend(DEMO_LEGEND); setMovements(SECTIONS.map(n => [n, null]));
  play(true); tour.check();
}
async function loadStems(id) {
  ensureCtx(); stopAll();
  st.base = B.trackBase(id);
  const track = await (await fetch(st.base + 'track.json', { cache: 'no-store' })).json();
  player = new StemPlayer(ctx, fx);
  jobMsg('loading stems'); jobUI({ stage: 'done', pct: 100, msg: 'loading stems' });
  await player.load(track, st.base, f => { const m = `loading stems ${Math.round(f * 100)}%`; jobMsg(m); jobUI({ stage: 'done', pct: 100, msg: m }); });
  jobEnd();
  st.mode = 'stems'; st.track = track; st.lyrics = track.lyrics; $('title').textContent = track.title.replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '').trim(); $('scrub').disabled = false; // pictographs in a YouTube title break the serif headline
  for (const c of COMPONENTS) player.setGate(c.key, GAIN(st.layers[c.finger]));
  player.setLevel(st.level);
  setLegend(COMPONENTS.map(c => [`${c.glyph} ${c.label}`, c.finger]));
  setMovements(track.sections.map(s => [`${mmss(s.start)}–${mmss(s.end)}`, s]));
  const summary = `${Object.keys(track.stems).length} stems · ${track.lyrics.length} words · ${track.sections.length} sections`;
  // Without a user gesture on this page the context stays suspended, so wait for Play instead of pretending to run.
  if (ctx.state === 'running') { jobMsg(summary); play(true); } else { jobMsg(summary + ' · press play'); player.play(); player.pause(); }
  tour.check();
}
function play(on) {
  if (!st.mode) return startDemo();
  st.playing = on;
  if (ctx.state === 'suspended') ctx.resume();
  if (st.mode === 'demo') on ? demo.start() : demo.stop();
  else if (st.mode === 'file') on ? audioEl.play() : audioEl.pause();
  else on ? player.play() : player.pause();
  $('playIcon').setAttribute('d', on ? 'M2 1h3.5v12H2zM8.5 1H12v12H8.5z' : 'M3 1 L12 7 L3 13 Z');
  $('play').setAttribute('aria-label', on ? 'Pause' : 'Play');
}
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// Position in the music: {bar, beat (float 0..4), sec, bpm}.
function position(now) {
  if (st.mode === 'demo') { const p = demo.pos(); st.sec = p.sec; return p; }
  if (st.mode === 'stems') { const p = player.pos(); st.sec = p.sec; return p; }
  const b = analyser.beatAt(now), bar = Math.floor(b / 4);
  if (audioEl && cues.length) { const t = audioEl.currentTime; st.sec = Math.max(0, cues.findLastIndex(c => c <= t)); }
  return { bar, beat: b - bar * 4, sec: st.sec, bpm: analyser.bpm };
}

// --- performance events -----------------------------------------------------
const GAIN = v => Math.pow(v, 1.5); // half open sounds about half as loud
const logged = {};
function onEvent(type, p) {
  const now = performance.now();
  if (type === 'level') { st.level = p.value; if (demo) demo.level = p.value; if (player) player.setLevel(p.value); return; }
  if (type === 'bright') { st.bright = p.value; if (fx) fx.set('bright', p.value); return; }
  if (type === 'fx') {
    st.fx[p.finger] = p.level; if (fx) fx.set(FX.find(e => e.finger === p.finger).key, p.level);
    const tenth = Math.round(p.level * 10); if (tenth === logged['fx:' + p.finger]) return; logged['fx:' + p.finger] = tenth;
    return st.log.push({ t: Math.round(now), type, finger: p.finger, level: tenth / 10 });
  }
  if (type === 'layer') {
    // From the camera: level 0..1 as the finger curls. From a key: a toggle between silent and full.
    const v = p.level === undefined ? (st.layers[p.finger] > 0 ? 0 : 1) : p.level;
    st.layers[p.finger] = v;
    if (player) { const c = COMPONENTS.find(c => c.finger === p.finger); player.setGate(c.key, GAIN(v)); }
    const tenth = Math.round(v * 10); if (tenth === logged[p.finger]) return; logged[p.finger] = tenth; // log changes, not every frame
    return st.log.push({ t: Math.round(now), type, finger: p.finger, level: tenth / 10 });
  }
  st.log.push({ t: Math.round(now), type, ...p });
  if (type === 'section') {
    st.want = p.sec;
    if (st.mode === 'demo') { demo.queue(p.sec); if (st.quant === 'now') demo.next = Math.min(demo.next, ctx.currentTime); }
    else { st.pendingSeek = p.sec; if (st.quant === 'now') seekNow(); }
  }
}
function seekNow() {
  if (st.pendingSeek === null) return;
  if (st.mode === 'stems') player.seek(st.track.sections[st.pendingSeek].start);
  else if (audioEl && cues.length) audioEl.currentTime = cues[st.pendingSeek];
  st.sec = st.pendingSeek; st.pendingSeek = null; st.want = null;
}

// --- lanes -----------------------------------------------------------------
// One sample per tick. r[i] = {hit, env} for the five rows in finger order; voice/pitch for the contour.
function pushSample(rows, pos, voice, pitch) {
  st.hist.push({ L: { ...st.layers }, r: rows, ph: pos.beat - Math.floor(pos.beat), beatIdx: Math.floor(pos.beat), voice, pitch });
  if (st.hist.length > 400) st.hist.shift();
}
function lanes(cols, glyphs) {
  const H = st.hist, n = H.length, rowsB = Array.from({ length: 6 }, () => new Array(cols).fill(' ')), rowsV = Array.from({ length: 4 }, () => new Array(cols).fill(' '));
  const g = v => RAMP[Math.min(8, Math.floor(v * 9))];
  for (let x = 0; x < cols; x++) {
    const s = H[n - cols + x]; if (!s) continue;
    FINGERS.forEach((f, i) => { const r = s.r[i], lv = s.L[f], e = r.env * lv; rowsB[i][x] = lv > 0.02 ? (r.hit && lv > 0.5 ? glyphs[i] : e > 0.1 ? g(e) : '_') : ' '; });
    rowsB[5][x] = s.ph < 0.12 ? (s.beatIdx % 4 === 0 ? '|' : ':') : '.';
    if (s.voice > 0.08) { const y = 3 - Math.round(s.pitch * 3); rowsV[y][x] = s.voice > 0.6 ? '#' : s.voice > 0.3 ? '+' : '-'; }
  }
  return { beats: rowsB.map(r => r.join('')).join('\n'), voc: rowsV.map(r => r.join('')).join('\n') };
}
function terrain(spec, cols, rows) {
  const out = Array.from({ length: rows }, () => new Array(cols).fill(' ')), ramp = ' .:-=+*#%@', Hh = rows * (0.4 + 0.6 * st.level);
  for (let x = 0; x < cols; x++) {
    const i = x / cols * 63, a = spec[Math.floor(i)] * (1 - i % 1) + spec[Math.min(63, Math.ceil(i))] * (i % 1);
    const h = Math.min(rows - 1, Math.floor(a * Hh));
    for (let k = 0; k < h; k++) out[rows - 1 - k][x] = ramp[Math.min(9, Math.floor((1 - k / Math.max(1, h)) * 10))];
  }
  return out.map(r => r.join('')).join('\n');
}

// --- lyrics ----------------------------------------------------------------
function musicMs() { return st.mode === 'file' ? audioEl.currentTime * 1000 : st.mode === 'stems' ? player.time() * 1000 : 0; }
function wordsNow() {
  if (st.mode === 'demo') return { words: demo.currentWords(), age: 0 };
  const t = musicMs(); let i = -1;
  while (i + 1 < st.lyrics.length && st.lyrics[i + 1].t <= t) i++;
  return { words: i < 0 ? [] : st.lyrics.slice(0, i + 1).map(w => w.word), age: i < 0 ? 1e9 : t - st.lyrics[i].t };
}

// --- page pieces -----------------------------------------------------------
function setLegend(rows) { [...$('legend').children].slice(0, 5).forEach((d, i) => { d.children[0].textContent = rows[i][0]; d.children[1].textContent = FINGERS[i].padEnd(6) + ' 100'; }); }
function setMovements(items) {
  [...$('moves').children].forEach((li, i) => {
    const [name] = items[i] || ['—'];
    li.firstElementChild.innerHTML = `<span class="n">${ROMAN[i]}</span> ${name}`;
  });
}
function jobMsg(s) { $('job').textContent = s; }

// --- render ----------------------------------------------------------------
const handLayer = new HandLayer($('hands'), { color: '#1F1B17', fillOp: 0.035, lineOp: 0.7, tipColor: '#B23A2A', id: 'f' });
const gestures = new Gestures($('cam'), onEvent);
const tour = new Tour(() => ({ hasTrack: !!st.mode, cameraOn: gestures.running, camMsg: $('camMsg').textContent, legend: [...$('legend').children].slice(0, 5).map(d => [d.children[0].textContent, d.children[1].textContent]) }));
let lastTick = 0, lastInst = 0;
const hitLatch = [false, false, false, false, false]; // a hit lasts one frame; hold it until the next 50 ms tick samples it
function measure() { st.cols = Math.max(40, Math.floor(($('beats').parentElement.clientWidth) / 8.4)); }
addEventListener('resize', measure); measure();

function frame(now) {
  requestAnimationFrame(frame);
  if (gestures.running) {
    const hs = [];
    if (gestures.hands.L) hs.push({ pts: gestures.hands.L.pts, lit: FINGERS.filter(f => st.layers[f] > 0.02) });
    if (gestures.hands.R) hs.push({ pts: gestures.hands.R.pts, lit: FINGERS.filter(f => st.fx[f] < 0.98) }); // a lit tip = that effect is in
    handLayer.draw(hs);
    $('camMsg').textContent = `camera · mirrored · ${gestures.fps} fps · conf ${gestures.conf.toFixed(2)}`;
  }
  if (!st.playing || !analyser) return;
  const pos = position(now);
  let rows, voice, pitch, spec, glyphs;
  if (st.mode === 'stems') {
    const m = COMPONENTS.map((c, i) => player.meters[c.key].read(now, c.key === 'other'));
    rows = m; voice = m[3].level * 0.9; pitch = m[3].pitch; spec = m[4].spec; glyphs = COMPONENTS.map(c => c.glyph);
  } else {
    const a = analyser.read(now);
    rows = [{ hit: a.hit.kick, env: a.env.kick }, { hit: a.hit.snare, env: a.env.snare }, { hit: a.hit.hats, env: a.env.hats }, { hit: false, env: a.env.bass }, { hit: a.hit.fill, env: a.env.fill }];
    voice = a.voice; pitch = a.pitch; spec = a.spec; glyphs = ['K', 'S', 'h', '=', '*'];
  }
  // Quantized section jump: on the next bar line or beat of the grid.
  if (st.pendingSeek !== null && st.mode !== 'demo') {
    const newBar = pos.bar !== st.lastBar, newBeat = Math.floor(pos.beat) !== st.lastBeat;
    if (st.quant === 'bar' ? newBar : newBeat) seekNow();
  }
  st.lastBar = pos.bar; st.lastBeat = Math.floor(pos.beat);
  rows.forEach((r, i) => { if (r.hit) hitLatch[i] = true; });
  if (now - lastTick >= TICK) {
    lastTick = now; pushSample(rows.map((r, i) => ({ hit: hitLatch[i], env: r.env })), pos, voice, pitch); hitLatch.fill(false);
    const L = lanes(st.cols, glyphs);
    $('beats').textContent = L.beats; $('voc').textContent = L.voc;
    const { words, age } = wordsNow(), w = words[words.length - 1] || '';
    const sung = st.mode === 'demo' || voice > 0.12 || age < 1200;
    $('word').textContent = sung ? w : '';
    $('word').style.fontSize = Math.round(48 + Math.min(1, voice * 1.4) * 84) + 'px';
    $('prev').textContent = words.length > 1 && sung ? words.slice(-4, -1).join(' ') : (w && sung ? '' : 'voice rests');
    $('tempo').textContent = `${pos.bpm} BPM${st.mode === 'file' && !analyser.hasGrid ? ' (assumed)' : ''} · bar ${pos.bar + 1} · beat ${Math.floor(pos.beat) + 1}`;
    $('level').textContent = Math.round(st.level * 100);
    const left = 4 - Math.floor(pos.beat), queued = st.want !== null && st.want !== pos.sec;
    const names = st.mode === 'stems' ? ROMAN : SECTIONS;
    $('queueMsg').textContent = queued ? `next: ${names[st.want]} in ${left} ${left === 1 ? 'beat' : 'beats'}` : `playing ${names[pos.sec].toLowerCase()}`;
    [...$('moves').children].forEach((li, i) => { li.className = i === pos.sec ? 'playing' : (queued && i === st.want ? 'queued' : ''); li.querySelector('small span').textContent = i === pos.sec ? 'PLAYING' : (queued && i === st.want ? 'NEXT BAR' : 'READY'); });
    [...$('legend').children].slice(0, 5).forEach((d, i) => { const lv = st.layers[FINGERS[i]]; d.classList.toggle('on', lv > 0.02); d.children[1].textContent = FINGERS[i].padEnd(6) + String(Math.round(lv * 100)).padStart(4); });
    if (st.mode === 'file' && audioEl.duration) $('scrub').value = Math.round(audioEl.currentTime / audioEl.duration * 1000);
    if (st.mode === 'stems') $('scrub').value = Math.round(player.time() / player.duration() * 1000);
  }
  if (now - lastInst >= 100) { lastInst = now; $('inst').textContent = terrain(spec, st.cols + 14, 16); $('fx').textContent = fx.describe(); }
}
requestAnimationFrame(frame);

// --- analysis jobs ---------------------------------------------------------
// The progress panel: an ASCII bar with a spinner, the stage list, and the time since the click.
const STAGES = ['download', 'separate', 'beats', 'lyrics', 'done'];
const job = { t0: 0, spin: 0, timer: null, src: '' };
function jobStart(src) {
  job.t0 = performance.now(); job.src = src; $('jobSrc').textContent = src; $('jobHead').textContent = 'ANALYSING';
  $('jobPanel').classList.remove('error'); $('jobPanel').hidden = false; $('analyse').disabled = true; $('analyse').textContent = 'Analysing';
  clearInterval(job.timer); job.timer = setInterval(() => { job.spin++; $('jobLine').textContent = $('jobLine').textContent.replace(/^[|\/\-\\]/, '|/-\\'[job.spin % 4]); }, 120);
}
function jobUI(s) {
  if ($('jobPanel').hidden) jobStart(job.src || 'cached track');
  const i = STAGES.indexOf(s.stage), k = Math.round((s.pct || 0) * 0.3);
  $('jobLine').textContent = `${'|/-\\'[job.spin % 4]} [${'#'.repeat(k)}${'.'.repeat(30 - k)}] ${String(s.pct || 0).padStart(3)}%  ${s.msg || s.stage}`;
  [...$('stages').children].forEach((li, n) => { li.className = n < i ? 'done' : n === i ? 'now' : ''; });
  $('jobTime').textContent = mmss((performance.now() - job.t0) / 1000);
}
function jobEnd(err) {
  clearInterval(job.timer); $('analyse').disabled = !ready; $('analyse').textContent = 'Analyse';
  if (!err) { $('jobPanel').hidden = true; return; }
  $('jobPanel').classList.add('error'); $('jobHead').textContent = 'ANALYSIS FAILED';
  $('jobLine').textContent = `x ${err}`; [...$('stages').children].forEach(li => li.classList.remove('now'));
}
const ERR = { busy: 'Another analysis is running. Wait for it to finish.', 'bad link': 'That is not an http or https link.', 'not ready': 'The analysis engine is not ready yet.' };
const fail = e => { const m = ERR[e] || String(e); jobMsg(m); jobEnd(m); };
const openTrack = id => loadStems(id).catch(e => fail('could not load the track: ' + e.message));
// One subscription for the whole page; the shell runs one job at a time.
if (B) B.onJob(s => {
  if (s.stage === 'done') return openTrack(s.id).then(refreshLib);
  if (s.stage === 'error' && s.error === 'cancelled') { jobMsg('analysis cancelled'); return jobEnd(); }
  if (s.stage === 'error') return fail('analysis failed: ' + (s.error || s.msg || 'unknown'));
  jobMsg(`${s.stage} ${s.pct}% · ${s.msg}`); jobUI(s);
});
$('jobCancel').onclick = () => { if (B) B.cancel(); };
async function analyse(arg, label) {
  ensureCtx(); jobStart(label); jobUI({ stage: 'download', pct: 0, msg: 'starting' });
  try {
    const r = await B.analyse(arg);
    if (r.error) return fail(r.error);
    if (r.cached) openTrack(r.id);
  } catch (e) { fail(e.message); }
}
const analyseLink = url => analyse({ url }, url.replace(/^https?:\/\//, ''));
const analyseFile = file => analyse({ path: B.pathForFile(file) }, file.name);

// --- engine setup, library, footer, updates (desktop shell only) ---------------
let ready = !B;
function setReady(r) { ready = r; $('setupPanel').hidden = r; $('analyse').disabled = !r; }
function setupUI({ line, pct = 0, error }) {
  const k = Math.round(pct * 0.3);
  $('setupBar').textContent = `[${'#'.repeat(k)}${'.'.repeat(30 - k)}] ${String(Math.round(pct)).padStart(3)}%`;
  $('setupLine').textContent = error ? `x ${error}` : line || '';
  $('setupRetry').hidden = !error;
}
async function refreshLib() {
  if (!B) return;
  const box = $('library'); box.textContent = '';
  for (const t of await B.library()) {
    const row = document.createElement('div'); row.className = 'row';
    const pick = document.createElement('button'); pick.className = 'pick'; pick.onclick = () => openTrack(t.id);
    pick.innerHTML = '<span class="tt"></span><span class="mt"></span>'; pick.firstChild.textContent = t.title;
    pick.lastChild.textContent = `${mmss(t.duration)} · ${(t.bytes / 1048576).toFixed(0)} MB`;
    const del = document.createElement('button'); del.className = 'del'; del.textContent = '×'; del.setAttribute('aria-label', 'Delete ' + t.title);
    del.onclick = async () => { if (confirm(`Delete "${t.title}" from the library?`)) { await B.deleteTrack(t.id); refreshLib(); } };
    row.append(pick, del); box.append(row);
  }
}
if (B) {
  $('library').insertAdjacentHTML('beforebegin', '<div class="fl" style="margin-top:8px">LIBRARY</div>');
  $('diag').hidden = $('rmEngine').hidden = false; $('analyse').disabled = true;
  B.onSetup(e => { setupUI(e); if (e.ready) setReady(true); else if (e.error) setReady(false); });
  B.setupStatus().then(s => { if (s.ready) setReady(true); else { setReady(false); setupUI({ line: s.running ? 'starting' : '', error: s.error }); } });
  $('setupRetry').onclick = () => { setupUI({ line: 'retrying' }); B.retrySetup(); };
  $('diag').onclick = async () => { await B.copyDiagnostics(); $('diag').textContent = 'Copied'; setTimeout(() => { $('diag').textContent = 'Copy diagnostics'; }, 2000); };
  $('rmEngine').onclick = async () => {
    if (!confirm('Remove the analysis engine (about 1.6 GB)? Your tracks stay. You can set it up again.')) return;
    await B.removeEngineData(); setReady(false); setupUI({ line: 'engine data removed', error: 'engine data removed. Press Retry to set it up again.' });
  };
  B.onUpdate(({ version, url }) => {
    const a = $('update'); a.textContent = `New version v${String(version).replace(/^v/, '')} available`; a.hidden = false;
    a.onclick = e => { e.preventDefault(); B.openExternal(url); };
  });
  refreshLib();
}

// --- controls --------------------------------------------------------------
$('play').onclick = () => play(!st.playing);
$('demo').onclick = () => { st.take++; $('take').textContent = String(st.take).padStart(2, '0'); startDemo(); };
$('analyse').onclick = () => { const u = $('url').value.trim(); if (!u) return; if (!B) return jobMsg('Open the desktop app to analyse links'); analyseLink(u); };
$('url').onkeydown = e => { if (e.key === 'Enter') $('analyse').click(); };
$('trackFile').onchange = e => { const f = e.target.files[0]; if (f) B ? analyseFile(f) : loadFile(f); };
$('lrcFile').onchange = async e => { const f = e.target.files[0]; if (f) st.lyrics = parseLrc(await f.text()); };
$('scrub').oninput = e => {
  if (st.mode === 'file' && audioEl.duration) audioEl.currentTime = audioEl.duration * e.target.value / 1000;
  if (st.mode === 'stems') player.seek(player.duration() * e.target.value / 1000);
};
$('settle').oninput = e => { gestures.smoothMs = +e.target.value; $('settleV').textContent = e.target.value; };
$('quant').onchange = e => { st.quant = e.target.value; };
$('handsBtn').onclick = async () => {
  const on = !gestures.running;
  $('handsBtn').setAttribute('aria-pressed', String(on));
  if (on) {
    $('camMsg').textContent = 'camera · loading model';
    try { await gestures.start(); $('camDot').classList.add('on'); $('hands').classList.remove('off'); }
    catch (err) { $('camMsg').textContent = 'camera · ' + (err.name === 'NotAllowedError' ? 'blocked' : 'failed: ' + err.message); $('handsBtn').setAttribute('aria-pressed', 'false'); }
  } else { gestures.stop(); $('camDot').classList.remove('on'); $('hands').classList.add('off'); $('camMsg').textContent = 'camera · off'; }
  tour.check();
};
$('setupBtn').onclick = () => tour.step < 0 ? tour.open(0) : tour.close(false);
$('export').onclick = () => {
  const blob = new Blob([JSON.stringify({ take: st.take, track: $('title').textContent, mode: st.mode, bpm: st.track ? st.track.bpm : (analyser ? analyser.bpm : null), events: st.log }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `take-${String(st.take).padStart(2, '0')}.json`; a.click();
};
// Keyboard fallback: 1-5 left fingers, q w e r t right hand.
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  const li = '12345'.indexOf(e.key), ri = 'qwert'.indexOf(e.key);
  if (li >= 0) onEvent('layer', { finger: FINGERS[li] });
  else if (ri >= 0) onEvent('section', { sec: ri });
  else if (e.key === ' ') { e.preventDefault(); play(!st.playing); }
});
if (tour.shouldOpen()) tour.open(0);
window.pp = { st, onEvent, gestures, get fx() { return fx; }, get player() { return player; } }; // console hooks: pp.onEvent('fx', { finger: 'index', level: 0.2 })
