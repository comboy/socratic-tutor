// What BodyParts3D lacks, from Z-Anatomy: the lymph nodes, the tonsils and the nerves of the body
// (the vagus, the sympathetic trunks, the spinal and cranial nerves), placed in BodyParts3D's body.
// Called by app/anatomy.js's build for the organs in web/js/anatomy.js that have a `za` selector.
//
// The source: Z-Anatomy (Gauthier Kervyn and Marcin Zielinski, CC BY-SA 4.0), a Blender atlas built
// on BodyParts3D 4.0 with what BodyParts3D lacks added by hand: its one file (a Blender application
// template, a zip of 87 MB holding Startup.blend, 307 MB) is downloaded from its GitHub repository at
// a fixed commit and read here with no Blender (components/body/server/blend.js). Nerves and vessels are
// curves in it: a nerve is drawn as a tube along its curve, as thick as Z-Anatomy draws it.
//
// Placing them in our body (the correctness risk: two models are two bodies). Z-Anatomy's organs
// are BodyParts3D 4.0's own meshes in metres, moved by a fixed offset: its left kidney and spleen land
// on ours to 0.01 mm under x 1000 and (0, -98.148, -74.776) mm (T0 below). Its skeleton and some
// organs (the colon, the thymus) were moved or remodelled by hand, by up to 3 cm, and the lymph nodes
// and nerves were placed among those. So each point is carried by T0 and then by the displacement of
// the structures around it (WARP: landmarks on the bones, organs and vessels both models share by
// name, each with how far ours lies from Z-Anatomy's; components/body/server/zanatomy-warp.js derives
// them), so that a node keeps its place beside its vessel or organ, and a nerve follows its bones.
//
// Downloads are untrusted: the zip is read in memory, its size capped, the one entry inflated with a
// cap, every number in the .blend checked (blend.js); nothing in it is run.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const BL = require('./blend');
const S = require('./settle');

const COMMIT = 'bb293be456f6d2245191f37752d14ec76894740d';   // Z-Anatomy/The-blend, Z-Anatomy.zip of 2024-01-18
const PINNED = `https://raw.githubusercontent.com/Z-Anatomy/The-blend/${COMMIT}/Z-Anatomy.zip`;
// that file's sha256 (86,734,957 bytes, downloaded 2026-12-13): what comes from the pinned address is
// checked against it, so a damaged or substituted download fails here, with this said, and not deep in the reading
const SHA256 = 'e029688545627bd0214b269e1063143abb580aad72b2c2445d6d8a9a0d9da736';
const SOURCE = process.env.LEARN_ZANATOMY_SOURCE || PINNED;
const FILE = 'Z-Anatomy.zip', ENTRY = /(^|\/)Startup\.blend$/;
const MAX_ZIP = 200e6, MAX_BLEND = 600e6;   // (the zip is 87 MB, its Startup.blend 307 MB)
const UA = 'learn-tutor/1.0 (local learning app; anatomy model download)';
const CREDIT = {
  id: 'z-anatomy',
  name: 'Z-Anatomy',
  by: 'Gauthier Kervyn and Marcin Zielinski (Z-Anatomy), after BodyParts3D',
  text: 'Z-Anatomy, by Gauthier Kervyn and Marcin Zielinski, licensed under CC Attribution-ShareAlike 4.0 International',
  license: 'CC BY-SA 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  url: 'https://www.z-anatomy.com/',
  changes: 'Lymph nodes, tonsils and nerves taken from its Blender file, nerves drawn as tubes along its curves, all moved into BodyParts3D’s body (marked approximate); this model, as far as it is made from Z-Anatomy, is shared under the same licence.',
};

