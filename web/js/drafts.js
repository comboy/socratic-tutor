// What is written and not sent, on every machine the learner opens the app from (#304). The text is
// in localStorage first, at every key, as it always was: that copy is the box's, needs no server
// and outlives a reload. This module follows it: a moment after the typing pauses (and at once when
// the page is left or a draft is cleared) the draft goes to the server (app/drafts.js), and what
// other machines wrote comes in when the page is looked at.
//
// The rule for both directions is draftmerge.js decide(). In words: nothing is replaced under the
// learner's hands, nor a text by an older one; two different texts for one box both stay, one in the
// box and one offered above it; a sent text goes everywhere, from a machine that slept through it too.
// Nothing is flagged "to save": what differs from the last state shared with the server
// (`sync:<id>`) is, so a save that failed, or a page that died, is made up for by the next look.
// No server, an old one, a refusal: silence, and drafts as they were before this.
import { store, watchStore, h } from './util.js';
import { RO } from './readonly.js';
import { icon } from './icons.js';
import { t, tn } from './i18n.js';
import { kindOf, norm, eq, contains, joined, decide } from './draftmerge.js';
export { joined };

const PAUSE = 800, AT_MOST = 4000;    // ms after the last key; and while they go on typing, at least this often
const TYPING = 3000;                  // a box written in this lately is not touched
const TOUCHED = 10 * 60e3;
const KEEPALIVE_MAX = 60000;          // the browser's limit for a request that outlives its page (64 KB)
const off = !!RO || /[?&]static\b/.test(location.search);

const rand = () => Math.random().toString(36).slice(2, 12);
const me = off ? '' : store.get('sync:client', null) || (store.set('sync:client', rand() + rand()), store.get('sync:client', 'none'));
const count = () => { const n = store.get('sync:n', 0) + 1; store.set('sync:n', n); return n; };
const metaOf = id => store.get('sync:' + id, null);
// (one the server has forgotten and that is empty here needs no record: they would pile up for ever)
const setMeta = (id, doc) => { if (!doc.rev && collect(id) == null) { store.del('sync:' + id); remote.delete(id); } else store.set('sync:' + id, { rev: doc.rev, by: doc.by, value: norm(id, doc.value) }); };
// what the server said last, whatever order its answers come in
const seen = (id, doc) => { if (doc && !(remote.get(id)?.rev > doc.rev)) remote.set(id, doc); };

let epoch = store.get('sync:epoch', null), seq = 0, live = false;   // live: the server has answered
const remote = new Map();      // id -> the server's doc, as last seen
const wrote = new Map();       // id -> when it was last written in on this page
const held = new Map();        // id -> how many sends are on their way from it
const flagged = new Map();     // id -> the rev at which it was sent elsewhere, while being changed here
const refused = new Map();     // id -> the value the server would not take (too long): not asked again
let composing = false, quiet = false;

// ---------- a draft here, out of the keys it is kept in
const mapKey = id => { const m = /^(pick|form):([^:]+):(.+)$/.exec(id); return m ? { key: `${m[1]}s:${m[2]}`, qid: m[3] } : null; };
function collect(id) {
  const k = kindOf(id), m = mapKey(id);
  if (m) return norm(id, (store.get(m.key, {}) || {})[m.qid]);
  const v = store.get(id, null);
  if (k === 'text') return v == null ? null : norm(id, { text: v });
  if (k === 'new') return norm(id, v);
  return norm(id, { text: v, to: store.get('draftto:' + id, null), words: store.get('wordsfor:' + id, null), files: store.get('att:' + id, []), quote: store.get('quoted:' + id, null) });
}
function put(id, v) {
  const k = kindOf(id), m = mapKey(id), set = (key, x) => (x == null ? store.del(key) : store.set(key, x));
  quiet = true;
  try {
    if (m) { const all = store.get(m.key, {}) || {}; if (v == null) delete all[m.qid]; else all[m.qid] = v; set(m.key, Object.keys(all).length ? all : null); }
    else if (k === 'text') store.set(id, id === 'draft:instructions' ? v?.text ?? null : v?.text ?? '');
    else if (k === 'new') store.set(id, v || {});
    else {
      store.set(id, v?.text ?? '');
      if (v || store.get('att:' + id, []).length) store.set('att:' + id, v?.files || []);
      set('draftto:' + id, v?.to); set('wordsfor:' + id, v?.words); set('quoted:' + id, v?.quote);
    }
  } finally { quiet = false; }
}
// the drafts a changed key belongs to
function idsOf(key) {
  const id = key.replace(/^(att|wordsfor|draftto|quoted):/, '');
  if (kindOf(id)) return [id];
  const m = /^(pick|form)s:([^:]+)$/.exec(key);
  if (!m) return [];
  const pre = `${m[1]}:${m[2]}:`, out = new Set(Object.keys(store.get(key, {}) || {}).map(q => pre + q).filter(kindOf));
  for (const k of keys()) if (k.startsWith('sync:' + pre)) out.add(k.slice(5));
  return [...out];
}
function keys() { const out = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('learn:')) out.push(k.slice(6)); } } catch {} return out; }
function here() { const out = new Set(); for (const k of keys()) for (const id of k.startsWith('sync:') ? (kindOf(k.slice(5)) ? [k.slice(5)] : []) : idsOf(k)) out.add(id); return out; }

