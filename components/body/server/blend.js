// A reader for Blender's .blend files, enough to take meshes out of one: the objects, their names,
// parents, collections and world transforms, and each mesh's vertices and faces. Plain Node, no
// Blender: the format describes itself (its last block, DNA1, lists every struct and its fields), so
// fields are found by name, and a file from another Blender version reads the same as long as the
// fields it uses are there. Made for Z-Anatomy (zanatomy.js, Blender 3.5), and kept small:
// little-endian files with 8-byte pointers, uncompressed (a gzip-compressed file is inflated first),
// meshes stored as Blender 3.x-4.x stores them (positions as an attribute or as MVert, faces as
// MPoly or as offsets, corners as MLoop or as ".corner_vert").
//
// The file is untrusted: every offset is checked against the buffer, sizes are capped, nothing in
// it is run.
'use strict';
const zlib = require('zlib');

const MAX_FILE = 1.5e9;
// the basic types' widths in bytes (a DNA that says otherwise is not Blender's)
const WIDTH = { char: 1, uchar: 1, int8_t: 1, short: 2, ushort: 2, int: 4, float: 4, double: 8, int64_t: 8, uint64_t: 8 };
// what one file may hand over in all, vertices, corners and curve points together (Z-Anatomy's lymph
// nodes and nerves come to about 1.5 million, every object in it to about 6.5 million, 2026-12-13):
// a file whose objects point at the same big mesh over and over, or whose curves never end, stops here
const MAX_POINTS = 2e7;
// the largest field read (a name is 66 or 258 bytes, a matrix 64)
const MAX_FIELD = 1 << 16;

function parse(buf) {
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf, { maxOutputLength: MAX_FILE });
  if (buf.length < 12 || buf.toString('latin1', 0, 7) !== 'BLENDER') throw new Error('not a .blend file');
  const ptr = buf[7] === 0x2d ? 8 : buf[7] === 0x5f ? 4 : 0, little = buf[8] === 0x76;   // '-' 64-bit, '_' 32-bit; 'v' little, 'V' big
  if (ptr !== 8 || !little) throw new Error('only little-endian .blend files with 8-byte pointers are read');
  const version = +buf.toString('latin1', 9, 12);
  // the blocks: code, length, old address, struct index, count (BHead8: 24 bytes)
  // (an address may appear more than once: Blender writes some arrays from temporary buffers whose
  // addresses it reuses, e.g. 3.5's legacy MVert copies; such data follows the ID that owns it, so a
  // pointer is resolved to the block with that address in its owner's run first: `owner`)
  // (byAddr: the first block at each address; dups: per address written more than once, the first
  // block at it in each owner's run, so a lookup costs the same however many repeats a file has)
  const blocks = [], byAddr = new Map(), dups = new Map();
  let p = 12, dna = null, owner = -1;
  while (p + 24 <= buf.length) {
    const code = buf.toString('latin1', p, p + 4).replace(/\0+$/, '');
    const len = buf.readInt32LE(p + 4), addr = buf.readBigUInt64LE(p + 8), sdna = buf.readInt32LE(p + 16), nr = buf.readInt32LE(p + 20);
    const at = p + 24;
    if (len < 0 || at + len > buf.length) throw new Error(`block ${code} out of bounds`);
    if (code === 'ENDB') break;
    const b = { code, at, len, addr, sdna, nr, owner: code === 'DATA' ? owner : blocks.length };
    if (code === 'DNA1') dna = b;
    else {
      if (code !== 'DATA') owner = blocks.length;
      blocks.push(b);
      if (addr) {
        const first = byAddr.get(addr);
        if (!first) byAddr.set(addr, b);
        else {
          let m = dups.get(addr);
          if (!m) dups.set(addr, m = new Map([[first.owner, first]]));
          if (!m.has(b.owner)) m.set(b.owner, b);
        }
      }
    }
    p = at + len;
  }
  if (!dna) throw new Error('no DNA1 block');
  const S = readDNA(buf, dna.at, dna.at + dna.len);
  return { buf, version, blocks, byAddr, dups, ...S };
}

