// The tutor starting the away run (#306, #308): the switch in the "I'm away" popover, config.json
// "awayAuto", off by default. It used to start after hours of quiet; the learner didn't want a clock
// deciding: whoever teaches knows that feedback or material is waiting, and a run may go on beside a
// lesson when it chooses its moments (docs/jobs/maintain.md, "They may be here"; app/activity.js).
// So `bin/learn away start "why"` asks the server, which starts what the button starts, and `resume`
// and `wait` say in a line when there is something to start it for. Here: whether it may, and what for.
'use strict';
const os = require('os');
const S = require('./store');

// Hours from one run's start to the next the tutor may start. A run is one to three hours of many agents
// on the quota the lesson lives on, so: once in a day of learning. It counts from any run, a failed
// or a stopped one too, or a missing login would be tried again and again. The button has no such limit.
const HOUR = 3600e3, GAP = 12;

// May the tutor start one now? Times in ms (null: never) -> { ok, why, at? }: why not, and from when.
function decide({ on, sandbox = false, running = false, now, started = null }) {
  if (!on) return { ok: false, why: 'off' };
  if (sandbox) return { ok: false, why: 'sandbox' };
  if (running) return { ok: false, why: 'running' };
  const at = (started ?? -Infinity) + GAP * HOUR;
  return now >= at ? { ok: true, why: 'may' } : { ok: false, why: 'recent', at };
}
const REFUSED = {
  off: () => 'the learner hasn\'t switched on "Let the tutor start it when there\'s work" (the away button). Leave it to them; if they ask you for a run in so many words, `bin/learn away` is the button',
  sandbox: () => 'this is a demo\'s or a test\'s server: it never starts a real run',
  running: () => 'a run is going already; it reads the queue itself, so what you file now can still reach it',
  recent: d => `the last run started less than ${GAP} hours ago; from ${new Date(d.at).toTimeString().slice(0, 5)} on you may. What waits is kept (feedback, notes): nothing is lost by it`,
};
const refusal = d => REFUSED[d.why](d);

// A server that must never let one start a real run: a demo's or a test's, or a throwaway data home.
const sandbox = () => !!(process.env.LEARN_PARENT_PID || process.env.LEARN_CLAUDE || process.env.LEARN_NO_GIT) || [os.tmpdir(), '/tmp', '/var/tmp'].some(d => S.inside(S.realish(S.ROOT), S.realish(d)));

const answers = () => S.questions().filter(q => !q.open && q.answer?.by === 'learner'), answered = () => answers().length;
// How far the lists were (kept with a run in the history). Feedback items are numbered by their line and
// only ever added, so a higher number is a newer item; they carry no time of day. Taken when a run begins
// for what the learner adds (they may write while it works), and when it ends for the rest: what
// the run itself files is not new.
const byLearner = f => /^learner\b/.test(f.source || '');
function mark(begun = null) {
  try { const n = S.feedbackItems().at(-1)?.n || 0; return begun ? { ...begun, feedback: n } : { feedback: n, learner: n, answers: answered() }; } catch { return null; }
}
// open items the last good run (null: none) hasn't had, those waiting on the learner's own decision left out
function newFeedback(last) {
  const waits = new Set(S.openQuestions().map(q => q.item).filter(Boolean)), open = S.feedbackItems().filter(f => f.open && !waits.has(f.n));
  if (!last) return open;
  if (last.mark) return open.filter(f => f.n > (byLearner(f) ? last.mark.learner ?? last.mark.feedback : last.mark.feedback));
  return open.filter(f => (byLearner(f) ? f.date >= S.localDate(new Date(last.endedAt)) : f.date > S.localDate(new Date(last.endedAt))));   // (a run from before marks were kept)
}

// What a run would have to do that is new since the last good one -> ['3 new feedback items', …], or [] when it
// isn't worth one: the tutor files items and asks for drawings itself, so one or two of those alone would
// have it start a run for its own remarks nearly every day. The learner's own word always counts.
//   last: that run; reviewed: when the sessions were last reviewed (ISO)
const UNREVIEWED = 25, FEW = 3;   // (their messages: about a sitting; the tutor's own items and drawings)
function reasons({ last = null, reviewed = '' } = {}) {
  const out = [], n = (k, one, many) => { if (k) out.push(`${k} ${k === 1 ? one : many}`); };
  const items = newFeedback(last);
  n(items.length, 'new feedback item', 'new feedback items');
  // (no good run yet, or one from before marks were kept: by the day)
  n(last?.mark ? Math.max(0, answered() - last.mark.answers) : answers().filter(q => !last || q.answer.date >= S.localDate(new Date(last.endedAt))).length, 'decision answered', 'decisions answered');
  const since = [last?.startedAt || '', reviewed].sort().at(-1), day = since && S.localDate(new Date(Date.parse(since) - 864e5));
  let said = 0, wanted = 0;
  for (const slug of S.listTopics()) {
    for (const f of S.journalFiles(slug)) if (f.slice(0, 10) >= day) said += S.readJournalFile(slug, f).filter(e => e.role === 'user' && !e.imported && e.ts > since).length;
    try { wanted += require('./visuals').requests(slug).filter(l => (l.match(/\d{4}-\d\d-\d\d/) || [''])[0] >= (last ? S.localDate(new Date(last.startedAt)) : '')).length; } catch {}
  }
  if (said >= UNREVIEWED) out.push(`${said} of their messages not reviewed`);
  const worth = items.some(byLearner) || items.length >= FEW || out.length > (items.length ? 1 : 0);
  n(wanted, 'drawing you asked for', 'drawings you asked for');
  return worth || items.length + wanted >= FEW ? out : [];
}

module.exports = { GAP, decide, refusal, mark, reasons, sandbox };
