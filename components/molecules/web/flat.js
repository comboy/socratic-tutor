// A species drawn flat: the structural formula with every atom (full), or the skeleton chemists draw
// (corners are carbons, their hydrogens left out). Positions of the atoms are OpenChemLib's; the
// hydrogens, lone pairs, charges and δ's are placed here, in the widest room left around their atom.
const NS = 'http://www.w3.org/2000/svg';
export function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) el.setAttribute(k, v);
  el.append(...kids.filter(k => k != null));
  return el;
}
const FONT = 16, RAD = Math.PI / 180, TAU = 2 * Math.PI;
const norm = a => ((a % TAU) + TAU) % TAU, between = (a, b) => { const d = Math.abs(norm(a) - norm(b)); return Math.min(d, TAU - d); };
const wide = t => [...t].reduce((w, c) => w + (/[A-Z]/.test(c) ? 0.72 : /[a-z]/.test(c) ? 0.5 : 0.42), 0) * FONT;

// n directions in the widest gaps between those taken, each gap shared out evenly
export function inGaps(taken, n) {
  if (!n) return [];
  if (!taken.length) return Array.from({ length: n }, (_, i) => -Math.PI / 2 + i * TAU / n);
  const a = taken.map(norm).sort((x, y) => x - y), gaps = a.map((from, i) => ({ from, size: norm((a[i + 1] ?? a[0] + TAU) - from) || TAU, k: 0 }));
  for (let i = 0; i < n; i++) gaps.reduce((best, g) => (g.size / (g.k + 1) > best.size / (best.k + 1) + 1e-6 ? g : best)).k++;
  return gaps.flatMap(g => Array.from({ length: g.k }, (_, i) => g.from + (i + 1) * g.size / (g.k + 1)));
}
// where an atom's hydrogens go, when they are drawn: textbook places for a small molecule, bent at an atom with lone pairs
function hydrogenAt(a, dirs, room) {
  if (!dirs.length) return ({ 1: [180], 2: a.lone ? [142, 38] : [180, 0], 3: a.lone ? [180, 90, 0] : [-90, 30, 150] }[a.h] || [180, -90, 0, 90]).map(d => d * RAD).slice(0, a.h);
  if (dirs.length === 1 && a.lone && a.h < 3) { const two = [dirs[0] + 120 * RAD, dirs[0] - 120 * RAD].sort((p, q) => room(q) - room(p)); return two.slice(0, a.h); }
  return inGaps(dirs, a.h);
}

