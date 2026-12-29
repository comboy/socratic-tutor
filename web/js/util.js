// Shared helpers: DOM, skills, derived journal data.
import { t, tn, LOCALE } from './i18n.js';
export { h } from '../viz/core.js';
import { h } from '../viz/core.js';
import { metaIds, pendingQuestion, tracksState, applyCorrections, queueState, trackOf, withdrawn, finalGrades, phoneHere } from './journal.js';

export const $ = (s, r = document) => r.querySelector(s);
// the key that sends and saves with Enter, as this keyboard calls it (both work everywhere)
export const MOD = /Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl+';
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
// Is this key press the send key (Ctrl/⌘+Enter)? Not when Alt is down: Windows reports AltGr (the
// key Polish, German, Czech… letters are typed with) as Ctrl+Alt, so an Enter pressed while it was
// still held sent a long text in the middle of a sentence. Plain Enter is never it: a new line stays a new line.
export const isSendKey = ev => ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.getModifierState?.('AltGraph');
// Something that leads to a place (a term's page, a message, a skill), drawn with the classes of the
// button it was, as a real link: its address in href (app.js hrefTo), so a middle or Ctrl/⌘ click
// and "Open link in new tab" open it in a new tab (#202, docs/design.md). A plain click does what
// the button did (onclick: the app's own way there, which keeps the side panel and the history
// right); a click with a modifier is the browser's.
// (shift: true when Shift-click has a meaning of the app's there, as in search's "in the side panel")
export function navLink(href, { onclick, shift = false, class: cls = '', ...attrs } = {}, ...kids) {
  return h('a', { ...attrs, href, class: (cls + ' navlink').trim(), onclick: e => {
    if (forBrowser(e, !shift)) return;
    e.preventDefault();
    onclick?.(e);
  } }, ...kids);
}
// Is this click on a link the browser's (a new tab: Ctrl, ⌘ on a Mac, the middle button; Alt; a new
// window: Shift, unless the app gives Shift a meaning there)?
export const forBrowser = (e, shiftToo = true) => !!(e.button || e.ctrlKey || e.metaKey || e.altKey || (shiftToo && e.shiftKey));
// A phone (docs/design.md, "A phone is for short things"). Two questions, kept apart:
// - the layout (html.phone, set in index.html before the first paint and kept current by app.js):
//   a narrow window, or a phone turned sideways: a touch screen whose short side is a phone's.
//   A narrow desktop window gets it too: one column with overlays is what fits there as well.
//   The screen, not the window's height: with index.html's interactive-widget the keyboard
//   shrinks the window, and a touch tablet on its side (800 px high) went under the 500 px of the
//   old query while the learner typed, switching to the phone's layout and back with the keyboard
//   (#191). The screen stays what it is with the keyboard open; it turns with the device, hence
//   its short side.
// - the context (onPhone): that layout on a touch screen. It goes with every message as via:
//   "phone", so the tutor knows the learner is out with a small screen, and picks the phone's own
//   line (learn-threads.js). A desktop window made narrow is not a phone.
export const phoneWanted = () => matchMedia('(max-width: 600px)').matches || (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) <= 500);
export const phoneLayout = () => document.documentElement.classList.contains('phone');
export const onPhone = () => phoneLayout() && matchMedia('(pointer: coarse)').matches;
// What this browser remembers. onChange: told the key when a value really changes (drafts.js: the
// unsent texts among them are kept on the server too).
let onChange = () => {};
export const watchStore = fn => { onChange = fn; };
export const store = {
  get(k, d) { try { const v = localStorage.getItem('learn:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { const s = JSON.stringify(v), was = localStorage.getItem('learn:' + k); localStorage.setItem('learn:' + k, s); if (s !== was) onChange(k); } catch {} },
  del(k) { try { const was = localStorage.getItem('learn:' + k); localStorage.removeItem('learn:' + k); if (was != null) onChange(k); } catch {} },
};

// ---------- skills ----------
export function flatSkills(skills, depth = 0, parent = null, out = []) {
  for (const s of skills || []) { out.push({ ...s, depth, parent: parent?.id ?? null, node: s }); flatSkills(s.children, depth + 1, s, out); }
  return out;
}
export function levelOf(s) {
  if (s.children && s.children.length) {
    const ls = s.children.map(levelOf);
    return ls.reduce((a, b) => a + b, 0) / ls.length;
  }
  return Number(s.level || 0);
}
export function overall(meta) {
  const top = meta.skills || [];
  if (!top.length) return 0;
  return top.map(levelOf).reduce((a, b) => a + b, 0) / top.length;
}
export function skillById(meta, id) { return flatSkills(meta.skills).find(s => s.id === String(id)) || null; }
export function descendants(meta, id) {
  const s = skillById(meta, id);
  const ids = new Set([String(id)]);
  (function walk(n) { for (const c of n?.children || []) { ids.add(c.id); walk(c); } })(s?.node);
  return ids;
}
export function lvClass(l) { return 'l' + Math.max(0, Math.min(5, Math.round(Number(l) || 0))); }
// coloured chip with the level number (mastery colour scale)
export function lvChip(l, title) {
  return h('span', { class: 'lv ' + lvClass(l), title: title || `${t('level {l}/5', { l: fmtLevel(l) })} · ${LEVEL_NAMES[Math.round(l)] || ''}`, text: fmtLevel(l) });
}
// thin bar coloured by level, optional target marker (and the current round's level, dashed: web/js/rounds.js)
export function meter(l, target = null, cls = '', round = null) {
  const m = h('span', { class: `meter ${lvClass(l)} ${cls}`, title: t('level {l}/5', { l: fmtLevel(l) }) }, h('i', { style: { width: Math.max(0, Math.min(1, l / 5)) * 100 + '%' } }));
  if (round && round < target) m.append(h('span', { class: 'tgt rnd', style: { left: `calc(${round / 5 * 100}% - 1px)` } }));
  if (target) m.append(h('span', { class: 'tgt', style: { left: `calc(${target / 5 * 100}% - 1px)` } }));
  return m;
}
export const levelBar = meter;
export function levelScale() {
  return h('span', { class: 'scale' }, ...[0, 1, 2, 3, 4, 5].map(l => h('span', { class: 'lv ' + lvClass(l), title: LEVEL_NAMES[l], text: l === 0 ? t('unknown') : `${l} ${['', t('heard'), t('follow'), t('with help'), t('independent|short'), t('teach')][l]}` })));
}
export function fmtLevel(l) { l = Number(l) || 0; return Number.isInteger(l) ? String(l) : l.toFixed(1); }
export const LEVEL_NAMES = [t('unaware'), t('heard of it'), t('can follow along'), t('can do with help'), t('independent'), t('can teach it')];

// ---------- dates ----------
export function fmtDate(d, opts = { month: 'short', day: 'numeric' }) {
  return new Date(d + (d.length === 10 ? 'T12:00:00' : '')).toLocaleDateString(LOCALE, opts);
}
export function fmtTime(ts) { return new Date(ts).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }); }
export function daysAgo(ts) { return Math.floor((Date.now() - new Date(ts).getTime()) / 86400000); }
export function relDays(ts) {
  const d = daysAgo(ts);
  return d <= 0 ? t('today') : d === 1 ? t('yesterday') : tn(d, '{n} day ago', '{n} days ago');
}
export function shortId(id) { const [d, n] = String(id).split('.'); return `${fmtDate(d)} · #${n}`; }

// ---------- journal derivations ----------
export function derive(topic) {
  const J = applyCorrections(topic.journal);   // corrected messages read as corrected (journal.js)
  const byId = new Map(J.map(e => [e.id, e]));
  const tags = topic.tags || {};
  // _meta: app talk ("About the app", --meta replies, tagged entries, the tags themselves): shown
  // dimmed in the thread, left out of the learning record (wiki, sessions, stats, term mentions)
  const meta = metaIds(J);
  // on a phone: what it holds back and shows is the phone's, whatever the journal says yet (journal.js phoneHere)
  const Jq = onPhone() ? phoneHere(J) : J;
  if (Jq !== J) meta.add(Jq.at(-1).id);
  const qs = queueState(Jq, meta);
  for (const e of J) {
    // a review question prepared ahead, or a reply the app holds until the learner's next send, not
    // shown yet: every view that lists messages (the conversation, search, sessions, skill and term
    // panels) leaves it out (journal.js queueState)
    if (e.queue || e.hold || e._held) e._held = qs.hidden.has(e.id);
    // corrections made before the learner saw it change nothing they read: no "Corrected" line for them (#214)
    // (a correction post marked unseen leaves no `corrected`, only `fixed`: its draft is in `versions` all the same)
    if (e.corrected || e.fixed || e._unseen) e._unseen = qs.unseen.get(e.id) || 0;
    const t = tags[e.id];
    e._skills = [...new Set([...(e.skills || []), ...(t || [])].map(String))];
    e._meta = meta.has(e.id);
  }
  // answer id -> its grade as it stands (a changed grade: the latest verdict; journal.js finalGrades),
  // in the order of the checks: every view that counts grades reads these (after _meta is set: a
  // changed grade is a copy)
  // (a grade held with its reply shows with it)
  const grades = new Map(finalGrades(qs.hidden.size ? J.filter(e => !qs.hidden.has(e.id)) : J).map(g => [g.target, g]));
  // the open question; with two threads open, each thread's own (journal.js)
  const pending = pendingQuestion(Jq, null, meta);
  const tracks = tracksState(J);
  const pendingBy = tracks.open ? { a: pendingQuestion(Jq, 'a', meta), b: pendingQuestion(Jq, 'b', meta) } : null;
  // review questions prepared ahead (journal.js queueState): `queue` are the ones on screen and
  // open (one per thread at most), `qs.hidden` the ones the learner has not been shown, `qs.after`
  // where a revealed one stands in the conversation
  const queue = qs.open;
  const queueBy = { a: queue.filter(e => trackOf(e) === 'a'), b: queue.filter(e => trackOf(e) === 'b') };
  // replies the app holds until the learner's next send (said under the conversation, learn-typing.js drawTyping)
  const holding = qs.holding.filter(e => e.kind === 'message');
  return { byId, grades, pending, tracks, pendingBy, queue, queueBy, qs, holding, withdrawn: withdrawn(J) };
}