// ---------------------------------------------------------------- the source
// `from`: the zip's URL, a local copy of it, or a folder holding Z-Anatomy.zip (the tests' way).
async function getZip(from, log = () => {}) {
  if (!/^https?:\/\//i.test(from)) {
    const file = fs.existsSync(from) && fs.statSync(from).isDirectory() ? path.join(from, FILE) : from;
    if (!fs.existsSync(file)) return null;
    if (fs.statSync(file).size > MAX_ZIP) throw new Error(`${file} is larger than Z-Anatomy's zip should be`);
    return fs.readFileSync(file);
  }
  log(`downloading Z-Anatomy (87 MB, once) from ${new URL(from).host}`);
  const r = await fetch(from, { headers: { 'user-agent': UA } });
  if (!r.ok) throw new Error(`${r.status} ${r.statusText} for ${from}`);
  const len = Number(r.headers.get('content-length'));
  if (len > MAX_ZIP) throw new Error(`Z-Anatomy's zip is ${Math.round(len / 1e6)} MB, more than it should be`);
  // (into one buffer of the size the server gives, so the 87 MB are not held twice while joined)
  let out = Buffer.allocUnsafe(len > 0 ? len : 16e6), n = 0, last = Date.now();
  for await (const c of r.body) {
    if (n + c.length > MAX_ZIP) throw new Error('Z-Anatomy\'s zip is larger than it should be');
    if (n + c.length > out.length) { const b = Buffer.allocUnsafe(Math.min(MAX_ZIP, Math.max(2 * out.length, n + c.length))); out.copy(b, 0, 0, n); out = b; }
    out.set(c, n);
    n += c.length;
    if (Date.now() - last > 5000) { last = Date.now(); log(`  ${Math.round(n / 1e6)} MB`); }
  }
  out = out.subarray(0, n);
  if (from === PINNED) {
    const h = crypto.createHash('sha256').update(out).digest('hex');
    if (h !== SHA256) throw new Error(`the zip from ${from} is not the file pinned (sha256 ${h.slice(0, 12)}…, ${n} bytes; expected ${SHA256.slice(0, 12)}…)`);
  }
  return out;
}
// the one entry the zip holds that we read (Startup.blend), inflated with a cap
function blendOf(zip) {
  let e = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) if (zip.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('Z-Anatomy: not a zip file');
  const n = zip.readUInt16LE(e + 10), cdAt = zip.readUInt32LE(e + 16);
  for (let p = cdAt, k = 0; k < n; k++) {
    if (p + 46 > zip.length || zip.readUInt32LE(p) !== 0x02014b50) throw new Error('Z-Anatomy: bad zip directory');
    const method = zip.readUInt16LE(p + 10), crc = zip.readUInt32LE(p + 16), csize = zip.readUInt32LE(p + 20), size = zip.readUInt32LE(p + 24);
    const nl = zip.readUInt16LE(p + 28), xl = zip.readUInt16LE(p + 30), cl = zip.readUInt16LE(p + 32), at = zip.readUInt32LE(p + 42);
    const name = zip.toString('utf8', p + 46, p + 46 + nl);
    p += 46 + nl + xl + cl;
    if (!ENTRY.test(name)) continue;
    if (size > MAX_BLEND || at + 30 > zip.length || zip.readUInt32LE(at) !== 0x04034b50) throw new Error('Z-Anatomy: bad Startup.blend entry');
    const start = at + 30 + zip.readUInt16LE(at + 26) + zip.readUInt16LE(at + 28);
    if (start + csize > zip.length) throw new Error('Z-Anatomy: Startup.blend cut short');
    const raw = zip.subarray(start, start + csize);
    if (method !== 0 && method !== 8) throw new Error(`Z-Anatomy: unknown compression ${method}`);
    // (one output chunk of the size the zip declares: inflated in pieces and joined, 307 MB would be held twice)
    const out = method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: MAX_BLEND, chunkSize: Math.max(64 << 10, size + 64) });
    // (zlib.crc32 is Node 22.2+; without it, the inflating's own checks are what is left)
    if (out.length !== size || (zlib.crc32 && zlib.crc32(out) !== crc)) throw new Error('Z-Anatomy: Startup.blend is damaged (its size or checksum is not what the zip says)');
    return out;
  }
  throw new Error('Z-Anatomy: no Startup.blend in the zip');
}

