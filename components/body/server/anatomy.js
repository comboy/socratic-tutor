// The body in 3D (Notebook → Body, components/body/web/body.js): `bin/learn anatomy fetch` builds a small model
// of the organs from BodyParts3D, and `bin/learn anatomy status` says which organs a topic's lessons
// have covered. The model is not in the code repo (the source is 140 MB; what is built is ~10 MB, about
// a million triangles): it is fetched on demand into the data home's cache/ (gitignored), with its
// credit and licence.
//
// The source: BodyParts3D 4.0 (Database Center for Life Science, Japan), a whole adult male body as
// one polygon mesh per anatomical part (FMA concepts), all in one coordinate frame, so every organ
// sits where it really is (millimetres; +z up, -y front, +x the body's left). CC BY 4.0 since
// 2025-02 (https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html). Its zip of OBJ files is
// read over HTTP ranges, so only the parts the catalogue names are downloaded (~40 MB, not 140).
// What it lacks (the thyroid gland, the spinal cord, the lungs' outer surface) is drawn here from its neighbours,
// marked "approximate" (components/body/web/anatomy.js says how each was placed).
//
// Downloads are untrusted: they land in their own empty folder, every number is checked before it
// is used, sizes are capped, and nothing in them is run. What the browser gets is our own binary
// format, written here (formats below), never the downloaded files.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const H = require('../../../app/host');   // the app, as a component sees it (components/README.md)
const { simplify } = require('./simplify');
const ZA = require('./zanatomy');
const HB = require('./hubmap');
const LY = require('./lymph');
const COLON = require('./colon');
const { merge } = require('./glb');   // one mesh of several (their triangles re-indexed)

const SOURCE = process.env.LEARN_ANATOMY_SOURCE || 'https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/';
const ZIP = 'isa_BP3D_4.0_obj_99.zip';
const LISTS = ['isa_element_parts.txt', 'partof_element_parts.txt'];
const CREDIT = {
  id: 'bodyparts3d',
  name: 'BodyParts3D',
  by: 'The Database Center for Life Science (DBCLS), Japan',
  text: 'BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  url: 'https://dbarchive.biosciencedbc.jp/en/bodyparts3d/',
  changes: 'Parts merged into organs, simplified to fewer triangles and quantised; the thyroid gland, the spinal cord and the outer surface of the lungs, which BodyParts3D lacks, drawn from their neighbours (marked approximate).',
};
// what this app drew itself where no source has the part (the thyroid, the spinal cord, the lymphatic ducts), from textbook
// measurements around the model's own neighbours: part of the app, under its licence
const HERE = {
  id: 'here',
  name: 'Drawn here',
  by: 'this app, from textbook measurements (Gray’s Anatomy)',
  text: 'drawn by this app from textbook measurements around the model’s own organs',
  license: 'MIT',
  licenseUrl: 'https://opensource.org/license/mit',
  url: '',
  changes: 'Approximate: where each one lies is right, its shape is simplified (the organ’s card says how it was drawn).',
};
const MAX_FILE = 30e6, MAX_VERTS = 2e6;   // one OBJ inside the zip; anything bigger is not what we asked for
// all the OBJs read, uncompressed (they are held in memory until parsed): BodyParts3D 4.0's 1,463 parts
// come to 218 MB (2026-12-11; the biggest 14.5 MB), so a source that inflates to more is not it
const MAX_TOTAL = 1e9;

// how many triangles an organ keeps: its `budget` in components/body/web/anatomy.js (the organs' shares, as they
// were set for a 200,000-triangle body) times this. 6 makes about a million triangles, ~10 MB (7.5 MB
// as sent, gzipped); the learner asked for more detail (#258, 2026-12-11), and a GPU draws that
// easily. An organ whose source has fewer keeps all of its own.
const DETAIL = 6;
const budgetOf = o => Math.round((o.budget || 2000) * DETAIL);

const cacheDir = () => H.cacheDir('anatomy');
const UA = 'learn-tutor/1.0 (local learning app; anatomy model download)';

// ---------------------------------------------------------------- reading the source: HTTP ranges or a local folder
// A source is a base URL (or a folder, for the tests and for a copy downloaded by hand) holding the
// zip and the parts lists.
function isLocal(base) { return !/^https?:\/\//i.test(base); }
async function getText(base, name) {
  if (isLocal(base)) return fs.readFileSync(path.join(base, name), 'utf8');
  const r = await fetch(new URL(name, base), { headers: { 'user-agent': UA } });
  if (!r.ok) throw new Error(`${r.status} ${r.statusText} for ${name}`);
  const t = await r.text();
  if (t.length > 20e6) throw new Error(`${name} is larger than any parts list should be`);
  return t;
}
// -> { size, read(start, end) -> Buffer (end exclusive) }
async function opener(base, name) {
  if (isLocal(base)) {
    const file = path.join(base, name), fd = fs.openSync(file, 'r'), size = fs.fstatSync(fd).size;
    return { size, read: async (a, b) => { const buf = Buffer.alloc(b - a); fs.readSync(fd, buf, 0, b - a, a); return buf; }, close: () => fs.closeSync(fd) };
  }
  const url = new URL(name, base).href;
  const get = async (a, b) => {
    for (let tries = 0; ; tries++) {
      try {
        const r = await fetch(url, { headers: { 'user-agent': UA, range: `bytes=${a}-${b - 1}` } });
        if (r.status !== 206) throw new Error(`the server did not send a part of ${name} (HTTP ${r.status}); download it by hand and use --from <folder>`);
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length !== b - a) throw new Error(`short read of ${name}: ${buf.length} of ${b - a} bytes`);
        return buf;
      } catch (e) { if (tries >= 2 || /did not send/.test(e.message)) throw e; await new Promise(r => setTimeout(r, 1500 * (tries + 1))); }
    }
  };
  const head = await fetch(url, { method: 'HEAD', headers: { 'user-agent': UA } });
  const size = Number(head.headers.get('content-length'));
  if (!head.ok || !(size > 0)) throw new Error(`no ${name} at ${base} (HTTP ${head.status})`);
  return { size, read: get, close() {} };
}

