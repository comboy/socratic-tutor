// The learning data as files: commit, push, a new topic, old sessions imported.
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('../store');
const T = require('../session');
const { BIN, argv, flags, die, resumeHere, resumeHereLong } = require('./common');

const commands = {};

// `commit "message"` commits everything; `commit "message" -- paths…` only those files/directories
// (relative to the data home). Use paths when someone else may be writing: a background job while
// a tutor works, or the tutor while a job runs, so neither commits the other's half-written files.
commands.commit = () => {
  const i = argv.indexOf('--');
  const msg = (i >= 0 ? argv.slice(0, i) : argv).join(' ').trim();
  const paths = i >= 0 ? argv.slice(i + 1).map(S.dataPath) : [];
  if (i >= 0 && !paths.length) die('usage: commit "message" [-- path…]   (paths relative to the data home, e.g. topics/<t>/terms)');
  if (!paths.length) {
    const jobs = S.readJSON(path.join(S.STATE, 'jobs.json'), null);
    const job = jobs?.runner && T.alive(jobs.runner.pid) && jobs.current?.name;
    const tutor = process.env.LEARN_JOB && T.launcherAlive();
    if (job && process.env.LEARN_JOB !== job) console.error(`warning: the background job "${job}" is running and may be mid-edit; this commit takes its files too. Next time: bin/learn commit "…" -- <your files>`);
    else if (tutor) console.error('warning: a tutor session may be writing too; this commit takes its files as well. Next time: bin/learn commit "…" -- <your files>');
  }
  const said = S.commitData(msg || `Update learning data ${S.localDate()}`, paths);
  console.log(said);
  // a topic's progress.md among what was committed (named, its topic's folder, or everything) whose
  // "Resume here" has grown into a log: said here too (common.js RH_MAX)
  // (committing everything: only the progress.md files this commit changed, not every long one a
  // tutor elsewhere is in the middle of)
  const slugs = new Set();
  let changed = null;
  const inCommit = () => changed ??= (() => { try { return /^committed /m.test(said) ? require('child_process').execFileSync('git', ['diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD'], { cwd: S.ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n') : []; } catch { return []; } })();
  for (const p of paths.length ? paths : ['.']) {
    const m = String(p).match(/^topics\/([a-z0-9][a-z0-9-]*)(\/progress\.md)?\/?$/);
    for (const s of m ? [m[1]] : ['.', 'topics', 'topics/'].includes(p) ? S.listTopics().filter(t => inCommit().includes(`topics/${t}/progress.md`)) : []) slugs.add(s);
  }
  for (const s of slugs) {
    const file = path.join(S.topicDir(s), 'progress.md'), long = fs.existsSync(file) && resumeHereLong(resumeHere(S.readText(file, '')));
    if (long) console.error(`warning: ${S.shown(file)} "Resume here": ${long}`);
  }
  // a private backup (the learner said yes, 2026-12-01): pushed in the background, so the tutor
  // doesn't wait for the network; a failure lands on the app's "Waiting on you" page (store.js pushData)
  if (/^committed /m.test(said) && S.hasRemote()) {
    const { spawn } = require('child_process');
    spawn(process.execPath, [BIN, 'push', '--background'], { detached: true, stdio: 'ignore', env: process.env }).unref();
  }
};

// `push`: push the data repo (and the learner folder's, when it is a repo of its own) to its
// remote now. --background (what commit starts): quiet, and one at a time: a push started while
// another runs leaves a mark, and the running one pushes once more when it is done.
commands.push = () => {
  const bg = argv.includes('--background');
  const lock = path.join(S.STATE, 'push.lock'), again = path.join(S.STATE, 'push.again');
  S.ensureDir(S.STATE);
  try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); }
  catch {
    const pid = Number(fs.readFileSync(lock, 'utf8')) || 0;
    // (a lock older than a push can take is left over: its pid may belong to another process by now)
    let age = Infinity; try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch {}
    if (pid && T.alive(pid) && age < 10 * 60e3) { fs.writeFileSync(again, ''); if (!bg) console.log('a push is running; it pushes this commit too when it is done'); return; }
    fs.writeFileSync(lock, String(process.pid));
  }
  try {
    for (let i = 0; i < 5; i++) {
      try { fs.unlinkSync(again); } catch {}
      const r = S.pushData({ by: bg ? 'commit' : 'push' });
      if (!bg) {
        if (!r.length) console.log(process.env.LEARN_NO_GIT ? 'not pushed (LEARN_NO_GIT)' : 'the data home is not a git repo');
        for (const x of r) console.log(x.state === 'pushed' ? `pushed${x.n ? ` ${x.n} commit(s)` : ''}: ${x.repo}` : x.state === 'current' ? `up to date: ${x.repo}` : x.state === 'no-remote' ? `no remote, nothing to push: ${x.repo}` : `push failed: ${x.repo}: ${x.error} (on the learner's "Waiting on you" page now)`);
        if (r.some(x => x.state === 'failed')) process.exitCode = 1;
      }
      if (!fs.existsSync(again)) break;
    }
  } finally { try { fs.unlinkSync(lock); } catch {} }
};

commands.new = () => {
  const [slug, ...title] = argv;
  if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) die('usage: new <slug> "Title"');
  console.log('created ' + S.createTopic(slug, title.join(' ') || slug));
};

commands.import = () => {
  const f = flags(argv, { topic: 'string' });
  if (!f.topic || !f._.length) die('usage: import <transcript.jsonl>... --topic t');
  const all = [];
  f._.forEach((file, si) => {
    let turn = null;
    const flush = () => { if (turn && turn.text.trim()) all.push(turn); turn = null; };
    all.push({ role: 'system', kind: 'session', text: `Terminal session (imported from ${path.basename(file)})`, ts: null, _file: si });
    const startIdx = all.length - 1;
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let d; try { d = JSON.parse(line); } catch { continue; }
      if (!['user', 'assistant'].includes(d.type) || d.isSidechain || d.isMeta) continue;
      const c = d.message && d.message.content;
      let txt = typeof c === 'string' ? c : (c || []).filter(b => b.type === 'text').map(b => b.text).join('\n\n');
      txt = (txt || '').trim();
      if (!txt || /^<(command|local-command|system-reminder|task-notification)/.test(txt) || /^Caveat:/.test(txt)) continue;
      const role = d.type === 'user' ? 'user' : 'tutor';
      if (turn && turn.role === role) { turn.text += '\n\n' + txt; continue; }
      flush();
      turn = { role, kind: 'message', text: txt, ts: d.timestamp, imported: true };
    }
    flush();
    all[startIdx].ts = all[startIdx + 1] ? all[startIdx + 1].ts : new Date().toISOString();
  });
  all.sort((a, b) => a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0);
  const byDate = new Map();
  for (const e of all) { delete e._file; const dt = S.localDate(new Date(e.ts)); (byDate.get(dt) || byDate.set(dt, []).get(dt)).push(e); }
  let n = 0;
  for (const [dt, es] of byDate) { n += S.appendJournal(f.topic, es, dt).length; }
  console.log(`imported ${n} entries into ${f.topic} (${[...byDate.keys()].join(', ')})`);
};

module.exports = { commands };
