// The thoracic duct and the right lymphatic duct, which no source model has (feedback #263): drawn
// here as tubes along their textbook course among the body's own structures, as the spinal cord is
// (server/anatomy.js). Called for the male body with BodyParts3D's parts, and for the female body
// with her own spine and aorta and, for what her source lacks (the azygos vein, the oesophagus, the
// veins of the neck), the male body's parts fitted to her (server/fit.js).
//
// The course (Gray's Anatomy, 41st ed.; Moore, Clinically Oriented Anatomy): the cisterna chyli, a sac
// about 5 cm long, lies on the front of the first and second lumbar vertebrae, to the right of the
// aorta; the duct leaves its upper end at the twelfth thoracic vertebra, goes up through the aortic
// opening of the diaphragm and through the back of the chest on the front of the vertebral bodies,
// between the aorta on its left and the azygos vein on its right, behind the oesophagus; at about the
// fifth thoracic vertebra it crosses to the left behind the oesophagus and goes up along the
// oesophagus's left side into the neck; at the seventh cervical vertebra it arches outwards and
// forwards, behind the carotid artery and the internal jugular vein, and ends where the left internal
// jugular and subclavian veins meet (the left venous angle). It is 38-45 cm long and 2-5 mm wide.
// The right lymphatic duct is about 1 cm long and ends at the right venous angle.
//
// How: at each height, a target point by those rules (between the aorta and the azygos, against the
// vertebral bodies, by the oesophagus's left side), moved to the nearest point that is clear of every
// structure around (outside each, its own radius and a millimetre from its surface); the line is
// smoothed and cleared again. What it is checked against: the README (components/body/README.md).
'use strict';
const ST = require('./settle');
const { merge } = require('./glb');

const R = 2;            // the duct's radius (mm): 4 mm across, within the textbook 2-5
// the cisterna chyli's half-widths at its widest (left-right, front-back): 8 by 5 mm, what the room left
// between the aorta, the inferior vena cava and the spine in BodyParts3D allows (real ones are up to 1.5 cm wide, or a plexus)
const CISTERNA = [4, 2.5];
const MARGIN = 0.5;     // kept between the duct's surface and its neighbours' (0.3 for the cisterna, in a tight space)
const STEP = 4;         // mm between the points of the centre line

// ---------------------------------------------------------------- geometry
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const lerp = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);
const smooth = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
function bbox(pos) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], pos[i + k]); b[k + 3] = Math.max(b[k + 3], pos[i + k]); }
  return b;
}
// where a mesh's surface crosses the horizontal plane at z: points of its section
function section(m, z) {
  const { pos: P, tri: T } = m, out = [];
  for (let i = 0; i < T.length; i += 3) {
    const v = [3 * T[i], 3 * T[i + 1], 3 * T[i + 2]];
    for (let e = 0; e < 3; e++) {
      const a = v[e], b = v[(e + 1) % 3], za = P[a + 2] - z, zb = P[b + 2] - z;
      if ((za < 0) === (zb < 0) || za === zb) continue;
      const t = za / (za - zb);
      out.push([P[a] + (P[b] - P[a]) * t, P[a + 1] + (P[b + 1] - P[a + 1]) * t]);
    }
  }
  return out;
}
// a point is inside a closed surface: an odd number of crossings in at least three of four directions (as fit.js)
function inside(I, p) {
  let n = 0;
  for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1]]) if (ST.crossings(I, p, axis, sign) % 2) n++;
  return n >= 3;
}
// how far p is from the nearest obstacle's surface (negative inside one), looking `reach` mm around
function clearance(obs, p, reach = 8) {
  let d = reach;
  for (const I of obs) {
    const b = I.box;
    if (p[0] < b[0] - reach || p[0] > b[3] + reach || p[1] < b[1] - reach || p[1] > b[4] + reach || p[2] < b[2] - reach || p[2] > b[5] + reach) continue;
    const q = ST.nearest(I, p, Math.ceil(reach / 8));
    const e = q ? len(sub(q, p)) : reach;
    if (p[0] > b[0] && p[0] < b[3] && p[1] > b[1] && p[1] < b[4] && p[2] > b[2] && p[2] < b[5] && inside(I, p)) return -e;
    d = Math.min(d, e);
  }
  return d;
}
// the point near p in its horizontal plane that is `need` clear of everything (rings 0.5 to 1 mm apart
// out to `far`): the one nearest p and `prefer` together (the line's previous point, so that the line
// does not jump from side to side of an obstacle), or, when none is, the roomiest point within reach
// (a millimetre of room worth 7 mm of distance): -> { p, c (its clearance) }
function clear(obs, p, need, { far = 8, prefer = null } = {}) {
  const c0 = clearance(obs, p);
  if (c0 >= need) return { p, c: c0 };
  let most = { p, c: c0, s: c0 }, best = null;
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  for (let r = 0.5; r <= far; r += r < 3 ? 0.5 : 1) {
    const n = Math.max(8, Math.round(2 * Math.PI * r / 0.7));
    for (let j = 0; j < n; j++) {
      const a = 2 * Math.PI * j / n, q = [p[0] + r * Math.cos(a), p[1] + r * Math.sin(a), p[2]];
      const c = clearance(obs, q);
      if (c >= need) { const d = r + (prefer ? dist(q, prefer) : 0); if (!best || d < best.d) best = { p: q, c, d }; }
      if (c - 0.15 * r > most.s) most = { p: q, c, s: c - 0.15 * r };
    }
  }
  return best || most;
}
const index = m => Object.assign(ST.index(m), { box: bbox(m.pos) });
// of a section's points, the cluster (points within 4 mm of each other, chained) whose middle is furthest back
function back(pts) {
  if (!pts.length) return pts;
  const par = pts.map((_, i) => i), f = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) if (Math.abs(pts[i][0] - pts[j][0]) < 4 && Math.abs(pts[i][1] - pts[j][1]) < 4) par[f(i)] = f(j);
  const groups = new Map();
  pts.forEach((p, i) => { const r = f(i); (groups.get(r) || groups.set(r, []).get(r)).push(p); });
  const meanY = g => g.reduce((s, p) => s + p[1], 0) / g.length;
  return [...groups.values()].reduce((a, b) => (meanY(b) > meanY(a) ? b : a));
}

