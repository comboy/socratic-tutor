// Learn view: the conversation thread + the input box (answer / ask), which can hide in a corner.
// With two threads open (an experiment against reply latency, journal.js), two tabs in the input's
// header switch between them and sending in one takes the learner to the other when its reply is waiting.
//
// Here: the page put together, the stretch of the conversation drawn (thread, shownFrom, shownTo),
// and what an arrival changes in it. The rest is in modules of one subject each. A piece of state is
// changed only by the module that declares it (the others read it, or call a function of that
// module), and they import each other freely, so nothing that runs while they load may use another's:
//   learn-threads.js   which thread and which question: what is shown, what the box answers
//   learn-message.js   one message drawn
//   learn-typing.js    the line under the conversation (writing, queued, held, nothing waiting)
//   learn-place.js     the reader's place, and every deliberate move of the view
//   learn-bar.js       the two thread tabs and the panel behind them
//   learn-picks.js     choice questions: the picks and their cards
//   learn-composer.js  the box
//   learn-drafts.js    the passage quoted, and drafts from another box or machine
//   learn-send.js      sending, and what follows a send
//   learn-select.js    selected words: ask about them, quote them
import { h, $, $$, store, skillById, levelOf, lvClass, fmtDate, fmtTime, navLink } from './util.js';
import { linkTerms } from './rich.js';
import { icon, tutorMark } from './icons.js';
import { app, send, goBack, hrefTo } from './app.js';
import { openDock, showBlock } from './panels.js';
import { trackOf, awaitingReply, isReveal, isSend, PHONE_HERE } from './journal.js';
import { keepFormFocus } from './answer.js';
import { moveAttached } from './attach.js';
import { RO } from './readonly.js';
import { isMine } from './drafts.js';
import { refreshSkillmaps } from '../viz/skillmap.js';
import { t, tn, ts } from './i18n.js';
import { curTrack, setPin, curPending, offersAnswerThis, draftKey, merged, openQs, curOpen, ordered, lessonEntry, seenKey, setTrack, prefsChanged,
  visible, moved, trackNow, trackKey, filled, rawDraftKey, phoneLine } from './learn-threads.js';
import { wireChoices, loadPicks, prunePicks } from './learn-picks.js';
import { authorOf, messageNode, showCurrent, keepOpen } from './learn-message.js';
import { drawTyping } from './learn-typing.js';
import { expectNone, steerUntil, inView, scrollToStart, entryNode, flash, scrollBottom, dropAnchor, places, comeBack, putBack, reveal, onScroll,
  handOn, keepAnchor, expectInB, expecting, showNewPill, expectReply } from './learn-place.js';
import { NOTE_GAP, markSeen, showBarNote, trackState, newTrackBar, closeTracksPop, noteEl, drawTrackBar } from './learn-bar.js';
import { quote, moveQuote, takeUpQuote, takeOverDrafts, moveDraft } from './learn-drafts.js';
import { afterSendTo, dropAfterSend, quickAction, setSendError } from './learn-send.js';
import { openComposer, drawComposer, newComposer, setComposerH, composer } from './learn-composer.js';

// what the other views use of this page, wherever in it that lives
export { prefsChanged } from './learn-threads.js';
export { messageNode } from './learn-message.js';
export { place, leave, reveal } from './learn-place.js';
export { shownTrack } from './learn-drafts.js';
export { jotLine } from './learn-select.js';
export { openComposer, prefillAsk } from './learn-composer.js';

const PAGE = 60;
export let thread;
export let shownFrom = 0;
let sizes = null, drawnLegend = '';
// The thread draws a stretch of the conversation: from shownFrom to the end, or, after a jump to
// an old message (a search hit, a link, a place to come back to), a window around it that ends at
// shownTo (an index past the last one drawn; null: the window reaches the end). A jump used to
// draw every message since in one go: 1000 entries and 90 drawings after eleven days of one topic,
// and the page stalled (feedback #137). The window fills in as the learner scrolls, both ways.
export let shownTo = null;

export function pickQuestion(id, focus = true) {
  const t = curTrack();
  setPin(t, { id, auto: false });
  markPending();
  if (focus) openComposer('answer'); else drawComposer(true);
}
export function markPending() {
  const pend = curPending();
  $$('.pending-q', thread).forEach(n => { if (n.dataset.id !== pend?.id) n.classList.remove('pending-q'); });
  if (pend) thread.querySelector(`[id="m-${CSS.escape(pend.id)}"]`)?.classList.add('pending-q');
  for (const b of $$('.answer-this', thread)) b.hidden = !offersAnswerThis(b.dataset.q);
  wireChoices(thread);
}

