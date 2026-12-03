const { app, BrowserWindow, ipcMain, dialog, shell, session, clipboard } = require('electron');
const path = require('path');
const os = require('os');
const protocol = require('./protocol');

protocol.registerScheme();

const REPO = 'tim-jordan-1/ascii-visualiser'; // 'owner/name' to enable the release check
const ORIGIN = 'app://ui';
let win = null;

function send(ch, d) {
  if (win && !win.isDestroyed()) win.webContents.send(ch, d);
}

function openHttps(url) {
  try { if (new URL(url).protocol === 'https:') shell.openExternal(url); } catch {}
}

async function checkRelease() {
  if (!REPO) return;
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) return;
    const j = await r.json();
    const ver = String(j.tag_name || '').replace(/^v/, '');
    const num = (v) => v.split('.').map((x) => parseInt(x, 10) || 0);
    const [a, b] = [num(ver), num(app.getVersion())];
    for (let i = 0; i < 3; i++) {
      if ((a[i] || 0) > (b[i] || 0)) return send('pp:update', { version: ver, url: j.html_url });
      if ((a[i] || 0) < (b[i] || 0)) return;
    }
  } catch {}
}

app.whenReady().then(() => {
  // Packaged builds get build/icon.icns from electron-builder; npm start runs stock Electron.app.
  if (!app.isPackaged && app.dock) app.dock.setIcon(require('path').join(__dirname, '..', 'build', 'icon.png'));
  if (process.platform !== 'darwin' || process.arch !== 'arm64') {
    dialog.showMessageBoxSync({ type: 'error', message: 'Runs on macOS with Apple Silicon (M1 or later) only. Intel Macs, Windows and Linux are not supported.' });
    app.quit();
    return;
  }
  const setup = require('./setup');
  const jobs = require('./jobs');
  const { P, log } = setup;
  protocol.install(P.data);
  jobs.cleanIncomplete();
  jobs.onEvent((e) => send('pp:job', e));
  setup.onEvent((e) => send('pp:setup', e));

  const ses = session.defaultSession;
  const fromUi = (url) => { try { return new URL(url).origin === ORIGIN; } catch { return false; } };
  ses.setPermissionRequestHandler((wc, perm, cb, d) => cb(perm === 'media' && fromUi(d.requestingUrl)));
  ses.setPermissionCheckHandler((wc, perm, origin) => perm === 'media' && fromUi(origin));

  ipcMain.handle('pp:analyse', (_e, arg) => jobs.analyse(arg));
  ipcMain.handle('pp:cancel', () => jobs.cancel());
  ipcMain.handle('pp:library', () => jobs.library());
  ipcMain.handle('pp:delete', (_e, id) => jobs.deleteTrack(String(id)));
  ipcMain.handle('pp:setup-status', () => setup.status());
  ipcMain.handle('pp:setup-retry', () => { setup.start(); });
  ipcMain.handle('pp:remove-engine', async () => { await jobs.cancel(); setup.removeEngineData(); });
  ipcMain.handle('pp:diagnostics', () => {
    const text = jobs.diagnostics(`Print Performer ${app.getVersion()}\nElectron ${process.versions.electron}\n${os.type()} ${os.release()} ${os.arch()}`);
    clipboard.writeText(text);
    return text;
  });
  ipcMain.on('pp:open-external', (_e, url) => openHttps(String(url)));

  win = new BrowserWindow({
    width: 1280, height: 800, title: 'Print Performer',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: path.join(__dirname, 'preload.js') },
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => { openHttps(url); return { action: 'deny' }; });
  win.on('closed', () => { win = null; });
  win.loadURL(`${ORIGIN}/index.html`);

  log('start', app.getVersion());
  setup.start().then(checkRelease);

  let quitting = false;
  app.on('before-quit', (e) => {
    if (quitting) return;
    quitting = true;
    e.preventDefault();
    jobs.shutdown().finally(() => app.quit());
  });
});

app.on('window-all-closed', () => app.quit());
