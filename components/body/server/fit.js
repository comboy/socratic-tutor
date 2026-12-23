// What HuBMAP's female body lacks, carried over from the male one (BodyParts3D) and fitted to her:
// the stomach, the oesophagus, the diaphragm, the adrenal, thyroid, parathyroid and pituitary glands, the skull,
// the ribs, the collarbones and shoulder blades, and the bones of the arms, hands and feet. The
// learner asked for a female skeleton "generated" if no source has one (#268, decision 14); these
// are a man's parts made to fit her, marked approximate on the page, with how they were placed.
//
// How (plain geometry, no dependencies):
// - The trunk and the head: a thin-plate spline (the smoothest warp of space that carries a set of
//   points onto another) from landmarks both bodies have: each vertebra from the atlas to the fifth
//   lumbar, the sacrum, the breastbone, the hip bones and the thigh bones, the organs both have (the
//   heart's chambers, the lungs, the liver, the spleen, the kidneys…), the brain, the eyes, and points
//   of the skin of the head and the shoulders. Each structure gives seven points: its centre and the
//   centres of its halves along each axis (so its size and its lean count, not only where it is).
//   A part carried by it keeps its place among its neighbours: the stomach between her liver, spleen
//   and pancreas, the ribs around her lungs, her spine and her breastbone, the skull around her brain.
// - The arms: her arms hang further from the body than his (HuBMAP's woman stands with them about 30°
//   out, BodyParts3D's man about 15°), which no warp of the trunk follows. Each arm is turned about the
//   shoulder joint (his, carried by the warp) onto hers (from the shoulder to the tip of the longest
//   finger of her skin) and scaled to its length.
// - The feet: each foot is moved, turned and scaled as a whole so that his ankle (the ends of the
//   tibia and fibula), toe tip and heel land on hers.
// What is checked, and the numbers on the real models: the README (components/body/README.md).
'use strict';
const ST = require('./settle');
const { merge: join } = require('./glb');   // one mesh of several

// ---------------------------------------------------------------- the landmarks
const ORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'];
// [key, his part's English name in BodyParts3D, her node in HuBMAP]
const BONES = [
  ['C1', /^atlas$/i, /\/ VH_F_cervical_vertebra_1$/], ['C2', /^axis$/i, /\/ VH_F_cervical_vertebra_2$/],
  ...[3, 4, 5, 6, 7].map(n => [`C${n}`, new RegExp(`^${ORD[n - 1]} cervical vertebra$`, 'i'), new RegExp(`\\/ VH_F_cervical_vertebra_${n}$`)]),
  ...ORD.map((w, i) => [`T${i + 1}`, new RegExp(`^${w} thoracic vertebra$`, 'i'), new RegExp(`\\/ VH_F_thoracic_vertebra_${i + 1}$`)]),
  ...ORD.slice(0, 5).map((w, i) => [`L${i + 1}`, new RegExp(`^${w} lumbar vertebra$`, 'i'), new RegExp(`\\/ VH_F_lumbar_vertebra_${i + 1}$`)]),
  ['sacrum', /^sacrum$/i, /\/ VH_F_sacrum$/],
  ['manubrium', /^manubrium$/i, /\/ VH_F_manubrium$/], ['sternum', /^(body of sternum|xiphoid process)$/i, /\/ VH_F_sternum$/],
  ['hip-L', /^left hip bone$/i, /\/ VH_F_(ilium|ischium|pubis)_compact_bone_L$/], ['hip-R', /^right hip bone$/i, /\/ VH_F_(ilium|ischium|pubis)_compact_bone_R$/],
  ['femur-L', /^left femur$/i, /\/ VH_F_femur_L$/], ['femur-R', /^right femur$/i, /\/ VH_F_femur_R$/],
  ['eye-L', /^left (sclera|cornea)$/i, /\/ VH_F_(sclera|cornea)_L$/], ['eye-R', /^right (sclera|cornea)$/i, /\/ VH_F_(sclera|cornea)_R$/],
];
// for the arms and feet (not landmarks of the warp)
const LIMBS = [
  ['humerus-L', /^left humerus$/i], ['humerus-R', /^right humerus$/i],
  ['tibia-L', /^left tibia$/i, /\/ VH_F_tibia_L$/], ['tibia-R', /^right tibia$/i, /\/ VH_F_tibia_R$/],
  ['fibula-L', /^left fibula$/i, /\/ VH_F_fibula_L$/], ['fibula-R', /^right fibula$/i, /\/ VH_F_fibula_R$/],
];
// the organs both bodies have, by the catalogue's id
const ORGANS = ['liver', 'spleen', 'kidney-left', 'kidney-right', 'pancreas', 'gallbladder', 'bladder', 'lung-left', 'lung-right', 'trachea', 'larynx',
  'left-atrium', 'right-atrium', 'ventricles', 'aorta', 'large-intestine', 'cerebrum', 'cerebellum', 'brainstem'];
