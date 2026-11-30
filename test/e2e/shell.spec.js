const { test, expect, _electron: electron } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const PY = '/Users/timjordan/dev/second-brain/projects/ASCII-Music-Visualiser/outputs/poc/.venv/bin/python';
const CLIP = '/Users/timjordan/dev/second-brain/.claude/worktrees/ascii-visualizer-platform-plan-e615be/projects/ASCII-Music-Visualiser/process/spikes/electron/clip20.wav';
const ROOT = path.resolve(__dirname, '../..');

test.describe.configure({ mode: 'serial' });

let app, page, data, id;

test.beforeAll(async () => {
  data = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-e2e-'));
  app = await electron.launch({ args: [ROOT], cwd: ROOT, env: { ...process.env, PP_APP_DATA: data, PP_PYTHON: PY } });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate(() => { window.__ev = []; window.bridge.onJob((e) => window.__ev.push(e)); });
});

test.afterAll(async () => {
  await app.close();
  fs.rmSync(data, { recursive: true, force: true });
});

test('window loads app://ui/index.html with title', async () => {
  expect(page.url()).toBe('app://ui/index.html');
  expect(await page.title()).toBe('Print Performer');
});

test('setup is ready in PP_PYTHON mode', async () => {
  expect((await page.evaluate(() => window.bridge.setupStatus())).ready).toBe(true);
});

test('analyse runs to done, and a second analyse is busy', async () => {
  const r = await page.evaluate((p) => window.bridge.analyse({ path: p }), CLIP);
  expect(r.id).toMatch(/^[a-f0-9]{10}$/);
  id = r.id;
  expect(await page.evaluate((p) => window.bridge.analyse({ path: p }), CLIP)).toEqual({ error: 'busy' });
  await expect.poll(() => page.evaluate(() => window.__ev.some((e) => e.stage === 'done' || e.stage === 'error')), { timeout: 300000, intervals: [1000] }).toBe(true);
  const ev = await page.evaluate(() => window.__ev);
  const last = ev[ev.length - 1];
  expect(last.error, JSON.stringify(last)).toBeFalsy();
  expect(last.stage).toBe('done');
  expect(fs.existsSync(path.join(data, 'tracks', id, 'track.json'))).toBe(true);
  expect((await page.evaluate((p) => window.bridge.analyse({ path: p }), CLIP))).toEqual({ id, cached: true });
});

test('range request returns 206', async () => {
  const t = JSON.parse(fs.readFileSync(path.join(data, 'tracks', id, 'track.json'), 'utf8'));
  const res = await page.evaluate(async ([id, rel]) => {
    const r = await fetch(window.bridge.trackBase(id) + rel, { headers: { Range: 'bytes=0-99' } });
    return { status: r.status, len: (await r.arrayBuffer()).byteLength, cr: r.headers.get('content-range') };
  }, [id, t.stems.drums]);
  expect(res.status).toBe(206);
  expect(res.len).toBe(100);
  expect(res.cr).toMatch(/^bytes 0-99\//);
});

test('library lists the track', async () => {
  const lib = await page.evaluate(() => window.bridge.library());
  expect(lib.map((t) => t.id)).toContain(id);
  expect(lib.find((t) => t.id === id).bytes).toBeGreaterThan(0);
});

test('cancel kills the process group and removes the folder', async () => {
  const copy = path.join(data, 'clip-copy.wav');
  fs.copyFileSync(CLIP, copy);
  const r = await page.evaluate((p) => window.bridge.analyse({ path: p }), copy);
  expect(r.id).toBeTruthy();
  const dir = path.join(data, 'tracks', r.id);
  await new Promise((r) => setTimeout(r, 4000));
  await page.evaluate(() => window.bridge.cancel());
  let pids = '';
  try { pids = execFileSync('pgrep', ['-f', dir]).toString().trim(); } catch {}
  expect(pids).toBe('');
  expect(fs.existsSync(dir)).toBe(false);
});

test('path outside the roots is not served', async () => {
  const res = await page.evaluate(async () => {
    const out = [];
    for (const u of ['app://ui/../../etc/hosts', 'app://ui/%2e%2e/%2e%2e/etc/hosts', 'app://tracks/..%2f..%2fengine.json', 'app://nope/x']) {
      try { const r = await fetch(u); out.push([r.status, (await r.text()).includes('localhost')]); } catch { out.push(['err', false]); }
    }
    return out;
  });
  for (const [s, leaked] of res) { expect(s).not.toBe(200); expect(leaked).toBe(false); }
});
