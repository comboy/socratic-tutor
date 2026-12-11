// The three checklists in the data home that agents and the learner leave each other, outside the
// lessons: feedback.md (the builder's queue), questions.md (decisions for the learner) and
// needs-you.md (what only the learner can fix). Everything here is also exported by app/store.js,
// which is how the rest of the code reaches it (S.appendFeedback, S.addQuestion, S.NEEDS…).
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('./store');
const { ROOT, FEEDBACK, ensureDir, readText, withLock, localDate } = S;

// ---------- meta feedback (learner or tutor -> builder) ----------
// feedback.md in the data home: a checklist the builder job works through (`- [ ]` open, `- [x]`
// done). The learner adds items with the UI's feedback box, the tutor with `bin/learn feedback`.
// Never journaled or queued for the tutor.
// An item's number is the line it starts on (#105: the item on line 105): that is how the learner
// and the tutors name items, so nothing here ever inserts or removes a line; a note is appended to
// the item's last line, under the lock (the UI, the tutor and the jobs all write this file).
function appendFeedback(text, context, source = 'learner') {
  // (no blank lines: an item is its first line and the indented lines under it, so a blank one would end it)
  const lines = String(text || '').replace(/\r\n?/g, '\n').trim().split('\n').map(l => l.trimEnd()).filter(l => l.trim());
  if (!lines.join('').trim()) throw new Error('empty');
  if (lines.join('\n').length > 4000) throw new Error('too long (4000 characters max)');
  const ctx = String(context || '').replace(/[\s()]+/g, ' ').trim().slice(0, 80);
  const bullet = `- [ ] ${localDate()} (${source}${ctx ? ', ' + ctx : ''}): ` + lines.map((l, i) => (i && l ? '      ' + l : l)).join('\n');
  ensureDir(ROOT);
  return withLock(FEEDBACK, () => {
    const cur = readText(FEEDBACK, null);
    const head = cur == null ? FEEDBACK_HEAD : cur && !cur.endsWith('\n') ? '\n' : '';
    fs.appendFileSync(FEEDBACK, head + bullet + '\n');
    const n = (cur == null ? FEEDBACK_HEAD : cur + head).split('\n').length;   // the line it starts on
    return { ok: true, file: path.relative(ROOT, FEEDBACK), bullet, n };
  });
}
const FEEDBACK_HEAD = `# Feedback for the builder

Remarks about the app and the learning process, from the learner (feedback box in the UI) and the
tutor (\`bin/learn feedback\`). The builder job (\`bin/learn away\`, or the "I'm away" button) works
through the open items: \`- [ ]\` open, \`- [x]\` done, with a note on what was done. An item's
number is the line it starts on, so lines are never inserted or removed: \`bin/learn feedback done
<n> "what changed (commit)"\` ticks one.

`;
// a whole file at once (another process never reads it half-written)
function writeText(p, t) { fs.writeFileSync(p + '.tmp', t); fs.renameSync(p + '.tmp', p); }
// -> [{ n, open, date, source, text, first, last }]: n is the 1-based line the item starts on,
// first/last the 0-based lines it spans (continuation lines are indented).
function feedbackItems(t = readText(FEEDBACK, '')) {
  const out = [];
  let cur = null;
  t.split('\n').forEach((l, i) => {
    const m = l.replace(/\r$/, '').match(/^- \[([ x])\] (?:(\d{4}-\d\d-\d\d) )?(?:\(([^)]*)\): )?(.*)$/);
    if (m) { cur = { n: i + 1, open: m[1] === ' ', date: m[2] || '', source: m[3] || '', text: m[4], first: i, last: i }; out.push(cur); return; }
    if (cur && /^ {2,}\S/.test(l)) { cur.last = i; cur.text += '\n' + l.trim(); return; }
    cur = null;
  });
  return out;
}
function openFeedback() {
  return (readText(FEEDBACK, '').match(/^- \[ \] .*(?:\n {2,}.*)*/gm) || []);
}
// Append a note to item n (on its last line, so no line moves); tick: mark it done too.
// -> the item as it was, or null when no item starts on line n (or, with tick, it is done already).
function noteFeedback(n, note, { tick = false } = {}) {
  note = String(note || '').replace(/\s+/g, ' ').trim();
  return withLock(FEEDBACK, () => {
    const t = readText(FEEDBACK, '');
    const it = feedbackItems(t).find(x => x.n === Number(n));
    if (!it || (tick && !it.open)) return null;
    const L = t.split('\n');
    if (tick) L[it.first] = L[it.first].replace('- [ ]', '- [x]');
    L[it.last] = L[it.last].replace(/\r$/, '').replace(/\s+$/, '') + ' ' + note;
    writeText(FEEDBACK, L.join('\n'));
    return it;
  });
}
// Decisions for the learner (questions.md in the data home): `bin/learn ask-learner "…" [--item n]`.
// They reach the learner in the app, never in a report (they don't read reports) and no longer in
// the lesson either: asked there they put app talk into lessons and still waited for days. The
// away button carries a count; behind it a page lists each with Yes / No / Not now and a line of
// text. An answer is written here and, for a decision about a feedback item, on that item's line,
// so whoever reads the queue next sees it. One line per decision:
//   - [ ] 2026-12-03 (builder, #105): what changes for them, the recommendation and why
//   - [ ] … → 2026-12-03 not now (learner)          still open; out of the count for LATER_DAYS
//   - [x] … → 2026-12-04 yes (learner): their line  answered (yes / no)
//   - [x] … → 2026-12-04: what happened             closed by an agent (`ask-learner --done`)
// A decision can name its choices (`--options "Show once|Keep both"`, #238): they are the buttons
// instead of Yes / No, so the learner picks the thing itself instead of reading which one "yes"
// means. Written at the end of the text, and the pick like an answer:
//   - [ ] 2026-12-11 (maintain, #238): what changes … [options: Show once | Keep both]
//   - [x] … [options: …] → 2026-12-11 picked "Keep both" (learner): their line
// Their line alone, sent without a button (Send), when neither fits:
//   - [x] … → 2026-12-11 replied (learner): their line
// n: the decision's place among all ever written, so it stays the same while others are closed or added.
const QUESTIONS = path.join(ROOT, 'questions.md');
const QUESTIONS_HEAD = `# Decisions for the learner\n\nLeft by the agents (\`bin/learn ask-learner "what changes, your recommendation and why" [--item <n>] [--options "A|B"]\`).\nThe app shows the open ones behind the away button, with their options (or Yes / No) and Not now; the answer\nis written here and on the feedback item it is about. \`- [ ]\` open, \`- [x]\` answered or closed.\n\n`;
const Q_LINE = /^- \[([ x])\] (\d{4}-\d\d-\d\d) \(([^)]*)\): (.*)$/;
const Q_LATER = / → (\d{4}-\d\d-\d\d) not now \(learner\)$/;
const Q_ANSWER = /^(.*) → (\d{4}-\d\d-\d\d) (yes|no|replied|picked "([^"]*)") \(([^)]*)\)(?:: (.*))?$/;
const Q_OPTIONS = /\s*\[options: ([^\]]*)\]$/;
const OPTIONS_MAX = 5, OPTION_LEN = 60;
// --options "A|B": the choices, checked; [] when none given
function parseOptions(v) {
  if (v == null || v === '') return [];
  const list = (Array.isArray(v) ? v : String(v).split('|')).map(o => String(o).replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (list.length < 2) throw new Error('--options: at least two choices, separated by | ("Show once|Keep both")');
  if (list.length > OPTIONS_MAX) throw new Error(`--options: at most ${OPTIONS_MAX} choices (the learner picks between a few)`);
  for (const o of list) {
    if (o.length > OPTION_LEN) throw new Error(`--options: "${o.slice(0, 30)}…" is long for a button (${OPTION_LEN} characters at most): name the choice, the question says the rest`);
    if (/["\[\]→]/.test(o)) throw new Error(`--options: no quotes, brackets or arrows in a choice ("${o}")`);
    if (/^not now$/i.test(o)) throw new Error('--options: "Not now" is always there, leave it out');
  }
  if (new Set(list.map(o => o.toLowerCase())).size < list.length) throw new Error('--options: two choices are the same');
  return list;
}
const Q_DONE = /^(.*) → (\d{4}-\d\d-\d\d): (.*)$/;
const LATER_DAYS = 3;
function questions() {
  const out = [];
  readText(QUESTIONS, '').split('\n').forEach((l, i) => {
    const m = l.replace(/\r$/, '').match(Q_LINE); if (!m) return;
    const [by, ...rest] = m[3].split(/,\s*/), item = (rest.join(' ').match(/#(\d+)/) || [])[1];
    const q = { n: out.length + 1, line: i, date: m[2], by, item: item ? Number(item) : null, open: m[1] === ' ', text: m[4], options: null, later: null, answer: null };
    if (q.open) { const lm = q.text.match(Q_LATER); if (lm) { q.later = lm[1]; q.text = q.text.slice(0, lm.index); } }
    else {
      const a = q.text.match(Q_ANSWER), d = !a && q.text.match(Q_DONE);
      if (a) { q.text = a[1]; q.answer = { date: a[2], how: a[4] != null ? 'picked' : a[3], ...(a[4] != null ? { pick: a[4] } : {}), by: a[5], note: a[6] || '' }; }
      else if (d) { q.text = d[1]; q.answer = { date: d[2], how: 'closed', by: '', note: d[3] }; }
      else q.answer = { date: q.date, how: 'closed', by: '', note: '' };
    }
    const om = q.text.match(Q_OPTIONS);
    if (om) { q.options = om[1].split('|').map(o => o.trim()).filter(Boolean); q.text = q.text.slice(0, om.index); }
    out.push(q);
  });
  return out;
}
const openQuestions = () => questions().filter(q => q.open);
// put off ("not now") lately: still open, but out of the away button's count until then
const laterUntil = q => q.later ? localDate(new Date(Date.parse(q.later + 'T12:00:00') + LATER_DAYS * 864e5)) : null;
const isLater = (q, today = localDate()) => !!q.later && laterUntil(q) > today;
// item: the feedback item (its line number) the decision is about; it must be an open one.
// The same open question again is not added twice.
// options: the choices, shown as the buttons (--options "A|B"); none: Yes / No.
function addQuestion(text, by = 'cli', { item = null, options = null } = {}) {
  text = String(text).replace(/\s+/g, ' ').trim();
  if (!text) throw new Error('ask-learner: say what changes for them, your recommendation and why');
  const opts = parseOptions(options);
  by = String(by).replace(/[(),#\s]+/g, ' ').trim() || 'cli';
  if (item != null) {
    const it = feedbackItems().find(x => x.n === Number(item));
    if (!it) throw new Error(`no feedback item starts on line ${item} (bin/learn feedback lists them)`);
    if (!it.open) throw new Error(`feedback item ${item} is done already`);
  }
  return withLock(QUESTIONS, () => {
    const same = openQuestions().find(q => q.text === text);
    if (same) return { ...same, added: false };
    const cur = readText(QUESTIONS, null);
    ensureDir(ROOT);
    fs.appendFileSync(QUESTIONS, (cur == null ? QUESTIONS_HEAD : cur && !cur.endsWith('\n') ? '\n' : '') + `- [ ] ${localDate()} (${by}${item != null ? `, #${Number(item)}` : ''}): ${text}${opts.length ? ` [options: ${opts.join(' | ')}]` : ''}\n`);
    return { ...questions().pop(), added: true };
  });
}
// The learner's answer from the app: how is yes, no, picked (one of the decision's options: pick),
// replied (their line alone) or later ("not now"); note: their line of text. All but later close
// it and, when it is about a feedback item, append the answer to that item.
// -> { q, item } (item: the feedback item noted, if any), or null when it isn't open.
const ANSWER_HOW = ['yes', 'no', 'picked', 'replied', 'later'];
function answerQuestion(n, how, note = '', by = 'learner', pick = null) {
  if (!ANSWER_HOW.includes(how)) throw new Error('answer: yes, no, picked, replied or later');
  // one line (a line break they typed becomes ' / '), and no '→' in it: it separates the closing
  // from the text, in this file and on the feedback item
  note = String(note || '').replace(/\s*\n\s*/g, ' / ').replace(/\s+/g, ' ').replace(/→/g, '->').trim().slice(0, 4000);   // web/js/waiting.js ANSWER_MAX
  if (how === 'replied' && !note) throw new Error('nothing written to send');
  const q = withLock(QUESTIONS, () => {
    const q = openQuestions().find(x => x.n === Number(n));
    if (!q) return null;
    // a pick is one of its options, and only a decision with options has picks (or yes / no)
    if (how === 'picked' && !(q.options || []).includes(pick)) throw new Error('that is not one of its choices');
    if ((how === 'yes' || how === 'no') && q.options) throw new Error('this one is answered with its choices');
    const L = readText(QUESTIONS, '').split('\n');
    const line = L[q.line].replace(/\r$/, '').replace(Q_LATER, '');
    const said = how === 'picked' ? `picked "${pick}"` : how;
    L[q.line] = how === 'later' ? `${line} → ${localDate()} not now (learner)`
      : line.replace('- [ ]', '- [x]') + ` → ${localDate()} ${said} (${String(by).replace(/[()]/g, '')})${note ? ': ' + note : ''}`;
    writeText(QUESTIONS, L.join('\n'));
    return q;
  });
  if (!q) return null;
  let item = null;
  if (how !== 'later' && q.item) {
    const said = how === 'picked' ? `picked "${pick}"` : how;
    try { item = noteFeedback(q.item, `→ learner, ${localDate()}: ${said}${note ? ': ' + note : ''} (decision ${q.n})`); } catch {}
  }
  return { q, item };
}
// closed by an agent (`ask-learner --done n "…"`): asked another way, no longer needed, withdrawn
function doneQuestion(n, answer) {
  return withLock(QUESTIONS, () => {
    const q = openQuestions().find(x => x.n === Number(n));
    if (!q) return null;
    const L = readText(QUESTIONS, '').split('\n');
    L[q.line] = L[q.line].replace(/\r$/, '').replace(Q_LATER, '').replace('- [ ]', '- [x]') + ` → ${localDate()}: ${String(answer).replace(/\s+/g, ' ').trim()}`;
    writeText(QUESTIONS, L.join('\n'));
    return q;
  });
}
// For an agent's prompt: decisions still open (the feedback items they hold up) and the answers
// given since `since` (a date). '' when there is nothing to say.
function questionsBrief(since = localDate(new Date(Date.now() - 14 * 864e5))) {
  const all = questions();
  const open = all.filter(q => q.open), answered = all.filter(q => !q.open && q.answer && q.answer.date >= since).slice(-8);
  if (!open.length && !answered.length) return '';
  const about = q => q.item ? ` (about feedback #${q.item})` : '';
  return [...open.map(q => `- ${q.n}. open since ${q.date}${isLater(q) ? `, put off by the learner on ${q.later}` : ''} (${q.by})${about(q)}: ${q.text}${q.options ? ` [options: ${q.options.join(' | ')}]` : ''}`),
    ...answered.map(q => `- ${q.n}. ${q.answer.how === 'closed' ? 'closed' : q.answer.how === 'picked' ? `answered: picked "${q.answer.pick}"` : q.answer.how === 'replied' ? 'answered in their own words' : `answered ${q.answer.how.toUpperCase()}`} ${q.answer.date}${q.answer.note ? `: "${q.answer.note}"` : ''}${about(q)}, was: ${q.text}`)].join('\n');
}
// Things only the learner can fix, from any agent (needs-you.md in the data home): a login that
// expired, a permission the agent wasn't given, something to install or pay for. Not questions
// about goals or taste (those are decisions: questions.md above) and not problems
// an agent can solve itself. The UI lists the open ones with the decisions, behind the away button,
// and counts them on it, so a job that hit a wall doesn't fail silently (57 commits once sat unpushed
// for two days because a push needed credentials and nothing said so). One line per item:
//   - [ ] 2026-11-28 (builder): what's wrong, what it holds up, what to do
//   - [x] … → 2026-11-29 done (learner)            the learner says they did it: check, carry on
//   - [x] … → 2026-11-29 dismissed (learner)       they won't: don't raise it again, work around it
//   - [x] … → 2026-11-29 resolved (builder): note  an agent saw that it's no longer true
const NEEDS = path.join(ROOT, 'needs-you.md');
const NEEDS_HEAD = `# Needs you\n\nThings only you can fix (a login, a permission, something to install), left by the agents with\n\`bin/learn needs-you "what's wrong, what it holds up, what to do"\`. The app shows the open ones\nbehind the away button, with the decisions. \`- [ ]\` open, \`- [x]\` closed, with how. Keep the lines: an item's\nnumber is its place in this file.\n\n`;
const NEED_LINE = /^- \[([ x])\] (\d{4}-\d\d-\d\d) \(([^)]*)\): (.*)$/;
// the closing of a ticked line: the last " → date how (by)" in it (an open item's text may quote one)
const NEED_CLOSE = /^(.*) → (\d{4}-\d\d-\d\d) (done|dismissed|resolved) \(([^)]*)\)(?:: ((?:(?! → \d{4}-\d\d-\d\d (?:done|dismissed|resolved) \().)*))?$/;
const NEED_HOW = ['done', 'dismissed', 'resolved'];
// -> [{ n, line, date, by, text, open, closed: { date, how, by, note } | null }], oldest first.
// n: the item's place among all ever written, so it stays the same while others are closed or added.
function needs() {
  const out = [];
  readText(NEEDS, '').split('\n').forEach((l, i) => {
    const m = l.replace(/\r$/, '').match(NEED_LINE); if (!m) return;
    const open = m[1] === ' ', c = open ? null : m[4].match(NEED_CLOSE);
    // (a line ticked by hand has no closing: resolved, on the day it was written)
    out.push({ n: out.length + 1, line: i, date: m[2], by: m[3], text: c ? c[1] : m[4], open, closed: open ? null : { date: c ? c[2] : m[2], how: c ? c[3] : 'resolved', by: c ? c[4] : '', note: (c && c[5]) || '' } });
  });
  return out;
}
const openNeeds = () => needs().filter(x => x.open);
// like: the start of the text that makes two items the same problem (default: the whole text).
// An open item that starts with it is returned instead of a second one being added; so is one the
// learner dismissed in the last `quiet` days (they said no: asking again each run would be nagging).
// Writers are many (each job's CLI calls, the runner, a click in the UI), hence the lock.
function addNeed(text, by = 'cli', { like, quiet = 30 } = {}) {
  text = String(text).replace(/\s+/g, ' ').trim();
  if (!text) throw new Error('needs-you: say what is wrong and what to do');
  by = String(by).replace(/[()\s]+/g, ' ').trim() || 'cli';
  return withLock(NEEDS, () => {
    const all = needs(), is = x => like ? x.text.startsWith(like) : x.text === text;
    const since = localDate(new Date(Date.now() - quiet * 864e5));
    const same = all.find(x => x.open && is(x)) || all.find(x => !x.open && x.closed.how === 'dismissed' && x.closed.date >= since && is(x));
    if (same) return { ...same, added: false };
    const cur = readText(NEEDS, null);
    ensureDir(ROOT);
    fs.appendFileSync(NEEDS, (cur == null ? NEEDS_HEAD : cur && !cur.endsWith('\n') ? '\n' : '') + `- [ ] ${localDate()} (${by}): ${text}\n`);
    return { ...needs().pop(), added: true };
  });
}
function closeNeed(n, how = 'resolved', by = 'cli', note = '') {
  if (!NEED_HOW.includes(how)) throw new Error(`needs-you: how is one of ${NEED_HOW.join(', ')}`);
  return withLock(NEEDS, () => {
    const q = openNeeds().find(x => x.n === Number(n));
    if (!q) return null;
    const L = readText(NEEDS, '').split('\n');
    note = String(note || '').replace(/\s+/g, ' ').trim();
    L[q.line] = L[q.line].replace(/\r$/, '').replace('- [ ]', '- [x]') + ` → ${localDate()} ${how} (${String(by).replace(/[()]/g, '')})${note ? ': ' + note : ''}`;
    fs.writeFileSync(NEEDS, L.join('\n'));
    return q;
  });
}
// For an agent's prompt: what is waiting on the learner, and what they closed lately (so "done"
// gets checked and "dismissed" isn't raised again). '' when there is nothing to say.
function needsBrief(days = 14) {
  const all = needs(), since = localDate(new Date(Date.now() - days * 864e5));
  const open = all.filter(x => x.open), closed = all.filter(x => !x.open && (x.closed.date || '') >= since).slice(-6);
  if (!open.length && !closed.length) return '';
  return [...open.map(x => `- ${x.n}. open since ${x.date} (${x.by}): ${x.text}`),
    ...closed.map(x => `- ${x.n}. ${x.closed.how} ${x.closed.date} (${x.closed.by})${x.closed.note ? ': ' + x.closed.note : ''}, was: ${x.text}`)].join('\n');
}

module.exports = {
  appendFeedback, openFeedback, feedbackItems, noteFeedback,
  QUESTIONS, questions, openQuestions, addQuestion, answerQuestion, doneQuestion, questionsBrief, isLater, laterUntil, LATER_DAYS,
  NEEDS, needs, openNeeds, addNeed, closeNeed, needsBrief,
};
// (store.js adds these to its exports when it loads this file; when this file is required first,
// the store it loads finds it half-made, so it adds them itself)
Object.assign(S, module.exports);
