// Full first launch with no dev shortcuts: uv builds the env, yt-dlp downloads, then a link analyses.
// Slow and needs the network, so it runs only with PP_E2E_FULL=1.
const { test, expect, _electron: electron } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const LINK = process.env.PP_TEST_LINK || 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
test.skip(!process.env.PP_E2E_FULL, 'set PP_E2E_FULL=1');
test.describe.configure({ mode: 'serial' });
let app, page, data;
const errors = [];

test.beforeAll(async () => {
  data = process.env.PP_TEST_APP_DATA || fs.mkdtempSync(path.join(os.tmpdir(), 'pp-full-'));
  const env = { ...process.env, PP_APP_DATA: data };
  delete env.PP_PYTHON;
  env.PATH = '/usr/bin:/bin'; // no Homebrew: the app must use only what it bundles or downloads
  const exe = process.env.PP_TEST_EXE; // packaged app binary, or run from source
  app = await electron.launch(exe ? { executablePath: exe, env } : { args: [ROOT], cwd: ROOT, env });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
});

test.afterAll(async () => { await app.close(); });

test('setup builds the engine from uv.lock', async () => {
  await expect(page.locator('#setupPanel')).toBeVisible();
  await expect(page.locator('#setupPanel')).toBeHidden({ timeout: 15 * 60_000 });
  expect(fs.existsSync(path.join(data, 'engine.json'))).toBe(true);
  expect(fs.existsSync(path.join(data, 'bin/yt-dlp'))).toBe(true);
  expect(fs.existsSync(path.join(data, 'bin/ffmpeg'))).toBe(true);
});

test('a link analyses through the UI on the built env', async () => {
  await page.fill('#url', LINK);
  await page.click('#analyse');
  await expect.poll(() => page.evaluate(() => window.pp.st.mode), { timeout: 10 * 60_000, intervals: [2000] }).toBe('stems');
  const ids = fs.readdirSync(path.join(data, 'tracks'));
  const log = fs.readFileSync(path.join(data, 'tracks', ids[0], 'log.txt'), 'utf8');
  expect(log).toContain('-d mps');
  expect(errors).toEqual([]);
});