// ---------- who is told
const listeners = new Set();
export function onDrafts(fn) { listeners.add(fn); }
const boxes = new Map();   // draft id -> the plain box showing it now (followBox)
const tell = (id, what) => { for (const f of [...listeners, boxes.get(id)].filter(Boolean)) try { f(id, what); } catch (e) { console.error('drafts:', e); } };

const isTyping = id => composing || Date.now() - (wrote.get(id) || 0) < TYPING;
const isTouched = id => Date.now() - (wrote.get(id) || 0) < TOUCHED;

// ---------- to and from the server
async function post(saves, { leaving = false } = {}) {
  const body = JSON.stringify({ client: me, epoch, saves });
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch('/api/drafts', { method: 'POST', headers: { 'content-type': 'application/json' }, body, ...(leaving && new Blob([body]).size < KEEPALIVE_MAX ? { keepalive: true } : {}), signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (j.epoch !== epoch) { newEpoch(j.epoch); soonPull(); throw new Error('another state'); }
    return j.results;
  } finally { clearTimeout(timer); }
}
// the server's file is another one than the one we shared our drafts with: nothing is shared any more
function newEpoch(e) {
  for (const k of keys()) {
    const id = k.startsWith('sync:') ? k.slice(5) : '';
    if (!kindOf(id)) continue;
    if (isTouched(id) && collect(id) != null) store.set(k, { rev: 0, by: null, value: null }); else store.del(k);   // (being written: no old draft)
  }
  remote.clear(); flagged.clear(); refused.clear(); seq = 0;
  epoch = e; store.set('sync:epoch', e);
}
let pulling = null, again = false;
export function pull() {
  if (off) return Promise.resolve();
  if (pulling) { again = true; return pulling; }
  return (pulling = (async () => {
    do {
      again = false;
      let j;
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 8000);
      try { const r = await fetch('/api/drafts?since=' + seq, { signal: ctl.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); j = await r.json(); }
      catch { live = false; retry(); return; }
      finally { clearTimeout(timer); }
      if (!j?.epoch) return;
      if (j.epoch !== epoch) { const all = seq > 0; newEpoch(j.epoch); if (all) { again = true; continue; } }
      seq = j.seq; live = true; wait = 0;
      const had = new Map([...remote].map(([id, d]) => [id, JSON.stringify(d.kept || [])]));
      for (const [id, d] of Object.entries(j.docs)) seen(id, d);
      const ids = new Set(j.ids);
      // (one we shared that is not there any more was cleared, longer ago than the server remembers)
      for (const id of [...remote.keys(), ...here()]) if (!ids.has(id) && !(remote.get(id)?.rev > j.seq)) remote.set(id, { rev: 0, by: null, value: null, asOf: j.seq });
      const all = new Set([...Object.keys(j.docs), ...here()].filter(kindOf));
      await Promise.all([...all].map(check));
      for (const id of Object.keys(j.docs)) if (had.get(id) !== undefined ? had.get(id) !== JSON.stringify(remote.get(id)?.kept || []) : remote.get(id)?.kept?.length) tell(id, 'kept');
    } while (again);
  })().finally(() => { pulling = null; }));
}
let pullTimer = null;
const soonPull = (ms = 50) => { clearTimeout(pullTimer); pullTimer = setTimeout(pull, ms); };
let wait = 0, retryTimer = null;
function retry() { clearTimeout(retryTimer); wait = Math.min(60e3, wait ? wait * 2 : 5000); retryTimer = setTimeout(() => { if (!document.hidden) pull(); }, wait); }

// one draft brought in line with the server's, one step at a time and one run at a time per draft
const running = new Map();
function check(id) {
  if (off || !live) return Promise.resolve();
  const p = (running.get(id) || Promise.resolve()).then(() => step(id)).catch(() => { retry(); });
  running.set(id, p);
  p.then(() => { if (running.get(id) === p) running.delete(id); });
  return p;
}
async function step(id) {
  for (let i = 0; i < 6; i++) {
    if (held.has(id)) return;   // (its text is on its way to the tutor: checked again when it has gone, or not)
    const L = collect(id), M = metaOf(id), R = remote.get(id) || { rev: 0, by: null, value: null };
    if (flagged.has(id)) { if (L == null || flagged.get(id) !== R.rev) flagged.delete(id); else return; }
    // (another tab of this browser is ahead of what this one last saw)
    if (M && R.rev < M.rev && !(R.rev === 0 && (R.asOf ?? -1) >= M.rev)) return void soonPull(300);
    if (refused.has(id) && refused.get(id) !== JSON.stringify(L)) refused.delete(id);
    if (refused.has(id)) return;
    const act = decide({ id, L, M, R, me, typing: isTyping(id), touched: isTouched(id) });
    if (act === 'none') return;
    if (act === 'wait') { setTimeout(() => check(id), 1000); return; }
    if (act === 'flag') { flagged.set(id, R.rev); tell(id, 'kept'); return; }
    if (act === 'adopt') { put(id, norm(id, R.value)); setMeta(id, R); tell(id, 'adopted'); continue; }
    if (act === 'meta' || act === 'rebase') {
      // (a file attached to the same text on another machine: it stays with it)
      const more = act === 'rebase' && L && R.by !== me && kindOf(id) === 'box' ? (R.value?.files || []).filter(f => ![...(L.files || []), ...(M?.value?.files || [])].some(x => x.name === f.name)) : [];
      setMeta(id, R);
      if (more.length) { put(id, { ...L, files: [...(L.files || []), ...more] }); tell(id, 'adopted'); }
      continue;
    }
    // a draft from before anything was shared: the others are offered it, nobody's box changes for it.
    // Here it stays, unless there is a draft on the server: that one is the live one. (k: our offer, which goes once this draft does)
    if (act === 'offer') {
      const r = (await post([{ id, keep: L }]))[id];
      if (!r?.ok) { if (r?.error) refused.set(id, JSON.stringify(L)); return; }
      seen(id, r.doc);
      const k = r.doc.kept?.find(x => eq(norm(id, x.value), L))?.k, now = metaOf(id);
      if (now) store.set('sync:' + id, { ...now, k });   // (written in meanwhile)
      else if (eq(collect(id), L)) {
        if (r.doc.value == null) store.set('sync:' + id, { rev: r.doc.rev, by: me, value: L, k });
        else { put(id, norm(id, r.doc.value)); setMeta(id, r.doc); tell(id, 'adopted'); }
      }
      tell(id, 'kept');
      continue;
    }
    // push, keep, aside: a save on the rev we decided on
    const aside = act === 'aside';
    const r = (await post([{ id, base: R.rev, n: count(), value: aside ? null : L, ...(aside ? { keep: L } : act === 'keep' ? { keep: R.value } : {}), ...(M?.k ? { drop: M.k } : {}) }]))[id];
    if (!r) return;
    if (r.error) { refused.set(id, JSON.stringify(L)); return; }
    seen(id, r.doc);
    if (r.conflict) continue;
    if (metaOf(id)?.rev > r.doc.rev) continue;   // (a later save's answer came first)
    // (written on while the save was on its way: that text is newer, and stays)
    if (aside && eq(collect(id), L)) { put(id, null); setMeta(id, r.doc); tell(id, 'adopted'); }
    else setMeta(id, r.doc);
    if (act !== 'push') tell(id, 'kept');
  }
}

// ---------- when
const timers = new Map(), since = new Map();
function schedule(id) {
  const t0 = since.get(id) ?? (since.set(id, Date.now()), Date.now());
  clearTimeout(timers.get(id));
  const ms = collect(id) == null ? 0 : Math.max(0, Math.min(PAUSE, AT_MOST - (Date.now() - t0)));
  timers.set(id, setTimeout(() => { timers.delete(id); since.delete(id); check(id); }, ms));
}
// the page is being left: everything not up yet goes in one request that outlives it
function flush() {
  if (!live) return;
  let saves = [], size = 0;
  const go = list => { if (list.length) post(list, { leaving: true }).then(res => {
    for (const [id, r] of Object.entries(res)) if (r.doc) { seen(id, r.doc); if (r.ok && !(metaOf(id)?.rev > r.doc.rev)) setMeta(id, r.doc); check(id); }
  }, () => { retry(); }); };
  for (const id of new Set([...timers.keys(), ...running.keys(), ...wrote.keys()])) {
    clearTimeout(timers.get(id)); timers.delete(id); since.delete(id);
    if (held.has(id) || flagged.has(id) || refused.has(id)) continue;
    const L = collect(id), M = metaOf(id), R = remote.get(id);
    if (!eq(L, M?.value) && (R?.rev ?? 0) === (M?.rev ?? 0)) {
      const s = { id, base: M?.rev ?? 0, n: count(), value: L, ...(M?.k ? { drop: M.k } : {}) }, b = new Blob([JSON.stringify(s)]).size;
      if (size + b > KEEPALIVE_MAX - 500) go([s]); else { size += b; saves.push(s); }   // (a long one alone: with it, none of them would outlive the page)
    } else check(id);
  }
  go(saves);
}
// First look, before the page is drawn, so a box opens with what was written elsewhere; a server slow to answer is not waited for
export function startDrafts(ms = 1500) {
  if (off) return Promise.resolve();
  watchStore(key => {
    if (quiet) return;
    for (const id of idsOf(key)) {
      const L = collect(id), M = metaOf(id);
      if (/^(pick|form)$/.test(kindOf(id)) && eq(L, M?.value)) continue;
      // (written in, it is no old draft: the record says it started from what we last saw, or from nothing)
      const R = remote.get(id);
      if (!M && L != null) store.set('sync:' + id, { rev: live && R && R.value == null ? R.rev : 0, by: null, value: null });
      wrote.set(id, Date.now()); schedule(id);
    }
  });
  addEventListener('compositionstart', () => { composing = true; }, true);
  addEventListener('compositionend', () => { composing = false; }, true);
  const look = () => { if (!document.hidden) soonPull(0); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); else look(); });
  addEventListener('focus', look); addEventListener('online', look);
  addEventListener('pagehide', flush);
  // another tab of this browser brought a draft in line: the same store, so only the box is drawn
  // again, in a hidden tab too (left with the old words, its next key would have written them over the new)
  addEventListener('storage', e => {
    const id = e.key?.startsWith('learn:sync:') ? e.key.slice(11) : '';
    const show = () => { if (isTyping(id)) setTimeout(show, 1000); else tell(id, 'adopted'); };
    if (kindOf(id)) show();
  });
  return Promise.race([pull(), new Promise(r => setTimeout(r, ms))]);
}
// a live event says something changed (app.js): taken up now by a page in view, else when it is looked at
export function draftsChanged(to = Infinity) { if (!off && !document.hidden && to > seq) soonPull(); }