// m: a species (chem.js). o: { full, lone, delta, keyOf(map) } -> { svg, halos }
export function flat(m, o) {
  const L = o.full ? 46 : 38;
  if (m.atoms.length === 2) m = { ...m, atoms: m.atoms.map((a, i) => ({ ...a, x: i, y: 0 })) };   // two atoms lie level
  const at = m.atoms.map((a, i) => ({ ...a, i, x: a.x * L, y: a.y * L, key: a.map ? o.keyOf(a.map) : null }));
  const bonds = m.bonds.map(b => ({ ...b, ring: b.ring && { x: b.ring.x * L, y: b.ring.y * L } }));
  const dirsOf = i => bonds.filter(b => b.a === i || b.b === i).map(b => { const t = at[b.a === i ? b.b : b.a]; return Math.atan2(t.y - at[i].y, t.x - at[i].x); });
  if (o.full) for (const a of at.slice()) {
    const room = d => Math.min(...at.filter(t => t !== a).map(t => Math.hypot(a.x + L * Math.cos(d) - t.x, a.y + L * Math.sin(d) - t.y)), 1e6);
    for (const d of hydrogenAt(a, dirsOf(a.i), room)) {
      const r = L * 0.86;
      bonds.push({ a: a.i, b: at.length, order: 1 });
      at.push({ el: 'H', x: a.x + r * Math.cos(d), y: a.y + r * Math.sin(d), i: at.length, h: 0, q: 0, lone: 0, d: a.hd, key: a.key });
    }
    a.h = 0;
  }
  const g = s('g'), box = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 };
  const grow = (x, y, rx, ry = rx) => { box.x0 = Math.min(box.x0, x - rx); box.x1 = Math.max(box.x1, x + rx); box.y0 = Math.min(box.y0, y - ry); box.y1 = Math.max(box.y1, y + ry); };
  // which atoms get letters
  for (const a of at) {
    const dirs = dirsOf(a.i), bare = !o.full && a.el === 'C' && dirs.length && !a.q && !a.iso && !a.odd && !(o.lone && a.lone);
    a.dirs = dirs; a.label = bare ? '' : a.el; a.half = bare ? 0 : wide(a.el) / 2;
    a.hside = 0;
    if (a.label && a.h) { a.hside = dirs.reduce((t, d) => t + Math.cos(d), 0) > 0.1 || (!dirs.length && a.q >= 0 && /^(O|S|Se|F|Cl|Br|I)$/.test(a.el)) ? -1 : 1;   // (alone: H₂O, HCl, but NH₃, OH⁻)
      a.hw = wide('H') + (a.h > 1 ? wide('2') * 0.75 : 0); }
    grow(a.x, a.y, a.half || 3, a.label ? FONT * 0.55 : 3);
    if (a.hside) grow(a.x + a.hside * (a.half + a.hw), a.y, 0);
  }
  // what is keyed, behind: one tint per key, over its atoms and the bonds between them
  const byKey = new Map();
  for (const a of at) if (a.key) (byKey.get(a.key) || byKey.set(a.key, []).get(a.key)).push(a);
  for (const [key, list] of byKey) {
    const halo = s('g', { class: 'mol-halo', 'data-k': key });
    for (const b of bonds) if (list.includes(at[b.a]) && list.includes(at[b.b])) halo.append(s('line', { x1: at[b.a].x, y1: at[b.a].y, x2: at[b.b].x, y2: at[b.b].y, 'stroke-width': 26 }));
    for (const a of list) {
      if (a.hside) halo.append(s('line', { x1: a.x, y1: a.y, x2: a.x + a.hside * (a.half + a.hw - 8), y2: a.y, 'stroke-width': 26 }));
      halo.append(s('circle', { cx: a.x, cy: a.y, r: 15 })); grow(a.x + (a.hside ? a.hside * (a.half + a.hw - 8) : 0), a.y, 15); grow(a.x, a.y, 15);
    }
    g.append(halo);
  }
  // bonds, cut short at the letters
  const cut = (a, d) => (a.label ? Math.min((a.half + 3) / Math.max(1e-6, Math.abs(Math.cos(d))), (FONT * 0.42 + 4) / Math.max(1e-6, Math.abs(Math.sin(d)))) : 0);
  const line = (x1, y1, x2, y2, cls = 'mol-bond') => g.append(s('line', { x1, y1, x2, y2, class: cls }));
  for (const b of bonds) {
    const A = at[b.a], B = at[b.b], d = Math.atan2(B.y - A.y, B.x - A.x), ca = cut(A, d), cb = cut(B, d), c = Math.cos(d), n = Math.sin(d);
    const p = [A.x + ca * c, A.y + ca * n], q = [B.x - cb * c, B.y - cb * n], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const shift = (k, e0 = 0, e1 = 0) => [p[0] - n * k + c * e0, p[1] + c * k + n * e0, q[0] - n * k - c * e1, q[1] + c * k - n * e1];
    if (b.wedge === 'up') g.append(s('path', { class: 'mol-wedge', d: `M${p[0]},${p[1]}L${q[0] - n * 4},${q[1] + c * 4}L${q[0] + n * 4},${q[1] - c * 4}Z` }));
    else if (b.wedge === 'down') { for (let i = 1, k = Math.max(4, Math.round(len / 4)); i <= k; i++) { const t = i / k, w = 4 * t, x = p[0] + (q[0] - p[0]) * t, y = p[1] + (q[1] - p[1]) * t; line(x - n * w, y + c * w, x + n * w, y - c * w, 'mol-bond mol-hash'); } }
    else if (b.order === 2) {
      // beside the line, on the ring's or the neighbours' side; two even lines where an end has nothing else on it
      const others = i => dirsOf(i).filter(x => between(x, i === b.a ? d : d + Math.PI) > 0.01);
      const side = k => others(k).reduce((t, x) => t + Math.sin(x - d), 0), ends = [others(b.a).length, others(b.b).length];
      let way = b.ring ? Math.sign((b.ring.x - A.x) * -n + (b.ring.y - A.y) * c) : Math.sign(Math.round((side(b.a) + side(b.b)) * 10));
      if (!b.ring && (!ends[0] || !ends[1] || o.full)) way = 0;
      if (way) { line(...shift(0)); line(...shift(5.5 * way, A.label ? 0 : 5, B.label ? 0 : 5)); } else { line(...shift(2.8)); line(...shift(-2.8)); }
    } else for (const k of b.order === 3 ? [-4.5, 0, 4.5] : b.order === 4 ? [-6, -2, 2, 6] : [0]) line(...shift(k));
  }
  // letters
  const text = (x, y, t, cls, size) => { const e = s('text', { x, y, class: cls, 'font-size': size || FONT, 'text-anchor': 'middle', dy: '.35em' }); e.textContent = t; g.append(e); return e; };
  for (const a of at) {
    if (a.label) text(a.x, a.y, a.label, `mol-el mol-${a.el}`);
    if (a.iso && a.label) { text(a.x - a.half - 6, a.y - 6, a.iso, 'mol-sub', 10.5); grow(a.x - a.half - 6, a.y - 6, 8); }
    if (a.hside) {
      const sub = a.h > 1 ? wide('2') * 0.75 : 0, x = a.hside > 0 ? a.x + a.half + wide('H') / 2 : a.x - a.half - sub - wide('H') / 2;
      text(x, a.y, 'H', 'mol-el mol-H');
      if (sub) text(x + wide('H') / 2 + sub / 2, a.y + 5, a.h, 'mol-sub', 11);
    }
    // around it: lone pairs, then its charge or δ where most room is left (up and right when nothing decides)
    const taken = [...a.dirs, ...(a.hside ? [a.hside > 0 ? 0 : Math.PI] : [])];
    const reach = d => Math.min(((a.half || 2) + 6) / Math.max(1e-6, Math.abs(Math.cos(d))), (FONT * 0.42 + 6) / Math.max(1e-6, Math.abs(Math.sin(d))), 15);
    if (o.lone && (a.lone || a.odd)) {
      const spots = inGaps(taken, a.lone + (a.odd ? 1 : 0));
      spots.forEach((d, i) => {
        const r = reach(d), x = a.x + r * Math.cos(d), y = a.y + r * Math.sin(d), w = i < a.lone ? 3 : 0;
        for (const k of w ? [-w, w] : [0]) g.append(s('circle', { class: 'mol-dot', cx: x - Math.sin(d) * k, cy: y + Math.cos(d) * k, r: 1.7 }));
        grow(x, y, 5);
      });
      taken.push(...spots);
    }
    const mark = a.q ? (Math.abs(a.q) > 1 ? Math.abs(a.q) : '') + (a.q > 0 ? '+' : '−') : o.delta && a.d ? (a.d > 0 ? 'δ+' : 'δ−') : '';
    if (mark) {
      let best = -45 * RAD, score = -1;
      for (let k = 0; k < 24; k++) { const d = (-45 + k * 15) * RAD, free = Math.min(1.1, ...taken.map(t => between(t, d))) - 0.02 * between(d, -45 * RAD); if (free > score + 1e-6) { score = free; best = d; } }
      const r = reach(best) + (a.q ? 4 : 7), x = a.x + r * Math.cos(best) + (a.q ? 0 : 2 * Math.sign(Math.round(Math.cos(best) * 10))), y = a.y + r * Math.sin(best);
      text(x, y, mark, a.q ? 'mol-charge' : `mol-delta ${a.d > 0 ? 'plus' : 'minus'}`, 13); grow(x, y, 10, 8);
    }
  }
  const pad = 5, w = Math.max(26, box.x1 - box.x0 + 2 * pad), h = Math.max(26, box.y1 - box.y0 + 2 * pad);
  const svg = s('svg', { class: 'mol-svg', viewBox: `${(box.x0 + box.x1 - w) / 2} ${(box.y0 + box.y1 - h) / 2} ${w} ${h}`, width: w.toFixed(1), height: h.toFixed(1), role: 'img', 'aria-label': m.formula });
  svg.append(g);
  return svg;
}