// BodyParts3D concepts to download only to measure him by (the eyes: the skull's orbits are placed by them)
const MALE_EXTRA = /^fibrous layer of (left|right) eyeball$/;
// what hubmap.js reads of hers for this (besides her organs): name -> node path
const FEMALE_MARKS = Object.fromEntries([...BONES, ...LIMBS].filter(b => b[2]).map(b => [b[0], b[2]]));

// What is fitted, and how: the catalogue's organ id -> 'warp' | 'arm' | 'foot'. `ribs`: the rib cage
// is his ribs and costal cartilages joined to her own breastbone.
const FITTED = { stomach: 'warp', esophagus: 'warp', diaphragm: 'warp', adrenals: 'warp', thyroid: 'warp', parathyroids: 'warp', pituitary: 'warp',
  skull: 'warp', 'rib-cage': 'warp', 'shoulder-girdle': 'warp', 'arm-bones': 'arm', 'hand-bones': 'arm', 'foot-bones': 'foot' };

// ---------------------------------------------------------------- geometry
// a mesh's centre and the centres of its halves along x, y and z, by area (so a part drawn with many
// small triangles counts no more than one drawn with few): 7 points
function marks(m) {
  const { pos: P, tri: T } = m, c = [0, 0, 0];
  let W = 0;
  const cs = [], ws = [];
  for (let i = 0; i < T.length; i += 3) {
    const a = 3 * T[i], b = 3 * T[i + 1], d = 3 * T[i + 2];
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[d] - P[a], P[d + 1] - P[a + 1], P[d + 2] - P[a + 2]];
    const w = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    if (!(w > 0)) continue;
    const p = [0, 1, 2].map(k => (P[a + k] + P[b + k] + P[d + k]) / 3);
    cs.push(p); ws.push(w); W += w;
    for (let k = 0; k < 3; k++) c[k] += w * p[k];
  }
  if (!W) return null;
  for (let k = 0; k < 3; k++) c[k] /= W;
  const out = [c];
  for (let k = 0; k < 3; k++) for (const side of [-1, 1]) {
    const h = [0, 0, 0]; let hw = 0;
    cs.forEach((p, i) => { if ((p[k] - c[k]) * side > 0) { hw += ws[i]; for (let j = 0; j < 3; j++) h[j] += ws[i] * p[j]; } });
    out.push(hw ? h.map(x => x / hw) : c);
  }
  return out;
}
// A thin-plate spline in 3D (the kernel -|r|, conditionally positive definite there, so that the
// smoothing lambda on its diagonal pulls towards the best affine map and never makes it singular)
// from points src onto dst: -> p -> p'
function tps(src, dst, lambda = 20) {
  const n = src.length, N = n + 4, A = Array.from({ length: N }, () => new Float64Array(N)), B = Array.from({ length: N }, () => new Float64Array(3));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) A[i][j] = i === j ? lambda : -Math.hypot(src[i][0] - src[j][0], src[i][1] - src[j][1], src[i][2] - src[j][2]);
    A[i][n] = A[n][i] = 1;
    for (let k = 0; k < 3; k++) { A[i][n + 1 + k] = A[n + 1 + k][i] = src[i][k]; B[i][k] = dst[i][k]; }
  }
  // Gaussian elimination with partial pivoting
  for (let c = 0; c < N; c++) {
    let p = c;
    for (let r = c + 1; r < N; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) throw new Error('the landmarks do not fix a warp (too few, or all in one plane)');
    [A[c], A[p]] = [A[p], A[c]]; [B[c], B[p]] = [B[p], B[c]];
    for (let r = c + 1; r < N; r++) {
      const f = A[r][c] / A[c][c];
      if (!f) continue;
      for (let k = c; k < N; k++) A[r][k] -= f * A[c][k];
      for (let k = 0; k < 3; k++) B[r][k] -= f * B[c][k];
    }
  }
  const X = Array.from({ length: N }, () => new Float64Array(3));
  for (let r = N - 1; r >= 0; r--) for (let k = 0; k < 3; k++) {
    let s = B[r][k];
    for (let j = r + 1; j < N; j++) s -= A[r][j] * X[j][k];
    X[r][k] = s / A[r][r];
  }
  const S = src.map(p => Float64Array.from(p));
  return p => {
    const out = [X[n][0], X[n][1], X[n][2]];
    for (let k = 0; k < 3; k++) out[k] += X[n + 1][k] * p[0] + X[n + 2][k] * p[1] + X[n + 3][k] * p[2];
    for (let i = 0; i < n; i++) {
      const r = -Math.hypot(p[0] - S[i][0], p[1] - S[i][1], p[2] - S[i][2]);
      out[0] += X[i][0] * r; out[1] += X[i][1] * r; out[2] += X[i][2] * r;
    }
    return out;
  };
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
// the rotation (3×3, rows) that turns unit vector u onto unit vector v the shortest way (Rodrigues)
function turn(u, v) {
  const k = cross(u, v), s = len(k), c = dot(u, v);
  if (s < 1e-9) return c > 0 ? [[1, 0, 0], [0, 1, 0], [0, 0, 1]] : [[-1, 0, 0], [0, -1, 0], [0, 0, 1]];
  const [x, y, z] = scale(k, 1 / s), t = 1 - c;
  return [[c + x * x * t, x * y * t - z * s, x * z * t + y * s], [y * x * t + z * s, c + y * y * t, y * z * t - x * s], [z * x * t - y * s, z * y * t + x * s, c + z * z * t]];
}
const rot = (R, p) => [dot(R[0], p), dot(R[1], p), dot(R[2], p)];
// the similarity (scale s, rotation R, translation) that best lays points a on points b (Umeyama 1991)
function similarity(a, b) {
  const n = a.length, ca = [0, 1, 2].map(k => a.reduce((s, p) => s + p[k], 0) / n), cb = [0, 1, 2].map(k => b.reduce((s, p) => s + p[k], 0) / n);
  const A = a.map(p => sub(p, ca)), Bq = b.map(p => sub(p, cb));
  // the rotation by Horn's quaternion method (the largest eigenvector of a 4×4, by power iteration)
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r][c] += A[i][r] * Bq[i][c];
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
  const M = [[xx + yy + zz, yz - zy, zx - xz, xy - yx], [yz - zy, xx - yy - zz, xy + yx, zx + xz], [zx - xz, xy + yx, -xx + yy - zz, yz + zy], [xy - yx, zx + xz, yz + zy, -xx - yy + zz]];
  const shift = 1e-9 + M.reduce((s, r) => s + r.reduce((t, x) => t + Math.abs(x), 0), 0);
  let q = [1, 0.1, 0.1, 0.1];
  for (let it = 0; it < 500; it++) {
    const nq = [0, 1, 2, 3].map(r => M[r].reduce((s, x, c) => s + x * q[c], 0) + shift * q[r]), l = Math.hypot(...nq);
    q = nq.map(x => x / l);
  }
  const [w, x, y, z] = q;
  const R = [[w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y)], [2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x)], [2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z]];
  const s = Math.sqrt(Bq.reduce((t, p) => t + dot(p, p), 0) / Math.max(1e-9, A.reduce((t, p) => t + dot(p, p), 0)));
  return p => add(cb, scale(rot(R, sub(p, ca)), s));
}
function mapMesh(m, f) {
  const pos = new Float32Array(m.pos.length);
  for (let i = 0; i < pos.length; i += 3) { const q = f([m.pos[i], m.pos[i + 1], m.pos[i + 2]]); pos[i] = q[0]; pos[i + 1] = q[1]; pos[i + 2] = q[2]; }
  return { pos, tri: m.tri };
}
const bbox = P => { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], P[i + k]); b[k + 3] = Math.max(b[k + 3], P[i + k]); } return b; };