// ---------- a send from a box
// -> what goes with the message, so the server clears the draft with it; nothing of it is saved meanwhile
export function sending(id) {
  if (off || !kindOf(id)) return null;
  held.set(id, (held.get(id) || 0) + 1);
  return { id, client: me, n: count(), rev: metaOf(id)?.rev ?? 0, value: collect(id) };
}
// (call it when the box has been emptied, or the send has failed)
export function sendingDone(id) {
  if (!held.has(id)) return;
  if (held.get(id) > 1) held.set(id, held.get(id) - 1); else held.delete(id);
  wrote.delete(id); clearTimeout(timers.get(id)); timers.delete(id); since.delete(id);   // (the server cleared it with the message)
  soonPull(0);
}

// ---------- what another machine wrote
// the draft's words are this browser's own (or not shared yet), not brought in from another
export const isMine = id => { const m = metaOf(id); return off || !m || m.by === me || !eq(collect(id), m.value); };
export const keptOf = id => { const L = collect(id); return (remote.get(id)?.kept || []).map(x => ({ k: x.k, value: norm(id, x.value) })).filter(x => x.value && !contains(L, x.value)); };
export const sentElsewhere = id => flagged.has(id);
export async function dropKept(id, k) {
  const d = remote.get(id);
  if (d?.kept) { remote.set(id, { ...d, kept: d.kept.filter(x => x.k !== k) }); tell(id, 'kept'); }
  try { const r = (await post([{ id, drop: k }]))[id]; seen(id, r?.doc); } catch { seq = 0; retry(); }   // (not taken: shown again after the next look)
  check(id);
}
// into an empty box, whole: with its question, files and quoted passage
export function putDraft(id, value) { put(id, value); wrote.set(id, Date.now()); schedule(id); }
// "sent elsewhere, and changed here": they clear it, or it goes on as a draft of its own
export function settle(id, clear) {
  const R = remote.get(id);
  flagged.delete(id);
  if (R) setMeta(id, R);
  if (clear) putDraft(id, null); else schedule(id);
  tell(id, 'adopted');
}

