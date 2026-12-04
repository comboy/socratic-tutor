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
const MISS = new RegExp([
  String.raw`\b(?:don['’]?t|do not|didn['’]?t|did not|can['’]?t|cannot) (?:understand|get it|follow|see what)`,
  String.raw`\bnot (?:clear|sure what you mean)`, String.raw`\bunclear\b`, String.raw`\bzero understanding\b`,
  String.raw`\b(?:no|not a) (?:clue|idea what)\b`, String.raw`\b(?:you )?(?:did not|didn['’]?t|never) (?:tell|explain|mention|say)\b`,
  String.raw`\bi['’]?m (?:lost|confused)\b`, String.raw`\bconfus(?:ed|ing)\b`, String.raw`\bwhat do you mean\b`,
  String.raw`\bwhich (?:one|ones|table|rule|two|of (?:the|them)|question|picture|drawing)\b[^?\n]{0,40}\?`,
  String.raw`\brepeat the question\b`, String.raw`\bfull context\b`, String.raw`\blost me\b`,
].join('|'), 'i');

const count = text => (readingView(text, { fold: true }).replace(/^\s*\[(?:drawing|picture|viz|visual)[^\n]*$/gim, '').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
// the words a reply shows unfolded; foldedWords: the words in its folded parts
const words = text => count(foldedSplit(text).open);
const foldedWords = text => count(foldedSplit(text).folded);
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
const p75 = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length * 0.75)] : null; };

// The lesson entries of a topic since `since` (ms): learner messages that read like a miss, with the
// tutor message each one answers; the tutor's reply lengths; the waits. -> {...} (counts and rows)
function topicSignals(slug, since = 0) {
  const J = S.readJournal(slug), meta = S.metaIds(J), byId = new Map(J.map(e => [e.id, e]));
  const lesson = J.filter(e => !meta.has(e.id) && !e.imported && e.ts);
  const after = lesson.filter(e => Date.parse(e.ts) >= since);
  const learner = after.filter(e => e.role === 'user' && ['answer', 'ask'].includes(e.kind));
  const tutor = after.filter(e => e.role === 'tutor' && e.kind === 'message');
  const misses = [];
  for (const u of learner) {
    const line = String(u.text || '').split('\n').find(l => MISS.test(l));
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
    if (!x.misses.length) { console.log('  no learner message reads like a miss'); continue; }
    for (const m of x.misses) console.log(`  ${m.id}  "${m.line}"${m.to ? `\n      answers ${m.to.id} (${m.to.words} words${m.to.question ? ', with a question box' : ''})` : ''}`);
  }
}

module.exports = { topicSignals, snapshotLines, cli, MISS, words, foldedWords };
