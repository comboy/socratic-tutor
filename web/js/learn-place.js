// The Learn page (learn.js): the reader's place. What they read stays where it is; the deliberate
// moves (to a message, to the end, back to where they were) and the "New message" pill are here too.
// Its state: the entry at the top edge (anchor), a move under way (steerUntil), the last scroll by
// hand (handAt), the reply a send waits for (expecting), where each topic was left (places).
import { h, $ } from './util.js';
import { icon } from './icons.js';
import { app } from './app.js';
import { trackOf } from './journal.js';
import { t } from './i18n.js';
import { thread, ensureShown, shownTo, drawThread, markPending, showLater, shownFrom, showEarlier } from './learn.js';
import { ordered, visible, curTrack, merged, shown, setTrack } from './learn-threads.js';
import { markSeen, drawTrackBar } from './learn-bar.js';
import { composer, drawComposer } from './learn-composer.js';

export const entryNode = id => thread?.querySelector(`[id="m-${CSS.escape(id)}"]`);
export function flash(n) { if (n) { n.classList.remove('flash'); void n.offsetWidth; n.classList.add('flash'); } }

// Where the learner was reading in each topic's conversation, when they last left it for another
// view or topic (app.js route calls leave() first): { ...place(), last: the last entry of the
// conversation then }. In memory: a reload has its own way back (app.restore).
export const places = new Map();
export function leave() {
  if (!thread?.isConnected || !app.topic) return;
  // (left while the app's own scroll was still on its way: where it was going, not a point of the glide;
  // unless their hand took over)
  const p = Date.now() < steerUntil && steerTo && handAt < steerAt ? { track: curTrack(), bottom: false, id: null, off: 0, el: -1, elOff: 0, ...steerTo } : place();
  if (!p) return;
  noteRead();
  const J = ordered().filter(visible), slug = app.topic.slug, at = { ...p, slug, last: J.at(-1)?.id || null };
  // what they have read by now is not new at any of the places kept earlier either
  const idx = new Map(J.map((e, i) => [e.id, i])), upTo = J.findLastIndex(e => read.has(slug + '/' + e.id));
  for (const q of [...Object.values(spots), places.get(slug)]) if (q?.slug === slug && (idx.get(q.last) ?? upTo) < upTo) q.last = J[upTo].id;
  places.set(app.topic.slug, at);
  if (spot) setSpot(spot, at);
}
// The entries whose top has been on screen, since the page was loaded
const read = new Set();
function noteRead() {
  const sc = $('#threadScroll');
  if (!sc || !thread || !app.topic || Date.now() < steerUntil) return;   // (a glide passes over what nobody read)
  const v = sc.getBoundingClientRect(), kids = thread.children;
  let lo = 0, hi = kids.length - 1, i = -1;   // the last one that begins above the bottom edge, and up from it
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (kids[mid].getBoundingClientRect().top < v.bottom - 30) { i = mid; lo = mid + 1; } else hi = mid - 1; }
  for (; i >= 0 && kids[i].getBoundingClientRect().bottom > v.top; i--) if (kids[i].id.startsWith('m-')) read.add(app.topic.slug + '/' + kids[i].id.slice(2));
}
// The same, for each history entry the conversation stood on: Back and Forward to an entry are to where
// they read there, as often as they go. The address can't say it: one that names a message (a search
// hit opened an hour ago, read on since) sent Back to that message, and Back from a hit picked in the
// conversation went nowhere (#325). The entry carries a name (history.state.spot), the place is kept
// under it each time they leave; in the session's storage, since the page may reload for new code while
// they are in the wiki.
let spot = null;   // the entry the conversation on screen stands on
let spots = {};
try { spots = JSON.parse(sessionStorage.getItem('learn:spots')) || {}; } catch {}
delete spots[history.state?.spot];   // (a reload of the entry itself is no Back to it)
function setSpot(id, p) {
  delete spots[id];
  if (p) spots[id] = p;
  const ids = Object.keys(spots);
  if (ids.length > 60) delete spots[ids[0]];   // (more than the entries a tab keeps)
  try { sessionStorage.setItem('learn:spots', JSON.stringify(spots)); } catch {}
}
// The conversation is shown on the current entry: the place they left it at, or null (a new entry).
// again: the same address was asked for once more (the same search hit), so it is what it says.
export function arrive(again = false) {
  let id = history.state?.spot;
  if (!id) { id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); history.replaceState({ ...(history.state || {}), spot: id }, ''); }
  const p = again || spots[id]?.slug !== app.topic.slug ? null : spots[id];
  spot = id; setSpot(id, null);
  return p;
}
// Back at the place; what came meanwhile is findable: from its start if they had read to the
// end (it begins where they stopped), otherwise the "New message" pill leads to it.
export function comeBack(p) {
  const J = ordered().filter(visible), k = p.last ? J.findIndex(e => e.id === p.last) : J.length - 1;
  const fresh = k >= 0 ? J.slice(k + 1).filter(e => e.kind !== 'session') : [];
  const reply = fresh.find(e => e.role === 'tutor' && e.kind === 'message') || fresh[0];
  if (!reply) return putBack(p);
  if (p.bottom) return scrollToStart(fresh[0].id, false);
  putBack(p);
  showNewPill(reply.id);
}