// ---------------------------------------------------------------- points of the skin
// The skin's points as [x, y, z] in a few groups, found the same way on both bodies (+z up, -y the
// front, +x the body's left): the top of the head, the tip of the nose, the chin, the back of the
// head, the sides of the head; per side the shoulder's outermost point, the tip of the longest
// finger (the skin farthest from the shoulder joint), the tip of the toes and the heel.
function skinPoints(skin, { neck, shoulder, hips }) {
  const P = skin.pos, pts = [];
  for (let i = 0; i < P.length; i += 3) pts.push([P[i], P[i + 1], P[i + 2]]);
  const b = bbox(P), top = b[5], floor = b[2];
  const best = (list, score) => list.reduce((a, p) => (score(p) > score(a) ? p : a), list[0]);
  const head = pts.filter(p => p[2] > neck);
  // (the face down to the chin, below the top of the spine: the head's midline from 30 cm under its top)
  const mid = pts.filter(p => Math.abs(p[0]) < 12 && p[2] > top - 300);
  const out = {};
  out.vertex = best(head, p => p[2]);
  out.nose = best(mid.filter(p => p[2] < top - 60 && p[2] > top - 200), p => -p[1]);
  out.chin = best(mid.filter(p => p[2] < out.nose[2] - 45 && p[2] > out.nose[2] - 110), p => -p[1] - 0.5 * Math.abs(p[2] - (out.nose[2] - 75)));
  out.occiput = best(mid.filter(p => p[2] < top - 60 && p[2] > top - 140), p => p[1]);
  for (const [k, s] of [['templeL', 1], ['templeR', -1]]) out[k] = best(head.filter(p => p[2] < top - 70 && p[2] > top - 100), p => s * p[0]);
  for (const [side, s] of [['L', 1], ['R', -1]]) {
    const S = shoulder[side];
    out['shoulder' + side] = best(pts.filter(p => Math.abs(p[2] - (S[2] - 25)) < 12 && s * p[0] > 0), p => s * p[0]);
    // (beyond the shoulder joint, below it, and 6 cm further out than the hip bones: the hand, not the thigh)
    out['finger' + side] = best(pts.filter(p => s * p[0] > Math.max(s * S[0] + 20, hips + 60) && p[2] < S[2] - 250), p => len(sub(p, S)));
    const foot = pts.filter(p => s * p[0] > 15 && p[2] < floor + 45);
    out['toe' + side] = best(foot, p => -p[1]);
    out['heel' + side] = best(foot, p => p[1]);
  }
  return out;
}
// The middle line of an arm, from its skin: the centres of the skin's points across it at 30% to 90%
// of the way from the shoulder joint S to the fingertip F (those within 55 mm of the line from S to F:
// the arm, not the trunk beside it) -> [points]
function armLine(skin, S, F) {
  const P = skin.pos, d = sub(F, S), L = len(d), u = scale(d, 1 / L), out = [];
  const sums = Array.from({ length: 7 }, () => [0, 0, 0, 0]);
  for (let i = 0; i < P.length; i += 3) {
    const q = sub([P[i], P[i + 1], P[i + 2]], S), t = dot(q, u) / L;
    if (t < 0.27 || t > 0.93) continue;
    const k = Math.round((t - 0.3) / 0.1);
    if (k < 0 || k > 6 || Math.abs(t - (0.3 + 0.1 * k)) > 0.03) continue;
    if (len(sub(q, scale(u, dot(q, u)))) > 55) continue;
    sums[k][0] += P[i]; sums[k][1] += P[i + 1]; sums[k][2] += P[i + 2]; sums[k][3]++;
  }
  for (const s of sums) if (s[3] > 10) out.push([s[0] / s[3], s[1] / s[3], s[2] / s[3]]);
  return out;
}
// The hand's flat: the direction across the palm, from the skin of the last 15% of the arm (the
// smallest spread of its points, by Jacobi's method on their covariance) -> unit vector (its sign is not known)
function palmNormal(skin, S, F) {
  const P = skin.pos, d = sub(F, S), L = len(d), u = scale(d, 1 / L), pts = [];
  for (let i = 0; i < P.length; i += 3) {
    const q = sub([P[i], P[i + 1], P[i + 2]], S), t = dot(q, u) / L;
    if (t > 0.85 && t <= 1.01 && len(sub(q, scale(u, dot(q, u)))) < 80) pts.push([P[i], P[i + 1], P[i + 2]]);
  }
  const c = [0, 1, 2].map(k => pts.reduce((t, p) => t + p[k], 0) / pts.length), C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of pts) for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) C[r][k] += (p[r] - c[r]) * (p[k] - c[k]);
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 30; sweep++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
    if (Math.abs(C[p][q]) < 1e-9) continue;
    const th = (C[q][q] - C[p][p]) / (2 * C[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), co = 1 / Math.sqrt(t * t + 1), si = t * co;
    for (let k = 0; k < 3; k++) { const a = C[k][p], b = C[k][q]; C[k][p] = co * a - si * b; C[k][q] = si * a + co * b; }
    for (let k = 0; k < 3; k++) { const a = C[p][k], b = C[q][k]; C[p][k] = co * a - si * b; C[q][k] = si * a + co * b; }
    for (let k = 0; k < 3; k++) { const a = V[k][p], b = V[k][q]; V[k][p] = co * a - si * b; V[k][q] = si * a + co * b; }
  }
  const m = [0, 1, 2].reduce((a, k) => (C[k][k] < C[a][a] ? k : a), 0);
  return [V[0][m], V[1][m], V[2][m]];
}
// the rotation about unit axis k by angle a (rows)
function about(k, a) {
  const c = Math.cos(a), s = Math.sin(a), t = 1 - c, [x, y, z] = k;
  return [[c + x * x * t, x * y * t - z * s, x * z * t + y * s], [y * x * t + z * s, c + y * y * t, y * z * t - x * s], [z * x * t - y * s, z * y * t + x * s, c + z * z * t]];
}
// the top of a humerus: the centre of its head (the points within 30 mm of its highest, a sphere's cap, pulled 12 mm down)
function shoulderJoint(humerus) {
  const P = humerus.pos, top = bbox(P)[5], c = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < P.length; i += 3) if (P[i + 2] > top - 30) { c[0] += P[i]; c[1] += P[i + 1]; c[2] += P[i + 2]; n++; }
  return [c[0] / n, c[1] / n, c[2] / n - 12];
}
// the ankle: the middle of the lowest 25 mm of a tibia and a fibula
function ankle(tibia, fibula) {
  const c = [0, 0, 0];
  let n = 0;
  for (const m of [tibia, fibula]) {
    const P = m.pos, lo = bbox(P)[2];
    for (let i = 0; i < P.length; i += 3) if (P[i + 2] < lo + 25) { c[0] += P[i]; c[1] += P[i + 1]; c[2] += P[i + 2]; n++; }
  }
  return [c[0] / n, c[1] / n, c[2] / n];
}

