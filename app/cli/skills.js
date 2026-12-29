// The skill tree: its outline, levels, focus, rounds, summaries, and what a skill still leaves uncovered.
'use strict';
const S = require('../store');
const { viaServer } = require('../client');
const { argv, flags, die, readStdin, list, topicOf, belowList, roundSummary, readyLine } = require('./common');

const commands = {};

// ---------------------------------------------------------------- state commands
const uncoveredLines = (topic, skill, u) => `${topic} ${skill}: listed as not covered yet. If a lesson has taught one since: \`bin/learn covered ${topic} ${skill} <numbers>\`\n` + u.map((x, i) => `  ${i + 1}. ${x}`).join('\n');
commands.covered = async () => {
  const f = flags(argv, {});
  const topic = topicOf(f, true);
  const [skill, ...ns] = f._;
  const s = skill && S.findSkill(S.loadTopicMeta(topic), skill);
  if (!s) die(skill ? `no skill ${skill} in ${topic}` : 'usage: covered [topic] <skill> [numbers of the lines that were taught]');
  const nums = ns.flatMap(x => x.split(',')).filter(Boolean);
  if (!nums.length) return console.log((s.unknown || []).length ? uncoveredLines(topic, skill, s.unknown) : `${topic} ${skill}: nothing listed as uncovered`);
  const { gone, left } = S.coverUnknown(topic, skill, nums);
  console.log(`${topic} ${skill}: covered, off the list: ${gone.join(' · ')}` + (left.length ? '\n' + uncoveredLines(topic, skill, left) : ''));
};
commands.level = async () => {
  const f = flags(argv, {});
  const topic = topicOf(f, true);
  const [skill, lvl, ...reason] = f._;
  if (!skill || lvl == null) die('usage: level [topic] <skill> <0-5> "reason"');
  if (!(Number(lvl) >= 0 && Number(lvl) <= 5)) die('level must be 0-5');
  const meta = S.loadTopicMeta(topic);
  // a question of the learner's whose last block this level puts in place: the moment to say so
  const was = new Set(readyQuestions(topic).map(q => q.note.id));
  const nowReady = () => { const m = S.loadTopicMeta(topic); for (const q of readyQuestions(topic)) if (!was.has(q.note.id)) console.log('question ready: ' + readyLine(m, q)); };
  const fd = (meta.foundations || []).find(x => x.id === skill.replace(/^@/, ''));
  if (fd) { fd.level = Number(lvl); S.saveTopicMeta(topic, meta); console.log(`${topic} foundation ${fd.id}: level ${lvl}`); nowReady(); return; }
  const e = await viaServer('POST', '/api/level', { topic, skill, level: Number(lvl), reason: reason.join(' ') }, () => S.setLevel(topic, skill, lvl, reason.join(' ')));
  console.log(`${topic} ${skill}: ${e.from} → ${e.to}`);
  nowReady();
  // and to notice what the lessons have covered since: nothing else takes a line off `unknown`, and
  // half of them were stale after a month, so fresh tutors were told taught things were new (2026-12-24)
  if (Number(e.to) > Number(e.from)) { const u = S.findSkill(S.loadTopicMeta(topic), skill)?.unknown || []; if (u.length) console.log(uncoveredLines(topic, skill, u)); }
  // a rise is a natural moment to notice the focus was left behind (app/store.js focusDrift)
  if (Number(e.to) > Number(e.from)) try { const dl = S.focusDriftLine(S.loadTopicMeta(topic), S.readJournal(topic)); if (dl) console.log('note: ' + dl); } catch {}
  // the level that completes a round is the moment to say so (web/js/rounds.js)
  const r0 = S.roundState(meta);
  if (r0 && !r0.done && S.roundState(S.loadTopicMeta(topic))?.done) console.log(roundSummary(S.loadTopicMeta(topic)));
  // a rise is when the cheat sheet falls behind (app/wikireview.js cheatsheetState): said here, where the attention is
  if (Number(e.to) > Number(e.from)) try { const W = require('../wikireview'), c = W.cheatsheetState(topic); if (W.cheatsheetBehind(c)) console.log(W.cheatsheetLine(c)); } catch {}
};

