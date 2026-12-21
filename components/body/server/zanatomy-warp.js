// How zanatomy-warp.json was made: where BodyParts3D 4.0's body lies against Z-Anatomy's, around
// each point (components/body/server/zanatomy.js reads the result). Run by hand, once per new source:
//
//   node components/body/server/zanatomy-warp.js <folder of BodyParts3D 4.0 OBJ parts and its two parts lists> <Z-Anatomy.zip>
//
// (the parts: every bone, organ and vessel the two models share; server/anatomy.js's opener/zipRead get
// them from the archive.) It writes components/body/server/zanatomy-warp.json:
//   sigma, landmarks: [x, y, z, dx, dy, dz]: in Z-Anatomy's frame after T0 (mm), how far ours lies:
//     bones and organs both have, by name (area-weighted centres; long ones in three pieces), and
//     the vessels every 12 mm; a landmark that disagrees with its neighbours by 10 mm is dropped
//   near, sharp, vessels: [x, y, z, dx, dy, dz]: along each of Z-Anatomy's vessel curves (every
//     ~5 mm), the way to the centre of the vessel of the same name in ours: through the nearest point
//     of its wall and one radius on when Z-Anatomy's centre line is outside it, the ring's centre inside
//   nudges: [x, y, z, dx, dy, dz]: lymph node balls (keyed by their centre after T0) that still land
//     inside one of our bones, organs or vessels, pushed out to touch it
// What it found (2026-12-13, Z-Anatomy at the commit in zanatomy.js): the trunk's organs and the
// upper thoracic spine within 0-5 mm after T0; the colon, the lower ribs and lumbar spine 10-20 mm;
// the pelvis, the limbs and the head 10-30 mm; lymph nodes 5 mm (median) from the vessel of the same
// name as the one they lie by in Z-Anatomy (2 mm there).
'use strict';
const fs = require('fs');
const path = require('path');
const A = require('./anatomy');
const BL = require('./blend');
const ZA = require('./zanatomy');

const [dir, zipFile] = process.argv.slice(2);
if (!dir || !zipFile) { console.error('usage: node components/body/server/zanatomy-warp.js <BodyParts3D parts folder> <Z-Anatomy.zip>'); process.exit(2); }

// ---- ours: every part by name, and what kind of thing it is (from the parts lists)
const concepts = new Map();
for (const f of A.LISTS) for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n').slice(1)) {
  const [, name, fj] = line.split('\t').map(x => (x || '').trim());
  if (fj) (concepts.get(fj) || concepts.set(fj, new Set()).get(fj)).add(name.toLowerCase());
}
const isVessel = cs => cs.some(c => /^(artery|vein|systemic artery|systemic vein|venous tree organ)$/.test(c));
const ours = new Map();   // lowercased name -> { mesh, fj: [], vessel, solid }
for (const f of fs.readdirSync(dir).filter(f => /^FJ\d+M?\.obj$/.test(f))) {
  const m = A.parseObj(fs.readFileSync(path.join(dir, f), 'utf8')), fj = f.replace('.obj', ''), cs = [...(concepts.get(fj) || [])];
  const k = m.name.toLowerCase(), o = ours.get(k) || { parts: [], vessel: isVessel(cs), solid: !cs.some(c => /^(skin|muscle organ)$/.test(c) || /cavity|lumen/.test(c)) };
  o.parts.push(m); ours.set(k, o);
}
for (const o of ours.values()) o.mesh = A.merge(o.parts);
console.log(`ours: ${ours.size} named parts`);

// ---- Z-Anatomy's: bones, organs, vessels (curves) and lymph nodes, in its world, then T0
const B = BL.parse(ZA.blendOf(fs.readFileSync(zipFile)));
const zobjs = BL.objects(B, { want: r => r.collections.some(c => /^(1: Skeletal system|8: Visceral systems|6: Lymphoid organs|5: Cardiovascular system)$/.test(c)) });
const t0pts = (pos, m) => { const w = BL.apply(m, pos), out = []; for (let i = 0; i < w.length; i += 3) out.push(ZA.T0(w[i], w[i + 1], w[i + 2])); return out; };
console.log(`Z-Anatomy: ${zobjs.length} objects`);

const ORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'];
const ALIAS = { 'manubrium of sternum': 'manubrium', 'thoracic aorta': 'descending thoracic aorta', 'inferior vena cava (abdominal part)': 'inferior vena cava', 'inferior vena cava (thoracic part)': 'inferior vena cava', 'coeliac trunk': 'celiac trunk', 'hepatic portal vein': 'portal vein', 'brachial veins': 'brachial vein', 'inferior gluteal veins': 'inferior gluteal vein', 'superior gluteal veins': 'superior gluteal vein', 'obturator veins': 'obturator vein', 'internal pudendal veins': 'internal pudendal vein', 'fibular veins': 'fibular vein', 'posterior tibial veins': 'posterior tibial vein', 'anterior tibial veins': 'anterior tibial vein', 'radial veins': 'radial vein', 'ulnar veins': 'ulnar vein' };
function ourName(z) {   // "Femur.l" -> "left femur", "Vertebra T6" -> "sixth thoracic vertebra"
  let s = z.replace(/\.(l|r)$/, ''), m;
  const side = /\.l$/.test(z) ? 'left ' : /\.r$/.test(z) ? 'right ' : '';
  if ((m = s.match(/^Vertebra ([CTL])(\d+)$/))) return `${ORD[+m[2] - 1]} ${{ C: 'cervical', T: 'thoracic', L: 'lumbar' }[m[1]]} vertebra`;
  if (s === 'Atlas (C1)') return 'atlas';
  if (s === 'Axis (C2)') return 'axis';
  s = s.toLowerCase();
  return side + (ALIAS[s] || s);
}

// ---- landmarks on bones and organs: area-weighted centres (the two are tessellated differently), long ones in three pieces along their axis
function triangles(P, tri) {
  const out = [];
  for (let i = 0; i < tri.length; i += 3) {
    const a = P[tri[i]], b = P[tri[i + 1]], c = P[tri[i + 2]], u = [0, 1, 2].map(k => b[k] - a[k]), v = [0, 1, 2].map(k => c[k] - a[k]);
    out.push({ c: [0, 1, 2].map(k => (a[k] + b[k] + c[k]) / 3), ar: Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2 });
  }
  return out;
}
const wmean = T => { const w = T.reduce((s, t) => s + t.ar, 0) || 1; return [0, 1, 2].map(k => T.reduce((s, t) => s + t.ar * t.c[k], 0) / w); };
function axis(T) {
  const c = wmean(T), C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const t of T) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += t.ar * (t.c[a] - c[a]) * (t.c[b] - c[b]);
  let v = [1, 1, 1];
  for (let it = 0; it < 60; it++) { const w = [0, 1, 2].map(a => C[a][0] * v[0] + C[a][1] * v[1] + C[a][2] * v[2]); const n = Math.hypot(...w) || 1; v = w.map(x => x / n); }
  const W = T.reduce((s, t) => s + t.ar, 0) || 1;
  return { c, v, ext: Math.sqrt(T.reduce((s, t) => s + t.ar * ((t.c[0] - c[0]) * v[0] + (t.c[1] - c[1]) * v[1] + (t.c[2] - c[2]) * v[2]) ** 2, 0) / W) };
}
const solids = [];
for (const z of zobjs) {
  if (!z.mesh || /\.g$/.test(z.name) || z.collections.includes('6: Lymphoid organs') && !/Spleen/.test(z.name)) continue;
  if (z.collections.some(c => /thymus/i.test(c)) || /thymus/i.test(z.name)) continue;   // (a different model of it in each: its displacement is the model's, not the body's)
  const o = ours.get(ourName(z.name));
  if (!o) continue;
  const P = t0pts(z.mesh.pos, z.matrix), TZ = triangles(P, z.mesh.tri);
  const Q = []; for (let i = 0; i < o.mesh.pos.length; i += 3) Q.push([o.mesh.pos[i], o.mesh.pos[i + 1], o.mesh.pos[i + 2]]);
  const TQ = triangles(Q, o.mesh.tri), az = axis(TZ), aq = axis(TQ);
  if (az.v[0] * aq.v[0] + az.v[1] * aq.v[1] + az.v[2] * aq.v[2] < 0) aq.v = aq.v.map(x => -x);
  const n = az.ext > 40 ? 3 : 1;
  for (let k = 0; k < n; k++) {
    const piece = (T, a) => T.filter(t => { const u = ((t.c[0] - a.c[0]) * a.v[0] + (t.c[1] - a.c[1]) * a.v[1] + (t.c[2] - a.c[2]) * a.v[2]) / a.ext; return n === 1 || (k === 0 ? u < -0.6 : k === 1 ? Math.abs(u) <= 0.6 : u > 0.6); });
    const pz = piece(TZ, az), pq = piece(TQ, aq);
    if (pz.length < 5 || pq.length < 5) continue;
    const cz = wmean(pz), cq = wmean(pq);
    solids.push([...cz, ...cq.map((v, j) => v - cz[j])]);
  }
}
console.log(`landmarks on bones and organs: ${solids.length}`);

