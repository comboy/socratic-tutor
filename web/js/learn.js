// Learn view: the conversation thread + the input box (answer / ask), which can hide in a corner.
// With two threads open (an experiment against reply latency, journal.js), two tabs in the input's
// header switch between them and sending in one takes the learner to the other when its reply is waiting.
import { MOD, isSendKey, h, $, $$, store, onPhone, phoneLayout, skillById, levelOf, lvClass, fmtDate, fmtTime, shortId } from './util.js';
import { renderInto, rich, linkTerms } from './rich.js';
import { plain, md } from './md.js';
import { icon, tutorMark } from './icons.js';
import { app, send, revealHeld, go, goBack } from './app.js';
import { navLink } from './util.js';   // (what leads to a place: a real link, #202/#206)
import { hrefTo } from './app.js';
import { openDock, togglePin, isPinned, renderDock, showBlock } from './panels.js';
import { trackOf, awaitingReply, questionText, passedOver, PASSED_OVER, splitToTutor, noteOnly, shownOrder, isReveal, isSend, PHONE_HERE } from './journal.js';
import { handoff } from './tutor.js';
import { attachComplete, findTerm } from './complete.js';
import { markParts, partsIn, answerParts, showParts } from './parts.js';
import { choiceOf, choiceText } from './choice.js';
import { withoutForm } from './forms.js';
import { answerForm, wireForms, loadForms, formDrafts, dropForm, reloadForms, formedAnswer, echoForm, formReady, keepFormFocus } from './answer.js';   // the other ways to answer
import './answer-math.js';
import './answer-point.js';
import { attachBox, clearAttached, moveAttached, filesNode, onAttached } from './attach.js';
import { RO } from './readonly.js';
import { onDrafts, sending as draftSending, sendingDone, isMine, keptRows, noteRow, small, putDraft, joined } from './drafts.js';
import { refreshSkillmaps } from '../viz/skillmap.js';
import { t, tn, ts, SEND_KEY } from './i18n.js';

const PAGE = 60;
let thread, composer, trackBar, noteEl, shownFrom = 0, quote = null, sizes = null, drawnLegend = '';
// The thread draws a stretch of the conversation: from shownFrom to the end, or, after a jump to
// an old message (a search hit, a link, a place to come back to), a window around it that ends at
// shownTo (an index past the last one drawn; null: the window reaches the end). A jump used to
// draw every message since in one go: 1000 entries and 90 drawings after eleven days of one topic,
// and the page stalled (feedback #137). The window fills in as the learner scrolls, both ways.
let shownTo = null;

// ---------------------------------------------------------------- two threads
// null when only one thread is open; else 'a' or 'b', the one on screen (remembered per topic)
// The thread on screen is this page's own: read from the store once, then changed only by
// setTrack. (Read from localStorage every time, a switch in another tab of the app changed what
// this one filtered by, under the reader.)
const trackNow = new Map();   // topic slug -> 'a' | 'b'
// Shown as one conversation (the default since 2026-12-04, decision 6; Settings has the tabs):
// both threads in one column in time order, each message marked A or B. The learner's cost with
// tabs: switching to a thread showed "Right, …", and they hunted for their own answer, then for
// the question it answered, while the other thread was ready again (12-03); looking something up
// meant scrolling two histories. Then the thread "on screen" is the one the box writes in: the
// thread of the question it answers (curPending), else the one they picked (a tab, t), else the
// thread of the last lesson message.
// (read once and kept: visible() asks for every entry; Settings calls prefsChanged)
let prefs = null;
// (on a phone the threads are never one conversation: it shows thread b by itself, the phone's line)
const pref = () => (prefs ||= { merged: store.get('threadsView', 'one') !== 'tabs' && !onPhone(), one: store.get('oneBox', true) !== false });
export function prefsChanged() { prefs = null; }
export const mergedView = () => pref().merged;
const merged = () => !!app.d?.tracks?.open && mergedView();
function curTrack() {
  if (!app.d?.tracks?.open) return null;
  const slug = app.topic.slug;
  if (merged()) {
    const q = curPending(); if (q) return trackOf(q);
    const pin = pinOf(null); if (pin?.track && (pin.id === '' || draftAway(null))) return pin.track;
    const l = lastLesson(null); return l ? trackOf(l) : 'a';
  }
  if (!trackNow.has(slug)) trackNow.set(slug, store.get(trackKey(slug), phoneLine() ? 'b' : 'a') === 'b' ? 'b' : 'a');
  return trackNow.get(slug);
}
export function setTrack(t) { trackNow.set(app.topic.slug, t); store.set(trackKey(app.topic.slug), t); }
// The phone's own line (the learner, #185: the phone "not a replacement for the main one … mostly
// reviews", "somewhat orthogonal to the desktop session", and "I can wait if [the tutor] needs to
// prepare something"). On a phone the conversation is thread b by itself, where the review queue
// lives (one prepared question at a time), and sending there never takes them to thread a: the
// desk lesson keeps its place and its open question for the desk. With nothing waiting in b, the
// phone offers to ask for reviews or for something to read (phoneBar). A tab still opens a.
// (Its own key: the thread the desk shows stays the desk's.)
const phoneLine = () => onPhone();
const trackKey = slug => (phoneLine() ? 'phoneTrack:' : 'track:') + slug;
const otherTrack = t => (t === 'b' ? 'a' : 'b');
// "Ask about this" goes to the thread of the message it quotes, not to the one the box happens to
// be on: after a send the box moves to the other thread's question, so a question about a passage
// went there, and its follow-ups pulled that subject into the wrong thread for several turns (seen
// on two evenings, 2026-12-23 and 12-24). The box says where it goes (the chip over the text, the
// marked tab), and the learner can still send it to the other thread: the chip's button, or
// picking that thread after quoting (quote.track).
// -> 'a' | 'b', or null with one thread open
function quoteTrack() {
  if (!quote || !app.d?.tracks?.open) return null;
  if (quote.track) return quote.track;
  const e = app.d.byId.get(quote.id);
  // (nothing to follow: a message not in the lesson, or one of a second thread closed since, whose
  // place an unrelated one may have taken)
  if (!e || e._meta || e.kind === 'meta' || (e.track === 'b' && e.ts < app.d.tracks.since)) return curTrack();
  return trackOf(e);
}
// the thread the next send goes to
const boxTrack = () => quoteTrack() || curTrack();
function setQuote(id, text) {
  quote = { slug: app.topic.slug, id, text };
  keepQuote();
  drawTrackBar();
  prefillAsk(store.get(draftKey('ask'), ''));
}
// (the passage stays with the question half-written about it, over a reload and on another machine)
const quoteKey = () => 'quoted:' + draftKey('ask');
function keepQuote() { store.set(quoteKey(), { id: quote.id, text: quote.text, ...(quote.track ? { track: quote.track } : {}) }); }
function dropQuote() { store.del(quoteKey()); quote = null; drawTrackBar(); drawComposer(); }
// (one conversation: the thread the t key switches from is the one the box says it writes in)
export const shownTrack = () => (merged() ? boxTrack() : curTrack());
// The conversation in the order it is shown. A review question prepared ahead (`post --queue`)
// is held back until its thread has nothing else open, and a reply that came while the learner had
// a question open is held until their next send; each then stands right after the entry that
// released it (usually the learner's send), not where the tutor posted it; what was never
// released is not in the conversation at all (journal.js queueState, shownOrder).
function ordered() {
  const d = app.d;
  return d._ordered || (d._ordered = shownOrder(app.topic.journal, d.qs).slice());
}
const moved = e => app.d.qs.after.has(e.id);
// The questions open on screen in a thread: its pending question and the review question revealed
// from the queue, if one is. Normally that is one question. Two when the tutor asks an ordinary
// question while a revealed review question is still open; then the learner can choose (the strip
// above the box, "Answer this" on the message), so neither is lost.
function openQs(t = curTrack()) { return t ? [app.d.pendingBy[t], ...app.d.queueBy[t]].filter(Boolean) : [app.d.pending].filter(Boolean); }
// the questions the box can answer: one conversation, both threads'; else the thread's on screen
const boxQs = () => (merged() ? [...openQs('a'), ...openQs('b')] : openQs());
// Which question the box answers is pinned while the learner writes: { id, auto }. Set by their
// own pick, or by the first character typed (auto: it goes when the text does), with id '' when
// they began with no question open. Whatever arrives meanwhile, the half-written answer goes to
// the question it was begun for (docs/design.md, "While the learner is typing").
// (one thread: the main thread's, as its draft is; one conversation: one for both, as its draft is)
const pickKey = t => `qpick:${app.topic.slug}:${merged() ? 'm' : t || 'a'}`;
// Once something is written, the question it is for is kept with the words (`draftto:`, which goes
// with them to the learner's other machines, drafts.js), and that alone is the pin: read every time,
// so it holds whatever comes first, the draft or its question. The stored pick is for an empty box.
const filled = key => !!store.get(key, '').trim() || store.get('att:' + key, []).length > 0;
const draftTo = t => { const key = draftKey('answer', t); return filled(key) ? store.get('draftto:' + key, null) : null; };
function setPin(t, pin) {
  store.set(pickKey(t), pin);
  const key = draftKey('answer', t), q = pin?.id && app.d.byId.get(pin.id);
  if (pin && filled(key)) store.set('draftto:' + key, { id: pin.id, track: q ? trackOf(q) : pin.track || t || 'a' });
}
const pinOf = t => {
  const s = store.get(pickKey(t), null), p = typeof s === 'string' ? (s ? { id: s } : null) : s, to = draftTo(t);
  return to ? { id: to.id, auto: p?.id === to.id && p.auto === false ? false : true, ...(to.track ? { track: to.track } : {}) } : p;
};
// What is written is for a question (or a thread) this box doesn't show: one the page doesn't have
// yet or holds back, or, in tabs and on a phone, the other thread's. The box then shows none, says
// so (draftRows), and what is sent goes where it was meant (sendIt). -> { id, track } or null
function draftAway(t = merged() ? null : curTrack()) {
  const to = draftTo(t), q = to?.id && app.d.byId.get(to.id);
  if (!to) return null;
  if (to.id && (!q || q._held)) return to;
  if (!t || merged() || to.track !== otherTrack(t)) return null;
  return !to.id || openQs(to.track).some(x => x.id === to.id) ? to : null;
}
const curPending = () => pendingChoice().q;
// -> { q: the question the box answers or null, pinned: whether a pin decided it }
function pendingChoice() {
  const m = merged(), t = m ? null : curTrack(), qs = m ? boxQs() : openQs(t);
  const pin = pinOf(t), draft = () => filled(draftKey('answer', t));
  // begun for a question the tutor has withdrawn since: the draft stays with it, marked withdrawn
  // (drawComposer), and goes to it if sent. A half-written answer never moves to another question
  // by itself; the learner can send it there with one click.
  if (pin?.id && app.d.withdrawn?.has(pin.id) && draft()) {
    const q = app.d.byId.get(pin.id);
    if (q && (!t || trackOf(q) === t)) return { q, pinned: true };
  }
  if (draftAway(t)) return { q: null, pinned: true };
  if (!app.d.tracks?.open) return { q: qs[0] || null, pinned: false };
  if (pin) {
    const q = qs.find(q => q.id === pin.id);
    if (q) return { q, pinned: true };
    // begun as a plain reply: a review question revealed since doesn't take it (it is answered
    // only by a message that names it). The thread's own question does: a message without a
    // question closes it in the journal anyway, so the box says what will happen. (One
    // conversation: the thread is in the pin; picked there by the learner, it holds without text.)
    if (pin.id === '' && (draft() || (m && pin.auto === false))) {
      const tt = m ? pin.track || 'a' : t;
      // Nothing written yet in the thread they are on (a tab, t, or "Stay here" after a send): the
      // box takes the thread's open question, a review question from the queue too, as it would
      // with no pin. It took only the thread's own question, so the review question the send itself
      // revealed was on screen and the box answered nothing: the answer typed under it went with no
      // question, the question stayed open and the queue stopped (twice on 2026-12-04, #166).
      // (drawComposer pins the question so taken, as any it shows)
      if (m && pin.auto === false && !draft()) { const oq = openQs(tt); if (oq.length) return { q: curOpen(oq), pinned: false }; }
      return { q: app.d.pendingBy[tt] || null, pinned: true };
    }
  }
  if (m) return { q: firstChoice(qs), pinned: false };
  // nothing pinned: the question shown last, which is the one at the end of the conversation the
  // learner is looking at when they come to this thread (they asked for it, 2026-11-27; it used
  // to be the first, so the box showed another question than the message right above it)
  const O = qs.length > 1 ? ordered() : null;
  return { q: qs.length > 1 ? qs.reduce((a, b) => (O.indexOf(b) > O.indexOf(a) ? b : a)) : qs[0] || null, pinned: false };
}
// One conversation, nothing pinned: the question of a thread whose reply the tutor isn't writing
// (right after a send, the other thread's: the latency the second thread is for), the one shown
// last among those. drawComposer pins it then ({ auto: 'view' }), so a question arriving later
// never takes the box from the one it shows: only the learner's send or pick moves it.
function firstChoice(qs) {
  if (qs.length < 2) return qs[0] || null;
  const free = qs.filter(q => !awaitingReply(app.topic.journal, trackOf(q)));
  return curOpen(free.length ? free : qs);
}
// of the open questions, the one shown last (curPending without a pin)
const curOpen = qs => (qs.length > 1 ? qs.reduce((a, b) => (ordered().indexOf(b) > ordered().indexOf(a) ? b : a)) : qs[0]);
function pickQuestion(id, focus = true) {
  const t = curTrack();
  setPin(t, { id, auto: false });
  markPending();
  if (focus) openComposer('answer'); else drawComposer(true);
}
function markPending() {
  const pend = curPending();
  $$('.pending-q', thread).forEach(n => { if (n.dataset.id !== pend?.id) n.classList.remove('pending-q'); });
  if (pend) thread.querySelector(`[id="m-${CSS.escape(pend.id)}"]`)?.classList.add('pending-q');
  for (const b of $$('.answer-this', thread)) b.hidden = !offersAnswerThis(b.dataset.q);
  wireChoices(thread);
}

