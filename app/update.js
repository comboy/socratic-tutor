// Self-update: this code checkout against its git remote (`bin/learn update`, the System page).
//
// The owner asked (2026-12-02) for a newer version on GitHub to show up quietly ("maybe a dot on
// settings, then a button there") and for the button to update by itself. So:
//  - check: a plain `git fetch` of the branch's upstream remote, at most about once a day (the
//    server does it in the background) or when asked. Nothing personal is sent: a fetch only says
//    which commits this clone has. No prompt of any kind (GIT_TERMINAL_PROMPT, ssh BatchMode, as
//    in store.js pushData); a failed fetch is "couldn't check", never a needs-you item.
//    state/update.json keeps when it last checked and what the last update did; everything else
//    (ahead, behind, local changes) is read from git each time, since agents commit here all day.
//  - apply: only a fast-forward (`git merge --ff-only`) of a clean checkout. Agents commit to this
//    repo locally: with commits of its own (ahead, diverged) or uncommitted changes in tracked
//    files, nothing is touched and the reason says how many. data/ is gitignored here and is its
//    own repo: an update that would write a file in it (or over any ignored file) is refused.
//  - never during a lesson's reply, a tutor starting, a message on its way or background jobs (they
//    change this code too): `busy` says why, and the button tries again later.
// After a fast-forward the server restarts into the new code (app/server.js, after
// POST /api/update/apply), the browsers reload the pages (they do for any web/ change), the
// running tutor is told at its next message which docs changed (session.js newsSince), and the
// launcher in the terminal keeps the code it started with until bin/learn starts again.
// No remote, no upstream, not a git checkout, a detached HEAD: `available: false` with the reason.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const S = require('./store');

// LEARN_UPDATE_REPO: the checkout to check and update (tests point it at a throwaway clone).
// LEARN_UPDATE=off: not available at all (the demo, which runs on this checkout next to a real tutor).
const REPO = path.resolve(process.env.LEARN_UPDATE_REPO || S.CODE);
const FILE = path.join(S.STATE, 'update.json');
const CHECK_EVERY = 20 * 3600e3;      // "about once a day", wherever the day's first start falls
const RETRY_FAILED = 6 * 3600e3;      // offline, or the remote was down: try again later that day
// files the launcher (bin/learn's long-running process in the terminal) has loaded
const LAUNCHER_CODE = /^(bin\/learn|app\/(launcher|session|agent|store|client|access)\.js)$/;