// ---------------------------------------------------------------- placing: Z-Anatomy's frame -> ours
const T0 = (x, y, z) => [1000 * x, 1000 * y - 98.148, 1000 * z - 74.776];
let WARP = null;
function warp() { return WARP ||= prepare(JSON.parse(fs.readFileSync(path.join(__dirname, 'zanatomy-warp.json'), 'utf8'))); }
const prepare = W => ({ ...W, gL: grid(W.landmarks, 3 * W.sigma), gV: grid(W.vessels, 3 * W.near) });
// landmarks in cells, so a point looks only at those near it
function grid(list, cell) {
  const g = new Map();
  for (const l of list) { const k = l.slice(0, 3).map(v => Math.floor(v / cell)).join(); (g.get(k) || g.set(k, []).get(k)).push(l); }
  return { g, cell };
}
function around(G, p) {
  const c = p.map(v => Math.floor(v / G.cell)), out = [];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) { const l = G.g.get(`${c[0] + dx},${c[1] + dy},${c[2] + dz}`); if (l) out.push(...l); }
  return out;
}
// a weighted mean of landmarks' displacements (a Gaussian of s mm), and the distance to the nearest
function field(list, p, s) {
  const s2 = 2 * s * s, d = [0, 0, 0];
  let sw = 0, near = Infinity;
  for (const l of list) {
    const r2 = (l[0] - p[0]) ** 2 + (l[1] - p[1]) ** 2 + (l[2] - p[2]) ** 2, w = Math.exp(-r2 / s2);
    near = Math.min(near, r2); sw += w; d[0] += w * l[3]; d[1] += w * l[4]; d[2] += w * l[5];
  }
  return { d: sw > 1e-12 ? d.map(v => v / sw) : null, near: Math.sqrt(near) };
}
// The displacement at a point (in T0's frame, mm). Two fields: the general one (bones, organs and
// vessels, a Gaussian of `sigma` mm), and near a vessel, the vessel's own (where Z-Anatomy's vessel
// lies against ours: the anchors along it, a Gaussian of `sharp` mm, so that of an artery and its vein
// side by side the nearer counts), taking over within `near` mm of it: a lymph node or a nerve beside
// a vessel keeps its place beside it.
function displacement(p, W = warp(), { vessels = true } = {}) {
  let g = field(around(W.gL, p), p, W.sigma).d;
  if (!g) { const all = field(W.landmarks, p, W.sigma * 4); g = all.d || [0, 0, 0]; }
  if (!vessels) return g;
  const v = field(around(W.gV, p), p, W.sharp);
  if (!v.d) return g;
  const t = Math.exp(-(v.near * v.near) / (2 * W.near * W.near));
  return g.map((x, k) => x * (1 - t) + v.d[k] * t);
}
// Points carried into our body: each one by the displacement where it is (a nerve, metres long,
// follows each region it passes), or, with `pieces` (a list of index lists: the separate balls of a
// cluster of lymph nodes), each piece by the displacement at its centre, so a node keeps its shape
function place(pts, { pieces = null, vessels = true } = {}) {
  const q = pts.map(p => T0(p[0], p[1], p[2]));
  if (!pieces) return q.map(p => { const d = displacement(p, undefined, { vessels }); return p.map((v, k) => v + d[k]); });
  const W = warp();
  for (const vs of pieces) {
    const c = [0, 1, 2].map(k => vs.reduce((s, v) => s + q[v][k], 0) / vs.length), d = displacement(c);
    // a ball that still lands inside one of our bones or vessels is pushed out to touch it (`nudges`:
    // keyed by where its centre is after T0, worked out with the warp by zanatomy-warp.js)
    const n = (W.nudges || []).find(l => Math.abs(l[0] - c[0]) < 0.3 && Math.abs(l[1] - c[1]) < 0.3 && Math.abs(l[2] - c[2]) < 0.3);
    if (n) for (let k = 0; k < 3; k++) d[k] += n[3 + k];
    for (const v of vs) q[v] = q[v].map((x, k) => x + d[k]);
  }
  return q;
}
// the connected pieces of a mesh: lists of vertex indices
function pieces(n, tri) {
  const par = Int32Array.from({ length: n }, (_, i) => i);
  const f = x => { while (par[x] !== x) x = par[x] = par[par[x]]; return x; };
  for (let i = 0; i < tri.length; i += 3) { par[f(tri[i])] = f(tri[i + 1]); par[f(tri[i + 1])] = f(tri[i + 2]); }
  const groups = new Map();
  for (let i = 0; i < n; i++) { const r = f(i); (groups.get(r) || groups.set(r, []).get(r)).push(i); }
  return [...groups.values()];
}

