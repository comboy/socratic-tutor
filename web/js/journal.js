// Journal helpers shared by the UI (util.js) and the CLI/server (app/store.js, via require). No DOM.

import { formOf } from './forms.js';

// App talk ("About the app"): kept in the journal, but out of the learning record (wiki, session
// pages, stats, `msgs`, `resume`). An entry is meta when
//  - it says so: "meta": true (the learner's "About the app" message, kind "meta", or a tutor
//    reply posted with `bin/learn post --meta`),
//  - it is a tag entry itself (kind "tag": bookkeeping), or
//  - a tag entry { kind: "tag", tag: "meta", ids: [...] } names it (`bin/learn meta <id>…`), and
//    no later one with "off": true takes it back. Tags are appended; entries are never rewritten.
//  - it is a message of the learner that was only instructions to the tutor (noteOnly, below):
//    it has no answer or question in it, so it is not part of the lesson either.
export function metaIds(J) {
  const out = new Set();
  for (const e of J) {
    if (e.meta === true || e.kind === 'tag' || noteOnly(e)) out.add(e.id);
    if (e.kind === 'tag' && e.tag === 'meta') for (const id of e.ids || []) { if (e.off) out.delete(id); else out.add(id); }
  }
  return out;
}

// Personal health content in the learner's own messages (their illnesses, medication, supplements;
// docs/formats.md, ":::private"): a tag entry { kind: "tag", tag: "private", ids } names them
// (`bin/learn private <id>…`), "off": true takes it back. Nothing on screen changes; a view of
// their learning shown to others leaves these out (and, in any text, the :::private blocks:
// markup.js withoutPrivate).
export function privateIds(J) {
  const out = new Set();
  for (const e of J) if (e.kind === 'tag' && e.tag === 'private') for (const id of e.ids || []) { if (e.off) out.delete(id); else out.add(id); }
  return out;
}