let ghPath;
function hasGh() {
  if (ghPath === undefined) { try { ghPath = require('child_process').execFileSync('sh', ['-c', 'command -v gh'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; } catch { ghPath = null; } }
  return !!ghPath;
}
// async: a fetch may take seconds, and the server must go on answering meanwhile
function git(args, { timeout = 15e3 } = {}) {
  // (no prompt of any kind, also where an editor's terminal set GIT_ASKPASS: an empty one makes git skip
  // askpass altogether; and never another repository's GIT_DIR from the environment)
  const env = { ...process.env, ...S.NO_PROMPT_GIT, GIT_MERGE_AUTOEDIT: 'no', LC_ALL: 'C' };
  delete env.GIT_DIR; delete env.GIT_WORK_TREE; delete env.GIT_INDEX_FILE;
  return new Promise((resolve, reject) => execFile('git', args, { cwd: REPO, encoding: 'utf8', timeout, maxBuffer: 4e6, env },
  (err, stdout, stderr) => err ? reject(Object.assign(err, { stderr })) : resolve(stdout)));
}
const tryGit = (args, o) => git(args, o).then(s => s.trim(), () => null);
// a one-line reason from git's error, never with a credential in it
// (git's first fatal: line names the problem; the ones after it are advice)
const why = e => {
  const lines = String(e?.stderr || e?.message || e).split('\n').map(l => l.trim()).filter(l => l && !/^hint:/.test(l));
  const fatal = lines.find(l => /^(fatal|error):/.test(l));
  return (fatal ? fatal.replace(/^(fatal|error):\s*/, '') : lines.slice(-2).join(' '))
    .replace(/\/\/[^@\s/]*@/g, '//').replace(/\b(gh[pousr]_|github_pat_)\w+/g, '***').slice(0, 200) || 'no reason given';
};

function readState() { try { return S.readJSON(FILE, {}) || {}; } catch { return {}; } }
function writeState(patch) { S.ensureDir(S.STATE); const st = { ...readState(), ...patch }; S.writeJSON(FILE, st); return st; }

const COMMIT = '%h%x09%cI%x09%s';
const commits = out => (out || '').split('\n').filter(Boolean).map(l => { const [hash, date, ...s] = l.split('\t'); return { hash, date, subject: s.join('\t') }; });

// Where this checkout stands, from git alone (no network): what the last fetch brought is
// "behind". -> { available: false, reason } or { available: true, head, branch, upstream, … }
async function info() {
  const st = readState();
  const base = { checkedAt: st.checkedAt || null, checkError: st.checkError || null, applied: st.applied || null };
  if (process.env.LEARN_UPDATE === 'off') return { available: false, reason: 'turned off here (LEARN_UPDATE=off, as in the demo)', ...base };
  const top = await tryGit(['rev-parse', '--show-toplevel']);
  if (!top || S.realish(top) !== S.realish(REPO)) return { available: false, reason: 'not a git checkout', ...base };
  const head = commits(await tryGit(['log', '-1', `--format=${COMMIT}`]))[0] || null;
  const ref = await tryGit(['symbolic-ref', '-q', 'HEAD']);
  if (!ref) return { available: false, reason: 'detached HEAD (no branch checked out)', head, ...base };
  const branch = ref.replace(/^refs\/heads\//, '');
  const remote = await tryGit(['config', '--get', `branch.${branch}.remote`]);
  const upstream = remote && remote !== '.' ? await tryGit(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']) : null;
  if (!upstream) return { available: false, reason: (await tryGit(['remote'])) ? `the branch ${branch} tracks no remote branch` : 'no git remote', head, branch, ...base };
  const url = ((await tryGit(['remote', 'get-url', remote])) || remote).replace(/\/\/[^@/]*@/, '//');
  const [ahead, behind] = ((await tryGit(['rev-list', '--left-right', '--count', 'HEAD...@{u}'])) || '0 0').split(/\s+/).map(Number);
  const dirty = ((await tryGit(['status', '--porcelain', '--untracked-files=no'])) || '').split('\n').filter(Boolean).length;
  const incoming = behind ? commits(await tryGit(['log', '-50', `--format=${COMMIT}`, 'HEAD..@{u}'])) : [];
  const state = ahead && behind ? 'diverged' : behind ? 'behind' : ahead ? 'ahead' : 'current';
  const n = (k, one, many = one + 's') => `${k} ${k === 1 ? one : many}`;
  // why the button can't update now (beyond the tutor being busy, which the server adds)
  const blocked = !behind ? null
    : ahead ? `this checkout has ${n(ahead, 'commit')} of its own that ${upstream} doesn't, and ${upstream} has ${n(behind, 'new one')}: diverged, so they need merging by hand (an agent can: git pull --rebase, then bin/learn test)`
    : dirty ? `${n(dirty, 'file')} changed here and not committed yet (an agent at work?): it updates once they are committed`
    : null;
  return { available: true, head, branch, remote, upstream, url, ahead, behind, dirty, state, incoming, more: Math.max(0, behind - incoming.length), blocked, ...base };
}

// Fetch when the last check is old enough (or `force`), and record it. -> info()
let fetching = null;
async function check({ force = false } = {}) {
  const st = readState(), age = Date.now() - (Date.parse(st.checkedAt) || 0);
  if (!force && age < (st.checkError ? RETRY_FAILED : CHECK_EVERY)) return info();
  const i = await info();
  if (!i.available || !i.remote) return i;
  fetching ||= (async () => {
    const helper = hasGh() ? ['-c', 'credential.helper=!gh auth git-credential'] : [];   // (as pushData: a private fork over https)
    let err = null;
    try { await git([...helper, 'fetch', '--quiet', '--no-tags', i.remote], { timeout: 60e3 }); } catch (e) { err = `couldn't check: ${why(e)}`; }
    writeState({ checkedAt: new Date().toISOString(), checkError: err });
  })().finally(() => { fetching = null; });
  await fetching;
  return info();
}
// Due for a background check? (cheap: reads one small file)
function due() {
  if (process.env.LEARN_UPDATE === 'off') return false;
  const st = readState(), age = Date.now() - (Date.parse(st.checkedAt) || 0);
  return age >= (st.checkError ? RETRY_FAILED : CHECK_EVERY);
}

// The reason an update must wait, or null. status: the server's (phase, queued); jobs: running.
function busy(status, jobsRunning) {
  if (jobsRunning) return 'background jobs are running (they change this code too): try again when they have finished';
  const p = status?.phase;
  if (p === 'thinking') return 'the tutor is writing a reply: try again once it is posted';
  if (p === 'handoff' || p === 'starting') return 'a tutor is starting: try again in a minute';
  if (status?.queued > 0) return 'a message is on its way to the tutor: try again once it is answered';
  return null;
}

// Fast-forward to the upstream, after a fresh fetch. The caller has checked `busy`.
// -> { updated: false, why } | { updated: true, from, to, n, subjects, files, restart, relaunch, docs }
let applying = false;
async function apply({ canApply = () => null } = {}) {
  if (applying) return { updated: false, why: 'an update is already running' };
  applying = true;
  try {
    let i = await check({ force: true });
    if (!i.available) return { updated: false, why: `not available: ${i.reason}` };
    if (!i.behind) return { updated: false, current: true, why: i.ahead ? `nothing new on ${i.upstream} (this checkout is ${i.ahead} commit${i.ahead > 1 ? 's' : ''} ahead of it)` : `already up to date with ${i.upstream}`, info: i };
    if (i.blocked) return { updated: false, why: i.blocked, info: i };
    const from = i.head;
    const files = ((await tryGit(['diff', '--name-only', 'HEAD', '@{u}'])) || '').split('\n').filter(Boolean);
    // git treats ignored files as expendable: a commit upstream that holds one (a stray \`git add -f\`)
    // would overwrite the learner's copy without a word, data/ included. Refuse instead.
    const data = path.relative(REPO, S.ROOT);
    const inData = !data.startsWith('..') && !path.isAbsolute(data) ? files.filter(f => f === data || f.startsWith(data + '/')) : [];
    const ignored = files.length ? ((await tryGit(['ls-files', '-o', '-i', '--exclude-standard', '--', ...files])) || '').split('\n').filter(Boolean) : [];
    const over = [...new Set([...inData, ...ignored])];
    if (over.length) return { updated: false, why: `the new version would overwrite ${over.length} file${over.length > 1 ? 's' : ''} kept only here (${over.slice(0, 3).join(', ')}${over.length > 3 ? ', …' : ''}): update by hand`, info: i };
    // the lesson may have started while the fetch ran: decided again at the last moment
    const late = canApply();
    if (late) return { updated: false, busy: true, why: late };
    try { await git(['merge', '--ff-only', '--quiet', '@{u}'], { timeout: 60e3 }); }
    catch (e) { return { updated: false, why: `git could not fast-forward: ${why(e)}`, info: await info() }; }
    const to = commits(await tryGit(['log', '-1', `--format=${COMMIT}`]))[0];
    const applied = {
      at: new Date().toISOString(), from: from.hash, to: to.hash, n: i.behind, subjects: i.incoming.map(c => c.subject), more: i.more,
      files: files.length,
      restart: files.some(f => /^(app|bin)\//.test(f)),           // the server runs this code: it restarts into it
      relaunch: files.some(f => LAUNCHER_CODE.test(f)),           // the launcher keeps the old code until bin/learn starts again
      docs: files.filter(f => /^(docs\/.*|AGENTS)\.md$/.test(f)),  // what a running tutor should re-read
    };
    writeState({ applied });
    return { updated: true, ...applied };
  } finally { applying = false; }
}

// ---------------------------------------------------------------- words (CLI, status, doctor)
const day = iso => iso ? String(iso).slice(0, 10) : '?';
const ago = iso => { const s = (Date.now() - Date.parse(iso)) / 1000; return !Number.isFinite(s) ? 'never' : s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };
// one line: "code abc1234 (2026-12-02) on main · 3 behind origin/main (checked 2 h ago)"
function line(i) {
  const v = i.head ? `${i.head.hash} (${day(i.head.date)})` : '?';
  if (!i.available) return `${v} · updates: not available (${i.reason})`;
  const checked = i.checkedAt ? `checked ${ago(i.checkedAt)}${i.checkError ? `; the last check failed: ${i.checkError.replace(/^couldn't check: /, '')}` : ''}` : 'not checked yet';
  const where = { current: `up to date with ${i.upstream}`, behind: `${i.behind} behind ${i.upstream}: bin/learn update`, ahead: `${i.ahead} ahead of ${i.upstream} (not pushed)`,
    diverged: `diverged from ${i.upstream} (${i.ahead} here, ${i.behind} there)` }[i.state];
  return `${v} on ${i.branch} · ${where}${i.dirty ? ` · ${i.dirty} file${i.dirty > 1 ? 's' : ''} with uncommitted changes` : ''} (${checked})`;
}
const list = (cs, more) => cs.map(c => `  ${c.hash} ${c.subject}`).join('\n') + (more ? `\n  … and ${more} more` : '');

async function cli(argv) {
  const f = { check: argv.includes('--check') };
  const bad = argv.filter(a => a !== '--check');
  if (bad.length) throw new Error(`unknown argument ${bad.join(' ')} (usage: bin/learn update [--check])`);
  if (f.check) {
    const i = await check({ force: true });
    console.log(`code: ${line(i)}`);
    if (i.incoming?.length) console.log(`new on ${i.upstream}:\n${list(i.incoming, i.more)}`);
    if (i.blocked) console.log(`can't update now: ${i.blocked}`);
    return;
  }
  // through the server when it runs: it knows whether the tutor is mid-reply, and restarts itself
  const C = require('./client');
  let r;
  if (await C.serverUp()) {
    try { r = await C.api('POST', '/api/update/apply', {}, 150e3); }
    catch (e) { if (!/not found|404/.test(e.message)) throw e; }   // a server from before this command: decided here
  }
  if (!r) {
    let status = null; try { status = await C.api('GET', '/api/status'); } catch {}
    const b = busy(status, require('./jobs').status().running);
    if (b) { console.log(`not updated: ${b}`); process.exitCode = 1; return; }
    r = await apply({ canApply: () => busy(status, require('./jobs').status().running) });
    if (r.updated && r.restart && status) await C.api('POST', '/api/restart', { reason: `updated to ${r.to}` }).catch(() => {});
  }
  if (!r.updated) { console.log(`not updated: ${r.why}`); if (!r.current) process.exitCode = 1; return; }
  console.log(`updated ${r.from} → ${r.to} (${r.n} commit${r.n > 1 ? 's' : ''}):\n${r.subjects.map(s => '  ' + s).join('\n')}${r.more ? `\n  … and ${r.more} more` : ''}`);
  console.log([r.restart ? 'the server restarts into the new code by itself' : null,
    r.relaunch ? 'the launcher (bin/learn in its terminal) runs the new code from its next start' : null,
    r.docs.length ? `changed docs: ${r.docs.join(', ')}` : null].filter(Boolean).join('; ') || 'nothing to restart');
}

module.exports = { info, check, due, busy, apply, line, cli, REPO, FILE };
