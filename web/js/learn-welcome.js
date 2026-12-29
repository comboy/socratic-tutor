// The Learn page (learn.js): the row above the box: "Welcome back" after a gap, and on the phone what
// to ask the tutor for. Its state: an ask from that row on its way (phoneAsking).
import { h, store, skillById } from './util.js';
import { icon, tutorMark } from './icons.js';
import { app, send } from './app.js';
import { awaitingReply, isSend } from './journal.js';
import { t, tn, ts } from './i18n.js';
import { phoneLine } from './learn-threads.js';
import { expectReply, expectNone } from './learn-place.js';
import { quickAction, setSendError } from './learn-send.js';
import { drawComposer, composer } from './learn-composer.js';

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
const PHONE_ASKS = {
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
export function refreshPhoneBar() {
  if (!composer || !phoneLine() || !app.topic) return;
  const was = composer.querySelector('#phoneBar'), now = phoneBar();
  const sig = n => (n ? n.className + '|' + n.textContent : '');
  if (sig(was) === sig(now)) return;
  if (was && now) was.replaceWith(now);
  else if (was) was.remove();
  else composer.querySelector(':scope > .composer-inner, .composer-corner')?.prepend(now);
}
let phoneAsking = false;
