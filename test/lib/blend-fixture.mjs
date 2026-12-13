// A synthetic Blender file for the tests of components/body/server/blend.js and zanatomy.js: the few structs
// those read (described in the file's own DNA block, as Blender does), objects with meshes or Bezier
// curves, parents and collections. No Blender, no real model in the repo.
//
// writeBlend(objects, { dupAddress }) -> Buffer
//   objects: [{ name, type: 'empty' | 'mesh' | 'curve', parent?: name, collections?: [names],
//     matrix?: 16 numbers (column-major; default identity), verts?: [[x, y, z]], faces?: [[i, j, k(, l)]],
//     bevel?, splines?: [{ points: [[h1, p, h2] (three [x, y, z]), …], radius: [r, …] }] }]
//   dupAddress: the meshes' vertex arrays are written at one same address (as Blender 3.5 does for its
//     legacy MVert copies), so a reader has to tell them apart by the ID they follow
import zlib from 'node:zlib';

const STRUCTS = [
  ['ID', [['char', 'name[66]']]],
  ['ListBase', [['void', '*first'], ['void', '*last']]],
  ['Object', [['ID', 'id'], ['short', 'type'], ['Object', '*parent'], ['void', '*data'], ['float', 'obmat[4][4]']]],
  ['CustomDataLayer', [['int', 'type'], ['char', 'name[64]'], ['void', '*data']]],
  ['CustomData', [['CustomDataLayer', '*layers'], ['int', 'totlayer']]],
  ['Mesh', [['ID', 'id'], ['int', 'totvert'], ['int', 'totpoly'], ['int', 'totloop'], ['CustomData', 'vdata'], ['CustomData', 'pdata'], ['CustomData', 'ldata']]],
  ['MVert', [['float', 'co[3]'], ['char', 'flag']]],
  ['MPoly', [['int', 'loopstart'], ['int', 'totloop']]],
  ['MLoop', [['int', 'v'], ['int', 'e']]],
  ['CollectionObject', [['CollectionObject', '*next'], ['CollectionObject', '*prev'], ['Object', '*ob']]],
  ['Collection', [['ID', 'id'], ['ListBase', 'gobject']]],
  ['BezTriple', [['float', 'vec[3][3]'], ['float', 'radius']]],
  ['BPoint', [['float', 'vec[4]'], ['float', 'radius']]],
  ['Nurb', [['Nurb', '*next'], ['short', 'type'], ['int', 'pntsu'], ['short', 'resolu'], ['short', 'flagu'], ['BezTriple', '*bezt'], ['BPoint', '*bp']]],
  ['Curve', [['ID', 'id'], ['ListBase', 'nurb'], ['float', 'ext2'], ['short', 'resolu']]],
];
const BASIC = { char: 1, short: 2, int: 4, float: 4, void: 0 };

