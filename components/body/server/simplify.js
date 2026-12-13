// Mesh simplification for the body model (components/body/server/anatomy.js): fewer triangles, the shape kept.
//
// Edge collapse by quadric error (Garland & Heckbert 1997): every vertex carries the planes of the
// triangles around it (weighted by their area), and the edge whose two ends can be merged into one
// point closest to all those planes goes first, again and again, until the mesh is down to its
// budget. Flat stretches lose their triangles, curved and detailed ones keep them, and nothing snaps
// to a grid. (Until 2026-12-12 this was vertex clustering on a grid: the learner saw the stair
// steps and facets, and on thin walls, such as the ventricles', the inner and outer surfaces fell
// into each other and left holes: feedback #258.)
//
// Guards, because the meshes a body is made of are messy (open sheets such as valve leaflets, parts
// that touch, the odd bad triangle):
// - vertices at the same place (to 1/1000 mm) are welded first, so parts' seams don't split shading;
// - an open edge keeps its place (a plane across it, weighted heavily), so sheets keep their outline;
// - a collapse that would fold a triangle over, or make an edge shared by more than two triangles
//   (the link condition), or pinch a sheet's two borders together, is skipped;
// - so is one between two vertices with more than MAX_FAN triangles around them together: every
//   collapse looks at all the triangles around its two ends, so a vertex shared by a huge fan (none
//   in a real body; a broken or hostile file can have one with a million) would make each of its
//   edges cost a million, and the whole a night. Real meshes have about 6 around a vertex.
//
// simplify({ pos: Float32Array, tri: Uint32Array }, budget) -> { pos: Float32Array, tri: Uint32Array }
'use strict';

const MAX_FAN = 128;

