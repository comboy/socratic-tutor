// The Learn page (learn.js): the two threads' tabs, what each thread holds for the learner
// (trackState), the "Stay here" checkbox beside them, the panel of the Two threads button (one thread
// open), and the line that says why the thread changed. Its state: the bar, its checkbox and its note
// (trackBar, stayBox, noteEl, barNote) and the panel (tpop).
import { h, $, store } from './util.js';
import { icon } from './icons.js';
import { app } from './app.js';
import { trackOf, awaitingReply } from './journal.js';
import { RO } from './readonly.js';
import { t, tn } from './i18n.js';
import { thread, switchTrack } from './learn.js';
import { merged, curTrack, lastLesson, seenKey, openQs, mergedView, phoneLine } from './learn-threads.js';
import { shownTrack } from './learn-drafts.js';
import { tutorButton } from './learn-asks.js';

// (one conversation: a thread's last reply is seen once its top has been on screen) -> whether that changed
export function markSeen() {
  if (!merged()) { const t = curTrack(), l = t && lastLesson(t); if (l && l.role === 'tutor') store.set(seenKey(t), l.id); return false; }
  const sc = $('#threadScroll'), v = sc?.getBoundingClientRect();
  let changed = false;
  if (v) for (const t of ['a', 'b']) {
    const l = lastLesson(t), n = l?.role === 'tutor' && store.get(seenKey(t), '') !== l.id && thread.querySelector(`[id="m-${CSS.escape(l.id)}"]`);
    if (!n) continue;
    const r = n.getBoundingClientRect();
    if (r.top < v.bottom - 30 && r.bottom > v.top) { store.set(seenKey(t), l.id); changed = true; }
  }
  return changed;
}
// What a thread holds for the learner. "nothing waiting" (no open question, nothing being
// written) is said in words, on the tab and in the thread: an empty-handed thread read as lost
// replies (2026-11-25). The learner's message counts as being answered only while the tutor has it
// queued or is working; once the tutor is listening again with no reply here (it answered in the
// other thread), nothing more is coming.
// The phone's ask sent in a while one thread was open, and the tutor opened b to answer it there
// (#185): the reply is being written in b, not in a, whose tab said "writing…" until it came.
function askMovedToB() {
  const l = lastLesson('a'), since = app.d.tracks?.open && app.d.tracks.since;
  return !!since && l?.role === 'user' && l.kind === 'action' && /^phone: /.test(l.text || '') && l.ts <= since ? since : null;
}
export function trackState(tk) {
  const l = lastLesson(tk), s = app.status || {};
  // a reply written and held until the learner's next send (journal.js queueState): said where the thread would say "nothing"
  const held = app.d.holding?.some(e => trackOf(e) === tk) ? { key: 'held', text: t('reply after your send') } : null;
  const moved = askMovedToB(), busy = s.phase === 'thinking' || s.phase === 'handoff';
  if (moved && tk === 'a') return held || { key: 'idle', text: t('nothing waiting') };
  if (moved && busy && (!l || l.ts < moved)) return { key: 'writing', text: t('writing…') };
  if (!l) return held || { key: 'empty', text: t('nothing yet|thread') };
  if (l.role === 'user') {
    const queued = (s.inbox || []).includes(`${app.topic.slug}/${l.id}`);
    if (s.phase === 'thinking' || s.phase === 'handoff') return { key: 'writing', text: t('writing…') };
    // a review question is open here whatever the tutor is doing
    const nq = app.d.queueBy?.[tk]?.length || 0;
    if (nq) return { key: 'turn', text: tn(nq, '{n} question', '{n} questions') };
    if (queued || Date.now() - Date.parse(l.ts) < 4e3) return { key: 'writing', text: queued && s.phase !== 'listening' ? t('queued') : t('writing…') };
    return held || { key: 'idle', text: t('nothing waiting') };
  }
  // (one conversation: a reply not on screen yet, whichever thread the box writes in)
  if ((merged() || tk !== curTrack()) && store.get(seenKey(tk), '') !== l.id) return { key: 'ready', text: t('ready|thread') };
  const n = openQs(tk).length;
  return n ? { key: 'turn', text: n > 1 ? tn(n, '{n} question', '{n} questions') : t('your turn') } : held || { key: 'idle', text: t('nothing waiting') };
}
// Two threads are on by default (the learner asked: they hadn't seen the button), so the bar is
// there from the start of a topic, saying the second thread isn't open yet. Only their own
// "One thread" takes it away; then the button in the input's footer brings it back.
function tracksOff() {
  const J = app.topic.journal;
  for (let i = J.length - 1; i >= 0; i--) { const m = J[i].role === 'user' && /^two threads: (on|off)/.exec(J[i].text || ''); if (m) return m[1] === 'off'; }
  return false;
}
const TRACKS_TIP_TABS = t('Why two threads: while you read and answer one, the tutor writes the reply in the other, so you wait less. Sending in one takes you to the other when its reply is ready.');
const TRACKS_TIP_ONE = t('Why two threads: while you read and answer one, the tutor writes the reply in the other, so you wait less. Both are shown as one conversation, each message marked A or B; after you send, the box goes to the other thread’s question. (Settings can show them as tabs.)');
export const tracksTip = () => (mergedView() ? TRACKS_TIP_ONE : TRACKS_TIP_TABS);
// "Stay here": the learner keeps both threads but isn't taken to the other one after sending ("Sometimes
// two threads at once is too much, and sometimes I do like it and not waiting", #327). A checkbox beside
// the tabs, one click: it was a button in a panel behind an info button. Per topic, on this device; the
// tabs, the t key and the "Thread B is ready" button still switch. Each message sent with it on says
// so (learn-send.js), and the tutor is told what it means (app/cli/wait.js). A phone always stays in
// its thread (phoneLine), so it has no checkbox.
const stayKey = () => 'trackStay:' + app.topic.slug;
export const staying = () => phoneLine() || !!store.get(stayKey(), false);
const STAY_TIP = t('Stay in the thread you are in after sending, instead of being taken to the other one. Your tutor sees that it is on, and keeps to this thread. (To close the second thread: System, Settings.)');
export let trackBar, noteEl;
let stayBox = null;
// (made anew with the page: learn.js render)
export function newTrackBar() {
  trackBar = h('div', { class: 'tracks-bar', id: 'tracksBar', hidden: '' });
  noteEl = h('div', { class: 'track-note', role: 'status', hidden: '' });
  // (a click while writing leaves the caret in the box: a press on it takes no focus, and a click on the
  // label's words, which the browser would follow with the focus, is passed on without it)
  stayBox = h('label', { class: 'track-stay', onmousedown: ev => ev.preventDefault(),
    onclick: ev => { if (ev.target.id !== 'trackStay') { ev.preventDefault(); stayBox.querySelector('input').click(); } } },
    h('input', { type: 'checkbox', id: 'trackStay', onchange: ev => { store.set(stayKey(), ev.target.checked); barNote = ''; drawTrackBar(); } }),
    h('span', { text: t('Stay here') }));
}
let barNote = '';   // why the thread just changed, shown for a few seconds
// The two thread tabs live in the input's header (and next to the corner buttons when the input is
// hidden), not in a row of their own: on a laptop the height is what the conversation needs, and
// the learner asked for it back. Beside them, "Stay here"; what two threads are for is in the tooltips,
// and in the panel of the Two threads button under the input while only one thread is open.
export function drawTrackBar() {
  if (!trackBar) return;
  const tr = app.d.tracks, cur = shownTrack();   // (with a quote in the box, the thread its question goes to)
  if (noteEl) { noteEl.hidden = !barNote; noteEl.textContent = barNote; }
  trackBar.hidden = !tr.open;
  if (tpop) fillTracksPop();
  if (!tr.open) { trackBar.replaceChildren(); return; }
  const tab = tk => {
    const st = trackState(tk), name = tr.titles[tk] || (tk === 'a' ? t('Main thread') : t('Second thread'));
    return h('button', { class: `track-tab st-${st.key}` + (tk === cur ? ' on' : ''), title: name + ` · ${st.text}` + (merged() ? (tk === cur ? t('. The box writes in this thread') : t('. Click to write in this thread: the box takes its open question')) + t('  (t switches)') : t('  (t switches)')), onclick: () => switchTrack(tk) },
      h('span', { class: 'track-letter', text: tk.toUpperCase() }), h('span', { class: 'track-title', text: name }),
      h('span', { class: 'track-st' }, st.key === 'writing' ? h('span', { class: 'dots' }, h('i'), h('i'), h('i')) : null, h('span', { class: 'track-st-t', text: st.text })));
  };
  // (the bar is drawn every few seconds, the checkbox made once: a click that straddles a redraw, or
  // the keyboard's focus on it, was lost with the element)
  stayBox.title = STAY_TIP + '\n\n' + tracksTip();
  stayBox.querySelector('input').checked = staying();
  const tabs = h('div', { class: 'track-tabs' }, tab('a'), tab('b')), old = trackBar.querySelector(':scope > .track-tabs');
  if (old) old.replaceWith(tabs); else trackBar.replaceChildren(tabs);
  if (phoneLine() || RO) stayBox.remove(); else if (stayBox.parentNode !== trackBar) trackBar.append(stayBox);
}
// the small panel of the Two threads button (one thread open): what a second is for, and opening it
let tpop = null;
export function closeTracksPop() { tpop?.remove(); tpop = null; document.removeEventListener('mousedown', outsideTracksPop, true); }
function outsideTracksPop(e) { if (tpop && !tpop.contains(e.target) && !e.target.closest('#twoThreadsBtn')) closeTracksPop(); }
export function toggleTracksPop(anchor) {
  if (tpop) { closeTracksPop(); return; }
  tpop = h('div', { class: 'popover tracks-pop', id: 'tracksPop' });
  document.body.append(tpop);
  fillTracksPop();
  const r = anchor.getBoundingClientRect(), w = tpop.offsetWidth;
  tpop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  // above the button when it sits low on the page (it does: the input is at the bottom)
  // (and no taller than the room it has there: on a phone with the keyboard up it ran off the top)
  if (r.top > innerHeight / 2) { tpop.style.bottom = innerHeight - r.top + 6 + 'px'; tpop.style.maxHeight = Math.max(120, r.top - 14) + 'px'; }
  else { tpop.style.top = r.bottom + 6 + 'px'; tpop.style.maxHeight = Math.max(120, innerHeight - r.bottom - 14) + 'px'; }
  tpop.style.overflowY = 'auto';
  document.addEventListener('mousedown', outsideTracksPop, true);
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && tpop) closeTracksPop(); });
window.addEventListener('hashchange', () => { if (tpop && !thread?.isConnected) closeTracksPop(); else if (tpop) setTimeout(() => { if (tpop && !thread?.isConnected) closeTracksPop(); }, 0); });
function fillTracksPop() {
  if (!tpop) return;
  if (!thread?.isConnected || app.d.tracks.open) { closeTracksPop(); return; }   // (opened meanwhile: the tabs say it)
  const off = tracksOff(), asked = awaitingReply(app.topic.journal)?.text?.startsWith('two threads: on');
  // (the tabs are redrawn every few seconds: the panel only when what it says changed, or a click
  // that straddles a redraw is lost and the keyboard focus with it)
  const sig = [off, !!asked].join();
  if (tpop.dataset.sig === sig) return;
  tpop.dataset.sig = sig;
  tpop.replaceChildren(
    h('div', { class: 'pop-h' }, icon('threads'), h('b', { text: t('Two threads') }), h('span', { class: 'spacer' }), h('button', { class: 'icon-btn', title: t('Close'), onclick: closeTracksPop }, icon('close'))),
    h('div', { class: 'pop-b' },
      h('p', { class: 'pop-desc', text: tracksTip() }),
      h('p', { class: 'pop-hint tracks-pop-state', text: asked ? t('The tutor is opening the second thread…') : off ? t('You asked for one thread. It stays that way until you open the second one.') : t('One thread for now; the tutor opens a second when there is material for it.') }),
      !asked && !RO ? h('div', { class: 'tracks-pop-row' },
        tutorButton({ class: 'btn btn-small btn-primary', id: 'openThreadsBtn', label: t('Open it now'), title: t('Ask the tutor to open the second thread now'), text: TWO_ON, confirm: false, before: closeTracksPop }),
        off ? null : tutorButton({ id: 'keepOneBtn', label: t('Keep one thread'), title: t('Stay with one thread: the tutor does not open a second one on its own'), text: TWO_OFF, confirm: false, before: closeTracksPop })) : null));
}
let noteTimer = 0;
export const NOTE_GAP = 44;   // the room the line takes above a message shown under it
export function showBarNote(text) {
  clearTimeout(noteTimer);
  barNote = text;
  if (text) noteTimer = setTimeout(() => { barNote = ''; drawTrackBar(); }, 6000);
  drawTrackBar();
}

const TWO_OFF = 'two threads: off (fold the second thread back into the main one)';
// Folding the second thread away, on the System page's Settings (#327: "Stay here" is what is wanted
// lesson by lesson, so this rare one is not beside the tabs); null with one thread open
export const oneThreadButton = () => !app.d?.tracks?.open || RO ? null
  : tutorButton({ id: 'oneThreadBtn', label: t('One thread'), title: t('Ask the tutor to fold the second thread back into the main one'), text: TWO_OFF });
const TWO_ON = 'two threads: on (open a second, closely related thread, so I can read and answer one while you write the other; docs/method.md "Two threads")';