// opts.toReply: show the reply waiting there (the first tutor message after the learner's last
// message in that thread), otherwise its open question, otherwise the end
// auto: the app moves the view after a send, not the learner's pick: a quote waiting in the box keeps its thread
export function switchTrack(tk, { toReply = false, note = '', auto = false } = {}) {
  if (!app.d.tracks.open || !thread) return;
  expectNone();   // (the learner is shown what waits there; nothing moves it after)
  if (quote && !auto) {
    // a thread picked after quoting: the question goes there (quoteTrack). In tabs each thread has
    // its own draft, so what is written of the question comes along with its quote.
    const from = draftKey('ask', curTrack()), to = draftKey('ask', tk);
    if (from !== to && !store.get(to, '').trim()) { store.set(to, store.get(from, '')); store.set(from, ''); moveAttached(from, to); }
    moveQuote(from, to, tk);
  }
  // One conversation: the box goes to that thread (its open question, shown last; or a plain
  // reply there), the text in it stays, and the view goes to what waits there only when it isn't
  // on screen: the reply they haven't seen, else the question. With neither, it goes to the
  // thread's last message, marked, and a line says why: with nothing waiting there the pick
  // changed only the tab, and the other thread's messages on screen read as a switch that didn't
  // work ("I tried several times and nothing", a learner, 2026-12-23).
  if (merged()) {
    const qs = openQs(tk);
    setPin(null, qs.length ? { id: curOpen(qs).id, auto: false } : { id: '', auto: false, track: tk });
    markPending(); drawComposer(true);
    const J = ordered().filter(e => lessonEntry(e) && trackOf(e) === tk);
    let i = J.length; while (i > 0 && J[i - 1].role === 'tutor') i--;
    const unseen = J[i] && store.get(seenKey(tk), '') !== J.at(-1).id ? J[i] : null;
    const waits = unseen || (qs.length ? curOpen(qs) : null), last = waits ? null : J.at(-1);
    const target = waits || last, T = tk.toUpperCase();
    // (a view still on its way somewhere else, from a pick a moment ago, isn't there yet)
    if (target && (Date.now() < steerUntil || !inView(target.id, last ? NOTE_GAP : 0))) requestAnimationFrame(() => {
      // (drawn already: scrolled to; in a stretch drawn for it: shown at once)
      scrollToStart(target.id, !!entryNode(target.id), last ? NOTE_GAP : 12);
      if (last) flash(entryNode(last.id));
    });
    else if (last) flash(entryNode(last.id));
    markSeen();
    const date = last && fmtDate(last.ts.slice(0, 10), { month: 'long', day: 'numeric' });
    showBarNote(waits ? '' : !last ? t('There are no messages in thread {t} yet.', { t: T })
      : trackState(tk).key === 'idle' ? t('Nothing is waiting in thread {t}. This is its last message ({date}).', { t: T, date })
        : t('This is the last message in thread {t} ({date}).', { t: T, date }));
    return;
  }
  setTrack(tk);
  drawThread();
  drawComposer();
  const J = ordered().filter(e => lessonEntry(e) && trackOf(e) === tk);
  let i = J.length; while (i > 0 && J[i - 1].role === 'tutor') i--;
  const target = (toReply && J[i]) || curPending() || null;
  requestAnimationFrame(() => (target ? scrollToStart(target.id, false) : scrollBottom()));
  markSeen();
  showBarNote(note);
}

export function render(center) {
  thread = h('div', { class: 'thread', id: 'thread' });
  newComposer();
  newTrackBar();
  closeTracksPop();
  prefsChanged();   // (and read again: another tab of the app may have changed them)
  takeUpQuote();
  takeOverDrafts();
  if (store.get('composerH', 0) && !store.get('composerHidden', false)) requestAnimationFrame(() => setComposerH(store.get('composerH', 0)));
  center.replaceChildren(h('div', { class: 'learn' }, noteEl, cameFromBar(), h('div', { class: 'thread-scroll', id: 'threadScroll' }, thread), composer));
  dropAnchor();
  // a link to a message in the other thread opens that thread
  const target0 = app.args[0] === 'm' && app.d.byId.get(app.args[1]);
  // after a reload into new UI code: the thread and the place the learner was reading, not the link
  // that happened to be in the address (a reload switched threads under them, 2026-12-03)
  // Back from another view (the wiki, Questions, the map) or topic: where they were reading here
  // (leave()), unless the address names a message: a search hit, a link, the browser's Back to a
  // message they had opened (feedback #138: a look-up in the wiki cost them their place).
  const left = app.args[0] === 'm' ? null : places.get(app.topic.slug);
  const back = app.restore?.learn || left; app.restore = null;
  if (merged()) { /* (both threads are on screen) */ }
  else if (back?.track && curTrack() && back.track !== curTrack()) setTrack(back.track);
  else if (!back && target0 && curTrack() && trackOf(target0) !== curTrack()) setTrack(trackOf(target0));
  drawTrackBar();
  drawThread();
  drawComposer();
  markSeen();
  const target = app.args[0] === 'm' && app.args[1];
  // (from a msg:<topic>/<id>#table link in another topic: the block too; an address with one,
  // #/<topic>/learn/m/<id>/<block>, a msg:ID#table link opened in a new tab: md.js refHref)
  const blk = target && app.revealBlock?.id === target ? app.revealBlock.block : target && app.args[2] || null; app.revealBlock = null;
  requestAnimationFrame(() => {
    if (back === left && left) return comeBack(left);
    if (back) return putBack(back);
    if (!target) return scrollBottom();
    reveal(target);
    if (blk) showBlock(thread.querySelector(`[id="m-${CSS.escape(target)}"]`), blk);
  });
  const sc = $('#threadScroll');
  sc.addEventListener('scroll', onScroll);
  // the learner's own hand on the conversation: a reply that comes after it no longer moves the view
  for (const ev of ['wheel', 'touchstart', 'touchmove', 'pointerdown']) sc.addEventListener(ev, handOn, { passive: true });
  // whatever changes size in the thread (an entry, a redraw, an image or diagram finishing its
  // layout), what the learner is reading stays where it is
  sizes?.disconnect();
  sizes = new ResizeObserver(keepAnchor);
  sizes.observe(thread);
}
export function update(args) {
  if (args[0] !== 'm' || !args[1]) return;
  reveal(args[1]);
  if (args[2]) requestAnimationFrame(() => showBlock(thread.querySelector(`[id="m-${CSS.escape(args[1])}"]`), args[2]));
}

