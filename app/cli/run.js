// Running the app: serve, demo, test, start (what the learner types), status, allow, and the commands
// whose work is a file of app/ (away, pill, doctor, second-opinion, update, share, readonly).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const S = require('../store');
const T = require('../session');
const { BIN, argv, flags, noStrayFlags, die, defaultTopic, topicOf, hostGiven } = require('./common');

const commands = {};

commands.serve = () => { S.ensureHome(); require('../server').start(); };

// A throwaway copy of the fixture topics (or, with --real, of your own) served on another port with
// the fake tutor: for trying UI changes without touching real data or a real tutor session.
commands.demo = () => {
  const f = flags(argv, { real: 'bool', port: 'string', keep: 'bool', 'no-open': 'bool', empty: 'bool' });
  const os = require('os');
  if (f.real && !S.listTopics().length) die('demo --real copies your own topics, and there are none yet (bin/learn demo shows the sample topic; bin/learn starts your first)');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-demo-'));
  const src = f.real ? S.TOPICS : path.join(S.CODE, 'test', 'fixture', 'topics');
  if (!f.empty) fs.cpSync(src, path.join(home, 'topics'), { recursive: true });
  const learner = f.real ? S.LEARNER : path.join(S.CODE, 'test', 'fixture', 'learner');
  if (!f.empty && fs.existsSync(learner)) fs.cpSync(learner, path.join(home, 'learner'), { recursive: true });
  const port = f.port || '4748';
  console.log(`demo data: ${home}${f.keep ? ' (kept)' : ' (deleted on exit)'}\nfake tutor: type anything, it echoes. Ctrl+C to stop.`);
  const env = { ...process.env, LEARN_HOME: home, LEARN_PORT: port, LEARN_HOST: hostGiven || '127.0.0.1', LEARN_CLAUDE: path.join(S.CODE, 'test', 'fake-tutor.mjs'), LEARN_NO_GIT: '1', LEARN_UPDATE: 'off',
    CLAUDE_CONFIG_DIR: path.join(home, 'claude'), LEARN_HANDOFF_TOKENS: process.env.LEARN_HANDOFF_TOKENS || '400000', LEARN_PARENT_PID: String(process.pid) };
  const topic = f._[0] || (f.empty ? null : f.real ? defaultTopic() : 'demo');
  const child = spawn(process.execPath, [BIN, 'start', ...(topic ? [topic] : []), ...(f['no-open'] ? ['--no-open'] : [])], { stdio: 'inherit', env });
  process.on('SIGINT', () => {});
  // killed (not Ctrl+C): take the demo down with us, so no server, fake tutor or temp copy is left
  // behind (with --real that copy is personal data). A SIGKILL can't be caught: the launcher then
  // notices LEARN_PARENT_PID is gone and stops itself; the temp dir stays (kill it with SIGTERM).
  for (const sig of ['SIGTERM', 'SIGHUP']) process.on(sig, () => child.kill(sig));
  // and when the checkout it runs from or its copy is deleted (an agent's worktree removed under a
  // demo it forgot: #267), seen twice in a row
  // (its processes write their state there again within a second: S.sameFolder tells)
  let gone = 0;
  const still = S.sameFolder(home);
  setInterval(() => { if (fs.existsSync(path.join(S.CODE, 'bin', 'learn')) && still()) gone = 0; else if (++gone >= 2) child.kill('SIGTERM'); }, Number(process.env.LEARN_GONE_CHECK_MS) || 60e3).unref();
  child.on('exit', code => { if (!f.keep) fs.rmSync(home, { recursive: true, force: true }); process.exit(code ?? 0); });
};

commands.test = () => {
  const child = spawn(process.execPath, [path.join(S.CODE, 'test', 'acceptance.mjs'), ...argv], { stdio: 'inherit' });
  // stopped (a command timeout, a closed terminal): let the tests clean up their Chrome and server
  for (const sig of ['SIGTERM', 'SIGHUP']) process.on(sig, () => child.kill(sig));
  process.on('SIGINT', () => {});   // Ctrl+C reaches the test process directly
  child.on('exit', code => process.exit(code ?? 1));
};

