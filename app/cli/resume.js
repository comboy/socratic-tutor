// `bin/learn resume`: the startup bundle, everything a tutor needs to pick a topic up, in one print.
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('../store');
const T = require('../session');
const R = require('../reading');
const { argv, flags, topicOf, ago, standing, heldFor, heldReply, firstLine, RH_BEHIND, resumeHere,
  resumeHereLong, toTutorLine, filesLine, PHONE_HOW, keyLine, idleIn, stayingIn, STAY_HOW, roundSummary, quote, blockList,
  untoldOwn, markTold, OWN_HOW, readyLine, legendLines, AWAY_MS, dueReviews } = require('./common');

const commands = {};

// ---------------------------------------------------------------- resume: the startup bundle
commands.resume = () => {
  const f = flags(argv, { topic: 'string', messages: 'string' });
  const slug = topicOf(f, true);
  const sess = T.readSession();
  if (process.env.LEARN_SESSION && sess?.id === process.env.LEARN_SESSION && sess.topic !== slug) T.writeSession({ ...sess, topic: slug });
  const meta = S.loadTopicMeta(slug), dir = S.topicDir(slug);
  T.markInstructionsSeen(process.env.LEARN_SESSION);   // the profile below has them
  T.markNewsSeen(process.env.LEARN_SESSION);           // and the visuals and notes as they are now
  const J = S.readJournal(slug);
  const appTalk = S.metaIds(J);
  const out = [];
  const sec = (title, body) => { if (body && String(body).trim()) out.push(`\n## ${title}\n${String(body).replace(/\s+$/, '')}`); };

  const lastUser = [...J].reverse().find(e => e.role === 'user' && !e.imported && !appTalk.has(e.id));
  const last = [...J].reverse().find(e => e.kind !== 'session' && e.kind !== 'tag');
  const gapMs = last ? Date.now() - Date.parse(last.ts) : null;
  let advice;
  const child = S.audience() === 'child';
  if (!meta.skills?.length) advice = child
    ? 'NEW TOPIC: no skill tree yet. Follow docs/bootstrap.md as docs/young-learner.md reads it (a quick, warm first reply with one light question, in one thread; then write the tree while they answer).'
    : 'NEW TOPIC: no skill tree yet. Follow docs/bootstrap.md (sketch the diagnostic questions, then first reply fast: two threads, question 1 in a, question 2 in b; then write the tree).';
  else if (gapMs == null) advice = 'No messages yet: introduce the plan briefly and ask the first question.';
  else {
    const size = gapMs < 8 * 3600e3 ? 'hours: no refresher, re-ask the pending question if it got lost'
      : gapMs < 7 * 86400e3 ? 'a day or more: a short recap linking the earlier messages + one spaced-review question from the due list'
      : 'a week or more: re-check the prerequisite blocks of the current focus before moving on';
    advice = `Just handle the learner's message; don't post an unasked recap. If they pressed "welcome back" in the UI (an action asking for a recap), size it by the gap (${size}).`;
    // A recap and a cold review are different things: after hours away the method opens with one
    // due review in the thread they are in (docs/method.md, the short list). This line used to say
    // only "no refresher", and on 2026-12-04 two sittings after 16 h and 4.5 h opened with none
    // while a chapter was graded only with its table in view (#155).
    if (gapMs >= AWAY_MS) {
      const due = dueReviews(slug);
      if (due.length) advice += ` They were away ${ago(gapMs).replace(/ ago$/, '')}: before going on, ask one cold review in the thread they are in, self-contained: the oldest due is ${due[0].id}${due[0].skill ? ` [${due[0].skill}]` : ''} (due ${due[0].due}${due.length > 1 ? `; ${due.length} due in all` : ''}). Not a recap: one question.`;
    }
  }
  out.push(`# Resume: ${meta.title} (${slug})`);
  out.push(`Last activity: ${last ? `${last.ts.slice(0, 16).replace('T', ' ')} (${ago(gapMs)})` : 'none'}${lastUser ? ` · last learner message ${lastUser.id}` : ''}`);
  out.push(`→ ${advice}`);
  // (a phone message of yesterday says nothing about where they are now)
  if (lastUser?.via === 'phone' && Date.now() - Date.parse(lastUser.ts) < 6 * 3600e3) out.push(`→ ON THE PHONE: their last message (${lastUser.id}, ${ago(Date.now() - Date.parse(lastUser.ts))}) came from a phone. ${PHONE_HOW}`);
  if (meta.skills?.length && lastUser && nothingWaits(J)) out.push(nothingLine(lastUser, stayingIn(J)));
  if (meta.goal) out.push(`Goal (learner's words): ${meta.goal}`);
  // the rest of what they wrote when they made the topic; a long answer is cut (every start reads this), the START message has it whole
  const theirs = t => { t = String(t).replace(/\s+/g, ' ').trim(); return t.length > 500 ? t.slice(0, 499) + `… (whole: ${S.shown(path.join(dir, 'topic.json'))})` : t; };
  if (meta.why) out.push(`What for, how deep (learner's words): ${theirs(meta.why)}`);
  if (meta.know) out.push(`What they said they knew when they began${meta.created ? ` (${meta.created})` : ''}: ${theirs(meta.know)}`);
  if (S.learnerBrief()) out.push(S.learnerBrief());
  const notes = S.readNotes(slug);
  sec(...putRightSection(notes, meta));

  const prof = S.readText(path.join(S.LEARNER, 'profile.md'), '');
  const know = S.readText(path.join(S.LEARNER, 'knowledge.md'), '');
  const meaty = t => t.split('\n').some(l => /^\s*[-*]|^\w/.test(l) && !/^(Who|What|Keep|Shared)/.test(l));
  // drop the title and intro paragraph, demote headings so they nest under this section
  const body = t => t.replace(/^# [^\n]*\n[\s\S]*?(?=^## )/m, '').replace(/^## /gm, '### ').replace(/^### [^\n]*\n\s*(?=### |$(?![\s\S]))/gm, '');
  const lp = f => S.shown(path.join(S.LEARNER, f));
  // printed whole at every start of every topic, and agents append by default: past ~16 KB the
  // points that matter drown (both had grown to 66 KB together by 2026-12-05)
  const LP_MAX = 16000, longNote = t => t.length > LP_MAX ? `\n\n⚠ Long: ${Math.round(t.length / 1000)} KB, read at every tutor start of every topic. When you next update it, merge into the existing points and drop what's superseded (git keeps the history), under ~15 KB.` : '';
  sec(`Learner profile (${lp('profile.md')}, all topics)`, meaty(prof) ? body(prof) + longNote(prof) : '(empty: add what you learn about how they like to be taught)');
  if (meaty(know)) sec(`Knowledge across topics (${lp('knowledge.md')})`, body(know) + longNote(know));

  const prog = S.readText(path.join(dir, 'progress.md'), '');
  const stale = require('../check').staleNoteRefs(slug);
  const rhText = resumeHere(prog), rhLong = resumeHereLong(rhText);
  // Older than the lesson: the tutor before was replaced without writing its hand-over notes (the
  // learner's "Fresh tutor" doesn't ask it to: one more turn on a cold context, #208; a restart, a
  // crash). What it knew is in the messages since, so they are shown below (up to RH_BEHIND),
  // instead of the usual few.
  let rhBehind = 0, rhAt = 0;
  try { rhAt = fs.statSync(path.join(dir, 'progress.md')).mtimeMs; } catch {}
  if (rhAt) rhBehind = J.filter(e => ['message', 'answer', 'ask', 'action', 'start', 'meta', 'grade'].includes(e.kind) && !e.imported && (!appTalk.has(e.id) || S.noteOnly(e)) && Date.parse(e.ts) > rhAt).length;
  // (and what in it is wrong, and a log nobody wrote in: app/check.js handoverBehind, #298)
  let stood = null; try { stood = require('../check').handoverBehind(slug, { J }); } catch {}
  const behindNote = (rhBehind ? `\n\n⚠ Last written ${new Date(rhAt).toISOString().slice(0, 16).replace('T', ' ')} UTC (${ago(Date.now() - rhAt)}); ${rhBehind} lesson entr${rhBehind > 1 ? 'ies' : 'y'} came after it, the last ${Math.min(Math.max(rhBehind, 6), RH_BEHIND)} under "Last … journal entries" below (\`bin/learn recent ${Math.min(rhBehind + 10, 60)}\` for more). Read them as part of this, and bring it up to date once you have replied to what is waiting.` : '') +
    (stood ? `\n\n⚠ Behind the lesson: ${stood}` : '');
  sec('Resume here (progress.md)', rhText + behindNote + (rhLong ? `\n\n⚠ ${rhLong}` : '') + (stale.length ? `\n\n⚠ Possibly stale: it mentions note${stale.length > 1 ? 's' : ''} already closed (notes.json is current; rewrite "Resume here"):\n` +
    stale.map(r => `  ${r.id} closed ${r.closed || '?'}${r.outcome ? ': ' + r.outcome.slice(0, 120) : ''}  (line ${r.line})`).join('\n') : ''));

  const tree = [];
  // the grades per skill (app/check.js skillEvidence): for the level nudge in the tree, and for
  // what has been shown already, below (#228: levels lagged the evidence, and nothing here said
  // which ideas had been asked and passed, so reviews re-asked them)
  const EV = require('../check').skillEvidence(J), byId = new Map(J.map(e => [e.id, e]));
  const behind = [];
  for (const fd of meta.foundations || []) {
    const open = notes.items.filter(n => n.status === 'open' && n.skill === fd.id).length;
    tree.push(`  @${fd.id}  ${fd.name}  ${fd.level ?? '?'}${fd.topic ? `  (topic ${fd.topic})` : ''}  [foundation]${open ? `  (${open} note${open > 1 ? 's' : ''})` : ''}`);
  }
  S.walkSkills(meta.skills, (s, parent) => {
    const kids = s.children?.length;
    const lv = kids ? (s.children.reduce((a, c) => a + (c.level || 0), 0) / s.children.length).toFixed(1) : String(s.level ?? 0);
    const open = notes.items.filter(n => n.status === 'open' && n.skill === String(s.id)).length;
    // (not while a misconception on it is open: the right answers may sit beside the wrong model)
    const up = !kids && !notes.items.some(n => n.status === 'open' && n.kind === 'misconception' && String(n.skill) === String(s.id)) && require('../check').levelBehind(EV.get(String(s.id)), s.level);
    if (up) behind.push(s.id);
    tree.push(`${parent ? '    ' : '  '}${s.id}  ${s.name}  ${lv}${s.needs?.length ? `  needs ${s.needs.join(',')}` : ''}${open ? `  (${open} note${open > 1 ? 's' : ''})` : ''}${up ? `  ⇡${up.to}: ${up.right} right on ${up.days} day${up.days > 1 ? 's' : ''}${up.written < up.right ? `, ${up.written} written` : ''}` : ''}${meta.focus === s.id ? '   ◀ FOCUS' : ''}`);
  });
  if (behind.length) tree.push(`  ⇡n: the grades support level n (written answers plus a right one on a later day is a 3; docs/method.md "Once shown, it's known"). A level that lags makes a skill look unchecked, and it gets asked again: raise it (\`bin/learn level ${slug} ${behind[0]} <n> "why"\`), or set the same level with the reason it stays, which quiets this until the next right answer.`);
  const round = S.roundState(meta), drift = S.focusDriftLine(meta, J);
  sec(`Skill tree (target ${meta.target}${round ? `; ${S.roundLine(round)}` : ''}; focus ${meta.focus || '-'}; levels via \`bin/learn level\`)`, tree.join('\n') + (round ? '\n' + roundSummary(meta) : '') + (drift ? '\nnote: ' + drift : ''));
  // Recaps by chapter, from the :::recap blocks in the journal (web/js/recaps.js; the Notebook's
  // Recaps tab lists them): the learner asked for the whole picture of a system each time a piece
  // completes it (#210), and nothing else tells a tutor when the last one was. One line a chapter.
  try { sec('Recaps by chapter: the learner\'s complete pictures (`:::recap <Title>`, docs/formats.md). When a step completes a piece of a system, give the whole system so far in one, what isn\'t covered yet named as such',
    recapLines(slug, meta, J, appTalk)); } catch (e) { sec('Recaps by chapter', `(could not be listed: ${e.message})`); }

  const tracks = S.tracksState(J);
  if (tracks.open) sec('Two threads are open (experiment against latency: docs/method.md "Two threads")',
    `a: ${tracks.titles.a || '(main)'}\nb: ${tracks.titles.b || '?'}\nEvery lesson post needs --track a|b (the thread of the message you answer; \`wait\` prints track=…). Close with \`bin/learn track close\`.${stayingIn(J) ? `\nSTAYING IN THREAD ${stayingIn(J).toUpperCase()}, as of their last message: ${STAY_HOW(stayingIn(J))}` : ''}`);
  else {
    // Two threads are the default (the learner asked, 2026-11-25); only their own "One thread" turns them off.
    const lastSwitch = J.filter(e => e.role === 'user' && /^two threads: (on|off)/.test(e.text || '')).pop();
    // (a child: one thread unless they asked for two, docs/young-learner.md)
    if (S.audience() === 'child' ? lastSwitch && /^two threads: on/.test(lastSwitch.text) : !lastSwitch || /^two threads: on/.test(lastSwitch.text))
      sec('Two threads: on by default, not open yet', 'Open them with your first reply (`bin/learn track open "a" "b"`, docs/method.md "Two threads"), unless the topic has too little material for a second thread yet.');
  }
  for (const t of tracks.open ? ['a', 'b'] : [null]) {
    const pend = S.pendingQuestion(J, t), label = t ? ` (thread ${t})` : '';
    if (!pend) { sec(`Pending question${label}`, 'none'); continue; }
    const q = S.questionText(pend.text) || pend.text.slice(-500);
    const answered = J.filter(e => e.role === 'user' && e.ts > pend.ts && !e.imported && !appTalk.has(e.id) && (!t || S.trackOf(e) === t));
    sec(`Pending question${label} ${pend.id}${pend.skills?.length ? ` (skill ${pend.skills.join(',')})` : ''}`, q.trim() +
      (pend.expect ? `\nGood answer needs: ${pend.expect}` : pend.answerKey ? '' : '\n(no rubric stored: post questions with --expect "…")') +
      (pend.answerKey || pend.formKey ? `\n${keyLine(pend)}` : '') +
      (answered.length ? `\nLearner messages since: ${answered.slice(-12).map(e => `${e.id} [${e.kind}]`).join(', ')}${answered.length > 12 ? ` (and ${answered.length - 12} earlier)` : ''}` : '') +
      `\n(${standing(J, pend)})`);
  }

  if (tracks.open) {
    // the learner sees one queued question at a time (journal.js queueState): which one, and which the app still holds
    const qs = S.queueState(J), Q = [...qs.open.map(q => [q, true]), ...qs.held.map(q => [q, false])];
    sec(`Review queue: ${qs.open.length} on the learner's screen, ${qs.held.length} held (prepared ahead with \`post --queue\`; the app shows them one at a time, in the order posted, the next the moment the one before is answered; docs/method.md "Two threads")`,
      (Q.map(([q, seen]) => `  ${q.id} ${seen ? 'SHOWN NOW' : 'held     '} (thread ${S.trackOf(q)}${q.skills?.length ? ', skill ' + q.skills.join(',') : ''}) ${firstLine(S.questionText(q.text) || q.text, 100)}\n      (${seen ? standing(J, q) : heldFor(q)})`).join('\n') || '  (empty)') +
      (() => {
        // only when reviews are due: b is a second lesson line by default, and a same-day review
        // reads as a test of the last hour (docs/method.md "What makes a good second thread", #179)
        const day = S.localDate(), due = notes.items.filter(n => n.status === 'open' && n.kind === 'review' && n.due && n.due <= day).length;
        return Q.length < 2 && due ? `\n${due} review note${due > 1 ? 's are' : ' is'} due (below): they can wait in b's queue, one at a time, where its lesson pauses, so the next is there the moment the learner answers.` : '';
      })());
    const H = qs.holding.filter(e => e.kind === 'message');
    if (H.length) sec(`Held replies: ${H.length} (posted while the learner had a question open; the app shows them right after their next send, docs/protocol.md "Posting")`,
      H.map(m => `  ${m.id} (thread ${S.trackOf(m)}${m.question ? ', with a question' : ''}) ${firstLine(m.text, 100)}\n      (${heldReply(m)})`).join('\n'));
  }
  const today = S.localDate();
  const open = notes.items.filter(n => n.status === 'open');
  const fids = new Set((meta.foundations || []).map(x => x.id));
  const fmt = n => `  ${n.id}${n.skill ? ` [${fids.has(n.skill) ? '@' : ''}${n.skill}]` : ''} ${n.text}${n.due ? ` (due ${n.due}${n.due <= today ? ', DUE' : ''})` : ''}${n.ref ? ` (msg:${n.ref})` : ''}`;
  const byKind = k => open.filter(n => n.kind === k && !S.isPutRight(n)).sort((a, b) => (a.due || '9') < (b.due || '9') ? -1 : 1).map(fmt).join('\n');
  sec('Notes: spaced review (re-test; close with `bin/learn note done <id> "outcome"`)', byKind('review'));
  // Skills going stale: checked on one day only and not since. Review questions are drawn from review
  // notes, and those exist only where something went wrong; a skill that passed its first check never
  // comes back until a later chapter trips on it (seen: a chapter taught once and untouched for three
  // days while twelve reviews went elsewhere). The journal has what is needed: grades per skill, dated.
  // Not a skill whose one day had several checks, all right, nor one at level 3 or more: shown is
  // known, and bringing those back re-asked what the learner had answered (#228: the space station's
  // weightlessness came back a fourth time after three right answers). Each listed skill carries
  // what was asked, so the question that brings it back is a new one.
  const C = require('../check'), staleIds = new Set();
  {
    const noted = new Set(open.filter(n => n.kind === 'review' && n.skill).map(n => String(n.skill)));
    const ago = d => Math.round((Date.parse(today) - Date.parse(d)) / 86400e3);
    const stale = [];
    S.walkSkills(meta.skills, sk => {
      const ev = EV.get(String(sk.id)), days = new Set((ev?.grades || []).map(g => g.day));
      if (days.size !== 1 || sk.children?.length || noted.has(String(sk.id)) || (sk.level || 0) >= 3) return;
      if (ev.grades.length >= 2 && ev.grades.every(g => g.verdict === 'correct')) return;
      const [d] = days;
      if (ago(d) >= 2) stale.push({ sk, d, n: ev.grades.length, ev });
    });
    stale.sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0));
    for (const x of stale.slice(0, 8)) staleIds.add(String(x.sk.id));
    sec('Going stale: checked on one day only, never since (oldest first; no review note asks for them, so nothing else brings them back. Worth a question from a new angle when one fits: "asked" is what they already had)',
      stale.slice(0, 8).map(x => `  ${x.sk.id} ${x.sk.name}: ${x.n} check${x.n > 1 ? 's' : ''} on ${x.d} (${ago(x.d)} days ago), level ${x.sk.level ?? 0}` +
        (x.n ? `\n      asked: ${C.shownLine(x.ev, J, { byId, all: true, max: 4 })}` : '')).join('\n') + (stale.length > 8 ? `\n  … and ${stale.length - 8} more` : ''));
  }
  // What the focus and the skills with a review note have shown already, from the right answers:
  // the map docs/method.md "Once shown, it's known" asks for, kept by the journal instead of by hand
  {
    const want = [];
    const add = id => { id = String(id); if (!want.includes(id) && !staleIds.has(id) && EV.get(id)?.right.length) want.push(id); };
    const focus = meta.focus && S.findSkill(meta, meta.focus);
    if (focus) S.walkSkills([focus], s => { if (!s.children?.length) add(s.id); });
    for (const n of open.filter(n => n.kind === 'review' && n.skill).sort((a, b) => ((a.due || '9') < (b.due || '9') ? -1 : 1))) add(n.skill);
    const name = id => { const s = S.findSkill(meta, id); return s ? s.name : ''; };
    sec(`Shown already: what the right answers showed, by skill, newest last (the focus and the skills with a review note; any other: \`bin/learn shown ${slug} <skill>\`). Once shown, it's known (docs/method.md): an idea here comes back only as a step inside something new, reviews included`,
      want.slice(0, 6).map(id => `  ${id} ${name(id)}: ${C.shownLine(EV.get(id), J, { byId })}`).join('\n') + (want.length > 6 ? `\n  (+${want.length - 6} more skills: ${want.slice(6).join(', ')})` : ''));
  }
  sec('Notes: open misconceptions', byKind('misconception'));
  sec('Notes: suspected holes (probe when relevant, not urgent)', byKind('hole'));
  sec('Notes: parked (what you put off; the learner\'s own questions are below)', byKind('parked'));
  // The learner's questions: one line each, nearest first, capped (resume must stay cheap to read);
  // the ones whose blocks are all in place come first, in full: they are owed an answer now.
  {
    const qs = S.ASKED.questions(meta, notes).filter(q => q.state !== 'answered'), CAP = 8;
    const ready = qs.filter(q => q.state === 'ready'), rest = qs.filter(q => q.state !== 'ready');
    const line = q => `  ${q.note.id} [${q.total ? `${q.met}/${q.total}: ${blockList(meta, q)}` : 'needs not named'}] ${quote(q.note.text)}${q.hasShort ? ` (short answer given${q.note.answers ? ': msg:' + q.note.answers.at(-1) : ''})` : ''}${q.note.ref ? ` (msg:${q.note.ref})` : ''}${q.note.own ? ' (added on the Questions page)' : ''}`;
    // added by the learner on the Questions page since a tutor last looked: said apart, once
    const fresh = untoldOwn(slug);
    if (fresh.length) {
      sec(`New: ${fresh.length > 1 ? `${fresh.length} questions` : 'a question'} the learner added on the Questions page (low priority: not asked in the conversation, so no need to answer now)`,
        fresh.map(n => `  ${n.id} "${quote(n.text, 300)}"`).join('\n') + '\n' + OWN_HOW);
      if (process.env.LEARN_SESSION && sess?.id === process.env.LEARN_SESSION) markTold(slug, fresh);
    }
    if (qs.length) sec(`The learner's questions: ${qs.length} open, ${ready.length} ready (they see them on the Questions page with how far away each answer is, computed from the levels; note one with \`bin/learn note question --needs <skills> --ref <msg> "…"\`, change it with \`note update\`; all of them: \`bin/learn note questions\`)`,
      [ready.length ? `Building blocks in place (every needed skill at level ${S.ASKED.READY_LEVEL} or more):\n` + ready.slice(0, CAP).map(q => '  ' + readyLine(meta, q)).join('\n') + (ready.length > CAP ? `\n  … and ${ready.length - CAP} more ready` : '') : '',
        rest.length ? 'Waiting for their blocks, nearest first (x/y = blocks in place):\n' + rest.slice(0, CAP).map(line).join('\n') + (rest.length > CAP ? `\n  … and ${rest.length - CAP} more` : '') : ''].filter(Boolean).join('\n'));
  }

  const G = S.readGlossary(slug), gl = G.map(g => g.term);
  const lang = S.nativeLanguage(slug), nat = G.filter(g => g.native).length;
  const ctx = G.filter(g => g.role === 'context').length;
  sec(`Glossary terms (${gl.length}${ctx ? `, ${ctx} of them context` : ''}; add with \`bin/learn term add\`, see one with \`term show\`)`, (gl.join(', ') || '(none yet)')
    + (!gl.length ? '' : ctx ? `\nCore or context: \`term add --context\` for a word named so the learner can follow, not to learn; \`term set "name" --context|--core\` to change one.`
      : `\nCore or context: a word you name so the learner can follow but don't expect them to learn (a molecule in a chain, a structure in passing) is added with \`--context\` (or \`term set "name" --context\`; \`--core\` back). Learners want "mentioned" told apart from "expected to become part of my knowledge": context terms are marked, filtered and shown without a level. None here is marked yet: worth a look down the list.`)
    + (lang || nat ? `\nNames in the learner's language${lang ? ` (${lang})` : ''}: ${nat} of ${gl.length} terms have one. Where a term has an everyday name there, give it with \`term add … --native "name"\` (or a \`native:\` line in glossary.md), not in the definition: the UI shows it in its own style and finds the term when the learner types it.` : '')
    + (gl.length ? `\nNames taken apart: ${G.filter(g => g.roots).length} have \`roots:\`, ${G.filter(g => g.hook).length} a memory \`hook:\`, ${G.filter(g => g.local).length} a \`local:\` naming or use. When you teach a name whose parts mean something: \`term set "name" --roots "angio = vessel; tensin = tension"\` (docs/method.md).` : '')
    + unexplainedLine(slug, J, G) + boxWordsLine(slug, J) + unplacedLine(slug, J, G));
  // The learner's stars (the Glossary's star, #259: "some of these I keep forgetting"): the words they
  // asked to come back to, newest first, capped so the line stays one line however many there are
  {
    const st = S.starredTerms(slug, G), CAP = 10;
    if (st.length) sec(`Starred terms: ${st.length}, starred by the learner in the Glossary (words they keep forgetting; newest first)`,
      st.slice(0, CAP).map(x => x.entry.term).join(', ') + (st.length > CAP ? ` (+${st.length - CAP} more: topics/${slug}/starred.json)` : '') +
      `\nWhen a review or a step fits, lean on these: ask one from a new angle, or use it where a lesson needs it. Recall is what they want, not the definition again.`);
  }
  // term pages: the learner's encyclopedia, written during the lesson (docs/protocol.md "Term pages")
  if (G.length) {
    const TP = S.readTermPages(slug), has = g => !!S.pageForTerm(g, TP);
    const near = new Set(); if (meta.focus) { const fs0 = S.findSkill(meta, meta.focus); if (fs0) S.walkSkills([fs0], x => near.add(String(x.id))); }
    const todo = G.filter(g => !has(g) && g.skills.some(x => near.has(String(x)))).map(g => g.term);
    // The focus's terms are not all the lessons use: a term tagged with another skill, or with
    // none, used in every message of a session had no page while this said "every focus term has
    // one" (2026-12-04). So also what the last lessons used, whatever its tag.
    const RECENT = 30, mi = S.metaIds(J), M = require('../../web/js/terms.js').termMatcher(G);
    const recent = J.filter(e => e.role === 'tutor' && e.kind === 'message' && e.text && !mi.has(e.id) && !e.meta).slice(-RECENT), used = new Map();
    for (const e of recent) for (const g of new Set(M.find(R.readingView(e.text)).map(h => h.entry))) if (!has(g) && !todo.includes(g.term)) used.set(g.term, (used.get(g.term) || 0) + 1);
    const usedL = [...used].sort((a, b) => b[1] - a[1]);
    // words those lessons lean on with no term at all (app/check.js recurringWords), and the skills whose pages are behind them
    let words = [], behind = [];
    try { words = require('../check').recurringWords(slug, { J }); } catch {}
    try { behind = require('../wikireview').debt(slug, [...new Set(recent.flatMap(e => e.skills || []))], { J }).filter(d => d.n >= 8); } catch {}
    sec(`Term pages (${G.filter(has).length} of ${G.length} terms have one; \`bin/learn term pages\` for the most-mentioned without)`, [
      todo.length ? `Focus ${meta.focus} terms without a page: ${todo.join(', ')}. Write each when you next teach it (after replying).` : `Every focus ${meta.focus || ''} term has a page.`.replace('  ', ' '),
      usedL.length ? `Used in the last ${recent.length} lessons and without a page (lessons): ${usedL.slice(0, 12).map(([t, n]) => `${t} (${n})`).join(', ')}${usedL.length > 12 ? ` (+${usedL.length - 12})` : ''}.` : null,
      words.length ? `Words the last ${Math.min(recent.length, 30)} lessons keep using that are no glossary term (new to this topic, not everyday English): ${words.slice(0, 10).map(w => `${w.word} (${w.n})`).join(', ')}. If the learner needs one, \`bin/learn term add\`.` : null,
      ...behind.map(d => `Wiki behind: ${d.n} lessons on ${d.id} (${d.name}) since ${d.newest ? `its pages were last written (${d.newest.file}, ${d.newest.mtime.slice(0, 16).replace('T', ' ')} UTC)` : 'the start; no page is about it yet'}${d.terms.length ? `; terms used with no page: ${d.terms.slice(0, 8).join(', ')}` : ''}.`),
    ].filter(Boolean).join('\n'));
  }
  // chapter pages are the tutor's to write (docs/protocol.md): what exists, which taught skills have none, and the main page's lead
  {
    const W = require('../wikireview'), LEAD = W.LEAD;
    const all = S.readPages(slug), pages = all.filter(p => p.name !== LEAD), lead = all.find(p => p.name === LEAD);
    const linked = new Set(pages.flatMap(p => [...p.text.matchAll(/\]\(skill:([^)\s]+)\)/g)].map(m => m[1])));
    const owed = []; S.walkSkills(meta.skills, s => { if (!s.children?.length && (s.level || 0) >= 2 && !linked.has(String(s.id))) owed.push(`${s.id} ${s.name}`); });
    const lines = [...pages.map(p => `${p.name}: ${p.title}`),
      owed.length ? `Skills at level 2+ that no chapter page links: ${owed.join('; ')}. Start or extend a chapter page when you next teach there.` : null,
      lead ? `Main page lead: pages/${LEAD}.md (written ${lead.mtime.slice(0, 10)}; keep it true as the topic grows)`
        : pages.length >= 2 ? `Main page lead: none yet. pages/${LEAD}.md is the opening prose of the wiki's front page (docs/formats.md); a short one is worth writing now that there are chapters.` : null,
      // the cheat sheet goes stale unless someone's step keeps it (the learner, 2026-12-04): its state, every resume
      (() => { try { return W.cheatsheetLine(W.cheatsheetState(slug)); } catch (e) { return `Cheat sheet: (could not be checked: ${e.message})`; } })()].filter(Boolean);
    if (lines.length) sec('Wiki pages (wiki:page/<name>; you write and extend them: docs/protocol.md)', lines.join('\n'));
  }
  sec('Visual language: draw these things in these colours, always (ctx.color(key), {{text|key}}, ctx.legend([keys]); add with `bin/learn legend set`)',
    legendLines(meta) || '(no legend yet: when a drawing introduces something that will recur, give it a colour with `bin/learn legend set <key> <#hex> "label"`)');
  // drawings and animations made ahead (app/visuals.js): the ones for where the lesson is, with the line that embeds each
  try { sec('Prepared visuals: checked drawings and animations, one line to embed (on its own line; works in term and wiki pages too)', require('../visuals').resumeSection(slug, meta)); } catch (e) { sec('Prepared visuals', `(could not be listed: ${e.message})`); }
  const fb = S.openFeedback().length;
  if (fb) out.push(`\n(${fb} open feedback item(s) in data/feedback.md for the builder: not your job mid-lesson)`);
  try { const l = require('../jobs').tutorLine({ session: process.env.LEARN_SESSION }); if (l) out.push(`(${l})`); } catch {}
  // the agents' decisions for the learner wait on a page of their own in the app (the away
  // button's count), not in the lesson; one line, so a remark about that count can be placed
  const dq = S.openQuestions().length + S.openNeeds().length;
  if (dq) out.push(`(${dq} decision(s) or fix(es) wait for the learner on the app's "Waiting on you" page, behind the away button: theirs to answer there, not yours to ask)`);

  // the lesson only: app talk (META messages, replies posted with --meta, tagged entries) is left out
  const n = Number(f.messages) || Math.min(Math.max(rhBehind, 6), RH_BEHIND);   // (rhBehind: "Resume here" is older than these, above)
  const shown = e => (['message', 'answer', 'ask', 'action', 'start', 'meta'].includes(e.kind) || e.kind === 'grade');
  // (a message that was only an instruction to the tutor is no lesson entry, but a tutor taking
  // over must not miss what the learner asked for two messages ago: it is shown, marked)
  const lesson = e => !appTalk.has(e.id) || S.noteOnly(e);
  const vis = J.filter(e => shown(e) && lesson(e)).slice(-n);
  // The learner's own words, whole. What they type is a small share of what a tutor reads here,
  // and how they put an answer says a lot about what they understand (their point, 2026-12-02):
  // the notes above are what earlier tutors concluded, this is what those conclusions came from.
  // The newest ones stand in the entries below, in their place in the conversation: not twice.
  {
    const OWN = 20, CAP = 8000, below = new Set(vis.map(e => e.id)), byId = new Map(J.map(e => [e.id, e]));
    const grades = new Map(S.finalGrades(J).map(g => [g.target, g]));
    const own = J.filter(e => e.role === 'user' && ['answer', 'ask'].includes(e.kind) && lesson(e) && !e.imported).slice(-OWN);
    const words = (e, said) => {
      // what it was said to: the question it answers; for an ask, the message it quotes, else the tutor's last one in its thread
      const to = byId.get(e.replyTo) || byId.get(e.quote) || J.slice(0, J.indexOf(e)).reverse().find(x => x.role === 'tutor' && x.kind === 'message' && !appTalk.has(x.id) && S.trackOf(x) === S.trackOf(e));
      const g = grades.get(e.id);
      const head = `${e.id} [${S.noteOnly(e) ? 'instruction' : e.kind}]${tracks.open || e.track ? ` (thread ${S.trackOf(e)})` : ''}${g ? ` graded ${g.verdict}${g.skill ? ` (${g.skill})` : ''}${g.regraded ? `, changed from ${g.regraded.from}` : ''}` : ''}${to ? `\n  ${e.replyTo ? 'to' : e.quote ? 'on' : 'after'} ${to.id}: ${said.has(to.id) ? '(the same)' : R.gist(to.text, 140)}` : ''}`;
      if (to) said.add(to.id);
      // one very long message (a pasted document) must not push every other one out of the section
      const LONG = 1500, t = e.text.length > LONG ? `${e.text.slice(0, 1000)}\n… ${e.text.length - 1400} chars left out here: bin/learn show ${e.id} …\n${e.text.slice(-400)}` : e.text;
      return S.noteOnly(e) ? head + toTutorLine(e) : `${head}\n${t.replace(/^/gm, '  > ')}${toTutorLine(e)}${filesLine(e, slug)}`;
    };
    let rest = own.filter(e => !below.has(e.id));
    const all = rest.length, size = rest.map(e => words(e, new Set()).length + 1);
    while (rest.length > 1 && size.reduce((a, n) => a + n, 0) > CAP) { rest.shift(); size.shift(); }
    // written out after the cut, so "(the same)" never points at an entry that was left out
    const said = new Set(); rest = rest.map(e => words(e, said));
    if (rest.length) sec(`The learner's own words: their last ${own.length} answers and questions, whole unless longer than 1500 characters (${own.length - all ? `the newest ${own.length - all} are in the entries below; ` : ''}${all - rest.length ? `${all - rest.length} older left out for size; ` : ''}each under one line of what it replied to: \`bin/learn show <id>\` for that message)`, rest.join('\n'));
  }
  const skipped = vis.length ? J.filter(e => shown(e) && !lesson(e) && e.ts >= vis[0].ts).length : 0;
  sec(`Last ${vis.length} journal entries (the tutor's in the reading view, shortened by block: \`bin/learn show <id>\` has the whole message; more: \`bin/learn recent 20\`)`, vis.map(e => {
    if (e.kind === 'grade') return `${e.id} [${e.regrades ? 'grade changed' : 'grade'}] ${e.verdict} on ${e.target} (${e.skill || '-'}) ${e.note || ''}`;
    const text = e.role === 'tutor' ? R.shorten(R.readingView(e.text, { hint: `show ${e.id} --raw` }), 1200) : e.text;
    const head = `${e.id} [${e.role === 'tutor' ? 'tutor' : S.noteOnly(e) ? 'instruction' : e.kind}]${tracks.open || e.track ? ` (thread ${S.trackOf(e)})` : ''}`;
    return S.noteOnly(e) ? head + toTutorLine(e) : `${head}\n${text.replace(/^/gm, '  ')}${toTutorLine(e)}${filesLine(e, slug)}`;
  }).join('\n') + (skipped ? `\n(+ ${skipped} app-talk entr${skipped > 1 ? 'ies' : 'y'} since ${vis[0].id}, not shown: \`bin/learn recent\` has them)` : ''));
  const q = S.inboxIds().filter(id => !T.isPhoneOpen({ id })).length;   // a phone-open notice is not a message
  if (q) out.push(`\n(${q} learner message(s) queued: \`bin/learn wait\` returns them right away)`);
  console.log(out.join('\n'));
};

