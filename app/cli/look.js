// Looking things up: what is pending, what was shown, messages by id, skill or words, reply times, and the
// checks that only read (check, wiki, signals).
'use strict';
const path = require('path');
const S = require('../store');
const T = require('../session');
const R = require('../reading');
const { argv, flags, die, noStrayFlags, defaultTopic, topicOf, standing, heldFor, heldReply, firstLine,
  toTutorLine, filesLine, keyText, keyLine } = require('./common');

const commands = {};

commands.pending = () => {
  const f = flags(argv, { topic: 'string' });
  const topic = topicOf(f, true);
  const J = S.readJournal(topic), tr = S.tracksState(J);
  const one = p => `${p.id}${p.skills?.length ? ' skill ' + p.skills.join(',') : ''}  (${standing(J, p)})\n${p.text}${p.expect ? `\n\nGood answer needs: ${p.expect}` : ''}${p.answerKey || p.formKey ? `\n${keyLine(p)}` : ''}`;
  if (tr.open) {
    for (const t of ['a', 'b']) { const p = S.pendingQuestion(J, t); console.log(`── thread ${t}${tr.titles[t] ? ': ' + tr.titles[t] : ''} ──\n${p ? one(p) : '(no pending question)'}\n`); }
    const qs = S.queueState(J);
    for (const q of qs.open) console.log(`── review queue, thread ${S.trackOf(q)}: shown to the learner now ──\n${one(q)}\n`);
    for (const q of qs.held) console.log(`── review queue, thread ${S.trackOf(q)}: held (${heldFor(q)}) ──\n${one(q).replace(/  \(asked [^\n]*\)$/m, '')}\n`);
    for (const m of qs.holding.filter(e => e.kind === 'message')) console.log(`── held reply, thread ${S.trackOf(m)}: ${m.id} (${heldReply(m)}) ──\n${firstLine(m.text, 200)}${m.question ? `\n:::question ${firstLine(S.questionText(m.text), 200)}${m.expect ? `\nGood answer needs: ${m.expect}` : ''}` : ''}\n`);
    return;
  }
  const p = S.pendingQuestion(J);
  if (!p) { console.log('(no pending question)'); return; }
  console.log(one(p));
};

// `shown [t] [skill…]`: per skill, every graded question with what its answer turns on, the right
// ones first in mind: what the learner has shown, to check a review batch against before posting
// it (#228; docs/method.md "Once shown, it's known"). resume lists the focus and the review-note
// skills; this is the rest. A parent skill stands for its children.
commands.shown = () => {
  const f = flags(argv, { topic: 'string' });
  const topic = topicOf(f, true), meta = S.loadTopicMeta(topic), J = S.readJournal(topic);
  const C = require('../check'), EV = C.skillEvidence(J), byId = new Map(J.map(e => [e.id, e]));
  const want = [];
  for (const id of f._) { const s = S.findSkill(meta, id); if (!s) die(`no skill ${id} in ${topic}`); S.walkSkills([s], x => { if (!x.children?.length) want.push(x); }); }
  if (!f._.length) S.walkSkills(meta.skills, x => { if (!x.children?.length && EV.get(String(x.id))?.grades.length) want.push(x); });
  for (const s of want) {
    const ev = EV.get(String(s.id));
    console.log(`${s.id} ${s.name} (level ${s.level ?? 0}${ev ? `; ${ev.right.length} right of ${ev.grades.length} graded, on ${ev.rightDays.size} day${ev.rightDays.size === 1 ? '' : 's'}` : '; nothing graded yet'})`);
    const seen = new Set();
    for (const x of ev?.grades || []) {
      if (!x.qid || seen.has(x.qid) || !byId.get(x.qid)) continue;
      seen.add(x.qid);
      console.log(`  ${x.qid} ${x.verdict === 'correct' ? 'right' : x.verdict}${x.written ? '' : ' (tapped)'}: ${C.questionGist(byId.get(x.qid), 110)}`);
    }
  }
};

