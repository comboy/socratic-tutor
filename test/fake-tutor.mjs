#!/usr/bin/env node
// Stands in for `claude` (LEARN_CLAUDE=test/fake-tutor.mjs) in tests and `bin/learn demo`.
// It follows the real protocol (bin/learn wait / post / handoff), so the launcher, server and UI
// are exercised end to end. Behaviour:
//   - starts idle and posts nothing until the learner writes (like the real tutor)
//   - every learner message gets an "Echo" reply with a new question; answers get graded (not a
//     pick the app graded already from the question's key; the answer replied to, named with
//     --grade-of when a later one came meanwhile); a command that refuses is logged ("refused"),
//     never the end of the fake tutor;
//     a META message (About the app) gets an "Echo (meta)" reply posted with --meta, no question
//   - a message that was only an instruction to the tutor (`wait` prints it as INSTRUCTION) gets
//     a "Noted (instruction)" reply without a question
//   - the phone's "phone: …" buttons: thread b (opened if need be) gets two queued review
//     questions, or a short reading
//   - a message containing STALL-ONCE is left unanswered the first time (simulates a stuck tutor)
//   - CRASH-ONCE: the first time, the fake tutor kills itself with SIGKILL (as the out-of-memory
//     killer would); FAKE-EXIT-<n>: it exits with code n (a crash, or an agent's own way out)
//   - FAKE-NOREPLY: no reply, back to listening (a message handled without a lesson post, or one
//     whose `wait` output never reached the tutor); answered when `wait` delivers it again.
//     FAKE-NEVER: never answered, however often it comes
//   - FAKE_FIRST_REPLY_MS: that long over its first message (a tutor reading its guides)
//   - writes a fake Claude transcript with growing token usage, so the context meter and the
//     automatic handoff can be tested (CLAUDE_CONFIG_DIR must point somewhere disposable)
//   - when `wait` prints a HANDOFF block: replies if needed, then runs `bin/learn handoff`;
//     on a TOPIC SWITCH block it hands off to the new topic without replying
//   - `-p <prompt>` (a background job): prints a fake report and exits; with `--output-format
//     stream-json` (how app/agent.js runs Claude Code headless) as events like Claude Code's: a few
//     steps (one in a subagent, one Bash command with a secret in it that must not reach the
//     progress log), a line of its own (`away log`), and the report as the `result` event
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

