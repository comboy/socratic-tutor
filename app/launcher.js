// `bin/learn [topic]`: start the web server, open the browser, and supervise the tutor agent.
//
// The launcher runs the agent (Claude Code by default, see app/agent.js) in this terminal and keeps
// a record of the session in state/session.json. When a handoff is requested (state/handoff.json:
// by the tutor itself when its context gets large or the learner switches topic, or by the
// learner's "Fresh tutor" button), it stops that session and starts a new one with a handoff
// prompt. The new tutor rebuilds its picture with `bin/learn resume`, so the learner just sees
// "switching tutor" for a few seconds.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { randomUUID } = require('crypto');
const S = require('./store');
const T = require('./session');
const { agent, agentEnv, modelFor } = require('./agent');
const { api, serverInfo, serverUp, openBrowser } = require('./client');
const Acc = require('./access');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const BIN = path.join(S.CODE, 'bin', 'learn');
// Paths in prompts: relative to the tutor's cwd (the code checkout) where possible.
const rel = p => { const r = path.relative(S.CODE, p); return r.startsWith('..') ? p : r; };
const bin = rel(BIN);

// quick: the previous session was stopped without being asked to write its hand-over notes (the
// learner's "Fresh tutor", a stuck tutor, the watchdog). A: the agent (another CLI than Claude may
// have no way to run a command in the background).
function prompts(kind, topic, url, prevTokens, { quick = false, A = null } = {}) {
  const read = `Read docs/protocol.md (the loop, the commands and the bookkeeping) and docs/method.md (how to teach).`;
  const quiet = `Keep terminal output minimal: everything the learner should read goes through \`${bin} post\`.`;
  // the learner's language and audience (config.json): said in the first prompt, so even the first words posted are right
  const who = S.learnerBrief() ? `\n${S.learnerBrief()}` : '';
  const fg = A && A.name !== 'claude' ? `\nWherever the docs say to run \`${bin} wait\` in the background: if your shell tool can't run a command in the background and come back to you when it ends, run it in the foreground. It returns when the learner writes, however long that takes; then reply and run it again.${A.waitHint ? ' ' + A.waitHint : ''}` : '';
  if (kind === 'resume') return `The learning web UI was restarted (${url}). Re-read docs/protocol.md if you need to, then re-arm the listener: run \`${bin} wait\` in the background, and continue the tutoring loop.${fg}`;
  if (kind === 'handoff' && topic) return `Web tutoring mode, HANDOFF. You replace a previous tutor session for this learner that was ended ${quick ? 'at once (the learner asked for a fresh tutor, or it had stopped answering)' : `to free up context${prevTokens ? ` (it had used ~${Math.round(prevTokens / 1000)}k tokens)` : ''} or to switch topic`}. The learner is in the browser at ${url} and should notice as little as possible.
${read} ${quiet}
Topic: ${topic}. Run \`${bin} resume ${topic}\`: it prints ${quick ? 'the hand-over notes (the previous tutor did not update them: when they are older than its session, `resume` says so and shows that session\'s messages instead)' : 'the notes the previous tutor just saved'}, the skill tree, the pending question with its rubric, open notes and the last messages. Use \`${bin} grep\`/\`show\` for anything older.
Do NOT greet, recap or post anything now, with one exception: when \`resume\` says NOTHING IS WAITING FOR THE LEARNER and that they are here, post the next step it asks for. Messages the old tutor didn't answer are already queued for you. Just start \`${bin} wait\` in the background and continue the loop when it returns.${quick ? ` Once you have replied to what is waiting, bring "Resume here" in progress.md up to date as part of your bookkeeping (docs/protocol.md, "Topic switch and handoff").` : ''}${fg}${who}`;
  // fresh start: idle until the learner sends something. The browser decides which topic (and
  // whether they want a recap: the "welcome back" bar sends an action); the tutor loads a topic
  // only when a message for it arrives.
  return `Web tutoring mode, started by bin/learn. The learner is in the browser at ${url}${S.listTopics().length ? '' : '; there are no topics yet, they create one there'}.
${read} ${quiet}
Start \`${bin} wait\` in the background now and post nothing until the learner writes. When a message arrives, \`wait\` says which topic it is for: run \`${bin} resume <topic>\` first (once per topic), then reply. A START message means a new topic: follow docs/bootstrap.md.${fg}${who}`;
}