commands.msgs = () => {
  const f = flags(argv, { topic: 'string', skill: 'string', all: 'bool' });
  const topic = topicOf(f, true);
  const tags = S.readJSON(path.join(S.topicDir(topic), 'tags.json'), {}) || {};
  const want = new Set();
  if (f.skill) {
    const m = S.loadTopicMeta(topic), fid = f.skill.replace(/^@/, ''), s = S.findSkill(m, f.skill);
    if ((m.foundations || []).some(x => x.id === fid)) want.add(fid);   // messages posted with --skill @foundation
    else if (!s) die(`no skill or foundation ${f.skill}`);
    else S.walkSkills([s], x => want.add(String(x.id)));
  }
  const J = S.readJournal(topic), meta = S.metaIds(J);
  for (const e of J) {
    if (e.role !== 'tutor' || e.kind !== 'message') continue;
    if (meta.has(e.id) && !f.all) continue;   // app talk isn't part of any skill
    const sk = [...(e.skills || []), ...(tags[e.id] || [])].map(String);
    if (want.size && !sk.some(x => want.has(x))) continue;
    console.log(`${e.id}${sk.length ? ` [${[...new Set(sk)].join(',')}]` : ''}${e.question ? ' ?' : ''}${meta.has(e.id) ? ' (app talk)' : ''} ${firstLine(e.text)}`);
  }
};

commands.recent = () => {
  const spec = { topic: 'string', raw: 'bool', full: 'bool' };
  const f = noStrayFlags(flags(argv, spec), spec, 'recent [n] [--topic t] [--full | --raw]');
  const n = Number(f._[0]) || 12;
  const topic = f.topic || defaultTopic();
  if (!topic) die('no topic');
  const all = S.readJournal(topic), meta = S.metaIds(all);
  const J = all.slice(-n);
  for (const e of J) {
    if (e.kind === 'session') { console.log(`\n── ${e.text} · ${e.ts.slice(0, 16).replace('T', ' ')} ──`); continue; }
    if (e.kind === 'level') { console.log(`${e.id} [level] ${e.skill}: ${e.from} → ${e.to} ${e.reason || ''}`); continue; }
    if (e.kind === 'grade') { console.log(`${e.id} [${e.regrades ? 'grade changed' : 'grade'}] ${e.verdict} on ${e.target} (${e.skill || '-'}) ${e.note || ''}`); continue; }
    if (e.kind === 'tag') { console.log(`${e.id} [tag ${e.tag}${e.off ? ' off' : ''}] ${(e.ids || []).join(', ')}`); continue; }
    if (e.kind === 'correction') { console.log(`${e.id} [correction] of ${e.target}: ${e.note || ''}`); continue; }
    if (e.kind === 'tracks') { console.log(`${e.id} [threads] ${e.open ? `two open: a = ${e.titles?.a || '-'}, b = ${e.titles?.b || '-'}` : 'back to one'}`); continue; }
    if (typeof e.text !== 'string') { console.log(`${e.id} [${e.kind}]`); continue; }
    if (S.noteOnly(e)) { console.log(`${e.id} [instruction${e.track ? `, thread ${e.track}` : ''}]${toTutorLine(e)}`); continue; }
    const tag = (e.role === 'tutor' ? `tutor${e.question ? ' ?' : ''}` : `${e.kind}${e.replyTo ? ' → ' + e.replyTo : ''}`) + (e.track ? `, thread ${e.track}` : '') + (meta.has(e.id) && e.kind !== 'meta' ? ', app talk' : '');
    // the reading view (app/reading.js), shortened by block; --full: the reading view, whole; --raw: the source, whole
    const text = f.raw || e.role !== 'tutor' ? e.text : f.full ? R.readingView(e.text, { hint: `show ${e.id} --raw` }) : R.shorten(R.readingView(e.text, { hint: `show ${e.id} --raw` }), 900);
    console.log(`${e.id} [${tag}]${e.skills?.length ? ' skills=' + e.skills.join(',') : ''}\n${text.replace(/^/gm, '  ')}${toTutorLine(e)}${filesLine(e, topic)}`);
  }
  const queued = S.inboxIds().filter(id => !T.isPhoneOpen({ id }));   // a phone-open notice is not a message
  console.log(queued.length ? `\n(${queued.length} message(s) queued for \`bin/learn wait\`)` : '');
};