// Opened from a msg: link in another topic (app.js openElsewhere): the way back, until they take it,
// dismiss it or go on to a third topic. A button where the eye already is, because the topic menu
// and the browser's Back are not where a reader looks for "back to my lesson".
function cameFromBar() {
  const c = app.cameFrom;
  if (!c || c.to !== app.topic.slug) return null;
  const bar = h('div', { class: 'came-from', role: 'navigation' },
    h('button', { class: 'btn btn-small came-back', title: t('Back to the message in {title} the link was in', { title: c.title }), onclick: goBack }, icon('back'), t('Back to '), h('b', { text: c.title })),
    h('button', { class: 'icon-btn came-close', title: t('Stay here (hide this button)'), onclick: () => { app.cameFrom = null; bar.remove(); } }, icon('close')));
  return bar;
}

// keep: redraw the same stretch of the conversation (earlier messages the learner opened stay), in place
export function drawThread(keep = false, around = null) {
  const J = ordered().filter(visible);
  let from = Math.max(0, J.length - PAGE), to = null;
  if (keep) {
    // from the first entry drawn now, wherever it stands in the new list (the threads folded into
    // one: an index into the old list means nothing there)
    const first = thread.querySelector(':scope > [id^="m-"]')?.id.slice(2), i = first ? J.findIndex(e => e.id === first) : -1;
    from = Math.min(from, i >= 0 ? i : shownFrom);
    // a window stays the same window (to the end, it could be the whole conversation)
    const j = shownTo == null ? -1 : J.findIndex(e => e.id === lastDrawn());
    if (j >= 0 && j < J.length - 1) to = j + 1;
  } else if (around != null && around < from) {
    from = Math.max(0, around - PAGE / 2);
    to = Math.min(J.length, around + PAGE / 2 + 1);
    if (to >= J.length - PAGE / 2) to = null;   // (near the end: the rest is short, draw it)
  }
  shownFrom = from; shownTo = to;
  drawnLegend = JSON.stringify(app.topic.meta.legend || []);
  thread.replaceChildren();
  if (shownFrom > 0) thread.append(h('div', { class: 'earlier' },
    h('button', { class: 'btn', onclick: showEarlier }, icon('up'), tn(Math.min(PAGE, shownFrom), 'Show {n} earlier messages', 'Show {n} earlier messages')),
    navLink(hrefTo('notebook', 'sessions'), { class: 'btn', onclick: () => { location.hash = `#/${app.topic.slug}/notebook/sessions`; } }, icon('sessions'), t('Browse all sessions'))));
  let prevDate = shownFrom > 0 ? J[shownFrom - 1].ts.slice(0, 10) : null;
  for (const e of J.slice(shownFrom, shownTo ?? J.length)) prevDate = appendEntry(e, prevDate);
  if (!J.length) thread.append(h('div', { class: 'empty' }, t('Nothing here yet. Write below to start: the tutor replies here.')));
  if (shownTo != null) thread.append(h('div', { class: 'later' },
    h('button', { class: 'btn', onclick: () => showLater() }, icon('down'), laterText(J)),
    h('button', { class: 'btn', onclick: () => scrollBottom() }, icon('down'), t('Go to the latest'))));
  drawTyping();
  if (keep) keepAnchor();
}
const lastDrawn = () => [...thread.querySelectorAll(':scope > [id^="m-"]')].pop()?.id.slice(2);
const laterText = J => tn(Math.min(PAGE, J.length - shownTo), 'Show {n} later messages', 'Show {n} later messages');
// the next page below a window; the window reaching the end is the usual view again
export function showLater() {
  if (shownTo == null) return;
  const J = ordered().filter(visible), bar = thread.querySelector(':scope > .later');
  const k = J.findIndex(e => e.id === lastDrawn()) + 1, to = Math.min(J.length, Math.max(k, 0) + PAGE);
  const holder = thread, frag = h('div');
  thread = frag;
  let prev = k > 0 ? J[k - 1].ts.slice(0, 10) : null;
  for (const e of J.slice(k, to)) prev = appendEntry(e, prev);
  thread = holder;
  bar.before(...frag.children);
  shownTo = to >= J.length ? null : to;
  if (shownTo == null) { bar.remove(); drawTyping(); markPending(); } else bar.firstChild.lastChild.textContent = laterText(J);
}
// The entry's node, drawn if it isn't: the stretch drawn grows to it when it is a page away or
// less, otherwise a window is drawn around it. -> the node, or null (not in this conversation)
export function ensureShown(id) {
  const find = () => thread.querySelector(`[id="m-${CSS.escape(id)}"]`);
  let n = find();
  if (n) return n;
  const J = ordered().filter(visible), i = J.findIndex(e => e.id === id);
  if (i < 0) return null;
  if (i < shownFrom && shownFrom - i <= PAGE) { showEarlier(); return find(); }
  if (shownTo != null && i >= shownTo && i - shownTo < PAGE) { showLater(); return find(); }
  drawThread(false, i);
  markPending();
  return find();
}
export function showEarlier() {
  const J = ordered().filter(visible);
  const from = Math.max(0, shownFrom - PAGE);
  const sc = $('#threadScroll'), before = sc.scrollHeight;
  const holder = thread, frag = h('div');
  thread = frag;
  let prev = from > 0 ? J[from - 1].ts.slice(0, 10) : null;
  for (const e of J.slice(from, shownFrom)) prev = appendEntry(e, prev);
  thread = holder;
  const bar = thread.querySelector('.earlier');
  bar.after(...frag.children);
  shownFrom = from;
  if (from === 0) bar.remove(); else bar.firstChild.lastChild.textContent = tn(Math.min(PAGE, from), 'Show {n} earlier messages', 'Show {n} earlier messages');
  sc.scrollTop += sc.scrollHeight - before;
}