function dna() {
  const types = Object.keys(BASIC).concat(STRUCTS.map(s => s[0])), names = [];
  const nameIx = n => { let i = names.indexOf(n); if (i < 0) { names.push(n); i = names.length - 1; } return i; };
  const size = {};
  for (const [k, v] of Object.entries(BASIC)) size[k] = v;
  const layout = {};
  for (const [s, fields] of STRUCTS) {
    let off = 0; const f = {};
    for (const [t, n] of fields) {
      const ptr = n.startsWith('*'), dims = [...n.matchAll(/\[(\d+)\]/g)].map(m => +m[1]), count = dims.reduce((a, b) => a * b, 1);
      const bare = n.replace(/^\*/, '').replace(/\[.*$/, '');
      f[bare] = { off, t, ptr, count };
      off += (ptr ? 8 : size[t]) * count;
    }
    size[s] = off; layout[s] = { size: off, f };
  }
  const str = list => Buffer.concat(list.map(s => Buffer.from(s + '\0', 'latin1')));
  const pad4 = b => Buffer.concat([b, Buffer.alloc((4 - b.length % 4) % 4)]);
  const int = n => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
  const shorts = a => { const b = Buffer.alloc(2 * a.length); a.forEach((v, i) => b.writeInt16LE(v, 2 * i)); return b; };
  const strc = [int(STRUCTS.length)];
  for (const [s, fields] of STRUCTS) strc.push(shorts([types.indexOf(s), fields.length, ...fields.flatMap(([t, n]) => [types.indexOf(t), nameIx(n)])]));
  const buf = Buffer.concat([Buffer.from('SDNA'), Buffer.from('NAME'), int(names.length), pad4(str(names)), Buffer.from('TYPE'), int(types.length), pad4(str(types)),
    Buffer.from('TLEN'), pad4(shorts(types.map(t => size[t]))), Buffer.from('STRC'), ...strc]);
  return { buf, layout, sdna: s => STRUCTS.findIndex(x => x[0] === s) };
}

export function writeBlend(objects, { dupAddress = false } = {}) {
  const D = dna(), blocks = [];
  let next = 0x1000n;
  const addr = () => (next += 0x100n);
  const block = (code, struct, nr, data, at = addr()) => { blocks.push({ code, sdna: D.sdna(struct), nr, data, at }); return at; };
  const make = struct => Buffer.alloc(D.layout[struct].size);
  const put = (b, struct, field, v, base = 0) => {
    const f = D.layout[struct].f[field], o = base + f.off;
    if (f.ptr) return b.writeBigUInt64LE(BigInt(v || 0), o);
    if (f.t === 'char') return b.write(String(v), o, 'latin1');
    const w = { short: (x, p) => b.writeInt16LE(x, p), int: (x, p) => b.writeInt32LE(x, p), float: (x, p) => b.writeFloatLE(x, p) }[f.t];
    if (Array.isArray(v)) v.forEach((x, i) => w(x, o + 4 * i)); else w(v, o);
  };
  const obAddr = new Map(objects.map(o => [o.name, addr()]));
  const dupAt = addr();
  for (const o of objects) {
    let data = 0n;
    if (o.type === 'mesh') {
      const nl = o.faces.reduce((s, f) => s + f.length, 0);
      const me = make('Mesh'), meAt = addr();
      put(me, 'ID', 'name', 'ME' + o.name, D.layout.Mesh.f.id.off);
      put(me, 'Mesh', 'totvert', o.verts.length); put(me, 'Mesh', 'totpoly', o.faces.length); put(me, 'Mesh', 'totloop', nl);
      const lay = (field, type, at) => {
        const l = make('CustomDataLayer'); put(l, 'CustomDataLayer', 'type', type); put(l, 'CustomDataLayer', 'data', at);
        return l;
      };
      const mv = Buffer.concat(o.verts.map(v => { const b = make('MVert'); put(b, 'MVert', 'co', v); return b; }));
      let s = 0; const mp = Buffer.concat(o.faces.map(f => { const b = make('MPoly'); put(b, 'MPoly', 'loopstart', s); put(b, 'MPoly', 'totloop', f.length); s += f.length; return b; }));
      const ml = Buffer.concat(o.faces.flat().map(v => { const b = make('MLoop'); put(b, 'MLoop', 'v', v); return b; }));
      const mvAt = dupAddress ? dupAt : addr(), mpAt = addr(), mlAt = addr();
      const lv = addr(), lp = addr(), ll = addr();
      for (const [cd, la, n] of [['vdata', lv, 1], ['pdata', lp, 1], ['ldata', ll, 1]]) {
        const base = D.layout.Mesh.f[cd].off;
        me.writeBigUInt64LE(la, base + D.layout.CustomData.f.layers.off); me.writeInt32LE(n, base + D.layout.CustomData.f.totlayer.off);
      }
      block('ME', 'Mesh', 1, me, meAt);
      block('DATA', 'CustomDataLayer', 1, lay('v', 0, mvAt), lv);
      block('DATA', 'MVert', o.verts.length, mv, mvAt);
      block('DATA', 'CustomDataLayer', 1, lay('p', 25, mpAt), lp);
      block('DATA', 'MPoly', o.faces.length, mp, mpAt);
      block('DATA', 'CustomDataLayer', 1, lay('l', 26, mlAt), ll);
      block('DATA', 'MLoop', nl, ml, mlAt);
      data = meAt;
    } else if (o.type === 'curve') {
      const cu = make('Curve'), cuAt = addr();
      put(cu, 'ID', 'name', 'CU' + o.name, D.layout.Curve.f.id.off);
      put(cu, 'Curve', 'ext2', o.bevel ?? 0.0005); put(cu, 'Curve', 'resolu', 4);
      const nus = o.splines.map(() => addr());
      cu.writeBigUInt64LE(nus[0], D.layout.Curve.f.nurb.off + D.layout.ListBase.f.first.off);
      block('CU', 'Curve', 1, cu, cuAt);
      o.splines.forEach((sp, i) => {
        const nu = make('Nurb'), bz = addr();
        put(nu, 'Nurb', 'next', nus[i + 1] || 0); put(nu, 'Nurb', 'type', 1); put(nu, 'Nurb', 'pntsu', sp.points.length); put(nu, 'Nurb', 'resolu', 4); put(nu, 'Nurb', 'bezt', bz);
        block('DATA', 'Nurb', 1, nu, nus[i]);
        block('DATA', 'BezTriple', sp.points.length, Buffer.concat(sp.points.map((p, k) => { const b = make('BezTriple'); put(b, 'BezTriple', 'vec', p.flat()); put(b, 'BezTriple', 'radius', sp.radius[k]); return b; })), bz);
      });
      data = cuAt;
    }
    const ob = make('Object');
    put(ob, 'ID', 'name', 'OB' + o.name, D.layout.Object.f.id.off);
    put(ob, 'Object', 'type', o.type === 'mesh' ? 1 : o.type === 'curve' ? 2 : 0);
    put(ob, 'Object', 'parent', o.parent ? obAddr.get(o.parent) : 0);
    put(ob, 'Object', 'data', data);
    put(ob, 'Object', 'obmat', o.matrix || [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    block('OB', 'Object', 1, ob, obAddr.get(o.name));
  }
  // collections, each with its objects
  const colls = [...new Set(objects.flatMap(o => o.collections || []))];
  for (const c of colls) {
    const members = objects.filter(o => (o.collections || []).includes(c)), links = members.map(() => addr());
    const gr = make('Collection');
    put(gr, 'ID', 'name', 'GR' + c, D.layout.Collection.f.id.off);
    gr.writeBigUInt64LE(links[0] || 0n, D.layout.Collection.f.gobject.off + D.layout.ListBase.f.first.off);
    block('GR', 'Collection', 1, gr);
    members.forEach((m, i) => { const l = make('CollectionObject'); put(l, 'CollectionObject', 'next', links[i + 1] || 0); put(l, 'CollectionObject', 'ob', obAddr.get(m.name)); block('DATA', 'CollectionObject', 1, l, links[i]); });
  }
  const head = b => { const h = Buffer.alloc(24); h.write(b.code.padEnd(4, '\0'), 0, 'latin1'); h.writeInt32LE(b.data.length, 4); h.writeBigUInt64LE(b.at, 8); h.writeInt32LE(b.sdna, 16); h.writeInt32LE(b.nr, 20); return h; };
  const parts = [Buffer.from('BLENDER-v305', 'latin1')];
  for (const b of blocks) parts.push(head(b), b.data);
  parts.push(head({ code: 'DNA1', data: D.buf, at: 0n, sdna: 0, nr: 1 }), D.buf, head({ code: 'ENDB', data: Buffer.alloc(0), at: 0n, sdna: 0, nr: 0 }));
  return Buffer.concat(parts);
}

// a zip of the entries ([name, Buffer]), deflated
export function zipOf(entries) {
  const crc32 = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return ~c >>> 0; };
  const loc = [], cd = []; let off = 0;
  for (const [name, data] of entries) {
    const comp = zlib.deflateRawSync(data), nm = Buffer.from(name);
    const hd = Buffer.alloc(30); hd.writeUInt32LE(0x04034b50, 0); hd.writeUInt16LE(20, 4); hd.writeUInt16LE(8, 8); hd.writeUInt32LE(crc32(data), 14); hd.writeUInt32LE(comp.length, 18); hd.writeUInt32LE(data.length, 22); hd.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc32(data), 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    loc.push(hd, nm, comp); cd.push(c, nm); off += 30 + nm.length + comp.length;
  }
  const dir = Buffer.concat(cd), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...loc, dir, end]);
}