// ---------------------------------------------------------------- her organs make room
// A part carried over that lands inside one of her organs (her liver is larger than his and reaches
// further left, over where his stomach was) is pushed out of it: each vertex inside is moved to the
// organ's nearest surface and a millimetre and a half beyond, the moves spread to the neighbouring
// vertices (so the part dents, as soft organs do against each other, rather than grows spikes), a few
// rounds. Inside: an odd number of crossings of the organ's surface in at least three of four
// directions (a point in a hollow of a curved organ meets it on every side, but not an odd number of times).
function inside(I, p) {
  let n = 0;
  for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1]]) if (ST.crossings(I, p, axis, sign) % 2) n++;
  return n >= 3;
}
function makeRoom(mesh, obstacles, { rounds = 4 } = {}) {
  const { pos, tri } = mesh, nv = pos.length / 3, nb = Array.from({ length: nv }, () => new Set());
  for (let i = 0; i < tri.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { nb[tri[i + a]].add(tri[i + b]); nb[tri[i + b]].add(tri[i + a]); }
  const count = () => { let n = 0; for (let v = 0; v < nv; v++) { const p = [pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]]; if (obstacles.some(I => inside(I, p))) n++; } return n; };
  const before = count();
  for (let r = 0; r < rounds; r++) {
    let d = new Float32Array(pos.length), moved = 0;
    for (let v = 0; v < nv; v++) {
      const p = [pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]], I = obstacles.find(I => inside(I, p));
      if (!I) continue;
      const q = ST.nearest(I, p, 8);
      if (!q) continue;
      const l = len(sub(q, p)) || 1;
      for (let k = 0; k < 3; k++) d[3 * v + k] = q[k] - p[k] + (q[k] - p[k]) / l * 1.5;
      moved++;
    }
    if (!moved) break;
    // spread: each vertex takes the largest of its own move and half its neighbours' average, twice
    for (let it = 0; it < 2; it++) {
      const e = new Float32Array(d);
      for (let v = 0; v < nv; v++) {
        if (!nb[v].size) continue;
        const avg = [0, 0, 0];
        for (const u of nb[v]) for (let k = 0; k < 3; k++) avg[k] += d[3 * u + k] / nb[v].size;
        if (len(avg) / 2 > len([d[3 * v], d[3 * v + 1], d[3 * v + 2]])) for (let k = 0; k < 3; k++) e[3 * v + k] = avg[k] / 2;
      }
      d = e;
    }
    for (let i = 0; i < pos.length; i++) pos[i] += d[i];
  }
  return { before, after: count(), of: nv };
}