function appendEntry(e, prevDate) {
  const day = e.ts.slice(0, 10);
  if (e.kind === 'session') {
    const when = e.handoff ? fmtTime(e.ts) : fmtDate(day, { weekday: 'short', month: 'short', day: 'numeric' });
    const by = authorOf(e) ? t('Tutor: {who}', { who: authorOf(e) }) : '';
    thread.append(h('div', { class: 'divider session' + (e.handoff ? ' handoff' : ''), title: [e.handoff ? t('A new tutor session with fresh context took over. What you learned is in the topic’s files, so nothing is lost.') : '', by].filter(Boolean).join('\n') },
      h('span', { text: `${e.text ? ts(e.text) : t('Session')} · ${when}` })));
    return day;
  }
  // a review question shown where it was released keeps the day of the conversation around it
  if (moved(e)) { thread.append(messageNode(e)); return prevDate; }
  if (day !== prevDate) thread.append(h('div', { class: 'divider' }, h('span', { text: fmtDate(day, { weekday: 'long', month: 'long', day: 'numeric' }) })));
  if (e.kind === 'level') {
    const s = skillById(app.topic.meta, e.skill);
    thread.append(h('div', { class: 'sysline', id: 'm-' + e.id },
      h('span', { class: 'lvchange ' + (e.to > e.from ? 'up' : 'down') }, icon(e.to > e.from ? 'up' : 'down')),
      navLink(hrefTo('wiki', 'skill', e.skill), { class: 'linkish', text: `${e.skill} ${s?.name || ''}`, onclick: () => openDock('skill', e.skill) }),
      h('span', { class: 'lv ' + lvClass(e.from), text: e.from }), '→', h('span', { class: 'lv ' + lvClass(e.to), text: e.to }),
      e.reason ? h('span', { class: 'muted', text: e.reason }) : null));
    return day;
  }
  thread.append(messageNode(e));
  return day;
}