// The zip's directory: name -> { at (local header offset), csize, size, method }. Plain zip (no
// zip64: the archive is 140 MB with 2,300 entries), checked as it is read.
async function zipIndex(src, shape = /^FJ\d+M?\.obj$/) {
  const tailLen = Math.min(src.size, 65557);
  const tail = await src.read(src.size - tailLen, src.size);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('not a zip file (no end of central directory)');
  const n = tail.readUInt16LE(e + 10), cdSize = tail.readUInt32LE(e + 12), cdAt = tail.readUInt32LE(e + 16);
  if (cdAt + cdSize > src.size || cdSize > 50e6) throw new Error('zip directory out of bounds');
  const cd = await src.read(cdAt, cdAt + cdSize);
  const out = new Map();
  for (let p = 0, k = 0; k < n; k++) {
    if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory entry');
    const method = cd.readUInt16LE(p + 10), csize = cd.readUInt32LE(p + 20), size = cd.readUInt32LE(p + 24);
    const nl = cd.readUInt16LE(p + 28), xl = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32), at = cd.readUInt32LE(p + 42);
    const name = cd.toString('utf8', p + 46, p + 46 + nl);
    p += 46 + nl + xl + cl;
    const base = name.split('/').pop();
    if (!shape.test(base)) continue;   // only the part files, by their exact name shape
    if (at + csize > src.size || size > MAX_FILE) continue;
    out.set(base.replace(/\.obj$/, ''), { at, csize, size, method });
  }
  return out;
}
// The entries' bytes, uncompressed: neighbours in the archive are fetched in one request.
async function zipRead(src, entries, onProgress, { max = MAX_TOTAL } = {}) {
  const list = [...entries].sort((a, b) => a[1].at - b[1].at), out = new Map();
  let done = 0, total = 0;
  for (let i = 0; i < list.length;) {
    let j = i, end = list[i][1].at + list[i][1].csize + 30 + 600;
    while (j + 1 < list.length && list[j + 1][1].at - end < 200e3 && end - list[i][1].at < 8e6) { j++; end = list[j][1].at + list[j][1].csize + 30 + 600; }
    const a = list[i][1].at, buf = await src.read(a, Math.min(end, src.size));
    for (let k = i; k <= j; k++) {
      const [id, e] = list[k], o = e.at - a;
      if (buf.readUInt32LE(o) !== 0x04034b50) throw new Error(`bad zip entry for ${id}`);
      const start = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28);
      const raw = buf.subarray(start, start + e.csize);
      if (raw.length !== e.csize) throw new Error(`zip entry ${id} cut short`);
      const data = e.method === 0 ? raw : e.method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_FILE }) : null;
      if (!data) throw new Error(`zip entry ${id}: unknown compression ${e.method}`);
      if ((total += data.length) > max) throw new Error(`the part files come to more than ${Math.round(max / 1e6)} MB uncompressed: not the BodyParts3D this was made for`);
      out.set(id, data);
      done++;
    }
    onProgress?.(done, list.length);
    i = j + 1;
  }
  return out;
}

// ---------------------------------------------------------------- meshes
// An OBJ's vertices and triangles (polygons fanned), every number checked: -> { pos: Float32Array, tri: Uint32Array, name }
function parseObj(text) {
  const pos = [], tri = [];
  let name = '';
  const lines = text.split('\n');
  for (const l of lines) {
    if (l.charCodeAt(0) === 118 && l.charCodeAt(1) === 32) {   // 'v '
      const p = l.trim().split(/\s+/);
      const x = +p[1], y = +p[2], z = +p[3];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || Math.abs(x) > 5000 || Math.abs(y) > 5000 || Math.abs(z) > 5000) throw new Error('bad vertex');
      pos.push(x, y, z);
      if (pos.length > MAX_VERTS * 3) throw new Error('too many vertices');
    } else if (l.charCodeAt(0) === 102 && l.charCodeAt(1) === 32) {   // 'f '
      const p = l.trim().split(/\s+/).slice(1).map(s => parseInt(s, 10));
      const n = pos.length / 3;
      const ix = p.map(v => (v < 0 ? n + v : v - 1));
      if (ix.length < 3 || ix.some(v => !Number.isInteger(v) || v < 0 || v >= n)) throw new Error('bad face');
      for (let k = 1; k + 1 < ix.length; k++) tri.push(ix[0], ix[k], ix[k + 1]);
    } else if (!name && l.startsWith('# English name')) name = l.slice(l.indexOf(':') + 1).trim().slice(0, 200);
  }
  return { pos: new Float32Array(pos), tri: new Uint32Array(tri), name };
}
function bbox(pos) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], pos[i + k]); b[k + 3] = Math.max(b[k + 3], pos[i + k]); }
  return b;
}

