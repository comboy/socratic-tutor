#!/usr/bin/env node
// Drafts on several machines, at random (#304): the browser's machinery (web/js/draftsync.js) of two
// machines, one with two tabs, against the server's own code (app/drafts.js), in one process and in
// virtual time, over a network that is slow, reorders, loses requests and loses answers. The learner
// types words no two of which are alike, deletes, sends, takes and drops what is offered, reloads.
//   node test/drafts-sim.mjs [runs] [seed]
// It must hold: at every moment, a word typed is in a box, on the server, sent, or was deleted or
// dropped by hand; a box is never emptied or replaced by itself unless its text is somewhere else;
// a sent text is in no box and no offer at the end; and at the end all is still and agrees.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-sim-'));
fs.mkdirSync(path.join(HOME, 'topics/demo'), { recursive: true }); fs.writeFileSync(path.join(HOME, 'topics/demo/topic.json'), '{"title":"d","skills":[]}');
process.env.LEARN_HOME = HOME;
process.on('exit', () => fs.rmSync(HOME, { recursive: true, force: true }));
const require = createRequire(import.meta.url);
const D = require('../app/drafts.js'), { makeSync } = await import('../web/js/draftsync.js');
const ID = 'draft:answer:demo';
const tokens = s => String(s || '').match(/w\d+x/g) || [];