export function onEntries(fresh) {
  if (!thread) return;
  loadPicks(); prunePicks();   // (a question closed by these: its pick waiting goes; drawn below with the rest)
  // two threads opened or closed: everything changes shape
  const writing = isWriting();
  if (fresh.some(e => e.kind === 'tracks' && !e.rename)) {
    // folded into one thread while the learner was in b: what they were writing there comes along
    if (!app.d.tracks.open && (trackNow.get(app.topic.slug) || store.get(trackKey(app.topic.slug), 'a')) === 'b') for (const m of ['answer', 'ask']) {
      if (filled(draftKey(m, 'b')) && isMine(draftKey(m, 'b'))) moveDraft(rawDraftKey(m, 'b'), rawDraftKey(m, null));   // (another machine's: otherBoxes offers it)
    }
    // Opened or folded: the learner stays in the main thread, where everything so far is, and on
    // the entry they were reading (a stale "b" from an earlier pair of threads used to put them in
    // the new second thread, and the view went to the bottom). The B tab says when it has something.
    // (a phone goes to b, its own line, which the tutor has likely just opened for it)
    if (fresh.some(e => e.kind === 'tracks' && !e.rename && e.open) || !app.d.tracks.open) setTrack(app.d.tracks.open && phoneLine() ? 'b' : 'a');
    drawTrackBar(); drawThread(true); drawComposer(writing);
    // (a phone was just taken to its new line, which it asked for: shown from its end, not mid-way)
    // (and the reply it waits for comes there: the tutor opened b to answer the phone's ask)
    if (phoneLine() && app.d.tracks.open) { expectInB(); requestAnimationFrame(() => scrollBottom()); }
    markSeen(); return;
  }
  const sc = $('#threadScroll');
  const win = shownTo != null;   // a window back in the conversation: what arrives is offered by the pill
  const nearBottom = !win && sc.scrollHeight - sc.scrollTop - sc.clientHeight < 160;
  const J = ordered().filter(visible);
  thread.querySelector('.empty')?.remove();
  let corrected = null;   // a message that just changed in place
  for (const e of fresh) {
    if (e.kind === 'grade' || e.kind === 'withdraw') { redrawEntry(e.target); continue; }
    if (e.kind === 'correction') { showCurrent(e.target); corrected = redrawEntry(e.target) || corrected; continue; }
    if (e.kind === 'tag') { retag(e.ids || []); continue; }
    // a queued review question was answered, skipped or graded: it is no longer "open"
    const q = app.d.byId.get(e.replyTo || e.questionId);
    if (q?.queue && e.kind !== 'message') redrawEntry(q.id);
    if (!visible(e) || moved(e)) continue;
    if (e._meta) keepOpen(e.id, true);   // app talk arriving now is shown open; folded on a later visit
    if (win) continue;
    const i = J.findIndex(x => x.id === e.id);
    appendEntry(e, i > 0 ? J[i - 1].ts.slice(0, 10) : null);
  }
  // a review question these entries released (the learner's answer to the one before, usually):
  // it appears now, right after what released it. No reload, no wait: that is what the queue is for.
  // (on a phone, what its own note of itself releases comes with whatever arrives: journal.js phoneHere)
  const freshIds = new Set([...fresh.map(e => e.id), PHONE_HERE]), released = [];
  for (const [qid, by] of app.d.qs.after) {
    const q = app.d.byId.get(qid), i = freshIds.has(by) ? J.indexOf(q) : -1;
    if (i < 0 || thread.querySelector(`[id="m-${CSS.escape(qid)}"]`)) continue;
    let prev = null;
    for (let j = i - 1; j >= 0 && !prev; j--) prev = thread.querySelector(`[id="m-${CSS.escape(J[j].id)}"]`);
    if (!prev && win) continue;
    const node = messageNode(q);
    if (prev) prev.after(node); else thread.append(node);
    released.push(q);
  }
  // a grade held with its reply: its mark on the learner's answer comes with it
  for (const [id, by] of app.d.qs.after) { const g = freshIds.has(by) && app.d.byId.get(id); if (g?.kind === 'grade' && (by !== PHONE_HERE || fresh.some(e => e.id === id))) redrawEntry(g.target); }
  if (win) { const b = thread.querySelector(':scope > .later > button'); if (b) b.lastChild.textContent = laterText(J); }
  markPending();
  drawTyping();
  drawComposer(true);
  keepAnchor();
  if (merged()) { if (!writing) markSeen(); drawTrackBar(); }   // (arrived while they write: not read yet, wherever it stands)
  else if (curTrack()) { if ((released.length || fresh.some(e => visible(e) && e.role === 'tutor')) && nearBottom) markSeen(); drawTrackBar(); }
  else if (fresh.some(e => e.role === 'user' || e.kind === 'message')) drawTrackBar();
  // The conversation moves only because the learner just sent something (they asked, 2026-12-03:
  // "do not switch or scroll threads unless I just clicked send"): their own message, and the
  // first reply after it, shown from its beginning, while they haven't touched the conversation
  // since (a scroll, a click in it) and aren't writing. Every other arrival (a reply they weren't
  // waiting for, a second message, a grade, a level change, a divider) appears in place and the
  // "New message" pill says so (docs/design.md, "What the learner reads stays put").
  const mine = fresh.some(e => e.role === 'user' && visible(e));
  const reply = (mine && released[0]) || fresh.find(e => e.role === 'tutor' && e.kind === 'message' && visible(e)) || released[0];
  // (one conversation: the reply awaited is the one in the thread the learner sent in)
  const forSend = r => expecting?.slug === app.topic.slug && (merged() ? !!r && expecting.track === trackOf(r) : expecting.track === curTrack());
  const awaited = !!reply && !mine && !writing && forSend(reply);
  // one conversation, right after a send: the other thread's reply waiting there (afterSend)
  const other = mine && afterSendTo?.until > Date.now() && afterSendTo.slug === app.topic.slug ? afterSendTo.id : null;
  if (other) { dropAfterSend(); scrollToStart(other, true); }
  // ("Show it now" on held replies: the learner asked to see them)
  else if (reply && (mine || awaited || fresh.some(isReveal))) scrollToStart(reply.id, true);
  else if (mine) scrollBottom(true);
  else if (reply) showNewPill(reply.id);
  // the tutor's reply came (shown or offered by the pill; a review question released by the
  // learner's own answer is not it): a later message no longer counts as awaited
  if (fresh.some(e => e.role === 'tutor' && e.kind === 'message' && visible(e) && forSend(e))) expectNone();
  // a correction never moves the view: the message flashes where it is, and when it's out of sight
  // a pill says so and leads there
  if (corrected) {
    corrected.classList.add('flash');
    const r = corrected.getBoundingClientRect(), v = sc.getBoundingClientRect();
    if (!reply && !mine && (r.bottom < v.top + 40 || r.top > v.bottom - 40)) showNewPill(corrected.dataset.id, true);
  }
}
// the learner is writing: the input has the focus and text in it
function isWriting() { const a = document.activeElement; return !!a && a.tagName === 'TEXTAREA' && (!!composer?.contains(a) || !!a.closest('.answer-form')) && !!a.value.trim(); }
function redrawEntry(id) {
  const n = thread.querySelector(`[id="m-${CSS.escape(id)}"]`), e = app.d.byId.get(id);
  if (!n || !e) return null;
  const refocus = keepFormFocus(n), fresh = messageNode(e);
  n.replaceWith(fresh);
  refocus(fresh);
  return fresh;
}
// the tutor tagged (or untagged) entries as app talk: dim and fold them, except one the learner is
// looking at right now (it folds on a later visit)
function retag(ids) {
  const sc = $('#threadScroll'), r = sc.getBoundingClientRect();
  for (const id of ids) {
    const n = thread.querySelector(`[id="m-${CSS.escape(id)}"]`);
    if (!n) continue;
    const b = n.getBoundingClientRect();
    keepOpen(id, b.bottom > r.top && b.top < r.bottom);
    redrawEntry(id);
  }
}
export function onStatus() { if (thread) { drawTyping(); if (curTrack()) drawTrackBar(); refreshPhoneBar(); } }
// "Delivering…" turns into "not picked up yet" without a status change to trigger it
setInterval(() => { if (thread?.isConnected && (thread.querySelector('.typing') || curTrack())) { drawTyping(); if (curTrack()) drawTrackBar(); } }, 5000);
// Topic files changed (the tutor's bookkeeping): update what the conversation shows of them, in
// place. A full redraw would restart diagrams and reload images under the reader, so only the
// rare changes that need one get it (and it keeps the place).
export function onTopic(part) {
  if (!thread) return;
  if (!part || part === 'tags.json' || part === 'media' || JSON.stringify(app.topic.meta.legend || []) !== drawnLegend) drawThread(true);
  else if (part === 'glossary.md') { for (const b of thread.querySelectorAll('.msg-body')) linkTerms(b); return; }
  else if (part === 'topic.json') refreshSkills();
  else return;   // notes, progress, log, pages, map…: nothing in the conversation shows them
  drawComposer(true);
}
function refreshSkills() {
  for (const b of thread.querySelectorAll('.msg-head .chip-skill:not(.chip-found)')) {   // a foundation's chip carries its name, not a skill id
    const s = skillById(app.topic.meta, b.textContent);
    b.className = 'chip chip-skill ' + lvClass(s ? levelOf(s.node) : 0);
  }
  refreshSkillmaps(thread);   // (a viz skillmap in a lesson shows the levels as they are now, #282)
}

