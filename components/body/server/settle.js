// Keeping what was placed from another model inside this body's skin (components/body/server/zanatomy.js):
// a nerve that ends just under the skin in Z-Anatomy, or a node under it, can land a few millimetres
// outside ours, where it would stick out of the body's outline. Such points are moved back in, to
// lie their own radius (and a millimetre) under the skin. Plain geometry, no dependencies.
//
// The skin is a shell (an outer and an inner surface), so "inside the body" is: a ray from the point
// meets the skin in each of four directions (±x, ±y). Rays look only at the triangles in their
// column of a grid, and the nearest point of the skin only at the triangles in nearby cells.
'use strict';

const CELL = 8;
function index(mesh) {
  const { pos, tri } = mesh, cols = { x: new Map(), y: new Map() }, near = new Map();
  const add = (m, k, i) => { const l = m.get(k); if (l) l.push(i); else m.set(k, [i]); };
  for (let i = 0; i < tri.length; i += 3) {
    const a = 3 * tri[i], b = 3 * tri[i + 1], c = 3 * tri[i + 2];
    const lo = [0, 1, 2].map(k => Math.floor(Math.min(pos[a + k], pos[b + k], pos[c + k]) / CELL));
    const hi = [0, 1, 2].map(k => Math.floor(Math.max(pos[a + k], pos[b + k], pos[c + k]) / CELL));
    for (let u = lo[1]; u <= hi[1]; u++) for (let w = lo[2]; w <= hi[2]; w++) add(cols.x, `${u},${w}`, i);
    for (let u = lo[0]; u <= hi[0]; u++) for (let w = lo[2]; w <= hi[2]; w++) add(cols.y, `${u},${w}`, i);
    for (let u = lo[0]; u <= hi[0]; u++) for (let v = lo[1]; v <= hi[1]; v++) for (let w = lo[2]; w <= hi[2]; w++) add(near, `${u},${v},${w}`, i);
  }
  return { mesh, cols, near };
}
// how many times a ray from p along axis (0: x, 1: y), in direction sign, crosses the surface
function crossings(I, p, axis, sign) {
  const { pos, tri } = I.mesh, o = axis === 0 ? 1 : 0;   // the other horizontal axis
  const list = I.cols[axis === 0 ? 'x' : 'y'].get(`${Math.floor(p[o] / CELL)},${Math.floor(p[2] / CELL)}`) || [];
  let n = 0;
  for (const i of list) {
    const A = 3 * tri[i], B = 3 * tri[i + 1], C = 3 * tri[i + 2];
    const au = pos[A + o] - p[o], aw = pos[A + 2] - p[2], bu = pos[B + o] - p[o], bw = pos[B + 2] - p[2], cu = pos[C + o] - p[o], cw = pos[C + 2] - p[2];
    const d = bu * cw - bw * cu + cu * aw - cw * au + au * bw - aw * bu;
    if (!d) continue;
    const l1 = (bu * cw - bw * cu) / d, l2 = (cu * aw - cw * au) / d, l3 = 1 - l1 - l2;
    if (l1 < 0 || l2 < 0 || l3 < 0) continue;
    const t = l1 * pos[A + axis] + l2 * pos[B + axis] + l3 * pos[C + axis] - p[axis];
    if (t * sign > 0) n++;
  }
  return n;
}
const inBody = (I, p) => crossings(I, p, 0, 1) > 0 && crossings(I, p, 0, -1) > 0 && crossings(I, p, 1, 1) > 0 && crossings(I, p, 1, -1) > 0;
// the nearest point of the surface to p (looking up to `reach` cells away), or null
function nearest(I, p, reach = 6) {
  const { pos, tri } = I.mesh, c = p.map(v => Math.floor(v / CELL));
  let best = null, bd = Infinity;
  for (let r = 0; r <= reach; r++) {
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) {
      if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== r) continue;
      for (const i of I.near.get(`${c[0] + dx},${c[1] + dy},${c[2] + dz}`) || []) {
        const q = closestOnTriangle(p, 3 * tri[i], 3 * tri[i + 1], 3 * tri[i + 2], pos), d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
        if (d < bd) { bd = d; best = q; }
      }
    }
    if (best && bd < r * CELL) break;
  }
  return best;
}
function closestOnTriangle(p, ia, ib, ic, P) {   // (Ericson, Real-Time Collision Detection 5.1.5)
  const a = [P[ia], P[ia + 1], P[ia + 2]], b = [P[ib], P[ib + 1], P[ib + 2]], c = [P[ic], P[ic + 1], P[ic + 2]];
  const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]], dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2], at = (u, v, s) => [u[0] + v[0] * s, u[1] + v[1] * s, u[2] + v[2] * s];
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(a, ab, d1 / (d1 - d3));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(a, ac, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return at(b, sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6)));
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  return at(at(a, ab, v), ac, w);
}
// A point outside the body (and within reach of the skin) moved in: through the nearest point of the
// skin, to `depth` mm beyond it. -> the new point, or the same one
function inward(I, p, depth) {
  if (inBody(I, p)) return p;
  const q = nearest(I, p);
  if (!q) return p;
  const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) || 1;
  return q.map((v, k) => v + (v - p[k]) / d * depth);
}

module.exports = { index, inBody, nearest, inward, crossings };
