// Journal helpers shared by the UI (util.js) and the CLI/server (app/store.js, via require). No DOM.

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
// the questions of the learner's own in a stored message (its text: the ">" lines are out already)
export const asksIn = e => (e && e.role === 'user' && ['answer', 'ask'].includes(e.kind) ? splitToTutor(e.text, { quoted: !!e.quote }).asks : []);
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
// lesson message, a later lesson message in the same thread.
const LEARNER_KINDS = ['answer', 'ask', 'action', 'start', 'meta'];
export function awaitingReply(J, track = null) {
  let u = null;
  for (let i = J.length - 1; i >= 0; i--) {
    const e = J[i];
    if (e.role === 'user' && !e.imported && LEARNER_KINDS.includes(e.kind) && (!track || trackOf(e) === track)) { u = e; break; }
  }
  if (!u) return null;
  const answered = J.some(e => e.role === 'tutor' && e.kind === 'message' && !e.queue && e.ts >= u.ts && e.id !== u.id   // (a review question put in the queue is not a reply)
    && (e.replyTo === u.id || (!e.meta && (!track || trackOf(e) === track))));
  return answered ? null : u;
}

// The open question: the last tutor question not followed by an answer to it (app talk never is
// one). With a track: that thread's open question.
// A grade that names its question (questionId) has the last word on which question a message
// answered: an answer typed in the Ask box, or sent in the other thread, is graded with
// `post --grade-of <id>`, and that grade closes the question it was for, and not the one the UI
// attached the message to (which stays, or becomes, open). For an answer sent the usual way the
// grade names the same question the answer did, so nothing changes.
export function pendingQuestion(J, track = null, meta = metaIds(J)) {
  const answered = new Map();   // learner message -> the question its grade says it answered
  for (const e of J) if (e.kind === 'grade' && e.questionId && e.target) answered.set(e.target, e.questionId);
  let pending = null;
  for (const e of J) {
    if (meta.has(e.id)) continue;
    // withdrawn by the tutor (`bin/learn question withdraw`): closed without an answer
    if (e.kind === 'withdraw') { if (pending && pending.id === e.target) pending = null; continue; }
    if (e.role === 'user' && answered.has(e.id)) { if (pending && answered.get(e.id) === pending.id) pending = null; continue; }
    if (track && trackOf(e) !== track) continue;
    if (e.role === 'tutor' && e.kind === 'message' && e.question && !e.queue) pending = e;   // a queued review question is open on its own (queueState)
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
export function applyCorrections(J) {
  let byId = null;
  for (const c of J) {
    if (c.kind !== 'correction' || !c.target || typeof c.newText !== 'string') continue;
    byId ||= new Map(J.map(e => [e.id, e]));
    const t = byId.get(c.target);
    if (!t || t.role !== 'tutor' || t.kind !== 'message') continue;
    const ids = t.corrected?.ids || [];
    if (ids.includes(c.id)) continue;
    t.versions = [...(t.versions || []), { text: t.text, ts: t.corrected?.ts || t.ts }];
    t.text = c.newText;
    if (typeof c.question === 'boolean') t.question = c.question;
    if (c.expect) t.expect = c.expect;
    t.corrected = { ids: [...ids, c.id], ts: c.ts, note: c.note || '' };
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
  const from = (q.queue && queueState(J).after.get(q.id)) || q.id;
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
// revealed queued one still open): at its own post if nothing was open then, otherwise at the
// entry that closed the previous one (the learner's answer or skip, or a grade naming it), oldest
// first. All of it is replayed from the journal, so it is the same after a reload and on every
// device, and a question's place never changes once it is revealed.
// A queued question is closed by the learner's answer to it (replyTo), by "skip" on it, or by a
// grade that names it; each answer is graded on its own (`post --grade … --grade-of <answer>`). It
// never is, and never closes, the thread's pending question. Folding the threads back into one
// drops the queue: what was held then was never asked, and stays out of the conversation.
// -> { open: revealed and not closed yet (at most one per thread), held: waiting their turn,
//      oldest first, hidden: Set of ids the learner has never been shown (held or dropped),
//      after: Map question id -> id of the entry that released it (it is shown right after that
//      entry, not where it was posted; absent when it was revealed where it was posted) }
export function queueState(J, meta = metaIds(J)) {
  const out = { open: [], held: [], hidden: new Set(), after: new Map() };
  if (!J.some(e => e.queue)) return out;
  const { hidden, after } = out;
  const st = { a: { pending: null, lastQ: null, shown: null, held: [], past: 0 }, b: { pending: null, lastQ: null, shown: null, held: [], past: 0 } };
  const qById = new Map(), closedBy = new Map();   // questions seen so far; answer id -> the ordinary question it closed
  let tracksOpen = false;
  const release = (t, by) => {
    const s = st[t];
    if (s.pending || s.shown || !s.held.length) return;
    const q = s.shown = s.held.shift(); s.past = 0;
    hidden.delete(q.id);
    if (by.id !== q.id) after.set(q.id, by.id);
  };
  const closeQueued = (q, by) => {
    const t = trackOf(q), s = st[t], i = s.held.indexOf(q);
    // (closed while still held, a grade naming it or a journal from before questions were held:
    // it has an answer in the conversation, so it is shown, where it was posted)
    hidden.delete(q.id);
    if (s.shown === q) s.shown = null; else if (i >= 0) s.held.splice(i, 1); else return;
    release(t, by);
  };
  for (const e of J) {
    if (e.kind === 'tracks') {
      const was = tracksOpen; tracksOpen = !!e.open;
      if (was !== tracksOpen) for (const s of Object.values(st)) { s.held = []; s.shown = null; }
      continue;
    }
    if (meta.has(e.id)) continue;
    // a question the tutor withdrew: closed; a held one is never shown, a shown one stays where it is
    if (e.kind === 'withdraw') {
      const q = qById.get(e.target);
      if (q?.queue) { const s = st[trackOf(q)], i = s.held.indexOf(q); if (s.shown === q) { s.shown = null; release(trackOf(q), e); } else if (i >= 0) s.held.splice(i, 1); }
      else if (q) for (const t of ['a', 'b']) if (st[t].pending === q) { st[t].pending = null; release(t, e); }
      continue;
    }
    if (e.kind === 'grade' && e.questionId) {
      const q = qById.get(e.questionId);
      if (q?.queue) closeQueued(q, e);
      else if (q) for (const t of ['a', 'b']) if (st[t].pending === q) { st[t].pending = null; release(t, e); }
      // the grade says the answer was for another question than the one it closed: that one is open again (pendingQuestion)
      const x = closedBy.get(e.target);
      if (x && x.id !== e.questionId && st[trackOf(x)].lastQ === x) st[trackOf(x)].pending = x;
      continue;
    }
    const t = trackOf(e), s = st[t];
    if (e.role === 'tutor' && e.kind === 'message' && e.question) {
      qById.set(e.id, e);
      if (!e.queue) { s.pending = s.lastQ = e; }
      else if (tracksOpen) { hidden.add(e.id); s.held.push(e); release(t, e); }
    } else if (e.role === 'user') {
      const q = e.replyTo && qById.get(e.replyTo);
      if (q?.queue && !e.imported && (e.kind === 'answer' || (e.kind === 'action' && /^skip\b/i.test(e.text || '')))) closeQueued(q, e);
      // A shown review question the learner keeps answering past (PASSED_OVER answers to other
      // questions of its thread) is set aside: it stays in the conversation where it stands, but
      // no longer counts as open, so it can't hold back every question queued after it. (It did:
      // one left open under the old side-by-side queue blocked the thread's queue for good, and
      // the tutor has no way to close a question the learner never answered.)
      if (s.shown && s.shown !== q && e.kind === 'answer' && !e.imported && e.replyTo && ++s.past >= PASSED_OVER) s.shown = null;
      if (e.kind === 'answer' && s.pending && (!e.replyTo || e.replyTo === s.pending.id)) { closedBy.set(e.id, s.pending); s.pending = null; }
      release(t, e);
    }
  }
  if (tracksOpen) for (const t of ['a', 'b']) {
    const s = st[t];
    // pendingQuestion has the last word on whether the thread's own question is open (it reads
    // grades with --grade-of backwards in time, this replay forwards: after two answers and a
    // grade that names the other thread's question they can differ). Never leave questions held
    // with nothing on screen.
    if (s.pending && !s.shown && s.held.length && !pendingQuestion(J, t, meta)) { s.pending = null; release(t, s.held[0]); }
    if (s.shown) out.open.push(s.shown); out.held.push(...s.held);
  }
  return out;
}
// The review question an answer most likely answers when it names none: the one on the learner's
// screen in its thread when it was sent, the thread having no question of its own open then (so
// the answer closed nothing), and still open now. An answer typed in the one box went out with no
// question twice in a row (2026-12-04, #166): the box had been left on "a reply in
// thread b" and didn't take the review question the send itself revealed. The question stayed
// open, the queue behind it stopped, and the tutor could only withdraw an answered question. The
// box is fixed (learn.js pendingChoice); this is the net for whatever else sends one unlinked:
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