// The struct catalogue: names, types and their sizes, and per struct its fields with their offsets.
function readDNA(buf, a, end) {
  let p = a;
  const tag = t => { if (buf.toString('latin1', p, p + 4) !== t) throw new Error(`DNA: expected ${t}`); p += 4; };
  const int = () => { if (p + 4 > end) throw new Error('DNA cut short'); const v = buf.readInt32LE(p); p += 4; return v; };
  const strs = n => {
    if (n < 0 || n > 1e6) throw new Error('DNA: bad count');
    const out = [];
    for (let i = 0; i < n; i++) { const z = buf.indexOf(0, p); if (z < 0 || z >= end) throw new Error('DNA: bad string'); out.push(buf.toString('latin1', p, z)); p = z + 1; }
    return out;
  };
  const align = () => { p = a + Math.ceil((p - a) / 4) * 4; };
  tag('SDNA'); tag('NAME');
  const names = strs(int()); align();
  tag('TYPE');
  const types = strs(int()); align();
  tag('TLEN');
  const short = () => { if (p + 2 > end) throw new Error('DNA cut short'); const v = buf.readInt16LE(p); p += 2; return v; };
  const tlen = []; for (let i = 0; i < types.length; i++) tlen.push(short()); align();
  // the sizes the reader relies on: none negative, and the basic types as wide as they are
  // (a field's bounds are checked by its size, so a lying `int` of width 0 could read without end)
  types.forEach((t, i) => { if (tlen[i] < 0 || (WIDTH[t] !== undefined && tlen[i] !== WIDTH[t])) throw new Error(`DNA: bad size for ${t}`); });
  tag('STRC');
  const n = int(), structs = [], byType = new Map();
  if (n < 0 || n > 1e5) throw new Error('DNA: bad count');
  for (let i = 0; i < n; i++) {
    const type = short(), nf = short();
    if (types[type] === undefined || nf < 0) throw new Error('DNA: bad struct');
    const fields = new Map();
    let off = 0;
    for (let k = 0; k < nf; k++) {
      const ft = short(), fn = names[short()];
      if (fn === undefined || types[ft] === undefined) throw new Error('DNA: bad field');
      const isPtr = fn.startsWith('*') || fn.startsWith('(*');
      const dims = [...fn.matchAll(/\[(\d+)\]/g)].map(m => +m[1]), count = dims.reduce((s, d) => s * d, 1);
      if (!(count <= 1e7)) throw new Error('DNA: bad field size');
      const size = (isPtr ? 8 : tlen[ft]) * count;
      const bare = fn.replace(/^\(?\*+/, '').replace(/\)\(.*$/, '').replace(/\[.*$/, '');
      fields.set(bare, { type: types[ft], ptr: isPtr, off, size, count, dims });
      off += size;
    }
    const s = { name: types[type], size: tlen[type], fields };
    structs.push(s); byType.set(s.name, s);
  }
  return { names, types, tlen, structs, byType };
}

// Reading a struct's fields from a block (or at an offset into one)
function reader(B) {
  const { buf, structs, byType, byAddr } = B;
  const field = (sname, f) => {
    const s = byType.get(sname), d = s && s.fields.get(f);
    return d || null;
  };
  // the value of field f of a struct `sname` at byte offset `at`
  const get = (at, sname, f) => {
    const d = field(sname, f);
    if (!d) return undefined;
    const o = at + d.off;
    if (o < 0 || o + d.size > buf.length) throw new Error('field out of bounds');
    if (d.size > MAX_FIELD) throw new Error(`field ${f} too large`);
    if (d.ptr) return d.count === 1 ? buf.readBigUInt64LE(o) : Array.from({ length: d.count }, (_, i) => buf.readBigUInt64LE(o + 8 * i));
    switch (d.type) {
      case 'char': return d.count > 1 ? buf.toString('utf8', o, buf.indexOf(0, o) >= 0 && buf.indexOf(0, o) < o + d.size ? buf.indexOf(0, o) : o + d.size) : buf.readInt8(o);
      case 'uchar': return d.count > 1 ? [...buf.subarray(o, o + d.count)] : buf.readUInt8(o);
      case 'short': return d.count > 1 ? Array.from({ length: d.count }, (_, i) => buf.readInt16LE(o + 2 * i)) : buf.readInt16LE(o);
      case 'int': return d.count > 1 ? Array.from({ length: d.count }, (_, i) => buf.readInt32LE(o + 4 * i)) : buf.readInt32LE(o);
      case 'float': return d.count > 1 ? Array.from({ length: d.count }, (_, i) => buf.readFloatLE(o + 4 * i)) : buf.readFloatLE(o);
      default: return { at: o, type: d.type };   // an embedded struct: its offset
    }
  };
  // the block an address points to, from the block `from` (the one holding the pointer): the one in
  // the same owner's run when the address is not unique
  const block = (addr, from) => {
    const first = addr ? byAddr.get(addr) : null;
    if (!first || !from) return first || null;
    const m = B.dups?.get(addr);
    return (m && m.get(from.owner)) || first;
  };
  const structOf = b => structs[b.sdna];
  return { get, block, field, structOf };
}

// The meshes of the file's objects: [{ name, parent (name), collections: [names], matrix (4x4,
// column-major as Blender keeps it: world = object_to_world), and either mesh: { pos: Float32Array
// (local coordinates), tri: Uint32Array } or, for a curve, curve: { bevel (its bevel depth: the
// tube's radius), splines: [{ pts: [[x, y, z], …] (local, evaluated), radius: [r, …], cyclic }] } }].
// `want(rec)` may skip objects (by name, collections, type) before their data is read.
function objects(B, { want = () => true, maxVerts = 5e6, maxPoints = MAX_POINTS } = {}) {
  const R = reader(B), { get, block } = R;
  // (each mesh and curve read takes from this; a linked list is followed until it comes back on itself)
  R.left = maxPoints;
  R.take = n => { if ((R.left -= n) < 0) throw new Error(`more than ${maxPoints} points in the objects read: not the file it should be`); };
  const name = (at, sname) => { const id = get(at, sname, 'id'); return id ? get(id.at, 'ID', 'name').slice(2) : ''; };
  // collections: which objects each holds (and the collections inside it)
  const colls = new Map();   // object address -> [collection names]
  for (const b of B.blocks) {
    if (b.code !== 'GR') continue;
    const cname = name(b.at, 'Collection');
    const first = get(get(b.at, 'Collection', 'gobject').at, 'ListBase', 'first');
    for (let link = block(first, b), seen = new Set(); link && !seen.has(link); link = block(get(link.at, 'CollectionObject', 'next'), b)) {
      seen.add(link);
      const ob = get(link.at, 'CollectionObject', 'ob');
      if (!colls.has(ob)) colls.set(ob, []);
      colls.get(ob).push(cname);
    }
  }
  const out = [], obNames = new Map();
  for (const b of B.blocks) if (b.code === 'OB') obNames.set(b.addr, name(b.at, 'Object'));
  for (const b of B.blocks) {
    if (b.code !== 'OB') continue;
    const nm = obNames.get(b.addr), type = get(b.at, 'Object', 'type');
    if (type !== 1 && type !== 2) continue;   // OB_MESH, OB_CURVES_LEGACY
    const parent = get(b.at, 'Object', 'parent');
    const rec = { name: nm, type: type === 1 ? 'mesh' : 'curve', parent: parent ? obNames.get(parent) || null : null, collections: colls.get(b.addr) || [] };
    if (!want(rec)) continue;
    const m = get(b.at, 'Object', 'object_to_world') ?? get(b.at, 'Object', 'obmat');
    if (!Array.isArray(m) || m.length !== 16 || m.some(v => !Number.isFinite(v))) continue;
    rec.matrix = m;
    const data = block(get(b.at, 'Object', 'data'));
    if (!data) continue;
    if (type === 1) {
      if (B.structs[data.sdna]?.name !== 'Mesh') continue;
      rec.meshName = name(data.at, 'Mesh');
      rec.mesh = readMesh(B, R, data, maxVerts);
      if (rec.mesh) out.push(rec);
    } else {
      if (B.structs[data.sdna]?.name !== 'Curve') continue;
      rec.curve = readCurve(B, R, data);
      if (rec.curve) out.push(rec);
    }
  }
  return out;
}

// A curve's splines, evaluated: Bezier (each segment sampled at the curve's resolution) and poly
// splines; NURBS ones are left out (Z-Anatomy has none).
function readCurve(B, R, cu) {
  const { get, block } = R, buf = B.buf;
  const bevel = get(cu.at, 'Curve', 'ext2') ?? get(cu.at, 'Curve', 'bevel_radius') ?? 0;
  const res = Math.max(1, Math.min(32, get(cu.at, 'Curve', 'resolu') || 12));
  const splines = [];
  const BZ = B.byType.get('BezTriple'), BP = B.byType.get('BPoint');
  if (!(BZ?.size > 0) || !(BP?.size > 0)) throw new Error('no curve points in the DNA');
  let nu = block(get(get(cu.at, 'Curve', 'nurb').at, 'ListBase', 'first'), cu);
  for (const seen = new Set(); nu && !seen.has(nu); nu = block(get(nu.at, 'Nurb', 'next'), cu)) {
    seen.add(nu);
    const type = get(nu.at, 'Nurb', 'type'), n = get(nu.at, 'Nurb', 'pntsu'), cyclic = !!(get(nu.at, 'Nurb', 'flagu') & 1);
    if (!(n >= 1) || n > 1e5) continue;
    const r = Math.max(1, Math.min(32, get(nu.at, 'Nurb', 'resolu') || res));
    R.take(type === 1 ? n * r : n);
    const pts = [], radius = [];
    if (type === 1) {   // CU_BEZIER: BezTriple { vec[3][3] (handle, point, handle), …, radius }
      const d = block(get(nu.at, 'Nurb', 'bezt'), cu);
      if (!d || d.len < n * BZ.size) continue;
      const vo = BZ.fields.get('vec').off, ro = BZ.fields.get('radius').off;
      const P = i => { const a = d.at + i * BZ.size + vo; return [0, 1, 2].map(h => [0, 1, 2].map(k => buf.readFloatLE(a + 12 * h + 4 * k))); };
      const rad = i => buf.readFloatLE(d.at + i * BZ.size + ro);
      const segs = cyclic ? n : n - 1;
      if (n === 1) { pts.push(P(0)[1]); radius.push(rad(0)); }
      for (let i = 0; i < segs; i++) {
        const a = P(i), c = P((i + 1) % n), ra = rad(i), rc = rad((i + 1) % n);
        for (let k = 0; k < r; k++) {
          const t = k / r, u = 1 - t;
          pts.push([0, 1, 2].map(j => u * u * u * a[1][j] + 3 * u * u * t * a[2][j] + 3 * u * t * t * c[0][j] + t * t * t * c[1][j]));
          radius.push(ra + (rc - ra) * t);
        }
      }
      if (!cyclic && n > 1) { pts.push(P(n - 1)[1]); radius.push(rad(n - 1)); }
    } else if (type === 0) {   // CU_POLY: BPoint { vec[4], …, radius }
      const d = block(get(nu.at, 'Nurb', 'bp'), cu);
      if (!d || d.len < n * BP.size) continue;
      const vo = BP.fields.get('vec').off, ro = BP.fields.get('radius').off;
      for (let i = 0; i < n; i++) { const a = d.at + i * BP.size; pts.push([0, 1, 2].map(k => buf.readFloatLE(a + vo + 4 * k))); radius.push(buf.readFloatLE(a + ro)); }
    } else continue;
    if (pts.flat().some(v => !Number.isFinite(v) || Math.abs(v) > 1e5) || radius.some(v => !Number.isFinite(v))) throw new Error('bad curve point');
    splines.push({ pts, radius, cyclic });
  }
  return splines.length ? { bevel, splines } : null;
}

// CustomData layer types used here (DNA_customdata_types.h)
const CD_MVERT = 0, CD_MLOOP = 26, CD_MPOLY = 25, CD_PROP_INT32 = 11, CD_PROP_FLOAT3 = 48;
function layers(B, R, at, me) {
  const { get, block } = R;
  const n = get(at, 'CustomData', 'totlayer'), lp = block(get(at, 'CustomData', 'layers'), me), out = [];
  if (!lp || n <= 0) return out;
  const sz = B.byType.get('CustomDataLayer').size;
  if (B.structs[lp.sdna]?.name !== 'CustomDataLayer') throw new Error('mesh layers are not layers');
  for (let i = 0; i < n && (i + 1) * sz <= lp.len; i++) {
    const a = lp.at + i * sz;
    out.push({ type: get(a, 'CustomDataLayer', 'type'), name: get(a, 'CustomDataLayer', 'name'), data: block(get(a, 'CustomDataLayer', 'data'), me) });
  }
  return out;
}
function readMesh(B, R, me, maxVerts) {
  const { get, block } = R, buf = B.buf;
  const nv = get(me.at, 'Mesh', 'totvert') ?? get(me.at, 'Mesh', 'verts_num'), np = get(me.at, 'Mesh', 'totpoly') ?? get(me.at, 'Mesh', 'faces_num'), nl = get(me.at, 'Mesh', 'totloop') ?? get(me.at, 'Mesh', 'corners_num');
  if (!(nv > 0) || !(np > 0) || !(nl > 0)) return null;
  if (nv > maxVerts || nl > maxVerts * 8 || np > nl) throw new Error(`mesh ${get(get(me.at, 'Mesh', 'id').at, 'ID', 'name')} too large`);
  R.take(nv + nl);
  const vd = layers(B, R, get(me.at, 'Mesh', 'vdata').at, me), pd = layers(B, R, get(me.at, 'Mesh', 'pdata').at, me), ld = layers(B, R, get(me.at, 'Mesh', 'ldata').at, me);
  // positions: a "position" float3 attribute (3.5+), or MVert { co[3], … }
  const pos = new Float32Array(nv * 3);
  const P = vd.find(l => l.type === CD_PROP_FLOAT3 && l.name === 'position' && l.data);
  const MV = vd.find(l => l.type === CD_MVERT && l.data) || (block(get(me.at, 'Mesh', 'mvert'), me) ? { data: block(get(me.at, 'Mesh', 'mvert'), me) } : null);
  if (P) {
    if (P.data.len < nv * 12) throw new Error('positions cut short');
    for (let i = 0; i < nv * 3; i++) pos[i] = buf.readFloatLE(P.data.at + 4 * i);
  } else if (MV) {
    const s = B.byType.get('MVert'), co = s.fields.get('co').off;
    if (MV.data.len < nv * s.size) throw new Error('vertices cut short');
    for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) pos[3 * i + k] = buf.readFloatLE(MV.data.at + i * s.size + co + 4 * k);
  } else return null;
  for (const v of pos) if (!Number.isFinite(v) || Math.abs(v) > 1e5) throw new Error('bad vertex');
  // corners: ".corner_vert" int32 (3.6+), or MLoop { v, e }
  const corner = new Uint32Array(nl);
  const CV = ld.find(l => l.type === CD_PROP_INT32 && l.name === '.corner_vert' && l.data);
  const ML = ld.find(l => l.type === CD_MLOOP && l.data) || (block(get(me.at, 'Mesh', 'mloop'), me) ? { data: block(get(me.at, 'Mesh', 'mloop'), me) } : null);
  if (CV) { if (CV.data.len < nl * 4) throw new Error('corners cut short'); for (let i = 0; i < nl; i++) corner[i] = buf.readInt32LE(CV.data.at + 4 * i); }
  else if (ML) {
    const s = B.byType.get('MLoop'), vo = s.fields.get('v').off;
    if (ML.data.len < nl * s.size) throw new Error('corners cut short');
    for (let i = 0; i < nl; i++) corner[i] = buf.readUInt32LE(ML.data.at + i * s.size + vo);
  } else return null;
  // faces: offsets (4.0+: Mesh.poly_offset_indices / face_offset_indices, np + 1 ints), or MPoly { loopstart, totloop }
  const start = new Uint32Array(np + 1);
  const off = block(get(me.at, 'Mesh', 'poly_offset_indices') ?? get(me.at, 'Mesh', 'face_offset_indices') ?? 0n, me);
  const MP = pd.find(l => l.type === CD_MPOLY && l.data) || (block(get(me.at, 'Mesh', 'mpoly'), me) ? { data: block(get(me.at, 'Mesh', 'mpoly'), me) } : null);
  if (off) { if (off.len < (np + 1) * 4) throw new Error('faces cut short'); for (let i = 0; i <= np; i++) start[i] = buf.readInt32LE(off.at + 4 * i); }
  else if (MP) {
    const s = B.byType.get('MPoly'), ls = s.fields.get('loopstart').off, tl = s.fields.get('totloop').off;
    if (MP.data.len < np * s.size) throw new Error('faces cut short');
    for (let i = 0; i < np; i++) { start[i] = buf.readInt32LE(MP.data.at + i * s.size + ls); if (i === np - 1) start[np] = start[i] + buf.readInt32LE(MP.data.at + i * s.size + tl); }
    // (MPoly faces are in loop order in files Blender writes; checked below like offsets)
  } else return null;
  // (faces are checked first and the triangles counted, so their array is made once, at its size)
  let nt = 0;
  for (let f = 0; f < np; f++) {
    const a = start[f], b = start[f + 1];
    if (b < a || b > nl || b - a > 1000) throw new Error('bad face');
    if (b - a > 2) nt += b - a - 2;
  }
  const tri = new Uint32Array(3 * nt);
  for (let f = 0, t = 0; f < np; f++) {
    const a = start[f], b = start[f + 1];
    for (let k = a + 1; k + 1 < b; k++) {
      const i = corner[a], j = corner[k], l = corner[k + 1];
      if (i >= nv || j >= nv || l >= nv) throw new Error('bad corner');
      tri[t++] = i; tri[t++] = j; tri[t++] = l;
    }
  }
  return { pos, tri };
}

// a point in object space carried to the world by a 4x4 column-major matrix (Blender's float[4][4]: m[col*4+row])
function apply(m, pos) {
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    for (let r = 0; r < 3; r++) out[i + r] = m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r];
  }
  return out;
}

module.exports = { parse, objects, apply, reader, readDNA };
