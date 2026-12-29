// The tutor's notes (reviews, holes, parked, misconceptions, the learner's own questions) and the topic's log.
'use strict';
const S = require('../store');
const { argv, flags, die, topicOf, quote, blockList } = require('./common');

const commands = {};

// what a put-right note asks of the tutor, in a line (note add/update; resume says the same in its section)
// a review note is a re-test on a date: put right, it would close and the re-test with it (and leave the review list)
const REVIEW_NOT_PUT_RIGHT = '--corrects and --in-lesson are not for a review note: putting the message right would close it, and its re-test with it. Note the error apart (`note misconception --corrects <msg>`) and keep the review';
const fixHow = n => `  put right: \`resume\` lists it first, under "Put right".${n.corrects?.length ? ` Each message: \`bin/learn show <id> --raw\`, change what is wrong, \`bin/learn post --corrects <id> --note "…"\`, which records it here${n.inLesson ? '' : ' and closes the note after the last one'}.` : ''}${n.inLesson ? ` Said in a lesson too: close it with \`bin/learn note done ${n.id} --by <msg>\` once said.` : ''}`;

commands.note = () => {
  const spec = { topic: 'string', skill: 'string', ref: 'list', due: 'string', all: 'bool', needs: 'string', short: 'string', answer: 'list', remark: 'string', by: 'string', kind: 'string', text: 'string', corrects: 'list', 'in-lesson': 'bool' };
  const f = flags(argv, spec);
  const sub = f._.shift();
  const topic = topicOf(f);
  const meta = S.loadTopicMeta(topic);
  const list = v => [].concat(v || []).flatMap(x => String(x).split(',')).map(x => x.trim()).filter(Boolean);
  // a skill id, or a foundation id (@chem or chem): cross-topic holes usually live in foundations
  const skillRef = raw => {
    const fid = String(raw).replace(/^@/, '');
    if ((meta.foundations || []).some(x => x.id === fid)) return fid;
    if (!S.findSkill(meta, raw)) die(`no skill or foundation ${raw} in ${topic} (foundations: ${(meta.foundations || []).map(x => '@' + x.id).join(', ') || 'none'}; skills: bin/learn tree ${topic})`);
    return String(raw);
  };
  const msgs = (v, what) => { const ids = list(v); for (const id of ids) if (!S.findEntry(id, topic)) die(`no message ${id}${what ? ` (${what})` : ''}`); return ids; };
  // --corrects: the tutor's own messages in this topic that say the wrong thing (what `post --corrects` can put right)
  const ownMsgs = v => list(v).map(raw => {
    const id = String(raw).replace(/^msg:|^#/, '').replace(/^[a-z0-9-]+\//, ''), e = S.findEntry(`${topic}/${id}`);
    if (!e) die(`--corrects: no message ${id} in ${topic}`);
    if (e.role !== 'tutor' || e.kind !== 'message') die(`--corrects: ${id} is ${e.role === 'user' ? 'the learner\'s message' : 'a ' + e.kind + ' entry'}; a put-right note names the tutor's own messages that say the wrong thing (post --corrects puts those right)`);
    // (only a correction made from now on counts: one of the same day may have fixed something else)
    if (e.corrected) console.log(`note: ${id} was corrected before (${e.corrected.ts.slice(0, 16).replace('T', ' ')}: "${quote(e.corrected.note, 90)}"). If that already put this error right, leave it out of --corrects; it counts as put right only after a correction from now on.`);
    return id;
  });
  const fixLine = n => {
    if (!(n.corrects?.length || n.inLesson)) return '';
    const done = new Set(n.corrected || []);
    return `  put right: ${[n.corrects?.length && `in place ${n.corrects.map(id => `msg:${id}${done.has(id) ? ' (done)' : ''}`).join(', ')}`, n.inLesson && 'in a lesson'].filter(Boolean).join('; ')}`;
  };
  const fids = new Set((meta.foundations || []).map(x => x.id));
  const sk = id => (fids.has(id) ? '@' : '') + id;
  const show = n => {
    const q = n.kind === 'question' ? S.ASKED.questionState(meta, n) : null;
    return [`${n.id} ${n.kind}${n.skill ? ` [${sk(n.skill)}]` : ''} ${n.status}${n.closed ? ' ' + n.closed : ''}${n.due ? ` due ${n.due}` : ''}: ${n.text}`,
      S.ASKED.noteRefs(n).length && `  asked: ${S.ASKED.noteRefs(n).map(r => 'msg:' + r).join(', ')}`,
      q?.total && `  needs: ${blockList(meta, q)}  (${S.ASKED.blocksInWords(q)})`,
      (n.short || n.answers) && `  short answer: ${n.short || ''}${n.answers ? ` (${n.answers.map(r => 'msg:' + r).join(', ')})` : ''}`,
      n.remark && `  remark: ${n.remark}`,
      fixLine(n),
      (n.by || n.outcome) && `  answered${n.by ? ` by msg:${n.by}` : ''}${n.outcome ? ': ' + n.outcome : ''}`].filter(Boolean).join('\n');
  };
  if (sub === 'done' || sub === 'close') {
    const [id, ...outcome] = f._;
    if (!id) die('usage: note done <id> ["outcome"] [--by <msg that carried the full answer>]');
    const [by] = msgs(f.by);
    const it = S.closeNote(topic, id, outcome.join(' '), by || null);
    console.log(`closed ${it.id} (${it.kind}): ${it.text}`);
  } else if (sub === 'list' || !sub) {
    for (const n of S.readNotes(topic).items.filter(n => f.all || n.status === 'open'))
      console.log(`${n.id} ${n.kind}${n.skill ? ` [${n.skill}]` : ''}${n.status === 'done' ? ' (done' + (n.outcome ? ': ' + n.outcome : '') + ')' : ''}${n.due ? ` due ${n.due}` : ''}: ${n.text}${S.isPutRight(n) ? '\n' + fixLine(n) : ''}`);
  } else if (sub === 'questions') {
    // the learner's questions as the Questions page has them: nearest first, with the blocks as they stand
    const qs = S.ASKED.questions(meta, S.readNotes(topic)).filter(q => f.all || q.state !== 'answered');
    for (const q of qs) console.log(`[${q.state}] ` + show(q.note));
    if (!qs.length) console.log('(no open questions noted; add one with: bin/learn note question --needs <skills> --ref <msg> "…")');
  } else if (sub === 'show') {
    const n = S.readNotes(topic).items.find(x => x.id === f._[0]);
    if (!n) die(`no note ${f._[0] || '(usage: note show <id>)'} in ${topic}`);
    console.log(show(n));
  } else if (sub === 'update' || sub === 'edit') {
    // change a note without retyping it. --ref and --answer add (asked again, another answer;
    // "=a,b" replaces the list); --needs replaces ("none" clears); --short, --remark, --text replace
    // ("" clears a short answer or remark); --kind question turns an old parked note into a kept question.
    const [id, ...text] = f._;
    if (!id) die('usage: note update <id> [--needs ids|none] [--ref msg] [--answer msg] [--short "…"] [--remark "…"] [--corrects msg|none] [--in-lesson] [--skill id] [--kind k] [--due 3d] ["new text"]');
    const cur = S.readNotes(topic).items.find(x => x.id === id);
    if (!cur) die(`no note ${id} in ${topic}`);
    const kind = f.kind || cur.kind;
    if (!S.NOTE_KINDS.includes(kind)) die(`note kind must be one of ${S.NOTE_KINDS.join('|')}`);
    if (kind !== 'question' && ['needs', 'short', 'answer', 'remark', 'by'].some(k => f[k] != null)) die(`--needs, --short, --answer, --remark and --by are for a question; ${id} is a ${kind} note (--kind question makes it one)`);
    if (kind === 'question' && (f.corrects || f['in-lesson'] || cur.corrects?.length || cur.inLesson)) die('--corrects and --in-lesson are for an error of the tutor\'s own, to put right; a question is the learner\'s');
    if (kind === 'review' && (f.corrects || f['in-lesson'] || cur.corrects?.length || cur.inLesson)) die(REVIEW_NOT_PUT_RIGHT);
    const merge = (was, v, what) => { const repl = [].concat(v).some(x => String(x).startsWith('=')); const ids = msgs([].concat(v).map(x => String(x).replace(/^=/, '')), what); return repl ? ids : [...new Set([...was, ...ids])]; };
    const ch = {};
    if (f.needs != null) ch.needs = /^(none|-)?$/.test(f.needs.trim()) ? [] : list(f.needs).map(skillRef);
    if (f.ref) ch.refs = merge(S.ASKED.noteRefs(cur), f.ref, 'where it was asked');
    if (f.answer) ch.answers = merge(cur.answers || [], f.answer, 'the short answer');
    if (f.skill != null) ch.skill = f.skill ? skillRef(f.skill) : null;
    if (f.by) ch.by = msgs(f.by)[0];
    if (f.due) ch.due = S.parseDue(f.due);
    // --corrects adds ("=a,b" replaces, "none" clears); a message put right already stays so
    if (f.corrects) {
      const v = [].concat(f.corrects), none = v.some(x => /^=?(none|-)?$/.test(String(x).trim()));
      const ids = none ? [] : ownMsgs(v.map(x => String(x).replace(/^=/, '')));
      ch.corrects = none || v.some(x => String(x).startsWith('=')) ? ids : [...new Set([...(cur.corrects || []), ...ids])];
      ch.corrected = (cur.corrected || []).filter(x => ch.corrects.includes(x));
    }
    if (f['in-lesson']) ch.inLesson = true;
    for (const k of ['short', 'remark', 'kind']) if (f[k] != null) ch[k] = f[k].trim();
    const newText = (f.text ?? text.join(' ')).trim();
    if (newText) ch.text = newText;
    if (!Object.keys(ch).length) die('nothing to change (see: bin/learn help)');
    const it = S.updateNote(topic, id, n => {
      Object.assign(n, ch); if (ch.refs && !ch.refs.length) n.ref = null;
      // a list narrowed to messages put right already leaves nothing for post --corrects to close it with
      if (ch.corrects && n.status === 'open' && !n.inLesson && n.corrects.length && n.corrects.every(x => (n.corrected || []).includes(x)))
        Object.assign(n, { status: 'done', closed: S.localDate(), outcome: `put right in place: ${n.corrects.join(', ')}` });
    });
    console.log('updated ' + show(it));
    if ((ch.corrects?.length || ch.inLesson) && S.isPutRight(it)) console.log(fixHow(it));
  } else {
    if (!S.NOTE_KINDS.includes(sub)) die(`note kind must be one of ${S.NOTE_KINDS.join('|')} (or: note done|update|show|list|questions)`);
    if (sub !== 'question' && ['needs', 'short', 'answer', 'remark', 'by'].some(k => f[k] != null)) die('--needs, --short, --answer, --remark and --by are for `note question` (the learner\'s own question, kept until it is answered properly)');
    if (sub === 'review' && (f.corrects || f['in-lesson'])) die(REVIEW_NOT_PUT_RIGHT);
    if (sub === 'question' && (f.corrects || f['in-lesson'])) die('--corrects and --in-lesson are for an error of the tutor\'s own, to put right (e.g. `note misconception --corrects <msg>`); a question is the learner\'s');
    if (f.skill) f.skill = skillRef(f.skill);
    const refs = msgs(f.ref, 'where it was asked');
    const it = S.addNote(topic, { kind: sub, text: f._.join(' '), skill: f.skill, ref: refs[0] || null, due: S.parseDue(f.due),
      ...(sub === 'question' ? { refs, needs: list(f.needs).map(skillRef), short: (f.short || '').trim(), answers: msgs(f.answer, 'the short answer'), remark: (f.remark || '').trim(), by: msgs(f.by)[0] }
        : { corrects: f.corrects ? [...new Set(ownMsgs(f.corrects))] : null, inLesson: !!f['in-lesson'] }) });
    console.log(`added ${it.id} (${it.kind}${it.skill ? ', ' + it.skill : ''}${it.due ? ', due ' + it.due : ''})`);
    if (S.isPutRight(it)) console.log(fixHow(it));
    if (it.kind === 'question') {
      const q = S.ASKED.questionState(meta, it);
      console.log(it.status === 'done' ? `  asked and answered (msg:${it.by}): on the Questions page under "Answered".`
        : q.total ? `  ${S.ASKED.blocksInWords(q)}: ${blockList(meta, q)}${q.state === 'ready' ? '. It can be answered properly now.' : ''}`
          : '  no --needs: the page can\'t say how far away the answer is. Name the skills it builds on when you know them: `bin/learn note update ' + it.id + ' --needs <ids>`');
    }
  }
};

commands.log = () => {
  const f = flags(argv, { topic: 'string' });
  const topic = topicOf(f);
  const text = f._.join(' ').trim();
  if (!text) die('usage: log [topic] "what happened"');
  S.appendLog(topic, text);
  console.log(`logged to ${topic}/log.md`);
};

module.exports = { commands };
