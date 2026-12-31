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
const { agent, agentEnv, fitEffort } = require('./agent');
const Tu = require('./tutors');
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

// without the --model typed after `bin/learn --` (as two words or `--model=x`): a model chosen in the app comes before it
const isModel = a => /^(--model|-m)(=|$)/.test(a);
const withoutModel = extra => extra.filter((a, i) => !isModel(a) && !(i && /^(--model|-m)$/.test(extra[i - 1])));
const typedModel = extra => { const i = extra.findLastIndex(isModel); return i < 0 ? null : /=/.test(extra[i]) ? extra[i].replace(/^[^=]*=/, '') : extra[i + 1] || null; };
// (the same for --effort, when the choice has one)
const isEffort = a => /^--effort(=|$)/.test(a);
const withoutEffort = extra => extra.filter((a, i) => !isEffort(a) && !(i && extra[i - 1] === '--effort'));

// run.next() resolves with { exit: code } when the agent exits on its own, { handoff } when one is requested,
// or { stuck } when it has shown no life `stuckMs` after its start and `giveUp()` agrees (asked once).
// Called again, it goes on watching the same agent (a handoff that was withdrawn).
function runOnce(cmd, args, env, { stuckMs, giveUp }) {
  const child = spawn(cmd, args, { stdio: 'inherit', cwd: S.CODE, env }), t0 = Date.now();
  let asked = false, failed = null;
  child.on('error', e => { failed = e; });
  const next = () => new Promise(resolve => {
    let timer = null, watcher = null;
    const finish = v => { clearInterval(timer); try { watcher?.close(); } catch {} child.off('exit', ended); resolve(v); };
    // a tutor may exit right after asking for a handoff: that's still a handoff
    const ended = (code, signal) => { const h = T.readHandoff(); finish(h ? { handoff: h } : { exit: code ?? 0, signal }); };
    const check = () => {
      const h = T.readHandoff(); if (h) return finish({ handoff: h, child });
      if (!asked && Date.now() - t0 > stuckMs) { asked = true; if (giveUp()) finish({ stuck: true }); }
    };
    try { watcher = fs.watch(S.STATE, (_e, f) => { if (f === 'handoff.json') setTimeout(check, 50); }); } catch {}
    timer = setInterval(check, 1000);
    if (failed) return finish({ error: failed });
    if (child.exitCode != null || child.signalCode != null) return ended(child.exitCode, child.signalCode);
    child.on('exit', ended);
    child.once('error', e => finish({ error: e }));
  });
  return { child, next };
}

async function stop(child) {
  if (child.exitCode != null || child.signalCode != null) return;   // (gone already: killed by a signal, exitCode stays null)
  const exited = new Promise(r => child.once('exit', r));
  child.kill('SIGTERM');
  if (await Promise.race([exited.then(() => true), sleep(5000).then(() => false)])) return;
  child.kill('SIGKILL');
  await exited;
}

// "Fresh tutor" (idle), or another tutor chosen: wait until the tutor is between replies, so no reply or
// bookkeeping of its is cut: listening again, and (when its activity can be read) quiet for 20 s with its
// transcript's last line its own (not a tool's result it is still answering: writing a term
// page is one silent block of up to a minute), or quiet for 90 s whatever the last line. A
// tutor re-arms `wait` right after posting and does its bookkeeping after that. At most three
// minutes: a tutor that never gets there is stuck. A message it picks up meanwhile is
// answered by it, or requeued after. (The 2026-12-10 review: 20 s of quiet alone cut term pages.)
// -> the handoff as it stands then, or null when it was only for a choice and the choice is this
// tutor again (`same(course)`): nothing to replace.
async function betweenReplies(h, run, id, same) {
  const quietMs = Number(process.env.LEARN_FRESH_QUIET_MS) || 20e3;
  let fresh = h.by === 'learner', again = fresh || h.by === 'choice';
  for (const until = Date.now() + 180e3; Date.now() < until && run.child.exitCode == null && run.child.signalCode == null;) {
    // A "Restart now" meanwhile (the popover, the watchdog, a direct POST: handoff.json rewritten
    // with force) ends the wait: it was ignored until the three minutes were up (review, #241).
    const now = T.readHandoff();
    if (now) h = now;   // (the latest request says which course)
    if (h.by === 'learner') fresh = true;
    again ||= fresh || h.by === 'choice';
    if (h.force || !h.idle) break;   // (not idle: the tutor itself asked, for a topic switch)
    if (!fresh && h.by === 'choice' && same(h.topic)) return null;
    const quiet = (() => { const t = T.lastActivity(id); if (t == null) return true; const s = Date.now() - t; return s > quietMs * 4.5 || (s > quietMs && T.answering(id) !== true); })();
    if (quiet && T.listeners().some(l => l.session === id)) break;
    await sleep(500);
  }
  return { ...h, again };
}
// the course a session is on: `wait` writes it down when the first message comes
const topicNow = id => { const s = T.readSession(); return s?.id === id && S.listTopics().includes(s.topic) ? s.topic : null; };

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
// A tutor that was switched to and never runs `bin/learn wait` sits at a question in its terminal (a
// login, a folder to trust) or has no quota: after this long the one before it takes the lesson back.
// A start takes a minute or two (the guides, `resume`).
const STUCK_MS = () => Number(process.env.LEARN_SWITCH_MS) || 5 * 60e3;