async function run(seed, steps = 60) {
  let x = seed * 2654435761 >>> 0 || 1;
  const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }, pick = a => a[Math.floor(rnd() * a.length)];
  fs.rmSync(D.FILE, { force: true });
  // virtual time
  let clock = 1e6, order = 0; const queue = [];
  const later = (f, ms) => { const e = { at: clock + (ms || 0), o: order++, f }; queue.push(e); return e; }, cancel = e => { if (e) e.f = null; };
  const settleMicro = () => new Promise(r => setImmediate(r));
  async function until(t) {
    for (;;) {
      queue.sort((a, b) => a.at - b.at || a.o - b.o);
      if (!queue.length || queue[0].at > t) break;
      const e = queue.shift(); if (!e.f) continue;
      clock = Math.max(clock, e.at); e.f(); await settleMicro();
    }
    clock = t;
  }
  let rough = true, n = 0, closed = 0;
  const log = [], sent = [], gone = new Set(), typed = new Set(), pages = [], made = new Map(), again = new Set(), at = new Map(), sentAt = new Map();   // again: a text the learner came to twice by cutting, or a live draft a send left alone: theirs to have   // gone: deleted, dropped or sent words
  const say = (...a) => log.push(`${clock} ${a.join(' ')}`);
  const doc = () => D.list(0).docs[ID] || { value: null };
  const fail = why => { throw new Error(`${log.slice(-(Number(process.env.SIM) || 60)).join("\n")}\nseed ${seed}: ${why}\nserver ${JSON.stringify(doc())}\n${pages.map(p => `${p.name} ${JSON.stringify(p.box())} ${JSON.stringify(p.m.data['sync:' + ID])} taken ${JSON.stringify(p.m.data['taken:' + ID])}`).join('\n')}`); };
  const net = (m, page, fn) => new Promise((ok, no) => {
    const lost = () => !m.online || (rough && rnd() < 0.12), slow = () => (rough ? 5 + rnd() * rnd() * 6000 : 5);
    if (lost()) return void later(() => { if (page.alive) no(new Error('offline')); }, slow());
    later(() => {
      const seq = D.list(0).seq; let v, err; try { v = JSON.parse(JSON.stringify(fn())); } catch (e) { err = e; }
      if (D.list(0).seq !== seq) for (const p of pages) later(() => { if (p.alive && p.m.online) p.sync.changed(); }, slow());
      if (lost()) return void later(() => { if (page.alive) no(new Error('answer lost')); }, slow());
      later(() => { if (page.alive) err ? no(err) : ok(v); }, slow());
    }, slow());
  });
  function open(m, name) {
    const page = { m, name, alive: true, busy: false, box: () => m.store.get(ID, '') };
    page.sync = makeSync({ store: { ...m.store, set: (k, v) => { const s = JSON.stringify(v), was = m.data[k]; m.data[k] = s; if (s !== was) page.sync?.written(k); }, del: k => { if (k in m.data) { delete m.data[k]; page.sync?.written(k); } } },
      now: () => clock, later: (f, ms) => later(() => { if (page.alive) f(); }, ms), cancel, tell: (_, what) => { if (what === 'adopted') say(name, 'box now', JSON.stringify(page.box())); },
      list: since => net(m, page, () => D.list(since)), save: body => { if (process.env.SIM) say(name, 'asks', JSON.stringify(body.saves)); return net(m, page, () => { const r = D.save(body); if (process.env.SIM) say(name, 'gets', JSON.stringify(r.results)); return r; }); } });
    page.set = v => { if (v.trim()) { const k = v.trim(); if (sent.includes(k) || (made.has(k) && made.get(k) !== m)) again.add(k); else made.set(k, m); at.set(k, clock); } m.data[ID] = JSON.stringify(v); page.sync.written(ID); };
    pages.push(page); page.sync.pull();
    return page;
  }
  function machine(name, tabs) {
    const data = {}, m = { name, data, online: true };
    m.store = { get: (k, d) => (k in data ? JSON.parse(data[k]) : d), set: (k, v) => { data[k] = JSON.stringify(v); }, del: k => { delete data[k]; }, keys: () => Object.keys(data) };
    if (rnd() < 0.3) { const w = `w${++n}x`; typed.add(w); data[ID] = JSON.stringify(w); say(name, 'old draft', w); }
    for (let i = 0; i < tabs; i++) open(m, name + (tabs > 1 ? i + 1 : ''));
    return m;
  }
  const ms = [machine('A', rnd() < 0.4 ? 2 : 1), machine('B', 1)];
  const everywhere = () => { const d = doc(); return new Set([...ms.flatMap(m => tokens(m.store.get(ID, ''))), ...tokens(d.value?.text), ...(d.kept || []).flatMap(k => tokens(k.value.text))]); };
  const conserved = () => { const have = everywhere(); for (const w of typed) if (!have.has(w) && !gone.has(w)) fail(`${w} is lost`); };
  const lose = (from, to) => { const left = new Set(tokens(to)); for (const w of tokens(from)) if (!left.has(w)) gone.add(w); };
  function send(p) {
    const text = p.box(); if (!text.trim() || p.busy) return;
    p.busy = true; const from = p.sync.sending(ID);
    say(p.name, 'sends', text);
    // (the message itself is asked again until it has its answer, as postJSON does; the server takes it once)
    let once = false; const pressed = clock;
    const go = left => net(p.m, p, () => { if (!once) { once = true; sent.push(text); sentAt.set(text, pressed); tokens(text).forEach(w => gone.add(w)); say('server has', text); D.sent({ topic: 'demo', from: JSON.parse(JSON.stringify(from)) }); const v = doc().value?.text.trim(); if (v) again.add(v); } return 1; })
      .then(() => { if (p.box() === text) p.set(''); p.sync.sendingDone(ID, true); p.busy = false; say(p.name, 'sent'); }, () => (left ? go(left - 1) : (p.sync.sendingDone(ID, false), p.busy = false, say(p.name, 'not sent, it thinks'))));
    go(3);
  }
  const acts = {
    type(p) { if (p.busy) return; const w = `w${++n}x`, b = p.box(), ws = b.split(' ').filter(Boolean); typed.add(w); ws.splice(rnd() < 0.8 ? ws.length : Math.floor(rnd() * (ws.length + 1)), 0, w); p.set(ws.join(' ')); say(p.name, 'types', p.box()); },
    cut(p) { if (p.busy) return; const b = p.box(), ws = b.split(' ').filter(Boolean); if (!ws.length) return; ws.splice(Math.floor(rnd() * ws.length), 1 + Math.floor(rnd() * 3)); lose(b, ws.join(' ')); p.set(ws.join(' ')); say(p.name, 'cuts to', JSON.stringify(p.box())); },
    clear(p) { if (p.busy) return; lose(p.box(), ''); p.set(''); say(p.name, 'clears'); },
    send,
    take(p) { const k = p.sync.keptOf(ID).at(-1); if (!k || p.busy) return; p.set([p.box(), k.value.text].filter(Boolean).join(' ')); p.sync.take(ID, k.k); say(p.name, 'takes', k.k, p.box()); },
    drop(p) { const k = p.sync.keptOf(ID).at(-1); if (!k) return; lose(k.value.text, ''); p.sync.drop(ID, k.k); say(p.name, 'drops', k.k, k.value.text); },
    settle(p) { if (!p.sync.sentElsewhere(ID) || p.busy) return; const c = rnd() < 0.5; if (c) lose(p.box(), ''); else again.add(p.box().trim()); p.sync.settle(ID, c); say(p.name, 'settles', c ? 'clear' : 'keep'); },
    offline(p) { p.m.online = !p.m.online; say(p.m.name, p.m.online ? 'online' : 'offline'); if (p.m.online) p.sync.soonPull(0); },
    look(p) { p.sync.flush(); p.sync.soonPull(0); },
    // (the page goes as they stop typing: its last save leaves, the answer finds nobody; it is opened again later)
    close(p) { if (pages.length < 2) return; if (rnd() < 0.7) acts.type(p); p.sync.flush(); say(p.name, 'closes'); p.alive = false; pages.splice(pages.indexOf(p), 1); closed++; later(() => { closed--; open(p.m, p.name); say(p.name, 'opens'); }, 20e3 + rnd() * 100e3); },
    reload(p) { p.sync.flush(); say(p.name, 'reloads'); p.alive = false; pages.splice(pages.indexOf(p), 1); open(p.m, p.name); },
  };
  const bag = ['type', 'type', 'type', 'type', 'type', 'cut', 'clear', 'send', 'send', 'take', 'drop', 'settle', 'offline', 'look', 'reload', 'close'];
  for (let i = 0; i < steps; i++) {
    const p = pick(pages), a = pick(bag);
    acts[a](p); await settleMicro(); conserved();
    await until(clock + pick([1, 30, 400, 1500, 5000, 20000])); conserved();
  }
  // everyone back, a good network, and time
  rough = false; for (const m of ms) m.online = true;
  if (closed) await until(clock + 130e3);
  for (let i = 0; i < 6; i++) { for (const p of pages) p.sync.soonPull(0); await until(clock + 90e3); conserved(); }
  const d = doc(), seq = D.list(0).seq;
  await until(clock + 600e3);
  if (D.list(0).seq !== seq) fail('still changing');
  const same = s => sent.includes(s.trim()) && !again.has(s.trim());
  for (const p of pages) {
    const rec = JSON.parse(p.m.data['sync:' + ID] || 'null'), asks = p.sync.sentElsewhere(ID);
    if (p.box().trim() && same(p.box())) fail(`${p.name} has a sent text back`);
    if (!asks && !(rec && 'old' in rec) && p.box().trim() !== (d.value?.text || '').trim()) fail(`${p.name} does not agree with the server`);
  }
  // (part of a longer text that was sent after it was written: the page that wrote it died before its save was answered)
  if (d.value && !again.has(d.value.text.trim())) for (const [s, when] of sentAt) if (s.includes(d.value.text.trim()) && at.get(d.value.text.trim()) < when) fail('part of a sent text is a live draft again');
  if (d.value && same(d.value.text)) fail('the server has a sent text');
  for (const k of d.kept || []) if (same(k.value.text)) fail('a sent text is offered');
}

const runs = Number(process.argv[2]) || 300, first = Number(process.argv[3]) || 1, t0 = Date.now();
try { for (let s = first; s < first + runs; s++) await run(s); console.log(`${runs} runs, seeds ${first}-${first + runs - 1}: nothing lost, nothing back, all settled (${Date.now() - t0} ms)`); }
catch (e) { console.error(e.message); process.exitCode = 1; }