commands.show = () => {
  const f = noStrayFlags(flags(argv, { topic: 'string', previous: 'bool', raw: 'bool' }), { topic: 1, previous: 1, raw: 1 }, 'show [--topic t] <id> [--raw] [--previous]  ·  show <topic>/<id>');
  const id = f._[0];
  if (!id) die('usage: show [--topic t] <id> [--raw] [--previous]  ·  show <topic>/<id>');
  if (f.topic && !S.listTopics().includes(f.topic)) die(`unknown topic ${f.topic}`);
  // an id without a topic: the current topic first; say so when another topic has the same id
  const e = f.topic ? S.findEntry(`${f.topic}/${id.replace(/^[a-z0-9-]+\//, '')}`) : S.findEntry(id, defaultTopic());
  if (!e) die(`not found: ${id}${f.topic ? ` in ${f.topic}` : ''}`);
  if (!f.topic && !id.includes('/')) {
    const also = S.listTopics().filter(t => t !== e.topic && S.findEntry(`${t}/${id}`));
    if (also.length) console.error(`(${id} is in ${e.topic}; also in ${also.join(', ')}: \`show ${also[0]}/${id}\`)`);
  }
  // The reading view by default (app/reading.js): what was said, with a drawing's code folded to a
  // line. --raw is the source as stored: what a correction (`post --corrects`) starts from.
  // The learner's own message is printed as they typed it: nothing in it is markup of ours.
  const view = t => f.raw || typeof t !== 'string' || e.role !== 'tutor' ? t : R.readingView(t, { hint: `show ${e.id} --raw for the code` });
  const app = S.noteOnly(e) ? ' (only an instruction to the tutor)' : e.kind !== 'meta' && S.metaIds(S.readJournal(e.topic)).has(e.id) ? ' (app talk)' : '';
  if (f.previous) {
    if (!e.versions?.length) die(`${e.id} was never corrected`);
    e.versions.forEach((v, i) => console.log(`── ${e.id}, version ${i + 1} of ${e.versions.length + 1} (as posted ${v.ts}) ──\n\n${view(v.text)}\n`));
    return;
  }
  const corr = e.corrected ? `\n(corrected ${e.corrected.ts}${e.corrected.note ? ': ' + e.corrected.note : ''}; this is the current text, \`show ${e.id} --previous\` prints the earlier one)` : '';
  console.log(`${e.id} ${e.role} ${e.kind}${app} ${e.ts}${corr}\n\n${view(e.text) || (e.kind === 'correction' ? `corrects ${e.target}: ${e.note || ''}\n\n${view(e.newText)}` : e.toTutor || e.files?.length ? '' : JSON.stringify(e, null, 2))}${e.toTutor ? `${e.text ? '\n\n' : ''}(instruction to the tutor in this message, not part of the answer:\n${e.toTutor.replace(/^/gm, '  ')})` : ''}${e.files?.length ? `\n${filesLine(e, e.topic)}` : ''}`);
  // the rubric apart, on stderr: a correction starts from this output (`show --raw > file`), and
  // the "(rubric: …)" printed under the text went to the learner with six of them (store.js rubricIn)
  if (e.expect) console.error(`\n── rubric of ${e.id}, for you only: not part of the message, never in one ──\n${e.expect}`);
  if (e.formRead) console.error(`\n── what this answer comes to, for you only ──\n${e.formRead}`);
  if (e.answerKey || e.formKey) console.error(`\n── key of ${e.id} (post --key), for you only: never in the text ──\n${keyText(e)}`);
};

