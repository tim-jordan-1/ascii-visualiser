// Browser check of ui/ against the mock bridge. Run: PW=/path/to/node_modules node test/ui-check.mjs
import { mkdtempSync, cpSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, '..');
const { chromium } = createRequire(import.meta.url)(join(process.env.PW || root + '/node_modules', 'playwright'));
const tmp = mkdtempSync(join(tmpdir(), 'pp-ui-')); cpSync(join(root, 'ui'), tmp, { recursive: true }); cpSync(join(here, 'mock-bridge.js'), join(tmp, 'mock-bridge.js'));
const idx = join(tmp, 'index.html'); writeFileSync(idx, readFileSync(idx, 'utf8').replace('<script type="module"', '<script src="./mock-bridge.js"></script>\n<script type="module"'));
const dir = join(tmp, 'tracks/abc0123456'); mkdirSync(dir, { recursive: true });
const keys = ['kick', 'tops', 'bass', 'vocals', 'other'], stems = {};
keys.forEach((k, i) => { stems[k] = k + '.mp3'; execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${110 * (i + 1)}:duration=3`, join(dir, k + '.mp3')]); });
writeFileSync(join(dir, 'track.json'), JSON.stringify({ schema: 1, title: 'Fixture Song', bpm: 120, duration: 3, beats: [0, 0.5, 1, 1.5, 2, 2.5], downbeats: [0, 2], stems, lyrics: [{ t: 500, word: 'hello' }], sections: [0, 1, 2, 3, 4].map(i => ({ start: i * 0.6, end: i * 0.6 + 0.6 })) }));
const srv = spawn('python3', ['-m', 'http.server', '8765', '-d', tmp], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 800));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const page = await (await b.newContext({ permissions: ['camera'] })).newPage(), errs = [];
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', e => errs.push(e.stack.split('\n').slice(0, 3).join(' / ')));
await page.addInitScript(() => localStorage.setItem('pp-setup-done:v1', '1'));
try {
  await page.goto('http://localhost:8765/index.html');
  await page.waitForSelector('#setupPanel:not([hidden])', { timeout: 3000 });
  ok(/Setting up the analysis engine \(about 1\.6 GB, one time\)/.test(await page.textContent('#setupPanel')), 'setup panel shown with text');
  ok(await page.isDisabled('#analyse'), 'Analyse disabled during setup');
  console.log('  bar:', (await page.textContent('#setupBar')).trim(), '|', await page.textContent('#setupLine'));
  await page.waitForSelector('#setupPanel', { state: 'hidden', timeout: 5000 }); ok(!(await page.isDisabled('#analyse')), 'setup panel hid, Analyse enabled');
  ok(/New version v0\.2\.0 available/.test(await page.textContent('#update')), 'update notice'); await page.click('#update'); ok((await page.evaluate(() => __opened))[0].startsWith('https://'), 'update opens external');
  await page.fill('#url', 'ftp://x'); await page.click('#analyse'); await page.waitForFunction(() => /not an http/.test(document.getElementById('job').textContent)); ok(true, 'bad link message');
  await page.fill('#url', 'https://youtu.be/x'); await page.click('#analyse');
  await page.waitForFunction(() => pp.st.mode === 'stems', null, { timeout: 8000 }); ok(await page.textContent('#title') === 'Fixture Song', 'Analyse -> events -> loadStems loaded the track');
  const lib = await page.textContent('#library');
  ok((await page.$$('#library .row')).length === 1 && /Fixture Song/.test(lib) && /0:03 · 5 MB/.test(lib), 'library renders: ' + lib);
  page.once('dialog', d => d.accept()); await page.click('#library .del'); await page.waitForFunction(() => !document.querySelector('#library .row')); ok(true, 'library delete with confirm');
  await page.click('#handsBtn');
  try { await page.waitForFunction(() => /fps|failed|blocked/.test(document.getElementById('camMsg').textContent), null, { timeout: 30000 }); } catch {}
  const cam = await page.textContent('#camMsg'); ok(/fps/.test(cam), 'MediaPipe HandLandmarker from vendored files, camera running: ' + cam);
  ok(true, 'cross-origin resources: ' + JSON.stringify(await page.evaluate(() => performance.getEntriesByType('resource').map(r => r.name).filter(n => !n.startsWith(location.origin)))));
} catch (e) { ok(false, 'exception ' + e.message); }
ok(errs.length === 0, 'console errors: ' + JSON.stringify(errs));
await b.close(); srv.kill();