// ---------------------------------------------------------------- meshes
// keep: { I: the skin's index (settle.js), moved: a count } or null; depth: how far under the skin a
// piece that came out is put back (a grown node's radius and a millimetre)
function meshOf(rec, keep = null, depth = 4) {
  const m = rec.matrix, pos = BL.apply(m, rec.mesh.pos), tri = rec.mesh.tri;
  // a mirrored object (Z-Anatomy's right side is often its left, scaled by -1) turns its faces inside out
  const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
  const pts = []; for (let i = 0; i < pos.length; i += 3) pts.push([pos[i], pos[i + 1], pos[i + 2]]);
  const out = new Float32Array(pos.length), ps = pieces(pts.length, tri), q = place(pts, { pieces: ps });
  if (keep) for (const vs of ps) {
    const c = [0, 1, 2].map(k => vs.reduce((s, v) => s + q[v][k], 0) / vs.length), n = S.inward(keep.I, c, depth);
    if (n !== c) { keep.moved++; for (const v of vs) q[v] = q[v].map((x, k) => x + n[k] - c[k]); }
  }
  q.forEach((p, i) => out.set(p, 3 * i));
  const t = new Uint32Array(tri);
  if (det < 0) for (let i = 0; i < t.length; i += 3) { const a = t[i + 1]; t[i + 1] = t[i + 2]; t[i + 2] = a; }
  return { pos: out, tri: t };
}
// Z-Anatomy draws every lymph node as the same small ball (2.6 mm across), a marker more than a node:
// each ball (a connected piece of the mesh) is grown about its centre to `size` mm across (real nodes
// are 2 mm to 2 cm, most 5-10 mm), so that one can be seen and clicked
function grow(mesh, size) {
  const { pos, tri } = mesh;
  for (const vs of pieces(pos.length / 3, tri)) {
    const c = [0, 1, 2].map(k => vs.reduce((s, v) => s + pos[3 * v + k], 0) / vs.length);
    const ext = Math.max(...[0, 1, 2].map(k => Math.max(...vs.map(v => pos[3 * v + k])) - Math.min(...vs.map(v => pos[3 * v + k]))));
    const s = ext > 0 && ext < size ? size / ext : 1;
    for (const v of vs) for (let k = 0; k < 3; k++) pos[3 * v + k] = c[k] + (pos[3 * v + k] - c[k]) * s;
  }
  return mesh;
}