commands.away = () => require('../jobs').cli(argv);
commands.activity = () => require('../activity').cli(argv, { flags, noStrayFlags, die });
commands.pill = () => {
  const f = flags(argv, { topic: 'string', write: 'bool', all: 'bool' });
  const P = require('../pill'), rel = p => path.relative(process.cwd(), p);
  if (f.all) { for (const t of S.listTopics()) console.log(`wrote ${rel(P.write(t))}`); return; }
  const t = topicOf(f, true);
  if (f.write) console.log(`wrote ${rel(P.write(t))}`); else process.stdout.write(P.pill(t));
};
commands.doctor = () => require('../doctor').cli();
commands['second-opinion'] = async () => {
  const f = flags(argv, { agent: 'string', model: 'string' }), [src, ...files] = f._;
  if (!src) die('usage: bin/learn second-opinion <brief.md | -> [file…] [--agent x] [--model m]');
  try {
    const r = await require('../second').ask({ agent: f.agent, model: f.model, brief: fs.readFileSync(src === '-' ? 0 : src, 'utf8'), files });
    console.log(`(${r.name})\n${r.text}`);
  } catch (e) { die(e.message); }
};
commands.update = () => require('../update').cli(argv);
commands.share = () => { try { require('../share').cli(argv); } catch (e) { die(e.message); } };
commands.readonly = () => { try { require('../readonly').cli(argv); } catch (e) { die(e.message); } };

// `bin/learn` is the only command the learner needs, and running it again is harmless: if the
// tutor is already running it just opens the browser.
commands.start = async () => {
  const f = flags(argv, { c: 'bool', continue: 'bool', 'no-open': 'bool', agent: 'string', model: 'string' });
  // --agent / --model: the tutor's CLI and model for this run (app/agent.js; config.json "tutorAgent" /
  // "tutorModel" keep it). The background jobs keep theirs.
  if (f.agent) try { require('../agent').agent('tutor', f.agent); } catch (e) { die(e.message); }
  // one launcher per data home, also while the first is still starting (session.json is written
  // only once the tutor runs, seconds later): two would start two tutors answering everything twice
  const lock = path.join(S.STATE, 'launcher.lock');
  const takeLock = () => {
    S.ensureDir(S.STATE);
    for (let i = 0; i < 5; i++) {
      try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); process.on('exit', () => { try { if (S.readText(lock, '') === String(process.pid)) fs.unlinkSync(lock); } catch {} }); return true; }
      catch (e) {
        if (e.code !== 'EEXIST') throw e;
        const pid = Number(S.readText(lock, '')) || 0;
        if (pid && T.alive(pid)) return false;
        try { fs.unlinkSync(lock); } catch {}
      }
    }
    return false;
  };
  if (T.launcherAlive() || !takeLock()) {
    if (!T.launcherAlive()) { console.log(`learn is starting already (pid ${S.readText(lock, '?').trim()}); give it a few seconds.`); return; }
    const url = `${require('../access').localUrl()}/${f._[0] ? '#/' + f._[0] : ''}`;
    const C = require('../client');
    const st = await C.api('GET', '/api/status').catch(() => null);
    const ping = await C.serverInfo();
    const open = !f['no-open'] && !(st?.clients > 0) && !ping?.open;
    console.log(`learn is already running (tutor launcher pid ${T.readSession().launcherPid}): ${url}${st?.clients > 0 && !f['no-open'] ? '  (already open in your browser)' : ''}`);
    if (ping?.open) for (const l of require('../access').remoteLines(ping.host)) console.log('learn: ' + l);
    if (f.agent || f.model) console.log(`learn: --agent / --model apply to a tutor this command starts; the running one (${T.readSession()?.agent || '?'}) stays. Choose a course's tutor in the app (the tutor status, top right), or stop it (Ctrl+C in its terminal) and run this again.`);
    if (open) C.openBrowser(url);
    return;
  }
  // Checked: the agent that will start. That is the one of the course they were last in (app/tutors.js);
  // when it isn't ready the launcher starts the usual one instead, so then that one is checked.
  let first = f.agent || null;
  try {
    const Tu = require('../tutors'), p = Tu.pick(f._[0] && S.listTopics().includes(f._[0]) ? f._[0] : Tu.latestCourse(), { flags: { agent: f.agent, model: f.model } });
    if (!['config', 'flag'].includes(p.why) && !Tu.problem(p.agent)) first = p.name;
  } catch {}   // (a broken config.json: ready() says so)
  if (!await require('../doctor').ready({ agentName: first })) process.exit(1);
  await require('../launcher').start({
    topic: f._[0] || null, resume: !!(f.c || f.continue), open: !f['no-open'], claudeArgs: f['--'] || [], agentName: f.agent || null, modelName: f.model || null,
  });
};