// Instructions to the tutor inside a message. A line the learner begins with ">" is said to the
// tutor ("> shorter explanations please"), not part of their answer (the learner, 2026-11-29:
// keep them out of the stored answer, so later tutors and the wiki have less noise). The server
// splits a message when it saves it: the entry's "text" is the answer without those lines and
// "toTutor" holds them, one per line, without the ">". The composer uses the same function to
// tint the lines while they are typed, so what looks like an instruction is one.
//  - a line inside a fenced code block (``` or ~~~) or a $$ block is never one;
//  - up to three spaces before the ">" still make one (as markdown's quote), and ">>" or "> >"
//    count as one ">";
//  - the answer's own "greater than" stays in the answer: a ">" written tight against a number,
//    a sign, a bracket or a formula (">0 because…", ">= 3", ">(x+1)"), or a line with no word
//    after the ">" ("> 3", "> (x + 1)", "> $x$"). Anything else after "> " is an instruction,
//    whatever it begins with: "> (not in the glossary…" and "> 2026-12-04.206 tutor message…"
//    were instructions the rule before this one read as maths, untinted in the box and stored in
//    the answer (feedback #165, #169), while no learner had begun a line with a "greater than";
//    the tint shows the rare miss as it is typed;
//  - quoted: the message begins with the selection the learner asked about, which the UI writes
//    as a ">" block (entry.quote names its message). That first block stays in the text.
// Questions of the learner's own inside a message: a line they begin with "?" ("? why does fat
// skip glycolysis") is a question they ask, whatever else the message is (the learner, 2026-12-03:
// with one box for answers and questions, so the tutor can quote each one and answer it under the
// quote; they sometimes missed the answer to something they had asked). Unlike a ">" line it stays
// in the text, where it was asked; `wait` lists them apart. Not "??" or "?!" (a reaction), not
// inside a code fence or the quoted selection.
// -> { text, toTutor, lines: [true where line i of the input is an instruction],
//      asks: [the questions, without the "?"], askLines: [true where line i is one],
//      answer: the text without the question lines (empty: the message only asks) }
const ASK_LINE = /^\?(?![?!])\s*(\S.*)$/u;
const QUOTE_START = /^ {0,3}(?:>[ \t]?)+/;
// a line (outside a fence) the learner said to the tutor: the rules above
function toTutorLine(l) {
  const m = QUOTE_START.exec(l);
  if (!m) return false;
  const rest = l.slice(m[0].length).trim();
  if (!rest) return true;   // (a ">" alone: nothing said, and nothing of the answer)
  if (!/\s$/.test(m[0]) && /^[\d.,+\-−(\[\\$=<~≈±∞]/u.test(rest)) return false;
  return /\p{L}{2,}/u.test(rest.replace(/\$[^$]*\$/g, ' '));
}
export function splitToTutor(raw, { quoted = false } = {}) {
  const src = String(raw || '').split('\n'), lines = [], keep = [], said = [], askLines = [], asks = [], rest = [];
  let fence = null, inQuote = quoted;
  for (const l of src) {
    const f = l.match(/^ {0,3}(`{3,}|~{3,})/);
    let is = false;
    if (f && !fence) fence = f[1][0];
    else if (f && fence === f[1][0] && !l.replace(/^ {0,3}[`~]+/, '').trim()) fence = null;
    else if (!fence && l.trim() === '$$') fence = '$';
    else if (fence === '$' && l.trim() === '$$') fence = null;
    else if (!fence) is = !inQuote && toTutorLine(l);
    const ask = !is && !fence && !f ? ASK_LINE.exec(l) : null;
    if (!QUOTE_START.test(l)) inQuote = false;
    lines.push(is); askLines.push(!!ask);
    if (ask) asks.push(ask[1].trim());
    if (is) { const t = l.replace(QUOTE_START, '').trim(); if (t) said.push(t); }
    else { keep.push(l); if (!ask) rest.push(l); }
  }
  const tidy = a => a.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { text: tidy(keep), toTutor: said.join('\n'), lines, asks, askLines, answer: tidy(rest) };
}
// a learner's message that was only instructions to the tutor: nothing to grade, nothing asked
// (a file attached makes it a message: a photo of their working is the answer)
export const noteOnly = e => !!e && e.role === 'user' && !!e.toTutor && !String(e.text || '').trim() && !e.files?.length;

// Two threads (an experiment against reply latency, docs/method.md "Two threads"): next to the
// main thread "a" the tutor can open a second, closely related thread "b". When the learner answers
// in one, the UI takes them to the other, where the tutor's reply is usually already waiting, so
// the tutor writes while they read instead of them waiting while it writes. Entries carry
// "track": "a" | "b" (none = "a"). Whether two threads are open is replayed from
// { kind: "tracks", open: true | false, titles: { a, b } } entries (`bin/learn track`).
export const trackOf = e => (e && e.track === 'b' ? 'b' : 'a');
export function tracksState(J) {
  let st = { open: false, titles: { a: '', b: '' }, since: null };
  for (const e of J) {
    if (e.kind !== 'tracks') continue;
    st = e.open ? { open: true, titles: { ...st.titles, ...(e.titles || {}) }, since: st.open ? st.since : e.ts }
      : { ...st, open: false };
  }
  return st;
}
// The learner's last message in a view (a thread, or the whole conversation) if no tutor reply
// to it has come yet, else null. A reply is a later tutor message that names it (replyTo: an
// app-talk reply posted with --meta has no thread, so the thread alone can't say) or, for a
// lesson message, a later lesson message in the same thread. So is the message
// posted with its grade (one moment, `post --grade`), in whichever thread: an answer to one thread's
// question typed in the other is graded and replied to in the question's (seen 2026-12-23; its own
// thread then counted as waiting for hours).
// What the learner sent from the app (not an import of an old terminal session, not a tag): the
// kinds that wait on a tutor's reply. Also session.js (re-delivery) and learn-welcome.js (the phone's row).
export const LEARNER_KINDS = ['answer', 'ask', 'action', 'start', 'meta'];
export const isSend = e => e.role === 'user' && !e.imported && LEARNER_KINDS.includes(e.kind);
export function awaitingReply(J, track = null) {
  let u = null;
  for (let i = J.length - 1; i >= 0; i--) {
    const e = J[i];
    if (isSend(e) && (!track || trackOf(e) === track)) { u = e; break; }
  }
  if (!u) return null;
  const graded = J.findLast(e => e.kind === 'grade' && e.target === u.id)?.ts;
  const answered = J.some(e => e.role === 'tutor' && e.kind === 'message' && !e.queue && e.ts >= u.ts && e.id !== u.id   // (a review question put in the queue is not a reply)
    && (e.replyTo === u.id || (!e.meta && (!track || trackOf(e) === track || e.ts === graded))));
  return answered ? null : u;
}

// The open question: the last tutor question not followed by an answer to it (app talk never is
// one). With a track: that thread's open question.
// A grade that names its question (questionId) has the last word on which question a message
// answered: an answer typed in the Ask box, or sent in the other thread, is graded with
// `post --grade-of <id>`, and that grade closes the question it was for, and not the one the UI
// attached the message to (which stays, or becomes, open). For an answer sent the usual way the
// grade names the same question the answer did, so nothing changes.
// Held replies (journal.js queueState, below): a held question is not on the learner's screen, so
// it is not open until the app shows it, and then it is open from there: this reads the journal in
// the order the learner saw it (shownOrder). An answer sent while it was held can't be to it. (A grade
// held with its reply still says which question an answer was for: read from the whole journal.)
export function pendingQuestion(J, track = null, meta = metaIds(J)) {
  return pendingIn(J.some(e => e.hold) ? shownOrder(J, queueState(J, meta)) : J, track, meta, J);
}
function pendingIn(J, track, meta, all = J) {
  const answered = new Map();   // learner message -> the question its grade says it answered
  for (const e of all) if (e.kind === 'grade' && e.questionId && e.target) answered.set(e.target, e.questionId);
  let pending = null;
  const gone = new Set();   // withdrawn: (a held question withdrawn before it was shown comes after its withdrawal)
  for (const e of J) {
    if (meta.has(e.id)) continue;
    // withdrawn by the tutor (`bin/learn question withdraw`): closed without an answer
    if (e.kind === 'withdraw') { gone.add(e.target); if (pending && pending.id === e.target) pending = null; continue; }
    if (e.role === 'user' && answered.has(e.id)) { if (pending && answered.get(e.id) === pending.id) pending = null; continue; }
    if (track && trackOf(e) !== track) continue;
    if (e.role === 'tutor' && e.kind === 'message' && e.question && !e.queue) { if (!gone.has(e.id)) pending = e; }   // a queued review question is open on its own (queueState)
    else if (e.role === 'user' && e.kind === 'answer' && pending && (!e.replyTo || e.replyTo === pending.id)) pending = null;
  }
  return pending;
}

// The text inside a message's :::question block (the banner above the answer box; `resume` and
// `wait` quote it), or null when it has none.
export function questionText(md) {
  const m = String(md || '').match(/^:::question[^\n]*\n([\s\S]*?)^:::\s*$/m);
  return m ? m[1].trim() : null;
}

// Corrections in place (`bin/learn post --corrects <id>`): the journal is append-only, so a
// corrected message is a later entry { kind: "correction", target, newText, note } and never an
// edit. Everything that reads the journal (the UI, `resume`, `show`, `grep`, stats, the wiki)
// reads through this: the target carries the corrected text, and what it said before stays in
// `versions` (oldest first), so the UI can mark it "corrected" and show the earlier version (the
// learner asked for both, 2026-11-25: a corrected drawing reposted as a new message read as two
// drawings). Only the tutor's messages are ever corrected. Mutates the entries of J; applying it
// again (the server did, then the browser does on what it received) changes nothing.
// A correction made before the learner ever saw the message (`unseen`: a review question held in
// the queue, a held reply; bin/learn postCorrection) changes the text and nothing else: a
// "corrected" mark and a "Replaced with …" note on a question they had never read told them
// about a draft they never saw (#214). Its earlier text stays in `versions`, for the tutor's
// `show --previous`; `fixed` holds the ids of such corrections, so applying again changes nothing.
// An answer that was only a remark ("I already answered that"): the tutor reopens its question
// (`bin/learn question reopen`, a { kind: "tag", tag: "remark", ids: [answer id] } entry) and from
// then on it reads as what it was, a message of theirs that answers nothing: kind "ask", no
// `replyTo` (it is in `remarkOn`), so the question is open again everywhere that reads the journal
// (pendingQuestion, queueState, the box). It closed the question for good, and the learner could
// only answer it again by hand (#233).
export function applyCorrections(J) {
  let byId = null;
  for (const c of J) {
    if (c.kind === 'tag' && c.tag === 'remark' && Array.isArray(c.ids)) {
      byId ||= new Map(J.map(e => [e.id, e]));
      for (const id of c.ids) {
        const a = byId.get(id);
        if (!a || a.role !== 'user' || a.kind !== 'answer') continue;
        a.kind = 'ask'; a.remark = c.id;
        if (a.replyTo) { a.remarkOn = a.replyTo; delete a.replyTo; }
      }
      continue;
    }
    if (c.kind !== 'correction' || !c.target || typeof c.newText !== 'string') continue;
    byId ||= new Map(J.map(e => [e.id, e]));
    const t = byId.get(c.target);
    if (!t || t.role !== 'tutor' || t.kind !== 'message') continue;
    const ids = t.corrected?.ids || [];
    if (ids.includes(c.id) || t.fixed?.includes(c.id)) continue;
    t.versions = [...(t.versions || []), { text: t.text, ts: t.corrected?.ts || t.ts }];
    t.text = c.newText;
    if (typeof c.question === 'boolean') t.question = c.question;
    if (c.expect) t.expect = c.expect;
    if (Array.isArray(c.answerKey)) { t.answerKey = c.answerKey; delete t.formKey; }   // (a choice question's key, post --corrects --key)
    // (an answer form's: forms.js. It goes with its form: kept on a question corrected into another
    // kind, the old regions stood in front of the new key in all the tutor reads. null: another picture)
    if (c.formKey) { t.formKey = c.formKey; delete t.answerKey; }
    else if (formOf(c.newText)) delete t.answerKey;
    if (!c.formKey && t.formKey && (c.formKey === null || formOf(c.newText)?.type !== formOf(t.versions.at(-1).text)?.type)) delete t.formKey;
    if (c.unseen) t.fixed = [...(t.fixed || []), c.id];
    else t.corrected = { ids: [...ids, c.id], ts: c.ts, note: c.note || '' };
  }
  return J;
}

// How many of the learner's answers went to other questions since this one was asked. When review
// questions were open side by side, the box offered the one asked last, and a tutor that kept the
// queue topped up kept an older question from ever being that one: it stood for a day and a half
// and 13 answers, and nothing showed it to the tutor or the learner. Two can still be open together
// (the thread's own question next to a revealed review question), so `resume`, `pending` and the
// strip above the answer box go on saying so.
// Both threads count: shown as one conversation (the default since 12-04), a question in b that the
// learner answers past in a is passed over all the same (it was counted only in its own thread, so
// resume missed what wait's "not being answered" line saw, #162). { own: true } counts its own
// thread only: the strip in the tabs view, where the other thread is out of sight.
export function passedOver(J, q, { own = false } = {}) {
  // (a review question held by the app is counted from the entry that released it: it wasn't on
  // screen before, so nothing went past it)
  const from = ((q.queue || q.hold) && queueState(J).after.get(q.id)) || q.id;
  const t = trackOf(q); let n = 0, on = false;
  for (const e of J) {
    if (e.id === from) { on = true; continue; }
    if (!on || e.role !== 'user' || e.kind !== 'answer' || e.imported || e.replyTo === q.id) continue;
    // (in its own thread an answer naming no question went to the pending one: q, when q is that one)
    if (trackOf(e) === t ? !!e.replyTo : !own) n++;
  }
  return n;
}
export const PASSED_OVER = 3;   // from here on it is said aloud

// Review queue (`bin/learn post --queue`, two threads only): besides its one pending question a
// thread can hold review questions prepared ahead, each a message with "queue": true, so the next
// one is there the moment the learner has answered, with no wait for the tutor (the learner's
// idea, 2026-11-25: the second thread is mostly review, and its questions can be ready before
// they're needed).
// The learner sees ONE of them at a time. They used to be open side by side, answered in any
// order: every arrival then changed what the answer box pointed at, under a half-typed answer,
// and the thread read as a tangle of questions (the learner, 2026-12-01: "don't show me all the
// questions… two threads exist solely for the latency"). So a queued question is held by the app
// and *revealed* only when its thread has no open question on screen (no pending question, no
// revealed queued one still open), oldest first, and (posted since replies are held, below) only
// at a moment a held reply could be shown. All of it is replayed from the journal, so it is the
// same after a reload and on every device, and a question's place never changes once it is
// revealed.
// A queued question is closed by the learner's answer to it (replyTo), by "skip" on it, or by a
// grade that names it; each answer is graded on its own (`post --grade … --grade-of <answer>`). It
// never is, and never closes, the thread's pending question. Folding the threads back into one
// drops the queue: what was held then was never asked, and stays out of the conversation.
//
// Held replies ("hold": true, which `post` puts on every lesson message and grade while two threads
// are open, unless --now). Shown as one conversation, a reply that came while the learner read or
// answered the other thread's question was "dropped in": "now I'm not sure if reading the question
// here or reply there" (12-04, #164); a workaround (the feedback riding on the next queued
// question) put each grade one question late, under an unrelated one: "it's a mess, some answers
// appear from many questions ago" (#171). Their model, said several times (#170): the second
// thread is there so the tutor prepares while they work; "you push it after I send answer; if you
// send it earlier it's distracting". So:
//  - a reply (a message, or a grade with its message) posted while the learner has an open question
//    on screen to work on, in either thread, is held; posted while they have none (they wait on
//    the tutor) it is shown at once. A question to work on: one shown since their last send, or one
//    in the other thread (after a send the box goes there). Not one that stood in the thread they
//    last sent in when they sent: they wrote there without answering it (a question of their own,
//    a button) and wait for the reply;
//  - the reply to a question of theirs or a button they pressed (an ask or an action; its replyTo,
//    which `post` sets to their latest entry in the thread) is shown at once in that thread, whatever
//    is open in the other one: they asked for it and wait on it. A reply held there made them answer
//    something else first or find "Show it now" (#175: "show progress" while the same send revealed a
//    review question in b; #176: an "ask about this" in a with b's review question on screen). Only
//    the first message that replies to it (and its burst); "skip" on a review question is no such
//    request: the next one is what it brings. So is the reply to an answer sent with "Stay here" on
//    at the desk ("stay": true, learn-send.js doSend): they stay in that thread and wait for it there, so
//    the other thread's question doesn't hold it, only a review question the send showed in its own (#232);
//  - what is held is shown at their next send, in either thread (any message of theirs: an
//    instruction or an app remark too), right after it, in post order, its grade mark with it; or
//    the moment nothing is open any more (a withdrawal, a grade closing the last open question);
//    or when they ask for it ("Show it now": a { kind: "tag", tag: "reveal" } entry); or when the
//    threads are folded into one;
//  - a burst stays together: a message the tutor posts in the same thread within BURST_MS of its
//    previous one there, the learner having sent nothing between, goes the way that one went (held
//    with it, or shown under it), so a follow-up isn't stranded behind the question the first one
//    just opened (on the real journals such bursts are seconds apart, median 4-10 s);
//  - a question passed over IGNORED times (answers to other questions since it was shown) holds
//    nothing back any more: a learner leaving a question aside would otherwise see no reply
//    without answering it;
//  - a queued question marked hold is revealed only at such a moment too (a send, nothing open),
//    so a prepared question doesn't appear in b while they read a's; one without (posted before
//    this) goes as it always went, the moment its thread had nothing open.
//  - on the phone only thread b counts. The phone shows b alone (learn-threads.js phoneLine), so a's
//    question, left at the desk, is not on the screen the learner has in hand: it held b's
//    queued reviews and the replies to the phone's own asks back, and the phone's "Review
//    questions" did nothing anyone could see (physics 12-09, #220). On the phone from their last
//    send that came from it (via "phone"), or from the app's note that the phone is in hand
//    (a { kind: "tag", tag: "phone" } entry, server.js /api/phone-open, at the phone's first touch
//    or key: a glance released b's held replies at the desk, #239; phoneHere), until a send from the
//    computer or their first key or click there ({ kind: "tag", tag: "desk" }, /api/desk).
// One thread: nothing is held (they wait on that one thread); "hold" means nothing there.
// A correction (`post --corrects`) of a message the learner has not been shown yet (held, or
// queued) changes nothing they saw: `unseen` counts those, so the message shows no "Corrected"
// line for them (#214: a held review question showed "Replaced with …" the first time it appeared).
// -> { open: revealed queued questions not closed yet (at most one per thread), held: queued ones
//      waiting their turn, oldest first, holding: held replies and grades not shown yet, in post
//      order, hidden: Set of ids the learner has never been shown (held or dropped), after: Map id
//      -> id of the entry that released it (it is shown right after that entry, not where it was
//      posted; absent when it was shown where it was posted), unseen: Map message id -> how many
//      of its first corrections were made before the learner saw it, phone: on the phone now }
export const IGNORED = 2;
export const BURST_MS = 3 * 60e3;
export const isReveal = e => e.kind === 'tag' && e.tag === 'reveal';
export const isPhoneTag = e => e.kind === 'tag' && e.tag === 'phone';
const isDeskTag = e => e.kind === 'tag' && e.tag === 'desk';
// On the phone now, as the journal says (queueState): the last of the learner's sends and the
// app's notes that the phone was opened or the computer used again decides. { undecided: null }:
// what to answer when nothing in J decides (a reader of the journal's last day files only goes on
// to the file before: store.js onPhoneIn).
export function onPhoneNow(J, { undecided = false } = {}) {
  for (let i = J.length - 1; i >= 0; i--) {
    const e = J[i];
    if (isPhoneTag(e)) return true;
    if (isDeskTag(e)) return false;
    if (isSend(e)) return e.via === 'phone';
  }
  return undecided;
}
export function queueState(J, meta = metaIds(J)) {
  const out = { open: [], held: [], holding: [], hidden: new Set(), after: new Map(), unseen: new Map(), phone: false };
  if (!J.some(e => e.queue || e.hold)) { out.phone = onPhoneNow(J); return out; }
  const { hidden, after } = out;
  const st = { a: { pending: null, lastQ: null, shown: null, held: [], past: 0 }, b: { pending: null, lastQ: null, shown: null, held: [], past: 0 } };
  const qById = new Map(), closedBy = new Map();   // questions seen so far; answer id -> the ordinary question it closed
  let tracksOpen = false, holding = [];
  const past = new Map();   // a question on screen -> answers since that went to other questions
  // the questions of the thread the learner last sent in that were on screen when they sent: having
  // written there without answering them (a question of their own, a button), they wait for the reply
  let passedBy = new Set();
  // questions on screen from before the threads opened (one thread's, or b's of an earlier pair):
  // they hold nothing back (the learner's message the tutor opened them for is behind them, and
  // b begins anew)
  let before = new Set();
  const gone = new Set();   // withdrawn
  let burst = { a: null, b: null };   // the tutor's last lesson message per thread since the learner's last send
  const decided = new Map();   // a message its grade decided for (they go together): id -> held
  const awaited = new Map();   // the learner's asks and buttons not replied to yet: id -> its thread
  const stayed = new Map();   // their answers sent with "Stay here" not replied to yet: id -> its thread
  let phone = false;   // on the phone: only b's questions are on the screen they have in hand
  const onScreen = () => (phone ? [st.b.pending, st.b.shown] : [st.a.pending, st.b.pending, st.a.shown, st.b.shown]).filter(Boolean);
  const blocks = q => !before.has(q) && !passedBy.has(q) && (past.get(q.id) || 0) < IGNORED;
  const blocking = () => onScreen().some(blocks);
  // a send of the learner: where they are now (what was on screen in that thread is behind them), then what is held comes
  const sent = (e, all) => { passedBy = new Set(onScreen().filter(q => trackOf(q) === trackOf(e))); burst = { a: null, b: null }; if (all) releaseAll(e); };
  const show = (x, by) => { hidden.delete(x.id); if (by.id !== x.id && !hidden.has(by.id)) after.set(x.id, by.id); };
  // event: a moment at which anything held may be shown (a send, nothing open); otherwise only a
  // queued question from before replies were held goes (it went whenever its thread had nothing open)
  const release = (t, by, event = false) => {
    const s = st[t];
    if (s.pending || s.shown || !s.held.length || (s.held[0].hold && !event)) return;
    const q = s.shown = s.held.shift(); s.past = 0; past.set(q.id, 0);
    show(q, by);
  };
  const releaseAll = by => {
    // (by is held itself and shown now, in its place: a grade that closed the last open question.
    // What it releases stands right after it. Anchored on nothing, a reply held before it went
    // back to where it was posted, above what was shown meanwhile, and the live view never drew it)
    if (holding.includes(by)) hidden.delete(by.id);
    for (const x of holding) {
      show(x, by);
      if (x.kind === 'message' && x.question && !gone.has(x.id)) { const s = st[trackOf(x)]; s.pending = s.lastQ = x; past.set(x.id, 0); }
    }
    holding = [];
    release('a', by, true); release('b', by, true);
  };
  const closeQueued = (q, by) => {
    const t = trackOf(q), s = st[t], i = s.held.indexOf(q);
    // (closed while still held, a grade naming it or a journal from before questions were held:
    // it has an answer in the conversation, so it is shown, where it was posted)
    hidden.delete(q.id);
    if (s.shown === q) s.shown = null; else if (i >= 0) s.held.splice(i, 1); else return;
    release(t, by);
  };
  // a reply posted now: is it held? (in a burst it goes the way the message before it went)
  const holds = x => {
    const b = burst[trackOf(x)];
    if (b && Date.parse(x.ts) - Date.parse(b.ts) <= BURST_MS) return hidden.has(b.id);
    const to = x.kind === 'grade' ? x.target : x.replyTo;
    if (to && awaited.get(to) === trackOf(x)) return false;
    // (the reply to an answer sent with "Stay here": only something new to answer in its own thread, a
    // review question the send showed there, holds it; the other thread's question does not, #232)
    if (to && stayed.get(to) === trackOf(x)) return onScreen().some(q => trackOf(q) === trackOf(x) && blocks(q));
    return blocking();
  };
  // An answer tagged as a remark (`question reopen`, applyCorrections: now an ask) reads as one from
  // its tag on, not before: up to the tag it is replayed as the answer it was, so what the learner
  // was shown between the two stays as they saw it (replayed as an ask from the start, it left its
  // question open back then, and a reply they had read in the other thread went back to held). At
  // the tag its question is open again, and the remark waits for its reply (#233).
  const remarked = new Map(), replied = new Set();
  for (const e of J) if (e.role === 'user' && e.remark && e.kind === 'ask') remarked.set(e.id, e);
  const asAnswered = e => ({ ...e, kind: 'answer', ...(e.remarkOn ? { replyTo: e.remarkOn } : {}) });
  const reopen = (a, tag) => {
    const q = (a.remarkOn && qById.get(a.remarkOn)) || closedBy.get(a.id);
    if (q && !gone.has(q.id)) {
      const s = st[trackOf(q)];
      if (q.queue) { if (tracksOpen && !s.shown && !s.held.length && !hidden.has(q.id)) { s.shown = q; s.past = 0; past.set(q.id, 0); } }
      else if (!s.pending && s.lastQ === q) { s.pending = q; past.set(q.id, 0); }
    }
    if (tracksOpen && !replied.has(a.id)) awaited.set(a.id, trackOf(a));
    // The reply to it, posted before the tag and held: they wait on it as on any question of theirs
    // (a child's "so it's just the pump? but you said…", sent from the answer box, waited behind the
    // other thread's question, 12-20; the tutor saw what it was only after posting). Shown now, at
    // the tag, with what followed it in its burst.
    const x = holding.find(h => h.kind === 'message' && h.replyTo === a.id);
    if (!x) return;
    const go = [x];
    for (const h of holding.slice(holding.indexOf(x) + 1)) if (trackOf(h) === trackOf(x) && Date.parse(h.ts) - Date.parse(go.at(-1).ts) <= BURST_MS) go.push(h);
    holding = holding.filter(h => !go.includes(h));
    for (const h of go) {
      show(h, tag);
      if (h.kind === 'message' && h.question && !gone.has(h.id)) { const s = st[trackOf(h)]; s.pending = s.lastQ = h; past.set(h.id, 0); }
    }
  };
  for (let i = 0; i < J.length; i++) {
    const e = remarked.has(J[i].id) ? asAnswered(J[i]) : J[i];
    if (e.kind === 'tag' && e.tag === 'remark') { for (const id of e.ids || []) { const a = remarked.get(id); if (a?.remark === e.id) reopen(a, e); } continue; }
    if (e.kind === 'tracks') {
      const was = tracksOpen; tracksOpen = !!e.open;
      if (!was && tracksOpen) before = new Set([st.a.pending, st.b.pending, st.a.shown, st.b.shown].filter(Boolean));
      // folded into one thread: held replies are shown there; the queue is dropped (never asked)
      if (was !== tracksOpen) {
        const h = holding; holding = []; burst = { a: null, b: null };
        for (const x of h) show(x, e);
        for (const s of Object.values(st)) { s.held = []; s.shown = null; }
      }
      continue;
    }
    if (isReveal(e)) { if (tracksOpen) releaseAll(e); continue; }
    // opened on the phone: a's question stays at the desk, and what it held in b comes now
    if (isPhoneTag(e)) { phone = true; if (tracksOpen && !blocking()) releaseAll(e); continue; }
    if (isDeskTag(e)) { phone = false; continue; }
    if (isSend(e)) phone = e.via === 'phone';
    // (a correction made while its message was still held: the learner never saw the first text)
    if (e.kind === 'correction' && hidden.has(e.target)) out.unseen.set(e.target, (out.unseen.get(e.target) || 0) + 1);
    // (an instruction only, an app remark: a send all the same)
    if (meta.has(e.id)) { if (isSend(e)) sent(e, tracksOpen); continue; }
    const t = trackOf(e), s = st[t];
    if (e.kind === 'withdraw') {
      // a question the tutor withdrew: closed; a held one is never shown, a shown one stays where it is
      gone.add(e.target);
      const q = qById.get(e.target);
      if (q?.queue) { const s = st[trackOf(q)], i = s.held.indexOf(q); if (s.shown === q) { s.shown = null; release(trackOf(q), e); } else if (i >= 0) s.held.splice(i, 1); }
      else if (q) for (const t of ['a', 'b']) if (st[t].pending === q) { st[t].pending = null; release(t, e); }
    } else if (e.kind === 'grade') {
      // held or not is decided before the grade closes anything, for the grade and the message
      // posted with it (`post` appends them together): the mark comes with its reply
      if (e.hold && tracksOpen) {
        const m = J[i + 1], pair = !!m && m.role === 'tutor' && m.kind === 'message' && m.hold && !m.queue && m.ts === e.ts && trackOf(m) === t;
        const held = holds(pair ? m : e);
        if (pair) decided.set(m.id, held);
        if (held) { hidden.add(e.id); holding.push(e); }
      }
      if (e.questionId) {
        const q = qById.get(e.questionId);
        if (q?.queue) closeQueued(q, e);
        else if (q) for (const t of ['a', 'b']) if (st[t].pending === q) { st[t].pending = null; release(t, e); }
        // the grade says the answer was for another question than the one it closed: that one is open again (pendingQuestion)
        const x = closedBy.get(e.target);
        if (x && x.id !== e.questionId && st[trackOf(x)].lastQ === x) st[trackOf(x)].pending = x;
      }
    } else if (e.role === 'tutor' && e.kind === 'message') {
      if (e.question) qById.set(e.id, e);
      if (e.queue) { if (tracksOpen) { hidden.add(e.id); s.held.push(e); release(t, e); } }
      else {
        const held = tracksOpen && !!e.hold && (decided.has(e.id) ? decided.get(e.id) : holds(e));
        if (held) { hidden.add(e.id); holding.push(e); }
        else if (e.question && !gone.has(e.id)) { s.pending = s.lastQ = e; past.set(e.id, 0); }
        if (tracksOpen) burst[t] = e;
        if (e.replyTo) { awaited.delete(e.replyTo); stayed.delete(e.replyTo); replied.add(e.replyTo); }
      }
    } else if (e.role === 'user') {
      const q = e.replyTo && qById.get(e.replyTo);
      const was = onScreen();
      if (q?.queue && !e.imported && (e.kind === 'answer' || (e.kind === 'action' && /^skip\b/i.test(e.text || '')))) closeQueued(q, e);
      // A shown review question the learner keeps answering past (PASSED_OVER answers to other
      // questions of its thread) is set aside: it stays in the conversation where it stands, but
      // no longer counts as open, so it can't hold back every question queued after it. (It did:
      // one left open under the old side-by-side queue blocked the thread's queue for good, and
      // the tutor has no way to close a question the learner never answered.)
      if (s.shown && s.shown !== q && e.kind === 'answer' && !e.imported && e.replyTo && ++s.past >= PASSED_OVER) s.shown = null;
      if (e.kind === 'answer' && s.pending && (!e.replyTo || e.replyTo === s.pending.id)) { closedBy.set(e.id, s.pending); s.pending = null; }
      // the questions on screen this answer didn't close, in either thread: passed over once more
      if (e.kind === 'answer' && !e.imported) for (const x of was) if (x !== q && x !== closedBy.get(e.id)) past.set(x.id, (past.get(x.id) || 0) + 1);
      if (isSend(e)) sent(e, tracksOpen);
      if (tracksOpen && !e.imported && (e.kind === 'ask' || (e.kind === 'action' && !(q?.queue && /^skip\b/i.test(e.text || ''))))) awaited.set(e.id, t);
      // (an answer sent with "Stay here" on, at the desk: they stay in this thread and wait for its reply, #232.
      // A letter there names the other thread, where they work on meanwhile: the reply here is held by the usual rule)
      if (tracksOpen && !e.imported && e.kind === 'answer' && e.stay === true) stayed.set(e.id, t);
      if (!tracksOpen || !isSend(e)) release(t, e);
    }
    // nothing open on the learner's screen any more: what is held comes now
    if (tracksOpen && (holding.length || st.a.held.length || st.b.held.length) && !blocking()) releaseAll(e);
  }
  out.holding = holding; out.phone = phone;
  if (tracksOpen) for (const t of ['a', 'b']) {
    const s = st[t];
    // pendingQuestion has the last word on whether the thread's own question is open (it reads
    // grades with --grade-of backwards in time, this replay forwards: after two answers and a
    // grade that names the other thread's question they can differ). Never leave questions held
    // with nothing on screen.
    if (s.pending && !s.shown && s.held.length && !pendingIn(shownOrder(J, out), t, meta, J)) { s.pending = null; release(t, s.held[0], true); }
    if (s.shown) out.open.push(s.shown); out.held.push(...s.held);
  }
  return out;
}
// The journal in the order the learner saw it: what the app holds left out, what it showed later
// right after the entry that showed it (queueState). -> a new array, or J itself when nothing moved
// (what an entry not in J released, the phone's own note of itself (phoneHere), comes at the end)
export function shownOrder(J, qs = queueState(J)) {
  const { hidden, after } = qs;
  if (!hidden.size && !after.size) return J;
  const byId = new Map(J.map(e => [e.id, e])), later = new Map();
  for (const [id, by] of after) (later.get(by) || later.set(by, []).get(by)).push(byId.get(id));
  const out = [];
  const put = e => { if (!e) return; out.push(e); for (const x of later.get(e.id) || []) put(x); };
  for (const e of J) if (!hidden.has(e.id) && !after.has(e.id)) put(e);
  for (const [by, xs] of later) if (!byId.has(by)) for (const x of xs) put(x);
  return out;
}
// The phone in the learner's hand, as that phone shows it: the journal notes the phone only at
// its first touch or key (web/js/app.js inPhoneHand; a glance at a phone woken in a pocket released
// b's held replies at the desk, #239), but the phone itself shows b as if noted already, so what is
// ready there is on screen the moment they look. -> J with such a note at its end, when the
// journal has them at the computer (util.js derive; what it releases stands at the end: shownOrder)
export const PHONE_HERE = '_phone-here';
export function phoneHere(J) {
  if (onPhoneNow(J) || !J.some(e => e.queue || e.hold)) return J;
  return [...J, { id: PHONE_HERE, ts: new Date().toISOString(), role: 'system', kind: 'tag', tag: 'phone' }];
}
// The review question an answer most likely answers when it names none: the one on the learner's
// screen in its thread when it was sent, the thread having no question of its own open then (so
// the answer closed nothing), and still open now. An answer typed in the one box went out with no
// question twice in a row (2026-12-04, #166): the box had been left on "a reply in
// thread b" and didn't take the review question the send itself revealed. The question stayed
// open, the queue behind it stopped, and the tutor could only withdraw an answered question. The
// box is fixed (learn-threads.js pendingChoice); this is the net for whatever else sends one unlinked:
// `post --grade-of` closes this question with the grade, and `wait` names it. Not guessed when the
// learner sent it in reply to something else, or when another question was open in the thread.
// -> the question entry, or null
export function onScreenWhenSent(J, a, meta = metaIds(J)) {
  if (!a || a.role !== 'user' || a.kind !== 'answer' || a.replyTo || a.imported || meta.has(a.id)) return null;
  const i = J.findIndex(e => e.id === a.id);
  if (i < 0) return null;
  const before = J.slice(0, i), t = trackOf(a);
  if (pendingQuestion(before, t, meta)) return null;
  const q = queueState(before, meta).open.find(x => trackOf(x) === t);
  return q && queueState(J, meta).open.some(x => x.id === q.id) ? q : null;
}
// Questions the tutor withdrew (`bin/learn question withdraw <id> --note why`): question id -> the
// withdraw entry. An open question nobody will answer (passed over for days, or no longer what
// the lesson needs) used to stay open, and the review questions held behind it with it: the only
// way out was to ask a new one (2026-12-02).
export function withdrawn(J) {
  const out = new Map();
  for (const e of J) if (e.kind === 'withdraw' && e.target) out.set(e.target, e);
  return out;
}
// Grades as they stand: one per graded message. A grade can be changed (`bin/learn grade <id>
// <verdict> --note why`, or `post --grade … --grade-of` on a message graded already): a later
// grade entry on the same message replaces the verdict, its skill and its note, never the
// moment of the check. A tutor graded an answer correct on reading a wrong phrase as a slip; the
// learner said it wasn't, and the count had no way to follow (2026-12-04). So everything that
// counts or shows grades reads these, not the raw entries, or a changed grade counts twice.
// -> [grade entry of the first grade (its id, ts, questionId), with the latest `verdict`, `skill`,
//     `note`, and `regraded: { from, ts, id, n }` when changed], in the order of the first grades
export function finalGrades(J) {
  const by = new Map();
  for (const e of J) {
    if (e.kind !== 'grade' || !e.target) continue;
    const f = by.get(e.target);
    if (!f) { by.set(e.target, e); continue; }
    by.set(e.target, { ...f, verdict: e.verdict, skill: e.skill ?? f.skill, note: e.note || '', regraded: { from: f.regraded?.from || f.verdict, ts: e.ts, id: e.id, n: (f.regraded?.n || 0) + 1 } });
  }
  return [...by.values()];
}
// the queued questions the learner can see and hasn't answered yet
export const openQueue = (J, meta = metaIds(J)) => queueState(J, meta).open;