commands.focus = () => {
  const f = flags(argv, {});
  const topic = topicOf(f, true);
  const meta = S.loadTopicMeta(topic);
  if (!f._[0]) { console.log(meta.focus || '(none)'); return; }
  if (!S.findSkill(meta, f._[0])) die(`no skill ${f._[0]} in ${topic}`);
  meta.focus = f._[0];
  S.saveTopicMeta(topic, meta);
  console.log(`${topic} focus: ${f._[0]}`);
  // A skill opened while what it builds on is barely taught drew questions the learner could not
  // reach (a drug acting on a synapse, asked with neurons at level 1, 2026-12-04): say so here.
  const low = (S.findSkill(meta, f._[0]).needs || []).map(id => S.findSkill(meta, id)).filter(n => n && (n.level || 0) < 2);
  if (low.length) console.log(`note: it builds on ${low.map(n => `${n.id} ${n.name} (level ${n.level || 0})`).join(', ')}: teach what it needs from there first, or keep its questions off it.`);
  // in a round, a skill already at the round's level is depth before breadth
  const r = S.roundState(meta), sk = S.findSkill(meta, f._[0]);
  if (r && !r.done && !sk.children?.length && (Number(sk.level) || 0) >= r.level)
    console.log(`note: ${sk.id} is at ${sk.level}, already at round ${r.n}'s level (${r.level}), while ${r.below.length} skill(s) are still below it (${belowList(r, 6)}): fine if the learner asked for it; otherwise the round comes first.`);
};

commands.round = () => {
  const f = flags(argv, {});
  const topic = topicOf(f);
  const meta = S.loadTopicMeta(topic), target = Number(meta.target) || 4;
  const [op, arg] = f._;
  const usage = 'usage: round [t] [to <level> | next | off]';
  const r = S.roundState(meta);
  if (!op) { console.log(r ? roundSummary(meta) : `${topic}: no rounds (one target: ${target}). Start one: bin/learn round ${topic} to <level>, e.g. to 2: every skill to level 2 first.`); return; }
  let level, n;
  if (op === 'to') {
    level = Number(arg);
    if (!Number.isInteger(level) || level < 1 || level > target) die(`round to: a whole level from 1 to the target (${target}), got ${arg ?? 'nothing'}\n${usage}`);
    n = r ? (level > r.level ? r.n + 1 : r.n) : 1;
  } else if (op === 'next') {
    if (!r) die(`no round yet in ${topic}: start one with \`bin/learn round ${topic} to <level>\``);
    if (r.final) die(`round ${r.n} is already the last (to the target, ${target})`);
    level = r.level + 1; n = r.n + 1;
    if (!r.done) console.log(`note: round ${r.n} is not done: ${r.below.length} skill(s) still below ${r.level} (${belowList(r, 6)}).`);
  } else if (op === 'off') {
    if (!r) { console.log(`${topic}: no rounds already`); return; }
    delete meta.round; S.saveTopicMeta(topic, meta);
    console.log(`${topic}: no rounds; the target (${target}) alone.`);
    return;
  } else die(usage);
  meta.round = { n, level, since: r && r.n === n ? r.since : S.localDate() };
  S.saveTopicMeta(topic, meta);
  console.log(`${topic}: ` + roundSummary(meta));
};

// the questions whose blocks are all in place and that have no full answer yet
const readyQuestions = topic => S.ASKED.questions(S.loadTopicMeta(topic), S.readNotes(topic)).filter(q => q.state === 'ready');

