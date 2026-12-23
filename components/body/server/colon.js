// The caecum and the sigmoid colon as organs of their own in the male body (feedback #265).
// BodyParts3D has both, but not as parts: its caecum is the lower end of its "ascending colon" part
// (with the ileocaecal junction and the appendix as parts of their own beside it), and its sigmoid
// colon the lower end of its "descending colon" part, which turns in to the middle and down to the
// rectum. So they are cut off those parts here, where the textbooks put the boundary (Gray's): the
// caecum is the large intestine below the ileocaecal opening; the sigmoid colon begins where the
// colon leaves the left iliac fossa and turns towards the middle, at the brim of the pelvis. The
// surface is BodyParts3D's own; only where one part ends and the next begins is decided here.
// (HuBMAP's female body has the caecum and the sigmoid colon as nodes of their own: nothing to cut.)
'use strict';

// a mesh cut in two by the horizontal plane at z: -> [above, below], each re-indexed, the triangles
// that cross the plane cut along it (their new corners shared by both halves, so the seam is straight
// and closes when both are drawn)
function divide(m, z) {
  const { pos: P, tri: T } = m, out = [{ pos: [], tri: [], map: new Map() }, { pos: [], tri: [], map: new Map() }];
  const edge = new Map();   // "a,b" -> the point where that edge crosses the plane
  const add = (o, key, p) => { if (!o.map.has(key)) { o.map.set(key, o.pos.length / 3); o.pos.push(p[0], p[1], p[2]); } return o.map.get(key); };
  const pt = v => [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
  const cross = (a, b) => {
    const k = a < b ? `${a},${b}` : `${b},${a}`;
    if (!edge.has(k)) { const p = pt(a), q = pt(b), t = (z - p[2]) / (q[2] - p[2]); edge.set(k, p.map((v, i) => v + (q[i] - v) * t)); }
    return ['e' + k, edge.get(k)];
  };
  for (let i = 0; i < T.length; i += 3) {
    const v = [T[i], T[i + 1], T[i + 2]], below = v.map(x => P[3 * x + 2] < z), n = below.filter(Boolean).length;
    if (n === 0 || n === 3) { const o = out[n ? 1 : 0]; o.tri.push(...v.map(x => add(o, x, pt(x)))); continue; }
    // the lone corner (on its side alone) and the other two, in the triangle's own order
    const lone = below.findIndex(b => (n === 1 ? b : !b)), a = v[lone], b = v[(lone + 1) % 3], c = v[(lone + 2) % 3];
    const [kab, pab] = cross(a, b), [kac, pac] = cross(a, c);
    const L = out[n === 1 ? 1 : 0], O = out[n === 1 ? 0 : 1];
    L.tri.push(add(L, a, pt(a)), add(L, kab, pab), add(L, kac, pac));
    O.tri.push(add(O, kab, pab), add(O, b, pt(b)), add(O, c, pt(c)), add(O, kab, pab), add(O, c, pt(c)), add(O, kac, pac));
  }
  return out.map(o => ({ pos: new Float32Array(o.pos), tri: new Uint32Array(o.tri), name: m.name }));
}
const points = m => { const o = []; for (let i = 0; i < m.pos.length; i += 3) o.push([m.pos[i], m.pos[i + 1], m.pos[i + 2]]); return o; };

// The height of the ileocaecal opening: the middle of where the ileocaecal junction part touches the
// ascending colon (its points within 4 mm of the colon's)
function valveHeight(ascending, junction) {
  const A = points(ascending), zs = [];
  for (const p of points(junction)) if (A.some(q => Math.abs(q[2] - p[2]) < 4 && Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 4)) zs.push(p[2]);
  return zs.length >= 5 ? zs.reduce((s, z) => s + z, 0) / zs.length : null;
}
// Where the descending colon turns in: going down it in 5 mm slices, the first slice whose inner edge
// (towards the middle, where the rectum is) comes 20 mm or more nearer the middle than the column above
// keeps it; the cut is at that slice's top
function turnHeight(descending, midX) {
  const P = points(descending), z0 = Math.min(...P.map(p => p[2])), z1 = Math.max(...P.map(p => p[2]));
  const side = Math.sign(P.reduce((s, p) => s + p[0], 0) / P.length - midX) || 1;   // (the left side: +1)
  const inner = [];
  for (let z = z1; z > z0; z -= 5) {
    const xs = P.filter(p => p[2] <= z && p[2] > z - 5).map(p => side * (p[0] - midX));
    if (xs.length) inner.push([z, Math.min(...xs)]);
  }
  // the column: the upper half's inner edge (its median)
  const upper = inner.filter(([z]) => z > (z0 + z1) / 2).map(r => r[1]).sort((a, b) => a - b);
  if (upper.length < 4) return null;
  const col = upper[Math.floor(upper.length / 2)];
  const turn = inner.find(([, x]) => x < col - 20);
  return turn ? turn[0] : null;
}

// ms: the large intestine's parts (meshes with their BodyParts3D names) -> { caecum, sigmoid, rest: [meshes],
// valve, turn } with caecum and sigmoid null (and the parts as they were) when a part or the boundary is not found
function split(ms) {
  const by = re => ms.find(m => re.test(m.name || ''));
  const asc = by(/^ascending colon$/i), desc = by(/^descending colon$/i), icj = by(/^ileocecal junction$/i), app = by(/^appendix$/i), rect = by(/^rectum$/i);
  let rest = ms.slice(), caecum = null, sigmoid = null;
  const valve = asc && icj ? valveHeight(asc, icj) : null;
  if (valve !== null) {
    const [up, low] = divide(asc, valve);
    if (low.tri.length) { caecum = [low, icj, ...(app ? [app] : [])]; rest = rest.filter(m => m !== asc && m !== icj && m !== app).concat([up]); }
  }
  const midX = rect ? points(rect).reduce((s, p) => s + p[0], 0) / (rect.pos.length / 3) : 0;
  const turn = desc ? turnHeight(desc, midX) : null;
  if (turn !== null) {
    const [up, low] = divide(desc, turn);
    if (low.tri.length && up.tri.length) { sigmoid = [low]; rest = rest.filter(m => m !== desc).concat([up]); }
  }
  return { caecum, sigmoid, rest, valve, turn };
}

module.exports = { split, divide, valveHeight, turnHeight };