commands.grep = () => {
  // case-insensitive unless --case; -i is accepted (it's the default). A pattern starting with -: grep -- -x
  const spec = { topic: 'string', all: 'bool', i: 'bool', case: 'bool' }, usage = 'grep [-i | --case] <regex> [--topic t] [--all]   (a pattern starting with -: options first, then -- <regex>)';
  const f = noStrayFlags(flags(argv, spec), spec, usage);
  if (f['--']) f._.push(...f['--']);
  if (f._.length !== 1) die(f._.length ? `one pattern, got ${f._.length}: ${f._.join(' ')} (quote it)\nusage: ${usage}` : 'usage: ' + usage);
  if (f.topic && !S.listTopics().includes(f.topic)) die(`unknown topic ${f.topic}`);
  let re;
  try { re = new RegExp(f._[0], f.case ? '' : 'i'); } catch (e) { die(`bad regex: ${e.message}`); }
  for (const slug of f.topic ? [f.topic] : S.listTopics()) {
    const J = S.readJournal(slug), meta = f.all ? new Set() : S.metaIds(J);   // app talk only with --all
    for (const e of J) {
      if (!e.text || !re.test(e.text) || meta.has(e.id)) continue;
      const i = e.text.search(re);
      const snip = e.text.slice(Math.max(0, i - 60), i + 100).replace(/\s+/g, ' ');
      console.log(`${S.listTopics().length > 1 && !f.topic ? slug + '/' : ''}${e.id} [${e.role}] …${snip}…`);
    }
  }
};

// How long the learner waited for replies (app/sysstats.js replyWaits; the System page shows the same).
commands.latency = () => {
  const f = flags(argv, { topic: 'string', days: 'string' });
  const topic = topicOf(f);
  const rows = require('../sysstats').replyWaits(S.readJournal(topic), Date.now() - (Number(f.days) || 7) * 86400e3);
  if (!rows.length) { console.log('no replies in that period'); return; }
  const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? Math.round(s[s.length >> 1]) : '-'; };
  const p75 = a => { const s = [...a].sort((x, y) => x - y); return s.length ? Math.round(s[Math.floor(s.length * 0.75)]) : '-'; };
  const one = rows.filter(r => !r.two), two = rows.filter(r => r.two);
  console.log(`${topic}, last ${Number(f.days) || 7} days: ${rows.length} replies`);
  if (one.length) console.log(`  one thread : ${one.length} replies, waited median ${med(one.map(r => r.s))}s, p75 ${p75(one.map(r => r.s))}s`);
  if (two.length) {
    const felt = two.filter(r => !r.hidden);
    console.log(`  two threads: ${two.length} replies, written in median ${med(two.map(r => r.s))}s; ${two.length - felt.length} hidden (the other thread had a reply ready), ${felt.length} felt (median ${med(felt.map(r => r.s))}s)`);
  }
};

// The wiki as its reviewer needs it (app/wikireview.js): pages with their skills and sizes, fog that
// may have lifted, links to untaught skills, broken links, possible duplicates, what has no page.
commands.wiki = () => require('../wikireview').cli(argv, { flags, topicOf });
// was this said in the lessons, however it was put (app/taught.js, #319)
commands.taught = () => require('../taught').cli(argv, { flags, topicOf, die, noStrayFlags });
commands.signals = () => require('../signals').cli(argv, { flags, topicOf });
commands.check = () => {
  const { checkTopic } = require('../check');
  const f = flags(argv, { quiet: 'bool' });
  const topics = f._[0] ? [f._[0]] : S.listTopics();
  let failed = false;
  for (const slug of topics) {
    if (!S.listTopics().includes(slug)) die(`unknown topic ${slug}`);
    const { problems, warnings } = checkTopic(slug);
    console.log(`${slug}: ${problems.length ? problems.length + ' problem(s)' : 'ok'}${warnings.length ? `, ${warnings.length} warning(s)` : ''}`);
    for (const p of problems) console.log('  ✗ ' + p);
    if (!f.quiet) for (const w of warnings) console.log('  · ' + w);
    failed ||= problems.length > 0;
  }
  process.exitCode = failed ? 1 : 0;
};

module.exports = { commands };
