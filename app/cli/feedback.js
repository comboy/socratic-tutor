// The builder's queue, and what waits for the learner in the app: decisions (ask-learner), things to fix (needs-you).
'use strict';
const S = require('../store');
const { argv, flags, die, defaultTopic } = require('./common');

const commands = {};

// A command that takes free text must not file an option as the text: `feedback --help` once became
// item #133 whose whole text was "--help". Positionals that are all option-like: usage, not text.
function textOrUsage(f, usage) {
  if (!f._.length || !f._.every(a => /^--?[a-z][\w-]*$/i.test(a))) return f._.join(' ').trim();
  if (f._.some(a => /^(--help|-h)$/.test(a))) { console.log('usage: ' + usage); process.exit(0); }
  die(`not saved: "${f._.join(' ')}" looks like an option, not text\nusage: ${usage}`);
}
// The feedback queue (data/feedback.md). An item's number is the line it starts on (#105: line
// 105), the number the learner and the tutors use; `done` ticks it in place (app/store.js).
const FEEDBACK_USAGE = `feedback "remark"                 a note for the builder about the app or the process
       feedback [--all] [--full]         the open items (all: done ones too), each with its number (the line it starts on)
       feedback show <n>                 item n in full
       feedback done <n> "what changed (commit)"   tick item n: any session that finishes an item closes it this way`;
const fbAbout = () => { const m = new Map(); for (const q of S.openQuestions()) if (q.item) m.set(q.item, [...(m.get(q.item) || []), q.n]); return m; };
const fbLine = (it, full, waits) => `#${it.n} ${it.open ? '' : '[done] '}${it.date} (${it.source}): ${full ? it.text.replace(/\n/g, '\n    ') : (t => t.length > 200 ? t.slice(0, 199) + '…' : t)(it.text.replace(/\s+/g, ' '))}`
  + (waits ? `\n    [waiting on the learner: decision ${waits.join(', ')} on their page]` : '');
