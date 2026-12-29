// Threads and entries already in the journal: two threads, a question withdrawn or reopened, messages
// tagged as app talk or private.
'use strict';
const S = require('../store');
const { viaServer } = require('../client');
const { argv, flags, die, topicOf, firstLine } = require('./common');

const commands = {};

// Two threads (docs/method.md "Two threads"): open a second thread next to the main one, or close it.
commands.track = async () => {
  const f = flags(argv, { topic: 'string' });
  const topic = topicOf(f);
  const [op, a, b] = f._;
  const J = S.readJournal(topic), st = S.tracksState(J);
  if (!op) {
    if (!st.open) { console.log('one thread (open a second with `bin/learn track open "title a" "title b"`)'); return; }
    for (const t of ['a', 'b']) { const p = S.pendingQuestion(J, t); console.log(`${t}: ${st.titles[t] || '-'}${p ? `  · pending ${p.id}` : ''}`); }
    return;
  }
  let entry;
  if (op === 'open') {
    if (!b && !st.titles.b) die('usage: track [t] open "title of the main thread (a)" "title of the second (b)"');
    entry = { role: 'tutor', kind: 'tracks', open: true, titles: { a: a || st.titles.a, b: b || st.titles.b } };
  } else if (op === 'close') {
    if (!st.open) die('only one thread is open');
    entry = { role: 'tutor', kind: 'tracks', open: false };
    // queued review questions the learner was never shown go with the second thread
    const held = S.queueState(J).held;
    if (held.length) console.log(`${held.length} review question(s) still held in the queue were never shown to the learner and are dropped: ${held.map(q => q.id).join(', ')} (\`bin/learn show <id>\` to reuse one)`);
  } else if (op === 'rename') {
    // a thread's subject drifts over days: the tab should say what it is about now
    if (!st.open) die('only one thread is open: nothing to rename');
    if (!['a', 'b'].includes(a) || !String(b || '').trim()) die('usage: track [t] rename a|b "new title"');
    entry = { role: 'tutor', kind: 'tracks', open: true, rename: true, titles: { ...st.titles, [a]: String(b).trim() } };
  } else die('usage: track [t] [open "title a" "title b" | rename a|b "new title" | close]');
  const [saved] = await viaServer('POST', '/api/append', { topic, entries: [entry] }, () => S.appendJournal(topic, [entry]));
  if (entry.rename) { console.log(`thread ${a} of ${topic} is now "${entry.titles[a]}" (${saved.id}); nothing else changes.`); return; }
  console.log(entry.open ? `two threads open in ${topic} (${saved.id}): a = ${entry.titles.a}, b = ${entry.titles.b}. Post the first thread-b message with --track b; every lesson post now needs --track.`
    : `back to one thread in ${topic} (${saved.id}). Pending questions now: ${S.pendingQuestion(S.readJournal(topic))?.id || 'none'}.`);
};

