// What the commands share: reading their arguments, the topic they are about, and the lines more than
// one of them prints (a question's standing, its key, the round, the learner's own questions).
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('../store');
const T = require('../session');

const BIN = path.join(__dirname, '../../bin/learn');
const argv = process.argv.slice(2);   // (a leading command's name is taken off by bin/learn)

function flags(args, spec) {
  // spec: { name: 'string'|'bool'|'list' }   (list: may be given several times, -> an array)
  const out = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { out['--'] = args.slice(i + 1); break; }
    const m = a.match(/^--?([a-z-]+)(?:=(.*))?$/);
    if (m && spec[m[1]]) {
      if (spec[m[1]] === 'bool') out[m[1]] = true;
      else if (spec[m[1]] === 'list') (out[m[1]] ||= []).push(m[2] != null ? m[2] : args[++i]);
      else out[m[1]] = m[2] != null ? m[2] : args[++i];
    } else out._.push(a);
  }
  return out;
}
function die(msg) { console.error('learn: ' + msg); process.exit(1); }
// For commands whose positionals are ids or patterns, not free text: an unknown -x / --xyz is a
// mistake (a typo, or a grep flag), never something to search for. After `--` anything goes.
function noStrayFlags(f, spec, usage) {
  const bad = f._.filter(a => /^--?[a-z]/i.test(a));
  if (bad.length) die(`unknown option ${bad.join(' ')} (options: ${Object.keys(spec).map(k => (k.length === 1 ? '-' : '--') + k).join(' ')})${usage ? '\nusage: ' + usage : ''}`);
  return f;
}
function readStdin() { try { return fs.readFileSync(0, 'utf8'); } catch { return ''; } }
const list = s => (s ? String(s).split(',').map(x => x.trim()).filter(Boolean) : []);