// ---------------------------------------------------------------- choice questions
// A question whose options are a list (choice.js; md.js draws them as cards) is answered by a pick.
// A tap picks (pick-several: ticks), and Send sends: never a send on a touch of a card. A tap that
// lands while scrolling on a phone would otherwise be a graded answer, and with the tutor's key the
// grade is written the moment it arrives. A second tap on the picked card used to send it, and on
// the phone a slip of the thumb sent a wrong answer that way (#215, human-body 12-08.148; the
// learner: "only separate button instead of double tap"): the confirm is the Send button, under
// the list and in the box, two steps as the learner chose (decision 8, 2026-12-07).
// Beside Send: "Not sure" (sent with the pick, the tutor sees it: #217) and "I don't know", which
// is a skip, not a wrong answer (#224; the app's own, unless the tutor wrote such an option).
// What is written in the answer box goes with the pick as the why. The pick goes as an ordinary
// answer, "b) the option's words", with `choice` beside it, so the tutor, threads, held replies and
// the review queue read it as any answer; with the tutor's key (`post --key`) the server grades it
// at once (app/store.js choiceGrade) and the cards say right and wrong.
// Words typed in the box on an open choice question ask first whether they are the answer
// (sendIt, choiceAsking): a remark about the question before went in as the answer to the next one
// twice in an evening, and a pick sent with "clarify please…" was graded before the clarification
// came (#222, #223). A choice never traps: an answer in words is one tap more.
const picks = new Map();   // question id -> the letters picked, not sent yet
const idks = new Set();    // questions whose "I don't know" is picked, not sent yet
const unsures = new Set(); // questions whose pick is marked "not sure"
// A pick not sent yet outlives the page (#237): after "Ask first" it waits while the tutor answers
// the words, minutes at times, and a reload (new UI code reloads an idle page) or a phone dropping
// the tab lost it. Kept per topic in localStorage, as the drafts are (and on the server with them: drafts.js), saved on every change
// (choicesChanged), and dropped once its question is no longer open: answered, withdrawn, or
// replaced by the tutor's next question (prunePicks, on every new entry).
let picksOf = null;   // the topic the three above hold
const picksKey = slug => `picks:${slug}`;
function loadPicks() {
  loadForms(app.topic?.slug);
  if (picksOf === app.topic?.slug) return;
  picksOf = app.topic?.slug || null;
  picks.clear(); idks.clear(); unsures.clear();
  if (!picksOf) return;
  for (const [qid, v] of Object.entries(store.get(picksKey(picksOf), {}) || {})) {
    if (Array.isArray(v?.c) && v.c.length) picks.set(qid, v.c.map(String));
    if (v?.idk) idks.add(qid);
    if (v?.unsure) unsures.add(qid);
  }
  prunePicks();
}
function savePicks() {
  if (!picksOf || picksOf !== app.topic?.slug) return;
  const o = {};
  for (const qid of new Set([...picks.keys(), ...idks, ...unsures])) o[qid] = { ...(picks.get(qid)?.length ? { c: picks.get(qid) } : {}), ...(idks.has(qid) ? { idk: true } : {}), ...(unsures.has(qid) ? { unsure: true } : {}) };
  if (Object.keys(o).length) store.set(picksKey(picksOf), o); else store.del(picksKey(picksOf));
}
// a question still open somewhere (either thread, the review queue), not answered by a pick. One this
// page doesn't have yet, or holds back (another machine shows it already), isn't closed: a pick made there must not be dropped from here
const stillOpen = qid => { const d = app.d, q = d.byId.get(qid); return !q || q._held || !d.withdrawn?.has(qid) && !choiceAnswer(qid) && (d.pending?.id === qid || [d.pendingBy?.a, d.pendingBy?.b].some(q => q?.id === qid) || (d.queue || []).some(q => q.id === qid)); };
function prunePicks() {
  for (const qid of formDrafts()) if (!stillOpen(qid)) dropForm(qid);
  const gone = [...new Set([...picks.keys(), ...idks, ...unsures])].filter(qid => !stillOpen(qid));
  for (const qid of gone) unpick(qid);
  if (gone.length) savePicks();
  return gone.length > 0;
}
// the learner's last answer by picking (or "I don't know"), per question (null: none)
function choiceAnswer(qid) {
  const d = app.d;
  if (!d._choiceAns) { d._choiceAns = new Map(); for (const e of app.topic.journal) if (e.role === 'user' && e.kind === 'answer' && e.replyTo && (Array.isArray(e.choice) || e.idk || e.form)) d._choiceAns.set(e.replyTo, e); }
  return d._choiceAns.get(qid) || null;
}
// the open question a pick goes to: one the box can answer now, not withdrawn, not answered by a pick
const pickable = qid => !RO && boxQs().some(q => q.id === qid) && !app.d.withdrawn?.has(qid) && !choiceAnswer(qid);
// (a question whose answer is made in its message, picked or in another form: the box says it in one line)
const madeAbove = q => !!choiceOf(q.text) || !!answerForm(q);
const FORM_ON = { live: qid => pickable(qid), sent: qid => { const a = choiceAnswer(qid); return a?.form ? a : null; }, question: qid => app.d.byId.get(qid),
  // (the box goes to another question only by the learner's own act: a form that finished loading took it
  // there after a reload, with the words written for the question it was on)
  changed(qid, { later = false } = {}) { if (!pickable(qid)) return; if (curPending()?.id !== qid) pickQuestion(qid, false); else if (!later) drawComposer(true); },
  // (taken back: it never brings the box here, and a box it had brought goes back to the question its words were written for)
  cleared(qid) {
    if (curPending()?.id !== qid) return;
    const wrote = store.get(wordsKey(), null), words = composer?.querySelector('textarea#answerBox')?.value.trim();
    if (words && wrote && wrote !== qid && pickable(wrote)) pickQuestion(wrote, false); else drawComposer(true);
  },
  redraw(qid) { if (curPending()?.id === qid) drawComposer(true); }, send: qid => sendChoice(qid) };