// ---------------------------------------------------------------- keeping the reader's place
// What the learner is reading never moves unless they scroll, or a new reply / their own message
// is shown. After every scroll we remember the entry at the top edge (and inside a long message,
// the paragraph at the top edge) with its offset; when the thread changes size we put it back.
// This is the one rule in every browser: native scroll anchoring is off (.thread-scroll).
let anchor = null;
export let steerUntil = 0;
let steerTo = null, steerAt = 0;
export function dropAnchor() { anchor = null; steerDone(); }
// the reply the learner's own send is waiting for: { slug, track }, until it comes or they move
export let expecting = null;
export function expectReply(tk) { if (app.topic) expecting = { slug: app.topic.slug, track: tk || null }; }
export function expectNone() { expecting = null; }
// (the tutor opened thread b to answer it there)
export function expectInB() { if (expecting?.slug === app.topic.slug) expecting.track = 'b'; }
// the learner's own hand on the conversation: a reply that comes after it no longer moves the view
export function handOn() { expecting = null; handAt = Date.now(); clearTimeout(settle); }
document.addEventListener('keydown', e => { if (/^(Page(Up|Down)|Arrow(Up|Down)|Home|End| )$/.test(e.key) && !e.target.closest?.('textarea, input, select, [contenteditable]')) handOn(); }, true);
// where the learner is reading, to come back to after a reload into new UI code (app.js)
export function place() {
  const sc = $('#threadScroll');
  if (!sc || !thread?.isConnected) return null;
  takeAnchor();
  const bottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80;
  const el = anchor?.el, n = anchor && document.getElementById(anchor.id);
  return { track: curTrack(), bottom, id: anchor?.id || null, off: anchor?.off || 0,
    el: el && n ? [...n.querySelectorAll(':scope > .msg-body > *')].indexOf(el) : -1, elOff: anchor?.elOff || 0 };
}
let settle = 0;   // the second look of a putBack: dropped by any later move
export function putBack(p) {
  steerDone();
  const sc = $('#threadScroll');
  if (!sc) return;
  if (p.bottom || !p.id) return scrollBottom();
  const id = p.id.slice(2);
  const e = app.d.byId.get(id);
  const n = e && visible(e) ? ensureShown(id) : document.getElementById(p.id);
  if (!n) return scrollBottom();
  const apply = () => {
    const inner = p.el >= 0 ? n.querySelectorAll(':scope > .msg-body > *')[p.el] : null, k = inner || n;
    sc.scrollTop += k.getBoundingClientRect().top - sc.getBoundingClientRect().top - (inner ? p.elOff : p.off);
    takeAnchor();
  };
  apply();
  settle = setTimeout(apply, 150);   // (drawings and images settle; the anchor holds it from then on)
}
export function takeAnchor() {
  const sc = $('#threadScroll');
  anchor = null;
  if (!sc || !thread) return;
  const top = sc.getBoundingClientRect().top, kids = [...thread.children];
  let lo = 0, hi = kids.length - 1, i = kids.length;   // the first entry reaching below the top edge
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (kids[mid].getBoundingClientRect().bottom > top) { i = mid; hi = mid - 1; } else lo = mid + 1; }
  const n = kids.slice(i).find(k => k.id);
  if (!n) return;
  const r = n.getBoundingClientRect();
  anchor = { id: n.id, off: r.top - top, at: sc.scrollTop };
  if (r.top < top) {
    const inner = [...n.querySelectorAll(':scope > .msg-body > *')].find(k => k.getBoundingClientRect().bottom > top);
    if (inner) Object.assign(anchor, { el: inner, elOff: inner.getBoundingClientRect().top - top });
  }
}
export function keepAnchor() {
  const sc = $('#threadScroll');
  if (!sc || !thread) return;
  // no anchor yet, a deliberate scroll still running, or scrolled since (event not handled yet): re-take
  if (!anchor || Date.now() < steerUntil || Math.abs(sc.scrollTop - anchor.at) > 1) return takeAnchor();
  const inner = anchor.el?.isConnected ? anchor.el : null, n = inner || document.getElementById(anchor.id);
  if (!n) return takeAnchor();
  const d = n.getBoundingClientRect().top - sc.getBoundingClientRect().top - (inner ? anchor.elOff : anchor.off);
  if (Math.abs(d) >= 1) sc.scrollTop += d;
  takeAnchor();
}
// a deliberate (smooth) scroll: don't hold the old place while it runs
// (to: where it goes, as place() says it)
function steerDone() { steerUntil = 0; steerTo = null; clearTimeout(settle); }   // (a move at once ends the glide)
function steer(ms, to) { clearTimeout(settle); steerAt = Date.now(); steerUntil = steerAt + ms; steerTo = to; }
// the place where el (a message, or a part of it) stands in the middle of the view
function centred(id, el) {
  const n = entryNode(id), sc = $('#threadScroll'), r = el.getBoundingClientRect();
  return { id: 'm-' + id, off: n.getBoundingClientRect().top - r.top + (sc.clientHeight - r.height) / 2 };
}