// "Welcome back": after a gap, the learner decides whether they want a recap (the tutor doesn't post
// one unasked). Hidden after a short gap, once used or dismissed, or while a reply is pending.
export function welcomeBack() {
  if (phoneLine()) return phoneBar();   // (a recap is the desk lesson's; the phone has its own line)
  const J = app.topic.journal;
  // (bookkeeping is no session: the desk's own "back at the computer" note came with their first key, #220)
  const last = [...J].reverse().find(e => e.kind !== 'session' && e.kind !== 'tag' && !e.imported) || [...J].reverse().find(e => e.kind !== 'session');
  if (!last) return null;
  const gap = Date.now() - Date.parse(last.ts);
  const key = 'welcomeBack:' + app.topic.slug;
  if (gap < 8 * 3600e3 || store.get(key, '') === last.id) return null;
  const days = Math.round(gap / 86400e3);
  const ago = gap < 36 * 3600e3 ? `${Math.round(gap / 3600e3)} hours` : `${days} days`;   // goes to the tutor: English
  const was = gap < 36 * 3600e3 ? tn(Math.round(gap / 3600e3), 'Your last session here was {n} hours ago', 'Your last session here was {n} hours ago')
    : tn(days, 'Your last session here was {n} days ago', 'Your last session here was {n} days ago');
  const focus = app.topic.meta.focus && skillById(app.topic.meta, app.topic.meta.focus);
  const week = gap >= 7 * 86400e3;
  const dismiss = () => { store.set(key, last.id); drawComposer(); };
  const ask = text => { store.set(key, last.id); quickAction(text); };
  return h('div', { class: 'welcome-back' },
    icon('learn'),
    h('div', { class: 'wb-text' }, h('b', { text: t('Welcome back. ') }), `${was}${focus ? t('; you were on {id} {name}', { id: focus.id, name: focus.name }) : ''}.`),
    h('button', { class: 'btn btn-small btn-primary asks-tutor', title: t('The tutor recaps where you were, linking the earlier explanations, then asks one review question') + ' · ' + t('Sends a message to the tutor'),
      onclick: () => ask(`welcome back (${ago} away): recap where we were, linking the earlier messages, then one spaced-review question${week ? '; check that the building blocks of the current focus still hold' : ''}`) }, icon('notes'), week ? t('Recap + check the basics') : t('Recap + review question'), tutorMark()),
    h('button', { class: 'btn btn-small', title: t('No recap: carry on where you left off'), onclick: dismiss }, t('Just continue')));
}
// The phone, with nothing waiting in its line: ask the tutor for reviews or for something to read.
// The tutor is told they are on the phone (via, app.js send) and prepares a batch, which the
// learner said they can wait for. Sent in b when it is open, never as a reply to a's question.
// When it shows (the learner, hb 12-08.152 and #225: it came "only after I've sent something",
// and then popped up "even though we were already doing questions"):
//  - a visit just begun (nothing sent from the phone in the last hour): always, so the choice is
//    there as the phone opens. Above what b already has on screen (its own lesson question, or a
//    review queued for the desk) as a compact row: they may want something else on the phone;
//  - while they work on the phone: only when b has nothing for them and the tutor is not
//    preparing anything (a batch that ran dry for a moment between two reviews is not the end of
//    it: the dots say the tutor is at work), or above b's own lesson question, as before;
//  - never while what they asked for is being prepared, nor after a pick the app graded from the
//    key while the tutor is still reading it (no reply follows such a pick: the tutor is told none
//    is needed, so the bar must not wait for one).
// With one thread open its open question is the desk lesson's (the box can still answer it).
export const PHONE_ASKS = {
  reviews: 'phone: review questions, a few prepared ahead, one at a time (I am on the phone and can wait; the lesson at the desk stays where it is)',
  reading: 'phone: something to read, short, off the main line, nothing later lessons depend on (I am on the phone and can wait)',
};
// working on the phone now: their last send came from it, within the hour (as app/server.js tells the tutor)
function phoneVisit(J) {
  for (let i = J.length - 1; i >= 0; i--) {
    const e = J[i];
    if (isSend(e)) return e.via === 'phone' && Date.now() - Date.parse(e.ts) < 3600e3;
  }
  return false;
}
// the tutor is at work on this topic: a message of theirs taken or in its queue
function tutorBusy() {
  const s = app.status || {};
  return !s.offline && (['thinking', 'starting', 'handoff'].includes(s.phase) || (s.inbox || []).some(id => id.startsWith(app.topic.slug + '/')));
}
function phoneBar() {
  const J = app.topic.journal, open = !!app.d.tracks?.open, working = phoneVisit(J);
  let compact = false;
  if (open) {
    // waiting on the tutor in b, unless what waits is a pick the app graded from the question's
    // key, which no reply follows (then only while the tutor is still at it, below)
    const w = awaitingReply(J, 'b');
    if (w && !(app.d.grades.get(w.id)?.by === 'key' && app.d.byId.get(w.replyTo)?.queue)) return null;
    const lesson = app.d.pendingBy.b, review = app.d.queueBy.b?.[0];
    if (review) { if (working) return null; compact = true; }   // (reviews flowing on the phone: nothing to ask for)
    else if (lesson) compact = true;
    else if (working && tutorBusy()) return null;
  } else if (awaitingReply(J)?.text?.startsWith('phone:') || (working && tutorBusy())) return null;
  // (one thread, answered from the phone within the hour: they are doing the lesson's questions here,
  // and "your lesson's question waits for the desk" over the question they just took up read as a
  // popup in the middle of their questions, #225; the offer stays, in one row)
  else if (working && (app.d.pending || app.d.queue.length)) compact = true;
  const ask = async (text, ev) => {
    // (once: a double tap sent two asks; the bar goes when the ask is in)
    if (phoneAsking) return;
    phoneAsking = true;
    for (const b of ev?.currentTarget?.closest('.phone-bar')?.querySelectorAll('button') || []) b.disabled = true;
    expectReply(open ? 'b' : null);
    try { await send('action', text, open ? { track: 'b' } : {}); setSendError(); }
    catch (e) { expectNone(); setSendError(t('Not sent (“{text}”): {error}', { text: ts(text).slice(0, 60), error: ts(e.message) })); }
    finally { phoneAsking = false; }
    drawComposer(true);
  };
  const buttons = [
    h('button', { class: 'btn btn-small asks-tutor' + (compact ? '' : ' btn-primary'), id: 'phoneReviews', title: t('A few review questions, prepared ahead, shown one at a time') + ' · ' + t('Sends a message to the tutor'), onclick: ev => ask(PHONE_ASKS.reviews, ev) }, icon('quiz'), compact ? t('Reviews') : t('Review questions'), tutorMark()),
    h('button', { class: 'btn btn-small asks-tutor', id: 'phoneReading', title: t('Something short to read, off the main line of the lesson') + ' · ' + t('Sends a message to the tutor'), onclick: ev => ask(PHONE_ASKS.reading, ev) }, icon('page'), compact ? t('Reading') : t('Something to read'), tutorMark())];
  if (compact) return h('div', { class: 'welcome-back phone-bar compact', id: 'phoneBar' },
    h('div', { class: 'wb-text', text: t('Or instead, on the phone:') }), ...buttons);
  return h('div', { class: 'welcome-back phone-bar', id: 'phoneBar' },
    icon('quiz'),
    h('div', { class: 'wb-text' }, h('b', { text: t('On the phone. ') }), !open ? t('Your lesson’s question waits for the desk.') : working ? t('Nothing more is waiting here.') : t('Nothing is waiting here yet.'), t(' The tutor can prepare a few things to do here; it takes a minute.')),
    ...buttons);
}
// The bar follows the tutor's state too (tutorBusy), which changes without an entry: the one due
// goes in place of the one shown, the box and what is typed in it untouched.
function refreshPhoneBar() {
  if (!composer || !phoneLine() || !app.topic) return;
  const was = composer.querySelector('#phoneBar'), now = phoneBar();
  const sig = n => (n ? n.className + '|' + n.textContent : '');
  if (sig(was) === sig(now)) return;
  if (was && now) was.replaceWith(now);
  else if (was) was.remove();
  else composer.querySelector(':scope > .composer-inner, .composer-corner')?.prepend(now);
}
let phoneAsking = false;