// headless job run (bin/learn away): `-p <prompt> …`. Print a report and exit.
if (process.argv[2] === '-p') {
  const name = (process.argv[3].match(/background job \("([\w-]+)"\)/) || [])[1] || '?';
  // linger: FAKE_JOB_SECONDS, or state/fake-job-seconds in the data home (tests set it mid-run)
  let secs = Number(process.env.FAKE_JOB_SECONDS || 0);
  try { secs = Number(fs.readFileSync(path.join(process.env.LEARN_HOME, 'state', 'fake-job-seconds'), 'utf8')) || secs; } catch {}
  if (process.env.LEARN_HOME) try { fs.writeFileSync(path.join(process.env.LEARN_HOME, 'state', `fake-job-${name}.txt`), process.argv[3]); } catch {}
  if (process.env.LEARN_HOME) try { fs.writeFileSync(path.join(process.env.LEARN_HOME, 'state', `fake-job-${name}.args.json`), JSON.stringify(process.argv.slice(4))); } catch {}
  // state/fake-job-did ("<job> <what>"): record a kind of work as done the way a maintenance session does (`away did`)
  if (process.env.LEARN_HOME) try { const d = fs.readFileSync(path.join(process.env.LEARN_HOME, 'state', 'fake-job-did'), 'utf8').trim().split(' '); execFileSync(process.execPath, [path.resolve(path.dirname(new URL(import.meta.url).pathname), '../bin/learn'), 'away', 'did', ...d], { env: process.env }); } catch {}
  // FAKE_JOB_REPORT: the job's last message, as given (a run whose turn ended early)
  const report = process.env.FAKE_JOB_REPORT || `# Fake ${name} report\n\nThe fake agent ran the ${name} job and changed nothing.`;
  if (process.argv.includes('stream-json')) {
    const ev = o => process.stdout.write(JSON.stringify({ session_id: 'fake', ...o }) + '\n');
    const said = (content, parent = null) => ev({ type: 'assistant', parent_tool_use_id: parent, message: { role: 'assistant', content } });
    ev({ type: 'system', subtype: 'init', model: 'fake-model', cwd: process.cwd(), tools: [] });
    said([{ type: 'thinking', thinking: 'hidden' }, { type: 'text', text: 'Looking at what is waiting.\nSecond line, not logged.' }]);
    said([{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'curl -H "Authorization: SECRET-TOKEN-123" x', description: 'Check the feedback queue' } }]);
    ev({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'SECRET-TOKEN-123 output' }] } });
    said([{ type: 'tool_use', id: 'tu2', name: 'Agent', input: { description: 'builder: feedback items', subagent_type: 'general-purpose', prompt: 'do the work' } }]);
    ev({ type: 'system', subtype: 'task_started', tool_use_id: 'tu2', description: 'builder: feedback items', is_backgrounded: false });
    said([{ type: 'tool_use', id: 'tu3', name: 'Edit', input: { file_path: path.join(process.cwd(), 'app', 'jobs.js'), old_string: 'SECRET-TOKEN-123', new_string: 'x' } }], 'tu2');
    // a helper's shell command that runs on: a task whose description is the command itself
    said([{ type: 'tool_use', id: 'tu4', name: 'Bash', input: { command: 'serve --key SECRET-TOKEN-123', run_in_background: true } }], 'tu2');
    ev({ type: 'system', subtype: 'task_started', tool_use_id: 'tu4', task_type: 'local_bash', description: 'serve --key SECRET-TOKEN-123' });
    ev({ type: 'system', subtype: 'task_notification', tool_use_id: 'tu4', status: 'completed' });
    try { execFileSync(process.execPath, [path.resolve(path.dirname(new URL(import.meta.url).pathname), '../bin/learn'), 'away', 'log', 'Merged the fake branch'], { env: process.env }); } catch {}
    setTimeout(() => {
      ev({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu2', content: [{ type: 'text', text: 'done' }] }] } });
      said([{ type: 'text', text: report }]);
      ev({ type: 'result', subtype: 'success', is_error: false, duration_ms: secs * 1000 + 300, num_turns: 5, result: report });
      process.exit(0);
    }, secs * 1000);
  } else setTimeout(() => { console.log(report); process.exit(0); }, secs * 1000);
} else {
const BIN = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../bin/learn');
const HOME = process.env.LEARN_HOME;
const SESSION = process.env.LEARN_SESSION;
const prompt = process.argv[process.argv.length - 1] || '';
const isHandoff = /HANDOFF/.test(prompt);
const STEP = Number(process.env.FAKE_TOKENS_PER_TURN || 30000);
const log = (o) => { if (HOME) fs.appendFileSync(path.join(HOME, 'state', 'fake-claude.log'), JSON.stringify({ pid: process.pid, session: SESSION, at: new Date().toISOString(), ...o }) + '\n'); };
log({ args: process.argv.slice(2), handoff: isHandoff });

// ---- fake transcript (only where tests asked for a disposable CLAUDE_CONFIG_DIR)
let tokens = 20000;
const tdir = process.env.CLAUDE_CONFIG_DIR && SESSION ? path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'fake') : null;
function turn() {
  if (!tdir) return;
  tokens += STEP;
  fs.mkdirSync(tdir, { recursive: true });
  fs.appendFileSync(path.join(tdir, SESSION + '.jsonl'), JSON.stringify({ type: 'assistant', sessionId: SESSION,
    message: { model: 'fake-tutor', usage: { input_tokens: 5, cache_read_input_tokens: tokens - 105, cache_creation_input_tokens: 0, output_tokens: 100 } } }) + '\n');
}

const hang = () => new Promise(() => setInterval(() => {}, 1 << 30));   // a bare pending promise lets node exit
const run = (args, input) => execFileSync(process.execPath, [BIN, ...args], { input, env: process.env, encoding: 'utf8' });
const post = (text, extra = []) => { turn(); return run(['post', ...extra], text); };

let waiter = null;
const quit = () => { try { waiter?.kill('SIGTERM'); } catch {} process.exit(0); };
process.on('SIGTERM', quit);
process.on('SIGINT', quit);
process.on('SIGHUP', quit);