// ---- vessel anchors
const anchors = [];
for (const z of zobjs) {
  if (!z.curve || !z.collections.includes('5: Cardiovascular system')) continue;
  const o = ours.get(ourName(z.name));
  if (!o || !o.vessel) continue;
  const V = []; for (let i = 0; i < o.mesh.pos.length; i += 3) V.push([o.mesh.pos[i], o.mesh.pos[i + 1], o.mesh.pos[i + 2]]);
  const m = z.matrix, res = [];
  for (const sp of z.curve.splines) {
    const P = sp.pts.map(p => ZA.T0(...[0, 1, 2].map(r => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r])));
    const R = sp.radius.map(r => z.curve.bevel * 1000 * Math.abs(r));
    let acc = 1e9;
    for (let i = 0; i < P.length; i++) {
      if (i) acc += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1], P[i][2] - P[i - 1][2]);
      if (acc < 4) continue;
      acc = 0;
      const a = P[Math.max(0, i - 2)], b = P[Math.min(P.length - 1, i + 2)], tl = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      if (!tl) continue;
      const t = [0, 1, 2].map(k => (b[k] - a[k]) / tl), p = P[i];
      let q0 = null, dq = Infinity;
      for (const q of V) { const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); if (d < dq) { dq = d; q0 = q; } }
      if (dq > 30) continue;
      let cen;
      if (dq > R[i] + 1) cen = q0.map((v, k) => v + (v - p[k]) / dq * R[i]);
      else {
        const ring = V.filter(q => { const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]]; return Math.abs(d[0] * t[0] + d[1] * t[1] + d[2] * t[2]) < 2 && Math.hypot(...d) < 2 * R[i] + 4; });
        if (ring.length < 5) continue;
        cen = [0, 1, 2].map(k => ring.reduce((s, q) => s + q[k], 0) / ring.length);
      }
      res.push({ p, d: cen.map((v, k) => v - p[k]) });
    }
  }
  const med = a => [...a].sort((x, y) => x - y)[a.length >> 1];   // smoothed along the curve: the median of five
  res.forEach((r, i) => { const nb = res.slice(Math.max(0, i - 2), i + 3); anchors.push([...r.p, ...[0, 1, 2].map(k => med(nb.map(x => x.d[k])))]); });
}
console.log(`vessel anchors: ${anchors.length}`);

