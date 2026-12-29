// `post`: a lesson message, its grade, its place in a thread or the review queue; `post --corrects`, a
// message put right in place; `grade`, a grade changed.
'use strict';
const fs = require('fs');
const S = require('../store');
const R = require('../reading');
const { viaServer } = require('../client');
const { argv, flags, die, noStrayFlags, readStdin, list, defaultTopic, topicOf, keyText, answerForms,
  rel } = require('./common');
const { refuseMath, formulaNudges, postNudges, vizReminder } = require('./postchecks');

const commands = {};

function formKeyOf(raw, die) {
  let src = raw.trim();
  if (src[0] === '@') { try { src = fs.readFileSync(src.slice(1), 'utf8'); } catch (e) { die(`not posted: --key ${raw}: ${e.message}`); } }
  try { return JSON.parse(src); } catch (e) { die(`not posted: --key is not JSON: ${e.message}`); }
}
// the answer form of a message about to be saved: refuses what can't work; -> its key as stored, or null
function checkForm(text, raw, die) {
  const forms = answerForms(), form = S.FORMS.formOf(text), F = form && forms[form.type];
  const probs = S.FORMS.formProblems(text, raw, forms, !!S.CHOICE.choiceOf(text));
  const k = raw && !probs.length && F.key ? F.key(raw) : null;
  if (k?.error) probs.push(`--key: ${k.error}`);
  if (probs.length) die(`not posted: the answer form: ${probs.join('; ')}.`);
  return k?.key || null;
}
// every refusal of a post begins "not posted:", so it stands out among the output of other commands
const notPosted = msg => die(/^not posted/.test(msg) ? msg : 'not posted: ' + msg);
// `show`'s own lines in a text to post: its header ("<id> tutor message <time>"), the
// "(corrected …)" line under it, `--previous`'s "── <id>, version n of m … ──". A correction made
// from `show --raw`'s output put the header on the learner's screen (feedback #169). At the top of
// the text they are taken off, with a word on stderr (the text under them is what was meant);
// anywhere else the text is refused, since what was meant there can't be told.
const SHOW_LINE = String.raw`(?:\d{4}-\d{2}-\d{2}\.\d+ (?:tutor|user|system) [\w-]+(?: \([^)\n]*\))? \d{4}-\d{2}-\d{2}T[\d:.]+Z|\(corrected \d{4}-\d{2}-\d{2}T[^\n]*--previous\` prints the earlier one\)|── \d{4}-\d{2}-\d{2}\.\d+, version \d+ of \d+ \(as posted [^\n]*\) ──)[ \t]*`;
const SHOW_TOP = new RegExp(`^\\s*(?:${SHOW_LINE}(?:\\n|$)\\s*)+`), SHOW_ANY = new RegExp(`^${SHOW_LINE}$`, 'm');
function postedText(f) {
  let text = (f.file ? fs.readFileSync(f.file, 'utf8') : readStdin()).replace(/\s+$/, '');
  const top = text.match(SHOW_TOP);
  if (top) { text = text.slice(top[0].length); console.error(`note: took off the first line${top[0].trim().includes('\n') ? 's' : ''} of the text, which ${top[0].trim().includes('\n') ? 'are' : 'is'} \`show\`'s, not the message's: "${top[0].trim().split('\n')[0].slice(0, 80)}"`); }
  const any = text.match(SHOW_ANY);
  if (any) notPosted(`the text has a line that \`show\` prints about a message, not part of one ("${any[0].slice(0, 80)}"): the learner would see it. Take it out (\`show <id> --raw\` prints the source under such a line).`);
  return text;
}
commands.post = async () => {
  const die = notPosted;
  const f = flags(argv, { topic: 'string', skill: 'string', grade: 'string', 'grade-skill': 'string', note: 'string', file: 'string', expect: 'string', force: 'bool', meta: 'bool', track: 'string', 'grade-of': 'string', corrects: 'string', queue: 'bool', now: 'bool', key: 'string' });
  // a choice question's right options (web/js/choice.js): letters, kept on the message as answerKey
  // (JSON, or @file: the key of an answer form, web/js/forms.js)
  const formRaw = f.key != null && /^\s*[[{@]/.test(f.key) ? formKeyOf(f.key, die) : null;
  const key = f.key != null && !formRaw ? S.CHOICE.parseKey(f.key) : null;
  if (f.key != null && !key && !formRaw) die(`--key: the letters of the right options, as the app letters them (a, b, c… in order): --key b, or --key a,c for a pick-several question; got "${f.key}"`);
  if (f.corrects) return postCorrection(f, key, formRaw);
  if (f['grade-of'] && !f.grade) die('--grade-of names the message that --grade grades; pass --grade too');
  if (f.meta && (f.grade || f.skill || f['grade-skill'] || f.expect || key || formRaw)) die('--meta is a reply about the app, not the lesson: no --grade, --skill, --expect or --key');
  const text = postedText(f);
  if (f.meta && !text) die('nothing to post (markdown on stdin)');
  if (f.grade && !VERDICTS.includes(f.grade)) die(`--grade must be one of ${VERDICTS.join('|')}`);
  { const w = f.grade && !f.force && wrongInNote(f.grade, f.note); if (w) die(gradedWrongWhy(w)); }
  if (!text && !f.grade) die('nothing to post (markdown on stdin)');
  const topic = f.topic || defaultTopic();
  if (!topic) die('no topic; pass --topic');
  if (!S.listTopics().includes(topic)) die(`unknown topic ${topic}`);
  const skills = list(f.skill);
  const meta = S.loadTopicMeta(topic);
  // a skill id, or a foundation (@energy or energy), as `note --skill` takes: a review question can be about a foundation
  const fids = (meta.foundations || []).map(x => String(x.id));
  const skillId = id => { const fid = String(id).replace(/^@/, ''); if (fids.includes(fid)) return fid; if (S.findSkill(meta, id)) return String(id);
    die(`not posted: no skill or foundation ${id} in ${topic}${fids.length ? ` (foundations: ${fids.map(x => '@' + x).join(', ')})` : ''}`); };
  skills.splice(0, skills.length, ...skills.map(skillId));
  if (f['grade-skill']) f['grade-skill'] = skillId(f['grade-skill']);
  const question = !f.meta && S.hasQuestion(text);
  const formKey = f.meta ? null : checkForm(text, formRaw, m => die(m));
  // two threads: every lesson message names its thread, so the UI shows it there and the pending
  // question, the reply link and the grade are that thread's
  const tracks = S.tracksState(S.readJournal(topic));
  // --queue: a review question prepared ahead (web/js/journal.js queueState): held by the app and
  // shown to the learner when the thread has no other open question, one at a time, oldest first;
  // each answer is graded on its own
  if (f.queue) {
    if (f.meta) die('--queue is a lesson question, not app talk');
    if (!tracks.open) die('not posted: the review queue lives in the second thread, and only one thread is open (`bin/learn track open "title a" "title b"` first)');
    if (!question) die('not posted: a --queue message is one review question: it needs a :::question block');
    if (!f.expect && !key) die('not posted: a --queue question is graded later, maybe by another session: give its rubric with --expect "what a good answer needs" (or, for a choice question, its key with --key)');
    // (feedback put on top of the next queued question showed each grade one question late, under
    // an unrelated one: "some answers appear from many questions ago", #171. A reply is held by the
    // app now, so the feedback goes as its own message and appears right after the learner's next send)
    if (f.grade) die('not posted: --queue is one prepared question; post the grade with its feedback as its own message (post --track b --grade … --grade-of <answer>): the app holds it until the learner\'s next send, so it never interrupts them');
    f.track ||= 'b';
  }
  if (f.now && (f.queue || f.meta)) die(`not posted: --now is for a lesson reply that must not wait (a correction of what they are working on); ${f.queue ? 'a queued question waits its turn by design' : 'app talk is never held'}`);
  if (f.track && !['a', 'b'].includes(f.track)) die('--track is a or b');
  if (f.track === 'b' && !tracks.open) die('no second thread is open (`bin/learn track open "title a" "title b"` opens one)');
  if (tracks.open && !f.meta && !f.track) die(`not posted: two threads are open (a: ${tracks.titles.a || '?'} · b: ${tracks.titles.b || '?'}); pass --track a or --track b, the thread of the message you answer (\`wait\` prints track=…)`);
  const track = tracks.open && f.track ? f.track : null;
  const inTrack = e => !track || S.trackOf(e) === track;
  if (f.meta && S.hasQuestion(text)) die('not posted: a --meta reply can\'t carry a :::question (it would become the lesson\'s pending question). Ask in prose; the learner answers through the feedback box ("Tell the tutor now").');
  if (text) {
    const probs = require('../check').linkChecker(topic)(text, { notes: true });
    const errs = probs.filter(p => p.error);
    for (const p of probs) console.error(`${p.error ? 'error' : p.note ? 'note' : 'warning'}: ${p.note ? '' : 'link '}${p.type}:${p.id}: ${p.why}`);
    if (errs.length && !f.force) die('not posted: fix the links above (or pass --force). `bin/learn msgs --skill <id>` lists real message ids.');
    // a drawing that doesn't parse would reach the learner as an error box
    const viz = require('../check').vizProblems(text);
    for (const p of viz) console.error(`error: viz ${p.type} (line ${p.line} of the message): ${p.why}`);
    if (viz.length && !f.force) die('not posted: fix the viz block(s) above (or pass --force).');
    refuseMath(text, f);
    if (question && (text.match(/^:::question\b/gm) || []).length > 1) console.error('warning: more than one :::question block; only one is tracked as pending');
    // a question asked in prose isn't tracked: the answer box doesn't show it and the answer isn't linked to it
    const lastPara = text.replace(/```[\s\S]*?```/g, '').trim().split(/\n\s*\n/).pop() || '';
    if (!question && !f.meta && /\?\s*$/.test(lastPara) && !f.force) die('not posted: the message ends with a question outside a :::question block, so the learner won\'t see it above the answer box. Put it in :::question … ::: (with --expect), or pass --force if it is rhetorical.');
    if (f.expect && !question) console.error('warning: --expect given but the message has no :::question block');
    // a glossary card linked in the box, on the learner's screen as they answer, that says the rubric (#260)
    if (question && f.expect) { const C = require('../check'); for (const w of C.cardGivesAway(topic, { boxes: [{ text: S.questionText(text), expect: f.expect }] })) console.error('warning: ' + C.cardWarning(w, 'this message\'s question box')); }
    // a choice question: options a learner can pick, and a key that names them (web/js/choice.js)
    if (key && !question) die('not posted: --key is the key of a choice question, and the message has no :::question block');
    if (question) {
      const probs = S.CHOICE.choiceProblems(text, key), warn = probs.filter(p => /more than one option list/.test(p));
      for (const p of warn) console.error('warning: ' + p);
      const errs = probs.filter(p => !warn.includes(p));
      if (errs.length) die(`not posted: the choice question: ${errs.join('; ')}.`);
      // what the options' form gives away of the key (#221, #213): posted anyway, the tutor told
      const earlier = key ? S.readJournal(topic).filter(e => e.role === 'tutor' && e.kind === 'message' && e.answerKey?.length === 1).map(e => e.answerKey[0]) : [];
      for (const w of S.CHOICE.choiceTells(text, key, earlier)) console.error('warning: ' + w + ' (posted anyway; `post --corrects <id> --note … --key …` rewrites it while it waits)');
      const c = S.CHOICE.choiceOf(text);
      if (c?.idk) console.error(`note: option ${c.idk} reads "${c.options.find(o => o.letter === c.idk).text}": the app offers its own "I don't know" under every choice question, so the option isn't needed (a pick of it is recorded as skipped, as the app's own is)`);
    }
  }

  const entries = [];
  // a lesson message replies to the learner's last lesson message; a --meta one to their last message
  const lastUser = S.lastEntry(e => e.topic === topic && e.role === 'user' && !e.imported && (f.meta || e.kind !== 'meta') && (f.meta || inTrack(e)), [topic]);
  if (f.grade) {
    // What gets graded: by default the learner's latest answer (in this thread). The learner
    // sometimes answers from the Ask box, or in the other thread; then the latest "answer" is an
    // older one, and the grade used to land on it silently (2026-11-25). So: --grade-of <id> names
    // the graded message, whatever its kind or thread, and the default refuses an answer that
    // already has a grade when the learner has written since.
    const J = S.readJournal(topic);
    let target, questionId;
    if (f['grade-of']) {
      const id = String(f['grade-of']).replace(/^m?sg:|^#/, '');
      target = J.find(e => e.id === id);
      if (!target) die(`--grade-of: no message ${id} in ${topic}`);
      if (target.role !== 'user' || !['answer', 'ask', 'action'].includes(target.kind) || target.imported) die(`--grade-of: ${id} is not a message from the learner (it is ${target.role === 'user' ? 'a ' + target.kind : 'the tutor\'s ' + target.kind})`);
      // the question it answered: its own, when it was sent as an answer in this thread; otherwise
      // the open question of the thread being graded (--track), which this grade then closes
      const own = target.kind === 'answer' && target.replyTo && (!track || S.trackOf(target) === track);
      // sent with no question linked while a review question was on the learner's screen in its
      // thread and nothing else was open there: that one (journal.js onScreenWhenSent, #166)
      const shown = !own && (!track || S.trackOf(target) === track) ? S.onScreenWhenSent(J, target) : null;
      const pend = shown ? null : S.pendingQuestion(J, track);
      questionId = own ? target.replyTo : shown ? shown.id : pend ? pend.id : null;
      if (shown) console.error(`note: ${id} was sent with no question linked; this grade closes review question ${shown.id}, the one on the learner's screen in thread ${S.trackOf(target)} when it was sent (the next held one is shown now)`);
      if (!own && !shown && !pend) console.error(`note: no open question${track ? ` in thread ${track}` : ''} for this grade to close; it is stored on ${id} only`);
    } else {
      target = S.lastEntry(e => e.topic === topic && e.role === 'user' && e.kind === 'answer' && inTrack(e), [topic]);
      if (!target) die('no answer to grade' + (track ? ` in thread ${track}` : '') + ' (an answer sent from the Ask box or in the other thread: name it with --grade-of <its id>)');
      // (read raw, a remark reopened with `question reopen` is still an answer there: graded, it closed the question again, #233)
      if (J.find(e => e.id === target.id)?.remark) die(`not posted: no answer to grade${track ? ` in thread ${track}` : ''}: the latest, ${target.id}, is a remark (\`question reopen\`), and its question waits for a real answer. To grade another message: --grade-of <id>`);
      const prior = J.filter(e => e.kind === 'grade' && e.target === target.id).pop();
      // graded already, and the learner has written since: the grade is most likely meant for one
      // of those messages. (Graded already and nothing since: the tutor is correcting its verdict.)
      const later = prior ? J.filter(e => e.role === 'user' && !e.imported && !e.meta && ['answer', 'ask'].includes(e.kind) && e.ts > target.ts).map(e => `${e.id} [${e.kind}${tracks.open ? ', thread ' + S.trackOf(e) : ''}]`) : [];
      if (later.length) die(`not posted: the latest answer${track ? ` in thread ${track}` : ''} (${target.id}) already has a grade (${prior.verdict}), and the learner has written since: ${later.slice(-4).join(', ')}. ` +
        `If one of those is the answer (sent from the Ask box, or in the other thread), name it: --grade-of <id>. To change the grade of ${target.id}: bin/learn grade ${target.id} <verdict> --note "why".`);
      questionId = target.replyTo || null;
    }
    // graded already: this one changes that grade (journal.js finalGrades), it is no second check
    const before = J.filter(e => e.kind === 'grade' && e.target === target.id).pop();
    if (before?.by === 'key') console.error(`note: ${target.id} was a pick the app graded from your --key (${before.verdict}); this grade replaces that one. To leave it, post without --grade.`);
    entries.push({ role: 'tutor', kind: 'grade', target: target.id, questionId,
      verdict: f.grade, skill: f['grade-skill'] || skills[0] || null, note: f.note || '', ...(track ? { track } : {}), ...(before ? { regrades: before.id } : {}) });
  }
  if (text) entries.push({ role: 'tutor', kind: 'message', text, skills, question,
    replyTo: lastUser ? lastUser.id : null, ...(f.expect && question ? { expect: f.expect } : {}), ...(key && question ? { answerKey: key } : {}), ...(formKey ? { formKey } : {}), ...(f.meta ? { meta: true } : {}), ...(track ? { track } : {}), ...(f.queue ? { queue: true } : {}) });
  // Two threads: the app holds a reply while the learner has a question open on screen and shows
  // it at their next send (web/js/journal.js queueState, "Held replies": the learner, #170). Marked
  // here, decided by the replay. A grade and its message share their moment (appendJournal): they go together.
  if (track && !f.meta && !f.now) for (const e of entries) e.hold = true;

  // what a good answer needs, in what the learner reads, gives the answer away (store.js rubricIn;
  // no --force: there is no case for it). A grade's own question is answered: its feedback may restate it.
  { const g = entries.find(e => e.kind === 'grade'), why = S.rubricIn(S.readJournal(topic), [text, g?.note].filter(Boolean).join('\n\n'), { extra: [f.expect], except: g?.questionId ? [g.questionId] : [] }); if (why) die(why); }

  // which agent and model wrote it (the tutor session's; app/agent.js author): with several models tutoring, part of the record
  { let by = null; try { by = require('../agent').author(); } catch {} if (by) for (const e of entries) Object.assign(e, by); }
  // (read before the message is in it: which visuals the learner has been shown is asked below)
  const shownBefore = text && /visual/.test(text) ? S.readJournal(topic) : null;
  const saved = await viaServer('POST', '/api/append', { topic, entries }, () => S.appendJournal(topic, entries));
  for (const e of saved) console.log(`posted ${e.meta ? 'meta ' : ''}${e.kind} ${e.id}${e.track ? ` [thread ${e.track}]` : ''}${e.kind === 'grade' ? ` (${e.verdict} → ${e.target})` : ''}${e.question ? ` [question${e.expect ? ' + rubric' : e.answerKey ? '' : ', no --expect rubric'}${e.answerKey ? ` + key ${e.answerKey.join(',')}` : ''}${e.formKey ? ' + key' : ''}]` : ''}`);
  { const m = saved.find(e => e.kind === 'message' && e.question), form = m && S.FORMS.formOf(m.text);
    if (form) console.log(`answer form: ${form.type} (${answerForms()[form.type].what}); words in the box still answer it.${m.formKey ? ` ${keyText(m)}: their answer arrives with the one it is in.` : form.type === 'point' ? ' No --key: their answer arrives as coordinates only; name the regions (--key \'[{"name": …, "x": …, "y": …, "w": …, "h": …}]\') to be told which one it is in.' : ''}`); }
  // a choice question without a key: the learner picks, then waits minutes for a grade only you can give
  { const m = saved.find(e => e.kind === 'message' && e.question); const c = m && !m.answerKey && S.CHOICE.choiceOf(m.text);
    if (c) console.log(`choice: ${c.options.length} options (${c.options.map(o => o.letter).join(', ')}${c.multi ? ', pick all that apply' : ', pick one'}), no --key: the learner's pick waits for your grade. When the right option is plain, post the next one with --key <letters>: the app then marks the pick right or wrong the moment it is sent.`); }
  if (f.queue) {
    const J = S.readJournal(topic), qs = S.queueState(J), mine = saved.find(e => e.queue), n = [...qs.open, ...qs.held].filter(e => S.trackOf(e) === track).length;
    console.log(`review queue, thread ${track}: ${n} waiting; this one is ${qs.open.some(e => e.id === mine?.id) ? 'on the learner\'s screen now (nothing else was open)' : 'held: the learner sees it at their next send once the questions before it in this thread are answered'} (one at a time, in the order posted; each answer arrives with replying-to=<its question>)`);
    // on the phone, b's own question is the one thing that holds its reviews back (journal.js queueState, #220)
    const own = qs.phone && track === 'b' && !qs.open.some(e => e.id === mine?.id) && S.pendingQuestion(J, 'b');
    if (own) console.log(`on the phone: the reviews wait behind thread b's own question ${own.id}, unanswered. If it is a step for the desk, \`bin/learn question withdraw ${own.id} --note "for the desk"\` lets them through (docs/method.md "Teaching to the phone").`);
  } else if (saved.some(e => e.hold)) console.log(heldNote(topic, saved));
  // a reminder for the bookkeeping step: bold phrases (new terms, usually) not in the glossary yet
  if (text && !f.meta) {
    const miss = require('../check').missingTerms(topic, { texts: [{ text }] }).missing.map(g => `"${g.phrase}"`);
    // and names new to the topic used in passing, which no reminder caught (app/check.js newNames, #245)
    let names = [];
    try { names = require('../check').newNames(topic, text, { msg: saved.find(e => e.kind === 'message') }).map(w => `"${w}"`); } catch {}
    if (miss.length || names.length) console.log(`glossary: ${[miss.length ? `bold here but not in the glossary: ${miss.join(', ')}` : '', names.length ? `${miss.length ? 'and ' : ''}name${names.length > 1 ? 's' : ''} new to this topic, not in bold, with no term: ${names.join(', ')}` : ''].filter(Boolean).join('; ')}. Add the real terms afterwards (\`bin/learn term add\`; \`--context\` for one named for orientation, not to learn): a name with no card can't be looked up, even one given only for orientation; ignore emphasis and everyday words.`);
    // what the learner will see underlined as a term in the question, though the message never gives its full name
    const short = require('../check').shortFormLinks(topic, text, skills);
    if (short.length) console.log(`auto-links: ${short.map(x => `"${x.text}" → ${x.term}`).join(', ')}: in the question, short for the term's name, which this message never gives in full. Meant in another sense here? The learner will read it as that term: reword it and \`bin/learn post --corrects ${saved.find(e => e.kind === 'message')?.id || '<id>'} --note "…"\`.`);
    // and in the prose, short forms of a term of another chapter, the first time from this one (#278)
    const msgId = saved.find(e => e.kind === 'message')?.id;
    // (the message is saved by now: a check that fails must not make the post look failed, or the tutor posts it again)
    let away = []; try { away = require('../check').otherChapterLinks(topic, text, skills, { self: msgId }).filter(x => !short.some(y => y.term === x.term)); } catch (e) { console.error(`note: the other-chapter check failed (${e.message})`); }
    if (away.length) console.log(`auto-links from another chapter: ${away.map(x => `"${x.text}" → ${x.term} (${x.skill})${x.also ? `, though it is short for this chapter's "${x.also}" too` : ''}`).join(', ')}: short for the name of a term of a chapter this message (--skill ${skills.join(',')}) is not in${away.every(x => x.also) ? '' : ', linked from this chapter for the first time'}; hovering it opens that term's card. Meant in another sense here? Reword it (or write the full name of what you mean) and \`bin/learn post --corrects ${msgId || '<id>'} --note "…"\`; if the short form now names two things in this topic, give each chapter its own: "aliases-in: <chapter>: <form>" on this chapter's term in glossary.md (docs/formats.md). Said once per form and chapter, or every time when it is short for a term of this chapter too.`);
    // the wiki grows during the lesson, not later: each term this message taught gets its page now
    const taught = require('../check').taughtTerms(topic, text);
    vizReminder(text, saved.find(e => e.kind === 'message')?.id);
    // a prepared visual that is busy as embedded, or new to the learner under a question (app/visuals.js)
    if (shownBefore) try { for (const l of require('../visuals').postNotes(topic, text, shownBefore, { question, id: saved.find(e => e.kind === 'message')?.id })) console.log(l); } catch {}
    if (taught.length) console.log(`term pages (after re-arming wait; docs/protocol.md "Term pages"): put what this message taught into the article of ${taught.map(t => `"${t.term}" (${t.page ? 'extend ' + rel(t.path) : 'new: ' + rel(t.path)})`).join(', ')}${miss.length ? ', and of the new terms above' : ''}. Skip a term only if this message added nothing about it.`);
    try { for (const l of postNudges(topic, text, saved.find(e => e.kind === 'message'), question)) console.log(l); } catch (e) { console.error(`note: the checks after posting failed (${e.message}); the message is posted.`); }
  }
};

// What `post` says of a reply the app may hold (journal.js queueState, "Held replies")
function heldNote(topic, saved) {
  const J = S.readJournal(topic), qs = S.queueState(J), m = saved.find(e => e.kind === 'message') || saved[0];
  const to = m.replyTo && J.find(e => e.id === m.replyTo && e.role === 'user');
  if (!qs.hidden.has(m.id)) return `shown to the learner now (${qs.after.has(m.id) ? 'nothing was open on their screen any more' : to && ['ask', 'action'].includes(to.kind) ? `it replies to their ${to.kind === 'ask' ? 'question' : 'button'} ${to.id}, which they wait on, or continues your message just before` : 'they had no question open, or it continues your message just before'})`;
  // (on the phone only b's questions are on their screen: journal.js queueState)
  const open = [qs.phone ? null : S.pendingQuestion(J, 'a'), S.pendingQuestion(J, 'b'), ...qs.open.filter(q => !qs.phone || S.trackOf(q) === 'b')].filter(Boolean).map(q => `${q.id} (thread ${S.trackOf(q)})`);
  // a reply to an answer of theirs that grades nothing: it may have been a question back, sent from the answer box (12-20)
  const back = to && to.kind === 'answer' && !saved.some(e => e.kind === 'grade') && !S.finalGrades(J).some(g => g.target === to.id)
    ? `\nIf ${to.id} was a question of theirs more than an answer (they asked back, and wait for this reply), \`bin/learn question reopen ${to.id}\` shows this reply now and puts the question back in their box.` : '';
  return `held: the learner sees it right after their next send, in either thread, so it doesn't land while they work on ${open.length ? open.join(' and ') : 'their open question'}. Nothing else to do; a follow-up within 3 minutes in this thread goes with it. Only a correction of what they are working on now needs --now (or post --corrects)` + back;
}

// post --corrects <id>: put a message right where it stands. The journal stays append-only: this
// appends a "correction" entry, and every reader (the UI, resume, show, grep, the wiki, stats) then
// sees the corrected text, with the earlier version kept (web/js/journal.js applyCorrections).
// The learner sees the message change in place, marked "corrected" with the note, and can open
// what it said before.
async function postCorrection(f, key = null, formRaw = null) {
  const die = notPosted;
  for (const k of ['grade', 'grade-of', 'grade-skill', 'skill', 'meta', 'track']) if (f[k]) die(`--corrects replaces the text of a message you posted: no --${k} with it (the message keeps its thread, skills and grade)`);
  const text = postedText(f);
  if (!text) die('nothing to post: the whole corrected message goes on stdin (it replaces the old text)');
  const topic = f.topic || defaultTopic();
  if (!topic || !S.listTopics().includes(topic)) die(topic ? `unknown topic ${topic}` : 'no topic; pass --topic');
  const id = String(f.corrects).replace(/^msg:|^#/, '').replace(/^[a-z0-9-]+\//, '');
  const target = S.readJournal(topic).find(e => e.id === id);
  if (!target) die(`--corrects: no message ${id} in ${topic}`);
  if (target.role !== 'tutor' || target.kind !== 'message') die(`--corrects: ${id} is ${target.role === 'user' ? 'the learner\'s message' : 'a ' + target.kind + ' entry'}; only your own messages can be corrected`);
  if (target.text === text) die(`not posted: this is the text ${id} already has`);
  if (/^\[drawing: viz [^\n]*\]$|\[picture: [^\n]*\((?:visual|media):[^)\s]+\)\]/m.test(text) && !f.force) die(`not posted: this text has a folded drawing or picture line ("[drawing: viz …]", "[picture: …]"), so it was copied from the reading view and the learner would see that line where the drawing was. Start from the source: \`bin/learn show ${id} --raw\`.`);
  // the same for a text without a drawing: its hover notes and colour marks would go, silently
  const flat = R.fromReadingView(target.text, text);
  if (flat.length && !f.force) die(`not posted: ${flat.length} line${flat.length > 1 ? 's are' : ' is'} as the reading view prints ${flat.length > 1 ? 'them' : 'it'}, without the hover notes or colour marks the message has ("${flat[0].slice(0, 60)}${flat[0].length > 60 ? '…' : ''}"), so this was copied from \`show\` and the learner would lose them. Start from the source: \`bin/learn show ${id} --raw\` (or --force, if taking them out is the correction).`);
  if (!String(f.note || '').trim()) die('not posted: say what changed with --note "…" (one line the learner sees next to "corrected", so they know whether to re-read: "the arrow pointed the wrong way; nothing else changed")');
  const C = require('../check');
  const probs = C.linkChecker(topic)(text, { notes: true });
  for (const p of probs) console.error(`${p.error ? 'error' : p.note ? 'note' : 'warning'}: ${p.note ? '' : 'link '}${p.type}:${p.id}: ${p.why}`);
  if (probs.some(p => p.error) && !f.force) die('not posted: fix the links above (or pass --force).');
  const viz = C.vizProblems(text);
  for (const p of viz) console.error(`error: viz ${p.type} (line ${p.line} of the message): ${p.why}`);
  if (viz.length && !f.force) die('not posted: fix the viz block(s) above (or pass --force).');
  refuseMath(text, f);
  const question = !target.meta && S.hasQuestion(text);
  if (target.meta && S.hasQuestion(text)) die('not posted: an app-talk message can\'t carry a :::question');
  if (!!target.question !== question) console.error(`note: ${id} ${question ? 'now has a :::question (it becomes a tracked question, where it stands)' : 'no longer has a :::question (it stops being a tracked question)'}`);
  // a rubric in it: how six corrections put their question's rubric on the learner's screen (store.js rubricIn)
  { const why = S.rubricIn(S.readJournal(topic), `${text}\n\n${f.note}`, { extra: [f.expect, question ? target.expect : null] }); if (why) die(why); }
  // a choice question: its options and its key (the new one, or the one it was posted with) still agree
  if (key && !question) die('not posted: --key is the key of a choice question, and the corrected text has no :::question block');
  if (formRaw && !question) die('not posted: --key is the key of a question, and the corrected text has no :::question block');
  const formKey = target.meta ? null : checkForm(text, formRaw, die);
  // another picture file: the old regions name places on a picture that is gone
  const oldPic = S.FORMS.pictureOf(S.FORMS.pointTarget(target.text)), newPic = S.FORMS.pictureOf(S.FORMS.pointTarget(text)), file = p => (/^[a-z]+:[^\n]*$/.test(p || '') ? p.split('?')[0] : null);
  // (a drawing's code changed is the same drawing mended; a file in place of a drawing is another picture)
  const dropKey = !!target.formKey && !formKey && !!oldPic && !!newPic && file(oldPic) !== file(newPic);
  if (question) {
    const oldKey = S.FORMS.formOf(text) ? null : target.answerKey;   // (its options replaced by an answer form: their key goes with them)
    const probs = S.CHOICE.choiceProblems(text, key || oldKey || null).filter(p => !/more than one option list/.test(p));
    if (probs.length) die(`not posted: the choice question: ${probs.join('; ')}${!key && oldKey ? ` (the key ${id} was posted with is ${target.answerKey.join(',')}: give the new one with --key)` : ''}.`);
    for (const w of S.CHOICE.choiceTells(text, key || oldKey || null)) console.error('warning: ' + w);
    // options reworded or reordered, the key kept: its letters may now name other words, and the
    // app would grade picks by them without a word (review of 2026-12-07). Say what they point at.
    if (!key && oldKey?.length) {
      const words = t => (S.CHOICE.choiceOf(t)?.options || []).map(o => o.text);
      const was = words(target.text), now = words(text);
      if (was.join('\n') !== now.join('\n')) {
        const at = (list, l) => list['abcdefgh'.indexOf(l)];
        const same = target.answerKey.every(l => at(was, l) === at(now, l));
        console.error(`note: the options changed and ${id} keeps its key ${target.answerKey.join(',')}, which now points at ${target.answerKey.map(l => `${l}) ${at(now, l) ?? '(no such option)'}`).join('; ')}${same ? ' (the same words as before)' : ` (before: ${target.answerKey.map(l => `${l}) ${at(was, l)}`).join('; ')})`}. If the right option is another one now, correct again with --key <letters>.`);
      }
    }
  }
  // not on the learner's screen yet (a review question held in the queue, a held reply): corrected
  // without a word, since they never read what it replaces (#214; journal.js applyCorrections)
  const unseen = S.queueState(S.readJournal(topic)).hidden.has(id);
  const entry = { role: 'tutor', kind: 'correction', target: id, newText: text, note: String(f.note).trim(), question, ...(f.expect && question ? { expect: f.expect } : {}), ...(key && question ? { answerKey: key } : {}), ...(formKey ? { formKey } : dropKey ? { formKey: null } : {}), ...(unseen ? { unseen: true } : {}) };
  if (dropKey && S.FORMS.formOf(text)) console.error(`note: the picture to point at is another one, so the regions of ${id} are dropped: their answer arrives as coordinates only. Name the new ones: correct again with --key.`);
  else if (target.formKey && !formKey && S.FORMS.formOf(text)?.type === S.FORMS.formOf(target.text)?.type && S.FORMS.pointTarget(text) !== S.FORMS.pointTarget(target.text)) console.error(`note: the picture to point at changed and ${id} keeps its regions (${keyText(target)}): if they moved, correct again with --key.`);
  const [saved] = await viaServer('POST', '/api/append', { topic, entries: [entry] }, () => S.appendJournal(topic, [entry]));
  if (unseen) console.log(`corrected ${id} in place (${saved.id}) before the learner saw it (held, not on their screen yet): they will see only the new version, with no "corrected" mark; your note stays in the journal. \`bin/learn show ${id} --previous\` prints the earlier text.`);
  else console.log(`corrected ${id} in place (${saved.id}): the learner sees the new version where the message stands, marked "corrected: ${entry.note}", with the earlier version one click away. \`bin/learn show ${id} --previous\` prints the earlier text.`);
  // a put-right note that names this message (#14): recorded there, and closed when nothing is left
  for (const x of S.notesCorrected(topic, id, saved.id)) console.log(putRightLine(x, id));
  // pages and cards that copied what it said before (app/wikireview.js oldWording): a correction
  // reached the lesson and none of them, and the wiki job found them a day later (#253)
  let old = [];
  try { old = require('../wikireview').oldWording(topic, id); } catch {}
  if (old.length) {
    const W = require('../wikireview'), clipped = p => (p.length > 70 ? p.slice(0, 69) + '…' : p);
    console.log(`wiki: ${old.length === 1 ? 'one text' : old.length + ' texts'} may still say what ${id} said before: ${old.slice(0, 8).map(x => `${W.whereSaid(x)} ("${x.phrases.slice(0, 2).map(clipped).join('", "')}")`).join('; ')}${old.length > 8 ? `; and ${old.length - 8} more` : ''}. If ${old.length === 1 ? 'it repeats' : 'they repeat'} what you corrected, put ${old.length === 1 ? 'it' : 'them'} right too (in a lesson, after re-arming wait; a card is its entry in glossary.md): the learner reads the wiki long after the lesson, and nothing else points there.`);
  }
  vizReminder(text, id);
  for (const l of formulaNudges(text, id)) console.log(l);
}

const putRightLine = ({ note: n, closed }, id) => {
  const left = (n.corrects || []).filter(x => !n.corrected.includes(x));
  return `note ${n.id}: ${id} is put right${closed ? ', and so is every message it names: closed it'
    : left.length ? `; still to put right in place: ${left.join(', ')}` : ''}${!closed && n.inLesson ? `${left.length ? ', and' : ';'} it is to be said in a lesson too: once said, \`bin/learn note done ${n.id} --by <msg>\`` : ''}.${closed ? ` (If this correction was about something else, its error still stands: note it again.)` : ''}`;
};

// The verdicts a grade can have. "correct" means all of it was right (protocol: strictly).
const VERDICTS = ['correct', 'partial', 'wrong', 'skipped'];
// A grade of correct whose note says part of the answer was wrong: two on 12-01 read "Wrong
// detail: …" under a correct badge, and the counts said more than the learner knew (#107).
const wrongInNote = (verdict, note) => {
  if (verdict !== 'correct') return null;
  // ("nothing was wrong", "you weren't wrong", "ruled out the wrong one" are not a wrong part)
  for (const m of String(note || '').matchAll(/\b(wrong|incorrect|mistaken|not quite)\b/gi)) {
    const before = String(note).slice(Math.max(0, m.index - 24), m.index);
    if (!/\b(nothing( \w+)?|not|no|never|the|a|an)\s+$|n't\s+$|n’t\s+$/i.test(before)) return m[0];
  }
  return null;
};
const gradedWrongWhy = w => `the grade is correct but its note says "${w}": an answer with a wrong part is partial (graded strictly, docs/protocol.md). Grade it partial, or reword the note; --force if the note means something else.`;
// Changing a grade given already (#151): the tutor graded an answer correct, reading a wrong
// phrase as a slip; the learner then said it wasn't one, and there was no way to say so in the
// record. The journal stays append-only: a grade entry with `regrades` (the grade it replaces) is
// added, and everything that counts or shows grades reads the latest one (journal.js finalGrades).
commands.grade = async () => {
  const spec = { topic: 'string', note: 'string', skill: 'string', force: 'bool' };
  const usage = `grade [--topic t] <answer-id> <${VERDICTS.join('|')}> --note "why it changed" [--skill id]`;
  const f = noStrayFlags(flags(argv, spec), spec, usage);
  const topic = topicOf(f, true);
  const [raw, verdict] = f._;
  if (!raw || !verdict) die('usage: ' + usage);
  if (!VERDICTS.includes(verdict)) die(`the verdict is one of ${VERDICTS.join('|')}, not "${verdict}"\nusage: ${usage}`);
  const note = String(f.note || '').trim();
  if (!note) die('--note is required: why the grade changed (the learner reads it on the answer\'s badge, and the next tutor in the record)');
  { const w = !f.force && wrongInNote(verdict, note); if (w) die(gradedWrongWhy(w)); }
  const J = S.readJournal(topic), id = String(raw).replace(/^m?sg:|^#/, '');
  const target = J.find(e => e.id === id);
  if (!target) die(`no message ${id} in ${topic}`);
  if (target.kind === 'grade') die(`${id} is a grade entry; name the answer it grades: bin/learn grade ${target.target} ${verdict} --note …`);
  const prior = J.filter(e => e.kind === 'grade' && e.target === id).pop();
  if (!prior) die(`${id} has no grade yet: grade it with post --grade ${verdict} --grade-of ${id} (which also closes the question it answered)`);
  const now = S.finalGrades(J).find(g => g.target === id);
  let skill = now.skill || null;
  if (f.skill) {
    const meta = S.loadTopicMeta(topic), fid = String(f.skill).replace(/^@/, '');
    if ((meta.foundations || []).some(x => String(x.id) === fid)) skill = fid;
    else if (S.findSkill(meta, f.skill)) skill = String(f.skill);
    else die(`no skill or foundation ${f.skill} in ${topic}`);
  }
  if (now.verdict === verdict && skill === now.skill) die(`${id} is graded ${verdict} already${skill ? ` (${skill})` : ''}: nothing to change`);
  const entry = { role: 'tutor', kind: 'grade', target: id, questionId: prior.questionId ?? null, verdict, skill, note, regrades: prior.id, ...(prior.track ? { track: prior.track } : {}) };
  const [saved] = await viaServer('POST', '/api/append', { topic, entries: [entry] }, () => S.appendJournal(topic, [entry]));
  console.log(`grade of ${id} changed: ${now.verdict} → ${verdict}${skill ? ` (${skill})` : ''} (${saved.id}). The badge on the learner's answer changes where it stands, with your note on hover; the stats count the new verdict once. If the change matters to them (a misconception you now see), say so in your next message, and write the note (\`bin/learn note\`).`);
};

module.exports = { commands };