// a curve as tubes: its splines carried into our body point by point, as thick as its bevel
// (Z-Anatomy's nerves: 0.5 mm × each point's radius, scaled with the object), at least MIN_R
const MIN_R = 0.8, SEG = 6, STEP = 2.5;
function tubesOf(rec, { minR = MIN_R, keep = null } = {}) {
  const m = rec.matrix, scale = Math.cbrt(Math.abs(m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]))) || 1;
  const parts = [];
  for (const sp of rec.curve.splines) {
    if (sp.pts.length < 2) continue;
    const world = sp.pts.map(p => [0, 1, 2].map(r => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]));
    const radius = sp.radius.map(r => Math.max(minR, rec.curve.bevel * 1000 * scale * Math.abs(r)));
    const pts = place(world).map((p, i) => { if (!keep) return p; const n = S.inward(keep.I, p, radius[i] + 1); if (n !== p) keep.moved++; return n; });
    parts.push(tube(pts, radius));
  }
  return parts.length ? merge(parts) : null;
}
function tube(points, radii, { seg = SEG, step = STEP } = {}) {
  // a ring every `step` mm along the curve (Blender samples a Bezier finer than a thin tube needs),
  // the last point kept; points that repeat are dropped (a zero-length step has no direction)
  const P = [], R = [], far = (p, q, d) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > d;
  points.forEach((p, i) => {
    const last = i === points.length - 1;
    if (!P.length || far(p, P[P.length - 1], last ? 0.05 : step)) { P.push(p); R.push(radii[i]); }
    else if (last && P.length > 1) { P[P.length - 1] = p; R[R.length - 1] = radii[i]; }
  });
  const n = P.length, pos = [], tri = [];
  if (n < 2) return { pos: new Float32Array(0), tri: new Uint32Array(0) };
  // a frame carried along the curve (parallel transport), so the tube doesn't twist
  let t0 = sub(P[1], P[0]); t0 = norm(t0);
  let u = norm(Math.abs(t0[2]) < 0.9 ? cross(t0, [0, 0, 1]) : cross(t0, [1, 0, 0]));
  let prevT = t0;
  for (let i = 0; i < n; i++) {
    const t = norm(sub(P[Math.min(n - 1, i + 1)], P[Math.max(0, i - 1)]));
    const axis = cross(prevT, t), s = Math.hypot(...axis);
    if (s > 1e-6) { const k = norm(axis), c = Math.max(-1, Math.min(1, dot(prevT, t))), a = Math.acos(c); u = rotate(u, k, a); }
    u = norm(sub(u, t.map(v => v * dot(u, t))));
    const v = cross(t, u);
    for (let j = 0; j < seg; j++) {
      const w = (2 * Math.PI * j) / seg, cw = Math.cos(w) * R[i], sw = Math.sin(w) * R[i];
      pos.push(P[i][0] + u[0] * cw + v[0] * sw, P[i][1] + u[1] * cw + v[1] * sw, P[i][2] + u[2] * cw + v[2] * sw);
    }
    prevT = t;
  }
  for (let i = 0; i + 1 < n; i++) for (let j = 0; j < seg; j++) {
    const a = i * seg + j, b = i * seg + (j + 1) % seg, c = a + seg, d = b + seg;
    tri.push(a, b, c, b, d, c);
  }
  for (const [i, flip] of [[0, true], [n - 1, false]]) {   // caps
    const k = pos.length / 3; pos.push(...P[i]);
    for (let j = 0; j < seg; j++) { const a = i * seg + j, b = i * seg + (j + 1) % seg; tri.push(...(flip ? [k, b, a] : [k, a, b])); }
  }
  return { pos: new Float32Array(pos), tri: new Uint32Array(tri) };
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
function rotate(v, k, a) {   // Rodrigues
  const c = Math.cos(a), s = Math.sin(a), kv = cross(k, v), kd = dot(k, v);
  return [0, 1, 2].map(i => v[i] * c + kv[i] * s + k[i] * kd * (1 - c));
}
function merge(meshes) {
  let nv = 0, nt = 0;
  for (const m of meshes) { nv += m.pos.length; nt += m.tri.length; }
  const pos = new Float32Array(nv), tri = new Uint32Array(nt);
  let pv = 0, pt = 0;
  for (const m of meshes) { pos.set(m.pos, pv); for (let i = 0; i < m.tri.length; i++) tri[pt + i] = m.tri[i] + pv / 3; pv += m.pos.length; pt += m.tri.length; }
  return { pos, tri };
}

// ---------------------------------------------------------------- selecting: which objects make an organ
// An organ's `za` (web/js/anatomy.js): { in: regex over the object's collections (any of them),
// path: regex over its path (its parents' names and its own, joined by " / "), not: regex over the
// path that keeps an object out }. An object goes to the first organ that takes it, like a part.
function pathsOf(objs) {
  const byName = new Map(objs.map(o => [o.name, o]));
  const all = new Map(objs.map(o => [o.name, o.parent]));
  return o => { const out = [o.name]; for (let p = o.parent, g = 0; p && g < 30; p = all.get(p), g++) out.unshift(p); return out.join(' / '); };
}

// the objects `want` takes, read out of the zip (the file they come from is let go when this returns)
function read(zip, want) { return BL.objects(BL.parse(blendOf(zip)), { want }); }

// The organs' meshes from Z-Anatomy: Map(organ id -> mesh), or null when there is no source.
//   organs: ORGANS entries with `za`; from: SOURCE, a file or a folder; log
// brain: this body's own thalamus and hippocampus (one mesh), which the deep parts of the brain taken
// from Z-Anatomy (`za.brain`) are laid by: Z-Anatomy's brain is BodyParts3D's own parts, and its
// thalamus and hippocampus, placed like everything else, land 9 mm from ours; the shift between the
// two pairs carries the caudate, putamen, pallidum, amygdala and corpus callosum (#268)
async function build(organs, { from = SOURCE, log = () => {}, skin = null, brain = null } = {}) {
  const want = organs.filter(o => o.za);
  if (!want.length) return new Map();
  let zip = await getZip(from, log);
  if (!zip) return null;
  const objs = read(zip, r => want.some(o => r.collections.some(c => o.za.in.test(c))));
  zip = null;   // (the 87 MB zip and the 307 MB file are not needed past here: what is placed below is the objects' own copies)
  const pathOf = pathsOf(objs);
  const out = new Map(), count = new Map(), keep = skin ? { I: S.index(skin), moved: 0 } : null, theirs = [];
  for (const rec of objs) {
    const p = pathOf(rec);
    if (rec.type === 'mesh' && /^(Thalamus|Hippocampus)\.[lr]$/.test(rec.name)) theirs.push(meshOf(rec));
    const o = want.find(o => rec.collections.some(c => o.za.in.test(c)) && (!o.za.path || o.za.path.test(p)) && !(o.za.not && o.za.not.test(p)) && (!o.za.type || o.za.type === rec.type));
    if (!o) continue;
    let mesh = rec.type === 'mesh' ? meshOf(rec, keep) : tubesOf(rec, { keep });
    if (mesh && o.za.grow) mesh = grow(mesh, o.za.grow);
    if (!mesh || !mesh.tri.length) continue;
    (out.get(o.id) || out.set(o.id, []).get(o.id)).push(mesh);
    count.set(o.id, (count.get(o.id) || 0) + 1);
  }
  // the deep parts of the brain: by the shift that lays Z-Anatomy's thalamus and hippocampus on this body's
  const brainy = organs.filter(o => o.za?.brain && out.has(o.id));
  if (brainy.length) {
    if (!brain || theirs.length < 2) { for (const o of brainy) out.delete(o.id); log('  (no thalamus and hippocampus to lay the deep parts of the brain by: left out)'); }
    else {
      const centre = m => { const c = [0, 0, 0], P = m.pos; for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) c[k] += P[i + k] / (P.length / 3); return c; };
      const a = centre(merge(theirs)), b = centre(brain), d = b.map((v, k) => v - a[k]);
      for (const o of brainy) for (const m of out.get(o.id)) for (let i = 0; i < m.pos.length; i++) m.pos[i] += d[i % 3];
      log(`  (the deep parts of the brain moved ${Math.hypot(...d).toFixed(1)} mm, Z-Anatomy's thalamus and hippocampus onto this body's)`);
    }
  }
  const res = new Map();
  for (const [id, ms] of out) { res.set(id, merge(ms)); log(`  ${id}: ${count.get(id)} objects from Z-Anatomy`); }
  if (keep?.moved) log(`  (${keep.moved} points of them moved back under the skin)`);
  return res;
}

module.exports = { build, getZip, blendOf, displacement, prepare, place, pieces, tube, grow, T0, SOURCE, PINNED, SHA256, COMMIT, CREDIT, FILE };