// ---------------------------------------------------------------- the fit
// him: { parts: Map(key -> mesh) (BONES and LIMBS keys, from his parts by name), organs: Map(id -> mesh) }
// her: { marks: Map(key -> mesh), organs: Map(id -> mesh) }
// make: Map(id -> his mesh to carry over) (FITTED's ids; 'rib-cage': his ribs and costal cartilages only)
// -> { organs: Map(id -> mesh), pairs: n, warp, report: [lines] }
function fit(him, her, make, { log = () => {} } = {}) {
  const src = [], dst = [], used = [];
  const pair = (key, a, b) => { const ma = a && marks(a), mb = b && marks(b); if (!ma || !mb) return; src.push(...ma); dst.push(...mb); used.push(key); };
  for (const [k] of BONES) pair(k, him.parts.get(k), her.marks.get(k));
  // (the large intestine with its caecum and sigmoid colon, as one: the landmark it always was, #265)
  const whole = (organs, id) => (id !== 'large-intestine' ? organs.get(id) : (l => (l.length > 1 ? join(l) : l[0]))(['large-intestine', 'caecum', 'sigmoid-colon'].map(k => organs.get(k)).filter(Boolean)));
  for (const id of ORGANS) pair(id, whole(him.organs, id), whole(her.organs, id));
  // (a source without most of these, as the tests' little ones: nothing is fitted, and that is said)
  const need = ['C1', 'humerus-L', 'humerus-R', 'hip-L', 'hip-R'].filter(k => !him.parts.get(k)).concat(['C1', 'hip-L', 'hip-R'].filter(k => !her.marks.get(k)));
  if (used.length < 20 || need.length || !him.organs.get('skin') || !her.organs.get('skin')) {
    const why = `too few landmarks to fit the male body's parts to hers (${used.length} structures${need.length ? '; missing ' + need.join(', ') : ''}): nothing fitted`;
    log('  ' + why);
    return { organs: new Map(), pairs: used.length, warp: null, report: [why] };
  }
  // the skin: the head's points, and the shoulders' (found on each body by its own shoulder joints)
  const sjM = { L: shoulderJoint(him.parts.get('humerus-L')), R: shoulderJoint(him.parts.get('humerus-R')) };
  const neckOf = (b, c1) => bbox(c1.pos)[5] - 10;
  const hipsOf = (l, r) => Math.max(bbox(l.pos)[3], -bbox(r.pos)[0]);
  const sM = skinPoints(him.organs.get('skin'), { neck: neckOf(him, him.parts.get('C1')), shoulder: sjM, hips: hipsOf(him.parts.get('hip-L'), him.parts.get('hip-R')) });
  // her shoulder joints: his, carried by a first warp of the trunk (without the skin's points, which depend on them)
  const first = tps(src, dst);
  const sjF = { L: first(sjM.L), R: first(sjM.R) };
  const sF = skinPoints(her.organs.get('skin'), { neck: neckOf(her, her.marks.get('C1')), shoulder: sjF, hips: hipsOf(her.marks.get('hip-L'), her.marks.get('hip-R')) });
  for (const k of ['vertex', 'nose', 'chin', 'occiput', 'templeL', 'templeR', 'shoulderL', 'shoulderR']) { src.push(sM[k]); dst.push(sF[k]); used.push('skin:' + k); }
  const warp = tps(src, dst);
  // how well the warp lays his landmarks on hers (what is left after the smoothing)
  const res = src.map((p, i) => len(sub(warp(p), dst[i]))), rms = Math.sqrt(res.reduce((s, r) => s + r * r, 0) / res.length);
  // (per structure: its points' mean, for the report's worst three)
  const per = [];
  for (let i = 0, j = 0; j < used.length; j++) { const n = used[j].startsWith('skin:') ? 1 : 7; per.push([used[j], res.slice(i, i + n).reduce((s, r) => s + r, 0) / n]); i += n; }
  const worst = per.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, r]) => `${k} ${r.toFixed(0)} mm`).join(', ');
  const report = [`warp: ${used.length} structures, ${src.length} points; ${rms.toFixed(1)} mm rms left (largest ${Math.max(...res).toFixed(0)} mm; worst: ${worst})`];
  // the arms: his arm's middle line (from his skin) laid on hers (from her skin, from her shoulder joint
  // as the warp places his to the tip of her longest finger): turned the shortest way from his line's
  // direction to hers (so the palm keeps facing where his does), scaled to her arm's length, its middle on hers
  const arm = {};
  for (const s of ['L', 'R']) {
    const S0 = sjM[s], S1 = warp(sjM[s]), F0 = sM['finger' + s], F1 = sF['finger' + s];
    const a = armLine(him.organs.get('skin'), S0, F0), b = armLine(her.organs.get('skin'), S1, F1);
    if (a.length < 4 || b.length < 4) throw new Error(`could not find the middle of the ${s === 'L' ? 'left' : 'right'} arm in the skin`);
    const dir = l => { const d = sub(l[l.length - 1], l[0]); return scale(d, 1 / len(d)); }, mean = l => [0, 1, 2].map(k => l.reduce((t, p) => t + p[k], 0) / l.length);
    const u = dir(a), v = dir(b), R0 = turn(u, v), k = len(sub(F1, S1)) / len(sub(F0, S0)), c0 = mean(a), c1 = mean(b);
    // and twisted about her arm's line so that his palm faces as hers does (by the smaller of the two
    // turns that lay the one flat of the hand on the other: a flat has no front or back)
    const flat = x => { const w = sub(x, scale(v, dot(x, v))); return scale(w, 1 / (len(w) || 1)); };
    const n0 = flat(rot(R0, palmNormal(him.organs.get('skin'), S0, F0))), n1 = flat(palmNormal(her.organs.get('skin'), S1, F1));
    let tw = Math.atan2(dot(cross(n0, n1), v), dot(n0, n1));
    if (tw > Math.PI / 2) tw -= Math.PI; else if (tw < -Math.PI / 2) tw += Math.PI;
    const T = about(v, tw), R = [0, 1, 2].map(r => [0, 1, 2].map(c => T[r][0] * R0[0][c] + T[r][1] * R0[1][c] + T[r][2] * R0[2][c]));
    arm[s] = p => add(c1, scale(rot(R, sub(p, c0)), k));
    report.push(`arm ${s}: turned ${(Math.acos(Math.max(-1, Math.min(1, dot(u, v)))) * 180 / Math.PI).toFixed(0)}° and twisted ${(tw * 180 / Math.PI).toFixed(0)}°, scaled ${k.toFixed(2)} (shoulder to fingertip ${len(sub(F0, S0)).toFixed(0)} → ${len(sub(F1, S1)).toFixed(0)} mm); its shoulder joint lands ${len(sub(arm[s](S0), S1)).toFixed(0)} mm from where the warp puts it`);
  }
  // the feet: ankle, toe tip and heel laid on hers
  const foot = {};
  if (['tibia-L', 'tibia-R', 'fibula-L', 'fibula-R'].every(k => him.parts.get(k) && her.marks.get(k))) for (const s of ['L', 'R']) {
    const a = [ankle(him.parts.get('tibia-' + s), him.parts.get('fibula-' + s)), sM['toe' + s], sM['heel' + s]];
    const b = [ankle(her.marks.get('tibia-' + s), her.marks.get('fibula-' + s)), sF['toe' + s], sF['heel' + s]];
    foot[s] = similarity(a, b);
    report.push(`foot ${s}: ${a.map((p, i) => len(sub(foot[s](p), b[i])).toFixed(0)).join(', ')} mm from her ankle, toe tip and heel`);
  }
  const side = p => (p[0] >= 0 ? 'L' : 'R');
  const out = new Map();
  for (const [id, m] of make) {
    const how = FITTED[id];
    if (!how || !m) continue;
    // (a part is carried whole by its side's arm or foot: its centre says which side it is on)
    if (how === 'foot' && !foot.L) continue;
    const f = how === 'warp' ? warp : how === 'arm' ? (p => arm[side(p)](p)) : (p => foot[side(p)](p));
    out.set(id, mapMesh(m, f));
  }
  // the soft parts make room among her organs (the bones are left as the warp puts them)
  const theirs = ['liver', 'spleen', 'pancreas', 'gallbladder', 'kidney-left', 'kidney-right', 'left-atrium', 'right-atrium', 'ventricles', 'aorta',
    'lung-left', 'lung-right', 'trachea', 'larynx', 'large-intestine', 'caecum', 'sigmoid-colon', 'small-intestine', 'cerebrum', 'brainstem'].map(id => her.organs.get(id)).filter(Boolean).map(m => ST.index(m));
  for (const id of ['stomach', 'esophagus', 'diaphragm', 'adrenals', 'thyroid', 'parathyroids', 'pituitary']) {
    if (!out.has(id)) continue;
    const r = makeRoom(out.get(id), theirs);
    report.push(`${id}: ${(100 * r.before / r.of).toFixed(1)}% of its points inside her organs, ${(100 * r.after / r.of).toFixed(1)}% after making room`);
  }
  log(report.map(l => '  ' + l).join('\n'));
  return { organs: out, pairs: used.length, warp, report };
}

module.exports = { fit, makeRoom, inside, tps, marks, similarity, turn, skinPoints, BONES, LIMBS, ORGANS, FITTED, MALE_EXTRA, FEMALE_MARKS };
