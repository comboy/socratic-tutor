// A species drawn in space, balls and sticks, turned by dragging it or with the arrow keys. SVG painted from
// the back to the front, not WebGL: a page holds as many as a lesson wants (a browser allows about
// sixteen WebGL pictures), it prints, and its colours follow the theme.
import { s } from './flat.js';
import { firstLook, turn, radius } from './shape.js';

const PX = 50;   // per Å
const ball = el => (el === 'H' ? 13 : 13 + 9 * radius(el));
// g: shape.js's; o: { lone, delta, keyOf(map), label }
export function space(g, o) {
  const reach = Math.max(0.3, ...g.atoms.map(a => Math.hypot(...a.at) + (ball(a.el) + (o.delta || a.q ? 20 : 3)) / PX), ...(o.lone ? g.pairs.map(p => Math.hypot(...g.atoms[p.of].at.map((v, i) => v + p.dir[i] * 0.95)) + 0.15) : []));
  const size = 2 * reach * PX;
  const svg = s('svg', { class: 'mol-svg mol-3d', viewBox: `${-size / 2} ${-size / 2} ${size} ${size}`, width: size.toFixed(0), height: size.toFixed(0), role: 'img', 'aria-label': o.label, tabindex: 0 });
  let view = firstLook([...g.atoms, ...(o.lone ? g.pairs.map(p => ({ at: g.atoms[p.of].at.map((v, i) => v + p.dir[i] * 0.7) })) : [])]);
  const put = v => view.map(r => (r[0] * v[0] + r[1] * v[1] + r[2] * v[2]) * PX);   // z towards the eye
  const draw = () => {
    const at = g.atoms.map(a => put(a.at)), items = [], marks = [];
    for (const { a, b, order } of g.bonds) {
      // (from the surface of one ball to the other's, so a stick never covers the letter it starts from)
      const long = Math.hypot(...at[a].map((v, i) => v - at[b][i])) || 1, on = (p, q, r) => p.map((v, i) => v + (q[i] - v) * r / long);
      const A = on(at[a], at[b], ball(g.atoms[a].el) * 0.86), B = on(at[b], at[a], ball(g.atoms[b].el) * 0.86), d = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, nx = -(B[1] - A[1]) / d, ny = (B[0] - A[0]) / d;
      const e = s('g');
      for (const k of order === 3 ? [-7, 0, 7] : order === 2 ? [-4.5, 4.5] : [0]) for (const cls of ['mol-stick-edge', 'mol-stick']) e.append(s('line', { class: cls, x1: A[0] + nx * k, y1: A[1] + ny * k, x2: B[0] + nx * k, y2: B[1] + ny * k, 'stroke-width': (order > 1 ? 4.5 : 8) - (cls === 'mol-stick' ? 2 : 0) }));
      items.push([(A[2] + B[2]) / 2, e]);
    }
    if (o.lone) for (const p of g.pairs) {
      const c = put(g.atoms[p.of].at), t = put(g.atoms[p.of].at.map((v, i) => v + p.dir[i] * (ball(g.atoms[p.of].el) / PX + 0.24))), dx = t[0] - c[0], dy = t[1] - c[1], len = Math.hypot(...put(p.dir)) || 1;
      const flat = Math.hypot(dx, dy) / Math.hypot(dx, dy, t[2] - c[2] || 1e-6), turnBy = Math.atan2(dy, dx) * 180 / Math.PI;
      const e = s('g', { class: 'mol-lobe', transform: `translate(${t[0]} ${t[1]}) rotate(${turnBy})` }, s('ellipse', { rx: 11 + 5 * flat, ry: 11 }), s('circle', { class: 'mol-dot', cy: -4, r: 1.9 }), s('circle', { class: 'mol-dot', cy: 4, r: 1.9 }));
      items.push([t[2], e]);
    }
    g.atoms.forEach((a, i) => {
      const [x, y, z] = at[i], r = ball(a.el) * (1 + z / PX * 0.045), key = a.map ? o.keyOf(a.map) : null;
      const e = s('g', { class: `mol-ball mol-ball-${a.el}`, 'data-k': key, style: key ? `--kc:${o.color(key)}` : null }, s('circle', { cx: x, cy: y, r }), s('ellipse', { class: 'mol-shine', cx: x - r * 0.3, cy: y - r * 0.38, rx: r * 0.42, ry: r * 0.3 }));
      const t = s('text', { x, y, dy: '.35em', 'text-anchor': 'middle', 'font-size': a.el === 'H' ? 12 : 14 }); t.textContent = a.el; e.append(t);
      const mark = a.q ? (Math.abs(a.q) > 1 ? Math.abs(a.q) : '') + (a.q > 0 ? '+' : '−') : o.delta && a.d ? (a.d > 0 ? 'δ+' : 'δ−') : '';
      // (its charge or δ over everything, on the side with most room between its bonds and lone pairs)
      if (mark) {
        const taken = [...g.bonds.filter(b => b.a === i || b.b === i).map(b => at[b.a === i ? b.b : b.a]), ...(o.lone ? g.pairs.filter(p => p.of === i).map(p => put(a.at.map((v, k) => v + p.dir[k]))) : [])].map(t => [t[0] - x, t[1] - y]).filter(t => Math.hypot(...t) > 8).map(t => Math.atan2(t[1], t[0]));
        let ux = 0.7, uy = -0.7, most = -1;
        for (let k = 0; k < 24; k++) { const d = -Math.PI / 4 + k * Math.PI / 12, free = Math.min(Math.PI, ...taken.map(t => Math.acos(Math.max(-1, Math.min(1, Math.cos(t - d)))))); if (free > most + 1e-6) { most = free; ux = Math.cos(d); uy = Math.sin(d); } }
        const m = s('text', { class: `mol-mark ${a.q ? 'mol-charge' : 'mol-delta'}`, x: x + ux * (r + 11), y: y + uy * (r + 9), dy: '.35em', 'text-anchor': 'middle', 'font-size': 13 }); m.textContent = mark; marks.push(m);
      }
      items.push([z, e]);
    });
    svg.replaceChildren(...items.sort((a, b) => a[0] - b[0]).map(i => i[1]), ...marks);
  };
  let from = null;
  svg.addEventListener('pointerdown', e => { from = [e.clientX, e.clientY]; svg.setPointerCapture(e.pointerId); e.preventDefault(); svg.focus({ preventScroll: true }); });
  svg.addEventListener('pointermove', e => { if (!from) return; view = turn(view, (e.clientX - from[0]) * 0.011, (e.clientY - from[1]) * 0.011); from = [e.clientX, e.clientY]; draw(); });
  for (const n of ['pointerup', 'pointercancel']) svg.addEventListener(n, () => { from = null; });
  svg.addEventListener('keydown', e => {
    const by = { ArrowLeft: [-0.2, 0], ArrowRight: [0.2, 0], ArrowUp: [0, -0.2], ArrowDown: [0, 0.2] }[e.key];
    if (by && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); view = turn(view, ...by); draw(); }
  });
  draw();
  return svg;
}