function defaultTopic() {
  const sess = T.readSession();
  if (process.env.LEARN_SESSION && sess?.id === process.env.LEARN_SESSION && sess.topic && S.listTopics().includes(sess.topic)) return sess.topic;
  const last = S.lastEntry(e => e.role === 'user' && !e.imported);
  if (last && S.listTopics().includes(last.topic)) return last.topic;
  const t = S.listTopics();
  if (t.length === 1) return t[0];
  // most recently modified journal
  let best = null, bt = 0;
  for (const slug of t) for (const f of S.journalFiles(slug)) {
    const m = fs.statSync(path.join(S.journalDir(slug), f)).mtimeMs;
    if (m > bt) { bt = m; best = slug; }
  }
  return best || t[0] || null;
}
// Topic for a command: --topic, else a leading positional that names a topic, else the default.
// strict: the first positional is a topic or a skill id, so a word that isn't a topic is a mistake.
// A topic's name anywhere else among the positionals was meant as the topic, put in the wrong place
// (`legend set <topic> key …` stored the topic as the key and the key as the colour; `track open
// <topic> "a" "b"` titled thread a with it): with no topic given, refused before anything is written;
// with one given, a warning (it may really be meant as text).
function topicOf(f, strict = false) {
  const topics = S.listTopics();
  let t = f.topic, given = !!t;
  if (!t && f._.length && topics.includes(f._[0])) { t = f._.shift(); given = true; }
  else if (!t && strict && /^[a-z][a-z0-9-]*$/.test(f._[0] || '')) die(`unknown topic ${f._[0]} (topics: ${topics.join(', ') || 'none'})`);
  t = t || defaultTopic();
  if (!t) die('no topic yet; pass --topic');
  if (!topics.includes(t)) die(`unknown topic ${t}`);
  const stray = f._.find(a => topics.includes(a));
  if (stray && !given) die(`"${stray}" is a topic, but in that place it would be taken as data, not as the topic; nothing was changed. Name the topic with --topic ${stray} (\`bin/learn help\` shows where each command takes it)`);
  if (stray) console.error(`learn: warning: "${stray}" is also a topic's name; it is taken here as data, not as the topic (${t})`);
  return t;
}
const ago = ms => ms < 90e3 ? 'just now' : ms < 90 * 60e3 ? `${Math.round(ms / 60e3)} min ago` : ms < 36 * 3600e3 ? `${Math.round(ms / 3600e3)} h ago` : `${Math.round(ms / 86400e3)} days ago`;
// how long an open question has stood, and how many answers went past it (journal.js passedOver)
const standing = (J, q) => {
  const n = S.passedOver(J, q), other = n - S.passedOver(J, q, { own: true }), age = ago(Date.now() - Date.parse(q.ts)).replace(/ ago$/, '');
  return `asked ${age === 'just now' ? age : age + ' ago'}${n ? `; ${n} answer${n > 1 ? 's' : ''} since went to other questions${other ? ` (${other === n ? (n > 1 ? 'all ' : '') : other + ' '}in thread ${S.trackOf(q) === 'a' ? 'b' : 'a'})` : ''}` : ''}${n >= S.PASSED_OVER ? ' ← PASSED OVER: the learner is not getting to it. Ask it again as a new question, or withdraw it (bin/learn question withdraw <id> --note why) and say so (docs/method.md, "The review queue")' : ''}`;
};
// a queued question the learner hasn't been shown yet: nothing can have passed it over
const heldFor = q => `posted ${ago(Date.now() - Date.parse(q.ts))}; not shown to the learner yet: it appears when the question before it is answered`;
// a reply the app holds until the learner's next send (journal.js queueState, "Held replies")
const heldReply = m => `posted ${ago(Date.now() - Date.parse(m.ts))}; held: the learner sees it right after their next send, in either thread`;
const firstLine = (text, n = 110) => {
  const h = String(text || '').match(/^#{1,3} +(.+)$/m);
  const t = (h ? h[1] : String(text || '')).replace(/```[\s\S]*?```/g, '[code]').replace(/\$\$[\s\S]*?\$\$/g, '[formula]').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

// progress.md's "Resume here" is read at every tutor start, and tutors add to it by default: it grew
// into a 9-16 KB log of dated updates. `resume` says so past RH_MAX, and so does `commit` when it
// commits a progress.md (a tutor in a session that runs all day never sees resume again).
const RH_MAX = 6000, RH_BEHIND = 24;
const resumeHere = prog => { const rh = prog.match(/^## Resume here[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m); return (rh ? rh[1] : prog).replace(/\s+$/, ''); };
const resumeHereLong = text => (text.length > RH_MAX ? `Long: ${Math.round(text.length / 1000)} KB, read at every tutor start. When you next update it, rewrite it as one current picture (fold the dated updates in, drop what's done; history is in log.md), under ~4 KB.` : null);

// a past instruction, as `resume`, `recent` and `show` print it under its message
// (and what an answer given on a picture comes to: web/js/forms.js)
const toTutorLine = e => (e.formRead ? `\n  [what that comes to, for you only] ${e.formRead}` : '') + (e.toTutor ? `\n  [instruction to the tutor, not part of the answer] ${e.toTutor.replace(/\n/g, ' / ')}` : '');
// files the learner attached (app/uploads.js), as their paths on this computer, for the agent's own file tool
const filesLine = (e, topic) => (e.files?.length ? require('../uploads').describe(topic, e.files).map(l => `\n  [attached file, read it with your file tool] ${l}`).join('') : '');
// The learner on a phone (the UI sends via: "phone" from a small touch screen; web/js/util.js
// onPhone). Said where it can't be missed, with what follows from it: they asked for the phone to
// be for reviews and reading, "somewhat orthogonal to the desktop session", and said they can wait
// while something is prepared (#185).
const PHONE_HOW = 'Small screen, maybe on the move: reviews (the due ones; one short question at a time, queued in thread b with `post --queue` so the next is there at once) and reading (a wiki page, or a short piece off the main line, nothing later lessons must build on). Short replies, no wide tables or big drawings. Leave the desktop lesson where it is: its open question stays open for the desk. They said they can wait: prepare a batch rather than answer in pieces. docs/method.md "Teaching to the phone".';

// A choice question's key as the tutor reads it ("b) haemoglobin"), or null: for `resume`, `pending`, `wait`, `show`
function keyText(q) {
  if (q?.formKey) { const F = answerForms()[S.FORMS.formOf(q.text)?.type]; return F?.keyText ? F.keyText(q.formKey) : JSON.stringify(q.formKey); }
  if (!q?.answerKey?.length) return null;
  const c = S.CHOICE.choiceOf(q.text);
  return q.answerKey.map(l => `${l}) ${c?.options.find(o => o.letter === l)?.text || '(no such option now)'}`).join('; ');
}
// The key as its own line in what `resume` and `pending` print, labelled "rubric:" on purpose: a
// tutor pastes from that output, and the label is what `post` refuses and the server hides
// (store.js rubricIn, hideRubrics), so a pasted key never reaches the learner's screen.
const keyLine = q => q.formKey ? `rubric: ${keyText(q)} (post --key: their answer arrives with which of them it is in)` : `rubric: the key is ${keyText(q)} (post --key: the app grades a pick from it)`;
// an answer form's --key (web/js/forms.js), JSON as given or in a file (@regions.json) -> the parsed value
const answerForms = () => require('../components').answerForms();

// The thread the learner keeps to on purpose ("Stay here", #327), as their last message says it (its `stay`,
// app/server.js: true, its own thread; "a"/"b", the thread they stay in while this message
// went to the other one) -> { track, e } or null: off, one thread, or it came from a phone. The one reading of it:
// `wait`, `post` and `resume` all ask here. App talk (meta) carries no `stay` and says nothing of it.
function lastStay(J) {
  if (!S.tracksState(J).open) return null;
  const e = J.findLast(x => x.role === 'user' && !x.imported && !x.meta && ['answer', 'ask', 'action'].includes(x.kind));
  return e?.stay ? { track: e.stay === true ? S.trackOf(e) : e.stay, e } : null;
}
const stayingIn = J => lastStay(J)?.track || null;
const STAY_HOW = t => `"Stay here" is on: after a send they aren't taken to thread ${t === 'b' ? 'a' : 'b'}, and mean to answer here, so don't remark on thread ${t === 'b' ? 'a' : 'b'}'s open question, and always leave something for them to do next in thread ${t} (docs/method.md "Two threads").`;

// of these threads (null: the one there is), those with nothing for the learner -> [{ track, last }]
function idleIn(J, tracks) {
  // as it will be once what is held is shown: a held reply asks nothing either, and now is the
  // moment to add the question, not after the learner has found the thread empty
  J = J.map(e => (e.hold ? { ...e, hold: undefined } : e));
  const qs = S.queueState(J), out = [];
  const here = (e, t) => !t || S.trackOf(e) === t;
  for (const t of tracks) {
    if (S.pendingQuestion(J, t) || S.awaitingReply(J, t)) continue;
    if ([...qs.open, ...qs.held, ...qs.holding].some(q => q.question && here(q, t))) continue;
    const last = J.findLast(e => e.role === 'tutor' && e.kind === 'message' && e.question && here(e, t));
    out.push({ track: t, last });
  }
  return out;
}

// Rounds (web/js/rounds.js, docs/protocol.md "Rounds"): the topic in passes, every skill to a level
// before any goes deeper; the last round's level is the target.
const belowList = (r, n = 12) => r.below.slice(0, n).map(s => `${s.id} (${Number(s.level) || 0})`).join(', ') + (r.below.length > n ? ` and ${r.below.length - n} more` : '');
function roundSummary(meta) {
  const r = S.roundState(meta);
  if (!r) return null;
  const head = `Round ${r.n}${r.since ? ` (since ${r.since})` : ''}, ${r.final ? `the last: every skill to the target, ${r.level}` : `every skill to level ${r.level}`}: ${r.there} of ${r.total} skills there.`;
  if (!r.done) return `${head} Below it: ${belowList(r)}. Teach across these before taking any skill past ${r.level}, unless the learner asks to.`;
  if (r.final) return `${head} The last round is done: every skill is at the target; the final assessment comes next (docs/method.md "Finishing a topic").`;
  return `${head} Round ${r.n} is done. Tell the learner in a line, when the lesson reaches a pause, that the next round takes every skill to ${r.level + 1}, and start it: \`bin/learn round next\` (or stay, if they would rather).`;
}

// The learner's own questions (note kind "question"; web/js/asked.js has what "ready" means).
const quote = (t, n = 110) => { t = String(t).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const askedOn = n => (S.ASKED.noteRefs(n)[0] || '').split('.')[0] || n.created;
const blockList = (meta, q) => q.blocks.map(b => `${b.foundation ? '@' : ''}${b.id}${b.missing ? ' (not in the tree)' : b.met ? ' ✓' : ` at ${Number(b.level.toFixed(1))}`}`).join(', ');
// questions the learner added on the Questions page (#111; app/server.js /api/question) that no
// tutor was shown yet: `wait` prints them once with the next message, `resume` with the rest
const untoldOwn = topic => S.readNotes(topic).items.filter(n => n.kind === 'question' && n.own && !n.told && n.status === 'open');
const markTold = (topic, ns) => { for (const n of ns) try { S.updateNote(topic, n.id, x => { x.told = true; }); } catch {} };
const OWN_HOW = '  They are on the Questions page already, and the learner chose to put them there rather than in the conversation: take each up when the lesson reaches it or in a pause, not by breaking off what you are doing. Name what it builds on (`bin/learn note update <id> --needs <skills>`), give a short answer meanwhile if one fits (--short, --answer <msg>), and close it with `note done <id> --by <msg>` when it is answered properly.';
const readyLine = (meta, q) => `${q.note.id} the learner asked on ${askedOn(q.note)}${q.note.ref ? ` (msg:${q.note.ref})` : ''}: "${quote(q.note.text, 160)}". It needs ${blockList(meta, q)}: ${q.total > 1 ? 'all' : 'that is'} in place now. Answer it properly when it fits, then \`bin/learn note done ${q.note.id} --by <msg id> "…"\`.`;

// a path relative to the working directory when it's inside it (shorter to read), else absolute
const rel = p => { const r = path.relative(process.cwd(), p); return r && !r.startsWith('..') ? r : p; };
// The topic's visual language: one colour per recurring thing, in topic.json "legend".
const legendLines = meta => (Array.isArray(meta.legend) ? meta.legend : []).map(x => `  ${String(x.key).padEnd(16)} ${String(x.color).padEnd(9)} ${x.label || ''}${x.term ? `  (term: ${x.term})` : ''}`).join('\n');

// The learner is back after hours: one cold review before new material (docs/method.md, the short list).
// Said by `resume` when a session starts, and by `wait` with the message they come back with: a session
// outlives their breaks (19 of 26 returns after 5 h or more met one already running), and `resume`
// alone left those returns without a word: 28 review notes closed by 12-23, none in the eight days
// after, while the due ones went from 2 to 11 (open run, 2026-12-31). -> the due reviews, oldest first
const AWAY_MS = 3 * 3600e3;
function dueReviews(slug, day = S.localDate()) {
  return (S.readNotes(slug).items || []).filter(n => n.status !== 'done' && n.kind === 'review' && n.due && n.due <= day).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
}
module.exports = {
  AWAY_MS, dueReviews,
  BIN, argv, flags, die, noStrayFlags, readStdin, list, defaultTopic, topicOf, ago, standing, heldFor,
  heldReply, firstLine, RH_BEHIND, resumeHere, resumeHereLong, toTutorLine, filesLine, PHONE_HOW,
  keyText, keyLine, answerForms, idleIn, lastStay, stayingIn, STAY_HOW, belowList, roundSummary, quote, blockList, untoldOwn, markTold,
  OWN_HOW, readyLine, rel, legendLines,
  hostGiven: null,   // --host as typed, set by bin/learn before a command loads: `demo` listens there too
};
