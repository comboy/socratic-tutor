// What the system cost the learner, measured from the journals: the numbers the maintenance run
// (docs/jobs/maintain.md) opens its report with, and `bin/learn signals` for the messages behind them.
//
// Why: the owner asked that every away run start from "what in the whole system cost the learner
// or the agents time or quality since the last run" (2026-12-02). Without numbers that question gets
// answered from impressions, and a reviewer once read 157 KB of journal by hand to find six replies
// where the learner said they were lost and to count reply lengths (2026-12-03). These are cheap
// heuristics, not verdicts: a "miss" is a learner line that reads like one (false positives are
// cheap to skim), word counts leave drawing code out (folded to a line); tables and code still count.
// A reply's length is what the learner meets on screen: its folded parts (`:::nitty`, the optional
// nitty-gritty the learner asked for on 2026-12-04, and `:::details`) open only on a click, so they
// are counted apart ("folded"), not in the median, or asking for depth would read as a reply too long.
'use strict';
const S = require('./store');
const { readingView, foldedSplit } = require('./reading');

// A learner line that says something didn't land, or asks what a question pointed at.
// (tightened 2026-12-24 by reading every hit in four topics' journals: "they did not understand" is
// about others; "not clearly" is another word; "which one" is about the tutor's words where it opens a
// clause ("which one?", '"the left lever" - which one?'), not inside a sentence, where it is
// curiosity ("how does a sorter know which one to drop?"))
const MISS = new RegExp([
  String.raw`(?<!\b(?:they|he|she) )\b(?:don['’]?t|do not|didn['’]?t|did not|can['’]?t|cannot) (?:understand|get it|follow|see what)`,
  String.raw`\bnot (?:clear\b|sure what you mean)`, String.raw`\bunclear\b`,
  String.raw`\b(?:you )?(?:did not|didn['’]?t|never) (?:tell|explain|mention|say)\b`, String.raw`\b(?:never|not|wasn['’]?t) explained\b`,
  String.raw`\bi['’]?m (?:lost|confused)\b`, String.raw`\bconfus(?:ed|ing)\b`, String.raw`\bwhat do you mean\b`,
  String.raw`(?:^|[.,;:!?()"'“”–—-]\s*|\b(?:but|so|and|sorry|ok) )which (?:one|ones|table|rule|two|of (?:the|them)|question|picture|drawing)\b[^?\n]{0,40}\?`,
  String.raw`\brepeat the question\b`, String.raw`\bfull context\b`, String.raw`\blost me\b`,
].join('|'), 'i');
// Not knowing, said in passing. Before a right answer it is thinking aloud on an open problem ("no idea
// what alloys exist, but …"), not a lesson that didn't land, so it counts only when the answer
// wasn't graded right; about the tutor's own words it always counts.
const NOT_KNOWING = /\b(?:no|not a) (?:clue|idea what)\b|\bzero understanding\b/i;
const TUTORS_WORDS = /\b(?:no|not a) (?:clue|idea) what (?:\S+ ){0,4}(?:you|we)(?: are|['’]re)? (?:mean|meant|talking|asking|saying)\b/i;
// The line of a learner's message that reads like a miss, or null. right: its answer was graded right
function missLine(e, { right = false } = {}) {
  let lines = String(e.text || '').split('\n');
  // (a question about a passage begins with the passage: the tutor's words, or a quote of theirs already counted)
  if (e.quote) { const i = lines.findIndex(l => !/^\s*>/.test(l)); lines = i < 0 ? [] : lines.slice(i); }
  return lines.find(l => MISS.test(l) || TUTORS_WORDS.test(l) || (!right && NOT_KNOWING.test(l))) ?? null;
}

const count = text => (readingView(text, { fold: true }).replace(/^\s*\[(?:drawing|picture|viz|visual)[^\n]*$/gim, '').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
// the words a reply shows unfolded; foldedWords: the words in its folded parts
const words = text => count(foldedSplit(text).open);
const foldedWords = text => count(foldedSplit(text).folded);
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
const p75 = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length * 0.75)] : null; };

// Question boxes the learner answered and the tutor then closed without a grade. docs/method.md
// "Grade what is written" gives no grade to an answer to a question that leaned on a piece not
// yet given, to a guess named as one, and to a line read as a slip (ask first): each a round trip
// that taught nothing new, and the first, the commonest, is "Ask only for what can be deduced"
// broken. In one evening 5 of 13 boxes ended that way ("with zero understanding of the problem
// it's not like one can guess"), though method.md says it at length: read once at the start, it
// isn't there when the next box is written. So `post` counts them (bin/learn postNudges) and the
// maintenance snapshot shows the number per topic.
// Counted: a tutor question box (lesson, not withdrawn) with a written answer (kind "answer", not
// a button: "skip", "I'm lost" are actions; not imported, not instructions only) after which the
// tutor has written in that thread, or replied to that answer: closed. Graded when a grade names
// one of its answers or the question itself. A queued review's "I don't know" is graded wrong
// (method.md), so a review shows only when its grade was left out. A question never answered, or
// answered and not replied to yet, is not counted.
// -> [{ id, ts (answered), answer, reply, graded, queue }] for answers in [since, until], in order
function closedQuestions(slug, { since = 0, until = Infinity, J } = {}) {
  J = J || S.readJournal(slug);
  const meta = S.metaIds(J), gone = S.withdrawn(J), byId = new Map(J.map(e => [e.id, e]));
  const graded = new Set();
  for (const e of J) if (e.kind === 'grade') { if (e.target) graded.add(e.target); if (e.questionId) graded.add(e.questionId); }
  const answers = new Map();   // question id -> ids of the learner's entries that reply to it
  for (const e of J) if (e.role === 'user' && e.replyTo) { if (!answers.has(e.replyTo)) answers.set(e.replyTo, []); answers.get(e.replyTo).push(e.id); }
  const out = [], seen = new Set();
  J.forEach((a, i) => {
    if (a.role !== 'user' || a.kind !== 'answer' || a.imported || !a.replyTo || meta.has(a.id) || seen.has(a.replyTo)) return;
    const q = byId.get(a.replyTo);
    if (!q || q.role !== 'tutor' || q.kind !== 'message' || !q.question || meta.has(q.id) || gone.has(q.id)) return;
    seen.add(q.id);
    const t = Date.parse(a.ts);
    if (!(t >= since && t <= until)) return;
    let reply = null;
    for (let k = i + 1; k < J.length && !reply; k++) {
      const e = J[k];
      if (e.role === 'tutor' && e.kind === 'message' && !meta.has(e.id) && (e.replyTo === a.id || S.trackOf(e) === S.trackOf(a))) reply = e;
    }
    if (!reply) return;
    // graded on any of its answers (a second try after a hint, an answer from the other box)
    const ok = graded.has(q.id) || answers.get(q.id).some(id => graded.has(id));
    out.push({ id: q.id, ts: a.ts, answer: a.id, reply: reply.id, graded: ok, queue: !!q.queue });
  });
  return out;
}

// What `post` says under a new question box (not a review) when the topic's recent questions
// keep closing without a grade: 2 or more of the last 8 answered in the 24 h before it. Said once
// per such close, on the first question box posted after the newest one was answered (usually the
// reply that closes it), so a bad stretch is named each time it grows, not under every box.
// Measured on the real journals (2026-12-07), the share of question boxes it would have spoken
// under: 3% (6 of 196) in a topic where 1 answered question in 15 closed without a grade, 8% and
// 13% in two where 1 in 6 did, 22% (28 of 130) in the one where 1 in 4 did, over its first two
// days (the evening that asked for this among them). On the test fixtures: never.
// -> { ungraded: [ids], of, hours } or null
const NUDGE = { n: 8, hours: 24, min: 2 };
function ungradedNudge(slug, msg, { J } = {}) {
  if (!msg?.question || msg.queue || msg.meta) return null;
  J = J || S.readJournal(slug);
  const at = Date.parse(msg.ts || new Date().toISOString()), i = J.findIndex(e => e.id === msg.id);
  const upto = i >= 0 ? J.slice(0, i + 1) : J;
  const last = closedQuestions(slug, { J: upto, since: at - NUDGE.hours * 3600e3, until: at }).slice(-NUDGE.n);
  const un = last.filter(x => !x.graded);
  if (un.length < NUDGE.min) return null;
  // said already under a box posted since the newest of them was answered
  const from = upto.findIndex(e => e.id === un.at(-1).answer), meta = S.metaIds(upto);
  if (upto.slice(from + 1).some(e => e.id !== msg.id && e.role === 'tutor' && e.kind === 'message' && e.question && !e.queue && !meta.has(e.id))) return null;
  return { ungraded: un.map(x => x.id), of: last.length, hours: NUDGE.hours };
}

// The lesson entries of a topic since `since` (ms): learner messages that read like a miss, with the
// tutor message each one answers; the tutor's reply lengths; the waits. -> {...} (counts and rows)
function topicSignals(slug, since = 0) {
  const J = S.readJournal(slug), meta = S.metaIds(J), byId = new Map(J.map(e => [e.id, e]));
  const lesson = J.filter(e => !meta.has(e.id) && !e.imported && e.ts);
  const after = lesson.filter(e => Date.parse(e.ts) >= since);
  const learner = after.filter(e => e.role === 'user' && ['answer', 'ask'].includes(e.kind));
  const tutor = after.filter(e => e.role === 'tutor' && e.kind === 'message');
  const misses = [], right = new Set(J.filter(e => e.kind === 'grade' && e.verdict === 'correct').map(e => e.target));
  for (const u of learner) {
    const line = missLine(u, { right: right.has(u.id) });
    if (!line) continue;
    const i = lesson.indexOf(u);
    const to = (u.replyTo && byId.get(u.replyTo)) || lesson.slice(0, i).reverse().find(e => e.role === 'tutor' && e.kind === 'message' && S.trackOf(e) === S.trackOf(u));
    misses.push({ id: u.id, line: line.trim().slice(0, 160), to: to ? { id: to.id, words: words(to.text), question: /:::question/.test(to.text || '') } : null });
  }
  const lens = tutor.map(e => words(e.text)), folds = tutor.map(e => foldedWords(e.text)).filter(n => n > 0);
  const waits = require('./sysstats').replyWaits(J, since);
  const felt = waits.filter(r => !r.hidden).map(r => r.s);
  return {
    topic: slug, learner: learner.length, replies: tutor.length,
    words: { median: median(lens), p75: p75(lens), over400: lens.filter(n => n > 400).length, folded: folds.reduce((a, n) => a + n, 0), foldedReplies: folds.length },
    waits: { n: waits.length, median: median(waits.map(r => r.s)), p75: p75(waits.map(r => r.s)), feltMedian: median(felt), hidden: waits.length - felt.length },
    handoffs: after.filter(e => e.kind === 'session' && e.handoff).length,
    closed: closedQuestions(slug, { J, since }).map(x => ({ id: x.id, graded: x.graded })),
    misses,
  };
}

// One line per topic with lessons since `since`, for the maintenance run's snapshot.
function snapshotLines(since = 0) {
  const out = [], r = n => n == null ? '-' : Math.round(n);
  for (const slug of S.listTopics()) {
    let x; try { x = topicSignals(slug, since); } catch { continue; }
    if (!x.learner && !x.replies) continue;
    const parts = [`${x.learner} learner message(s), ${x.replies} tutor repl${x.replies === 1 ? 'y' : 'ies'}`];
    if (x.waits.n) parts.push(`waited median ${r(x.waits.median)} s, p75 ${r(x.waits.p75)} s${x.waits.hidden ? ` (${x.waits.hidden === x.waits.n ? 'all' : x.waits.hidden} hidden by the other thread${x.waits.hidden < x.waits.n ? `; felt median ${r(x.waits.feltMedian)} s` : ''})` : ''}`);
    if (x.replies) parts.push(`replies median ${r(x.words.median)} words, p75 ${r(x.words.p75)}${x.words.over400 ? `, ${x.words.over400} over 400` : ''} (drawings folded${x.words.foldedReplies ? `; ${x.words.folded} more words folded away in ${x.words.foldedReplies}, nitty-gritty or details` : ''})`);
    if (x.handoffs) parts.push(`${x.handoffs} tutor handoff(s)`);
    const un = x.closed.filter(q => !q.graded);
    if (x.closed.length) parts.push(`${un.length} of ${x.closed.length} answered question(s) closed without a grade${un.length ? ` (${un.slice(0, 8).map(q => q.id).join(', ')}${un.length > 8 ? ', …' : ''})` : ''}`);
    parts.push(x.misses.length ? `${x.misses.length} learner message(s) read like a miss (${x.misses.slice(0, 8).map(m => m.id).join(', ')}${x.misses.length > 8 ? ', …' : ''}): \`bin/learn signals ${slug} --since ${S.localDate(new Date(since))}\`` : 'no learner message reads like a miss');
    out.push(`- ${slug}: ${parts.join('; ')}`);
  }
  return out;
}

// `bin/learn signals [t] [--since date|msg-id] [--days n] [--all]`
function cli(argv, { flags, topicOf }) {
  const f = flags(argv, { topic: 'string', since: 'string', days: 'string', all: 'bool' });
  const topics = f.all ? S.listTopics() : [topicOf(f, true)];
  let since = Date.now() - (Number(f.days) || 7) * 86400e3;
  if (f.since) {
    const m = String(f.since).match(/^(\d{4}-\d\d-\d\d)(?:\.\d+)?$/);
    if (!m) { console.error('learn: --since takes a date (2026-12-01) or a message id (2026-12-01.40)'); process.exit(1); }
    since = Date.parse(m[1] + 'T00:00:00');
    if (f.since.includes('.')) {
      const e = topics.map(t => S.readJournal(t).find(x => x.id === f.since)).find(Boolean);
      if (!e) { console.error(`learn: no message ${f.since} in ${topics.join(', ')}`); process.exit(1); }
      since = Date.parse(e.ts);
    }
  }
  for (const t of topics) {
    const x = topicSignals(t, since);
    console.log(`${t} since ${new Date(since).toISOString().slice(0, 16).replace('T', ' ')}: ${x.learner} learner messages, ${x.replies} tutor replies (median ${x.words.median ?? '-'} words, p75 ${x.words.p75 ?? '-'}, ${x.words.over400} over 400; drawings folded to a line${x.words.foldedReplies ? `; folded parts not counted: ${x.words.folded} words in ${x.words.foldedReplies} replies` : ''})`);
    const un = x.closed.filter(q => !q.graded);
    if (x.closed.length) console.log(`  ${un.length} of ${x.closed.length} answered questions closed without a grade${un.length ? `: ${un.map(q => q.id).join(', ')}` : ''}`);
    if (!x.misses.length) { console.log('  no learner message reads like a miss'); continue; }
    for (const m of x.misses) console.log(`  ${m.id}  "${m.line}"${m.to ? `\n      answers ${m.to.id} (${m.to.words} words${m.to.question ? ', with a question box' : ''})` : ''}`);
  }
}

module.exports = { topicSignals, snapshotLines, cli, missLine, words, foldedWords, closedQuestions, ungradedNudge };
