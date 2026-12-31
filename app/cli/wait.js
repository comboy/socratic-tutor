// The tutor's loop: `wait` (blocks until the learner sends something, prints it with what it calls
// for), `handoff`, and the hook that brings a compacted session back to the loop. A mistake here
// costs a lesson: a message lost, or a tutor that stops listening. It listens for hours while the
// code changes under it, so what prints a message is loaded before it listens.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const S = require('../store');
const T = require('../session');
const { viaServer } = require('../client');
const { BIN, argv, flags, die, readStdin, defaultTopic, ago, firstLine, PHONE_HOW, lastStay, stayingIn, STAY_HOW, keyText, quote,
  untoldOwn, markTold, OWN_HOW, AWAY_MS, dueReviews } = require('./common');

const commands = {};

// ---------------------------------------------------------------- the loop
// What must hold, whatever happens to this process: a message it took from the queue is either
// printed in full on stdout or back in the queue. So a claimed file is kept (….json.<pid>) until
// its text is written; the text is written before anything that can fail or hang (the server, the
// transcript, files other agents may be editing); writes go through write(2) directly, so a failed
// one is an error and not silence (console.log ignores them); and every way out of the process
// that isn't "printed" puts the claims back (the exit handler). What was printed is recorded
// (T.noteDelivered), and a running `wait` queues again what stays unanswered (T.recoverLost).
//
// And it never ends with exit code 0 having printed nothing (the exit handler turns that into an
// error, whichever path led there): to the tutor that reads as "nothing happened, listen again".
//
// A write that succeeds can still reach nobody. An agent harness gives a background command a
// file as stdout (Claude Code: /tmp/claude-<uid>/…/tasks/<id>.output) and reads that file by its
// name when the command ends. If the file is deleted while `wait` runs (it runs for hours), every
// write still succeeds, into a file nobody can open: the message is "printed", the server is told
// "picked up", and the tutor sees an empty result with exit code 0 and listens again. That is
// the symptom a tutor reported on 2026-11-28 after a `wait` of seven hours (not shown to be what
// happened; docs/roadmap.md). So `wait` watches its own stdout and stops with an error, before
// taking anything, once nobody could read it. state/wait.log keeps a line per start, delivery
// and end (where stdout led, how many bytes went there), to trace the next delivery that vanishes.
function stdoutInfo() {
  let st;
  try { st = fs.fstatSync(1); } catch (e) { return { kind: 'closed', name: '', gone: `its stdout is closed (${e.code || e.message})` }; }
  const kind = st.isFile() ? 'file' : st.isFIFO() ? 'pipe' : st.isSocket() ? 'socket' : st.isCharacterDevice() ? 'device' : 'other';
  let name = ''; try { name = fs.readlinkSync('/proc/self/fd/1').replace(/ \(deleted\)$/, ''); } catch {}
  let devNull = false;
  if (kind === 'device') try { devNull = fs.statSync('/dev/null').rdev === st.rdev; } catch {}
  return { kind, name, size: st.size, unlinked: kind === 'file' && st.nlink === 0, devNull };
}
commands.wait = async () => {
  S.ensureDir(S.INBOX);
  const mine = process.env.LEARN_SESSION || null;
  const stale = () => { const cur = T.readSession(); return mine && cur && cur.id !== mine; };
  let printed = 0;   // bytes written to stdout
  const out = text => {
    const buf = Buffer.from(text + '\n');
    for (let off = 0, tries = 0; off < buf.length;) {
      try { const n = fs.writeSync(1, buf, off); off += n; printed += n; }
      catch (e) { if (e.code !== 'EAGAIN' || ++tries > 300) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); }
    }
  };
  const err = text => { try { fs.writeSync(2, `learn: ${text}\n`); } catch {} };
  const WAITLOG = path.join(S.STATE, 'wait.log');
  const trace = what => { try { fs.appendFileSync(WAITLOG, `${new Date().toISOString()} wait pid=${process.pid} session=${mine || '-'} ${what}\n`); } catch {} };
  if (stale()) { out('(this tutor session was replaced by a newer one; not listening)'); return; }
  // Can anyone read what this prints? /dev/null: never. A file without a name: only whoever opened
  // it, which is the caller's business when it started that way (an anonymous temp file) and a
  // loss when the name went while we waited.
  const at0 = stdoutInfo();
  const unreadable = () => {
    const i = stdoutInfo();
    return i.gone || (i.devNull ? 'its stdout is /dev/null' : i.unlinked && !at0.unlinked ? `its output file was deleted while it waited (${at0.name || 'a file'})` : null);
  };
  const deaf = why => {
    trace(`stopped: ${why}`);
    err(`wait stopped without taking a message: ${why}, so nobody would read what it prints. Run \`bin/learn wait\` again.`);
    process.exit(1);
  };
  { const why = unreadable(); if (why) deaf(why); }
  // loaded now rather than when the message is here: these files may be mid-edit by then
  try { require('../agent'); require('crypto'); require('../visuals'); require('../jobs'); } catch {}
  const held = [];   // { src, dst }: claimed, not printed yet
  const putBack = () => { let n = 0; for (const h of held.splice(0)) { try { fs.renameSync(h.dst, h.src); n++; } catch {} } return n; };
  const unregister = T.registerListener(mine);
  // (the trail stays small: the newer half is kept once it passes half a megabyte)
  try { if (fs.statSync(WAITLOG).size > 512 * 1024) fs.writeFileSync(WAITLOG, fs.readFileSync(WAITLOG, 'utf8').slice(-256 * 1024).replace(/^[^\n]*\n/, '')); } catch {}
  trace(`listening stdout=${at0.kind}${at0.name.startsWith('/') ? ':' + at0.name : ''}${at0.unlinked ? ' (no name)' : ''}`);
  let handedOn = false;   // a fresh wait on newer code took over (below): its exit is this one's
  process.on('exit', code => {
    const back = putBack(); unregister();
    if (handedOn) return trace(`ended code=${code}: handed on to a wait on the newer code`);
    // the one ending a tutor can't tell from "nothing happened": an error, whatever path led here
    if (!code && !printed) { code = process.exitCode = 1; err('wait ended without printing anything (a bug in bin/learn: state/wait.log has the trail). Any message it had taken is back in the queue; run `bin/learn wait` again.'); }
    trace(`ended code=${code} printed=${printed}b${back ? ` put back ${back}` : ''}`);
  });
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => { err(`wait stopped by ${sig}; any message it had taken is back in the queue.`); process.exit(130); });

  const claim = () => {
    const files = fs.readdirSync(S.INBOX).filter(f => f.endsWith('.json')).sort();
    const got = [], seen = new Set();
    for (const f of files) {
      const src = path.join(S.INBOX, f), dst = src + '.' + process.pid;
      try { fs.renameSync(src, dst); } catch { continue; }    // someone else took it
      let m; try { m = JSON.parse(fs.readFileSync(dst, 'utf8')); } catch { try { fs.unlinkSync(dst); } catch {} continue; }
      // queued twice (a handoff and a dying wait both put it back), or queued again and answered meanwhile
      let drop = seen.has(`${m.topic}/${m.id}`);
      if (!drop && m.redelivered) try { drop = !T.stillUnanswered(m); } catch {}
      // the app opened on the phone (session.js isPhoneOpen): news for now and for this topic only
      // (another topic's would read as a topic switch below; and a tutor with no topic yet must not take one up
      // from it, with no look at who teaches there: one left in the queue by a tutor that ended)
      if (!drop && T.isPhoneOpen(m)) { const cur = T.readSession(); drop = !(Date.now() - Date.parse(m.ts) < 15 * 60e3) || !!(cur && m.topic !== cur.topic); }
      if (drop) { try { fs.unlinkSync(dst); } catch {} continue; }
      seen.add(`${m.topic}/${m.id}`); m._held = { src, dst }; held.push(m._held); got.push(m);
    }
    return got;
  };
  const recover = () => { try { return T.recoverLost(); } catch (e) { return []; } };
  recover();
  // A wait can listen for hours (one started at 15:56 on 12-03 got its message at 04:29 the next
  // day) and it runs the code it started with: that one printed a block the code had dropped at
  // 16:27, and the tutor got two instructions that disagreed (#147). So when bin/learn, app/ or
  // web/js (the store reads the journal through web/js/journal.js) changed while it listens, with
  // nothing claimed yet, a fresh wait on the new code takes over, on the same stdout, and this one
  // ends with its exit code. Only once the files have been still for a few seconds: not halfway
  // through an edit or a merge.
  const codeFiles = () => [BIN, ...['app', 'app/cli', 'web/js'].map(d => path.join(__dirname, '../..', d)).flatMap(d => fs.readdirSync(d).filter(x => x.endsWith('.js')).map(x => path.join(d, x)))];
  const codeStamp = () => {
    let t = 0;
    for (const f of codeFiles()) { try { t = Math.max(t, fs.statSync(f).mtimeMs); } catch {} }
    return t;
  };
  let stamp0 = 0; try { stamp0 = codeStamp(); } catch {}
  // The new code must load before a listening wait hands on to it: a merge still being resolved
  // (conflict markers) or a half-made edit would end a wait that was working, and the tutor's
  // next wait would die the same way until the code is fixed (review, 2026-12-04).
  const codeLoads = () => {
    try {
      const { spawnSync } = require('child_process');
      for (const f of codeFiles()) if (/^(<{7}|>{7}) /m.test(fs.readFileSync(f, 'utf8'))) return false;
      const probe = ['../store.js', '../session.js', ...fs.readdirSync(__dirname).filter(x => x.endsWith('.js')).map(x => './' + x)].map(f => `require(${JSON.stringify(path.join(__dirname, f))})`).join('; ');
      return spawnSync(process.execPath, ['--check', BIN], { stdio: 'ignore', timeout: 20000 }).status === 0
        && spawnSync(process.execPath, ['-e', probe], { stdio: 'ignore', timeout: 20000 }).status === 0;
    } catch { return false; }
  };
  let lastCode = Date.now();
  // (a wait started this way says so by exiting with HAND_ON; the first one starts the next, so
  // a day of commits under one long wait is one extra process, not a chain of them)
  const HAND_ON = 75;
  const handOn = async () => {
    handedOn = true; unregister();
    trace('the code changed while it listened: a fresh wait takes over');
    if (process.env.LEARN_WAIT_HANDED) process.exit(HAND_ON);
    let child = null;
    for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) { process.removeAllListeners(sig); process.on(sig, () => { try { child?.kill(sig); } catch {} process.exit(130); }); }
    for (;;) {
      child = spawn(process.execPath, [BIN, 'wait', ...argv], { stdio: 'inherit', env: { ...process.env, LEARN_WAIT_HANDED: '1' } });
      const code = await new Promise(res => { child.on('exit', n => res(n ?? 130)); child.on('error', () => res(1)); });
      if (code !== HAND_ON) process.exit(code);
    }
  };
  let msgs = claim(), lastCheck = Date.now();
  while (!msgs.length) {
    await new Promise(res => {
      let w; const t = setTimeout(done, 1000);
      function done() { clearTimeout(t); if (w) w.close(); res(); }
      try { w = fs.watch(S.INBOX, done); } catch {}
    });
    if (stale()) { out('(this tutor session was replaced by a newer one; stop listening)'); return; }
    { const why = unreadable(); if (why) deaf(why); }   // right before claiming: nothing is in hand yet
    if (Date.now() - lastCheck > Math.min(10e3, T.redeliverMs() / 2)) { lastCheck = Date.now(); recover(); }
    if (stamp0 && Date.now() - lastCode > 2000) {
      lastCode = Date.now();
      let s = 0; try { s = codeStamp(); } catch {}
      if (s > stamp0 && Date.now() - s > 3000) {
        if (codeLoads()) return handOn();
        stamp0 = s;   // (tried again at the next change)
        trace('the code changed but does not load (a merge half done?): listening on with the old');
      }
    }
    msgs = claim();
  }
  // which topic is this session for? A message for another topic means a topic switch.
  const sess = T.readSession();
  const mineSess = sess && (!mine || sess.id === mine) ? sess : null;
  const extra = fn => { try { return fn(); } catch (e) { return null; } };   // nice to have; never in the way of the text
  // A session with no topic yet, and a message for a course that another tutor teaches (app/tutors.js):
  // the message goes back unread and that tutor takes over. Nothing was printed of it, nothing was
  // answered, and this session had nothing to save.
  const firstTopic = mineSess && !mineSess.topic ? msgs.find(m => m.topic)?.topic : null;
  const should = firstTopic && T.launcherAlive(mineSess) ? extra(() => require('../tutors').mismatch(mineSess, firstTopic)) : null;
  if (should) {
    putBack();
    T.requestHandoff({ reason: `${firstTopic} is taught by ${should.name}`, topic: firstTopic, by: 'pick' });
    trace(`put back: ${firstTopic} is taught by ${should.key}, this session is ${mineSess.pick}`);
    out('── ANOTHER TUTOR TAKES THIS COURSE ── The learner wrote in a course that another agent or model teaches. It takes over in a moment, with the message. Do nothing else: no reply, no `wait`.');
    return;
  }
  // Messages can wait in two topics at once (the learner wrote here, then in another topic before
  // the reply; or a handoff requeued an unanswered message of another topic). This session answers
  // its own topic's first and switches after: switching at once, with its own still unanswered,
  // made the next session switch straight back, and so on without end (2026-11-26).
  const elsewhere = mineSess && mineSess.topic ? msgs.filter(m => m.topic && m.topic !== mineSess.topic) : [];
  const own = msgs.filter(m => !elsewhere.includes(m));
  const other = own.length ? null : elsewhere.at(-1);
  const after = own.length ? elsewhere.at(-1) : null;
  let handoff = false;
  for (const m of own) {
    if (T.isPhoneOpen(m)) {
      // b open: reviews can wait queued there. b closed: opening it now would put a second thread on
      // their desk unasked (they may have chosen one thread, or only glanced at the phone), so be ready
      // and open it when the phone asks (review of 2026-12-07)
      const bOpen = extra(() => S.tracksState(S.readJournal(m.topic)).open);
      const ready = bOpen ? 'queued in thread b (\`post --track b --queue\`), where the phone shows them one at a time'
        : 'prepared, not posted: thread b isn\'t open, and opening it now would put a second thread on their desk unasked. When the phone asks, open it (\`track open "<a\'s title>" "On the phone"\`) and queue them there';
      out(`── THE LEARNER OPENED THE APP ON THE PHONE ── Not a message: nothing to answer or grade, nothing to post in reply. They may ask the phone for reviews or reading in a minute; if review notes are due, you can have a few ready: ${ready}. Nothing due: just wait again. ${PHONE_HOW}\n`);
      trace(`printed ${m.topic}/${m.id} (the app opened on the phone)`);
      held.splice(held.indexOf(m._held), 1);
      try { fs.unlinkSync(m._held.dst); } catch {}
      continue;
    }
    if (m.toTutor && typeof m.answer === 'string') m.text = m.answer;   // (the queue's copy holds the text as typed: app/server.js)
    const bits = [`id=${m.id}`, `topic=${m.topic}`];
    if (m.replyTo) bits.push(`replying-to=${m.replyTo}`);
    if (m.quote) bits.push(`quote=${m.quote}`);
    const J = extra(() => m.topic ? S.readJournal(m.topic) : null) || [];
    if (m.kind !== 'meta' && extra(() => S.tracksState(J).open)) bits.push(`track=${S.trackOf(m)}`);
    if (m.via === 'phone') bits.push('via=phone');
    // begun before the tutor withdrew its question: the UI kept the draft on it (learn-threads.js curPending)
    if (m.replyTo && m.kind === 'answer' && extra(() => S.withdrawn(J).has(m.replyTo))) bits.push(`(answers ${m.replyTo}, a question you withdrew: the learner had begun this answer before. It is their answer to that question, not to the one open now; a short reply is enough, grade it if it helps)`);
    if (m.kind === 'meta') bits.push('(about the app, not the lesson: reply with `post --meta`; already in feedback.md for the builder)');
    // a pick of a choice question posted with --key: the server graded it as it arrived (store.js choiceGrade)
    const auto = m.kind === 'answer' ? extra(() => J.find(e => e.kind === 'grade' && e.target === m.id && e.by === 'key')) : null;
    if (auto) bits.push(`(graded by the app from your --key: ${auto.verdict}; ${auto.note.replace(/; the key is /, ', key ')})`);
    else if (m.idk) bits.push('(said "I don\'t know" to a choice question with no --key: grade it skipped, or wrong on a cold review of something taught)');
    else if (m.unsure) bits.push('(marked "not sure")');
    if (m.redelivered) bits.push('(DELIVERED AGAIN: you were given this message a while ago and it had no reply when this was printed. If you never saw it, answer it now and tell the learner it got lost on the way. If you saw it and left it, answer it now: a line is enough. If your reply went out in the meantime, or it is a button press that needs none, carry on)');
    // lines the learner began with ">" (journal.js splitToTutor): said to the tutor, under their
    // own heading, apart from the answer and from a quoted selection (which stays a ">" block)
    const only = S.noteOnly(m);
    if (only) bits.push('(only an instruction to you: it answers nothing and asks nothing, the pending question stays open)');
    let text = `── ${only ? 'INSTRUCTION' : String(m.kind).toUpperCase()}  ${bits.join('  ')} ──\n${only ? '' : m.text + '\n'}`;
    if (m.formRead) text += `── WHAT THAT COMES TO (read by the app, for you only: the learner sees their mark on the picture, not this) ──\n${m.formRead}\n`;
    // where they are: on the phone (said with every message from it; what follows from it at the
    // first of a run of them, or the first this session sees: ~700 characters above every message
    // was a lot to read again), or back at the computer after it
    const prev = m.kind === 'meta' ? null : extra(() => { const i = J.findIndex(e => e.id === m.id); return [...(i >= 0 ? J.slice(0, i) : J)].reverse().find(e => e.role === 'user' && !e.meta && !e.imported); });
    if (m.via === 'phone') {
      const known = prev?.via === 'phone' && !(mineSess?.startedAt && prev.ts < mineSess.startedAt);
      text = `── THE LEARNER IS ON THE PHONE ── ${known ? '(as with their last message: docs/method.md "Teaching to the phone")' : PHONE_HOW}\n` + text;
    } else if (m.kind !== 'meta') {
      if (prev?.via === 'phone') text = `── BACK AT THE COMPUTER ── (their message before this one came from the phone): the full lesson again, at the desk's pace.\n` + text;
    }
    // "Stay here" (#327): the state as it is with this message, the why once a run of them; off is said when it was on before
    // (not above "two threads: off": there is no other thread to go to after it)
    if (m.via !== 'phone' && m.kind !== 'meta') text = (extra(() => {
      const i = J.findIndex(e => e.id === m.id), before = i >= 0 ? J.slice(0, i) : J, was = lastStay(before), now = lastStay([...before, m]);
      const known = now && was?.track === now.track && !(mineSess?.startedAt && was.e.ts < mineSess.startedAt);
      return now ? `── STAYING IN THREAD ${now.track.toUpperCase()} ── ${known ? '(as with their last message)' : STAY_HOW(now.track)}\n`
        : was && S.tracksState(J).open && !(m.kind === 'action' && /^two threads:/.test(m.text || '')) ? `── NO LONGER STAYING IN ONE THREAD ── ("Stay here" was on with their last message, not with this one): after a send they go to the other thread again.\n` : '';
    }) || '') + text;
    // lines the learner began with "?" (journal.js splitToTutor): questions of their own, listed so
    // each gets quoted and answered (an ASK that is one question needs no list)
    const asks = only ? [] : S.splitToTutor(m.text, { quoted: !!m.quote }).asks;
    if (asks.length && (m.kind !== 'ask' || asks.length > 1)) text += `── QUESTIONS OF THEIR OWN in the same message (lines they began with "?") ──\n${asks.map((a, i) => `${i + 1}. ${a}`).join('\n')}\n${ASKS_HOW(m.kind === 'answer')}\n`;
    if (m.toTutor) text += `${only ? '' : '── INSTRUCTION TO YOU in the same message (not part of the answer) ──\n'}${m.toTutor}\n${TO_TUTOR_HOW}\n`;
    // what is owed after it: a pick of a queued review question needs nothing (the app shows the
    // next one held); a pick of the lesson's own question waits for your next step like any answer
    // (session.js unanswered counts it unanswered until you post, so it is sent again if you don't)
    if (auto && auto.verdict === 'skipped') { const review = !!extra(() => J.find(e => e.id === auto.questionId)?.queue);
      text += `── "I DON'T KNOW" (recorded by the app as skipped) ──\nThe learner said they don't know, and saw the right option${auto.right?.length > 1 ? 's' : ''} marked. Not a wrong answer: it measured nothing about a picture they hold. ${review
        ? 'A queued review question: a line or two on the right option and why is what helps (the app shows the next one held).' : 'The lesson\'s own question: they wait on your next step: teach the piece they lacked, then on.'} On a cold review of something taught and forgotten, \`bin/learn grade ${m.id} wrong --note "…"\` keeps the forgetting in the stats (docs/method.md); on placement or what was just taught, leave it.\n`; }
    else if (auto) { const review = !!extra(() => J.find(e => e.id === auto.questionId)?.queue);
      if (auto.unsure) text += `── MARKED "NOT SURE" by the learner ──\nThey picked with a doubt: a right pick may be a guess, a wrong one a near miss. Worth a line on what they were unsure of; the grade from the key stands unless their why changes it.\n`;
      text += `── GRADED BY THE APP (your --key) ──\nThe learner saw "${auto.verdict}" the moment they sent it, with the right option${auto.right?.length > 1 ? 's' : ''} marked. Don't grade it again. ${review
        ? (auto.verdict === 'correct' ? 'A queued review question, picked right: no reply is needed (the app shows the next one held); write only if their why (any text after the pick) shows a gap.' : 'A queued review question, not right: a short reply on why the option they picked is tempting and where it goes wrong is what helps (a distractor is a misconception: note it if it is one they hold).')
        : `The lesson's own question: they wait on your next step, as after any answer (post it; ${auto.verdict === 'correct' ? 'a line on their why if it shows a gap, then on with the lesson' : 'start from why the option they picked is tempting and where it goes wrong: a distractor is a misconception, note it if it is one they hold'}).`} If their why changes the verdict (right pick, wrong reason): bin/learn grade ${m.id} partial --note "why".\n`; }
    if (m.files?.length) text += extra(() => `── ${m.files.length > 1 ? `${m.files.length} FILES` : 'A FILE'} THE LEARNER ATTACHED (part of this message: read ${m.files.length > 1 ? 'each' : 'it'} with your file tool before you reply; kept on this computer only, out of the data repo) ──\n${require('../uploads').describe(m.topic, m.files).map(l => '  ' + l).join('\n')}\n`) || '';
    // an answer to (or a skip of) a queued review question: which one, its rubric, how to grade it
    // (sent with no question linked while one was on the learner's screen: that one, said so; #166)
    const unlinked = !m.replyTo && m.kind === 'answer' ? extra(() => S.onScreenWhenSent(J, J.find(e => e.id === m.id) || m)) : null;
    if (unlinked) text += `(sent with no question linked, while review question ${unlinked.id} was the one open on the learner's screen in thread ${S.trackOf(unlinked)}: read it as their answer to that unless it plainly isn't. Grading it with --grade-of closes that question; if it is a remark, not an answer, don't grade it and the question stays open)\n`;
    const q = m.kind === 'meta' ? null : m.replyTo ? J.find(e => e.id === m.replyTo) : unlinked;
    if (q?.queue) text += extra(() => {
      // what is left for the learner: the one the app showed them the moment they sent this, and the ones it holds
      const qs = S.queueState(J), mine = e => S.trackOf(e) === S.trackOf(q) && e.id !== q.id, shown = qs.open.filter(mine).length, held = qs.held.filter(mine).length;
      const left = q === unlinked ? (held ? `${held} held; the next is shown to the learner once your grade closes this one` : 'Nothing else is held ready in this thread') : shown ? `The learner already has the next one on screen (${held} more held)` : held ? `${held} held; none is on the learner's screen (the thread's own question is open: they come after it)` : 'The queue is empty now: nothing is held ready for the learner in this thread';
      return `(${m.kind === 'answer' ? 'answers' : 'about'} review-queue question ${q.id}${q.skills?.length ? ` [skill ${q.skills.join(',')}]` : ''}: ${firstLine(S.questionText(q.text) || q.text, 160)}
 rubric: ${q.expect || (q.answerKey ? '' : '(none stored)')}${q.answerKey ? `${q.expect ? '; ' : ''}the key is ${keyText(q)}` : ''}${q.formKey ? `; ${keyText(q)}` : ''}
 ${m.kind === 'answer' && !auto ? `Grade this answer on its own: post --track ${S.trackOf(q)} --grade <verdict> --grade-of ${m.id} --grade-skill <id>, with short feedback. ` : ''}${auto ? `Graded by the app from your key (${auto.verdict}); feedback, if any, as its own message: post --track ${S.trackOf(q)} (no --grade). ` : ''}${left}${shown + held < 2 ? '. Top it up (post --queue --expect "…", one question per message)' : ''}.)\n`;
    }) || '';
    // replies of yours the app held while the learner worked, shown by this send (journal.js queueState)
    text += extra(() => {
      const qs = S.queueState(J), shown = [...qs.after].filter(([id, by]) => by === m.id).map(([id]) => J.find(e => e.id === id)).filter(e => e?.hold && !e.queue && e.kind === 'message');
      return shown.length ? `(this send showed the learner ${shown.length > 1 ? 'your held replies' : 'your held reply'} ${shown.map(e => `${e.id} [thread ${S.trackOf(e)}${e.question ? ', its question is open now' : ''}]`).join(', ')}, right below it: they read ${shown.length > 1 ? 'those' : 'that'} next)\n` : '';
    }) || '';
    out(text);
    // printed: it is the tutor's now
    { const i = stdoutInfo(); trace(`printed ${m.topic}/${m.id}${m.redelivered ? ' (again)' : ''} ${Buffer.byteLength(text) + 1}b stdout=${i.kind}${i.kind === 'file' ? ` size=${i.size}${i.unlinked ? ' (no name)' : ''}` : ''}`); }
    T.noteDelivered([m], mine);
    held.splice(held.indexOf(m._held), 1);
    try { fs.unlinkSync(m._held.dst); } catch {}
    if (T.isFreshTutorAction(m)) handoff = true;
  }
  // messages for another topic aren't shown: back in the queue, for the session that takes that
  // topic (the UI goes on saying "queued", which is what they are)
  putBack();
  // tell the server the messages were picked up (UI shows "thinking")
  // (a notice that the app was opened on the phone is nothing the learner waits on a reply to)
  const picked = msgs.filter(m => !T.isPhoneOpen(m));
  if (picked.length) await viaServer('POST', '/api/picked', { ids: picked.map(m => `${m.topic}/${m.id}`) }, () => null).catch(() => {});
  const instr = extra(() => T.instructionsChanged(mine));
  if (instr != null) out(`── INSTRUCTIONS CHANGED ── The learner just edited their instructions to every tutor (the "In my own words" section of the profile). They override everything derived; follow them from this reply on:\n${instr ? instr.replace(/^/gm, '  ') : '  (now empty)'}\n`);
  if (mineSess && !mineSess.topic && msgs[0]?.topic) {
    // (still a stand-in only if it is this course's own tutor that could not start)
    const standsIn = mineSess.instead && extra(() => { const Tu = require('../tutors'); return Tu.runs(mineSess, Tu.pick(msgs[0].topic, { flags: mineSess.flags }), mineSess.instead.key); });
    T.writeSession({ ...mineSess, topic: msgs[0].topic, instead: standsIn ? mineSess.instead : undefined });
    const at = new Date(Date.parse(msgs[0].ts || new Date().toISOString()) - 1).toISOString();
    S.appendJournal(msgs[0].topic, [{ role: 'system', kind: 'session', text: standsIn ? T.insteadText(mineSess.instead) : 'Session started', ts: at }]);
    out(`(first message for topic ${msgs[0].topic}: run \`bin/learn resume ${msgs[0].topic}\` before replying${msgs.some(m => m.kind === 'start') ? '; START = new topic, follow docs/bootstrap.md' : ''})`);
  }
  if (other) {
    out(`── TOPIC SWITCH ── The learner is now in topic "${other.topic}"${other.kind === 'start' ? ' (a NEW topic)' : ''}; this session is for "${mineSess.topic}". Don't reply. Instead:
  1. Update "Resume here" in ${mineSess.topic}'s progress.md if anything changed, and \`bin/learn commit "…"\`.${behindStep(mineSess.topic)}
  2. Run \`bin/learn handoff --topic ${other.topic} --reason "topic switch"\`. A fresh tutor picks up ${other.topic} with these messages queued for it.`);
    return;
  }
  // what other agents finished since this session last looked (a visual made ready, a job's report)
  const news = extra(() => T.newsSince(mine, mineSess?.topic || msgs[0]?.topic)) || [];
  if (news.length) out(`── NEW SINCE YOU LAST LOOKED ── Other agents finished this while your session ran; what \`resume\` printed is older:\n${news.map(l => '  - ' + l).join('\n')}\n`);
  // questions the learner added on the Questions page meanwhile: once, after the message and below it in weight
  const qTopic = mineSess?.topic || msgs[0]?.topic, added = extra(() => qTopic ? untoldOwn(qTopic) : []) || [];
  if (added.length) {
    out(`── ${added.length > 1 ? `${added.length} QUESTIONS` : 'A QUESTION'} THE LEARNER ADDED ON THE QUESTIONS PAGE (low priority: reply to the above first; no need to answer now) ──\n${added.map(n => `  ${n.id} "${quote(n.text, 300)}"`).join('\n')}\n${OWN_HOW}\n`);
    extra(() => markTold(qTopic, added));
  }
  // a thread whose question the learner isn't getting to, said when it crosses a step (below)
  for (const x of extra(() => qTopic ? unvisited(S.readJournal(qTopic), new Set(own.map(m => m.id))) : []) || []) out(x);
  // back after hours, in a session that was running all along: `resume` said this to a fresh one only
  if (!handoff && qTopic) { const line = extra(() => backAfterHours(qTopic, own)); if (line) out(line); }
  // still on the last reply: said before the next is written (app/signals.js stillReading; `post` says it after)
  for (const m of own) {
    const u = extra(() => require('../signals').stillReading(m, { J: S.readJournal(m.topic) }));
    if (u) out(`── STILL ON YOUR LAST REPLY ── ${u.said} says it isn't taken in yet${u.prev ? ` (it was ${u.prev} words)` : ''}. Keep this reply short: the one step they are on, in other words or smaller. Nothing new on top; what else you have goes in :::nitty or a later message.`);
  }
  // work for the maintenance agents that the tutor may start (app/autorun.js): once a session, not at every message
  const work = picked.length && !handoff && !after ? extra(() => require('../jobs').tutorLine({ session: mine, once: true })) : null;
  if (work) out(`── WORK FOR THE AGENTS (low priority) ── ${work}\n`);
  const ctx = extra(() => mine && T.contextTokens(mine));
  const turns = !ctx && mineSess ? S.readJournal(mineSess.topic || msgs[0].topic).filter(e => e.role === 'tutor' && e.kind === 'message' && e.ts > mineSess.startedAt).length : 0;
  const hTopic = mineSess?.topic || msgs[0]?.topic;
  if (after) out(`── TOPIC SWITCH AFTER REPLY ── The learner also wrote in topic "${after.topic}"${after.kind === 'start' ? ' (a NEW topic)' : ''} (${elsewhere.map(m => m.id).join(', ')}; not shown here). ${picked.length ? 'Reply to the above first. ' : ''}Then, instead of re-arming wait:
  1. Update "Resume here" in ${mineSess.topic}'s progress.md, and \`bin/learn commit "…"\`.${behindStep(mineSess.topic)}
  2. Run \`bin/learn handoff --topic ${after.topic} --reason "topic switch"\`. A fresh tutor picks up ${after.topic} with those messages queued for it.`);
  else if (handoff) out(HANDOFF_STEPS('The learner asked for a fresh tutor.', hTopic));
  else if (ctx && ctx.tokens >= ctx.limit)
    out(HANDOFF_STEPS(`Your context is at ~${Math.round(ctx.tokens / 1000)}k tokens (handoff threshold ${Math.round(ctx.limit / 1000)}k).${picked.length ? ' Reply to the message above first.' : ''}`, hTopic));
  else if (!ctx && turns >= T.HANDOFF_MESSAGES)
    out(HANDOFF_STEPS(`This session has posted ${turns} messages (handoff after ${T.HANDOFF_MESSAGES} when the context size is unknown).${picked.length ? ' Reply to the message above first.' : ''}`, hTopic));
  else if (!picked.length) out('(no reply: prepare what helps, if anything; then re-run `bin/learn wait` in the background)');
  else {
    const two = msgs.some(m => m.topic && extra(() => S.tracksState(S.readJournal(m.topic)).open));
    out(`(reply: bin/learn post …${two ? ' --track <the message\'s track>' : ''} ; then re-run \`bin/learn wait\` in the background${ctx ? `; context ~${Math.round(ctx.tokens / 1000)}k tokens` : ''})`);
  }
};
// With two threads open, a thread's question can stand while the learner works in the other one:
// on 12-01 thread b's question stood from the morning while thread a took about 80 messages, and
// the review questions held behind it (and the due reviews) never reached the learner (#107).
// `resume` says PASSED OVER (from 3 answers past it, in either thread), but a tutor mid-session
// lives in `wait`. So `wait` says it, once per UNVISITED.answers answers that went past
// the question (in either thread; and the learner's own questions in its thread) and only when it has stood an hour: on the journals of
// 2026-11-26 to 12-04 that is about two lines a day, each about a question that was in fact left.
// -> lines to print
const UNVISITED = { answers: 8, minutes: 60 };
function unvisited(J, fresh) {
  if (!S.tracksState(J).open) return [];
  // as it will be once what is held is shown: a held reply asks nothing either, and now is the
  // moment to add the question, not after the learner has found the thread empty
  J = J.map(e => (e.hold ? { ...e, hold: undefined } : e));
  const qs = S.queueState(J), out = [], stay = stayingIn(J);
  for (const t of ['a', 'b']) {
    if (stay && t !== stay) continue;   // (left standing on purpose, and the tutor was just told so: #327)
    for (const q of [S.pendingQuestion(J, t), ...qs.open.filter(x => S.trackOf(x) === t)]) {
      if (!q) continue;
      // (a review question held by the app counts from the entry that released it)
      const from = J.findIndex(e => e.id === (qs.after.get(q.id) || q.id));
      if (from < 0) continue;
      // their own questions in its thread go past it too: they are in that thread, under it, and ask
      // about something else (human-body 12-20.14: a review in b open 20 h while 11 questions of
      // theirs in b and 3 answers in a went past it, never said, since only answers counted; #286).
      // Replayed on the real journals (2026-12-23): 5 more lines in human-body and 13 in
      // cell-biology (most of them one question passed over for two days, said every 8 more), each
      // about a question that had stood 2 to 37 hours with their messages going past it; three of
      // those were answered within a few messages of the line, which is the line working or a
      // question they were coming back to anyway.
      const past = J.slice(from + 1).filter(e => e.role === 'user' && (e.kind === 'answer' || (e.kind === 'ask' && S.trackOf(e) === t)) && !e.imported && e.replyTo !== q.id);
      const n = past.length, before = n - past.filter(e => fresh.has(e.id)).length, mins = (Date.now() - Date.parse(J[from].ts)) / 60e3;
      if (n < UNVISITED.answers || mins < UNVISITED.minutes || Math.floor(n / UNVISITED.answers) === Math.floor(before / UNVISITED.answers)) continue;
      const asks = past.filter(e => e.kind === 'ask').length, answers = n - asks;
      const own = past.filter(e => e.kind === 'answer' && S.trackOf(e) === t).length, held = qs.held.filter(x => S.trackOf(x) === t).length;
      const went = [answers ? `${answers} answer${answers > 1 ? 's' : ''} (${answers - own} in thread ${t === 'a' ? 'b' : 'a'}${own ? `, ${own} in its own` : ''})` : '', asks ? `${asks} question${asks > 1 ? 's' : ''} of theirs in thread ${t}, under it` : ''].filter(Boolean).join(' and ');
      out.push(`── THREAD ${t.toUpperCase()}: ITS QUESTION IS NOT BEING ANSWERED ── ${q.id}${q.queue ? ' (a review question)' : ''} "${firstLine(S.questionText(q.text) || q.text, 90)}" has been open ${ago(Date.now() - Date.parse(J[from].ts)).replace(/ ago$/, '')}; ${went} went past it${held ? `, and ${held} review question${held > 1 ? 's are' : ' is'} held behind it` : ''}. Reply to the above first. Then settle it: ask it again where the learner is, as a new question (smaller, if its size put them off), or withdraw it (\`bin/learn question withdraw ${q.id} --note "why"\`${held ? ', which lets the held ones through' : ''}), and say so in your next message (docs/method.md, "A question can be passed over").\n`);
    }
  }
  return out;
}
// The first message after a break of hours (AWAY_MS since their last one here), while reviews are due:
// which ones, and how many later-day checks the last week had, so the tutor sees what the rule is for.
// A phone message (it asks for its reviews: PHONE_HOW), a line that is only an instruction and the
// "fresh tutor" button neither get the line nor use the return up: the answer after them does. Silent
// while a prepared review waits for them in the thread they are in, and when they come back with the
// answer to one (that was the cold review). A prepared one stuck in the other thread is named: left
// there it stalls (docs/method.md). -> the line, or null
function backAfterHours(topic, msgs) {
  const J = S.readJournal(topic);
  const turn = e => e.role === 'user' && !e.meta && !e.imported && e.kind !== 'meta' && e.via !== 'phone' && !S.noteOnly(e) && !T.isFreshTutorAction(e) && !T.isPhoneOpen(e);
  const m = msgs.find(x => x.topic === topic && turn({ role: 'user', ...x }));
  if (!m) return null;
  const i = J.findIndex(e => e.id === m.id), prev = (i >= 0 ? J.slice(0, i) : J).findLast(turn);
  const gap = prev ? Date.parse(m.ts || J[i]?.ts) - Date.parse(prev.ts) : 0;
  if (!(gap >= AWAY_MS)) return null;
  if (m.replyTo && J.find(e => e.id === m.replyTo)?.queue) return null;
  const qs = S.queueState(J), t = S.trackOf(m), ready = [...qs.open.filter(e => e.queue), ...qs.held];
  if (ready.some(e => S.trackOf(e) === t)) return null;
  const due = dueReviews(topic); if (!due.length) return null;
  const KEPT = require('../kept'), w = KEPT.lately(KEPT.laterOf(topic, J));
  const kept = w.graded ? ` Of their ${w.graded} graded answers in the last ${KEPT.DAYS} days, ${w.later} ${w.later === 1 ? 'was a' : 'were'} clear later-day check${w.later === 1 ? '' : 's'} (asked half a day or more after the lesson, with nothing taught in the same message)${w.later ? `, ${w.right} fully right` : ''}.` : '';
  return `── BACK AFTER ${ago(gap).replace(/ ago$/, '').toUpperCase()}, ${due.length} REVIEW${due.length > 1 ? 'S' : ''} DUE ── Reply to the above first. Then the next question in the thread they are in is one cold review, before new material (if a question is still open there, once that is answered; if they asked for a recap with a review, that is the one):\n${due.slice(0, 3).map(n => `  ${n.id}${n.skill ? ` [${n.skill}]` : ''} due ${n.due}: ${firstLine(n.text, 140)}`).join('\n')}${due.length > 3 ? `\n  … and ${due.length - 3} more (\`bin/learn note list\`)` : ''}${ready.length ? `\nA prepared review (${ready[0].id}) waits in thread ${S.trackOf(ready[0])}, where they are not: ask that one here instead, as a new question, and withdraw it there.` : ''}\nPick the one that fits, as a new case and another kind of question than the last; no telling just above it. One, then the lesson goes on; close or re-date its note after the grade.${kept}\n`;
}
const TO_TUTOR_HOW = '(The learner began these lines with ">": they are said to you, about how to go on. Act on them from this reply on; don\'t grade them or read them as part of the answer, and the stored answer doesn\'t contain them. A lasting preference about how they want to be taught: write it to ' + path.join(S.LEARNER, 'profile.md') + '. A wish about the app: `bin/learn feedback "…"`.)';
const ASKS_HOW = answer => `(Quote each one in your reply, as a "> " line, and answer it right under its quote: the learner writes in a busy place and has missed answers to their own questions when they were woven into the rest. ${answer ? 'The other lines are their answer to the question it replies to: grade those, not the questions. ' : ''}A question that needs blocks they don't have yet: say so in a line and keep it with \`bin/learn note question\`.)`;
// what the hand-over files still get wrong, for the tutor about to leave them to the next (one line, or nothing)
const behindStep = topic => { try { const l = topic && require('../check').handoverBehind(topic); return l ? `\n     Now: ${l}` : ''; } catch { return ''; } };
const HANDOFF_STEPS = (why, topic) =>`── HANDOFF ── ${why} Then, instead of re-arming wait:
  0. Leave them something to do: when your last reply asked nothing and no thread has an open or queued question (\`bin/learn pending\`), post the next question first, unless they said they are stopping. The fresh tutor posts nothing by itself.
  1. Rewrite progress.md "Resume here" as it stands now: where we are, what you planned next, the learner's current state of mind. Replace what earlier sessions wrote there rather than adding an update on top (history goes in \`bin/learn log\`); keep it under ~4 KB, every tutor start reads it. (The pending question and its rubric come from the journal if you posted it with --expect; reviews/holes/parked and the learner's questions from notes.json.) Update skill summaries if you taught something new.${behindStep(topic)}
  2. \`bin/learn commit "…"\` if there are changes.
  3. Run \`bin/learn handoff\`. A fresh tutor session takes over automatically; the learner sees "switching tutor".`;

commands.handoff = async () => {
  const f = flags(argv, { topic: 'string', reason: 'string', force: 'bool' });
  if (!T.launcherAlive()) die('no bin/learn launcher is running, so nothing can start a fresh tutor. Ask the learner to restart `bin/learn` in a terminal.');
  T.requestHandoff({ reason: f.reason || 'context refresh', topic: f.topic || defaultTopic(), force: !!f.force, by: process.env.LEARN_SESSION || null });
  console.log('handoff requested: this session ends in a moment and a fresh tutor takes over. Do nothing else.');
};

// Claude Code SessionStart hook (matcher "compact"): if a web tutor session was just compacted,
// remind it how the loop works. Prints nothing for any other session.
function readHookInput() { try { return JSON.parse(readStdin() || '{}'); } catch { return {}; } }
commands.hook = () => {
  const input = readHookInput();
  const cur = T.readSession();
  if (!cur || !input.session_id || input.session_id !== cur.id) return;
  console.log(`You are the web tutor started by bin/learn (session ${cur.id}); your context was just compacted.
Before anything else: re-read docs/protocol.md (the loop), run \`bin/learn resume${cur.topic ? ' ' + cur.topic : ''}\`, and make sure \`bin/learn wait\` is running in the background (start it if unsure — a stale one exits by itself).
Then consider \`bin/learn handoff\` after your next reply: a fresh session is cleaner than a compacted one.`);
};

module.exports = { commands };