// ---------------------------------------------------------------- the model file
// body.bin: per organ, its vertices as Int16 triples (quantised over the whole body's box: x =
// box[0] + (q + 32767) / 65534 * (box[3] - box[0]), …) then its triangles as Uint16 (Uint32 when it
// has more than 65535 vertices), each section starting on a 4-byte boundary. body.json: the box,
// and per organ { id, name, system, approx?, v: [offset, count], t: [offset, count, bytes], box };
// credit (BodyParts3D's) and credits (every source used: BodyParts3D, and Z-Anatomy when its organs are in).
function writeModel(dir, organs, info, name = 'body') {
  const all = organs.filter(o => o.mesh.tri.length);
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const o of all) { o.box = bbox(o.mesh.pos); for (let k = 0; k < 3; k++) { box[k] = Math.min(box[k], o.box[k]); box[k + 3] = Math.max(box[k + 3], o.box[k + 3]); } }
  const parts = [], meta = [];
  let off = 0;
  const pad = () => { if (off % 4) { parts.push(Buffer.alloc(4 - off % 4)); off += 4 - off % 4; } };
  for (const o of all) {
    const { pos, tri } = o.mesh, nv = pos.length / 3;
    const q = new Int16Array(pos.length);
    for (let i = 0; i < pos.length; i++) { const k = i % 3, span = box[k + 3] - box[k] || 1; q[i] = Math.round(((pos[i] - box[k]) / span) * 65534 - 32767); }
    const vAt = off; parts.push(Buffer.from(q.buffer)); off += q.byteLength; pad();
    const wide = nv > 65535, idx = wide ? new Uint32Array(tri) : new Uint16Array(tri);
    const tAt = off; parts.push(Buffer.from(idx.buffer)); off += idx.byteLength; pad();
    meta.push({ id: o.id, name: o.name, system: o.system, ...(o.approx ? { approx: o.approx } : {}), ...(o.src ? { src: o.src } : {}), v: [vAt, nv], t: [tAt, tri.length, wide ? 4 : 2], box: o.box.map(x => Math.round(x * 10) / 10) });
  }
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${name}-${process.pid}`);
  const bin = Buffer.concat(parts);
  fs.writeFileSync(tmp + '.bin', bin);
  fs.writeFileSync(tmp + '.bin.gz', zlib.gzipSync(bin, { level: 9 }));   // (what the server sends a browser that takes gzip)
  fs.writeFileSync(tmp + '.json', JSON.stringify({ format: 1, ...info, credit: info.credit || CREDIT, box, bytes: off, organs: meta }, null, 1));
  fs.renameSync(tmp + '.bin', path.join(dir, name + '.bin'));
  fs.renameSync(tmp + '.bin.gz', path.join(dir, name + '.bin.gz'));
  fs.renameSync(tmp + '.json', path.join(dir, name + '.json'));
  return { bytes: off, organs: meta.length, triangles: meta.reduce((s, o) => s + o.t[1] / 3, 0) };
}

// ---------------------------------------------------------------- what BodyParts3D lacks
// A closed ellipsoid as rings: (cx, cy, cz) its centre, (rx, ry, rz) its half-axes; shape(t) scales a
// ring's radius at height t (0 bottom, 1 top: an ellipsoid's by default), move(p, t) may displace each vertex.
function ellipsoid([cx, cy, cz], [rx, ry, rz], { rings = 18, seg = 28, profile = t => Math.sin(Math.PI * t), move = null } = {}) {
  const pos = [], tri = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings, z = cz - rz * Math.cos(Math.PI * t), r = profile(t);
    for (let j = 0; j < seg; j++) {
      const a = (2 * Math.PI * j) / seg, p = [cx + rx * r * Math.cos(a), cy + ry * r * Math.sin(a), z];
      pos.push(...(move ? move(p, t) : p));
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) {
    const a = i * seg + j, b = i * seg + (j + 1) % seg, c = a + seg, d = b + seg;
    tri.push(a, c, b, b, c, d);
  }
  return { pos: new Float32Array(pos), tri: new Uint32Array(tri) };
}
// The thyroid gland, which BodyParts3D does not have, drawn around its trachea and larynx from
// textbook measurements (Gray's Anatomy; Standring 2008): two lobes about 5 cm long, 2-3 cm wide and
// 2 cm deep, pear-shaped (broad below), lying against the sides of the trachea and larynx from the
// oblique line of the thyroid cartilage down to the 5th-6th tracheal ring, and the isthmus across the
// front of the 2nd-4th rings. The landmarks, measured on BodyParts3D 4.0 (mm): the trachea's cross
// section below the cricoid (x -11..10, y -107..-91), the cricoid cartilage (z 1387-1405), the
// thyroid cartilage (z 1391-1431, its laminae widening to x ±17 at z 1410), the inferior thyroid
// arteries reaching (±29, -103, 1383), where they enter the lobes from behind, and the common carotid
// arteries, behind the lobes. Tracheal rings ~6 mm
// apart from the cricoid down.
function airway(z) {   // the half-width of trachea, cricoid and thyroid cartilage at height z, and the centre
  const rx = z < 1398 ? 11 : 11 + Math.min(1, (z - 1398) / 14) * 6.5;
  return { cx: -0.5, cy: z < 1398 ? -99 : -99 - Math.min(1, (z - 1398) / 14) * 4, rx, ry: z < 1398 ? 8.5 : 8.5 + Math.min(1, (z - 1398) / 14) * 4 };
}
function outsideAirway([x, y, z]) {   // a point inside the airway's ellipse is moved out to its wall (+1 mm)
  const a = airway(z), dx = (x - a.cx) / (a.rx + 1), dy = (y - a.cy) / (a.ry + 1), d = Math.hypot(dx, dy);
  return d >= 1 || d === 0 ? [x, y, z] : [a.cx + dx / d * (a.rx + 1), a.cy + dy / d * (a.ry + 1), z];
}
function makeThyroid() {
  const z0 = 1356, z1 = 1409, rz = (z1 - z0) / 2, parts = [];
  for (const s of [-1, 1]) {
    // pear: the widest part a third of the way up, the upper pole narrow
    const pear = t => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.65)), 0.9) * (t > 0.55 ? 1 - (t - 0.55) * 0.7 : 1);
    // in front of the common carotid arteries (here at x ±17-19, y -112..-104, below z 1375), which
    // pass behind the lobes as in Gray's figure 1174; the medial side against the airway
    parts.push(ellipsoid([0, 0, z0 + rz], [11, 8.5, rz], {
      profile: pear,
      move: ([x, y, z]) => { const a = airway(z); return outsideAirway([s * (a.rx + 8) + x, -107 + y, z]); },
    }));
  }
  // the isthmus: a band over rings 2-4, bent around the front of the trachea
  parts.push(ellipsoid([0, 0, 1371.5], [17, 3.5, 7.5], { rings: 10, seg: 32, move: ([x, y, z]) => outsideAirway([-0.5 + x, -110.5 + y + (x * x) / 26, z]) }));
  return merge(parts);
}
// The parathyroid glands, which no source has either (Z-Anatomy has markers of 8 triangles on its own
// thyroid, which sits 1-2 cm higher on the airway than the textbook's and ours, #264): four, drawn on
// the back of this thyroid's lobes from textbook measurements (Gray's; Standring 2008): each about 6 mm
// long, 3-4 mm wide and 1-2 mm thick (drawn 6 x 4 x 3, to be seen), on the back of the lobe's inner
// half; the upper pair at the level of the cricoid cartilage's lower border (here z 1387), the lower pair
// near the lobes' lower poles, below where the inferior thyroid arteries come in (z 1383). Z-Anatomy
// puts its markers at the same heights on its thyroid, as fractions of it (0.72 and 0.18 of the way up).
const PARATHYROID_Z = { upper: 1389, lower: 1366 };
function makeParathyroids(thyroid) {
  const P = thyroid.pos, parts = [];
  for (const s of [-1, 1]) for (const zg of [PARATHYROID_Z.upper, PARATHYROID_Z.lower]) {
    const near = [];
    for (let i = 0; i < P.length; i += 3) if (s * P[i] > 4 && Math.abs(P[i + 2] - zg) < 2.5) near.push([P[i], P[i + 1], P[i + 2]]);
    if (near.length < 8) return null;
    // the back of the lobe's inner half: the rearmost of its points nearer the middle than the lobe's own middle
    const ax = near.map(p => Math.abs(p[0])), mid = (Math.min(...ax) + Math.max(...ax)) / 2;
    const inner = near.filter(p => Math.abs(p[0]) <= mid), back = Math.max(...inner.map(p => p[1]));
    const rear = inner.filter(p => p[1] > back - 1.5), x = rear.reduce((t, p) => t + p[0], 0) / rear.length;
    parts.push(ellipsoid([x, back + 0.8, zg], [2, 1.5, 3], { rings: 8, seg: 12 }));   // (pressed half into the lobe's back)
  }
  return merge(parts);
}
// The spinal cord, which BodyParts3D does not have either, as a tube down the middle of its own
// vertebral canal: from the lower end of its medulla oblongata to the disc between the first and
// second lumbar vertebrae, where the cord ends in adults (Gray's). Each vertebra's canal is found
// on its midline: the widest gap between the back of the body and the arch. The cord's width (left
// to right) follows the textbook figures: 13 mm at the cervical enlargement (C4-T1), 10 mm in the
// thorax, 11 mm at the lumbar enlargement (T11-T12), narrowing to the conus; front to back about 3/4
// of that.
const LEVEL = ['atlas', 'axis', 'third cervical', 'fourth cervical', 'fifth cervical', 'sixth cervical', 'seventh cervical',
  ...['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'].map(n => n + ' thoracic'),
  'first lumbar', 'second lumbar'];
const levelOf = name => LEVEL.findIndex(l => new RegExp(`^${l}( vertebra)?$`, 'i').test(name.trim()));
function canalCentre(m) {
  // a line front to back through the midline, at several heights: where it crosses the surface, it
  // goes in and out of bone; the canal is a stretch outside bone with bone on both sides (the body in
  // front, the arch behind), 6 to 30 mm long
  const b = bbox(m.pos), xc = (b[0] + b[3]) / 2, P = m.pos, T = m.tri;
  let best = null;
  for (let k = 2; k <= 8; k++) {
    const z = b[2] + (b[5] - b[2]) * k / 10, ys = [];
    for (let i = 0; i < T.length; i += 3) {
      const a = 3 * T[i], c = 3 * T[i + 1], d = 3 * T[i + 2];
      const ax = P[a] - xc, az = P[a + 2] - z, bx = P[c] - xc, bz = P[c + 2] - z, cx = P[d] - xc, cz = P[d + 2] - z;
      if ((ax > 0 && bx > 0 && cx > 0) || (ax < 0 && bx < 0 && cx < 0) || (az > 0 && bz > 0 && cz > 0) || (az < 0 && bz < 0 && cz < 0)) continue;
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (!den) continue;
      const l1 = ((bz - cz) * (0 - cx) + (cx - bx) * (0 - cz)) / den, l2 = ((cz - az) * (0 - cx) + (ax - cx) * (0 - cz)) / den, l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      ys.push(l1 * P[a + 1] + l2 * P[c + 1] + l3 * P[d + 1]);
    }
    ys.sort((p, q) => p - q);
    if (ys.length < 4 || ys.length % 2) continue;
    for (let i = 1; i + 2 < ys.length; i += 2) {   // (ys[i], ys[i+1]) is outside bone, bone before and after
      const gap = ys[i + 1] - ys[i];
      if (gap >= 6 && gap <= 30 && (!best || gap > best.gap)) best = { p: [xc, (ys[i] + ys[i + 1]) / 2, z], gap };
    }
  }
  return best;
}
function tube(points, radii, seg = 14) {
  const pos = [], tri = [], n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)], c = points[Math.min(n - 1, i + 1)];
    let t = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; const tl = Math.hypot(...t) || 1; t = t.map(v => v / tl);
    let sx = [1 - t[0] * t[0], -t[0] * t[1], -t[0] * t[2]]; const sl = Math.hypot(...sx) || 1; sx = sx.map(v => v / sl);
    const up = [t[1] * sx[2] - t[2] * sx[1], t[2] * sx[0] - t[0] * sx[2], t[0] * sx[1] - t[1] * sx[0]];
    const [rx, ry] = radii[i];
    for (let j = 0; j < seg; j++) {
      const w = (2 * Math.PI * j) / seg, u = Math.cos(w) * rx, v = Math.sin(w) * ry;
      pos.push(points[i][0] + sx[0] * u + up[0] * v, points[i][1] + sx[1] * u + up[1] * v, points[i][2] + sx[2] * u + up[2] * v);
    }
  }
  for (let i = 0; i + 1 < n; i++) for (let j = 0; j < seg; j++) {
    const a = i * seg + j, b = i * seg + (j + 1) % seg, c = a + seg, d = b + seg;
    tri.push(a, b, c, b, d, c);
  }
  for (const [i, flip] of [[0, true], [n - 1, false]]) {   // caps
    const k = pos.length / 3; pos.push(...points[i]);
    for (let j = 0; j < seg; j++) { const a = i * seg + j, b = i * seg + (j + 1) % seg; tri.push(...(flip ? [k, b, a] : [k, a, b])); }
  }
  return { pos: new Float32Array(pos), tri: new Uint32Array(tri) };
}
function makeSpinalCord(vertebrae, medulla) {
  const at = vertebrae.map(v => ({ level: levelOf(v.name), c: canalCentre(v) })).filter(v => v.level >= 2 && v.c).sort((a, b) => a.level - b.level);
  if (at.length < 10 || !medulla) return null;
  // the top: the medulla's lower end (its lowest 6 mm, averaged)
  const mb = bbox(medulla.pos); let sx = 0, sy = 0, n = 0;
  for (let i = 0; i < medulla.pos.length; i += 3) if (medulla.pos[i + 2] < mb[2] + 6) { sx += medulla.pos[i]; sy += medulla.pos[i + 1]; n++; }
  const pts = [[sx / n, sy / n, mb[2] + 3], ...at.map(v => v.c.p)];
  const width = lv => (lv >= 5 && lv <= 7 ? 13 : lv >= 17 && lv <= 18 ? 11 : lv >= 19 ? 7 : lv < 5 ? 11.5 : 10);
  const rad = [[5.8, 4.4], ...at.map(v => { const w = width(v.level) / 2; return [w, Math.min(w * 0.75, v.c.gap / 2 - 1)]; })];
  // end at the L1-L2 disc: the last point (L2's canal) pulled up halfway to L1, narrowed to the conus tip
  const L = pts.length - 1;
  if (at[at.length - 1].level === LEVEL.length - 1) { pts[L] = pts[L].map((v, k) => (v + pts[L - 1][k]) / 2); rad[L] = [1.2, 1]; }
  // smooth the centre line (canal centres are found to a millimetre or two) and sample it finer
  const sm = pts.map((p, i) => i === 0 || i === L ? p : p.map((v, k) => (pts[i - 1][k] + 2 * v + pts[i + 1][k]) / 4));
  const P = [], R = [];
  for (let i = 0; i < L; i++) for (let s = 0; s < 3; s++) { const f = s / 3; P.push(sm[i].map((v, k) => v + (sm[i + 1][k] - v) * f)); R.push(rad[i].map((v, k) => v + (rad[i + 1][k] - v) * f)); }
  P.push(sm[L]); R.push(rad[L]);
  return tube(P, R);
}
// The parts the thoracic duct and the right lymphatic duct are drawn among (server/lymph.js), by their
// English names in BodyParts3D; each kept as its own mesh (overlapping parts, merged, would confuse
// what is inside them)
const DUCT_PARTS = /^((ascending|descending|descending thoracic|abdominal) aorta|arch of aorta|azygos vein|(accessory )?hemiazygos vein|esophagus|(inferior|superior) vena cava|trachea|diaphragm|(left|right) (common carotid artery|subclavian artery|internal jugular vein|subclavian vein|brachiocephalic vein)|brachiocephalic artery)$/i;
const DUCT_LEVELS = { 'seventh cervical': 'C7', 'first lumbar': 'L1', 'second lumbar': 'L2' };
['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'].forEach((w, i) => { DUCT_LEVELS[w + ' thoracic'] = 'T' + (i + 1); });
function ductLandmarks(keep) {
  const P = keep.parts, get = (...names) => names.flatMap(n => P.get(n) || []);
  const V = new Map();
  for (const m of keep.vertebrae) { const k = DUCT_LEVELS[m.name.trim().toLowerCase().replace(/ vertebra$/, '')]; if (k) V.set(k, m); }
  const one = n => { const l = get(n); return l.length ? merge(l) : null; };
  return {
    vertebrae: V, spine: keep.spine,
    aorta: get('ascending aorta', 'arch of aorta', 'descending aorta', 'descending thoracic aorta', 'abdominal aorta'),
    azygos: get('azygos vein'), esophagus: get('esophagus'),
    others: get('hemiazygos vein', 'accessory hemiazygos vein', 'inferior vena cava', 'superior vena cava', 'trachea', 'diaphragm',
      'left common carotid artery', 'right common carotid artery', 'left subclavian artery', 'right subclavian artery', 'brachiocephalic artery'),
    veins: get('left internal jugular vein', 'left subclavian vein', 'left brachiocephalic vein', 'right internal jugular vein', 'right subclavian vein', 'right brachiocephalic vein'),
    angleL: LY.venousAngle(one('left internal jugular vein'), one('left subclavian vein')),
    angleR: LY.venousAngle(one('right internal jugular vein'), one('right subclavian vein')),
  };
}
function transformed(m, T) {
  const p = m.pos;
  for (let i = 0; i < p.length; i += 3) { const q = [p[i], p[i + 1], p[i + 2]]; for (let k = 0; k < 3; k++) p[i + k] = T[k][0] * q[0] + T[k][1] * q[1] + T[k][2] * q[2] + T[k][3]; }
  return m;
}

// ---------------------------------------------------------------- the build
// The parts lists say which FMA concepts each part file belongs to; each organ takes the parts whose
// concepts match it (components/body/web/anatomy.js ORGANS), the first organ first.
function assign(lists, ORGANS) {
  const concepts = new Map();
  for (const text of lists) for (const line of text.split('\n').slice(1)) {
    const [, name, fj] = line.split('\t').map(x => (x || '').trim());
    if (!fj || !/^FJ\d+M?$/.test(fj) || !name || name.length > 300) continue;
    if (!concepts.has(fj)) concepts.set(fj, new Set());
    concepts.get(fj).add(name.toLowerCase());
  }
  const by = new Map(ORGANS.map(o => [o.id, []]));
  for (const [fj, set] of concepts) {
    const cs = [...set];
    const o = ORGANS.find(o => o.parts && cs.some(c => o.parts.test(c)) && !(o.not && cs.some(c => o.not.test(c))));
    if (o) by.get(o.id).push(fj);
  }
  return by;
}
// `bodies`: which to write, 'male' (BodyParts3D, with Z-Anatomy for what it lacks: body.json/.bin)
// and 'female' (HuBMAP, with what it lacks fitted from the male: female.json/.bin). The female needs
// the male's parts, so BodyParts3D is read either way; Z-Anatomy only for the male.
async function build({ from = SOURCE, log = () => {}, force = false, bodies = ['male', 'female'] } = {}) {
  const C = require('../web/anatomy.js'), F = require('./fit');
  const t0 = Date.now();
  log(`reading the parts lists from ${from}`);
  const lists = await Promise.all(LISTS.map(n => getText(from, n)));
  const by = assign(lists, C.ORGANS);
  // (and the parts only measured, for fitting the female body to: his eyes)
  const extra = assign(lists, [{ id: 'extra', parts: F.MALE_EXTRA }]).get('extra');
  const wanted = new Set([...by.values(), ...(bodies.includes('female') ? [extra] : [])].flat());
  const src = await opener(from, ZIP);
  let index;
  try { index = await zipIndex(src); } catch (e) { src.close(); throw e; }
  const entries = new Map([...wanted].filter(id => index.has(id)).map(id => [id, index.get(id)]));
  const mb = [...entries.values()].reduce((s, e) => s + e.csize, 0) / 1e6;
  log(`${entries.size} part files to download (${mb.toFixed(0)} MB of the ${(src.size / 1e6).toFixed(0)} MB archive)`);
  let last = 0;
  const data = await zipRead(src, entries, (d, n) => { if (Date.now() - last > 3000 || d === n) { last = Date.now(); log(`  ${d} of ${n}`); } }).finally(() => src.close());
  const organs = [], keep = { vertebrae: [], spine: [], medulla: null, skin: null, parts: new Map(), caecum: null, sigmoid: null };
  // what the female body is fitted by and made of (fit.js): his parts by name, his ribs without the breastbone
  const him = { parts: new Map(), organs: new Map(), ribs: [] };
  const KEYS = [...F.BONES, ...F.LIMBS].map(b => [b[0], b[1]]);
  const measure = m => { for (const [k, re] of KEYS) if (re.test(m.name)) him.parts.set(k, him.parts.has(k) ? merge([him.parts.get(k), m]) : m); };
  for (const id of extra) if (data.has(id)) { measure(parseObj(data.get(id).toString('utf8'))); data.delete(id); }
  for (const o of C.ORGANS) {
    let mesh = null;
    if (o.parts) {
      const ms = by.get(o.id).filter(id => data.has(id)).map(id => { const m = parseObj(data.get(id).toString('utf8')); data.delete(id); return m; });
      if (!ms.length) { if (!o.hra || o.sex === 'male') log(`  (no parts for ${o.id})`); continue; }
      // (what the spinal cord is drawn from, below)
      if (o.id === 'spine') { keep.vertebrae = ms.filter(m => levelOf(m.name) >= 0); keep.spine = ms.filter(m => /vertebra|disk|disc/i.test(m.name)); }
      // (and what the lymphatic ducts are drawn among, by name: server/lymph.js)
      for (const m of ms) if (DUCT_PARTS.test(m.name)) (keep.parts.get(m.name.toLowerCase()) || keep.parts.set(m.name.toLowerCase(), []).get(m.name.toLowerCase())).push(m);
      if (o.id === 'brainstem') { const md = ms.filter(m => /^medulla oblongata$/i.test(m.name)); if (md.length) keep.medulla = merge(md); }
      for (const m of ms) measure(m);
      if (o.id === 'rib-cage') him.ribs = ms.filter(m => !/sternum|manubrium|xiphoid/i.test(m.name));
      // the caecum and the sigmoid colon cut off the ends of the colon's parts (server/colon.js), drawn as their own organs below
      let rest = ms;
      if (o.id === 'large-intestine') {
        const c = COLON.split(ms);
        keep.caecum = c.caecum; keep.sigmoid = c.sigmoid; rest = c.rest;
        log(`  (the caecum cut below ${c.valve === null ? '— (not found)' : `z ${c.valve.toFixed(0)}, the ileocaecal opening`}; the sigmoid colon below ${c.turn === null ? '— (not found)' : `z ${c.turn.toFixed(0)}, where the colon turns in`})`);
      }
      mesh = merge(rest);
      if (o.id === 'skin') keep.skin = mesh;   // (what Z-Anatomy's parts are kept inside, below)
    } else if (o.v3) {
      const v = C.LUNG_FROM_V3, base = isLocal(from) ? from : new URL(`../${v.release}/`, from).href;
      const s3 = await opener(base, v.zip);
      try {
        const idx = await zipIndex(s3, /^FMA\d+\.obj$/), ids = v[o.v3];
        const got = await zipRead(s3, new Map(ids.filter(id => idx.has(id)).map(id => [id, idx.get(id)])));
        if (got.size !== ids.length) throw new Error(`release 3.0 lacks a lobe of the ${o.v3} lung`);
        mesh = transformed(merge(ids.map(id => parseObj(got.get(id).toString('utf8')))), v.transform);
      } finally { s3.close(); }
    } else if (o.za) continue;   // (below)
    else if (o.make === 'thyroid') mesh = makeThyroid();
    else if (o.make === 'parathyroids') mesh = makeParathyroids(makeThyroid());
    else if (o.make === 'spinal-cord' || o.make === 'lymph-ducts' || o.make === 'colon') { o.later = true; continue; }
    if (!mesh) continue;
    const before = mesh.tri.length / 3;
    mesh = simplify(mesh, budgetOf(o));
    organs.push({ id: o.id, name: o.name, system: o.system, approx: o.approx, src: [o.make ? 'here' : 'bodyparts3d'], mesh });
    log(`  ${o.id}: ${before} → ${mesh.tri.length / 3} triangles`);
  }
  // made from parts of organs that come after it in the list
  for (const o of C.ORGANS.filter(o => o.later)) {
    let mesh = null, src = ['here'];
    if (o.make === 'spinal-cord') mesh = makeSpinalCord(keep.vertebrae, keep.medulla);
    else if (o.make === 'colon') { const ms = keep[o.id === 'caecum' ? 'caecum' : 'sigmoid']; mesh = ms ? merge(ms) : null; src = ['bodyparts3d']; }
    else if (o.make === 'lymph-ducts') {
      him.ducts = ductLandmarks(keep);
      const d = him.ducts && LY.makeLymphDucts(him.ducts);
      if (d) { mesh = d.mesh; log(`  (${d.report})`); }
    }
    if (!mesh) { log(`  (could not draw ${o.id})`); continue; }
    organs.push({ id: o.id, name: o.name, system: o.system, approx: o.approx, src, mesh: simplify(mesh, budgetOf(o)) });
    log(`  ${o.id}: ${mesh.tri.length / 3} triangles (${src[0] === 'here' ? 'drawn here' : 'cut from BodyParts3D\'s parts'})`);
  }
  for (const o of organs) him.organs.set(o.id, o.mesh);
  const out = {};
  if (bodies.includes('male')) {
    // what BodyParts3D lacks (lymph nodes, nerves), from Z-Anatomy, kept inside this body's skin:
    // components/body/server/zanatomy.js. A local source folder holds its zip next to BodyParts3D's, or not
    // (then they are left out).
    const brainRef = ['thalamus', 'hippocampus'].map(id => him.organs.get(id)).filter(Boolean);
    const za = await zanatomy(C.ORGANS, from, log, keep.skin, brainRef.length === 2 ? merge(brainRef) : null);
    for (const o of C.ORGANS.filter(o => o.za && za?.has(o.id))) {
      const mesh = za.get(o.id), before = mesh.tri.length / 3;
      organs.push({ id: o.id, name: o.name, system: o.system, approx: o.approx, src: ['z-anatomy'], mesh: simplify(mesh, budgetOf(o)) });
      log(`  ${o.id}: ${before} → ${organs[organs.length - 1].mesh.tri.length / 3} triangles (Z-Anatomy)`);
    }
    const zaUsed = organs.some(o => C.ORGANS.find(x => x.id === o.id)?.za);
    const here = organs.some(o => o.src.includes('here'));
    out.male = save('body', organs, { built: new Date().toISOString(), body: 'male', source: { zip: new URL(ZIP, isLocal(from) ? 'file:///' : from).href.replace(/^file:\/\/\//, ''), release: '4.0', lungs: '3.0', ...(zaUsed ? { zanatomy: ZA.COMMIT } : {}) },
      credits: [CREDIT, ...(zaUsed ? [ZA.CREDIT] : []), ...(here ? [HERE] : [])] }, { force, log });
  }
  if (bodies.includes('female')) {
    try { out.female = await female({ from, log, force, him }); } catch (e) {
      if (!bodies.includes('male')) throw e;
      log(`  (the female body could not be built, the male one is written: ${e.message})`);
    }
  }
  log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  return out.male || out.female;
}
// the organs in the catalogue's order, written as `name` (body, female) unless that would replace a
// richer model: a source that changed under its address (LATEST/: new lists, new names) gives fewer
// organs, not an error, and the model already here is not replaced by a poorer one without being asked
function save(name, organs, info, { force, log }) {
  const C = require('../web/anatomy.js'), order = new Map(C.ORGANS.map((o, i) => [o.id, i]));
  organs.sort((a, b) => order.get(a.id) - order.get(b.id));
  const prev = model(name);
  if (prev && !force && organs.length < (prev.organs?.length || 0)) {
    const lost = prev.organs.map(o => o.id).filter(id => !organs.some(o => o.id === id));
    throw new Error(`this build has ${organs.length} organs, the model in ${cacheDir()} has ${prev.organs.length} (missing now: ${lost.join(', ')}): kept that one. The source may have changed; --force writes the new one`);
  }
  const r = writeModel(cacheDir(), organs, info, name);
  log(`wrote ${r.organs} organs, ${r.triangles} triangles, ${(r.bytes / 1e6).toFixed(2)} MB to ${path.join(cacheDir(), name + '.json')}`);
  return r;
}
// The female body (components/body/server/hubmap.js), and what it lacks carried over from the male
// (fit.js). A local source folder holds HuBMAP's file next to BodyParts3D's, or not (then no female body).
async function female({ from, log, force, him }) {
  const C = require('../web/anatomy.js'), F = require('./fit');
  const her = await HB.build(C.ORGANS, { from: isLocal(from) ? from : HB.SOURCE, opener, log, marks: F.FEMALE_MARKS });
  if (!her) { log('  (no HuBMAP file in the source folder: no female body)'); return null; }
  const make = new Map(Object.keys(F.FITTED).map(id => [id, id === 'rib-cage' ? (him.ribs.length ? merge(him.ribs) : null) : him.organs.get(id)]));
  log('fitting what her body lacks from the male one');
  let fitted = new Map(), warp = null;
  try { ({ organs: fitted, warp } = F.fit(him, her, make, { log })); } catch (e) { log(`  (the male body's parts could not be fitted to hers, left out: ${e.message})`); }
  // the lymphatic ducts, drawn in her body as in his (server/lymph.js): along her own spine and aorta,
  // by the oesophagus fitted to her, to the veins of the neck (his, carried by the warp: her source has none)
  const ducts = warp && him.ducts ? herDucts(her, fitted, him.ducts, warp, log) : null;
  if (ducts) log(`  (${ducts.report})`);
  const organs = [];
  for (const o of C.ORGANS) {
    if (o.make === 'lymph-ducts') {
      if (ducts) organs.push({ id: o.id, name: o.name, system: o.system, approx: 'lymph-ducts-her', src: ['here'], mesh: simplify(ducts.mesh, budgetOf(o)) });
      continue;
    }
    const own = her.organs.get(o.id), fit = fitted.get(o.id);
    if (!own && !fit) continue;
    if (o.id === 'rib-cage' && own && fit) {
      // her own breastbone, his ribs and costal cartilages fitted to it
      const ribs = simplify(fit, budgetOf(o)), bone = simplify(own, 1500);
      organs.push({ id: o.id, name: o.name, system: o.system, approx: 'fitted-ribs', src: ['hubmap', 'bodyparts3d'], mesh: merge([bone, ribs]) });
    } else if (own) {
      const before = own.tri.length / 3, mesh = simplify(own, budgetOf(o));
      organs.push({ id: o.id, name: o.name, system: o.system, src: ['hubmap'], mesh });
      log(`  ${o.id}: ${before} → ${mesh.tri.length / 3} triangles`);
    } else {
      // (his thyroid was drawn here; the rest are BodyParts3D's)
      organs.push({ id: o.id, name: o.name, system: o.system, approx: { arm: 'fitted-arm', foot: 'fitted-foot' }[F.FITTED[o.id]] || 'fitted', src: [o.make ? 'here' : 'bodyparts3d'], mesh: fit.tri.length / 3 > budgetOf(o) ? simplify(fit, budgetOf(o)) : fit });
      log(`  ${o.id}: fitted from the male body`);
    }
  }
  const credits = [HB.CREDIT, ...(organs.some(o => o.src.includes('bodyparts3d')) ? [CREDIT] : []), ...(organs.some(o => o.src.includes('here')) ? [HERE] : [])];
  return save('female', organs, { built: new Date().toISOString(), body: 'female', source: { file: her.file, version: her.version, fitted: 'BodyParts3D 4.0' }, credit: HB.CREDIT, credits }, { force, log });
}
// her landmarks for the ducts (see ductLandmarks): her vertebrae and aorta, his oesophagus and
// diaphragm as fitted to her, his veins of the neck carried by the warp; no azygos vein (hers is not
// in her source, and his, carried, could land across her aorta), so the duct keeps to her aorta's right
function herDucts(her, fitted, his, warp, log) {
  const carry = m => { const pos = new Float32Array(m.pos.length); for (let i = 0; i < pos.length; i += 3) pos.set(warp([m.pos[i], m.pos[i + 1], m.pos[i + 2]]), i); return { pos, tri: m.tri, name: m.name }; };
  const V = new Map(['C7', ...Array.from({ length: 12 }, (_, i) => 'T' + (i + 1)), 'L1', 'L2'].filter(k => her.marks.get(k)).map(k => [k, her.marks.get(k)]));
  const spine = [...her.marks].filter(([k]) => /^[CTL]\d+$/.test(k)).map(([, m]) => m);
  const veins = his.veins.map(carry), name = re => veins.filter(m => re.test(m.name || ''));
  const angle = s => LY.venousAngle(merge(name(new RegExp(`^${s} internal jugular vein$`, 'i'))), merge(name(new RegExp(`^${s} subclavian vein$`, 'i'))));
  try {
    const L = {
      vertebrae: V, spine, aorta: her.organs.get('aorta'), azygos: null, esophagus: fitted.get('esophagus'),
      others: ['vena-cava', 'trachea', 'carotid-arteries'].map(id => her.organs.get(id)).concat([fitted.get('diaphragm')]).filter(Boolean),
      veins, angleL: angle('left'), angleR: angle('right'),
    };
    return LY.makeLymphDucts(L);
  } catch (e) { log(`  (the lymphatic ducts could not be drawn in her body: ${e.message})`); return null; }
}
async function zanatomy(ORGANS, from, log, skin, brain) {
  if (!ORGANS.some(o => o.za)) return null;
  try {
    const za = await ZA.build(ORGANS, { from: isLocal(from) ? from : ZA.SOURCE, log, skin, brain });
    if (!za) log('  (no Z-Anatomy in the source folder: the lymph nodes and nerves are left out)');
    return za;
  } catch (e) { log(`  (Z-Anatomy could not be read, the lymph nodes and nerves are left out: ${e.message})`); return null; }
}
// the catalogue's organs a body is built with when every source is read: the male from BodyParts3D
// (and what is drawn here, and Z-Anatomy), the female from HuBMAP and what is fitted from the male
function expected(body) {
  const C = require('../web/anatomy.js'), F = require('./fit');
  return C.ORGANS.filter(o => (!o.sex || o.sex === body) && (body === 'female' ? !!(o.hra || F.FITTED[o.id] || o.make === 'lymph-ducts') : !!(o.parts || o.v3 || o.za || o.make))).map(o => o.id);
}
// the built model's description, or null: 'body' the male, 'female' the female
const BODIES = { male: 'body', female: 'female' };
function model(name = 'body') { return H.readJSON(path.join(cacheDir(), (BODIES[name] || name) + '.json'), null); }