commands.summary = () => {
  const f = flags(argv, { topic: 'string' });
  const topic = topicOf(f, true);
  const [id, ...rest] = f._;
  const meta = S.loadTopicMeta(topic), s = id && S.findSkill(meta, id);
  if (!s) die('usage: summary [topic] <skill> "- bullet"');
  const add = rest.join(' ').trim();
  if (!add) { console.log(s.summary || '(no summary)'); return; }
  const probs = require('../check').linkChecker(topic)(add).filter(p => p.error);
  if (probs.length) die(probs.map(p => `link ${p.type}:${p.id}: ${p.why}`).join('\n'));
  s.summary = (s.summary ? s.summary.replace(/\s+$/, '') + '\n' : '') + (add.startsWith('-') ? add : '- ' + add);
  S.saveTopicMeta(topic, meta);
  console.log(`${topic} ${id} summary: ${s.summary.split('\n').length} line(s)`);
};

// The skill tree as an indented outline (round-trips through `tree --set`):
//   @linalg Linear algebra: vectors, dot products   ← foundation (outside this topic)
//   4 Attention
//     4.1 Q, K, V & dot-product scores <- 2.1, linalg
commands.tree = () => {
  const f = flags(argv, { topic: 'string', set: 'bool', prune: 'bool' });
  const topic = topicOf(f, true);
  const meta = S.loadTopicMeta(topic);
  if (!f.set) {
    const lines = (meta.foundations || []).map(x => `@${x.id} ${x.name}`);
    S.walkSkills(meta.skills, (s, p) => lines.push(`${p ? '  ' : ''}${s.id} ${s.name}${s.needs?.length ? ' <- ' + s.needs.join(', ') : ''}`));
    console.log(lines.join('\n') || '(empty: write one with `bin/learn tree --set < outline`)');
    return;
  }
  const old = new Map(); S.walkSkills(meta.skills, s => old.set(String(s.id), s));
  const oldF = new Map((meta.foundations || []).map(x => [x.id, x]));
  const roots = [], foundations = [], stack = [], seen = new Set();
  for (const raw of readStdin().split('\n')) {
    if (!raw.trim() || /^\s*#/.test(raw)) continue;
    const indent = raw.match(/^\s*/)[0].replace(/\t/g, '  ').length;
    const fm = raw.trim().match(/^@([a-z][\w-]*)\s+(.+)$/i);
    if (fm) { foundations.push({ ...(oldF.get(fm[1]) || {}), id: fm[1], name: fm[2].trim() }); continue; }
    const m = raw.trim().match(/^(\d+(?:\.\d+)*)\s+(.+?)(?:\s+<-\s*(.*))?$/);
    if (!m) die(`can't parse outline line: ${raw.trim()}`);
    const [, id, name, needs] = m;
    if (seen.has(id)) die(`duplicate id ${id}`);
    seen.add(id);
    const node = { ...(old.get(id) || {}), id, name: name.trim() };
    delete node.children;
    if (needs != null) { if (needs.trim()) node.needs = list(needs); else delete node.needs; }
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    if (stack.length) (stack[stack.length - 1].node.children ||= []).push(node); else roots.push(node);
    stack.push({ indent, node });
  }
  const dropped = [...old.keys()].filter(id => !seen.has(id));
  if (dropped.length && !f.prune) die(`the outline drops skills ${dropped.join(', ')}; add them back or pass --prune`);
  for (const n of roots) S.walkSkills([n], s => { if (s.children?.length) delete s.level; else s.level ??= 0; });
  meta.skills = roots;
  if (foundations.length || meta.foundations) meta.foundations = foundations;
  if (meta.focus && !seen.has(String(meta.focus))) meta.focus = null;
  S.saveTopicMeta(topic, meta);
  const { problems } = require('../check').checkTopic(topic);
  console.log(`${topic}: ${seen.size} skills, ${foundations.length} foundations${problems.length ? '\n' + problems.map(p => '  ✗ ' + p).join('\n') : ''}`);
};

module.exports = { commands };
