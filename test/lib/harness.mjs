// What every test stands on: a throwaway data home with the fixture topics, the ports, the running launcher's
// address (BASE), the commands (learn, api, post), and `test` itself. Loading this file makes the data home, so
// only a run of the tests does (test/lib/run.mjs, the files in test/cases/).
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { launch, chromePath } from './chrome.mjs';
import { opt } from './options.mjs';
export { opt };

export const CODE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
export const BIN = path.join(CODE, 'bin', 'learn');
// (runs of different sections at the same time each keep their own screenshots; TEST_OUT: where parts.mjs wants them)
export const OUT = process.env.TEST_OUT || path.join(CODE, 'test', 'out', ...(opt.section ? [opt.section.replace(/\W+/g, '-')] : []));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const require = createRequire(import.meta.url);

// ---------------------------------------------------------------- environment
export const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-test-'));
fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(HOME, 'topics'), { recursive: true });
fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(HOME, 'learner'), { recursive: true });
// (as on a real install, where an earlier run made it: a log written there must still reach the page live)
fs.mkdirSync(path.join(HOME, 'state', 'jobs'), { recursive: true });
export const REAL_FEEDBACK = path.join(CODE, 'data', 'feedback.md');
export const realFeedback = () => { try { return fs.readFileSync(REAL_FEEDBACK, 'utf8'); } catch { return null; } };
// config.json of the test home. redeliverSeconds: a message the fake tutor leaves unanswered
// (FAKE-NOREPLY) would be handed to it again two minutes later, in the middle of some other test;
// the tests of that net set their own values.
export const BASE_CONFIG = { redeliverSeconds: 100000 };
export const setConfig = (patch = {}) => fs.writeFileSync(path.join(HOME, 'config.json'), JSON.stringify({ ...BASE_CONFIG, ...patch }));
setConfig();
// The ports of the servers the tests start: free when picked, on both loopbacks (`localhost` may be
// either), below the range the system takes ports for outgoing connections from. Offsets from one
// random port in 4800-4949 were not: another user's service sat on 5050, servers left behind by killed
// runs held others for days, and a second run at the same time could pick an overlapping one; the
// test's server then never listened ("timed out: remote server", #178).
export const canListen = (port, host) => new Promise(res => {
  const s = net.createServer();
  s.once('error', e => res(e.code === 'EADDRNOTAVAIL' || e.code === 'EAFNOSUPPORT'));   // (no IPv6 here: nothing can be on it either)
  s.listen({ port, host, exclusive: true }, () => s.close(() => res(true)));
});
export const picked = new Set();
export async function freePort() {
  for (;;) {
    // (parts running at the same time each draw from a range of their own, TEST_PORTS from parts.mjs)
    const k = Number(process.env.TEST_PORTS ?? -1), p = k < 0 ? 20000 + Math.floor(Math.random() * 12000) : 20000 + (k % 24) * 500 + Math.floor(Math.random() * 500);
    if (!picked.has(p) && await canListen(p, '127.0.0.1') && await canListen(p, '::1')) { picked.add(p); return String(p); }
  }
}
export const PORT = await freePort();
// a test's own server (or a port where none listens, for a command that must find no server): SPARE[n]
export const SPARE = {};
for (const n of [150, 151, 152, 200, 201, 202, 203, 204, 205, 206, 207, ...Array.from({ length: 20 }, (_, i) => 333 + i)]) SPARE[n] = await freePort();
export const BASE = `http://localhost:${PORT}`;
// (a background job running the tests has the learner's own LEARN_*: LEARN_HOME the real data, LEARN_HOST an
// address other machines reach, LEARN_SESSION… None of it holds here: the tests' own home and port, on loopback)
for (const k of Object.keys(process.env)) if (k.startsWith('LEARN_')) delete process.env[k];
Object.assign(process.env, { LEARN_HOME: HOME, LEARN_PORT: PORT });
// The code checkout `bin/learn update` and the System page look at (app/update.js): a throwaway
// clone of a throwaway bare repo, never this checkout and its real remote (no test fetches anything).
// gitRepo(dir) -> { g(...args), commit(subject, files) } with a fixed identity and branch main.
export const GIT_ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
export function gitRepo(dir) {
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...GIT_ID } });
  const commit = (subject, files) => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } g('add', '-A'); g('commit', '-qm', subject); return g('rev-parse', '--short', 'HEAD').trim(); };
  return { dir, g, commit };
}
// -> { bare, upstream (a clone that pushes), code (the checkout under test) }
export function codeRepos(root) {
  fs.mkdirSync(root, { recursive: true });
  const bare = path.join(root, 'remote.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  const up = gitRepo(path.join(root, 'upstream'));
  fs.mkdirSync(up.dir); up.g('init', '-q', '-b', 'main'); up.commit('first version', { 'README.md': 'v1\n' }); up.g('remote', 'add', 'origin', bare); up.g('push', '-q', '-u', 'origin', 'main');
  execFileSync('git', ['clone', '-q', bare, path.join(root, 'code')], { stdio: 'ignore' });
  return { bare, upstream: up, code: gitRepo(path.join(root, 'code')) };
}
export const UPD = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-code-'));
export const CODE_REPOS = codeRepos(UPD);
export const ENV = { ...process.env, LEARN_HOME: HOME, LEARN_NO_GIT: '1', LEARN_PORT: PORT, LEARN_CLAUDE: path.join(CODE, 'test', 'fake-tutor.mjs'),
  CLAUDE_CONFIG_DIR: path.join(HOME, 'claude'), LEARN_HANDOFF_TOKENS: '150000', FAKE_TOKENS_PER_TURN: '30000', LEARN_UPDATE_REPO: CODE_REPOS.code.dir, LEARN_FRESH_QUIET_MS: '1500',
  LEARN_PARENT_PID: String(process.pid) };   // (the launcher and every server stop when this run is gone, even killed outright)
// stderr is captured (it is in the error when the command fails): a refusal a test expects must not read as a failure
export const learn = (...a) => execFileSync(process.execPath, [BIN, ...a], { env: ENV, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
export const api = async (p, body) => {
  const r = await fetch(BASE + p, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j;
};
export const journal = () => fs.readdirSync(path.join(HOME, 'topics/demo/journal')).sort()
  .flatMap(f => fs.readFileSync(path.join(HOME, 'topics/demo/journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
export const fakeLog = () => { try { return fs.readFileSync(path.join(HOME, 'state/fake-claude.log'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
export const sessions = () => fakeLog().filter(l => l.args);
// the (fake) tutor listening on demo, as the phone tests need (a test before may have left it on
// another topic, or a fresh one with none: a message brings it here)
export const sessTopic = () => { try { return JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8')).topic; } catch { return null; } };
export async function tutorOnDemo() {
  let asked = 0;
  await until(async () => {
    const listening = (await api('/api/status')).phase === 'listening';
    if (listening && sessTopic() === 'demo') return true;
    // (asked again when it settles elsewhere: a message for the other topic, still under way at the first look, took it there)
    if (sessTopic() !== 'demo' && Date.now() - asked > (listening ? 10000 : 30000)) { asked = Date.now(); await api('/api/send', { topic: 'demo', kind: 'ask', text: 'Before the phone: anything?' }); }
  }, 'the tutor listening on demo: ' + sessTopic(), 60000);
}
export async function until(fn, what, timeout = 15000) {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > timeout) throw new Error('timed out: ' + what); await sleep(150); }
}
// `bin/learn serve` for a test of its own. srv.up(ready, what): waits until ready() is true, as long as
// a busy machine needs (a minute), and fails at once, with what the server printed, if it exits first
// (a port it can't have, a crash) rather than waiting out the clock on a server that is not there.
export function serveOwn(env) {
  const srv = spawn(process.execPath, [BIN, 'serve'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', gone = null;
  srv.stdout.on('data', d => out += d); srv.stderr.on('data', d => out += d);
  srv.on('exit', (code, sig) => { gone = `exited (${sig || 'code ' + code})`; });
  srv.up = (ready, what = 'server') => until(async () => {
    if (gone) throw new Error(`${what}: bin/learn serve ${gone} before it answered: ${out.trim().slice(-600) || '(it printed nothing)'}`);
    return ready();
  }, what, 60000);
  return srv;
}

// ---------------------------------------------------------------- tiny runner
export const results = [];
export let page, pageOpts;
export async function test(name, fn) {
  if (opt.only && !opt.only.split('|').some(s => name.includes(s))) return;   // (several: --only 'one|other')
  // The test browser can die under load (killed, out of memory): one failure is then that test's,
  // not every test's after it. A fresh browser on the app, dark as at the start, and it is said.
  if (page?.dead && pageOpts) {
    console.log(`  (the test browser had gone: ${page.dead}; a fresh one for the tests after)`);
    try { await page.close(); } catch {}
    try { page = await launch(pageOpts); await asAtStart(); await page.nav(BASE + '/', 900); } catch (e) { console.log('  (and a fresh one did not start: ' + e.message + ')'); }
  }
  const t0 = Date.now();
  if (page) page.errors.length = 0;
  try {
    await fn();
    if (page?.errors.length) throw new Error('browser errors:\n    ' + page.errors.join('\n    '));
    results.push({ name, ok: true, ms: Date.now() - t0 });
    console.log(`  \x1b[32m✓\x1b[0m ${name} \x1b[2m${Date.now() - t0}ms\x1b[0m`);
  } catch (e) {
    results.push({ name, ok: false, err: e.message });
    console.log(`  \x1b[31m✗ ${name}\x1b[0m\n    ${e.message.split('\n').join('\n    ')}`);
    await page?.shot('FAIL-' + name.replace(/\W+/g, '-')).catch(() => {});
  }
}
export const assert = (c, msg) => { if (!c) throw new Error(msg); };

// The app under test: the real launcher, with the fake tutor.
export let launcher;
export async function startLauncher() {
  const log = fs.openSync(path.join(HOME, 'launcher.log'), 'a');
  launcher = spawn(process.execPath, [BIN, 'start', 'demo', '--no-open'], { env: ENV, stdio: ['ignore', log, log] });
  // (the first test waits for the server; with --only it may not run, and a test that calls the
  // API at once found nothing listening: "fetch failed")
  if (opt.only || opt.section) await until(() => api('/api/ping').catch(() => null), 'server', 60000);
}

// The browser most tests drive: `page`, opened once (and replaced when it dies: a section reads the
// name each time, never a copy of it), as every section finds it. False when there is no Chrome here.
let noChrome = false;   // (said once)
export async function openPage() {
  if (!page) {
    if (!chromePath()) { if (!noChrome) console.log('\n(Chrome not found: skipping UI tests. Set CHROME=…)'); noChrome = true; return false; }
    pageOpts = { headed: opt.headed, outDir: OUT, hosts: ['learn.test'] };
    page = await launch(pageOpts);   // (learn.test: another machine's view, over plain http)
  }
  // (a Chrome that opens and then answers nothing, on a loaded machine: a fresh one, once. One that died since is
  // replaced by the next test)
  if (!page.dead) try { await asAtStart(); } catch (e) {
    console.log(`(the test browser did not answer: ${e.message}; a fresh one)`);
    await page.close().catch(() => {});
    page = await launch(pageOpts); await asAtStart();
  }
  return true;
}
// (at the start of each section, whatever the one before left: the drafts' left the one box on, and six tests
// after them failed in a full run while passing on their own, 2026-12-29)
async function asAtStart() {
  await page.size(1400, 900);
  await page.dark(true);
  // The tests written before one box and one conversation (the defaults since 2026-12-04) drive
  // the Answer / Ask pair and the thread tabs, which stay in the app as the Settings' way back:
  // they run with those switched on. The tests of the defaults turn them off and back (oneBoxUI).
  await page.nav(`${BASE}/api/status`, 200);
  await page.eval(`localStorage['learn:oneBox'] = 'false'; localStorage['learn:threadsView'] = '"tabs"'`);
}

// a message in the (otherwise empty) cells topic exercising the auto-linker, tips and the
// glossary coverage reminder
export const post = (topic, text) => execFileSync(process.execPath, [BIN, 'post', '--topic', topic], { env: ENV, stdio: 'pipe', input: text, encoding: 'utf8' });
export const lastTutor = topic => fs.readdirSync(path.join(HOME, 'topics', topic, 'journal')).sort().flatMap(f => fs.readFileSync(path.join(HOME, 'topics', topic, 'journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))).filter(e => e.role === 'tutor').at(-1);