// vertices at the same place become one; triangles left with a repeated corner, and repeats, go
function weld(m, eps = 1e-3) {
  const { pos, tri } = m, n = pos.length / 3, inv = 1 / eps;
  const ids = new Map(), remap = new Int32Array(n), P = [];
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(pos[3 * i] * inv)},${Math.round(pos[3 * i + 1] * inv)},${Math.round(pos[3 * i + 2] * inv)}`;
    let id = ids.get(k);
    if (id === undefined) { id = ids.size; ids.set(k, id); P.push(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]); }
    remap[i] = id;
  }
  const T = [], seen = new Set();
  for (let t = 0; t < tri.length; t += 3) {
    const a = remap[tri[t]], b = remap[tri[t + 1]], c = remap[tri[t + 2]];
    if (a === b || b === c || a === c) continue;
    const s = a < b ? (b < c ? `${a},${b},${c}` : a < c ? `${a},${c},${b}` : `${c},${a},${b}`) : (a < c ? `${b},${a},${c}` : b < c ? `${b},${c},${a}` : `${c},${b},${a}`);
    if (seen.has(s)) continue;
    seen.add(s); T.push(a, b, c);
  }
  return { pos: Float64Array.from(P), tri: Int32Array.from(T) };
}

// a min-heap of candidate collapses: cost, the two vertices, and their versions when it was costed
function heap() {
  let cap = 1024, n = 0, C = new Float64Array(cap), A = new Int32Array(cap), B = new Int32Array(cap), SA = new Int32Array(cap), SB = new Int32Array(cap);
  const swap = (i, j) => {
    let t = C[i]; C[i] = C[j]; C[j] = t; t = A[i]; A[i] = A[j]; A[j] = t; t = B[i]; B[i] = B[j]; B[j] = t;
    t = SA[i]; SA[i] = SA[j]; SA[j] = t; t = SB[i]; SB[i] = SB[j]; SB[j] = t;
  };
  const grow = () => {
    cap *= 2;
    const g = (X, T) => { const Y = new T(cap); Y.set(X); return Y; };
    C = g(C, Float64Array); A = g(A, Int32Array); B = g(B, Int32Array); SA = g(SA, Int32Array); SB = g(SB, Int32Array);
  };
  return {
    get size() { return n; },
    push(c, a, b, sa, sb) {
      if (n === cap) grow();
      let i = n++;
      C[i] = c; A[i] = a; B[i] = b; SA[i] = sa; SB[i] = sb;
      while (i > 0) { const p = (i - 1) >> 1; if (C[p] <= C[i]) break; swap(i, p); i = p; }
    },
    pop(out) {
      out[0] = A[0]; out[1] = B[0]; out[2] = SA[0]; out[3] = SB[0];
      n--;
      if (n > 0) {
        swap(0, n);
        let i = 0;
        for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < n && C[l] < C[m]) m = l; if (r < n && C[r] < C[m]) m = r; if (m === i) break; swap(i, m); i = m; }
      }
    },
    clear() { n = 0; },
  };
}

// a quadric is 10 numbers: the upper triangle of the 4×4 [a b c d]ᵀ[a b c d], summed over planes
function addPlane(Q, v, a, b, c, d, w) {
  const o = 10 * v;
  Q[o] += w * a * a; Q[o + 1] += w * a * b; Q[o + 2] += w * a * c; Q[o + 3] += w * a * d;
  Q[o + 4] += w * b * b; Q[o + 5] += w * b * c; Q[o + 6] += w * b * d;
  Q[o + 7] += w * c * c; Q[o + 8] += w * c * d; Q[o + 9] += w * d * d;
}
const qerr = (q, x, y, z) => q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9];

function simplify(m, budget) {
  const w = weld(m);
  const pos = w.pos, tri = w.tri, nv = pos.length / 3, nf = tri.length / 3;
  if (nf <= budget) return compact(pos, tri, null);
  const Q = new Float64Array(10 * nv), alive = new Uint8Array(nv).fill(1), faceOn = new Uint8Array(nf).fill(1);
  const stamp = new Int32Array(nv), border = new Uint8Array(nv), fan = new Int32Array(nv);   // fan: live triangles at a vertex
  const vf = Array.from({ length: nv }, () => []);
  for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) { vf[tri[3 * f + k]].push(f); fan[tri[3 * f + k]]++; }
  const normal = (a, b, c, out) => {
    const ux = pos[3 * b] - pos[3 * a], uy = pos[3 * b + 1] - pos[3 * a + 1], uz = pos[3 * b + 2] - pos[3 * a + 2];
    const vx = pos[3 * c] - pos[3 * a], vy = pos[3 * c + 1] - pos[3 * a + 1], vz = pos[3 * c + 2] - pos[3 * a + 2];
    out[0] = uy * vz - uz * vy; out[1] = uz * vx - ux * vz; out[2] = ux * vy - uy * vx;
    return Math.hypot(out[0], out[1], out[2]);
  };
  // the triangles' planes, weighted by area
  const nrm = [0, 0, 0];
  for (let f = 0; f < nf; f++) {
    const a = tri[3 * f], b = tri[3 * f + 1], c = tri[3 * f + 2], l = normal(a, b, c, nrm);
    if (!(l > 0)) continue;
    const nx = nrm[0] / l, ny = nrm[1] / l, nz = nrm[2] / l, d = -(nx * pos[3 * a] + ny * pos[3 * a + 1] + nz * pos[3 * a + 2]);
    for (const v of [a, b, c]) addPlane(Q, v, nx, ny, nz, d, l / 2);
  }
  // the edges, and which are open (one triangle): a plane through each open edge, upright on its
  // triangle, holds the border where it is
  const edges = new Map();
  const key = (a, b) => (a < b ? a * nv + b : b * nv + a);
  for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) {
    const a = tri[3 * f + k], b = tri[3 * f + (k + 1) % 3], e = key(a, b), had = edges.get(e);
    edges.set(e, had === undefined ? f : -1);
  }
  for (const [e, f] of edges) {
    if (f < 0) continue;
    const a = Math.floor(e / nv), b = e % nv, l = normal(tri[3 * f], tri[3 * f + 1], tri[3 * f + 2], nrm);
    if (!(l > 0)) continue;
    const ex = pos[3 * b] - pos[3 * a], ey = pos[3 * b + 1] - pos[3 * a + 1], ez = pos[3 * b + 2] - pos[3 * a + 2], el2 = ex * ex + ey * ey + ez * ez;
    let px = ey * nrm[2] - ez * nrm[1], py = ez * nrm[0] - ex * nrm[2], pz = ex * nrm[1] - ey * nrm[0];
    const pl = Math.hypot(px, py, pz);
    if (!(pl > 0)) continue;
    px /= pl; py /= pl; pz /= pl;
    const d = -(px * pos[3 * a] + py * pos[3 * a + 1] + pz * pos[3 * a + 2]);
    border[a] = border[b] = 1;
    addPlane(Q, a, px, py, pz, d, 20 * el2); addPlane(Q, b, px, py, pz, d, 20 * el2);
  }

  // where two vertices would meet, and what it costs: the point that minimises the summed quadric
  // when it is well defined and near the edge, else the better of the ends and the middle
  const q = new Float64Array(10), best = [0, 0, 0];
  function cost(a, b) {
    for (let k = 0; k < 10; k++) q[k] = Q[10 * a + k] + Q[10 * b + k];
    const ax = pos[3 * a], ay = pos[3 * a + 1], az = pos[3 * a + 2], bx = pos[3 * b], by = pos[3 * b + 1], bz = pos[3 * b + 2];
    const mx = (ax + bx) / 2, my = (ay + by) / 2, mz = (az + bz) / 2, len2 = (ax - bx) ** 2 + (ay - by) ** 2 + (az - bz) ** 2;
    // solve [q0 q1 q2; q1 q4 q5; q2 q5 q7] x = -[q3 q6 q8]
    const c00 = q[4] * q[7] - q[5] * q[5], c01 = q[2] * q[5] - q[1] * q[7], c02 = q[1] * q[5] - q[2] * q[4];
    const det = q[0] * c00 + q[1] * c01 + q[2] * c02;
    const scale = Math.abs(q[0]) + Math.abs(q[4]) + Math.abs(q[7]);
    let e = Infinity;
    if (Math.abs(det) > 1e-9 * scale * scale * scale) {
      const c11 = q[0] * q[7] - q[2] * q[2], c12 = q[1] * q[2] - q[0] * q[5], c22 = q[0] * q[4] - q[1] * q[1];
      const x = -(c00 * q[3] + c01 * q[6] + c02 * q[8]) / det, y = -(c01 * q[3] + c11 * q[6] + c12 * q[8]) / det, z = -(c02 * q[3] + c12 * q[6] + c22 * q[8]) / det;
      if ((x - mx) ** 2 + (y - my) ** 2 + (z - mz) ** 2 <= len2) { e = qerr(q, x, y, z); best[0] = x; best[1] = y; best[2] = z; }
    }
    if (e === Infinity) {
      for (const [x, y, z] of [[mx, my, mz], [ax, ay, az], [bx, by, bz]]) {
        const v = qerr(q, x, y, z);
        if (v < e) { e = v; best[0] = x; best[1] = y; best[2] = z; }
      }
    }
    return Math.max(0, e);
  }
  const H = heap();
  const push = (a, b) => H.push(cost(a, b), a, b, stamp[a], stamp[b]);
  const facesOf = v => { const L = vf[v].filter(f => faceOn[f]); vf[v] = L; return L; };
  const mark = new Int32Array(nv).fill(-1);   // neighbour marks, by the collapse that set them
  let live = nf, round = 0, tick = 0;
  const out = [0, 0, 0, 0], n0 = [0, 0, 0], n1 = [0, 0, 0];
  for (;;) {
    H.clear();
    if (round === 0) for (const e of edges.keys()) push(Math.floor(e / nv), e % nv);
    else {
      const again = new Set();
      for (let f = 0; f < nf; f++) if (faceOn[f]) for (let k = 0; k < 3; k++) {
        const a = tri[3 * f + k], b = tri[3 * f + (k + 1) % 3], e = key(a, b);
        if (!again.has(e)) { again.add(e); push(a, b); }
      }
    }
    const before = live;
    while (live > budget && H.size) {
      H.pop(out);
      const a = out[0], b = out[1];
      if (!alive[a] || !alive[b] || stamp[a] !== out[2] || stamp[b] !== out[3]) continue;
      if (fan[a] + fan[b] > MAX_FAN) continue;   // (before anything walks their triangles)
      const fa = facesOf(a), fb = facesOf(b);
      // the triangles on the edge, and the link condition: the vertices next to both are exactly
      // the third corners of those triangles
      tick++;
      let shared = 0;
      for (const f of fa) for (let k = 0; k < 3; k++) { const v = tri[3 * f + k]; if (v !== a) mark[v] = tick; }
      for (const f of fb) if (tri[3 * f] === a || tri[3 * f + 1] === a || tri[3 * f + 2] === a) shared++;
      if (!shared) continue;
      let common = 0;
      const seenB = new Set();
      for (const f of fb) for (let k = 0; k < 3; k++) { const v = tri[3 * f + k]; if (v !== b && v !== a && mark[v] === tick && !seenB.has(v)) { seenB.add(v); common++; } }
      if (common !== shared) continue;
      if (border[a] && border[b] && shared > 1) continue;   // two borders pinched together
      cost(a, b);
      const px = best[0], py = best[1], pz = best[2];
      // no triangle around them may turn over (or close to it), or shrink to nothing
      let ok = true;
      for (const [v, F] of [[a, fa], [b, fb]]) {
        for (const f of F) {
          const t0 = tri[3 * f], t1 = tri[3 * f + 1], t2 = tri[3 * f + 2];
          if ((t0 === a || t1 === a || t2 === a) && (t0 === b || t1 === b || t2 === b)) continue;
          const l0 = normal(t0, t1, t2, n0);
          const sx = pos[3 * v], sy = pos[3 * v + 1], sz = pos[3 * v + 2];
          pos[3 * v] = px; pos[3 * v + 1] = py; pos[3 * v + 2] = pz;
          const l1 = normal(t0, t1, t2, n1);
          pos[3 * v] = sx; pos[3 * v + 1] = sy; pos[3 * v + 2] = sz;
          if (!(l1 > 1e-12) || (n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2]) < 0.2 * l0 * l1) { ok = false; break; }
        }
        if (!ok) break;
      }
      if (!ok) continue;
      // b into a
      for (const f of fb) {
        const o = 3 * f;
        if (tri[o] === a || tri[o + 1] === a || tri[o + 2] === a) { faceOn[f] = 0; live--; fan[tri[o]]--; fan[tri[o + 1]]--; fan[tri[o + 2]]--; continue; }
        for (let k = 0; k < 3; k++) if (tri[o + k] === b) tri[o + k] = a;
        vf[a].push(f); fan[a]++;
      }
      alive[b] = 0; vf[b] = []; fan[b] = 0;
      pos[3 * a] = px; pos[3 * a + 1] = py; pos[3 * a + 2] = pz;
      for (let k = 0; k < 10; k++) Q[10 * a + k] += Q[10 * b + k];
      border[a] |= border[b];
      stamp[a]++;
      const around = new Set();
      for (const f of facesOf(a)) for (let k = 0; k < 3; k++) { const v = tri[3 * f + k]; if (v !== a) around.add(v); }
      for (const v of around) push(a, v);
    }
    // a pass that ran out of candidates (skipped ones are not re-tried until their ends change) gets
    // another, from every edge left, while it still gains
    if (live <= budget || ++round > 3 || before - live < (before - budget) * 0.02) break;
  }
  return compact(pos, tri, faceOn);
}

function compact(pos, tri, faceOn) {
  const used = new Int32Array(pos.length / 3).fill(-1), P = [], T = [];
  for (let f = 0; f < tri.length / 3; f++) {
    if (faceOn && !faceOn[f]) continue;
    for (let k = 0; k < 3; k++) {
      const v = tri[3 * f + k];
      if (used[v] < 0) { used[v] = P.length / 3; P.push(pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]); }
      T.push(used[v]);
    }
  }
  return { pos: Float32Array.from(P), tri: Uint32Array.from(T) };
}

module.exports = { simplify, weld };
