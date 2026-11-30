const { app, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const TYPES = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.json': 'application/json' };

// Must run before app ready.
function registerScheme() {
  protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);
}

function install(appData) {
  const roots = {
    ui: path.join(ROOT, 'ui'),
    tracks: path.join(appData, 'tracks'),
    demo: path.join(ROOT, 'ui', 'demo'),
  };
  protocol.handle('app', (req) => {
    const u = new URL(req.url);
    const root = roots[u.host];
    if (!root) return new Response('forbidden', { status: 403 });
    let rel;
    try { rel = decodeURIComponent(u.pathname); } catch { return new Response('bad request', { status: 400 }); }
    const p = path.normalize(path.join(root, rel));
    if (!p.startsWith(root + path.sep)) return new Response('forbidden', { status: 403 });
    let st;
    try { st = fs.statSync(p); } catch { return new Response('not found', { status: 404 }); }
    if (!st.isFile()) return new Response('not found', { status: 404 });
    // net.fetch(file://) ignores Range, so serve ranges ourselves.
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
    if (!m || (!m[1] && !m[2])) return net.fetch(pathToFileURL(p).toString(), { bypassCustomProtocolHandlers: true });
    const size = st.size;
    const start = m[1] ? +m[1] : Math.max(0, size - +m[2]);
    const end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
    if (start > end || start >= size) return new Response('range not satisfiable', { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    return new Response(Readable.toWeb(fs.createReadStream(p, { start, end })), {
      status: 206,
      headers: { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes' },
    });
  });
}

module.exports = { registerScheme, install };