async function ensureServer() {
  const up = await serverInfo();
  if (up?.foreign) throw new Error(`port ${S.PORT} is taken by another learn server, serving ${up.home} (a demo or test run?). Stop it, or start this one on another port: LEARN_PORT=4750 bin/learn`);
  if (up) return false;
  S.ensureDir(S.STATE);
  const log = fs.openSync(path.join(S.STATE, 'server.log'), 'a');
  const server = spawn(process.execPath, [BIN, 'serve'], { detached: true, stdio: ['ignore', log, log], env: process.env });
  server.unref();
  for (let i = 0; i < 50 && !(await serverUp()); i++) await sleep(100);
  if (!(await serverUp())) throw new Error('server failed to start, see state/server.log');
  return true;
}

async function browserConnected(waitMs) {
  const t0 = Date.now();
  for (;;) {
    const st = await api('GET', '/api/status').catch(() => null);
    if (st?.clients > 0) return true;
    if (Date.now() - t0 >= waitMs) return false;
    await sleep(250);
  }
}

// The agent's arguments with the ones typed after `bin/learn --` put before the prompt, and before
// the flag that introduces it: `-i <prompt>` (gemini, agy) must stay together, and what follows
// Claude's `--` is no longer read as an option.
function withExtra(args, extra, prompt) {
  if (!extra.length) return args;
  let at = args.findLastIndex(a => a.includes(prompt));
  if (at < 0) at = args.length;
  if (at && args[at - 1].startsWith('-')) at--;
  return [...args.slice(0, at), ...extra, ...args.slice(at)];
}

// Resolves with { exit: code } when the agent exits on its own, or { handoff } when one is requested.
function runOnce(cmd, args, env) {
  const child = spawn(cmd, args, { stdio: 'inherit', cwd: S.CODE, env });
  const done = new Promise(resolve => {
    let timer = null, watcher = null;
    const finish = v => { clearInterval(timer); try { watcher?.close(); } catch {} resolve(v); };
    const check = () => { const h = T.readHandoff(); if (h) finish({ handoff: h, child }); };
    try { watcher = fs.watch(S.STATE, (_e, f) => { if (f === 'handoff.json') setTimeout(check, 50); }); } catch {}
    timer = setInterval(check, 1000);
    // a tutor may exit right after asking for a handoff: that's still a handoff
    child.on('exit', (code, signal) => { const h = T.readHandoff(); finish(h ? { handoff: h } : { exit: code ?? 0, signal }); });
    child.on('error', e => finish({ error: e }));
  });
  return { child, done };
}

async function stop(child) {
  if (child.exitCode != null || child.signalCode != null) return;   // (gone already: killed by a signal, exitCode stays null)
  const exited = new Promise(r => child.once('exit', r));
  child.kill('SIGTERM');
  if (await Promise.race([exited.then(() => true), sleep(5000).then(() => false)])) return;
  child.kill('SIGKILL');
  await exited;
}