export function scrollBottom(smooth) {
  const sc = $('#threadScroll');
  steerDone();
  if (shownTo != null && thread) { drawThread(); markPending(); }   // (a window back in the conversation: to the latest)
  if (sc) { if (smooth) steer(1000, { bottom: true }); sc.scrollTo({ top: sc.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); if (!smooth) takeAnchor(); }
  hideNewPill();
}
export function onScroll() { const sc = $('#threadScroll'); if (!sc) return; takeAnchor(); noteRead();   // (a scroll event still on its way when the view changed)
  if (shownTo == null && sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80) hideNewPill();
  // the learner's own scrolling (not a jump the app makes) fills in what is next, both ways
  if (Date.now() - handAt < 1500) {
    if (shownTo != null && sc.scrollHeight - sc.scrollTop - sc.clientHeight < 400) showLater();
    else if (shownFrom > 0 && sc.scrollTop < 400) showEarlier();
  }
  // one conversation: a thread's reply the learner scrolls into view is seen (its tab stops saying
  // "ready"). Their own scrolling only: the app's (after a send, holding the place as the thread
  // grows) passes over replies nobody read.
  if (merged() && !seenSoon && Date.now() - handAt < 1500) seenSoon = requestAnimationFrame(() => { seenSoon = 0; if (thread?.isConnected && markSeen()) drawTrackBar(); });
}
let seenSoon = 0, handAt = 0;   // when the learner last scrolled the conversation by hand (wheel, touch, keys, scrollbar)
// the top of a message is on screen
export function inView(id, gap = 0) {   // (gap: below that much at the top, where a line covers it)
  const sc = $('#threadScroll'), n = entryNode(id);
  if (!sc || !n) return false;
  const r = n.getBoundingClientRect(), v = sc.getBoundingClientRect();
  return r.top >= v.top + gap - 4 && r.top < v.bottom - 60;
}
export function scrollToStart(id, smooth, gap = 12) {
  const sc = $('#threadScroll'), n = thread && ensureShown(id);
  if (!sc || !n) return scrollBottom(smooth);
  const top = sc.scrollTop + n.getBoundingClientRect().top - sc.getBoundingClientRect().top - gap;
  steerDone();
  if (smooth) steer(1000, { id: 'm-' + id, off: gap });
  sc.scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' }); hideNewPill();
  if (!smooth) takeAnchor();
  // (one conversation: a reply the app brought on screen is seen once the scroll has settled; only
  // the learner's own scrolling marked it before, so a reply read without the wheel stayed "ready")
  if (merged()) setTimeout(() => { if (thread?.isConnected && markSeen()) drawTrackBar(); }, smooth ? 900 : 50);
}
export function showNewPill(id, corrected = false) {
  if ($('.newpill')) return;
  $('.learn').style.setProperty('--composer-h', composer.offsetHeight + 'px');
  $('.learn').append(h('button', { class: 'newpill btn btn-primary', onclick: () => (id ? scrollToStart(id, true) : scrollBottom(true)) }, icon(corrected ? 'link' : 'down'), corrected ? t('A message was corrected') : t('New message')));
}
function hideNewPill() { $('.newpill')?.remove(); }

export function reveal(id) {
  if (app.view !== 'learn') { location.hash = `#/${app.topic.slug}/learn/m/${id}`; return; }
  const e = app.d.byId.get(id);
  if (e?._held) return;   // a review question the learner hasn't been given yet: a link to it leads nowhere for now
  if (e && curTrack() && shown(e) && !visible(e)) { setTrack(trackOf(e)); drawTrackBar(); drawThread(); drawComposer(); }
  const n = ensureShown(id);
  if (!n) return;
  steer(1200, centred(id, n));
  n.scrollIntoView({ block: 'center', behavior: 'smooth' });
  flash(n);
}

// the question itself, inside its message (a long message ends with it; centring the message would show its middle)
export function revealQuestion(id) {
  reveal(id);
  const q = [...(thread.querySelector(`[id="m-${CSS.escape(id)}"]`)?.querySelectorAll('.callout-question') || [])].pop();
  if (q) { steer(1200, centred(id, q)); q.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
}
