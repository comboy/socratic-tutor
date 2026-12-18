// Binary glTF 2.0 (.glb), read with no library: the header, the JSON that describes the scene, and
// then only the bytes of the meshes asked for (a source of 300 MB of which a body needs a tenth).
// Used for HuBMAP's reference organs (components/body/server/hubmap.js).
//
// Downloads are untrusted: every offset and count is checked against the file before it is used,
// the JSON and the bytes read are capped, every coordinate must be a finite number of sane size and
// every index point at a vertex. Only what a triangle mesh needs is read (POSITION and the indices);
// sparse accessors, other primitive modes and extensions a mesh would need are refused, not guessed.
'use strict';

const MAGIC = 0x46546c67, JSON_CHUNK = 0x4e4f534a, BIN_CHUNK = 0x004e4942;
const MAX_JSON = 20e6;        // (HuBMAP's united female: 0.9 MB)
const MAX_READ = 400e6;       // all the mesh bytes read from one file
const MAX_COUNT = 5e6;        // vertices or indices in one accessor
const SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const N = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

// src: { size, read(a, b) -> Buffer } (components/body/server/anatomy.js opener: a file or HTTP ranges)
// -> { json, bin: offset of the binary chunk's data, binLength, jsonBytes: the JSON chunk as read }
async function open(src) {
  if (src.size < 28) throw new Error('not a glTF file (too short)');
  const head = await src.read(0, 20);
  if (head.readUInt32LE(0) !== MAGIC) throw new Error('not a glTF file (no glTF magic)');
  if (head.readUInt32LE(4) !== 2) throw new Error(`glTF version ${head.readUInt32LE(4)}, not 2`);
  if (head.readUInt32LE(8) !== src.size) throw new Error(`the file is ${src.size} bytes, its header says ${head.readUInt32LE(8)}`);
  const jlen = head.readUInt32LE(12);
  if (head.readUInt32LE(16) !== JSON_CHUNK) throw new Error('the first chunk is not JSON');
  if (jlen > MAX_JSON || 20 + jlen + 8 > src.size) throw new Error(`a JSON chunk of ${jlen} bytes is not what this file should hold`);
  const jsonBytes = await src.read(20, 20 + jlen);
  let json;
  try { json = JSON.parse(jsonBytes.toString('utf8')); } catch (e) { throw new Error('the glTF JSON does not parse: ' + e.message); }
  if (!json || typeof json !== 'object' || !Array.isArray(json.nodes) || !Array.isArray(json.meshes) || !Array.isArray(json.accessors) || !Array.isArray(json.bufferViews))
    throw new Error('the glTF JSON lacks nodes, meshes, accessors or bufferViews');
  if ((json.extensionsRequired || []).length) throw new Error(`the file needs extensions this reader lacks: ${json.extensionsRequired.join(', ')}`);
  const binHead = await src.read(20 + jlen, 20 + jlen + 8), blen = binHead.readUInt32LE(0);
  if (binHead.readUInt32LE(4) !== BIN_CHUNK) throw new Error('the second chunk is not the binary one');
  const bin = 20 + jlen + 8;
  if (bin + blen > src.size) throw new Error('the binary chunk runs past the end of the file');
  return { json, bin, binLength: blen, jsonBytes };
}

// 4×4 column-major matrices, as glTF writes them
function local(n) {
  const num = (v, k) => { if (!Array.isArray(v) || v.length !== k || !v.every(Number.isFinite)) throw new Error(`node "${String(n.name).slice(0, 80)}": a transform that is not ${k} numbers`); return v; };
  if (n.matrix) return num(n.matrix, 16);
  const [x, y, z, w] = n.rotation ? num(n.rotation, 4) : [0, 0, 0, 1], [sx, sy, sz] = n.scale ? num(n.scale, 3) : [1, 1, 1], t = n.translation ? num(n.translation, 3) : [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, t[0], t[1], t[2], 1];
}
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}

// Every node that has a mesh: { node, name, path (its ancestors' names and its own, joined by " / "),
// mesh, matrix (to the scene) }. The scene's tree is walked from its roots, so a node is reached
// once, by its one parent (a cycle or a node listed twice is an error).
function meshNodes(json) {
  const out = [], seen = new Set(), nodes = json.nodes;
  const roots = Array.isArray(json.scenes) && json.scenes[json.scene || 0]?.nodes || nodes.map((_, i) => i);
  const walk = (i, parentM, parentPath, depth) => {
    if (!Number.isInteger(i) || i < 0 || i >= nodes.length) throw new Error(`a node index out of range: ${i}`);
    if (seen.has(i) || depth > 64) throw new Error('the node tree has a cycle or a node with two parents');
    seen.add(i);
    const n = nodes[i] || {}, name = String(n.name ?? `node${i}`).slice(0, 200), p = parentPath ? `${parentPath} / ${name}` : name, m = mul(parentM, local(n));
    if (n.mesh != null) {
      if (!Number.isInteger(n.mesh) || n.mesh < 0 || n.mesh >= json.meshes.length) throw new Error(`node "${name}": no mesh ${n.mesh}`);
      out.push({ node: i, name, path: p, mesh: n.mesh, matrix: m });
    }
    for (const c of Array.isArray(n.children) ? n.children : []) walk(c, m, p, depth + 1);
  };
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const r of roots) walk(r, I, '', 0);
  return out;
}

