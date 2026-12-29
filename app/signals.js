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
// isn't there when the next box is written. So `post` counts them (app/cli/postchecks.js postNudges) and the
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

// The learner coming back to the idea an open question is about, instead of answering it: they ask,
// the tutor explains and points back at the question, and they ask again. One course had seven such
// asks on one question over two days (#299) while each reply explained the same way, a little longer.
// Asking a lot is not the sign: this learner's curiosity makes runs as long ("does the liver ever
// store it too?"). What separates them, read over every run in five topics' journals: a stuck learner
// says so, more than once ("still not grasping it", "zero intuition why"). So: STUCK.asks or more
// asks on a skill of the question while it stands open in its thread, STUCK.said of them saying it.
// Wider than MISS: "I don't get T" alone may be one passing remark; inside such a run it counts.
// (English only, like MISS: in another language it stays quiet.)
const NOT_THERE = new RegExp([
  String.raw`\bstill (?:do(?:n['’]?t| not)|can(?:['’]?t|not)|not|unclear|confus\w+|lost|evades?|lack|no)\b`,
  String.raw`\b(?:do(?:n['’]?t| not)|did(?:n['’]?t| not)|can(?:['’]?t|not)) (?:\w+ ){0,2}(?:understand|get|grasp|follow|see (?:how|why|what))\b`,
  String.raw`\bnot (?:\w+ )?(?:grasping|understand\w*|getting|clear)\b`,
  String.raw`\b(?:zero|no|lack|lacking) (?:\w+ )?(?:intuition|understanding|idea why|idea how)\b`,
  String.raw`\bcounter-?int(?:ui|ei)tive\b`, String.raw`\b(?:did(?:n['’]?t| not)|not) land\b`,
  String.raw`\bgot lost\b`, String.raw`\bi['’]?m (?:lost|confused)\b`, String.raw`\bevades me\b`,
  // the reply explained beside the question: they ask for the answer itself, or hold that they had it
  // (2026-12-29: six asks on one box, and only the first and last said "still don't know", "I'm lost";
  // between them "so I had everything correctly, but", "so say it clearly", "the original question still unanswered")
  String.raw`\bsay it (?:clearly|plainly|directly|simply)\b`, String.raw`\banswer (?:it |me |(?:the|my) question )?(?:clearly|plainly|directly)\b`,
  String.raw`\b(?:clear|direct|straight) answer\b`, String.raw`\bstill (?:unanswered|not answered)\b`,
  String.raw`\byou (?:still )?(?:did(?:n['’]?t| not)|have(?:n['’]?t| not)) (?:\w+ )?answer(?:ed)?\b`,
  String.raw`\bso i (?:had|got|was) (?:(?:it|that|them|all|everyth\w*) )*(?:right|correct\w*)\b`, String.raw`\bas (?:i|my answer) (?:said|wrote|stated)\b`,
].join('|'), 'i');
const STUCK = { asks: 3, said: 2 };
const ownWords = e => String(e.text || '').split('\n').filter(l => !/^\s*>/.test(l)).join('\n');
// The run on question q as `reply`, a tutor message answering a learner's ask, finds it (J up to and
// with the reply), or null when the reply isn't about it. -> { q, asks: [ids], said: [ids], now: this ask says it }
function runOn(J, q, reply, meta) {
  const about = r => (r.skills?.length && q.skills?.length ? r.skills.some(s => q.skills.includes(s)) : S.trackOf(r) === S.trackOf(q));
  if (!about(reply)) return null;
  const replies = new Map();
  for (const e of J) if (e.role === 'tutor' && e.kind === 'message' && e.replyTo && !replies.has(e.replyTo)) replies.set(e.replyTo, e);
  const asks = J.slice(J.findIndex(e => e.id === q.id) + 1).filter(e => e.role === 'user' && e.kind === 'ask' && !e.imported && !meta.has(e.id) && replies.has(e.id) && about(replies.get(e.id)));
  const said = asks.filter(e => NOT_THERE.test(ownWords(e)));
  return { q: q.id, asks: asks.map(e => e.id), said: said.map(e => e.id), now: said.some(e => e.id === reply.replyTo) };
}
// What `post` says under a reply to an ask: once when the run reaches STUCK, then only when they say
// again that it hasn't landed. Quiet when the reply asks a new question in that thread (the open one
// is replaced: the tutor has already changed course).
// Measured on the real journals (2026-12-26, the ones its words were read from, so expect a little
// worse): 6 of 1401 tutor messages, 6 of 333 replies to an ask, on 3 questions in five topics. With the phrases
// for "answer the question" (2026-12-29): 10 of 384 replies on 4 questions, where it had been 7 on the same 4; the
// three new ones are all in the run they came from, which it now names at the third ask, not the sixth.
// -> { q, asks, said } or null
function stuckNudge(slug, msg, { J } = {}) {
  if (!msg?.replyTo || msg.queue || msg.meta) return null;
  J = J || S.readJournal(slug);
  const i = J.findIndex(e => e.id === msg.id), upto = i >= 0 ? J.slice(0, i + 1) : [...J, msg];
  if (!upto.some(e => e.id === msg.replyTo && e.role === 'user' && e.kind === 'ask')) return null;
  const meta = S.metaIds(upto), before = upto.slice(0, -1);
  if (meta.has(msg.id) || meta.has(msg.replyTo)) return null;
  for (const t of ['a', 'b']) {
    if (msg.question && S.trackOf(msg) === t) continue;
    const q = S.pendingQuestion(before, t, meta), r = q && runOn(upto, q, msg, meta);
    if (!r || r.asks.length < STUCK.asks || r.said.length < STUCK.said) continue;
    const first = r.asks.length === STUCK.asks || (r.now && r.said.length === STUCK.said);
    if (first || r.now) return { q: r.q, asks: r.asks, said: r.said };
  }
  return null;
}
// The questions a run got stuck on, as the last nudge about each had it: for `signals` and the snapshot
// -> [{ q, asks, said }] for asks since `since`
function stuckRuns(slug, { since = 0, J } = {}) {
  J = J || S.readJournal(slug);
  const out = new Map();
  for (const m of J) {
    if (m.role !== 'tutor' || m.kind !== 'message' || !m.replyTo || m.imported || !(Date.parse(m.ts) >= since)) continue;
    const r = stuckNudge(slug, m, { J });
    if (r) out.set(r.q, r);
  }
  return [...out.values()];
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
    stuck: stuckRuns(slug, { J, since }),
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
    if (x.stuck.length) parts.push(`the learner kept coming back, still not getting it, to ${x.stuck.map(s => `${s.q} (${s.asks.length} asks)`).join(', ')}`);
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
    for (const s of x.stuck) console.log(`  stuck on the open question ${s.q}: ${s.asks.length} asks about it (${s.asks.join(', ')}), saying it hasn't landed in ${s.said.join(', ')}`);
    if (!x.misses.length) { console.log('  no learner message reads like a miss'); continue; }
    for (const m of x.misses) console.log(`  ${m.id}  "${m.line}"${m.to ? `\n      answers ${m.to.id} (${m.to.words} words${m.to.question ? ', with a question box' : ''})` : ''}`);
  }
}

