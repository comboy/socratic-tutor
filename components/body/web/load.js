// The body models from the server: their descriptions (small, read each time) and the chosen body's
// bytes (about 10 MB, once per build), kept while the page is open.
//
// A load that stops half way is told apart from a slow one by what arrives, not by how long it takes:
// `beat` is the last time anything came (an answer, a piece of the file), and the page (body.js, open)
// says so when nothing has for `patience.ms`. The request is left running then, so one that wakes up
// still ends in the picture; the learner may drop it and ask again (retry), which nothing does by itself.
export const patience = { ms: 15000 };

// the bodies, by their files' names in the cache: the male body.json/.bin, the female female.json/.bin
const FILES = { male: 'body', female: 'female' };
const bins = {};   // file name -> { at: its build, p: the bytes' promise, got, of, beat, done, ctl }
let ctl = new AbortController(), again = false;

// Dropped: what is on its way and the bytes kept. The next load asks the server itself, not the
// browser's cache, where a file cut short would be found again (it is kept there for a week).
export function retry() { ctl.abort(); ctl = new AbortController(); again = true; for (const k of Object.keys(bins)) drop(k); }
const drop = k => { bins[k].ctl.abort(); delete bins[k]; };

async function meta(name, signal) {
  const r = await fetch(`/anatomy/${name}.json`, { cache: 'no-store', signal });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${name}.json: HTTP ${r.status}`);
  return r.json();
}
async function bytes(name, m, bin) {
  const r = await fetch(`/anatomy/${name}.bin?v=` + encodeURIComponent(m.built), { signal: bin.ctl.signal, ...(again ? { cache: 'reload' } : {}) });
  if (!r.ok) throw new Error(`${name}.bin: HTTP ${r.status}`);
  const parts = [], from = r.body.getReader();
  for (;;) {
    bin.beat = Date.now();
    const { done, value } = await from.read();
    if (done) break;
    parts.push(value); bin.got += value.byteLength;
  }
  if (bin.got < m.bytes) throw new Error('the model file is shorter than its description says: fetch it again (bin/learn anatomy fetch)');
  const all = new Uint8Array(bin.got);
  let at = 0; for (const p of parts) { all.set(p, at); at += p.byteLength; }
  return all.buffer;
}
// -> { p, state }: p, a promise of { meta, buf, body: 'male' | 'female', have: { male, female }, organs }, or
// of null (none built); state() -> { got, of, quiet }: bytes so far, of how many (0: not known yet), ms since anything came
export function loadModel(which) {
  const { signal } = ctl, started = Date.now();
  let beat = started, bin = null;
  const heard = x => { beat = Date.now(); return x; };
  const run = async () => {
    const [male, female] = await Promise.all([meta('body', signal).then(heard), meta('female', signal).then(heard).catch(() => null)]);
    const have = { male: !!male, female: !!female };
    const body = which === 'female' && female ? 'female' : male ? 'male' : female ? 'female' : null;
    if (!body) return null;
    const m = body === 'female' ? female : male, name = FILES[body];
    // (one that went quiet is not waited on by whoever opens the tab later: it may never end)
    if (bins[name] && !bins[name].done && Date.now() - bins[name].beat > patience.ms) { drop(name); again = true; }
    if (!bins[name] || bins[name].at !== m.built) {
      const b = bins[name] = { at: m.built, got: 0, of: m.bytes, beat: Date.now(), done: false, ctl: new AbortController() };
      b.p = bytes(name, m, b);
      b.p.catch(() => { if (bins[name] === b) delete bins[name]; });
    }
    bin = bins[name];
    const buf = await bin.p;
    bin.done = true;
    again = false;
    return { meta: m, buf, body, have, organs: { male: new Set(male?.organs.map(o => o.id)), female: new Set(female?.organs.map(o => o.id)) } };
  };
  return { p: run(), state: () => ({ got: bin?.got || 0, of: bin?.of || 0, quiet: Date.now() - Math.max(beat, bin?.beat || 0) }) };
}
