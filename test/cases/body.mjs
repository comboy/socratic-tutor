// Acceptance tests: Body (3D)
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { BIN, CODE, ENV, SPARE, assert, page, require, serveOwn, sleep, test } from '../lib/harness.mjs';

export default async function () {
  // The model's simplifier (components/body/server/simplify.js): edge collapse by quadric error. Until #258 it was vertex
  // clustering on a grid, which made stair steps and, where a wall is thinner than a grid cell (the
  // ventricles), let the inner and outer surfaces fall into each other and leave holes.
  await test('Body: the simplifier keeps the shape: a thin shell stays two closed surfaces, a sheet keeps its border, seams are welded (#258)', async () => {
    const { simplify, weld } = require(path.join(CODE, 'components', 'body', 'server', 'simplify.js'));
    // a sphere of radius r as rings, facing out (or in)
    const sphere = (r, rings, seg, inward = false, base = 0) => {
      const pos = [0, 0, r], tri = [];
      for (let i = 1; i < rings; i++) for (let j = 0; j < seg; j++) { const th = Math.PI * i / rings, ph = 2 * Math.PI * j / seg; pos.push(r * Math.sin(th) * Math.cos(ph), r * Math.sin(th) * Math.sin(ph), r * Math.cos(th)); }
      pos.push(0, 0, -r);
      const at = (i, j) => base + 1 + (i - 1) * seg + (j % seg), S = base + 1 + (rings - 1) * seg;
      const add = (a, b, c) => tri.push(...(inward ? [a, c, b] : [a, b, c]));
      for (let j = 0; j < seg; j++) { add(base, at(1, j), at(1, j + 1)); add(S, at(rings - 1, j + 1), at(rings - 1, j)); }
      for (let i = 1; i < rings - 1; i++) for (let j = 0; j < seg; j++) { add(at(i, j), at(i + 1, j), at(i + 1, j + 1)); add(at(i, j), at(i + 1, j + 1), at(i, j + 1)); }
      return { pos, tri };
    };
    // a heart-sized shell with a 1 mm wall: 30 mm out, 29 mm in, 79,600 triangles down to 2,000
    const out = sphere(30, 100, 200), inn = sphere(29, 100, 200, true, out.pos.length / 3);
    const shell = { pos: Float32Array.from([...out.pos, ...inn.pos]), tri: Uint32Array.from([...out.tri, ...inn.tri]) };
    const s = simplify(shell, 2000), nt = s.tri.length / 3;
    assert(nt <= 2000 && nt >= 1800, `to its budget: ${nt} triangles`);
    const rad = i => Math.hypot(s.pos[3 * i], s.pos[3 * i + 1], s.pos[3 * i + 2]);
    let outer = 0, inner = 0, astray = [];
    for (let i = 0; i < s.pos.length / 3; i++) { const r = rad(i); if (Math.abs(r - 30) < 0.3) outer++; else if (Math.abs(r - 29) < 0.3) inner++; else astray.push(r.toFixed(2)); }
    assert(!astray.length && outer > 100 && inner > 100, `every vertex on one of the two surfaces (outer ${outer}, inner ${inner}, off them: ${astray.slice(0, 5)})`);
    // closed: every edge between exactly two triangles; and no triangle turned over
    const uses = new Map();
    let flipped = 0;
    for (let t = 0; t < s.tri.length; t += 3) {
      const [a, b, c] = [s.tri[t], s.tri[t + 1], s.tri[t + 2]], P = k => [s.pos[3 * k], s.pos[3 * k + 1], s.pos[3 * k + 2]];
      for (const [u, v] of [[a, b], [b, c], [c, a]]) { const k = Math.min(u, v) + ',' + Math.max(u, v); uses.set(k, (uses.get(k) || 0) + 1); }
      const [pa, pb, pc] = [P(a), P(b), P(c)], e1 = pb.map((x, k) => x - pa[k]), e2 = pc.map((x, k) => x - pa[k]);
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], m = pa.map((x, k) => (x + pb[k] + pc[k]) / 3);
      const out = n[0] * m[0] + n[1] * m[1] + n[2] * m[2] > 0, onOuter = Math.hypot(...m) > 29.5;
      if (out !== onOuter) flipped++;
    }
    const open = [...uses.values()].filter(n => n !== 2).length;
    assert(!open && !flipped, `closed and facing the right way: ${open} edges not between two triangles, ${flipped} triangles turned over`);
    // an open sheet (a 100 mm square, gently curved): its border stays where it was
    const pos = [], tri = [], N = 60;
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) { const x = -50 + 100 * i / N, y = -50 + 100 * j / N; pos.push(x, y, 0.002 * (x * x + y * y)); }
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const a = i * (N + 1) + j, b = a + N + 1; tri.push(a, b, b + 1, a, b + 1, a + 1); }
    const sh = simplify({ pos: Float32Array.from(pos), tri: Uint32Array.from(tri) }, 400), border = new Map();
    for (let t = 0; t < sh.tri.length; t += 3) for (const [u, v] of [[0, 1], [1, 2], [2, 0]]) { const a = sh.tri[t + u], b = sh.tri[t + v], k = Math.min(a, b) + ',' + Math.max(a, b); border.set(k, (border.get(k) || 0) + 1); }
    const onEdge = i => Math.max(Math.abs(sh.pos[3 * i]), Math.abs(sh.pos[3 * i + 1])) > 49.9;
    const loose = [...border].filter(([, n]) => n === 1).flatMap(([k]) => k.split(',').map(Number)).filter(i => !onEdge(i));
    const corners = [[-50, -50], [50, -50], [-50, 50], [50, 50]].filter(([x, y]) => [...Array(sh.pos.length / 3).keys()].some(i => Math.abs(sh.pos[3 * i] - x) < 0.01 && Math.abs(sh.pos[3 * i + 1] - y) < 0.01));
    assert(sh.tri.length / 3 <= 400 && !loose.length && corners.length === 4, `the sheet's border kept: ${sh.tri.length / 3} triangles, ${loose.length} border vertices off the border, ${corners.length} corners`);
    // a mesh whose triangles each have their own corners (as parts meeting at a seam do) is welded
    // into one surface, so its normals are smooth across: a cube of 12 loose triangles has 8 corners
    const cube = [[0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1], [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]];
    const corner = k => [k & 1, (k >> 1) & 1, (k >> 2) & 1].map(v => v * 10);
    const loosePos = Float32Array.from(cube.flat().flatMap(corner)), w = weld({ pos: loosePos, tri: Uint32Array.from(cube.flat().map((_, i) => i)) });
    const kept = simplify({ pos: loosePos, tri: Uint32Array.from(cube.flat().map((_, i) => i)) }, 100);
    assert(w.pos.length === 24 && w.tri.length === 36 && kept.pos.length === 24 && kept.tri.length === 36, `welded: ${w.pos.length / 3} vertices, ${w.tri.length / 3} triangles; under its budget: ${kept.pos.length / 3}, ${kept.tri.length / 3}`);
  });
  // a downloaded OBJ is untrusted: one vertex shared by a huge fan made every collapse at it walk the
  // whole fan, so the work grew as the square (32,000 triangles took 52 s; a file within the limits,
  // hours). A star-shaped flat fan: its centre's edges are the cheapest and each is refused (a fold).
  await test('Body: the simplifier is not slowed to a halt by a vertex with a huge fan of triangles', async () => {
    const { simplify } = require(path.join(CODE, 'components', 'body', 'server', 'simplify.js'));
    const N = 60000, pos = [0, 0, 0], tri = [];
    for (let i = 0; i < N; i++) { const a = 2 * Math.PI * i / N, r = i % 2 ? 100 : 30; pos.push(Math.cos(a) * r, Math.sin(a) * r, 0); }
    for (let i = 0; i < N; i++) tri.push(0, 1 + i, 1 + (i + 1) % N);
    const t0 = Date.now(), s = simplify({ pos: Float32Array.from(pos), tri: Uint32Array.from(tri) }, 100), ms = Date.now() - t0;
    assert(ms < 20000 && s.tri.length / 3 <= 100, `${N} triangles to ${s.tri.length / 3} in ${ms} ms`);
  });

  // Notebook → Body (components/body/web/body.js): the model built by `bin/learn anatomy fetch` from a synthetic
  // BodyParts3D (a zip of a few boxes and its parts lists, written here: no test fetches anything),
  // in a home of its own with one topic about the body.
  await test('Body: anatomy fetch builds the model from the source, status and init per topic, the page draws and filters it', async () => {
    const bhome = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-body-')), src = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-bp3d-'));
    const benv = { ...ENV, LEARN_HOME: bhome, LEARN_PORT: SPARE[205] };
    const blearn = (...a) => execFileSync(process.execPath, [BIN, ...a], { env: benv, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
    // the source: OBJ boxes in a zip, as BodyParts3D's are (millimetres, +z up, -y front, +x the body's left)
    const box = (name, [cx, cy, cz], [sx, sy, sz]) => {
      const v = [], f = [];
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) v.push(`v ${cx + x * sx / 2} ${cy + y * sy / 2} ${cz + z * sz / 2}`);
      for (const q of [[1, 3, 4, 2], [5, 6, 8, 7], [1, 2, 6, 5], [3, 7, 8, 4], [1, 5, 7, 3], [2, 4, 8, 6]]) f.push(`f ${q[0]} ${q[1]} ${q[2]}`, `f ${q[0]} ${q[2]} ${q[3]}`);
      return `#\n# English name : ${name}\n#\n${v.join('\n')}\n${f.join('\n')}\n`;
    };
    const crc32 = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return ~c >>> 0; };
    const zip = (file, entries) => {
      const loc = [], cd = []; let off = 0;
      for (const [name, text] of entries) {
        const data = Buffer.from(text), comp = zlib.deflateRawSync(data), nm = Buffer.from(name);
        const hd = Buffer.alloc(30); hd.writeUInt32LE(0x04034b50, 0); hd.writeUInt16LE(20, 4); hd.writeUInt16LE(8, 8); hd.writeUInt32LE(crc32(data), 14); hd.writeUInt32LE(comp.length, 18); hd.writeUInt32LE(data.length, 22); hd.writeUInt16LE(nm.length, 26);
        const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc32(data), 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
        loc.push(hd, nm, comp); cd.push(c, nm); off += 30 + nm.length + comp.length;
      }
      const dir = Buffer.concat(cd), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(off, 16);
      fs.writeFileSync(path.join(src, file), Buffer.concat([...loc, dir, end]));
    };
    const parts = [['FJ1', 'left kidney', 'Left kidney', [60, -80, 1030], [50, 40, 110]], ['FJ2', 'right kidney', 'Right kidney', [-60, -80, 1020], [50, 40, 110]],
      ['FJ3', 'stomach', 'Stomach', [40, -150, 1100], [90, 60, 110]], ['FJ4', 'spleen', 'Spleen', [100, -60, 1090], [40, 30, 100]],
      ['FJ5', 'wall of ventricle', 'Wall of ventricle', [20, -130, 1220], [90, 80, 90]], ['FJ6', 'skin', 'Skin', [0, -100, 800], [420, 260, 1700]], ['FJ7', 'trachea', 'Trachea', [0, -100, 1340], [22, 18, 110]],
      ['FJ8', 'diaphragm', 'Diaphragm', [0, -110, 1150], [240, 150, 14]]];
    const list = rows => 'concept id\tname\telement file id\n' + rows.map(r => r.join('\t')).join('\n') + '\n';
    fs.writeFileSync(path.join(src, 'isa_element_parts.txt'), list(parts.flatMap(([fj, c]) => [['FMA0', c, fj], ['FMA1', 'organ', fj]])));
    fs.writeFileSync(path.join(src, 'partof_element_parts.txt'), list([['FMA2', 'heart', 'FJ5']]));
    // (an entry whose name tries to leave its folder is not one of the part files: never read, never written)
    zip('isa_BP3D_4.0_obj_99.zip', [...parts.map(([fj, , name, c, sz]) => [`isa_BP3D_4.0_obj_99/${fj}.obj`, box(name, c, sz)]), ['../../escape.obj', box('x', [0, 0, 0], [1, 1, 1])]]);
    zip('BodyParts3D_3.0_obj_99.zip', [['FMA7370', [60, -110, 1260]], ['FMA7371', [60, -100, 1180]], ['FMA7333', [-60, -110, 1260]], ['FMA7383', [-60, -130, 1200]], ['FMA7337', [-60, -100, 1170]]]
      .map(([id, c]) => [`BodyParts3D_3.0_obj_99/${id}.obj`, box('lobe', c, [80, 90, 100])]));
    // the topic: a glossary that names the kidney, the stomach and an alveolus (in a lung), and a map that links the heart to a skill
    const tdir = path.join(bhome, 'topics', 'body');
    fs.mkdirSync(tdir, { recursive: true });
    fs.writeFileSync(path.join(tdir, 'topic.json'), JSON.stringify({ title: 'The body', target: 4, skills: [{ id: '1', name: 'Organs', children: [{ id: '1.1', name: 'The heart', level: 2 }, { id: '1.2', name: 'The kidneys', level: 0 }] }] }));
    fs.writeFileSync(path.join(tdir, 'glossary.md'), '# Glossary\n\n## kidney\nnative: nerka\nskill: 1.2\nOne of two bean-shaped organs that filter the blood.\n\n## stomach\nskill: 1.1\nThe bag the food waits in.\n\n## alveolus\nskill: 1.1\nA tiny air sac of a lung.\n');
    fs.writeFileSync(path.join(tdir, 'map.json'), JSON.stringify({ title: 't', cols: 4, groups: [], nodes: [{ id: 'h', label: 'Heart', col: 0, row: 0, skill: '1.1' }], edges: [] }));
    const srv = serveOwn(benv);
    try {
      await srv.up(() => fetch(`http://localhost:${SPARE[205]}/api/ping`).then(r => r.ok).catch(() => false), 'body server');
      const B = `http://localhost:${SPARE[205]}`;
      // a component's browser files are served from its web/ and nothing else of its folder (components/README.md)
      const raw = p => new Promise(res => http.get({ host: '127.0.0.1', port: SPARE[205], path: p }, r => { let b = ''; r.on('data', c => b += c); r.on('end', () => res({ status: r.statusCode, body: b })); }));
      assert((await raw('/components/body/web/body3d.js')).body.includes('createViewer'), 'the component\'s browser file');
      for (const p of ['/components/body/component.js', '/components/body/server/anatomy.js', '/components/body/web/%2e%2e/server/anatomy.js', '/components/body/web/..%2fcomponent.js', '/components/nothing/web/x.js'])
        assert((await raw(p)).status === 404, 'served: ' + p);
      // before the fetch: no model, the page says how to get it; no anatomy.json, no Body tab
      assert((await fetch(B + '/anatomy/body.json')).status === 404, 'a model before the fetch');
      assert(/not fetched yet/.test(blearn('anatomy', 'status')), 'status before the fetch');
      await page.nav(`${B}/#/body/notebook/body`, 1500);
      assert(!(await page.eval(`[...document.querySelectorAll('.view .tab')].some(t => t.dataset.tab === 'body')`)), 'a Body tab without anatomy.json');
      let out = blearn('anatomy', 'init', 'body');
      assert(/ventricles 1\.1/.test(out) && fs.existsSync(path.join(tdir, 'anatomy.json')), 'init: ' + out);
      assert(JSON.parse(fs.readFileSync(path.join(tdir, 'anatomy.json'), 'utf8')).skills.ventricles?.[0] === '1.1', 'init links the map\'s Heart node to the heart');
      await page.nav(`${B}/#/body/notebook/body`, 1500);
      await page.waitFor(`/bin\\/learn anatomy fetch/.test(document.querySelector('.body-cmd')?.textContent || '')`, { timeout: 5000 });
      // the fetch
      out = blearn('anatomy', 'fetch', '--from', src);
      assert(/wrote \d+ organs/.test(out), 'fetch: ' + out);
      assert(!fs.existsSync(path.join(path.dirname(src), 'escape.obj')) && !fs.existsSync(path.join(bhome, '..', 'escape.obj')), 'an entry outside its folder was written');
      // what the part files inflate to, all together, is capped (one is capped by itself): a source that is a zip bomb stops
      const bomb = execFileSync(process.execPath, ['-e', `const A = require(${JSON.stringify(path.join(CODE, 'components', 'body', 'server', 'anatomy.js'))});
        (async () => { const s = await A.opener(${JSON.stringify(src)}, A.ZIP), ix = await A.zipIndex(s);
          try { await A.zipRead(s, ix, null, { max: 600 }); console.log('read it all'); } catch (e) { console.log(e.message); } finally { s.close(); } })()`], { env: benv, encoding: 'utf8' });
      assert(/more than \d+ MB uncompressed/.test(bomb), 'the cap on all the part files: ' + bomb);
      assert(/^cache\/$/m.test(fs.readFileSync(path.join(bhome, '.gitignore'), 'utf8')), 'the cache is not gitignored in the data home');
      const meta = JSON.parse(fs.readFileSync(path.join(bhome, 'cache', 'anatomy', 'body.json'), 'utf8'));
      // a source that changed under its address (here: a part's line gone from the lists) gives fewer organs: the model here is kept
      const src2 = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-bp3d-'));
      for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(src2, f));
      fs.writeFileSync(path.join(src2, 'isa_element_parts.txt'), fs.readFileSync(path.join(src, 'isa_element_parts.txt'), 'utf8').split('\n').filter(l => !/\tspleen\t/.test(l)).join('\n'));
      let poorer = '';
      try { blearn('anatomy', 'fetch', '--from', src2); } catch (e) { poorer = String(e.stderr || e.message); }
      fs.rmSync(src2, { recursive: true, force: true });
      assert(/kept that one/.test(poorer) && /spleen/.test(poorer) && fs.readFileSync(path.join(bhome, 'cache', 'anatomy', 'body.json'), 'utf8') === JSON.stringify(meta, null, 1), 'a poorer model replaced the one there: ' + poorer);
      const ids = meta.organs.map(o => o.id);
      for (const id of ['kidney-left', 'kidney-right', 'stomach', 'spleen', 'ventricles', 'skin', 'trachea', 'lung-left', 'lung-right', 'thyroid']) assert(ids.includes(id), `no ${id} in the model: ${ids}`);
      assert(meta.credit.license === 'CC BY 4.0' && /DBCLS|Database Center/.test(meta.credit.by), 'the credit');
      const lung = meta.organs.find(o => o.id === 'lung-left');
      assert(lung.box[2] > 1110 && lung.box[2] < 1118, 'the lungs from release 3.0 are moved by the fit (their lowest point 1130 before): ' + lung.box);
      // status: covered by name (kidney, stomach), by a thing inside (alveolus: the lungs), by a linked skill (the heart, level 2)
      let st = JSON.parse(blearn('anatomy', 'status', 'body', '--json')).topics[0];
      for (const id of ['kidney-left', 'stomach', 'lung-left', 'ventricles']) assert(st.covered.includes(id), `${id} not covered: ${st.covered}`);
      assert(!st.covered.includes('spleen') && st.fresh.length === st.covered.length && !st.problems.length, 'status: ' + JSON.stringify(st));
      blearn('anatomy', 'status', 'body', '--mark');
      st = JSON.parse(blearn('anatomy', 'status', 'body', '--json')).topics[0];
      assert(st.fresh.length === 0, 'marked organs still new: ' + st.fresh);
      // a bad link in anatomy.json is reported, by status and by check
      const links = JSON.parse(fs.readFileSync(path.join(tdir, 'anatomy.json'), 'utf8'));
      fs.writeFileSync(path.join(tdir, 'anatomy.json'), JSON.stringify({ ...links, terms: { spleen: ['no such term'], nowhere: ['kidney'] } }));
      st = JSON.parse(blearn('anatomy', 'status', 'body', '--json')).topics[0];
      assert(st.problems.some(p => /no such term/.test(p)) && st.problems.some(p => /no organ "nowhere"/.test(p)), 'problems: ' + st.problems);
      assert(/anatomy\.json.*no such term/.test(blearn('check', 'body')), 'bin/learn check says nothing of anatomy.json');
      // a link that is not a list counts for nothing and is reported (the page and status work out coverage from it: a throw
      // there left the page on "Loading"); a chapter's skill counts as the mean of its skills, as the page reckons it
      fs.writeFileSync(path.join(tdir, 'anatomy.json'), JSON.stringify({ ...links, terms: { spleen: 'kidney' }, skills: { spleen: ['1'], skull: '1.1' } }));
      st = JSON.parse(blearn('anatomy', 'status', 'body', '--json')).topics[0];
      assert(st.problems.some(p => /terms\.spleen should be a list/.test(p)) && st.problems.some(p => /skills\.skull should be a list/.test(p)) && st.covered.includes('spleen') && !st.covered.includes('skull'), 'not lists: ' + JSON.stringify(st));
      // JSON that doesn't parse: the file is there (no "init"), its problem is said, --mark doesn't write over it
      fs.writeFileSync(path.join(tdir, 'anatomy.json'), '{ "terms": ');
      st = JSON.parse(blearn('anatomy', 'status', 'body', '--json')).topics[0];
      assert(st.has && st.problems.some(p => /^anatomy\.json:/.test(p)), 'bad JSON: ' + JSON.stringify(st));
      let markErr = '';
      try { blearn('anatomy', 'status', 'body', '--mark'); } catch (e) { markErr = String(e.stderr || e.message); }
      assert(/anatomy\.json/.test(markErr) && !/anatomy init/.test(markErr), '--mark on a bad anatomy.json: ' + markErr);
      assert(fs.readFileSync(path.join(tdir, 'anatomy.json'), 'utf8') === '{ "terms": ', 'mark wrote over a bad anatomy.json');
      fs.writeFileSync(path.join(tdir, 'anatomy.json'), JSON.stringify(links));
      // the server sends the model gzipped to whoever takes it
      const r = await fetch(B + '/anatomy/body.bin', { headers: { 'accept-encoding': 'gzip' } });
      assert(r.ok && (await r.arrayBuffer()).byteLength === meta.bytes, 'body.bin');
      // the page
      await page.nav(`${B}/#/body/notebook/body`, 2000);
      await page.waitFor(`document.querySelector('.body-canvas') && document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      const rows = () => page.eval(`[...document.querySelectorAll('.body-organ')].map(b => b.dataset.organ + (b.classList.contains('fog') ? ':fog' : ''))`);
      let rs = await rows();
      assert(rs.includes('kidney-left') && rs.includes('stomach') && rs.includes('lung-left') && rs.includes('skin') && !rs.some(x => x.startsWith('spleen')), 'covered only: ' + rs);
      // drawn: the middle of the picture is not the background
      const drawn = () => page.eval(`(() => { const c = document.querySelector('.body-canvas'), g = c.getContext('webgl'), p = new Uint8Array(4 * 9); let n = 0;
        for (const [fx, fy] of [[.5, .5], [.45, .55], [.55, .45]]) { g.readPixels(Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1, g.RGBA, g.UNSIGNED_BYTE, p); n += p[3] > 0 ? 1 : 0; } return n; })()`);
      assert(await drawn() > 0, 'nothing drawn in the middle of the picture');
      // a click on an organ in the picture names it, with its glossary term linked
      const at = await page.eval(`(() => { const v = document.querySelector('.body-canvas'); const r = v.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`);
      let picked = null;
      for (let i = 0; i < 40 && !picked; i++) {
        const x = at[0] + at[2] * (0.3 + 0.4 * ((i * 7) % 10) / 10), y = at[1] + at[3] * (0.2 + 0.6 * ((i * 3) % 10) / 10);
        await page.mouse('mousePressed', x, y, { clickCount: 1 }); await page.mouse('mouseReleased', x, y, { clickCount: 1 }); await sleep(120);
        picked = await page.eval(`document.querySelector('.body-card:not([hidden]) .body-card-name')?.textContent || null`);
      }
      assert(picked, 'no organ picked by clicking the picture');
      await page.eval(`document.querySelector('.body-organ[data-organ="kidney-left"]').click()`); await sleep(400);
      const card = await page.eval(`(() => { const c = document.querySelector('.body-card'); return { hidden: c.hidden, name: c.querySelector('.body-card-name')?.textContent, native: c.querySelector('.native-name')?.textContent, page: c.querySelector('[data-act="page"]')?.getAttribute('href') }; })()`);
      assert(!card.hidden && card.name === 'Left kidney' && /nerka/.test(card.native || '') && /#\/body\/wiki\/term\/kidney$/.test(card.page || ''), 'the card: ' + JSON.stringify(card));
      await page.eval(`document.querySelector('.body-organ[data-organ="lung-left"]').click()`); await sleep(400);
      assert(/alveolus/.test(await page.eval(`document.querySelector('.body-card').innerText`)) && await page.eval(`!!document.querySelector('.body-card .body-approx-note')`), 'the lung: covered through alveolus, marked approximate');
      // everything: the rest in pale grey; a system off hides its organs
      await page.eval(`document.querySelector('.body-mode [data-mode="all"]').click()`); await sleep(300);
      rs = await rows();
      assert(rs.includes('spleen:fog') && rs.includes('kidney-left'), 'everything: ' + rs);
      await page.eval(`document.querySelector('[data-system="kidneys"] input').click()`); await sleep(300);
      assert(!(await rows()).some(x => x.startsWith('kidney')), 'kidneys switched off');
      await page.shot('body-desk');
      // the choice is kept; a message arriving does not redraw the picture (a turned view stays turned)
      await page.eval(`window.__bodyCanvas = document.querySelector('.body-canvas')`);
      fs.appendFileSync(path.join(tdir, 'glossary.md'), '\n## spleen\nskill: 1.1\nAn organ that filters the blood.\n');
      await page.waitFor(`document.querySelector('.body-mode [data-mode="all"]').classList.contains('on') && [...document.querySelectorAll('.body-organ')].some(b => b.dataset.organ === 'spleen' && !b.classList.contains('fog'))`, { timeout: 6000 });
      assert(await page.eval(`window.__bodyCanvas === document.querySelector('.body-canvas')`), 'the picture was rebuilt for a glossary change');
      await page.eval(`document.querySelector('[data-system="kidneys"] input').click()`); await sleep(200);
      // ---- views (#256): the topic's own (anatomy.json "views", linked to a skill), the ready-made ones, "only" on a system
      const withViews = { ...links, views: [{ id: 'kidneys-back', name: 'Where the kidneys sit', skills: ['1.2'], show: ['kidneys', 'spine'], faint: ['rib-cage'], hl: ['kidney-left', 'kidney-right'], from: 'back' }] };
      fs.writeFileSync(path.join(tdir, 'anatomy.json'), JSON.stringify(withViews));
      st = JSON.parse(blearn('anatomy', 'status', 'body', '--json')).topics[0];
      assert(!st.problems.length, 'a good view reported: ' + st.problems);
      assert(/kidneys-back\s+Where the kidneys sit\s+\[skill 1\.2\]/.test(blearn('anatomy', 'views', 'body')) && /heart-inside/.test(blearn('anatomy', 'views', 'body')), 'anatomy views');
      fs.writeFileSync(path.join(tdir, 'anatomy.json'), JSON.stringify({ ...links, views: [{ id: 'bad view', show: ['nowhere'], skills: ['9'] }] }));
      st = JSON.parse(blearn('anatomy', 'status', 'body', '--json')).topics[0];
      for (const w of [/lowercase letters/, /no name/, /no organ or system "nowhere"/, /no skill 9/]) assert(st.problems.some(p => w.test(p)), `bad view: ${w} not in ${st.problems}`);
      fs.writeFileSync(path.join(tdir, 'anatomy.json'), JSON.stringify(withViews));
      // the tab offers the topic's view first (it follows the file without a reload), the ready-made ones after
      // (it may still be on the version before, the bad view's)
      const offered = await page.waitFor(`(() => { const v = [...document.querySelectorAll('.body-view')].map(b => b.dataset.view); return v[0] === 'kidneys-back' && v; })()`, { timeout: 10000 });
      assert(offered[0] === 'kidneys-back' && offered.includes('heart-inside') && offered.includes('organs-side'), 'views offered: ' + offered);
      // (waited for: the list is drawn again when the file's change arrives)
      await page.waitFor(`document.querySelector('.body-view[data-view="kidneys-back"]')?.getAttribute('href') === '#/body/notebook/body/kidneys-back'`, { timeout: 4000 });
      // one click: just that view; its address; its name over the picture; the list is its organs; the learner's own choice is not shown as on
      await page.eval(`document.querySelector('.body-view[data-view="kidneys-back"]').click()`); await sleep(500);
      const inView = await page.eval(`({ hash: location.hash, bar: document.querySelector('.body-viewbar:not([hidden])')?.innerText || '', rows: [...document.querySelectorAll('.body-organ')].map(b => b.dataset.organ), mode: document.querySelectorAll('.body-mode .on').length, on: document.querySelector('.body-view.on')?.dataset.view })`);
      assert(inView.hash === '#/body/notebook/body/kidneys-back' && /Where the kidneys sit/.test(inView.bar) && /not in this model/.test(inView.bar) && inView.on === 'kidneys-back' && !inView.mode, 'in the view: ' + JSON.stringify(inView));
      assert(inView.rows.includes('kidney-left') && inView.rows.includes('kidney-right') && !inView.rows.includes('stomach') && !inView.rows.includes('spleen'), 'the view\'s organs: ' + inView.rows);
      assert(await drawn() > 0, 'nothing drawn in the view');
      await page.shot('body-view');
      // leaving it gives back the learner's own choice (everything, as they left it)
      await page.eval(`document.querySelector('[data-act="leave-view"]').click()`); await sleep(400);
      const left = await page.eval(`({ hash: location.hash, bar: !document.querySelector('.body-viewbar').hidden, all: document.querySelector('.body-mode [data-mode="all"]').classList.contains('on'), rows: [...document.querySelectorAll('.body-organ')].map(b => b.dataset.organ) })`);
      assert(left.hash === '#/body/notebook/body' && !left.bar && left.all && left.rows.includes('stomach'), 'left the view: ' + JSON.stringify(left));
      // "only" on a system: that system and nothing else (what the learner did by switching everything else off)
      await page.eval(`document.querySelector('[data-only="heart"]').click()`); await sleep(400);
      const only = await page.eval(`({ hash: location.hash, rows: [...document.querySelectorAll('.body-organ')].map(b => b.dataset.organ) })`);
      assert(only.hash === '#/body/notebook/body/heart' && only.rows.includes('ventricles') && !only.rows.includes('stomach') && !only.rows.includes('kidney-left'), 'only the heart: ' + JSON.stringify(only));
      // ---- one organ (#317): the eye on its row hides it, "only" shows it alone with what is around it see-through, and the way back
      const eyeOf = id => page.eval(`document.querySelector('[data-eye="${id}"]').click()`).then(() => sleep(300));
      const now = () => page.eval(`({ hash: decodeURIComponent(location.hash), bar: document.querySelector('.body-gone:not([hidden])')?.innerText || '', gone: [...document.querySelectorAll('.body-organ.gone')].map(b => b.dataset.organ).join(), on: document.querySelector('.body-organ.on')?.dataset.organ || '',
        card: document.querySelector('.body-card:not([hidden]) .body-card-name')?.textContent || '', view: document.querySelector('.body-viewbar:not([hidden]) .body-viewbar-name')?.textContent || '' })`);
      const box = id => page.eval(`(() => { const x = document.querySelector('[data-system="${id}"] input'); return x.indeterminate ? 'some' : x.checked ? 'all' : 'none'; })()`);
      const act = a => page.eval(`document.querySelector('[data-act="${a}"]').click()`).then(() => sleep(300));
      // the organ under a click in the middle of the picture, and the card put away again
      const hit = async () => { await page.click('.body-canvas'); await sleep(200); const n = await now(); if (n.on) { await page.eval(`document.querySelector('.body-card-h .icon-btn').click()`); await sleep(150); } return n.on; };
      await page.eval(`localStorage.removeItem('learn:bodyHidden')`);
      await page.nav(`${B}/#/body/notebook/body`, 1500);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      await page.eval(`document.querySelector('.body-organ[data-organ="stomach"]').click()`); await sleep(500);
      await page.eval(`document.querySelector('.body-card-h .icon-btn').click()`); await sleep(200);
      assert(await hit() === 'stomach', 'the stomach in the middle of the picture');
      await eyeOf('stomach');
      let one = await now();
      const kept = await page.eval(`(() => { const s = document.querySelector('.body-side'); s.scrollTop = 120; const a = s.scrollTop, eye = id => document.querySelector('[data-eye="' + id + '"]').click(); eye('kidney-left'); eye('kidney-left'); return [a, s.scrollTop, document.activeElement.dataset.eye]; })()`);
      assert(kept[0] > 0 && kept[0] === kept[1] && kept[2] === 'kidney-left', 'an eye pressed moved the list, or lost the focus: ' + kept);
      assert(one.gone === 'stomach' && /Hidden:\s*Stomach\s*Show all/.test(one.bar) && await box('gut') === 'none' && one.hash === '#/body/notebook/body', 'the stomach hidden: ' + JSON.stringify(one) + await box('gut'));
      assert(await hit() !== 'stomach', 'a hidden organ still catches clicks');
      assert(await page.eval(`document.querySelector('[data-eye="stomach"]').getAttribute('aria-pressed')`) === 'false', 'its eye says so');
      await page.shot('body-hidden');
      // kept over a reload and through a view, which shows its own organs; the system's half-on switch, the chip and Show all each bring it back
      await page.nav(`${B}/#/body/notebook/body/gut`, 1500);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      one = await now(); assert(!one.gone && !one.bar, 'a view shows its organs, hidden by the learner or not: ' + JSON.stringify(one));
      // hidden in a view: in its address, the view still the one on, gone when it is left
      await eyeOf('stomach');
      one = await now(); assert(one.hash === '#/body/notebook/body/gut?hide=stomach' && one.gone === 'stomach' && /Stomach/.test(one.bar) && await page.eval(`document.querySelector('[data-only="gut"]').classList.contains('on')`), 'hidden in a view: ' + JSON.stringify(one));
      await page.nav(`${B}/#/body/wiki`, 600); await page.nav(`${B}/#/body/notebook/body/${encodeURIComponent('gut?hide=stomach')}`, 1500);
      await page.waitFor(`!!document.querySelector('.body-organ.gone')`, { timeout: 8000 });
      await act('show-all'); one = await now(); assert(one.hash === '#/body/notebook/body/gut' && !one.gone && !one.bar, 'shown again in the view: ' + JSON.stringify(one));
      await act('leave-view'); one = await now(); assert(one.gone === 'stomach' && /Stomach/.test(one.bar), 'the learner\'s own choice, back from the view: ' + JSON.stringify(one));
      await page.eval(`document.querySelector('[data-system="gut"] input').click()`); await sleep(300);
      one = await now(); assert(!one.gone && !one.bar && await box('gut') === 'all', 'the system pressed: ' + JSON.stringify(one));
      await eyeOf('kidney-left'); one = await now(); assert(one.gone === 'kidney-left' && await box('kidneys') === 'some', 'one of a pair hidden, the other not, its system half on: ' + one.gone);
      await page.eval(`document.querySelector('[data-system="kidneys"] input').click()`); await sleep(300); one = await now(); assert(!one.gone && await box('kidneys') === 'all', 'a half-on system pressed shows all of it');
      await eyeOf('kidney-left');
      await page.eval(`document.querySelector('[data-back="kidney-left"]').click()`); await sleep(300); one = await now(); assert(!one.gone && !one.bar, 'its chip brings it back');
      // the card's own: Hide this puts it out of the way; Only this, then Show the rest, gives back the view it was pressed in and the same camera
      await page.eval(`document.querySelector('.body-organ[data-organ="stomach"]').click()`); await sleep(300);
      await act('hide'); one = await now(); assert(one.gone === 'stomach' && !one.card, 'Hide this: ' + JSON.stringify(one));
      // (its name in the list, pressed: the learner wants to see it)
      await page.eval(`document.querySelector('.body-organ[data-organ="stomach"]').click()`); await sleep(300);
      one = await now(); assert(!one.gone && one.card === 'Stomach', 'a hidden organ\'s row: ' + JSON.stringify(one));
      await eyeOf('stomach');
      await page.eval(`document.querySelector('[data-system="gut"] .body-only[data-only="stomach"]').click()`); await sleep(500);
      one = await now(); assert(one.hash === '#/body/notebook/body/stomach' && one.view === 'Stomach' && one.card === 'Stomach' && !one.gone, 'only the stomach, though it was hidden: ' + JSON.stringify(one));
      assert(await page.eval(`/Show the rest/.test(document.querySelector('[data-act="only"]').textContent)`), 'the way back on its card');
      await page.shot('body-only-organ');
      await act('only'); one = await now(); assert(one.hash === '#/body/notebook/body' && one.gone === 'stomach', 'the rest again: ' + JSON.stringify(one));
      await act('show-all');
      await page.eval(`document.querySelector('[data-only="kidneys"]').click()`); await sleep(400);
      await page.eval(`document.querySelector('.body-organ[data-organ="kidney-left"]').click()`); await sleep(300);
      const pic = () => page.eval(`(() => { const c = document.querySelector('.body-canvas'), g = c.getContext('webgl'), p = new Uint8Array(4 * c.width * c.height); g.readPixels(0, 0, c.width, c.height, g.RGBA, g.UNSIGNED_BYTE, p); let n = 0; for (const x of p) n = (n * 31 + x) >>> 0; return n; })()`);
      await page.eval(`document.querySelector('[data-view="left"]').click()`); await sleep(500);
      const pic0 = await pic();
      await act('only'); assert(await pic() !== pic0, 'only this changed nothing in the picture'); one = await now(); assert(one.hash === '#/body/notebook/body/kidney-left' && one.card === 'Left kidney', 'only this, from a view: ' + JSON.stringify(one));
      await act('only'); one = await now(); assert(one.hash === '#/body/notebook/body/kidneys' && one.card === 'Left kidney', 'back in the view it was pressed in: ' + JSON.stringify(one));
      await sleep(500); assert(await pic() === pic0, 'the picture before, turned as it was, did not come back');
      await act('leave-view');
      // one organ opened by a link: no picture before it, so the rest comes back with the whole body, not up close to where it was
      const span = () => page.eval(`(() => { const c = document.querySelector('.body-canvas'), g = c.getContext('webgl'), p = new Uint8Array(4 * c.width * c.height); g.readPixels(0, 0, c.width, c.height, g.RGBA, g.UNSIGNED_BYTE, p);
        let top = 0, foot = 0; const at = y => { const o = 4 * y * c.width, b = [p[o], p[o + 1], p[o + 2]]; for (let x = 0; x < c.width; x++) for (let k = 0; k < 3; k++) if (Math.abs(p[o + 4 * x + k] - b[k]) > 6) return true; return false; };
        while (foot < c.height && !at(foot)) foot++; while (top < c.height && !at(c.height - 1 - top)) top++; return [top / c.height, foot / c.height]; })()`);
      for (const back of ['only', 'leave-view']) {
        await page.nav(`${B}/#/body/wiki`, 500); await page.nav(`${B}/#/body/notebook/body/kidney-left`, 1200);
        await page.waitFor(`document.querySelector('.body-card:not([hidden]) .body-card-name')?.textContent === 'Left kidney'`, { timeout: 8000 }); await sleep(1300);
        const near = await span();
        await act(back); await sleep(400);
        if (back === 'only') await page.eval(`document.querySelector('.body-card-h .icon-btn').click()`);
        const far = await span(); one = await now();
        assert(near.some(x => x < 0.01) && far.every(x => x > 0.01) && one.hash === '#/body/notebook/body', `${back}, from an organ opened by its link: the body reached ${near} from the edges, then ${far}`);
      }
      // ---- the model on its way: slow is not stuck, stuck is said with a way to ask again, and nothing asks by itself
      const text = () => page.eval(`document.querySelector('.body-page')?.innerText || ''`), stuck = () => page.eval(`!!document.querySelector('.body-stuck:not([hidden])')`);
      const started = () => page.waitFor(`window.__asked?.length > 0`, { timeout: 20000 });
      const slow = async () => {
        await page.nav(`${B}/?slow=${Math.random()}#/body/wiki`, 1200);
        await page.waitFor(`document.readyState === 'complete' && !!document.querySelector('#center')?.children.length`, { timeout: 20000 });   // (on a busy machine the page may not be up yet)
        await page.eval(`import('/components/body/web/load.js').then(m => { m.patience.ms = 1500;
          const real = window.fetch; window.__asked = []; window.__real = false;
          window.fetch = (u, o) => { if (!/body\\.bin/.test(u)) return real(u, o); window.__asked.push(o?.cache || ''); if (window.__real) return real(u, o);
            return real(u, o).then(r => r.arrayBuffer()).then(b => new Response(new ReadableStream({ start(c) { window.__c = c; window.__b = new Uint8Array(b); window.__at = 0; o.signal.addEventListener('abort', () => c.error(new Error('dropped'))); } }))); };
          window.__give = n => { window.__c.enqueue(window.__b.slice(window.__at, window.__at + n)); window.__at += n; if (window.__at >= window.__b.length) window.__c.close(); };
          location.hash = '#/body/notebook/body'; })`);
        await started(); await page.waitFor(`!!window.__c`, { timeout: 20000 });
      };
      await slow();
      for (let i = 0; i < 5; i++) { await page.eval(`window.__give(100)`); await sleep(700); assert(!(await stuck()), 'a slow load that still delivers called stuck, piece ' + i); }
      // (the topic changing meanwhile does not start it over)
      fs.appendFileSync(path.join(tdir, 'glossary.md'), '\n');
      await page.waitFor(`!!document.querySelector('.body-stuck:not([hidden])')`, { timeout: 6000 });
      await page.shot('body-stuck');
      await sleep(1500); assert((await page.eval(`window.__asked.length`)) === 1, 'it asked again by itself');
      await page.eval(`window.__give(1e9)`);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      await slow(); await page.waitFor(`!!document.querySelector('.body-stuck:not([hidden])')`, { timeout: 6000 });
      await page.eval(`window.__real = true; document.querySelector('.body-stuck [data-act="load-again"]').click()`);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      assert((await page.eval(`window.__asked.join()`)) === ',reload', 'asked again past the cache: ' + await page.eval(`window.__asked.join()`));
      // the tab left while it is stuck and opened again: a new request, not a wait on the dead one
      await slow(); await page.waitFor(`!!document.querySelector('.body-stuck:not([hidden])')`, { timeout: 6000 });
      await page.eval(`window.__real = true; location.hash = '#/body/wiki'`); await sleep(500);
      await page.eval(`location.hash = '#/body/notebook/body'`);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      // the bytes come with their length: in chunks without one, the end of some loads never came out of Chrome's fetch
      for (const enc of ['gzip', 'identity']) {
        const len = await new Promise((ok, no) => http.get(`${B}/anatomy/body.bin`, { headers: { 'accept-encoding': enc } }, r => { let n = 0; r.on('data', d => n += d.length).on('end', () => ok([Number(r.headers['content-length']), n, r.headers['content-encoding'] || 'identity'])); }).on('error', no));
        assert(len[0] === len[1] && len[0] > 0 && len[2] === enc, `the model's length, ${enc}: ${len}`);
      }
      // cut short: said, and asked again
      await slow(); await page.eval(`window.__give(100); window.__c.close()`);
      await page.waitFor(`/Could not load the body model/.test(document.querySelector('.body-page')?.innerText || '')`, { timeout: 6000 });
      assert(/shorter than/.test(await text()) && (await page.eval(`window.__asked.length`)) === 1, 'a file cut short: ' + await text());
      await page.eval(`window.__real = true; document.querySelector('[data-act="load-again"]').click()`);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      // a view's own hide= (anatomy.json, a lesson's link): Show all undoes it, and hiding all a view brings forward leaves the rest pale
      const AN = await import(path.join(CODE, 'components', 'body', 'web', 'anatomy.js'));
      const hides = { views: [{ id: 'open-gut', name: 'x', show: ['gut'], hl: ['liver'], hide: ['small-intestine'] }] };
      const rv = AN.resolveView('open-gut', hides).view;
      assert(rv.hide.join() === 'small-intestine' && rv.show.includes('small-intestine') && !AN.resolveView('open-gut?hide=', hides).view.hide.length && AN.resolveView('open-gut?hide=liver', hides).view.hl.join() === 'liver', 'hide= in a view: ' + JSON.stringify(rv));
      assert(!AN.linkProblems(hides, [], null).length && /leaves nothing/.test(AN.resolveView('liver?show=liver&hide=liver').problems.map(p => p.why).join()) && /hide: no organ or system "livr"/.test(AN.resolveView('gut?hide=livr').problems.map(p => p.why).join()), 'hide= checked');
      assert(AN.refWith('a?step=2&hide=b', { hide: null }) === 'a?step=2' && AN.refWith('kidney-left,kidney-right', { hide: 'spine,skull' }) === 'kidney-left,kidney-right?hide=spine,skull', 'refWith');
      // a cut: from the side, the ventricles with their front half cut away are half as wide on screen
      const red = () => page.eval(`(() => { const c = document.querySelector('.body-canvas'), g = c.getContext('webgl'), w = c.width, row = new Uint8Array(4 * w); g.readPixels(0, Math.floor(c.height / 2), w, 1, g.RGBA, g.UNSIGNED_BYTE, row);
        let n = 0; for (let i = 0; i < w; i++) if (row[4 * i] - row[4 * i + 1] > 40) n++; return n; })()`);
      await page.nav(`${B}/#/body/notebook/body/${encodeURIComponent('?show=ventricles&from=left')}`, 1500);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 }); await sleep(400);
      const whole = await red();
      await page.nav(`${B}/#/body/notebook/body/${encodeURIComponent('?show=ventricles&from=left&cut=front')}`, 1500);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 }); await sleep(400);
      const halved = await red();
      assert(whole > 40 && halved > whole * 0.3 && halved < whole * 0.7, `the cut: ${whole} red pixels across the middle, ${halved} with the front half cut away`);
      // only the male body built (an install that never fetched the female): no switch, and a lesson's view about her says why it is empty
      await page.nav(`${B}/#/body/notebook/body/uterus`, 1500);
      await page.waitFor(`/Uterus/.test(document.querySelector('.body-viewbar:not([hidden])')?.innerText || '')`, { timeout: 8000 });
      const her = await page.eval(`({ which: !!document.querySelector('.body-which'), note: document.querySelector('.body-viewbar-other')?.textContent || '' })`);
      assert(!her.which && /female body, which is not on this computer: bin\/learn anatomy fetch/.test(her.note), 'a view about the female body on a male-only install: ' + JSON.stringify(her));
      // ---- several parts together (#324): what the search finds is added to what is shown, a chip each; commas find several at once
      const severalParts = async find => {
        const at = () => page.eval(`({ hash: decodeURIComponent(location.hash).replace('#/body/notebook/body', ''), chips: [...document.querySelectorAll('.body-pick')].map(x => x.innerText.trim() + (x.classList.contains('gone') ? ' (hidden)' : '')).join(), card: document.querySelector('.body-card:not([hidden]) .body-card-name')?.textContent || '',
          full: [...document.querySelectorAll('.body-organ:not(.fog):not(.gone)')].map(b => b.dataset.organ).filter(x => x !== 'skin').filter((x, i, a) => a.indexOf(x) === i).sort().join() })`);
        const is = (a, hash, chips, what) => assert(a.hash === hash && a.chips === chips, `${what}: ${JSON.stringify(a)}`);
        const drop = async id => { await page.click(`.body-pick[data-pick="${id}"] .body-pick-x`); await sleep(300); };
        // (the box as it was left by the test before: unticked, and still so)
        let f = await find('stomach'); assert(await page.eval(`!document.querySelector('.body-find-keep input').checked`), 'the tick is not kept');
        await page.click('.body-find-keep input');
        await page.key('Escape'); await page.click('.body-views [data-view="back"]'); await sleep(200);   // (the results lie over the buttons)
        await find('stomach'); await page.key('Enter'); await sleep(500);
        let a = await at(); is(a, '/kidney-left,kidney-right,stomach', 'Kidneys,Stomach', 'the stomach with the kidneys');
        // (seen from the back, as they had turned it: pressing Back changes nothing, pressing Front does)
        await sleep(1300);
        const seen = await pic(), side = async x => { await page.eval(`document.querySelector('.body-views [data-view="${x}"]').click()`); await sleep(400); return pic(); };
        assert(await side('back') === seen && await side('front') !== seen, 'adding a part turned the picture');
        assert(a.card === 'Stomach' && a.full === 'kidney-left,kidney-right,stomach', 'all three in colour, the card of the one just found: ' + JSON.stringify(a));
        // commas: the ones before the last at their best match, said over the results; the last one as usual
        f = await find('lungs, diaphr');
        assert(/Together with: Lungs/.test(f.text) && f.rows[0] === 'diaphragm' && f.on === 'diaphragm', 'a list: ' + JSON.stringify(f));
        await page.shot('body-find-several');
        await page.key('Enter'); await sleep(500);
        a = await at(); is(a, '/kidney-left,kidney-right,stomach,lung-left,lung-right,diaphragm', 'Kidneys,Stomach,Lungs,Diaphragm', 'added by a list');
        await sleep(1300); await page.shot('body-several');
        await drop('lung-left,lung-right'); await drop('diaphragm');
        a = await at(); is(a, '/kidney-left,kidney-right,stomach', 'Kidneys,Stomach', 'chips pressed away');
        // the list's end not typed yet, a word that is nothing: said, the rest shown
        f = await find('gizzard, liver, '); assert(/“gizzard” is not in this model: left out/.test(f.text) && f.rows.join() === 'liver', 'a word left out: ' + JSON.stringify(f));
        await page.key('Escape'); await page.key('Escape');
        // hidden with the eye: still picked, its chip struck through and bringing it back; found again, it shows
        await page.eval(`document.querySelector('[data-eye="stomach"]').click()`); await sleep(300);
        is(await at(), '/kidney-left,kidney-right,stomach?hide=stomach', 'Kidneys,Stomach (hidden)', 'hidden');
        await page.click('.body-pick[data-pick="stomach"] .body-pick-go'); await sleep(300); is(await at(), '/kidney-left,kidney-right,stomach', 'Kidneys,Stomach', 'shown by its chip');
        await page.eval(`document.querySelector('[data-eye="stomach"]').click()`); await sleep(300);
        await find('stomach'); await page.key('Enter'); await sleep(400); is(await at(), '/kidney-left,kidney-right,stomach', 'Kidneys,Stomach', 'shown by finding it');
        // only this, and back to all of them; a see-through one picked in the picture or the list, kept
        const act = x => page.eval(`document.querySelector('[data-act="${x}"]').click()`).then(() => sleep(300));
        await act('only'); is(await at(), '/stomach', 'Stomach', 'only this'); await act('only'); is(await at(), '/kidney-left,kidney-right,stomach', 'Kidneys,Stomach', 'the rest again');
        await page.eval(`document.querySelector('.body-organ.fog[data-organ="ventricles"], .body-organ.fog[data-organ="lung-left"]').click()`); await sleep(400);
        const extra = await page.eval(`document.querySelector('.body-organ.on').dataset.organ`);
        await act('keep'); a = await at();
        assert(a.hash === '/kidney-left,kidney-right,stomach,' + extra && a.full.includes(extra) && a.card && await page.eval(`!document.querySelector('[data-act="keep"]')`), 'kept: ' + JSON.stringify(a));
        await drop(extra); await drop('stomach'); is(await at(), '/kidney-left,kidney-right', 'Kidneys', 'back to the kidneys');
        // a system takes a part too, and the last chip away is the learner's own choice again; a composed picture has no chips and is left by a search
        await page.eval(`document.querySelector('[data-act="leave-view"]').click()`); await sleep(200);
        await page.eval(`document.querySelector('.body-mode [data-mode="all"]').click()`); await sleep(200);
        await page.eval(`document.querySelector('[data-only="kidneys"]').click()`); await sleep(300);
        const sys = (await at()).chips; await find('stomach'); await page.key('Enter'); await sleep(400);
        is(await at(), '/kidneys,stomach', sys + ',Stomach', 'a system and a part');
        await drop('kidneys'); await drop('stomach'); a = await at(); assert(a.hash === '' && !a.chips && await page.eval(`document.querySelector('.body-viewbar').hidden`), 'the last one away: ' + JSON.stringify(a));
        await page.eval(`document.querySelector('.body-view[data-view="heart-inside"]').click()`); await sleep(300);
        assert(!(await at()).chips, 'chips on a composed picture'); await find('stomach'); assert(!(await page.eval(`!!document.querySelector('.body-find-keep')`)), 'keep, with nothing picked');
        await page.key('Enter'); await sleep(300); is(await at(), '/stomach', 'Stomach', 'from a composed picture');
        // the picture before "Only this" is still where "Show the rest" goes after a part was kept or found, and taken out again
        await page.eval(`document.querySelector('.body-view[data-view="organs-front"]').click()`); await sleep(300);
        await page.eval(`document.querySelector('.body-organ[data-organ="stomach"]').click()`); await sleep(300); await act('only');
        await find('kidneys'); await page.key('Enter'); await sleep(400);
        is(await at(), '/stomach,kidney-left,kidney-right', 'Stomach,Kidneys', 'found after only this');
        await page.eval(`document.querySelector('.body-organ[data-organ="stomach"]').click()`); await sleep(300); await act('only'); is(await at(), '/stomach', 'Stomach', 'only this, of two');
        await act('only'); is(await at(), '/stomach,kidney-left,kidney-right', 'Stomach,Kidneys', 'the two again');
        await drop('kidney-left,kidney-right');
        await page.eval(`document.querySelector('.body-organ.fog[data-organ="lung-left"], .body-organ.fog[data-organ="diaphragm"]').click()`); await sleep(300);
        const kept2 = await page.eval(`document.querySelector('.body-organ.on').dataset.organ`); await act('keep'); await drop(kept2);
        await page.eval(`document.querySelector('.body-organ[data-organ="stomach"]').click()`); await sleep(300); await act('only');
        assert((await at()).hash === '/organs-front', 'the composed picture lost: ' + JSON.stringify(await at()));
        // a half cut away: a part kept lifts the cut, in the picture too
        await page.nav(`${B}/#/body/wiki`, 500); await page.nav(`${B}/#/body/notebook/body/${encodeURIComponent('kidney-left,kidney-right?cut=left')}`, 1200);
        await page.waitFor(`document.querySelectorAll('.body-pick').length > 0`, { timeout: 8000 }); await sleep(1500);
        const halved = await pic();
        await page.eval(`document.querySelector('.body-organ.fog[data-organ]').click()`); await sleep(300);
        const kept3 = await page.eval(`document.querySelector('.body-organ.on').dataset.organ`); await act('keep'); await drop(kept3);
        is(await at(), '/kidney-left,kidney-right', 'Kidneys', 'the cut gone from the address'); assert(await pic() !== halved, 'the picture is still cut');
        // of the other sex, beside one of this: said in words; a comma alone opens no empty box
        await page.nav(`${B}/#/body/wiki`, 500); await page.nav(`${B}/#/body/notebook/body/stomach,prostate,ovaries`, 1200);
        await page.waitFor(`document.querySelectorAll('.body-pick').length === 3`, { timeout: 8000 });
        assert(/Ovaries: only the female body has it/.test(await page.eval(`document.querySelector('.body-viewbar').innerText`)), 'why the ovaries are struck out');
        await page.phone(390, 844); await sleep(500); await page.shot('body-other-sex-phone'); await page.size(1400, 900); await sleep(300);
        assert(!(await find(', ')).open, 'an empty box for a comma'); await page.key('Escape'); await page.key('Escape');
        await act('leave-view'); await find('stomach'); await page.key('Enter'); await sleep(300);
        // a phone: the chips wrap inside the page, big enough for a finger; the box's tick too
        await page.phone(390, 844); await sleep(400);
        await find('kidneys, lungs, liver, diaphragm'); await page.shot('body-find-several-phone');
        assert(await page.eval(`document.querySelector('.body-find-keep').getBoundingClientRect().height`) >= 40, 'the tick\'s row on a phone');
        await page.key('Enter'); await sleep(1800);
        const ph = await page.eval(`({ w: document.documentElement.scrollWidth, x: [...document.querySelectorAll('.body-pick-x')].map(b => { const r = b.getBoundingClientRect(); return Math.min(r.width, r.height); }), chips: document.querySelectorAll('.body-pick').length, right: Math.max(...[...document.querySelectorAll('.body-pick')].map(b => b.getBoundingClientRect().right)) })`);
        assert(ph.w <= 390 && ph.right <= 390 && ph.chips >= 4 && ph.x.every(n => n >= 32), 'the chips on a phone: ' + JSON.stringify(ph));
        await page.shot('body-several-phone');
        // (the box is off the screen above the picture: Add goes to it, and to keeping what is there)
        await page.eval(`localStorage.setItem('learn:bodyKeep', 'false')`); await page.click('[data-act="add-part"]'); await sleep(300);
        assert(await page.eval(`(() => { const q = document.querySelector('.body-find-q'), r = q.getBoundingClientRect(); return document.activeElement === q && r.top >= 0 && r.bottom <= innerHeight && localStorage.getItem('learn:bodyKeep') === 'true'; })()`), 'Add: the search box, in sight');
        await page.size(1400, 900); await sleep(300);
        await page.eval(`document.querySelector('.body-mode [data-mode="covered"]').click()`); await sleep(200);
      };
      // ---- the search box (#305): a part by its name, shown where it is, whatever was switched off
      const find = async text => { await page.click('.body-find-q'); await page.eval(`(() => { const q = document.querySelector('.body-find-q'); q.value = ''; q.dispatchEvent(new Event('input')); })()`); await page.type(text); await sleep(200);
        return page.eval(`({ open: !document.querySelector('.body-find-pop').hidden, rows: [...document.querySelectorAll('.body-find-row')].map(r => r.dataset.place), on: document.querySelector('.body-find-row.on')?.dataset.place, text: document.querySelector('.body-find-pop').innerText })`); };
      await page.nav(`${B}/#/body/notebook/body`, 1500);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      await page.eval(`document.querySelector('.body-mode [data-mode="covered"]').click()`);
      await page.eval(`document.querySelector('[data-system="lungs"] input').click()`); await sleep(300);
      assert(await page.eval(`JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => /bodyOff/.test(k)))).includes('lungs')`), 'the lungs switched off');
      let f = await find('diaphr');
      assert(f.open && f.rows[0] === 'diaphragm' && f.on === 'diaphragm' && /not in your lessons yet/.test(f.text), 'found: ' + JSON.stringify(f));
      await page.key('Enter'); await sleep(600);
      const found = await page.eval(`({ hash: location.hash, bar: document.querySelector('.body-viewbar:not([hidden])')?.innerText || '', card: document.querySelector('.body-card:not([hidden]) .body-card-name')?.textContent, on: document.querySelector('.body-organ.on')?.dataset.organ, pop: document.querySelector('.body-find-pop').hidden, off: document.querySelectorAll('.body-organ[data-organ="kidney-left"]:not(.fog)').length })`);
      assert(found.hash === '#/body/notebook/body/diaphragm' && /Diaphragm/.test(found.bar) && found.card === 'Diaphragm' && found.on === 'diaphragm' && found.pop && !found.off, 'the diaphragm shown: ' + JSON.stringify(found));
      await sleep(1300);   // (the glow over)
      assert(await page.eval(`(() => { const c = document.querySelector('.body-canvas'), g = c.getContext('webgl'), p = new Uint8Array(4 * c.width * c.height); g.readPixels(0, 0, c.width, c.height, g.RGBA, g.UNSIGNED_BYTE, p); let n = 0; for (let i = 0; i < p.length; i += 4) if (p[i] - p[i + 1] > 40) n++; return n; })()`) > 300, 'the diaphragm is not in its colour behind what is around it');
      await page.shot('body-find');
      // the arrows move, Esc closes the list, then empties the box; a name two organs share is both; its own words for what is not there
      f = await find('kidney');
      assert(f.rows[0] === 'kidney-left,kidney-right' && f.rows.includes('kidneys'), 'kidney: ' + f.rows);
      await page.key('ArrowDown'); assert(await page.eval(`document.querySelector('.body-find-row.on').dataset.place`) === f.rows[1], 'arrow down');
      await page.key('ArrowUp'); await page.key('Escape');
      assert(await page.eval(`document.querySelector('.body-find-pop').hidden && document.querySelector('.body-find-q').value === 'kidney'`), 'Esc closes the list');
      await page.key('Escape'); assert(await page.eval(`document.querySelector('.body-find-q').value`) === '', 'Esc again empties the box');
      // (the diaphragm is shown: it stays with what is picked, unless that is unticked: #324)
      f = await find('nerka'); assert(await page.eval(`(() => { const k = document.querySelector('.body-find-keep'); return /Keep what is shown: Diaphragm/.test(k.innerText) && k.querySelector('input').checked; })()`), 'the box says what stays');
      await page.click('.body-find-keep input'); assert(await page.eval(`!document.querySelector('.body-find-pop').hidden`), 'the tick closed the list');
      await page.click('.body-find-row'); await sleep(400);
      assert(await page.eval(`location.hash`) === '#/body/notebook/body/kidney-left%2Ckidney-right' && /Kidneys/.test(await page.eval(`document.querySelector('.body-viewbar').innerText`)), 'both kidneys, by the glossary\'s native name, clicked');
      // (what this body lacks of the surroundings, the bladder, is not something the kidneys miss; the part shown before is gone with its card)
      const after = await page.eval(`({ bar: document.querySelector('.body-viewbar').innerText, card: !document.querySelector('.body-card').hidden, on: [...document.querySelectorAll('.body-organ:not(.fog)')].map(b => b.dataset.organ) })`);
      assert(!/not in this model/.test(after.bar) && !after.card && after.on.filter(x => x !== 'skin').sort().join() === 'kidney-left,kidney-right', 'the kidneys, after the diaphragm: ' + JSON.stringify(after));
      // the list outlives the field's focus (a phone's keyboard put away) and a press on itself; a press elsewhere closes it
      await find('eye'); await page.eval(`document.activeElement.blur()`);
      const openNow = () => page.eval(`!document.querySelector('.body-find-pop').hidden`);
      assert(await openNow(), 'the results went with the keyboard');
      await page.click('.body-find-q'); await page.click('.body-find-say');
      assert(await openNow() && await page.eval(`document.activeElement.classList.contains('body-find-q')`), 'a press on the list\'s own line closed it');
      await page.click('.body-sum'); assert(!await openNow(), 'a press elsewhere left the list open');
      f = await find('knee joint'); assert(!f.rows.length && !(await page.eval(`document.querySelector('.body-find-q').hasAttribute('aria-activedescendant')`)) && /Nothing called “knee joint”/.test(f.text), 'not there: ' + f.text);
      f = await find('eye'); assert(/“eye” is not a part of this model/.test(f.text) && f.rows.join() === 'optic-nerves', 'the nearest: ' + JSON.stringify(f));
      await page.key('Escape'); await page.key('Escape');
      await severalParts(find);
      // ---- "Show on the body" on a term's page and card, and on a wiki page about a part
      fs.mkdirSync(path.join(tdir, 'pages'), { recursive: true });
      fs.writeFileSync(path.join(tdir, 'pages', 'kidneys.md'), '# The kidneys: filter everything\n\nThe kidney cleans the blood.\n');
      fs.writeFileSync(path.join(tdir, 'pages', 'water.md'), '# Water: where it goes\n\nIn and out.\n');
      const links305 = () => page.eval(`[...document.querySelectorAll('.view .place-link')].map(a => a.textContent + ' ' + a.getAttribute('href'))`);
      await page.nav(`${B}/#/body/wiki/term/kidney`, 1200);
      assert((await links305()).join() === 'Show on the body #/body/notebook/body/kidney-left%2Ckidney-right', 'the term\'s link: ' + await links305());
      await page.nav(`${B}/#/body/wiki/term/alveolus`, 1200);
      assert((await links305()).join() === 'On the body: Lungs #/body/notebook/body/lung-left%2Clung-right', 'a thing inside names its organ: ' + await links305());
      await page.nav(`${B}/#/body/wiki/page/water`, 1200);
      assert(!(await links305()).length, 'a page about no part: ' + await links305());
      await page.nav(`${B}/#/body/wiki/page/kidneys`, 1200);
      assert((await links305()).join() === 'Show on the body #/body/notebook/body/kidney-left%2Ckidney-right', 'the page\'s link: ' + await links305());
      await page.hover('.page-md .term', 700);
      assert(await page.eval(`!!document.querySelector('.hovercard .place-link')`), 'the hover card\'s link');
      // none where there is no Body tab: a read-only copy, a topic with no anatomy.json
      assert(await page.eval(`(async () => { const m = await import('/components/body/web/index.js'), g = [{ term: 'kidney' }];
        return !!m.placeLink('term', g[0], { glossary: g, anatomy: {} }, null) && !m.placeLink('term', g[0], { glossary: g, anatomy: {} }, { made: 1 }) && !m.placeLink('term', g[0], { glossary: g, anatomy: null }, null); })()`), 'a link with no Body tab behind it');
      await page.eval(`document.querySelector('.view .place-link').click()`);
      await page.waitFor(`location.hash === '#/body/notebook/body/kidney-left%2Ckidney-right' && /Kidneys/.test(document.querySelector('.body-viewbar:not([hidden])')?.innerText || '')`, { timeout: 8000 });
      await page.eval(`document.querySelector('[data-act="leave-view"]').click()`); await sleep(200);
      await page.eval(`document.querySelector('[data-system="lungs"] input').click()`); await page.eval(`document.querySelector('.body-mode [data-mode="all"]').click()`); await sleep(200);
      // ---- a view in a lesson: ![caption](body:<view>), checked by post, drawn as a card that opens the tab at the view
      const post = (text, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'body', ...a], { env: benv, input: text, encoding: 'utf8' });
      let pr = post('Look where they sit:\n\n![Where the kidneys sit](body:nowhere)\n');
      assert(pr.status !== 0 && /error: link body:nowhere: no view or organ "nowhere"/.test(pr.stderr), 'an unknown view posted: ' + pr.stderr);
      pr = post('Look:\n\nsee [this](body:kidneys-back)\n');
      assert(pr.status !== 0 && /written as a link/.test(pr.stderr), 'a body: link posted: ' + pr.stderr);
      pr = post('Look where they sit, against the back wall:\n\n![Where the kidneys sit](body:kidneys-back?hl=kidney-left,gizzard)\n\nAnd the heart, opened:\n\n![](body:heart-inside)\n');
      assert(pr.status === 0 && /warning: link body:kidneys-back\?hl=kidney-left,gizzard: hl: no organ or system "gizzard"/.test(pr.stderr), 'posted with a warning: ' + pr.status + ' ' + pr.stderr);
      await page.nav(`${B}/#/body/learn`, 1500);
      await page.waitFor(`document.querySelectorAll('.body-embed-card').length === 2`, { timeout: 6000 });
      const cards = await page.eval(`[...document.querySelectorAll('.body-embed')].map(e => ({ name: e.querySelector('.body-embed-name')?.textContent, organs: e.querySelector('.body-embed-organs')?.innerText, href: e.querySelector('[data-act="open-view"]')?.getAttribute('href') }))`);
      assert(cards[0].name === 'Where the kidneys sit' && /Left kidney/.test(cards[0].organs) && !/Right kidney/.test(cards[0].organs) && cards[0].href === '#/body/notebook/body/' + encodeURIComponent('kidneys-back?hl=kidney-left,gizzard'), 'the card: ' + JSON.stringify(cards[0]));
      assert(cards[1].name === 'The heart cut open, from the front' && /Ventricles/.test(cards[1].organs), 'a card with no caption takes the view\'s name: ' + JSON.stringify(cards[1]));
      await page.shot('body-embed');
      await page.eval(`document.querySelector('.body-embed [data-act="open-view"]').click()`);
      await page.waitFor(`location.hash.startsWith('#/body/notebook/body/') && /Where the kidneys sit/.test(document.querySelector('.body-viewbar:not([hidden])')?.innerText || '')`, { timeout: 8000 });
      await page.nav(`${B}/#/body/notebook/body`, 1500);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      // ---- animations (#261): a view in steps (anatomy.json "animations"), played with the prepared visuals' step
      // controls; an organ scaled about a side of its box (schematic, and said so); the step in the address and in a lesson
      const beat = { id: 'beat', name: 'A beat, in steps', skills: ['1.1'], show: ['heart', 'kidneys'], frame: ['ventricles'], from: 'left',
        steps: [{ title: 'Filling', text: 'The ventricles fill with blood.', hl: ['ventricles'] },
          { title: 'Squeezing', text: 'The ventricles squeeze.', scale: { ventricles: [0.7, 'top'] }, dur: 0.2 },
          { title: 'The kidneys', text: 'Meanwhile the kidneys filter.', hl: ['kidney-left'], scale: {}, dur: 0.2 }] };
      fs.writeFileSync(path.join(tdir, 'anatomy.json'), JSON.stringify({ ...withViews, animations: [beat] }));
      st = JSON.parse(blearn('anatomy', 'status', 'body', '--json')).topics[0];
      assert(!st.problems.length, 'a good animation reported: ' + st.problems);
      assert(/beat\s+A beat, in steps\s+\[skill 1\.1\]\s+\(3 steps, schematic: 1 Filling · 2 Squeezing · 3 The kidneys\)/.test(blearn('anatomy', 'views', 'body')), 'anatomy views lists the animation');
      fs.writeFileSync(path.join(tdir, 'anatomy.json'), JSON.stringify({ ...withViews, animations: [{ id: 'kidneys-back', view: 'nowhere', steps: [{ scale: { ventricles: 3, gizzard: 1 }, wobble: 1 }] }, { id: 'x', name: 'x', steps: [] }] }));
      st = JSON.parse(blearn('anatomy', 'status', 'body', '--json')).topics[0];
      for (const w of [/kidneys-back: the id is a view's/, /kidneys-back: no name/, /no view "nowhere"/, /steps\[1\]: no title/, /unknown key "wobble"/, /scale\.ventricles: 3 is not a number from 0\.5 to 1\.5/, /scale: no organ or system "gizzard"/, /animations\.x: steps should be a non-empty list/])
        assert(st.problems.some(p => w.test(p)), `bad animation: ${w} not in ${st.problems}`);
      fs.writeFileSync(path.join(tdir, 'anatomy.json'), JSON.stringify({ ...withViews, animations: [beat] }));
      await page.nav(`${B}/#/body/notebook/body`, 1500);
      await page.waitFor(`!!document.querySelector('.body-view[data-view="beat"]')`, { timeout: 8000 });
      assert((await page.eval(`[...document.querySelectorAll('.body-view')].map(b => b.dataset.view)`))[0] === 'beat', 'the animation offered first');
      await page.eval(`document.querySelector('.body-view[data-view="beat"]').click()`); await sleep(500);
      const animAt = () => page.eval(`(() => { const a = document.querySelector('.body-anim:not([hidden])'); return a && { hash: location.hash, step: a.dataset.step, dots: a.querySelectorAll('.steps-dot').length, on: a.querySelector('.steps-dot.on')?.dataset.step,
        title: a.querySelector('.sc-title')?.textContent, cap: a.querySelector('.sc-cap.on')?.innerText.trim(), caps: a.querySelectorAll('.sc-cap').length, next: a.querySelector('[data-act="anim-next"]')?.textContent, back: a.querySelector('[data-act="anim-back"]')?.disabled,
        schematic: !!document.querySelector('.body-viewbar .body-schematic'), row: document.querySelector('.body-view.on')?.dataset.view }; })()`);
      let an = await animAt();
      assert(an && an.hash === '#/body/notebook/body/beat' && an.dots === 3 && an.on === '1' && an.title === 'Filling' && /fill with blood/.test(an.cap) && an.caps === 3 && an.back && /Next/.test(an.next) && an.schematic && an.row === 'beat', 'the animation at step 1: ' + JSON.stringify(an));
      // (the ventricles' red, counted over the whole picture: scaled to 0.7 about their top, about half of it is left)
      const redAll = () => page.eval(`(() => { const c = document.querySelector('.body-canvas'), g = c.getContext('webgl'), w = c.width, hh = c.height, px = new Uint8Array(4 * w * hh); g.readPixels(0, 0, w, hh, g.RGBA, g.UNSIGNED_BYTE, px);
        let n = 0; for (let i = 0; i < w * hh; i++) if (px[4 * i] - px[4 * i + 1] > 40 && px[4 * i] > 120) n++; return n; })()`);
      const full = await redAll();
      await page.eval(`document.querySelector('[data-act="anim-next"]').click()`); await sleep(700);
      an = await animAt();
      assert(an.hash === '#/body/notebook/body/' + encodeURIComponent('beat?step=2') && an.on === '2' && an.title === 'Squeezing' && !an.back && an.row === 'beat', 'Next: step 2: ' + JSON.stringify(an));
      const squeezed = await redAll();
      assert(full > 400 && squeezed < full * 0.75 && squeezed > full * 0.25, `scaled: ${full} red pixels, ${squeezed} squeezed to 0.7`);
      await page.shot('body-anim');
      // a dot goes to its step; the last one offers Replay; Back goes back; the size comes back with "scale": {}
      await page.eval(`document.querySelector('.body-anim .steps-dot[data-step="3"]').click()`); await sleep(600);
      an = await animAt();
      assert(an.on === '3' && an.title === 'The kidneys' && /Replay/.test(an.next), 'the last step: ' + JSON.stringify(an));
      await page.eval(`document.querySelector('[data-act="anim-back"]').click()`); await sleep(600);
      assert((await animAt()).on === '2', 'Back');
      // Play all: every step in turn, ending on the last with Replay
      await page.eval(`document.querySelector('[data-act="anim-back"]').click()`); await sleep(1100);
      await page.eval(`document.querySelector('[data-act="anim-all"]').click()`); await sleep(200);
      assert(/Pause/.test((await animAt()).next), 'playing: Pause');
      // the topic's files changing meanwhile (the tutor at work: a term, a level) leave it playing to the end
      fs.writeFileSync(path.join(tdir, 'anatomy.json'), JSON.stringify({ ...withViews, animations: [beat], note: 'touched while playing' }));
      await page.waitFor(`document.querySelector('.body-anim')?.dataset.step === '3' && /Replay/.test(document.querySelector('[data-act="anim-next"]').textContent)`, { timeout: 9000 });
      // a reload at a step's address opens on it, sized as that step says
      await page.nav(`${B}/#/body/notebook/body/${encodeURIComponent('beat?step=2')}`, 1500);
      await page.waitFor(`document.querySelector('.body-anim:not([hidden])')?.dataset.step === '2' && document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 }); await sleep(400);
      const again = await redAll();
      assert(Math.abs(again - squeezed) < full * 0.1, `step 2 from its address: ${again} red pixels (${squeezed} stepped to)`);
      // leaving it: the sizes as they are
      await page.eval(`document.querySelector('[data-act="leave-view"]').click()`); await sleep(400);
      assert(await page.eval(`document.querySelector('.body-anim').hidden && location.hash === '#/body/notebook/body'`), 'left the animation');
      // in a lesson: a card with the step it opens on, schematic, leading to the tab at that step; a step it lacks is a warning
      pr = post('One beat:\n\n![](body:beat?step=2)\n');
      assert(pr.status === 0 && !pr.stderr.trim(), 'an animation posted: ' + pr.stderr);
      pr = post('One beat:\n\n![](body:beat?step=9)\n');
      assert(pr.status === 0 && /step: "9" is not a step of beat \(1 to 3\)/.test(pr.stderr), 'a step it lacks: ' + pr.stderr);
      await page.nav(`${B}/#/body/learn`, 1500);
      await page.waitFor(`document.querySelectorAll('.body-embed[data-anim="beat"]').length === 2`, { timeout: 6000 });
      const ac = await page.eval(`(() => { const e = document.querySelector('.body-embed[data-anim="beat"]'); return { name: e.querySelector('.body-embed-name').innerText, note: e.querySelector('.body-embed-note')?.textContent, href: e.querySelector('[data-act="open-view"]')?.getAttribute('href'), btn: e.querySelector('[data-act="open-view"]')?.innerText }; })()`);
      assert(/A beat, in steps/.test(ac.name) && /schematic/.test(ac.name) && ac.note === 'Step 2 of 3: Squeezing' && ac.href === '#/body/notebook/body/' + encodeURIComponent('beat?step=2') && /Watch it in 3D/.test(ac.btn), 'the animation\'s card: ' + JSON.stringify(ac));
      await page.eval(`document.querySelector('.body-embed[data-anim="beat"] [data-act="open-view"]').click()`);
      await page.waitFor(`document.querySelector('.body-anim:not([hidden])')?.dataset.step === '2'`, { timeout: 8000 });
      await page.nav(`${B}/#/body/notebook/body`, 1500);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      // the browser takes the GPU back (a phone short of memory): the picture says so, and comes back drawn when it is given back
      await page.eval(`(() => { const c = document.querySelector('.body-canvas'); window.__lostCanvas = c; window.__lose = c.getContext('webgl').getExtension('WEBGL_lose_context'); window.__lose.loseContext(); })()`);
      await page.waitFor(`!!document.querySelector('.body-stage .body-lost')`, { timeout: 4000 });
      await page.eval(`window.__lose.restoreContext()`);
      await page.waitFor(`document.querySelector('.body-canvas') && document.querySelector('.body-canvas') !== window.__lostCanvas && !document.querySelector('.body-lost')`, { timeout: 4000 });
      await sleep(300);
      assert(await drawn() > 0, 'nothing drawn after the GPU came back');
      // the tab drawn again while the model loads (a message arriving, the learner going back and forth): no WebGL
      // context is left behind for a picture no one sees (each one holds GPU memory, and a page gets only ~16)
      await page.eval(`(() => { const get = HTMLCanvasElement.prototype.getContext; window.__getContext = get; window.__gls = [];
        HTMLCanvasElement.prototype.getContext = function (k, o) { const g = get.call(this, k, o); if (k === 'webgl' && g && !window.__gls.some(x => x[1] === g)) window.__gls.push([this, g]); return g; };
        const tab = id => document.querySelector('.view .tab[data-tab="' + id + '"]').click();
        tab('cheatsheet'); tab('body'); tab('cheatsheet'); tab('body'); })()`);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0 && document.querySelector('.body-canvas')`, { timeout: 8000 });
      await sleep(2600);
      const gls = await page.eval(`window.__gls.map(([c, g]) => ({ on: c.isConnected, lost: g.isContextLost() }))`);
      assert(gls.length >= 1 && gls.filter(x => !x.lost).length === 1 && gls.every(x => x.on || x.lost), 'WebGL contexts left behind: ' + JSON.stringify(gls));
      // no WebGL at all: the picture says so, the list and the cards still work, nothing thrown
      await page.eval(`HTMLCanvasElement.prototype.getContext = function (k, o) { return /webgl/.test(k) ? null : window.__getContext.call(this, k, o); }; document.querySelector('.view .tab[data-tab="cheatsheet"]').click(); document.querySelector('.view .tab[data-tab="body"]').click()`);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      const noGl = await page.eval(`(() => { document.querySelector('.body-organ[data-organ="stomach"]').click(); return { msg: document.querySelector('.body-stage')?.innerText || '', canvas: !!document.querySelector('.body-stage canvas'), card: !document.querySelector('.body-card').hidden }; })()`);
      await page.eval(`HTMLCanvasElement.prototype.getContext = window.__getContext`);
      assert(/cannot draw 3D/.test(noGl.msg) && !noGl.canvas && noGl.card, 'without WebGL: ' + JSON.stringify(noGl));
      // a phone: the picture first, the card under it, not over it
      await page.phone(390, 844);
      await page.nav(`${B}/#/body/notebook/body`, 2000);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      await page.eval(`document.querySelector('.body-organ[data-organ="stomach"]').click()`); await sleep(500);
      const ph = await page.eval(`(() => { const s = document.querySelector('.body-stage').getBoundingClientRect(), c = document.querySelector('.body-card').getBoundingClientRect(); return { stageH: s.height, below: c.top >= s.bottom - 1, sw: document.documentElement.scrollWidth }; })()`);
      assert(ph.stageH > 280 && ph.below && ph.sw <= 390, 'phone: ' + JSON.stringify(ph));
      await page.shot('body-phone');
      assert(page.errors.length === 0, 'no JS errors: ' + page.errors.join('\n'));
      // a component that fails to load in the browser (a file missing, an error in its code) is left out
      // and said, and the rest of the app runs (its tab is not there; the conversation is drawn)
      await page.size(1400, 900);
      await page.block(['*/components/body/web/index.js']);
      try {
        await page.nav(`${B}/?static#/body/notebook/body`, 2000);   // (a new page: ?static, not only another hash)
        await page.waitFor(`document.querySelectorAll('.view .tab').length > 0`, { timeout: 8000 });
        const gone = await page.eval(`({ tabs: [...document.querySelectorAll('.view .tab')].map(t => t.dataset.tab) })`);
        assert(!gone.tabs.includes('body') && gone.tabs.includes('cheatsheet'), 'without the component: ' + JSON.stringify(gone));
        await page.nav(`${B}/?static#/body/learn`, 2000);
        await page.waitFor(`document.querySelectorAll('.thread .msg').length > 0`, { timeout: 8000 });
        assert(page.errors.some(e => /component body did not load/.test(e)), 'the failed component not said: ' + page.errors.join('\n'));
        page.errors.length = 0;
      } finally { await page.block([]); }
    } finally {
      await page.size(1400, 900);
      srv.kill();
      fs.rmSync(bhome, { recursive: true, force: true }); fs.rmSync(src, { recursive: true, force: true });
    }
  });

  // What BodyParts3D lacks, from Z-Anatomy (components/body/server/zanatomy.js): a synthetic Blender file
  // (test/lib/blend-fixture.mjs), zipped as Z-Anatomy's is, next to a synthetic BodyParts3D
  await test('Body: anatomy fetch adds lymph nodes and nerves from a Z-Anatomy Blender file, placed in the body and kept under its skin', async () => {
    const { writeBlend, zipOf } = await import('../lib/blend-fixture.mjs');
    const BL = require(path.join(CODE, 'components', 'body', 'server', 'blend.js')), ZA = require(path.join(CODE, 'components', 'body', 'server', 'zanatomy.js'));
    const zhome = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-za-')), src = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-za-src-'));
    const zlearn = (...a) => execFileSync(process.execPath, [BIN, ...a], { env: { ...ENV, LEARN_HOME: zhome }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
    try {
      // BodyParts3D: the skin (a box around the body: millimetres, +z up, -y front) and a kidney, and release 3.0's lobes
      const box = (name, [cx, cy, cz], [sx, sy, sz]) => {
        const v = [], f = [];
        for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) v.push(`v ${cx + x * sx / 2} ${cy + y * sy / 2} ${cz + z * sz / 2}`);
        for (const q of [[1, 3, 4, 2], [5, 6, 8, 7], [1, 2, 6, 5], [3, 7, 8, 4], [1, 5, 7, 3], [2, 4, 8, 6]]) f.push(`f ${q[0]} ${q[1]} ${q[2]}`, `f ${q[0]} ${q[2]} ${q[3]}`);
        return Buffer.from(`# English name : ${name}\n${v.join('\n')}\n${f.join('\n')}\n`);
      };
      const list = rows => 'concept id\tname\telement file id\n' + rows.map(r => r.join('\t')).join('\n') + '\n';
      fs.writeFileSync(path.join(src, 'isa_element_parts.txt'), list([['FMA1', 'skin', 'FJ1'], ['FMA2', 'left kidney', 'FJ2'], ['FMA3', 'thalamus', 'FJ3'], ['FMA4', 'hippocampus', 'FJ4']]));
      fs.writeFileSync(path.join(src, 'partof_element_parts.txt'), list([]));
      fs.writeFileSync(path.join(src, 'isa_BP3D_4.0_obj_99.zip'), zipOf([['isa_BP3D_4.0_obj_99/FJ1.obj', box('Skin', [0, -100, 850], [600, 400, 1700])], ['isa_BP3D_4.0_obj_99/FJ2.obj', box('Left kidney', [60, -80, 1030], [50, 40, 110])],
        // (the brain's thalamus and hippocampus: what Z-Anatomy's deep parts of the brain are laid by)
        ['isa_BP3D_4.0_obj_99/FJ3.obj', box('Left thalamus', [12, -80, 1555], [20, 30, 25])], ['isa_BP3D_4.0_obj_99/FJ4.obj', box('Left hippocampus', [28, -85, 1540], [15, 35, 20])]]));
      fs.writeFileSync(path.join(src, 'BodyParts3D_3.0_obj_99.zip'), zipOf(['FMA7370', 'FMA7371', 'FMA7333', 'FMA7383', 'FMA7337'].map((id, i) => [`BodyParts3D_3.0_obj_99/${id}.obj`, box('lobe', [i < 2 ? 60 : -60, -110, 1200 + 10 * i], [80, 90, 100])])));
      // Z-Anatomy (metres, its own origin): a cluster of two lymph nodes under their group, an object
      // of a collection no organ takes, the vagus as a Bezier curve, and a sympathetic trunk that runs
      // out past the side of the body (to x 0.33 m: the skin ends at 300 mm)
      const ball = c => ({ verts: [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map(v => v.map((x, k) => c[k] + x * 0.0013)) });
      const two = [ball([0.14, 0.035, 1.31]), ball([0.15, 0.035, 1.30])];
      const node = { verts: [...two[0].verts, ...two[1].verts], faces: [0, 8].flatMap(o => [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]].map(q => q.map(i => i + o))) };
      const blend = writeBlend([
        { name: 'Axillary nodes.g', type: 'empty', collections: ['6: Lymphoid organs'] },
        { name: 'Central axillary nodes.l', type: 'mesh', parent: 'Axillary nodes.g', collections: ['6: Lymphoid organs', 'Trunk'], ...node },
        { name: 'Origin of a muscle', type: 'mesh', collections: ['2: Muscular insertions'], ...ball([0, 0.1, 1]), faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]] },
        // (names from the file are never object keys: one called like an object's own property reads as any other)
        { name: '__proto__', type: 'mesh', parent: 'constructor', collections: ['__proto__', 'hasOwnProperty'], ...ball([0, 0.1, 0.9]), faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]] },
        { name: 'constructor', type: 'empty', collections: ['__proto__'] },
        { name: 'Vagus nerve (X).l', type: 'curve', collections: ['7: Nervous system & Sense organs', 'Cranial nerves'], splines: [{ points: [[[0.02, 0.06, 1.45], [0.02, 0.06, 1.42], [0.02, 0.06, 1.39]], [[0.02, 0.06, 1.30], [0.02, 0.06, 1.27], [0.02, 0.06, 1.24]]], radius: [4, 2] }] },
        // the deep brain: Z-Anatomy's thalamus and hippocampus (only measured) and a putamen (taken), 9 and 7 mm off this body's
        { name: 'Thalamus.l', type: 'mesh', collections: ['7: Nervous system & Sense organs'], ...ball([0.012, 0.009, 1.630]), verts: ball([0.012, 0.009, 1.630]).verts.map(v => v.map((x, k) => x + (v[k] - [0.012, 0.009, 1.630][k]) * 6)), faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]] },
        { name: 'Hippocampus.l', type: 'mesh', collections: ['7: Nervous system & Sense organs'], ...ball([0.028, 0.004, 1.615]), faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]] },
        { name: 'Putamen.l', type: 'mesh', collections: ['7: Nervous system & Sense organs'], ...ball([0.026, 0.004, 1.632]), faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]] },
        { name: 'Sympathetic trunk.l', type: 'curve', collections: ['7: Nervous system & Sense organs'], splines: [{ points: [[[0.03, 0.1, 1.2], [0.03, 0.1, 1.15], [0.1, 0.1, 1.1]], [[0.3, 0.1, 1.1], [0.33, 0.1, 1.1], [0.36, 0.1, 1.1]]], radius: [1, 1] }] },
      ], { dupAddress: true });
      // the reader itself: objects, parents, collections, the curve evaluated; the vertex arrays written at one address told apart by the mesh they follow
      const B = BL.parse(blend), obs = BL.objects(B);
      const nd = obs.find(o => o.name === 'Central axillary nodes.l'), other = obs.find(o => o.name === 'Origin of a muscle');
      assert(nd && nd.parent === 'Axillary nodes.g' && nd.collections.includes('Trunk') && nd.mesh.tri.length === 2 * 12 * 3, 'the node read: ' + JSON.stringify(nd && { p: nd.parent, c: nd.collections, t: nd.mesh.tri.length }));
      assert(Math.abs(nd.mesh.pos[0] - 0.1387) < 1e-4 && Math.abs(other.mesh.pos[1] - 0.0987) < 1e-4, 'meshes whose arrays share an address took each other\'s: ' + [nd.mesh.pos[0], other.mesh.pos[1]]);
      const vg = obs.find(o => o.name === 'Vagus nerve (X).l');
      assert(vg.type === 'curve' && vg.curve.splines[0].pts.length === 5 && Math.abs(vg.curve.splines[0].pts[2][2] - 1.345) < 0.005, 'the Bezier curve evaluated: ' + JSON.stringify(vg.curve.splines[0].pts));
      const pr = obs.find(o => o.name === '__proto__');
      assert(pr && pr.parent === 'constructor' && pr.collections.join() === '__proto__,hasOwnProperty' && pr.mesh.tri.length === 36, 'an object named __proto__: ' + JSON.stringify(pr && { p: pr.parent, c: pr.collections }));
      let bad = '';
      try { BL.parse(blend.subarray(0, blend.length - 900)); } catch (e) { bad = e.message; }
      assert(/out of bounds|cut short|no DNA1/.test(bad), 'a cut-short .blend was read: ' + bad);
      // a file made to loop or to allocate without end (the download is untrusted) is read to an end, or refused:
      // lists that come back on themselves (a collection's objects, a curve's splines) are followed once
      const loopy = Buffer.from(blend), LB = BL.parse(loopy), LR = BL.reader(LB);
      for (const b of LB.blocks) {
        const sn = LB.structs[b.sdna]?.name;
        if (b.code === 'DATA' && (sn === 'CollectionObject' || sn === 'Nurb')) loopy.writeBigUInt64LE(b.addr, b.at + LR.field(sn, 'next').off);
      }
      const looped = BL.objects(BL.parse(loopy));
      assert(looped.every(o => o.collections.length <= 2 && (!o.curve || o.curve.splines.length === 1)), 'a cycle was followed round: ' + JSON.stringify(looped.map(o => [o.name, o.collections.length, o.curve?.splines.length])));
      // a DNA whose int is 0 bytes wide (every size check would pass), and more points than any real file hands over
      const narrow = Buffer.from(blend), tl = narrow.lastIndexOf('TLEN');
      narrow.writeInt16LE(0, tl + 4 + 2 * 2);   // (the fixture's types: char, short, int, …)
      bad = ''; try { BL.parse(narrow); } catch (e) { bad = e.message; }
      assert(/bad size for int/.test(bad), 'a DNA with a 0-byte int: ' + bad);
      bad = ''; try { BL.objects(B, { maxPoints: 20 }); } catch (e) { bad = e.message; }
      assert(/more than 20 points/.test(bad), 'no cap on the points read: ' + bad);
      // the zip's own checks: a Startup.blend whose checksum is not the zip's is damaged
      if (zlib.crc32) {
        const z = zipOf([['Z-Anatomy/Startup.blend', blend]]), cd = z.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
        z.writeUInt32LE((z.readUInt32LE(cd + 16) ^ 1) >>> 0, cd + 16);   // (unsigned: a checksum with its top bit set turns negative under ^)
        bad = ''; try { ZA.blendOf(z); } catch (e) { bad = e.message; }
        assert(/damaged/.test(bad), 'a zip entry with the wrong checksum: ' + bad);
      }
      fs.writeFileSync(path.join(src, 'Z-Anatomy.zip'), zipOf([['Z-Anatomy/Startup.blend', blend], ['Z-Anatomy/__init__.py', Buffer.from('raise SystemExit')]]));
      // the fetch
      const out = zlearn('anatomy', 'fetch', '--from', src);
      assert(/lymph-nodes-axillary: 1 objects from Z-Anatomy/.test(out) && /moved back under the skin/.test(out), 'fetch: ' + out);
      // what the model lacks of the catalogue is said at the end of the fetch and by status, not left in the log
      assert(/Not complete: the male body lacks \d+ of the organs its sources give \([^)]*lymph-nodes-neck/.test(out), 'fetch does not say what the model lacks: ' + out.slice(-400));
      assert(/the male body lacks \d+ of the organs its sources give/.test(zlearn('anatomy', 'status')) && JSON.parse(zlearn('anatomy', 'status', '--json')).model.lacking.includes('spinal-nerves'), 'status does not say what the model lacks');
      // (no HuBMAP file in the source folder: no female body, and that is said)
      assert(/no HuBMAP file in the source folder/.test(out) && /No female body/.test(out) && !fs.existsSync(path.join(zhome, 'cache', 'anatomy', 'female.json')), 'a female body from nothing: ' + out.slice(-300));
      const meta = JSON.parse(fs.readFileSync(path.join(zhome, 'cache', 'anatomy', 'body.json'), 'utf8')), ids = meta.organs.map(o => o.id);
      for (const id of ['lymph-nodes-axillary', 'vagus-nerves', 'sympathetic-trunks', 'skin', 'kidney-left']) assert(ids.includes(id), `no ${id} in the model: ${ids}`);
      assert(!ids.includes('spinal-nerves') && !ids.includes('lymph-nodes-neck'), 'organs nothing in the file makes: ' + ids);
      assert(meta.credits?.some(c => c.name === 'Z-Anatomy' && c.license === 'CC BY-SA 4.0') && meta.credits.some(c => c.license === 'CC BY 4.0') && meta.source.zanatomy === ZA.COMMIT, 'the credits: ' + JSON.stringify(meta.credits));
      assert(meta.organs.find(o => o.id === 'vagus-nerves').approx === 'z-anatomy', 'marked approximate');
      // each organ says where it comes from, by the id of a credit the model has (its card shows that credit)
      assert(meta.organs.every(o => o.src?.length && o.src.every(id => meta.credits.some(c => c.id === id))) && meta.organs.find(o => o.id === 'vagus-nerves').src.join() === 'z-anatomy', 'sources without their credit: ' + JSON.stringify(meta.organs.map(o => [o.id, o.src])) + JSON.stringify(meta.credits.map(c => c.id)));
      // the deep brain: the putamen moved by the shift that lays Z-Anatomy's thalamus and hippocampus (their centre) on this body's
      const centre = pts => [0, 1, 2].map(k => pts.reduce((t, p) => t + p[k], 0) / pts.length);
      const placedC = c => centre(ZA.place(ball(c).verts));
      const theirs = centre([placedC([0.012, 0.009, 1.630]), placedC([0.028, 0.004, 1.615])]), ours = centre([[12, -80, 1555], [28, -85, 1540]]);
      const pb = meta.organs.find(o => o.id === 'basal-ganglia'), pc = [0, 1, 2].map(k => (pb.box[k] + pb.box[k + 3]) / 2), want2 = placedC([0.026, 0.004, 1.632]).map((v, k) => v + ours[k] - theirs[k]);
      assert(pb.approx === 'z-anatomy-brain' && pb.src.join() === 'z-anatomy' && Math.hypot(...pc.map((v, k) => v - want2[k])) < 0.6 && /deep parts of the brain moved/.test(out), 'the putamen laid by the thalamus and hippocampus: ' + pc + ' (expected ' + want2 + ')');
      // placed: the nodes' centres where T0 and the warp put them, each grown to a 6 mm ball
      const nb = meta.organs.find(o => o.id === 'lymph-nodes-axillary').box;
      const want = [[0.14, 0.035, 1.31], [0.15, 0.035, 1.30]].map(p => ZA.place([p])[0]);
      const lo = [0, 1, 2].map(k => Math.min(...want.map(w => w[k])) - 3), hi = [0, 1, 2].map(k => Math.max(...want.map(w => w[k])) + 3);
      assert([0, 1, 2].every(k => Math.abs(nb[k] - lo[k]) < 0.6 && Math.abs(nb[k + 3] - hi[k]) < 0.6), `the nodes are not where they belong: ${nb} (expected ${lo} - ${hi})`);
      assert(Math.abs(want[0][0] - 140) < 40 && Math.abs(want[0][2] - (1310 - 74.8)) < 40, 'T0 is not millimetres with Z-Anatomy\'s origin moved: ' + want[0]);
      // kept under the skin: the trunk that ran out of the body ends inside it
      const sb = meta.organs.find(o => o.id === 'sympathetic-trunks').box;
      assert(sb[3] < 300 && sb[3] > 200, 'the nerve that left the body was not brought back under the skin: ' + sb);
      // a Z-Anatomy that can't be read leaves its organs out, and the model already here is not replaced by the poorer one
      fs.writeFileSync(path.join(src, 'Z-Anatomy.zip'), zipOf([['Z-Anatomy/Startup.blend', blend.subarray(0, 4000)]]));
      let poorer = '';
      try { zlearn('anatomy', 'fetch', '--from', src); } catch (e) { poorer = String(e.stdout || '') + String(e.stderr || e.message); }
      assert(/Z-Anatomy could not be read/.test(poorer) && /kept that one/.test(poorer) && /vagus-nerves/.test(poorer), 'a broken Z-Anatomy: ' + poorer);
      assert(JSON.parse(fs.readFileSync(path.join(zhome, 'cache', 'anatomy', 'body.json'), 'utf8')).built === meta.built, 'the model was replaced');
    } finally {
      fs.rmSync(zhome, { recursive: true, force: true }); fs.rmSync(src, { recursive: true, force: true });
    }
  });

  // The female body (#268, decision 14): HuBMAP's reference organs, a binary glTF (components/body/server/glb.js,
  // hubmap.js), written here from boxes (metres, +y up, +z the front, as HuBMAP's is) next to a little
  // BodyParts3D. Too few landmarks in so small a source to fit the male parts to her: nothing is fitted, and
  // that is said. Each organ of each body says where it comes from (src, credits), on its card too.
  await test('Body: a female body from HuBMAP\'s glTF (#268): organs read and placed, each one\'s source said, the tab switches bodies', async () => {
    const { zipOf } = await import('../lib/blend-fixture.mjs');
    const G = require(path.join(CODE, 'components', 'body', 'server', 'glb.js')), F = require(path.join(CODE, 'components', 'body', 'server', 'fit.js'));
    const fhome = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-fem-')), src = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-fem-src-'));
    const fenv = { ...ENV, LEARN_HOME: fhome, LEARN_PORT: SPARE[346] };
    const flearn = (...a) => execFileSync(process.execPath, [BIN, ...a], { env: fenv, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
    const corners = ([cx, cy, cz], [sx, sy, sz]) => [-1, 1].flatMap(x => [-1, 1].flatMap(y => [-1, 1].flatMap(z => [cx + x * sx / 2, cy + y * sy / 2, cz + z * sz / 2])));
    const QUADS = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
    const boxMesh = (c, sz) => ({ pos: corners(c, sz), tri: QUADS.flatMap(([a, b, c2, d]) => [a, b, c2, a, c2, d]) });
    let srv = null;
    try {
      // BodyParts3D: the skin, a kidney and the stomach (millimetres, +z up, -y the front)
      const obj = (name, c, sz) => { const p = corners(c, sz), v = []; for (let i = 0; i < p.length; i += 3) v.push(`v ${p[i]} ${p[i + 1]} ${p[i + 2]}`); return Buffer.from(`# English name : ${name}\n${v.join('\n')}\n${QUADS.flatMap(([a, b, c2, d]) => [`f ${a + 1} ${b + 1} ${c2 + 1}`, `f ${a + 1} ${c2 + 1} ${d + 1}`]).join('\n')}\n`); };
      const list = rows => 'concept id\tname\telement file id\n' + rows.map(r => r.join('\t')).join('\n') + '\n';
      fs.writeFileSync(path.join(src, 'isa_element_parts.txt'), list([['FMA1', 'skin', 'FJ1'], ['FMA2', 'left kidney', 'FJ2'], ['FMA3', 'stomach', 'FJ3']]));
      fs.writeFileSync(path.join(src, 'partof_element_parts.txt'), list([]));
      fs.writeFileSync(path.join(src, 'isa_BP3D_4.0_obj_99.zip'), zipOf([['isa_BP3D_4.0_obj_99/FJ1.obj', obj('Skin', [0, -100, 850], [600, 400, 1700])], ['isa_BP3D_4.0_obj_99/FJ2.obj', obj('Left kidney', [60, -80, 1030], [50, 40, 110])], ['isa_BP3D_4.0_obj_99/FJ3.obj', obj('Stomach', [40, -150, 1100], [90, 60, 110])]]));
      fs.writeFileSync(path.join(src, 'BodyParts3D_3.0_obj_99.zip'), zipOf(['FMA7370', 'FMA7371', 'FMA7333', 'FMA7383', 'FMA7337'].map((id, i) => [`BodyParts3D_3.0_obj_99/${id}.obj`, obj('lobe', [i < 2 ? 60 : -60, -110, 1200 + 10 * i], [80, 90, 100])])));
      // HuBMAP's woman: her skin (a node moved by its own transform), uterus, ovaries, a kidney, and a placenta no organ takes
      const tree = [['VH_F_integumentary_system', 'VH_F_skin', [0, 0, 0], [0.42, 1.7, 0.26], [0, 0.85, -0.1]],
        ['VH_F_reproductive_system / VH_F_uterus', 'VH_F_body_of_uterus', [-0.01, 0.95, 0.04], [0.05, 0.07, 0.04]],
        ['VH_F_reproductive_system / VH_F_ovary', 'VH_F_left_ovary', [0.05, 0.97, 0.03], [0.03, 0.02, 0.015]],
        ['VH_F_reproductive_system / VH_F_ovary', 'VH_F_right_ovary', [-0.06, 0.97, 0.03], [0.03, 0.02, 0.015]],
        ['VH_F_urinary_system / VH_F_kidney / VH_F_left_kidney', 'VH_F_kidney_capsule_L', [0.06, 1.03, -0.08], [0.05, 0.11, 0.04]],
        ['VH_F_reproductive_system / VH_F_placenta', 'VH_F_amnion', [0, 1.0, 0.2], [0.2, 0.2, 0.05]]];
      const glbOf = rows => {
        const nodes = [{ name: 'VH_F', children: [] }], at = new Map([['', 0]]);
        for (const [parents, name, c, sz, t] of rows) {
          let up = '';
          for (const p of parents.split(' / ')) { const key = up + '/' + p; if (!at.has(key)) { at.set(key, nodes.length); nodes[at.get(up)].children.push(nodes.length); nodes.push({ name: p, children: [] }); } up = key; }
          nodes[at.get(up)].children.push(nodes.length); nodes.push({ name, mesh: boxMesh(c, sz), ...(t ? { translation: t } : {}) });
        }
        return G.write(nodes);
      };
      fs.writeFileSync(path.join(src, '3d-vh-f-united.glb'), glbOf(tree));
      // the reader refuses what a mesh can't be (the file is untrusted): an index past its vertices, a vertex that is not a number
      const openBuf = b => ({ size: b.length, read: async (x, y) => b.subarray(x, y), close() {} });
      for (const [why, mesh] of [[/index past its vertices/, { pos: corners([0, 0, 0], [1, 1, 1]), tri: [0, 1, 99] }], [/not a sane number/, { pos: [NaN, 0, 0, 1, 0, 0, 0, 1, 0], tri: [0, 1, 2] }]]) {
        const b = G.write([{ name: 'r', children: [1] }, { name: 'bad', mesh }]), s1 = openBuf(b), g = await G.open(s1);
        let err = ''; try { await G.meshes(s1, g, G.meshNodes(g.json)); } catch (e) { err = e.message; }
        assert(why.test(err), 'a bad mesh read: ' + err);
      }
      { const b = G.write([{ name: 'r' }]); b.writeUInt32LE(b.length + 5, 8); let err = ''; try { await G.open(openBuf(b)); } catch (e) { err = e.message; } assert(/header says/.test(err), 'a GLB whose length lies: ' + err); }
      // a small file whose many primitives share one big accessor: read once, it would be unpacked for each (gigabytes)
      { const b = G.write([{ name: 'r', children: [1] }, { name: 'big', mesh: { pos: Array.from({ length: 3 * 30000 }, (_, i) => i % 7), tri: Array.from({ length: 30000 }, (_, i) => i) } }]), s1 = openBuf(b), g = await G.open(s1);
        g.json.meshes[0].primitives = Array(2000).fill(g.json.meshes[0].primitives[0]);
        let err = ''; try { await G.meshes(s1, g, G.meshNodes(g.json)); } catch (e) { err = e.message; } assert(/MB unpacked/.test(err), 'primitives sharing an accessor, unpacked: ' + err); }
      // the fit's geometry: an affine map is reproduced by the warp, a similarity found from three points
      const A = p => [1.1 * p[0] + 0.1 * p[2] + 5, 0.9 * p[1] - 3, 0.95 * p[2] + 0.05 * p[0] - 800];
      const pts = Array.from({ length: 30 }, (_, i) => [Math.sin(i) * 200, Math.cos(i * 1.7) * 150, i * 50]);
      const w = F.tps(pts, pts.map(A)), q = [33, -12, 400], e1 = Math.hypot(...w(q).map((v, k) => v - A(q)[k]));
      const S = p => [0.8 * -p[1] + 10, 0.8 * p[0] - 20, 0.8 * p[2] + 30], sim = F.similarity([[0, 0, 0], [100, 0, 0], [0, 50, 20]], [[0, 0, 0], [100, 0, 0], [0, 50, 20]].map(S)), e2 = Math.hypot(...sim([40, 40, 40]).map((v, k) => v - S([40, 40, 40])[k]));
      assert(e1 < 0.01 && e2 < 0.01, `the warp off an affine map by ${e1} mm, the similarity by ${e2} mm`);
      // the fetch: both bodies
      const out = flearn('anatomy', 'fetch', '--from', src);
      assert(/reading HuBMAP's female body/.test(out) && /too few landmarks to fit/.test(out) && /The female body: \d+ organs/.test(out), 'fetch: ' + out.slice(-600));
      const fm = JSON.parse(fs.readFileSync(path.join(fhome, 'cache', 'anatomy', 'female.json'), 'utf8')), ids = fm.organs.map(o => o.id);
      for (const id of ['skin', 'uterus', 'ovaries', 'kidney-left']) assert(ids.includes(id), `no ${id} in her body: ${ids}`);
      assert(!ids.includes('stomach') && fm.organs.length === 4, 'what is in her body: ' + ids);
      assert(fm.body === 'female' && fm.organs.every(o => o.src?.join() === 'hubmap' && !o.approx) && fm.credits[0].id === 'hubmap' && fm.credits[0].license === 'CC BY 4.0' && /HuBMAP/.test(fm.credits[0].by), 'her sources: ' + JSON.stringify({ src: fm.organs.map(o => o.src), credits: fm.credits }));
      // placed in this app's frame: millimetres, z up, -y the front; the skin by its node's own transform
      const near = (b, want) => b.every((v, k) => Math.abs(v - want[k]) < 0.6);
      const ub = fm.organs.find(o => o.id === 'uterus').box, sb = fm.organs.find(o => o.id === 'skin').box;
      assert(near(ub, [-35, -60, 915, 15, -20, 985]) && near(sb, [-210, -30, 0, 210, 230, 1700]), 'placed: uterus ' + ub + ', skin ' + sb);
      const male = JSON.parse(fs.readFileSync(path.join(fhome, 'cache', 'anatomy', 'body.json'), 'utf8')), mo = id => male.organs.find(o => o.id === id);
      assert([fm, male].every(m => m.organs.every(o => o.src.every(id => m.credits.some(c => c.id === id)))), 'a source without its credit');
      assert(mo('stomach').src.join() === 'bodyparts3d' && mo('thyroid').src.join() === 'here' && mo('thyroid').approx === 'thyroid' && male.credits.some(c => c.id === 'here') && male.credits.some(c => c.id === 'bodyparts3d'), 'his sources: ' + JSON.stringify(male.organs.map(o => [o.id, o.src])));
      assert(/uterus\s+Uterus\s+female: hubmap/.test(flearn('anatomy', 'organs')) && /female body: 4 organs/.test(flearn('anatomy', 'status')), 'organs and status say which body has what');
      // served: hers by its own names, nothing else under /anatomy/
      fs.mkdirSync(path.join(fhome, 'topics', 'body'), { recursive: true });
      fs.writeFileSync(path.join(fhome, 'topics', 'body', 'topic.json'), JSON.stringify({ title: 'The body', target: 4, skills: [{ id: '1', name: 'Organs', level: 1 }] }));
      fs.writeFileSync(path.join(fhome, 'topics', 'body', 'glossary.md'), '# Glossary\n\n## uterus\nskill: 1\nThe womb.\n\n## stomach\nskill: 1\nThe bag the food waits in.\n\n## thyroid gland\nskill: 1\nA gland in the neck.\n');
      flearn('anatomy', 'init', 'body');
      srv = serveOwn(fenv);
      await srv.up(() => fetch(`http://localhost:${SPARE[346]}/api/ping`).then(r => r.ok).catch(() => false), 'body server');
      const B = `http://localhost:${SPARE[346]}`;
      assert((await fetch(B + '/anatomy/female.json')).ok && (await (await fetch(B + '/anatomy/female.bin')).arrayBuffer()).byteLength === fm.bytes && !/octet-stream/.test((await fetch(B + '/anatomy/female.bin.gz')).headers.get('content-type') || ''), 'her files served (and only by their names)');
      // the tab: the male body first, the switch, his cards say where each organ comes from
      await page.nav(`${B}/#/body/notebook/body`, 2000);
      await page.eval(`localStorage.removeItem('learn:bodyWhich')`);
      await page.nav(`${B}/#/body/notebook/body`, 2000);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0 && document.querySelector('.body-which')`, { timeout: 8000 });
      const cardOf = async id => { await page.eval(`document.querySelector('.body-organ[data-organ="${id}"]').click()`); await sleep(300); return page.eval(`({ src: document.querySelector('.body-card .body-source')?.innerText || '', approx: document.querySelector('.body-card .body-approx-note summary')?.textContent || '' })`); };
      assert(await page.eval(`document.querySelector('.body-which .on')?.dataset.body`) === 'male', 'the male body first');
      let c = await cardOf('stomach');
      assert(/From: BodyParts3D \(CC BY 4\.0\)/.test(c.src) && !c.approx, 'his stomach\'s card: ' + JSON.stringify(c));
      c = await cardOf('thyroid');
      assert(/From: Drawn here \(MIT\)/.test(c.src) && /drawn here/.test(c.approx), 'his thyroid\'s card: ' + JSON.stringify(c));
      // hers: her organs, the uterus's card says HuBMAP; what she lacks is listed, not hidden; the choice is kept
      await page.eval(`document.querySelector('.body-which [data-body="female"]').click()`);
      await page.waitFor(`document.querySelector('.body-which .on')?.dataset.body === 'female' && !!document.querySelector('.body-organ[data-organ="uterus"]')`, { timeout: 8000 });
      const rows = await page.eval(`[...document.querySelectorAll('.body-organ')].map(b => b.dataset.organ)`);
      assert(rows.includes('uterus') && !rows.includes('stomach') && !rows.includes('testes'), 'her organs: ' + rows);
      c = await cardOf('uterus');
      assert(/From: HuBMAP Human Reference Atlas \(CC BY 4\.0\)/.test(c.src) && !c.approx, 'her uterus\'s card: ' + JSON.stringify(c));
      const absent = await page.eval(`document.querySelector('.body-absent')?.innerText || ''`);
      assert(/Not in this body/.test(absent) && /Stomach/.test(await page.eval(`document.querySelector('.body-absent p')?.textContent || ''`)), 'what her body lacks: ' + absent);
      assert(/HuBMAP/.test(await page.eval(`document.querySelector('.body-credit').innerText`)), 'her credit line');
      await page.shot('body-female');
      await page.nav(`${B}/#/body/notebook/body`, 1500);
      await page.waitFor(`document.querySelector('.body-which .on')?.dataset.body === 'female'`, { timeout: 8000 });
      await page.eval(`document.querySelector('.body-which [data-body="male"]').click()`);
      await page.waitFor(`document.querySelector('.body-which .on')?.dataset.body === 'male'`, { timeout: 8000 });
      // a part only the other body has, searched for on hers: said, and shown on his (#305)
      await page.eval(`document.querySelector('.body-which [data-body="female"]').click()`);
      await page.waitFor(`document.querySelector('.body-which .on')?.dataset.body === 'female' && document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      await page.click('.body-find-q'); await page.type('stomach'); await sleep(200);
      assert(/on the male body/.test(await page.eval(`document.querySelector('.body-find-row').innerText`)), 'his stomach, from her body');
      await page.key('Enter');
      await page.waitFor(`document.querySelector('.body-which .on')?.dataset.body === 'male' && document.querySelector('.body-card:not([hidden]) .body-card-name')?.textContent === 'Stomach'`, { timeout: 8000 });
      await page.eval(`document.querySelector('[data-act="leave-view"]').click()`);
      // (a link to it opens his too, though she was picked before: the pick holds for the visit, a link is a new one)
      await page.nav(`${B}/#/body/wiki`, 800);
      await page.eval(`localStorage.setItem(Object.keys(localStorage).find(k => /bodyWhich/.test(k)), JSON.stringify('female'))`);
      await page.nav(`${B}/#/body/notebook/body/stomach`, 1200);
      await page.waitFor(`document.querySelector('.body-which .on')?.dataset.body === 'male' && /Stomach/.test(document.querySelector('.body-viewbar:not([hidden])')?.innerText || '')`, { timeout: 8000 });
      await page.eval(`localStorage.setItem(Object.keys(localStorage).find(k => /bodyWhich/.test(k)), JSON.stringify('male'))`);
      // a view about her (a lesson's body:uterus) opens on her body, for once; the learner's switch still wins
      await page.nav(`${B}/#/body/notebook/body/uterus`, 1500);
      await page.waitFor(`document.querySelector('.body-which .on')?.dataset.body === 'female' && /Uterus/.test(document.querySelector('.body-viewbar:not([hidden])')?.innerText || '')`, { timeout: 8000 });
      await page.eval(`document.querySelector('.body-which [data-body="male"]').click()`);
      await page.waitFor(`document.querySelector('.body-which .on')?.dataset.body === 'male'`, { timeout: 8000 }); await sleep(800);
      assert(await page.eval(`document.querySelector('.body-which .on')?.dataset.body`) === 'male', 'switched back to her body against the learner\'s choice');
      assert(/about the female body: Female, above, shows it/.test(await page.eval(`document.querySelector('.body-viewbar-other')?.textContent || ''`)), 'her view on his body says which body it is about');
      // the phone: the switch is a thumb's size and nothing runs off the screen
      try {
        await page.phone(390, 844);
        await page.nav(`${B}/#/body/notebook/body`, 2000);
        await page.waitFor(`!!document.querySelector('.body-which button') && document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
        const ph = await page.eval(`(() => { const r = [...document.querySelectorAll('.body-which button, .body-mode button')].map(b => b.getBoundingClientRect()); return { h: Math.min(...r.map(x => x.height)), right: Math.max(...r.map(x => x.right)), sideways: document.scrollingElement.scrollWidth > innerWidth + 1 }; })()`);
        assert(ph.h >= 30 && ph.right <= 390 && !ph.sideways, 'the switch on a phone: ' + JSON.stringify(ph));
        await page.shot('body-female-phone');
      } finally { await page.size(1400, 900); await sleep(300); }
      assert(/body: "other" is not one of male, female/.test((await import(path.join(CODE, 'components', 'body', 'web', 'anatomy.js'))).resolveView('heart-inside?body=other').problems.map(p => p.why).join()), 'a bad body= in a view');
      assert(page.errors.length === 0, 'no JS errors: ' + page.errors.join('\n'));
    } finally {
      srv?.kill();
      fs.rmSync(fhome, { recursive: true, force: true }); fs.rmSync(src, { recursive: true, force: true });
    }
  });

  // the organs from Z-Anatomy by the words a glossary uses: each the organ it names, and the near
  // misses not (Peyer's patches are in the gut's wall, not in its lymph nodes)
  await test('Body: glossary terms find the lymph nodes, tonsils and nerves they name, and only those', async () => {
    const C = require(path.join(CODE, 'components', 'body', 'web', 'anatomy.js'));
    const covers = term => Object.entries(C.coverage([{ term }], null, null)).filter(([, c]) => c.covered).map(([id]) => id).sort().join(' ');
    const want = {
      'lymph node': 'lymph-nodes-abdomen lymph-nodes-axillary lymph-nodes-chest lymph-nodes-neck lymph-nodes-pelvis',
      'axillary lymph nodes': 'lymph-nodes-axillary', 'inguinal lymph nodes': 'lymph-nodes-pelvis', 'mediastinal lymph nodes': 'lymph-nodes-chest',
      'vagus nerve': 'vagus-nerves', 'sympathetic nerves': 'sympathetic-trunks', 'sympathetic trunk': 'sympathetic-trunks',
      'facial nerve': 'cranial-nerves', 'optic nerve': 'optic-nerves', 'sciatic nerve': 'spinal-nerves', 'brachial plexus': 'spinal-nerves',
      'tonsils': 'tonsils', "Peyer's patches": 'small-intestine', 'thoracic duct': 'lymph-ducts', 'caecum': 'caecum', 'appendix': 'caecum', 'sigmoid colon': 'sigmoid-colon', 'colon': 'caecum large-intestine sigmoid-colon', 'rectum': 'large-intestine', 'esica': 'sigmoid-colon', 'parathyroid glands': 'parathyroids', 'parathyroid hormone': 'parathyroids', 'przytarczyce': 'parathyroids', 'thyroid gland': 'thyroid', 'cisterna chyli': 'lymph-ducts', 'przewód piersiowy': 'lymph-ducts', 'nerw błędny': 'vagus-nerves', 'węzły chłonne': 'lymph-nodes-abdomen lymph-nodes-axillary lymph-nodes-chest lymph-nodes-neck lymph-nodes-pelvis',
      'synapse': '', 'nerve impulse': '', 'lymphocyte': '', 'cerebellar tonsil': '',
    };
    const wrong = Object.entries(want).filter(([t, ids]) => covers(t) !== ids).map(([t, ids]) => `${t}: ${covers(t) || '(none)'} (expected ${ids || 'none'})`);
    assert(!wrong.length, 'terms that find the wrong organs:\n  ' + wrong.join('\n  '));
    // every organ id is unique, and every one from Z-Anatomy is marked approximate and has its Polish name
    const ids = C.ORGANS.map(o => o.id);
    assert(new Set(ids).size === ids.length, 'organ ids repeat');
    const pl = (await import('file://' + path.join(CODE, 'components', 'body', 'web', 'i18n', 'pl.js'))).default;
    const za = C.ORGANS.filter(o => o.za);
    // (the lymph nodes and nerves, and since #268 the deep parts of the male brain, placed their own way)
    const zaOk = o => (o.za.brain ? o.approx === 'z-anatomy-brain' : o.approx === 'z-anatomy') && C.APPROX[o.approx] && pl[o.name] && o.pl?.length;
    assert(za.length === 13 && za.every(zaOk), 'Z-Anatomy organs without approx or Polish: ' + za.filter(o => !zaOk(o)).map(o => o.id));
  });

  // The search box and the links to a part (#305), without a page: components/body/web/find.js
  await test('Body: a part is found by its names, the glossary\'s and a slip of the fingers, and what the model lacks is said (#305)', async () => {
    const C = require(path.join(CODE, 'components', 'body', 'web', 'anatomy.js')), F = require(path.join(CODE, 'components', 'body', 'web', 'find.js'));
    const gl = [{ term: 'diaphragm', native: 'przepona', short: 'A muscle.' }, { term: 'gastric lining', aliases: ['stomach wall'], short: 'x' }, { term: 'neuron', short: 'A cell of the brain and the spinal cord.' }, { term: 'insulin', short: 'x' }];
    const all = F.places(gl, { terms: { stomach: ['gastric lining'] } }), s = q => F.search(all, q, gl), first = q => s(q).hits[0]?.place.ref;
    const want = { diaphragm: 'diaphragm', Dia: 'diaphragm', diafragm: 'diaphragm', przepona: 'diaphragm', zoladek: 'stomach', 'gastric lining': 'stomach', 'kidney left': 'kidney-left', kidneys: 'kidney-left,kidney-right', heart: 'left-atrium,right-atrium,ventricles',
      gut: 'gut', womb: 'uterus', nephron: 'kidney-left,kidney-right', insulin: 'pancreas', 'sciatic nerve': 'spinal-nerves', lungs: 'lung-left,lung-right' };
    const wrong = Object.entries(want).filter(([q, ref]) => first(q) !== ref).map(([q, ref]) => `${q}: ${first(q)} (expected ${ref})`);
    assert(!wrong.length, 'found wrongly:\n  ' + wrong.join('\n  '));
    assert(!s('ear').hits.length && s('ear').miss?.word === 'ear' && s('ear').near.length, '"ear" is not in "heart": ' + JSON.stringify(s('ear').hits.map(x => x.place.ref)));
    assert(s('neuron').miss?.how === 'text' && s('neuron').near.map(x => x.place.ref).join(' ') === 'cerebrum,cerebellum spinal-cord', 'a term with no part: what its definition names: ' + JSON.stringify(s('neuron')));
    assert(!s('').hits.length && !s('qqqq').hits.length && !s('qqqq').miss, 'nothing');
    const title = t => F.placeOfTitle(t, all)?.ref;
    assert(title('The kidneys: filter everything') === 'kidney-left,kidney-right' && title('The gut and the liver: from food to fuel') === 'gut' && title('Fat in the blood') === undefined, 'titles');
    for (const [t, ref] of Object.entries({ 'Thyroid hormones': 'thyroid', 'Stomach and digestion': 'stomach', 'How the heart drives circulation': 'left-atrium,right-atrium,ventricles', 'The heart: atria and ventricles': 'left-atrium,right-atrium,ventricles',
      'Atria and ventricles of the heart': 'left-atrium,right-atrium,ventricles', 'The kidneys and the ureters': 'kidney-left,kidney-right,ureters' })) assert(title(t) === ref, `the title "${t}": ${title(t)}`);
    assert(C.resolveView('kidney-left,kidney-right,ureters', null).view.names.join() === 'Kidneys,Ureters', 'a group among others by its name');
    // a term linked to organs that are no group: them, by their names, in the search as in its link; a group's English name in a Polish UI
    const g2 = [{ term: 'gallstone', short: 'x' }, { term: 'mitral side', short: 'x' }], l2 = { terms: { liver: ['gallstone'], gallbladder: ['gallstone'], 'left-atrium': ['mitral side'], ventricles: ['mitral side'] } };
    const a2 = F.places(g2, l2), hit2 = F.search(a2, 'gallstone', g2).hits[0];
    assert(hit2.place.name === 'Liver, Gallbladder and bile ducts' && hit2.via === 'gallstone', 'gallstone: ' + JSON.stringify([hit2.place.name, hit2.via]));
    assert(F.search(a2, 'mitral side', g2).hits[0].place.ref === 'left-atrium,ventricles' && F.placeOfTerm(g2[1], g2, l2).ref === 'left-atrium,ventricles', 'part of a group is not the whole of it');
    // every place opens a view; the groups have Polish names
    const pl = (await import('file://' + path.join(CODE, 'components', 'body', 'web', 'i18n', 'pl.js'))).default;
    const bad = all.filter(p => !C.resolveView(p.ref, null).view?.show.length ).map(p => p.ref);
    assert(!bad.length, 'places with no view: ' + bad);
    const inPl = F.places([], null, n => pl[n] || n);
    assert(F.search(inPl, 'whole large intestine').hits[0]?.place.ref === 'caecum,sigmoid-colon,large-intestine', 'a group by its English name in a Polish UI');
    assert(C.GROUPS.every(g => pl[g.name]), 'groups with no Polish name: ' + C.GROUPS.filter(g => !pl[g.name]).map(g => g.name));
    assert(C.resolveView('kidney-left,nowhere', null).problems[0]?.error, 'a list with an organ that is none');
    // several at once (#324): the parts of a list, and the ref they make with what is shown
    const m = q => { const r = F.searchAll(all, q, gl); return [r.together.map(p => p.ref).join(' '), r.lost.join(), r.hits[0]?.place.ref || ''].join('|'); };
    for (const [q, r] of Object.entries({ 'kidneys, aorta, diaphr': 'kidney-left,kidney-right aorta||diaphragm', 'nerki; żołądek': 'kidney-left,kidney-right||stomach', 'ear, liver': '|ear|liver', 'liver, ': 'liver||', 'liver, liver, gut': 'liver||gut', liver: '||liver', ', liver': '||liver' })) assert(m(q) === r, `"${q}": ${m(q)}`);
    const own = { views: [{ id: 'mine', name: 'x', show: ['liver'] }] };
    assert(C.picksOf('liver,aorta?hide=aorta', own).join() === 'liver,aorta' && C.picksOf('gut', own).join() === 'gut' && ['mine', 'heart-inside', 'liver?hl=aorta', '?show=liver', 'nowhere', ''].every(r => C.picksOf(r, own) === null), 'what is a list of parts');
    const adds = [['', ['liver'], 'liver'], ['liver', ['aorta'], 'liver,aorta'], ['liver,aorta', ['liver'], 'liver,aorta'], ['gut', ['liver', 'aorta'], 'gut,aorta'], ['liver,aorta', ['gut'], 'aorta,gut'], ['heart-inside', ['liver'], 'liver'],
      ['heart-inside?from=back&hide=stomach', ['liver'], 'liver'], ['gut?hide=liver,stomach&cut=left&from=back', ['liver', 'spleen'], 'gut,spleen?from=back&hide=stomach']];
    for (const [ref, ids, want] of adds) assert(C.addPicks(ref, ids, own) === want, `${ref} + ${ids}: ${C.addPicks(ref, ids, own)}`);
    assert(C.dropPicks('liver,aorta?hide=liver&from=back', ['liver'], own) === 'aorta?from=back' && C.dropPicks('liver', ['liver'], own) === null, 'taken out');
  });
  // The parathyroid glands (#264), drawn on the back of the drawn thyroid's lobes: four, two a side, the
  // upper pair at the cricoid's lower border, the lower near the lower poles, each touching its lobe
  await test('Body: four parathyroid glands sit on the back of the thyroid\'s lobes, at the textbook heights (#264)', async () => {
    const A = require(path.join(CODE, 'components', 'body', 'server', 'anatomy.js')), ZA = require(path.join(CODE, 'components', 'body', 'server', 'zanatomy.js'));
    const th = A.makeThyroid(), pa = A.makeParathyroids(th), P = pa.pos;
    const glands = ZA.pieces(P.length / 3, pa.tri).map(vs => { const c = [0, 1, 2].map(k => vs.reduce((s, v) => s + P[3 * v + k], 0) / vs.length); return { c, h: Math.max(...vs.map(v => P[3 * v + 2])) - Math.min(...vs.map(v => P[3 * v + 2])) }; });
    assert(glands.length === 4 && glands.every(g => g.h > 5 && g.h < 7), 'four glands about 6 mm long: ' + JSON.stringify(glands));
    const lobe = s => { const q = []; for (let i = 0; i < th.pos.length; i += 3) if (s * th.pos[i] > 4) q.push([th.pos[i], th.pos[i + 1], th.pos[i + 2]]); return q; };
    for (const s of [-1, 1]) {
      const mine = glands.filter(g => s * g.c[0] > 0).sort((a, b) => b.c[2] - a.c[2]), L = lobe(s);
      assert(mine.length === 2 && Math.abs(mine[0].c[2] - A.PARATHYROID_Z.upper) < 1 && Math.abs(mine[1].c[2] - A.PARATHYROID_Z.lower) < 1, 'heights on side ' + s + ': ' + JSON.stringify(mine));
      for (const g of mine) {
        // behind the lobe's middle, within 2 mm of its surface, on its inner half
        const at = L.filter(p => Math.abs(p[2] - g.c[2]) < 2.5), ys = at.map(p => p[1]), xs = at.map(p => Math.abs(p[0]));
        const near = Math.min(...L.map(p => Math.hypot(p[0] - g.c[0], p[1] - g.c[1], p[2] - g.c[2])));
        assert(g.c[1] > (Math.min(...ys) + Math.max(...ys)) / 2 && near < 3 && Math.abs(g.c[0]) < (Math.min(...xs) + Math.max(...xs)) / 2 + 1, 'a gland not on the back of its lobe: ' + JSON.stringify({ g, near }));
      }
    }
  });

  // The caecum and the sigmoid colon (#265): BodyParts3D's are the ends of its ascending and descending
  // colon parts, cut off where the textbooks put the boundary (components/body/server/colon.js)
  await test('Body: the caecum is cut below the ileocaecal opening and the sigmoid colon where the descending colon turns in (#265)', async () => {
    const CO = require(path.join(CODE, 'components', 'body', 'server', 'colon.js'));
    // a box with its faces in 5 mm squares, named as BodyParts3D names its parts
    const box = (name, a, b) => {
      const pos = [], tri = [];
      for (let ax = 0; ax < 3; ax++) for (const side of [0, 1]) {
        const u = (ax + 1) % 3, v = (ax + 2) % 3, nu = Math.max(1, Math.round((b[u] - a[u]) / 5)), nv = Math.max(1, Math.round((b[v] - a[v]) / 5)), base = pos.length / 3;
        for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) { const p = []; p[ax] = side ? b[ax] : a[ax]; p[u] = a[u] + (b[u] - a[u]) * i / nu; p[v] = a[v] + (b[v] - a[v]) * j / nv; pos.push(...p); }
        for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const q = base + i * (nv + 1) + j; tri.push(...(side ? [q, q + nv + 1, q + nv + 2, q, q + nv + 2, q + 1] : [q, q + nv + 2, q + nv + 1, q, q + 1, q + nv + 2])); }
      }
      return { pos: new Float32Array(pos), tri: new Uint32Array(tri), name };
    };
    const join = (name, ms) => { let n = 0; const pos = [], tri = []; for (const m of ms) { pos.push(...m.pos); tri.push(...[...m.tri].map(i => i + n)); n += m.pos.length / 3; } return { pos: new Float32Array(pos), tri: new Uint32Array(tri), name }; };
    const asc = box('Ascending colon', [-110, -130, 860], [-70, -90, 1050]), icj = box('Ileocecal junction', [-70, -125, 895], [-50, -110, 915]);
    const app = box('Appendix', [-90, -125, 850], [-75, -115, 858]), rect = box('Rectum', [-15, -60, 760], [15, -30, 840]);
    const desc = join('Descending colon', [box('', [70, -130, 880], [110, -90, 1050]), box('', [-10, -130, 840], [110, -90, 880])]);
    const tr = box('Transverse colon', [-110, -130, 1050], [110, -90, 1080]);
    const r = CO.split([asc, desc, tr, icj, app, rect]);
    const zs = ms => ms.flatMap(m => [...m.pos].filter((_, i) => i % 3 === 2)), xs = ms => ms.flatMap(m => [...m.pos].filter((_, i) => i % 3 === 0));
    assert(Math.abs(r.valve - 905) < 1 && Math.abs(r.turn - 880) < 0.5, 'the boundaries: ' + JSON.stringify({ valve: r.valve, turn: r.turn }));
    // the caecum: the ascending colon below the opening, with the junction and the appendix; cut straight
    assert(r.caecum?.length === 3 && Math.max(...zs([r.caecum[0]])) <= r.valve + 0.01 && Math.min(...zs(r.caecum)) === 850 && r.caecum.includes(icj) && r.caecum.includes(app), 'the caecum');
    // the sigmoid colon: the turn to the middle and nothing of the column above it
    assert(r.sigmoid?.length === 1 && Math.max(...zs(r.sigmoid)) <= 880.01 && Math.min(...xs(r.sigmoid)) === -10, 'the sigmoid colon');
    // what is left: the rest of the colon, the rectum, and no part twice
    const rest = r.rest.map(m => m.name).sort();
    assert(JSON.stringify(rest) === JSON.stringify(['Ascending colon', 'Descending colon', 'Rectum', 'Transverse colon']) && Math.min(...zs(r.rest.filter(m => m.name === 'Ascending colon'))) >= r.valve - 0.01, 'the rest: ' + rest);
    // no area lost or gained by the cuts
    const area = ms => ms.reduce((s, m) => { for (let i = 0; i < m.tri.length; i += 3) { const p = [0, 1, 2].map(j => [0, 1, 2].map(k => m.pos[3 * m.tri[i + j] + k])), u = p[1].map((v, k) => v - p[0][k]), w = p[2].map((v, k) => v - p[0][k]); s += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2; } return s; }, 0);
    assert(Math.abs(area([...r.rest, ...r.caecum, ...r.sigmoid]) - area([asc, desc, tr, icj, app, rect])) < 1, 'area changed by the cuts');
    // a colon without the junction part keeps its caecum in the ascending colon, and says so
    const r2 = CO.split([asc, desc, rect]);
    assert(r2.caecum === null && r2.valve === null && r2.sigmoid, 'without the junction');
  });

  // The thoracic duct (#263), which no source has, drawn along its textbook course among the body's own
  // structures (components/body/server/lymph.js): here among boxes laid out as a body's are (+z up, -y the
  // front, +x the body's left), a spine with gaps where the discs would be, as HuBMAP's spine has.
  await test('Body: the thoracic duct is drawn from the cisterna to the left venous angle, between the aorta and the azygos, then by the oesophagus\'s left side (#263)', async () => {
    const LY = require(path.join(CODE, 'components', 'body', 'server', 'lymph.js'));
    const box = ([x0, y0, z0], [x1, y1, z1]) => {
      const pos = [], tri = [];
      for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) pos.push(x, y, z);
      for (const q of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) tri.push(q[0], q[1], q[2], q[0], q[2], q[3]);
      return { pos: new Float32Array(pos), tri: new Uint32Array(tri) };
    };
    // the vertebral bodies, L2 (its middle at z 0) up to C7 (z 350), 25 mm apart with 5 mm gaps
    const keys = ['L2', 'L1', ...Array.from({ length: 12 }, (_, i) => 'T' + (12 - i)), 'C7'], z = k => 25 * keys.indexOf(k);
    const V = new Map(keys.map(k => [k, box([-15, -12, z(k) - 10], [15, 13, z(k) + 10])]));
    const aorta = box([10, -32, -30], [28, -14, z('T4')]), azygos = box([-17, -18, z('L1') + 5], [-11, -13, z('T4')]);
    const esophagus = box([-7, -34, z('T8')], [7, -16, 380]);
    const ijL = box([20, -48, 335], [30, -38, 390]), scL = box([20, -48, 325], [90, -40, 335]), ijR = box([-30, -48, 335], [-20, -38, 390]), scR = box([-90, -48, 325], [-20, -40, 335]);
    const L = { vertebrae: V, spine: [...V.values()], aorta, azygos, esophagus, others: [], veins: [ijL, scL, ijR, scR], angleL: LY.venousAngle(ijL, scL), angleR: LY.venousAngle(ijR, scR) };
    const d = LY.makeLymphDucts(L);
    assert(d && d.mesh.tri.length > 1000, 'no duct: ' + JSON.stringify(d && d.report));
    const P = d.points, at = zz => P.reduce((a, b) => (Math.abs(b[2] - zz) < Math.abs(a[2] - zz) ? b : a));
    // from the cisterna on the second lumbar vertebra, all of it in front of the spine
    assert(Math.abs(P[0][2] - z('L2')) < 3 && P.every(p => p[1] < -12 || p[2] > z('C7') - 2), 'where it starts, or a point inside the spine: ' + JSON.stringify(P[0]));
    // below the crossing between the aorta (its right side at x 10) and the azygos (its left side at x -11)
    for (const k of ['L1', 'T12', 'T10', 'T8']) { const p = at(z(k)); assert(p[0] > -11 && p[0] < 10, `at ${k}, not between the aorta and the azygos: ${p.map(v => v.toFixed(1))}`); }
    // above it, by the oesophagus's left side (x 7), not behind its middle
    for (const k of ['T3', 'T1']) { const p = at(z(k)); assert(p[0] > 7, `at ${k}, not left of the oesophagus: ${p.map(v => v.toFixed(1))}`); }
    // and it ends on the left veins where they meet, after arching no higher than 2 cm above the seventh cervical vertebra
    const end = P[P.length - 1], A = L.angleL;
    assert(Math.hypot(end[0] - A[0], end[1] - A[1], end[2] - A[2]) < 8 && end[0] > 15, 'its end is not at the left venous angle: ' + end.map(v => v.toFixed(1)) + ' (the angle ' + A.map(v => v.toFixed(1)) + ')');
    assert(Math.max(...P.map(p => p[2])) < z('C7') + 20, 'the arch rises too high: ' + Math.max(...P.map(p => p[2])).toFixed(0));
    assert(/thoracic duct \d+ cm/.test(d.report), 'its report: ' + d.report);
    // a body missing what it is drawn among gets none, not a duct in the wrong place
    assert(LY.makeLymphDucts({ ...L, aorta: null }) === null && LY.makeLymphDucts({ ...L, vertebrae: new Map([...V].filter(([k]) => k !== 'T4')) }) === null, 'a duct without its landmarks');
  });
}