// Where an accessor's bytes are in the file: { at, end, stride, size, n, count, type }, checked.
function where(glb, index, want) {
  const { json } = glb, a = json.accessors[index];
  if (!a) throw new Error(`no accessor ${index}`);
  if (a.sparse) throw new Error(`accessor ${index} is sparse`);
  const n = N[a.type], size = SIZE[a.componentType];
  if (!n || !size || !want(a)) throw new Error(`accessor ${index}: ${a.type} of ${a.componentType} is not what a mesh's ${a.type === 'VEC3' ? 'positions' : 'indices'} should be`);
  if (!Number.isInteger(a.count) || a.count < 0 || a.count > MAX_COUNT) throw new Error(`accessor ${index}: a count of ${a.count}`);
  const bv = json.bufferViews[a.bufferView];
  if (!bv || (bv.buffer || 0) !== 0) throw new Error(`accessor ${index}: no buffer view ${a.bufferView} in the file's own buffer`);
  const stride = bv.byteStride || n * size, off = (bv.byteOffset || 0) + (a.byteOffset || 0);
  if (!Number.isInteger(stride) || stride < n * size || stride > 252 || !Number.isInteger(off) || off < 0) throw new Error(`accessor ${index}: a bad stride or offset`);
  const len = a.count ? (a.count - 1) * stride + n * size : 0;
  if ((a.byteOffset || 0) + len > (bv.byteLength || 0) || (bv.byteOffset || 0) + (bv.byteLength || 0) > glb.binLength) throw new Error(`accessor ${index} runs past its buffer view`);
  return { at: glb.bin + off, end: glb.bin + off + len, stride, size, n, count: a.count, type: a.componentType };
}

// The meshes of these nodes (meshNodes' entries), each as { pos: Float32Array, tri: Uint32Array } in
// the scene's frame with `frame(x, y, z) -> [x, y, z]` applied (the caller's units and axes), read
// with as few requests as the bytes' places allow. -> Map(node -> mesh)
async function meshes(src, glb, list, { frame = (x, y, z) => [x, y, z], max = 5, log = () => {} } = {}) {
  const { json } = glb, jobs = [];
  for (const e of list) {
    for (const [k, p] of (json.meshes[e.mesh].primitives || []).entries()) {
      if (p.mode != null && p.mode !== 4) throw new Error(`"${e.name}": primitive ${k} is not triangles (mode ${p.mode})`);
      if (p.attributes?.POSITION == null || p.indices == null) throw new Error(`"${e.name}": primitive ${k} has no positions or no indices`);
      if (p.extensions && Object.keys(p.extensions).length) throw new Error(`"${e.name}": a compressed mesh (${Object.keys(p.extensions).join(', ')})`);
      jobs.push({ e, pos: where(glb, p.attributes.POSITION, a => a.type === 'VEC3' && a.componentType === 5126), idx: where(glb, p.indices, a => a.type === 'SCALAR' && [5121, 5123, 5125].includes(a.componentType)) });
    }
  }
  // (what the meshes come to once unpacked: accessors shared by many primitives are read once but
  // unpacked for each, so a file of a few MB could otherwise ask for gigabytes)
  const unpacked = jobs.reduce((s, j) => s + j.pos.count * 12 + j.idx.count * 4, 0);
  if (unpacked > MAX_READ) throw new Error(`the meshes asked for come to ${Math.round(unpacked / 1e6)} MB unpacked, more than any body should`);
  // the byte ranges, joined where they lie close together
  const spans = jobs.flatMap(j => [j.pos, j.idx]).filter(s => s.end > s.at).sort((a, b) => a.at - b.at), ranges = [];
  for (const s of spans) {
    const r = ranges[ranges.length - 1];
    if (r && s.at - r.end < 256e3 && Math.max(r.end, s.end) - r.at < 32e6) r.end = Math.max(r.end, s.end);
    else ranges.push({ at: s.at, end: s.end });
  }
  const total = ranges.reduce((s, r) => s + r.end - r.at, 0);
  if (total > MAX_READ) throw new Error(`the meshes asked for come to ${Math.round(total / 1e6)} MB, more than any body should`);
  log(`  ${Math.round(total / 1e6)} MB of meshes to read in ${ranges.length} pieces`);
  let done = 0, last = Date.now();
  for (const r of ranges) {
    r.buf = await src.read(r.at, r.end);
    done += r.end - r.at;
    if (Date.now() - last > 3000) { last = Date.now(); log(`  ${Math.round(done / 1e6)} of ${Math.round(total / 1e6)} MB`); }
  }
  const bytesOf = s => { const r = ranges.find(r => r.at <= s.at && s.end <= r.end); return { buf: r.buf, o: s.at - r.at }; };
  const per = new Map();
  for (const { e, pos, idx } of jobs) {
    const m = e.matrix, P = new Float32Array(pos.count * 3), T = new Uint32Array(idx.count);
    if (idx.count % 3) throw new Error(`"${e.name}": ${idx.count} indices, not whole triangles`);
    { const { buf, o } = bytesOf(pos);
      for (let i = 0; i < pos.count; i++) {
        const b = o + i * pos.stride, x = buf.readFloatLE(b), y = buf.readFloatLE(b + 4), z = buf.readFloatLE(b + 8);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || Math.abs(x) > 1e4 || Math.abs(y) > 1e4 || Math.abs(z) > 1e4) throw new Error(`"${e.name}": a vertex that is not a sane number`);
        const q = frame(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]);
        if (!q.every(v => Number.isFinite(v) && Math.abs(v) <= max * 1000)) throw new Error(`"${e.name}": a vertex far outside a body`);
        P[3 * i] = q[0]; P[3 * i + 1] = q[1]; P[3 * i + 2] = q[2];
      }
    }
    { const { buf, o } = bytesOf(idx), rd = idx.type === 5125 ? (b => buf.readUInt32LE(b)) : idx.type === 5123 ? (b => buf.readUInt16LE(b)) : (b => buf[b]);
      for (let i = 0; i < idx.count; i++) { const v = rd(o + i * idx.stride); if (v >= pos.count) throw new Error(`"${e.name}": an index past its vertices`); T[i] = v; }
    }
    // a mirrored node (a negative scale) turns its faces inside out
    const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
    if (det < 0) for (let i = 0; i < T.length; i += 3) { const a = T[i + 1]; T[i + 1] = T[i + 2]; T[i + 2] = a; }
    (per.get(e.node) || per.set(e.node, []).get(e.node)).push({ pos: P, tri: T });
  }
  const out = new Map();
  for (const [node, ms] of per) out.set(node, ms.length === 1 ? ms[0] : merge(ms));
  return out;
}
function merge(meshes) {
  let nv = 0, nt = 0;
  for (const m of meshes) { nv += m.pos.length; nt += m.tri.length; }
  const pos = new Float32Array(nv), tri = new Uint32Array(nt);
  let pv = 0, pt = 0;
  for (const m of meshes) { pos.set(m.pos, pv); for (let i = 0; i < m.tri.length; i++) tri[pt + i] = m.tri[i] + pv / 3; pv += m.pos.length; pt += m.tri.length; }
  return { pos, tri };
}