// How the agent's end is read. Quitting it in its terminal (its own exit command, Ctrl+C) ends
// `bin/learn` and the server it started, as always. Killed by a signal nobody here sends to end it
// (the out-of-memory killer's SIGKILL, a segfault, an abort) after it ran a while, it crashed: a
// fresh tutor takes over, as after the watchdog's restart, a few times at most. Any other way out
// after a while (an exit code that isn't 0) may be a crash or the agent's own way of quitting
// (per agent; docs/roadmap.md): the launcher ends, but the server stays, so the open page keeps
// working and says the tutor is offline, instead of "No connection" mid-lesson (feedback #16 of
// 2026-12-21: a crashed fake tutor took the test server down, and a real one would have too).
const CRASH_SIGNALS = new Set(['SIGKILL', 'SIGSEGV', 'SIGABRT', 'SIGBUS', 'SIGILL', 'SIGFPE', 'SIGTRAP', 'SIGSYS']);
const QUIT_SIGNALS = new Set(['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT', 'SIGPIPE']);
// a CLI that catches one of those and exits with the shell's code for it (130 for Ctrl+C) quit too
const QUIT_CODES = new Set([...QUIT_SIGNALS].map(n => 128 + os.constants.signals[n]));
const SETTLED_MS = () => Number(process.env.LEARN_AGENT_SETTLED_MS) || 30e3;   // (shorter in tests)
const CRASH_RESTARTS = 3, CRASH_WINDOW_MS = 10 * 60e3;