function wait() {
  return new Promise(resolve => {
    let out = '';
    waiter = spawn(process.execPath, [BIN, 'wait'], { env: process.env });
    waiter.stdout.on('data', d => { out += d; });
    waiter.on('exit', () => { waiter = null; resolve(out); });
  });
}
function parse(out) {
  const msgs = [];
  // (the text ends where `wait`'s notes about it begin: a reply of ours must not quote a rubric)
  const re = /^── (\w+)  id=(\S+)  topic=(\S+)(.*?) ──\n([\s\S]*?)(?=^── |\(reply:|^\((?:answers|about) review-queue|^\(first message for topic |$(?![\s\S]))/gm;
  let m;
  while ((m = re.exec(out))) msgs.push({ kind: m[1].toLowerCase(), id: m[2], topic: m[3], extra: m[4].trim(), text: m[5].trim() });
  return msgs.filter(x => x.kind !== 'handoff');
}
const stalled = (f = 'fake-stalled') => { try { return new Set(fs.readFileSync(path.join(HOME, 'state', f), 'utf8').split('\n')); } catch { return new Set(); } };

// The grade for the answer being replied to. post's default grades the thread's latest answer,
// which is this one unless the learner wrote another since or `question reopen` made the latest a
// remark: then post refuses (feedback #16 of 2026-12-21: an answer left from an earlier test,
// answered after the next test reopened a remark), so this one is named, as a tutor replying to it
// would. A remark itself is not graded.
let S = null;
function gradeArgs(m, tr) {
  const how = ['--grade', 'correct', '--note', 'fake tutor grades everything correct'];
  try {
    S ||= createRequire(import.meta.url)('../app/store.js');
    if (S.readJournal(m.topic).find(e => e.id === m.id)?.remark) return [];
    const latest = S.lastEntry(e => e.topic === m.topic && e.role === 'user' && e.kind === 'answer' && (!tr || S.trackOf(e) === tr), [m.topic]);
    return latest?.id === m.id ? how : [...how, '--grade-of', m.id];
  } catch { return how; }
}

async function main() {
  for (;;) {
    const out = await wait();
    if (/replaced by a newer one/.test(out)) { log({ event: 'stale-wait' }); await hang(); }
    const msgs = parse(out);
    if (/INSTRUCTION|ATTACHED|QUESTIONS OF THEIR OWN|ON THE PHONE|BACK AT THE COMPUTER|STAYING IN|GRADED BY THE APP|I DON'T KNOW|WHAT THAT COMES TO/.test(out)) log({ event: 'waited', out });   // what `wait` printed, for the tests of the "> to the tutor" lines of attached files, of the "?" lines and of a pick the app graded
    const handoff = /── HANDOFF ──/.test(out);
    if (msgs.length && process.env.FAKE_FIRST_REPLY_MS) { await new Promise(r => setTimeout(r, Number(process.env.FAKE_FIRST_REPLY_MS))); delete process.env.FAKE_FIRST_REPLY_MS; }
    const sw = out.match(/── TOPIC SWITCH ──.*?handoff --topic (\S+)/s);
    if (sw) { log({ event: 'topic-switch', to: sw[1] }); run(['handoff', '--topic', sw[1], '--reason', 'topic switch']); await hang(); }
    // A command that refuses (post, track) is logged and the next message answered: thrown, it
    // ended this process, and the launcher took the test server down with it (feedback #16)
    for (const m of msgs) try {
      if (m.kind === 'action' && m.text.startsWith('fresh tutor')) continue;
      if (/STALL-ONCE/.test(m.text) && !stalled().has(m.id)) {
        fs.appendFileSync(path.join(HOME, 'state', 'fake-stalled'), m.id + '\n');
        log({ event: 'stalling', id: m.id });
        await hang();                                   // stuck until killed
      }
      if (/CRASH-ONCE/.test(m.text) && !stalled('fake-crashed').has(m.id)) {
        fs.appendFileSync(path.join(HOME, 'state', 'fake-crashed'), m.id + '\n');
        log({ event: 'crashing', id: m.id });
        process.kill(process.pid, 'SIGKILL');
      }
      const exit = m.text.match(/FAKE-EXIT-(\d+)/);
      if (exit) { log({ event: 'exiting', id: m.id, code: Number(exit[1]) }); try { waiter?.kill('SIGTERM'); } catch {} process.exit(Number(exit[1])); }
      // FAKE-NOREPLY: handled without a lesson message (like a thread switch): straight back to wait
      // (a message handed over again is answered: the tutor is told to; FAKE-NEVER isn't, even then)
      if (/FAKE-NEVER/.test(m.text) || (/FAKE-NOREPLY/.test(m.text) && !/DELIVERED AGAIN/.test(m.extra))) { log({ event: 'noreply', id: m.id, head: m.extra }); continue; }
      // only an instruction ("> shorter please"): acknowledged, no new question, nothing to grade
      if (m.kind === 'instruction') { post(`Noted (instruction): ${m.text.split('\n')[0].slice(0, 200)}`, ['--topic', m.topic]); log({ event: 'replied', id: m.id, head: m.extra }); continue; }
      if (m.kind === 'meta') { post(`Echo (meta): ${m.text.slice(0, 300)}`, ['--topic', m.topic, '--meta']); log({ event: 'replied', id: m.id, meta: true, head: m.extra }); continue; }
      // two threads: reply in the message's thread (`wait` prints track=…); FAKE-OPEN-TRACKS opens them
      const tr = (m.extra.match(/track=(a|b)/) || [])[1];
      if (/two threads: on/.test(m.text)) {
        run(['track', '--topic', m.topic, 'open', 'Main thread', 'Side thread']);
        post(`Echo (${m.kind}): ${m.text.slice(0, 300)}`, ['--topic', m.topic, '--track', 'a', '--force']);
        post(`Second thread opens here.\n\n:::question\nFake thread-b question?\n:::`, ['--topic', m.topic, '--track', 'b']);
        log({ event: 'replied', id: m.id, head: m.extra }); continue;
      }
      if (/two threads: off/.test(m.text)) {
        run(['track', '--topic', m.topic, 'close']);
        post(`Echo (${m.kind}): back to one thread`, ['--topic', m.topic, '--force']);
        log({ event: 'replied', id: m.id, head: m.extra }); continue;
      }
      // the phone's buttons (web/js/learn-welcome.js PHONE_ASKS): its line is thread b, opened for it if it
      // isn't; reviews come as a queue there (shown one at a time), reading as one message
      if (/^phone: /.test(m.text)) {
        // (and prepares a moment after opening it, as a tutor does: the tabs say where it writes)
        if (!tr) { run(['track', '--topic', m.topic, 'open', 'Main thread', 'On the phone']); await new Promise(r => setTimeout(r, 1500)); }
        if (/^phone: review/.test(m.text)) {
          post('Two review questions for the phone, one at a time.', ['--topic', m.topic, '--track', 'b', '--force']);
          for (const n of [1, 2]) post(`:::question\nFake phone review ${n}?\n:::`, ['--topic', m.topic, '--track', 'b', '--queue', '--expect', 'anything']);
        } else post('Fake reading for the phone: a short piece off the main line.', ['--topic', m.topic, '--track', 'b', '--force']);
        log({ event: 'replied', id: m.id, head: m.extra }); continue;
      }
      // FAKE-DELAY-<ms>: wait before replying (a slow tutor, for the two-thread switch)
      const delay = Number((m.text.match(/FAKE-DELAY-(\d+)/) || [])[1] || 0);
      if (delay) await new Promise(r => setTimeout(r, delay));
      // (a pick the app graded from the question's --key: not graded again, as `wait` says; chosen
      // now, after any delay: the journal is what post will see)
      const grade = m.kind === 'answer' && !/graded by the app/.test(m.extra) ? gradeArgs(m, tr) : [];
      post(`Echo (${m.kind}): ${m.text.slice(0, 300)}\n\n:::question\nFake follow-up question after ${m.id}?\n:::`, ['--topic', m.topic, ...grade, ...(tr ? ['--track', tr] : [])]);
      log({ event: 'replied', id: m.id, head: m.extra });
    } catch (e) {
      const why = String(e.stderr || e.message).trim().split('\n').slice(-3).join(' ');
      log({ event: 'refused', id: m.id, error: why });
      console.error(`fake tutor: replying to ${m.id} failed: ${why}`);
    }
    // messages waited in another topic too: this topic's are answered (above), now switch
    const then = out.match(/── TOPIC SWITCH AFTER REPLY ──.*?handoff --topic (\S+)/s);
    if (then) { log({ event: 'topic-switch-after-reply', to: then[1] }); run(['handoff', '--topic', then[1], '--reason', 'topic switch']); await hang(); }
    if (handoff) { log({ event: 'handoff' }); run(['handoff', '--reason', 'fake tutor handoff']); await hang(); }
  }
}
main().catch(e => { log({ error: e.message }); console.error(e); process.exit(1); });
}