// ---------------------------------------------------------------- buttons that ask the tutor
// A control that sends something to the tutor says so before it is pressed: the spark (icons.js
// tutorMark) after its words. The learner pressed "Recap this chapter" in the Notebook while only
// looking around, and a request went out: "there needs to be UX convention for when button
// triggers LLM query vs just taking me somewhere" (#246; docs/design.md, "A button that asks the
// tutor says so"). Where a press is mostly a look around (the Notebook, the map, the side panel,
// the sidebar), it asks once more in a small popover that says what goes to the tutor; confirm:
// false where the press already is a decision (a popover about it, the bar over the box).
// Buttons that only put words in the box (Explain this, Ask about this) send nothing: no mark.
// (before: what to do just before it is sent, as closing the popover it is in)
export function tutorButton({ class: cls = 'btn btn-small', icon: ic = null, label, title = '', text, confirm = true, id = null, before = null }) {
  const b = h('button', { type: 'button', class: cls + ' writes asks-tutor', ...(id ? { id } : {}), title: (title ? title + ' · ' : '') + t('Sends a message to the tutor'),
    onclick: () => { if (confirm) askConfirm(b, text, label, title); else { before?.(); quickAction(text); } } },
    ic ? icon(ic) : null, label, tutorMark());
  return b;
}
let askPop = null;
function closeAskPop() {
  if (!askPop) return;
  askPop.remove(); askPop = null;
  document.removeEventListener('mousedown', outsideAskPop, true);
}
const outsideAskPop = ev => { if (askPop && !askPop.contains(ev.target) && !askPop._from.contains(ev.target)) closeAskPop(); };
// (Esc closes this popover and nothing else: not the side panel under it, not the input)
window.addEventListener('keydown', e => { if (e.key === 'Escape' && askPop) { e.stopImmediatePropagation(); e.preventDefault(); closeAskPop(); } }, true);
// (and with a Back: on a phone the panel it was opened from is an overlay a Back closes without
// changing the hash, and the confirm stayed over the conversation, its "Ask the tutor" still live)
window.addEventListener('hashchange', () => closeAskPop());
window.addEventListener('popstate', () => closeAskPop());
function askConfirm(from, text, label, what) {
  if (RO) return;
  if (askPop?._from === from) { closeAskPop(); return; }
  closeAskPop();
  const go = h('button', { type: 'button', class: 'btn btn-small btn-ask', id: 'askGo', onclick: () => { closeAskPop(); quickAction(text); } }, tutorMark(), t('Ask the tutor'));
  askPop = h('div', { class: 'popover ask-pop', role: 'dialog', 'aria-label': t('Ask the tutor?') },
    h('div', { class: 'pop-b' },
      h('p', { class: 'pop-desc' }, h('b', { text: label }), what ? h('br') : null, what || null),
      h('p', { class: 'pop-hint', text: app.view === 'learn' ? t('This sends a message to the tutor; it answers in the conversation.') : t('This sends a message to the tutor; it answers in the conversation, which opens.') })),
    h('div', { class: 'pop-f' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn btn-small', id: 'askCancel', onclick: closeAskPop }, t('Cancel')), go));
  askPop._from = from;
  document.body.append(askPop);
  const r = from.getBoundingClientRect(), w = Math.min(320, innerWidth - 16);
  askPop.style.width = w + 'px';
  askPop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  if (r.top > innerHeight / 2) askPop.style.bottom = innerHeight - r.top + 6 + 'px'; else askPop.style.top = r.bottom + 6 + 'px';
  document.addEventListener('mousedown', outsideAskPop, true);
  go.focus();
}
