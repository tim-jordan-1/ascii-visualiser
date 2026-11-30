// Outline hands drawn from MediaPipe landmarks (21 points per hand, normalised 0..1 in camera space).
// One SVG covers the viewport. Two luminance masks per frame: the silhouette (palm polygon plus round finger strokes),
// and the silhouette minus an eroded copy, which leaves only the outer contour. Inner joints vanish, the hand reads as one ink line.

const FINGERS = { thumb: [1, 2, 3, 4], index: [5, 6, 7, 8], middle: [9, 10, 11, 12], ring: [13, 14, 15, 16], pinky: [17, 18, 19, 20] };
// Stroke widths per segment as a fraction of palm length (wrist to middle knuckle).
const WID = { thumb: [0.3, 0.27, 0.24], index: [0.24, 0.22, 0.2], middle: [0.24, 0.22, 0.2], ring: [0.23, 0.21, 0.19], pinky: [0.2, 0.18, 0.16] };
const OUT = 1.4; // outline thickness in px
const NS = 'http://www.w3.org/2000/svg';

const f1 = v => v.toFixed(1);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function smoothClosed(P) {
  const n = P.length;
  let d = 'M' + f1(P[0][0]) + ',' + f1(P[0][1]);
  for (let i = 0; i < n; i++) {
    const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
    d += 'C' + f1(p1[0] + (p2[0] - p0[0]) / 6) + ',' + f1(p1[1] + (p2[1] - p0[1]) / 6) + ' ' + f1(p2[0] - (p3[0] - p1[0]) / 6) + ',' + f1(p2[1] - (p3[1] - p1[1]) / 6) + ' ' + f1(p2[0]) + ',' + f1(p2[1]);
  }
  return d + 'Z';
}

export function dots(points, r) {
  let d = '';
  for (const p of points) d += 'M' + f1(p[0] - r) + ',' + f1(p[1]) + 'a' + r + ',' + r + ' 0 1,0 ' + 2 * r + ',0a' + r + ',' + r + ' 0 1,0 ' + -2 * r + ',0';
  return d || 'M0,0';
}

// pts: 21 page-space points for one hand. Returns {palm, segs: [{d, w}], tips: {finger: [x, y]}}.
export function handPaths(pts) {
  const W = pts[0], P = Math.max(8, dist(W, pts[9]));
  let u = [W[0] - pts[9][0], W[1] - pts[9][1]];
  const ul = Math.hypot(u[0], u[1]) || 1; u = [u[0] / ul, u[1] / ul];
  let n = [-u[1], u[0]];
  if ((pts[1][0] - W[0]) * n[0] + (pts[1][1] - W[1]) * n[1] < 0) n = [-n[0], -n[1]];
  const at = (k, m) => [W[0] + n[0] * k * P + u[0] * m * P, W[1] + n[1] * k * P + u[1] * m * P];
  // Forearm stub on both sides of the wrist, then around the knuckles.
  const poly = [at(-0.5, 1.1), at(-0.55, 0.05), pts[1], pts[2], pts[5], pts[9], pts[13], pts[17], at(0.5, 0.05), at(0.45, 1.1)];
  const segs = [], tips = {};
  for (const name in FINGERS) {
    const L = FINGERS[name];
    for (let i = 0; i < 3; i++) {
      const a = pts[L[i]], b = pts[L[i + 1]];
      segs.push({ d: 'M' + f1(a[0]) + ',' + f1(a[1]) + 'L' + f1(b[0]) + ',' + f1(b[1]), w: WID[name][i] * P });
    }
    tips[name] = pts[L[3]];
  }
  return { palm: smoothClosed(poly), palmW: 0.16 * P, segs, tips };
}

export class HandLayer {
  // svg: an <svg> that covers the viewport. color/fillOp/lineOp/tipColor are the ink tokens of the board.
  constructor(svg, { color = '#1F1B17', fillOp = 0.035, lineOp = 0.7, tipColor = '#B23A2A', id = 'h' } = {}) {
    this.svg = svg;
    const mk = (tag, attrs, parent) => { const el = document.createElementNS(NS, tag); for (const k in attrs) el.setAttribute(k, attrs[k]); parent.appendChild(el); return el; };
    const defs = mk('defs', {}, svg);
    const grp = (parent, col) => mk('g', { fill: col, stroke: col, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, parent);
    const ms = mk('mask', { id: 'hs-' + id }, defs), mo = mk('mask', { id: 'ho-' + id }, defs);
    this.g = { s: grp(ms, '#fff'), w: grp(mo, '#fff'), b: grp(mo, '#000') };
    this.fill = mk('rect', { width: '100%', height: '100%', fill: color, opacity: fillOp, mask: `url(#hs-${id})` }, svg);
    this.line = mk('rect', { width: '100%', height: '100%', fill: color, opacity: lineOp, mask: `url(#ho-${id})` }, svg);
    this.tips = mk('path', { d: 'M0,0', fill: tipColor }, svg);
    this.pool = { s: [], w: [], b: [] };
    this.mk = mk;
  }
  _path(key, i) {
    const pool = this.pool[key];
    while (pool.length <= i) pool.push(this.mk('path', { fill: 'none' }, this.g[key]));
    return pool[i];
  }
  // hands: array of {pts, lit: [[x,y]...]} in page px. Draws all, hides leftover pool paths.
  draw(hands, tipR = 4.5) {
    let i = 0; const lit = [];
    for (const h of hands) {
      const H = handPaths(h.pts);
      const set = (key, d, w, fill) => { const p = this._path(key, i); p.setAttribute('d', d); p.setAttribute('stroke-width', f1(w)); p.setAttribute('fill', fill); p.style.display = ''; };
      set('s', H.palm, H.palmW, '#fff'); set('w', H.palm, H.palmW, '#fff'); set('b', H.palm, Math.max(0.5, H.palmW - 2 * OUT), '#000'); i++;
      for (const s of H.segs) { set('s', s.d, s.w, 'none'); set('w', s.d, s.w, 'none'); set('b', s.d, Math.max(1, s.w - 2 * OUT), 'none'); i++; }
      for (const name of h.lit || []) if (H.tips[name]) lit.push(H.tips[name]);
    }
    for (const key in this.pool) for (let k = i; k < this.pool[key].length; k++) this.pool[key][k].style.display = 'none';
    this.tips.setAttribute('d', dots(lit, tipR));
  }
}
