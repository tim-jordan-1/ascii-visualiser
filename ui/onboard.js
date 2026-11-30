// First-run setup, on the real page: a tint with a cut-out around the control to use next, a card beside it,
// and the step completes by itself when its thing happens (a track loads, the camera turns on). Remembered in localStorage.
const KEY = 'pp-setup-done:v1';
const $ = id => document.getElementById(id);

const STEPS = [
  {
    target: 'songField', title: 'Choose the music.',
    body: () => `<p>Paste a song link and press <b>Analyse</b>. The server splits it into kick, snare, bass, vocals and keys, one per finger. A 3 minute song takes a few minutes.</p>
      <p>Or start now with the built-in track.</p><button class="btn" data-act="demo">Play the demo take</button>`,
    next: 'Next',
  },
  {
    target: 'handsBtn', title: 'Turn on the camera.',
    body: s => {
      const blocked = /blocked/.test(s.camMsg), on = s.cameraOn;
      return `<p>Press <b>Hands</b>, then allow the camera when the browser asks. Stand about a metre back, hands at chest height, palms to the lens.</p>
      <p class="cam ${on ? 'ok' : blocked ? 'bad' : ''}">${s.camMsg}${blocked ? ' · click the camera icon in the address bar, choose Allow, then press Hands again' : ''}</p>
      ${on ? '' : '<button class="btn" data-act="hands">Turn on the camera</button>'}
      <p class="alt">No camera? The keys work too: <kbd>1</kbd>–<kbd>5</kbd> for the left fingers, <kbd>q w e r t</kbd> for the right hand.</p>`;
    },
    next: 'Next',
  },
  {
    target: null, title: 'Your hands are the controls.',
    body: s => `<div class="map">
      <div><div class="h">LEFT HAND · one fader per finger</div>${s.legend.map(([l, f]) => `<div><span>${f}</span><span>${l.slice(2)}</span></div>`).join('')}
        <p>Each finger is a fader: straight is full, curled into the palm is silent, in between turns it down. Raise or lower the hand for the master level.</p></div>
      <div><div class="h">RIGHT HAND · one effect per finger</div>${[['index', 'low-pass'], ['middle', 'high-pass'], ['ring', 'delay'], ['pinky', 'reverb'], ['thumb', 'drive']].map(([f, e]) => `<div><span>${f}</span><span>${e}</span></div>`).join('')}
        <p>Curl a finger to bring its effect in, straighten it to take it out. Raise or lower the hand for brightness.</p></div>
    </div><p class="alt">Keys <kbd>q w e r t</kbd> jump to movements I to V on the next bar. Space plays and pauses. Setup is in the header whenever you want it back.</p>`,
    next: 'Perform',
  },
];

export class Tour {
  constructor(get) {
    this.get = get; this.step = -1; this.onMove = () => this.place();
    $('tourNext').onclick = () => this.next(); $('tourBack').onclick = () => this.back(); $('tourSkip').onclick = () => this.close(false);
    $('tourBody').onclick = e => { const a = e.target.closest('[data-act]'); if (a) $(a.dataset.act === 'demo' ? 'demo' : 'handsBtn').click(); };
    addEventListener('keydown', e => { if (e.key === 'Escape' && this.step >= 0) this.close(false); });
  }
  shouldOpen() { try { return !localStorage.getItem(KEY); } catch (e) { return true; } }
  open(step = 0) {
    this.step = step; $('tour').hidden = false; $('setupBtn').setAttribute('aria-pressed', 'true');
    addEventListener('resize', this.onMove); addEventListener('scroll', this.onMove, true);
    this.render(); $('tourTitle').focus();
  }
  close(done) {
    if (this.step < 0) return;
    this.step = -1; $('tour').hidden = true; $('tourCard').classList.remove('in'); $('setupBtn').setAttribute('aria-pressed', 'false');
    removeEventListener('resize', this.onMove); removeEventListener('scroll', this.onMove, true);
    try { localStorage.setItem(KEY, done ? 'done' : 'skipped'); } catch (e) { /* storage off: the tour returns next visit */ }
    $('setupBtn').focus();
  }
  next() { if (this.step >= STEPS.length - 1) return this.close(true); this.step++; this.render(); }
  back() { if (this.step > 0) { this.step--; this.render(); } }
  // The page calls this when a track loads or the camera changes; the step it was waiting for moves on by itself.
  check() {
    if (this.step < 0) return;
    const s = this.get();
    if ((this.step === 0 && s.hasTrack) || (this.step === 1 && s.cameraOn)) this.next();
    else if (this.step === 1) this.render();
  }
  render() {
    const d = STEPS[this.step], s = this.get();
    $('tourStep').textContent = `SETUP · ${this.step + 1} OF ${STEPS.length}`;
    $('tourTitle').textContent = d.title; $('tourBody').innerHTML = d.body(s);
    $('tourNext').textContent = d.next; $('tourBack').hidden = this.step === 0;
    const t = d.target && $(d.target);
    if (t) t.scrollIntoView({ block: 'center' }); // instant, so the card is measured against the final scroll position
    this.place();
    const c = $('tourCard'); c.classList.remove('in'); void c.offsetWidth; c.classList.add('in');
  }
  // Cut-out around the target, card below it when there is room, else above; centred when there is no target.
  place() {
    if (this.step < 0) return;
    const d = STEPS[this.step], t = d.target && $(d.target), spot = $('spot'), card = $('tourCard');
    const W = innerWidth, H = innerHeight, cw = Math.min(440, W - 32), pad = 10;
    card.style.width = cw + 'px'; const ch = card.offsetHeight; // width first: it changes the wrapped height
    if (!t) {
      Object.assign(spot.style, { left: W / 2 + 'px', top: H / 2 + 'px', width: '0px', height: '0px' });
      Object.assign(card.style, { left: (W - cw) / 2 + 'px', top: Math.max(16, (H - ch) / 2) + 'px' });
      return;
    }
    const r = t.getBoundingClientRect();
    Object.assign(spot.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + 2 * pad + 'px', height: r.height + 2 * pad + 'px' });
    const below = r.bottom + pad + 16 + ch <= H;
    const top = below ? r.bottom + pad + 16 : Math.max(16, r.top - pad - 16 - ch);
    const left = Math.min(Math.max(16, r.left - pad), W - cw - 16);
    Object.assign(card.style, { left: left + 'px', top: top + 'px' });
  }
}