// agentName / modelName: `bin/learn --agent codex --model …`, this run only (config.json "tutorAgent" / "tutorModel" otherwise);
// a course whose tutor was chosen in the app keeps that one (app/tutors.js)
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
  // Who teaches is decided per course (app/tutors.js). While no course is adopted yet, the tutor to
  // start is that of the course the learner most likely opens, so that their first message needs no switch.
  // (arguments typed after `--` are for the agent that would run without a choice: naming them
  // counts as naming that agent)
  const baseName = agent('tutor', agentName).name;
  const flags = { agent: agentName || (claudeArgs.length && Tu.preset(baseName) ? baseName : null), model: modelName };
  const guess = openTopic && S.listTopics().includes(openTopic) ? openTopic : Tu.latestCourse();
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
  let kind = null, prevTokens = null, quick = false;
  let last = null;            // the pick whose tutor last got going (listened) in this run
  const bad = new Map();      // pick.key -> { why, at }: that one didn't start. Until the learner asks again, or chooses it again (for any course)
  // someone else to teach when `want` can't: who taught until now, else who would without any choice
  // (an agent named on the command line that fails at the start is not replaced: the person is at the terminal)
  const other = want => {
    if (!last && want.why === 'flag') return null;
    const seen = new Set([want.key]);
    for (const p of [last, Tu.pick(null, { flags }), Tu.pick(null)]) {
      if (!p || seen.has(p.key) || bad.has(p.key)) continue;
      seen.add(p.key);
      if (p === last || !Tu.problem(p.agent)) return p;
    }
    return null;
  };
  // what the learner chose for the course, as one word to compare
  const chosen = () => { const on = topic || guess, c = on && Tu.readChoice(on); return c ? Tu.keyOf(c.agent, c.model, c.effort) : null; };
  for (;;) {
    // The agent and its model, decided again for every fresh tutor: the course's own choice, then
    // --agent / --model, config.json, who taught it last (app/tutors.js). A choice that can't start
    // must not leave the learner without a tutor: another one takes the course, and the page says why.
    let who, instead = null;
    const choice = chosen();
    try {
      const want = who = Tu.pick(topic || guess, { flags, running: last && { agent: last.name, model: last.model, effort: last.effort, why: last.why } });
      // (looked at when the agent changes; one that has been running, or that `bin/learn` checked at its start, is not)
      const known = last ? last.name === want.name : ['config', 'flag'].includes(want.why);
      const failed = bad.get(want.key), why = (failed && !(Date.parse(want.at) > failed.at) ? failed : null) || (known ? null : Tu.problem(want.agent));
      const sub = why && other(want);
      if (sub) { who = sub; instead = { key: want.key, agent: want.name, model: want.model, label: Tu.named(want), why: why.why, fix: why.fix || '', by: Tu.named(sub) }; }
    } catch (e) { console.error('learn: ' + e.message); return shutdown(1); }
    const A = who.agent;
    // `-c`: only the agent that has the old session can continue it
    if (!kind) kind = resume && A.sessions && (!prev?.agent || prev.agent === A.name) ? 'resume' : 'fresh';
    const id = kind === 'resume' && prev?.id ? prev.id : randomUUID();
    const extra = A.name !== baseName ? [] : who.why === 'choice' ? (who.effort ? withoutEffort : x => x)(withoutModel(claudeArgs)) : claudeArgs;
    const model = extra.some(isModel) ? null : who.model, effort = extra.some(isEffort) ? null : A.effortArgs ? fitEffort(A, typedModel(extra) || who.model, who.effort) : null;
    // env: what the agent's environment adds (a CLI whose commands may not inherit it sets it its own way: app/agent.js, codexEnv)
    const env = { LEARN_SESSION: id };
    const prompt = prompts(kind, topic, url, prevTokens, { quick, A });
    const args = withExtra(A.interactive({ kind, id, resumeId: prev?.id, model, effort, env, prompt }), extra, prompt);
    // (which agent and model, for the divider's tooltip in the thread: the model asked for, or the agent's own default when it says)
    const runs = model || (A.name === 'claude' ? null : A.modelOf?.({}) || null);
    if (topic) S.appendJournal(topic, [{ role: 'system', kind: 'session', text: instead ? T.insteadText(instead) : kind === 'handoff' ? 'Fresh tutor took over' : 'Session started', ...(kind === 'handoff' ? { handoff: true } : {}), agent: A.name, ...(runs ? { model: runs } : {}), ...(effort ? { effort } : {}) }]);
    if (stopping) return;   // a quit that came while a handoff was under way: no new agent to orphan
    const startedAt = Date.now();
    // (one that has posted is alive, whether its `wait` was seen or not)
    const posted = () => S.listTopics().some(t => S.journalFiles(t).slice(-1).some(f => S.readJournalFile(t, f).some(e => e.role === 'tutor' && Date.parse(e.ts) > startedAt)));
    const going = () => T.hasListened(id) || posted();   // it got to the lesson
    T.clearListened();
    const run = runOnce(A.cmd(), args, agentEnv(env, A), { stuckMs: STUCK_MS(), giveUp: () => who.key !== last?.key && !going() && !!other(who) });
    current = run.child;
    T.writeSession({ id, launcherPid: process.pid, claudePid: run.child.pid, agent: A.name, topic, kind, startedAt: new Date().toISOString(), prevTokens, ...(model ? { model } : {}), effort: effort || null, ...(quick ? { quick: true } : {}),
      pick: who.key, why: who.why, flags, ...(instead ? { instead } : {}) });   // (for `wait` and the app: app/tutors.js mismatch)
    // Chosen while this one was being got ready (seconds: the agents are looked at): the app compared
    // the choice with the session before, so it is this side that sees it.
    if (chosen() !== choice && !T.readHandoff()) T.requestHandoff({ reason: 'the learner chose another tutor', topic, force: true, by: 'choice' });   // (at once: it has only just started)
    const same = t => { try { return Tu.pick(topicNow(id) || t, { flags, running: { agent: who.name, model: who.model, effort: who.effort, why: who.why } }).key === who.key; } catch { return false; } };
    let r;
    for (;;) {
      r = await run.next();
      if (!r.handoff?.idle) break;
      const asked = r.handoff;
      r.handoff = await betweenReplies(asked, run, id, same);
      if (r.handoff) break;
      if (T.readHandoff() && T.readHandoff().by !== 'choice') continue;   // (another request came in that moment: it counts)
      T.clearHandoff();   // (they went back to the tutor they had: it just goes on)
      if (!same(asked.topic)) T.requestHandoff(asked);   // (and changed their mind again in between)
    }
    const began = going();
    if (began) { last = who; bad.delete(who.key); }   // (it works again: a stand-in for others, and no longer replaced itself)
    const settled = Date.now() - startedAt >= SETTLED_MS();
    // It never got going, and someone else can teach: they take over instead of the app closing.
    // (What counts is whether it got to the lesson, not for how long it tried: a login or a quota can take a
    // minute to fail. One that ends itself with 0 was quit, unless it had just been switched to and never
    // listened: some CLIs end like that on a model they don't know.)
    const died = !stopping && !r.handoff && (r.error ? (r.error.code === 'ENOENT' ? 'not installed' : r.error.message)
      : r.stuck ? 'it started but never got to the lesson (its terminal may be waiting for an answer)'
      : (!settled || !began) && (CRASH_SIGNALS.has(r.signal) || (r.exit && !QUIT_CODES.has(r.exit))) || (!began && !r.signal && !r.exit && last && last.key !== who.key)
        ? `it stopped ${settled ? 'before it got to the lesson' : 'right after starting'} (${r.signal || 'exit ' + r.exit})` : null);
    if (died && other(who)) {
      bad.set(who.key, { why: died, at: Date.now() });
      console.error(`\nlearn: ${Tu.named(who)} could not start: ${died}. Another tutor takes over.`);
      if (r.error) run.child = null;
      r.handoff = { reason: `${Tu.named(who)} could not start`, force: true };
      delete r.error;
    }
    if (r.error) {
      console.error(`learn: could not start ${A.cmd()}: ${r.error.message}` + (r.error.code === 'ENOENT'
        ? `\n${A.cmd()} isn't on your PATH. Install it (Claude Code: https://claude.com/claude-code), or set "agent" in ${path.join(S.ROOT, 'config.json')} to another CLI agent (docs/formats.md, "config.json").` : ''));
      return shutdown(1);
    }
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
    const h = { ...r.handoff, again: r.handoff.again || ['learner', 'choice'].includes(r.handoff.by) };
    prevTokens = T.contextTokens(id)?.tokens || null;
    // stopped without being asked to write its notes: the next tutor is told (prompts above), and `resume` shows what came after them
    quick = !!(h.force || h.idle);
    if (!h.force && !h.idle) await sleep(1500);
    if (run.child) await stop(run.child);   // (null: it was never there)
    T.killListeners();
    if (h.again) bad.clear();   // (they asked for a fresh tutor, or chose one: worth another try)
    // (else the course this session took up: a crash names none)
    topic = h.topic && S.listTopics().includes(h.topic) ? h.topic : topicNow(id) || topic;
    // every topic: a batch can hold messages for two (a topic switch answers neither)
    const lost = S.listTopics().flatMap(t => T.requeueUnanswered(t));
    T.clearHandoff();
    process.stdout.write(`\n\x1b[2m── learn: fresh tutor session (${h.reason || 'handoff'}${prevTokens ? `, previous context ~${Math.round(prevTokens / 1000)}k tokens` : ''}${lost.length ? `, ${lost.length} message(s) requeued` : ''}) ──\x1b[0m\n\n`);
    kind = 'handoff';
  }
}

module.exports = { start, prompts, withExtra };