// Nothing for the learner in any thread: `resume` says it at the top. `post` says it to the tutor who
// is teaching (above), but a tutor whose last reply asked nothing can be replaced right after it: the
// fresh one is told to post nothing, and both wait for the other (2026-12-23: 3.5 hours, until the
// learner wrote that nothing seemed to be waiting for them). A topic also rests, when they have gone:
// so how long ago they wrote decides what is asked, and a goodbye is the tutor's to read.
const HERE_MS = 3600e3;
// ("Stay here" on: the thread they are in is the only one they see, whatever stands open in the other, #327)
const nothingWaits = J => { const s = stayingIn(J), ts = s ? [s] : S.tracksState(J).open ? ['a', 'b'] : [null]; return idleIn(J, ts).length === ts.length; };
function nothingLine(lastUser, stay) {
  const gap = Date.now() - Date.parse(lastUser.ts), head = `→ NOTHING IS WAITING FOR THE LEARNER${stay ? ` in thread ${stay}, where they stay ("Stay here" is on)` : ''}: no open question, nothing queued or held, no message of theirs to answer.`;
  return gap < HERE_MS
    ? `${head} They wrote ${ago(gap)} (${lastUser.id}), so they are here, looking at a lesson that has stopped. Post the next step now, with a question ("Resume here" and the last messages below say what it is), also when your first prompt says to post nothing. Unless that last message says they are stopping (good night, back later): then leave it.`
    : `${head} They last wrote ${ago(gap)}, so the topic is resting: post nothing until they write. Then don't only answer: end your reply with the next question.`;
}

