// The Learn page (learn.js): which thread is on screen, which of its entries are shown and in what
// order, which question the answer box answers, and the names its drafts are stored under. Reads the
// topic (app.d) and the browser's store, draws nothing, imports none of the page's other modules.
// Its state: the thread on screen (trackNow, changed by setTrack) and the view settings (prefs).
import { store, onPhone } from './util.js';
import { app } from './app.js';
import { trackOf, awaitingReply, shownOrder } from './journal.js';

// null when only one thread is open; else 'a' or 'b', the one on screen (remembered per topic)
// The thread on screen is this page's own: read from the store once, then changed only by
// setTrack. (Read from localStorage every time, a switch in another tab of the app changed what
// this one filtered by, under the reader.)
export const trackNow = new Map();   // topic slug -> 'a' | 'b'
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
export const pref = () => (prefs ||= { merged: store.get('threadsView', 'one') !== 'tabs' && !onPhone(), one: store.get('oneBox', true) !== false });
export function prefsChanged() { prefs = null; }
export const mergedView = () => pref().merged;
export const merged = () => !!app.d?.tracks?.open && mergedView();
export function curTrack() {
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
export const phoneLine = () => onPhone();
export const trackKey = slug => (phoneLine() ? 'phoneTrack:' : 'track:') + slug;
export const otherTrack = t => (t === 'b' ? 'a' : 'b');

// The conversation in the order it is shown. A review question prepared ahead (`post --queue`)
// is held back until its thread has nothing else open, and a reply that came while the learner had
// a question open is held until their next send; each then stands right after the entry that
// released it (usually the learner's send), not where the tutor posted it; what was never
// released is not in the conversation at all (journal.js queueState, shownOrder).
export function ordered() {
  const d = app.d;
  return d._ordered || (d._ordered = shownOrder(app.topic.journal, d.qs).slice());
}
export const moved = e => app.d.qs.after.has(e.id);
// The questions open on screen in a thread: its pending question and the review question revealed
// from the queue, if one is. Normally that is one question. Two when the tutor asks an ordinary
// question while a revealed review question is still open; then the learner can choose (the strip
// above the box, "Answer this" on the message), so neither is lost.
export function openQs(t = curTrack()) { return t ? [app.d.pendingBy[t], ...app.d.queueBy[t]].filter(Boolean) : [app.d.pending].filter(Boolean); }
// the questions the box can answer: one conversation, both threads'; else the thread's on screen
export const boxQs = () => (merged() ? [...openQs('a'), ...openQs('b')] : openQs());
// Which question the box answers is pinned while the learner writes: { id, auto }. Set by their
// own pick, or by the first character typed (auto: it goes when the text does), with id '' when
// they began with no question open. Whatever arrives meanwhile, the half-written answer goes to
// the question it was begun for (docs/design.md, "While the learner is typing").
// (one thread: the main thread's, as its draft is; one conversation: one for both, as its draft is)
export const pickKey = t => `qpick:${app.topic.slug}:${merged() ? 'm' : t || 'a'}`;
// Once something is written, the question it is for is kept with the words (`draftto:`, which goes
// with them to the learner's other machines, drafts.js), and that alone is the pin: read every time,
// so it holds whatever comes first, the draft or its question. The stored pick is for an empty box:
// emptied, by whatever way, a box forgets its question and is drawn again (draftsync.js written).
export const filled = key => !!store.get(key, '').trim() || store.get('att:' + key, []).length > 0;
export const draftTo = t => { const key = draftKey('answer', t); return filled(key) ? store.get('draftto:' + key, null) : null; };
export function setPin(t, pin) {
  store.set(pickKey(t), pin);
  const key = draftKey('answer', t), q = pin?.id && app.d.byId.get(pin.id);
  if (pin && filled(key)) store.set('draftto:' + key, { id: pin.id, track: q ? trackOf(q) : pin.track || t || 'a' });
}
export const pinOf = t => {
  const s = store.get(pickKey(t), null), p = typeof s === 'string' ? (s ? { id: s } : null) : s, to = draftTo(t);
  return to ? { id: to.id, auto: p?.id === to.id && p.auto === false ? false : true, ...(to.track ? { track: to.track } : {}) } : p;
};
// What is written is for a question (or a thread) this box doesn't show: one the page doesn't have
// yet or holds back, or, in tabs and on a phone, the other thread's. The box then shows none, says
// so (draftRows), and what is sent goes where it was meant (sendIt). -> { id, track } or null
export function draftAway(t = merged() ? null : curTrack()) {
  const to = draftTo(t), q = to?.id && app.d.byId.get(to.id);
  if (!to) return null;
  if (to.id && (!q || q._held)) return to;
  return t && !merged() && to.track === otherTrack(t) ? to : null;
}
export const curPending = () => pendingChoice().q;
// -> { q: the question the box answers or null, pinned: whether a pin decided it }
export function pendingChoice() {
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
export const curOpen = qs => (qs.length > 1 ? qs.reduce((a, b) => (ordered().indexOf(b) > ordered().indexOf(a) ? b : a)) : qs[0]);

// "Answer this" on a message: its question is open and it isn't the one in the box
export function offersAnswerThis(id) { return id !== curPending()?.id && boxQs().some(q => q.id === id); }
// the lesson exchange of a thread: the learner's messages and the tutor's replies, no app talk
export const lessonEntry = e => !e._meta && !e.imported && (e.role === 'user' ? ['answer', 'ask', 'action', 'start'].includes(e.kind) : e.role === 'tutor' && e.kind === 'message');
export function lastLesson(t) {
  const J = ordered();   // (as shown: a review question revealed after the learner's answer is the last word here)
  for (let i = J.length - 1; i >= 0; i--) if (lessonEntry(J[i]) && (!t || trackOf(J[i]) === t)) return J[i];
  return null;
}
// the tutor message the learner hasn't seen in a thread they're not looking at (stored per topic)
export const seenKey = t => `seen:${app.topic.slug}:${t}`;

export const shown = e => ['message', 'answer', 'ask', 'action', 'start', 'meta', 'level', 'session'].includes(e.kind);
// with two threads open, the conversation shows the current one (app talk and dividers in both)
export const visible = e => {
  if (!shown(e) || e._held) return false;   // (_held: a review question not revealed yet)
  if (merged()) return true;   // (one conversation: both threads, in time order)
  const t = curTrack();
  if (!t || e.kind === 'meta' || e._meta || trackOf(e) === t) return true;
  return e.kind === 'session' && (t === 'a' || e.ts >= app.d.tracks.since);   // b began when the threads opened
};

export const rawDraftKey = (m, t) => `draft:${m}:${app.topic.slug}${t === 'b' ? ':b' : ''}`;
export const draftKey = (m, t = curTrack()) => rawDraftKey(m, merged() ? null : t);
// The question the words in the box were written for. The text stays when the box goes to another
// question, so an equation or a mark made there would take those words along as its own (sendIt asks).
export const wordsKey = () => `wordsfor:${draftKey('answer')}`;