// A GLB written from meshes (for the tests' synthetic sources): nodes [{ name, children?: [i],
// mesh?: { pos: [..], tri: [..] }, translation?, scale? }], the first node the scene's root.
function write(nodes) {
  const json = { asset: { version: '2.0', generator: 'learn test' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [], meshes: [], accessors: [], bufferViews: [], buffers: [] };
  const parts = []; let off = 0;
  const view = (buf, stride) => { const i = json.bufferViews.length; json.bufferViews.push({ buffer: 0, byteOffset: off, byteLength: buf.length, ...(stride ? { byteStride: stride } : {}) }); parts.push(buf); off += buf.length; const pad = (4 - off % 4) % 4; if (pad) { parts.push(Buffer.alloc(pad)); off += pad; } return i; };
  for (const n of nodes) {
    const node = { name: n.name, ...(n.children ? { children: n.children } : {}), ...(n.translation ? { translation: n.translation } : {}), ...(n.scale ? { scale: n.scale } : {}) };
    if (n.mesh) {
      const p = Buffer.from(Float32Array.from(n.mesh.pos).buffer), t = Buffer.from(Uint32Array.from(n.mesh.tri).buffer);
      const mn = [0, 1, 2].map(k => Math.min(...n.mesh.pos.filter((_, i) => i % 3 === k))), mx = [0, 1, 2].map(k => Math.max(...n.mesh.pos.filter((_, i) => i % 3 === k)));
      json.accessors.push({ bufferView: view(p, 12), componentType: 5126, count: n.mesh.pos.length / 3, type: 'VEC3', min: mn, max: mx });
      json.accessors.push({ bufferView: view(t), componentType: 5125, count: n.mesh.tri.length, type: 'SCALAR' });
      json.meshes.push({ primitives: [{ attributes: { POSITION: json.accessors.length - 2 }, indices: json.accessors.length - 1 }] });
      node.mesh = json.meshes.length - 1;
    }
    json.nodes.push(node);
  }
  const bin = Buffer.concat(parts);
  json.buffers.push({ byteLength: bin.length });
  let js = Buffer.from(JSON.stringify(json));
  if (js.length % 4) js = Buffer.concat([js, Buffer.alloc(4 - js.length % 4, 0x20)]);
  const head = Buffer.alloc(20), bh = Buffer.alloc(8);
  head.writeUInt32LE(MAGIC, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + js.length + 8 + bin.length, 8); head.writeUInt32LE(js.length, 12); head.writeUInt32LE(JSON_CHUNK, 16);
  bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(BIN_CHUNK, 4);
  return Buffer.concat([head, js, bh, bin]);
}

module.exports = { open, meshNodes, meshes, merge, write };