// `question withdraw <id> [--note why]`: close an open question nobody will answer, without asking a
// new one (2026-12-02: a question passed over for two days could only be replaced, and the review
// questions held behind it waited for the replacement too). A journal entry; the UI marks the
// message "withdrawn", pending/resume/wait stop offering it, and a held review question is let through.
commands.question = async () => {
  const sub = argv[0];
  if (sub === 'reopen') return questionReopen();
  if (sub !== 'withdraw') die('usage: question withdraw|reopen [--topic t] <msg-id> [--note "why"]');
  const f = flags(argv.slice(1), { topic: 'string', note: 'string' });
  if (!f.topic) f.topic = (String(f._.find(x => /^[a-z0-9][a-z0-9-]*\/\d/.test(x)) || '').match(/^([a-z0-9-]+)\//) || [])[1];
  const topic = topicOf(f, true);
  const id = String(f._.find(x => /\d{4}-\d\d-\d\d\.\d+/.test(String(x))) || '').replace(/^(msg:|[a-z0-9-]+\/)/, '');
  if (!id) die('usage: question withdraw [--topic t] <msg-id> [--note "why"]   (`bin/learn pending` lists the open ones)');
  const J = S.readJournal(topic), e = J.find(x => x.id === id);
  if (!e) die(`no entry ${id} in ${topic}`);
  if (!(e.role === 'tutor' && e.kind === 'message' && e.question)) die(`${id} is not a question of yours (a tutor message with a :::question box)`);
  if (S.withdrawn(J).has(id)) die(`${id} is already withdrawn`);
  const t = S.trackOf(e), qs = S.queueState(J);
  const open = S.pendingQuestion(J, S.tracksState(J).open ? t : null)?.id === id || qs.open.some(q => q.id === id) || qs.held.some(q => q.id === id) || qs.holding.some(q => q.id === id);
  if (!open) die(`${id} is not open: it was answered, graded or replaced already (bin/learn pending lists the open ones)`);
  const entries = [{ role: 'tutor', kind: 'withdraw', target: id, ...(f.note ? { note: f.note } : {}), ...(e.track ? { track: e.track } : {}) }];
  const [saved] = await viaServer('POST', '/api/append', { topic, entries }, () => S.appendJournal(topic, entries));
  const after = S.queueState(S.readJournal(topic)), shown = after.open.find(q => q.id !== id && !qs.open.some(x => x.id === q.id));
  console.log(`withdrawn ${id} (${saved.id}): ${firstLine(questionTextOf(e), 80)}`);
  console.log(shown ? `the next review question is on screen now: ${shown.id}` : 'Say so in your next message if the learner may still be thinking about it.');
};
const questionTextOf = e => S.questionText(e.text) || e.text || '';
// `question reopen <id> [--note why]`: the learner's answer was only a remark ("I already answered
// that", "see above"), and it closed the question: a { kind: "tag", tag: "remark", ids: [answer] }
// entry makes it read as a message of theirs that answers nothing (journal.js applyCorrections), so
// the question is open again, in the box too (#233). <id>: the question, or the answer.
async function questionReopen() {
  const usage = 'usage: question reopen [--topic t] <question-or-answer-id> [--note "why"]';
  const f = flags(argv.slice(1), { topic: 'string', note: 'string' });
  if (!f.topic) f.topic = (String(f._.find(x => /^[a-z0-9][a-z0-9-]*\/\d/.test(x)) || '').match(/^([a-z0-9-]+)\//) || [])[1];
  const topic = topicOf(f, true);
  const id = String(f._.find(x => /\d{4}-\d\d-\d\d\.\d+/.test(String(x))) || '').replace(/^(msg:|[a-z0-9-]+\/)/, '');
  if (!id) die(usage);
  const J = S.readJournal(topic), byId = new Map(J.map(e => [e.id, e])), e = byId.get(id);
  if (!e) die(`no entry ${id} in ${topic}`);
  const two = S.tracksState(J).open, meta = S.metaIds(J);
  const isQ = x => x && x.role === 'tutor' && x.kind === 'message' && x.question;
  const isAns = x => x && x.role === 'user' && x.kind === 'answer' && !x.imported && !meta.has(x.id);
  // the question an answer closed: the one it names, or the thread's open one when it was sent
  const closedBy = a => a.replyTo ? byId.get(a.replyTo) : S.pendingQuestion(J.slice(0, J.indexOf(a)), two ? S.trackOf(a) : null);
  let q, a;
  if (isQ(e)) {
    q = e;
    a = J.filter(x => isAns(x) && x.ts >= q.ts && x.replyTo === q.id).pop() || J.find(x => isAns(x) && x.ts >= q.ts && !x.replyTo && closedBy(x)?.id === q.id);
    if (!a) die(`no answer of the learner's closed ${id}${S.pendingQuestion(J, two ? S.trackOf(q) : null)?.id === id ? ': it is open' : ''} (bin/learn pending lists the open ones)`);
  } else if (isAns(e)) {
    a = e; q = closedBy(a);
    if (!isQ(q)) die(`${id} answers no question of yours`);
  } else die(`${id} is neither a question of yours nor an answer of the learner's`);
  if (S.withdrawn(J).has(q.id)) die(`${q.id} was withdrawn: ask it again as a new question if it is still wanted`);
  const g = S.finalGrades(J).find(x => x.target === a.id);
  if (g) die(`${a.id} is graded (${g.verdict}): it was taken as an answer. To change that: bin/learn grade ${a.id} <verdict> --note "why"; or ask the question again as a new one`);
  const later = J.slice(J.indexOf(a) + 1).filter(x => isAns(x) && (!two || S.trackOf(x) === S.trackOf(a)));
  if (later.length) die(`the learner has answered since in ${two ? 'thread ' + S.trackOf(a) : 'the lesson'} (${later.slice(-3).map(x => x.id).join(', ')}): reopened, ${q.id} would stand behind that. Ask it again as a new question where they are`);
  // your reply to it, posted already and held by the app (journal.js queueState, reopen): shown by the tag
  const wasHeld = S.queueState(J).hidden, heldReply = J.find(x => x.role === 'tutor' && x.kind === 'message' && x.replyTo === a.id && wasHeld.has(x.id));
  const entries = [{ role: 'tutor', kind: 'tag', tag: 'remark', ids: [a.id], ...(f.note ? { note: f.note } : {}) }];
  const [saved] = await viaServer('POST', '/api/append', { topic, entries }, () => S.appendJournal(topic, entries));
  const J2 = S.readJournal(topic), qs = S.queueState(J2);
  const open = S.pendingQuestion(J2, two ? S.trackOf(q) : null)?.id === q.id || qs.open.some(x => x.id === q.id) || qs.held.some(x => x.id === q.id);
  console.log(`reopened ${q.id} (${saved.id}): ${firstLine(questionTextOf(q), 80)}\n${a.id} now reads as a message of theirs, not an answer: "${firstLine(a.text || '', 80)}"`);
  const reply = heldReply && !qs.hidden.has(heldReply.id) ? `Your reply ${heldReply.id}, which the app was holding, is on their screen now.` : 'Your reply to it comes at once.';
  console.log(open ? `It is in the learner's answer box again. ${reply} Say there that the question is still open.` : `${heldReply ? reply + '\n' : ''}note: ${q.id} is not open even so (another question of the thread stands after it): ask it again as a new question.`);
}

// meta and private: an appended { kind: 'tag', tag, ids } entry over past messages, never an edit
// (ids as 2026-11-22.33, <topic>/<id> or msg:<id>); --off appends one that takes them back.
async function tagCommand({ tag, usage, isMessage, tagged, already, line, after }) {
  const f = flags(argv, { topic: 'string', off: 'bool' });
  if (!f.topic) f.topic = (String(f._.find(x => /^[a-z0-9][a-z0-9-]*\/\d/.test(x)) || '').match(/^([a-z0-9-]+)\//) || [])[1];
  const topic = topicOf(f, true);
  const J = S.readJournal(topic), byId = new Map(J.map(e => [e.id, e]));
  const ids = [...new Set(f._.map(x => String(x).replace(/^(msg:|[a-z0-9-]+\/)/, '')))];
  if (!ids.length) die(usage);
  for (const id of ids) {
    const e = byId.get(id);
    if (!e) die(`no entry ${id} in ${topic}`);
    if (!isMessage(e)) die(`${id} is a ${e.kind} entry, not a message`);
  }
  const was = tagged(J), todo = ids.filter(id => was.has(id) === !!f.off);
  if (!todo.length) { console.log(`nothing to do: ${ids.join(', ')} ${f.off ? 'not' : 'already'} ${already}`); return; }
  const entries = [{ role: 'tutor', kind: 'tag', tag, ids: todo, ...(f.off ? { off: true } : {}) }];
  const [saved] = await viaServer('POST', '/api/append', { topic, entries }, () => S.appendJournal(topic, entries));
  for (const id of todo) console.log(line(byId.get(id), f.off));
  console.log(after(saved, f.off, todo));
}

// Tag past entries as app talk ("meta"). They stay in the journal and the thread (dimmed,
// collapsed), but out of the learning record: wiki, session pages, stats, msgs, resume.
commands.meta = () => tagCommand({
  tag: 'meta', tagged: S.metaIds, already: 'tagged as app talk',
  usage: 'usage: meta [topic] <id>… [--off]   (ids like 2026-11-22.33; `bin/learn recent` lists them)',
  isMessage: e => ['message', 'answer', 'ask', 'action', 'start', 'meta'].includes(e.kind),
  line: (e, off) => `${off ? 'untagged' : 'tagged'} ${e.id} [${e.role === 'tutor' ? 'tutor' : e.kind}] ${firstLine(e.text, 80)}`,
  after: (saved, off) => `(${saved.id}: ${off ? 'back in' : 'out of'} the learning record: wiki, session pages, stats, msgs, resume)`,
});

// Mark learner messages as personal health content (docs/formats.md, ":::private"). Nothing
// changes on screen or in the learning record; a view of their learning that others may see
// leaves these messages out.
commands.private = () => tagCommand({
  tag: 'private', tagged: S.privateIds, already: 'marked private',
  usage: 'usage: private [topic] <id>… [--off]   (the learner\'s messages that tell their own health: illnesses, medication, supplements)',
  isMessage: e => !!e.text,
  line: (e, off) => `${off ? 'unmarked' : 'marked private'} ${e.id} ${firstLine(e.text, 80)}`,
  after: (saved, off, todo) => `(${saved.id}: nothing changes for the learner; a shared view of their learning ${off ? 'may show' : 'leaves out'} ${todo.length > 1 ? 'these' : 'this one'})`,
});

module.exports = { commands };
