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

// Instructions to the tutor inside a message. A line the learner begins with ">" is said to the
// tutor ("> shorter explanations please"), not part of their answer (the learner, 2026-11-29:
// keep them out of the stored answer, so later tutors and the wiki have less noise). The server
// splits a message when it saves it: the entry's "text" is the answer without those lines and
// "toTutor" holds them, one per line, without the ">". The composer uses the same function to
// tint the lines while they are typed, so what looks like an instruction is one.
//  - a line inside a fenced code block (``` or ~~~) is never one, nor is a line beginning ">="
//    (a comparison at the start of a line);
//  - quoted: the message begins with the selection the learner asked about, which the UI writes
//    as a ">" block (entry.quote names its message). That first block stays in the text.
// -> { text, toTutor, lines: [true where line i of the input is an instruction] }
export function splitToTutor(raw, { quoted = false } = {}) {
  const src = String(raw || '').split('\n'), lines = [], keep = [], said = [];
  let fence = null, inQuote = quoted;
  for (const l of src) {
    const f = l.match(/^ {0,3}(`{3,}|~{3,})/);
    let is = false;
    if (f && !fence) fence = f[1][0];
    else if (f && fence === f[1][0] && !l.replace(/^ {0,3}[`~]+/, '').trim()) fence = null;
    else if (!fence && l.trim() === '$$') fence = '$';
    else if (fence === '$' && l.trim() === '$$') fence = null;
    // an instruction is words: ">" before a number, a sign, a bracket or a formula is the answer's
    // own "greater than" ("> 5 so it grows", ">0", "> $x$"), and taking it out would change the answer
    else if (!fence && /^>+\s*($|(?![\d.,+\-−(\[\\$=<~≈±∞])\S)/u.test(l)) is = !inQuote;
    if (!/^>/.test(l)) inQuote = false;
    lines.push(is);
    if (is) { const t = l.replace(/^>+ ?/, '').trimEnd(); if (t) said.push(t); }
    else keep.push(l);
  }
  return { text: keep.join('\n').replace(/\n{3,}/g, '\n\n').trim(), toTutor: said.join('\n'), lines };
}
// a learner's message that was only instructions to the tutor: nothing to grade, nothing asked
export const noteOnly = e => !!e && e.role === 'user' && !!e.toTutor && !String(e.text || '').trim();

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
  const answered = J.some(e => e.role === 'tutor' && e.kind === 'message' && e.ts >= u.ts && e.id !== u.id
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
    if (e.role === 'user' && answered.has(e.id)) { if (pending && answered.get(e.id) === pending.id) pending = null; continue; }
    if (track && trackOf(e) !== track) continue;
    if (e.role === 'tutor' && e.kind === 'message' && e.question && !e.queue) pending = e;   // a queued review question is open on its own (openQueue)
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

// How many of the learner's answers went to other questions of its thread since this one was
// asked. With several questions open side by side the box offers the one asked last, and a tutor
// that keeps the queue topped up keeps an older question from ever being that one: it stood for a
// day and a half and 13 answers, and nothing showed it to the tutor or the learner. So `resume`,
// `pending` and the strip above the answer box say so.
export function passedOver(J, q) {
  const t = trackOf(q); let n = 0, on = false;
  for (const e of J) {
    if (e.id === q.id) { on = true; continue; }
    if (on && e.role === 'user' && e.kind === 'answer' && !e.imported && e.replyTo && e.replyTo !== q.id && trackOf(e) === t) n++;
  }
  return n;
}
export const PASSED_OVER = 3;   // from here on it is said aloud

// Review queue (`bin/learn post --queue`, two threads only): besides its one pending question a
// thread can hold several review questions prepared ahead, each a message with "queue": true. They
// are open side by side and answered in any order, so the learner always has something to do while
// the tutor writes (the learner's idea, 2026-11-25: the second thread is mostly review, and its
// questions can be ready before they're needed). One is closed by the learner's answer to it
// (replyTo), by "skip" on it, or by a grade that names it; each answer is graded on its own
// (`post --grade … --grade-of <answer>`). A queued question never is, and never closes, the
// thread's pending question. Folding the threads back into one drops the queue.
export function openQueue(J, meta = metaIds(J), tracks = tracksState(J)) {
  if (!tracks.open) return [];
  const closed = new Set();
  for (const e of J) {
    if (e.role === 'user' && e.replyTo && !e.imported && (e.kind === 'answer' || (e.kind === 'action' && /^skip\b/i.test(e.text || '')))) closed.add(e.replyTo);
    else if (e.kind === 'grade' && e.questionId) closed.add(e.questionId);
  }
  return J.filter(e => e.queue && e.role === 'tutor' && e.kind === 'message' && e.question && !meta.has(e.id) && e.ts >= tracks.since && !closed.has(e.id));
}