commands.feedback = () => {
  const f = flags(argv, { topic: 'string', all: 'bool', full: 'bool' });
  const [sub, n0] = f._, n = String(n0 || '').replace(/^#/, '');   // (#105 as the snapshot prints it)
  if ((sub === 'done' || sub === 'show') && /^\d+$/.test(n || '')) {
    const it = S.feedbackItems().find(x => x.n === Number(n));
    if (!it) die(`no item starts on line ${n} of ${S.shown(S.FEEDBACK)} (bin/learn feedback lists them with their numbers)`);
    if (sub === 'show') { console.log(fbLine(it, true, fbAbout().get(it.n))); return; }
    const note = f._.slice(2).join(' ').replace(/^\s*(→\s*)?(done:\s*)?/i, '').trim();
    if (!note) die('usage: feedback done <n> "what changed (commit)"');
    if (!it.open) die(`#${n} is done already: ${it.text.replace(/\s+/g, ' ').slice(0, 160)}`);
    if (!S.noteFeedback(it.n, `→ done: ${note}`, { tick: true })) die(`#${n} changed meanwhile (done by someone else?): bin/learn feedback show ${n}`);
    console.log(`ticked #${it.n}: ${it.text.replace(/\s+/g, ' ').slice(0, 160)}`);
    // a decision the learner was to make about it is moot now: off their page
    for (const q of S.openQuestions().filter(q => q.item === it.n)) {
      S.doneQuestion(q.n, `no longer needed: feedback #${it.n} was done (${note})`);
      console.log(`closed decision ${q.n} about it (no longer needed): ${q.text.slice(0, 120)}`);
    }
    console.log(`commit it: bin/learn commit "feedback: #${it.n} done" -- feedback.md questions.md`);
    return;
  }
  if (sub === 'done' || sub === 'show') die('usage: ' + FEEDBACK_USAGE);
  const text = textOrUsage(f, FEEDBACK_USAGE);
  if (!text) {
    const L = S.feedbackItems().filter(x => f.all || x.open), about = fbAbout();
    console.log(L.length ? L.map(it => fbLine(it, f.full, about.get(it.n))).join('\n') : `no ${f.all ? '' : 'open '}feedback items`);
    return;
  }
  const topic = f.topic || defaultTopic();
  const r = S.appendFeedback(text, topic || '', process.env.LEARN_SESSION ? 'tutor' : 'cli');
  console.log(`added to ${r.file} as #${r.n}`);
};

// A decision only the learner can make (their goals, their taste, a change to a habit), from any
// agent (app/checklists.js, questions.md). It reaches them in the app: the away button carries a count,
// and its page shows each with Yes / No / Not now and a line of text. Not in the lesson (asked there
// as app talk they waited days and put the app into lessons; 2026-12-03 the owner: "I explicitly
// asked for something in the GUI") and not in a report (they don't read reports).
const askAge = q => Math.max(0, Math.round((Date.parse(S.localDate()) - Date.parse(q.date)) / 86400e3)) || 0;
const askWaited = q => { const d = askAge(q); return d ? `waiting ${d} day${d > 1 ? 's' : ''}` : 'new today'; };
const askLine = q => `${q.n}. (${q.by}, ${q.date}, ${askWaited(q)}${S.isLater(q) ? `, put off by the learner until ${S.laterUntil(q)}` : ''}${q.item ? `, about feedback #${q.item}` : ''}) ${q.text}${q.options ? ` [options: ${q.options.join(' | ')}]` : ''}`;
const ASK_USAGE = `ask-learner "what changes for them, your recommendation and why" [--item <n>] [--options "A|B"]
         n: the feedback item it decides; --options: the choices, which become the buttons (2-5, short:
         "Show once|Keep both"), instead of Yes / No. Not now is always there, and a line of their own.
       ask-learner                       the open ones
       ask-learner --done <n> "why"      close one without their answer (no longer needed, decided another way)`;
commands['ask-learner'] = () => {
  const f = flags(argv, { done: 'string', item: 'string', options: 'string' });
  const text = textOrUsage(f, ASK_USAGE);
  if (f.done) {
    if (!text) die('usage: ask-learner --done <n> "why it is closed"');
    const q = S.doneQuestion(f.done, text);
    if (!q) die(`no open decision ${f.done} (bin/learn ask-learner lists them)`);
    console.log(`closed: ${q.text}`);
    return;
  }
  if (!text && f.item != null) die('usage: ' + ASK_USAGE);
  if (!text) {
    const qs = S.openQuestions();
    console.log(qs.length ? qs.map(askLine).join('\n') : 'no open decisions for the learner');
    return;
  }
  if (f.item != null) f.item = String(f.item).replace(/^#/, '');
  if (f.item != null && !/^\d+$/.test(f.item)) die('--item: the number of a feedback item (the line it starts on; bin/learn feedback lists them)');
  let r;
  try { r = S.addQuestion(text, process.env.LEARN_JOB || (process.env.LEARN_SESSION ? 'tutor' : 'cli'), { item: f.item != null ? Number(f.item) : null, options: f.options }); }
  catch (e) { die(e.message); }
  if (!r.added) { console.log(`already open as decision ${r.n} (since ${r.date}): not added again`); return; }
  console.log(`shown to the learner on their "Waiting on you" page, behind the away button (decision ${r.n}${r.item ? `, about feedback #${r.item}` : ''}${r.options ? `, with the buttons ${r.options.map(o => `"${o}"`).join(', ')}` : ''}). `
    + `Their answer is written to ${S.shown(S.QUESTIONS)}${r.item ? ` and on feedback #${r.item}` : ''}; the next maintenance run is told. Leave the item open meanwhile; don't ask it in a lesson.`);
};

// Something only the learner can fix (app/checklists.js, needs-you.md): the app shows the open ones on
// its "Waiting on you" page, with the decisions, and counts them on the away button. For any agent: a job, the tutor, a developer.
commands['needs-you'] = () => {
  const f = flags(argv, { done: 'string', all: 'bool' });
  const text = f._.join(' ').trim();
  const by = process.env.LEARN_JOB || (process.env.LEARN_SESSION ? 'tutor' : 'cli');
  if (f.done) {
    const q = S.closeNeed(f.done, 'resolved', by, text);
    if (!q) die(`no open item ${f.done} (bin/learn needs-you lists them)`);
    console.log(`closed as resolved: ${q.text}`);
    return;
  }
  if (!text) {
    const L = S.needs().filter(x => f.all || x.open);
    console.log(L.length ? L.map(x => `${x.n}. ${x.open ? `open since ${x.date}` : `${x.closed.how} ${x.closed.date} (${x.closed.by})${x.closed.note ? ': ' + x.closed.note : ''}, was`} (${x.by}): ${x.text}`).join('\n')
      : `nothing ${f.all ? 'recorded' : 'open'} that needs the learner`);
    return;
  }
  const r = S.addNeed(text, by);
  console.log(r.added ? `shown to the learner on their "Waiting on you" page, behind the away button (item ${r.n}). When it's fixed: bin/learn needs-you --done ${r.n} "what you saw"`
    : r.open ? `already open as item ${r.n} (since ${r.date}): not added again`
    : `the learner dismissed this on ${r.closed.date} (item ${r.n}): not shown again. Work around it.`);
};

module.exports = { commands };