// resume's recap lines (web/js/recaps.js): per chapter taught, the last recap and what came since.
// "lessons": the tutor's lesson messages tagged with the chapter's skills (tags.json included, as the UI counts them).
function recapLines(slug, meta, J, appTalk) {
  const tags = S.readJSON(path.join(S.topicDir(slug), 'tags.json'), {}) || {};
  const { chapters } = require('../../web/js/recaps.js').recapsByChapter(J, meta.skills, { skillsOf: e => [...(e.skills || []), ...(tags[e.id] || [])], skip: e => appTalk.has(e.id) });
  const list = xs => xs.length > 6 ? `${xs.slice(0, 6).join(', ')} +${xs.length - 6}` : xs.join(', ');
  return chapters.map(c => `  ${c.id} ${c.name}: ${c.last
    ? `last ${c.last.id}${c.last.title ? ` "${firstLine(c.last.title, 80)}"` : ''}${c.recaps.length > 1 ? ` (${c.recaps.length} in all)` : ''}; since: ${c.since.n ? `${c.since.n} lesson${c.since.n > 1 ? 's' : ''} on ${list(c.since.skills)}` : 'nothing'}`
    : `none yet; ${c.lessons} lesson${c.lessons > 1 ? 's' : ''} on ${list(c.since.skills)}`}`).join('\n');
}