// a vertebra's body: the height of its middle and its front surface at (x, z)
function bodyMiddle(m) {
  const b = bbox(m.pos), P = m.pos, front = b[1] + (b[4] - b[1]) * 0.4, xc = (b[0] + b[3]) / 2;
  let s = 0, n = 0;
  for (let i = 0; i < P.length; i += 3) if (P[i + 1] < front && Math.abs(P[i] - xc) < 15) { s += P[i + 2]; n++; }
  return n ? s / n : (b[2] + b[5]) / 2;
}

// ---------------------------------------------------------------- the ducts
// L: { vertebrae: Map('C7'|'T1'…'T12'|'L1'|'L2' -> mesh), spine: [every vertebra and disc: meshes], aorta, azygos (or null), esophagus
//   (each a mesh or a list of them), others: [meshes kept clear of], angleL: [x, y, z] the left venous angle, angleR the right one,
//   veins: [the veins the ducts end in: meshes] }
// -> { mesh, points (the thoracic duct's centre line), report } or null when a landmark is missing
function makeLymphDucts(L) {
  const V = L.vertebrae, need = ['C7', 'T4', 'T5', 'T6', 'T12', 'L1', 'L2'];
  if (need.some(k => !V.get(k)) || !L.aorta || !L.esophagus || !L.angleL || !L.angleR) return null;
  const z = Object.fromEntries([...V].map(([k, m]) => [k, bodyMiddle(m)]));
  // (each structure a list of meshes, kept apart: parts that overlap, as BodyParts3D's "descending" and
  // "abdominal" aorta do, would count a point inside both as outside)
  const list = m => (!m ? [] : Array.isArray(m) ? m : [m]);
  const verts = (L.spine?.length ? L.spine : [...V.values()]).map(index);
  const aorta = list(L.aorta), eso = list(L.esophagus), azy = list(L.azygos), veins = list(L.veins).map(index);
  const obs = [...verts, ...aorta.map(index), ...eso.map(index), ...azy.map(index), ...list(L.others).map(index), ...veins];
  const cut = (ms, zz) => ms.flatMap(m => section(m, zz));
  // the front of the vertebral column at (x, z), marching back from in front of the whole spine (the two
  // bodies have different frames: nothing here is in absolute numbers)
  const y00 = Math.min(...verts.map(I => I.box[1])) - 5;
  const vfront = (x, zz, y0 = y00) => { for (let y = y0; y < y0 + 160; y += 0.5) if (verts.some(I => inside(I, [x, y, zz]))) return y; return null; };
  // the spine's front over a few millimetres up and down: the bodies' fronts across a disc (a spine
  // without its discs, as HuBMAP's, has gaps a march would fall into)
  const front = (x, zz) => { const f = [-6, -3, 0, 3, 6].map(d => vfront(x, zz + d)).filter(v => v !== null); return f.length ? Math.min(...f) : null; };
  // the spine's middle, left to right, at a height: the nearest vertebra's
  const lv = [...V].map(([k, m]) => { const b = bbox(m.pos); return { z: z[k], x: (b[0] + b[3]) / 2 }; });
  const midX = zz => lv.reduce((a, b) => (Math.abs(b.z - zz) < Math.abs(a.z - zz) ? b : a)).x;
  const zBottom = z.L2, zCis = (z.T12 + z.L1) / 2, zCross0 = z.T6, zCross1 = z.T4, zPress = (z.T7 + z.T6) / 2, zTop = z.C7;
  const radius = zz => {   // the cisterna: widest a third of the way up, narrowing into the duct
    if (zz > zCis + 8) return [R, R];
    const t = (zz - zBottom) / (zCis + 8 - zBottom), w = Math.sin(Math.PI * Math.min(1, Math.max(0, t)) ** 0.7);
    return [R + (CISTERNA[0] - R) * w, R + (CISTERNA[1] - R) * w];
  };
  const pts = [], rad = [], want = [];
  let prev = null;
  for (let zz = zBottom; zz <= zTop + 0.01; zz += STEP) {
    const mid = front(midX(zz), zz) ?? (prev ? prev[1] + R + 1 : y00 + 30);
    // the descending aorta here: of the aorta's section, the ring furthest back (the ascending aorta and
    // the arch's front are further forward)
    const ao = back(cut(aorta, zz));
    const azs = cut(azy, zz).filter(p => p[1] > mid - 40);
    const es = cut(eso, zz);
    const aoRight = ao.length ? Math.min(...ao.map(p => p[0])) : null;
    // below the crossing: on the front of the vertebral bodies (within 8 mm of their middle: an aorta
    // that lies beside the spine, as hers does, would put a point beside it), right of the aorta, left of
    // the azygos (without one, just right of the middle)
    const thoracic = () => {
      const mx = midX(zz), x0 = aoRight === null ? (prev ? prev[0] : mx - 3) : azs.length ? (aoRight + Math.max(...azs.map(p => p[0]))) / 2 : Math.min(aoRight - radius(zz)[0] - MARGIN - 0.5, mx - 2);
      const x = Math.max(mx - 8, Math.min(mx + 8, x0)), f = front(x, zz);
      return [x, (f === null || f > mid + 12 ? mid : f) - radius(zz)[1] - MARGIN - 0.2];
    };
    const left = () => {
      if (!es.length) return prev ? [prev[0], prev[1]] : thoracic();
      const x = Math.max(...es.map(p => p[0])) + R + MARGIN + 0.5, ys = es.map(p => p[1]);
      return [x, (Math.min(...ys) + 3 * Math.max(...ys)) / 4];   // by its left side, towards its back
    };
    const s = smooth((zz - zCross0) / (zCross1 - zCross0));
    const t2 = s <= 0 ? thoracic() : s >= 1 ? left() : lerp(thoracic(), left(), s);
    // clear of its neighbours by the margin; where the model leaves less room (the aorta and the vena
    // cava lie against the spine at the cisterna's height), in the roomiest place near, made as wide as that room
    // (crossing behind the oesophagus, from the seventh thoracic vertebra up, the duct may press into its back
    // wall: the oesophagus lies against the spine in BodyParts3D, leaving it no room)
    const r = radius(zz), m = r[0] > R ? 0.3 : zz > zPress && zz < zCross1 ? -0.8 : MARGIN, got = clear(obs, [t2[0], t2[1], zz], r[0] + m, { prefer: prev });
    const k = Math.max(0.6, Math.min(1, (got.c - 0.2) / r[0]));
    pts.push(got.p); rad.push(r.map(v => v * k)); want.push(Math.min(got.c, r[0] * k + m)); prev = got.p;
  }
  // the arch in the neck: from the seventh cervical vertebra outwards, forwards and down to the left
  // venous angle (a cubic curve rising a centimetre above where it starts), ending on the veins' wall
  const A = pts[pts.length - 1], J = L.angleL;
  const C1 = [A[0] + 2, A[1], A[2] + 12], C2 = [J[0] + 2, J[1] + 14, A[2] + 10];
  const arch = [];
  for (let i = 1, n = Math.max(6, Math.round((len(sub(J, A)) * 1.6) / STEP)); i <= n; i++) {
    const t = i / n, u = 1 - t;
    arch.push([0, 1, 2].map(k => u * u * u * A[k] + 3 * u * u * t * C1[k] + 3 * u * t * t * C2[k] + t * t * t * J[k]));
  }
  // its end: the point of the veins' surface nearest to where the curve comes in from (behind and above)
  const end = nearestOf(veins, J, sub(arch[arch.length - 2] || A, J)) || J;
  arch[arch.length - 1] = end;
  arch.forEach((p, i) => {
    // (the arch's points cleared like the others; the last stays on the vein, the one before may touch it)
    const q = i >= arch.length - 2 ? null : clear(obs, p, R + MARGIN, { prefer: pts[pts.length - 1] });
    pts.push(q ? q.p : p); rad.push([R, R]); want.push(q ? Math.min(q.c, R + MARGIN) : -Infinity);
  });
  // smoothed: each point moved towards its neighbours' mean wherever it stays as clear as it was placed
  let line = pts;
  for (let round = 0; round < 24; round++) {
    line = line.map((p, i) => {
      if (i === 0 || i === line.length - 1) return p;
      const q = p.map((v, k) => (line[i - 1][k] + 2 * v + line[i + 1][k]) / 4);
      return clearance(obs, q) >= want[i] ? q : p;
    });
  }
  // the right lymphatic duct: 12 mm, coming down to the right venous angle from behind, above and inside
  const Jr = L.angleR, from = [Jr[0] + 5, Jr[1] + 8, Jr[2] + 7];
  const endR = nearestOf(veins, Jr, sub(from, Jr)) || Jr, right = [];
  for (let i = 0; i <= 4; i++) right.push(lerp(from, endR, i / 4));
  const rightC = right.map((p, i) => (i === 4 ? p : clear(obs, p, 1.5 + MARGIN, { far: 6 }).p));
  const mesh = merge([tube(line, rad), tube(rightC, rightC.map(() => [1.5, 1.5]))]);
  // what it was checked against: its points' clearance from its neighbours, and its length
  const length = line.slice(1).reduce((s, p, i) => s + len(sub(p, line[i])), 0);
  const tight = line.slice(0, -2).filter((p, i) => clearance(obs, p) < Math.max(...rad[i])).length;
  const report = `thoracic duct ${(length / 10).toFixed(0)} cm from the second lumbar to the left venous angle; ${tight} of ${line.length} points closer to a neighbour than its radius`;
  return { mesh, points: line, report, levels: z };
}
// the point of these surfaces nearest to p + a bit of `dir`, or null
function nearestOf(list, p, dir) {
  const l = len(dir) || 1, q = p.map((v, k) => v + dir[k] / l * 3);
  let best = null, bd = Infinity;
  for (const I of list) { const s = ST.nearest(I, q, 4); if (s && len(sub(s, q)) < bd) { bd = len(sub(s, q)); best = s; } }
  return best;
}
// a tube along points, each ring [rx, ry] (rx across, ry front to back), closed at both ends
function tube(points, radii, seg = 12) {
  const pos = [], tri = [], n = points.length;
  let u = null;
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)], c = points[Math.min(n - 1, i + 1)];
    let t = sub(c, a); const tl = len(t) || 1; t = t.map(v => v / tl);
    // a frame carried along (no twist): the previous side vector made square to this tangent
    if (!u) u = Math.abs(t[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const d = u[0] * t[0] + u[1] * t[1] + u[2] * t[2];
    u = [u[0] - t[0] * d, u[1] - t[1] * d, u[2] - t[2] * d]; const ul = len(u) || 1; u = u.map(v => v / ul);
    const w = [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]];
    const [rx, ry] = radii[i];
    for (let j = 0; j < seg; j++) {
      const g = (2 * Math.PI * j) / seg, cu = Math.cos(g) * rx, cw = Math.sin(g) * ry;
      pos.push(points[i][0] + u[0] * cu + w[0] * cw, points[i][1] + u[1] * cu + w[1] * cw, points[i][2] + u[2] * cu + w[2] * cw);
    }
  }
  for (let i = 0; i + 1 < n; i++) for (let j = 0; j < seg; j++) {
    const a = i * seg + j, b = i * seg + (j + 1) % seg, c = a + seg, d = b + seg;
    tri.push(a, b, c, b, d, c);
  }
  for (const [i, flip] of [[0, true], [n - 1, false]]) {
    const k = pos.length / 3; pos.push(...points[i]);
    for (let j = 0; j < seg; j++) { const a = i * seg + j, b = i * seg + (j + 1) % seg; tri.push(...(flip ? [k, b, a] : [k, a, b])); }
  }
  return { pos: new Float32Array(pos), tri: new Uint32Array(tri) };
}

// the venous angle: where the internal jugular vein's lower end meets the subclavian vein's inner end
function venousAngle(jugular, subclavian) {
  if (!jugular?.pos.length || !subclavian?.pos.length) return null;
  const pts = m => { const o = []; for (let i = 0; i < m.pos.length; i += 3) o.push([m.pos[i], m.pos[i + 1], m.pos[i + 2]]); return o; };
  const mean = l => [0, 1, 2].map(k => l.reduce((s, p) => s + p[k], 0) / l.length);
  const J = pts(jugular), S = pts(subclavian);
  const zmin = Math.min(...J.map(p => p[2])), xin = Math.min(...S.map(p => Math.abs(p[0])));
  return lerp(mean(J.filter(p => p[2] < zmin + 5)), mean(S.filter(p => Math.abs(p[0]) < xin + 5)), 0.5);
}

module.exports = { makeLymphDucts, venousAngle, section, bodyMiddle, R };
