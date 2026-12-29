// The Learn page (learn.js): the line under the conversation: the tutor is writing, a message waits,
// a reply is held, nothing is waiting. Its state: since when a message has been queued (queuedSince).
import { h } from './util.js';
import { icon, tutorMark } from './icons.js';
import { app, revealHeld } from './app.js';
import { trackOf, awaitingReply } from './journal.js';
import { handoff } from './tutor.js';
import { RO } from './readonly.js';
import { t, tn } from './i18n.js';
import { thread, shownTo, switchTrack } from './learn.js';
import { merged, curTrack, phoneLine, ordered, openQs, otherTrack } from './learn-threads.js';
import { trackState } from './learn-bar.js';

// What happens to the learner's last message here, from the server's view: still in the queue
// (status.inbox), picked up and being answered (phase "thinking"), or answered. Nothing is shown
// once it's answered, or once the tutor took it and went back to listening without a reply here
// (it answered in the other thread, say): dots that never end read as "lost".
let queuedSince = new Map();
const sinceText = ts => { const m = Math.round((Date.now() - Date.parse(ts)) / 60e3); return m < 1 ? t('just now') : m === 1 ? t('a minute ago') : m < 90 ? tn(m, '{n} minutes ago', '{n} minutes ago') : tn(Math.round(m / 60), '{n} hours ago', '{n} hours ago'); };
export function drawTyping() {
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