// ---------------------------------------------------------------- a topic's organs
const linksPath = slug => path.join(H.topicDir(slug), 'anatomy.json');
function topicState(slug) {
  const C = require('../web/anatomy.js');
  const meta = H.topicMeta(slug), glossary = H.glossary(slug);
  // a skill's level as the page reckons it (web/js/util.js levelOf): a skill with children is the
  // mean of theirs, so a link to a chapter counts the same here and in the Body tab
  const avg = s => (s.children?.length ? s.children.reduce((a, c) => a + avg(c), 0) / s.children.length : Number(s.level || 0));
  const levelOf = id => { const s = H.findSkill(meta, id); return s ? avg(s) : null; };
  let links = null, problems = [];
  const has = fs.existsSync(linksPath(slug));   // (one that doesn't parse is there all the same: its problem says so)
  if (has) { try { links = JSON.parse(fs.readFileSync(linksPath(slug), 'utf8')); } catch (e) { problems.push(`anatomy.json: ${e.message}`); } }
  problems = problems.concat(C.linkProblems(links, glossary, id => !!H.findSkill(meta, id)));
  const cov = C.coverage(glossary, levelOf, links);
  const covered = C.ORGANS.filter(o => cov[o.id].covered && !o.context).map(o => o.id);
  const seen = new Set(Array.isArray(links?.seen) ? links.seen : []);
  // glossary terms that name a body part no organ takes: a link to add, or a part the model lacks
  const used = new Set(Object.values(cov).flatMap(c => [...c.terms, ...c.related]).map(e => e.term));
  const PART = /\b(gland|artery|arteries|vein|veins|nerve|nerves|valve|bone|duct|node|organ|muscle|lobe|cortex|medulla|sinus|vessel|tract|cord|lung|heart|kidney|liver|brain|bowel|intestine|stomach|bladder|spleen|thymus|pancreas|trachea|diaphragm|atrium|ventricle|aorta|cava)s?\b/i;
  const unplaced = glossary.filter(e => PART.test(e.term) && !used.has(e.term)).map(e => e.term);
  return { slug, has, links, problems, cov, covered, fresh: covered.filter(id => !seen.has(id)), unplaced };
}
// anatomy.json for a topic that has none: links from its map's nodes whose label names an organ
// ("Lungs" with skill 2.5 -> both lungs), so its skills count too; the rest is the maintenance run's to add
function init(slug) {
  const C = require('../web/anatomy.js');
  if (fs.existsSync(linksPath(slug))) throw new Error(`${slug} has an anatomy.json already`);
  const map = H.readJSON(path.join(H.topicDir(slug), 'map.json'), null), skills = {};
  const sing = w => w.toLowerCase().trim().replace(/s$/, '');
  for (const n of map?.nodes || []) {
    if (!n.skill || !n.label) continue;
    for (const o of C.ORGANS) if ([...(o.names || []), o.name].some(x => sing(x) === sing(n.label))) (skills[o.id] ||= []).includes(String(n.skill)) || skills[o.id].push(String(n.skill));
  }
  const links = { terms: {}, skills, seen: [] };
  H.writeJSON(linksPath(slug), links);
  return links;
}
function mark(slug) {
  const st = topicState(slug);
  if (!st.has) throw new Error(`${slug} has no anatomy.json (bin/learn anatomy init ${slug})`);
  if (!st.links || typeof st.links !== 'object' || Array.isArray(st.links)) throw new Error(`${slug}/anatomy.json: ${st.problems.join('; ') || 'not an object'}`);
  st.links.seen = [...new Set([...(Array.isArray(st.links.seen) ? st.links.seen : []), ...st.covered])];
  H.writeJSON(linksPath(slug), st.links);
  return st.fresh;
}

module.exports = { build, model, expected, BODIES, HERE, topicState, init, mark, assign, makeThyroid, makeParathyroids, PARATHYROID_Z, makeSpinalCord, canalCentre, SOURCE, ZIP, LISTS, CREDIT, cacheDir, opener, zipIndex, zipRead, getText, parseObj, merge, simplify, bbox, writeModel };