// ---- the warp
const every = (list, step) => { const out = []; let last = null; for (const a of list) if (!last || Math.hypot(a[0] - last[0], a[1] - last[1], a[2] - last[2]) >= step) { out.push(a); last = a; } return out; };
const general = [...solids, ...every(anchors, 12)];
const med = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const kept = general.filter(l => {
  const nb = general.filter(o => o !== l && Math.hypot(o[0] - l[0], o[1] - l[1], o[2] - l[2]) < 25);
  if (nb.length < 3) return true;
  const m = [3, 4, 5].map(k => med(nb.map(o => o[k])));
  return Math.hypot(l[3] - m[0], l[4] - m[1], l[5] - m[2]) < 10;
});
const round = a => a.map(v => Math.round(v));
const W = { sigma: 20, near: 12, sharp: 4, landmarks: kept.map(round), vessels: every(anchors, 5).map(round), nudges: [] };
console.log(`general landmarks: ${kept.length} of ${general.length}; vessel anchors kept: ${W.vessels.length}`);

// ---- nudges: lymph node balls still inside a solid of ours, pushed out to touch it (3.5 mm: a grown node's radius and a half)
const solidParts = [...ours.values()].filter(o => o.solid).map(o => ({ m: o.mesh, b: A.bbox(o.mesh.pos) }));
function inside(c, { pos, tri }) {   // a ray along +x crosses the surface an odd number of times
  let n = 0;
  for (let i = 0; i < tri.length; i += 3) {
    const a = 3 * tri[i], b = 3 * tri[i + 1], d = 3 * tri[i + 2];
    const ay = pos[a + 1] - c[1], az = pos[a + 2] - c[2], by = pos[b + 1] - c[1], bz = pos[b + 2] - c[2], dy = pos[d + 1] - c[1], dz = pos[d + 2] - c[2];
    if ((ay > 0 && by > 0 && dy > 0) || (ay < 0 && by < 0 && dy < 0) || (az > 0 && bz > 0 && dz > 0) || (az < 0 && bz < 0 && dz < 0)) continue;
    const den = by * dz - bz * dy + dy * az - dz * ay + ay * bz - az * by;
    if (!den) continue;
    const l1 = (by * dz - bz * dy) / den, l2 = (dy * az - dz * ay) / den, l3 = 1 - l1 - l2;
    if (l1 < 0 || l2 < 0 || l3 < 0) continue;
    if (l1 * pos[a] + l2 * pos[b] + l3 * pos[d] > c[0]) n++;
  }
  return n % 2 === 1;
}
const S = require('./settle');
const P = ZA.prepare(W);
let stuck = 0;
for (const z of zobjs) {
  if (!z.mesh || !z.parent || !z.collections.includes('6: Lymphoid organs') || /thymus|Spleen/i.test(z.name)) continue;
  const w = BL.apply(z.matrix, z.mesh.pos), pts = []; for (let i = 0; i < w.length; i += 3) pts.push([w[i], w[i + 1], w[i + 2]]);
  for (const vs of ZA.pieces(pts.length, z.mesh.tri)) {
    const t0 = ZA.T0(...[0, 1, 2].map(k => vs.reduce((s, v) => s + pts[v][k], 0) / vs.length));
    const d = ZA.displacement(t0, P), c0 = t0.map((v, k) => v + d[k]);
    let c = c0;
    for (let it = 0; it < 6; it++) {
      const hit = solidParts.find(s => c[0] >= s.b[0] && c[0] <= s.b[3] && c[1] >= s.b[1] && c[1] <= s.b[4] && c[2] >= s.b[2] && c[2] <= s.b[5] && inside(c, s.m));
      if (!hit) break;
      if (it === 5) { stuck++; break; }
      const q = S.nearest(hit.I ||= S.index(hit.m), c, 8), dist = Math.hypot(q[0] - c[0], q[1] - c[1], q[2] - c[2]) || 1;
      c = q.map((v, k) => v + (v - c[k]) / dist * 3.5);
    }
    if (Math.hypot(c[0] - c0[0], c[1] - c0[1], c[2] - c0[2]) > 0.05) W.nudges.push([...t0, ...c.map((v, k) => v - c0[k])].map(v => Math.round(v * 10) / 10));
  }
}
console.log(`nudged ${W.nudges.length} node balls (${stuck} still inside after six tries: crowded between organs)`);
fs.writeFileSync(path.join(__dirname, 'zanatomy-warp.json'), JSON.stringify(W));
console.log('wrote components/body/server/zanatomy-warp.json');