// Glossary terms the lessons use and never explained (app/check.js termStatuses), most used first:
// one line for `resume`, so a tutor knows which words it may not lean on. The learner sees the same
// mark on the term's card ("mentioned, not explained yet").
function unexplainedLine(slug, J, G) {
  let st = [];
  try { st = require('../check').termStatuses(slug, { J, G }).filter(x => x.status === 'mentioned' && !x.everyday).sort((a, b) => b.n - a.n); } catch { return ''; }
  if (!st.length) return '';
  return `\nUsed in lessons, never explained (no lesson gave it in bold, no page; the learner's card says "mentioned, not explained yet"), most used first: ${st.slice(0, 12).map(x => `${x.term} (${x.n})`).join(', ')}${st.length > 12 ? ` (+${st.length - 12})` : ''}. Before a message leans on one, explain it there in a line, with the term in bold.`;
}
// Words the last question boxes lean on that are no term and that the learner may not have (app/check.js
// boxWords, #200): a short list for the tutor to judge against what it knows of this learner.
function boxWordsLine(slug, J) {
  let w = [];
  try { w = require('../check').boxWords(slug, { J }); } catch { return ''; }
  if (!w.length) return '';
  return `\nWords the last question boxes lean on that are no glossary term, not everyday English, never given in bold and never written by the learner, newest first: ${w.slice(0, 10).map(x => x.word).join(', ')}${w.length > 10 ? ` (+${w.length - 10})` : ''}. A box is read alone: where one may not be in this learner's vocabulary (a subject's word they never studied, an English word a reader of another language may not know), say it in a line or give it a card before leaning on it again; unsure, ask them once.`;
}
// Places the lessons keep naming that no lesson showed on a picture (app/check.js unplacedTerms,
// #205): a bold term with a gloss in words doesn't tell the learner where the thing is.
function unplacedLine(slug, J, G) {
  let w = [];
  try { w = require('../check').unplacedTerms(slug, { J, G }); } catch { return ''; }
  if (!w.length) return '';
  return `\nPlaces named in lessons but never shown on a picture (the learner may not know where they are): ${w.slice(0, 8).map(x => `${x.term} (${x.n})`).join(', ')}${w.length > 8 ? ` (+${w.length - 8})` : ''}. Before a question leans on where one is, show it: a real picture (\`bin/learn image search "…"\`) or a prepared visual.`;
}
// The tutor's own errors waiting to be put right (store.js isPutRight; #14): first in `resume`,
// apart from the learner's misconceptions. A fact-check's note waited four sessions near the bottom
// while the lessons passed the very subject; the fix in place is seconds, and nothing else brings
// it up. -> [title, body] for sec() (no body: no section)
function putRightSection(notes, meta) {
  const fix = notes.items.filter(S.isPutRight);
  if (!fix.length) return ['', ''];
  const fids = new Set((meta.foundations || []).map(x => x.id)), today = S.localDate();
  const days = d => Math.round((Date.parse(today) - Date.parse(d)) / 86400e3);
  const line = n => {
    const done = new Set(n.corrected || []), left = (n.corrects || []).filter(x => !done.has(x));
    const what = [left.length && `in place: ${left.map(x => 'msg:' + x).join(', ')}`, done.size && `done in place: ${[...done].map(x => 'msg:' + x).join(', ')}`,
      n.inLesson && 'say it in a lesson'].filter(Boolean).join(' · ');
    const age = n.created ? days(n.created) : 0;
    return `  ${n.id}${n.skill ? ` [${fids.has(n.skill) ? '@' : ''}${n.skill}]` : ''} ${what}${n.created ? ` (noted ${n.created}${age >= 1 ? `, ${age} day${age > 1 ? 's' : ''} ago` : ''})` : ''}${n.due ? ` (due ${n.due})` : ''}\n      ${n.text}`;
  };
  return [`Put right: ${fix.length} error${fix.length > 1 ? 's' : ''} of the tutor's own, found after the lesson (the learner holds the wrong version until you fix it)`,
    fix.map(line).join('\n') +
    `\nIn place is seconds, not lesson time: once your first reply is out, \`bin/learn show <id> --raw\`, change what is wrong, \`bin/learn post --corrects <id> --note "…"\` (the note says what changed, for the learner). That records it on the note, and closes the note after its last message unless it says "say it in a lesson" too. "Say it in a lesson": the learner built on it, or no one message holds it; say it where the lesson touches the subject, at the latest this session, then \`bin/learn note done <id> --by <msg>\`.`];
}

module.exports = { commands };