const words = v => String(v?.text ?? ['goal', 'why', 'know'].map(k => v?.[k]).filter(Boolean).join(' · ') ?? '').replace(/\s+/g, ' ').trim();
// (text: words, or { html } for what is drawn)
export function noteRow(label, text, ...buttons) {
  return h('div', { class: 'kept-draft', role: 'status' }, icon('compose'), h('span', { class: 'kd-l' + (text ? '' : ' kd-alone'), text: label }), text?.html ? h('span', { class: 'kd-t md', html: text.html }) : text ? h('span', { class: 'kd-t', title: text, text: `“${text}”` }) : null, ...buttons);
}
export const small = (label, title, onclick, cls = '') => h('button', { type: 'button', class: 'btn btn-tiny ' + cls, title, onclick }, label);
// The rows over a box: a text another machine has for it, and "sent elsewhere". use(value): put it in the box.
export function keptRows(id, use, { label = words, action = t('Put it in the box') } = {}) {
  const rows = [], kept = keptOf(id), x = kept.at(-1);
  if (sentElsewhere(id)) rows.push(noteRow(t('Sent or cleared on another device; you have changed it here since.'), '',
    small(t('Clear the box'), t('This text goes: it was sent from the other device'), () => settle(id, true), 'kd-clear'), small(t('Keep it|draft'), t('It stays here as a new text'), () => settle(id, false), 'kd-stay')));
  if (x) rows.push(noteRow(kept.length > 1 ? tn(kept.length, 'Also written on another device ({n} text):', 'Also written on another device ({n} texts):') : t('Also written on another device:'), label(x.value) || (x.value.files || []).map(f => f.orig || f.name).join(', '),
    small(action, t('What is in the box stays; this is added to it'), () => { use(x.value); tell(id, 'kept'); }, 'kd-use'),
    h('button', { type: 'button', class: 'icon-btn kd-x', title: t('Throw this text away'), 'aria-label': t('Throw this text away'), onclick: () => dropKept(id, x.k) }, icon('close'))));
  return rows;
}
// For a plain text box (feedback, instructions, a line of theirs): el() gives the box, follow(value)
// shows what came in, and the rows stand where the returned element is put. (Taken in, a kept text goes
// from the server with the save that has its words: app/drafts.js.)
export function followBox(id, { el, show, use }) {
  const rows = h('div', { class: 'kept-drafts' });
  const draw = () => rows.replaceChildren(...keptRows(id, use));
  const on = (_, what) => {
    if (!el()?.isConnected) { boxes.delete(id); return; }
    if (what === 'adopted') show(collect(id));
    draw();
  };
  boxes.set(id, on); draw();
  return rows;
}
