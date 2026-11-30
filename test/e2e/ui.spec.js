// End-to-end through the real page in Electron: pick a file, analyse, play the stems, gestures by keyboard, camera, library.
const { test, expect, _electron: electron } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PY = process.env.PP_TEST_PYTHON || '/Users/timjordan/dev/second-brain/projects/ASCII-Music-Visualiser/outputs/poc/.venv/bin/python';
const CLIP = process.env.PP_TEST_CLIP || '/Users/timjordan/dev/second-brain/.claude/worktrees/ascii-visualizer-platform-plan-e615be/projects/ASCII-Music-Visualiser/process/spikes/electron/clip20.wav';
const ROOT = path.resolve(__dirname, '../..');

test.describe.configure({ mode: 'serial' });
let app, page, data;
const errors = [];

test.beforeAll(async () => {
  data = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-ui-'));
  app = await electron.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', ROOT],
    cwd: ROOT,
    env: { ...process.env, PP_APP_DATA: data, PP_PYTHON: PY },
  });
  page = await app.firstWindow();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.waitForLoadState('load');
});

test.afterAll(async () => {
  await app.close();
  fs.rmSync(data, { recursive: true, force: true });
});

test('page boots under the CSP with no errors and the engine ready', async () => {
  await expect(page.locator('#setupPanel')).toBeHidden();
  await expect(page.locator('#analyse')).toBeEnabled();
  await page.waitForTimeout(1000);
  expect(errors).toEqual([]);
});

test('demo plays without the engine', async () => {
  await page.click('#demo');
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.pp.st.playing)).toBe(true);
  await page.keyboard.press('Space');
});

test('pick a file, analyse through the UI, stems load', async () => {
  await page.setInputFiles('#trackFile', CLIP);
  await expect(page.locator('#jobPanel')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.pp.st.mode), { timeout: 5 * 60_000, intervals: [1000] }).toBe('stems');
  await expect(page.locator('#jobPanel')).toBeHidden();
  await expect(page.locator('#title')).toHaveText('clip20');
});

test('stems play and the keyboard gestures change the mix', async () => {
  if (!(await page.evaluate(() => window.pp.st.playing))) await page.click('#play');
  const scrub = () => page.evaluate(() => +document.getElementById('scrub').value);
  const s0 = await scrub();
  await page.waitForTimeout(2000);
  expect(await page.evaluate(() => window.pp.st.playing)).toBe(true);
  expect(await scrub()).toBeGreaterThan(s0);
  const before = await page.evaluate(() => window.pp.st.log.length);
  await page.keyboard.press('1');
  await page.keyboard.press('w');
  expect(await page.evaluate(() => window.pp.st.log.length)).toBeGreaterThan(before);
});

test('library lists the analysed track', async () => {
  await expect(page.locator('#library')).toContainText('clip20');
});

test('Cancel stops a running analysis and leaves no process', async () => {
  const copy = path.join(data, 'cancel-me.wav');
  fs.copyFileSync(CLIP, copy);
  await page.setInputFiles('#trackFile', copy);
  await expect(page.locator('#jobPanel')).toBeVisible();
  await page.waitForTimeout(3000);
  await page.click('#jobCancel');
  await expect(page.locator('#jobPanel')).toBeHidden({ timeout: 10_000 });
  await page.waitForTimeout(1500);
  const left = require('child_process').execSync(`pgrep -f "${data}/tracks" || true`).toString().trim();
  expect(left).toBe('');
});

test('camera turns on with the fake device and MediaPipe runs', async () => {
  await page.click('#handsBtn');
  await expect(page.locator('#camMsg')).not.toContainText(/blocked|failed|loading/, { timeout: 30_000 });
  await expect(page.locator('#camDot')).toHaveClass(/on/);
  expect(errors).toEqual([]);
});
