// What is written and not sent, on every machine the learner opens the app from (#304). The text is
// in localStorage first, at every key, as it always was: that copy is the box's, needs no server
// and outlives a reload. This module and draftsync.js (its machinery, without the page) follow it: a moment after the typing pauses (and at once when
// the page is left or a draft is cleared) the draft goes to the server (app/drafts.js), and what
// other machines wrote comes in when the page is looked at.
//
// The rule for both directions is draftmerge.js decide(). In words: a box with something in it is
// emptied or replaced only when its text is exactly one that was sent, or the last one both sides had;
// two different texts for one box both stay, one in the box and one offered above it.
// Nothing is flagged "to save": what differs from the last state shared with the server
// (`sync:<id>`) is, so a save that failed, or a page that died, is made up for by the next look.
// No server, an old one, a refusal: silence, and drafts as they were before this.
import { store, watchStore, h } from './util.js';
import { RO } from './readonly.js';
import { icon } from './icons.js';
import { t, tn } from './i18n.js';
import { kindOf, joined } from './draftmerge.js';
import { makeSync } from './draftsync.js';
export { joined };

const KEEPALIVE_MAX = 60000;          // the browser's limit for a request that outlives its page (64 KB)
const off = !!RO || /[?&]static\b/.test(location.search);

// ---------- who is told
const listeners = new Set(), boxes = new Map();   // boxes: draft id -> the plain box showing it now (followBox)
export function onDrafts(fn) { listeners.add(fn); }
const tell = (id, what) => { for (const f of [...listeners, boxes.get(id)].filter(Boolean)) try { f(id, what); } catch (e) { console.error('drafts:', e); } };

// ---------- to and from the server
// The server takes a look at the drafts as a sign that the learner is there (app/activity.js). One the
// page takes by itself (the server restarted, or the page reloaded into new code: app.js) says so.
let sign = 0;
try { if (!sessionStorage.getItem('learn:itself')) sign = Date.now(); sessionStorage.removeItem('learn:itself'); } catch {}
if (!off) {
  const seen = () => { sign = Date.now(); };
  for (const ev of ['keydown', 'mousedown', 'wheel', 'touchstart']) addEventListener(ev, seen, { passive: true, capture: true });
  addEventListener('focus', seen);   // (the window's own: captured, it would also be every box the page itself puts the caret in)
}
async function ask(url, opts = {}) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 8000);
  try { const r = await fetch(url, { ...opts, signal: ctl.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
  finally { clearTimeout(timer); }
}
const keys = () => { const out = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('learn:')) out.push(k.slice(6)); } } catch {} return out; };
const sync = off ? null : makeSync({ store: { ...store, keys }, tell, hidden: () => document.hidden, later: (f, ms) => setTimeout(f, ms), cancel: x => clearTimeout(x),
  list: since => ask('/api/drafts?since=' + since + (Date.now() - sign > 60e3 ? '&page=1' : '')),
  save: (body, { leaving }) => { const s = JSON.stringify(body); return ask('/api/drafts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: s, ...(leaving && new Blob([s]).size < KEEPALIVE_MAX ? { keepalive: true } : {}) }); } });

export const pull = () => sync?.pull();
// a live event says something changed (app.js): taken up now by a page in view, else when it is looked at
export const draftsChanged = to => sync?.changed(to);
// First look, before the page is drawn, so a box opens with what was written elsewhere; a server slow to answer is not waited for
export function startDrafts(ms = 1500) {
  if (off) return Promise.resolve();
  watchStore(sync.written);
  addEventListener('compositionstart', () => sync.composing(true), true);
  addEventListener('compositionend', () => sync.composing(false), true);
  const look = () => { if (!document.hidden) sync.soonPull(0); }, leave = () => sync.flush(KEEPALIVE_MAX / 3 - 200);   // (characters: three bytes each at most)
  document.addEventListener('visibilitychange', () => { if (document.hidden) leave(); else { sign = Date.now(); look(); } });
  addEventListener('focus', look); addEventListener('online', look);
  addEventListener('pagehide', leave);
  // another tab of this browser brought a draft in line: the same store, so only the box is drawn
  // again, in a hidden tab too (left with the old words, its next key would have written them over the new)
  addEventListener('storage', e => {
    const id = e.key?.startsWith('learn:sync:') ? e.key.slice(11) : '';
    const show = () => { if (sync.isTyping(id)) setTimeout(show, 1000); else tell(id, 'adopted'); };
    if (kindOf(id)) show();
  });
  return Promise.race([sync.pull(), new Promise(r => setTimeout(r, ms))]);
}

// ---------- a send from a box, and what another machine wrote (draftsync.js)
export const sending = id => (sync && kindOf(id) ? sync.sending(id) : null);
export const sendingDone = (id, ok = false) => sync?.sendingDone(id, ok);
export const isMine = id => !sync || sync.isMine(id);
export const putDraft = (id, value) => sync?.putDraft(id, value);
const keptOf = id => sync?.keptOf(id) || [];

const words = v => String(v?.text ?? ['goal', 'why', 'know'].map(k => v?.[k]).filter(Boolean).join(' · ') ?? '').replace(/\s+/g, ' ').trim();
// (text: words, or { html } for what is drawn)
export function noteRow(label, text, ...buttons) {
  return h('div', { class: 'kept-draft', role: 'status' }, icon('compose'), h('span', { class: 'kd-l' + (text ? '' : ' kd-alone'), text: label }), text?.html ? h('span', { class: 'kd-t md', html: text.html }) : text ? h('span', { class: 'kd-t', title: text, text: `“${text}”` }) : null, ...buttons);
}
export const small = (label, title, onclick, cls = '') => h('button', { type: 'button', class: 'btn btn-tiny ' + cls, title, onclick }, label);
// The rows over a box: a text another machine has for it, and "sent elsewhere". use(value): put it in the box.
export function keptRows(id, use, { label = words, action = t('Put it in the box') } = {}) {
  const rows = [], kept = keptOf(id), x = kept.at(-1);
  if (sync?.sentElsewhere(id)) rows.push(noteRow(t('Sent or cleared on another device; you have changed it here since.'), '',
    small(t('Clear the box'), t('This text goes: it was sent from the other device'), () => sync.settle(id, true), 'kd-clear'), small(t('Keep it|draft'), t('It stays here as a new text'), () => sync.settle(id, false), 'kd-stay')));
  if (x) rows.push(noteRow(kept.length > 1 ? tn(kept.length, 'Also written on another device ({n} text):', 'Also written on another device ({n} texts):') : t('Also written on another device:'), label(x.value) || (x.value.files || []).map(f => f.orig || f.name).join(', '),
    small(action, t('What is in the box stays; this is added to it'), () => { use(x.value); sync.take(id, x.k); }, 'kd-use'),
    h('button', { type: 'button', class: 'icon-btn kd-x', title: t('Throw this text away'), 'aria-label': t('Throw this text away'), onclick: () => sync.drop(id, x.k) }, icon('close'))));
  return rows;
}
// For a plain text box (feedback, instructions, a line of theirs): el() gives the box, follow(value)
// shows what came in, and the rows stand where the returned element is put. (Taken in, a kept text goes
// from the server with the save or the message that has it.)
export function followBox(id, { el, show, use }) {
  const rows = h('div', { class: 'kept-drafts' });
  const draw = () => rows.replaceChildren(...keptRows(id, use));
  const on = (_, what) => {
    if (!el()?.isConnected) { boxes.delete(id); return; }
    if (what === 'adopted') show(sync.collect(id));
    draw();
  };
  boxes.set(id, on); draw();
  return rows;
}