const unpick = qid => { dropForm(qid); picks.delete(qid); idks.delete(qid); unsures.delete(qid); };
// (a phone: a press on Send and its neighbours leaves the focus in the answer box, as the box's
// Send does, so the keyboard doesn't drop and move the button away between the press and the click)
const keepKeys = { onmousedown: ev => { if (phoneLayout()) ev.preventDefault(); }, onpointerdown: ev => { if (phoneLayout()) ev.preventDefault(); } };
// Draw the state of every option list under root: live (the open question, in the conversation or
// above the box), answered (the picks, and right/wrong when the app graded them), or inert.
// (boxQ: root is the question above the answer box, for that question)
function wireChoices(root, boxQ = null) {
  loadPicks();
  if (!boxQ) wireForms(root, FORM_ON);
  for (const el of root ? root.querySelectorAll('.choices') : []) {
    const art = el.closest('article.msg'), boxq = boxQ || el.closest('.box-q')?.dataset.q || null;
    const qid = boxq || art?.dataset.id;
    const q = qid && app.d.byId.get(qid);
    if (!q) continue;
    const a = choiceAnswer(qid), g = a && app.d.grades.get(a.id), key = Array.isArray(g?.right) ? g.right : null;
    const own = choiceOf(q.text)?.idk || null;   // (an option of the question's own that says "I don't know")
    // (the side panel's copy is never live: only the conversation's, with its id, and the box's)
    const live = !a && (!!boxq || !!art?.id) && pickable(qid);
    const mine = picks.get(qid) || [], idk = live && idks.has(qid);
    el.classList.toggle('live', live);
    el.classList.toggle('answered', !!a);
    el.dataset.q = qid;
    for (const b of el.querySelectorAll('.choice')) {
      const c = b.dataset.c, picked = !!a && (a.choice || []).includes(c), dunno = c === own;
      b.disabled = !live;
      b.classList.toggle('idk', dunno);
      b.classList.toggle('on', live && mine.includes(c));
      b.setAttribute('aria-pressed', String(live ? mine.includes(c) : picked));
      b.classList.toggle('picked', picked);
      b.classList.toggle('right', !!key && key.includes(c));
      b.classList.toggle('wrong', !!key && picked && !dunno && !key.includes(c));
      b.querySelector('.choice-mark')?.remove();
      const mark = picked ? (key && !dunno ? (key.includes(c) ? t('✓ your pick') : t('✗ your pick')) : t('your pick')) : key?.includes(c) ? t('✓ right') : '';
      if (mark) b.append(h('span', { class: 'choice-mark', text: mark }));
    }
    el.querySelector(':scope > .choice-go')?.remove();
    el.querySelector(':scope > .choice-said')?.remove();
    // answered "I don't know" with the app's own button: said under the list, where a pick would show
    if (a?.idk) el.append(h('div', { class: 'choice-said', text: t('You said: I don’t know') }));
    if (!live) continue;
    // under the list: Send (in the conversation; above the box, the box's own Send does it), "Not
    // sure" for a pick, and "I don't know" (unless an option says it)
    const multi = el.classList.contains('multi'), letters = mine.length > 0 && !idk;
    const toggle = (cls, on, label, title) => h('button', { type: 'button', class: `btn btn-small ${cls}` + (on ? ' on' : ''), 'aria-pressed': String(on), title, ...keepKeys }, label);
    el.append(h('div', { class: 'choice-go' },
      boxq ? null : h('button', { type: 'button', class: 'btn btn-primary choice-send', disabled: !letters && !idk, title: t('Send your pick as your answer, with what is in the answer box as your why'), ...keepKeys },
        idk ? t('Send: I don’t know') : letters ? t('Send {pick}', { pick: mine.join(', ') }) : t('Send')),
      h('span', { class: 'choice-more' },
        toggle('choice-unsure', unsures.has(qid), t('Not sure'), t('Send the pick marked “not sure”: the tutor sees it')),
        own ? null : toggle('choice-idk', idk, t('I don’t know'), t('Say you don’t know: recorded as a skip, not a wrong answer, and the right option is shown'))),
      boxq ? null : h('span', { class: 'choice-hint', text: multi ? t('Pick all that apply, then Send.') : (matchMedia('(pointer: coarse)').matches ? t('Tap one, then Send.') : t('Pick one, then Send.')) })));
  }
}
function choicesChanged() {
  savePicks();
  wireChoices(thread);
  drawComposer(true);   // (the box's copy of the list, its Send label, its hint and the pick line say the pick)
}
// (a phone, the answer box focused: a press on an option leaves the focus there too, keepKeys. The
// focus leaving brought the views' row back above the conversation, which moved the card down under
// the finger between the press and the click, and the click went to no option at all)
for (const type of ['mousedown', 'pointerdown']) document.addEventListener(type, ev => { if (phoneLayout() && ev.target.closest?.('.choices.live .choice')) ev.preventDefault(); });
// a tap on an option, on Send, "Not sure" or "I don't know", wherever the list is drawn
document.addEventListener('click', ev => {
  const b = ev.target.closest?.('.choices.live .choice, .choices.live .choice-send, .choices.live .choice-unsure, .choices.live .choice-idk');
  if (!b || b.disabled) return;
  const el = b.closest('.choices'), qid = el.dataset.q;
  if (!qid || !pickable(qid)) return;
  ev.preventDefault();
  loadPicks();
  if (b.classList.contains('choice-send')) { sendChoice(qid); return; }
  if (b.classList.contains('choice-unsure')) {
    // (marked before a pick, it waits for one)
    if (unsures.has(qid)) unsures.delete(qid); else { unsures.add(qid); idks.delete(qid); }
  } else if (b.classList.contains('choice-idk')) {
    if (idks.has(qid)) idks.delete(qid); else { idks.add(qid); picks.delete(qid); unsures.delete(qid); }
  } else {
    // a pick; a second tap on the picked card leaves it picked (it used to send: #215)
    const c = b.dataset.c, mine = picks.get(qid) || [];
    idks.delete(qid);
    picks.set(qid, el.classList.contains('multi') ? (mine.includes(c) ? mine.filter(x => x !== c) : [...mine, c].sort()) : [c]);
    if (!picks.get(qid).length) picks.delete(qid);
  }
  // the box answers the question picked in (the learner's own act, as "Answer this")
  if (curPending()?.id !== qid && boxQs().some(q => q.id === qid)) pickQuestion(qid, false);
  choicesChanged();
});
// The pick as an answer: { text, extra, label } for the question, or null when nothing is picked.
// extra goes with the text to the server: { choice } (and unsure), or { idk }.
function pickedAnswer(qid) {
  loadPicks();
  const q = app.d.byId.get(qid);
  if (!q) return null;
  const made = formedAnswer(q);
  if (made) return made;
  if (idks.has(qid)) return { text: t('I don’t know'), extra: { idk: true }, label: t('I don’t know') };
  const mine = picks.get(qid), c = mine?.length ? choiceOf(q.text) : null;
  if (!c) return null;
  const unsure = unsures.has(qid);
  // (the doubt in the words too, so every reader of the text sees it: wait, show, the conversation)
  return { text: choiceText(c, mine) + (unsure ? '\n\n' + t('(not sure)') : ''), extra: { choice: mine.slice(), ...(unsure ? { unsure: true } : {}) }, label: mine.join(', ') };
}
// Send a pick: through the answer box when it shows this question (what is written there goes
// with it, as the why, and the files attached); else on its own (a hidden box's draft stays put)
async function sendChoice(qid) {
  const ta = composer?.querySelector('textarea#answerBox');
  if (ta?._c && curPending()?.id === qid) { await ta._c.send(); return; }
  await formReady(app.d.byId.get(qid));
  const p = pickedAnswer(qid);
  if (!p) return;
  if (await doSend('answer', p.text, { replyTo: qid, ...p.extra }, null, 'choice')) { unpick(qid); choicesChanged(); }
}
// "Answer this" on a message: its question is open and it isn't the one in the box
function offersAnswerThis(id) { return id !== curPending()?.id && boxQs().some(q => q.id === id); }
// the lesson exchange of a thread: the learner's messages and the tutor's replies, no app talk
const lessonEntry = e => !e._meta && !e.imported && (e.role === 'user' ? ['answer', 'ask', 'action', 'start'].includes(e.kind) : e.role === 'tutor' && e.kind === 'message');
function lastLesson(t) {
  const J = ordered();   // (as shown: a review question revealed after the learner's answer is the last word here)
  for (let i = J.length - 1; i >= 0; i--) if (lessonEntry(J[i]) && (!t || trackOf(J[i]) === t)) return J[i];
  return null;
}
// the tutor message the learner hasn't seen in a thread they're not looking at (stored per topic)
const seenKey = t => `seen:${app.topic.slug}:${t}`;
// (one conversation: a thread's last reply is seen once its top has been on screen) -> whether that changed
function markSeen() {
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
function trackState(tk) {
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
const tracksTip = () => (mergedView() ? TRACKS_TIP_ONE : TRACKS_TIP_TABS);
// "Stay here": the learner keeps both threads but isn't taken to the other one after sending (they
// want to stay on one subject, or are taking breaks anyway so the wait costs nothing). Per topic,
// on this device; the tabs, the t key and the "Thread B is ready" button still switch.
const stayKey = () => 'trackStay:' + app.topic.slug;
const staying = () => phoneLine() || !!store.get(stayKey(), false);
function toggleStay() { store.set(stayKey(), !staying()); barNote = ''; drawTrackBar(); }
let barNote = '';   // why the thread just changed, shown for a few seconds
// The two thread tabs live in the input's header (and next to the corner buttons when the input is
// hidden), not in a row of their own: on a laptop the height is what the conversation needs, and
// the learner asked for it back. What used to sit in that row (why there are two threads, Stay
// here, One thread, and "open it now" while there is one) is behind the info button next to the
// tabs, or behind the Two threads button under the input while only one thread is open.
function drawTrackBar() {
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
  trackBar.replaceChildren(
    h('div', { class: 'track-tabs' }, tab('a'), tab('b')),
    h('button', { class: 'icon-btn track-info' + (staying() ? ' staying' : ''), id: 'trackInfo', 'aria-label': t('About the two threads'),
      title: tracksTip() + (staying() ? t(' ("Stay here" is on: you stay in this thread after sending.)') : '') + t(' Click for the options.'), onclick: ev => toggleTracksPop(ev.currentTarget) }, icon('info')));
}
// the small panel behind the info button (two threads open) or the Two threads button (one thread)
let tpop = null;
function closeTracksPop() { tpop?.remove(); tpop = null; document.removeEventListener('mousedown', outsideTracksPop, true); }
function outsideTracksPop(e) { if (tpop && !tpop.contains(e.target) && !e.target.closest('#trackInfo, #twoThreadsBtn')) closeTracksPop(); }
function toggleTracksPop(anchor) {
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
  if (!thread?.isConnected) { closeTracksPop(); return; }
  const tr = app.d.tracks, off = tracksOff();
  const asked = !tr.open && awaitingReply(app.topic.journal)?.text?.startsWith('two threads: on');
  // (the tabs are redrawn every few seconds: the panel only when what it says changed, or a click
  // that straddles a redraw is lost and the keyboard focus with it)
  const sig = [tr.open, off, !!asked, staying()].join();
  if (tpop.dataset.sig === sig) return;
  tpop.dataset.sig = sig;
  tpop.replaceChildren(
    h('div', { class: 'pop-h' }, icon('threads'), h('b', { text: t('Two threads') }), h('span', { class: 'spacer' }), h('button', { class: 'icon-btn', title: t('Close'), onclick: closeTracksPop }, icon('close'))),
    h('div', { class: 'pop-b' },
      h('p', { class: 'pop-desc', text: tracksTip() }),
      tr.open && !RO ? h('div', { class: 'tracks-pop-row' },
        h('button', { class: 'btn btn-small track-stay' + (staying() ? ' on' : ''), id: 'trackStay', 'aria-pressed': String(staying()), onclick: toggleStay }, staying() ? icon('check') : null, t('Stay here')),
        h('span', { class: 'pop-hint', text: staying() ? t('On: you stay in this thread after sending. Switch with the tabs or t.') : t('Stay in the thread you are in after sending, instead of being taken to the other one.') })) : null,
      tr.open && !RO ? h('div', { class: 'tracks-pop-row' },
        tutorButton({ id: 'oneThreadBtn', label: t('One thread'), title: t('Ask the tutor to fold the second thread back into the main one'), text: TWO_OFF, confirm: false, before: closeTracksPop }),
        h('span', { class: 'pop-hint', text: t('Ask the tutor to fold the second thread back into the main one.') })) : null,
      !tr.open ? h('p', { class: 'pop-hint tracks-pop-state', text: asked ? t('The tutor is opening the second thread…') : off ? t('You asked for one thread. It stays that way until you open the second one.') : t('One thread for now; the tutor opens a second when there is material for it.') }) : null,
      !tr.open && !asked && !RO ? h('div', { class: 'tracks-pop-row' },
        tutorButton({ class: 'btn btn-small btn-primary', id: 'openThreadsBtn', label: t('Open it now'), title: t('Ask the tutor to open the second thread now'), text: TWO_ON, confirm: false, before: closeTracksPop }),
        off ? null : tutorButton({ id: 'keepOneBtn', label: t('Keep one thread'), title: t('Stay with one thread: the tutor does not open a second one on its own'), text: TWO_OFF, confirm: false, before: closeTracksPop })) : null));
}
let noteTimer = 0;
const NOTE_GAP = 44;   // the room the line takes above a message shown under it
function showBarNote(text) {
  clearTimeout(noteTimer);
  barNote = text;
  if (text) noteTimer = setTimeout(() => { barNote = ''; drawTrackBar(); }, 6000);
  drawTrackBar();
}
const entryNode = id => thread?.querySelector(`[id="m-${CSS.escape(id)}"]`);
function flash(n) { if (n) { n.classList.remove('flash'); void n.offsetWidth; n.classList.add('flash'); } }
// opts.toReply: show the reply waiting there (the first tutor message after the learner's last
// message in that thread), otherwise its open question, otherwise the end
// auto: the app moves the view after a send, not the learner's pick: a quote waiting in the box keeps its thread
export function switchTrack(tk, { toReply = false, note = '', auto = false } = {}) {
  if (!app.d.tracks.open || !thread) return;
  expecting = null;   // (the learner is shown what waits there; nothing moves it after)
  if (quote && !auto) {
    // a thread picked after quoting: the question goes there (quoteTrack). In tabs each thread has
    // its own draft, so what is written of the question comes along with its quote.
    const from = draftKey('ask', curTrack()), to = draftKey('ask', tk);
    if (from !== to && !store.get(to, '').trim()) { store.set(to, store.get(from, '')); store.set(from, ''); moveAttached(from, to); }
    store.del('quoted:' + from); quote.track = tk; store.set('quoted:' + to, { id: quote.id, text: quote.text, track: tk });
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
  composer = h('div', { class: 'composer', id: 'composer' });
  trackBar = h('div', { class: 'tracks-bar', id: 'tracksBar', hidden: '' });
  noteEl = h('div', { class: 'track-note', role: 'status', hidden: '' });
  closeTracksPop();
  prefsChanged();   // (and read again: another tab of the app may have changed them)
  if (quote && quote.slug !== app.topic.slug) quote = null;   // (another course's message)
  takeUpQuote();
  takeOverDrafts();
  if (store.get('composerH', 0) && !store.get('composerHidden', false)) requestAnimationFrame(() => setComposerH(store.get('composerH', 0)));
  center.replaceChildren(h('div', { class: 'learn' }, noteEl, cameFromBar(), h('div', { class: 'thread-scroll', id: 'threadScroll' }, thread), composer));
  anchor = null;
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
  for (const ev of ['wheel', 'touchstart', 'touchmove', 'pointerdown']) sc.addEventListener(ev, () => { expecting = null; handAt = Date.now(); }, { passive: true });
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
// Where the learner was reading in each topic's conversation, when they last left it for another
// view or topic (app.js route calls leave() first): { ...place(), last: the last entry of the
// conversation then }. In memory: a reload has its own way back (app.restore).
const places = new Map();
export function leave() {
  if (!thread?.isConnected || !app.topic) return;
  const p = place();
  if (p) places.set(app.topic.slug, { ...p, last: ordered().filter(visible).at(-1)?.id || null });
}
// Back at the place; what came meanwhile is findable: from its start if they had read to the
// end (it begins where they stopped), otherwise the "New message" pill leads to it.
function comeBack(p) {
  const J = ordered().filter(visible), k = p.last ? J.findIndex(e => e.id === p.last) : J.length - 1;
  const fresh = k >= 0 ? J.slice(k + 1).filter(e => e.kind !== 'session') : [];
  const reply = fresh.find(e => e.role === 'tutor' && e.kind === 'message') || fresh[0];
  if (!reply) return putBack(p);
  if (p.bottom) return scrollToStart(fresh[0].id, false);
  putBack(p);
  showNewPill(reply.id);
}
// Switched to one box (Settings): a side question half-written in the Ask box comes into it, as
// "?" lines after the answer, so nothing written is left where the learner can no longer see it.
const asAsks = a => a.trim().split('\n').map(l => (!l.trim() || /^[?>]/.test(l) ? l : '? ' + l)).join('\n');
function takeOverDrafts() {
  // One conversation has one draft (per mode) for both threads: what was half-written in the
  // second thread's box under the tabs comes into it, with the files attached there (#158).
  // (only what was written here: a text from another machine is not moved between boxes under whoever
  // is writing it there; it is offered over the box, otherBoxes)
  if (merged()) for (const m of ['answer', 'ask']) {
    if (!isMine(rawDraftKey(m, 'b'))) continue;
    moveAttached(rawDraftKey(m, 'b'), rawDraftKey(m, null));
    const b = store.get(rawDraftKey(m, 'b'), ''), a = store.get(rawDraftKey(m, null), '');
    if (b.trim()) { store.set(rawDraftKey(m, null), [a, b].filter(x => x.trim()).join('\n\n')); store.set(rawDraftKey(m, 'b'), ''); }
  }
  if (!oneBox() || quote) return;   // (with a quote, the ask draft is the question about it)
  for (const t of [null, 'b']) {
    const ak = rawDraftKey('ask', t), a = store.get(ak, '');
    if (!isMine(ak)) continue;
    moveAttached(ak, rawDraftKey('answer', t));
    if (!a.trim()) continue;
    const k = rawDraftKey('answer', t), d = store.get(k, '');
    const asks = asAsks(a);
    store.set(k, (d.trim() ? d.replace(/\s+$/, '') + '\n' : '') + asks);
    store.set(ak, '');
  }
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

const shown = e => ['message', 'answer', 'ask', 'action', 'start', 'meta', 'level', 'session'].includes(e.kind);
// with two threads open, the conversation shows the current one (app talk and dividers in both)
const visible = e => {
  if (!shown(e) || e._held) return false;   // (_held: a review question not revealed yet)
  if (merged()) return true;   // (one conversation: both threads, in time order)
  const t = curTrack();
  if (!t || e.kind === 'meta' || e._meta || trackOf(e) === t) return true;
  return e.kind === 'session' && (t === 'a' || e.ts >= app.d.tracks.since);   // b began when the threads opened
};
// keep: redraw the same stretch of the conversation (earlier messages the learner opened stay), in place
function drawThread(keep = false, around = null) {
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
function showLater() {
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
function ensureShown(id) {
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
function showEarlier() {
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
// which agent and model wrote an entry (app/agent.js author; a session divider: which one started),
// for a tooltip: "claude-opus-5-5", "codex · gpt-6.2-sol". Older entries have neither: ''.
const authorOf = e => (e.model ? (e.agent && e.agent !== 'claude' ? `${e.agent} · ${e.model}` : e.model) : e.agent || '');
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

const KIND = { answer: [t('Answer|noun'), 'send'], ask: [t('Question'), 'ask'], action: [t('Button'), 'chev'], start: [t('New topic'), 'plus'] };
const VERDICT = { correct: t('✓ Correct'), partial: t('◐ Partly right'), wrong: t('✗ Not quite'), skipped: t('↷ Skipped') };
// App talk (e._meta: "About the app", --meta replies, entries the tutor tagged) is dimmed and folded
// to one line in the conversation. Open: the ones that arrived while the page was open, or opened by hand.
const openMeta = new Set();
// A message the tutor corrected (`post --corrects`, journal.js applyCorrections) shows its current
// text where it always stood, says so (a "corrected" badge and a line with what changed), and keeps
// every earlier version one click away: nothing the learner read disappears without a trace.
// shownVersion: message id -> index into e.versions of the earlier version on screen.
const shownVersion = new Map();
// Lines the learner began with ">" are said to the tutor, not part of the answer (journal.js
// splitToTutor; the server stores them apart, in e.toTutor). They are shown as what they are: a
// small amber slip under the answer, or alone when the message was only that (noteOnly: no
// lesson entry, but not "about the app" either, so it is neither dimmed nor folded).
const TO_TUTOR_TIP = t('Said to the tutor, not part of your answer: lines you begin with > are kept out of the learning record (the wiki, the session pages, the stats)');
// the "?" lines of a learner's answer or ask, or null when it has none
const ownAsks = (e, src = e.text) => { if (e.role !== 'user' || !['answer', 'ask'].includes(e.kind) || !String(src || '').includes('?')) return null; const sp = splitToTutor(src, { quoted: !!e.quote }); return sp.asks.length ? sp : null; };
const toTutorSlip = (e, label) => h('div', { class: 'to-tutor', title: TO_TUTOR_TIP },
  label ? h('span', { class: 'tt-label' }, icon('prompt'), t('To the tutor')) : null,
  h('div', { class: 'tt-text', text: e.toTutor }));
export function messageNode(e, opts = {}) {
  const { compact = false, pinnable = false } = opts;
  const tutor = e.role === 'tutor';
  const note = noteOnly(e), appTalk = e._meta && !note;
  // (the versions the learner saw: corrections made while it was held are not theirs to see, #214)
  const vers = (e.versions || []).slice(e._unseen || 0), nV = vers.length, corr = nV ? e.corrected : null;
  const vi = nV && shownVersion.has(e.id) ? Math.min(shownVersion.get(e.id), nV - 1) : -1;   // -1: the current text
  const showVersion = i => { if (i < 0 || i >= nV) shownVersion.delete(e.id); else shownVersion.set(e.id, i); art.replaceWith(messageNode(e, opts)); if (!compact) takeAnchor(); };
  const folded = appTalk && !compact && !openMeta.has(e.id);
  const art = h('article', { class: `msg ${tutor ? 'msg-tutor' : 'msg-user'} kind-${note ? 'note' : e.kind} hl-scope` + (e.imported ? ' imported' : '') + (appTalk ? ' msg-meta' : '') + (folded ? ' folded' : ''),
    id: compact ? null : 'm-' + e.id, 'data-id': e.id });
  const fold = () => toggleMeta(e, art);
  const head = h('header', { class: 'msg-head' });
  head.append(h('span', { class: 'who' }, tutor ? icon('bulb') : null, tutor ? t('Tutor') : t('You')));
  if (note) head.append(h('span', { class: 'kind-tag', title: TO_TUTOR_TIP }, icon('prompt'), t('To the tutor')));
  else if (e._meta) head.append(h('span', { class: 'kind-tag meta-tag', title: t('About the app, not the lesson: kept out of the wiki, the session pages and the stats') }, icon('feedback'), t('About the app')));
  else if (!tutor && KIND[e.kind]) {
    const nq = e.kind === 'answer' ? ownAsks(e)?.asks.length || 0 : 0;
    head.append(h('span', { class: 'kind-tag', title: nq ? t('Your answer, with questions of your own in it (the lines you began with ?)') : null }, icon(KIND[e.kind][1]), KIND[e.kind][0] + (nq ? tn(nq, ' + {n} question', ' + {n} questions') : '')));
  }
  if (e.kind === 'action') head.append(h('span', { class: 'action-text', text: ts(e.text), title: ts(e.text) }));
  else if (folded) head.append(h('button', { class: 'meta-preview', title: t('Show the whole message'), text: plain(e.text || '', 240), onclick: fold }));
  if (e.imported) head.append(h('span', { class: 'imported-tag', title: t('Imported from a terminal session'), text: t('terminal') }));
  // one conversation: every lesson message says its thread, a letter by who wrote it
  if (!compact && merged() && (e.role === 'user' || e.kind === 'message') && !e._meta && e.ts >= (app.d.tracks.since || '')) {
    const T = trackOf(e), title = app.d.tracks.titles?.[T];
    head.querySelector('.who').after(h('span', { class: `thread-mark t-${T}`, title: t('Thread {t}', { t: T.toUpperCase() }) + (title ? ': ' + title : ''), text: T.toUpperCase() }));
  } else if (e.track === 'b' && (compact || !curTrack())) head.append(h('span', { class: 'track-chip', title: t('From the second thread'), text: t('thread B') }));
  const g = app.d.grades.get(e.id);
  if (g) head.append(h('span', { class: `badge verdict-${g.verdict}`, title: (g.regraded ? t('Changed from {verdict}', { verdict: VERDICT[g.regraded.from] || ts(g.regraded.from) }) + (g.note ? ': ' : '') : '') + (g.note || ''), text: VERDICT[g.verdict] || ts(g.verdict) }));
  if (e.queue) {
    const open = !compact && app.d.queue.some(q => q.id === e.id);
    head.append(h('span', { class: 'kind-tag queue-tag' + (open ? ' open' : ''), title: t('A review question the tutor prepared ahead, so the next one is here as soon as you have answered: one at a time, each graded on its own') }, icon('quiz'), open ? t('Review question') : t('Review')));
    if (open) head.append(h('button', { class: 'btn btn-tiny answer-this writes', 'data-q': e.id, hidden: !offersAnswerThis(e.id), title: t('Put this question in the answer box'), onclick: () => pickQuestion(e.id) }, t('Answer this')));
  } else if (tutor && e.question && !compact && !e._meta) {
    // the thread's own question, open next to a review question: it can be picked from its message too
    // (it had no button, and the box offers the question shown last, so an older one was only in the strip)
    // The button is there from the start and shown while it applies (markPending): this message is
    // not drawn again when another question becomes open next to it.
    if (merged() || (curTrack() && trackOf(e) === curTrack())) head.append(h('button', { class: 'btn btn-tiny answer-this writes', 'data-q': e.id, hidden: !offersAnswerThis(e.id), title: t('Put this question in the answer box'), onclick: () => pickQuestion(e.id) }, t('Answer this')));
  }
  const wd = tutor && e.question && app.d.withdrawn?.get(e.id);
  if (wd) art.classList.add('q-withdrawn');
  if (wd) head.append(h('span', { class: 'badge badge-withdrawn', title: t('The tutor withdrew this question at {time}: it no longer waits for an answer', { time: fmtTime(wd.ts) }) + (wd.note ? '. ' + wd.note : ''), text: t('withdrawn') }));
  if (corr) head.append(h('span', { class: 'badge badge-corrected', title: t('The tutor corrected this message at {time}', { time: fmtTime(corr.ts) }) + (corr.note ? ': ' + corr.note : ''), text: t('corrected') }));
  for (const sid of e._meta ? [] : e._skills || []) {   // app talk belongs to no skill
    const s = skillById(app.topic.meta, sid);
    // about a foundation (knowledge from outside the topic): it lives in the tree, not in a skill panel
    const fd = s ? null : (app.topic.meta.foundations || []).find(x => x.id === sid);
    if (fd) { head.append(navLink(hrefTo('tree', sid), { class: 'chip chip-skill chip-found ' + lvClass(fd.level ?? 0), text: fd.name || sid, title: t('Foundation (outside this topic): {name}', { name: fd.name || sid }), onclick: () => go('tree', sid) })); continue; }
    head.append(navLink(hrefTo('wiki', 'skill', sid), { class: 'chip chip-skill ' + lvClass(s ? levelOf(s.node) : 0), text: sid, title: s ? t('{name} (open skill)', { name: s.name }) : '', onclick: () => openDock('skill', sid) }));
  }
  const ctx = tutor && e.kind === 'message' && !e._meta && !folded ? gradeContext(e, compact, art, head) : null;
  if (ctx) head.append(ctx.handle);
  else if (tutor && e.kind === 'message' && !e._meta && !folded) { const rh = replyHandle(e, compact); if (rh) head.append(rh); }
  if (!folded || e.kind === 'action') head.append(h('span', { class: 'spacer' }));
  head.append(h('time', { title: e.ts + (authorOf(e) ? '\n' + t('Written by {who}', { who: authorOf(e) }) : ''), text: compact ? shortId(e.id) : fmtTime(e.ts) }));
  if (!compact) head.append(navLink(hrefTo('learn', 'm', e.id), { class: 'msg-id', title: t('Open this message in the side panel'), text: '#' + e.id.split('.')[1], onclick: () => openDock('msg', e.id) }));
  if (appTalk && !compact) head.append(h('button', { class: 'icon-btn meta-fold' + (folded ? '' : ' open'), title: folded ? t('Show the whole message') : t('Fold it away'), onclick: fold }, icon('chev')));
  if (tutor && !folded && (!compact || pinnable)) {
    const pinned = isPinned(e.id);
    head.append(h('span', { class: 'head-actions' },
      h('button', { class: 'icon-btn' + (pinned ? ' on' : ''), title: pinned ? t('Unpin from the side panel') : t('Pin to the side panel (keep it visible while answering)'),
        onclick: ev => { togglePin(e.id); ev.currentTarget.classList.toggle('on'); renderDock(); } }, icon('pin')),
      h('button', { class: 'icon-btn writes', title: t('Ask about this message'), onclick: () => setQuote(e.id, plain(e.text, 300)) }, icon('ask'))));
  }
  art.append(head);
  if (folded) return art;
  if (ctx?.open) art.append(ctx.block());
  if (e.quote && !tutor) {
    const q = app.d.byId.get(e.quote);
    // (in the side panel at the words they quoted, marked: their quote is a passage of it, panels.js findBlock)
    const said = (String(e.text || '').match(/^\s*>\s?(.+)$/m) || [])[1];
    if (q) art.append(navLink(hrefTo('learn', 'm', q.id), { class: 'quote-ref', onclick: () => { openDock('msg', q.id); if (said) requestAnimationFrame(() => showBlock(document.querySelector('#dock'), `"${said}"`)); } }, icon('link'), t('About '), h('b', { text: shortId(q.id) })));
  }
  if (corr) {
    const when = ts => `${ts.slice(0, 10) === e.ts.slice(0, 10) ? '' : fmtDate(ts.slice(0, 10)) + ', '}${fmtTime(ts)}`;
    art.classList.toggle('showing-prev', vi >= 0);
    art.append(vi < 0
      ? h('div', { class: 'corrected-line' }, h('b', { text: t('Corrected {when}', { when: when(corr.ts) }) }), corr.note ? h('span', { class: 'corrected-note', text: corr.note }) : null,
        h('button', { class: 'btn btn-tiny prev-version', title: t('Show what this message said before the correction'), onclick: () => showVersion(nV - 1) }, nV > 1 ? t('Earlier versions ({n})', { n: nV }) : t('Earlier version')))
      : h('div', { class: 'corrected-line prev' }, h('b', { text: nV > 1 ? t('Earlier version {i} of {n}', { i: vi + 1, n: nV }) : t('Earlier version') }),
        h('span', { class: 'corrected-note', text: t('as posted {when}; the tutor corrected it since', { when: when(vers[vi].ts) }) + (corr.note ? ': ' + corr.note : '') }),
        vi > 0 ? h('button', { class: 'btn btn-tiny', onclick: () => showVersion(vi - 1) }, t('Older')) : null,
        vi < nV - 1 ? h('button', { class: 'btn btn-tiny', onclick: () => showVersion(vi + 1) }, t('Newer')) : null,
        h('button', { class: 'btn btn-tiny btn-primary cur-version', onclick: () => showVersion(-1) }, t('Back to the corrected one'))));
  }
  if (e.kind !== 'action' && !note) {
    const body = h('div', { class: 'md msg-body' });
    art.append(body);
    const src = (vi >= 0 ? vers[vi].text : e.text) || '';
    // a line the learner began with "?" is a question of theirs: a paragraph of its own, marked
    // violet where it stands in the message (journal.js splitToTutor)
    const own = ownAsks(e, src);
    // (its skills, for the glossary words that mean one thing in one chapter and another in the next: terms.js)
    renderInto(body, own ? src.split('\n').map((l, i) => (own.askLines[i] ? `\n${l}\n` : l)).join('\n') : src, { scope: false, skills: e._meta ? null : e._skills });
    if (own) for (const p of body.querySelectorAll(':scope > p')) if (/^\?(?![?!])/.test(p.textContent)) p.classList.add('own-q');
    keepFolds(body, e.id);
    if (!tutor && e.form) echoForm(body, e, app.d.byId.get(e.replyTo));
  }
  if (e.files?.length) art.append(filesNode(e, app.topic.slug));
  if (e.toTutor && !tutor) art.append(toTutorSlip(e, !note));
  if (tutor && e.question && !compact && curPending()?.id === e.id) art.classList.add('pending-q');
  if (tutor && e.question) wireChoices(art);
  return art;
}
// A :::nitty or :::details fold the learner opened stays open when its message is drawn again (a
// correction, a grade arriving, a reload into new code, the other copy in the dock): drawn anew it
// would close and throw them out of the depth they were reading (#160). Per message and fold (its
// title, then its place among folds of that title), for as long as the tab lives.
const FOLDS = 'learn:openFolds';
const openFolds = (() => { try { return new Map(JSON.parse(sessionStorage.getItem(FOLDS)) || []); } catch { return new Map(); } })();
function keepFolds(body, id) {
  const seen = new Map();
  for (const d of body.querySelectorAll('details.callout')) {
    const t = d.querySelector(':scope > summary')?.textContent || '', n = (seen.get(t) || 0) + 1;
    seen.set(t, n);
    const k = `${n}:${t}`;
    if (openFolds.get(id)?.includes(k)) d.open = true;
    d.addEventListener('toggle', () => {
      const s = new Set(openFolds.get(id) || []);
      if (d.open) s.add(k); else s.delete(k);
      openFolds.delete(id);
      if (s.size) openFolds.set(id, [...s]);
      while (openFolds.size > 300) openFolds.delete(openFolds.keys().next().value);
      try { sessionStorage.setItem(FOLDS, JSON.stringify([...openFolds])); } catch {}
    });
  }
}
// A reply that grades an answer carries its context: the question it grades and what the learner
// said, from the grade itself (`post --grade` stores the answer and its question), so no tutor has
// to type it (#143). Typed as a header it read heavy in an active session (#148: the learner,
// 2026-12-04, would rather it were hidden while it is right there, and shown when they come back
// to it). So: a "re: …" handle in the header, opened by a click; shown open when the answer and
// its question are not right above the reply in the conversation as shown (other messages came
// between: the other thread, a side question) or the question is more than half an hour older.
const ctxOpen = new Map();   // message id -> opened (true) or folded (false) by hand
const CONTEXT_AWAY = 30 * 60e3;
// the grade a tutor message was posted with: `post --grade` appends it right before, same moment
function gradeFor(e) {
  const d = app.d;
  if (!d._gradeFor) {
    d._gradeFor = new Map();
    const J = app.topic.journal;
    for (let i = 1; i < J.length; i++) { const g = J[i - 1], m = J[i]; if (m.role === 'tutor' && m.kind === 'message' && g.kind === 'grade' && g.ts === m.ts) d._gradeFor.set(m.id, g); }
  }
  return d._gradeFor.get(e.id) || null;
}
// each lesson message's place among those shown (one conversation, or the thread on screen)
function shownLessonIdx() {
  const d = app.d, key = merged() ? 'm' : curTrack() || '-';
  if (d._lessonIdx?.key !== key) { const m = new Map(), list = []; for (const x of ordered()) if (lessonEntry(x) && visible(x)) { m.set(x.id, list.length); list.push(x); } d._lessonIdx = { key, m, list }; }
  return d._lessonIdx.m;
}
// A reply that grades nothing still answers a message of theirs (post's replyTo: their last message
// in the thread when it was posted). Read right under it, nothing needs saying. Come back to it
// past the other thread, a side question or half an hour, and "what was this about?" sent the
// learner scrolling (#273: "let it have some reference that I can click and be scrolled back to
// it"). So then a "re: …" handle in its header, with their own words, that leads to their message.
// Only for the replies of the tutor's turn right after it: replyTo also names it on a message
// posted a day later in a quiet thread (a new review question), which answers nothing of theirs.
const REPLY_TURN = 20 * 60e3;
function replyHandle(e, compact) {
  const d = app.d, a = !compact && e.replyTo ? d.byId.get(e.replyTo) : null;
  if (!a || !lessonEntry(a) || a.role !== 'user' || a.kind === 'start') return null;
  if (!d._firstReply) { d._firstReply = new Map(); for (const x of app.topic.journal) if (x.role === 'tutor' && x.kind === 'message' && x.replyTo && !d._firstReply.has(x.replyTo)) d._firstReply.set(x.replyTo, x.ts); }
  if (Date.parse(e.ts) - Date.parse(d._firstReply.get(a.id) || e.ts) > REPLY_TURN) return null;
  // right under it: nothing between but other replies to it, and not long ago
  const idx = shownLessonIdx(), ie = idx.get(e.id), ia = idx.get(a.id), list = d._lessonIdx.list;
  const near = Date.parse(e.ts) - Date.parse(a.ts) <= CONTEXT_AWAY && ie != null && ia != null && ia < ie
    && list.slice(ia + 1, ie).every(x => x.role === 'tutor' && x.replyTo === a.id);
  if (near) return null;
  // their own words: not the lines of the tutor's they quoted (> …), nor the ? that marks a question
  const own = String(a.kind === 'action' ? ts(a.text || '') : a.text || a.toTutor || '').split('\n').filter(l => !/^\s*>/.test(l)).join('\n').replace(/^\s*\?\s*/gm, '');
  const words = plain(own, 90) || shortId(a.id);
  return navLink(hrefTo('learn', 'm', a.id), { class: 're-handle re-reply', title: t('It answers your message of {time}: “{text}”. Click to go to it', { time: fmtTime(a.ts), text: plain(own, 240) }),
    onclick: () => reveal(a.id) }, icon('link'), h('span', { class: 're-t', text: t('re: ') + '“' + words + '”' }));
}
function contextFar(e, a, q) {
  if (q && Date.parse(e.ts) - Date.parse(q.ts) > CONTEXT_AWAY) return true;
  const idx = shownLessonIdx(), ie = idx.get(e.id), ia = idx.get(a.id), iq = q ? idx.get(q.id) : ia - 1;
  return ie == null || ia == null || iq == null || ie - ia > 1 || ia - iq > 1;
}
function gradeContext(e, compact, art, head) {
  const g = gradeFor(e), a = g && app.d.byId.get(g.target);
  if (!a) return null;
  const q = app.d.byId.get(g.questionId || a.replyTo) || null;
  const qt = q ? plain(questionText(q.text) || q.text, 240) : '';
  const open = ctxOpen.has(e.id) ? ctxOpen.get(e.id) : !compact && contextFar(e, a, q);
  const row = (label, text, id, extra) => h('div', { class: 'gc-row' }, h('span', { class: 'gc-l', text: label }), extra || null,
    h('button', { class: 'gc-text', title: t('Show it in the conversation'), onclick: () => reveal(id) }, text));
  const block = () => h('div', { class: 'grade-ctx' },
    q ? row(t('Question'), qt, q.id) : null,
    row(t('You said'), plain(a.text, 240) || '…', a.id, (v => h('span', { class: `badge verdict-${v}`, text: VERDICT[v] || ts(v) }))(app.d.grades?.get(g.target)?.verdict || g.verdict)));
  const handle = h('button', { class: 're-handle' + (open ? ' open' : ''), title: t('What this grades: the question and your answer. Click to show or hide them'),
    onclick: () => {
      const cur = art.querySelector(':scope > .grade-ctx'), now = !cur;
      ctxOpen.set(e.id, now);
      if (now) head.after(block()); else cur.remove();
      handle.classList.toggle('open', now);
    } }, icon('link'), h('span', { class: 're-t', text: t('re: ') + (q ? plain(questionText(q.text) || q.text, 90) : t('your answer')) }));
  return { open, handle, block };
}
function toggleMeta(e, art) {
  if (openMeta.has(e.id)) openMeta.delete(e.id); else openMeta.add(e.id);
  const n = messageNode(e, art.id ? {} : { compact: true });
  art.replaceWith(n);
  // folding a long message whose top is above the window: keep its (now one-line) header in sight
  const sc = $('#threadScroll');
  if (!sc || !thread?.contains(n)) return;
  const above = n.getBoundingClientRect().top - sc.getBoundingClientRect().top;
  if (above < 0) sc.scrollTop += above - 8;
  takeAnchor();
}

// What happens to the learner's last message here, from the server's view: still in the queue
// (status.inbox), picked up and being answered (phase "thinking"), or answered. Nothing is shown
// once it's answered, or once the tutor took it and went back to listening without a reply here
// (it answered in the other thread, say): dots that never end read as "lost".
let queuedSince = new Map();
const sinceText = ts => { const m = Math.round((Date.now() - Date.parse(ts)) / 60e3); return m < 1 ? t('just now') : m === 1 ? t('a minute ago') : m < 90 ? tn(m, '{n} minutes ago', '{n} minutes ago') : tn(Math.round(m / 60), '{n} hours ago', '{n} hours ago'); };
function drawTyping() {
  thread.querySelector('.typing')?.remove();
  thread.querySelector('.thread-idle')?.remove();
  thread.querySelector('.held-note')?.remove();
  if (shownTo != null) return;   // (a window back in the conversation: it is about the end)
  if (RO) return;   // (a read-only copy: no tutor, nothing is being written or held, nothing to write below)
  const s = app.status, m = merged(), tk = m ? null : curTrack(), ph = phoneLine();
  // (one conversation: the learner's latest message still waiting for its reply, in either thread)
  const waiting = m ? [awaitingReply(app.topic.journal, 'a'), awaitingReply(app.topic.journal, 'b')].filter(Boolean).sort((x, y) => (x.ts < y.ts ? 1 : -1))[0] || null
    : awaitingReply(app.topic.journal, tk);
  const queued = !!waiting && (s.inbox || []).includes(`${app.topic.slug}/${waiting.id}`);
  if (queued && !queuedSince.has(waiting.id)) queuedSince.set(waiting.id, Date.now());
  const stuck = queued && Date.now() - queuedSince.get(waiting.id) > 20e3;
  const firstReply = !app.topic.journal.some(e => e.role === 'tutor' && e.kind === 'message');
  const dots = () => h('span', { class: 'dots' }, h('i'), h('i'), h('i'));
  const O = waiting && (tk || m) ? ordered() : null, nextUp = !!O && openQs(tk || trackOf(waiting)).some(q => O.indexOf(q) > O.indexOf(waiting));
  const restart = () => h('button', { class: 'btn btn-small', title: t('Stop this tutor session and start a fresh one; your message stays queued for it'), onclick: () => handoff(true) }, t('Restart the tutor'), tutorMark());
  let node = null;
  if (s.phase === 'handoff') node = h('div', { class: 'typing swap' }, dots(),
    t('Switching to a fresh tutor session; it continues from the topic’s files.') + (waiting ? t(' Your message is queued for it.') : ''));
  else if (!waiting) node = null;
  else if (s.offline) node = h('div', { class: 'typing offline' }, h('b', { text: t('No connection to the learn server. ') }), t('It reconnects by itself when '), h('code', { text: 'bin/learn' }), t(' runs again.'));
  else if (waiting.kind === 'start' && firstReply && s.launcher && (queued || s.phase === 'thinking')) node = h('div', { class: 'typing' }, dots(),
    s.phase === 'thinking' ? t('The tutor is reading your goal. First a question or two to see where you stand; the skill tree and map fill in meanwhile.') : t('A tutor session for this topic is starting…'));
  // (the next review question was held ready and stands above already: the dots are about the last answer)
  else if (!queued && s.phase === 'thinking') node = h('div', { class: 'typing' + (nextUp ? ' next-up' : '') }, dots(), nextUp ? t('The tutor is reading your last answer. The next question is already here.') : t('The tutor is thinking…'));
  // the tutor was given this message, is not working on it and hasn't replied (the server's view,
  // app/server.js "stalled"): say so. A thread that just sat there is what a lost message looked like.
  // (on a phone these notes say it in a line: under a short conversation the desk's sentences took
  // three or four lines of the screen, #235)
  else if (!queued && (s.stalled || []).includes(`${app.topic.slug}/${waiting.id}`)) node = ph ? h('div', { class: 'typing offline stalled' }, h('b', { text: t('No reply yet. ') }), t('Given to the tutor {when}. ', { when: sinceText(waiting.ts) }), s.launcher ? restart() : '')
    : h('div', { class: 'typing offline stalled' }, h('b', { text: t('No reply yet. ') }),
    t('The tutor was given this message {when} and hasn’t answered it. ', { when: sinceText(waiting.ts) }), s.launcher ? t('If one should have come: ') : '', s.launcher ? restart() : '');
  else if (!queued) node = null;
  else if (s.phase === 'starting') node = h('div', { class: 'typing' }, dots(), t('The tutor is starting up; your message will be picked up in a moment…'));
  else if (s.phase === 'thinking') node = h('div', { class: 'typing' }, dots(), t('The tutor is answering another message; yours is next in line.'));
  else if (s.phase === 'listening' && !stuck) node = h('div', { class: 'typing' }, dots(), t('Delivering…'));
  else if (s.launcher && ph) node = h('div', { class: 'typing offline' }, h('b', { text: t('Queued. ') }), t('Not picked up yet; it restarts by itself in a few minutes. '), restart());
  else if (s.launcher) node = h('div', { class: 'typing offline' }, h('b', { text: t('Queued. ') }),
    s.phase === 'listening' ? t('The tutor hasn’t picked it up yet. ') : t('The tutor isn’t listening right now. '), t('If it stays quiet for a few minutes it is restarted by itself; or do it now: '), restart());
  else node = h('div', { class: 'typing offline' }, h('b', { text: t('Queued. ') }), t('No tutor is running. Start one in a terminal with '), h('code', { text: 'bin/learn' }), t('; your message will be delivered then.'));
  // two threads: while this one is being written, the other may have its reply ready
  if (node && tk && waiting && s.phase !== 'handoff' && ['ready', 'turn'].includes(trackState(otherTrack(tk)).key))
    node.append(h('button', { class: 'btn btn-small btn-primary', onclick: () => switchTrack(otherTrack(tk), { toReply: true }) },
      t('Thread {t} is ready', { t: otherTrack(tk).toUpperCase() }), icon('chev')));
  // two threads: this one has nothing for the learner (no open question, no reply being written);
  // say so, and where there is something
  if (!node && m && trackState('a').key === 'idle' && trackState('b').key === 'idle')
    node = h('div', { class: 'thread-idle', role: 'status' }, h('span', { text: t('Nothing is waiting for you: no open question in either thread, and no reply is being written. You can still write below.') }));
  if (!node && tk && trackState(tk).key === 'idle') {
    const o = otherTrack(tk), so = trackState(o);
    node = h('div', { class: 'thread-idle', role: 'status' }, h('span', { text: t('Nothing is waiting for you in thread {t}: no open question here, and no reply is being written. You can still write below.', { t: tk.toUpperCase() }) }),
      ['ready', 'turn', 'writing'].includes(so.key) ? h('button', { class: 'btn btn-small', onclick: () => switchTrack(o, { toReply: so.key === 'ready' }) }, t('Thread {t}: {state}', { t: o.toUpperCase(), state: so.text }), icon('chev')) : null);
  }
  if (node) thread.append(node);
  const held = heldNote();
  if (held) thread.append(held);
}
// Replies the app holds until the learner's next send (journal.js queueState, "Held replies": they
// asked for it, #170): said in a quiet line under the conversation, so a reply that is ready
// doesn't read as lost, and one click shows it for a learner who'd rather not answer first.
function heldNote() {
  const H = app.d.holding || [];
  if (!H.length) return null;
  const tks = [...new Set(H.map(trackOf))].sort(), where = tks.map(x => x.toUpperCase()).join(t(' and '));
  // (on a phone, in a line: #235)
  const say = phoneLine() ? (H.length > 1 ? t('Replies ready in {where}: they come with your next send.', { where }) : t('A reply ready in {where}: it comes with your next send.', { where }))
    : H.length > 1 ? t('Replies in thread {where} are ready: they appear when you send your next message, so nothing lands while you work on this one.', { where })
    : t('A reply in thread {where} is ready: it appears when you send your next message, so nothing lands while you work on this one.', { where });
  const n = h('div', { class: 'held-note', role: 'status' },
    h('span', { text: say }),
    h('button', { class: 'btn btn-small', title: t('Show it in the conversation now, without sending anything'), onclick: async ev => { ev.currentTarget.disabled = true; try { await revealHeld(); } catch { ev.currentTarget.disabled = false; } } }, t('Show it now')));
  return n;
}

export function onEntries(fresh) {
  if (!thread) return;
  loadPicks(); prunePicks();   // (a question closed by these: its pick waiting goes; drawn below with the rest)
  // two threads opened or closed: everything changes shape
  const writing = isWriting();
  if (fresh.some(e => e.kind === 'tracks' && !e.rename)) {
    // folded into one thread while the learner was in b: what they were writing there comes along
    if (!app.d.tracks.open && (trackNow.get(app.topic.slug) || store.get(trackKey(app.topic.slug), 'a')) === 'b') for (const m of ['answer', 'ask']) {
      if (!isMine(draftKey(m, 'b'))) continue;   // (otherBoxes offers it)
      const b = store.get(draftKey(m, 'b'), ''), a = store.get(draftKey(m, null), '');
      if (b.trim()) { store.set(draftKey(m, null), [a, b].filter(x => x.trim()).join('\n\n')); store.set(draftKey(m, 'b'), ''); }
    }
    // Opened or folded: the learner stays in the main thread, where everything so far is, and on
    // the entry they were reading (a stale "b" from an earlier pair of threads used to put them in
    // the new second thread, and the view went to the bottom). The B tab says when it has something.
    // (a phone goes to b, its own line, which the tutor has likely just opened for it)
    if (fresh.some(e => e.kind === 'tracks' && !e.rename && e.open) || !app.d.tracks.open) setTrack(app.d.tracks.open && phoneLine() ? 'b' : 'a');
    drawTrackBar(); drawThread(true); drawComposer(writing);
    // (a phone was just taken to its new line, which it asked for: shown from its end, not mid-way)
    // (and the reply it waits for comes there: the tutor opened b to answer the phone's ask)
    if (phoneLine() && app.d.tracks.open) { if (expecting?.slug === app.topic.slug) expecting.track = 'b'; requestAnimationFrame(() => scrollBottom()); }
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
    if (e.kind === 'correction') { shownVersion.delete(e.target); corrected = redrawEntry(e.target) || corrected; continue; }
    if (e.kind === 'tag') { retag(e.ids || []); continue; }
    // a queued review question was answered, skipped or graded: it is no longer "open"
    const q = app.d.byId.get(e.replyTo || e.questionId);
    if (q?.queue && e.kind !== 'message') redrawEntry(q.id);
    if (!visible(e) || moved(e)) continue;
    if (e._meta) openMeta.add(e.id);   // app talk arriving now is shown open; folded on a later visit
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
  if (other) { afterSendTo = null; scrollToStart(other, true); }
  // ("Show it now" on held replies: the learner asked to see them)
  else if (reply && (mine || awaited || fresh.some(isReveal))) scrollToStart(reply.id, true);
  else if (mine) scrollBottom(true);
  else if (reply) showNewPill(reply.id);
  // the tutor's reply came (shown or offered by the pill; a review question released by the
  // learner's own answer is not it): a later message no longer counts as awaited
  if (fresh.some(e => e.role === 'tutor' && e.kind === 'message' && visible(e) && forSend(e))) expecting = null;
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
    if (b.bottom > r.top && b.top < r.bottom) openMeta.add(id); else openMeta.delete(id);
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

// ---------------------------------------------------------------- keeping the reader's place
// What the learner is reading never moves unless they scroll, or a new reply / their own message
// is shown. After every scroll we remember the entry at the top edge (and inside a long message,
// the paragraph at the top edge) with its offset; when the thread changes size we put it back.
// This is the one rule in every browser: native scroll anchoring is off (.thread-scroll).
let anchor = null, steerUntil = 0;
// the reply the learner's own send is waiting for: { slug, track }, until it comes or they move
let expecting = null;
document.addEventListener('keydown', e => { if (/^(Page(Up|Down)|Arrow(Up|Down)|Home|End| )$/.test(e.key) && !e.target.closest?.('textarea, input, select, [contenteditable]')) { expecting = null; handAt = Date.now(); } }, true);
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
function putBack(p) {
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
  setTimeout(apply, 150);   // (drawings and images settle; the anchor holds it from then on)
}
function takeAnchor() {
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
function keepAnchor() {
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
function steer(ms = 1000) { steerUntil = Date.now() + ms; }

function scrollBottom(smooth) {
  const sc = $('#threadScroll');
  if (shownTo != null && thread) { drawThread(); markPending(); }   // (a window back in the conversation: to the latest)
  if (sc) { if (smooth) steer(); sc.scrollTo({ top: sc.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); if (!smooth) takeAnchor(); }
  hideNewPill();
}
function onScroll() { const sc = $('#threadScroll'); if (!sc) return; takeAnchor();   // (a scroll event still on its way when the view changed)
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
function inView(id, gap = 0) {   // (gap: below that much at the top, where a line covers it)
  const sc = $('#threadScroll'), n = entryNode(id);
  if (!sc || !n) return false;
  const r = n.getBoundingClientRect(), v = sc.getBoundingClientRect();
  return r.top >= v.top + gap - 4 && r.top < v.bottom - 60;
}
function scrollToStart(id, smooth, gap = 12) {
  const sc = $('#threadScroll'), n = thread && ensureShown(id);
  if (!sc || !n) return scrollBottom(smooth);
  const top = sc.scrollTop + n.getBoundingClientRect().top - sc.getBoundingClientRect().top - gap;
  if (smooth) steer();
  sc.scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' }); hideNewPill();
  if (!smooth) takeAnchor();
  // (one conversation: a reply the app brought on screen is seen once the scroll has settled; only
  // the learner's own scrolling marked it before, so a reply read without the wheel stayed "ready")
  if (merged()) setTimeout(() => { if (thread?.isConnected && markSeen()) drawTrackBar(); }, smooth ? 900 : 50);
}
function showNewPill(id, corrected = false) {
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
  steer(1200);
  n.scrollIntoView({ block: 'center', behavior: 'smooth' });
  flash(n);
}

// the question itself, inside its message (a long message ends with it; centring the message would show its middle)
function revealQuestion(id) {
  reveal(id);
  const q = [...(thread.querySelector(`[id="m-${CSS.escape(id)}"]`)?.querySelectorAll('.callout-question') || [])].pop();
  if (q) { steer(1200); q.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
}

// ---------------------------------------------------------------- composer
const QUICK = [
  [t('Just tell me'), 'just tell me', 'bulb', t('Skip the Socratic part for this question and explain the answer')],
  [t('Example'), 'example', 'example', t('Show a concrete small example')],
  [t("I'm lost"), "I'm lost: re-explain differently, smaller steps, concrete shapes", 'lost', t('Re-explain from a different angle, in smaller steps')],
  [t('Skip'), 'skip', 'skip', t('Skip this question for now')],
  [t('Easier'), 'easier', 'down', t('Make questions easier')],
  [t('Harder'), 'harder', 'up', t('Make questions harder')],
  null,
  [t('Progress'), 'show progress', 'progress', t('Ask the tutor for a progress summary')],
];
const READING_SHARE = 0.3;   // of the view's height, kept for the conversation while the box grows by itself
const TWO_OFF = 'two threads: off (fold the second thread back into the main one)';
const TWO_ON = 'two threads: on (open a second, closely related thread, so I can read and answer one while you write the other; docs/method.md "Two threads")';

// One box. By default the learner just writes (their request, decision 4, 2026-12-03): a line
// begun with "?" is a question of theirs, which the tutor quotes and answers on its own; a line
// begun with ">" is a note to the tutor; everything else answers the question shown above the box
// (a leading "Q " is welcome, as their own "re your question", and changes nothing). A message
// that only asks is sent as an ask (the server decides, app/server.js), so the open question stays
// open. The header says live what the text will be, and the box takes its colour (answer blue,
// question violet). "Ask about this" on a selection still makes a question about those words, with
// its own draft, until it is sent or the quote removed.
// Settings → "Two boxes" brings back the pair: Answer (closes the open question; the tutor grades
// it) and Ask (a side question; the question stays open), each with its own draft.
// Either way each thread keeps its own draft (one draft for both threads shown as one
// conversation), and the box can hide in the corner (Esc, or the chevron) so the conversation gets
// the whole height; a, q or the corner buttons bring it back.
export const oneBox = () => pref().one;
let mode = store.get('composerMode', 'answer'), seenPend;
let choiceAsking = null;   // { key, q, text }: the box asked whether these words answer this choice question (sendIt)
function setMode(m) { mode = m; if (!oneBox()) store.set('composerMode', m); }
// what the empty box says, drawn faint on its backdrop: the learner took the old placeholder's
// "> …" line for text already typed (#152), so its lines about markup are fainter and smaller
function boxHint(pend, one) {
  if (phoneLayout()) return [phoneHint(pend, one)];
  if (mode === 'ask') return [one ? t('Your question about these words (sent empty, it asks: can you explain this part?)') : t('Ask anything: why…, what was…, show me… (or select text in a message to ask about it)'),
    t('> a line that starts with > is a note to the tutor, not part of your question')];
  // a pick waits to be sent: the box is for its why
  const p = pend && pickedAnswer(pend.id);
  if (p?.form) return [t('Words here go with your answer above, or just send.')];
  if (p) return [t('A line of why here goes with your pick ({pick}), or just send.', { pick: p.label }), t('To write your own answer instead, take the pick back (× above)')];
  if (pend && answerForm(pend)) return [t('Answer in the question above, or in words here.'), t('> a line that starts with > is a note to the tutor, not part of your answer')];
  if (pend && choiceOf(pend.text)) return [pickable(pend.id) ? t('Pick an option above. Words written here, a remark or your own answer: Send asks which.') : t('Your answer to the question above.'),
    t('> a line that starts with > is a note to the tutor, not part of your answer')];
  if (!one) return [pend ? t('Type your answer. Thinking out loud is fine.') : t('No open question right now. You can still reply to the tutor here.'), t('> a line that starts with > is a note to the tutor, not part of your answer')];
  return [pend ? t('Your answer to the question above. Thinking out loud is fine.') : t('No open question right now: write to the tutor here.'),
    t('? a line that starts with ? is a question of yours: the tutor quotes it and answers it'),
    t('> a line that starts with > is a note to the tutor, not part of your answer')];
}
// the phone's: one short line. The desk's two or three took most of the box with the keyboard up;
// the markup is still named, in a word each (the tint says the rest once a line is typed)
function phoneHint(pend, one) {
  if (mode === 'ask') return one ? t('Your question about these words') : t('Your question · > a note to the tutor');
  if (pend && pickedAnswer(pend.id)) return t('A line of why, or just send');
  if (pend && answerForm(pend)) return t('Answer above, or in words here');
  if (pend && choiceOf(pend.text)) return pickable(pend.id) ? t('Pick above, or write here') : t('Your answer · > a note to the tutor');
  if (!one) return pend ? t('Your answer · > a note to the tutor') : t('Write to the tutor · > a note');
  return pend ? t('Your answer · ? a question · > a note') : t('To the tutor · ? a question · > a note');
}
// a new line begun with "? " at the end of the box, as typed (undo takes it back), the caret after it
function startAsk(ta, text = '') {
  const v = ta.value;
  ta.focus();
  ta.setSelectionRange(v.length, v.length);
  if (!text && /(^|\n)\?\s*$/.test(v)) return;
  const add = (v && !v.endsWith('\n') ? '\n' : '') + '? ' + text;
  let done = false;
  try { done = document.execCommand('insertText', false, add); } catch {}
  if (!done) { ta.setRangeText(add, v.length, v.length, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
}
// The first character of an answer pins it to the question the box shows then ({ auto }: the pin
// goes when the text does). Typed, or put there by "Quote in my answer" (jot).
function pinAnswer(text, pend) {
  const t = curTrack();
  if (mode !== 'answer') return;   // (with one thread the pin only keeps a draft on a question withdrawn meanwhile: curPending)
  const p = pinOf(t);
  if (text.trim() && draftAway(t)) return;   // (it stays with what it was begun for, until they pick another)
  if (text.trim() && store.get(wordsKey(), null) !== (pend?.id || '')) store.set(wordsKey(), pend?.id || '');
  // (one conversation: a reply begun with no question open remembers its thread; emptied, the box
  // keeps showing the question it showed)
  const track = pend ? trackOf(pend) : (p?.id === '' && p.track) || t || 'a', to = store.get('draftto:' + draftKey('answer', t), null);
  if (text.trim()) { if (p?.id !== (pend?.id || '') || p.auto === 'view' || to?.id !== p.id || to.track !== track) setPin(t, { id: pend?.id || '', auto: p?.id === (pend?.id || '') && p.auto === false ? false : true, track }); }
  else if (!filled(draftKey('answer', t))) { store.del('draftto:' + draftKey('answer', t)); if (p?.auto) store.set(pickKey(t), merged() && p.id ? { id: p.id, auto: 'view' } : null); }
}
const rawDraftKey = (m, t) => `draft:${m}:${app.topic.slug}${t === 'b' ? ':b' : ''}`;
const draftKey = (m, t = curTrack()) => rawDraftKey(m, merged() ? null : t);
// The question the words in the box were written for. The text stays when the box goes to another
// question, so an equation or a mark made there would take those words along as its own (sendIt asks).
const wordsKey = () => `wordsfor:${draftKey('answer')}`;
export function openComposer(m, focus = true) {
  if (RO) return;
  // (one box: q, or the corner's Ask, begins a "?" line in it)
  const ask = m === 'ask' && oneBox() && !quote;
  if (m && !oneBox()) setMode(m);
  store.set('composerHidden', false);
  if (app.view !== 'learn') { location.hash = `#/${app.topic.slug}/learn`; }
  else drawComposer();
  if (store.get('composerH', 0)) setComposerH(store.get('composerH', 0));
  if (focus) setTimeout(() => { const ta = $('#composer textarea'); ta?.focus(); if (ask && ta) startAsk(ta); }, 30);
}
function hideComposer() {
  store.set('composerHidden', true);
  setComposerH(0, false);
  drawComposer();
  document.activeElement?.blur?.();
}
// the box is drawn for the layout when a choice question is open (choiceQ: its one line is the
// desk's) or the question is shown by default (qCollapsed: hidden on a phone): drawn again when the
// window crosses the phone's width (app.js layoutChanged sets html.phone)
let drawnPhone = phoneLayout();
new MutationObserver(() => { if (phoneLayout() !== drawnPhone) { drawnPhone = phoneLayout(); if (app.topic && app.view === 'learn' && curPending()) drawComposer(true); } })
  .observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
// The words of a choice question without its options, on one line (n: at most so many characters)
const choiceStem = (q, n) => plain((answerForm(q) ? withoutForm(questionText(q.text)).replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, '').replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, '') : questionText(q.text) || q.text).split('\n').filter(l => !/^ {0,3}[-*+] \[[ xX]\]/.test(l)).join('\n'), n);
function drawComposer(keepFocus) {
  if (!composer) return;
  if (RO) { composer.replaceChildren(); composer.hidden = true; return; }   // (a read-only copy: nothing to write)
  const act = document.activeElement, active = act?.id;
  const caret = act && composer.contains(act) && 'selectionStart' in act ? [act.selectionStart, act.selectionEnd, act.scrollTop] : null;
  const choice = pendingChoice(), pend = choice.q, tk = curTrack(), one = oneBox();
  // one conversation: the box keeps the question it shows until it is answered or the learner
  // picks another; one arriving meanwhile, in either thread, doesn't take it (firstChoice)
  if (merged() && pend && !choice.pinned) store.set(pickKey(), { id: pend.id, auto: 'view' });
  if (one) mode = quote ? 'ask' : 'answer';
  // a new question arrived: back to answering, unless a side question is half-written
  if (pend?.id !== seenPend) {
    if (seenPend !== undefined && pend && mode === 'ask' && !quote && !store.get(draftKey('ask'), '').trim()) setMode('answer');
    seenPend = pend?.id;
  }
  if (quote) setMode('ask');
  const hidden = store.get('composerHidden', false);
  composer.classList.toggle('collapsed', hidden);
  if (hidden) { composer.replaceChildren(h('div', { class: 'composer-corner' }, welcomeBack(), h('div', { class: 'corner-row' }, trackBar, cornerButtons(pend)))); return; }

  const qtext = pend ? questionText(pend.text) : null;
  // the question's copy above the box, hidden or shown as the learner last chose on this device;
  // never chosen, a phone starts with it hidden: there it repeats the two or three lines right
  // above it, in a box that has a third of the screen (#243, decision 12)
  const qCollapsed = store.get('qcollapsed', phoneLayout());
  const wd = pend && app.d.withdrawn?.get(pend.id);   // the draft's question was withdrawn after it was begun (curPending)
  // One draft per thread and mode, whatever question the box points at: the text in the box never
  // changes because the target did. (It used to be kept per review question, so a question
  // arriving emptied the box under the learner. A draft stored that way is taken over once.)
  const key = draftKey(mode);
  if (mode === 'answer' && pend?.queue) {
    const old = store.get(key + ':' + pend.id, '');
    if (old) { if (!store.get(key, '').trim()) store.set(key, old); store.set(key + ':' + pend.id, ''); }
  }
  const qs = boxQs(), mg = merged(), qt = quoteTrack();
  const strip = qs.length > 1 ? h('div', { class: 'q-strip', title: (qs.length > 2 ? t('They are open.') : t('Both are open.')) + t(' The box answers the marked one; click another to answer it instead (your text stays). Each answer is graded on its own.') },
    h('span', { class: 'q-strip-l', text: tn(qs.length, '{n} open questions, this answers:', '{n} open questions, this answers:') }),
    ...qs.map((q, i) => h('button', { class: 'q-pick' + (q.id === pend?.id ? ' on' : '') + (q.queue ? '' : ' main'), 'data-q': q.id, title: plain(questionText(q.text) || q.text, 200),
      onclick: () => pickQuestion(q.id, false) }, mg ? h('span', { class: 'thread-mark t-' + trackOf(q), text: trackOf(q).toUpperCase() }) : null,
      q.queue ? (!mg && qs.filter(x => x.queue).length > 1 ? t('Review {n}', { n: i + (qs[0].queue ? 1 : 0) }) : t('Review')) : t('Lesson'),
      // answers keep going to other questions: say that it is still here (one conversation: answers in
      // either thread went past it; tabs: only those in its own, the other is out of sight)
      q.id !== pend?.id && passedOver(app.topic.journal, q, { own: !mg }) >= PASSED_OVER ? h('span', { class: 'q-waiting', title: t('Still open since {date}: your answers since went to other questions', { date: fmtDate(q.ts.slice(0, 10), { month: 'short', day: 'numeric' }) }), text: t('waiting|question') }) : null))) : null;
  // The text box itself is made once and kept while it holds the same draft: a reply landing, a
  // question arriving or a status change redraws what is around it, never the box. (A new
  // textarea on every arrival kept the text and the caret, but lost the undo history and a
  // composition in progress, dead keys, IME or a phone's autocorrect, mid-word: #135.)
  const old = composer.querySelector(':scope > .composer-inner > .box');
  let wrap = old?.querySelector(':scope > .ta-wrap'), ta = wrap?.querySelector('textarea');
  const reuse = !!ta && ta.dataset.key === key;
  // (the child's "to send, click the button" stays through a redraw: a reply arriving or the window
  // crossing the phone's width redraws everything around the text box; typing takes it away)
  const hinted = reuse && !!old.querySelector('.send-hint');
  if (!reuse) { ta = textBox(key); wrap = h('div', { class: 'ta-wrap' }, ta._back, ta); }
  else if (ta.value !== store.get(key, '')) ta.value = store.get(key, '');   // (sent, or changed elsewhere)
  ta.id = mode === 'ask' ? 'askBox' : 'answerBox';
  const att = attachBox(key, app.topic.slug);   // files that go with this message (attach.js)
  const hint = boxHint(pend, one), picked = mode === 'answer' && pend ? pickedAnswer(pend.id) : null;
  ta.removeAttribute('placeholder'); ta.setAttribute('aria-placeholder', hint.join('\n'));
  const busy = sending === key;
  ta.readOnly = busy; ta.classList.toggle('sending', busy);
  // One box: what the text will be when sent, said live in the header and on the button, and in
  // the box's colour (an answer, a question of theirs, only a note to the tutor)
  const whatEl = one ? h('span', { class: 'box-what' }) : null;
  const subEl = h('span', { class: 'sub' });
  const sendLabel = h('span', { class: 'send-l' });
  const what = () => {
    const sp = splitToTutor(ta.value), nq = sp.asks.length;
    const pk = mode === 'answer' && pend ? pickedAnswer(pend.id) : null;   // (a pick waiting: the send is an answer, whatever is typed)
    const k = mode === 'ask' ? 'quote' : !one || pk || sp.answer || att.list().length || (!nq && !sp.toTutor) ? 'answer' : nq ? 'ask' : 'note';
    if (one) {
      const box = ta.closest('.box');
      if (box) { box.classList.toggle('box-ask', k === 'ask' || k === 'quote'); box.classList.toggle('box-answer', k !== 'ask' && k !== 'quote'); }
      whatEl.replaceChildren(icon(k === 'ask' || k === 'quote' ? 'ask' : k === 'note' ? 'prompt' : 'send'), h('span', { text:
        k === 'quote' ? t('Question about the selection') : k === 'ask' ? (nq > 1 ? tn(nq, '{n} questions of yours', '{n} questions of yours') : t('A question of yours'))
          : k === 'note' ? t('Note to the tutor') : (pend ? t('Answer|noun') : t('Reply|noun')) + (nq ? tn(nq, ' + {n} question', ' + {n} questions') : '') }));
    }
    subEl.textContent = mode === 'ask' ? (pend && !wd ? t('the question stays open') : '') : wd ? t('goes to the withdrawn question')
      : k === 'ask' ? (pend ? t('the tutor answers it; the question stays open') : t('the tutor answers it')) : k === 'note' ? (pend ? t('the question stays open') : '')
        : pend ? t('closes the question; the tutor grades it') : '';
    sendLabel.textContent = mode === 'ask' || k === 'ask' ? t('Ask ') : pk ? (pk.form ? t('Send answer ') : pk.extra.idk ? t('Send: I don’t know ') : t('Send {pick} ', { pick: pk.label })) : pend && k === 'answer' ? t('Send answer ') : t('Send ');
    sendLabel.parentNode?.classList.toggle('btn-ask', mode === 'ask' || k === 'ask');
    sendLabel.parentNode?.classList.toggle('btn-primary', mode !== 'ask' && k !== 'ask');
  };
  // lines begun with ">" go to the tutor as instructions, and with "?" are questions of theirs:
  // tinted while they are typed (a backdrop behind the transparent box), counted in the header.
  // The empty box shows its hint there too.
  const back = ta._back;
  const ttChip = h('span', { class: 'tt-chip', hidden: true, title: t('Lines you begin with > are said to the tutor (“> shorter please”): it acts on them, they are not graded and not kept as part of your answer') });
  const tint = () => {
    const v = ta.value, inner = back.firstChild;
    what();
    // (the same text, line by line, wrapped as the box wraps it: its width without the scrollbar)
    inner.style.width = ta.clientWidth + 'px';
    if (!v) {
      ttChip.hidden = true;
      inner.replaceChildren(...hint.map((l, i) => h('div', { class: i ? 'ta-hint ta-hint-more' : 'ta-hint', text: l })));
      inner.style.transform = '';
      return;
    }
    const sp = splitToTutor(v), n = sp.lines.filter(Boolean).length, src = v.split('\n');
    ttChip.hidden = !n;
    if (n) ttChip.replaceChildren(icon('prompt'), h('span', { text: sp.text ? tn(n, '{n} line to the tutor', '{n} lines to the tutor') : t('a note to the tutor only') + (pend && mode === 'answer' ? t(': the question stays open') : '') }));
    // ">" amber, "?" violet, and a leading "Q " (one box: their "re your question") a touch of blue
    const mark = src.map((l, i) => sp.lines[i] ? 'tt' : sp.askLines[i] ? 'tq' : one && mode === 'answer' && /^Q\s/.test(l) ? 'tqa' : '');
    if (!mark.some(Boolean)) { inner.replaceChildren(); return; }
    inner.replaceChildren(...src.map((l, i) => h('div', { class: mark[i] ? mark[i] + (mark[i - 1] === mark[i] ? '' : ` ${mark[i]}-first`) + (mark[i + 1] === mark[i] ? '' : ` ${mark[i]}-last`) : null, text: l || '\u200b' })));
    inner.style.transform = `translateY(${-ta.scrollTop}px)`;
  };
  // The box grows with its text, but only while the conversation keeps READING_SHARE of the
  // height: notes are jotted while reading the reply, and a ten-line draft used to leave the reply
  // a strip of 90px on a laptop (measured at 1400x800 with the question shown). Past that the box
  // scrolls; dragging its top edge is the learner's own way to a taller one.
  const fit = () => {
    if (composer.classList.contains('sized')) { ta.style.height = ''; return; }
    const st = ta.scrollTop;   // (the box is kept across redraws: measuring must not scroll a long draft)
    ta.style.height = 'auto';
    const all = composer.parentNode?.clientHeight || 0, rest = composer.offsetHeight - ta.offsetHeight;
    const room = all ? all * (1 - READING_SHARE) - rest : 300;
    ta.style.height = Math.max(64, Math.min(300, room, ta.scrollHeight + 2)) + 'px';
    ta.scrollTop = st;
  };
  // a question in parts, (a) (b) …: the part being answered lights up in the question while the
  // learner writes "b) …", and the parts the answer names so far are ticked (parts.js)
  // A choice question isn't repeated above the box: its cards stand whole in the conversation
  // right above, with their Send, "Not sure" and "I don't know". On the phone the copy here was cut
  // to a fifth of the screen, so the learner kept hiding it to reach the cards ("I fight with trying
  // to hide questions scrolling to choices which don't always fit", #225); at the desk four options
  // took half a 900 px window, the conversation left 370 px (#242, decision 11). So the box says the
  // question in one line (at the desk; the phone's header is enough there), "Go to question" brings
  // the cards into view, and "Your pick" says what Send sends.
  const choiceQ = !!(pend && mode === 'answer' && madeAbove(pend));
  const qBody = pend && mode === 'answer' && !qCollapsed && !choiceQ ? rich(qtext || plain(pend.text, 400), 'hl-scope', { question: true, skills: pend._skills }) : null;
  const qInThread = pend && thread?.querySelector(`[id="m-${CSS.escape(pend.id)}"] .callout-question > .callout-body`);
  if (qBody) { markParts(qBody); wireChoices(qBody, pend.id); }
  const letters = mode === 'answer' ? partsIn(qBody || qInThread) : [];
  const hadParts = !!thread?.querySelector('.qp-answering, .qp-mark.done');
  const parts = () => {
    if (!letters.length) return;
    const st = answerParts(ta.value, ta.selectionStart, letters);
    showParts([qBody, qInThread], document.activeElement === ta ? st : { mentioned: st.mentioned });
  };
  if (hadParts) showParts([thread]);   // another question's marks
  // the first character pins the answer to the question the box shows now (curPending)
  const pin = () => pinAnswer(ta.value, pend);
  requestAnimationFrame(() => { fit(); tint(); });
  // how: what the learner said to "answer or remark?" (choiceAsking): 'answer', 'remark', or not asked yet
  const sendIt = async (how = null) => {
    if (typeof how !== 'string') how = null;   // (the Send button's click event)
    if (sending) return;
    // (an upload still going: the box waits read-only, and the text is read once it is done, so
    // nothing typed meanwhile is sent half or wiped by the send)
    ta.readOnly = true;
    try { await att.ready(); if (mode === 'answer' && pend) await formReady(pend); } finally { ta.readOnly = sending === key; }
    if (sending) return;
    let text = ta.value.trim();
    const files = att.list(), withFiles = files.length ? { files } : {};
    if (mode === 'answer') {
      // a pick waiting (wireChoices): it is the answer, and what is written goes with it as the why
      const p = pend && pickedAnswer(pend.id);
      // Words on an open choice question (more than ">" lines to the tutor): ask first whether they
      // are the answer (#222, #223). Asked again until a button says, so a second press of Send is
      // never the answer by itself.
      // (no pick and only "?" lines: a question of theirs, sent as one and leaving the question open anyway)
      const sp = splitToTutor(text), words = p ? !!(sp.answer || sp.asks.length) : !!sp.answer;
      if (words && !how && pend && !wd && pickable(pend.id) && choiceOf(pend.text)) { choiceAsking = { key, q: pend.id, text }; drawComposer(true); return; }
      const wrote = store.get(wordsKey(), null);
      if (words && !how && p?.form && !wd && wrote != null && wrote !== pend.id) { choiceAsking = { key, q: pend.id, text }; drawComposer(true); return; }
      choiceAsking = null;
      // the equation or mark alone: the words stay, and the box goes back to the question they are for
      if (how === 'alone') {
        if (await doSend('answer', p.text, { replyTo: pend.id, ...p.extra }, null, 'choice')) { unpick(pend.id); choicesChanged(); if (boxQs().some(q => q.id === wrote)) pickQuestion(wrote, false); }
        return;
      }
      // a remark: sent as a question of theirs, the question stays open (and the pick, not sent, stays)
      if (how === 'remark') { await doSend('ask', text, withFiles, ta, key); return; }
      if (p) { if (await doSend('answer', text ? `${p.text}\n\n${text}` : p.text, { replyTo: pend.id, ...p.extra, ...withFiles }, ta, key)) { unpick(pend.id); choicesChanged(); } return; }
      const away = pend ? null : draftAway(), to = pend?.id || away?.id;
      if (text || files.length) await doSend('answer', text, { ...(to ? { replyTo: to } : {}), ...(away?.track && app.d.tracks?.open ? { track: away.track } : {}), ...withFiles }, ta, key);
      return;
    }
    if (!text && !quote && !files.length) return;
    const extra = { ...withFiles };
    if (quote) { text = quote.text.split('\n').map(l => '> ' + l).join('\n') + '\n\n' + (text || t('Can you explain this part?')); extra.quote = quote.id; }
    await doSend('ask', text, extra, ta, key);
  };
  // what the box's own listeners (textBox) do: this draw's, as the question and the mode stand now
  // A child sends with the button only (config.json "audience": "child"): a nine-year-old lost the
  // end of a long story to a key combination he didn't mean, and a keyboard shortcut is not what a
  // child misses. The shortcut says where the button is instead of sending (a row of its own above
  // the footer, like a send error: beside the button it squeezed the quick buttons and, in a narrow
  // window, pushed the button out of the box); the text and the caret stay as they were. The adult
  // who set it up can give the shortcut back at the computer (config.json "childSendKey": true,
  // SEND_KEY; app/store.js sendKey): a child asked for it, 2026-12-06.
  const sendHint = () => {
    const b = composer.querySelector('.send-btn');
    if (!b || b.disabled || composer.querySelector('.send-hint')) return;
    b.closest('.box-f').before(h('div', { class: 'send-hint', role: 'status', text: t('To send, click the “{label}” button.', { label: b.textContent.trim() }) }));
    b.classList.add('hinted');
  };
  const unhint = () => { if (composer.querySelector('.send-hint')) { composer.querySelector('.send-hint').remove(); composer.querySelector('.send-btn')?.classList.remove('hinted'); } };
  // (send: what a choice card's Send and the key use; the key alone is turned into the hint, textBox)
  ta._c = { tint, parts, send: sendIt, hint: sendHint,
    input: () => { if (store.get(key, '') !== ta.value) { store.set(key, ta.value); pin(); } fit();   // (measured again, refit, is not written in)
      parts(); tint(); unhint(); if (sendError) { sendError = ''; composer.querySelector('.send-error')?.remove(); }
      if (choiceAsking) { choiceAsking = null; composer.querySelector('.choice-ask')?.remove(); } } };
  // "Answer or remark?" (sendIt): the words as they were when Send was pressed, for this question
  const asking = mode === 'answer' && pend && choiceAsking?.key === key && choiceAsking.q === pend.id && choiceAsking.text === ta.value.trim() ? choiceAsking : null;
  if (!asking) choiceAsking = null;
  const askPick = asking && pickedAnswer(pend.id);   // (its buttons keep the keyboard up on a phone: keepKeys)
  const askRow = askPick?.form ? h('div', { class: 'choice-ask', role: 'group', 'aria-label': t('Send these words with it?') },
    h('div', { class: 'ca-text' }, h('b', { text: t('Send these words with your answer above?') }), h('span', { text: ' ' + t('You wrote them for another question.') })),
    h('div', { class: 'ca-btns' },
      h('button', { type: 'button', class: 'btn ca-alone', onclick: () => sendIt('alone'), ...keepKeys }, t('Only the answer above')),
      h('button', { type: 'button', class: 'btn ca-answer', onclick: () => sendIt('answer'), ...keepKeys }, t('Send both')))) : asking ? h('div', { class: 'choice-ask', role: 'group', 'aria-label': t('Answer or remark?') },
    h('div', { class: 'ca-text' }, askPick
      ? h('b', { text: askPick.extra.idk ? t('Send “I don’t know” with these words?') : t('Send {pick} with these words as your why?', { pick: askPick.label }) })
      : h('b', { text: t('Are these words your answer to “{q}”?', { q: choiceStem(pend, 70) }) }),
      h('span', { text: askPick ? t(' Or ask first: the words go to the tutor, your pick waits and the question stays open.') : t(' Or a remark: the words go to the tutor and the question stays open for a pick.') })),
    h('div', { class: 'ca-btns' },
      h('button', { type: 'button', class: 'btn btn-primary ca-answer', onclick: () => sendIt('answer'), ...keepKeys }, askPick ? (askPick.extra.idk ? t('Send: I don’t know') : t('Send {pick}', { pick: askPick.label })) : t('Yes, my answer')),
      h('button', { type: 'button', class: 'btn btn-ask ca-remark', onclick: () => sendIt('remark'), ...keepKeys }, askPick ? t('Ask first') : t('No, a remark')))) : null;
  const modeBtn = (m, label, ic, title) => h('button', { class: `mode-${m}` + (mode === m ? ' on' : ''), title, onclick: () => { if (mode !== m) { setMode(m); drawComposer(); $('#composer textarea')?.focus(); } } }, icon(ic), label);
  const regions = [
    h('div', { class: 'box-h' },
      one ? whatEl : h('div', { class: 'seg mode-seg' },
        modeBtn('answer', pend ? t('Answer|tab') : t('Reply'), 'send', t('Answer the open question: it closes it and the tutor grades it  (a)')),
        modeBtn('ask', t('Ask'), 'ask', t('A side question or "tell me more": the open question stays open  (q)'))),
      trackBar,
      subEl,
      ttChip,
      h('span', { class: 'spacer' }),
      // (with the question shown below, the way back to its message is on the question itself)
      // (on a phone with the question's copy hidden, the eye beside it is the way to it: both left the
      // header two rows high at 390 px, and the question is a few lines up anyway)
      pend && (mode !== 'answer' || (qCollapsed && !phoneLayout()) || choiceQ) ? h('button', { class: 'btn btn-tiny goq', title: t('Scroll the conversation back to the message that asked the question'), onclick: () => revealQuestion(pend.id) }, icon('up'), t('Go to question')) : null,
      // (on a phone its eye alone, so the header is one row at 390 px: phone.css, #234)
      pend && mode === 'answer' && !choiceQ ? h('button', { class: 'btn btn-tiny hideq', 'aria-label': qCollapsed ? t('Show question') : t('Hide question'), title: t('Show/hide the question text here'), onclick: () => { store.set('qcollapsed', !qCollapsed); drawComposer(); } },
        icon(qCollapsed ? 'eye' : 'eyeoff'), h('span', { class: 'hq-label', text: qCollapsed ? t('Show question') : t('Hide question') })) : null,
      h('button', { class: 'icon-btn hide-composer', id: 'hideComposer', title: t('Hide the input in the corner, for reading  (Esc · a / q bring it back)'), onclick: hideComposer }, icon('chevd'))),
    // the question is shown only while answering it: an Ask is about something else, and the
    // question text would take the room its writer needs (it stays one click away: Go to question)
    mode === 'answer' ? strip : null,
    mode === 'answer' && wd ? h('div', { class: 'q-withdrawn-note', role: 'status' },
      h('span', { class: 'badge badge-withdrawn', text: t('withdrawn') }),
      h('span', { class: 'qw-text', text: t('The tutor withdrew this question after you began your answer{note}. Sent, it still goes to this question.', { note: wd.note ? ` (${wd.note})` : '' }) }),
      qs.length ? h('button', { class: 'btn btn-tiny', id: 'qwMove', title: t('Your text stays; it then answers the question that is open now'), onclick: () => pickQuestion(curOpen(qs).id, false) }, t('Answer the open question instead')) : null) : null,
    // (a choice question at the desk: its words, one line; the cards are in the message, Go to question)
    choiceQ && !phoneLayout() ? h('div', { class: 'box-q1', 'data-q': pend.id, title: choiceStem(pend, 400) },
      mg ? h('span', { class: 'thread-mark t-' + trackOf(pend), title: t('Thread {t}', { t: trackOf(pend).toUpperCase() }), text: trackOf(pend).toUpperCase() }) : null,
      h('span', { class: 'box-q1-t', text: choiceStem(pend, 200) })) : null,
    pend && mode === 'answer' && !qCollapsed && !choiceQ ? h('div', { class: 'box-q', 'data-q': pend.id },
      h('button', { class: 'q-jump', id: 'qJump', title: t('Scroll the conversation back to the message that asked this'), onclick: () => revealQuestion(pend.id) }, icon('up'),
        mg ? h('span', { class: 'thread-mark t-' + trackOf(pend), title: t('Thread {t}', { t: trackOf(pend).toUpperCase() }), text: trackOf(pend).toUpperCase() }) : null, h('span', { text: t('in the conversation') })),
      qBody) : null,
    // the pick that goes with this answer, and the way to take it back (to write one's own instead)
    picked ? h('div', { class: 'quote-chip pick-chip' }, h('span', { class: 'muted small', text: picked.form ? t('Your answer:') : t('Your pick:') }), picked.form ? h('span', { class: 'quote-text form-chip md', html: picked.html }) : h('span', { class: 'quote-text', text: plain(picked.text.replace(/\n\n/g, ' · '), 160) }),
      h('button', { class: 'icon-btn', id: 'pickClear', title: picked.form ? t('Take it back') : t('Take the pick back (to write your own answer instead)'), onclick: () => { unpick(pend.id); choicesChanged(); } }, icon('close'))) : null,
    mode === 'ask' && quote ? h('div', { class: 'quote-chip' }, h('span', { class: 'muted small', text: t('About {id}:', { id: shortId(quote.id) }) }), h('span', { class: 'quote-text', text: t('“{text}”', { text: plain(quote.text, 140) }) }),
      qt ? h('button', { type: 'button', class: 'btn btn-tiny quote-to', id: 'quoteTo', title: t('Your question goes to thread {t}. Click to ask it in thread {o} instead', { t: qt.toUpperCase(), o: otherTrack(qt).toUpperCase() }),
        onclick: () => { quote.track = otherTrack(qt); keepQuote(); drawTrackBar(); drawComposer(true); } }, t('goes to thread'), h('span', { class: 'thread-mark t-' + qt, text: qt.toUpperCase() })) : null,
      h('button', { class: 'icon-btn', title: t('Remove quote'), onclick: dropQuote }, icon('close'))) : null,
    sendError ? h('div', { class: 'send-error pop-warn', role: 'alert', text: sendError }) : null,
    ...draftRows(key, pend),
    att.tray,
  ].filter(Boolean);
  const foot = h('div', { class: 'box-f' },
      h('div', { class: 'quick' },
        // each sends its message to the tutor as it is pressed (#302): one spark and a frame for the
        // seven of them; what is outside the frame (Two threads, Find term) sends nothing by itself
        h('div', { class: 'quick-ask', role: 'group', 'aria-label': t('Sends a message to the tutor') },
          h('span', { class: 'quick-cap', title: t('Each of these sends a message to the tutor as you press it; what you wrote in the box stays there') }, tutorMark(), h('span', { class: 'cap-l', text: t('Asks the tutor') })),
          ...QUICK.map(q => q ? h('button', { class: 'btn btn-small', title: q[3] + ' · ' + t('Sends a message to the tutor'), onclick: () => quickAction(q[1]) }, icon(q[2]), h('span', { class: 'lbl', text: q[0] })) : h('span', { class: 'sep' }))),
        // one thread open: the second one is a click away (and what it is for, in the panel)
        tk ? null : h('button', { class: 'btn btn-small btn-exp', id: 'twoThreadsBtn', onclick: ev => toggleTracksPop(ev.currentTarget),
          title: tracksTip() + t(' One thread is open now: click to open the second, or to keep one.') }, icon('threads'), h('span', { class: 'lbl', text: t('Two threads') })),
        // not a message to the tutor like its neighbours: a tool for the text being written
        app.topic.glossary.length ? h('span', { class: 'sep' }) : null,
        app.topic.glossary.length ? h('button', { class: 'btn btn-small find-term', id: 'findTermBtn', onmousedown: ev => ev.preventDefault(),
          onclick: () => findTerm(ta, [app.topic.meta.focus, ...(pend?._skills || [])].filter(Boolean)),
          title: t('Forgot the word? Find a glossary term by part of its name or by what it does, and put it in your text  (Ctrl+Space)') }, icon('book'), h('span', { class: 'lbl', text: t('Find term') })) : null),
      att.button,
      busy ? h('button', { class: 'btn send-btn', disabled: true }, h('span', { class: 'dots' }, h('i'), h('i'), h('i')), t('Sending…'))
      // (a phone: the text keeps the focus, so the keyboard stays up and the buttons it hides, phone.css,
      // don't come back under the finger between its press and the click, moving Send away from it)
      : h('button', { class: 'btn send-btn', onclick: sendIt, onmousedown: ev => { if (phoneLayout()) ev.preventDefault(); }, onpointerdown: ev => { if (phoneLayout()) ev.preventDefault(); }, title: ((mode === 'ask' ? t('Send the side question  ') : one ? t('Send: an answer closes the question and the tutor grades it; questions of yours alone leave it open  ') : pend ? t('Closes the question; the tutor grades it  ') : t('Send  ')) + (SEND_KEY ? MOD + '↵' : '')).trim() },
        sendLabel, SEND_KEY ? h('kbd', { text: MOD + '↵' }) : null));
  // the grip stays the same element: a redraw (a reply arriving) during a drag must not end it
  const g = composer.querySelector(':scope > .composer-grip') || grip();
  if (reuse) {
    // everything around the text box is new; the box stays in the page, with its focus, caret,
    // undo history and whatever is being composed in it
    old.className = `box box-${mode}`;
    for (const c of [...old.children]) if (c !== wrap) c.remove();
    wrap.before(...regions); wrap.after(...[askRow, foot].filter(Boolean));
    const inner = old.parentNode, wb = welcomeBack();
    for (const c of [...inner.children]) if (c !== old) c.remove();
    if (wb) inner.prepend(wb);
    for (const c of [...composer.children]) if (c !== g && c !== inner) c.remove();
  } else {
    for (const c of [...composer.children]) if (c !== g) c.remove();
    composer.append(h('div', { class: 'composer-inner' }, welcomeBack(), h('div', { class: `box box-${mode}` }, ...regions, wrap, ...[askRow, foot].filter(Boolean))));
  }
  att.wire(composer.querySelector(':scope > .composer-inner > .box'));   // (once per box: it is kept across redraws)
  what();
  if (hinted) sendHint();
  if (g.parentNode !== composer) composer.prepend(g);
  parts();
  if (keepFocus && active && document.activeElement?.id !== active) {
    const n = document.getElementById(active);
    n?.focus();
    if (n && caret && 'setSelectionRange' in n) { n.setSelectionRange(caret[0], caret[1]); n.scrollTop = caret[2]; }
  }
}
// ---------------------------------------------------------------- drafts from another machine (drafts.js, #304)
// The passage a half-written question is about: back in the box with it, unless that would take an answer half-written here out of sight
function takeUpQuote() {
  if (quote) return;
  const q = store.get(quoteKey(), null), ask = draftKey('ask');
  if (!q || !app.d.byId.has(q.id)) return;
  if (!store.get(ask, '').trim()) { if (isMine(ask)) store.del(quoteKey()); return; }
  if (isMine(ask) || !store.get(draftKey('answer'), '').trim()) quote = { slug: app.topic.slug, ...q };
}
onDrafts((id, what) => {
  const m = /^(?:(pick|form)|draft:(?:answer|ask)):([^:]+)/.exec(id);
  if (m?.[1] && m[2] === app.topic?.slug && what === 'adopted') { reloadForms(); picksOf = null; }   // (read again, whatever view is open)
  if (!m || m[2] !== app.topic?.slug || app.view !== 'learn' || !composer?.isConnected || !thread) return;
  if (m[1]) { if (what === 'adopted') wireChoices(thread); }
  else if (what === 'adopted') {
    // (the passage as the draft has it now: another one, another thread for it, or none)
    if (id === draftKey('ask')) { const q = store.get(quoteKey(), null); if (quote) quote = q && { slug: app.topic.slug, ...q }; else takeUpQuote(); }
    if (id === draftKey('answer')) { if (!filled(id)) pinAnswer('', curPending()); markPending(); }
  }
  drawTrackBar(); drawComposer(true);
});
// a file alone is an answer too: to the question on screen when it was added
onAttached(key => { if (app.topic && app.view === 'learn' && mode === 'answer' && key === draftKey('answer') && !draftTo(merged() ? null : curTrack())) { const q = curPending(); setPin(curTrack(), { id: q?.id || '', auto: true, track: curTrack() || 'a' }); } });
// words put at the end of the box as typed input (undo takes them back)
function addToBox(text) {
  const ta = $('#composer textarea');
  if (!ta || !text) return;
  const add = joined(ta.value, text).slice(ta.value.replace(/\s+$/, '').length);
  if (!add) return;
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(ta.value.trim() ? ta.value.replace(/\s+$/, '').length : 0, ta.value.length);
  let done = false;
  try { done = document.execCommand('insertText', false, add); } catch {}
  if (!done) { ta.setRangeText(add, ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
}
// The rows between the question and the text: what else was written for this box on another machine,
// or for a box this page doesn't show (a phone has thread B's own, the desk one for both threads).
function draftRows(key, pend) {
  if (sending) return [];
  const empty = () => !store.get(key, '').trim() && !store.get('att:' + key, []).length;
  const use = v => {
    if (empty()) { putDraft(key, v); if (mode === 'answer') pinAnswer(v.text, curPending()); else if (v.quote && !quote) quote = { slug: app.topic.slug, ...v.quote }; drawComposer(true); return; }
    const files = store.get('att:' + key, []), more = (v.files || []).filter(f => !files.some(x => x.name === f.name));
    if (more.length) store.set('att:' + key, [...files, ...more]);
    addToBox((v.quote && v.quote.id !== quote?.id ? jotLine(v.quote.text) : '') + v.text);
    if (more.length) drawComposer(true);
  };
  const rows = keptRows(key, use), tk = curTrack();
  // an answer in another form (an equation, a mark) made there and here
  const f = pend && mode === 'answer' && answerForm(pend), fid = f && `form:${app.topic.slug}:${pend.id}`;
  if (f) rows.push(...keptRows(fid, v => { putDraft(fid, v); reloadForms(); wireChoices(thread); drawComposer(true); }, { label: v => { try { return { html: md(f.F.text(v.value, pend)) }; } catch { return t('an answer'); } }, action: t('Use it instead') }));
  // begun for a question that isn't in this box (draftAway): said, and sent there all the same
  const to = mode === 'answer' ? draftAway() : null, o = to?.track;
  if (to && tk && !merged() && o === otherTrack(tk)) rows.push(noteRow(t('Begun for thread {t}: sent from here, it goes there.', { t: o.toUpperCase() }), '',
    small(t('Take them there'), t('Moves the text to that thread’s box and goes there'), () => { moveDraft(key, rawDraftKey('answer', o)); switchTrack(o); })));
  else if (to) rows.push(noteRow(t('Begun for a question that isn’t on this page yet: it goes to that one.'), ''));
  for (const [id, label] of otherBoxes(key, empty())) {
    const x = store.get(id, '').replace(/\s+/g, ' ').trim(), q = store.get('quoted:' + id, null);
    rows.push(noteRow(label, (q ? '“' + plain(q.text, 40) + '”: ' : '') + (x || t('a file')), small(t('Put it here'), t('What is in the box stays; this is added to it'), () => {
      if (q && !quote && app.d.byId.has(q.id)) {
        const ask = draftKey('ask');
        if (id !== ask) moveDraft(id, ask);   // (thread B's own, where both share a box: the question comes with its passage)
        quote = { slug: app.topic.slug, ...q }; keepQuote();
        drawTrackBar(); drawComposer(true); $('#composer textarea')?.focus(); return; }
      const asks = !q && id.startsWith('draft:ask:') && mode === 'answer', text = store.get(id, '');
      moveDraft(id, key, (q && quote ? jotLine(q.text) : '') + (asks ? asAsks(text) : text)); if (mode === 'answer') pinAnswer(store.get(key, ''), curPending()); drawComposer(true);
    }, 'kd-use')));
  }
  return rows;
}
function moveDraft(from, to, text = store.get(from, '')) {
  const had = filled(to), target = store.get('draftto:' + from, null);
  store.set(to, joined(store.get(to, ''), text));
  if (!had && target) store.set('draftto:' + to, target);
  moveAttached(from, to); store.set(from, ''); store.del('quoted:' + from);
}
// -> [[draft id, what to call it]]: unsent words from another machine in a box that isn't on screen here
function otherBoxes(key, empty) {
  const open = app.d.tracks?.open, out = [], add = (id, label) => { if (id !== key && !out.some(x => x[0] === id) && !isMine(id) && (store.get(id, '').trim() || store.get('att:' + id, []).length)) out.push([id, label]); };
  const there = t('Written on another device:');
  if (merged() || !open) { add(rawDraftKey('answer', 'b'), there); add(rawDraftKey('ask', 'b'), there); }
  // (a phone in its own line, its box empty: one row for what waits at the desk)
  else if (phoneLine() && curTrack() === 'b' && empty) add(rawDraftKey('answer', null), there);
  if (oneBox() && !quote) add(draftKey('ask'), t('A question begun on another device:'));
  return out;
}
// The text box, made once per draft (drawComposer keeps it across redraws). Its listeners call
// what the latest draw left in ta._c, so they act on the question and the mode as they are now.
function textBox(key) {
  const ta = h('textarea', { class: 'input', rows: 3, 'data-key': key });
  ta._back = h('div', { class: 'ta-back', 'aria-hidden': 'true' }, h('div', { class: 'ta-back-in' }));
  ta.value = store.get(key, '');
  ta.addEventListener('scroll', () => { ta._back.firstChild.style.transform = `translateY(${-ta.scrollTop}px)`; });
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (ta.isConnected && ta._back.firstChild.childElementCount) ta._c?.tint(); }).observe(ta);
  // glossary terms while writing (complete.js); first, so a key its list takes doesn't also reach the box
  attachComplete(ta, () => app.topic.glossary);
  for (const ev of ['keyup', 'click', 'focus', 'blur', 'select']) ta.addEventListener(ev, () => ta._c?.parts());
  ta.addEventListener('input', () => ta._c?.input());
  ta.addEventListener('keydown', ev => {
    if (isSendKey(ev)) { ev.preventDefault(); if (SEND_KEY) ta._c?.send(); else ta._c?.hint(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); hideComposer(); }
  });
  return ta;
}
// the hidden input: two buttons in the corner, saying whether a question waits or a draft is kept
function cornerButtons(pend) {
  if (pend && app.d.withdrawn?.has(pend.id)) pend = null;   // (a draft kept on a withdrawn question: nothing waits)
  // (a quote just jotted from the conversation shows on the button it went to: jot, below)
  const draftTag = m => (m === 'answer' || !oneBox()) && store.get(draftKey(m), '').trim() ? h('span', { class: 'corner-draft' + (jotted === m ? ' jotted' : ''), title: t('What you wrote is kept here'), text: t('draft') }) : null;
  setTimeout(() => { jotted = null; }, 0);
  const b = (m, label, ic, title, ...extra) => h('button', { class: `btn corner-btn corner-${m}`, title, onclick: () => openComposer(m) }, icon(ic), label, ...extra);
  return h('div', { class: 'corner-btns' },
    b('answer', pend ? t('Answer|tab') : t('Reply'), 'compose', (pend ? t('A question is waiting. ') : '') + t('Show the input  (a)'),
      pend ? h('span', { class: 'corner-dot', title: t('A question is waiting') }) : null, draftTag('answer')),
    b('ask', t('Ask'), 'ask', oneBox() ? t('Ask a question of yours: begins a "?" line in the box  (q)') : t('Ask a side question  (q)'), draftTag('ask')));
}
// "Welcome back": after a gap, the learner decides whether they want a recap (the tutor doesn't post
// one unasked). Hidden after a short gap, once used or dismissed, or while a reply is pending.
function welcomeBack() {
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
    try { await send('action', text, open ? { track: 'b' } : {}); sendError = ''; }
    catch (e) { expecting = null; sendError = t('Not sent (“{text}”): {error}', { text: ts(text).slice(0, 60), error: ts(e.message) }); }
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
// Drag the composer's top edge to make it taller; double-click returns to automatic size.
function setComposerH(px, fit = true) {
  const max = Math.max(200, ($('.learn')?.clientHeight || innerHeight) - 140);
  if (!px) { composer.classList.remove('sized'); composer.style.height = ''; }
  else { composer.classList.add('sized'); composer.style.height = Math.min(max, Math.max(190, px)) + 'px'; }
  if (fit) refit();
}
function grip() {
  const g = h('div', { class: 'composer-grip', title: t('Drag to resize · double-click for automatic size') });
  g.addEventListener('pointerdown', ev => {
    ev.preventDefault(); g.setPointerCapture(ev.pointerId);
    const y0 = ev.clientY, h0 = composer.offsetHeight;
    document.body.classList.add('resizing-v');
    const move = e => setComposerH(h0 + (y0 - e.clientY));
    const up = () => {
      g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up);
      document.body.classList.remove('resizing-v');
      store.set('composerH', composer.offsetHeight); refit();
    };
    g.addEventListener('pointermove', move); g.addEventListener('pointerup', up);
  });
  g.addEventListener('dblclick', () => { store.set('composerH', 0); setComposerH(0); refit(); });
  return g;
}
function refit() { for (const t of composer.querySelectorAll('textarea')) t.dispatchEvent(new Event('input')); }
// While a message is on its way its text stays in the box (read-only, "Sending…"), and the draft
// stays saved until the server has it: a send that fails or hangs never loses what was written.
let sending = null, sendError = '';
async function doSend(kind, text, extra, box, key) {
  if (sending) return false;
  const tk = extra?.quote ? boxTrack() : extra?.track || curTrack();
  sending = key; sendError = '';
  drawComposer(true);
  expectReply(tk);   // (before the await: the reply may come before the send's own answer does)
  // one conversation: the other thread's reply the learner hasn't seen is shown after this send
  // (afterSend), and then their own reply isn't awaited any more (as when the tab switched)
  afterSendTo = null;
  const next = merged() && !staying() ? unseenReply(otherTrack(tk)) : null;
  if (next) { expecting = null; afterSendTo = { slug: app.topic.slug, id: next.id, until: Date.now() + 5000 }; }
  // (an answer with "Stay here" on at the desk: they wait here for its reply, so the other thread's
  // question doesn't hold it for their next send: journal.js queueState, #232. The phone has its own rules.)
  const stay = tk && kind === 'answer' && !phoneLine() && staying();
  const from = draftSending(key);
  try { await send(kind, text, { ...extra, ...(from ? { draft: from } : {}), ...(tk ? { track: tk } : {}), ...(stay ? { stay: true } : {}) }); }
  catch (e) {
    expecting = null; afterSendTo = null; sendingDone(key);
    sending = null; sendError = t('Not sent: {error} Your text is still here; send it again when the server is back.', { error: ts(e.message) });
    drawComposer(true);
    return false;
  }
  sending = null;
  if (extra?.quote) { store.del(quoteKey()); quote = null; }
  store.set(key, '');
  clearAttached(key);
  store.del('draftto:' + key); store.del('wordsfor:' + key);   // (for what was sent; the next words say their own)
  sendingDone(key);
  // sent: the next answer goes to the question shown then (one conversation with "Stay here": to
  // this thread's next question, so the box doesn't go over to the other thread)
  // (only questions of theirs, or only a note: it answered nothing, so the box stays on its question)
  const sp = kind === 'answer' ? splitToTutor(text) : null, answered = !!sp && (!!sp.answer || !!extra?.files?.length || (!sp.asks.length && !sp.toTutor));   // (with files it is an answer: journal.js noteOnly)
  if (answered) { store.set(pickKey(tk), merged() && staying() ? { id: '', auto: false, track: tk } : null); markPending(); }
  drawComposer(true);
  afterSend(tk);
  return true;
}
// Two threads: the tutor now writes this thread's reply. If the other thread has something to
// read (a reply that came while the learner was here, or its open question), go there. Otherwise
// they stay, and if a review question was held ready here it is on screen already (onEntries).
function expectReply(tk) { if (app.topic) expecting = { slug: app.topic.slug, track: tk || null }; }
let afterSendTo = null;   // { slug, id, until }: one conversation, the reply shown after a send
// a thread's reply the learner hasn't seen: the first tutor message after their last message there
function unseenReply(tk) {
  if (trackState(tk).key !== 'ready') return null;
  const J = ordered().filter(e => lessonEntry(e) && trackOf(e) === tk);
  let i = J.length; while (i > 0 && J[i - 1].role === 'tutor') i--;
  return J[i] || null;
}
function afterSend(tk) {
  if (!tk || !app.d.tracks.open) return;
  // tabs: a question about a message of the other thread (from the side panel) went there, and the
  // learner stays where they are, told where it went
  if (!merged() && tk !== curTrack()) { showBarNote(t('Sent in {a}: the tutor writes that reply while you read {b}.', { a: tk.toUpperCase(), b: curTrack().toUpperCase() })); return; }
  if (staying()) return;
  const o = otherTrack(tk), st = trackState(o);
  // One conversation: the box has gone to the other thread's question by itself (the pin went
  // with the send: firstChoice). If a reply waits there that the learner hasn't seen, the view
  // goes to its start, as the tab used to; their own reply is then not awaited any more.
  // (Which reply was decided before the send: its own scroll to the bottom passes over the reply
  // and would count it as seen. onEntries shows it if the message comes back after this.)
  if (merged()) {
    if (afterSendTo?.slug === app.topic.slug && afterSendTo.until > Date.now()) scrollToStart(afterSendTo.id, true);
    drawTrackBar();
    return;
  }
  if (st.key === 'ready' || st.key === 'turn') {
    // the review question this very answer released was on screen for an instant only: not "seen"
    const l = lastLesson(tk);
    if (l?.queue && app.d.queue.includes(l)) store.set(seenKey(tk), '');
    switchTrack(o, { toReply: true, auto: true, note: t('Sent in {a}: the tutor writes that reply while you read {b}.', { a: tk.toUpperCase(), b: o.toUpperCase() }) });
  }
}
export async function quickAction(text) {
  if (RO) return;
  const tk = curTrack(), pend = curPending();
  expectReply(tk);
  try { await send('action', text, { ...(pend ? { replyTo: pend.id } : {}), ...(tk ? { track: tk } : {}) }); sendError = ''; }
  catch (e) { expecting = null; sendError = t('Not sent (“{text}”): {error}', { text: ts(text).slice(0, 60), error: ts(e.message) }); }
  drawComposer(true);
  if (app.view !== 'learn') location.hash = `#/${app.topic.slug}/learn`;
}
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
export function prefillAsk(text) {
  if (RO) return;
  // one box: a "?" line at the end of whatever is written there (the box is also the answer)
  if (oneBox() && !quote) {
    const ta = app.view === 'learn' && !store.get('composerHidden', false) && $('#answerBox');
    if (ta) { startAsk(ta, text); return; }
    const k = draftKey('answer'), d = store.get(k, '');
    store.set(k, (d && !d.endsWith('\n') ? d + '\n' : d) + '? ' + text);
    pinAnswer(store.get(k, ''), curPending());
    openComposer();
    return;
  }
  store.set(draftKey('ask'), text);
  openComposer('ask');
  setTimeout(() => { const q = $('#askBox'); if (q) { q.value = text; q.focus(); } }, 50);
}

// select text in any message -> "Ask about this"
// What is quoted is what the learner saw selected: the words. A selection that runs over a drawing
// skips its labels on screen (app.css: SVG text is not selectable), but the browser still hands them
// over as text, with the words on the buttons under it; those are taken out here, so the question
// quotes the prose and not "◀ Back Next ▶". Only when there is such a thing in the selection:
// everything else is quoted as the browser gives it.
// (a link to a term, a message, a skill is drawn as a.ref: those are words of the text and stay)
const NOT_WORDS = 'svg, button:not(.ref), input, select, textarea';
function selectedWords(sel) {
  const txt = String(sel);
  try {
    const frag = sel.getRangeAt(0).cloneContents();
    if (!frag.querySelector(NOT_WORDS)) return txt;
    for (const e of frag.querySelectorAll(NOT_WORDS)) e.remove();
    // (measured in the page, off screen: innerText gives the line breaks only for what is laid out)
    const box = h('div', { class: 'md', style: { position: 'fixed', left: '-9999px', top: '0', width: '600px', opacity: '0', pointerEvents: 'none' } });
    box.append(frag); document.body.append(box);
    const out = box.innerText.replace(/\n{3,}/g, '\n\n');
    box.remove();
    return out;
  } catch { return txt; }
}
// "Quote in my answer": the cheap way to hold a thought while reading on. The learner types their
// reply as they read, or forgets what they wanted to say by the end of the message; the selected
// words go into the draft of the box as it stands (answer or ask; nothing is sent, the mode and the
// view stay), as a line in quotation marks with the caret on the line under it for the remark.
// Several collect, each a paragraph of plain text: one that the rest of the reply answered is
// deleted like any text. Not "> …": a line begun with > is said to the tutor (splitToTutor).
// With the input hidden for reading it stays hidden: the quote waits in the draft, and the
// corner button says so.
let jotted = null;   // the mode whose corner button shows a quote just arrived
export const jotLine = text => { const t = String(text).replace(/\s+/g, ' ').trim(); return '\u201c' + (t.length > 200 ? t.slice(0, 199).trimEnd() + '\u2026' : t) + '\u201d\n'; };
function jot(text) {
  const key = draftKey(mode);
  if (sending === key) return;
  const draft = store.get(key, '');
  const add = (draft.trim() ? (draft.endsWith('\n\n') ? '' : draft.endsWith('\n') ? '\n' : '\n\n') : '') + jotLine(text);
  const ta = !store.get('composerHidden', false) && $('#composer textarea');
  if (!ta) {
    store.set(key, (draft.trim() ? draft : '') + add);
    pinAnswer(store.get(key, ''), curPending());
    jotted = mode;
    drawComposer();
    return;
  }
  // as typed input, at the end: the draft is saved, the box refits, and undo takes it back
  ta.focus({ preventScroll: true });
  if (!draft.trim()) ta.select(); else ta.setSelectionRange(ta.value.length, ta.value.length);
  let done = false;
  try { done = document.execCommand('insertText', false, add); } catch {}
  if (!done) { ta.setRangeText(add, ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
  ta.scrollTop = ta.scrollHeight;
}
let selBtn = null;
document.addEventListener('mouseup', () => setTimeout(() => {
  if (RO) return;   // (its two buttons both write: a read-only copy has neither)
  const sel = window.getSelection();
  const txt = sel && sel.rangeCount && selectedWords(sel).trim();
  selBtn?.remove(); selBtn = null;
  if (!txt || txt.length < 3) return;
  const msg = sel.anchorNode?.parentElement?.closest('.msg');
  if (!msg) return;
  const r = sel.getRangeAt(0).getBoundingClientRect();
  const done = () => { selBtn.remove(); selBtn = null; sel.removeAllRanges(); };
  const live = thread?.isConnected && thread.contains(msg);   // (a message in the session reader has no input next to it)
  const what = mode === 'ask' ? 'question' : curPending() ? 'answer' : 'reply';
  const jotText = {
    question: [t('Quote in my question'), t('Put these words in your question as a quoted line, to say something about them when you have read on. Nothing is sent, and you stay where you are reading.')],
    answer: [t('Quote in my answer'), t('Put these words in your answer as a quoted line, to say something about them when you have read on. Nothing is sent, and you stay where you are reading.')],
    reply: [t('Quote in my reply'), t('Put these words in your reply as a quoted line, to say something about them when you have read on. Nothing is sent, and you stay where you are reading.')],
  }[what];
  selBtn = h('div', { class: 'selacts' },
    h('button', { class: 'btn btn-ask btn-small selask', onmousedown: ev => ev.preventDefault(),
      onclick: () => { done(); setQuote(msg.dataset.id, txt); } }, icon('ask'), t('Ask about this')),
    live && sending !== draftKey(mode) ? h('button', { class: 'btn btn-small seljot', onmousedown: ev => ev.preventDefault(),
      title: jotText[1],
      onclick: () => { done(); jot(txt); } }, icon('compose'), jotText[0]) : null);
  document.body.append(selBtn);
  const w = selBtn.offsetWidth;
  selBtn.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  selBtn.style.top = Math.max(8, r.top - 36) + 'px';
}, 10));