// What `post` says of a reply far longer than what gets read. method.md ("A reply to several of their
// questions grows…") said it, once, at the start; nothing did at the moment of posting, and one
// course's tutor sent 11 of 33 replies over 500 words, some of them right after "still not grasping it"
// or "still reading" (2026-12-27). Measured over five topics' journals: the learner's next line read
// like a miss after 5% of the replies under 300 words and 18% of those of 300 to 600 (some of that is that
// harder questions get longer replies).
// So: over LONG.any words, or over LONG.unread when the message it answers says the last reply hasn't
// been taken in: 65 of 1442 lesson messages (14 of 33 in that course, 1 of 328 in another). -> { words, said: the learner's message id or null, prev: words of the reply before } or null
const LONG = { any: 500, unread: 300 };
// (that the last reply itself is still being worked through, or explained in vain; not "I don't understand
// why X", which asks for an explanation and may need a long one: that alone would have been one post in ten.
// It shapes the reply through `wait`, so a missed one costs less than a false one: the words must be about the
// learner reading, "I" or a clause of their own ("ok still processing"), since lessons are full of
// enzymes that did not digest, photons not absorbed and "too much at once" (review, 2026-12-28))
const SELF = String.raw`(?:^|[.,;:!?()\n–—-]\s*|\b(?:i|i['’]?m|am|im|ok|okay|but|and|so|sorry|yeah|hmm|well)\s+)`;
const NOT = String.raw`(?:n['’]?t| not)`;
const UNREAD = new RegExp([
  SELF + String.raw`(?:just )?still (?:(?:just|slowly) )?(?:reading|re-?reading|processing|digesting|absorbing|catching up)\b(?! (?:about|an?)\b)`,
  String.raw`\bi (?:still )?have${NOT} (?:yet |really |fully |even |quite )*(?:read|digested|processed|absorbed|finished reading)(?=\s*(?:$|[.,;:!?()\n]|(?:it|this|that|all|everything|yet|your)\b))`,
  String.raw`\bi have${NOT} (?:yet (?:really |fully |quite )?understood|(?:really |fully |quite )?understood (?:it |this |that )?yet)\b`,
  String.raw`\bi(?:['’]?ll)? need (?:some |more |a bit |a little |of )*time to (?:read|digest|process|absorb) (?:it|this|that|all|everything|your)\b`,
  SELF + String.raw`(?:i )?still (?:not|do${NOT}|can(?:['’]?t|not)) (?:really |quite |fully )?(?:get(?:ting)?|grasp(?:ing)?|understand(?:ing)?|follow(?:ing)?)\b`,
  String.raw`\b(?:this|that|last|previous|your) (?:one |reply |answer |explanation |part )?(?:(?:still|just|really) )?did${NOT} (?:really |quite )?land\b(?! (?:on|in|at)\b)`,
  String.raw`\btoo (?:much|many) (?:text|words|to read)\b`, String.raw`\b(?:your|the last|that|this) (?:reply|answer|message) (?:is|was|got) (?:\w+ ){0,2}too long\b`,
  String.raw`\b(?:shorter|briefer) (?:replies|reply|answers)\b`, String.raw`\bwall of text\b`, String.raw`\bi['’]?m (?:\w+ )?overwhelmed\b`,
].join('|'), 'i');
function longNudge(msg, { J = [] } = {}) {
  if (!msg || msg.queue || msg.meta) return null;
  const n = words(msg.text), to = J.find(e => e.id === msg.replyTo && e.role === 'user');
  if (n <= LONG.unread) return null;
  const own = to && !to.imported && ['ask', 'answer'].includes(to.kind) && (!msg.track || S.trackOf(to) === S.trackOf(msg)) ? ownWords(to) : '';
  const said = own && UNREAD.test(own) ? to.id : null;
  if (n <= (said ? LONG.unread : LONG.any)) return null;
  const before = said && J.find(e => e.id === to.replyTo && e.role === 'tutor' && e.kind === 'message');
  return { words: n, said, prev: before ? words(before.text) : null };
}

// The same, before the reply is written: `wait` says it with the message, since `post` can only say it
// once the long reply is on their screen. -> { said: id, prev: words of the reply they are still on } or null
function stillReading(e, { J = [] } = {}) {
  if (!e || !['ask', 'answer'].includes(e.kind) || e.meta || !UNREAD.test(ownWords(e))) return null;
  const before = J.find(x => x.id === e.replyTo && x.role === 'tutor' && x.kind === 'message');
  return { said: e.id, prev: before ? words(before.text) : null };
}

module.exports = { longNudge, stillReading, topicSignals, snapshotLines, cli, missLine, words, foldedWords, closedQuestions, ungradedNudge, stuckNudge, stuckRuns };
