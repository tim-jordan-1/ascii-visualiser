// Fake window.bridge for plain-browser tests of the page. Load it before app.js. Timings are short on purpose.
(() => {
  const subs = { job: [], setup: [], update: [] };
  const on = k => cb => { subs[k].push(cb); return () => { subs[k] = subs[k].filter(f => f !== cb); }; };
  const emit = (k, e) => subs[k].forEach(f => f(e));
  let ready = false, tracks = [{ id: 'abc0123456', title: 'Fixture Song', duration: 3, bytes: 5 * 1048576 }];
  setTimeout(function step(p = 0) { // setup: not ready -> progress -> ready
    if (p < 100) { emit('setup', { line: `downloading torch ${p}%`, pct: p }); return setTimeout(() => step(p + 25), 250); }
    ready = true; emit('setup', { line: 'ready', pct: 100, ready: true });
  }, 300);
  setTimeout(() => emit('update', { version: '0.2.0', url: 'https://github.com/example/releases/tag/v0.2.0' }), 500);
  window.__opened = [];
  window.bridge = {
    async analyse(a) {
      if (!ready) return { error: 'not ready' };
      if (a.url && !/^https?:/.test(a.url)) return { error: 'bad link' };
      const id = 'abc0123456', stages = ['download', 'separate', 'beats', 'lyrics', 'done']; let i = 0;
      const t = setInterval(() => { emit('job', { id, stage: stages[i], pct: i * 25, msg: stages[i] + ' step' }); if (++i === stages.length) clearInterval(t); }, 150);
      return { id };
    },
    pathForFile: f => '/fake/' + f.name, cancel: async () => {}, onJob: on('job'),
    trackBase: id => `/tracks/${id}/`,
    library: async () => tracks.slice(), deleteTrack: async id => { tracks = tracks.filter(t => t.id !== id); },
    setupStatus: async () => ({ ready, running: !ready, error: null }), onSetup: on('setup'), retrySetup: async () => {},
    removeEngineData: async () => { ready = false; }, copyDiagnostics: async () => 'diagnostics', onUpdate: on('update'),
    openExternal: url => window.__opened.push(url),
  };
})();