commands.status = async () => {
  const info = await require('../client').serverInfo();
  const up = !!info && !info.foreign;
  console.log(`server: ${up ? `up at ${require('../access').localUrl(info.host || S.HOST)}${info.host && info.host !== '127.0.0.1' ? ` (listening on ${info.host})` : ''}` : 'down'} · data: ${S.shown(S.ROOT)}${S.ROOT !== S.realish(S.ROOT) ? ` (→ ${S.realish(S.ROOT)})` : ''} · learner: ${S.shown(S.LEARNER)}`);
  if (up && info.open) for (const l of require('../access').remoteLines(info.host)) console.log(l);
  if (up && info.open) try {
    const w = (await require('../client').api('GET', '/api/access/waiting')).waiting;
    if (w.length) console.log(`${w.length} browser${w.length > 1 ? 's' : ''} waiting to be let in (${w.map(x => `${x.code}: ${x.browser} at ${x.addr}`).join('; ')}): if that is you, type \`bin/learn allow\` in a terminal`);
  } catch {}
  // the code's version, from git alone (no fetch: bin/learn update --check does that)
  try { const U = require('../update'); console.log(`code: ${U.line(await U.info())}`); } catch {}
  const inbox = S.inboxIds().filter(id => !T.isPhoneOpen({ id }));   // a phone-open notice is not a message
  console.log(`inbox: ${inbox.length} pending · feedback: ${S.openFeedback().length} open${S.openNeeds().length ? ` · needs the learner: ${S.openNeeds().length} open (bin/learn needs-you)` : ''}${S.openQuestions().length ? ` · decisions for the learner: ${S.openQuestions().length} open (bin/learn ask-learner)` : ''}`);
  for (const slug of S.listTopics()) {
    const m = S.loadTopicMeta(slug);
    const j = S.readJournal(slug);
    const p = S.pendingQuestion(j);
    console.log(`topic ${slug}: ${m.title} — ${j.length} journal entries; focus ${m.focus || '-'}${p ? `; pending question ${p.id}` : ''}`);
  }
};

// Let a browser from another machine in (app/access.js): it is waiting on the "isn't known here
// yet" page. For the person at the terminal, never for an agent: who gets into the app decides who
// can talk to agents that run commands here, so the approval is a command a human types.
commands.allow = async () => {
  const f = flags(argv, { list: 'bool' });
  const C = require('../client');
  if (!(await C.serverUp())) die('the learn server is not running (bin/learn starts it)');
  const ago = t => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 90 ? `${s} s ago` : `${Math.round(s / 60)} min ago`; };
  const line = w => `${w.code}  ${w.browser} at ${w.addr}, asked ${ago(w.at)}`;
  const st = await C.api('GET', '/api/access/waiting');
  if (!st.open) { console.log('This server only answers this machine (no --host): there is nobody to let in.'); return; }
  if (f.list || !st.waiting.length) {
    console.log(st.waiting.length ? `waiting to be let in (newest first):\n${st.waiting.map(w => '  ' + line(w)).join('\n')}\nbin/learn allow lets it in when one is waiting; with several, bin/learn allow <code> (the code on that browser's page).`
      : 'No browser is waiting. Open the server\'s address in the browser first (it shows a page with a code and waits), then run this again.');
    return;
  }
  if (!(process.stdin.isTTY && process.stdout.isTTY) && !process.env.LEARN_ALLOW_TEST) {
    die(`${st.waiting.length} browser(s) waiting:\n${st.waiting.map(w => '  ' + line(w)).join('\n')}\nNot let in: \`bin/learn allow\` is for the person, typed in a terminal. If you are an agent: tell them, don't do it for them.`);
  }
  // several waiting: the code decides. The newest is whoever asked last, which anyone who can reach the
  // port can arrange to be; the code on your own screen is what tells your browser from another.
  if (!f._[0] && st.waiting.length > 1) die(`${st.waiting.length} browsers are waiting:\n${st.waiting.map(w => '  ' + line(w)).join('\n')}\nWhich one is yours? Its page shows its code: bin/learn allow <code>`);
  const r = await C.api('POST', '/api/access/allow', { code: f._[0] || null });
  if (!r.allowed) die(f._[0] ? `no browser with code ${f._[0]} is waiting (bin/learn allow --list)` : 'not let in: the list of waiting browsers changed just now; run it again');
  console.log(`let in: ${line(r.allowed)}. Its page opens the app within a few seconds; a cookie keeps it in.`);
  if (r.waiting.length) console.log(`still waiting (not let in):\n${r.waiting.map(w => '  ' + line(w)).join('\n')}`);
};

module.exports = { commands };