// agentName / modelName: `bin/learn --agent codex --model …`, this run only (config.json "tutorAgent" / "tutorModel" otherwise)
async function start({ topic: openTopic, resume, open = true, claudeArgs = [], agentName = null, modelName = null }) {
  agent('tutor', agentName);   // (a wrong --agent stops here, before anything starts)
  S.ensureHome();
  const startedServer = await ensureServer();
  const url = `${Acc.localUrl()}/${openTopic ? '#/' + openTopic : ''}`;
  // reachable from other machines (--host): this is likely a server with no screen, and the link
  // that works from elsewhere is the one with the token, so print it instead of opening a browser
  if (Acc.OPEN) open = false;
  // the tutor starts idle and adopts a topic when a message arrives (`-c` keeps the old session's)
  let topic = resume ? (T.readSession()?.topic || null) : null;
  // Open a tab only if the app isn't open already. Each `bin/learn` used to open one, and stacked
  // tabs are how a browser runs out of connections to the server (web/js/app.js, "live updates").
  // After a fresh server start, open tabs need a moment to reconnect.
  const already = open && await browserConnected(startedServer ? 2500 : 0);
  console.log(`learn: ${url}${already ? '  (already open in your browser)' : open && !openBrowser(url) ? '  (open it in your browser)' : ''}`);
  if (Acc.OPEN) for (const l of Acc.remoteLines()) console.log('learn: ' + l);
  // messages a tutor picked up but never answered (it was stopped, it crashed) go back in the
  // queue, so the new tutor answers them instead of them sitting unanswered in the thread
  // (a `wait` left over from a killed tutor would claim them for nobody: stop it first)
  T.killListeners();
  for (const t of S.listTopics()) {
    const lost = T.requeueUnanswered(t, 24 * 3600e3);
    if (lost.length) console.log(`learn: ${lost.length} unanswered message(s) in ${t} queued for the tutor`);
  }
  process.on('SIGINT', () => {});            // Ctrl+C belongs to the agent
  let current = null, stopping = false;
  // keepServer: the agent ended in a way that may not be the learner's quit (above): the page stays
  const shutdown = async (code, signal, { keepServer = false } = {}) => {
    stopping = true;
    T.clearHandoff();
    if (signal && current) await stop(current);        // we were killed: take the tutor down with us
    T.killListeners();
    // the server may have restarted itself (after a code change), so ask it rather than kill a pid
    if (startedServer && !keepServer) await api('POST', '/api/shutdown').catch(() => {});
    process.exit(code);
  };
  process.on('SIGTERM', () => shutdown(143, true));
  process.on('SIGHUP', () => shutdown(129, true));
  // started by another process that must outlive us (bin/learn demo): stop when it's gone
  const parent = Number(process.env.LEARN_PARENT_PID) || 0;
  if (parent) setInterval(() => { try { process.kill(parent, 0); } catch { shutdown(129, true); } }, 2000).unref();
  // or when its checkout or data home is deleted (an agent's worktree, a temp copy: #267), seen twice
  let vanished = 0;
  S.vanished();   // (takes the data home's identity now)
  setInterval(() => { if (!S.vanished()) vanished = 0; else if (++vanished >= 2) shutdown(129, true); }, Number(process.env.LEARN_GONE_CHECK_MS) || 60e3).unref();

  // the server must outlive anything that kills it (a crash, a restart into code that dies on
  // load): if it's gone at two checks in a row (a normal restart takes under a second), start it again
  let misses = 0;
  setInterval(async () => {
    if (await serverUp()) { misses = 0; return; }
    if (++misses < 2) return;
    misses = 0;
    // (nothing printed: the terminal belongs to the agent's interface now; server.log has it)
    try { await ensureServer(); } catch {}
  }, 5000).unref();

  T.clearHandoff();
  const crashes = [];
  const prev = T.readSession();
  let kind = resume && agent('tutor', agentName).sessions ? 'resume' : 'fresh', prevTokens = null, quick = false;
  for (;;) {
    // The agent and its model, read again for every fresh tutor: a change to config.json
    // ("tutorAgent", "tutorModel"; app/agent.js) takes effect at the next "Fresh tutor". --agent /
    // --model given to bin/learn win for this run; a --model after `bin/learn --` wins over all.
    let A; try { A = agent('tutor', agentName); } catch (e) { console.error('learn: ' + e.message); return shutdown(1); }
    const id = kind === 'resume' && prev?.id ? prev.id : randomUUID();
    const model = claudeArgs.includes('--model') || claudeArgs.includes('-m') ? null : modelName || modelFor('tutor', A);
    // env: what the agent's environment adds (a CLI whose commands may not inherit it sets it its own way: app/agent.js, codexEnv)
    const env = { LEARN_SESSION: id };
    const prompt = prompts(kind, topic, url, prevTokens, { quick, A });
    const args = withExtra(A.interactive({ kind, id, resumeId: prev?.id, model, env, prompt }), claudeArgs, prompt);
    // (which agent and model, for the divider's tooltip in the thread: the model asked for, or the agent's own default when it says)
    const runs = model || (A.name === 'claude' ? null : A.modelOf?.({}) || null);
    if (topic) S.appendJournal(topic, [{ role: 'system', kind: 'session', text: kind === 'handoff' ? 'Fresh tutor took over' : 'Session started', ...(kind === 'handoff' ? { handoff: true } : {}), agent: A.name, ...(runs ? { model: runs } : {}) }]);
    if (stopping) return;   // a quit that came while a handoff was under way: no new agent to orphan
    const startedAt = Date.now();
    const run = runOnce(A.cmd(), args, agentEnv(env, A));
    current = run.child;
    T.writeSession({ id, launcherPid: process.pid, claudePid: run.child.pid, agent: A.name, topic, kind, startedAt: new Date().toISOString(), prevTokens, ...(model ? { model } : {}), ...(quick ? { quick: true } : {}) });
    const r = await run.done;
    if (r.error) {
      console.error(`learn: could not start ${A.cmd()}: ${r.error.message}` + (r.error.code === 'ENOENT'
        ? `\n${A.cmd()} isn't on your PATH. Install it (Claude Code: https://claude.com/claude-code), or set "agent" in ${path.join(S.ROOT, 'config.json')} to another CLI agent (docs/formats.md, "config.json").` : ''));
      return shutdown(1);
    }
    const settled = Date.now() - startedAt >= SETTLED_MS();
    if (!r.handoff && !stopping && settled) {
      const recent = crashes.filter(t => Date.now() - t < CRASH_WINDOW_MS);
      if (CRASH_SIGNALS.has(r.signal) && recent.length < CRASH_RESTARTS) {
        crashes.push(Date.now());
        console.error(`\nlearn: the agent (${A.cmd()}) was killed (${r.signal}), not quit: a fresh one takes over.`);
        r.handoff = { reason: `the agent was killed (${r.signal})`, force: true };
      } else if (r.signal ? !QUIT_SIGNALS.has(r.signal) : r.exit && !QUIT_CODES.has(r.exit)) {
        console.error(`\nlearn: the agent (${A.cmd()}) stopped (${r.signal || 'exit ' + r.exit}). The app stays open in the browser, without a tutor: run \`${bin}\` again to start one.`);
        return shutdown(r.exit || 1, false, { keepServer: true });
      }
    }
    // killed by a crash signal within seconds (a fresh tutor out of memory again): no restart loop,
    // but the app stays open and says so, as for an error later on
    if (!r.handoff && !stopping && !settled && CRASH_SIGNALS.has(r.signal)) {
      console.error(`\nlearn: the agent (${A.cmd()}) was killed (${r.signal}) right after starting. The app stays open in the browser, without a tutor: run \`${bin}\` again to start one.`);
      return shutdown(1, false, { keepServer: true });
    }
    if (!r.handoff) {
      // gone within seconds with an error: it never got going, so say what usually causes that
      if (r.exit && !settled) console.error(`\nlearn: the agent (${A.cmd()}) stopped right after starting (exit ${r.exit}). Its message is above.
Common causes: not logged in (run \`${A.cmd()}\` once), or the permission mode isn't available on this account
(set "tutorPermissionMode": "acceptEdits" in ${path.join(S.ROOT, 'config.json')}; docs/formats.md, "config.json").
\`bin/learn doctor\` checks the rest, or open a coding agent here and ask it to read docs/setup.md.`);
      return shutdown(r.exit);
    }

    // ---- handoff: let the tutor's last tool call return, stop it, start a fresh one
    let h = r.handoff;
    // "Fresh tutor" (idle): wait until the tutor is between replies, so no reply or bookkeeping of
    // its is cut: listening again, and (when its activity can be read) quiet for 20 s with its
    // transcript's last line its own (not a tool's result it is still answering: writing a term
    // page is one silent block of up to a minute), or quiet for 90 s whatever the last line. A
    // tutor re-arms `wait` right after posting and does its bookkeeping after that. At most three
    // minutes: a tutor that never gets there is stuck. A message it picks up meanwhile is
    // answered by it, or requeued below. (The 2026-12-10 review: 20 s of quiet alone cut term pages.)
    const quietMs = Number(process.env.LEARN_FRESH_QUIET_MS) || 20e3;
    // A "Restart now" meanwhile (the popover, the watchdog, a direct POST: handoff.json rewritten
    // with force) ends the wait: it was ignored until the three minutes were up (review, #241).
    if (h.idle) for (const until = Date.now() + 180e3; Date.now() < until && run.child.exitCode == null && run.child.signalCode == null;) {
      const now = T.readHandoff();
      if (now?.force) { h = now; break; }
      const quiet = (() => { const t = T.lastActivity(id); if (t == null) return true; const s = Date.now() - t; return s > quietMs * 4.5 || (s > quietMs && T.answering(id) !== true); })();
      if (quiet && T.listeners().some(l => l.session === id)) break;
      await sleep(500);
    }
    prevTokens = T.contextTokens(id)?.tokens || null;
    // stopped without being asked to write its notes: the next tutor is told (prompts above), and `resume` shows what came after them
    quick = !!(h.force || h.idle);
    if (!h.force && !h.idle) await sleep(1500);
    await stop(run.child);
    T.killListeners();
    if (h.topic && S.listTopics().includes(h.topic)) topic = h.topic;
    // every topic: a batch can hold messages for two (a topic switch answers neither)
    const lost = S.listTopics().flatMap(t => T.requeueUnanswered(t));
    T.clearHandoff();
    process.stdout.write(`\n\x1b[2m── learn: fresh tutor session (${h.reason || 'handoff'}${prevTokens ? `, previous context ~${Math.round(prevTokens / 1000)}k tokens` : ''}${lost.length ? `, ${lost.length} message(s) requeued` : ''}) ──\x1b[0m\n\n`);
    kind = 'handoff';
  }
}

module.exports = { start, prompts, withExtra };
