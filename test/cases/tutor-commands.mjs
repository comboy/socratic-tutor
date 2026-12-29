// Acceptance tests: Tutor commands
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BIN, CODE, ENV, HOME, SPARE, api, assert, codeRepos, journal, learn, openPage, page, serveOwn, setConfig, sleep, test, until } from '../lib/harness.mjs';

export default async function () {
  await test('resume prints the whole startup bundle in one go', async () => {
    const r = learn('resume', 'demo');
    for (const s of ['# Resume: ', 'Learner profile', 'Knowledge across topics', 'Resume here', 'Skill tree', '◀ FOCUS', 'Pending question', 'spaced review', 'suspected holes', 'parked', 'Glossary terms', 'Last ']) assert(r.includes(s), 'missing: ' + s + '\n' + r.slice(0, 600));
    assert(/n1 \[4\.3\] Why the mask/.test(r) && !/Mixed up loss/.test(r), 'open notes only');
    assert(/@linalg/.test(r) && /needs 4\.1,3\.2/.test(r), 'needs and foundations shown');
    assert(/Short gap|day or more|week or more/.test(r), 'gap advice');
    // after hours away a cold review comes first, not a recap: the oldest due review is named (#155)
    assert(/ask one cold review in the thread they are in, self-contained: the oldest due is n1 \[4\.3\]/.test(r), 'the oldest due review named: ' + r.split('\n')[2]);
    // skills checked on one day only and never since, oldest first; one with an open review note is not repeated here
    const stale = (r.match(/## Going stale[^\n]*\n((?:  .*\n)+)/) || [])[1] || '';
    // (6.1, one check but level 3, isn't: shown is known, #228); each carries what was asked
    assert(/^  1\.1 Tokens, IDs & vocabulary: 1 check on 2026-01-05 \(\d+ days ago\), level 2\n      asked: 01-05\.2 /.test(stale) && stale.indexOf('1.1 ') < stale.indexOf('4.2 ') && !/^  (4\.3|6\.1) /m.test(stale), 'going stale: ' + stale);
    assert(/^      asked: 01-06\.14 \(skipped\) /m.test(stale), 'a miss is marked: ' + stale);
  });
  await test('resume: what the learner has shown (#228): a level behind the grades is flagged in the tree, the focus skills list their right answers, a skill whose one day was all right is not "going stale"; `shown` lists any skill', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-shown-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[349], LEARN_SESSION: '' };
    const run = (...a) => execFileSync(process.execPath, [BIN, ...a], { env: cenv, encoding: 'utf8' });
    try {
      // 3.2: right in writing on two days (2026-01-05.10, 2026-01-06.2), its level put back to 2; the focus on its chapter
      const tf = path.join(copy, 'topics/demo/topic.json'), meta = JSON.parse(fs.readFileSync(tf, 'utf8'));
      const walk = (ss, fn) => { for (const s of ss || []) { fn(s); walk(s.children, fn); } };
      walk(meta.skills, s => { if (s.id === '3.2') s.level = 2; });
      meta.focus = '3';
      fs.writeFileSync(tf, JSON.stringify(meta, null, 2));
      // 1.1: a second check on its one day, right too
      fs.appendFileSync(path.join(copy, 'topics/demo/journal/2026-01-05.jsonl'), [
        { id: '2026-01-05.90', ts: '2026-01-05T12:00:00.000Z', role: 'tutor', kind: 'message', text: ':::question\nInto how many tokens is "unbelievable" likely split?\n:::', question: true, skills: ['1.1'], expect: 'Two or three subword pieces' },
        { id: '2026-01-05.91', ts: '2026-01-05T12:01:00.000Z', role: 'user', kind: 'answer', replyTo: '2026-01-05.90', text: 'two or three pieces' },
        { id: '2026-01-05.92', ts: '2026-01-05T12:02:00.000Z', role: 'tutor', kind: 'grade', target: '2026-01-05.91', questionId: '2026-01-05.90', verdict: 'correct', skill: '1.1', note: 'subwords' },
      ].map(e => JSON.stringify({ ...e, topic: 'demo' })).join('\n') + '\n');
      const r = run('resume', 'demo');
      assert(/^    3\.2  Softmax & temperature  2 .*⇡3: 2 right on 2 days$/m.test(r) && /^  ⇡n: the grades support level n .*bin\/learn level demo 3\.2/m.test(r), 'the level nudge: ' + r.slice(r.indexOf('## Skill tree'), r.indexOf('## Skill tree') + 1500));
      assert(!/⇡\d/.test(r.split('\n').filter(l => /^    (6\.2|4\.1|1\.1) /.test(l)).join('\n')), 'no nudge where the level already matches or the last grade was a miss');
      const shown = (r.match(/## Shown already[^\n]*\n((?:  .*\n)+)/) || [])[1] || '';
      assert(/^  3\.2 Softmax & temperature: 01-05\.10 .* · 01-06\.2 /m.test(shown) && !/^  3\.1 /m.test(shown), 'shown already: ' + shown);
      const stale = (r.match(/## Going stale[^\n]*\n((?:  .*\n)+)/) || [])[1] || '';
      assert(!/^  1\.1 /m.test(stale) && /^  4\.2 /m.test(stale), 'two right on its one day: not going stale: ' + stale);
      const s = run('shown', 'demo', '4');
      assert(/^4\.1 Q\/K\/V & dot-product scores \(level 2; 1 right of 3 graded, on 1 day\)\n  2026-01-06\.5 wrong: /m.test(s) && /^  2026-01-06\.10 right: /m.test(s) && /^4\.2 Multi-head attention/m.test(s), s);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('the data repo is pushed to its remote: in the background after bin/learn commit, and by bin/learn push; a failed push is one needs-you item, closed by itself when a push works again', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-push-')), home = path.join(dir, 'home'), bare = path.join(dir, 'remote.git');
    const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      fs.mkdirSync(home); g(dir, 'init', '-q', '--bare', bare); g(home, 'init', '-q'); g(home, 'config', 'user.email', 't@example.com'); g(home, 'config', 'user.name', 't');
      fs.writeFileSync(path.join(home, '.gitignore'), 'state/\n'); g(home, 'add', '.'); g(home, 'commit', '-qm', 'init');
      const penv = { ...ENV, LEARN_HOME: home, LEARN_PORT: SPARE[341] }; delete penv.LEARN_NO_GIT; delete penv.LEARN_SESSION;
      const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { env: penv, encoding: 'utf8', timeout: 60000 });
      const remoteLog = () => { try { return g(bare, 'log', '--format=%s', '--all'); } catch { return ''; } };
      assert(/no remote, nothing to push/.test(run('push').stdout), 'no remote: nothing to do');
      g(home, 'remote', 'add', 'origin', bare);
      fs.writeFileSync(path.join(home, 'a.md'), 'a\n');
      assert(/^committed /.test(run('commit', 'first note', '--', 'a.md').stdout), 'commit');
      await until(() => /first note/.test(remoteLog()), 'pushed in the background after the commit');
      // the remote is gone: one needs-you item however many commits fail
      g(home, 'remote', 'set-url', 'origin', path.join(dir, 'nowhere.git'));
      for (const n of [1, 2]) { fs.writeFileSync(path.join(home, `b${n}.md`), 'b\n'); run('commit', `note ${n}`, '--', `b${n}.md`); }
      const needs = () => { try { return fs.readFileSync(path.join(home, 'needs-you.md'), 'utf8'); } catch { return ''; } };
      const idle = () => !fs.existsSync(path.join(home, 'state/push.lock'));
      await until(() => /could not be backed up/.test(needs()) && idle(), 'a needs-you item');
      await sleep(2000); await until(idle, 'the background pushes done');
      const r = run('push');
      assert(r.status === 1 && /push failed/.test(r.stdout), r.stdout + r.stderr);
      assert((needs().match(/^- \[ \] .*could not be backed up.*`gh auth login`, then `bin\/learn push`/gm) || []).length === 1, 'one open item: ' + needs());
      g(home, 'remote', 'set-url', 'origin', bare);
      assert(/pushed 2 commit/.test(run('push').stdout), 'pushed again');
      assert(/note 2/.test(remoteLog()) && /^- \[x\] .*could not be backed up.* → \d{4}-\d\d-\d\d resolved \(push\): a later push went through$/m.test(needs()), 'closed by itself: ' + needs());
      assert(/up to date/.test(run('push').stdout), 'nothing left to push');
      assert(!g(home, 'config', '--list', '--local').includes('credential'), 'the credential helper is per command, never written into the config');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  await test('self-update: bin/learn update --check lists what is new on the remote; update fast-forwards only a clean checkout with nothing of its own (local changes, diverged, ahead are left alone and said); a failed fetch is only "couldn\'t check"; the tutor hears of it at its next wait', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-upd-')), home = path.join(root, 'home');
    const R = codeRepos(path.join(root, 'repos')), code = R.code, up = R.upstream;
    // no server on this port: the command decides by itself (with a server it asks the server, which knows whether the tutor is mid-reply)
    const uenv = { ...ENV, LEARN_HOME: home, LEARN_PORT: SPARE[342], LEARN_UPDATE_REPO: code.dir, LEARN_SESSION: 'upd-session' };
    const run = (args, extra = {}) => spawnSync(process.execPath, [BIN, ...args], { env: { ...uenv, ...extra }, encoding: 'utf8', timeout: 60000 });
    const head = () => code.g('rev-parse', '--short', 'HEAD').trim();
    const state = () => JSON.parse(fs.readFileSync(path.join(home, 'state/update.json'), 'utf8'));
    try {
      let r = run(['update', '--check']);
      assert(r.status === 0 && /^code: \w{7} \(\d{4}-\d\d-\d\d\) on main · up to date with origin\/main \(checked just now\)$/m.test(r.stdout), 'current: ' + r.stdout + r.stderr);
      assert(state().checkedAt && !state().checkError, 'the check is recorded: ' + JSON.stringify(state()));
      // two commits on the remote, one touching the server's code and a guide
      up.commit('Faster search in the wiki', { 'app/search.js': '// new\n', 'docs/method.md': 'teach well\n' });
      const top = up.commit('Fix the theme button', { 'README.md': 'v2\n' }); up.g('push', '-q');
      const was = head();
      r = run(['update', '--check']);
      assert(/2 behind origin\/main: bin\/learn update/.test(r.stdout) && new RegExp(`new on origin/main:\\n  ${top} Fix the theme button\\n  \\w+ Faster search in the wiki`).test(r.stdout) && head() === was, 'behind: ' + r.stdout);
      assert(/^code: .*2 behind origin\/main/m.test(run(['status']).stdout), 'status shows the version: ' + run(['status']).stdout);
      assert(/✓ version: .*2 behind origin\/main/.test(run(['doctor']).stdout), 'doctor shows it');
      // uncommitted changes in a tracked file: not touched
      fs.writeFileSync(path.join(code.dir, 'README.md'), 'edited here\n');
      r = run(['update']);
      assert(r.status === 1 && /not updated: 1 file changed here and not committed yet/.test(r.stdout) && head() === was && fs.readFileSync(path.join(code.dir, 'README.md'), 'utf8') === 'edited here\n', 'local changes: ' + r.stdout + r.stderr);
      code.g('checkout', '-q', 'README.md');
      // a commit of its own (an agent's, not pushed): diverged, left alone
      code.commit('a local fix', { 'local.txt': 'x\n' });
      r = run(['update']);
      assert(r.status === 1 && /diverged, so they need merging by hand/.test(r.stdout) && /1 commit of its own/.test(r.stdout), 'diverged: ' + r.stdout);
      assert(/diverged from origin\/main \(1 here, 2 there\)/.test(run(['update', '--check']).stdout), 'diverged in --check');
      code.g('reset', '-q', '--hard', 'HEAD~1');
      // clean and behind: a fast-forward, and what it brought
      fs.mkdirSync(path.join(home, 'state'), { recursive: true });
      fs.writeFileSync(path.join(home, 'state/session.json'), JSON.stringify({ id: 'upd-session', topic: null, kind: 'fresh', startedAt: new Date(Date.now() - 600e3).toISOString(), launcherPid: 0 }));
      r = run(['update']);
      assert(r.status === 0 && new RegExp(`^updated ${was} → ${top} \\(2 commits\\):\\n  Fix the theme button\\n  Faster search in the wiki\\n.*server restarts.*changed docs: docs/method\\.md`, 'm').test(r.stdout), 'applied: ' + r.stdout + r.stderr);
      assert(head() === top && fs.readFileSync(path.join(code.dir, 'README.md'), 'utf8') === 'v2\n', 'the checkout is at the new version');
      const a = state().applied;
      assert(a.from === was && a.to === top && a.n === 2 && a.restart && !a.relaunch && a.docs.join() === 'docs/method.md', 'recorded: ' + JSON.stringify(a));
      assert(/not updated: already up to date with origin\/main/.test((r = run(['update'])).stdout) && r.status === 0, 'nothing to do: ' + r.stdout);
      // the running tutor hears of it with its next message, once
      fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(home, 'topics'), { recursive: true });
      const enqueue = (id, text) => execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`,
        JSON.stringify({ id, topic: 'cells', role: 'user', kind: 'ask', text, ts: new Date().toISOString() })], { env: uenv });
      enqueue('upd-1', 'after the update');
      r = run(['wait']);
      assert(/── NEW SINCE YOU LAST LOOKED ──[^]*- the app was updated \(\w+ → \w+, 2 commits: Fix the theme button; Faster search in the wiki\)\. Changed guides: docs\/method\.md: re-read/.test(r.stdout), 'the tutor is told: ' + r.stdout + r.stderr);
      enqueue('upd-2', 'once');
      assert(!/the app was updated/.test(run(['wait']).stdout), 'told twice');
      // a file git ignores here (the learner's own, like data/) that a commit upstream holds: refused, the file kept
      up.commit('ignore notes', { '.gitignore': 'notes/\n' }); up.g('push', '-q');
      assert((r = run(['update'])).status === 0, 'the .gitignore came in: ' + r.stdout + r.stderr);
      fs.mkdirSync(path.join(code.dir, 'notes')); fs.writeFileSync(path.join(code.dir, 'notes/mine.txt'), 'mine\n');
      fs.mkdirSync(path.join(up.dir, 'notes'), { recursive: true }); fs.writeFileSync(path.join(up.dir, 'notes/mine.txt'), 'theirs\n');
      up.g('add', '-f', 'notes/mine.txt'); up.g('commit', '-qm', 'a stray file'); up.g('push', '-q');
      const kept = head(); r = run(['update']);
      assert(r.status === 1 && /would overwrite 1 file kept only here \(notes\/mine\.txt\)/.test(r.stdout) && head() === kept && fs.readFileSync(path.join(code.dir, 'notes/mine.txt'), 'utf8') === 'mine\n', 'ignored file: ' + r.stdout + r.stderr);
      up.g('rm', '-q', '--cached', 'notes/mine.txt'); up.g('commit', '-qm', 'drop the stray file'); up.g('push', '-q');
      assert((r = run(['update'])).status === 0 && fs.readFileSync(path.join(code.dir, 'notes/mine.txt'), 'utf8') === 'mine\n', 'once dropped upstream: ' + r.stdout + r.stderr);
      // ahead only: nothing to take, nothing said wrong
      code.commit('not pushed yet', { 'local.txt': 'y\n' });
      r = run(['update', '--check']);
      assert(/1 ahead of origin\/main \(not pushed\)/.test(r.stdout), 'ahead: ' + r.stdout);
      assert(/not updated: nothing new on origin\/main \(this checkout is 1 commit ahead of it\)/.test((r = run(['update'])).stdout) && r.status === 0, 'ahead, update: ' + r.stdout);
      // the remote can't be reached: "couldn't check", recorded, never a needs-you item, no prompt
      code.g('remote', 'set-url', 'origin', path.join(root, 'nowhere.git'));
      r = run(['update', '--check']);
      assert(r.status === 0 && /the last check failed: .*nowhere\.git/.test(r.stdout) && /^couldn't check/.test(state().checkError), 'failed fetch: ' + r.stdout + r.stderr);
      assert(!fs.existsSync(path.join(home, 'needs-you.md')), 'a failed check became a needs-you item');
      // not available: a detached HEAD, no remote, not a checkout, turned off (the demo)
      code.g('checkout', '-q', '--detach');
      assert(/updates: not available \(detached HEAD/.test(run(['update', '--check']).stdout), 'detached');
      code.g('checkout', '-q', 'main'); code.g('remote', 'remove', 'origin');
      assert(/updates: not available \(no git remote\)/.test(run(['update', '--check']).stdout), 'no remote');
      const plain = path.join(root, 'plain'); fs.mkdirSync(plain);
      assert(/updates: not available \(not a git checkout\)/.test(run(['update', '--check'], { LEARN_UPDATE_REPO: plain }).stdout), 'not a checkout');
      r = run(['update'], { LEARN_UPDATE: 'off' });
      assert(r.status === 1 && /not updated: not available: turned off/.test(r.stdout), 'off: ' + r.stdout);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  await test('a job whose turn ended early (its report is "waiting for my agents") is flagged by the runner: in the report, in the history, and for the next maintenance run, until that job has a whole run; a short whole report is not; the preamble says why; when an open run is due', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-early-'));
    fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[339] };
    delete cenv.LEARN_SESSION;
    const run = (args, extra = {}) => spawnSync(process.execPath, [BIN, ...args], { env: { ...cenv, ...extra }, encoding: 'utf8', timeout: 60000 });
    const hist = () => JSON.parse(fs.readFileSync(path.join(copy, 'state/jobs.json'), 'utf8')).history;
    const report = name => { const f = hist().filter(h => h.name === name).at(-1).report; return fs.readFileSync(path.join(copy, 'reports', f), 'utf8'); };
    try {
      // config "model" (jobModel wins for jobs): passed as --model, with a session id of the runner's choosing, both in the history
      fs.writeFileSync(path.join(copy, 'config.json'), JSON.stringify({ model: 'sonnet', jobModel: 'opus' }));
      let r = run(['away', '--run', 'task'], { FAKE_JOB_REPORT: 'Waiting for my agents to finish.' });
      assert(r.status === 0, r.stdout + r.stderr);
      const jargs = JSON.parse(fs.readFileSync(path.join(copy, 'state/fake-job-task.args.json'), 'utf8')), h0 = hist().at(-1);
      assert(jargs[jargs.indexOf('--model') + 1] === 'opus' && jargs[jargs.indexOf('--session-id') + 1] === h0.session && /^[0-9a-f-]{36}$/.test(h0.session) && h0.asked === 'opus' && !h0.model, 'job model: ' + JSON.stringify([jargs, h0]));
      fs.rmSync(path.join(copy, 'config.json'));
      assert(/^# task\n\n> Note from the job runner: this run may have stopped before it was done \(its last message has no "# " title line\)[^\n]*\n\nWaiting for my agents/.test(report('task')), report('task'));
      assert(/no "# " title/.test(hist().at(-1).early) && hist().at(-1).exit === 0, JSON.stringify(hist()));
      assert(/- task, [^\n]*may have stopped before it was done \(its last message has no "# " title line; reports\/[\w-]+-task\.md\)/.test(run(['away', '--snapshot']).stdout), run(['away', '--snapshot']).stdout);
      assert(/This run ends when your turn ends[\s\S]*in the foreground/.test(fs.readFileSync(path.join(copy, 'state/fake-job-task.txt'), 'utf8')), 'the preamble says to wait for subagents');
      // a title and a line about waiting is flagged too; a whole report is not (however short), and clears the flag for the planner
      run(['away', '--run', 'wiki'], { FAKE_JOB_REPORT: '# Wiki\n\nWaiting for the two writers.' });
      assert(/speaks of waiting/.test(hist().at(-1).early) && /^# Wiki\n\n> Note from the job runner[^\n]*\n\nWaiting for the two writers\.\n$/.test(report('wiki')), report('wiki'));
      run(['away', '--run', 'task']);
      assert(!hist().at(-1).early && !/Note from the job runner/.test(report('task')), 'a whole report was flagged: ' + report('task'));
      const snap = run(['away', '--snapshot']).stdout;
      assert(!/- task, [^\n]*may have stopped/.test(snap) && /- wiki, [^\n]*may have stopped/.test(snap), snap);
      // the runner commits the report it saved (the job has ended and can't): nothing is left uncommitted in reports/
      const g = (...a) => execFileSync('git', a, { cwd: copy, encoding: 'utf8' });
      g('init', '-q'); g('config', 'user.email', 't@example.com'); g('config', 'user.name', 'T'); g('add', '-A'); g('commit', '-qm', 'init');
      const genv = { ...cenv }; delete genv.LEARN_NO_GIT;
      const rg = spawnSync(process.execPath, [BIN, 'away', '--run', 'task'], { env: genv, encoding: 'utf8', timeout: 60000 });
      assert(rg.status === 0 && !g('status', '--porcelain', '--', 'reports').trim() && new RegExp('^reports/' + hist().at(-1).report.replace('.', '\\.') + '$', 'm').test(g('show', '--name-only', '--format=%s', 'HEAD')) && /^task: report of the run$/m.test(g('log', '-1', '--format=%s')),
        'the report is committed: ' + rg.stdout + rg.stderr + g('status', '--porcelain') + g('log', '-3', '--format=%s'));
      // short reports that are whole: the word "wait" alone (the command, things that wait for a decision), a "## " title
      const ee = t => execFileSync(process.execPath, ['-e', `process.stdout.write(String(require(${JSON.stringify(path.join(CODE, 'app/jobs.js'))}).endedEarly(process.argv[1])))`, t], { env: cenv, encoding: 'utf8' });
      for (const t of ['# Builder\n\nFixed the `wait` exit code (abc1234). Tests pass.', '# R\n\nTwo items wait for your decision: x, y.', '## Report\n\nThe work in progress was merged.', '# Janitor\n\nNothing to do.'])
        assert(ee(t) === 'null', `flagged a whole report: ${t} -> ${ee(t)}`);
      assert(/waiting/.test(ee('# Visuals\n\nStill working: waiting on the reviewers.')), 'a short report about waiting');
      // when the open run is due: a week after the last one, and only after a maintenance run since it; config openEvery (0: never)
      const day = n => new Date(Date.now() - n * 86400e3).toISOString();
      const setHist = h => { const j = JSON.parse(fs.readFileSync(path.join(copy, 'state/jobs.json'), 'utf8')); j.history = h; fs.writeFileSync(path.join(copy, 'state/jobs.json'), JSON.stringify(j)); };
      const next = () => (run(['away', '--list']).stdout.match(/the next away run: (\w+)/) || [])[1];
      setHist([]); assert(next() === 'maintain', 'the first run is a maintenance one');
      setHist([{ name: 'open', endedAt: day(3), exit: 0 }, { name: 'maintain', endedAt: day(1), exit: 0 }]); assert(next() === 'maintain', 'open 3 days ago');
      setHist([{ name: 'open', endedAt: day(8), exit: 0 }, { name: 'maintain', endedAt: day(1), exit: 0 }]); assert(next() === 'open', 'open 8 days ago'); assert(/the next away run: open then maintain/.test(run(['away', '--list']).stdout), 'an open run is followed by maintenance, never in its place');
      setHist([{ name: 'maintain', endedAt: day(9), exit: 0 }, { name: 'open', endedAt: day(8), exit: 0 }, { name: 'reviewer', via: 'open', endedAt: day(1), exit: 0 }]); assert(next() === 'maintain', 'no maintenance run since the last open one');
      setHist([{ name: 'open', endedAt: day(8), exit: 1 }, { name: 'maintain', endedAt: day(1), exit: 0 }]); assert(next() === 'open', 'a failed open run is not one');
      fs.writeFileSync(path.join(copy, 'config.json'), JSON.stringify({ openEvery: 0 })); assert(next() === 'maintain', 'openEvery 0');
      fs.writeFileSync(path.join(copy, 'config.json'), JSON.stringify({ openEvery: 2 }));
      setHist([{ name: 'open', endedAt: day(3), exit: 0 }, { name: 'maintain', endedAt: day(1), exit: 0 }]); assert(next() === 'open', 'openEvery 2');
      fs.rmSync(path.join(copy, 'config.json'));
      // many recorded pieces of work don't push the last open run (or the last review) out of the 50 kept
      setHist([{ name: 'open', endedAt: day(3), exit: 0 }, { name: 'maintain', endedAt: day(1), exit: 0 }, ...Array.from({ length: 60 }, () => ({ name: 'wiki', via: 'maintain', endedAt: day(0.5), exit: 0 }))]);
      assert(run(['away', 'did', 'reviewer', 'x']).status === 0 && next() === 'maintain', 'the open run fell out: ' + hist().length);
      assert(hist().length === 52 && hist()[0].name === 'open' && hist().at(-1).name === 'reviewer' && !/reports\/undefined/.test(run(['away', '--snapshot']).stdout), JSON.stringify(hist().slice(0, 2)));
      // the open run's prompt points at the snapshot and the guides, without putting them in front of it
      r = run(['away', '--run', 'open']);
      const op = fs.readFileSync(path.join(copy, 'state/fake-job-open.txt'), 'utf8');
      assert(r.status === 0 && /^# An open look/m.test(op) && /`bin\/learn away --snapshot`/.test(op) && !/## Snapshot|## Feedback queue/.test(op), op.slice(-1500));
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('commit -- paths commits only those files (a job and a tutor writing at once); a pathless commit warns while a job runs', async () => {
    const G = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-git-'));
    try {
      const genv = { ...ENV, LEARN_HOME: G, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
      const git = (...a) => execFileSync('git', a, { cwd: G, env: genv, encoding: 'utf8' });
      const commit = (...a) => spawnSync(process.execPath, [BIN, 'commit', ...a], { env: genv, encoding: 'utf8', cwd: G });
      fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(G, 'topics'), { recursive: true });
      git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'init');
      fs.appendFileSync(path.join(G, 'topics/demo/progress.md'), '\ntutor edit\n');           // the tutor's
      fs.mkdirSync(path.join(G, 'topics/demo/terms'), { recursive: true });
      fs.writeFileSync(path.join(G, 'topics/demo/terms/new-page.md'), 'half-written');       // the job's
      const r = commit('wiki: a page', '--', 'topics/demo/terms');
      assert(r.status === 0 && /committed \w+: 1 file\(s\) \(topics\/demo\/terms\/new-page\.md\)/.test(r.stdout), r.stdout + r.stderr);
      assert(git('status', '--porcelain').trim() === 'M topics/demo/progress.md', 'the tutor\'s file was committed: ' + git('status', '--porcelain'));
      assert(/outside the data home/.test(commit('x', '--', '../elsewhere').stderr) && /usage: commit/.test(commit('x', '--').stderr), 'bad paths');
      assert(/nothing to commit in topics\/demo\/terms/.test(commit('again', '--', 'topics/demo/terms').stdout), 'nothing to commit');
      // a job is running (this test process stands in for its runner): a pathless commit warns
      fs.mkdirSync(path.join(G, 'state'), { recursive: true });
      fs.writeFileSync(path.join(G, 'state/jobs.json'), JSON.stringify({ runner: { pid: process.pid }, current: { name: 'wiki' }, queue: [], history: [] }));
      const all = commit('tutor: everything');
      assert(all.status === 0 && /background job "wiki" is running/.test(all.stderr) && !git('status', '--porcelain').replace(/^\?\? state\/\n?/m, '').trim(), all.stderr + git('status', '--porcelain'));
    } finally { fs.rmSync(G, { recursive: true, force: true }); }
  });
  await test('data home as a folder of a bigger repo, through a data/ symlink, learner folder kept outside it (config.json "learner"): no nested repo, a learner/ link, commits only ours, real paths shown', async () => {
    const B = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-repo-')), L = path.join(os.tmpdir(), 'learn-link-' + process.pid), F = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-fresh-'));
    const id = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
    const genv = { ...ENV, ...id, LEARN_HOME: L }; delete genv.LEARN_NO_GIT;
    const git = (...a) => execFileSync('git', a, { cwd: B, env: genv, encoding: 'utf8' });
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { env: genv, encoding: 'utf8', cwd: CODE });
    const ensureHome = env => execFileSync(process.execPath, ['-e', `require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}).ensureHome()`], { env });
    try {
      git('init', '-q');
      fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(B, 'tutor', 'topics'), { recursive: true });
      fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(B, 'learner'), { recursive: true });
      fs.writeFileSync(path.join(B, 'tutor', 'config.json'), JSON.stringify({ learner: '../learner' }));
      fs.writeFileSync(path.join(B, 'other-tool.md'), 'not ours\n');
      fs.symlinkSync(path.join(B, 'tutor'), L);
      ensureHome(genv);
      assert(!fs.existsSync(path.join(B, 'tutor', '.git')), 'a nested repo was created');
      assert(fs.lstatSync(path.join(B, 'tutor', 'learner')).isSymbolicLink() && fs.readFileSync(path.join(L, 'learner', 'profile.md'), 'utf8') === fs.readFileSync(path.join(B, 'learner', 'profile.md'), 'utf8'), 'learner/ link');
      assert(/^\/learner$/m.test(fs.readFileSync(path.join(B, 'tutor', '.gitignore'), 'utf8')), 'link gitignored');
      const c1 = run('commit', 'first');
      assert(c1.status === 0 && /^committed \w+: /.test(c1.stdout), c1.stdout + c1.stderr);
      const tracked = git('ls-files');
      assert(/^tutor\/topics\/demo\/topic\.json$/m.test(tracked) && /^learner\/profile\.md$/m.test(tracked) && !/^tutor\/(learner|state)\b/m.test(tracked), tracked);
      assert(git('status', '--porcelain').trim() === '?? other-tool.md', 'committed what isn\'t ours: ' + git('status', '--porcelain'));
      // the reviewer edits the profile by its usual path and commits just that
      fs.appendFileSync(path.join(L, 'learner', 'profile.md'), '\n- a new observation\n');
      fs.appendFileSync(path.join(L, 'topics', 'demo', 'progress.md'), '\ntutor edit\n');
      const c2 = run('commit', 'review: profile', '--', 'learner/profile.md');
      assert(c2.status === 0 && /1 file\(s\) \(learner\/profile\.md\)/.test(c2.stdout), c2.stdout + c2.stderr);
      assert(/^ M tutor\/topics\/demo\/progress\.md$/m.test(git('status', '--porcelain')), 'the tutor\'s file was committed');
      assert(/1 file\(s\) \(tutor\/topics\/demo\/progress\.md\)/.test(run('commit', 'tutor', '--', path.join(L, 'topics/demo/progress.md')).stdout), 'path through the data/ symlink');
      assert(/outside the data home/.test(run('commit', 'x', '--', path.join(B, 'other-tool.md')).stderr), 'refuses a file of another tool');
      assert(/Learner profile \([^)]*learner\/profile\.md, all topics\)/.test(run('resume', 'demo').stdout), 'resume names the profile');
      assert(new RegExp(`learner: \\S*${path.basename(B)}/learner`).test(run('status').stdout), 'status shows the real learner folder');
      // a fresh data home outside any repo still gets a repo of its own
      ensureHome({ ...genv, LEARN_HOME: F });
      assert(fs.existsSync(path.join(F, '.git')) && fs.existsSync(path.join(F, 'learner', 'profile.md')) && !fs.existsSync(path.join(F, 'config.json')), 'fresh home');
    } finally { for (const d of [B, F]) fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(L, { force: true }); }
  });
  await test('note / focus / summary / term / tree / log commands', async () => {
    assert(/added n5 \(hole, 4\.1\)/.test(learn('note', 'hole', '--topic', 'demo', '--skill', '4.1', 'test hole')), 'note add');
    assert(/closed n5/.test(learn('note', 'done', 'n5', 'fixed', '--topic', 'demo')), 'note done');
    // a foundation is where a cross-topic hole lives: --skill @linalg (or linalg)
    assert(/added n6 \(hole, linalg\)/.test(learn('note', 'hole', '--topic', 'demo', '--skill', '@linalg', 'matrix shapes shaky')), 'note on a foundation');
    assert(/n6 \[@linalg\] matrix shapes shaky/.test(learn('resume', 'demo')) && /@linalg .*\(1 note\)/.test(learn('resume', 'demo')), 'resume shows the foundation note');
    assert(/^demo: ok/m.test(learn('check', 'demo')) && !/unknown skill/.test(learn('check', 'demo')), 'check accepts it');
    assert(/no skill or foundation @nope/.test((() => { try { learn('note', 'hole', '--topic', 'demo', '--skill', '@nope', 'x'); return ''; } catch (e) { return String(e.stderr); } })()), 'unknown foundation refused');
    learn('note', 'done', 'n6', '--topic', 'demo');
    assert(/demo focus: 4\.2/.test(learn('focus', 'demo', '4.2')), 'focus');
    learn('summary', 'demo', '4.2', `- tested ([x](msg:${journal().find(e => e.role === 'tutor' && e.kind === 'message').id}))`);
    const meta = JSON.parse(fs.readFileSync(path.join(HOME, 'topics/demo/topic.json'), 'utf8'));
    assert(meta.focus === '4.2' && /tested/.test(meta.skills.find(s => s.id === '4').children.find(c => c.id === '4.2').summary), 'focus/summary saved');
    learn('term', 'add', 'demo', 'test term', '--short', 'A term added by the test.', '--skill', '4.2', '--full', '**T**est **T**erm', '--aliases', 'tt');
    assert(/full: \*\*T\*\*est/.test(learn('term', 'show', 'demo', 'tt')), 'term show by alias');
    assert(/already in the glossary/.test((() => { try { learn('term', 'add', 'demo', 'TT', '--short', 'x'); return ''; } catch (e) { return String(e.stderr); } })()), 'duplicate term refused');
    const outline = learn('tree', 'demo');
    assert(/^@linalg /m.test(outline) && /^ {2}4\.3 Causal mask <- 4\.1, 3\.2$/m.test(outline), outline);
    const drop = (() => { try { execFileSync(process.execPath, [BIN, 'tree', 'demo', '--set'], { env: ENV, stdio: 'pipe', input: '1 Tokenization\n  1.1 Tokens\n', encoding: 'utf8' }); return ''; } catch (e) { return String(e.stderr); } })();
    assert(/drops skills/.test(drop), 'tree --set refuses to drop skills: ' + drop);
    learn('log', 'demo', 'a test log line');
    assert(/a test log line/.test(fs.readFileSync(path.join(HOME, 'topics/demo/log.md'), 'utf8')), 'log');
    assert(/^demo: ok/m.test(learn('check', 'demo')), 'still valid');
  });
  await test('a topic in the wrong place is refused, not stored as data; a legend colour must be a colour', async () => {
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { env: ENV, encoding: 'utf8' });
    const meta = () => fs.readFileSync(path.join(HOME, 'topics/cells/topic.json'), 'utf8');
    const before = meta(), journalBefore = journal().length;
    let r = run('legend', 'set', 'cells', 'blockA', '#e07a5f', 'label');
    assert(r.status === 1 && /"cells" is a topic, but in that place it would be taken as data[^\n]*--topic cells/.test(r.stderr), 'legend set <topic> refused: ' + r.stderr);
    r = run('track', 'open', 'demo', 'title a', 'title b');
    assert(r.status === 1 && /"demo" is a topic/.test(r.stderr), 'track open <topic> refused: ' + r.stderr);
    r = run('legend', 'cells', 'set', 'blockA', 'blockB', 'label');
    assert(r.status === 1 && /bad colour "blockB": expected a CSS hex colour like #e07a5f/.test(r.stderr), 'a word is not a colour: ' + r.stderr);
    assert(meta() === before && journal().length === journalBefore, 'nothing written');
    // the topic given: a slug elsewhere is only a warning (it may be meant as text)
    r = run('legend', '--topic', 'cells', 'set', 'demo', '#e07a5f', 'label');
    assert(r.status === 0 && /warning: "demo" is also a topic's name; it is taken here as data/.test(r.stderr) && /"key": "demo"/.test(meta()), 'warned: ' + r.stderr);
    learn('legend', 'cells', 'rm', 'demo');
    assert(/added blockA #e07a5f/.test(learn('legend', 'cells', 'set', 'blockA', '#e07a5f', 'label')) && !/warning/.test(run('legend', 'cells', 'rm', 'blockA').stderr), 'the right order works, quietly');
  });
  await test('the learner\'s questions: note question with needs, where asked and a short answer; update in place; a skill or message that does not exist is refused; resume and level say when the blocks are in place; done --by closes it', async () => {
    const fail = (...a) => { try { learn(...a); return ''; } catch (e) { return String(e.stderr); } };
    const notes = () => JSON.parse(fs.readFileSync(path.join(HOME, 'topics/demo/notes.json'), 'utf8')).items;
    const linalg = JSON.parse(fs.readFileSync(path.join(HOME, 'topics/demo/topic.json'), 'utf8')).foundations.find(x => x.id === 'linalg').level;
    learn('level', 'demo', '@linalg', '1');   // (a foundation's level: no journal entry, so later tests see the fixture's history)
    try {
      const add = learn('note', 'question', '--topic', 'demo', '--needs', '1.1,@linalg', '--ref', '2026-01-05.11', '--skill', '3.2', 'Why does only the gap between two scores matter?');
      const id = add.match(/added (n\d+) \(question, 3\.2\)/)?.[1];
      assert(id && /1 of 2 building blocks in place: 1\.1 ✓, @linalg at 1/.test(add), add);
      let n = notes().find(x => x.id === id);
      assert(n.needs.join() === '1.1,linalg' && n.ref === '2026-01-05.11' && !n.refs && n.status === 'open', JSON.stringify(n));
      const before = notes().length;
      assert(/no skill or foundation 9\.9 in demo/.test(fail('note', 'question', '--topic', 'demo', '--needs', '1.1,9.9', 'x')), 'unknown skill in --needs refused');
      assert(/no message 2026-01-01\.99/.test(fail('note', 'question', '--topic', 'demo', '--ref', '2026-01-01.99', 'x')), 'unknown message refused');
      assert(/are for `note question`/.test(fail('note', 'hole', '--topic', 'demo', '--needs', '1.1', 'x')), 'needs on another kind refused');
      assert(/no skill or foundation 9\.9/.test(fail('note', 'update', id, '--topic', 'demo', '--needs', '9.9')), 'update: unknown skill refused');
      assert(notes().length === before && notes().find(x => x.id === id).needs.join() === '1.1,linalg', 'a refused command changes nothing');
      // later, without retyping: asked again, a short answer was given, a remark
      const up = learn('note', 'update', id, '--topic', 'demo', '--ref', '2026-01-08.12', '--short', 'the same factor cancels top and bottom', '--answer', '2026-01-05.12', '--remark', 'comes back with sampling');
      n = notes().find(x => x.id === id);
      assert(n.refs.join() === '2026-01-05.11,2026-01-08.12' && n.ref === '2026-01-05.11' && n.short === 'the same factor cancels top and bottom' && n.answers.join() === '2026-01-05.12' && n.remark === 'comes back with sampling'
        && n.text === 'Why does only the gap between two scores matter?' && /asked: msg:2026-01-05\.11, msg:2026-01-08\.12/.test(up), JSON.stringify(n) + up);
      learn('note', 'update', id, '--topic', 'demo', 'Why does only the gap between two logits matter?');
      assert(notes().find(x => x.id === id).text === 'Why does only the gap between two logits matter?' && notes().find(x => x.id === id).needs.length === 2, 'new text, the rest kept');
      let r = learn('resume', 'demo');
      assert(/The learner's questions: 1 open, 0 ready/.test(r) && new RegExp(`  ${id} \\[1/2: 1\\.1 ✓, @linalg at 1\\] Why does only the gap between two logits matter\\? \\(short answer given: msg:2026-01-05\\.12\\) \\(msg:2026-01-05\\.11\\)`).test(r) && !/Building blocks in place/.test(r), r.slice(r.indexOf("The learner's questions"), r.indexOf("The learner's questions") + 900));
      assert(/\[short\] n\d+ question/.test(learn('note', 'questions', '--topic', 'demo')), 'note questions');
      // the last block reaches the threshold: `level` says so at once, `resume` puts it on top
      const lv = learn('level', 'demo', '@linalg', '2');
      assert(new RegExp(`question ready: ${id} the learner asked on 2026-01-05 \\(msg:2026-01-05\\.11\\): "Why does only the gap`).test(lv) && /note done n\d+ --by/.test(lv), lv);
      assert(!/question ready/.test(learn('level', 'demo', '@linalg', '3')), 'said once, when it becomes ready');
      r = learn('resume', 'demo');
      assert(/The learner's questions: 1 open, 1 ready/.test(r) && new RegExp(`Building blocks in place \\(every needed skill at level 2 or more\\):\\n  ${id} the learner asked on 2026-01-05 \\(msg:2026-01-05\\.11\\): "Why does only the gap between two logits matter\\?"\\. It needs 1\\.1 ✓, @linalg ✓: all in place now\\. Answer it properly`).test(r), r.slice(r.indexOf("The learner's questions"), r.indexOf("The learner's questions") + 900));
      assert(/^demo: ok/m.test(learn('check', 'demo')), 'check accepts the new fields');
      learn('note', 'done', id, '--topic', 'demo', '--by', '2026-01-08.13', 'answered with the sampling lesson');
      n = notes().find(x => x.id === id);
      assert(n.status === 'done' && n.by === '2026-01-08.13' && n.outcome === 'answered with the sampling lesson', JSON.stringify(n));
      assert(!/The learner's questions/.test(learn('resume', 'demo')), 'an answered question is off the list');
      // asked and answered at once; an old parked note becomes a kept question; resume stays short with many
      const once = learn('note', 'question', '--topic', 'demo', '--ref', '2026-01-08.12', '--by', '2026-01-08.13', '--short', 'what attention already computed, kept', 'What is a KV cache?');
      assert(/asked and answered \(msg:2026-01-08\.13\)/.test(once) && notes().at(-1).status === 'done', once);
      const ids = Array.from({ length: 11 }, (_, i) => learn('note', 'question', '--topic', 'demo', '--needs', '1.3', `filler question ${i}`).match(/added (n\d+)/)[1]);
      r = learn('resume', 'demo');
      const sec = r.slice(r.indexOf("## The learner's questions"), r.indexOf('## Glossary terms'));
      assert(/11 open, 0 ready/.test(sec) && sec.trim().split('\n').length === 11 && /… and 3 more/.test(sec), 'capped: ' + sec);
      // (closed and removed again: the fixture's notes are what the views below count)
      const f = path.join(HOME, 'topics/demo/notes.json'), all = JSON.parse(fs.readFileSync(f, 'utf8'));
      all.items = all.items.filter(x => x.kind !== 'question'); fs.writeFileSync(f, JSON.stringify(all, null, 2));
    } finally { learn('level', 'demo', '@linalg', String(linalg)); }
  });
  await test('asked along the way: every Ask and every question inside an answer, with the reply; instructions to the tutor, app talk, imported entries and noted questions are left out', async () => {
    const { askedAlong, questionsIn, questions, READY_LEVEL } = await import('../../web/js/asked.js');
    const u = (id, kind, text, extra) => ({ id: '2026-02-01.' + id, ts: '2026-02-01T10:00:' + String(id).padStart(2, '0'), role: 'user', kind, text, ...extra });
    const t = (id, extra) => ({ id: '2026-02-01.' + id, ts: '2026-02-01T10:00:' + String(id).padStart(2, '0'), role: 'tutor', kind: 'message', text: 'reply', ...extra });
    const J = [
      u(1, 'ask', 'What does the mask hide?'), t(2, { replyTo: '2026-02-01.1', skills: ['4.3'] }),
      u(3, 'answer', 'It hides later tokens. But why is that free at inference? I guess.\n\n```\nx = y ? 1 : 2?\n```\n> is this quoted line a question?', { toTutor: 'can you draw it?', track: 'b' }),
      t(4, { track: 'a' }), t(5, { track: 'b' }),                                         // no replyTo: the next message of its own thread
      u(6, 'answer', '', { toTutor: 'shorter please, ok?' }),                             // only an instruction
      u(7, 'meta', 'why is the button blue?', { meta: true }), t(8, { meta: true, replyTo: '2026-02-01.7' }),
      u(9, 'ask', 'An old terminal question?', { imported: true }),
      u(10, 'ask', '> a selected sentence?\n\nWhy this one?', { quote: '2026-02-01.2' }), t(11, { replyTo: '2026-02-01.10' }),
      u(12, 'answer', 'Tokens are numbers. Right?'),                                       // a short tag keeps its sentence
      u(13, 'answer', 'No question here.'),
      u(14, 'ask', 'Kept as a noted question?'), t(15, { replyTo: '2026-02-01.14' }),
    ];
    const A = askedAlong(J, { items: [{ kind: 'question', ref: '2026-02-01.14', status: 'open' }] });
    assert(A.map(x => x.id.split('.')[1]).join() === '1,3,10,12', 'which entries: ' + A.map(x => x.id).join());
    const [a1, a3, a10, a12] = A;
    assert(a1.kind === 'ask' && a1.asked[0] === 'What does the mask hide?' && a1.reply === '2026-02-01.2' && a1.skills.join() === '4.3', JSON.stringify(a1));
    assert(a3.kind === 'answer' && a3.asked.join('|') === 'But why is that free at inference?' && a3.reply === '2026-02-01.5', JSON.stringify(a3));
    assert(a10.asked.join() === 'Why this one?' && a10.reply === '2026-02-01.11', JSON.stringify(a10));
    assert(a12.asked.join() === 'Tokens are numbers. Right?' && a12.reply === '2026-02-01.15', JSON.stringify(a12));
    assert(questionsIn('Is 1.5 enough? Or 2 (?) maybe. e.g. this one?').join('|') === 'Is 1.5 enough?|e.g. this one?', questionsIn('Is 1.5 enough? Or 2 (?) maybe. e.g. this one?').join('|'));
    // distance: computed from the tree as it is; nearest first; a branch counts with its leaves
    const meta = { foundations: [{ id: 'f', name: 'F', level: 1 }], skills: [{ id: '1', name: 'A', children: [{ id: '1.1', name: 'a', level: 3 }, { id: '1.2', name: 'b', level: 1 }] }, { id: '2', name: 'B', level: 0 }] };
    const N = { items: [{ id: 'n1', kind: 'question', status: 'open', needs: ['2', 'f', '1.1'] }, { id: 'n2', kind: 'question', status: 'open', needs: ['1'] }, { id: 'n3', kind: 'question', status: 'open', needs: ['1.2'], short: 's' },
      { id: 'n4', kind: 'question', status: 'done', needs: ['2'] }, { id: 'n5', kind: 'parked', status: 'open' }, { id: 'n6', kind: 'question', status: 'open', needs: ['gone'] }] };
    const st = () => questions(meta, N).map(q => `${q.note.id}:${q.state}:${q.met}/${q.total}`).join(' ');
    assert(READY_LEVEL === 2 && st() === 'n2:ready:1/1 n3:short:0/1 n4:answered:0/1 n6:waiting:0/1 n1:waiting:1/3', st());
    meta.skills[1].level = 2; meta.foundations[0].level = 2;
    assert(/n1:ready:3\/3/.test(st()), 'levels changed, so did the distance: ' + st());
  });
  await test('progress.md naming a closed note: check warns, resume flags it under "Resume here"; a mention that says it is closed is fine', async () => {
    const f = path.join(HOME, 'topics/demo/progress.md'), orig = fs.readFileSync(f, 'utf8');
    try {
      fs.writeFileSync(f, orig + '- Still to do: the residual stream link (n4).\n- n1 is open; n3 closed in .12.\n- Link to cells n4 and cells: n4 (another topic\'s note).\n');
      const out = learn('check', 'demo');
      assert(/progress\.md: line \d+ mentions n4, closed/.test(out) && !/mentions n[13]\b/.test(out), out);
      assert((out.match(/mentions n4, closed/g) || []).length === 1, 'only the demo line, not the one naming cells\' n4: ' + out);
      const r = learn('resume', 'demo');
      assert(/Possibly stale[^\n]*\n  n4 closed/.test(r) && !/^  n[13] closed/m.test(r), r.slice(0, 2000));
      // the bookkeeping in the learner's language, and a line wrapped before the word
      fs.writeFileSync(f, orig + '- Notatka n4 jest już zamknięta.\n- Klucz z n4\nzamknięty w .12.\n');
      assert(!/mentions n4/.test(learn('check', 'demo')), 'said closed in Polish, or on the next line');
      fs.writeFileSync(f, orig + '- Następne: n4 do zamknięcia.\n');
      assert(/mentions n4, closed/.test(learn('check', 'demo')), '"do zamknięcia" (still to close) is not "closed"');
      // not yet closed, in either language; and a next line that is a label of its own isn't about this one's ids
      for (const s of ['- n4 to be closed after the answer.\n', '- n4 nie została zamknięta.\n', 'Otwarte: n4, n7\nZamknięte: n1\n', '- Open: n4\n- n2 closed\n'])
        { fs.writeFileSync(f, orig + s); assert(/mentions n4, closed/.test(learn('check', 'demo')), 'not flagged: ' + JSON.stringify(s)); }
    } finally { fs.writeFileSync(f, orig); }
    assert(!/Possibly stale/.test(learn('resume', 'demo')), 'clean progress.md: no warning');
  });
  await test('focus left behind: when none of the last 10 lesson posts touched the focus, its parent or a child, resume and the snapshot say so (and a level rise); both threads count, prepared reviews do not', async () => {
    const code = "const S = require('./app/store'); const meta = f => ({ focus: f, skills: [{ id: '1', children: [{ id: '1.1' }, { id: '1.2' }] }, { id: '2', children: [{ id: '2.1' }] }] });"
      + " const p = (skills, more) => ({ id: 'x' + Math.random(), role: 'tutor', kind: 'message', skills, ...more }); const ten = sk => Array.from({ length: 10 }, () => p(sk));"
      + " const out = { drift: S.focusDrift(meta('1.1'), ten(['2.1'])), few: S.focusDrift(meta('1.1'), ten(['2.1']).slice(1)), parent: S.focusDrift(meta('1.1'), [...ten(['2.1']).slice(1), p(['1'])]),"
      + " child: S.focusDrift(meta('1'), [...ten(['2.1']).slice(1), p(['1.2'])]), sibling: S.focusDrift(meta('1.1'), ten(['1.2'])),"
      + " b: S.focusDrift(meta('1.1'), [...ten(['2.1']), p(['1.1'], { track: 'b' })]), queued: S.focusDrift(meta('1.1'), [...ten(['2.1']), p(['1.1'], { track: 'b', queue: true })]),"
      + " last: S.focusDrift(meta('1.1'), [p(['1.1']), ...ten(['2.1'])]) };"
      + " console.log(JSON.stringify(out));";
    const r = JSON.parse(execFileSync(process.execPath, ['-e', code], { cwd: CODE, env: ENV, encoding: 'utf8' }));
    assert(r.drift?.focus === '1.1' && r.drift.top[0][0] === '2.1' && r.drift.top[0][1] === 10, 'ten posts elsewhere: drift ' + JSON.stringify(r.drift));
    assert(r.few === null && r.parent === null && r.child === null, 'nine posts, or one on the parent or a child: no drift ' + JSON.stringify(r));
    assert(r.sibling?.focus === '1.1' && r.last?.focus === '1.1', 'a sibling, or a post before the last ten, is not the focus: ' + JSON.stringify(r));
    assert(r.b === null, 'thread b is a lesson line too: its post on the focus counts ' + JSON.stringify(r.b));
    assert(r.queued?.focus === '1.1', 'a prepared review (queue) does not count: ' + JSON.stringify(r.queued));
    // the wiring: demo's last ten posts are on 4.x and 6.x
    const f = path.join(HOME, 'topics/demo/topic.json'), orig = fs.readFileSync(f, 'utf8');
    try {
      assert(!/none of the last 10 lesson posts/.test(learn('resume', 'demo')), 'the demo topic as it is: no warning');
      learn('focus', 'demo', '1.2');
      assert(/\nnote: the focus is 1\.2, but none of the last 10 lesson posts touched it; they were on 4\.\d/.test(learn('resume', 'demo')), 'resume says it');
      assert(/- the focus is 1\.2, but none of the last 10/.test(learn('away', '--snapshot')), 'the snapshot says it');
    } finally { fs.writeFileSync(f, orig); }
  });
  await test('a term page with text after its :::fog block: check says to put it above (the fog closes the page)', async () => {
    const f = path.join(HOME, 'topics/demo/terms/temperature.md'), orig = fs.readFileSync(f, 'utf8');
    try {
      assert(/^:::fog/m.test(orig) && !/after the :::fog/.test(learn('check', 'demo')), 'the fixture page ends with its fog: no warning');
      fs.writeFileSync(f, orig + '\nAppended in a later lesson.\n');
      assert(/terms\/temperature\.md: text after the :::fog block/.test(learn('check', 'demo')), 'warned');
      fs.writeFileSync(f, orig.replace(/^:::fog\n/m, m => m + ':::aside Why\nnested\n:::\n```\n:::\n```\n'));
      assert(!/after the :::fog/.test(learn('check', 'demo')), 'a block and a code fence inside the fog are still the fog');
    } finally { fs.writeFileSync(f, orig); }
  });
  await test('a "Resume here" grown into a log: resume says so, and so does commit when it takes that progress.md (by name, its topic, or a whole commit that changed it); not for other paths or a short one', async () => {
    const f = path.join(HOME, 'topics/demo/progress.md'), orig = fs.readFileSync(f, 'utf8');
    const commit = (...p) => spawnSync(process.execPath, [BIN, 'commit', 'test', ...(p.length ? ['--', ...p] : [])], { env: ENV, encoding: 'utf8' });
    const warned = r => /^warning: \S*topics\/demo\/progress\.md "Resume here": Long: \d+ KB[^\n]*one current picture[^\n]*under ~4 KB\.$/m.test(r.stderr);
    try {
      fs.writeFileSync(f, orig.replace(/^## Resume here[^\n]*\n/m, m => m + Array.from({ length: 80 }, (_, i) => `- 2026-01-0${1 + (i % 9)} update ${i}: went on with the lesson, then a little more.\n`).join('')));
      assert(/⚠ Long: \d+ KB, read at every tutor start/.test(learn('resume', 'demo')), 'resume warns');
      for (const p of [['topics/demo/progress.md'], ['topics/demo']]) { const r = commit(...p); assert(r.status === 0 && warned(r), `commit ${p.join(' ') || '(everything)'}: ` + r.stdout + r.stderr); }
      const untouched = commit();
      assert(untouched.status === 0 && !/Resume here/.test(untouched.stderr), 'everything (no data repo here, so nothing changed by it): no warning: ' + untouched.stderr);
      const other = commit('topics/demo/topic.json');
      assert(other.status === 0 && !/Resume here/.test(other.stderr), 'another file: no warning: ' + other.stderr);
    } finally { fs.writeFileSync(f, orig); }
    const short = commit('topics/demo/progress.md');
    assert(short.status === 0 && !/Resume here/.test(short.stderr) && !/⚠ Long/.test(learn('resume', 'demo')), 'a short one: no warning: ' + short.stderr);
  });
  await test('share check finds personal traces in a code repo (topic titles, home path, data files in history); share export makes a fresh one-commit repo', async () => {
    const R = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-share-')), X = path.join(os.tmpdir(), 'learn-share-x-' + process.pid);
    const g = (...a) => execFileSync('git', a, { cwd: R, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const run = (...a) => spawnSync(process.execPath, [BIN, 'share', ...a], { env: ENV, encoding: 'utf8' });
    try {
      g('init', '-q'); g('config', 'user.email', 't@example.invalid'); g('config', 'user.name', 'Test Person');
      fs.writeFileSync(path.join(R, 'clean.md'), 'Nothing here.\n'); g('add', '-A'); g('commit', '-qm', 'init');
      const ok = run('check', '--dir', R);
      assert(ok.status === 0 && /nothing personal found/.test(ok.stdout), ok.stdout + ok.stderr);
      fs.mkdirSync(path.join(R, 'topics')); fs.writeFileSync(path.join(R, 'topics/x.md'), 'x'); g('add', '-A'); g('commit', '-qm', 'Session 2: lesson'); g('rm', '-rq', 'topics'); g('commit', '-qm', 'move data out');
      fs.writeFileSync(path.join(R, 'leak.md'), `My topic: How LLMs work (demo), notes in ${os.homedir()}/x\n`); g('add', '-A'); g('commit', '-qm', 'leak');
      const bad = run('check', '--history', '--dir', R);
      assert(bad.status === 1 && /your topic[\s\S]*leak\.md:1  \[How LLMs work \(demo\)\]/.test(bad.stdout) && /home path[\s\S]*leak\.md:1/.test(bad.stdout)
        && /lesson commit[\s\S]*Session 2/.test(bad.stdout) && /author email[\s\S]*t@example\.invalid/.test(bad.stdout) && /data files in history[\s\S]*topics\/x\.md/.test(bad.stdout) && /share export/.test(bad.stdout), bad.stdout);
      const ex = run('export', X);
      assert(ex.status === 0 && fs.existsSync(path.join(X, 'bin/learn')) && fs.existsSync(path.join(X, 'AGENTS.md')) && !fs.existsSync(path.join(X, 'data')), ex.stdout + ex.stderr);
      assert(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: X, encoding: 'utf8' }).trim() === '1', 'one commit');
      assert(/not empty/.test(run('export', X).stderr), 'refuses a non-empty dir');
    } finally { fs.rmSync(R, { recursive: true, force: true }); fs.rmSync(X, { recursive: true, force: true }); }
  });
  await test('knowledge pill: where they stand, short, for a reader who knows the subject: skills grouped by level, foundations, recent corrections, about them (background, how they learn; not app-specific sections); no process, no subject, no ids; --write / --all', async () => {
    const t = learn('pill', 'demo');
    assert(/^# What I understand: How LLMs work \(demo\)/.test(t) && /^\*\*(Can [^*]+|Heard of it) \(\d\):\*\* \S/m.test(t) && /^\*\*Not yet:\*\* /m.test(t) && /\*\*About them:\*\*/.test(t), t.slice(0, 1500));
    assert(/A fictional learner used by the tests/.test(t) && /Their tutors noticed: Explanation first, then one question/.test(t) && !/Dark theme/.test(t), 'about them: ' + t.slice(-800));
    assert(t.length < 4000 && !/^\s*- [✓◐✗]|Covered:|Difficulty:|Not covered yet|^## /m.test(t) && !/\*\*\d+\.\d+ /.test(t), 'process or per-skill detail left: ' + t.slice(0, 2500));
    assert(!/\b[Yy]ou\b/.test(t.split('\n').filter(l => !l.startsWith('>')).join('\n')), 'second person: ' + t);
    assert(!/\]\((msg|skill|term|wiki):|\b20\d\d-\d\d-\d\d\.\d+\b/.test(t), 'workspace links or message ids left: ' + (t.match(/.*(\]\((msg|skill|term|wiki):|\b20\d\d-\d\d-\d\d\.\d+\b).*/) || [])[0]);
    assert(/wrote \S*learner\/pills\/demo\.md/.test(learn('pill', 'demo', '--write')) && fs.readFileSync(path.join(HOME, 'learner/pills/demo.md'), 'utf8') === t, 'written');
    assert(/pills\/cells\.md/.test(learn('pill', '--all')), '--all');
    const P = (await api('/api/pill/demo')).text;
    assert(P.split('\n')[0] === t.split('\n')[0], 'api');
    // a Polish learner reads its own words in Polish (the content is theirs already)
    try {
      setConfig({ language: 'pl' });
      const pl = learn('pill', 'demo');
      assert(/^# Co rozumiem: /.test(pl) && /^\*\*Ogólnie:\*\* /m.test(pl) && /\*\*O uczniu:\*\*/.test(pl) && !/What I understand|Overall|About them|Their tutors/.test(pl), pl.slice(0, 1500));
    } finally { setConfig(); }
  });
  await test('new, import, terms, doctor: a topic made in the terminal, an old terminal session imported as dated journal entries, the glossary names, the setup checks', async () => {
    const H = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-cli-')), env = { ...ENV, LEARN_HOME: H };
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { env, encoding: 'utf8' });
    try {
      assert(run('new', 'Bad_Slug').status === 1, 'a bad slug is refused');
      assert(/^created .*topics\/tides/.test(run('new', 'tides', 'Tides and the moon').stdout), 'new');
      assert(JSON.parse(fs.readFileSync(path.join(H, 'topics/tides/topic.json'), 'utf8')).title === 'Tides and the moon', 'title');
      const again = run('new', 'tides', 'Again');
      assert(again.status === 1 && /exists/.test(again.stderr), 'an existing topic is not overwritten: ' + again.stderr);
      // a Claude Code transcript: consecutive turns of one side join, tool calls, harness lines and torn lines are left out
      const L = (type, ts, content, extra = {}) => JSON.stringify({ type, timestamp: ts, message: { content }, ...extra });
      fs.writeFileSync(path.join(H, 'old.jsonl'), [
        L('user', '2026-01-05T12:00:00.000Z', 'teach me about tides'),
        L('assistant', '2026-01-05T12:00:05.000Z', [{ type: 'text', text: 'Two bulges.' }, { type: 'tool_use', name: 'x' }]),
        L('assistant', '2026-01-05T12:00:06.000Z', [{ type: 'text', text: 'Why two?' }]),
        L('user', '2026-01-05T12:00:07.000Z', 'hidden', { isMeta: true }),
        L('user', '2026-01-05T12:00:08.000Z', '<system-reminder>x</system-reminder>'),
        'not json',
        L('user', '2026-01-07T12:00:00.000Z', 'inertia'),
      ].join('\n'));
      assert(run('import').status === 1, 'import without arguments is a usage error');
      const imp = run('import', path.join(H, 'old.jsonl'), '--topic', 'tides');
      assert(/^imported 4 entries into tides \(2026-01-05, 2026-01-07\)/.test(imp.stdout), imp.stdout + imp.stderr);
      const day = d => fs.readFileSync(path.join(H, 'topics/tides/journal', d + '.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
      const d1 = day('2026-01-05'), d2 = day('2026-01-07');
      assert(d1.length === 3 && d1[0].kind === 'session' && /old\.jsonl/.test(d1[0].text) && d1[1].role === 'user' && d1[1].imported && d1[2].role === 'tutor' && d1[2].text === 'Two bulges.\n\nWhy two?', JSON.stringify(d1));
      assert(d2.length === 1 && d2[0].id === '2026-01-07.1' && d2[0].text === 'inertia' && d2[0].ts === '2026-01-07T12:00:00.000Z', JSON.stringify(d2));
      // imported turns are history: no open question, nothing waiting for a tutor
      assert(/no pending question/.test(run('pending', 'tides').stdout), 'pending after import');
      run('term', 'add', 'tides', 'spring tide', '--short', 'The larger tide at new and full moon.');
      run('term', 'add', 'tides', 'neap tide', '--short', 'The smaller tide at the half moons.');
      assert(run('terms', 'tides').stdout.trim() === 'spring tide, neap tide', 'terms: ' + run('terms', 'tides').stdout);
      // doctor with the fake tutor: the agent checks are skipped, Node and git must pass
      const doc = run('doctor');
      assert(doc.status === 0 && /✓ Node 22\+/.test(doc.stdout) && /✓ git/.test(doc.stdout) && /Chrome \(tests only\)/.test(doc.stdout) && /All set/.test(doc.stdout), doc.stdout + doc.stderr);
    } finally { fs.rmSync(H, { recursive: true, force: true }); }
  });
  // #260: a term's card shows on hover inside the question box; one that says the box's rubric gives the answer away
  await test('a glossary card linked from an open question box that repeats its rubric is warned about, by term add and by post (#260)', async () => {
    const H = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-card-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(H, 'topics'), { recursive: true });
    const env = { ...ENV, LEARN_HOME: H, LEARN_PORT: SPARE[206] };
    const run = (input, ...a) => spawnSync(process.execPath, [BIN, ...a], { env, input, encoding: 'utf8' });
    try {
      let r = run('About the virus.\n\n:::question\n**Hepatitis B** is a virus that lives inside liver cells and barely harms them. Yet the liver gets inflamed. Where does that damage come from?\n:::', 'post', '--topic', 'cells',
        '--expect', 'Killer T cells recognise the infected liver cells and destroy them by programmed cell death: the immune response, not the virus. Wrong: antibodies attacking the cells.');
      assert(r.status === 0, 'the question: ' + r.stderr);
      // a card that says the answer: warned (it is added all the same: the tutor rewords it)
      r = run('', 'term', 'add', 'cells', 'hepatitis B', '--short', 'A liver virus: the damage comes from killer T cells that recognise the infected cells and destroy them; the immune response, not the virus, does the harm.');
      assert(r.status === 0 && /warning: the card of "hepatitis B", linked from the open question box of [\d.-]+, repeats its rubric's words \([^)]*killer[^)]*\)/.test(r.stderr), 'term add: ' + r.stderr);
      // one that says what the box says, or nothing of the rubric: not warned
      r = run('', 'term', 'add', 'cells', 'liver', '--short', 'The large organ under the right ribs that stores sugar and makes bile.');
      assert(r.status === 0 && !/warning: the card/.test(r.stderr), 'a harmless card warned: ' + r.stderr);
      // post: the new box links a term whose card says the new rubric
      run('', 'term', 'add', 'cells', 'killer T cell', '--short', 'A lymphocyte that reads virus pieces held in MHC cups on the surface of a cell, and makes that cell die.');
      r = run('Next.\n\n:::question\nWhat does a killer T cell look for on an infected cell?\n:::', 'post', '--topic', 'cells', '--expect', 'Pieces of virus proteins held out in MHC cups on the surface of the infected cell.');
      assert(r.status === 0 && /warning: the card of "killer T cell", linked from this message's question box, repeats its rubric's words/.test(r.stderr), 'post: ' + r.status + ' ' + r.stderr);
      r = run('And.\n\n:::question\nWhat does a killer T cell do once it has found one?\n:::', 'post', '--topic', 'cells', '--expect', 'It makes the cell destroy itself; the virus factory goes with it.');
      assert(r.status === 0 && !/warning: the card/.test(r.stderr), 'a card that keeps clear of the rubric warned: ' + r.stderr);
      // the lines about its name are on the card too, each weighed on its own (#291)
      run('', 'term', 'add', 'cells', 'polycythaemia', '--short', 'A state seen in people who live high in the mountains.');
      run('And.\n\n:::question\nWhat does the name **polycythaemia** tell you?\n:::', 'post', '--topic', 'cells', '--expect', 'Many cells in the blood.');
      r = run('', 'term', 'set', 'cells', 'polycythaemia', '--roots', 'poly = many; cyt = cell; -aemia = blood');
      assert(r.status === 0 && /warning: the roots: line on the card of "polycythaemia", linked from the open question box/.test(r.stderr), 'roots that answer the box: ' + r.stderr);
      r = run('', 'term', 'set', 'cells', 'polycythaemia', '--hook', 'think of thin mountain air');
      assert(r.status === 0 && !/warning/.test(r.stderr), 'a harmless hook warned: ' + r.stderr);
    } finally { fs.rmSync(H, { recursive: true, force: true }); }
  });
  await test('glossary metadata: full and parts parse; entries without them are unchanged', async () => {
    const t = await api('/api/topic/demo');
    const bpe = t.glossary.find(g => g.term === 'BPE'), kv = t.glossary.find(g => g.term === 'KV cache'), tok = t.glossary.find(g => g.term === 'token');
    assert(bpe.full === '**B**yte-**P**air **E**ncoding' && bpe.parts.join() === 'token,vocabulary,tokenizer' && bpe.skill === '1.3' && /^A way to build/.test(bpe.short), JSON.stringify(bpe));
    assert(kv.full && kv.refs.length === 1 && /^Memory holding/.test(kv.short), JSON.stringify(kv));
    assert(tok.full === null && !tok.parts.length && /^A chunk of text/.test(tok.short), JSON.stringify(tok));
    assert(/^demo: ok$/m.test(learn('check', 'demo')), 'check warnings on the fixture');
  });

  await test('wiki pages: served with the topic, links to them checked', async () => {
    const t = await api('/api/topic/demo');
    assert(t.pages.map(p => p.name + ':' + p.title).join() === 'index:How LLMs work,notes-on-softmax:Softmax notes,residual-stream:How x is built, layer by layer', JSON.stringify(t.pages.map(p => p.name)));
    const bad = path.join(HOME, 'topics/demo/pages/zz-bad.md');
    fs.writeFileSync(bad, '# Bad\n\n[gone](wiki:page/nope) [ok](wiki:page/residual-stream) [list](wiki:pages) [a foundation](skill:linalg)\n');
    const out = learn('check', 'demo');
    fs.rmSync(bad);
    assert(/pages\/zz-bad\.md: broken link wiki:page\/nope/.test(out) && !/residual-stream/.test(out) && !/wiki:pages/.test(out) && !/skill:linalg/.test(out), out);
  });

  await test('term pages: served with the topic, shown by term show / term pages, checked', async () => {
    const t = await api('/api/topic/demo');
    const tp = t.termPages.find(p => p.name === 'temperature');
    assert(tp && !/^# /.test(tp.text) && /^Temperature \$T\$ is/.test(tp.text) && /:::fog/.test(tp.text), JSON.stringify(t.termPages).slice(0, 300));
    const show = learn('term', 'show', 'demo', 'temperature');
    assert(/^page: \S*topics\/demo\/terms\/temperature\.md \(updated \d{4}-\d{2}-\d{2}, \d+ chars\)$/m.test(show) && /Top-k and top-p/.test(show), show);
    assert(/page: none yet \(write it as \S*topics\/demo\/terms\/kv-cache\.md/.test(learn('term', 'show', 'demo', 'KV cache')), 'no page yet');
    const pages = learn('term', 'pages', 'demo');
    assert(/^  temperature +temperature\.md +updated/m.test(pages) && /without a page \(messages\): token \(\d+\)/.test(pages), pages);
    const dir = path.join(HOME, 'topics/demo/terms'), tmp = ['zz-nothing.md', 'softmax.md', 'soft-max.md', 'Bad Name.md'];
    fs.writeFileSync(path.join(dir, tmp[0]), 'x'); fs.writeFileSync(path.join(dir, tmp[1]), '[ok](term:temperature), as code: `![x](media:none.png)` `[y](msg:2099-01-01.1)`\n\n```\n[z](skill:99)\n```\n'); fs.writeFileSync(path.join(dir, tmp[2]), '[gone](term:nope)'); fs.writeFileSync(path.join(dir, tmp[3]), 'x');
    const out = learn('check', 'demo');
    for (const f of tmp) fs.rmSync(path.join(dir, f));
    assert(/terms\/zz-nothing\.md: no glossary term or alias is called that/.test(out) && /terms\/soft-max\.md: "softmax" already has terms\/softmax\.md/.test(out)
      && /terms\/soft-max\.md: broken link term:nope/.test(out) && /terms\/: Bad Name\.md: not shown/.test(out) && !/temperature|none\.png|2099|skill:99/.test(out), out);
  });

  if (!await openPage()) return;

  // The learner, on another machine, was asked for the token again in a new tab of a browser that
  // already had it: the cookie was SameSite=Strict, which a tab opened from a link on another page
  // doesn't send.
  await test('from another machine, in a browser: the token link once; a second tab, a link from another page and the link itself on another page do not ask again; a changed token asks once', async () => {
    const rhome = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-remote-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(rhome, 'topics'), { recursive: true });
    const rport = SPARE[151], RB = `http://localhost:${rport}`;
    const srv = serveOwn({ ...ENV, LEARN_HOME: rhome, LEARN_PORT: rport, LEARN_TEST_REMOTE: '1' });
    const tokenFile = path.join(rhome, '.access-token');
    const inApp = `/· learn$/.test(document.title) && !!document.querySelector('.thread .msg')`;
    const asked = `/bin\\/learn allow/.test(document.body.innerText) && /isn't known here yet/.test(document.body.innerText)`;
    const elsewhere = href => 'data:text/html,' + encodeURIComponent(`<title>elsewhere</title><a id="go" href="${href}">the tutor</a>`);
    let tabs = [];
    try {
      await srv.up(() => fetch(RB + '/api/ping').then(r => r.status === 401).catch(() => false), 'remote server');
      const tok = fs.readFileSync(tokenFile, 'utf8').trim();
      await page.nav(RB + '/#/demo/learn', 600);
      assert(await page.eval(asked), 'a browser without the token got in');
      await page.nav(`${RB}/?token=${tok}#/demo/learn`, 600);
      await page.waitFor(inApp);
      assert(!(await page.eval('location.href')).includes('token'), 'token left in the address bar: ' + await page.eval('location.href'));
      // a second tab of the same browser
      tabs = await page.openTabs(RB + '/#/demo/learn', 1);
      const second = await until(async () => (await page.tabs()).find(t => t.id === tabs[0] && t.title && !/^about:/.test(t.url) && t.title !== 'about:blank'), 'second tab');
      await sleep(600);
      const title = (await page.tabs()).find(t => t.id === tabs[0]).title;
      assert(/· learn$/.test(title), `second tab asked for the token (title "${title}", was "${second.title}")`);
      // a tab that gets here from a link on another page
      await page.nav(elsewhere(RB + '/#/demo/learn'), 300);
      await page.click('#go', 600);
      await page.waitFor(inApp).catch(async () => { throw new Error('a link from another page asked for the token: ' + await page.eval('document.body.innerText.slice(0, 80)')); });
      // everything the page does from there: live updates (EventSource), a read, a change
      assert(await page.eval(`new Promise(r => { const e = new EventSource('/api/events'); e.onmessage = () => { e.close(); r(true); }; e.onerror = () => { e.close(); r(false); }; })`), 'live updates refused');
      assert(await page.eval(`fetch('/api/topics').then(r => r.status)`) === 200, 'read refused');
      assert(await page.eval(`fetch('/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'from the other machine' }) }).then(r => r.status)`) === 200, 'change refused');
      // the token link itself, followed from another page, in a browser that has no cookie yet
      // (127.0.0.1 is another host than localhost, so the cookie above isn't its)
      await page.nav(elsewhere(`http://127.0.0.1:${rport}/?token=${tok}#/demo/learn`), 300);
      await page.click('#go', 600);
      await page.waitFor(inApp).catch(async () => { throw new Error('the token link on another page did not let in: ' + await page.eval('document.body.innerText.slice(0, 80)')); });
      // the token changed on the server: asked once (no redirect loop), and the new link works
      fs.writeFileSync(tokenFile, 'another-token-for-the-acceptance-test\n');
      await page.nav(RB + '/#/demo/learn', 600);
      assert(await page.eval(asked), 'old cookie still lets in after the token changed');
      // the waiting page, and the person letting this browser in from a terminal: the page opens the app by itself, where it was going
      await page.shot('access-waiting');
      const code = await page.eval(`document.querySelector('.code').textContent`);
      const let1 = spawnSync(process.execPath, [BIN, 'allow'], { env: { ...ENV, LEARN_HOME: rhome, LEARN_PORT: rport, LEARN_TEST_REMOTE: '1', LEARN_ALLOW_TEST: '1' }, encoding: 'utf8' });
      assert(let1.status === 0 && let1.stdout.includes(`let in: ${code}`), 'allow: ' + let1.stdout + let1.stderr);
      await page.waitFor(inApp, { timeout: 12000 });
      assert(/#\/demo\/learn$/.test(await page.eval('location.href')), 'let in, but not where it was going: ' + await page.eval('location.href'));
      await page.nav(`${RB}/?token=another-token-for-the-acceptance-test#/demo/learn`, 600);
      await page.waitFor(inApp);
      await page.nav(RB + '/#/demo/tree', 600);
      await page.waitFor(`/· learn$/.test(document.title)`);
    } finally { await page.closeTabs(tabs); srv.kill(); fs.rmSync(rhome, { recursive: true, force: true }); await page.nav('about:blank', 100); page.errors.length = 0; }
  });
}
