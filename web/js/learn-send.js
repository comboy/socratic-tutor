// The Learn page (learn.js): sending. The box's message (doSend), a button's (quickAction), and where
// the learner is taken after it (afterSend). Its state: the draft on its way (sending), why the last
// send failed (sendError), and the other thread's reply to show after this one (afterSendTo).
import { store } from './util.js';
import { app, send } from './app.js';
import { trackOf, splitToTutor } from './journal.js';
import { clearAttached } from './attach.js';
import { RO } from './readonly.js';
import { sending as draftSending, sendingDone } from './drafts.js';
import { t, ts } from './i18n.js';
import { markPending, switchTrack } from './learn.js';
import { curTrack, merged, otherTrack, phoneLine, pickKey, ordered, lessonEntry, lastLesson, seenKey, curPending } from './learn-threads.js';
import { expectReply, expectNone, scrollToStart } from './learn-place.js';
import { staying, trackState, showBarNote, drawTrackBar } from './learn-bar.js';
import { boxTrack, quoteSent } from './learn-drafts.js';
import { drawComposer } from './learn-composer.js';

// While a message is on its way its text stays in the box (read-only, "Sending…"), and the draft
// stays saved until the server has it: a send that fails or hangs never loses what was written.
export let sending = null;
export let sendError = '';
export function setSendError(text = '') { sendError = text; }
// "Stay here" on at the desk, said with each message: the tutor keeps to that thread too (app/cli/wait.js,
// #327), and the other thread's question doesn't hold the reply to an answer for their next send
// (journal.js queueState, #232). A question sent to the other thread (a quote from there) names the
// thread they stay in. The phone has its own rules. -> true, "a"/"b", or null
function stays(tk, kind) {
  if (!tk || phoneLine() || !staying()) return null;
  return kind === 'answer' || tk === curTrack() ? true : curTrack();
}
export async function doSend(kind, text, extra, box, key) {
  if (sending) return false;
  const tk = extra?.quote ? boxTrack() : extra?.track || curTrack();
  sending = key; sendError = '';
  drawComposer(true);
  expectReply(tk);   // (before the await: the reply may come before the send's own answer does)
  // one conversation: the other thread's reply the learner hasn't seen is shown after this send
  // (afterSend), and then their own reply isn't awaited any more (as when the tab switched)
  afterSendTo = null;
  const next = merged() && !staying() ? unseenReply(otherTrack(tk)) : null;
  if (next) { expectNone(); afterSendTo = { slug: app.topic.slug, id: next.id, until: Date.now() + 5000 }; }
  const stay = stays(tk, kind);
  const from = draftSending(key), was = store.get(key, '');
  try { await send(kind, text, { ...extra, ...(from ? { draft: from } : {}), ...(tk ? { track: tk } : {}), ...(stay ? { stay } : {}) }); }
  catch (e) {
    expectNone(); afterSendTo = null; sendingDone(key);
    sending = null; sendError = t('Not sent: {error} Your text is still here; send it again when the server is back.', { error: ts(e.message) });
    drawComposer(true);
    return false;
  }
  sending = null;
  if (extra?.quote) quoteSent();
  if (store.get(key, '') === was) { store.set(key, ''); clearAttached(key); }   // (written on in another tab meanwhile: that stays)
  sendingDone(key, true);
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

export let afterSendTo = null;   // { slug, id, until }: one conversation, the reply shown after a send
export function dropAfterSend() { afterSendTo = null; }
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
  const stay = /^two threads:/.test(text) ? null : stays(tk, 'action');   // (folding the second thread is no staying in one)
  expectReply(tk);
  try { await send('action', text, { ...(pend ? { replyTo: pend.id } : {}), ...(tk ? { track: tk } : {}), ...(stay ? { stay } : {}) }); sendError = ''; }
  catch (e) { expectNone(); sendError = t('Not sent (“{text}”): {error}', { text: ts(text).slice(0, 60), error: ts(e.message) }); }
  drawComposer(true);
  if (app.view !== 'learn') location.hash = `#/${app.topic.slug}/learn`;
}
