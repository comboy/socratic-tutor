#!/usr/bin/env node
// Acceptance tests: the whole system on a throwaway copy of test/fixture/topics.
//
//   bin/learn test [--headed] [--keep] [--real] [--only <substring>[|<another>…]]
//
// Starts the real launcher (bin/learn start) with the fake tutor in place of claude, on its own
// port and data directory, then drives the UI in headless Chrome. Never touches topics/ or a
// running tutor. Screenshots land in test/out/ (gitignored) for a quick look.
//   --real   also smoke-test rendering of every message in your real topics (read-only copy)
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { launch, chromePath, reapOrphans } from './lib/chrome.mjs';

const CODE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const BIN = path.join(CODE, 'bin', 'learn');
const OUT = path.join(CODE, 'test', 'out');
const args = process.argv.slice(2);
const opt = { headed: args.includes('--headed'), keep: args.includes('--keep'), real: args.includes('--real'), only: args.includes('--only') ? args[args.indexOf('--only') + 1] : null };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- environment
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-test-'));
fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(HOME, 'topics'), { recursive: true });
fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(HOME, 'learner'), { recursive: true });
// (as on a real install, where an earlier run made it: a log written there must still reach the page live)
fs.mkdirSync(path.join(HOME, 'state', 'jobs'), { recursive: true });
const REAL_FEEDBACK = path.join(CODE, 'data', 'feedback.md');
const realFeedback = () => { try { return fs.readFileSync(REAL_FEEDBACK, 'utf8'); } catch { return null; } };
// config.json of the test home. redeliverSeconds: a message the fake tutor leaves unanswered
// (FAKE-NOREPLY) would be handed to it again two minutes later, in the middle of some other test;
// the tests of that net set their own values.
const BASE_CONFIG = { redeliverSeconds: 100000 };
const setConfig = (patch = {}) => fs.writeFileSync(path.join(HOME, 'config.json'), JSON.stringify({ ...BASE_CONFIG, ...patch }));
setConfig();
// The ports of the servers the tests start: free when picked, on both loopbacks (`localhost` may be
// either), below the range the system takes ports for outgoing connections from. Offsets from one
// random port in 4800-4949 were not: another user's service sat on 5050, servers left behind by killed
// runs held others for days, and a second run at the same time could pick an overlapping one; the
// test's server then never listened ("timed out: remote server", #178).
const canListen = (port, host) => new Promise(res => {
  const s = net.createServer();
  s.once('error', e => res(e.code === 'EADDRNOTAVAIL' || e.code === 'EAFNOSUPPORT'));   // (no IPv6 here: nothing can be on it either)
  s.listen({ port, host, exclusive: true }, () => s.close(() => res(true)));
});
const picked = new Set();
async function freePort() {
  for (;;) {
    const p = 20000 + Math.floor(Math.random() * 12000);
    if (!picked.has(p) && await canListen(p, '127.0.0.1') && await canListen(p, '::1')) { picked.add(p); return String(p); }
  }
}
const PORT = await freePort();
// a test's own server (or a port where none listens, for a command that must find no server): SPARE[n]
const SPARE = {};
for (const n of [150, 151, 152, 200, 201, 202, 203, 204, 205, ...Array.from({ length: 17 }, (_, i) => 333 + i)]) SPARE[n] = await freePort();
const BASE = `http://localhost:${PORT}`;
// (LEARN_HOST: a server started with --host hands it to everything it starts, a background job
// running the tests included; the tests' own server is on loopback)
delete process.env.LEARN_HOST;
// The code checkout `bin/learn update` and the System page look at (app/update.js): a throwaway
// clone of a throwaway bare repo, never this checkout and its real remote (no test fetches anything).
// gitRepo(dir) -> { g(...args), commit(subject, files) } with a fixed identity and branch main.
const GIT_ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
function gitRepo(dir) {
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...GIT_ID } });
  const commit = (subject, files) => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } g('add', '-A'); g('commit', '-qm', subject); return g('rev-parse', '--short', 'HEAD').trim(); };
  return { dir, g, commit };
}
// -> { bare, upstream (a clone that pushes), code (the checkout under test) }
function codeRepos(root) {
  fs.mkdirSync(root, { recursive: true });
  const bare = path.join(root, 'remote.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  const up = gitRepo(path.join(root, 'upstream'));
  fs.mkdirSync(up.dir); up.g('init', '-q', '-b', 'main'); up.commit('first version', { 'README.md': 'v1\n' }); up.g('remote', 'add', 'origin', bare); up.g('push', '-q', '-u', 'origin', 'main');
  execFileSync('git', ['clone', '-q', bare, path.join(root, 'code')], { stdio: 'ignore' });
  return { bare, upstream: up, code: gitRepo(path.join(root, 'code')) };
}
const UPD = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-code-'));
const CODE_REPOS = codeRepos(UPD);
const ENV = { ...process.env, LEARN_HOME: HOME, LEARN_NO_GIT: '1', LEARN_PORT: PORT, LEARN_CLAUDE: path.join(CODE, 'test', 'fake-tutor.mjs'),
  CLAUDE_CONFIG_DIR: path.join(HOME, 'claude'), LEARN_HANDOFF_TOKENS: '150000', FAKE_TOKENS_PER_TURN: '30000', LEARN_UPDATE_REPO: CODE_REPOS.code.dir, LEARN_FRESH_QUIET_MS: '1500',
  LEARN_PARENT_PID: String(process.pid) };   // (the launcher and every server stop when this run is gone, even killed outright)
delete ENV.LEARN_UPDATE;
// stderr is captured (it is in the error when the command fails): a refusal a test expects must not read as a failure
const learn = (...a) => execFileSync(process.execPath, [BIN, ...a], { env: ENV, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
const api = async (p, body) => {
  const r = await fetch(BASE + p, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j;
};
const journal = () => fs.readdirSync(path.join(HOME, 'topics/demo/journal')).sort()
  .flatMap(f => fs.readFileSync(path.join(HOME, 'topics/demo/journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
const fakeLog = () => { try { return fs.readFileSync(path.join(HOME, 'state/fake-claude.log'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const sessions = () => fakeLog().filter(l => l.args);
// the (fake) tutor listening on demo, as the phone tests need (a test before may have left it on
// another topic, or a fresh one with none: a message brings it here)
const sessTopic = () => { try { return JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8')).topic; } catch { return null; } };
async function tutorOnDemo() {
  if (sessTopic() !== 'demo') await api('/api/send', { topic: 'demo', kind: 'ask', text: 'Before the phone: anything?' });
  await until(async () => (await api('/api/status')).phase === 'listening' && sessTopic() === 'demo', 'the tutor listening on demo: ' + sessTopic(), 60000);
}
async function until(fn, what, timeout = 15000) {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > timeout) throw new Error('timed out: ' + what); await sleep(150); }
}
// `bin/learn serve` for a test of its own. srv.up(ready, what): waits until ready() is true, as long as
// a busy machine needs (a minute), and fails at once, with what the server printed, if it exits first
// (a port it can't have, a crash) rather than waiting out the clock on a server that is not there.
function serveOwn(env) {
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
const results = [];
let page, pageOpts;
async function test(name, fn) {
  if (opt.only && !opt.only.split('|').some(s => name.includes(s))) return;   // (several: --only 'one|other')
  // The test browser can die under load (killed, out of memory): one failure is then that test's,
  // not every test's after it. A fresh browser on the app, dark as at the start, and it is said.
  if (page?.dead && pageOpts) {
    console.log(`  (the test browser had gone: ${page.dead}; a fresh one for the tests after)`);
    try { await page.close(); } catch {}
    try { page = await launch(pageOpts); await page.dark(true); await page.nav(BASE + '/', 900); } catch (e) { console.log('  (and a fresh one did not start: ' + e.message + ')'); }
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
const assert = (c, msg) => { if (!c) throw new Error(msg); };

// ---------------------------------------------------------------- run
let launcher;
async function main() {
  console.log(`learn acceptance · data ${HOME} · ${BASE}`);
  const reaped = reapOrphans();
  if (reaped) console.log(`(stopped ${reaped} headless Chrome(s) left behind by an earlier, killed test run)`);
  fs.rmSync(OUT, { recursive: true, force: true });
  const log = fs.openSync(path.join(HOME, 'launcher.log'), 'a');
  launcher = spawn(process.execPath, [BIN, 'start', 'demo', '--no-open'], { env: ENV, stdio: ['ignore', log, log] });

  console.log('\nLauncher & protocol');
  await test('launcher starts the server and an idle (fake) tutor: no topic, posts nothing, listens', async () => {
    await until(() => api('/api/ping').catch(() => null), 'server');
    const st = await until(async () => { const s = await api('/api/status'); return s.phase === 'listening' && s; }, 'listening');
    assert(st.launcher, 'launcher not detected');
    const s = sessions();
    assert(s.length === 1 && s[0].args.includes('--session-id'), 'claude started with --session-id: ' + JSON.stringify(s[0]?.args?.slice(0, 2)));
    const pm = s[0].args.indexOf('--permission-mode');
    assert(pm >= 0 && s[0].args[pm + 1] === 'auto', 'tutor runs in auto mode (no permission prompts)');
    assert(s[0].args.at(-2) === '--', 'prompt comes after "--" so no variadic option can swallow it');
    assert(/post nothing until the learner writes/.test(s[0].args.at(-1)), 'idle prompt');
    await sleep(800);
    assert(!journal().some(e => e.role === 'tutor' && e.ts > new Date(Date.now() - 60e3).toISOString()), 'the idle tutor posted something');
    assert(JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8')).topic === null, 'session has no topic yet');
  });
  await test('running bin/learn again is harmless: it reports the running instance', async () => {
    const out = learn('start', '--no-open');
    assert(/already running/.test(out), out);
    assert(sessions().length === 1, 'a second tutor was started');
  });
  await test('topics API lists fixture topics', async () => {
    const t = await api('/api/topics');
    assert(t.map(x => x.slug).join() === 'cells,demo', JSON.stringify(t));
  });
  await test('bin/learn recent / show / grep work against LEARN_HOME', async () => {
    const r = learn('recent', '5', '--topic', 'demo');
    assert(/\[tutor/.test(r), r);
    assert(/2026-01-05\.1 /.test(learn('show', '2026-01-05.1')), 'show');
    assert(learn('grep', 'softmax', '--topic', 'demo').split('\n').length > 2, 'grep');
    // -i is accepted (case-insensitive is the default), never searched for; unknown flags are refused
    const grep = (...a) => spawnSync(process.execPath, [BIN, 'grep', ...a], { env: ENV, encoding: 'utf8' });
    assert(grep('-i', 'SOFTMAX', '--topic', 'demo').stdout === grep('softmax', '--topic', 'demo').stdout, 'grep -i');
    assert(!grep('--case', 'SOFTMAX', '--topic', 'demo').stdout.trim(), 'grep --case is case-sensitive');
    const bad = grep('-w', 'softmax');
    assert(bad.status === 1 && /unknown option -w/.test(bad.stderr) && !bad.stdout, 'unknown flag: ' + bad.stderr + bad.stdout);
    assert(/one pattern, got 2/.test(grep('soft', 'max').stderr), 'two patterns');
  });
  await test('bin/learn check passes on the fixture topics', async () => {
    const out = learn('check');
    assert(/demo: ok/.test(out) && /cells: ok/.test(out), out);
  });
  await test('bin/learn hook reminds only the tutor session', async () => {
    const id = JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8')).id;
    const yes = execFileSync(process.execPath, [BIN, 'hook'], { env: ENV, stdio: 'pipe', input: JSON.stringify({ session_id: id, source: 'compact' }), encoding: 'utf8' });
    const no = execFileSync(process.execPath, [BIN, 'hook'], { env: ENV, stdio: 'pipe', input: JSON.stringify({ session_id: 'other', source: 'compact' }), encoding: 'utf8' });
    assert(/compacted/.test(yes) && no === '', 'hook output wrong');
  });

  await test('the server only answers this machine: a foreign Host, a cross-origin POST and a non-JSON POST are refused; the app\'s own requests work', async () => {
    const req = (method, p, headers, body) => new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers }, res => { let b = ''; res.on('data', c => b += c); res.on('end', () => resolve({ status: res.statusCode, body: b })); });
      r.on('error', reject); if (body) r.write(body); r.end();
    });
    const fb = () => { try { return fs.readFileSync(path.join(HOME, 'feedback.md'), 'utf8'); } catch { return ''; } };
    const before = fb(), host = `localhost:${PORT}`, body = JSON.stringify({ text: 'from another site' });
    assert((await req('GET', '/api/topics', { host: 'rebound.example:' + PORT })).status === 403, 'foreign Host read');
    assert((await req('POST', '/api/feedback', { host, origin: 'https://evil.example', 'content-type': 'application/json' }, body)).status === 403, 'cross-origin POST');
    assert((await req('POST', '/api/feedback', { host, 'content-type': 'text/plain' }, body)).status === 403, 'text/plain POST');
    assert((await req('POST', '/api/feedback', { host }, body)).status === 403, 'POST body without a type');
    assert(fb() === before, 'feedback.md changed');
    assert((await req('GET', '/api/topics', { host: `127.0.0.1:${PORT}` })).status === 200, 'own GET');
    assert((await req('POST', '/api/ping', { host, origin: `http://localhost:${PORT}`, 'content-type': 'application/json' }, '{}')).status !== 403, 'own POST');
  });
  // bin/learn --host: other machines need the access token. Binding a real network address here
  // would ask the learner's firewall, so LEARN_TEST_REMOTE makes every request count as remote.
  await test('reachable from other machines (--host): no token 401, ?token sets a cookie, a cross-origin POST is refused, the CLI uses the token', async () => {
    const rhome = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-remote-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(rhome, 'topics'), { recursive: true });
    const rport = SPARE[150], renv = { ...ENV, LEARN_HOME: rhome, LEARN_PORT: rport, LEARN_TEST_REMOTE: '1' };
    const srv = serveOwn(renv);
    const req = (method, p, headers = {}, body) => new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: rport, path: p, method, headers: { host: `tutor.lan:${rport}`, ...headers } }, res => { let b = ''; res.on('data', c => b += c); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: b })); });
      r.on('error', reject); if (body) r.write(body); r.end();
    });
    try {
      await srv.up(() => req('GET', '/api/ping').then(r => r.status === 401).catch(() => false), 'remote server');
      const tokenFile = path.join(rhome, '.access-token');
      const tok = fs.readFileSync(tokenFile, 'utf8').trim();
      assert(tok.length >= 32, 'token: ' + tok);
      assert((fs.statSync(tokenFile).mode & 0o077) === 0, 'token file readable by others');
      assert(/^\.access-token$/m.test(fs.readFileSync(path.join(rhome, '.gitignore'), 'utf8')), 'token not gitignored');
      const no = await req('GET', '/');
      assert(no.status === 401 && /bin\/learn status/.test(no.body) && !no.body.includes(tok), 'no token: ' + no.status + ' ' + no.body);
      assert((await req('GET', '/api/topics')).status === 401, 'API without token');
      assert((await req('GET', '/?token=wrong' + tok.slice(5))).status === 401, 'wrong token in the link');
      assert((await req('GET', '/api/topics', { cookie: `learn-${rport}=nope` })).status === 401, 'wrong cookie');
      assert((await req('GET', '/api/topics', { authorization: 'Bearer nope' })).status === 401, 'wrong bearer');
      const visit = await req('GET', `/?token=${tok}&x=1`);
      const sc = String(visit.headers['set-cookie'] || '');
      assert(visit.status === 302 && visit.headers.location === '/?x=1', 'redirect strips the token: ' + visit.status + ' ' + visit.headers.location);
      assert(/HttpOnly/.test(sc) && /SameSite=Lax/.test(sc) && sc.startsWith(`learn-${rport}=`), 'cookie: ' + sc);
      const cookie = sc.split(';')[0];
      const ok = await req('GET', '/api/topics', { cookie });
      assert(ok.status === 200 && JSON.parse(ok.body).length === 2, 'with the cookie: ' + ok.status);
      assert((await req('GET', '/', { cookie })).status === 200, 'page with the cookie');
      // a page visit renews the cookie (400 days from the last visit; an older Strict cookie becomes Lax); an API call doesn't
      assert(String((await req('GET', '/', { cookie, accept: 'text/html,*/*' })).headers['set-cookie'] || '') === sc, 'page visit should renew the cookie');
      assert(!ok.headers['set-cookie'], 'API answer sets a cookie');
      const fb = () => { try { return fs.readFileSync(path.join(rhome, 'feedback.md'), 'utf8'); } catch { return ''; } };
      const body = JSON.stringify({ text: 'remote feedback' }), json = { cookie, 'content-type': 'application/json' };
      assert((await req('POST', '/api/feedback', json, body)).status === 403, 'cookie POST without Origin');
      assert((await req('POST', '/api/feedback', { ...json, origin: 'http://evil.example' }, body)).status === 403, 'cookie POST from another origin');
      assert((await req('POST', '/api/feedback', { cookie, origin: `http://tutor.lan:${rport}`, 'content-type': 'text/plain' }, body)).status === 403, 'text/plain POST');
      assert((await req('POST', '/api/feedback', { 'content-type': 'application/json', origin: `http://tutor.lan:${rport}` }, body)).status === 401, 'POST without token');
      assert(!fb().includes('remote feedback'), 'a refused POST got through');
      assert((await req('POST', '/api/feedback', { ...json, origin: `http://tutor.lan:${rport}` }, body)).status === 200, 'same-origin POST with the cookie');
      assert(fb().includes('remote feedback'), 'feedback not saved');
      // a file attached from another machine: the same rules, and the same for reading it back
      const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
      const png = { 'content-type': 'image/png', origin: `http://tutor.lan:${rport}` };
      assert((await req('POST', '/api/upload?topic=demo&name=a.png', png, PNG1)).status === 401, 'upload without token');
      assert((await req('POST', '/api/upload?topic=demo&name=a.png', { cookie, 'content-type': 'image/png' }, PNG1)).status === 403, 'cookie upload without Origin');
      const upd = await req('POST', '/api/upload?topic=demo&name=a.png', { ...png, cookie }, PNG1);
      const upName = JSON.parse(upd.body).name;
      assert(upd.status === 200 && fs.existsSync(path.join(rhome, 'topics/demo/uploads', upName)), 'same-origin upload with the cookie: ' + upd.status + ' ' + upd.body);
      assert((await req('GET', `/uploads/demo/${upName}`)).status === 401 && (await req('GET', `/uploads/demo/${upName}`, { cookie })).status === 200, 'reading it back');
      // the CLI isn't on loopback either (here: counts as remote): it sends the token, and status prints the link
      const st = execFileSync(process.execPath, [BIN, 'status'], { env: renv, encoding: 'utf8' });
      assert(/server: up/.test(st) && st.includes(`?token=${tok}`) && /SSH tunnel|ssh -L/.test(st), 'status: ' + st);
      // a browser without the cookie waits on a page with a code; the person lets it in from the terminal (bin/learn allow)
      const cli = (args, env = renv) => spawnSync(process.execPath, [BIN, ...args], { env, encoding: 'utf8' });
      assert(/No browser is waiting/.test(cli(['allow']).stdout), 'nobody waiting');
      const html = { accept: 'text/html,*/*', 'user-agent': 'Mozilla/5.0 (Macintosh) Firefox/130.0' };
      const w1 = await req('GET', '/', html);
      const ask = String(w1.headers['set-cookie'] || '').split(';')[0], code = (w1.body.match(/class="code">([A-Z]{4})</) || [])[1];
      assert(w1.status === 401 && /bin\/learn allow/.test(w1.body) && code && /-ask=/.test(ask) && /http-equiv="refresh"/.test(w1.body) && /name="token"/.test(w1.body) && !w1.body.includes(tok), 'waiting page: ' + w1.status + ' ' + w1.body.slice(0, 300));
      assert((await req('GET', '/', { ...html, cookie: ask })).body.includes(code), 'the same browser keeps its code');
      const other = await req('GET', '/', { ...html, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0' });
      const code2 = (other.body.match(/class="code">([A-Z]{4})</) || [])[1], ask2 = String(other.headers['set-cookie'] || '').split(';')[0];
      const list = cli(['allow', '--list']).stdout;
      assert(list.includes(`${code}  Firefox on Mac`) && list.indexOf(code2) < list.indexOf(code) && /Chrome on Windows/.test(list), 'list, newest first: ' + list);
      assert(execFileSync(process.execPath, [BIN, 'status'], { env: renv, encoding: 'utf8' }).includes('2 browsers waiting to be let in'), 'status says who waits');
      // not from a browser that is already in, and not without a terminal (an agent's shell has none)
      assert((await req('POST', '/api/access/allow', { ...json, origin: `http://tutor.lan:${rport}` }, '{}')).status !== 200 && (await req('GET', '/api/access/waiting', { cookie })).status !== 200, 'a browser with the cookie can let another in');
      const noTty = cli(['allow']);
      assert(noTty.status === 1 && /Not let in/.test(noTty.stderr) && noTty.stderr.includes(code), 'allow without a terminal: ' + noTty.stdout + noTty.stderr);
      assert((await req('GET', '/', { ...html, cookie: ask })).status === 401, 'still waiting');
      // the person, at a terminal: a named one, then "the last request wins"
      const one = cli(['allow', code], { ...renv, LEARN_ALLOW_TEST: '1' });
      assert(one.status === 0 && one.stdout.includes(`let in: ${code}  Firefox on Mac`) && /still waiting[\s\S]*Chrome on Windows/.test(one.stdout), 'allow <code>: ' + one.stdout + one.stderr);
      const inNow = await req('GET', '/?x=2', { ...html, cookie: ask });
      const got = [].concat(inNow.headers['set-cookie'] || []);
      assert(inNow.status === 302 && inNow.headers.location === '/?x=2' && got.some(c => c === sc) && got.some(c => /-ask=;/.test(c)), 'let in on its next refresh: ' + inNow.status + ' ' + JSON.stringify(got));
      assert((await req('GET', '/', { ...html, cookie: ask })).status === 401, 'an approval is used once');
      assert((await req('GET', '/', { ...html, cookie: ask2 })).status === 401, 'the other browser was not let in');
      assert(cli(['allow', 'ZZZZ'], { ...renv, LEARN_ALLOW_TEST: '1' }).status === 1, 'unknown code');
      // two waiting and no code: nobody is let in (whoever asked last could be anyone who reaches the port); one waiting: no code needed
      const two = cli(['allow'], { ...renv, LEARN_ALLOW_TEST: '1' });
      assert(two.status === 1 && /Which one is yours/.test(two.stderr) && two.stderr.includes(code2), 'several waiting, no code: ' + two.stdout + two.stderr);
      assert((await req('POST', '/api/access/allow', { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, '{}')).body.includes('"allowed":null'), 'the server refuses it too');
      assert((await req('GET', '//evil.example/x', { ...html, cookie: ask2 })).status === 401, 'waiting at an odd address');
      assert(cli(['allow', code2], { ...renv, LEARN_ALLOW_TEST: '1' }).status === 0, 'allow by code');
      const odd = await req('GET', '//evil.example/x', { ...html, cookie: ask2 });
      assert(odd.status === 302 && odd.headers.location === '/x', 'the redirect stays on this server: ' + odd.headers.location);
      await sleep(21000);   // the first asker's page is long gone: one browser waiting again
      await req('GET', '/', { ...html, cookie: ask });
      const last = cli(['allow'], { ...renv, LEARN_ALLOW_TEST: '1' });
      assert(last.status === 0 && /let in: [A-Z]{4}  Firefox on Mac/.test(last.stdout), 'one waiting: no code needed: ' + last.stdout + last.stderr);
      assert((await req('GET', '/?token=nope', html)).status === 401, 'wrong pasted token');
      const bad = spawnSync(process.execPath, [BIN, 'status', '--host', 'not-an-ip'], { env: renv, encoding: 'utf8' });
      assert(bad.status === 1 && /--host needs an IP/.test(bad.stderr), '--host validation: ' + bad.stderr);
    } finally { srv.kill(); fs.rmSync(rhome, { recursive: true, force: true }); }
  });
  await test('feedback endpoint appends to feedback.md (data home) and never reaches the tutor', async () => {
    const real = realFeedback();
    const jl = journal().length;
    const r = await api('/api/feedback', { text: 'API feedback line\nsecond line', topic: 'demo', view: 'learn' });
    assert(r.ok && r.file === 'feedback.md', JSON.stringify(r));
    const f = fs.readFileSync(path.join(HOME, 'feedback.md'), 'utf8');
    assert(/^- \[ \] \d{4}-\d{2}-\d{2} \(learner, demo · learn\): API feedback line\n {6}second line$/m.test(f), f);
    assert(journal().length === jl, 'feedback was journaled');
    assert(!fs.readdirSync(path.join(HOME, 'state/inbox')).filter(x => x.endsWith('.json')).length, 'feedback was queued');
    await api('/api/feedback', { text: '   ' }).then(() => assert(false, 'empty accepted'), e => assert(/empty/.test(e.message), e.message));
    await sleep(600);
    assert(!JSON.stringify(fakeLog()).includes('API feedback'), 'the tutor saw it');
    assert(realFeedback() === real, 'wrote to the real data/feedback.md');
  });

  await test('a decision for the learner: ask-learner [--item n] puts it on their page, not in the lesson; the snapshot marks the item as waiting; --done closes it; resume says one line', async () => {
    assert(/no open decisions/.test(learn('ask-learner')), 'empty at first');
    const item = Number(learn('feedback', 'Synthetic remark: a bigger font in the map (decision test)').match(/as #(\d+)/)[1]);
    assert(/^- \[ \] [^\n]*bigger font in the map/.test(fs.readFileSync(path.join(HOME, 'feedback.md'), 'utf8').split('\n')[item - 1]), 'the number is the line it starts on');
    const ask = 'Gear icon or speech bubble for the System page? I recommend the bubble.';
    const added = execFileSync(process.execPath, [BIN, 'ask-learner', ask, '--item', String(item)], { env: { ...ENV, LEARN_JOB: 'builder' }, encoding: 'utf8' });
    assert(new RegExp(`"Waiting on you" page[^\\n]*\\(decision 1, about feedback #${item}\\)`).test(added), added);
    assert(/already open as decision 1/.test(learn('ask-learner', ask)), 'not added twice');
    learn('ask-learner', 'A second one?');
    assert(new RegExp(`^1\\. \\(builder, [^\\n]*about feedback #${item}\\) Gear icon[^\\n]*\\n2\\. \\(\\w+, [^\\n]*\\) A second one\\?`).test(learn('ask-learner')), learn('ask-learner'));
    // an item that is not there: refused, nothing written
    const bad = spawnSync(process.execPath, [BIN, 'ask-learner', 'About nothing?', '--item', '1'], { env: ENV, encoding: 'utf8' });
    assert(bad.status !== 0 && /no feedback item starts on line 1/.test(bad.stderr) && !/About nothing/.test(fs.readFileSync(path.join(HOME, 'questions.md'), 'utf8')), bad.stderr);
    // the tutor is told in one line, and not asked to ask
    const r = learn('resume', 'demo');
    assert(/\(\d+ decision\(s\) or fix\(es\) wait for the learner on the app's "Waiting on you" page[^\n]*not yours to ask\)/.test(r) && !/Questions for the learner|post --meta[^\n]*ask-learner/.test(r), 'resume: ' + r.slice(-1200));
    // the next run sees the decision, and the item as waiting on it
    const snap = learn('away', '--snapshot');
    assert(new RegExp(`## Decisions: open[^\\n]*\\n- 1\\. open since [\\d-]+ \\(builder\\) \\(about feedback #${item}\\): Gear icon`).test(snap) && new RegExp(`- #${item} \\[WAITING ON THE LEARNER: decision 1; don't redo it\\] `).test(snap), snap.slice(snap.indexOf('## Decisions'), snap.indexOf('## Decisions') + 1200));
    assert(/closed: Gear icon/.test(learn('ask-learner', '--done', '1', 'decided another way')), 'done');
    const file = fs.readFileSync(path.join(HOME, 'questions.md'), 'utf8');
    assert(/^- \[x\] \d{4}-\d\d-\d\d \(builder, #\d+\): Gear icon.* → \d{4}-\d\d-\d\d: decided another way$/m.test(file), file);
    // numbers stay put: the second is still 2 after the first was closed
    assert(/^2\. /.test(learn('ask-learner')) && /closed: A second one/.test(learn('ask-learner', '--done', '2', 'withdrawn')), 'numbers shifted: ' + learn('ask-learner'));
    assert(!/Waiting on you/.test(learn('resume', 'demo')), 'nothing open: no line');
    learn('feedback', 'done', String(item), 'test over');
  });
  await test('feedback by number: the list shows the line each item starts on; done <n> ticks it in place and closes a decision about it; --help and a lone option are not filed', async () => {
    const f = () => { try { return fs.readFileSync(path.join(HOME, 'feedback.md'), 'utf8'); } catch { return ''; } };
    const before = f();
    assert(/^usage: feedback "remark"/.test(learn('feedback', '--help')) && /^usage: feedback/.test(learn('feedback', '-h')) && f() === before, '--help printed the usage and filed nothing');
    const bad = spawnSync(process.execPath, [BIN, 'feedback', '--frobnicate'], { env: ENV, encoding: 'utf8' });
    assert(bad.status !== 0 && /looks like an option/.test(bad.stderr) && f() === before, 'a lone option is refused: ' + bad.stderr);
    assert(learn('ask-learner', '--help').startsWith('usage: ask-learner') && !/--help/.test(fs.existsSync(path.join(HOME, 'questions.md')) ? fs.readFileSync(path.join(HOME, 'questions.md'), 'utf8') : ''), 'ask-learner --help');
    const a = Number(learn('feedback', 'Synthetic: first line\nsecond line of the same item').match(/#(\d+)/)[1]);
    const b = Number(learn('feedback', 'Synthetic: another item').match(/#(\d+)/)[1]);
    assert(b === a + 2, `a two-line item takes two lines: ${a}, ${b}`);
    const list = learn('feedback');
    assert(new RegExp(`^#${a} \\d{4}-\\d\\d-\\d\\d \\([^)]*\\): Synthetic: first line second line of the same item$`, 'm').test(list) && new RegExp(`^#${b} `, 'm').test(list), list);
    assert(/second line of the same item/.test(learn('feedback', 'show', String(a))), 'show');
    execFileSync(process.execPath, [BIN, 'ask-learner', 'Another item: worth doing? I recommend yes.', '--item', String(b)], { env: ENV });
    assert(new RegExp(`^#${b} [^\\n]*\\n    \\[waiting on the learner: decision \\d+ on their page\\]`, 'm').test(learn('feedback')), 'the list says it waits: ' + learn('feedback'));
    const lines = f().split('\n').length;
    assert(/^ticked #\d+: Synthetic: first line/.test(learn('feedback', 'done', String(a), 'built it (abc1234)')), 'done');
    const L = f().split('\n');
    assert(L.length === lines && /^- \[x\] .*Synthetic: first line$/.test(L[a - 1]) && /second line of the same item → done: built it \(abc1234\)$/.test(L[a]), 'ticked in place, the note on its last line:\n' + L.slice(a - 1, a + 1).join('\n'));
    assert(spawnSync(process.execPath, [BIN, 'feedback', 'done', String(a), 'again'], { env: ENV, encoding: 'utf8' }).status !== 0, 'done twice');
    assert(spawnSync(process.execPath, [BIN, 'feedback', 'done', String(a + 1), 'x'], { env: ENV, encoding: 'utf8' }).status !== 0, 'a continuation line is no item');
    const d2 = learn('feedback', 'done', String(b), 'done anyway (def5678)');
    assert(/closed decision \d+ about it \(no longer needed\)/.test(d2) && !/Another item: worth doing/.test(learn('ask-learner')), 'the decision about it is closed: ' + d2);
    assert(new RegExp(`^#${b} \\[done\\]`, 'm').test(learn('feedback', '--all')) && !new RegExp(`^#${b} `, 'm').test(learn('feedback')), 'only open ones without --all');
  });
  await test('needs-you: an agent records what only the learner can fix, once; --done closes it as resolved; the maintenance run sees it; a failed job is recorded by the runner and closed by its next good run', async () => {
    const as = (job, ...a) => execFileSync(process.execPath, [BIN, 'needs-you', ...a], { env: { ...ENV, LEARN_JOB: job }, encoding: 'utf8' });
    assert(/nothing open/.test(learn('needs-you')), 'empty at first');
    const added = as('builder', 'The code is not being pushed: `git push` asks for a login. In a terminal: `gh auth login`.');
    assert(/shown to the learner on their "Waiting on you" page, behind the away button \(item 1\)/.test(added), added);
    assert(/already open as item 1/.test(as('wiki', 'The code is not being pushed: `git push` asks for a login. In a terminal: `gh auth login`.')), 'the same text is not added twice');
    assert(/^1\. open since \d{4}-\d\d-\d\d \(builder\): The code is not being pushed/.test(learn('needs-you')), learn('needs-you'));
    assert(/needs the learner: 1 open/.test(learn('status')), 'status counts it');
    assert(/## Waiting on the learner[^\n]*\n- 1\. open since [^\n]*not being pushed/.test(learn('away', '--snapshot')), 'the planner sees it');
    assert((await api('/api/needs')).open[0].by === 'builder', 'the app gets it');
    assert(/closed as resolved/.test(as('builder', '--done', '1', 'pushed fine today')), 'done');
    const file = () => fs.readFileSync(path.join(HOME, 'needs-you.md'), 'utf8');
    assert(/^- \[x\] .*gh auth login`\. → \d{4}-\d\d-\d\d resolved \(builder\): pushed fine today$/m.test(file()), file());
    assert(/nothing open/.test(learn('needs-you')) && /^1\. resolved .*pushed fine today, was \(builder\)/.test(learn('needs-you', '--all')), learn('needs-you', '--all'));
    assert(/- 1\. resolved \d{4}-\d\d-\d\d \(builder\): pushed fine today, was: The code/.test(learn('away', '--snapshot')), 'closed lately: still told to the agents');
    // the runner: a job that ended with an error can't say so itself
    const outcome = (name, exit) => execFileSync(process.execPath, ['-e', `require(${JSON.stringify(path.join(CODE, 'app/jobs.js'))}).noteOutcome(${JSON.stringify(name)}, ${exit})`], { env: ENV, encoding: 'utf8' });
    outcome('wiki', 1); outcome('wiki', 1); outcome('builder', 0);
    const o = (await api('/api/needs')).open;
    assert(o.length === 1 && o[0].by === 'runner' && /“wiki” failed, so/.test(o[0].text), 'one item for the failing job: ' + JSON.stringify(o));
    outcome('wiki', 0);
    const n = await api('/api/needs');
    assert(!n.open.length && n.closed[0].closed.how === 'resolved' && n.closed[0].closed.by === 'runner', JSON.stringify(n));
    // dismissed by the learner: the same failure is not raised again; a repeated click is not an error
    outcome('wiki', 1);
    const w = (await api('/api/needs')).open[0];
    await api('/api/needs/close', { n: w.n, how: 'dismissed' }); await api('/api/needs/close', { n: w.n, how: 'dismissed' });
    outcome('wiki', 1);
    assert(!(await api('/api/needs')).open.length, 'raised again after a dismissal');
    // a text that quotes a closing, parentheses and arrows: kept whole, and closed where it ends
    const odd = 'Odd (one): a → b, as in "x → 2026-01-01 dismissed (a)"';
    const k = Number(as('janitor', odd).match(/item (\d+)/)[1]);
    assert((await api('/api/needs')).open[0].text === odd && /already open/.test(as('janitor', odd)), 'the text round-trips');
    as('janitor', '--done', String(k), 'gone');
    const c = (await api('/api/needs')).closed[0];
    assert(c.text === odd && c.closed.how === 'resolved' && c.closed.by === 'janitor' && c.closed.note === 'gone', JSON.stringify(c));
  });
  await test('live updates keep coming when a file is replaced again and again (atomic writes: a Linux watch loses the file after the first)', async () => {
    const ctl = new AbortController(), seen = [];
    const res = await fetch(BASE + '/api/events', { signal: ctl.signal });
    (async () => { const dec = new TextDecoder(); try { for await (const chunk of res.body) for (const m of dec.decode(chunk).matchAll(/^data: (.*)$/gm)) seen.push(JSON.parse(m[1])); } catch {} })();
    const f = path.join(HOME, 'topics/demo/notes.json'), body = fs.readFileSync(f, 'utf8');
    const count = () => seen.filter(e => e.type === 'topic' && e.topic === 'demo' && e.part === 'notes.json').length;
    try {
      for (let i = 1; i <= 3; i++) {
        fs.writeFileSync(f + '.x.tmp', body + ' '.repeat(i)); fs.renameSync(f + '.x.tmp', f);
        await until(() => count() >= i, `update ${i} of notes.json reached the browser (got ${count()})`, 6000);
        await sleep(300);
      }
    } finally { ctl.abort(); fs.writeFileSync(f, body); }
  });

  console.log('\nTutor commands');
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
    const { askedAlong, questionsIn, questions, READY_LEVEL } = await import('../web/js/asked.js');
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

  if (!chromePath()) { console.log('\n(Chrome not found: skipping UI tests. Set CHROME=…)'); return; }
  pageOpts = { headed: opt.headed, outDir: OUT, hosts: ['learn.test'] };
  page = await launch(pageOpts);   // (learn.test: another machine's view, over plain http)
  await page.dark(true);
  // The tests written before one box and one conversation (the defaults since 2026-12-04) drive
  // the Answer / Ask pair and the thread tabs, which stay in the app as the Settings' way back:
  // they run with those switched on. The tests of the defaults turn them off and back (oneBoxUI).
  await page.nav(`${BASE}/api/status`, 200);
  await page.eval(`localStorage['learn:oneBox'] = 'false'; localStorage['learn:threadsView'] = '"tabs"'`);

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

  console.log('\nRendering');
  await test('learn view renders every fixture message without leftovers', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 1500);
    await page.waitFor(`document.querySelectorAll('.thread .msg').length > 20`);
    const r = await page.eval(`(() => {
      const t = document.querySelector('.thread').innerText;
      return { leftovers: (t.match(/\\]\\((msg|term|skill|map|wiki|tip|media):|^:::|\\{\\{|\\$\\$|\\\\k\\{/gm) || []),
        vizEmpty: [...document.querySelectorAll('.thread .viz')].filter(v => !v.children.length || v.querySelector('.viz-error')).map(v => v.className),
        katex: document.querySelectorAll('.thread .katex').length, katexErr: document.querySelectorAll('.thread .katex-error, .thread .math-error').length,
        spaced: [...document.querySelectorAll('.thread .ref-term')].map(b => b.dataset.id).filter(x => x.includes(' ')) };
    })()`);
    assert(!r.leftovers.length, 'unrendered markdown: ' + r.leftovers.join(' '));
    assert(!r.vizEmpty.length, 'viz failed: ' + r.vizEmpty.join(', '));
    assert(r.katex > 5 && !r.katexErr, `katex ${r.katex}, errors ${r.katexErr}`);
    assert(r.spaced.includes('learning rate') && r.spaced.includes('KV cache'), 'term links with spaces: ' + r.spaced);
    await page.shot('learn-dark');
  });
  await test('a single tilde is "about", not strikethrough; ~~two~~ still strike', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 600);
    const r = await page.eval(`(async () => { const { md } = await import(location.origin + '/js/md.js'); const a = md('~30–37 trillion cells, of which **~25 trillion** are red; x~y~z'), b = md('this is ~~gone~~ now', { inline: true });
      return { a, b }; })()`);
    assert(!/<del>/.test(r.a) && r.a.includes('~30–37 trillion') && r.a.includes('x~y~z') && /<del>gone<\/del>/.test(r.b), JSON.stringify(r));
  });
  await test('every viz type in the fixture mounts', async () => {
    const types = await page.eval(`[...new Set([...document.querySelectorAll('.thread .viz')].map(v => [...v.classList].find(c => c.startsWith('viz-') && c !== 'viz-error')))].sort().join()`);
    for (const t of ['bars', 'flow', 'matrix', 'plot', 'softmax', 'steps', 'tokens', 'vector']) assert(types.includes('viz-' + t), `viz ${t} missing (have ${types})`);
  });
  await test('linked highlighting: hovering a key lights up its partners', async () => {
    const sel = await page.eval(`(() => { const el = [...document.querySelectorAll('.thread .lk[data-k]')].find(e => { const s = e.closest('.hl-scope'); return s && s.querySelectorAll('[data-k~="' + e.dataset.k.split(' ')[0] + '"]').length > 1; }); if (!el) return null; el.id = 'zz-lk'; return '#zz-lk'; })()`);
    assert(sel, 'no keyed span with partners');
    await page.hover(sel, 200);
    const n = await page.eval(`document.querySelector('#zz-lk').closest('.hl-scope').querySelectorAll('.hl').length`);
    assert(n > 1, 'highlighted ' + n);
    // a flow node with a key wears the key's colour without hovering, the colour its name has in the text; a node without one stays grey
    const f = await page.eval(`(() => { const ns = [...document.querySelectorAll('.thread .flow-node')], k = ns.find(x => x.dataset.k && !x.matches('.hl')), plain = ns.find(x => !x.dataset.k);
      const probe = document.createElement('span'); probe.style.color = 'var(--kc)'; k.append(probe); const kc = getComputedStyle(probe).color; probe.remove();
      return { keyed: getComputedStyle(k).borderTopColor, plain: getComputedStyle(plain).borderTopColor, w: getComputedStyle(k).borderBottomWidth, kc }; })()`);
    assert(f.keyed !== f.plain && f.w === '3px' && f.kc && f.kc !== 'rgb(0, 0, 0)', 'a keyed flow node is coloured: ' + JSON.stringify(f));
  });
  await test('hover cards: term, skill ref, and a nested card from a link inside a card', async () => {
    await page.mouse('mouseMoved', 5, 5); await sleep(400);
    await page.eval(`document.querySelectorAll('.thread .ref-skill')[0].id = 'zz-sk'`);
    await page.hover('#zz-sk', 700);
    await page.waitFor(`document.querySelector('.hovercard.on')`, { timeout: 2000 });
    const inner = await page.eval(`(() => { const l = document.querySelector('.hovercard [data-ref], .hovercard .term'); if (!l) return null; l.id = 'zz-in'; return true; })()`);
    if (inner) {
      await page.hover('#zz-in', 800);
      const cards = await page.eval(`[...document.querySelectorAll('.hovercard')].map(c => c.getBoundingClientRect().top > 0 && c.textContent.length > 10)`);
      assert(cards.length === 2 && cards.every(Boolean), 'nested card: ' + JSON.stringify(cards));
    }
    await page.mouse('mouseMoved', 5, 5); await sleep(600);
    assert(await page.eval(`document.querySelectorAll('.hovercard').length === 0`), 'cards close when leaving');
  });
  await test('welcome back bar after a long gap: offers a recap, "Just continue" dismisses it', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 1000);
    const t = await page.eval(`document.querySelector('.welcome-back')?.innerText || ''`);
    assert(/Welcome back/.test(t) && /days ago/.test(t) && /Recap \+ check the basics/.test(t), t);
    await page.shot('welcome-back');
    await page.eval(`[...document.querySelectorAll('.welcome-back button')].find(b => /Just continue/.test(b.textContent)).click()`);
    await page.waitFor(`!document.querySelector('.welcome-back')`, { timeout: 2000 });
    await page.nav(`${BASE}/#/demo/learn`, 900);
    assert(await page.eval(`!document.querySelector('.welcome-back')`), 'dismissal not remembered');
  });
  await test('composer shows the whole pending question', async () => {
    // the fixture's pending question must show in full
    const q = await page.eval(`document.querySelector('.box-q')?.innerText || ''`);
    assert(q.length > 20, 'box-q: ' + q.slice(0, 80));
    // a long question may be capped in height, but then it must scroll (nothing hidden for good)
    const r = await page.eval(`(() => { const b = document.querySelector('.box-q'); return { clipped: b.scrollHeight > b.clientHeight + 2, scrolls: getComputedStyle(b).overflowY === 'auto' }; })()`);
    assert(!r.clipped || r.scrolls, 'question preview is clipped and not scrollable');
  });

  console.log('\nTalking to the tutor');
  await test('answer with ⌘↵: box clears, tutor replies and grades it', async () => {
    await page.click('#answerBox');
    await page.type('my test answer');
    await page.key('Enter', { meta: true });
    await sleep(200);
    assert(await page.eval(`document.querySelector('#answerBox').value === ''`), 'answer box not cleared');
    await page.waitFor(`[...document.querySelectorAll('.thread .msg')].some(m => m.innerText.includes('Echo (answer): my test answer'))`);
    await page.waitFor(`document.querySelector('.thread .verdict-correct')`);
    assert(await page.eval(`localStorage['learn:draft:answer:demo'] === '""'`), 'draft not cleared');
  });
  await test('the first message adopts its topic: the idle session loads demo, no extra session', async () => {
    const sess = JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8'));
    assert(sess.topic === 'demo' && sessions().length === 1, JSON.stringify(sess));
    const started = journal().filter(e => e.kind === 'session' && e.text === 'Session started' && e.ts > sess.startedAt);
    assert(started.length === 1, 'one "Session started" entry: ' + started.length);
  });
  // Choice questions (feedback #185: "choose the answer … easily clickable including mobile"):
  // "- [ ] …" options in a :::question are cards; a pick is sent as an ordinary answer; with
  // `post --key` the server grades it at once, and the key never reaches a browser.
  const choicePost = (input, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', ...a], { env: ENV, input, encoding: 'utf8' });
  // (into view first, and settled: a reply arriving just before moves the conversation under a click)
  const tap = async sel => { await page.eval(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`); await sleep(250); await page.click(sel); };
  const cardState = sel => page.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); return el && { live: el.classList.contains('live'), answered: el.classList.contains('answered'), multi: el.classList.contains('multi'),
    cards: [...el.querySelectorAll('.choice')].map(b => b.dataset.c + (b.classList.contains('on') ? '+on' : '') + (b.classList.contains('picked') ? '+picked' : '') + (b.classList.contains('right') ? '+right' : '') + (b.classList.contains('wrong') ? '+wrong' : '') + (b.disabled ? '' : '+live')).join(' '),
    send: el.querySelector('.choice-send')?.textContent || null }; })()`);
  await test('choice question: options are cards in the message only, the box says the question in one line (a finger\'s size at 380 px), one tap picks, Send sends "b) …" with the why from the box, a second tap does not; with --key the app grades it at once, wait says so, the tutor doesn\'t grade again; the key never reaches the browser', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    const before = journal().length;
    // refused: a key naming no option, an "[x]" in the text, one option, two keys for a pick-one question, a key with no question
    const bad = [
      [':::question\nWhich?\n- [ ] one\n- [ ] two\n:::', '--key', 'c', /--key names c, and the options are a, b/],
      [':::question\nWhich?\n- [x] one\n- [ ] two\n:::', '--key', 'a', /written "\[x\]".*give the answer away/],
      [':::question\nWhich?\n- [ ] only one\n:::', '--key', 'a', /at least two options/],
      [':::question\nWhich?\n- [ ] one\n- [ ] two\n:::', '--key', 'a,b', /asks for one.*all that apply/],
      ['No question here.', '--key', 'a', /no :::question block/],
      [':::question\nWhich?\n- [ ] one\n- [ ] two\n:::', '--key', 'b)c!', /--key: the letters/],
    ];
    for (const [text, ...a] of bad) { const re = a.pop(), r = choicePost(text, ...a); assert(r.status !== 0 && re.test(r.stderr), `${a.join(' ')} on ${JSON.stringify(text)}: ${r.stderr}${r.stdout}`); }
    assert(journal().length === before, 'a refused post wrote something');
    const r = choicePost('Pick check.\n\n:::question\nWhich one turns scores into probabilities?\n- [ ] argmax\n- [ ] softmax, with $e^x$\n- [ ] layer norm\n:::', '--key', 'b', '--skill', '1');
    assert(r.status === 0 && /\[question \+ key b\]/.test(r.stdout), r.stderr + r.stdout);
    const q = journal().at(-1);
    assert(q.question && JSON.stringify(q.answerKey) === '["b"]' && !q.expect, JSON.stringify(q));
    assert(learn('pending', 'demo').includes('rubric: the key is b) softmax, with $e^x$'), 'pending prints the key for the tutor');
    const sh = spawnSync(process.execPath, [BIN, 'show', '--topic', 'demo', q.id, '--raw'], { env: ENV, encoding: 'utf8' });
    assert(!sh.stdout.includes('key of') && /key of .*\nb\) softmax/.test(sh.stderr), 'show prints the key apart: ' + sh.stderr);
    // drawn live in the conversation (it came by the live stream: the page was open); the box doesn't
    // repeat the cards (#242: four options took half a 900 px window), it says the question in a line
    const T = `[id="m-${q.id}"] .choices`;
    await page.waitFor(`document.querySelectorAll('${T}.live .choice:not([disabled])').length === 3 && !document.querySelector('#composer .choices')`);
    const line = await page.eval(`(() => { const l = document.querySelector('#composer .box-q1'); const r = l?.getBoundingClientRect(); return l && { text: l.innerText, h: Math.round(r.height), q: !!document.querySelector('#composer .box-q'), hideq: !!document.querySelector('#composer .hideq'), goq: !!document.querySelector('#composer .goq') }; })()`);
    assert(line && line.text.trim() === 'Which one turns scores into probabilities?' && line.h <= 32 && !line.q && !line.hideq && line.goq, 'the box at the desk: ' + JSON.stringify(line));
    const seen = await page.eval(`import('/js/app.js').then(m => ({ html: document.documentElement.outerHTML, held: JSON.stringify(m.app.topic.journal) }))`);
    const got = [await api('/api/topic/demo'), await api(`/api/msg/demo/${q.id}`)].map(x => JSON.stringify(x)).join('\n');
    assert(!/answerKey/.test(seen.html + seen.held + got), 'the key reached the browser');
    let c = await cardState(T);
    assert(c.cards === 'a+live b+live c+live' && !c.multi && c.send === 'Send', JSON.stringify(c));
    // (a mouse picks, a finger taps: the hint says it as the screen is used)
    assert(await page.eval(`document.querySelector('${T} .choice-hint')?.textContent`) === 'Pick one, then Send.', 'the hint on the desk');
    assert(await page.eval(`document.querySelector('${T} .choice[data-c="b"] .choice-t .katex') && document.querySelector('${T} .choice[data-c="a"] .choice-l').textContent === 'a'`), 'option text rendered (maths) with its letter');
    // a phone's width (the phone layout, the side panels closed as it narrowed): every card whole,
    // the width of its question and a finger's height, Send too
    await page.size(380, 800); await sleep(400);
    try {
      await page.eval(`document.querySelector('${T}').scrollIntoView({ block: 'center' })`); await sleep(200);
      const fit = await page.eval(`(() => { const w = document.querySelector('${T}').getBoundingClientRect(); return [...document.querySelectorAll('${T} .choice, ${T} .choice-send')].map(b => { const r = b.getBoundingClientRect(); return { h: Math.round(r.height), l: Math.round(r.left), r: Math.round(r.right), full: b.classList.contains('choice-send') || Math.abs(r.width - w.width) < 1 }; }); })()`);
      assert(await page.eval(`document.documentElement.classList.contains('phone') && document.body.classList.contains('left-closed') && !document.body.classList.contains('dock-open')`), 'the phone layout, the panels closed');
      assert(fit.every(x => x.h >= 44 && x.l >= 0 && x.r <= 380 && x.full), 'cards at 380 px: ' + JSON.stringify(fit));
      // the box doesn't repeat a choice question on the phone (#225): the cards stand whole above it
      await page.waitFor(`!document.querySelector('#composer .box-q') && !document.querySelector('#composer .hideq') && document.querySelector('#composer .goq')`, { timeout: 3000 });
      await page.shot('choice-narrow');
    } finally { await page.size(1400, 900); await sleep(300); }
    // one tap picks (both copies say so, and the box's Send), another card moves the pick
    await tap(`${T} .choice[data-c="a"]`);
    await tap(`${T} .choice[data-c="b"]`);
    c = await cardState(T);
    assert(c.cards === 'a+live b+on+live c+live' && c.send === 'Send b', JSON.stringify(c));
    assert(await page.eval(`document.querySelector('#composer .send-btn').textContent.startsWith('Send b') && /softmax/.test(document.querySelector('#composer .pick-chip').textContent)`), 'the box says the pick');
    await page.shot('choice-picked');
    // a line of why in the box; a second tap on the same card sends nothing (#215: a slip of the
    // thumb sent a wrong answer); Send asks whether the words go with b, and its button sends both
    await page.click('#answerBox'); await page.type('it normalises the scores');
    await tap(`${T} .choice[data-c="b"]`);
    await sleep(300);
    assert(!journal().some(e => e.role === 'user' && e.replyTo === q.id) && (await cardState(T)).cards === 'a+live b+on+live c+live', 'a second tap on the picked card sent it');
    await tap(`${T} .choice-send`);
    await page.waitFor(`document.querySelector('#composer .choice-ask .ca-answer')?.textContent === 'Send b' && document.querySelector('#composer .choice-ask .ca-remark')?.textContent === 'Ask first'`);
    assert(!journal().some(e => e.role === 'user' && e.replyTo === q.id), 'sent before the learner said how');
    await page.click('#composer .choice-ask .ca-answer');
    const a = await until(() => journal().find(e => e.role === 'user' && e.kind === 'answer' && e.replyTo === q.id), 'the answer');
    assert(a.text === 'b) softmax, with $e^x$\n\nit normalises the scores' && JSON.stringify(a.choice) === '["b"]', JSON.stringify(a));
    const g = journal().find(e => e.kind === 'grade' && e.target === a.id);
    assert(g && g.by === 'key' && g.verdict === 'correct' && g.questionId === q.id && JSON.stringify(g.right) === '["b"]' && g.skill === '1' && g.role === 'tutor' && g.id.split('.')[1] - a.id.split('.')[1] === 1, 'graded with the answer: ' + JSON.stringify(g));
    await page.waitFor(`document.querySelector('[id="m-${a.id}"] .verdict-correct') && document.querySelector('${T}.answered')`);
    c = await cardState(T);
    assert(!c.live && c.cards === 'a b+picked+right c' && !c.send, 'answered: ' + JSON.stringify(c));
    assert(await page.eval(`document.querySelector('#answerBox').value === ''`), 'the why was sent: the box is empty');
    // the tutor: told it is graded, does not grade again
    const rep = await until(() => fakeLog().find(l => l.event === 'replied' && l.id === a.id), 'the tutor\'s reply');
    assert(/graded by the app from your --key: correct; picked b, key b/.test(rep.head), rep.head);
    // the lesson's own question: told the learner waits on its next step, not that nothing is needed
    const told = fakeLog().find(l => l.event === 'waited' && l.out.includes(`id=${a.id}`))?.out || '';
    assert(/GRADED BY THE APP[\s\S]*The lesson's own question: they wait on your next step/.test(told) && !/no reply is needed/.test(told), told);
    await sleep(300);
    assert(journal().filter(e => e.kind === 'grade' && e.target === a.id).length === 1, 'graded twice');
    await page.shot('choice-answered');
  });
  await test('choice question, pick several: ticks and Send; partial, the missed one marked; no --key: the tutor grades the pick; a free answer with nothing picked is an ordinary answer; the server keeps only picks that name options; --corrects checks the key', async () => {
    if (!(await page.eval('location.hash')).startsWith('#/demo/learn')) await page.nav(`${BASE}/#/demo/learn`, 900);
    const r = choicePost(':::question\nWhich make the output a distribution? (pick all that apply)\n- [ ] softmax\n- [ ] ReLU\n- [ ] sigmoid per class, normalised\n- [ ] dropout\n:::', '--key', 'a, c');
    assert(r.status === 0 && /\+ key a,c/.test(r.stdout), r.stderr + r.stdout);
    const q = journal().at(-1), T = `[id="m-${q.id}"] .choices`;
    await page.waitFor(`document.querySelectorAll('${T}.live.multi .choice:not([disabled])').length === 4`);
    await tap(`${T} .choice[data-c="a"]`); await tap(`${T} .choice[data-c="d"]`); await tap(`${T} .choice[data-c="b"]`); await tap(`${T} .choice[data-c="b"]`);
    let c = await cardState(T);
    assert(c.cards === 'a+on+live b+live c+live d+on+live' && c.send === 'Send a, d', JSON.stringify(c));
    await tap(`${T} .choice-send`);
    const a = await until(() => journal().find(e => e.role === 'user' && e.kind === 'answer' && e.replyTo === q.id), 'the answer');
    assert(a.text === 'a) softmax\n\nd) dropout' && JSON.stringify(a.choice) === '["a","d"]', JSON.stringify(a));
    const g = await until(() => journal().find(e => e.kind === 'grade' && e.target === a.id), 'the grade');
    assert(g.verdict === 'partial' && g.by === 'key', JSON.stringify(g));
    await page.waitFor(`document.querySelector('[id="m-${a.id}"] .verdict-partial') && document.querySelector('${T}.answered')`);
    c = await cardState(T);
    assert(c.cards === 'a+picked+right b c+right d+picked+wrong', JSON.stringify(c));
    await page.shot('choice-multi-answered');
    await page.dark(false); await sleep(250); await page.shot('choice-multi-answered-light'); await page.dark(true);
    await until(() => fakeLog().find(l => l.event === 'replied' && l.id === a.id), 'the tutor\'s reply');
    // no key: picked and sent the same way, graded by the tutor
    const r2 = choicePost(':::question\nWhich is cheaper here?\n- [ ] the cache\n- [ ] recomputing\n:::');
    assert(r2.status === 0 && /choice: 2 options \(a, b, pick one\), no --key/.test(r2.stdout), r2.stdout);
    const q2 = journal().at(-1), T2 = `[id="m-${q2.id}"] .choices`;
    await page.waitFor(`document.querySelectorAll('${T2}.live .choice').length === 2`);
    await tap(`${T2} .choice[data-c="a"]`); await tap(`${T2} .choice-send`);
    const a2 = await until(() => journal().find(e => e.role === 'user' && e.kind === 'answer' && e.replyTo === q2.id), 'the answer');
    assert(a2.text === 'a) the cache' && JSON.stringify(a2.choice) === '["a"]', JSON.stringify(a2));
    const g2 = await until(() => journal().find(e => e.kind === 'grade' && e.target === a2.id), 'the tutor\'s grade');
    assert(!g2.by && !g2.right, 'graded by the tutor: ' + JSON.stringify(g2));
    await page.waitFor(`document.querySelector('${T2}.answered .choice.picked[data-c="a"]')`);
    assert(!(await cardState(T2)).cards.includes('right'), 'no key: right or wrong is not drawn');
    // words, nothing picked: Send asks whether they are the answer (#222: a remark about the question
    // before closed the next one twice in an evening). "No, a remark" sends them as an ask and the
    // question stays open; "Yes, my answer" sends an ordinary answer, no grade from the key
    const q3r = choicePost(':::question\nWhich layer?\n- [ ] the first\n- [ ] the last\n:::', '--key', 'b');
    await page.waitFor(`document.querySelectorAll('[id="m-${journal().at(-1).id}"] .choices.live .choice').length === 2`);
    await page.click('#answerBox'); await page.type('about the one before: why was it the cache');
    await page.key('Enter', { meta: true });
    await page.waitFor(`/Which layer\\?/.test(document.querySelector('#composer .choice-ask')?.textContent || '')`);
    await page.key('Enter', { meta: true });   // (again: still asks, never the answer by itself)
    await sleep(300);
    assert(q3r.status === 0 && !journal().some(e => e.role === 'user' && e.text?.includes('why was it the cache')), 'sent before the learner said how');
    await page.click('#composer .choice-ask .ca-remark');
    const rm = await until(() => journal().find(e => e.role === 'user' && e.text?.includes('why was it the cache')), 'the remark');
    assert(rm.kind === 'ask' && !rm.replyTo, 'a remark: ' + JSON.stringify(rm));
    assert(await page.eval(`!document.querySelector('#composer .choice-ask') && document.querySelector('#answerBox').value === ''`), 'the box after a remark');
    await until(() => fakeLog().find(l => l.event === 'replied' && l.id === rm.id), 'the tutor\'s reply to the remark');
    // (the fake tutor's reply asks a question of its own: the choice question again, to answer in words)
    choicePost(':::question\nWhich layer?\n- [ ] the first\n- [ ] the last\n:::', '--key', 'b');
    const q3 = journal().at(-1);
    await page.waitFor(`document.querySelectorAll('[id="m-${q3.id}"] .choices.live .choice').length === 2`);
    await page.click('#answerBox'); await page.type('neither, it depends on the depth');
    await page.key('Enter', { meta: true });
    await page.waitFor(`document.querySelector('#composer .choice-ask .ca-answer')`);
    await page.click('#composer .choice-ask .ca-answer');
    const a3 = await until(() => journal().find(e => e.role === 'user' && e.kind === 'answer' && e.replyTo === q3.id), 'the free answer');
    assert(a3.text === 'neither, it depends on the depth' && !a3.choice, JSON.stringify(a3));
    await until(() => fakeLog().find(l => l.event === 'replied' && l.id === a3.id), 'the tutor\'s reply');
    assert(!journal().some(e => e.kind === 'grade' && e.target === a3.id && e.by), 'a free answer was graded from the key');
    // the server keeps only picks that are options of the question answered (one, for pick-one)
    choicePost(':::question\nWhich again?\n- [ ] one\n- [ ] two\n:::', '--key', 'a');
    const q4 = journal().at(-1);
    const s1 = await api('/api/send', { topic: 'demo', kind: 'answer', text: 'z) nothing', replyTo: q4.id, choice: ['z'] });
    const s2 = await api('/api/send', { topic: 'demo', kind: 'answer', text: 'a) one b) two', replyTo: q4.id, choice: ['a', 'b'] });
    assert(!s1.choice && !s2.choice && !journal().some(e => e.kind === 'grade' && e.by === 'key' && [s1.id, s2.id].includes(e.target)), 'bad picks kept: ' + JSON.stringify([s1, s2]));
    await until(() => fakeLog().find(l => l.event === 'replied' && l.id === s2.id), 'the tutor\'s replies');
    // a correction that changes the options keeps its key in step
    const q5r = choicePost(':::question\nPick one.\n- [ ] x\n- [ ] y\n- [ ] z\n:::', '--key', 'c');
    assert(q5r.status === 0, q5r.stderr);
    const q5 = journal().at(-1);
    const c1 = choicePost(':::question\nPick one.\n- [ ] x\n- [ ] y\n:::', '--corrects', q5.id, '--note', 'one option fewer');
    assert(c1.status !== 0 && /the key .* posted with is c: give the new one with --key/.test(c1.stderr), c1.stderr);
    const c2 = choicePost(':::question\nPick one.\n- [ ] x\n- [ ] y\n:::', '--corrects', q5.id, '--note', 'one option fewer', '--key', 'b');
    assert(c2.status === 0 && JSON.stringify(journal().at(-1).answerKey) === '["b"]', c2.stderr + c2.stdout);
    const pend = learn('pending', 'demo'), keyLine = pend.split('\n').find(l => l.includes('the key is'));
    assert(keyLine?.startsWith('rubric: the key is b) y'), 'pending reads the corrected key, labelled as a rubric: ' + pend);
    // the key line pasted into a message is refused like a rubric (and hidden if it got through)
    const leak = choicePost(`Noted.\n\n${keyLine}`);
    assert(leak.status !== 0 && /"rubric:" line/.test(leak.stderr), leak.stderr + leak.stdout);
    // options reordered without a new --key: post says what the kept key points at now
    const c3 = choicePost(':::question\nPick one.\n- [ ] y\n- [ ] x\n:::', '--corrects', q5.id, '--note', 'order');
    assert(c3.status === 0 && /keeps its key b, which now points at b\) x \(before: b\) y\)/.test(c3.stderr), c3.stderr);
    const c4 = choicePost(':::question\nPick one.\n- [ ] w\n- [ ] x\n:::', '--corrects', q5.id, '--note', 'reworded the other');
    assert(c4.status === 0 && /keeps its key b, which now points at b\) x \(the same words as before\)/.test(c4.stderr), c4.stderr);
    const c5 = choicePost(':::question\nPick one.\n- [ ] w\n- [ ] x\n:::\n\nSame options.', '--corrects', q5.id, '--note', 'a line after');
    assert(c5.status === 0 && !/keeps its key/.test(c5.stderr), c5.stderr);
    // the key as the options read: "a)", "a), b)"
    const k1 = choicePost(':::question\nWhich, written as it reads?\n- [ ] one\n- [ ] two\n:::', '--key', 'b)');
    assert(k1.status === 0 && JSON.stringify(journal().at(-1).answerKey) === '["b"]', k1.stderr);
    const k2 = choicePost(':::question\nWhich? (pick all that apply)\n- [ ] one\n- [ ] two\n- [ ] three\n:::', '--key', 'a), c)');
    assert(k2.status === 0 && JSON.stringify(journal().at(-1).answerKey) === '["a","c"]', k2.stderr);
    assert(!JSON.stringify(await api('/api/topic/demo')).includes('answerKey'), 'the corrected key reached the browser');
    await page.eval(`(() => { const t = document.querySelector('#answerBox'); if (t) { t.value = ''; t.dispatchEvent(new Event('input')); } })()`);
    // the defaults (one box, one conversation): picked in the message, sent with the box's Send; the pick
    // can be taken back, and then what is typed goes alone
    await page.eval(`localStorage['learn:oneBox'] = 'true'; localStorage['learn:threadsView'] = '"one"'`);
    try {
      await page.nav(`${BASE}/#/demo/learn`, 900);
      choicePost(':::question\nOne box: which?\n- [ ] first\n- [ ] second\n:::', '--key', 'a');
      const q6 = journal().at(-1), B = `[id="m-${q6.id}"] .choices`;
      await page.waitFor(`document.querySelectorAll('${B}.live .choice').length === 2 && /One box: which\\?/.test(document.querySelector('#composer .box-q1')?.textContent || '')`);
      await tap(`${B} .choice[data-c="b"]`);
      assert(await page.eval(`document.querySelector('#composer .send-btn').textContent.startsWith('Send b') && !!document.querySelector('#pickClear')`), 'the one box says the pick');
      await page.click('#pickClear');
      assert(!(await cardState(B)).cards.includes('on') && await page.eval(`!document.querySelector('#pickClear')`), 'the pick taken back');
      await tap(`${B} .choice[data-c="a"]`);
      await page.click('#answerBox'); await page.type('? and when is it not');
      await page.key('Enter', { meta: true });
      await page.waitFor(`document.querySelector('#composer .choice-ask .ca-answer')?.textContent === 'Send a'`);
      await page.click('#composer .choice-ask .ca-answer');
      const a6 = await until(() => journal().find(e => e.role === 'user' && e.replyTo === q6.id), 'the answer');
      assert(a6.kind === 'answer' && a6.text === 'a) first\n\n? and when is it not' && JSON.stringify(a6.choice) === '["a"]', JSON.stringify(a6));
      assert(journal().some(e => e.kind === 'grade' && e.target === a6.id && e.by === 'key' && e.verdict === 'correct'), 'graded from the key');
      await until(() => fakeLog().find(l => l.event === 'replied' && l.id === a6.id), 'the tutor\'s reply');
    } finally { await page.eval(`localStorage['learn:oneBox'] = 'false'; localStorage['learn:threadsView'] = '"tabs"'`); await page.nav(`${BASE}/#/demo/learn`, 900); }
  });
  await test('choice question: "I don\'t know" is a skip with the right option shown, "Not sure" goes with the pick to the tutor, a tutor\'s own "I don\'t know" option is read the same; post warns when the key is the longest option or keeps its letter', async () => {
    if (!(await page.eval('location.hash')).startsWith('#/demo/learn')) await page.nav(`${BASE}/#/demo/learn`, 900);
    // post: what the options' form gives away (#221, #213), warned and posted; the key on "I don't know" refused
    const long = choicePost(':::question\nWhich one?\n- [ ] red\n- [ ] the blue one, since it scatters most and so fills the sky\n- [ ] green\n:::', '--key', 'b');
    assert(long.status === 0 && /warning: the keyed option b is the longest/.test(long.stderr), long.stderr);
    let r4;
    for (let i = 0; i < 4; i++) r4 = choicePost(`:::question\nSame place ${i}?\n- [ ] one${i}\n- [ ] two${i}\n- [ ] six${i}\n:::`, '--key', 'b');
    assert(r4.status === 0 && /warning: b is the key of this question and of the 3 before it/.test(r4.stderr) && !/longest/.test(r4.stderr), r4.stderr);
    const own = choicePost(':::question\nOwn escape?\n- [ ] yes\n- [ ] no\n- [ ] I don\'t know\n:::', '--key', 'c');
    assert(own.status !== 0 && /--key names c, which reads "I don't know": a pick of it is recorded as a skip/.test(own.stderr), own.stderr);
    const ok = choicePost(':::question\nOwn escape?\n- [ ] yes\n- [ ] no\n- [ ] I don\'t know\n:::', '--key', 'a');
    assert(ok.status === 0 && /note: option c reads "I don't know": the app offers its own/.test(ok.stderr), ok.stderr);
    const qo = journal().at(-1), TO = `[id="m-${qo.id}"] .choices`;
    await page.waitFor(`document.querySelectorAll('${TO}.live .choice').length === 3`);
    // a tutor's own "I don't know" option: drawn apart, no second one from the app; picked, a skip
    assert(await page.eval(`document.querySelector('${TO} .choice[data-c="c"]').classList.contains('idk') && !document.querySelector('${TO} .choice-idk') && !!document.querySelector('${TO} .choice-unsure')`), 'own idk option');
    await tap(`${TO} .choice[data-c="c"]`); await tap(`${TO} .choice-send`);
    const ao = await until(() => journal().find(e => e.role === 'user' && e.replyTo === qo.id), 'the pick of the own option');
    const go = await until(() => journal().find(e => e.kind === 'grade' && e.target === ao.id), 'its grade');
    assert(go.by === 'key' && go.verdict === 'skipped' && /said "I don't know"; the key is a/.test(go.note), JSON.stringify(go));
    await page.waitFor(`document.querySelector('${TO}.answered .choice.picked.idk[data-c="c"]') && document.querySelector('${TO} .choice.right[data-c="a"]') && !document.querySelector('${TO} .choice.wrong')`);
    await until(() => fakeLog().find(l => l.event === 'replied' && l.id === ao.id), 'the tutor\'s reply');
    // the app's own "I don't know": picked, then sent with Send; a skip, the right option shown
    choicePost(':::question\nWhich colour is the sky?\n- [ ] red\n- [ ] blue\n- [ ] green\n:::', '--key', 'b');
    const qi = journal().at(-1), TI = `[id="m-${qi.id}"] .choices`;
    await page.waitFor(`document.querySelector('${TI}.live .choice-idk')`);
    await tap(`${TI} .choice[data-c="a"]`); await tap(`${TI} .choice-idk`);
    let c = await cardState(TI);
    assert(c.cards === 'a+live b+live c+live' && c.send === 'Send: I don’t know', 'I don\'t know takes the pick back: ' + JSON.stringify(c));
    await page.shot('choice-idk');
    await tap(`${TI} .choice-send`);
    const ai = await until(() => journal().find(e => e.role === 'user' && e.replyTo === qi.id), 'the answer');
    assert(ai.kind === 'answer' && ai.idk === true && !ai.choice && ai.text === 'I don’t know', JSON.stringify(ai));
    const gi = await until(() => journal().find(e => e.kind === 'grade' && e.target === ai.id), 'its grade');
    assert(gi.by === 'key' && gi.verdict === 'skipped' && JSON.stringify(gi.right) === '["b"]', JSON.stringify(gi));
    await page.waitFor(`document.querySelector('${TI}.answered .choice.right[data-c="b"]') && /I don’t know/.test(document.querySelector('${TI} .choice-said')?.textContent || '')`);
    const wi = await until(() => fakeLog().find(l => l.event === 'waited' && l.out.includes(`id=${ai.id}`)), 'what wait printed');
    assert(/"I DON'T KNOW" \(recorded by the app as skipped\)/.test(wi.out) && !/GRADED BY THE APP/.test(wi.out), wi.out);
    await until(() => fakeLog().find(l => l.event === 'replied' && l.id === ai.id), 'the tutor\'s reply');
    // "Not sure", marked before the pick: sent with it, in the words and as a flag; the key's verdict stands
    choicePost(':::question\nWhich is warmer?\n- [ ] the sun\n- [ ] the moon\n:::', '--key', 'a');
    const qu = journal().at(-1), TU = `[id="m-${qu.id}"] .choices`;
    await page.waitFor(`document.querySelector('${TU}.live .choice-unsure')`);
    await tap(`${TU} .choice-unsure`); await tap(`${TU} .choice[data-c="a"]`);
    assert(await page.eval(`document.querySelector('${TU} .choice-unsure').getAttribute('aria-pressed') === 'true'`), 'not sure stays marked');
    await tap(`${TU} .choice-send`);
    const au = await until(() => journal().find(e => e.role === 'user' && e.replyTo === qu.id), 'the answer');
    assert(au.unsure === true && JSON.stringify(au.choice) === '["a"]' && au.text === 'a) the sun\n\n(not sure)', JSON.stringify(au));
    const gu = await until(() => journal().find(e => e.kind === 'grade' && e.target === au.id), 'its grade');
    assert(gu.verdict === 'correct' && gu.unsure === true && /picked a \(not sure\)/.test(gu.note), JSON.stringify(gu));
    const wu = await until(() => fakeLog().find(l => l.event === 'waited' && l.out.includes(`id=${au.id}`)), 'what wait printed');
    assert(/picked a \(not sure\), key a/.test(wu.out) && /MARKED "NOT SURE"/.test(wu.out), wu.out);
    await until(() => fakeLog().find(l => l.event === 'replied' && l.id === au.id), 'the tutor\'s reply');
    // the server keeps "I don't know" only for a choice question, "not sure" only with a pick
    const s1 = await api('/api/send', { topic: 'demo', kind: 'answer', text: 'I don’t know', replyTo: journal().filter(e => e.question && !/- \[ \]/.test(e.text)).at(-1).id, idk: true, unsure: true });
    assert(!s1.idk && !s1.unsure, JSON.stringify(s1));
    await until(() => fakeLog().find(l => l.event === 'replied' && l.id === s1.id), 'the tutor\'s reply');
  });
  // On the phone, words typed on an open choice question: "answer or remark?" before anything is
  // sent (#222), and a pick with a question in the words can wait for the answer (#223)
  await test('choice question on the phone: Send asks "your answer, or a remark?" for words with no pick, "ask first?" for words with a pick; the remark leaves the question open', async () => {
    if (!(await page.eval('location.hash')).startsWith('#/demo/learn')) await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.size(380, 800); await sleep(400);
    try {
      choicePost(':::question\nBy what factor does the pull change at half the distance?\n- [ ] about 2 times\n- [ ] about 4 times\n- [ ] about 8 times\n:::', '--key', 'b');
      const q = journal().at(-1), T = `[id="m-${q.id}"] .choices`;
      await page.waitFor(`document.querySelectorAll('${T}.live .choice').length === 3 && !document.querySelector('#composer .box-q')`);
      await page.click('#answerBox'); await page.type('the paint one: I read the black plate as bare metal');
      await page.click('#composer .send-btn');
      await page.waitFor(`document.querySelector('#composer .choice-ask .ca-remark')`);
      const fit = await page.eval(`[...document.querySelectorAll('#composer .choice-ask .btn')].map(b => { const r = b.getBoundingClientRect(); return { h: Math.round(r.height), l: Math.round(r.left), r: Math.round(r.right) }; })`);
      assert(fit.length === 2 && fit.every(x => x.h >= 42 && x.l >= 0 && x.r <= 380), 'the two answers, a thumb\'s size: ' + JSON.stringify(fit));
      await page.shot('choice-ask-phone');
      await page.click('#composer .send-btn');   // (Send again: still asks)
      await sleep(300);
      assert(!journal().some(e => e.role === 'user' && /bare metal/.test(e.text || '')), 'Send again sent it');
      await page.click('#composer .choice-ask .ca-remark');
      const rm = await until(() => journal().find(e => e.role === 'user' && /bare metal/.test(e.text || '')), 'the remark');
      assert(rm.kind === 'ask' && !rm.replyTo, JSON.stringify(rm));
      await until(() => fakeLog().find(l => l.event === 'replied' && l.id === rm.id), 'the tutor\'s reply');
      // a pick and a question in the words: "Ask first" sends the words alone, nothing graded
      choicePost(':::question\nAnd at a third of the distance?\n- [ ] about 3 times\n- [ ] about 9 times\n- [ ] about 27 times\n:::', '--key', 'b');
      const q2 = journal().at(-1), T2 = `[id="m-${q2.id}"] .choices`;
      await page.waitFor(`document.querySelectorAll('${T2}.live .choice').length === 3`);
      await tap(`${T2} .choice[data-c="b"]`);
      await page.click("#answerBox"); await page.type("clarify please: does the mass change too");
      await tap(`${T2} .choice-send`);
      await page.waitFor(`document.querySelector('#composer .choice-ask .ca-remark')?.textContent === 'Ask first'`);
      await page.shot('choice-ask-first-phone');
      await page.click('#composer .choice-ask .ca-remark');
      const ask = await until(() => journal().find(e => e.role === 'user' && /does the mass change/.test(e.text || '')), 'the ask');
      assert(ask.kind === 'ask' && !ask.choice && !journal().some(e => e.role === 'user' && e.replyTo === q2.id), JSON.stringify(ask));
      assert(!journal().some(e => e.kind === 'grade' && e.questionId === q2.id), 'graded before the clarification');
      await until(() => fakeLog().find(l => l.event === 'replied' && l.id === ask.id), 'the tutor\'s reply');
      // the pick waiting was kept for a reload (#237) and went when the tutor's reply asked its next question
      await until(async () => !(await page.eval(`localStorage['learn:picks:demo'] || ''`)).includes(q2.id), 'the closed question\'s pick dropped', 4000);
      // a pick waiting outlives a reload, and goes once its question closes (the tutor's next question)
      choicePost(':::question\nAnd at twice the distance?\n- [ ] a half\n- [ ] a quarter\n:::', '--key', 'b');
      const q3 = journal().at(-1), T3 = `[id="m-${q3.id}"] .choices`;
      await page.waitFor(`document.querySelectorAll('${T3}.live .choice').length === 2`);
      await tap(`${T3} .choice-unsure`); await tap(`${T3} .choice[data-c="b"]`);
      assert(JSON.stringify(JSON.parse(await page.eval(`localStorage['learn:picks:demo']`))[q3.id]) === '{"c":["b"],"unsure":true}', 'kept: ' + await page.eval(`localStorage['learn:picks:demo']`));
      await page.nav('about:blank', 150); await page.nav(`${BASE}/#/demo/learn`, 1200);
      await page.waitFor(`document.querySelector('${T3}.live .choice[data-c="b"].on') && document.querySelector('${T3} .choice-unsure.on') && document.querySelector('${T3} .choice-send')?.textContent === 'Send b'`, { timeout: 6000 });
      choicePost(':::question\nAnd at three times the distance?\n- [ ] a third\n- [ ] a ninth\n:::', '--key', 'b');
      const q4 = journal().at(-1), T4 = `[id="m-${q4.id}"] .choices`;
      await page.waitFor(`document.querySelectorAll('${T4}.live .choice').length === 2 && !document.querySelector('${T3}.live')`);
      await until(async () => !(await page.eval(`localStorage['learn:picks:demo'] || ''`)).includes(q3.id), 'the replaced question\'s pick dropped', 4000);
      // sent: no longer kept
      await tap(`${T4} .choice[data-c="b"]`); await tap(`${T4} .choice-send`);
      const a4 = await until(() => journal().find(e => e.role === 'user' && e.replyTo === q4.id), 'the pick sent');
      assert(await page.eval(`localStorage['learn:picks:demo'] === undefined`), 'nothing kept after the send: ' + await page.eval(`localStorage['learn:picks:demo']`));
      await until(() => fakeLog().find(l => l.event === 'replied' && l.id === a4.id), 'the tutor\'s reply');
    } finally { await page.size(1400, 900); await sleep(300); }
  });
  await test('choice question, after the app graded a pick: unanswered until the tutor replies when it is the lesson\'s own question (sent again, requeued at a handoff); answered by the grade when it is a queued review', async () => {
    const code = "const S = require('./app/store'); const T = require('./app/session'); let i = 0; const ts = () => new Date(Date.now() - 600e3 + 1000 * i++).toISOString();"
      + " S.findEntry = id => ({ 'old.1': { id: 'old.1', queue: true }, 'old.2': { id: 'old.2' } })[id] || null;"   // (questions in earlier day files than the two read)
      + " const q = (id, x = {}) => ({ id, ts: ts(), topic: 'demo', role: 'tutor', kind: 'message', question: true, ...x });"
      + " const a = (id, r, x = {}) => ({ id, ts: ts(), topic: 'demo', role: 'user', kind: 'answer', replyTo: r, choice: ['b'], ...x });"
      + " const g = (t, qid, by = 'key') => ({ id: 'g-' + t, ts: ts(), topic: 'demo', role: 'tutor', kind: 'grade', ...(by ? { by } : {}), target: t, questionId: qid, verdict: 'correct' });"
      + " const left = J => T.unanswered(J, 0).map(e => e.id).join() || '-';"   // (each case a journal of its own: any later lesson message in a thread answers it)
      + " const reply = { id: 'm1', role: 'tutor', kind: 'message', text: 'next' };"
      + " console.log(JSON.stringify([left([q('q1'), a('a1', 'q1'), g('a1', 'q1')]),"                  // lesson question, graded by the key, no reply yet
      + " left([q('q1'), a('a1', 'q1'), g('a1', 'q1'), { ...reply, ts: ts(), replyTo: 'a1' }]),"     // and the tutor's next step
      + " left([q('q2'), a('a2', 'q2'), g('a2', 'q2', null)]),"                                          // graded by the tutor: answered, as before
      + " left([q('q3', { queue: true, track: 'b' }), a('a3', 'q3', { track: 'b' }), g('a3', 'q3')]),"   // a queued review: the grade is all it needs
      + " left([a('a4', 'old.1', { track: 'b' }), g('a4', 'old.1')]), left([a('a5', 'old.2'), g('a5', 'old.2')])]));";
    const r = JSON.parse(execFileSync(process.execPath, ['-e', code], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(r.join(' ') === 'a1 - - - - a5', 'lesson pick, replied, tutor-graded, queued review, old queued review, old lesson question: ' + JSON.stringify(r));
  });
  await test('ask mode with ⌘↵ keeps working after a redraw; a new question brings the box back to answering', async () => {
    await page.click('#composer .mode-ask');
    await page.waitFor(`document.querySelector('#askBox') && document.querySelector('.box.box-ask') && !document.querySelector('#answerBox')`, { timeout: 2000 });
    // a question is open, but Ask mode doesn't show it above the input (only Answer does)
    assert(await page.eval(`!!document.querySelector('#composer .goq') && !document.querySelector('#composer .box-q') && !document.querySelector('#composer .hideq')`), 'Ask mode shows the open question');
    await page.click('#askBox');
    await page.type('side question');
    await page.key('Enter', { meta: true });
    await sleep(200);
    assert(await page.eval(`localStorage['learn:draft:ask:demo'] === '""' && ![...document.querySelectorAll('#composer textarea')].some(t => t.value)`), 'ask box not cleared');
    await page.waitFor(`[...document.querySelectorAll('.thread .msg')].some(m => m.innerText.includes('Echo (ask): side question'))`);
    // the reply carried a new question and the ask draft is empty: the box is back on Answer
    await page.waitFor(`document.querySelector('#answerBox') && document.querySelector('.box.box-answer') && document.querySelector('#composer .box-q')`, { timeout: 3000 });
  });
  await test('the input hides in the corner for reading: Esc or the chevron; a, q or the corner buttons bring it back; drafts kept', async () => {
    const h0 = await page.eval(`document.querySelector('#threadScroll').clientHeight`);
    await page.click('#answerBox'); await page.type('kept draft');
    await page.key('Escape');
    await page.waitFor(`document.querySelector('.composer.collapsed .corner-answer') && !document.querySelector('#answerBox')`, { timeout: 2000 });
    const h1 = await page.eval(`document.querySelector('#threadScroll').clientHeight`);
    assert(h1 > h0 + 120, `the conversation did not get the space: ${h0} → ${h1}`);
    const corner = await page.eval(`(() => { const r = document.querySelector('.corner-btns').getBoundingClientRect(), c = document.querySelector('#center').getBoundingClientRect(); return { right: c.right - r.right, bottom: c.bottom - r.bottom, w: r.width }; })()`);
    assert(corner.right < 40 && corner.bottom < 40 && corner.w < 320, 'corner buttons not in the corner: ' + JSON.stringify(corner));
    assert(await page.eval(`!!document.querySelector('.corner-answer .corner-dot')`), 'the corner button does not say a question is waiting');
    await page.shot('composer-hidden');
    await page.nav(`${BASE}/#/demo/learn`, 900);
    assert(await page.eval(`!!document.querySelector('.composer.collapsed')`), 'hidden state not remembered');
    await page.key('q');
    await page.waitFor(`document.activeElement?.id === 'askBox'`, { timeout: 2000 });
    await page.click('#hideComposer');
    await page.waitFor(`document.querySelector('.composer.collapsed')`, { timeout: 2000 });
    await page.click('.corner-answer');
    await page.waitFor(`document.activeElement?.id === 'answerBox' && document.querySelector('#answerBox').value === 'kept draft'`, { timeout: 2000 });
    await page.eval(`document.querySelector('#answerBox').value = ''; localStorage['learn:draft:answer:demo'] = '""'`);
    await page.nav(`${BASE}/#/demo/learn`, 900);
  });
  // The learner types their reply while reading the tutor's, or forgets what they wanted to say by its end.
  await test('jotting while reading: "Quote in my answer" on a selection puts the words in the draft (nothing sent, mode, view and place kept; hidden input stays hidden); a long draft leaves the conversation its share', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    await page.eval(`for (const m of ['answer', 'ask']) localStorage['learn:draft:' + m + ':demo'] = '""'; localStorage['learn:composerMode'] = '"answer"'; localStorage['learn:composerHidden'] = 'false'; localStorage['learn:composerH'] = '0'`);
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    // somewhere in the middle of the conversation, reading: a stretch of plain prose near the top of the view
    const plainP = `p => !p.querySelector('.katex, svg, button:not(.ref)') && p.innerText.trim().length > 20 && p.innerText.trim().length < 180`;
    await page.eval(`(() => { const sc = document.querySelector('#threadScroll'), ps = [...document.querySelectorAll('.thread .msg .msg-body > p')].filter(${plainP});
      const p = ps[Math.floor(ps.length / 2)]; if (p) sc.scrollTop += p.getBoundingClientRect().top - sc.getBoundingClientRect().top - 80; })()`); await sleep(300);
    const n0 = journal().length;
    // the i-th plain paragraph on screen: select it as a drag would, and say what was selected
    const select = i => page.eval(`(() => { const sc = document.querySelector('#threadScroll').getBoundingClientRect();
      const ps = [...document.querySelectorAll('.thread .msg .msg-body > p')].filter(p => { const b = p.getBoundingClientRect(); return b.top > sc.top + 50 && b.bottom < sc.bottom && (${plainP})(p); });
      const p = ps[${i}] || ps[0]; if (!p) return null;
      const r = document.createRange(); r.selectNodeContents(p); const g = getSelection(); g.removeAllRanges(); g.addRange(r);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); return p.innerText.replace(/\\s+/g, ' ').trim(); })()`);
    const st = () => page.eval(`(() => { const sc = document.querySelector('#threadScroll'), ta = document.querySelector('#composer textarea'); return { top: Math.round(sc.scrollTop), share: sc.clientHeight / document.querySelector('.learn').clientHeight,
      val: ta?.value ?? null, id: ta?.id || null, focus: document.activeElement?.id || '', collapsed: document.querySelector('#composer').classList.contains('collapsed'), chip: !!document.querySelector('.quote-chip'),
      ans: JSON.parse(localStorage['learn:draft:answer:demo'] || '""'), ask: JSON.parse(localStorage['learn:draft:ask:demo'] || '""'), sel: String(getSelection()), acts: [...document.querySelectorAll('.selacts .btn')].map(b => b.textContent) }; })()`);
    const s0 = await st();
    const what = await page.eval(`document.querySelector('#composer .box-q') ? 'answer' : 'reply'`);
    const a = await select(0);
    assert(a, 'no plain paragraph on screen to select');
    await page.waitFor(`!!document.querySelector('.selacts .seljot')`, { timeout: 2000 });
    let s = await st();
    assert(s.acts.join('|') === `Ask about this|Quote in my ${what}`, 'two actions on a selection, the second named for the box as it stands: ' + JSON.stringify(s.acts));
    const fit = await page.eval(`(() => { const b = document.querySelector('.selacts').getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && b.height < 40; })()`);
    assert(fit, 'the two actions fit on one row inside the window');
    await page.shot('jot-actions');
    await page.click('.seljot', 300);
    s = await st();
    assert(s.val === `“${a}”\n` && s.ans === s.val && s.id === 'answerBox' && s.focus === 'answerBox' && !s.chip && !s.sel && !s.acts.length, 'the words are in the answer draft as a quoted line, the caret under it: ' + JSON.stringify(s));
    assert(s.top === s0.top, `the conversation moved: ${s0.top} → ${s.top}`);
    assert(await page.eval(`(() => { const t = document.querySelector('#answerBox'); return t.selectionStart === t.value.length; })()`), 'caret not at the end');
    assert(!/^>/m.test(s.val) && await page.eval(`document.querySelector('#composer .tt-chip').hidden`), 'the quote reads as a note to the tutor');
    // the remark, typed; then a second quote from further on: its own paragraph
    await page.type('why is that?');
    const b = await select(1);
    await page.waitFor(`!!document.querySelector('.selacts .seljot')`, { timeout: 2000 });
    await page.click('.seljot', 300);
    s = await st();
    assert(s.val === `“${a}”\nwhy is that?\n\n“${b}”\n` && s.ans === s.val && s.top === s0.top && s.focus === 'answerBox', 'a second quote collects under the first: ' + JSON.stringify(s));
    await page.shot('jot-collected');
    // one undo takes the last quote back (it went in as typed input)
    await page.eval(`document.execCommand('undo')`); await sleep(150);
    s = await st();
    assert(s.val === `“${a}”\nwhy is that?` && s.ans === s.val, 'undo takes the quote back: ' + JSON.stringify(s.val));
    // the input hidden for reading stays hidden: the quote waits in the draft, and the corner says so
    await page.key('Escape');
    await page.waitFor(`document.querySelector('.composer.collapsed')`, { timeout: 2000 });
    const top1 = (await st()).top;
    const c = await select(1);
    await page.waitFor(`!!document.querySelector('.selacts .seljot')`, { timeout: 2000 });
    await page.click('.seljot', 300);
    s = await st();
    assert(s.collapsed && s.val === null && s.ans === `“${a}”\nwhy is that?\n\n“${c}”\n` && s.top === top1, 'hidden input: quoted into the draft, still hidden, nothing moved: ' + JSON.stringify(s));
    assert(await page.eval(`!!document.querySelector('.corner-answer .corner-draft')`), 'the corner button does not say a draft is kept');
    await page.shot('jot-hidden');
    assert(journal().length === n0, 'quoting sent something');
    // in Ask mode it goes to the question being written (and is not the "Ask about this" quote)
    await page.key('q');
    await page.waitFor(`document.activeElement?.id === 'askBox'`, { timeout: 2000 });
    await page.type('first: ');
    const d = await select(0);
    await page.waitFor(`document.querySelector('.selacts .seljot')?.textContent === 'Quote in my question'`, { timeout: 2000 });
    await page.click('.seljot', 300);
    s = await st();
    assert(s.id === 'askBox' && s.val === `first: \n\n“${d}”\n` && s.ask === s.val && !s.chip && s.ans === `“${a}”\nwhy is that?\n\n“${c}”\n`, 'Ask mode: into the question, the answer draft untouched: ' + JSON.stringify(s));
    // a reload keeps both
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    s = await st();
    assert(s.ask === `first: \n\n“${d}”\n` && s.ans === `“${a}”\nwhy is that?\n\n“${c}”\n`, 'drafts after a reload: ' + JSON.stringify(s));
    // a long selection is cut, with an ellipsis
    const cut = await page.eval(`import('/js/learn.js').then(m => m.jotLine('word '.repeat(80) + '\\n  end'))`);
    assert(cut.length === 203 && cut.startsWith('“word word') && cut.endsWith('…”\n') && !/\n./.test(cut), 'long quote: ' + JSON.stringify(cut));
    // many notes: the box stops growing where the conversation would lose its share of the height, and scrolls
    await page.key('a');
    await page.waitFor(`document.activeElement?.id === 'answerBox'`, { timeout: 2000 });
    await page.type('\n' + Array.from({ length: 16 }, (_, i) => 'note ' + i).join('\n'));
    await sleep(300);
    s = await st();
    const ta = await page.eval(`(() => { const t = document.querySelector('#answerBox'); return { h: t.offsetHeight, sh: t.scrollHeight }; })()`);
    assert(s.share >= 0.29 && ta.sh > ta.h + 40 && ta.h >= 64, `a long draft took the conversation's room: share ${s.share.toFixed(2)}, box ${JSON.stringify(ta)}`);
    await page.shot('jot-long-draft');
    await page.eval(`for (const m of ['answer', 'ask']) localStorage['learn:draft:' + m + ':demo'] = '""'; localStorage['learn:composerMode'] = '"answer"'`);
    await page.nav(`${BASE}/#/demo/learn`, 900);
  });
  await test('"Tell the tutor now" in the feedback box: journaled as meta, delivered as META, added to feedback.md; the --meta reply is dimmed; kept out of msgs, grep, resume', async () => {
    const pendBefore = learn('pending', 'demo').split('\n')[0];
    assert(await page.eval(`!document.querySelector('#metaBtn')`), 'the input box should no longer have its own "About the app" button');
    await page.nav(`${BASE}/#/demo/tell/app`, 900);
    await page.waitFor(`document.activeElement?.id === 'feedbackBox'`, { timeout: 2000 });
    await page.click('#feedbackLive');
    await page.waitFor(`/Send to the tutor/.test(document.querySelector('#feedbackSave').textContent)`, { timeout: 2000 });
    await page.click('#feedbackBox');
    await page.type('The hover cards could open faster (meta test)');
    await page.key('Enter', { meta: true });
    await page.waitFor(`location.hash === '#/demo/learn'`, { timeout: 3000 });   // the reply comes in the conversation: taken there
    assert(await page.eval(`localStorage['learn:draft:feedback'] === '""'`), 'feedback draft not cleared');
    await page.eval(`localStorage['learn:feedbackLive'] = 'false'`);
    const sent = await until(() => journal().find(e => e.kind === 'meta' && /meta test/.test(e.text)), 'meta entry');
    assert(sent.role === 'user' && sent.meta === true, JSON.stringify(sent));
    const fb = fs.readFileSync(path.join(HOME, 'feedback.md'), 'utf8');
    assert(new RegExp(`^- \\[ \\] \\d{4}-\\d{2}-\\d{2} \\(learner, demo · about the app · msg ${sent.id.replace('.', '\\.')}\\): The hover cards could open faster \\(meta test\\)$`, 'm').test(fb), fb.slice(-300));
    // the fake tutor answers with post --meta only what `wait` labelled META
    const reply = await until(() => journal().find(e => e.role === 'tutor' && e.kind === 'message' && /^Echo \(meta\): The hover cards/.test(e.text)), 'meta reply');
    assert(reply.meta === true && !reply.question && reply.replyTo === sent.id && reply.text === 'Echo (meta): The hover cards could open faster (meta test)', JSON.stringify(reply));
    // (the fake tutor writes its log line after the post: under load the journal entry is seen first)
    const seen = await until(() => fakeLog().find(l => l.event === 'replied' && l.id === sent.id), 'the fake tutor logged its meta reply');
    assert(seen?.meta && /about the app, not the lesson: reply with `post --meta`/.test(seen.head), 'wait did not label it META: ' + JSON.stringify(seen));
    await page.waitFor(`document.querySelector('[id="m-${reply.id}"].msg-meta:not(.folded) .msg-body') && document.querySelector('[id="m-${sent.id}"].msg-meta .meta-tag')`);
    await page.shot('about-the-app');
    assert(learn('pending', 'demo').split('\n')[0] === pendBefore, 'the meta reply changed the pending question');
    assert(!/Echo \(meta\)/.test(learn('msgs', 'demo')) && /\(app talk\) Echo \(meta\)/.test(learn('msgs', 'demo', '--all')), 'msgs');
    assert(!learn('grep', 'open faster', '--topic', 'demo').trim() && learn('grep', 'open faster', '--topic', 'demo', '--all').trim(), 'grep');
    const r = learn('resume', 'demo');
    assert(!/meta test|Echo \(meta\)/.test(r) && /\(\+ 2 app-talk entries since /.test(r), r.slice(r.indexOf('## Last')));
    const bad = (() => { try { execFileSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--meta', '--skill', '4.1'], { env: ENV, stdio: 'pipe', input: 'x', encoding: 'utf8' }); return ''; } catch (e) { return String(e.stderr); } })();
    assert(/--meta is a reply about the app/.test(bad), 'post --meta --skill accepted: ' + bad);
  });
  await test('lines begun with ">" are instructions to the tutor: tinted while typed, stored apart from the answer, printed under their own heading by wait, shown as a slip; kept out of grep', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.waitFor(`document.querySelector('#answerBox')`, { timeout: 3000 });
    assert(/starts with > is a note to the tutor/.test(await page.eval(`[...document.querySelectorAll('#composer .ta-back .ta-hint-more')].map(x => x.textContent).join() + document.querySelector('#answerBox').getAttribute('aria-placeholder')`)), 'the empty box does not say what a > line is');
    await page.click('#answerBox');
    await page.type('softmax turns the scores into probabilities\nand they sum to one\n> shorter explanations please, and skip the recap');
    const tint = await page.waitFor(`(() => {
      const ta = document.querySelector('#answerBox'), tt = [...document.querySelectorAll('#composer .ta-back .tt')], chip = document.querySelector('#composer .tt-chip');
      if (tt.length !== 1 || chip.hidden) return null;
      const r = tt[0].getBoundingClientRect(), b = ta.getBoundingClientRect(), lh = parseFloat(getComputedStyle(ta).lineHeight);
      return { text: tt[0].textContent, top: r.top - b.top, h: r.height, lh, w: r.width, bw: b.width, chip: chip.innerText.trim(), bg: getComputedStyle(tt[0]).backgroundColor, taBg: getComputedStyle(ta).backgroundColor,
        innerW: document.querySelector('#composer .ta-back-in').offsetWidth, cw: ta.clientWidth };
    })()`, { timeout: 3000 });
    assert(tint.text === '> shorter explanations please, and skip the recap', 'tinted line: ' + tint.text);
    assert(Math.abs(tint.top - (9 + 2 * tint.lh)) < 1.5 && Math.abs(tint.h - tint.lh) < 1.5, 'the tint is not behind the third line: ' + JSON.stringify(tint));
    assert(tint.w >= tint.bw - 20 && tint.innerW === tint.cw, 'the tint does not span the box: ' + JSON.stringify(tint));
    assert(tint.chip === '1 line to the tutor' && tint.taBg === 'rgba(0, 0, 0, 0)' && tint.bg !== 'rgba(0, 0, 0, 0)', JSON.stringify(tint));
    await page.shot('to-tutor-typing-dark');
    await page.dark(false); await sleep(250);
    await page.shot('to-tutor-typing-light');
    await page.dark(true);
    // a long draft scrolls: the tint moves with its line
    await page.type('\n' + Array.from({ length: 22 }, (_, i) => 'line ' + i).join('\n'));
    await page.eval(`document.querySelector('#answerBox').scrollTop = 40`);
    await page.waitFor(`document.querySelector('#answerBox').scrollTop === 40 && /translateY\\(-40px\\)/.test(document.querySelector('#composer .ta-back-in').style.transform)`, { timeout: 2000 });
    // a "> " line of words that begin with a bracket or a message id is tinted like any (#165, #169),
    // and a "greater than" is not: the box shows what splitToTutor will store
    await page.eval(`(() => { const b = document.querySelector('#answerBox'); b.value = 'it would swell\\n\\n> (not in the list, other keywords?)\\n> 2031-01-02.17 tutor message that leaked\\n> 3\\nso'; b.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const tt2 = await page.waitFor(`(() => { const t = [...document.querySelectorAll('#composer .ta-back .tt')].map(x => x.textContent); return t.length === 2 && t; })()`, { timeout: 2000 });
    assert(tt2[0] === '> (not in the list, other keywords?)' && /^> 2031/.test(tt2[1]), JSON.stringify(tt2));
    // without the line there is no tint and no chip
    await page.eval(`(() => { const b = document.querySelector('#answerBox'); b.value ='softmax turns the scores into probabilities\\nand they sum to one\\n> shorter explanations please, and skip the recap'; b.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await page.click('#answerBox');
    await page.key('Enter', { meta: true });
    const sent = await until(() => journal().find(e => e.role === 'user' && e.toTutor && /sum to one/.test(e.text)), 'the entry');
    assert(sent.kind === 'answer' && sent.text === 'softmax turns the scores into probabilities\nand they sum to one' && sent.toTutor === 'shorter explanations please, and skip the recap' && sent.replyTo, JSON.stringify(sent));
    // the tutor: the answer as the answer (graded), the instruction under its own heading
    const reply = await until(() => journal().find(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === sent.id), 'reply');
    assert(reply.text.startsWith('Echo (answer): softmax turns the scores into probabilities\nand they sum to one\n\n:::question'), 'the tutor read: ' + reply.text);
    assert(journal().some(e => e.kind === 'grade' && e.target === sent.id), 'the answer was not graded');
    const waited = await until(() => fakeLog().find(l => l.event === 'waited' && l.out.includes(`id=${sent.id}`)), 'what wait printed');
    assert(new RegExp(`── ANSWER  id=${sent.id.replace('.', '\\.')}  topic=demo  replying-to=\\S+ ──\nsoftmax turns the scores into probabilities\nand they sum to one\n── INSTRUCTION TO YOU in the same message \\(not part of the answer\\) ──\nshorter explanations please, and skip the recap\n\\(The learner began these lines with ">": .*don't grade them.*profile\\.md.*\\)\n`).test(waited.out), waited.out);
    // shown: the answer, and under it the slip; the same after a reload
    const shown = `(() => { const m = document.querySelector('[id="m-${sent.id}"]'); return m && m.querySelector('.to-tutor') && { body: m.querySelector('.msg-body').innerText.trim(), slip: m.querySelector('.to-tutor .tt-text').textContent, label: m.querySelector('.to-tutor .tt-label').innerText.trim(), cls: m.className, mono: /mono/i.test(getComputedStyle(m.querySelector('.tt-text')).fontFamily) }; })()`;
    for (const again of [false, true]) {
      if (again) await page.nav(`${BASE}/#/demo/learn`, 900);
      const m = await page.waitFor(shown, { timeout: 5000 });
      assert(!/shorter/.test(m.body) && /sum to one/.test(m.body) && m.slip === sent.toTutor && m.label === 'To the tutor' && /kind-answer/.test(m.cls) && !/msg-meta/.test(m.cls) && m.mono, (again ? 'after a reload: ' : '') + JSON.stringify(m));
    }
    assert(await page.eval(`document.querySelector('#answerBox').value === '' && document.querySelector('#composer .tt-chip').hidden && !document.querySelector('#composer .ta-back .tt')`), 'the tint stayed after sending');
    await page.eval(`document.querySelector('[id="m-${sent.id}"]').scrollIntoView({ block: 'center' })`); await sleep(200);
    await page.shot('to-tutor-message-dark');
    await page.dark(false); await sleep(250);
    await page.shot('to-tutor-message-light');
    await page.dark(true);
    // the record: the answer without the line; a later tutor still finds the instruction, marked
    assert(!learn('grep', 'shorter explanations', '--topic', 'demo').trim() && /sum to one/.test(learn('grep', 'sum to one', '--topic', 'demo')), 'grep');
    const mark = '[instruction to the tutor, not part of the answer] shorter explanations please, and skip the recap';
    const r = learn('resume', 'demo'), last = r.slice(r.indexOf('## Last'));
    assert(last.includes(`${sent.id} [answer]\n  softmax turns the scores into probabilities\n  and they sum to one\n  ${mark}`), last);
    assert(learn('recent', '6', '--topic', 'demo').includes(`  and they sum to one\n  ${mark}`), 'recent');
    assert(/sum to one\n\n\(instruction to the tutor in this message, not part of the answer:\n  shorter explanations/.test(learn('show', `demo/${sent.id}`)), 'show');
  });
  await test('a message that is only ">" lines answers nothing: saved as an instruction (no answer, no grade, the question stays open), delivered as INSTRUCTION, shown as a note; a narrow window', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    const pendBefore = learn('pending', 'demo').split('\n')[0];
    const grades = journal().filter(e => e.kind === 'grade').length;
    await page.size(1100, 800); await sleep(300);
    await page.click('#answerBox');
    await page.type('> one example fewer next time\n> and plain words');
    await page.waitFor(`document.querySelectorAll('#composer .ta-back .tt').length === 2`, { timeout: 3000 });
    // a narrow box: the header keeps its buttons whole (the chip gives way: the tint says it already)
    const fits = await page.eval(`(() => { const b = document.querySelector('#composer .box-h').getBoundingClientRect(), h = document.querySelector('#hideComposer').getBoundingClientRect(), q = document.querySelector('#composer .hideq'); return h.right <= b.right + 1 && q.scrollWidth <= q.clientWidth + 1; })()`);
    assert(fits, 'the chip pushes the header out of a narrow box');
    await page.shot('to-tutor-only-narrow');
    await page.size(1400, 900); await sleep(300);
    const chip = await page.waitFor(`document.querySelectorAll('#composer .ta-back .tt').length === 2 && document.querySelector('#composer .tt-chip').innerText.trim()`, { timeout: 3000 });
    assert(chip === 'a note to the tutor only: the question stays open', chip);
    await page.click('#answerBox');
    await page.key('Enter', { meta: true });
    const sent = await until(() => journal().find(e => e.role === 'user' && /one example fewer/.test(e.toTutor || '')), 'the entry');
    assert(sent.kind === 'ask' && sent.text === '' && sent.toTutor === 'one example fewer next time\nand plain words' && !sent.replyTo, JSON.stringify(sent));
    const reply = await until(() => journal().find(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === sent.id), 'reply');
    assert(reply.text === 'Noted (instruction): one example fewer next time', reply.text);
    const waited = await until(() => fakeLog().find(l => l.event === 'waited' && l.out.includes(`id=${sent.id}`)), 'what wait printed');
    assert(new RegExp(`── INSTRUCTION  id=${sent.id.replace('.', '\\.')}  topic=demo  \\(only an instruction to you: [^\n]*the pending question stays open\\) ──\none example fewer next time\nand plain words\n\\(The learner began`).test(waited.out), waited.out);
    assert(learn('pending', 'demo').split('\n')[0] === pendBefore && journal().filter(e => e.kind === 'grade').length === grades, 'it closed the question or was graded');
    const m = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${sent.id}"]'); return m && m.querySelector('.to-tutor') && { cls: m.className, body: !!m.querySelector('.msg-body'), tag: m.querySelector('.kind-tag').innerText.trim(), slip: m.querySelector('.tt-text').textContent, label: !!m.querySelector('.tt-label') }; })()`, { timeout: 5000 });
    assert(/kind-note/.test(m.cls) && !/msg-meta|folded/.test(m.cls) && !m.body && m.tag === 'To the tutor' && m.slip === sent.toTutor && !m.label, JSON.stringify(m));
    await page.waitFor(`document.querySelector('#answerBox') && document.querySelector('#composer .box-q')`, { timeout: 3000 });   // still answering the same question
    await page.shot('to-tutor-only-message');
    // not part of the learning record, but a tutor taking over sees it
    assert(!/\[user\]/.test(learn('grep', 'example fewer', '--topic', 'demo', '--all')), 'grep');   // (the fake tutor's reply repeats the words)
    const r = learn('resume', 'demo');
    assert(r.includes(`${sent.id} [instruction]\n  [instruction to the tutor, not part of the answer] one example fewer next time / and plain words`), r.slice(r.indexOf('## Last')));
    assert(!new RegExp(`Learner messages since:[^\n]*${sent.id.replace('.', '\\.')}`).test(r), 'resume counts it as a message on the pending question');
    assert(learn('recent', '4', '--topic', 'demo').includes(`${sent.id} [instruction]\n  [instruction to the tutor`), 'recent');
    assert(/\(only an instruction to the tutor\)/.test(learn('show', `demo/${sent.id}`)), 'show');
    const sess = await page.eval(`(async () => { location.hash = '#/demo/wiki/sessions'; await new Promise(r => setTimeout(r, 900)); return document.querySelector('#center').innerText; })()`);
    assert(!/one example fewer/.test(sess), 'the session pages show it: ' + sess.slice(0, 600));
    await page.nav(`${BASE}/#/demo/learn`, 600);
  });
  await test('">" inside a code fence, ">=" and the quoted selection of an Ask are not instructions; a message without such lines is stored as before', async () => {
    const fence = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'what does this print?\n```\n> not an instruction\n```\n>= 3 tokens, right?' });
    assert(fence.text === 'what does this print?\n```\n> not an instruction\n```\n>= 3 tokens, right?' && !('toTutor' in fence), JSON.stringify(fence));
    const qid = journal().filter(e => e.role === 'tutor' && e.kind === 'message').at(-1).id;
    const quoted = await api('/api/send', { topic: 'demo', kind: 'ask', quote: qid, text: '> the selected words\n> of the tutor\n\n> answer in one line\nwhat is this?' });
    assert(quoted.text === '> the selected words\n> of the tutor\n\nwhat is this?' && quoted.toTutor === 'answer in one line' && quoted.quote === qid && quoted.kind === 'ask', JSON.stringify(quoted));
    const waited = await until(() => fakeLog().find(l => l.event === 'waited' && l.out.includes(`id=${quoted.id}`)), 'what wait printed');
    assert(waited.out.includes(`quote=${qid} ──\n> the selected words\n> of the tutor\n\nwhat is this?\n── INSTRUCTION TO YOU in the same message (not part of the answer) ──\nanswer in one line\n`), waited.out);
    // the answer's own "greater than" stays in it: ">" tight against a number, a sign or a
    // formula, or a line with no word after it
    const { splitToTutor } = await import(path.join(CODE, 'web/js/journal.js'));
    for (const t of ['>0 because squares are positive', 'x must be\n> 3\nand < 7', '$$\na\n> b\n$$', '> (x + 1)', '> $\\alpha$', '>= 3 tokens', '>(x+1) then', '    > indented four: code'])
      assert(splitToTutor(t).text === t.trim() && !splitToTutor(t).toTutor, 'taken out of the answer: ' + JSON.stringify(splitToTutor(t)));
    assert(splitToTutor('ok\n>shorter please').toTutor === 'shorter please', 'no space after ">"');
    // words after "> " are an instruction whatever they begin with: a bracket after a blank line
    // inside an answer, a message id, a number (feedback #165, #169: neither was tinted nor split)
    const said = [
      ['so it would enter the gel\n\n> (not in the list, maybe terms want other keywords)\n\nand then it swells?', '(not in the list, maybe terms want other keywords)', 'so it would enter the gel\n\nand then it swells?'],
      ['> 2031-01-02.17 tutor message 2031-01-02T10:00:00.000Z that leaked above, again\n\nno idea', '2031-01-02.17 tutor message 2031-01-02T10:00:00.000Z that leaked above, again', 'no idea'],
      ['> 5 so it grows', '5 so it grows', ''], ['> $x$ is larger', '$x$ is larger', ''],
      ['  > two spaces in', 'two spaces in', ''], ['>> doubled', 'doubled', ''], ['> > nested', 'nested', ''],
      ['- one\n> between items\n- two', 'between items', '- one\n- two'], ['- one\n  > under an item', 'under an item', '- one'],
      ['answer\n>\nmore', '', 'answer\nmore'], ['> ICF?', 'ICF?', ''],
    ];
    for (const [t, tt, text] of said) {
      const sp = splitToTutor(t);
      assert(sp.toTutor === tt && sp.text === text && sp.lines.some(Boolean), JSON.stringify(t) + ' -> ' + JSON.stringify(sp));
    }
    // the queued copy holds the text as typed (for a tutor whose wait predates the split), the answer beside it
    const inbox = path.join(HOME, 'state');
    const queuedCopy = fs.readdirSync(inbox, { recursive: true }).map(String).filter(f => f.endsWith(`-${quoted.id}.json`)).map(f => JSON.parse(fs.readFileSync(path.join(inbox, f), 'utf8')))[0];
    assert(!queuedCopy || (queuedCopy.text.includes('> answer in one line') && queuedCopy.answer === quoted.text), JSON.stringify(queuedCopy));
    // a button press is never split
    const action = await api('/api/send', { topic: 'demo', kind: 'action', text: '> example' });
    assert(action.text === '> example' && !('toTutor' in action), JSON.stringify(action));
    await until(() => [fence, quoted, action].every(m => journal().some(e => e.role === 'tutor' && e.kind === 'message' && e.ts > m.ts)) && fakeLog().filter(l => l.event === 'replied' && [fence.id, quoted.id, action.id].includes(l.id)).length === 3, 'the replies');
    await page.nav(`${BASE}/#/demo/learn`, 900);
    const q = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${quoted.id}"]'); return m && m.querySelector('.to-tutor') && { quote: m.querySelector('.msg-body blockquote')?.innerText.trim(), slip: m.querySelector('.tt-text').textContent }; })()`, { timeout: 5000 });
    assert(/the selected words/.test(q.quote || '') && q.slip === 'answer in one line', JSON.stringify(q));
    await page.eval(`localStorage['learn:draft:answer:demo'] = '""'`);
  });
  await test('attached files: a photo, a PDF or any other file (a CSV) dropped, pasted or picked in the box is stored in the topic\'s uploads/ (out of the data repo), named by the server, its bytes checked; the message carries files, wait gives the tutor the paths, the thread shows them; what is not an image or PDF is served only as a download; too large, cross-origin or outside the folder is refused', async () => {
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
    const host = `localhost:${PORT}`, origin = `http://${host}`;
    const raw = (method, p, headers, body) => new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, agent: false, headers: { host, ...headers } }, res => { const c = []; res.on('data', d => c.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c) })); });
      r.on('error', e => resolve({ status: 0, error: e.message, headers: {}, body: Buffer.alloc(0) })); if (body) r.write(body); r.end();
    });
    const up = (name, type, body, extra = {}, topic = 'demo') => raw('POST', `/api/upload?topic=${topic}&name=${encodeURIComponent(name)}`, { origin, 'content-type': type, ...extra }, body);
    const dir = path.join(HOME, 'topics/demo/uploads'), gi = path.join(HOME, '.gitignore');
    // a data home from before uploads existed: the line is added before the first file is stored
    fs.writeFileSync(gi, 'state/\n.access-token\n');
    const a = await up('Lab results (März) ../../etc.PNG', 'image/png', PNG);
    const got = JSON.parse(a.body);
    assert(a.status === 200 && /^\d{4}-\d{2}-\d{2}-lab-results-marz-etc\.png$/.test(got.name) && got.type === 'image/png' && got.size === PNG.length && got.orig === 'Lab results (März) ../../etc.PNG', 'upload: ' + a.status + ' ' + a.body);
    assert(fs.readFileSync(path.join(dir, got.name)).equals(PNG), 'not stored in uploads/');
    assert(/^topics\/\*\/uploads\/$/m.test(fs.readFileSync(gi, 'utf8')) && fs.readFileSync(gi, 'utf8').startsWith('state/\n.access-token\n'), 'not ignored: ' + fs.readFileSync(gi, 'utf8'));
    const again = JSON.parse((await up('Lab results (März) ../../etc.PNG', 'image/png', PNG)).body);
    assert(again.name === got.name.replace('.png', '-2.png'), 'the same name again overwrote it: ' + again.name);
    // any file is taken; what the bytes are decides how it is served, not the declared type or the name
    const csvBytes = Buffer.from('Book Id,Title,Author,My Rating\n1,"Gödel, Escher, Bach",Hofstadter,5\n');
    const csv = JSON.parse((await up('goodreads_library_export.csv', 'application/octet-stream', csvBytes)).body);
    assert(/^\d{4}-\d{2}-\d{2}-goodreads-library-export\.csv$/.test(csv.name) && csv.type === 'application/octet-stream' && csv.size === csvBytes.length && fs.readFileSync(path.join(dir, csv.name)).equals(csvBytes), 'a CSV: ' + JSON.stringify(csv));
    const evil = JSON.parse((await up('evil.png', 'image/png', Buffer.from('<html><script>alert(1)</script></html>'))).body);
    const page1 = JSON.parse((await up('page.html', 'application/octet-stream', Buffer.from('<html><script>alert(1)</script></html>'))).body);
    assert(/-evil\.bin$/.test(evil.name) && evil.type === 'application/octet-stream' && /-page\.html$/.test(page1.name), 'HTML declared as an image, an HTML file: ' + JSON.stringify([evil, page1]));
    for (const n of [csv.name, evil.name, page1.name]) {
      const r = await raw('GET', `/uploads/demo/${n}`, {});
      assert(r.status === 200 && r.headers['content-type'] === 'application/octet-stream' && /^attachment; filename="/.test(r.headers['content-disposition']) && r.headers['x-content-type-options'] === 'nosniff' && /sandbox/.test(r.headers['content-security-policy'] || ''), 'served as a page: ' + n + ' ' + JSON.stringify(r.headers));
    }
    // refused before anything is stored
    const n0 = fs.readdirSync(dir).length;
    assert((await up('x.svg', 'image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).status === 403, 'SVG');
    assert((await up('x.txt', 'text/plain', Buffer.from('hello'))).status === 403, 'text/plain');
    assert((await up('x.png', 'image/png', PNG, { origin: 'https://evil.example' })).status === 403, 'cross-origin upload');
    assert((await up('x.png', 'image/png', PNG, {}, '..%2f..%2fetc')).status === 404 && (await up('x.png', 'image/png', PNG, {}, 'nope')).status === 404, 'an unknown topic');
    const big = await up('big.png', 'image/png', Buffer.concat([PNG, Buffer.alloc(21 * 1024 * 1024)]));
    assert(big.status === 413 || big.status === 0, 'too large: ' + big.status);
    const fbImg = await raw('POST', '/api/feedback', { origin, 'content-type': 'image/png' }, PNG);
    assert(fbImg.status === 403, 'an image body anywhere else: ' + fbImg.status + ' ' + fbImg.body + (fbImg.error || '') + ' big: ' + big.status + (big.error || ''));
    assert(fs.readdirSync(dir).length === n0, 'a refused upload left a file: ' + fs.readdirSync(dir));
    // served back to the app: only names of the stored shape, as what they are
    const g = await raw('GET', `/uploads/demo/${got.name}`, {});
    assert(g.status === 200 && g.headers['content-type'] === 'image/png' && g.headers['x-content-type-options'] === 'nosniff' && g.body.equals(PNG), 'served: ' + g.status + ' ' + JSON.stringify(g.headers));
    for (const bad of ['/uploads/demo/..%2ftopic.json', '/uploads/demo/%2e%2e%2f%2e%2e%2fconfig.json', '/uploads/demo/topic.json', `/uploads/cells/${got.name}`, '/uploads/demo/2026-01-01-x.html'])
      assert((await raw('GET', bad, {})).status === 404, 'served: ' + bad);
    assert((await raw('GET', `/uploads/demo/${got.name}`, { host: 'rebound.example:' + PORT })).status === 403, 'served to a foreign Host');
    // a message names only files stored for its topic
    for (const files of [[{ name: 'nope.png' }], [{ name: '../topic.json' }], ['2026-01-01-x.png'], [{ name: got.name }]]) {
      const r = await fetch(BASE + '/api/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: 'cells', kind: 'answer', text: 'x', files }) });
      assert(r.status === 400, 'a message named a file that is not in its topic: ' + JSON.stringify(files));
    }
    // in the box: a drop and a paste, chips above the text; sent with the answer
    await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.waitFor(`document.querySelector('#answerBox') && document.querySelector('#composer .attach-btn')`, { timeout: 3000 });
    await page.eval(`(() => {
      const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
      const dt = new DataTransfer(); dt.items.add(new File([b64('${PNG.toString('base64')}')], 'IMG_0042.png', { type: 'image/png' }));
      document.querySelector('#composer .box').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      const pd = new DataTransfer(); pd.items.add(new File([b64('${PDF.toString('base64')}')], 'blood panel.pdf', { type: 'application/pdf' }));
      document.querySelector('#answerBox').dispatchEvent(new ClipboardEvent('paste', { clipboardData: pd, bubbles: true, cancelable: true }));
      const tx = new DataTransfer(); tx.items.add(new File(['Book Id,Title\\n1,Dune\\n'], 'reading list.csv', { type: 'text/csv' }));
      document.querySelector('#composer .box').dispatchEvent(new DragEvent('drop', { dataTransfer: tx, bubbles: true, cancelable: true }));
      const no = new DataTransfer(); no.items.add(new File([new Uint8Array(21 * 1024 * 1024)], 'huge.zip', { type: 'application/zip' }));
      document.querySelector('#composer .box').dispatchEvent(new DragEvent('drop', { dataTransfer: no, bubbles: true, cancelable: true }));
    })()`);
    const chips = await page.waitFor(`(() => { const c = [...document.querySelectorAll('#composer .att-chip')]; return c.length === 4 && !document.querySelector('#composer .att-up') && c.map(x => x.className + ':' + x.textContent); })()`, { timeout: 5000 });
    assert(chips.some(c => /IMG_0042\.png/.test(c)) && chips.some(c => /PDF.*blood panel\.pdf/.test(c)) && chips.some(c => /^att-chip:CSVreading list\.csv/.test(c)) && chips.some(c => /att-err.*huge\.zip: not attached.*limit is 20 MB/.test(c)), 'chips: ' + JSON.stringify(chips));
    await page.click('#composer .att-err .att-x');
    // they survive a reload of the page
    await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.waitFor(`document.querySelectorAll('#composer .att-chip').length === 3 && document.querySelector('#composer .att-thumb')?.naturalWidth === 1`, { timeout: 4000 });
    await page.shot('attach-box');
    await page.click('#answerBox');
    await page.type('my working is on the photo\n> the PDF is from last week');
    await page.key('Enter', { meta: true });
    const sent = await until(() => journal().find(e => e.role === 'user' && e.files && /working is on the photo/.test(e.text)), 'the entry');
    const img = sent.files.find(f => f.type === 'image/png'), pdf = sent.files.find(f => f.type === 'application/pdf'), data = sent.files.find(f => f.type === 'application/octet-stream');
    assert(sent.kind === 'answer' && sent.files.length === 3 && /-reading-list\.csv$/.test(data?.name) && data.orig === 'reading list.csv' && img?.orig === 'IMG_0042.png' && pdf?.size === PDF.length && pdf.orig === 'blood panel.pdf' && sent.toTutor === 'the PDF is from last week', JSON.stringify(sent));
    const waited = await until(() => fakeLog().find(l => l.event === 'waited' && l.out.includes(`id=${sent.id}`)), 'what wait printed');
    for (const f of sent.files) assert(waited.out.includes(`  ${path.join(HOME, 'topics/demo/uploads', f.name)}  (`), 'wait does not give the path of ' + f.name + ':\n' + waited.out);
    assert(/── 3 FILES THE LEARNER ATTACHED \(part of this message: read each with your file tool/.test(waited.out) && waited.out.includes(`${data.name}  (CSV file, 1 KB, sent as "reading list.csv")`), waited.out);
    const shown = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${sent.id}"]'); const img = m?.querySelector('.msg-files img'); return img && img.naturalWidth === 1 && { img: img.getAttribute('src'), chips: [...m.querySelectorAll('.msg-files a.att-file')].map(a => [a.getAttribute('href'), a.getAttribute('download'), a.textContent]), tray: document.querySelectorAll('#composer .att-chip').length }; })()`, { timeout: 5000 });
    assert(shown.img === `/uploads/demo/${img.name}` && shown.chips.some(c => c[0] === `/uploads/demo/${pdf.name}` && c[1] == null) && shown.chips.some(c => c[0] === `/uploads/demo/${data.name}` && c[1] === 'reading list.csv' && /^CSVreading list\.csv1 KB$/.test(c[2])) && shown.tray === 0, JSON.stringify(shown));
    await page.eval(`document.querySelector('[id="m-${sent.id}"]').scrollIntoView({ block: 'center' })`); await sleep(200);
    await page.shot('attach-message');
    // dropped on the conversation rather than the box: it goes to the box (the browser would otherwise open it in place of the app)
    await page.eval(`(() => { const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob('${PNG.toString('base64')}'), c => c.charCodeAt(0))], 'missed.png', { type: 'image/png' }));
      const ev = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }); document.querySelector('#threadScroll').dispatchEvent(ev); window.__dropTaken = ev.defaultPrevented; })()`);
    await page.waitFor(`window.__dropTaken && document.querySelectorAll('#composer .att-chip:not(.att-up)').length === 1`, { timeout: 4000 });
    await page.click('#composer .att-x');
    await page.waitFor(`!document.querySelector('#composer .att-chip')`, { timeout: 2000 });
    // a photo alone is an answer too; the CLI readers list the files
    const alone = await api('/api/send', { topic: 'demo', kind: 'answer', text: '', files: [{ name: again.name }] });
    assert(alone.kind === 'answer' && alone.text === '' && alone.files[0].name === again.name, JSON.stringify(alone));
    assert(learn('show', `demo/${alone.id}`).includes(path.join(HOME, 'topics/demo/uploads', again.name)), 'show');
    assert(learn('recent', '8', '--topic', 'demo').includes(`[attached file, read it with your file tool] ${path.join(HOME, 'topics/demo/uploads', img.name)}`), 'recent');
    await until(() => journal().some(e => e.role === 'tutor' && e.kind === 'message' && e.ts > alone.ts), 'the reply to the photo');
  });
  await test('attached files not sent are not kept: taken out of the box they leave the computer (a file a message names stays), a sweep removes week-old ones no message names, a box whose file went says so; thread B\'s files come into one conversation with its text (#157, #158)', async () => {
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const up = async (name, topic = 'cells') => { const r = await fetch(`${BASE}/api/upload?topic=${topic}&name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: PNG }); assert(r.ok, 'upload ' + r.status); return r.json(); };
    const dir = path.join(HOME, 'topics/cells/uploads'), there = n => fs.existsSync(path.join(dir, n));
    const remove = (body, headers = {}) => fetch(BASE + '/api/upload/remove', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    // the route: only a stored name of a listed topic, not one a message names, not from another origin
    const x = await up('taken out.png');
    assert((await remove({ topic: 'cells', name: x.name }, { origin: 'https://evil.example' })).status === 403 && there(x.name), 'removed from another origin');
    for (const bad of [{ topic: 'cells', name: '../topic.json' }, { topic: 'cells', name: 'topic.json' }, { topic: 'nope', name: x.name }, { topic: '../cells', name: x.name }])
      { const r = await remove(bad); assert(r.status >= 400 || !(await r.json()).removed, 'removed ' + JSON.stringify(bad)); }
    assert((await (await remove({ topic: 'cells', name: x.name })).json()).removed === true && !there(x.name), 'not removed');
    const sent = await up('sent.png');
    await api('/api/send', { topic: 'cells', kind: 'ask', text: 'with a file', files: [{ name: sent.name }] });
    assert((await remove({ topic: 'cells', name: sent.name })).status === 400 && there(sent.name), 'a file a message names was removed');
    // the sweep at server start: a week-old file no message names goes; a fresh one, and a sent one, stay
    const old = await up('left behind.png'), fresh = await up('fresh.png');
    const week = new Date(Date.now() - 8 * 864e5);
    for (const n of [old.name, sent.name]) fs.utimesSync(path.join(dir, n), week, week);
    const swept = execFileSync(process.execPath, ['-e', `console.log(JSON.stringify(require(${JSON.stringify(path.join(CODE, 'app/uploads.js'))}).sweep()))`], { env: ENV, encoding: 'utf8' });
    assert(JSON.parse(swept).join() === `cells/${old.name}` && !there(old.name) && there(fresh.name) && there(sent.name), 'swept: ' + swept);
    // in the box: the x takes it off the computer; a file that went meanwhile says so instead of failing the send
    learn('track', 'cells', 'open', 'Main', 'Side');
    try {
      const inB = await up('in thread b.png');
      await page.nav(`${BASE}/#/cells/learn`, 300);
      await page.eval(`localStorage['learn:threadsView'] = '"tabs"'; localStorage['learn:att:draft:answer:cells'] = ${JSON.stringify(JSON.stringify([{ name: fresh.name, type: 'image/png', size: PNG.length, orig: 'fresh.png' }, { name: old.name, type: 'image/png', size: PNG.length, orig: 'left behind.png' }]))};
        localStorage['learn:att:draft:answer:cells:b'] = ${JSON.stringify(JSON.stringify([{ name: inB.name, type: 'image/png', size: PNG.length, orig: 'in thread b.png' }]))}; localStorage['learn:draft:answer:cells:b'] = '""'`);
      await page.nav(`${BASE}/#/cells/learn`, 900);
      const gone = await page.waitFor(`(() => { const c = [...document.querySelectorAll('#composer .att-chip')]; return c.some(x => x.classList.contains('att-err')) && c.map(x => x.className + ':' + x.textContent); })()`, { timeout: 5000 });
      assert(gone.some(c => /att-err.*left behind\.png: not attached \(no longer on this computer/.test(c)) && gone.some(c => /^att-chip:fresh\.png/.test(c)) && gone.length === 2, 'the box: ' + JSON.stringify(gone));
      assert(!JSON.parse(await page.eval(`localStorage['learn:att:draft:answer:cells']`)).some(f => f.name === '${old.name}'), 'the missing file is still in the box');
      // thread B's box held a file alone (no text): one conversation takes it into its box
      await page.eval(`localStorage.removeItem('learn:threadsView')`);
      await page.nav(`${BASE}/#/cells/learn`, 900);
      const one = await page.waitFor(`(() => { const c = [...document.querySelectorAll('#composer .att-chip:not(.att-err)')].map(x => x.textContent); return c.length === 2 && c; })()`, { timeout: 5000 });
      assert(one.some(t => /in thread b\.png/.test(t)) && one.some(t => /fresh\.png/.test(t)), 'one conversation: ' + JSON.stringify(one));
      assert(await page.eval(`JSON.parse(localStorage['learn:att:draft:answer:cells:b']).length === 0`), 'still in B');
      await page.click(`#composer .att-chip:not(.att-err) .att-x`);
      await until(() => !there(fresh.name), 'the file taken out of the box, on disk');
    } finally {
      learn('track', 'cells', 'close');
      await page.eval(`localStorage['learn:threadsView'] = '"tabs"'; localStorage.removeItem('learn:att:draft:answer:cells'); localStorage.removeItem('learn:att:draft:answer:cells:b')`);
    }
  });
  await test('the answer box is not rebuilt when something arrives: the same box keeps its focus, caret and undo history (#135)', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.waitFor(`document.querySelector('#answerBox')`, { timeout: 3000 });
    await page.click('#answerBox');
    await page.eval(`(() => { const b = document.querySelector('#answerBox'); b.value = ''; b.dispatchEvent(new Event('input', { bubbles: true })); window.__box = b; })()`);
    await page.type('first words');
    await page.eval(`(() => { const b = document.querySelector('#answerBox'); b.setSelectionRange(b.value.length, b.value.length); })()`);
    await page.type(' and more');
    await page.eval(`document.querySelector('#answerBox').setSelectionRange(5, 5)`);
    const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force'], { env: ENV, input: 'A remark from the tutor while you type.', encoding: 'utf8' });
    assert(r.status === 0, r.stderr);
    await page.waitFor(`[...document.querySelectorAll('.thread .msg')].some(m => m.innerText.includes('A remark from the tutor while you type'))`, { timeout: 5000 });
    await sleep(300);
    const st = await page.eval(`(() => { const b = document.querySelector('#answerBox'); return { same: b === window.__box, focus: document.activeElement === b, caret: b.selectionStart, value: b.value, q: !!document.querySelector('#composer .box-q') }; })()`);
    assert(st.same && st.focus && st.caret === 5 && st.value === 'first words and more' && st.q, 'the box was replaced: ' + JSON.stringify(st));
    // the undo history is the box's own, so it survived: undo takes back what was typed
    await page.eval(`document.execCommand('undo')`);
    const v = await page.eval(`document.querySelector('#answerBox').value`);
    assert(v !== 'first words and more', 'undo did nothing after the arrival: ' + JSON.stringify(v));
    await page.eval(`(() => { const b = document.querySelector('#answerBox'); b.value = ''; b.dispatchEvent(new Event('input', { bubbles: true })); b.blur(); })()`);
  });
  await test('one box (the default): just write; a "?" line is a question of yours (tinted, listed for the tutor to quote), the rest answers the question above, only questions leave it open; the hint is faint; q begins a "?" line; Settings brings back two boxes', async () => {
    await page.eval(`localStorage.removeItem('learn:oneBox'); localStorage['learn:draft:answer:demo'] = '""'`);
    try {
      await page.nav(`${BASE}/#/demo/learn`, 900);
      await page.waitFor(`document.querySelector('#answerBox') && !document.querySelector('#composer .mode-seg') && document.querySelector('#composer .box-what')`, { timeout: 8000 });
      // the empty box says what the markup is, on its backdrop: the lines about it fainter and smaller than the first
      const hint = await page.eval(`(() => { const hs = [...document.querySelectorAll('#composer .ta-back .ta-hint')], ta = document.querySelector('#answerBox');
        return { lines: hs.map(x => x.textContent), c: hs.map(x => getComputedStyle(x).color), fs: hs.map(x => parseFloat(getComputedStyle(x).fontSize)), ph: ta.placeholder, aria: ta.getAttribute('aria-placeholder'), top: hs[0].getBoundingClientRect().top - ta.getBoundingClientRect().top }; })()`);
      assert(hint.lines.length === 3 && /^Your answer to the question above/.test(hint.lines[0]) && /^\? a line that starts with \? is a question of yours/.test(hint.lines[1]) && /^> a line that starts with > is a note to the tutor/.test(hint.lines[2])
        && !hint.ph && /starts with \?/.test(hint.aria) && hint.c[1] !== hint.c[0] && hint.fs[1] < hint.fs[0] && Math.abs(hint.top - 9) < 2, 'the hint: ' + JSON.stringify(hint));
      await page.shot('one-box-empty-dark');
      await page.dark(false); await sleep(250); await page.shot('one-box-empty-light'); await page.dark(true);
      // only a question: said in the header and on the button, violet; sent as an ask, the question stays open
      const pend0 = await page.eval(`document.querySelector('.msg.pending-q')?.dataset.id`);
      await page.click('#answerBox');
      await page.type('? why does the scale go to zero');
      const asking = await page.waitFor(`(() => { const b = document.querySelector('#composer .box'); return b.classList.contains('box-ask') && { what: b.querySelector('.box-what').innerText.trim(), send: b.querySelector('.send-btn').innerText, tq: b.querySelectorAll('.ta-back .tq').length, hint: b.querySelectorAll('.ta-hint').length }; })()`, { timeout: 3000 });
      assert(asking.what === 'A question of yours' && /^Ask/.test(asking.send) && asking.tq === 1 && !asking.hint, JSON.stringify(asking));
      await page.key('Enter', { meta: true });
      const ask = await until(() => journal().find(e => e.role === 'user' && e.text === '? why does the scale go to zero'), 'the ask');
      assert(ask.kind === 'ask' && !ask.replyTo, 'only a question is an ask and answers nothing: ' + JSON.stringify(ask));
      await until(() => journal().find(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === ask.id), 'its reply');
      assert(pend0, 'a question was open');
      // an answer with a question of theirs in it (and their "Q "): an answer, graded; wait lists the question apart
      const pend = await page.waitFor(`document.querySelector('.msg.pending-q')?.dataset.id`, { timeout: 5000 });
      await page.click('#answerBox');
      await page.type('Q the scores turn into weights\nthat sum to one\n? and why exponentials');
      const both = await page.waitFor(`(() => { const b = document.querySelector('#composer .box'); return b.classList.contains('box-answer') && { what: b.querySelector('.box-what').innerText.trim(), send: b.querySelector('.send-btn').innerText, tq: b.querySelectorAll('.ta-back .tq').length, tqa: b.querySelectorAll('.ta-back .tqa').length }; })()`, { timeout: 3000 });
      assert(both.what === 'Answer + 1 question' && /^Send answer/.test(both.send) && both.tq === 1 && both.tqa === 1, JSON.stringify(both));
      await page.shot('one-box-typing');
      await page.key('Enter', { meta: true });
      const sent = await until(() => journal().find(e => e.role === 'user' && /and why exponentials/.test(e.text || '')), 'the answer');
      assert(sent.kind === 'answer' && sent.replyTo === pend && sent.text === 'Q the scores turn into weights\nthat sum to one\n? and why exponentials', JSON.stringify(sent));
      const waited = await until(() => fakeLog().find(l => l.event === 'waited' && l.out.includes(`id=${sent.id}`)), 'what wait printed');
      assert(/── QUESTIONS OF THEIR OWN in the same message \(lines they began with "\?"\) ──\n1\. and why exponentials\n\(Quote each one in your reply.*grade those, not the questions/.test(waited.out), waited.out);
      await until(() => journal().some(e => e.kind === 'grade' && e.target === sent.id), 'the grade');
      // shown: the question a paragraph of its own, marked; the header counts it
      const m = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${sent.id}"]'); return m && { own: [...m.querySelectorAll('.msg-body p.own-q')].map(p => p.textContent), tag: m.querySelector('.kind-tag').innerText.trim() }; })()`, { timeout: 5000 });
      assert(m.own.length === 1 && m.own[0] === '? and why exponentials' && m.tag === 'Answer + 1 question', JSON.stringify(m));
      // asked along the way: the "?" line is a question there too
      const { askedAlong } = await import(path.join(CODE, 'web/js/asked.js'));
      assert(askedAlong(journal(), null).some(x => x.id === sent.id && x.asked.includes('and why exponentials')) && askedAlong(journal(), null).some(x => x.id === ask.id && x.asked[0] === 'why does the scale go to zero'), 'asked along the way');
      // q, outside the box: the box opens with a "?" line begun at its end
      await page.eval(`document.activeElement.blur()`);
      await page.key('q');
      await page.waitFor(`document.activeElement?.id === 'answerBox' && document.querySelector('#answerBox').value === '? '`, { timeout: 3000 });
      await page.eval(`(() => { const b = document.querySelector('#answerBox'); b.value = ''; b.dispatchEvent(new Event('input', { bubbles: true })); b.blur(); })()`);
      // Settings: two boxes again
      await page.nav(`${BASE}/#/demo/system/settings`, 900);
      await page.waitFor(`document.querySelector('#setOneBox button.on')?.dataset.v === 'true'`, { timeout: 3000 });
      await page.eval(`document.querySelector('#setOneBox button[data-v="false"]').click()`);
      await page.waitFor(`localStorage['learn:oneBox'] === 'false'`, { timeout: 2000 });
      await page.nav(`${BASE}/#/demo/learn`, 900);
      await page.waitFor(`document.querySelector('#composer .mode-seg') && !document.querySelector('#composer .box-what')`, { timeout: 3000 });
    } finally { await page.eval(`localStorage['learn:oneBox'] = 'false'`); }
  });
  await test('two threads (experiment): the tutor opens a second thread; sending in one takes you to the other, where the reply waits; post needs --track; latency; back to one thread', async () => {
    // if this fails half-way, the second thread must not stay open: every later post in demo would be refused for want of --track
    try {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    // one thread: no bar and no row for it; the button under the input says what two threads are for and opens the second
    const closed = await page.eval(`(() => { const b = document.querySelector('#tracksBar'); return { bar: !!b && !b.hidden, tabs: document.querySelectorAll('.track-tab').length, btn: !!document.querySelector('#composer #twoThreadsBtn'),
      top: Math.round(document.querySelector('#threadScroll').getBoundingClientRect().top - document.querySelector('.learn').getBoundingClientRect().top) }; })()`);
    assert(!closed.bar && closed.tabs === 0 && closed.btn && closed.top === 0, 'one thread: no bar, the conversation starts at the top, the button is under the input: ' + JSON.stringify(closed));
    await page.click('#twoThreadsBtn');
    assert(/while you read and answer one, the tutor writes the reply in the other/.test(await page.eval(`document.querySelector('#tracksPop')?.innerText || ''`)) && await page.eval(`!!document.querySelector('#keepOneBtn')`), 'the panel says why and offers both');
    await page.shot('two-threads-closed');
    await page.click('#openThreadsBtn');
    await page.waitFor(`!document.querySelector('#tracksBar').hidden && document.querySelectorAll('.track-tab').length === 2 && !document.querySelector('#tracksPop')`, { timeout: 8000 });
    await page.waitFor(`document.querySelector('.track-tab.st-ready:not(.on)')`, { timeout: 8000 });   // B's question waits
    const j0 = journal();
    const bq = j0.filter(e => e.track === 'b' && e.question).pop();
    assert(bq && j0.some(e => e.kind === 'tracks' && e.open), 'thread b opened: ' + JSON.stringify(j0.slice(-3)));
    // a lesson post must name its thread now
    const bad = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo'], { env: ENV, input: 'x', encoding: 'utf8' });
    assert(bad.status === 1 && /two threads are open/.test(bad.stderr), 'post without --track: ' + bad.stderr);
    assert(/thread a/.test(learn('pending', 'demo')) && /Fake thread-b question/.test(learn('pending', 'demo')), learn('pending', 'demo'));
    assert(/Two threads are open/.test(learn('resume', 'demo')), 'resume');
    // answer in A (the tutor is slow); the UI moves to B, where the question waits
    await page.click('#answerBox'); await page.type('answer in A FAKE-DELAY-2500');
    await page.key('Enter', { meta: true });
    await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'B'`, { timeout: 3000 });
    await page.waitFor(`/Fake thread-b question/.test(document.querySelector('.box-q')?.innerText || '') && !/answer in A/.test(document.querySelector('#thread').innerText)`, { timeout: 3000 });
    assert(/the tutor writes that reply/.test(await page.eval(`document.querySelector('.track-note')?.textContent || ''`)), 'no note about the switch');
    await page.shot('two-threads');
    // the tabs cost no row: they sit in the input's header, the conversation starts at the top; an info button says why there are two
    const lay = await page.eval(`(() => { const bar = document.querySelector('#tracksBar'), i = document.querySelector('#trackInfo');
      return { inHeader: !!bar.closest('.box-h'), top: Math.round(document.querySelector('#threadScroll').getBoundingClientRect().top - document.querySelector('.learn').getBoundingClientRect().top), tip: i?.title || '', exp: /experiment/i.test(document.querySelector('.learn').innerText) }; })()`);
    assert(lay.inHeader && lay.top === 0 && /^Why two threads/.test(lay.tip) && !lay.exp, 'tabs in the header, info button, no EXPERIMENT badge: ' + JSON.stringify(lay));
    // a laptop screen: everything still fits in the header's one line, and the question's own link scrolls the conversation to it
    await page.size(1280, 800); await sleep(300);
    const lap = await page.eval(`(() => { const hd = document.querySelector('.box-h'), r = hd.getBoundingClientRect(); const tabs = [...document.querySelectorAll('.track-tab')].map(t => t.getBoundingClientRect());
      return { h: Math.round(r.height), fits: hd.scrollWidth <= hd.clientWidth + 1, tabsIn: tabs.every(t => t.width > 20 && t.right <= r.right), thread: Math.round(document.querySelector('#threadScroll').clientHeight), jump: !!document.querySelector('.box-q #qJump'), goq: !!document.querySelector('.box-h .goq') }; })()`);
    assert(lap.h <= 36 && lap.fits && lap.tabsIn && lap.jump && !lap.goq, 'laptop height: ' + JSON.stringify(lap));
    await page.shot('two-threads-laptop');
    await page.eval(`document.querySelector('#threadScroll').scrollTop = 0`);
    await page.click('#qJump', 900);
    assert(await page.eval(`(() => { const q = [...document.querySelectorAll('.msg.pending-q .callout-question')].pop() || document.querySelector('.msg.pending-q'); const b = q.getBoundingClientRect(), s = document.querySelector('#threadScroll').getBoundingClientRect(); return b.top >= s.top - 2 && b.bottom <= s.bottom + 2 && document.querySelector('.msg.pending-q').classList.contains('flash'); })()`), 'the link on the question shows its message');
    await page.size(1400, 900); await sleep(200);
    const sentA = journal().find(e => e.role === 'user' && /answer in A/.test(e.text));
    assert(sentA.track === 'a' && sentA.replyTo, JSON.stringify(sentA));
    // A's reply comes while the learner works on B's question: the app holds it until their next send (#170); A's tab and a
    // line under the conversation say it is ready, B stays on screen
    const replyA = await until(() => journal().find(e => e.role === 'tutor' && /Echo \(answer\): answer in A/.test(e.text)), 'the reply in A');
    assert(replyA.track === 'a' && replyA.replyTo === sentA.id && replyA.hold, JSON.stringify(replyA));
    await page.waitFor(`document.querySelector('.track-tab.st-held:not(.on) .track-letter')?.textContent === 'A' && /reply after your send/.test(document.querySelector('.track-tab.st-held').innerText)`, { timeout: 8000 });
    assert(/A reply in thread A is ready: it appears when you send your next message/.test(await page.eval(`document.querySelector('.held-note')?.innerText || ''`)), 'the held reply is said under the conversation');
    assert(/held reply, thread a: /.test(learn('pending', 'demo')) && /Held replies: 1/.test(learn('resume', 'demo')), 'pending and resume list the held reply');
    assert((await until(() => fakeLog().find(l => l.event === 'replied' && l.id === sentA.id), 'the fake tutor logged its reply in A')).head.includes('track=a'), 'wait did not print track=a');
    assert(journal().find(e => e.kind === 'grade' && e.target === sentA.id)?.track === 'a', 'grade not in thread a');
    // answer in B: back to A, at its reply
    await page.click('#answerBox'); await page.type('answer in B');
    await page.key('Enter', { meta: true });
    await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'A' && document.querySelector('#thread').innerText.includes('Echo (answer): answer in A')`, { timeout: 3000 });
    const sentB = await until(() => journal().find(e => e.role === 'user' && e.text === 'answer in B'), 'B answer');
    assert(sentB.track === 'b' && sentB.replyTo === bq.id, JSON.stringify(sentB));
    await until(() => journal().find(e => e.role === 'tutor' && e.track === 'b' && /answer in B/.test(e.text)), 'B reply');
    assert(/two threads: \d+ replies/.test(learn('latency', 'demo')), learn('latency', 'demo'));
    // a thread with nothing for the learner says so (tab and thread), and sending in the other doesn't take them there
    // (B's reply came while A's question was on screen: held, until the next send)
    await page.waitFor(`document.querySelector('.track-tab.st-held:not(.on) .track-letter')?.textContent === 'B'`, { timeout: 8000 });
    assert(/^A reply in thread B is ready/.test(await page.eval(`document.querySelector('.held-note')?.innerText || ''`)), 'the line is about B\'s reply now, A\'s is shown');
    // "Stay here": sending doesn't take the learner to the other thread, though it has something ready
    await page.click('#trackInfo');
    await page.click('#trackStay');
    assert(await page.eval(`document.querySelector('#trackStay').classList.contains('on') && document.querySelector('#trackInfo').classList.contains('staying')`), 'pin not on');
    await page.key('Escape');
    await page.click('#answerBox'); await page.type('closing A FAKE-NOREPLY');
    await page.key('Enter', { meta: true });
    await sleep(700);
    assert(await page.eval(`document.querySelector('.track-tab.on .track-letter')?.textContent`) === 'A', 'pinned, but taken to the other thread');
    await page.click('#trackInfo');
    await page.click('#trackStay');
    assert(!await page.eval(`document.querySelector('#trackStay').classList.contains('on')`), 'pin not off');
    await page.key('Escape');
    assert(!await page.eval(`!!document.querySelector('#tracksPop')`), 'Escape closes the panel');
    await page.click('.track-tab:not(.on)');
    await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'B'`, { timeout: 3000 });
    await page.waitFor(`(() => { const a = document.querySelector('.track-tab:not(.on)'); return a.classList.contains('st-idle') && /nothing waiting/.test(a.textContent); })()`, { timeout: 15000 });
    assert(!await page.eval(`!!document.querySelector('.thread-idle')`), 'thread B has a question: no idle note there');
    await page.click('#answerBox'); await page.type('second answer in B FAKE-DELAY-1200');
    await page.key('Enter', { meta: true });
    await sleep(700);
    assert(await page.eval(`document.querySelector('.track-tab.on .track-letter')?.textContent`) === 'B', 'moved to a thread with nothing waiting');
    await until(() => journal().find(e => e.role === 'tutor' && e.track === 'b' && /second answer in B/.test(e.text)), 'second B reply');
    await page.click('.track-tab:not(.on)');
    const idle = await page.waitFor(`document.querySelector('.thread-idle')?.innerText`, { timeout: 8000 });
    assert(await page.eval(`getComputedStyle(document.querySelector('.thread-idle')).display === 'flex' && parseFloat(getComputedStyle(document.querySelector('.thread-idle')).paddingLeft) > 8`), 'the idle note lost its style');
    assert(/Nothing is waiting for you in thread A/.test(idle) && /Thread B/.test(idle), idle);
    await page.shot('two-threads-idle');
    // a thread's subject drifts: the tutor renames its tab, nothing else changes
    assert(/thread b of demo is now "Renamed second"/.test(learn('track', 'demo', 'rename', 'b', 'Renamed second')), 'rename');
    await page.waitFor(`[...document.querySelectorAll('.track-tab')].some(t => /Renamed second/.test(t.title))`, { timeout: 5000 });
    assert(/b: Renamed second/.test(learn('track', 'demo')) && journal().filter(e => e.kind === 'tracks').pop().rename, 'renamed in the journal');
    // back to one thread: the bar goes, B's messages stay, marked
    await page.click('#trackInfo');
    await page.click('#oneThreadBtn');
    await page.waitFor(`document.querySelector('#tracksBar').hidden && !document.querySelector('#tracksPop') && document.querySelector('.track-chip') && /Fake thread-b question/.test(document.querySelector('#thread').innerText)`, { timeout: 8000 });
    assert(!journal().filter(e => e.kind === 'tracks').pop().open, 'closed');
    } finally { if (journal().filter(e => e.kind === 'tracks').pop()?.open) learn('track', 'demo', 'close'); }
  });
  await test('reply waits count a held review question from when the learner could see it: not as the reply, not as something to read in the other thread', async () => {
    const at = s => `2026-01-20T10:${s}.000Z`;
    const J = [
      { id: 'w.1', kind: 'tracks', open: true, titles: { a: 'A', b: 'B' }, ts: at('00:00') },
      { id: 'w.2', role: 'tutor', kind: 'message', track: 'b', question: true, text: 'b asks', ts: at('00:10') },
      { id: 'w.3', role: 'user', kind: 'ask', track: 'b', text: 'a question of mine in b', ts: at('20:00') },
      { id: 'w.4', role: 'tutor', kind: 'message', track: 'b', question: true, queue: true, expect: 'x', text: 'held review', ts: at('20:20') },   // held: b's question is open
      { id: 'w.5', role: 'user', kind: 'answer', track: 'a', text: 'in a', ts: at('21:00') },
      { id: 'w.6', role: 'tutor', kind: 'message', track: 'a', text: 'reply in a', ts: at('22:00') },
      { id: 'w.7', role: 'tutor', kind: 'message', track: 'b', text: 'reply in b', ts: at('25:00') },
      { id: 'w.8', role: 'user', kind: 'answer', track: 'b', replyTo: 'w.2', text: 'answers b, the review shows now', ts: at('30:00') },
      { id: 'w.9', role: 'tutor', kind: 'message', track: 'b', text: 'graded', ts: at('31:00') },
    ];
    const rows = JSON.parse(execFileSync(process.execPath, ['-e', `console.log(JSON.stringify(require('./app/sysstats').replyWaits(JSON.parse(process.argv[1]))))`, JSON.stringify(J)], { cwd: CODE, env: ENV, encoding: 'utf8' }));
    const by = Object.fromEntries(rows.map(r => [r.at.slice(14, 19), r]));
    assert(by['20:00']?.s === 300 && !by['20:00'].hidden, 'the ask in b waited for the reply in b, not for the held review question: ' + JSON.stringify(by['20:00']));
    assert(by['21:00']?.s === 60 && !by['21:00'].hidden, 'b had nothing new to read then (the review was held): ' + JSON.stringify(by['21:00']));
    assert(by['30:00']?.s === 60, 'a review revealed by the answer is not its reply: ' + JSON.stringify(by['30:00']));
  });
  await test('wait says when a thread\'s question is not being answered: once per 8 answers that went past it, after an hour, with the reviews held behind it', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-unvisited-'));
    fs.cpSync(path.join(HOME, 'topics', 'cells'), path.join(home, 'topics', 'cells'), { recursive: true });
    fs.rmSync(path.join(home, 'topics', 'cells', 'journal'), { recursive: true, force: true });
    const cenv = { ...ENV, LEARN_HOME: home, LEARN_PORT: SPARE[345] };
    delete cenv.LEARN_SESSION;
    const store = `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))});`;
    const append = es => JSON.parse(execFileSync(process.execPath, ['-e', `${store} console.log(JSON.stringify(S.appendJournal('cells', JSON.parse(process.argv[1]))))`, JSON.stringify(es)], { env: cenv, encoding: 'utf8' }));
    const t0 = Date.now() - 3 * 3600e3, at = min => new Date(t0 + min * 60e3).toISOString();
    const [, qa, qb] = append([
      { role: 'tutor', kind: 'tracks', open: true, titles: { a: 'Lesson', b: 'Review' }, ts: at(0) },
      { role: 'tutor', kind: 'message', track: 'a', question: true, text: 'Thread a asks', ts: at(1) },
      { role: 'tutor', kind: 'message', track: 'b', question: true, text: ':::question\nThe question of thread b nobody gets to\n:::', ts: at(2) },
      { role: 'tutor', kind: 'message', track: 'b', question: true, queue: true, expect: 'x', text: ':::question\nA review held behind it\n:::', ts: at(3) },
    ]);
    // the learner answers in thread a, again and again; the tutor asks again there each time
    const answerInA = n => { let last; for (let i = 0; i < n; i++) { const m = at(10 + i * 5); [last] = append([{ role: 'user', kind: 'answer', track: 'a', text: 'an answer in a', ts: m }, { role: 'tutor', kind: 'message', track: 'a', question: true, text: 'next in a', ts: m }]); } return last; };
    const waitFor = entry => {
      execFileSync(process.execPath, ['-e', `${store} S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`, JSON.stringify({ ...entry, text: entry.text })], { env: cenv });
      const w = spawnSync(process.execPath, [BIN, 'wait'], { env: cenv, encoding: 'utf8', timeout: 20000 });
      assert(w.status === 0 && w.stdout.includes(`id=${entry.id}`), `wait: ${w.status} ${w.stdout}${w.stderr}`);
      return w.stdout;
    };
    try {
      answerInA(6);
      const seventh = append([{ role: 'user', kind: 'answer', track: 'a', text: 'the seventh', ts: at(60) }])[0];
      assert(!/NOT BEING ANSWERED/.test(waitFor(seventh)), 'said after 7 answers');
      const eighth = append([{ role: 'tutor', kind: 'message', track: 'a', question: true, text: 'next in a', ts: at(61) }, { role: 'user', kind: 'answer', track: 'a', text: 'the eighth', ts: at(62) }])[1];
      const out = waitFor(eighth);
      const line = out.split('\n').find(l => /NOT BEING ANSWERED/.test(l)) || '';
      assert(line.startsWith(`── THREAD B: ITS QUESTION IS NOT BEING ANSWERED ── ${qb.id}`) && /The question of thread b nobody gets to/.test(line) && /8 answers went past it \(8 in thread a\), and 1 review question is held behind it/.test(line)
        && line.includes(`bin/learn question withdraw ${qb.id}`) && !line.includes(qa.id), 'the line: ' + out);
      assert(out.indexOf('the eighth') < out.indexOf('NOT BEING ANSWERED'), 'after the message');
      const ninth = append([{ role: 'tutor', kind: 'message', track: 'a', question: true, text: 'next in a', ts: at(63) }, { role: 'user', kind: 'answer', track: 'a', text: 'the ninth', ts: at(64) }])[1];
      assert(!/NOT BEING ANSWERED/.test(waitFor(ninth)), 'said again at 9: once per step');
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
  await test('two threads as one conversation (the default): both in one column in time order, each message marked A or B; the box answers one question, keeps it while another arrives, goes to the other thread\'s after a send; the strip, "Answer this", the tabs and t pick', async () => {
    const { pendingQuestion } = await import(path.join(CODE, 'web/js/journal.js'));
    await page.eval(`localStorage.removeItem('learn:threadsView'); localStorage['learn:draft:answer:demo'] = '""'; localStorage.removeItem('learn:qpick:demo:m')`);
    try {
      await page.nav(`${BASE}/#/demo/learn`, 900);
      await page.click('#twoThreadsBtn');
      await page.click('#openThreadsBtn');
      await page.waitFor(`document.querySelectorAll('.track-tab').length === 2 && /Fake thread-b question/.test(document.querySelector('#thread').innerText)`, { timeout: 8000 });
      await until(() => { const J = journal(), i = J.findLastIndex(e => e.kind === 'tracks' && e.open); return i >= 0 && J.slice(i).some(e => e.track === 'b' && e.question); }, 'B opened with its question');
      // a question in A too, asked last (whatever earlier tests left open there; --now: B's question is on screen, so it would be held)
      const pa = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--track', 'a', '--now', '--expect', 'anything'], { env: ENV, input: 'Back to the main line.\n\n:::question\nA question in thread A?\n:::', encoding: 'utf8' });
      assert(pa.status === 0, pa.stderr);
      const j0 = journal(), bq = j0.filter(e => e.track === 'b' && e.question).pop(), aq = pendingQuestion(j0, 'a');
      assert(bq && aq && /A question in thread A/.test(aq.text), 'a question open in each thread');
      // (the box shows the question shown last when nothing was on it: a fresh page)
      await page.eval(`localStorage.removeItem('learn:qpick:demo:m')`);
      await page.nav(`${BASE}/#/demo/learn`, 900);
      // one column: A's messages and B's, in time order, each marked
      const col = await page.waitFor(`(() => { const m = id => document.querySelector('[id="m-' + id + '"]'); const b = m('${bq.id}'), a = m('${aq.id}');
        return b && a && { b: b.querySelector('.msg-head .thread-mark')?.textContent, a: a.querySelector('.msg-head .thread-mark')?.textContent || '', order: !!(b.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING),
          strip: [...document.querySelectorAll('#composer .q-pick')].map(p => p.innerText.replace(/\\s+/g, ' ').trim()), on: document.querySelector('#composer .q-pick.on')?.dataset.q, tab: document.querySelector('.track-tab.on .track-letter')?.textContent }; })()`, { timeout: 5000 });
      assert(col.b === 'B' && col.a === 'A' && col.order && col.strip.length === 2 && col.strip.some(s => /^A\s*Lesson/.test(s)) && col.strip.some(s => /^B\s*Lesson/.test(s)) && col.on === aq.id && col.tab === 'A',
        'one column, marked, the box on the question shown last: ' + JSON.stringify(col));
      await page.shot('one-conversation');
      // answered in A (the tutor is slow): the box goes to B's question
      await page.click('#answerBox'); await page.type('one-column answer in A FAKE-DELAY-3000');
      await page.key('Enter', { meta: true });
      const sentA = await until(() => journal().find(e => e.role === 'user' && /one-column answer in A/.test(e.text)), 'A answer');
      assert(sentA.track === 'a' && sentA.replyTo === aq.id, JSON.stringify(sentA));
      await page.waitFor(`document.querySelector('#composer .q-jump .thread-mark')?.textContent === 'B' && document.querySelector('.track-tab.on .track-letter')?.textContent === 'B' && !document.querySelector('#composer .q-strip')`, { timeout: 3000 });
      // writing B's answer while A's reply (with a new question) comes: the app holds it (#170), nothing moves; a line says it is ready
      await page.click('#answerBox'); await page.eval(`window.__box = document.querySelector('#answerBox')`);
      await page.type('half of B');
      const aq2 = await until(() => journal().find(e => e.role === 'tutor' && e.track === 'a' && e.question && /one-column answer in A/.test(e.text)), 'A reply');
      await page.waitFor(`/A reply in thread A is ready/.test(document.querySelector('.held-note')?.innerText || '')`, { timeout: 5000 });
      const kept = await page.eval(`({ same: document.querySelector('#answerBox') === window.__box, v: document.querySelector('#answerBox').value, picks: document.querySelectorAll('#composer .q-pick').length, shown: !!document.querySelector('[id="m-${aq2.id}"]'), jump: document.querySelector('#composer .q-jump .thread-mark')?.textContent })`);
      assert(kept.same && kept.v === 'half of B' && !kept.picks && !kept.shown && kept.jump === 'B', 'a held reply changes nothing while they write: ' + JSON.stringify(kept));
      // a question that must not wait (--now) arrives while they write: the box keeps B's question, and the box itself
      const now = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--track', 'a', '--now', '--expect', 'anything'], { env: ENV, input: 'A correction that cannot wait.\n\n:::question\nThe urgent A question?\n:::', encoding: 'utf8' });
      assert(now.status === 0 && !/held/.test(now.stdout), now.stderr + now.stdout);
      const aqNow = journal().filter(e => e.track === 'a' && e.question).pop();
      await page.waitFor(`document.querySelectorAll('#composer .q-pick').length === 2`, { timeout: 5000 });
      const kept2 = await page.eval(`({ same: document.querySelector('#answerBox') === window.__box, v: document.querySelector('#answerBox').value, on: document.querySelector('#composer .q-pick.on')?.dataset.q })`);
      assert(kept2.same && kept2.v === 'half of B' && kept2.on === bq.id, 'a question arriving took the box: ' + JSON.stringify(kept2));
      // the strip picks the other one, the text stays; "Answer this" on B's message picks it back
      await page.click(`#composer .q-pick[data-q="${aqNow.id}"]`);
      await page.waitFor(`document.querySelector('#composer .q-pick.on')?.dataset.q === '${aqNow.id}' && document.querySelector('#answerBox').value === 'half of B' && document.querySelector('.track-tab.on .track-letter')?.textContent === 'A'`, { timeout: 3000 });
      await page.eval(`document.querySelector('[id="m-${bq.id}"] .answer-this').click()`);
      await page.waitFor(`document.querySelector('#composer .q-pick.on')?.dataset.q === '${bq.id}'`, { timeout: 3000 });
      // sent in B: A's reply, held while they wrote, is shown right after their answer, from its start; the box is on A's question
      await page.eval(`document.querySelector('#threadScroll').scrollTop = 0`); await sleep(100);   // (reading higher up: the reply is out of sight)
      await page.click('#answerBox'); await page.key('Enter', { meta: true });
      const sentB = await until(() => journal().find(e => e.role === 'user' && e.text === 'half of B'), 'B answer');
      assert(sentB.track === 'b' && sentB.replyTo === bq.id, JSON.stringify(sentB));
      await page.waitFor(`(() => { const n = document.querySelector('[id="m-${aq2.id}"]'), s = document.querySelector('#threadScroll').getBoundingClientRect(), r = n?.getBoundingClientRect(); return !!r && r.top >= s.top - 2 && r.top < s.bottom - 60; })()`, { timeout: 4000 });
      await page.waitFor(`document.querySelector('#composer .q-jump .thread-mark')?.textContent === 'A'`, { timeout: 3000 });
      assert(await page.eval(`(() => { const ids = [...document.querySelectorAll('#thread .msg')].map(m => m.dataset.id); return ids.indexOf('${aq2.id}') === ids.indexOf('${sentB.id}') + 1; })()`), 'the held reply stands right after the send that showed it');
      // its grade mark comes with it, and the reply says what it grades (the answer is not right above it)
      assert(await page.eval(`!!document.querySelector('[id="m-${sentA.id}"] .badge[class*="verdict-"]') && !!document.querySelector('[id="m-${aq2.id}"] .grade-ctx')`), 'the grade and its context');
      // the learner's own messages carry their thread too
      assert(await page.eval(`document.querySelector('[id="m-${sentA.id}"] .thread-mark')?.textContent === 'A' && document.querySelector('[id="m-${sentB.id}"] .thread-mark')?.textContent === 'B'`), 'own messages marked');
      // t: the box goes to the other thread. B's reply came while A's question was on screen: held; "Show it now" shows it
      const rB = await until(() => journal().find(e => e.role === 'tutor' && e.track === 'b' && /half of B/.test(e.text)), 'B reply');
      await page.waitFor(`/A reply in thread B is ready/.test(document.querySelector('.held-note')?.innerText || '')`, { timeout: 5000 });
      await page.click('.held-note button');
      await page.waitFor(`!!document.querySelector('[id="m-${rB.id}"]') && !document.querySelector('.held-note')`, { timeout: 4000 });
      { const pd = learn('pending', 'demo'), rv = journal().filter(e => e.kind === 'tag' && e.tag === 'reveal'); assert(rv.length === 1 && rv[0].role === 'system' && !/── held reply/.test(pd), 'shown by a journal entry, not a message to the tutor: ' + JSON.stringify(rv) + pd); }
      await page.eval(`document.activeElement.blur()`);
      await page.key('t');
      await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'B' && document.querySelector('#composer .q-jump .thread-mark')?.textContent === 'B'`, { timeout: 3000 });
      await page.shot('one-conversation-after');
    } finally {
      if (journal().filter(e => e.kind === 'tracks').pop()?.open) learn('track', 'demo', 'close');
      await page.eval(`localStorage['learn:threadsView'] = '"tabs"'; localStorage['learn:draft:answer:demo'] = '""'`);
    }
  });
  await test('a reply that grades an answer carries what it grades, from the grade: folded to a "re:" handle when the question and the answer stand right above it, open when other messages came between; each a link to its place (#143, #148)', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    const answer = async text => {
      await page.waitFor(`document.querySelector('#answerBox') && document.querySelector('#composer .box-q')`, { timeout: 8000 });
      await page.click('#answerBox'); await page.type(text); await page.key('Enter', { meta: true });
      const sent = await until(() => journal().find(e => e.role === 'user' && e.text === text), text);
      const reply = await until(() => journal().find(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === sent.id), 'its reply');
      await page.waitFor(`document.querySelector('[id="m-${reply.id}"]')`, { timeout: 5000 });
      return { sent, reply };
    };
    const ctxOf = id => page.eval(`(() => { const m = document.querySelector('[id="m-${id}"]'), c = m.querySelector(':scope > .grade-ctx');
      return { handle: m.querySelector('.msg-head .re-handle')?.innerText.trim() || null, open: !!c, rows: c ? [...c.querySelectorAll('.gc-row')].map(r => r.innerText.replace(/\\s+/g, ' ').trim()) : [] }; })()`);
    const r1 = await answer('ctx one');
    // answered right under its question: the context is there, folded
    const r2 = await answer('ctx two');
    const folded = await ctxOf(r2.reply.id);
    assert(folded.handle === `re: Fake follow-up question after ${r1.sent.id}?` && !folded.open, 'adjacent: folded to a handle: ' + JSON.stringify(folded));
    // (settled first: a handoff divider or a late message arriving moves the conversation under a click)
    await page.eval(`document.querySelector('[id="m-${r2.reply.id}"] .re-handle').scrollIntoView({ block: 'center' })`); await sleep(300);
    await page.click(`[id="m-${r2.reply.id}"] .re-handle`);
    const opened = await ctxOf(r2.reply.id);
    assert(opened.open && /^Question Fake follow-up question after/.test(opened.rows[0]) && /^You said ✓ Correct ctx two$/.test(opened.rows[1]), 'opened by hand: ' + JSON.stringify(opened));
    await page.click(`[id="m-${r2.reply.id}"] .re-handle`);
    assert(!(await ctxOf(r2.reply.id)).open, 'folds again');
    // another message between the question and the answer: open from the start
    const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force'], { env: ENV, input: 'A remark between the question and its answer.', encoding: 'utf8' });
    assert(r.status === 0, r.stderr);
    const r3 = await answer('ctx three');
    const far = await ctxOf(r3.reply.id);
    assert(far.open && far.rows.length === 2 && far.rows[0].includes(`after ${r2.sent.id}?`) && /ctx three$/.test(far.rows[1]), 'apart: open: ' + JSON.stringify(far));
    await page.eval(`document.querySelector('[id="m-${r3.reply.id}"]').scrollIntoView({ block: 'center' })`); await sleep(200);
    await page.shot('grade-context');
    // the question's line leads to the question
    await page.eval(`document.querySelector('[id="m-${r3.reply.id}"] .grade-ctx .gc-text').click()`);
    await page.waitFor(`document.querySelector('[id="m-${r2.reply.id}"]').classList.contains('flash')`, { timeout: 3000 });
    // a reply that grades nothing has no handle
    assert(!(await ctxOf(journal().filter(e => e.role === 'tutor' && e.kind === 'message' && /A remark between/.test(e.text)).pop().id)).handle, 'a remark has no handle');
  });
  await test('composer resize handle drags and remembers', async () => {
    const g = await page.eval(`(() => { const b = document.querySelector('.composer-grip').getBoundingClientRect(); return [b.left + b.width / 2, b.top + 4, document.querySelector('.composer').offsetHeight]; })()`);
    await page.drag(g[0], g[1], g[0], g[1] - 120);
    const h = await page.eval(`document.querySelector('.composer').offsetHeight`);
    assert(Math.abs(h - (g[2] + 120)) < 6 && await page.eval(`+localStorage['learn:composerH'] > 0`), `height ${g[2]} → ${h}`);
    await page.eval(`document.querySelector('.composer-grip').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  });
  await test('glossary terms while typing: a list at the word with definitions; Tab inserts, Enter and Esc keep their meaning; nothing for common or finished words; the switch turns it off; "Find term" searches by meaning', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 1000);
    await page.eval(`localStorage['learn:composerHidden'] = 'false'; localStorage.removeItem('learn:termComplete')`);
    const box = `document.querySelector('#answerBox')`, pop = `document.querySelector('.tc-pop')`;
    const rows = () => page.eval(`[...document.querySelectorAll('.tc-pop .tc-row')].map(r => r.querySelector('.tc-name b').textContent + '|' + r.querySelector('.tc-def').textContent.slice(0, 12))`);
    const clear = async () => { await page.eval(`(() => { const b = ${box}; b.value = ''; b.dispatchEvent(new Event('input', { bubbles: true })); })()`); await page.click('#answerBox'); };
    // the matching itself, without the page: beginnings of names and aliases, several words, later words
    const sug = await page.eval(`import('/js/complete.js').then(m => { const G = [{ term: 'DNA polymerase', aliases: ['Pol III'], short: 'copies DNA' }, { term: 'token', aliases: ['token ID'], short: 'a chunk' }, { term: 'thylakoid', aliases: [], short: 'a sac' }, { term: 'Golgi apparatus', aliases: ['Golgi'], short: 'sorts' }];
      const f = t => { const r = m.suggest(G, t); return r ? r.items.map(i => i.form).join(',') + '@' + r.from : null; };
      return [f('it uses dna pol'), f('the poly'), f('the'), f('a tok'), f('one token'), f('to'), f('thy'), f('pol i'), f('first line\\nGol'), f('xgol'), m.insertText('token', 'Tok'), m.insertText('DNA polymerase', 'dna')]; })`);
    assert(JSON.stringify(sug) === JSON.stringify(['DNA polymerase@8', 'DNA polymerase@4', null, 'token@2', null, null, 'thylakoid@0', 'Pol III@0', 'Golgi apparatus@11', null, 'Token', 'DNA polymerase']), 'suggest: ' + JSON.stringify(sug));
    // an abbreviation typed in capitals shows what it stands for (#165): an alias with those
    // letters, or a name they abbreviate; first, before the names they begin; not in lower case
    const abv = await page.eval(`import('/js/complete.js').then(m => { const G = [{ term: 'grouped query attention', aliases: [], short: 'shares keys' }, { term: 'mixture of experts', aliases: ['MoE'], short: 'routes tokens' }, { term: 'GQA kernel', aliases: [], short: 'fast' }, { term: 'BPE', aliases: [], full: 'byte pair encoding', short: 'merges' }];
      const f = t => { const r = m.suggest(G, t); return r ? r.items.map(i => i.form + (i.alias ? '=' + i.entry.term : '')).join(',') + '@' + r.from : null; };
      return [f('we use GQA'), f('a MOE'), f('a gqa'), f('the BPE'), f('so GQX')]; })`);
    assert(JSON.stringify(abv) === JSON.stringify(['grouped query attention,GQA kernel@7', 'MoE=mixture of experts@2', 'GQA kernel@2', null, null]), 'abbreviations: ' + JSON.stringify(abv));
    // the letters of a name: every word gives its first letter, may give more of its own, small words may give none
    { const { abbreviates, rankTerms } = await import(path.join(CODE, 'web/js/terms.js'));
      const yes = [['kvc', 'key value cache'], ['lr', 'learning rate'], ['rope', 'rotary position embedding'], ['tpu', 'tensor processing unit'], ['ttft', 'time to first token'], ['tft', 'time to first token'], ['mqa', 'multi-query attention']];
      const no = [['kv', 'key value cache'], ['cache', 'key value cache'], ['tok', 'token'], ['kvcx', 'key value cache'], ['vkc', 'key value cache'], ['abcdefg', 'a b c d e f g'], ['sofmax', 'soft-max'], ['tkvc', 'key value cache']];
      for (const [q, n] of yes) assert(abbreviates(q, n), `${q} should abbreviate ${n}`);
      for (const [q, n] of no) assert(!abbreviates(q, n), `${q} should not abbreviate ${n}`);
      const G = [{ term: 'gradient clipping', aliases: [] }, { term: 'grouped query attention', aliases: [] }, { term: 'GQA kernel', aliases: [] }, { term: 'pair merge', aliases: [], full: 'byte pair encoding merge' }];
      const r = q => rankTerms(G, q).map(x => x.t.term + ':' + x.tier).join();
      assert(r('gqa') === 'GQA kernel:0,grouped query attention:0' && r('bpem') === 'pair merge:0', 'the filter: ' + r('gqa') + ' / ' + r('bpem')); }
    // typing a term's beginning opens the list at the word: names with a line of definition
    await clear(); await page.type('The model reads tok');
    await page.waitFor(pop, { timeout: 3000 });
    const r = await rows();
    assert(r[0] === 'token|A chunk of t' && r.some(x => x.startsWith('tokenizer|')), 'rows: ' + JSON.stringify(r));
    const at = await page.eval(`(() => { const p = ${pop}.getBoundingClientRect(), b = ${box}.getBoundingClientRect(); return { inView: p.top >= 0 && p.bottom <= innerHeight && p.left >= 0 && p.right <= innerWidth, near: p.bottom <= b.bottom + 400 && p.top >= b.top - 400 }; })()`);
    assert(at.inView && at.near, 'list placement: ' + JSON.stringify(at));
    await page.shot('term-suggest');
    // Tab puts the term in (the draft is saved like typed text), the list goes
    await page.key('Tab');
    await page.waitFor(`!${pop} && ${box}.value === 'The model reads token' && document.activeElement === ${box} && JSON.parse(localStorage['learn:draft:answer:demo']) === 'The model reads token'`, { timeout: 3000 });
    // a finished term, a common word, two letters: nothing
    await page.type(' and the so'); await sleep(200);
    assert(!(await page.eval(`!!${pop}`)), 'a list for "so"');
    // arrows choose when there are several; Enter is not taken: the list goes, nothing is inserted or sent
    const jl = journal().length;
    await page.type('f'); await page.waitFor(pop, { timeout: 3000 });   // "sof" -> softmax
    await clear(); await page.type('att'); await page.waitFor(`document.querySelectorAll('.tc-pop .tc-row').length >= 2`, { timeout: 3000 });
    const first = await page.eval(`document.querySelector('.tc-row.on .tc-name b').textContent`);
    await page.key('ArrowDown');
    const second = await page.eval(`document.querySelector('.tc-row.on .tc-name b').textContent`);
    assert(first !== second, 'ArrowDown does not move the choice');
    await page.key('Enter'); await sleep(200);
    assert(await page.eval(`!${pop} && ${box}.value.startsWith('att') && !${box}.value.includes('${second}')`) && journal().length === jl, 'Enter took the suggestion or sent');
    // Esc closes the list and leaves the input; the next Esc hides the input, as always
    await clear(); await page.type('soft'); await page.waitFor(pop, { timeout: 3000 });
    await page.key('Escape'); await sleep(200);
    assert(await page.eval(`!${pop} && !!${box} && !document.querySelector('.composer.collapsed')`), 'Esc with the list open hid the input');
    await page.key('Escape');
    await page.waitFor(`document.querySelector('.composer.collapsed')`, { timeout: 2000 });
    await page.eval(`document.querySelector('.corner-answer').click()`);
    await page.waitFor(`document.activeElement?.id === 'answerBox'`, { timeout: 2000 });
    // switched off in System → Settings: no list
    await page.nav(`${BASE}/#/demo/system/settings`, 900);
    await page.waitFor(`document.querySelector('#setComplete button.on')?.dataset.v === 'true'`, { timeout: 3000 });
    await page.shot('system-settings');
    await page.eval(`document.querySelector('#setComplete button[data-v="false"]').click()`);
    await page.waitFor(`localStorage['learn:termComplete'] === 'false' && document.querySelector('#setComplete button.on').dataset.v === 'false'`, { timeout: 2000 });
    await page.nav(`${BASE}/#/demo/learn`, 1000);
    await clear(); await page.type('the tok'); await sleep(300);
    assert(!(await page.eval(`!!${pop}`)), 'suggestions while switched off');
    // "Find term": by what it means; Enter puts it where the caret was, replacing the word begun
    await page.click('#findTermBtn');
    await page.waitFor(`document.activeElement?.id === 'findTermBox' && document.querySelector('#findTermBox').value === 'tok'`, { timeout: 3000 });
    await page.eval(`(() => { const i = document.querySelector('#findTermBox'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await page.type('how much each token contributes');
    await page.waitFor(`document.querySelector('.tc-row.on .tc-name b')?.textContent === 'attention weights'`, { timeout: 3000 });
    await page.shot('term-find');
    await page.key('Enter');
    await page.waitFor(`!${pop} && ${box}.value === 'the attention weights' && document.activeElement === ${box}`, { timeout: 3000 });
    assert(journal().length === jl, 'something was sent');
    await page.eval(`localStorage.removeItem('learn:termComplete')`);
    await clear();
    await page.eval(`localStorage['learn:draft:answer:demo'] = '""'`);
  });
  await test('the key that sends: never with AltGr held; a child sends with the button only, the shortcut says so in their language, and a long text keeps growing the box; config.json "childSendKey" gives a child the shortcut back', async () => {
    const box = `document.querySelector('#answerBox, #askBox')`;
    const open = async () => { await page.nav(`${BASE}/#/demo/learn`, 900); await page.waitFor(`!!${box} && !!document.querySelector('.send-btn')`); await page.click('#answerBox, #askBox'); };
    // (a height the learner dragged the box to is theirs and stays; the box grows by itself only without one)
    await open();
    const dragged = await page.eval(`localStorage.getItem('learn:composerH')`);
    await page.eval(`localStorage.removeItem('learn:composerH')`);
    try {
      // an adult: Windows reports AltGr as Ctrl+Alt; Enter with it still down is not the send key
      await open();
      const jl = journal().length;
      await page.type('zażółć gęślą');
      await page.key('Enter', { ctrl: true, alt: true }); await sleep(300);
      assert(journal().length === jl && await page.eval(`${box}.value.startsWith('zażółć gęślą')`), 'AltGr+Enter sent the text');
      assert(await page.eval(`!!document.querySelector('.send-btn kbd') && !document.querySelector('.send-hint')`), 'the adult button lost its key');
      // a child, in Polish: neither Enter nor the shortcut sends; the shortcut points at the button
      setConfig({ audience: 'child', language: 'pl' });
      await open();
      const h0 = await page.eval(`${box}.getBoundingClientRect().height`);
      await page.eval(`(() => { const b = ${box}; b.focus(); b.setSelectionRange(b.value.length, b.value.length); })()`);
      await page.type(' ' + 'Był sobie mały sygnał, który pływał w kółko po bateryjce. '.repeat(12));
      await page.key('Enter'); await sleep(200);
      await page.key('Enter', { ctrl: true }); await sleep(300);
      const r = await page.eval(`(() => { const b = ${box}, s = document.querySelector('.send-btn'), hint = document.querySelector('.send-hint');
        return { value: b.value, focused: document.activeElement === b, height: b.getBoundingClientRect().height, kbd: !!s.querySelector('kbd'), title: s.title,
          hint: hint?.textContent || '', hintSeen: !!hint && hint.getBoundingClientRect().width > 0 && hint.getBoundingClientRect().bottom <= s.getBoundingClientRect().top + 1 && s.classList.contains('hinted'), label: s.textContent.trim() }; })()`);
      assert(journal().length === jl, 'a key sent the child\'s text');
      assert(r.value.length > 600 && r.focused, 'the text or the caret was lost: ' + r.value.length);
      assert(r.height > h0 + 40, `the box did not grow with a long text: ${h0} -> ${r.height}`);
      assert(!r.kbd && !/Ctrl|⌘|↵/.test(r.title), 'the child\'s button names a shortcut: ' + r.title);
      assert(r.hintSeen && r.hint === `Żeby wysłać, kliknij przycisk „${r.label}”.`, 'hint: ' + JSON.stringify(r));
      await page.shot('child-send-hint');
      // a narrow window: the hint wraps on its own row, the button stays whole inside the box, the conversation keeps some room
      await page.size(520, 620); await sleep(300);
      const n = await page.eval(`(() => { const s = document.querySelector('.send-btn').getBoundingClientRect(), b = document.querySelector('.box').getBoundingClientRect(), th = document.querySelector('.thread');
        return { inside: s.right <= b.right && s.bottom <= b.bottom && s.bottom <= innerHeight, hint: !!document.querySelector('.send-hint'), ta: ${box}.getBoundingClientRect().height }; })()`);
      assert(n.inside && n.hint, 'narrow: ' + JSON.stringify(n));
      await page.size(1400, 900); await sleep(300);
      // typing on takes the hint away; the button sends the whole text
      await page.type(' K O N I E C');
      assert(await page.eval(`!document.querySelector('.send-hint')`), 'the hint stayed while typing');
      await page.click('.send-btn');
      await until(() => journal().length > jl, 'the button to send', 5000);
      const sent = journal().find((e, i) => i >= jl && e.role === 'user');
      assert(sent.text.startsWith('zażółć gęślą') && sent.text.endsWith('K O N I E C'), 'sent: ' + sent.text.slice(-40));
      await until(() => journal().some((e, i) => i > jl && e.role === 'tutor'), 'the reply to it', 8000);
      // the adult's switch at the computer (config.json "childSendKey"): the shortcut sends for a child too, with its hint on the button; AltGr still doesn't
      setConfig({ audience: 'child', language: 'pl', childSendKey: true });
      await open();
      const jk = journal().length;
      await page.type('skrótem');
      await page.key('Enter', { ctrl: true, alt: true }); await sleep(300);
      assert(journal().length === jk, 'AltGr+Enter sent the child\'s text');
      assert(await page.eval(`!!document.querySelector('.send-btn kbd') && !document.querySelector('.send-hint')`), 'with the switch on, the button has no key or the hint showed');
      await page.key('Enter', { ctrl: true });
      await until(() => journal().length > jk, 'Ctrl+Enter to send with "childSendKey"', 5000);
      assert(journal().find((e, i) => i >= jk && e.role === 'user')?.text.endsWith('skrótem'), 'sent the wrong text');
      assert(await page.eval(`!document.querySelector('.send-hint')`), 'the hint showed with the switch on');
      await until(() => journal().some((e, i) => i > jk && e.role === 'tutor'), 'the reply to it', 8000);
    } finally {
      setConfig();
      await page.nav(`${BASE}/#/demo/learn`, 900);
      await page.eval(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('learn:draft:')) localStorage.removeItem(k);
        const d = ${JSON.stringify(dragged)}; if (d != null) localStorage.setItem('learn:composerH', d); })()`);
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
    assert(await page.eval(`document.documentElement.lang !== 'pl' && !!document.querySelector('.send-btn kbd')`), 'the default (English, adult) did not come back');
  });
  await test('status popover shows tutor memory from the transcript', async () => {
    await page.click('#status', 300);
    const t = await page.waitFor(`document.querySelector('.tutor-pop')?.innerText`);
    assert(/Tutor memory/.test(t) && /\d+k \/ 150k/.test(t), t);
    await page.shot('status-popover');
    await page.click('#status', 200);
  });

  console.log('\nHandoff');
  await test('"Fresh tutor": the old tutor is replaced once it is between replies, without a turn of its own; the new one is told and `resume` shows what came after the notes; entries carry the agent and model', async () => {
    // a lesson exchange after the hand-over notes were last written
    const pre = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'one more before the fresh tutor' });
    await until(() => journal().some(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === pre.id), 'the reply before');
    // (that reply can take the fake tutor past the test's context threshold, 30k a turn against 150k,
    // and an automatic handoff follows it: let it finish, or it is the session this test counts)
    await sleep(4000);
    await until(async () => (await api('/api/status')).phase === 'listening', 'listening before the fresh tutor', 30000);
    const prog = path.join(HOME, 'topics/demo/progress.md'), hourAgo = new Date(Date.now() - 3600e3);
    fs.utimesSync(prog, hourAgo, hourAgo);
    const before = sessions().length, n0 = journal().length;
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    await page.click('#status', 300);
    await page.eval(`[...document.querySelectorAll('.tutor-pop button')].find(b => b.textContent.includes('Fresh tutor')).click()`);
    const seen = new Set();
    await until(async () => { const s = await api('/api/status'); seen.add(s.phase); return sessions().length === before + 1 && s.phase === 'listening'; }, 'new session listening', 20000);
    assert(seen.has('handoff'), 'never showed handoff phase: ' + [...seen]);
    const s = sessions().at(-1);
    assert(s.handoff && s.args.includes('--session-id'), 'second session is a handoff with a new id');
    // (#208) nothing was asked of the old tutor: no "fresh tutor" action in the thread, nothing it posted
    const since = journal().slice(n0);
    assert(!since.some(e => e.role === 'user' && e.kind === 'action') && !since.some(e => e.role === 'tutor'), 'the old tutor was asked for notes: ' + JSON.stringify(since));
    assert(/ended at once/.test(s.args.at(-1)) && /bring "Resume here" in progress.md up to date/.test(s.args.at(-1)), 'the new tutor is told: ' + s.args.at(-1));
    const div = since.find(e => e.kind === 'session' && e.handoff);
    assert(div && div.agent === 'claude', 'handoff marker in journal, with its agent: ' + JSON.stringify(div));
    // the hand-over notes are older than the lesson since: resume says so and shows more of it
    const r = learn('resume', 'demo');
    assert(/⚠ Last written [^\n]*; \d+ lesson entr(y|ies) came after it, the last \d+ under "Last … journal entries" below/.test(r), 'resume: ' + r.slice(r.indexOf('## Resume here'), r.indexOf('## Resume here') + 1500));
    // a reply carries the agent and model that wrote it (app/agent.js author), shown on the time's tooltip
    const sent = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'who writes this?' });
    const reply = await until(() => journal().find(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === sent.id), 'the reply');
    assert(reply.agent === 'claude' && reply.model === 'fake-tutor', 'the reply\'s author: ' + JSON.stringify([reply.agent, reply.model]));
    await page.waitFor(`[...document.querySelectorAll('.thread article')].some(a => /Written by fake-tutor/.test(a.querySelector('.msg-head time')?.title || ''))`, { timeout: 5000 });
    await page.waitFor(`document.querySelector('.thread .divider.handoff')`);
    await page.click('#status', 200);
  });
  // A "Fresh tutor" waits up to three minutes for the old tutor to be between replies; "Restart now"
  // was disabled meanwhile and a force request ignored until the wait ended (#241)
  await test('"Fresh tutor" waiting on a busy tutor: "Restart now" stays usable, and a restart asked meanwhile ends the wait at once', async () => {
    await tutorOnDemo();
    const id = JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8')).id;
    const find = d => { if (!fs.existsSync(d)) return null; for (const n of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, n.name); if (n.isDirectory()) { const f = find(p); if (f) return f; } else if (n.name === id + '.jsonl') return p; } return null; };
    // (a session just started, as after the test before, has written no transcript yet: one exchange makes it)
    if (!find(path.join(HOME, 'claude'))) {
      const m = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'one exchange so the new tutor has a transcript' });
      await until(() => journal().some(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === m.id), 'its reply', 20000);
    }
    const tr = await until(() => find(path.join(HOME, 'claude')), 'the fake tutor\'s transcript', 10000);
    // the old tutor at work: a subagent's transcript written to every 300 ms (app/agent.js lastActivity)
    const sub = path.join(tr.replace(/\.jsonl$/, ''), 'subagents'), busy = path.join(sub, 'zz-busy.jsonl');
    fs.mkdirSync(sub, { recursive: true });
    const tick = setInterval(() => { try { fs.appendFileSync(busy, '{}\n'); } catch {} }, 300);
    try {
      const before = sessions().length;
      await page.nav(`${BASE}/#/demo/learn`, 900);
      assert((await api('/api/handoff', { topic: 'demo' })).mode === 'fresh', 'a fresh tutor asked for');
      await sleep(2500);
      const st = await api('/api/status');
      assert(sessions().length === before && st.phase === 'handoff' && st.waitingIdle === true, 'waiting for the busy tutor: ' + JSON.stringify([sessions().length - before, st.phase, st.waitingIdle]));
      await page.click('#status', 300);
      const btn = await page.eval(`(() => { const b = document.getElementById('restartNow'), f = [...document.querySelectorAll('.tutor-pop .pop-f .btn')].find(b => /Fresh tutor/.test(b.textContent)); return { now: b && !b.disabled, fresh: f && f.disabled }; })()`);
      assert(btn.now && btn.fresh, 'the popover while it waits: ' + JSON.stringify(btn));
      await page.eval(`window.confirm = () => true; document.getElementById('restartNow').click()`);
      const t0 = Date.now();
      await until(() => sessions().length === before + 1, 'the restart, without the rest of the wait', 8000);
      assert(Date.now() - t0 < 8000, 'took ' + (Date.now() - t0));
      await until(async () => (await api('/api/status')).phase === 'listening', 'the new session listening', 20000);
      await page.click('#status', 200);
    } finally { clearInterval(tick); fs.rmSync(sub, { recursive: true, force: true }); }
  });
  await test('agents: the tutor on another CLI (tutorAgent, --agent) while the jobs stay on "agent"; codex and gemini built in, with flags that run unattended; "model" only for the main agent; the author of a post', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-agents-'));
    fs.mkdirSync(path.join(home, 'state'), { recursive: true });
    const q = (config, code) => { fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(config)); return JSON.parse(execFileSync(process.execPath, ['-e', `const A = require('./app/agent'), L = require('./app/launcher'); console.log(JSON.stringify((() => { ${code} })()))`], { env: { ...ENV, LEARN_HOME: home }, cwd: CODE, encoding: 'utf8' })); };
    try {
      const d = q({ model: 'opus' }, `return [A.agent('tutor').name, A.agent('job').name, A.modelFor('tutor'), A.modelFor('job')]`);
      assert(JSON.stringify(d) === JSON.stringify(['claude', 'claude', 'opus', 'opus']), 'default: ' + JSON.stringify(d));
      // the learner's case (#225): another tutor, the jobs on Claude with "model"; "opus" isn't passed to codex
      const c = q({ model: 'opus', tutorAgent: 'codex' }, `const T = A.agent('tutor'); return { t: T.name, j: A.agent('job').name, tm: A.modelFor('tutor'), jm: A.modelFor('job'), i: T.interactive({ prompt: 'P', model: 'gpt-x' }), h: T.headless({ prompt: 'P' }),
        fg: /in the foreground/.test(L.prompts('fresh', null, 'u', null, { A: T })), fgc: /in the foreground/.test(L.prompts('fresh', null, 'u', null, { A: A.agent('job') })) }`);
      assert(c.t === 'codex' && c.j === 'claude' && c.tm === null && c.jm === 'opus', 'tutorAgent: ' + JSON.stringify(c));
      assert(c.i.at(-1) === 'P' && c.i.includes('--approve-for-me') && !c.i.includes('-s') && c.i[c.i.indexOf('--model') + 1] === 'gpt-x' && c.i.includes('sandbox_workspace_write.network_access=true'), 'codex interactive: ' + JSON.stringify(c.i));
      assert(c.h[0] === 'exec' && c.h.includes('--skip-git-repo-check') && c.h.at(-1) === 'P', 'codex headless: ' + JSON.stringify(c.h));
      assert(c.fg && !c.fgc, 'an agent other than Claude is told it may run wait in the foreground, Claude is not');
      const f = q({ tutorAgent: 'codex', tutorModel: 'gpt-y', tutorPermissionMode: 'full' }, `return [A.agent('tutor').interactive({ prompt: 'P', model: A.modelFor('tutor') }), A.modelFor('tutor')]`);
      assert(f[0].includes('--dangerously-bypass-approvals-and-sandbox') && !f[0].includes('--approve-for-me') && f[1] === 'gpt-y', 'codex without its sandbox, tutorModel: ' + JSON.stringify(f));
      // per agent (#238): Codex without its sandbox, a Claude tutor still in auto mode
      const pa = q({ tutorPermissionMode: { codex: 'full' } }, `return [A.agent('tutor', 'codex').interactive({ prompt: 'P' }), A.agent('tutor').interactive({ kind: 'fresh', id: 'x', prompt: 'P' }), A.agent('tutor', 'gemini').interactive({ prompt: 'P' }), A.agent('tutor', 'codex').sandboxProblem()]`);
      assert(pa[0].includes('--dangerously-bypass-approvals-and-sandbox') && pa[1].join(' ').includes('--permission-mode auto') && pa[2].join(' ').includes('--approval-mode yolo') && pa[3] === null, 'per-agent permission mode: ' + JSON.stringify(pa));
      // its commands get the LEARN_* variables through its own policy too: a shared app-server may run them without ours (2026-12-11)
      const ce = q({ tutorAgent: 'codex' }, `return A.agent('tutor').interactive({ prompt: 'P', env: { LEARN_SESSION: 'S9' } })`);
      assert(ce.includes('shell_environment_policy.set.LEARN_SESSION="S9"') && ce.includes(`shell_environment_policy.set.LEARN_HOME=${JSON.stringify(home)}`) && ce.some(a => /^shell_environment_policy\.set\.LEARN_PORT="\d+"$/.test(a)) && ce.at(-1) === 'P', 'codex env: ' + JSON.stringify(ce));
      const g = q({ jobAgent: 'gemini' }, `return [A.agent('tutor').name, A.agent('job').interactive({ prompt: 'P' }), A.agent('job').headless({ prompt: 'P' })]`);
      assert(g[0] === 'claude' && g[1].join(' ').includes('--approval-mode yolo --skip-trust') && g[1].at(-2) === '-i' && g[2].at(-2) === '-p', 'gemini: ' + JSON.stringify(g));
      const x = q({ model: 'opus', agent: { cmd: 'mine', interactive: ['go', '{prompt}'] } }, `let bad = null; try { A.agent('tutor', 'nope'); } catch (e) { bad = e.message; } return [A.agent('tutor').name, A.modelFor('tutor'), A.agent('tutor', 'codex').name, bad]`);
      assert(x[0] === 'mine' && x[1] === null && x[2] === 'codex' && /^--agent: unknown agent "nope"/.test(x[3]), 'custom agent, --agent: ' + JSON.stringify(x));
      // the author: the session that posts (LEARN_SESSION), with the agent it was started with
      fs.writeFileSync(path.join(home, 'state', 'session.json'), JSON.stringify({ id: 'S1', agent: 'codex', model: 'gpt-z' }));
      const a = q({}, `return [A.author('S1'), A.author('S2'), A.sessionAgent({ agent: 'codex' }).name]`);
      assert(JSON.stringify(a) === JSON.stringify([{ agent: 'codex', model: 'gpt-z' }, null, 'codex']), 'author: ' + JSON.stringify(a));
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
    // --agent on the command line: a wrong one stops before anything starts
    const bad = spawnSync(process.execPath, [BIN, '--agent', 'nope', '--no-open'], { env: ENV, encoding: 'utf8' });
    assert(bad.status !== 0 && /unknown agent "nope"/.test(bad.stderr), 'bin/learn --agent nope: ' + bad.stderr);
  });
  // A Codex tutor with Claude logged out (needed only by the jobs) was kept from starting (#241)
  await test('setup checks: what only the background jobs\' agent lacks is a warning at a start (the tutor starts), and ! in bin/learn doctor; what the tutor\'s agent lacks still stops it', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-doctor-')), bin = path.join(home, 'bin');
    fs.mkdirSync(path.join(home, 'state'), { recursive: true }); fs.mkdirSync(bin);
    const fake = (name, body) => { fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(bin, name), 0o755); };
    fake('claude', 'case "$1" in --version) echo "9.9 (Claude Code)";; auth) echo \'{"loggedIn": false}\';; esac');
    fake('codex', 'case "$1" in --version) echo "codex-cli 9.9";; login) echo "Logged in using ChatGPT";; esac; exit 0');
    const env = { ...ENV, LEARN_HOME: home, PATH: `${bin}:${process.env.PATH}` };
    delete env.LEARN_CLAUDE; delete env.ANTHROPIC_API_KEY; delete env.LEARN_CODEX;
    const ready = config => { fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(config)); return spawnSync(process.execPath, ['-e', `require('./app/doctor').ready().then(ok => console.log('READY ' + ok))`], { env, cwd: CODE, encoding: 'utf8', timeout: 60000 }); };
    try {
      const r = ready({ tutorAgent: 'codex' });
      assert(/READY true/.test(r.stdout) && /the background jobs' agent isn't ready/.test(r.stderr) && /! Claude Code login: not logged in/.test(r.stderr) && !/✓ Codex/.test(r.stderr), 'codex tutor, claude logged out: ' + r.stdout + r.stderr);
      const doc = spawnSync(process.execPath, [BIN, 'doctor'], { env, encoding: 'utf8', timeout: 60000 });
      assert(doc.status === 1 && /✓ Codex \(tutor\)/.test(doc.stdout) && /! Claude Code login: not logged in/.test(doc.stdout) && /The tutor runs; the background jobs/.test(doc.stdout), 'doctor: ' + doc.stdout + doc.stderr);
      const r2 = ready({});   // the tutor on Claude itself: still stops
      assert(/READY false/.test(r2.stdout) && /not ready to start yet/.test(r2.stderr) && /✗ Claude Code login: not logged in/.test(r2.stderr), 'claude tutor logged out: ' + r2.stdout + r2.stderr);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
  await test('status light: green, then yellow from 70% of the handoff threshold, red from 90%, with the reason in words; stalled messages and a quiet agent without a meter count too', async () => {
    // the rule itself (app/sysstats.js)
    const H = JSON.parse(execFileSync(process.execPath, ['-e', `const Y = require('./app/sysstats'); const c = t => ({ tokens: t, limit: 400000 });
      const lv = o => { const h = Y.tutorHealth(o); return h.level + ':' + h.reasons.map(r => r.short).join('+'); };
      console.log(JSON.stringify([lv({ context: c(279000) }), lv({ context: c(280000) }), lv({ context: c(359000) }), lv({ context: c(360000) }), lv({ context: c(420000) }),
        lv({ context: c(100000), stalled: ['demo/x'] }), lv({ context: c(300000), watchdogFired: 2 }), lv({ turns: 55, handoffMessages: 80 }), lv({ turns: 56, handoffMessages: 80 }), lv({ turns: 72, handoffMessages: 80 }),
        lv({ context: c(200000), waits: { recent: 200, usual: 60, n: 5 } }), lv({ context: c(100000), waits: { recent: 200, usual: 60, n: 5 } }), lv({ context: c(200000), waits: { recent: 100, usual: 30, n: 5 } }),
        Y.tutorHealth({ context: c(310000) }).reasons[0].text]))`], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(JSON.stringify(H.slice(0, -1)) === JSON.stringify(['ok:', 'warn:context 70%', 'warn:context 90%', 'now:context 90%', 'now:context 105%', 'now:no reply', 'now:not answering+context 75%',
      'ok:', 'warn:56/80 messages', 'now:72/80 messages', 'warn:slow replies', 'ok:', 'ok:']), 'tutorHealth: ' + JSON.stringify(H));
    assert(/^Context 310k of 400k \(78%\)/.test(H.at(-1)), H.at(-1));
    // in the UI: the fresh session is small, so the light is green and the pill says nothing more
    await page.nav(`${BASE}/#/demo/learn`, 1000);
    const st0 = await until(async () => { const x = await api('/api/status'); return x.phase === 'listening' && x.health && x; }, 'a listening tutor with a light');
    assert(st0.health.level === 'ok' && !st0.health.reasons.length && !(st0.context?.tokens > 60000), 'a fresh session is not green (the size of the session it replaced?): ' + JSON.stringify([st0.health, st0.context]));
    await page.waitFor(`document.querySelector('#status').dataset.light === 'ok' && !document.querySelector('#status .light-tag')`, { timeout: 5000 });
    // each fake turn adds 30k of 150k: yellow comes first, then red, before the automatic handoff
    const before = sessions().length, seen = [];
    let had = st0.context?.tokens || 0;
    for (let i = 0; i < 6 && sessions().length === before && seen.at(-1)?.level !== 'now'; i++) {
      await api('/api/send', { topic: 'demo', kind: 'ask', text: 'light filler ' + i });
      await until(() => fakeLog().some(l => l.event === 'replied' && journal().find(e => e.id === l.id)?.text === 'light filler ' + i), 'reply ' + i);
      // (the context is read every few seconds: wait for this reply's size)
      const st = await until(async () => { const x = await api('/api/status'); return x.phase === 'listening' && x.context?.tokens > had && x; }, 'the context after reply ' + i);
      had = st.context.tokens;
      const f = st.context.tokens / st.context.limit;
      assert(st.health.level === (f >= 0.9 ? 'now' : f >= 0.7 ? 'warn' : 'ok'), `level ${st.health.level} at ${Math.round(f * 100)}%`);
      if (st.health.level !== 'ok' && st.health.level !== seen.at(-1)?.level) {
        seen.push({ level: st.health.level, f });
        await page.waitFor(`document.querySelector('#status').classList.contains('light-${st.health.level}')`, { timeout: 5000 });
        const pill = await page.eval(`(() => { const e = document.querySelector('#status'); return { text: e.innerText.replace(/\\s+/g, ' '), title: e.title, tag: getComputedStyle(e.querySelector('.light-tag .long')).display !== 'none' }; })()`);
        assert(pill.tag && pill.text.includes(st.health.level === 'warn' ? 'fresh tutor soon' : 'restart now'), 'the pill says it in words: ' + JSON.stringify(pill));
        assert(/Context \d+k of 150k/.test(pill.title), 'the reason is in the tooltip: ' + pill.title);
        await page.click('#status', 300);
        const p = await page.waitFor(`document.querySelector('#popLight')?.innerText`, { timeout: 3000 });
        assert(/Context \d+k of 150k/.test(p) && (st.health.level === 'warn' ? /sensible/ : /Restart the tutor now/i).test(p), 'popover: ' + p);
        assert(await page.eval(`[...document.querySelectorAll('.tutor-pop .pop-f .btn')].find(b => /Fresh tutor/.test(b.textContent)).classList.contains('btn-primary')`), 'Fresh tutor is not the main button');
        await page.shot('status-light-' + st.health.level);
        await page.click('#status', 200);
      }
    }
    assert(seen.map(x => x.level).join() === 'warn,now', 'yellow, then red: ' + JSON.stringify(seen));
    assert(sessions().length === before, 'the light replaced the tutor: it only informs');
  });
  await test('automatic handoff when the context passes the threshold (after replying)', async () => {
    const before = sessions().length;
    // each fake turn adds 30k tokens; the new session starts at 20k, threshold 150k
    for (let i = 0; i < 6 && sessions().length === before; i++) {
      await api('/api/send', { topic: 'demo', kind: 'ask', text: 'filler ' + i });
      await until(() => fakeLog().some(l => l.event === 'replied' && journal().find(e => e.id === l.id)?.text === 'filler ' + i) || sessions().length > before, 'reply ' + i);
    }
    await until(async () => sessions().length === before + 1 && (await api('/api/status')).phase === 'listening', 'auto handoff', 20000);
    // (a filler sent while the tutors changed over is answered by the new one: "listening" can be read before it took it)
    const last = journal().filter(e => e.role === 'user').at(-1);
    await until(() => journal().some(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === last.id), 'every filler answered, before the handoff or by the new tutor');
  });
  await test('"Restart now" on a stuck tutor requeues the unanswered message', async () => {
    const before = sessions().length;
    const sent = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'STALL-ONCE please' });
    await until(() => fakeLog().some(l => l.event === 'stalling' && l.id === sent.id), 'tutor stalls');
    assert((await api('/api/status')).phase === 'thinking', 'thinking while stuck');
    await api('/api/handoff', { topic: 'demo', force: true });
    await until(() => fakeLog().some(l => l.event === 'replied' && l.id === sent.id), 'new tutor answers the requeued message', 20000);
    assert(sessions().length === before + 1, 'exactly one new session');
    const replies = journal().filter(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === sent.id);
    assert(replies.length === 1, 'replies: ' + replies.length);
  });
  await test('a retried send (same client id) is saved once: the server returns the entry it already has', async () => {
    const n0 = journal().length;
    const body = { topic: 'demo', kind: 'ask', text: 'retry me FAKE-NOREPLY', cid: 'test-cid-1' };
    const a = await api('/api/send', body), b = await api('/api/send', body);
    assert(a.id === b.id, `two ids: ${a.id} ${b.id}`);
    assert(journal().filter(e => e.text === body.text).length === 1 && journal().length >= n0 + 1, 'posted twice');
    await until(() => fakeLog().some(l => l.event === 'noreply' && l.id === a.id), 'picked up');
  });
  await test('"thinking" ends when the tutor goes back to listening without a reply (it never sticks)', async () => {
    const sent = await api('/api/send', { topic: 'demo', kind: 'action', text: 'FAKE-NOREPLY switch threads' });
    await until(() => fakeLog().some(l => l.event === 'noreply' && l.id === sent.id), 'picked up');
    await until(async () => (await api('/api/status')).phase === 'listening', 'listening again', 6000);
  });
  await test('a message claimed by a wait that died before showing it is delivered again by the next wait', async () => {
    const inbox = path.join(HOME, 'state/inbox'), id = 'lost-' + Date.now();
    fs.writeFileSync(path.join(inbox, `1-${id}.json.999999`), JSON.stringify({ id, topic: 'demo', role: 'user', kind: 'ask', text: 'claimed, then the wait died', ts: new Date().toISOString() }));
    await api('/api/send', { topic: 'demo', kind: 'action', text: 'FAKE-NOREPLY nudge: the tutor re-arms wait' });
    await until(() => fakeLog().some(l => l.event === 'replied' && l.id === id), 'the lost message reaches the tutor', 10000);
    assert(!fs.readdirSync(inbox).some(f => f.includes(id)), 'claim file left behind: ' + fs.readdirSync(inbox));
  });
  await test('a message the tutor was given and left unanswered (its wait printed into the void, or it went back to listening) is delivered again by the running wait, once, and answered once', async () => {
    setConfig({ redeliverSeconds: 1 });
    try {
      const sent = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'FAKE-NOREPLY lost on the way' });
      await until(() => fakeLog().some(l => l.event === 'noreply' && l.id === sent.id), 'delivered the first time');
      const again = await until(() => fakeLog().find(l => l.event === 'replied' && l.id === sent.id), 'delivered again and answered, with nothing sent meanwhile', 20000);
      assert(/DELIVERED AGAIN/.test(again.head), 'not marked as delivered again: ' + again.head);
      await sleep(2500);
      assert(journal().filter(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === sent.id).length === 1, 'answered more than once');
      assert(!(await api('/api/status')).stalled.length, 'an answered message is listed as stalled');
      // one the tutor leaves alone even the second time: delivered twice, no more, and the thread says so
      await page.nav(`${BASE}/#/demo/learn`, 900);
      const never = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'FAKE-NEVER answered' });
      await until(() => fakeLog().filter(l => l.event === 'noreply' && l.id === never.id).length === 2, 'delivered twice', 20000);
      await until(async () => (await api('/api/status')).stalled.includes(`demo/${never.id}`), 'status lists it as stalled', 15000);
      await page.waitFor(`/No reply yet/.test(document.querySelector('.typing.stalled')?.textContent || '') && !!document.querySelector('.typing.stalled .btn')`, { timeout: 8000 });
      await page.shot('stalled-message');
      await sleep(3000);
      assert(fakeLog().filter(l => l.event === 'noreply' && l.id === never.id).length === 2, 'delivered a third time');
    } finally { setConfig(); }
    // the next reply in the thread ends it
    const next = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'and on we go' });
    await until(() => fakeLog().some(l => l.event === 'replied' && l.id === next.id), 'next message answered');
    await page.waitFor(`!document.querySelector('.typing.stalled')`, { timeout: 8000 });
  });
  await test('watchdog: a tutor that took a message, went quiet and listens no more is replaced by itself, and the fresh one answers', async () => {
    const before = sessions().length;
    const sent = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'STALL-ONCE and nobody presses a button' });
    await until(() => fakeLog().some(l => l.event === 'stalling' && l.id === sent.id), 'tutor stalls');
    setConfig({ watchdogSeconds: 2 });
    try {
      await until(() => fakeLog().some(l => l.event === 'replied' && l.id === sent.id), 'a fresh tutor answers without anyone asking', 30000);
    } finally { setConfig(); }
    assert(sessions().length === before + 1, 'sessions started: ' + (sessions().length - before));
    assert(journal().filter(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === sent.id).length === 1, 'answered once');
    assert(/watchdog: .*replacing the tutor/.test(fs.readFileSync(path.join(HOME, 'state/server.log'), 'utf8')), 'server.log says why');
    await until(async () => (await api('/api/status')).phase === 'listening', 'listening again', 20000);
  });
  await test('a command never ends in silence: a server that dies mid-answer is an error for post, and wait prints its message first; a wait that cannot print puts the message back', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-cut-'));
    fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
    const port = Number(SPARE[334]);
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: String(port) };
    delete cenv.LEARN_SESSION;
    const enqueue = m => execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`, JSON.stringify(m)], { env: cenv });
    const runCli = (a, { input, stdout = 'pipe' } = {}) => new Promise(res => {
      const c = spawn(process.execPath, [BIN, ...a], { env: cenv, stdio: ['pipe', stdout, 'pipe'] });
      let o = '', e = ''; c.stdout?.on('data', d => o += d); c.stderr.on('data', d => e += d);
      c.stdin.end(input || '');
      const t = setTimeout(() => c.kill('SIGKILL'), 20000);
      c.on('exit', status => { clearTimeout(t); res({ status, stdout: o, stderr: e }); });
    });
    // a server that answers the ping and then dies in the middle of every other answer
    const srv = net.createServer(sock => {
      sock.on('error', () => {});
      sock.on('data', d => {
        if (/^GET \/api\/ping/.test(String(d))) { const b = JSON.stringify({ ok: true, home: fs.realpathSync(copy) }); return sock.write(`HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${b.length}\r\n\r\n${b}`); }
        sock.write('HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 400\r\n\r\n[{"id"'); setTimeout(() => sock.destroy(), 30);
      });
    });
    await new Promise(r => srv.listen(port, '127.0.0.1', r));
    const inbox = () => fs.readdirSync(path.join(copy, 'state/inbox'));
    try {
      const p = await runCli(['post', '--topic', 'demo', '--force'], { input: 'cut off mid-answer' });
      assert(p.status === 1 && /closed the connection/.test(p.stderr), `post ended with ${p.status}: ${p.stdout}${p.stderr}`);
      enqueue({ id: 'cut-1', topic: 'demo', role: 'user', kind: 'ask', text: 'printed before the server is told', ts: new Date().toISOString() });
      const w = await runCli(['wait']);
      assert(w.status === 0 && w.stdout.includes('printed before the server is told') && /re-run `bin\/learn wait`/.test(w.stdout), `wait: ${w.status} ${w.stdout}${w.stderr}`);
      assert(!inbox().length, 'left in the inbox: ' + inbox());
    } finally { srv.close(); }
    // stdout that refuses every write (Linux has a device for that): exit 1, and the message is queued again
    if (fs.existsSync('/dev/full')) {
      enqueue({ id: 'cut-2', topic: 'demo', role: 'user', kind: 'ask', text: 'cannot be printed', ts: new Date().toISOString() });
      const full = fs.openSync('/dev/full', 'w');
      const w = await runCli(['wait'], { stdout: full });
      fs.closeSync(full);
      assert(w.status === 1 && /wait failed: .*back in the queue/.test(w.stderr), `wait on a full device: ${w.status} ${w.stderr}`);
      assert(inbox().length === 1 && /-cut-2\.json$/.test(inbox()[0]), 'not back in the inbox: ' + inbox());
      const w2 = await runCli(['wait']);
      assert(w2.status === 0 && w2.stdout.includes('cannot be printed'), 'the next wait did not deliver it: ' + w2.stdout + w2.stderr);
    }
    fs.rmSync(copy, { recursive: true, force: true });
  });
  await test('a wait nobody can read takes no message: its output file deleted while it waits (an agent harness reads that file by name) or /dev/null is an error, the message stays queued; stopped by a signal it says so; server restarts under a long wait change nothing; wait.log has the trail', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-deaf-'));
    fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
    const port = SPARE[336], cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: port };
    delete cenv.LEARN_SESSION;
    const enqueue = m => execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`, JSON.stringify(m)], { env: cenv });
    const msg = (id, text) => ({ id, topic: 'demo', role: 'user', kind: 'ask', text, ts: new Date().toISOString() });
    const inbox = () => fs.readdirSync(path.join(copy, 'state/inbox'));
    // a wait as a harness runs it in the background: no stdin, stdout a pipe or a file of the caller's
    const waits = [];
    const startWait = (stdout = 'pipe') => {
      const c = spawn(process.execPath, [BIN, 'wait'], { env: cenv, stdio: ['ignore', stdout, 'pipe'] });
      waits.push(c);
      let o = '', e = ''; c.stdout?.on('data', d => o += d); c.stderr.on('data', d => e += d);
      const t = setTimeout(() => c.kill('SIGKILL'), 30000);
      const done = new Promise(res => c.on('exit', status => { clearTimeout(t); res({ status, get stdout() { return o; }, get stderr() { return e; } }); }));
      return { c, done, listening: () => until(() => fs.existsSync(path.join(copy, 'state/listeners', String(c.pid))), 'wait is listening') };
    };
    const soon = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error('timed out: ' + what); })]);
    let srv = null, srvOut = '';
    const serve = async () => {
      srv = serveOwn(cenv);
      srv.stdout.on('data', d => srvOut += d); srv.stderr.on('data', d => srvOut += d);
      await srv.up(() => fetch(`http://localhost:${port}/api/ping`).then(r => r.ok).catch(() => false), 'server');
    };
    const stopServer = async () => { const s = srv; srv = null; s.kill(); await new Promise(r => s.once('exit', r)); };
    try {
      // ---- one wait, the server restarted under it, then gone when the message comes: printed all the same
      await serve();
      let w = startWait();
      await w.listening();
      await stopServer(); await serve(); await sleep(1200);
      await stopServer();
      enqueue(msg('deaf-1', 'came while the server was down'));
      let r = await soon(w.done, 10000, 'wait with the server down');
      assert(r.status === 0 && r.stdout.includes('came while the server was down') && /re-run `bin\/learn wait`/.test(r.stdout), `wait, server down: ${r.status} ${r.stdout}${r.stderr}`);
      // ---- and one that sees a restart and then gets its message through the new server
      await serve();
      w = startWait();
      await w.listening();
      await stopServer(); await serve();
      const sent = await (await fetch(`http://localhost:${port}/api/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: 'demo', kind: 'ask', text: 'sent after the restart' }) })).json();
      r = await soon(w.done, 10000, 'wait after a restart');
      assert(r.status === 0 && r.stdout.includes('sent after the restart') && r.stdout.includes(`id=${sent.id}`), `wait, after a restart: ${r.status} ${r.stdout}${r.stderr}`);
      await until(() => srvOut.includes(`picked up by the tutor: demo/${sent.id}`), 'the server is told');
      await stopServer();
      assert(!inbox().length, 'left in the inbox: ' + inbox());

      // ---- stdout is a file (what Claude Code gives a background command), deleted while it waits:
      // every write would succeed and nobody could read it. It stops, loudly, and takes nothing.
      const file = path.join(copy, 'task.output');
      const fd = fs.openSync(file, 'a');
      w = startWait(fd);
      fs.closeSync(fd);
      await w.listening();
      await sleep(300);
      fs.unlinkSync(file);
      enqueue(msg('deaf-2', 'must not go into a deleted file'));
      r = await soon(w.done, 10000, 'wait whose output file was deleted');
      assert(r.status === 1 && /output file was deleted/.test(r.stderr) && /wait` again/.test(r.stderr), `wait into a deleted file: ${r.status} ${r.stdout}${r.stderr}`);
      assert(inbox().length === 1 && /-deaf-2\.json$/.test(inbox()[0]), 'the message is not waiting in the inbox: ' + inbox());
      // a file that never had a name is the caller's business (it reads it through its own handle)
      const anon = path.join(copy, 'anon.output'), afd = fs.openSync(anon, 'a+');
      fs.unlinkSync(anon);
      r = await soon(startWait(afd).done, 10000, 'wait into a nameless file');
      const abuf = Buffer.alloc(8192), got = abuf.toString('utf8', 0, fs.readSync(afd, abuf, 0, abuf.length, 0)); fs.closeSync(afd);
      assert(r.status === 0 && got.includes('must not go into a deleted file'), `wait into a nameless file: ${r.status} ${got}${r.stderr}`);

      // ---- /dev/null
      enqueue(msg('deaf-3', 'not for /dev/null'));
      const nul = fs.openSync('/dev/null', 'w');
      r = await soon(startWait(nul).done, 10000, 'wait > /dev/null');
      fs.closeSync(nul);
      assert(r.status === 1 && /\/dev\/null/.test(r.stderr), `wait > /dev/null: ${r.status} ${r.stderr}`);
      assert(inbox().length === 1 && /-deaf-3\.json$/.test(inbox()[0]), 'the message is not waiting in the inbox: ' + inbox());
      r = await soon(startWait().done, 10000, 'the next wait');
      assert(r.status === 0 && r.stdout.includes('not for /dev/null'), `the next wait: ${r.status} ${r.stdout}${r.stderr}`);

      // ---- stopped from outside: not 0, and it says why
      w = startWait();
      await w.listening();
      await sleep(300);
      w.c.kill('SIGTERM');
      r = await soon(w.done, 10000, 'wait after SIGTERM');
      assert(r.status === 130 && /stopped by SIGTERM/.test(r.stderr) && !r.stdout, `wait after SIGTERM: ${r.status} ${r.stdout}${r.stderr}`);

      const trail = fs.readFileSync(path.join(copy, 'state/wait.log'), 'utf8');
      for (const re of [/listening stdout=(pipe|socket)\n/, /listening stdout=file:.*task\.output/, /stopped: its output file was deleted/, /printed demo\/deaf-1 \d+b stdout=(pipe|socket)/, /ended code=0 printed=\d+b/, /ended code=1 printed=0b/, /ended code=130 printed=0b/])
        assert(re.test(trail), `wait.log lacks ${re}:\n${trail}`);
    } finally {
      for (const c of waits) try { c.kill('SIGKILL'); } catch {}
      try { srv?.kill(); } catch {}
      fs.rmSync(copy, { recursive: true, force: true });
    }
  });
  await test('a wait that listens while the code changes hands on to a fresh wait on the new code (same stdout, one extra process however many changes); what it prints is the new code\'s', async () => {
    // a copy of the code, so changing it touches nothing else that runs
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-newcode-')), code = path.join(root, 'code'), home = path.join(root, 'home');
    for (const d of ['bin', 'app', 'web']) fs.cpSync(path.join(CODE, d), path.join(code, d), { recursive: true });
    fs.cpSync(path.join(HOME, 'topics'), path.join(home, 'topics'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: home, LEARN_PORT: SPARE[344] };
    delete cenv.LEARN_SESSION;
    const bin = path.join(code, 'bin', 'learn'), listeners = () => { try { return fs.readdirSync(path.join(home, 'state/listeners')); } catch { return []; } };
    const trail = () => { try { return fs.readFileSync(path.join(home, 'state/wait.log'), 'utf8'); } catch { return ''; } };
    const mark = tag => fs.writeFileSync(bin, fs.readFileSync(bin, 'utf8').replace(/\(reply(?: \[[a-z ]+\])?: bin\/learn post/, `(reply [${tag}]: bin/learn post`));
    const c = spawn(process.execPath, [bin, 'wait'], { env: cenv, stdio: ['ignore', 'pipe', 'pipe'] });
    let o = '', e = ''; c.stdout.on('data', d => o += d); c.stderr.on('data', d => e += d);
    const done = new Promise(res => c.on('exit', status => res(status)));
    try {
      await until(() => listeners().includes(String(c.pid)), 'wait is listening');
      mark('newer code');
      await until(() => (trail().match(/a fresh wait takes over/g) || []).length === 1 && listeners().length === 1 && !listeners().includes(String(c.pid)), 'the first hand-on', 20000);
      mark('newest code');
      await until(() => (trail().match(/a fresh wait takes over/g) || []).length === 2 && listeners().length === 1, 'the second hand-on', 20000).catch(err => { throw new Error(err.message + '\n' + trail() + o + e + listeners()); });
      const procs = execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).split('\n').filter(l => l.includes(bin) && / wait$/.test(l.trim()));
      assert(procs.length === 2, 'one wait listening and the first one waiting on it, no chain: ' + procs.join(' | '));
      execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`,
        JSON.stringify({ id: 'newcode-1', topic: 'demo', role: 'user', kind: 'ask', text: 'arrived after two code changes', ts: new Date().toISOString() })], { env: cenv });
      const status = await Promise.race([done, sleep(15000).then(() => 'timeout')]);
      assert(status === 0 && o.includes('arrived after two code changes') && o.includes('(reply [newest code]: bin/learn post') && !e, `wait: ${status} ${o}${e}`);
      assert(/ended code=0: handed on to a wait on the newer code/.test(trail()) && /ended code=75: handed on/.test(trail()), 'wait.log: ' + trail());
      assert(!listeners().length, 'a listener left: ' + listeners());
    } finally { for (const p of [c.pid, ...listeners()]) try { process.kill(Number(p), 'SIGKILL'); } catch {} fs.rmSync(root, { recursive: true, force: true }); }
  });
  await test('a running tutor learns from its next wait what other agents finished meanwhile: a visual made ready, a job report; once, and not what resume already showed', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-news-'));
    fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[338], LEARN_SESSION: 'news-session' };
    const enqueue = (id, text) => execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`,
      JSON.stringify({ id, topic: 'cells', role: 'user', kind: 'ask', text, ts: new Date().toISOString() })], { env: cenv });
    const wait = () => spawnSync(process.execPath, [BIN, 'wait'], { env: cenv, encoding: 'utf8', timeout: 20000 });
    const visual = path.join(copy, 'topics/cells/visuals/ball-crosses.js'), old = new Date(Date.now() - 3600e3);
    try {
      fs.mkdirSync(path.join(copy, 'state'), { recursive: true }); fs.mkdirSync(path.join(copy, 'reports'), { recursive: true });
      fs.writeFileSync(path.join(copy, 'state/session.json'), JSON.stringify({ id: 'news-session', topic: 'cells', kind: 'fresh', startedAt: new Date(Date.now() - 600e3).toISOString(), launcherPid: 0 }));
      fs.utimesSync(visual, old, old);
      fs.writeFileSync(path.join(copy, 'reports/2026-01-01-0000-builder.md'), '# An old report\n'); fs.utimesSync(path.join(copy, 'reports/2026-01-01-0000-builder.md'), old, old);
      enqueue('news-1', 'nothing new yet');
      let r = wait();
      assert(r.status === 0 && /nothing new yet/.test(r.stdout) && !/NEW SINCE/.test(r.stdout), 'news without anything new: ' + r.stdout + r.stderr);
      // a visual is made ready and two reports land while the session runs
      fs.utimesSync(visual, new Date(), new Date());
      fs.writeFileSync(path.join(copy, 'reports/2026-01-02-0000-reviewer.md'), '# Reviewed the notes\n\nbody\n');
      fs.writeFileSync(path.join(copy, 'reports/2026-01-02-0001-plan.md'), '# A plan\n');
      enqueue('news-2', 'now there is news');
      r = wait();
      assert(/now there is news/.test(r.stdout) && /── NEW SINCE YOU LAST LOOKED ──/.test(r.stdout) && /- visual ball-crosses \[1\.1\] is ready[^\n]*A ball crosses a wall[^\n]*visuals show ball-crosses/.test(r.stdout)
        && /- report of the reviewer job: [^\n]*2026-01-02-0000-reviewer\.md: Reviewed the notes/.test(r.stdout) && !/An old report|A plan/.test(r.stdout), 'the news: ' + r.stdout + r.stderr);
      assert(r.stdout.indexOf('now there is news') < r.stdout.indexOf('NEW SINCE'), 'the message comes first');
      enqueue('news-3', 'told once');
      r = wait();
      assert(/told once/.test(r.stdout) && !/NEW SINCE/.test(r.stdout), 'told twice: ' + r.stdout);
      // resume shows the visuals as they are: nothing to announce after it
      await sleep(20); fs.utimesSync(visual, new Date(), new Date());
      spawnSync(process.execPath, [BIN, 'resume', 'cells'], { env: cenv, encoding: 'utf8' });
      enqueue('news-4', 'after resume');
      r = wait();
      assert(/after resume/.test(r.stdout) && !/NEW SINCE/.test(r.stdout), 'announced what resume showed: ' + r.stdout);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('a send retried after the server restarted in between is still saved once (the entry carries the client id)', async () => {
    const body = { topic: 'cells', kind: 'ask', text: 'retried across a restart', cid: 'test-cid-restart' };
    const first = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-cid-'));
    fs.cpSync(path.join(HOME, 'topics'), path.join(first, 'topics'), { recursive: true });
    const port = SPARE[335], cenv = { ...ENV, LEARN_HOME: first, LEARN_PORT: port };
    const post = async () => (await fetch(`http://localhost:${port}/api/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
    const up = () => srv.up(() => fetch(`http://localhost:${port}/api/ping`).then(r => r.ok).catch(() => false), 'server');
    let srv = serveOwn(cenv);
    try {
      await up();
      const a = await post();
      srv.kill(); await new Promise(r => srv.once('exit', r));
      srv = serveOwn(cenv);
      await up();
      const b = await post();
      assert(a.id && a.id === b.id, `two entries: ${a.id} ${b.id}`);
    } finally { srv.kill(); fs.rmSync(first, { recursive: true, force: true }); }
  });
  await test('ping names the data home, status lists the queue by topic/id and the open browser tabs', async () => {
    const p = await api('/api/ping');
    assert(p.home === fs.realpathSync(HOME), JSON.stringify(p));
    const st = await api('/api/status');
    assert(Array.isArray(st.inbox) && typeof st.clients === 'number' && st.clients >= 1, JSON.stringify(st));
  });
  await test('awaitingReply: a reply in the same thread or one naming the message answers it; a reply in the other thread, or app talk about something else, does not', async () => {
    const { awaitingReply } = await import('../web/js/journal.js');
    const u = (id, ts, track, kind = 'answer') => ({ id, ts, role: 'user', kind, track });
    const t = (id, ts, extra) => ({ id, ts, role: 'tutor', kind: 'message', ...extra });
    // the evening that showed the bug: last message in B, answered by a --meta reply (no thread)
    const J = [u('1', '01', 'b'), t('2', '02', { meta: true, replyTo: '1' })];
    assert(!awaitingReply(J, 'b') && !awaitingReply(J), 'meta reply naming it answers it');
    assert(awaitingReply([u('1', '01', 'b'), t('2', '02', { track: 'a' })], 'b')?.id === '1', 'reply in A does not answer B');
    assert(!awaitingReply([u('1', '01', 'b'), t('2', '02', { track: 'b' })], 'b'), 'reply in B answers B');
    assert(awaitingReply([u('1', '01'), t('2', '02', { meta: true, replyTo: '0' })])?.id === '1', 'unrelated app talk is no reply');
    assert(!awaitingReply([u('1', '01'), t('2', '02', {})]), 'one thread: any later message answers');
  });
  await test('many tabs open (each bin/learn start used to open one): one event stream for all of them, sends go through, live updates reach every tab', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    const tabs = await page.openTabs(`${BASE}/#/demo/learn`, 8);
    try {
      await sleep(2500);
      // reload the driven tab: it gives up the stream, another tab takes it, this one follows
      await page.nav(`${BASE}/#/demo/learn`, 2500);
      const st = await api('/api/status');
      assert(st.clients === 1, 'event streams open: ' + st.clients);
      await page.click('#answerBox'); await page.type('sent with nine tabs open FAKE-NOREPLY');
      const t0 = Date.now();
      await page.key('Enter', { meta: true });
      await page.waitFor(`document.querySelector('#answerBox').value === '' && [...document.querySelectorAll('.thread .msg')].some(m => m.innerText.includes('sent with nine tabs open'))`, { timeout: 8000 });
      assert(Date.now() - t0 < 3000, 'slow send: ' + (Date.now() - t0) + 'ms');
      // a follower still gets live updates: a reply posted from the CLI shows up here
      execFileSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force'], { env: ENV, stdio: 'pipe', input: 'Relayed to every tab', encoding: 'utf8' });
      await page.waitFor(`[...document.querySelectorAll('.thread .msg')].some(m => m.innerText.includes('Relayed to every tab'))`, { timeout: 5000 });
    } finally { await page.closeTabs(tabs); }
  });
  // 2026-12-03: the app reached from another machine over plain http is no secure context, so it
  // has no Web Locks to elect one tab for the stream: every tab held its own, and with 6 open a
  // send and the away popup waited for ever. learn.test resolves to this machine, as such a name would.
  await test('from another machine over plain http (no Web Locks): only the tab in view holds an event stream, a send with 8 more tabs open goes through, a tab shown again catches up, a request with no answer ends in a message', async () => {
    const rhome = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-remote-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(rhome, 'topics'), { recursive: true });
    const rport = SPARE[152], RB = `http://learn.test:${rport}`, renv = { ...ENV, LEARN_HOME: rhome, LEARN_PORT: rport, LEARN_TEST_REMOTE: '1' };
    const srv = serveOwn(renv);
    const shows = text => `[...document.querySelectorAll('.thread .msg')].some(m => m.innerText.includes(${JSON.stringify(text)}))`;
    let tabs = [];
    try {
      await srv.up(() => fetch(`http://localhost:${rport}/api/ping`).then(r => r.status === 401).catch(() => false), 'remote server');
      const tok = fs.readFileSync(path.join(rhome, '.access-token'), 'utf8').trim();
      const streams = async () => (await (await fetch(`http://localhost:${rport}/api/status`, { headers: { authorization: 'Bearer ' + tok } })).json()).clients;
      await page.nav(`${RB}/?token=${tok}#/demo/learn`, 600);
      await page.waitFor(`/· learn$/.test(document.title) && !!document.querySelector('.thread .msg')`);
      assert(await page.eval('!isSecureContext && !navigator.locks'), 'learn.test is a secure context here: the test would not test the case');
      tabs = await page.openTabs(RB + '/#/demo/learn', 8);
      await sleep(1500);
      await page.front();
      await until(async () => (await streams()) === 1, 'only the tab in view keeps a stream', 15000);
      await page.click('#answerBox'); await page.type('sent over plain http with nine tabs open FAKE-NOREPLY');
      const t0 = Date.now();
      await page.key('Enter', { meta: true });
      await page.waitFor(`document.querySelector('#answerBox').value === '' && ${shows('sent over plain http with nine tabs open')}`, { timeout: 8000 });
      assert(Date.now() - t0 < 3000, 'slow send: ' + (Date.now() - t0) + 'ms');
      const post = text => execFileSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force'], { env: renv, stdio: 'pipe', input: text, encoding: 'utf8' });
      post('Live in the tab in view');
      await page.waitFor(shows('Live in the tab in view'), { timeout: 5000 });
      // hidden long enough to give up its stream, a reply meanwhile: shown again, the tab has it
      const more = await page.openTabs(RB + '/#/demo/learn', 1);
      tabs.push(...more);
      await sleep(7000);
      assert(await page.eval('document.hidden'), 'the driven tab is still in view');
      post('Missed while hidden');
      await sleep(500);
      assert(!(await page.eval(shows('Missed while hidden'))), 'a hidden tab kept its stream');
      await page.front();
      await page.waitFor(shows('Missed while hidden'), { timeout: 5000 });
      // a request that gets no answer (no free connection) ends, with a message saying what to do
      const msg = await page.eval(`(async () => {
        const { getJSON } = await import('/js/app.js');
        const real = window.fetch;
        window.fetch = (u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
        try { await getJSON('/api/jobs', 300); return 'answered'; } catch (e) { return e.message; } finally { window.fetch = real; }
      })()`);
      assert(/didn.t answer.*Too many tabs/.test(msg), 'no-answer message: ' + msg);
    } finally { await page.closeTabs(tabs); srv.kill(); fs.rmSync(rhome, { recursive: true, force: true }); await page.nav('about:blank', 100); }
  });
  await test('a send that fails keeps the text, says why next to the box, and works when retried', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.click('#answerBox'); await page.type('kept through a failure');
    await page.eval(`window.__fetch = window.fetch; window.fetch = (u, o) => String(u).includes('/api/send') ? Promise.resolve(new Response(JSON.stringify({ error: 'simulated refusal' }), { status: 400 })) : window.__fetch(u, o)`);
    await page.key('Enter', { meta: true });
    await page.waitFor(`/simulated refusal/.test(document.querySelector('.send-error')?.textContent || '')`, { timeout: 4000 });
    assert(await page.eval(`document.querySelector('#answerBox').value === 'kept through a failure' && JSON.parse(localStorage['learn:draft:answer:demo']) === 'kept through a failure'`), 'text lost after a failed send');
    assert(!journal().some(e => e.text === 'kept through a failure'), 'saved although refused');
    await page.eval(`window.fetch = window.__fetch`);
    await page.key('Enter', { meta: true });
    await page.waitFor(`document.querySelector('#answerBox').value === '' && !document.querySelector('.send-error')`, { timeout: 5000 });
    await until(() => journal().some(e => e.text === 'kept through a failure'), 'sent on retry');
  });
  await test('no stray listeners: exactly one wait process for the current session', async () => {
    const cur = JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8')).id;
    const liveNow = () => fs.readdirSync(path.join(HOME, 'state/listeners')).filter(f => { try { process.kill(Number(f), 0); return true; } catch { return false; } });
    await until(() => liveNow().length > 0, 'listener re-armed');
    await sleep(1500);   // give any stray listener time to show up
    const live = liveNow();
    assert(live.length === 1, 'listeners: ' + live.length);
    assert(fs.readFileSync(path.join(HOME, 'state/listeners', live[0]), 'utf8') === cur, 'listener belongs to current session');
  });

  console.log('\nViews');
  for (const [name, hash, check] of [
    ['map', 'demo/map', `document.querySelectorAll('.map-node, .node').length > 5`],
    ['wiki main page', 'demo/wiki', `document.querySelectorAll('.mp-contents .mp-ch').length === 4 && !document.querySelector('.ov-grid, .ov-big') && document.querySelectorAll('.view .tab').length === 3`],
    ['notebook cheat sheet', 'demo/notebook/cheatsheet', `document.querySelector('.sheet .wiki-md') && /updated (today|yesterday|\\d+ days ago)/.test(document.querySelector('.cs-at')?.textContent)`],
    ['notebook progress', 'demo/notebook/progress', `document.querySelectorAll('.ov-grid > .group').length >= 3 && document.querySelector('.ov-big') && document.querySelectorAll('.tile').length > 2 && document.querySelector('.stats svg')`],
    ['notebook you (learner model)', 'demo/notebook/you', `document.querySelectorAll('.note-row').length >= 3 && /Synthetic fixture profile|fictional learner/.test(document.querySelector('.view-body').innerText)`],
    ['skill tree', 'demo/tree', `document.querySelectorAll('.tree-node').length >= 12 && document.querySelectorAll('svg path').length > 5`],
    ['skill tree, empty topic', 'cells/tree', `document.querySelector('#center')?.innerText.length > 0`],
    ['wiki glossary', 'demo/wiki/glossary', `document.querySelectorAll('.gl-row').length > 10`],
    ['wiki term with spaces', 'demo/wiki/term/learning%20rate', `document.querySelector('.title-block h2')?.textContent === 'learning rate'`],
    ['notebook skills', 'demo/notebook/skills', `document.querySelectorAll('.wsk').length > 8`],
    ['notebook sessions', 'demo/notebook/sessions', `document.querySelectorAll('.sess').length >= 3`],
    ['notebook session reader', 'demo/notebook/session/2026-01-06', `document.querySelectorAll('.reader .msg').length > 5`],
    ['notebook tutor notes', 'demo/notebook/notes', `document.querySelector('.notes-md') && document.querySelector('.log-md')`],
    ['wiki pages', 'demo/wiki/pages', `document.querySelectorAll('.page-list:not(.term-pages) .page-row').length === 2 && document.querySelectorAll('.term-pages .page-row').length === 1`],
    ['wiki page', 'demo/wiki/page/residual-stream', `document.querySelector('.page-md h1')?.textContent.includes('layer by layer') && document.querySelector('.page-md .viz-residual .rs-sgrid')`],
    ['old stats address: the notebook\'s progress', 'demo/stats', `location.hash === '#/demo/notebook/progress' && document.querySelectorAll('.tile').length > 2 && document.querySelector('svg')`],
    ['empty topic (learn)', 'cells/learn', `document.querySelector('#center')?.innerText.length > 0`],
    ['empty topic (map)', 'cells/map', `document.querySelector('#center')?.innerText.length > 0`],
    ['empty topic (notebook progress)', 'cells/notebook/progress', `document.querySelector('#center')?.innerText.length > 0`],
  ]) {
    await test(`view: ${name}`, async () => {
      await page.nav(`${BASE}/#/${hash}`, 900);
      await page.waitFor(check, { timeout: 4000 });
      await page.shot('view-' + name.replace(/\W+/g, '-'));
    });
  }
  await test('Questions page: a kept question shows its chain of blocks with live levels and how many are in place; a level change moves it to "ready"; short answers and answered ones; asked along the way with replies, a filter, days that fold', async () => {
    const linalg = JSON.parse(fs.readFileSync(path.join(HOME, 'topics/demo/topic.json'), 'utf8')).foundations.find(x => x.id === 'linalg').level;
    const nf = path.join(HOME, 'topics/demo/notes.json'), notes0 = fs.readFileSync(nf, 'utf8');
    learn('level', 'demo', '@linalg', '1');
    try {
      const idOf = out => out.match(/added (n\d+)/)[1];
      const a = idOf(learn('note', 'question', '--topic', 'demo', '--needs', '1.1,@linalg', '--ref', '2026-01-05.11', 'Why does only the gap between two logits matter?'));
      const b = idOf(learn('note', 'question', '--topic', 'demo', '--needs', '1.1,1.2,1.3', '--short', 'merges of the most frequent pairs, see [BPE](term:BPE)', '--answer', '2026-01-05.5', '--remark', 'the full story is chapter 1', 'How is the vocabulary chosen in the first place?'));
      const c = idOf(learn('note', 'question', '--topic', 'demo', '--ref', '2026-01-06.15', '--by', '2026-01-06.17', '--short', 'no: each head has its own pattern', 'Are more heads just faster?'));
      await page.nav(`${BASE}/#/demo/wiki/questions`, 900);
      await page.waitFor(`document.querySelectorAll('.q-card').length === 3 && document.querySelector('.views a.on')?.dataset.view === 'questions'`, { timeout: 4000 });
      const card = id => `document.querySelector('.q-card[data-id="${id}"]')`;
      const A = await page.eval(`(() => { const c = ${card(a)}; return { cls: c.className, sec: c.closest('.q-sec')?.querySelector('.gl-letter').textContent, text: c.innerText, pips: c.querySelectorAll('.q-pips i').length, on: c.querySelectorAll('.q-pips i.on').length, blocks: [...c.querySelectorAll('.q-block')].map(x => x.querySelector('.lv').textContent + (x.classList.contains('met') ? '+' : '-')).join(' ') }; })()`);
      assert(/qs-waiting/.test(A.cls) && /^Waiting for building blocks/.test(A.sec) && /1 of 2 building blocks in place/.test(A.text) && A.pips === 2 && A.on === 1 && A.blocks === '2+ 1-' && /asked Jan 5/.test(A.text), JSON.stringify(A));
      const B = await page.eval(`(() => { const c = ${card(b)}; return { cls: c.className, sec: c.closest('.q-sec')?.querySelector('.gl-letter').textContent, text: c.innerText, term: !!c.querySelector('.q-short [data-ref="term"], .q-short .ref-term, .q-short .term') }; })()`);
      assert(/qs-short/.test(B.cls) && /^Answered in short/.test(B.sec) && /1 of 3 building blocks in place/.test(B.text) && /In short\s*merges of the most frequent pairs/i.test(B.text) && /the full story is chapter 1/.test(B.text), JSON.stringify(B));
      const C = await page.eval(`(() => { const c = ${card(c)}; return { cls: c.className, done: !!c.closest('.q-done'), text: c.textContent }; })()`);
      assert(/qs-answered/.test(C.cls) && C.done && /no: each head has its own pattern/.test(C.text) && /the answer/.test(C.text), JSON.stringify(C));
      await page.shot('questions');
      // the distance is computed: the level changes, the page follows (no hand-kept "how far")
      learn('level', 'demo', '@linalg', '3');
      await page.waitFor(`${card(a)}?.classList.contains('qs-ready') && /both building blocks in place/.test(${card(a)}.innerText) && /^Ready to be answered/.test(${card(a)}.closest('.q-sec').querySelector('.gl-letter').textContent) && ${card(a)}.querySelectorAll('.q-pips i.on').length === 2`, { timeout: 5000 });
      // where it was asked opens that message beside the page
      await page.eval(`${card(a)}.querySelector('.q-asked .q-link').click()`);
      await page.waitFor(`/Adding 5 makes every number bigger/.test(document.querySelector('#dock')?.innerText || '')`, { timeout: 3000 });
      // asked along the way: the Ask and the questions inside answers, each with its reply; the noted ones are not repeated
      const rows = await page.eval(`[...document.querySelectorAll('.aq-row')].map(r => ({ id: r.dataset.id, kind: r.className, text: r.querySelector('.aq-text').textContent, reply: !!r.querySelector('.aq-reply') }))`);
      const row = id => rows.find(r => r.id === id);
      assert(row('2026-01-08.12') && /aq-ask/.test(row('2026-01-08.12').kind) && /What is that, briefly\?/.test(row('2026-01-08.12').text) && row('2026-01-08.12').reply, JSON.stringify(rows));
      assert(row('2026-01-05.8') && /aq-answer/.test(row('2026-01-05.8').kind) && row('2026-01-05.8').text.trim() === 'So the logit is basically already the probability?', JSON.stringify(row('2026-01-05.8')));
      assert(!row('2026-01-05.11') && !row('2026-01-06.15'), 'a message a kept question points to is not repeated below');
      assert(!rows.some(r => /shorter explanations|skip the recap/.test(r.text)), 'no instruction lines: ' + JSON.stringify(rows.map(r => r.text)));
      await page.eval(`document.querySelector('.aq-row[data-id="2026-01-08.12"] .aq-reply').click()`);
      await page.waitFor(`/Short version, since it.s on the list for later/.test(document.querySelector('#dock')?.innerText || '')`, { timeout: 3000 });
      // older days are folded (the latest two are open); the filter looks through all of them
      const days = await page.eval(`[...document.querySelectorAll('.aq-day')].map(d => d.open)`);
      assert(days.length >= 3 && days[0] && days[1] && !days.at(-1), 'days: ' + JSON.stringify(days));
      await page.click('#askedFilter'); await page.type('probability');
      await page.waitFor(`document.querySelectorAll('.aq-day:not(.aq-inreply) .aq-row').length === 1 && document.querySelector('.aq-row').dataset.id === '2026-01-05.8' && document.querySelector('.aq-day').open`, { timeout: 3000 });
      await page.eval(`(() => { const q = document.querySelector('#askedFilter'); q.value = ''; q.dispatchEvent(new Event('input')); document.querySelector('.view-body').scrollTop = 0; })()`);
      await page.shot('questions-ready');
      await page.dark(false); await sleep(250);
      await page.shot('questions-light');
      await page.dark(true);
      await page.size(760, 900); await sleep(300);
      const fits = await page.eval(`[...document.querySelectorAll('.q-card, .aq-row')].every(c => c.scrollWidth <= c.clientWidth + 1)`);
      await page.shot('questions-narrow');
      await page.size(1400, 900); await sleep(200);
      assert(fits, 'a card or row is wider than a narrow window');
      // the You page keeps to the tutor's notes; the questions have their own page
      await page.nav(`${BASE}/#/demo/wiki/you`, 900);
      await page.waitFor(`document.querySelectorAll('.note-row').length >= 3`, { timeout: 4000 });
      assert(!await page.eval(`/Why does only the gap/.test(document.querySelector('.view-body').innerText)`), 'questions repeated on the You page');
    } finally { fs.writeFileSync(nf, notes0); learn('level', 'demo', '@linalg', String(linalg)); }
    await page.nav(`${BASE}/#/demo/wiki/questions`, 900);
    await page.waitFor(`/No questions kept yet/.test(document.querySelector('.view-body')?.innerText || '') && document.querySelectorAll('.aq-row').length >= 5`, { timeout: 4000 });
  });
  await test('a question of their own, added on the Questions page: on the list at once (not a message, nothing queued); a repeat is kept once; the tutor is shown it once, after its next message (wait) or in resume, as low priority', async () => {
    const nf = path.join(HOME, 'topics/demo/notes.json'), notes0 = fs.readFileSync(nf, 'utf8');
    const inbox = () => { try { return fs.readdirSync(path.join(HOME, 'state/inbox')).length; } catch { return 0; } };
    const j0 = journal().length, q0 = inbox();
    try {
      await page.nav(`${BASE}/#/demo/questions`, 900);
      await page.waitFor(`document.querySelector('#qAdd')`, { timeout: 4000 });
      await page.click('#qAdd'); await page.type('Could a model learn its own tokenizer?');
      await page.key('Enter');
      const got = await page.waitFor(`(() => { const c = [...document.querySelectorAll('.q-card')].find(c => /learn its own tokenizer/.test(c.innerText)); return c && { id: c.dataset.id, text: c.innerText,
        said: document.querySelector('.q-add-said')?.textContent, box: document.querySelector('#qAdd').value }; })()`, { timeout: 4000 });
      assert(/added here/.test(got.text) && /new: the tutor sees it with your next message/.test(got.text) && /^Kept\./.test(got.said) && got.box === '', 'on the list: ' + JSON.stringify(got));
      const n = JSON.parse(fs.readFileSync(nf, 'utf8')).items.find(x => x.id === got.id);
      assert(n && n.kind === 'question' && n.own === true && !n.told && n.status === 'open' && !n.ref, 'a noted question of their own: ' + JSON.stringify(n));
      assert(journal().length === j0 && inbox() === q0, 'not a message: nothing journaled or queued');
      await page.shot('questions-add-dark');
      await page.dark(false); await sleep(250); await page.shot('questions-add-light'); await page.dark(true);
      // the browser retrying the same question: kept once; an empty one is refused
      const again = await api('/api/question', { topic: 'demo', text: 'Could a model learn its own tokenizer?' });
      assert(again.again && again.note.id === got.id && JSON.parse(fs.readFileSync(nf, 'utf8')).items.filter(x => x.own).length === 1, 'kept twice: ' + JSON.stringify(again));
      await api('/api/question', { topic: 'demo', text: ' ' }).then(() => assert(false, 'an empty question was kept'), e => assert(/Write the question first/.test(e.message), e.message));
      // resume outside a tutor session shows it and leaves it for the tutor
      let r = learn('resume', 'demo');
      assert(new RegExp(`## New: a question the learner added on the Questions page \\(low priority[^\\n]*\\n  ${got.id} "Could a model learn its own tokenizer\\?"`).test(r) && /take each up when the lesson reaches it or in a pause/.test(r), 'resume: ' + r.slice(0, 3000));
      assert(new RegExp(`${got.id} \\[needs not named\\] Could a model[^\\n]*\\(added on the Questions page\\)`).test(r), 'in the list of questions: ' + r);
      assert(!JSON.parse(fs.readFileSync(nf, 'utf8')).items.find(x => x.id === got.id).told, 'resume outside the tutor session marked it told');
      // the tutor's next wait: the message first, then the question, once
      const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-ownq-'));
      fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
      const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[341], LEARN_SESSION: 'ownq-session' };
      const enqueue = (id, text) => execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`,
        JSON.stringify({ id, topic: 'demo', role: 'user', kind: 'ask', text, ts: new Date().toISOString() })], { env: cenv });
      const wait = () => spawnSync(process.execPath, [BIN, 'wait'], { env: cenv, encoding: 'utf8', timeout: 20000 });
      try {
        fs.mkdirSync(path.join(copy, 'state'), { recursive: true });
        fs.writeFileSync(path.join(copy, 'state/session.json'), JSON.stringify({ id: 'ownq-session', topic: 'demo', kind: 'fresh', startedAt: new Date(Date.now() - 600e3).toISOString(), launcherPid: 0 }));
        enqueue('ownq-1', 'a lesson message');
        r = wait();
        assert(r.status === 0 && /── A QUESTION THE LEARNER ADDED ON THE QUESTIONS PAGE \(low priority: reply to the above first; no need to answer now\) ──/.test(r.stdout) && r.stdout.includes(`${got.id} "Could a model learn its own tokenizer?"`)
          && r.stdout.indexOf('a lesson message') < r.stdout.indexOf('THE LEARNER ADDED'), 'wait: ' + r.stdout + r.stderr);
        assert(JSON.parse(fs.readFileSync(path.join(copy, 'topics/demo/notes.json'), 'utf8')).items.find(x => x.id === got.id).told === true, 'told is recorded');
        enqueue('ownq-2', 'another one');
        r = wait();
        assert(/another one/.test(r.stdout) && !/THE LEARNER ADDED/.test(r.stdout), 'said twice: ' + r.stdout);
        const r2 = spawnSync(process.execPath, [BIN, 'resume', 'demo'], { env: cenv, encoding: 'utf8' }).stdout;
        assert(!/## New: a question the learner added/.test(r2) && /\(added on the Questions page\)/.test(r2), 'resume after it was told: ' + r2.slice(0, 2000));
      } finally { fs.rmSync(copy, { recursive: true, force: true }); }
      // once told, the card no longer says "new"
      const nn = JSON.parse(fs.readFileSync(nf, 'utf8')); nn.items.find(x => x.id === got.id).told = true; fs.writeFileSync(nf, JSON.stringify(nn, null, 2));
      await page.waitFor(`(() => { const c = document.querySelector('.q-card[data-id="${got.id}"]'); return c && /what it needs first isn.t named yet/.test(c.innerText) && !/new: the tutor/.test(c.innerText); })()`, { timeout: 5000 });
    } finally { fs.writeFileSync(nf, notes0); }
  });
  await test('wiki You: the knowledge pill shows and copies', async () => {
    await page.nav(`${BASE}/#/demo/wiki/you`, 900);
    await page.waitFor(`document.querySelector('#pillShow')`, { timeout: 4000 });
    await page.click('#pillShow');
    await page.waitFor(`/^What I understand: How LLMs work/.test(document.querySelector('.pill-text h1')?.textContent || '')`, { timeout: 4000 });
    await page.eval(`document.querySelector('.pill-text').scrollIntoView()`);
    await page.shot('wiki-you-pill');
  });
  await test('your instructions to every tutor: edited on the Tell page, saved into profile.md "In my own words" (rest kept), shown on the You page, the running tutor is told once, with its next message', async () => {
    const env = { ...ENV, LEARN_SESSION: 'instr-test-session' };
    const node = code => execFileSync(process.execPath, ['-e', code], { env, cwd: CODE, encoding: 'utf8' });
    node(`require('./app/session').markInstructionsSeen('instr-test-session')`);
    await page.nav(`${BASE}/#/demo/wiki/you`, 900);
    await page.waitFor(`document.querySelector('#instrEdit')`, { timeout: 4000 });
    await page.click('#instrEdit');
    await page.waitFor(`location.hash === '#/demo/system/instructions' && document.querySelector('#instrBox') && document.querySelector('#instrSave').disabled`, { timeout: 4000 });
    await page.eval(`document.querySelector('#instrBox').value = ''`);
    await page.click('#instrBox'); await page.type('Be direct.\n\nNo softening.');
    await page.click('#instrSave');
    await page.waitFor(`/Saved/.test(document.querySelector('.tell-note.ok')?.textContent || '') && document.querySelector('#instrSave').disabled`, { timeout: 4000 });
    await page.shot('tell-instructions');
    await page.nav(`${BASE}/#/demo/wiki/you`, 900);
    await page.waitFor(`/No softening/.test(document.querySelector('.instr')?.innerText || '')`, { timeout: 4000 });
    const prof = fs.readFileSync(path.join(HOME, 'learner/profile.md'), 'utf8');
    assert(/## In my own words \(authoritative\)\n\nWritten by the learner\.[^\n]*\n\n> Be direct\.\n>\n> No softening\.\n/.test(prof), prof);
    assert(prof.startsWith('# Learner profile') && /## Background[\s\S]*## How I like to learn[\s\S]*Dark theme/.test(prof), 'rest of the profile lost: ' + prof);
    assert(!/In my own words|No softening/.test(await page.eval(`[...document.querySelectorAll('.sheet')].find(s => /How you like to learn/.test(s.innerText))?.innerText || ''`)), 'shown twice');
    const told = node(`process.stdout.write(String(require('./app/session').instructionsChanged('instr-test-session')))`);
    assert(/Be direct\.\n\nNo softening\./.test(told), 'not told: ' + told);
    assert(node(`process.stdout.write(String(require('./app/session').instructionsChanged('instr-test-session')))`) === 'null', 'told twice');
    // a draft survives a reload; Revert drops it
    await page.nav(`${BASE}/#/demo/tell/instructions`, 900);
    await page.click('#instrBox'); await page.type(' DRAFT');
    await page.nav(`${BASE}/#/demo/tell/instructions`, 900);
    await page.waitFor(`/DRAFT/.test(document.querySelector('#instrBox')?.value || '') && !document.querySelector('#instrSave').disabled`, { timeout: 4000 });
    await page.click('#instrRevert');
    assert(await page.eval(`!/DRAFT/.test(document.querySelector('#instrBox').value) && localStorage['learn:draft:instructions'] === 'null'`), 'revert');
    assert(!/DRAFT/.test(fs.readFileSync(path.join(HOME, 'learner/profile.md'), 'utf8')), 'reverted draft saved');
  });
  await test('viz residual: steps through, maths from the weights, edits recompute', async () => {
    await page.nav(`${BASE}/#/demo/wiki/page/residual-stream`, 900);
    const V = `document.querySelector('.page-md .viz-residual')`;
    await page.waitFor(`${V}?.querySelector('.rs-sgrid')`, { timeout: 4000 });
    assert(!(await page.eval(`!!${V}.querySelector('.viz-err-msg')`)), await page.eval(`${V}.innerText.slice(0, 300)`));
    // stream cell: token j at stage sg (9 stages per token row) -> its 4 numbers
    const cell = (sg, j) => page.eval(`${V}.querySelectorAll('.rs-vec')[${j * 9 + sg}].innerText.split(/\\s+/).join(' ').replace(/−/g, '-')`);
    assert(await page.eval(`${V}.querySelectorAll('.rs-chip').length`) === 23, 'step count');
    assert(await cell(0, 2) === '0 0.50 1 0', 'x0 bank: ' + await cell(0, 2));
    assert(await cell(8, 2) === '0.53 0.58 1 1.12', 'x2 bank: ' + await cell(8, 2));
    assert(await page.eval(`${V}.querySelectorAll('.rs-stg.future').length`) === 8, 'later stages not marked as future');
    await page.shot('viz-residual-embed');
    // jump to layer 2, weighted sum: reads x(1) of the, river, bank; detail shows A·V
    await page.eval(`[...${V}.querySelectorAll('.rs-chip')].filter(c => c.textContent.includes('Σ'))[1].click()`);
    const r = await page.eval(`({ where: ${V}.querySelector('.rs-where').innerText, reads: [...new Set([...${V}.querySelectorAll('.rs-vec')].map((v, i) => v.classList.contains('read') ? i % 9 : null).filter(x => x != null))],
      mats: [...${V}.querySelectorAll('.rs-detail .mx-name')].map(n => n.textContent), on: ${V}.querySelectorAll('.rs-detail tr.rs-on').length,
      kx: getComputedStyle(${V}.querySelector('.rs-detail .rs-m')).getPropertyValue('--c') })`);
    assert(/Layer 2/.test(r.where) && /Weighted sum/.test(r.where), r.where);
    assert(r.reads.join() === '4', 'layer 2 should read x(1): ' + r.reads);
    assert(r.mats.length === 3 && r.on >= 3, JSON.stringify(r));
    await page.shot('viz-residual-L2-mix');
    // keyboard: ← goes back one step
    await page.eval(`${V}.focus()`); await page.key('ArrowLeft'); await sleep(100);
    assert(/Softmax/.test(await page.eval(`${V}.querySelector('.rs-where').innerText`)), 'ArrowLeft');
    // edit: river's water → 0 changes bank's layer-2 output (it read river's layer-1 x)
    await page.eval(`[...${V}.querySelectorAll('.rs-toks button')].find(b => b.textContent === 'river').click()`);
    await page.eval(`(() => { const i = ${V}.querySelector('.rs-sliders input'); i.value = '0'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(100);
    assert(await cell(0, 1) === '0 0 1 0', 'river x0 after edit: ' + await cell(0, 1));
    assert(await cell(8, 2) !== '0.53 0.58 1 1.12' && await page.eval(`${V}.querySelectorAll('.rs-n.chg').length`) > 10, 'bank did not change: ' + await cell(8, 2));
    await page.shot('viz-residual-edited');
    await page.eval(`${V}.querySelector('.rs-tw-h .btn').click()`);
    assert(await cell(8, 2) === '0.53 0.58 1 1.12' && !(await page.eval(`${V}.querySelectorAll('.rs-n.chg').length`)), 'reset');
    // linked highlight: hovering a token header lights that token's rows in the matrices
    await page.hover(`.page-md .viz-residual .rs-tokl[data-k="river"]`, 200);
    assert(await page.eval(`${V}.querySelectorAll('.rs-detail .hl').length`) > 2, 'no linked highlight');
    await page.mouse('mouseMoved', 5, 5);
    // the skill page links back to the page
    await page.nav(`${BASE}/#/demo/wiki/skill/4.1`, 900);
    await page.waitFor(`[...document.querySelectorAll('.sheet .chip-btn')].some(b => b.textContent.includes('layer by layer'))`, { timeout: 3000 });
  });
  await test('Questions in the top bar: a button like the other views, with the count of kept questions still open; 6 opens it; the old wiki link leads there; the bar fits a narrow window', async () => {
    const nf = path.join(HOME, 'topics/demo/notes.json'), notes0 = fs.readFileSync(nf, 'utf8');
    const btn = `document.querySelector('.views a[data-view="questions"]')`;
    try {
      await page.nav(`${BASE}/#/demo/learn`, 900);
      assert(await page.eval(`!!${btn} && !${btn}.querySelector('.count')`), 'the button is there, with no count while nothing is kept');
      learn('note', 'question', '--topic', 'demo', '--needs', '1.1', 'Why does only the gap between two logits matter?');
      await page.waitFor(`${btn}.querySelector('.count')?.textContent === '1'`, { timeout: 5000 });
      await page.eval(`${btn}.click()`);
      await page.waitFor(`location.hash === '#/demo/questions' && ${btn}.classList.contains('on') && document.querySelectorAll('.q-card').length === 1 && !document.querySelector('.views a[data-view="wiki"]').classList.contains('on')`, { timeout: 4000 });
      await page.eval(`document.querySelector('.views a[data-view="notebook"]').click()`);
      await page.waitFor(`/^#\\/demo\\/notebook/.test(location.hash) && document.querySelector('.views a[data-view="notebook"]').classList.contains('on')`, { timeout: 3000 });
      await page.eval(`document.activeElement?.blur()`);
      await page.key('6');
      await page.waitFor(`location.hash === '#/demo/questions' && document.querySelectorAll('.q-card').length === 1`, { timeout: 3000 });
      // the wiki no longer has the tab; its old address, and so wiki:questions links, lead to the view
      await page.nav(`${BASE}/#/demo/wiki/questions`, 700);
      await page.waitFor(`location.hash === '#/demo/questions' && ${btn}.classList.contains('on') && document.querySelectorAll('.q-card').length === 1`, { timeout: 4000 });
      await page.nav(`${BASE}/#/demo/wiki`, 700);
      assert(await page.eval(`![...document.querySelectorAll('.tab')].some(t => t.textContent === 'Questions')`), 'the wiki still has a Questions tab');
      // a narrow window: every control of the bar is inside it, nothing is clipped or wraps
      for (const w of [1100, 900]) {
        await page.size(w, 800); await sleep(300);
        const bar = await page.eval(`(() => { const t = document.querySelector('.toolbar'), W = window.innerWidth; return { over: t.scrollWidth > t.clientWidth + 1, out: [...t.children].filter(c => c.offsetParent && (c.getBoundingClientRect().right > W + 1 || c.getBoundingClientRect().left < -1)).map(c => c.id || c.className), h: t.offsetHeight, wrap: [...document.querySelectorAll('.views a')].some(b => b.offsetHeight > 30) }; })()`);
        await page.shot('toolbar-' + w);
        assert(!bar.over && !bar.out.length && bar.h <= 48 && !bar.wrap, `the bar at ${w}px: ` + JSON.stringify(bar));
      }
      await page.dark(false); await sleep(200); await page.shot('toolbar-900-light'); await page.dark(true);
    } finally { await page.size(1400, 900); fs.writeFileSync(nf, notes0); }
    await page.waitFor(`!${btn}.querySelector('.count')`, { timeout: 5000 });
  });
  await test('search finds terms and messages', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 1000);
    await page.eval(`document.querySelector('#searchBtn').click()`);
    await page.type('softmax');
    const n = await page.waitFor(`document.querySelectorAll('.sr').length`);
    assert(n > 3, 'results ' + n);
    // a term's letters find it (#165): "gd" -> gradient descent (no such alias)
    await page.eval(`(() => { const i = document.activeElement; i.value = 'gd'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const firstHit = await page.waitFor(`(() => { const s = [...document.querySelectorAll('.sr')].find(s => /gradient descent/.test(s.textContent)); return s && s.textContent; })()`, { timeout: 3000 });
    assert(firstHit, 'no term for its letters');
    await page.key('Escape');
  });
  await test('search finds something I asked, vaguely remembered: scopes with counts, my message matched together with its reply, other word forms and a typo below the words as typed, newest first; a result says who, when, which thread and how the reply begins; picking it shows the exchange in its thread; fast on a long journal; the Questions filter matches the same way', async () => {
    // the matching itself (web/js/find.js)
    const { finder, stem, excerpt } = await import('../web/js/find.js');
    assert(['stops', 'stopped', 'stopping'].every(w => stem(w) === 'stop') && stem('normalization') === stem('normalized') && stem('applies') === stem('apply') && stem('gas') === 'gas', 'stems: ' + ['stopped', 'normalization', 'applies'].map(stem));
    const texts = ['would sampling keep working once the temperature drops to zero?', 'at temperature zero the randomness stops: greedy decoding.', 'layers and gradients'];
    const F = finder('whether sampling still works after temperature stopped', texts);
    assert(F.rank(texts[0]) === 1 && F.rank(texts[0] + '\n' + texts[1]) === 2 && F.rank(texts[2]) === 0 && finder('sampling zero', texts).rank(texts[0]) === 3, 'tiers: ' + [F.rank(texts[0]), F.rank(texts[0] + '\n' + texts[1]), F.rank(texts[2])]);
    assert(finder('temprature', texts).rank(texts[1]) === 2 && finder('temprature', texts).needles(texts[1]).includes('temperature') && finder('xylophone', texts).rank(texts[1]) === 0, 'a typo finds the word the journal has');
    const ex = excerpt('At temperature zero the randomness stops: greedy decoding.', F.needles(texts[1]));
    assert(ex.marks.map(([a, b]) => ex.text.slice(a, b)).join('|') === 'temperature|stops', 'marks: ' + JSON.stringify(ex));

    // a long journal with two threads: the exchange is old, in thread b, under 3000 later messages
    const T = path.join(HOME, 'topics/findme');
    fs.cpSync(path.join(HOME, 'topics/cells'), T, { recursive: true });
    fs.rmSync(path.join(T, 'journal'), { recursive: true, force: true }); fs.mkdirSync(path.join(T, 'journal'));
    const J = []; let n = 0;
    const add = (day, x) => { const i = ++n; J.push({ id: `${day}.${i}`, ts: `${day}T10:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`, ...x }); return J.at(-1).id; };
    add('2026-02-01', { role: 'system', kind: 'session', text: 'Session started' });
    add('2026-02-01', { role: 'system', kind: 'tracks', open: true, titles: { a: 'Lesson', b: 'Review' } });
    const q0 = add('2026-02-01', { role: 'tutor', kind: 'message', track: 'b', text: 'Sampling picks the next token from the softmax output.\n\n:::question\nWhat does a low temperature do?\n:::', question: true });
    const mine = add('2026-02-01', { role: 'user', kind: 'ask', track: 'b', text: 'Would sampling keep working once the temperature drops to zero?' });
    add('2026-02-01', { role: 'tutor', kind: 'message', track: 'a', text: 'Meanwhile in the lesson thread: membranes are **lipid bilayers**.' });
    const reply = add('2026-02-01', { role: 'tutor', kind: 'message', track: 'b', replyTo: mine, text: 'It does, in a way: at temperature zero the randomness stops and you get **greedy decoding**, always the top logit.' });
    const exact = add('2026-02-01', { role: 'user', kind: 'answer', track: 'b', replyTo: q0, text: 'A low temperature sharpens the distribution, sampling gets predictable.' });
    add('2026-02-01', { role: 'tutor', kind: 'message', track: 'b', replyTo: exact, text: 'Right. Next: organelles.' });
    n = 0;
    for (let i = 0; i < 1500; i++) {
      const u = add('2026-02-02', { role: 'user', kind: 'answer', track: 'a', text: `Filler answer ${i}: the organelle number ${i} has a membrane and a job, I think it is transport. `.repeat(4) + (i % 300 ? '' : 'Is that the whole job?') });
      add('2026-02-02', { role: 'tutor', kind: 'message', track: 'a', replyTo: u, text: `Filler reply ${i}: yes, vesicles carry cargo between compartments; kinesin walks along microtubules. `.repeat(8) });
    }
    for (const day of ['2026-02-01', '2026-02-02']) fs.writeFileSync(path.join(T, 'journal', day + '.jsonl'), J.filter(e => e.id.startsWith(day)).map(e => JSON.stringify(e)).join('\n') + '\n');
    const typeIn = text => page.eval(`(() => { const i = document.querySelector('.search-input'); i.value = ${JSON.stringify(text)}; const t0 = performance.now(); i.dispatchEvent(new Event('input')); return performance.now() - t0; })()`);
    const rows = () => page.eval(`[...document.querySelectorAll('.sr')].map(r => ({ id: r.dataset.id, type: r.dataset.type, text: r.innerText, marks: [...r.querySelectorAll('mark')].map(m => m.textContent), loose: !!r.querySelector('.sr-loose') }))`);
    const scopes = () => page.eval(`Object.fromEntries([...document.querySelectorAll('.search-scope button')].map(b => [b.dataset.scope, (b.classList.contains('on') ? '*' : '') + (b.querySelector('.count')?.textContent ?? '')]))`);
    try {
      await until(async () => (await api('/api/topics')).some(t => t.slug === 'findme'), 'the server lists the topic');
      await page.nav(`${BASE}/?find#/findme/learn`, 1500);
      await page.waitFor(`document.querySelectorAll('.thread .msg').length > 3`, { timeout: 8000 });
      await page.key('/');
      await page.waitFor(`document.activeElement?.classList.contains('search-input')`, { timeout: 3000 });
      // the words as typed: one message has them all; the scopes say how many each holds
      await typeIn('sampling temperature');
      let r = await rows(), s = await scopes();
      assert(s.all.startsWith('*') && s.msgs === '3' && s.mine === '2', 'scopes: ' + JSON.stringify(s));
      assert(r.filter(x => x.type === 'msg').map(x => x.id).join() === [exact, mine, q0].join() && !r[0].loose, 'as typed, newest first: ' + JSON.stringify(r.map(x => x.id)));
      // what is remembered: the subject, in today's words. Tab: "What I wrote", matched with the reply
      await typeIn('whether sampling still works after temperature stopped');
      await page.key('Tab'); await page.key('Tab');
      await page.waitFor(`document.querySelector('.search-scope button.on')?.dataset.scope === 'mine' && document.querySelectorAll('.sr').length >= 1`, { timeout: 3000 });
      r = await rows();
      const top = r[0];
      assert(top.id === mine && top.loose && /You asked · .*Feb 1.* · thread B/.test(top.text) && /Would sampling keep working once the temperature drops to zero\?/.test(top.text) && /↳ Tutor: .*the randomness stops/.test(top.text)
        && ['sampling', 'working', 'temperature', 'stops'].every(w => top.marks.includes(w)), 'the exchange, recognisable: ' + JSON.stringify(top));
      assert(r.every(x => x.type === 'msg'), 'only messages in this scope');
      await page.shot('search-mine');
      await page.dark(false); await sleep(200); await page.shot('search-mine-light'); await page.dark(true);
      // a typo, and the speed over 3000 messages (every keystroke runs this)
      const ms = [await typeIn('temprature zero'), await typeIn('organelle transport vesicles'), await typeIn('whether sampling still works after temperature stopped')];
      assert(Math.max(...ms) < 400, 'a search took too long: ' + ms.map(Math.round) + ' ms');
      await typeIn('temprature zero');
      r = await rows();
      assert(r[0]?.id === mine && r[0].marks.includes('temperature'), 'a typo: ' + JSON.stringify(r[0]));
      // nothing typed: the latest of what I wrote, to browse
      await typeIn('');
      r = await rows();
      assert(r.length === 60 && /Filler answer 1499/.test(r[0].text) && /The latest 60 of 1502/.test(await page.eval(`document.querySelector('.search-results').innerText`)), 'browse: ' + r.length + ' ' + r[0]?.text);
      // picking it shows the exchange in the conversation: its thread, the question, the reply after it
      await typeIn('sampling still works after temperature stopped');
      await page.key('Enter');
      await page.waitFor(`location.hash === '#/findme/learn/m/${mine}' && !document.querySelector('.search-overlay') && document.getElementById('m-${mine}')?.classList.contains('flash')`, { timeout: 5000 });
      await sleep(900);
      const seen = await page.eval(`(() => { const sc = document.querySelector('#threadScroll').getBoundingClientRect(), m = document.getElementById('m-${mine}'), re = document.getElementById('m-${reply}'), b = m.getBoundingClientRect();
        return { inView: b.top >= sc.top - 1 && b.bottom <= sc.bottom + 1, replyNext: !!re && !!(m.compareDocumentPosition(re) & Node.DOCUMENT_POSITION_FOLLOWING), replyTop: re?.getBoundingClientRect().top < sc.bottom, track: JSON.parse(localStorage['learn:track:findme'] || 'null') }; })()`);
      assert(seen.inView && seen.replyNext && seen.replyTop && seen.track === 'b', 'the exchange on screen: ' + JSON.stringify(seen));
      await page.shot('search-revealed');
      // Shift+Enter keeps the page and opens the message beside it
      await page.nav(`${BASE}/?find#/findme/notebook/progress`, 1200);
      await page.key('/'); await page.waitFor(`!!document.querySelector('.search-input')`, { timeout: 3000 });
      await typeIn('greedy decoding');
      await page.eval(`document.querySelector('.search-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }))`);
      await page.waitFor(`location.hash === '#/findme/notebook/progress' && /greedy decoding/.test(document.querySelector('#dock')?.innerText || '')`, { timeout: 3000 });
      // the Questions page: its filter finds the question by the reply's words and other forms, and offers the wider search
      await page.nav(`${BASE}/?find#/findme/questions`, 1200);
      await page.click('#askedFilter'); await page.type('randomness stopped');
      await page.waitFor(`document.querySelectorAll('.aq-row').length === 1 && document.querySelector('.aq-row').dataset.id === '${mine}' && /in the reply: .*randomness stops/.test(document.querySelector('.aq-found')?.textContent || '')`, { timeout: 3000 });
      await page.shot('questions-filter-reply');
      await page.eval(`(() => { const q = document.querySelector('#askedFilter'); q.value = 'sharpens distribution'; q.dispatchEvent(new Event('input')); })()`);
      await page.waitFor(`!!document.querySelector('#askedElsewhere')`, { timeout: 3000 });
      await page.eval(`document.querySelector('#askedElsewhere').click()`);
      await page.waitFor(`document.querySelector('.search-scope button.on')?.dataset.scope === 'mine' && document.querySelector('.search-input').value === 'sharpens distribution' && document.querySelector('.sr')?.dataset.id === '${exact}'`, { timeout: 3000 });
      await page.key('Escape');
    } finally {
      fs.rmSync(T, { recursive: true, force: true });
      await page.eval(`localStorage.removeItem('learn:track:findme'); localStorage.removeItem('learn:topic')`).catch(() => {});
      await until(async () => !(await api('/api/topics')).some(t => t.slug === 'findme'), 'the topic is gone');
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });

  console.log('\nGlossary & feedback');
  await test('term page: expansion with bold initials, parts listed and linked', async () => {
    await page.nav(`${BASE}/#/demo/wiki/term/BPE`, 900);
    const r = await page.waitFor(`(() => { const f = document.querySelector('.sheet .title-block .term-full'); return f && { text: f.textContent, strong: f.querySelectorAll('strong').length,
      parts: [...document.querySelectorAll('.sheet .parts .part .gl-term')].map(p => p.firstChild.textContent) }; })()`, { timeout: 4000 });
    assert(r.text === '— Byte-Pair Encoding' && r.strong === 3, JSON.stringify(r));
    assert(r.parts.join() === 'token,vocabulary,tokenizer', JSON.stringify(r.parts));
    await page.shot('term-full-parts');
    // (on a wiki page a part opens its page in the middle, as every term link there does: #154)
    await page.click('.sheet .parts .part');
    await page.waitFor(`document.querySelector('.sheet .title-block h2')?.textContent === 'token'`, { timeout: 3000 });
    assert(!(await page.eval(`!!document.querySelector('.sheet .term-full')`)), 'no expansion shown for a term without full:');
  });
  await test('tooltip: expansion in the header, parts open nested cards', async () => {
    await page.mouse('mouseMoved', 5, 5); await sleep(400);
    await page.eval(`document.querySelector('.sheet .title-block').append(Object.assign(document.createElement('span'), { className: 'term', id: 'zz-bpe', textContent: 'BPE' }))`);
    await page.eval(`document.querySelector('#zz-bpe').dataset.term = 'BPE'`);
    await page.hover('#zz-bpe', 700);
    const r = await page.waitFor(`(() => { const c = document.querySelector('.hovercard.on'); return c && { head: c.querySelector('.hc-head').textContent, parts: [...c.querySelectorAll('.hc-parts .ref-term')].map(b => b.dataset.id) }; })()`, { timeout: 2000 });
    assert(/BPE— Byte-Pair Encoding/.test(r.head) && r.parts.join() === 'token,vocabulary,tokenizer', JSON.stringify(r));
    await page.shot('tooltip-full-parts');
    await page.eval(`document.querySelector('.hovercard .hc-parts .ref-term').id = 'zz-part'`);
    await page.hover('#zz-part', 800);
    const heads = await page.eval(`[...document.querySelectorAll('.hovercard .hc-head b')].map(b => b.textContent)`);
    assert(heads.join() === 'BPE,token', 'nested card: ' + heads);
    await page.mouse('mouseMoved', 5, 5); await sleep(600);
  });
  // A topic that has grown: every list reaches all of its items. (Reported: the wiki's page list
  // stopped after a few, with no way to the rest.)
  const manyPages = async fn => {
    const T = path.join(HOME, 'topics/demo'), made = [];
    const put = (f, text) => { fs.writeFileSync(path.join(T, f), text); made.push(path.join(T, f)); };
    for (let i = 1; i <= 14; i++) put(`pages/zz-extra-${i}.md`, `# Extra page ${i}\n\nA made-up page, number ${i}, about [softmax](skill:${i % 2 ? '3.2' : '4.1'}).\n`);
    for (const t of ['token', 'vocabulary', 'tokenizer', 'special-tokens', 'logits', 'softmax', 'sampling', 'gradient']) put(`terms/${t}.md`, `What the learner knows about ${t}, in a sentence.\n`);
    // the server notices changed files a moment later: wait until it serves them, and afterwards until they're gone
    const served = async n => (await api('/api/topic/demo')).termPages.length === n;
    try { await until(() => served(9), 'the new pages are served'); await fn(); }
    finally { for (const f of made) fs.rmSync(f); await until(() => served(1), 'the extra pages are gone'); await page.size(1400, 900); }
  };
  await test('nothing is cut without a way to the rest: every page on the wiki\'s front page, all term pages one click away, every tab in reach on a laptop screen', async () => {
    await manyPages(async () => {
      await page.size(1280, 720);
      await page.nav(`${BASE}/#/demo/wiki`, 900);
      const r = await page.waitFor(`(() => { const v = document.querySelector('.view'); if (!v || !document.querySelector('.mp-contents')) return null; const box = v.getBoundingClientRect();
        return { pages: [...v.querySelectorAll('.view-body button, .view-body a')].filter(b => /^Extra page \\d+$/.test(b.textContent.trim())).length,
          tabs: [...v.querySelectorAll('.tab')].map(t => { const b = t.getBoundingClientRect(); return b.left >= box.left - 1 && b.right <= box.right + 1 && b.height > 10; }),
          all: [...v.querySelectorAll('.ov-all')].map(b => b.textContent) }; })()`, { timeout: 4000 });
      assert(r.pages === 14, 'every page is listed: ' + r.pages);
      assert(r.tabs.length === 3 && r.tabs.every(Boolean), 'a tab is outside the view: ' + r.tabs);
      await page.shot('wiki-home-many-pages');
      await page.eval(`[...document.querySelectorAll('.mp-links .btn')].find(b => /^Pages/.test(b.textContent)).click()`);
      const n = await page.waitFor(`location.hash.endsWith('/wiki/pages') && document.querySelectorAll('.term-pages .page-row').length`, { timeout: 3000 });
      assert(n === 9 && await page.eval(`document.querySelectorAll('.page-list:not(.term-pages) .page-row').length`) === 16, 'the Pages tab lists all: ' + n);
      // the last row can be scrolled to
      const last = await page.eval(`(() => { const rows = document.querySelectorAll('.term-pages .page-row'), l = rows[rows.length - 1]; l.scrollIntoView(); const b = l.getBoundingClientRect(), v = document.querySelector('.view-body').getBoundingClientRect(); return b.bottom <= v.bottom + 1 && b.top >= v.top - 1; })()`);
      assert(last, 'the last term page can\'t be scrolled into view');
    });
  });
  await test('the wiki is only the wiki, read in the middle: three tabs; a term or skill link on a wiki page opens its page there, not in the side panel; the rest is in the Notebook (key 5, last tab remembered), old wiki addresses lead there', async () => {
    await page.nav(`${BASE}/#/demo/wiki`, 900);
    assert((await page.waitFor(`[...document.querySelectorAll('.view .tab')].map(t => t.textContent)`)).join('|') === 'Main page|Pages|Glossary', 'wiki tabs');
    // a term linked in a term page's text: its page in the middle; the side panel unchanged
    await page.nav(`${BASE}/#/demo/wiki/term/temperature`, 900);
    const dock0 = await page.eval(`document.querySelector('#dock').innerText`);
    const to = await page.waitFor(`(() => { const t = document.querySelector('#center .term-md .term'); if (!t) return null; t.id = 'zz-wterm'; return t.dataset.term; })()`, { timeout: 4000 });
    await page.click('#zz-wterm', 400);
    await page.waitFor(`location.hash === '#/demo/wiki/term/' + encodeURIComponent(${JSON.stringify(to)}) && document.querySelector('#center .title-block h2')`, { timeout: 3000 });
    assert(await page.eval(`document.querySelector('#dock').innerText`) === dock0, 'the side panel changed');
    // the skill chip of a term page: the skill's page, in the middle
    await page.eval(`document.querySelector('#center .title-block .title-meta .chip-btn').click()`);
    await page.waitFor(`/^#\\/demo\\/wiki\\/skill\\//.test(location.hash) && document.querySelector('#center .title-block .sid')`, { timeout: 3000 });
    // the same link in the side panel stays in the side panel
    await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.eval(`(async () => { (await import('/js/panels.js')).openDock('term', 'temperature'); })()`);
    await page.waitFor(`document.querySelector('#dock .title-block h2')?.textContent === 'temperature'`, { timeout: 3000 });
    await page.eval(`document.querySelector('#dock .title-block .title-meta .chip-btn').click()`);
    await page.waitFor(`location.hash === '#/demo/learn' && document.querySelector('#dock .title-block .sid')`, { timeout: 3000 });
    // the Notebook: old addresses lead there; 5 opens it on the tab used last
    await page.nav(`${BASE}/#/demo/wiki/cheatsheet`, 900);
    await page.waitFor(`location.hash === '#/demo/notebook/cheatsheet' && document.querySelector('.view .tab.on')?.textContent === 'Cheat sheet' && document.querySelector('.views a[data-view="notebook"]').classList.contains('on')`, { timeout: 3000 });
    await page.nav(`${BASE}/#/demo/wiki/session/2026-01-06`, 900);
    await page.waitFor(`location.hash === '#/demo/notebook/session/2026-01-06' && document.querySelector('.view .tab.on')?.textContent === 'Sessions' && document.querySelectorAll('.reader .msg').length > 5`, { timeout: 3000 });
    await page.nav(`${BASE}/#/demo/notebook/you`, 900);
    await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.eval(`document.activeElement?.blur()`);
    await page.key('5');
    await page.waitFor(`location.hash === '#/demo/notebook' && document.querySelector('.view .tab.on')?.textContent === 'You'`, { timeout: 3000 });
    assert((await page.eval(`[...document.querySelectorAll('.view .tab')].map(t => t.textContent)`)).join('|') === 'Cheat sheet|Recaps|Progress|Skills|Sessions|You|Books|Tutor notes', 'notebook tabs');
    await page.shot('notebook');
    await page.nav(`${BASE}/#/demo/notebook/cheatsheet`, 900);
    await page.nav(`${BASE}/#/demo/learn`, 600);
  });
  await test('recaps (#210): the :::recap blocks of a topic by chapter, titled, with what was taught since; the Notebook lists them (newest open, older folded, chapters with none offer to ask) and resume says it per chapter in one line each', async () => {
    // the reader (web/js/recaps.js): own title, else the first line in plain words; a nested block and a fence stay in the body
    const code = "import('./web/js/recaps.js').then(R => { const b = R.recapBlocks(['x', ':::recap The pump so far', 'body [s](skill:4.2)', ':::note', 'n', ':::', '```', ':::', '```', 'end', ':::', '', ':::recap', '**Kept short** (a note)', ':::', ':::recap', '- [first](msg:1) item {{q|q}}', ':::'].join('\\n'));"
      + " const J = [{ id: 'a', ts: '1', role: 'tutor', kind: 'message', text: 'lesson', skills: ['1.1'] }, { id: 'b', ts: '2', role: 'tutor', kind: 'message', text: ':::recap One\\nx\\n:::', skills: ['1.2'] }, { id: 'c', ts: '3', role: 'tutor', kind: 'message', text: 'more', skills: ['1.3'] }, { id: 'd', ts: '4', role: 'tutor', kind: 'message', text: 'app talk :::recap', skills: ['2.1'], meta: true }, { id: 'e', ts: '5', role: 'tutor', kind: 'message', text: 'on 2', skills: ['2.1'] }];"
      + " const S = [{ id: '1', name: 'One', children: [{ id: '1.1' }, { id: '1.2' }, { id: '1.3' }] }, { id: '2', name: 'Two', children: [{ id: '2.1' }] }, { id: '3', name: 'Three' }];"
      + " const c = R.recapsByChapter(J, S, { skip: e => e.meta }).chapters.map(c => ({ id: c.id, n: c.recaps.length, lessons: c.lessons, since: c.since }));"
      + " process.stdout.write(JSON.stringify({ b: b.map(x => [x.title, x.links.join(), /:::note[\\s\\S]*```[\\s\\S]*end$/.test(x.body)]), c })); })";
    const u = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { cwd: CODE, encoding: 'utf8' }));
    assert(JSON.stringify(u.b) === JSON.stringify([['The pump so far', '4.2', true], ['Kept short', '', false], ['first item q', '', false]]), 'blocks: ' + JSON.stringify(u.b));
    assert(JSON.stringify(u.c) === JSON.stringify([{ id: '1', n: 1, lessons: 3, since: { n: 1, skills: ['1.3'] } }, { id: '2', n: 0, lessons: 1, since: { n: 1, skills: ['2.1'] } }]), 'chapters: ' + JSON.stringify(u.c));
    // resume: one line per chapter taught
    const r = learn('resume', 'demo'), sec = r.slice(r.indexOf('## Recaps by chapter'), r.indexOf('\n## ', r.indexOf('## Recaps by chapter') + 5));
    assert(/^  3 Next-token prediction: last 2026-01-05\.16 "Text → tokens → IDs; the ID is only a row number"; since: \d+ lessons? on 3\./m.test(sec)
      && /^  4 Attention: last 2026-01-06\.17 "Attention: q · k scores → softmax → weighted sum of v"; since: /m.test(sec)
      && /^  1 Tokenization: none yet; \d+ lessons? on [\d., ]*1\.1/m.test(sec) && sec.split('\n').length <= 8 && sec.length < 1200, sec);
    // the Notebook's tab: a sheet per chapter with recaps, in tree order, the newest whole; the rest offer to ask for one
    await page.nav(`${BASE}/#/demo/notebook/recaps`, 1200);
    const v = await page.waitFor(`(() => { const ch = [...document.querySelectorAll('.rc-chapter')]; if (ch.length < 2) return null;
      return { ch: ch.map(c => c.querySelector('.group-h .sid').textContent), open: ch.map(c => !!c.querySelector('.rc-open .rc-body .md li')), title: ch[1].querySelector('.rc-title').textContent,
        link: ch[0].querySelector('a.rc-from')?.getAttribute('href'), none: [...document.querySelectorAll('.rc-none .rc-row .sid')].map(x => x.textContent), ask: !!document.querySelector('.rc-none .rc-row .btn.writes') }; })()`, { timeout: 4000 });
    assert(v.ch.join() === '3,4' && v.open.every(Boolean) && v.title === '' && /#\/demo\/learn\/m\/2026-01-05\.16$/.test(v.link) && v.none.includes('1') && v.ask, JSON.stringify(v));   // (shown whole and untitled: its first line is the title)
    await page.shot('notebook-recaps');
    // a link chip in parentheses hugs them: its padding read as spaces, "( ↩ tokens , …)"
    const hug = await page.eval(`(() => { const a = [...document.querySelectorAll('.rc-chapter .ref-msg')].find(a => /\\($/.test(a.previousSibling?.textContent || '')); if (!a) return null;
      const c = getComputedStyle(a), r = document.createRange(), t = a.previousSibling; r.setStart(t, t.length - 1); r.setEnd(t, t.length);
      return { pad: parseFloat(c.paddingLeft) + parseFloat(c.paddingRight), gap: Math.round(a.getBoundingClientRect().left - r.getBoundingClientRect().right), before: getComputedStyle(a, '::before').content }; })()`);
    assert(hug && hug.pad <= 6 && hug.gap <= 1 && !/ "$/.test(hug.before), 'a link chip in parentheses: ' + JSON.stringify(hug));
    // a newer one with a title of its own: first, whole, titled; the older one folds under its first line
    execFileSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--skill', '1.1'], { env: ENV, stdio: 'pipe', input: ':::recap\n- The membrane is **two layers** of lipid.\n:::', encoding: 'utf8' });
    execFileSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--skill', '1.2'], { env: ENV, stdio: 'pipe', input: 'Where we are.\n\n:::recap Cell structure so far\n| part | does |\n|---|---|\n| membrane | keeps the inside in |\n:::', encoding: 'utf8' });
    await page.nav(`${BASE}/#/cells/notebook/recaps`, 1200);
    const w = await page.waitFor(`(() => { const c = document.querySelector('.rc-chapter'), it = c && [...c.querySelectorAll('.rc-item')]; if (!it || it.length < 2) return null;
      return { titles: it.map(x => x.querySelector('.rc-title').textContent), open: it[0].matches('.rc-open') && !!it[0].querySelector('table'), folded: it[1].matches('details') && !it[1].open, since: c.querySelector('.group-h .group-note').textContent, ask: !!c.querySelector('.group-h .btn') }; })()`, { timeout: 4000 });
    assert(w.titles.join('|') === 'Cell structure so far|The membrane is two layers of lipid' && w.open && w.folded && w.since === 'nothing taught since the last recap' && !w.ask, JSON.stringify(w));
    await page.dark(false); await sleep(250);
    await page.shot('notebook-recaps-light');
    await page.dark(true);
    // a narrow screen: nothing runs off it sideways (the chapter's band shortens its note, the tabs lose their icons)
    try {
      await page.size(380, 800); await sleep(500);
      const n = await page.eval(`({ wide: Math.max(...[...document.querySelectorAll('.rc-chapter, .rc-chapter .group-h, .view-bar .tabs')].map(e => e.scrollWidth - e.clientWidth)), icons: [...document.querySelectorAll('.view .tab .ico')].filter(i => i.checkVisibility()).length })`);
      assert(n.wide <= 1 && n.icons === 0, JSON.stringify(n));
      await page.shot('notebook-recaps-narrow');
      // every chapter's band laid out alike: the name on the first line, what was taught since on the second at its
      // left, the button to ask on that line at the right and on one line itself (it went by the text's length)
      await page.nav(`${BASE}/#/demo/notebook/recaps`, 1200);
      const bands = await page.eval(`[...document.querySelectorAll('.rc-chapter .group-h')].map(g => { const r = e => e && e.getBoundingClientRect(), n = r(g.querySelector('.rc-chname')), s = r(g.querySelector('.group-note')), b = r(g.querySelector('.btn')), G = r(g);
        return { name: Math.round(n.top - G.top), noteLeft: Math.round(s.left - G.left), below: s.top >= n.bottom - 1, btn: b ? { right: Math.round(G.right - b.right), sameLine: Math.abs((b.top + b.bottom) - (s.top + s.bottom)) < 4, oneLine: b.height < 40 } : null }; })`);
      assert(bands.length >= 2 && bands.every(x => x.below && x.noteLeft === bands[0].noteLeft && x.name === bands[0].name && (!x.btn || (x.btn.sameLine && x.btn.oneLine && x.btn.right === bands.find(y => y.btn)?.btn.right))) && bands.some(x => x.btn),
        'the recap chapters\' bands on a narrow screen: ' + JSON.stringify(bands));
      await page.shot('notebook-recaps-narrow-demo');
    } finally { await page.size(1400, 900); await sleep(300); }
    await page.nav(`${BASE}/#/demo/notebook/recaps`, 1200);
    // asking for one sends the action the tutor reads, after a light confirm: the learner pressed it
    // while looking around, and a request went out (#246). The button says it goes to the tutor (the
    // spark); the Notebook's links to places don't
    const marks = await page.eval(`({ asks: [...document.querySelectorAll('.view .asks-tutor')].map(b => !!b.querySelector('.tutor-mark') && /Sends a message to the tutor/.test(b.title)), links: document.querySelectorAll('.view a .tutor-mark, .view .tab .tutor-mark').length })`);
    assert(marks.asks.length && marks.asks.every(Boolean) && !marks.links, 'the spark on what asks the tutor, and only there: ' + JSON.stringify(marks));
    const before = journal().length;
    const recapBtn = `[...document.querySelectorAll('.rc-none .rc-row')].find(r => r.querySelector('.sid').textContent === '1').querySelector('.asks-tutor')`;
    const popText = () => page.eval(`document.querySelector('.ask-pop')?.innerText || ''`);
    await page.eval(`${recapBtn}.click()`);
    assert(/^Recap this chapter\s+Ask the tutor for a recap of everything this chapter[\s\S]*sends a message to the tutor; it answers in the conversation, which opens/.test(await popText()), 'the confirm says what goes: ' + await popText());
    assert(await page.eval(`document.activeElement?.id === 'askGo' && location.hash.includes('/notebook/')`), 'the confirm has the focus; still in the Notebook');
    await page.shot('ask-tutor-confirm');
    await page.dark(false); await sleep(250); await page.shot('ask-tutor-confirm-light'); await page.dark(true); await sleep(150);
    await page.key('Escape'); await sleep(200);
    assert(!(await popText()) && await page.eval(`location.hash.includes('/notebook/')`), 'Esc closes it, nothing else');
    await page.eval(`${recapBtn}.click()`); await sleep(100);
    await page.click('#askCancel'); await sleep(200);
    assert(!(await popText()) && !journal().slice(before).some(e => e.role === 'user'), 'Cancel: nothing sent');
    await page.eval(`${recapBtn}.click()`); await sleep(100);
    await page.click('#askGo');
    const sent = await until(() => journal().slice(before).find(e => e.role === 'user' && e.kind === 'action'), 'the recap action');
    assert(/^recap 1 \(Tokenization\): the whole chapter so far in one recap/.test(sent.text), sent.text);
    await page.waitFor(`location.hash === '#/demo/learn' && !document.querySelector('.ask-pop')`, { timeout: 3000 });
    // on a phone, a finger opens it from a panel, and the Back that closes the panel takes it along: it stayed
    // over the conversation, its "Ask the tutor" still live (the panel's Back changes no hash)
    try {
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/demo/learn`, 1200);
      await page.eval(`import('/js/panels.js').then(m => m.openDock('skill', '1'))`);
      await page.waitFor(`document.body.classList.contains('dock-open') && !!history.state?.overlay && !!document.querySelector('#dock .asks-tutor')`, { timeout: 4000 });
      const j0 = journal().length;
      await page.tap('#dock .asks-tutor', 300);
      assert(/Quiz me/.test(await popText()), 'a tap opens the confirm: ' + await popText());
      await page.eval(`history.back()`);
      await page.waitFor(`!document.body.classList.contains('dock-open')`, { timeout: 3000 }); await sleep(200);
      assert(!(await popText()) && !journal().slice(j0).some(e => e.role === 'user'), 'Back closed the panel and the confirm with it, nothing sent');
    } finally { await page.size(1400, 900); await sleep(300); }
    await page.nav(`${BASE}/#/demo/learn`, 600);
  });
  await test('books (#209): learner/reading.md is the Notebook\'s Books tab, the open topic\'s section first, an entry added lately marked new; empty, it says who writes it; it follows the file as it changes', async () => {
    const f = path.join(HOME, 'learner', 'reading.md');
    fs.rmSync(f, { force: true });
    try {
      await page.nav(`${BASE}/#/demo/notebook/reading`, 1200);
      assert(await page.waitFor(`/No reading list yet/.test(document.querySelector('.view-body')?.innerText || '')`, { timeout: 4000 }), 'empty state');
      const today = new Date().toISOString().slice(0, 10);
      fs.writeFileSync(f, ['# Reading', '', 'Picked for a synthetic learner.', '', '## Beyond your topics', '- **A Made-up Atlas**, A. Writer (2001) · added 2020-01-01', '', '  Why you: an old entry.', '',
        '## How LLMs work (demo)', `- **Invented Machines**, B. Author (2019) · added ${today}`, '', '  Why you: it deepens the attention chapter.', ''].join('\n'));
      const v = await page.waitFor(`(() => { const md = document.querySelector('.reading-md'); if (!md) return null;
        return { heads: [...md.querySelectorAll('h2')].map(x => x.textContent), lead: /Picked for a synthetic learner/.test(md.querySelector('p')?.textContent || ''), news: [...md.querySelectorAll('li.rd-new')].map(li => li.querySelector('strong')?.textContent), at: document.querySelector('.cs-at')?.textContent,
          added: [...md.querySelectorAll('.rd-added')].map(x => x.textContent.trim()), why: [...md.querySelectorAll('li > p')].filter(p => /^Why you/.test(p.textContent)).length }; })()`, { timeout: 5000 });
      assert(v.heads.join('|') === 'How LLMs work (demo)|Beyond your topics' && v.lead && v.news.join() === 'Invented Machines' && /updated/.test(v.at || '') && v.added.join('|') === `· added ${today}|· added 2020-01-01` && v.why === 2, JSON.stringify(v));
      await page.shot('notebook-books');
    } finally { fs.rmSync(f, { force: true }); }
    await page.nav(`${BASE}/#/demo/learn`, 600);
  });
  await test('rounds: a topic in passes (every skill to a level, then deeper): round to/next/off, resume and level and focus say how far, check validates; the sidebar and Progress show it and offer the next round; a topic without one is unchanged', async () => {
    // the commands, on a copy without a server (level appends to the journal)
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-rounds-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { env: { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[347] }, encoding: 'utf8', timeout: 60000 });
    try {
      assert(/cells: no rounds \(one target: 4\)/.test(run('round', 'cells').stdout), 'none yet');
      const before = run('resume', 'cells').stdout;
      assert(/## Skill tree \(target 4; focus -; /.test(before) && !/Round /.test(before), 'resume without a round is as before');
      assert(/no round yet/.test(run('round', 'cells', 'next').stderr) && /a whole level from 1 to the target \(4\)/.test(run('round', 'cells', 'to', '5').stderr), 'refusals');
      assert(/Round 1 \(since \d{4}-\d\d-\d\d\), every skill to level 1: 0 of 7 skills there\. Below it: 1\.1 \(0\), 1\.2 \(0\)/.test(run('round', 'cells', 'to', '1').stdout), 'round 1 started');
      for (const s of ['1.1', '1.2', '2.1', '2.2', '2.3', '3.1']) assert(!/Round/.test(run('level', 'cells', s, '1', 'x').stdout), 'quiet until the last');
      assert(/Round 1 is done\. Tell the learner[^\n]*every skill to 2[^\n]*bin\/learn round next/.test(run('level', 'cells', '3.2', '1', 'x').stdout), 'the level that completes the round says so');
      assert(/Round 2 [^\n]*every skill to level 2: 0 of 7/.test(run('round', 'cells', 'next').stdout), 'next');
      run('level', 'cells', '1.1', '2', 'x');
      assert(/note: 1\.1 is at 2, already at round 2's level \(2\), while 6 skill\(s\) are still below it/.test(run('focus', 'cells', '1.1').stdout), 'focus past the round is said');
      const r = run('resume', 'cells').stdout;
      assert(/## Skill tree \(target 4; round 2 \(every skill to 2\): 1 of 7 there; focus 1\.1;/.test(r) && /^Round 2 [^\n]*1 of 7 skills there\. Below it: 1\.2 \(1\), 2\.1 \(1\)/m.test(r), 'resume: ' + r.slice(r.indexOf('## Skill tree'), r.indexOf('## Skill tree') + 700));
      const tj = path.join(copy, 'topics/cells/topic.json'), m = JSON.parse(fs.readFileSync(tj, 'utf8'));
      fs.writeFileSync(tj, JSON.stringify({ ...m, round: { n: 1, level: 7 } }));
      assert(/round: level must be a whole level from 1 to the target/.test(run('check', 'cells').stdout + run('check', 'cells').stderr), 'check');
      fs.writeFileSync(tj, JSON.stringify(m));
      assert(/no rounds; the target \(4\) alone/.test(run('round', 'cells', 'off').stdout) && !('round' in JSON.parse(fs.readFileSync(tj, 'utf8'))), 'off');
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
    // the UI, on the demo topic: a round under way, then done
    const T = path.join(HOME, 'topics/demo/topic.json'), saved = fs.readFileSync(T, 'utf8');
    const served = fn => until(async () => fn(await api('/api/topic/demo')), 'the server serves the change');
    try {
      await page.nav(`${BASE}/#/demo/learn`, 900);
      assert(!(await page.eval(`!!document.querySelector('#left .prog-round, #left .meter .tgt.rnd')`)), 'no round: the sidebar as before');
      learn('round', 'demo', 'to', '3');
      const st = JSON.parse(fs.readFileSync(T, 'utf8')), leaves = [];
      const walk = ss => { for (const s of ss || []) s.children?.length ? walk(s.children) : leaves.push(s); }; walk(st.skills);
      const there = leaves.filter(s => (s.level || 0) >= 3).length;
      const row = await page.waitFor(`document.querySelector('#left .prog-round')?.textContent`, { timeout: 8000 });
      assert(row === `Round 1 · every skill to 3${there} of ${leaves.length}` && await page.eval(`!!document.querySelector('#left .prog .meter .tgt.rnd')`), 'sidebar: ' + row);
      await page.shot('rounds-sidebar');
      await page.nav(`${BASE}/#/demo/notebook/progress`, 900);
      assert(new RegExp(`Round 1: every skill to 3 \\(can do with help\\) before any goes deeper · ${there} of ${leaves.length} there`).test(await page.waitFor(`document.querySelector('.ov-grid')?.textContent`)), 'progress: under way');
      // done: every leaf at 3 or more
      const done = JSON.parse(fs.readFileSync(T, 'utf8')); const raise = ss => { for (const s of ss || []) s.children?.length ? raise(s.children) : (s.level = Math.max(s.level || 0, 3)); }; raise(done.skills);
      fs.writeFileSync(T, JSON.stringify(done, null, 2));
      await served(t => !(function low(ss) { return (ss || []).some(s => s.children?.length ? low(s.children) : (s.level || 0) < 3); })(t.meta.skills));
      const btn = await page.waitFor(`[...document.querySelectorAll('.ov-grid .round-done button')].map(b => b.textContent + '|' + b.title).join()`, { timeout: 8000 });
      assert(/^Go deeper: round 2\|Ask the tutor to start round 2: every skill to level 4/.test(btn) && /Round 1 is done: every skill is at 3 or above/.test(await page.eval(`document.querySelector('.ov-grid .round-done').textContent`)), 'the next round offered: ' + btn);
      assert(/done$/.test(await page.eval(`document.querySelector('#left .prog-round').textContent`)), 'sidebar: done');
      await page.shot('rounds-progress-done');
    } finally {
      fs.writeFileSync(T, saved);
      await served(t => !t.meta.round);
      await page.nav(`${BASE}/#/demo/learn`, 600);
    }
  });
  await test('kept: answers to questions asked half a day or more after the skill was last taught, as a Progress tile, a column per skill and a line in the jobs\' snapshot', async () => {
    // the same count the page shows, from the journal the server serves (web/js/kept.js)
    const K = await import(path.join(CODE, 'web/js/kept.js')), Jm = await import(path.join(CODE, 'web/js/journal.js'));
    const dir = path.join(HOME, 'topics/demo/journal'), all = fs.readdirSync(dir).sort().flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    const raw = Jm.applyCorrections(all), meta = Jm.metaIds(raw), hidden = Jm.queueState(raw, meta).hidden, J = raw.filter(e => !meta.has(e.id) && !hidden.has(e.id));
    const tags = JSON.parse(fs.readFileSync(path.join(HOME, 'topics/demo/tags.json'), 'utf8'));
    const r = K.laterChecks(J, Jm.finalGrades(J), { skillsOf: e => [...new Set([...(e.skills || []), ...(tags[e.id] || [])].map(String))] }), right = r.checks.filter(c => c.grade.verdict === 'correct').length;
    assert(r.checks.length >= 1 && r.bySkill.has('3.2'), 'the demo journal has a check on a later day: ' + JSON.stringify([...r.bySkill]));
    await page.nav(`${BASE}/#/demo/notebook/progress`, 900);
    const tile = await page.waitFor(`[...document.querySelectorAll('.tile')].find(t => /^Kept/.test(t.textContent))?.textContent`);
    assert(tile === `Kept${right}/${r.checks.length} fully right when asked half a day or more after the lesson`, 'the tile: ' + tile);
    const cell = id => page.eval(`(() => { const tr = [...document.querySelectorAll('.stats .tbl tbody tr')].find(tr => tr.cells[0].textContent.startsWith(${JSON.stringify(id + ' ')})); return tr && tr.cells[3].textContent; })()`);
    assert(await page.eval(`[...document.querySelectorAll('.stats .tbl thead th')].map(t => t.textContent).join('|')`) === 'Skill|Level|Checks|Kept|Last checked|Last taught', 'the column');
    assert(await cell('3.2') === r.bySkill.get('3.2').map(v => ({ correct: '✓', partial: '½', wrong: '✗', skipped: '?' })[v]).join(''), '3.2: ' + await cell('3.2'));
    const never = [...r.taught].find(id => !r.bySkill.has(id) && /^\d+\.\d+$/.test(id));
    if (never) assert(await cell(never) === 'not yet', `${never}, taught, never asked on a later day: ` + await cell(never));
    await page.eval(`document.querySelector('.stats .tiles').scrollIntoView()`);
    await page.shot('kept-progress');
    await page.eval(`document.querySelector('.stats .tbl').scrollIntoView()`);
    await page.shot('kept-progress-table');
    const snap = learn('away', '--snapshot').split('## Topic demo')[1] || '';
    assert(new RegExp(`\\n- kept \\(answers to questions asked 12 h or more after the skill was last taught\\): ${right} of ${r.checks.length} fully right`).test(snap), 'the snapshot: ' + snap.slice(0, 1500));
  });
  await test('wiki main page: the lead on top; every skill, page and term once, under its chapter of the tree; what was not reached is fog; the questions link', async () => {
    const T = path.join(HOME, 'topics/demo'), topicJson = fs.readFileSync(path.join(T, 'topic.json'), 'utf8');
    const served = fn => until(async () => fn(await api('/api/topic/demo')), 'the server serves the change');
    try {
      // a chapter nobody has started, and a page that links no skill
      const meta = JSON.parse(topicJson);
      meta.skills.push({ id: '9', name: 'Fine-tuning', children: [{ id: '9.1', name: 'Adapters', level: 0, unknown: ['Low-rank updates'] }, { id: '9.2', name: 'Instruction tuning', level: 0 }] });
      fs.writeFileSync(path.join(T, 'topic.json'), JSON.stringify(meta, null, 2));
      fs.writeFileSync(path.join(T, 'pages/zz-loose.md'), '# A loose page\n\nIt links no skill.\n');
      await served(t => t.meta.skills.length === 5 && t.pages.length === 4);
      await page.nav(`${BASE}/#/demo/wiki`, 900);
      const r = await page.waitFor(`(() => { const c = document.querySelector('.mp-contents'); if (!c) return null;
        const txt = (sel, root = c) => [...root.querySelectorAll(sel)].map(x => x.textContent);
        const ch = id => c.querySelector('.mp-ch[data-skill="' + id + '"]');
        return { tab: document.querySelector('.tab.on').textContent, lead: document.querySelector('.mp-top .mp-lead')?.innerText || '', leadH1: document.querySelectorAll('.mp-lead h1').length,
          leadFog: !!document.querySelector('.mp-lead .callout-fog'), chapters: [...c.querySelectorAll('.mp-ch[data-skill]')].map(x => x.dataset.skill),
          skills: txt('.mp-sk-h .sid'), fogRows: txt('.mp-sk.fog .mp-sk-h .sid'), fogChips: txt('.chip.fogged .sid'), fogCh: [...c.querySelectorAll('.mp-ch.fog')].map(x => x.dataset.skill),
          dashed: getComputedStyle(c.querySelector('.chip.fogged')).borderTopStyle, terms: txt('.mp-terms .chip'), pages: txt('.mp-page'),
          att: txt('.mp-page', ch('4')), attTerms: txt('.mp-terms .chip', ch('4')), other: txt('.mp-page', c.querySelector('.mp-other')), now: c.querySelector('.focus-tag')?.parentElement.querySelector('.sid').textContent,
          links: txt('.mp-links .btn') }; })()`, { timeout: 4000 });
      assert(r.tab === 'Main page' && /^A language model reads text as tokens/.test(r.lead) && r.leadH1 === 0 && r.leadFog, 'the lead: ' + JSON.stringify([r.tab, r.lead.slice(0, 60), r.leadH1, r.leadFog]));
      assert(r.chapters.join() === '1,3,4,6,9', 'chapters: ' + r.chapters);
      const G = (await api('/api/topic/demo')).glossary.map(g => g.term);
      assert(r.terms.length === G.length && new Set(r.terms).size === G.length && G.every(t => r.terms.includes(t)), `every term once: ${r.terms.length} of ${G.length}`);
      assert([...r.skills, ...r.fogChips].sort().join() === '1.1,1.2,1.3,3.1,3.2,3.3,4.1,4.2,4.3,4.4,6.1,6.2,6.3,9.1,9.2', 'every skill once: ' + r.skills + ' | ' + r.fogChips);
      // not reached: a row in fog when the learner knows a term of it, else one dashed chip in the chapter's "not covered yet"
      assert(r.fogRows.join() === '1.3,3.3,4.3,6.3' && r.fogChips.join() === '9.1,9.2' && r.fogCh.join() === '9' && r.dashed === 'dashed', 'fog: ' + JSON.stringify([r.fogRows, r.fogChips, r.fogCh, r.dashed]));
      assert(r.pages.length === 3 && r.att.join('|') === 'Softmax notes|How x is built, layer by layer' && r.other.join() === 'A loose page', 'pages under their chapters, the lead not among them: ' + JSON.stringify([r.pages, r.att, r.other]));
      assert(r.attTerms.includes('QKV') && !r.attTerms.includes('token') && r.now === '4.2', 'terms under their skill, the focus marked: ' + r.attTerms + ' ' + r.now);
      await page.shot('wiki-main-page');
      await page.eval(`document.querySelector('.mp-ch[data-skill="9"]').scrollIntoView({ block: 'end' })`);
      await page.shot('wiki-main-page-fog');
      await page.dark(true); await sleep(200); await page.shot('wiki-main-page-fog-dark'); await page.dark(false);
      // the entries lead somewhere: a term to its page, a fogged skill to its skill page
      await page.eval(`[...document.querySelectorAll('.mp-terms .chip')].find(c => c.textContent === 'QKV').click()`);
      await page.waitFor(`location.hash === '#/demo/wiki/term/QKV'`, { timeout: 3000 });
      await page.nav(`${BASE}/#/demo/wiki`, 900);
      await page.eval(`document.querySelector('.chip.fogged').click()`);
      await page.waitFor(`location.hash === '#/demo/wiki/skill/9.1' && /Low-rank updates/.test(document.querySelector('.view-body').innerText)`, { timeout: 3000 });
      // the lead is the main page's text, not one more page in the list
      await page.nav(`${BASE}/#/demo/wiki/pages`, 900);
      assert((await page.waitFor(`[...document.querySelectorAll('.page-list:not(.term-pages) .page-title b')].map(b => b.textContent)`)).join('|') === 'Softmax notes|How x is built, layer by layer|A loose page', 'the Pages tab');
      // the learner's questions: the Questions view when the app has one, else a page of that name
      fs.writeFileSync(path.join(T, 'pages/questions.md'), '# Your questions\n\nWhat you asked, and the answers.\n');
      await served(t => t.pages.some(p => p.name === 'questions'));
      await page.nav(`${BASE}/#/demo/wiki`, 900);
      await page.eval(`[...document.querySelectorAll('.mp-links .btn')].find(b => /Your questions/.test(b.textContent)).click()`);
      await page.waitFor(`/^#\\/demo\\/(questions|wiki\\/page\\/questions)$/.test(location.hash)`, { timeout: 3000 });
    } finally {
      fs.writeFileSync(path.join(T, 'topic.json'), topicJson);
      for (const f of ['pages/zz-loose.md', 'pages/questions.md']) fs.rmSync(path.join(T, f), { force: true });
      await served(t => t.meta.skills.length === 4 && t.pages.length === 3);
    }
  });
  await test('bin/learn wiki: the pages for their reviewer (skills and levels, fog that may have lifted, untaught skills outside fog, broken links, likely duplicates, size); resume and the planner say what is owed', async () => {
    const T = path.join(HOME, 'topics/demo'), made = [];
    const put = (f, text, old = true) => { const p = path.join(T, f); fs.writeFileSync(p, text); if (old) fs.utimesSync(p, new Date('2026-01-05T12:00:00Z'), new Date('2026-01-05T12:00:00Z')); made.push(p); };
    try {
      // written on the first day; attention (4.1) and the KV cache were taught on later days
      put('terms/softmax.md', 'Softmax turns [logits](term:logits) into probabilities ([lesson](msg:2026-01-05.7)).\n\nIt comes back in [decoding](skill:3.3) and in [nothing](term:no-such-term), '
        + 'and there is more to say about it here so that this page is long enough not to count as a stub: ' + 'the scores are exponentiated and divided by their sum. '.repeat(5) + '\n\n'
        + ':::fog\n- How attention uses it over the scores ([skill 4.1](skill:4.1)).\n- What the KV cache saves (skill 4.4).\n- Example: `[x](skill:4.2)` in code is no link.\n:::\n');
      put('terms/sampling.md', 'Short.\n');
      put('pages/zz-softmax-more.md', '# Softmax notes, more\n\nSee [multi-head attention](skill:4.2).\n', false);
      const out = learn('wiki', 'demo');
      assert(/^demo: 3 chapter page\(s\), 3 term page\(s\), \d+ words/.test(out) && /Main page lead: pages\/index\.md, \d+ words/.test(out), out.slice(0, 300));
      assert(/^  residual-stream +\d+ w  \d{4}-\d\d-\d\d  4\.1:2 4\.4:0$/m.test(out), 'chapter pages with skills and levels:\n' + out);
      assert(/Skills at level 2\+ that no chapter page links \(\d+\): .*3\.2 Softmax & temperature \(level 4, \d+ lessons\)/.test(out) && !/links \(\d+\):[^\n]*4\.1 Q\/K\/V/.test(out), 'uncovered skills:\n' + out);
      const sec = (out.match(/^  terms\/softmax\.md \("softmax"\)[^\n]*\n((?:    · [^\n]*\n?)+)/m) || [])[1] || '';
      assert(/fog, line 6, names skill 4\.1, and \d+ lessons? on it came since this page was written \(2026-01-06\.\d+[ ;]/.test(sec), 'fog, a skill link:\n' + sec);
      assert(/fog, line 7, names skill 4\.4, and \d+ lessons? on it came since/.test(sec) && !/skill 4\.2/.test(sec), 'fog, a skill named in words; code is no link:\n' + sec);
      assert(/fog, line 7, names "KV cache", first taught after this page was written \(2026-01-0[68]\.\d+\)/.test(sec), 'fog, a term taught since:\n' + sec);
      assert(/links skill 3\.3 \(Decoding strategies: level 0, no lesson tagged\) outside fog, line 3/.test(sec) && !/links skill 4\.1 \(/.test(sec), 'ahead of the lessons:\n' + sec);
      assert(/broken link term:no-such-term \(not in the glossary\)/.test(sec) && /its term was taught again in \d+ lessons? since this page was written/.test(sec), 'broken link, stale:\n' + sec);
      assert(/terms\/sampling\.md[^\n]*\n(    · [^\n]*\n)*    · a stub: 1 words/.test(out), 'stub:\n' + out);
      assert(/pages\/notes-on-softmax\.md[^\n]*\n(    · [^\n]*\n)*    · its title is close to pages\/zz-softmax-more\.md/.test(out), 'close titles:\n' + out);
      assert(!/terms\/temperature\.md/.test(out.split('To look at')[1]), 'a page with nothing to say about is not listed:\n' + out);
      const only = learn('wiki', 'demo', '--only', 'link');
      assert(/To look at: 1 of 7 pages \(1 broken links\)/.test(only) && !/fog names/.test(only), only);
      const j = JSON.parse(learn('wiki', 'demo', '--json'))[0];
      assert(j.lead && j.pages.find(p => p.file === 'terms/softmax.md').findings.some(f => f.type === 'fog') && j.pages.find(p => p.file === 'pages/residual-stream.md').skills[0].level === 2, 'json');
      // the tutor's start: chapter pages are theirs, and what is owed is said; the planner sees what a wiki run would review
      const res = learn('resume', 'demo');
      assert(/## Wiki pages \(wiki:page\/<name>; you write and extend them/.test(res) && /Skills at level 2\+ that no chapter page links: [^\n]*3\.2 Softmax & temperature/.test(res) && /Main page lead: pages\/index\.md \(written/.test(res) && !/^index: /m.test(res), res.slice(res.indexOf('## Wiki pages'), res.indexOf('## Wiki pages') + 600));
      assert(/- wiki to review: \d+ fog lines that may have lifted, 1 links to untaught skills outside fog, 1 broken links, 1 possible duplicates/.test(learn('away', '--snapshot')), learn('away', '--snapshot').match(/- wiki[^\n]*/g).join('\n'));
      fs.renameSync(path.join(T, 'pages/index.md'), path.join(T, 'pages/index.md.off'));
      assert(/Main page lead: none \(pages\/index\.md/.test(learn('wiki', 'demo')) && /Main page lead: none yet\. pages\/index\.md is the opening prose/.test(learn('resume', 'demo')), 'no lead');
    } finally {
      if (fs.existsSync(path.join(T, 'pages/index.md.off'))) fs.renameSync(path.join(T, 'pages/index.md.off'), path.join(T, 'pages/index.md'));
      for (const f of made) fs.rmSync(f, { force: true });
      await until(async () => { const t = await api('/api/topic/demo'); return t.termPages.length === 1 && t.pages.length === 3; }, 'the test pages are gone');
    }
  });
  // A whole chapter taught at length with no page of its own was invisible: other chapters' pages linked a
  // few of its skills, so no skill was "uncovered" (#195). Placed as the main page places a page: under the
  // chapter most of its skill links point into.
  await test('bin/learn wiki: a top-level chapter taught over 10 lessons or more with no chapter page placed under it is said, there and in the planner\'s snapshot', async () => {
    const T = path.join(HOME, 'topics/zz-chapters');
    const lesson = (i, skill) => JSON.stringify({ id: `2026-02-01.${i}`, ts: `2026-02-01T10:${String(i).padStart(2, '0')}:00.000Z`, role: 'tutor', kind: 'message', skills: [skill],
      text: `Lesson ${i}. ` + 'The cell turns the energy of its food into a form it can spend, step by careful step, and each step is told here in plain words. '.repeat(2) });
    try {
      fs.mkdirSync(path.join(T, 'journal'), { recursive: true }); fs.mkdirSync(path.join(T, 'pages'));
      fs.writeFileSync(path.join(T, 'topic.json'), JSON.stringify({ title: 'Chapters (synthetic)', target: 4, created: '2026-02-01', skills: [
        { id: '1', name: 'Structure', children: [{ id: '1.1', name: 'Walls', level: 2 }, { id: '1.2', name: 'Rooms', level: 2 }] },
        { id: '2', name: 'Energy', children: [{ id: '2.1', name: 'Fuel', level: 3 }, { id: '2.2', name: 'Burning', level: 3 }] },
        { id: '3', name: 'Growth', children: [{ id: '3.1', name: 'Dividing', level: 1 }] }] }, null, 2));
      const L = [lesson(1, '1.1'), lesson(2, '1.2'), ...Array.from({ length: 12 }, (_, k) => lesson(3 + k, k % 2 ? '2.2' : '2.1')), lesson(15, '3.1')];
      fs.writeFileSync(path.join(T, 'journal', '2026-02-01.jsonl'), L.join('\n') + '\n');
      // a chapter-1 page that links both of chapter 2's skills too: no skill uncovered, and still none of chapter 2's own
      fs.writeFileSync(path.join(T, 'pages', 'structure.md'), '# Structure\n\n[Walls](skill:1.1), [rooms](skill:1.2) and [a wall](skill:1.1) again; they hold [fuel](skill:2.1) and [burning](skill:2.2).\n');
      let out = learn('wiki', 'zz-chapters');
      assert(/^Chapter 2 Energy taught over 12 lessons has no chapter page of its own/m.test(out) && !/Chapter 1 /.test(out) && !/Chapter 3 /.test(out) && !/that no chapter page links/.test(out), 'chapter 2 has no page of its own:\n' + out);
      assert(/- wiki to review: [^\n]*1 chapters taught at length with no chapter page of their own/.test(learn('away', '--snapshot')), 'the planner counts it: ' + (learn('away', '--snapshot').match(/## Topic zz-chapters[^]*?- wiki to review[^\n]*/) || [''])[0]);
      assert(JSON.parse(learn('wiki', 'zz-chapters', '--json'))[0].lonely[0].lessons === 12, 'in --json');
      // a page of its own (most of its links into chapter 2): said no more
      fs.writeFileSync(path.join(T, 'pages', 'energy.md'), '# Energy\n\n[Fuel](skill:2.1) is [burnt](skill:2.2) in the [rooms](skill:1.2).\n');
      out = learn('wiki', 'zz-chapters');
      assert(!/^Chapter \d/m.test(out), 'a page of its own: ' + out);
    } finally { fs.rmSync(T, { recursive: true, force: true }); }
  });
  // Replies explaining a choice pick were posted with no skill (a placement, #236) and lifted fog no check
  // could see: such a reply goes by the question it answers, and one with no skill to go by by its words.
  await test('bin/learn wiki: a reply posted without a skill counts for the skill of the question it answers (or of its grade); one with no skill anywhere is matched to fog by its rarer words', async () => {
    const T = path.join(HOME, 'topics/zz-untagged'), day0 = new Date('2026-02-01T12:00:00Z');
    const long = 'told here at length in plain words so that it counts as a lesson that taught something, with a detail or two more about it for good measure';
    const E = (n, o) => JSON.stringify({ id: `2026-02-02.${n}`, ts: `2026-02-02T10:${String(n).padStart(2, '0')}:00.000Z`, topic: 'zz-untagged', ...o });
    const Q = (n, skills, text) => E(n, { role: 'tutor', kind: 'message', skills, question: true, answerKey: ['b'], text: `:::question\n${text}\n\n- [ ] one\n- [ ] two\n:::` });
    try {
      fs.mkdirSync(path.join(T, 'journal'), { recursive: true }); fs.mkdirSync(path.join(T, 'pages'));
      fs.writeFileSync(path.join(T, 'topic.json'), JSON.stringify({ title: 'Water (synthetic)', target: 4, created: '2026-02-01', skills: [
        { id: '1', name: 'Moving water', children: [{ id: '1.1', name: 'Pumps', level: 1 }, { id: '1.2', name: 'Valves', level: 1 }, { id: '1.3', name: 'Siphons', level: 0 }] }] }, null, 2));
      fs.writeFileSync(path.join(T, 'journal', '2026-02-02.jsonl'), [
        Q(1, ['1.1'], 'What lifts the water?'), E(2, { role: 'user', kind: 'answer', replyTo: '2026-02-02.1', choice: ['a'], text: 'a) one' }),
        E(3, { role: 'tutor', kind: 'grade', by: 'key', target: '2026-02-02.2', questionId: '2026-02-02.1', verdict: 'wrong', skill: '1.1', right: ['b'] }),
        E(4, { role: 'tutor', kind: 'message', skills: [], replyTo: '2026-02-02.2', text: `The impeller flings water outward and the casing turns that speed into pressure, ${long}.` }),
        Q(5, [], 'What stops the backflow?'), E(6, { role: 'user', kind: 'answer', replyTo: '2026-02-02.5', choice: ['a'], text: 'a) one' }),
        E(7, { role: 'tutor', kind: 'grade', by: 'key', target: '2026-02-02.6', questionId: '2026-02-02.5', verdict: 'wrong', skill: '1.2', right: ['b'] }),
        E(8, { role: 'tutor', kind: 'message', skills: [], replyTo: '2026-02-02.6', text: `A flap hinged at its top closes under backflow and opens under forward flow, ${long}.` }),
        Q(9, [], 'Why does the hose keep emptying the tank?'), E(10, { role: 'user', kind: 'answer', replyTo: '2026-02-02.9', choice: ['a'], text: 'a) one' }),
        E(11, { role: 'tutor', kind: 'grade', by: 'key', target: '2026-02-02.10', questionId: '2026-02-02.9', verdict: 'wrong', skill: null, right: ['b'] }),
        E(12, { role: 'tutor', kind: 'message', skills: [], replyTo: '2026-02-02.10', text: `Over the crest, the longer outlet leg holds the heavier column, and its weight drags the siphon's water onward, ${long}.` }),
      ].join('\n') + '\n');
      const page = path.join(T, 'pages', 'water.md');
      fs.writeFileSync(page, '# Water\n\nAbout [pumps](skill:1.1) and [valves](skill:1.2).\n\n:::fog\n- How the impeller and casing make pressure (skill 1.1).\n- Why a hinged flap closes under backflow (skill 1.2).\n'
        + '- Why the outlet leg\'s column keeps the siphon going over the crest.\n- How the casing is cast.\n:::\n');
      fs.utimesSync(page, day0, day0);
      const out = learn('wiki', 'zz-untagged', '--all');
      assert(/fog, line 6, names skill 1\.1, and 1 lesson on it came since this page was written \(2026-02-02\.4; in common with the line: [^)]*impeller/.test(out), 'by the question\'s skill:\n' + out);
      assert(/fog, line 7, names skill 1\.2, and 1 lesson on it came since this page was written \(2026-02-02\.8;/.test(out), 'by the grade\'s skill:\n' + out);
      assert(/fog, line 8: 1 lesson with no skill tag came since this page was written and shares words with it \(2026-02-02\.12: [^)]*crest/.test(out), 'no skill anywhere: by its words:\n' + out);
      assert(!/fog, line 9/.test(out), 'one word in common ("casing") is not enough:\n' + out);
    } finally { fs.rmSync(T, { recursive: true, force: true }); }
  });
  await test('the cheat sheet\'s state: resume and bin/learn wiki say when it last changed; a skill that rises after that makes it BEHIND, said by level too', async () => {
    const file = path.join(HOME, 'topics/cells/cheatsheet.md'), was = fs.readFileSync(file, 'utf8'), old = new Date('2020-01-02T00:00:00Z');
    assert(/^Cheat sheet: empty/m.test(learn('wiki', 'cells')), 'an empty sheet (a title only) is said to be empty');
    fs.writeFileSync(file, was + '\nThe membrane keeps the inside in.\n');
    fs.utimesSync(file, old, old);
    try {
      const st = learn('level', 'cells', '3.2', '1', 'cheat sheet test');
      assert(/Cheat sheet: last changed 2020-01-02 \(\d+ days ago\), BEHIND: 1 skill rose a level since \(3\.2 [^)]*0→1\)/.test(st), 'level: ' + st);
      assert(/Cheat sheet: last changed 2020-01-02[^\n]*BEHIND/.test(learn('resume', 'cells')), 'resume');
      assert(/^Cheat sheet: last changed 2020-01-02[^\n]*BEHIND/m.test(learn('wiki', 'cells')), 'wiki');
      const now = new Date(); fs.utimesSync(file, now, now);
      assert(/Cheat sheet: last changed \d{4}-\d\d-\d\d, \d+ words; no skill rose a level since: current\./.test(learn('wiki', 'cells')), 'current after an edit: ' + learn('wiki', 'cells').split('\n').find(l => /Cheat sheet/.test(l)));
      assert(!/Cheat sheet/.test(learn('level', 'cells', '3.2', '0', 'cheat sheet test done')), 'a level going down is no reason');
    } finally { fs.writeFileSync(file, was); }
  });
  await test('bin/learn wiki, what counts as taught: a review question (queued, or a question and a greeting) and a lesson sharing no word with the fog line lift no fog; a word in most lessons is no match; a paragraph pasted on three pages; a chapter page the lessons moved past', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-wikifog-'));
    fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[340] };
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { env: cenv, encoding: 'utf8', timeout: 30000 }).stdout;
    const T = path.join(copy, 'topics/demo'), day0 = new Date('2026-01-05T12:00:00Z');
    const put = (f, text) => { fs.writeFileSync(path.join(T, f), text); fs.utimesSync(path.join(T, f), day0, day0); };
    try {
      const same = 'This paragraph was pasted as it is: ' + 'the scores are exponentiated and divided by their sum, so they add up to one. '.repeat(4).trim();
      put('terms/softmax.md', 'Softmax turns [logits](term:logits) into probabilities.\n\n' + same + '\n\n'
        + ':::fog\n- How attention uses it over the scores ([skill 4.1](skill:4.1)).\n- What the KV cache saves (skill 4.4).\n- Why gradients matter here (skill 6.1).\n'
        + '- Why paged memory blocks fragment less (skill 4.4).\n- How temperature reshapes it.\n- What the logits look like after it.\n:::\n');
      fs.writeFileSync(path.join(T, 'terms/logits.md'), 'Logits are the raw scores before softmax.\n');   // a page begun now, after softmax.md
      put('terms/sampling.md', 'Sampling picks the next token.\n\n' + same + '\n\n:::fog\n- More later.\n:::\n');
      put('pages/zz-chapter.md', '# A chapter written on the first day\n\nAbout [attention](skill:4.1) and [the loss](skill:6.1).\n\n' + same + '\n');
      // a later day: on 4.4 a queued review question, a question with a greeting, and a lesson about something
      // else; on 6.1 thirty lessons that all say "gradients" (the subject's own word there) and never "matter"
      const filler = 'and here it goes on for long enough to be a lesson that taught something, with its own detail about memory, layers and heads, told in a few plain sentences';
      const E = (n, o) => JSON.stringify({ id: `2026-01-09.${n}`, ts: `2026-01-09T10:${String(n).padStart(2, '0')}:00.000Z`, role: 'tutor', kind: 'message', question: false, topic: 'demo', ...o });
      fs.writeFileSync(path.join(T, 'journal/2026-01-09.jsonl'), [
        E(1, { skills: ['4.4'], question: true, queue: true, track: 'b', expect: 'the keys and values', text: `A review of the KV cache, ${filler}.\n\n:::question\nWhat does the KV cache save?\n:::` }),
        E(2, { skills: ['4.4'], question: true, text: 'Welcome back. First a quick one from last time.\n\n:::question\nWhat does the KV cache save, and what does it cost?\n:::' }),
        E(3, { skills: ['4.4'], text: `Long contexts are hungry, ${filler}.` }),
        ...Array.from({ length: 30 }, (_, i) => E(4 + i, { skills: ['6.1'], text: `Gradients again, step ${i}, ${filler}.` })),
      ].join('\n') + '\n');
      const out = run('wiki', 'demo', '--all');
      const sec = (out.match(/^  terms\/softmax\.md \("softmax"\)[^\n]*\n((?:    · [^\n]*\n?)+)/m) || [])[1] || '';
      assert(/fog, line 7, names skill 4\.4, and 1 lesson on it came since this page was written \(2026-01-08\.13; in common with the line: [^;)]*cache[^;)]*; not counted: 2 that only asked a review question, 1 that shares no word with the line\)/.test(sec), 'review questions and a lesson on something else are not counted:\n' + sec);
      assert(/fog, line 6, names skill 4\.1, and \d lessons? on it came since this page was written \(2026-01-06\.5[^;]*; in common with the line: [^;)]*attention[^;)]*; not counted: 1 that only asked a review question/.test(sec), 'the fixture\'s own review question on 4.1:\n' + sec);
      assert(!/names skill 6\.1/.test(sec), 'a word most lessons use is no match, and none says "matter":\n' + sec);
      // each line on its own: the paged-memory line shares one word ("memory") with a lesson on 4.4, which is not enough
      // for a line with three words of its own, and the KV-cache line's match no longer carries it
      assert(!/line 9, names skill 4\.4/.test(sec), 'a line is matched on its own words, two of them when it has three or more:\n' + sec);
      // a term whose page was begun after this page (temperature: named in the lessons before, its page written later) is
      // flagged; one the page uses outside its fog (logits) is not, whenever its page was begun
      assert(/fog, line 10, names "temperature", whose page \(terms\/temperature\.md\) was begun after this page was written/.test(sec) && !/names "logits"/.test(sec), 'a term given a page since:\n' + sec);
      // the counts are of lines and blocks: the paragraph on three pages is one duplicate; a line found two ways one fog line
      const dupOnly = run('wiki', 'demo', '--only', 'dup');
      assert(/To look at: 3 of \d+ pages \(1 possible duplicates/.test(dupOnly), 'a block on three pages counts once: ' + dupOnly.split('\n').find(l => /To look at/.test(l)));
      assert(/a paragraph of \d+ words stands word for word on 3 pages \(also terms\/sampling\.md, pages\/zz-chapter\.md|a paragraph of \d+ words stands word for word on 3 pages \(also pages\/zz-chapter\.md, terms\/sampling\.md/.test(sec)
        && (out.match(/stands word for word on 3 pages/g) || []).length === 3, 'a pasted paragraph, said on each of its pages:\n' + out);
      assert(/pages\/zz-chapter\.md[^\n]*\n(    · [^\n]*\n)*    · 3\d lessons on the skills it links came since it was written \(4\.1: \d, 6\.1: 3\d; review questions not counted\)/.test(out), 'a chapter page behind the lessons:\n' + out);
      assert(/To look at: 1 of \d+ pages \(1 chapter pages behind the lessons\)/.test(run('wiki', 'demo', '--only', 'behind')), run('wiki', 'demo', '--only', 'behind'));
      assert(/- wiki to review: \d fog lines that may have lifted,[^\n]*1 chapter pages behind the lessons/.test(run('away', '--snapshot')), 'the planner reads the smaller count: ' + (run('away', '--snapshot').match(/- wiki[^\n]*/g) || []).join('\n'));
      // --read: a page read against the lessons and left as it is no longer flagged for what came before; the rest of its flags stay
      const rd = spawnSync(process.execPath, [BIN, 'wiki', 'demo', '--read', 'softmax', 'pages/zz-chapter.md'], { env: cenv, encoding: 'utf8' });
      assert(rd.status === 0 && /read: terms\/softmax\.md, pages\/zz-chapter\.md/.test(rd.stdout), rd.stdout + rd.stderr);
      const stamps = JSON.parse(fs.readFileSync(path.join(T, 'wiki-read.json'), 'utf8'));
      assert(Object.keys(stamps).join() === 'pages/zz-chapter.md,terms/softmax.md' && stamps['terms/softmax.md'] > '2026-01-10', JSON.stringify(stamps));
      const after = run('wiki', 'demo', '--all'), sec2 = (after.match(/^  terms\/softmax\.md \("softmax"\)[^\n]*\n((?:    · [^\n]*\n?)+)/m) || [])[0] || '';
      assert(/\(read \d{4}-\d\d-\d\d\)/.test(sec2) && !/fog, line|taught again/.test(sec2) && /stands word for word on 3 pages/.test(sec2) && !/pages\/zz-chapter\.md[^\n]*\n(    · [^\n]*\n)*    · \d+ lessons on the skills it links/.test(after), 'read: no since-flags, the duplicate stays:\n' + sec2);
      const bad = spawnSync(process.execPath, [BIN, 'wiki', 'demo', '--read', 'terms/no-such.md'], { env: cenv, encoding: 'utf8' });
      assert(bad.status === 1 && /no terms\/no-such\.md in demo/.test(bad.stderr) && Object.keys(JSON.parse(fs.readFileSync(path.join(T, 'wiki-read.json'), 'utf8'))).length === 2, 'an unknown page: ' + bad.stderr);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('term page: its own page (terms/<name>.md) with fog, terms linking here, page markers; in the wiki and the dock', async () => {
    await page.nav(`${BASE}/#/demo/wiki/term/temperature`, 900);
    const r = await page.waitFor(`(() => { const p = document.querySelector('.sheet .term-page .term-md'); if (!p || !p.querySelector('.viz svg')) return null;
      const fog = p.querySelector('.callout-fog');
      return { h1: p.querySelectorAll('h1').length, h2: p.querySelector('h2')?.textContent, fog: fog?.querySelector('.callout-label').textContent, dashed: fog && getComputedStyle(fog).borderTopStyle,
        katex: p.querySelectorAll('.katex').length, terms: [...new Set([...p.querySelectorAll('.term')].map(t => t.dataset.term))],
        heads: [...document.querySelectorAll('.sheet > .group > .group-h')].map(g => [...g.childNodes].filter(n => !n.classList?.contains('count') && !n.classList?.contains('group-note')).map(n => n.textContent).join('').trim()),
        linked: [...document.querySelectorAll('.sheet .links-from .chip')].map(c => c.textContent) }; })()`, { timeout: 4000 });
    assert(r.h1 === 0 && r.h2 === 'What changes as you turn it' && r.katex >= 2, 'page body: ' + JSON.stringify(r));
    assert(r.fog === 'Not covered yet' && r.dashed === 'dashed', 'fog: ' + JSON.stringify(r));
    assert(r.terms.includes('softmax') && r.terms.includes('sampling'), 'terms linked inside the page: ' + r.terms);
    assert(r.heads.join() === 'Definition,What you know,Related terms,Linked from,Explained in', 'sections: ' + r.heads);
    assert(['softmax', 'sampling'].every(x => r.linked.some(c => c.includes(x))), 'linked from: ' + r.linked);
    assert(await page.eval(`!document.querySelector('.sheet .term-page .term[data-term="temperature"], .sheet .def .term[data-term="temperature"]')`), 'the term links to itself on its own page');
    await page.shot('term-page');
    await page.eval(`document.querySelector('.sheet .callout-fog').scrollIntoView({ block: 'center' })`);
    await page.shot('term-page-fog');
    await page.nav(`${BASE}/#/demo/wiki/pages`, 900);
    assert(/^Temperature T is the number/.test(await page.waitFor(`document.querySelector('.term-pages .page-sum')?.textContent`)), 'page summary is plain text');
    await page.nav(`${BASE}/#/demo/wiki/term/KV%20cache`, 900);
    assert(/No page for this term yet/.test(await page.waitFor(`document.querySelector('.sheet .group .empty-row')?.textContent`)), 'no-page note');
    await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
    const marked = await page.waitFor(`[...document.querySelectorAll('.gl-row')].filter(r => r.querySelector('.gl-has-page')).map(r => [...r.querySelector('.gl-name').childNodes].find(n => n.nodeType === 3).textContent)`);
    assert(marked.join() === 'temperature', 'page markers: ' + marked);
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    // the message may be further back than the first page of the conversation (earlier tests add messages)
    const T = `document.querySelector('.thread .term[data-term="temperature"], .thread .ref-term[data-id="temperature"]')`;
    await page.eval(`(() => { for (let i = 0; i < 5 && !${T}; i++) document.querySelector('.earlier button')?.click(); })()`);
    await page.waitFor(T, { timeout: 3000 });
    await page.eval(`document.querySelector('.thread .term[data-term="temperature"], .thread .ref-term[data-id="temperature"]').id = 'zz-temp'`);
    await page.click('#zz-temp', 300);
    const dock = await page.waitFor(`(() => { const d = document.querySelector('#dock'); return d.querySelector('.term-page .callout-fog') && { title: d.querySelector('.title-block h2').textContent,
      marker: !!d.querySelector('.gl-has-page'), btn: [...d.querySelectorAll('.actions .btn')].map(b => b.textContent).join('|') }; })()`, { timeout: 3000 });
    assert(dock.title === 'temperature' && /Open its page/.test(dock.btn), 'dock: ' + JSON.stringify(dock));
    await page.shot('term-page-dock');
    // at the top of the card, a button opens the page as the main content (the bottom one went unseen)
    await page.click('#dock .title-block .term-read', 300);
    await page.waitFor(`location.hash === '#/demo/wiki/term/temperature' && document.querySelector('#center .term-page .callout-fog')`, { timeout: 3000 });
    await page.nav(`${BASE}/#/demo/learn`, 600);
  });
  // a message in the (otherwise empty) cells topic exercising the auto-linker, tips and the
  // glossary coverage reminder
  const post = (topic, text) => execFileSync(process.execPath, [BIN, 'post', '--topic', topic], { env: ENV, stdio: 'pipe', input: text, encoding: 'utf8' });
  const lastTutor = topic => fs.readdirSync(path.join(HOME, 'topics', topic, 'journal')).sort().flatMap(f => fs.readFileSync(path.join(HOME, 'topics', topic, 'journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))).filter(e => e.role === 'tutor').at(-1);
  let termsMsg = null, postOut = '';
  await test('glossary links: every occurrence (bold, lists, tables, callouts, headings, a drawing\'s labels), plurals and case; never in code or links', async () => {
    learn('term', 'add', 'cells', 'DNA polymerase', '--short', 'The enzyme that copies DNA.', '--skill', '1.2', '--aliases', 'polymerase');
    learn('term', 'add', 'cells', 'nucleus', '--short', 'The compartment holding the DNA.', '--skill', '1.2');
    postOut = post('cells', [
      '## How polymerase works', '',
      '**Polymerase** reads the strand. DNA Polymerase is fast; polymerases are many. The polymerase\'s active site.', '',
      'The [template strand](tip:the strand being **read** (3′→5′), not the new one) is read. **Helicase** opens it. **Correct:** yes.', '',
      '- In the nucleus, and in the nuclei of many organelles', '- a **plasma membrane** item', '',
      '| part | job |', '|---|---|', '| polymerase | copies |', '',
      ':::note', 'Polymerase again, inside a callout.', ':::', '',
      '`polymerase` in code, [polymerase](https://example.com/x), {{polymerase|p}} and $x$.', '',
      '```viz bars', '{ items: [{ label: "polymerase", value: 0.6 }, { label: "nucleus", value: 0.4 }] }', '```'].join('\n'));
    termsMsg = lastTutor('cells').id;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const sel = `[id="m-${termsMsg}"] .msg-body`;
    await page.waitFor(`document.querySelector('${sel} .term')`, { timeout: 4000 });
    const r = await page.eval(`(() => { const b = document.querySelector('${sel}'), q = s => [...b.querySelectorAll(s)];
      const pol = q('.term[data-term="DNA polymerase"]:not(.viz-term)');
      return { pol: pol.map(t => t.textContent), again: pol.map(t => t.classList.contains('term-again')),
        where: pol.map(t => t.parentElement.closest('h2, strong, li, td, .callout, p')?.tagName.toLowerCase() + (t.closest('.callout') ? '+callout' : '')),
        nucleus: q('.term[data-term="nucleus"]:not(.viz-term)').map(t => t.textContent), organelle: q('.term[data-term="organelle"]').map(t => t.textContent),
        membrane: q('strong .term[data-term="cell membrane"]').length,
        bad: q('code .term, a .term, .lk .term, .katex .term').length, viz: q('.viz .bar-label .viz-term').map(t => t.dataset.term).join(),
        colors: [getComputedStyle(pol[0]).borderBottomColor, getComputedStyle(pol[1]).borderBottomColor] }; })()`);
    assert(r.pol.join('|') === "polymerase|Polymerase|DNA Polymerase|polymerases|polymerase|polymerase|Polymerase|polymerase", 'every occurrence (the last is a coloured highlight, itself the term): ' + JSON.stringify(r));
    assert(r.again.join() === 'false,true,true,true,true,true,true,false', 'first clear, repeats faint (a coloured highlight keeps its own underline): ' + r.again);
    assert(r.where.join() === 'h2,strong,p,p,p,td,p+callout,p', 'places: ' + r.where);
    assert(r.nucleus.join() === 'nucleus,nuclei' && r.organelle.join() === 'organelles' && r.membrane === 1, 'plurals and bold: ' + JSON.stringify(r));
    assert(r.bad === 0, 'linked inside code, links, highlights or maths');
    assert(r.viz === 'DNA polymerase,nucleus', 'a drawing\'s labels are terms too (their own look, web/viz/terms.js): ' + r.viz);
    assert(r.colors[0] !== r.colors[1], 'repeat looks the same as the first: ' + r.colors);
    await page.shot('terms-every-occurrence');
    await page.eval(`document.querySelectorAll('${sel} .term-again')[2].id = 'zz-again'`);
    await page.hover('#zz-again', 700);
    const head = await page.waitFor(`document.querySelector('.hovercard.on .hc-head b')?.textContent`, { timeout: 2000 });
    assert(head === 'DNA polymerase', 'card for a repeat: ' + head);
    await page.mouse('mouseMoved', 5, 5); await sleep(500);
  });
  await test('tips: [text](tip:…) reads as plain text and shows its note in a hover card', async () => {
    const sel = `[id="m-${termsMsg}"] .msg-body`;
    const r = await page.eval(`(() => { const b = document.querySelector('${sel}'), t = b.querySelector('.tipref');
      return { text: t?.textContent, para: t?.closest('p').innerText, tip: t?.dataset.tip, termInside: !!t?.querySelector('.term') }; })()`);
    assert(r.text === 'template strand' && /^The template strand is read\. Helicase opens it\./.test(r.para) && !r.termInside, JSON.stringify(r));
    assert(r.tip === 'the strand being **read** (3′→5′), not the new one', 'note: ' + r.tip);
    await page.eval(`document.querySelector('${sel} .tipref').id = 'zz-tip'`);
    await page.hover('#zz-tip', 700);
    const c = await page.waitFor(`(() => { const c = document.querySelector('.hovercard.on'); return c && { head: c.querySelector('.hc-head b')?.textContent, kind: c.querySelector('.hc-kind')?.textContent,
      body: c.querySelector('.hc-body')?.innerText, bold: c.querySelector('.hc-body strong')?.textContent }; })()`, { timeout: 2000 });
    assert(c.head === 'template strand' && c.kind === 'in this message' && /the strand being read \(3′→5′\), not the new one/.test(c.body) && c.bold === 'read', JSON.stringify(c));
    await page.shot('tip-card');
    await page.mouse('mouseMoved', 5, 5); await sleep(500);
  });
  await test('glossary coverage: post and terms-missing list bold phrases that are no term or alias', async () => {
    assert(/glossary: bold here but not in the glossary: "Helicase"\./.test(postOut) && !/Correct|Polymerase"|plasma/.test(postOut.split('glossary:')[1]), postOut);
    const out = learn('terms-missing', 'cells');
    assert(new RegExp(`^  Helicase +${termsMsg.replace('.', '\\.')}$`, 'm').test(out) && !/Polymerase|plasma membrane|Correct/.test(out), out);
    learn('term', 'add', 'cells', 'helicase', '--short', 'Unzips DNA.', '--skill', '1.2');
    // (the term is no longer listed; other tests may have left bold words of their own in this topic)
    { const after = learn('terms-missing', 'cells'); assert(!/^  Helicase /m.test(after), 'after adding it: ' + after); }
    assert(!/glossary:/.test(post('cells', 'Now **helicases** are known.')), 'plural of a known term reported');
  });
  await test('a tip\'s words carry its note everywhere in the topic: a later message, an earlier one (live), the learner\'s own lower-case words; a glossary term keeps its own card', async () => {
    post('cells', 'Before any note: the cristae fold the inner membrane, and the matrix space sits inside them.');
    const early = lastTutor('cells').id;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    post('cells', 'The [matrix space](tip:the inside of a mitochondrion, within its inner membrane) holds the enzymes. An [organelle](tip:a one-off note on a glossary word) is a compartment.');
    const tipMsg = lastTutor('cells').id;
    post('cells', 'Later: the Matrix Space again, and organelle again.');
    const later = lastTutor('cells').id;
    await api('/api/send', { topic: 'cells', kind: 'ask', text: 'so the matrix space is inside? FAKE-NOREPLY' });
    const got = await page.waitFor(`(() => { const q = id => document.querySelector('[id="m-' + id + '"] .msg-body'), mine = [...document.querySelectorAll('.msg-user .msg-body')].find(b => /so the matrix space is inside/.test(b.textContent));
      if (!q('${later}') || !mine) return null;
      const t = b => [...b.querySelectorAll('.tipref.tip-again')].map(x => x.textContent + '=' + x.dataset.from);
      return { early: t(q('${early}')), later: t(q('${later}')), mine: t(mine), term: !!q('${later}').querySelector('.term[data-term="organelle"]'), orig: q('${tipMsg}').querySelectorAll('.tipref:not(.tip-again)').length }; })()`, { timeout: 6000 });
    assert(got.early.join() === `matrix space=${tipMsg}` && got.later.join() === `Matrix Space=${tipMsg}` && got.mine.join() === `matrix space=${tipMsg}`, 'the note on the same words: ' + JSON.stringify(got));
    assert(got.term && got.orig === 2, 'a glossary word keeps its card; the tips where they were written stay: ' + JSON.stringify(got));
    await page.eval(`document.querySelector('[id="m-${later}"] .tip-again').id = 'zz-tipagain'`);
    await page.hover('#zz-tipagain', 500);
    const card = await page.waitFor(`document.querySelector('.hovercard.on')?.innerText`, { timeout: 3000 });
    assert(/inside of a mitochondrion/.test(card) && card.includes('note from #' + tipMsg.split('.')[1]), 'card: ' + card);
    await page.mouse('mouseMoved', 5, 5);
  });
  await test('more: [plain words](more:real name | detail) looks unlike a glossary term in the text and in its card, works in a table, and bin/learn names lists it', async () => {
    for (const [t, d] of [['helicase', 'Unzips DNA.'], ['nucleus', 'The compartment holding the DNA.']]) try { learn('term', 'add', 'cells', t, '--short', d, '--skill', '1.2'); } catch {}   // (there already in a full run)
    post('cells', ['The [copying machine](more:DNA polymerase III | the enzyme that does most of the copying (in bacteria); it is a *complex* of ten parts) runs along. [The clamp](more:the β sliding clamp |) holds it, and it is [fast](more:about 1000 letters a second | measured in E. coli).', '',
      '| part | job |', '|---|---|', '| [the opener](more:helicase | unzips the two strands) | opens |', '| the nucleus | holds |', '| a third | row |'].join('\n'));
    const id = lastTutor('cells').id, sel = `[id="m-${id}"] .msg-body`;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    await page.waitFor(`document.querySelectorAll('${sel} .moreref').length === 4`, { timeout: 4000 });
    const r = await page.eval(`(() => { const b = document.querySelector('${sel}'), m = [...b.querySelectorAll('.moreref')], t = b.querySelector('.term'), cs = e => getComputedStyle(e);
      return { text: m.map(x => x.textContent), more: m.map(x => x.dataset.more), inTable: !!m[3].closest('td'), cells: b.querySelectorAll('tbody tr')[0].children.length, termInside: !!b.querySelector('.moreref .term'),
        line: cs(m[0]).borderBottomStyle + '/' + cs(t).borderBottomStyle, sameColor: cs(m[0]).borderBottomColor === cs(t).borderBottomColor, para: m[0].closest('p').innerText.slice(0, 40) }; })()`);
    assert(r.text.join('|') === 'copying machine|The clamp|fast|the opener' && r.inTable && r.cells === 2 && !r.termInside, 'the phrases read as text, one in a table cell that stays two cells: ' + JSON.stringify(r));
    assert(r.more[1] === 'the β sliding clamp |' && /^helicase \| unzips/.test(r.more[3]), 'notes: ' + JSON.stringify(r.more));
    assert(r.line === 'dashed/dotted' && !r.sameColor, 'unlike a glossary term in the text: ' + JSON.stringify(r));
    const card = () => page.waitFor(`(() => { const c = document.querySelector('.hovercard.on'); return c && { more: !!c.querySelector('.hc-more'), said: c.querySelector('.hc-more-said')?.textContent, is: c.querySelector('.hc-more-is')?.textContent || '',
      name: c.querySelector('.hc-more-name')?.textContent || '', kind: c.querySelector('.hc-kind')?.textContent, body: c.querySelector('.hc-body')?.innerText || '', bold: c.querySelector('.hc-body em')?.textContent || '' }; })()`, { timeout: 2500 });
    const over = async n => { await page.mouse('mouseMoved', 5, 5); await sleep(500); await page.eval(`document.querySelectorAll('${sel} .moreref')[${n}].id = 'zz-more${n}'`); await page.hover('#zz-more' + n, 700); return card(); };
    let c = await over(0);
    assert(c.more && c.said === 'copying machine' && c.is === 'is called' && c.name === 'DNA polymerase III' && c.kind === 'more · optional' && /does most of the copying \(in bacteria\)/.test(c.body) && c.bold === 'complex', 'name and detail: ' + JSON.stringify(c));
    await page.shot('more-card');
    c = await over(1);
    assert(c.name === 'the β sliding clamp' && !c.body, 'a name alone: ' + JSON.stringify(c));
    c = await over(3);
    assert(c.name === 'helicase' && /unzips the two strands/.test(c.body), 'in a table: ' + JSON.stringify(c));
    await page.mouse('mouseMoved', 5, 5); await sleep(500);
    post('cells', 'A detail only: the fork moves [quickly](more:both strands are copied at once, one of them in pieces).');
    await page.waitFor(`document.querySelector('[id="m-${lastTutor('cells').id}"] .moreref')`, { timeout: 4000 });
    await page.eval(`document.querySelector('[id="m-${lastTutor('cells').id}"] .moreref').id = 'zz-detail'`);
    await page.hover('#zz-detail', 700);
    c = await card();
    assert(!c.name && !c.is && /both strands are copied at once/.test(c.body), 'no bar: the whole note is detail: ' + JSON.stringify(c));
    await page.mouse('mouseMoved', 5, 5); await sleep(500);
    const out = learn('names', 'cells');
    assert(/5 real names and details/.test(out) && new RegExp(`${id.replace('.', '\\.')}.*"the opener" = helicase \\(term\\): unzips the two strands`).test(out) && /"copying machine" = DNA polymerase III: the enzyme/.test(out) && /"quickly" = \(no name given\): both strands/.test(out), out);
    assert(JSON.parse(learn('names', 'cells', '--json', '--last', '2')).length === 2, 'json, the newest two');
  });
  await test('a link to one table of a message: msg:ID#table-row2 shows that table whole in its card with the row marked, a click opens the message at it; msg:#table is the message\'s own; post refuses a table that is not there', async () => {
    post('cells', ['Two tables.', '', '| part | job |', '|---|---|', '| ribosome | builds |', '| nucleus | holds |', '', 'Then:', '', '| gas | where |', '|---|---|', '| oxygen | in |', '| carbon dioxide | out |', '| nitrogen | both |', '',
      'See [the last row of the second](msg:#table2-row3) and the picture:', '', '```viz bars', '{ items: [{ label: "in", value: 0.6 }, { label: "out", value: 0.4 }] }', '```'].join('\n'));
    const src = lastTutor('cells').id;
    const bad = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells'], { env: ENV, encoding: 'utf8', input: `As in [that table](msg:${src}#table3) and [x](msg:${src}#chart).` });
    assert(bad.status !== 0 && /has 2 tables, the link wants table 3/.test(bad.stdout + bad.stderr) && /"#chart" names no block/.test(bad.stdout + bad.stderr), 'refused: ' + bad.stdout + bad.stderr);
    post('cells', `Later: [the carbon dioxide row](msg:${src}#table2-row2), [the first table](msg:${src}#table) and [the bars](msg:${src}#fig). Plain: [the message](msg:${src}).`);
    const id = lastTutor('cells').id, sel = `[id="m-${id}"] .msg-body`;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    await page.waitFor(`document.querySelectorAll('${sel} .ref-block').length === 3`, { timeout: 4000 });
    const refs = await page.eval(`[...document.querySelectorAll('${sel} .ref-msg')].map((b, i) => (b.id = 'zz-blk' + i, b.dataset.id + '#' + (b.dataset.block || '')))`);
    assert(refs.join() === `${src}#table2-row2,${src}#table,${src}#fig,${src}#`, 'the links: ' + refs);
    const card = () => page.waitFor(`(() => { const c = document.querySelector('.hovercard.on'); return c && { kind: c.querySelector('.hc-kind')?.textContent || '', tables: c.querySelectorAll('table').length, rows: c.querySelectorAll('tbody tr').length,
      first: c.querySelector('th')?.textContent, marked: c.querySelector('tr.hc-row')?.innerText.replace(/\\s+/g, ' ').trim(), viz: !!c.querySelector('.viz .bar-row'), text: c.querySelector('.hc-body').innerText.slice(0, 30), w: c.offsetWidth }; })()`, { timeout: 2500 });
    const away = async () => { await page.mouse('mouseMoved', 5, 5); await sleep(500); };
    await page.hover('#zz-blk0', 700);
    let c = await card();
    assert(c.kind === 'table 2, row 2' && c.tables === 1 && c.rows === 3 && c.first === 'gas' && c.marked === 'carbon dioxide out' && c.w > 420, 'the second table, whole, its row marked: ' + JSON.stringify(c));
    await page.shot('block-card');
    await away(); await page.hover('#zz-blk1', 700); c = await card();
    assert(c.kind === 'table 1' && c.first === 'part' && !c.marked, 'the first table: ' + JSON.stringify(c));
    await away(); await page.hover('#zz-blk2', 700); c = await card();
    assert(c.kind === 'figure' && c.viz && !c.tables, 'the drawing: ' + JSON.stringify(c));
    await away(); await page.hover('#zz-blk3', 700); c = await card();
    assert(!c.kind && /^Two tables/.test(c.text), 'a plain msg: link previews the message as before: ' + JSON.stringify(c));
    await away();
    await page.click('#zz-blk0', 600);
    const dock = await page.waitFor(`(() => { const t = document.querySelectorAll('#dock .msg table')[1]; return t && t.classList.contains('block-flash') && { row: t.querySelector('tr.block-flash')?.innerText.replace(/\\s+/g, ' ').trim() }; })()`, { timeout: 3000 });
    assert(dock.row === 'carbon dioxide out', 'the side panel, at the table and its row: ' + JSON.stringify(dock));
    // the message's own table: a copy of it in the card, and a click leads to it in place
    await page.eval(`document.querySelector('[id="m-${src}"] .ref-block').id = 'zz-own'`);
    await page.eval(`document.querySelector('#zz-own').scrollIntoView({ block: 'center' })`); await sleep(300);
    await page.hover('#zz-own', 700); c = await card();
    assert(c.kind === 'table 2, row 3' && c.marked === 'nitrogen both', 'its own table: ' + JSON.stringify(c));
    await page.click('#zz-own', 500);
    assert(await page.eval(`(() => { const t = document.querySelectorAll('[id="m-${src}"] table')[1]; return t.classList.contains('block-flash') && t.querySelector('tr.block-flash')?.textContent.includes('nitrogen') && !document.querySelector('.hovercard'); })()`), 'own table shown in place');
  });
  await test('a link to another topic\'s message: msg:<topic>/<id> shows it in a card with its topic\'s name (a block too), a click opens that topic at it with a way back; post refuses an unknown topic, a missing message, and a bare id only another topic has', async () => {
    const refuse = text => { const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells'], { env: ENV, encoding: 'utf8', input: text }); return r.status !== 0 ? r.stdout + r.stderr : null; };
    let out = refuse('See [this](msg:nosuch/2026-01-05.2).');
    assert(out && /no topic "nosuch"/.test(out), 'an unknown topic: ' + out);
    out = refuse('See [this](msg:demo/2026-01-05.999).');
    assert(out && /no such message in demo/.test(out), 'a message the other topic does not have: ' + out);
    out = refuse('See [this](msg:2026-01-05.2).');
    assert(out && /demo has one: if that is the one, write msg:demo\/2026-01-05\.2/.test(out), 'a bare id is this topic\'s; the other topic\'s is named: ' + out);
    post('cells', 'As in the other course: [the welcome](msg:demo/2026-01-05.2), [its picture](msg:demo/2026-01-05.2#fig).');
    const src = lastTutor('cells').id, sel = `[id="m-${src}"] .msg-body`;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    await page.waitFor(`document.querySelectorAll('${sel} .ref-other').length === 2`, { timeout: 4000 });
    await page.eval(`[...document.querySelectorAll('${sel} .ref-other')].forEach((b, i) => b.id = 'zz-x' + i)`);
    const card = () => page.waitFor(`(() => { const c = document.querySelector('.hovercard.on'); return c && { topic: c.querySelector('.hc-topic')?.textContent, kind: c.querySelector('.hc-kind')?.textContent || '',
      text: c.querySelector('.hc-body')?.innerText.slice(0, 40), foot: c.querySelector('.hc-foot')?.textContent, viz: !!c.querySelector('.hc-body .viz') }; })()`, { timeout: 3000 });
    await page.hover('#zz-x0', 900);
    let c = await card();
    assert(c.topic === 'How LLMs work (demo)' && /Welcome to/.test(c.text) && /Click to open How LLMs work \(demo\) at this message/.test(c.foot), 'the card, with the topic: ' + JSON.stringify(c));
    await page.shot('cross-topic-card-dark');
    await page.dark(false); await sleep(250); await page.shot('cross-topic-card-light'); await page.dark(true);
    await page.mouse('mouseMoved', 5, 5); await sleep(500);
    await page.hover('#zz-x1', 900); c = await card();
    assert(c.topic === 'How LLMs work (demo)' && c.kind === 'figure' && c.viz, 'a block of the other topic\'s message: ' + JSON.stringify(c));
    await page.mouse('mouseMoved', 5, 5); await sleep(500);
    await page.click('#zz-x0', 1200);
    const there = await page.waitFor(`(() => { const m = document.querySelector('[id="m-2026-01-05.2"]'); const b = document.querySelector('.came-from'); return m && b && { hash: location.hash, sel: document.querySelector('#topicSel').value, flash: m.classList.contains('flash'), back: b.innerText.replace(/\\s+/g, ' ').trim() }; })()`, { timeout: 4000 });
    assert(there.hash === '#/demo/learn/m/2026-01-05.2' && there.sel === 'demo' && there.flash && /Back to Cell biology \(demo\)/.test(there.back), 'that topic, at the message, a way back: ' + JSON.stringify(there));
    await page.shot('cross-topic-opened-dark');
    await page.dark(false); await sleep(250); await page.shot('cross-topic-opened-light'); await page.dark(true);
    await page.click('.came-from .came-back', 1200);
    const back = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${src}"]'); return m && document.querySelector('#topicSel').value === 'cells' && { hash: location.hash, bar: !!document.querySelector('.came-from') }; })()`, { timeout: 4000 });
    assert(back.hash === `#/cells/learn/m/${src}` && !back.bar, 'back at the message the link was in: ' + JSON.stringify(back));
    // the browser's Back does the same; a block link opens the other topic at its block
    await page.eval(`[...document.querySelectorAll('${sel} .ref-other')].forEach((b, i) => b.id = 'zz-x' + i)`);
    await page.click('#zz-x1', 1200);
    await page.waitFor(`document.querySelector('#topicSel').value === 'demo' && document.querySelector('[id="m-2026-01-05.2"] .block-flash')`, { timeout: 4000 });
    await page.eval('history.back()'); await sleep(1200);
    const b2 = await page.waitFor(`document.querySelector('#topicSel').value === 'cells' && { hash: location.hash, bar: !!document.querySelector('.came-from') }`, { timeout: 4000 });
    assert(b2.hash === `#/cells/learn/m/${src}` && !b2.bar, 'browser Back: ' + JSON.stringify(b2));
  });
  await test('links are real links (#202): every link in a message, a wiki page and a card is an <a href> to the address that opens it; a fresh page on each address shows it; Ctrl and middle clicks open a new tab, a plain click does what it did', async () => {
    const pageFile = path.join(HOME, 'topics/demo/pages/zz-links.md');
    const fresh = async (href, ready, what) => { await page.nav('about:blank', 150); await page.nav(BASE + '/' + href, 900); return page.waitFor(ready, { timeout: 8000 }).catch(() => { throw new Error(`a fresh page on ${href}: ${what}`); }); };
    const newTabs = async before => (await page.tabs()).filter(t => !before.some(b => b.id === t.id));
    let opened = [];
    try {
      post('cells', 'A message of the cells course, for a link from another topic.');
      const C = lastTutor('cells').id;
      post('demo', ['Two rows:', '', '| part | n |', '|---|---|', '| x | 1 |', '| y | 2 |'].join('\n'));
      const A = lastTutor('demo').id;
      post('demo', ['Its own table:', '', '| k | v |', '|---|---|', '| p | 3 |', '',
        `Links: [the token](term:token), [the skill](skill:4.2), [the foundation](skill:linalg), [the page](wiki:page/residual-stream), [the map](map:tok),`,
        `[that message](msg:${A}), [its row](msg:${A}#table-row2), [the cells one](msg:cells/${C}), [my table](msg:#table). And the temperature, a glossary word.`].join('\n'));
      const B = lastTutor('demo').id, sel = `[id="m-${B}"] .msg-body`;
      fs.writeFileSync(pageFile, ['# Links page', '', '| p | q |', '|---|---|', '| one | 1 |', '| two | 2 |', '', 'See [the second row](msg:#table-row2).'].join('\n'));
      await page.nav('about:blank', 150); await page.nav(`${BASE}/#/demo/learn/m/${B}`, 1200);
      await page.waitFor(`document.querySelectorAll('${sel} .ref').length === 9 && document.querySelector('${sel} .term[data-term="temperature"]')`, { timeout: 5000 });
      const links = await page.eval(`[...document.querySelectorAll('${sel} .ref, ${sel} .term[data-term="temperature"]')].map((a, i) => (a.id = 'zz-l' + i, { tag: a.tagName, href: a.getAttribute('href'), drag: a.getAttribute('draggable'), tab: a.tabIndex }))`);
      const want = ['#/demo/wiki/term/token', '#/demo/wiki/skill/4.2', '#/demo/tree/linalg', '#/demo/wiki/page/residual-stream', '#/demo/map/tok',
        `#/demo/learn/m/${A}`, `#/demo/learn/m/${A}/table-row2`, `#/cells/learn/m/${C}`, '#', '#/demo/wiki/term/temperature'];
      assert(links.length === want.length && links.every((l, i) => l.tag === 'A' && l.drag === 'false' && l.href === want[i]), 'each link, its address: ' + JSON.stringify(links));
      assert(links.at(-1).tab === -1 && links[0].tab === 0, 'a glossary word stays out of the Tab order (a message has dozens), a link the tutor wrote is in it: ' + JSON.stringify(links));
      // msg:#table: its address is the message it stands in, given when the pointer comes to it
      await page.hover('#zz-l8', 400);
      assert(await page.eval(`document.querySelector('#zz-l8').getAttribute('href')`) === `#/demo/learn/m/${B}/table`, 'msg:#table: ' + await page.eval(`document.querySelector('#zz-l8').getAttribute('href')`));
      // a card's links are links too (a term's parts)
      await page.mouse('mouseMoved', 5, 5); await sleep(400);
      const bpe = await page.eval(`(() => { const t = [...document.querySelectorAll('.thread .term[data-term="BPE"]')].pop(); if (!t) return false; t.id = 'zz-bpe'; t.scrollIntoView({ block: 'center' }); return true; })()`);
      if (bpe) {
        await page.hover('#zz-bpe', 700);
        const parts = await page.waitFor(`(() => { const p = [...document.querySelectorAll('.hovercard .hc-parts .ref-term')]; return p.length && p.map(a => a.tagName + ' ' + a.getAttribute('href')); })()`, { timeout: 2500 });
        assert(parts.includes('A #/demo/wiki/term/token'), 'a card\'s links: ' + parts);
        await page.mouse('mouseMoved', 5, 5); await sleep(500);
      }
      // a plain click does what it did: the term's card in the side panel, the address unchanged
      const hash0 = await page.eval('location.hash');
      await page.eval(`document.querySelector('#zz-l9').scrollIntoView({ block: 'center' })`); await sleep(200);
      await page.click('#zz-l9', 600);
      const dockTerm = () => page.eval(`(document.querySelector('#dock .title-block h2')?.firstChild?.textContent || '') + ' ' + location.hash`);
      assert(await dockTerm() === 'temperature ' + hash0, 'a plain click on a glossary word: its card in the side panel, as before: ' + await dockTerm());
      await page.click('#zz-l0', 600);
      assert(await dockTerm() === 'token ' + hash0, 'a plain click on a term: link: ' + await dockTerm());
      // Ctrl+click and a middle click: a new tab on the address; nothing changes here
      let before = await page.tabs();
      const at = await page.center('#zz-l1');
      await page.mouse('mouseMoved', at[0], at[1]);
      await page.mouse('mousePressed', at[0], at[1], { clickCount: 1, modifiers: 2 }); await page.mouse('mouseReleased', at[0], at[1], { clickCount: 1, modifiers: 2 });
      await until(async () => (await newTabs(before)).length, 'a tab opened by Ctrl+click', 5000);
      opened.push(...await newTabs(before));
      assert(opened.length === 1 && opened[0].url.endsWith('#/demo/wiki/skill/4.2'), 'Ctrl+click: ' + JSON.stringify(opened));
      await page.front();
      assert(await dockTerm() === 'token ' + hash0, 'Ctrl+click leaves this tab as it was: ' + await dockTerm());
      before = await page.tabs();
      const at2 = await page.center('#zz-l9');
      await page.mouse('mouseMoved', at2[0], at2[1]);
      await page.mouse('mousePressed', at2[0], at2[1], { clickCount: 1, button: 'middle' }); await page.mouse('mouseReleased', at2[0], at2[1], { clickCount: 1, button: 'middle' });
      await until(async () => (await newTabs(before)).length, 'a tab opened by a middle click', 5000);
      const mid = await newTabs(before); opened.push(...mid);
      assert(mid.length === 1 && mid[0].url.endsWith('#/demo/wiki/term/temperature'), 'middle click: ' + JSON.stringify(mid));
      await page.front();
      assert(await dockTerm() === 'token ' + hash0, 'a middle click leaves this tab as it was: ' + await dockTerm());
      await page.closeTabs(opened.map(t => t.id)); opened = [];
      // each address, opened fresh (a new tab), shows what the link names
      await fresh(want[0], `document.body.dataset.view === 'wiki' && document.querySelector('#center .title-block h2')?.firstChild?.textContent === 'token'`, 'the term\'s page');
      await fresh(want[1], `document.body.dataset.view === 'wiki' && document.querySelector('#center .title-block h2 .sid')?.textContent === '4.2'`, 'the skill\'s page');
      await fresh(want[2], `document.body.dataset.view === 'tree' && /Linear algebra/.test(document.querySelector('.tree-pop .tree-pop-name')?.textContent || '')`, 'the foundation in the tree');
      await fresh(want[3], `document.body.dataset.view === 'wiki' && document.querySelector('#center .page-md .viz')`, 'the wiki page');
      await fresh(want[4], `document.body.dataset.view === 'map' && document.querySelector('#dock .crumb b')?.textContent === 'Concept map node'`, 'the map at its node');
      await fresh(want[5], `document.querySelector('[id="m-${A}"].flash')`, 'the conversation at the message');
      const row = await fresh(want[6], `document.querySelector('[id="m-${A}"] tr.block-flash')?.textContent`, 'the message at its table\'s row');
      assert(/y\s*2/.test(row), 'the row: ' + row);
      await fresh(want[7], `document.querySelector('#topicSel').value === 'cells' && document.querySelector('[id="m-${C}"].flash')`, 'the other topic at its message');
      await fresh(`#/demo/learn/m/${B}/table`, `document.querySelector('[id="m-${B}"] table.block-flash')`, 'msg:#table of a message');
      // msg:#table on a wiki page: the page at that table and row
      await fresh('#/demo/wiki/page/zz-links', `document.querySelector('#center .page-md a.ref-block')`, 'the page with a msg:#table');
      await page.eval(`document.querySelector('#center .page-md a.ref-block').id = 'zz-pb'`);
      await page.hover('#zz-pb', 400);
      assert(await page.eval(`document.querySelector('#zz-pb').getAttribute('href')`) === '#/demo/wiki/page/zz-links/table-row2', 'msg:#table on a page: ' + await page.eval(`document.querySelector('#zz-pb').getAttribute('href')`));
      await page.click('#zz-pb', 500);
      assert(await page.eval(`location.hash === '#/demo/wiki/page/zz-links' && !!document.querySelector('#center .page-md tr.block-flash')`), 'a plain click shows it in place, as before');
      const prow = await fresh('#/demo/wiki/page/zz-links/table-row2', `document.querySelector('#center .page-md tr.block-flash')?.textContent`, 'the page at its table\'s row');
      assert(/two/.test(prow), 'the page\'s row: ' + prow);
    } finally {
      if (opened.length) await page.closeTabs(opened.map(t => t.id));
      fs.rmSync(pageFile, { force: true });
      await page.front().catch(() => {});
    }
  });
  await test('what leads to a place in the wiki and the side panel is a real link too (#202): chips, rows, "Open its page", a message line carry its address; a plain click goes as before, Ctrl+click opens a new tab', async () => {
    let opened = [];
    try {
      await page.nav('about:blank', 150); await page.nav(`${BASE}/#/demo/wiki`, 1200);
      await page.waitFor(`document.querySelector('.mp-contents .mp-terms .chip')`, { timeout: 5000 });
      const home = await page.eval(`(() => { const a = e => e && e.tagName + ' ' + e.getAttribute('href'); return { chip: a([...document.querySelectorAll('.mp-terms .chip')].find(c => c.textContent === 'token')),
        ch: a(document.querySelector('.mp-ch[data-skill="1"] .mp-ch-h')), sk: a(document.querySelector('.mp-sk-h')), pages: a([...document.querySelectorAll('.mp-links .btn')].find(b => /^Pages/.test(b.textContent))) }; })()`);
      assert(home.chip === 'A #/demo/wiki/term/token' && home.ch === 'A #/demo/wiki/skill/1' && /^A #\/demo\/wiki\/skill\/1\.1$/.test(home.sk) && home.pages === 'A #/demo/wiki/pages', 'the main page: ' + JSON.stringify(home));
      // a plain click: the term's page, in this tab, as before
      await page.eval(`[...document.querySelectorAll('.mp-terms .chip')].find(c => c.textContent === 'token').id = 'zz-chip'`);
      await page.click('#zz-chip', 800);
      assert(await page.eval(`location.hash === '#/demo/wiki/term/token' && document.querySelector('#center .title-block h2')?.firstChild?.textContent === 'token'`), 'a plain click on a term chip opens its page here');
      // its page: the skill chip, the message lines
      const pg = await page.eval(`(() => { const a = e => e && e.tagName + ' ' + e.getAttribute('href'); return { skill: a(document.querySelector('#center .title-meta .chip-btn')), msg: a(document.querySelector('#center .msgline')), id: document.querySelector('#center .msgline')?.querySelector('.msgline-id') && document.querySelector('#center .msgline').getAttribute('href').split('/').pop() }; })()`);
      assert(pg.skill === 'A #/demo/wiki/skill/1.1' && /^A #\/demo\/learn\/m\/2026-/.test(pg.msg), 'the term page: ' + JSON.stringify(pg));
      // the glossary: a name, and Enter in its filter still opens the first
      await page.eval(`location.hash = '#/demo/wiki/glossary'`); await sleep(700);
      assert(await page.eval(`document.querySelector('.sheet .gl-name').tagName === 'A' && /^#\\/demo\\/wiki\\/term\\//.test(document.querySelector('.sheet .gl-name').getAttribute('href'))`), 'a glossary name is a link');
      await page.eval(`(() => { const q = document.querySelector('.sheet input[type=search]'); q.value = 'tokenizer'; q.dispatchEvent(new Event('input')); q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`); await sleep(700);
      assert(await page.eval(`location.hash === '#/demo/wiki/term/tokenizer'`), 'Enter in the filter: ' + await page.eval('location.hash'));
      // a skill chip inside a page row (the row a link, the chip a button in it): the skill's page, not the row's
      await page.eval(`location.hash = '#/demo/wiki/pages'`); await sleep(700);
      const psk = await page.eval(`(() => { const c = document.querySelector('.page-list:not(.term-pages) .page-row .chip-skill'); if (!c) return null; c.id = 'zz-psk'; c.scrollIntoView({ block: 'center' }); return c.textContent; })()`);
      assert(psk, 'a skill chip in a page row');
      await page.click('#zz-psk', 800);
      assert(await page.eval(`location.hash`) === `#/demo/wiki/skill/${psk}`, 'a skill chip in a page row opens the skill: ' + await page.eval('location.hash'));
      // the side panel: "Open its page", a message line, the glossary's rows; a plain click stays in the panel
      await page.eval('location.hash = "#/demo/learn"'); await sleep(900);
      await page.eval(`(() => { document.querySelector('.dock-head .seg button').click(); })()`); await sleep(300);
      const gl = await page.eval(`(() => { const i = [...document.querySelectorAll('#dock .gl-item')].find(x => /^temperature/.test(x.querySelector('.gl-term')?.textContent || '')); i.id = 'zz-gli'; return i.tagName + ' ' + i.getAttribute('href'); })()`);
      assert(gl === 'A #/demo/wiki/term/temperature', 'a row of the side panel\'s glossary: ' + gl);
      await page.click('#zz-gli', 600);
      const dock = await page.eval(`(() => { const a = [...document.querySelectorAll('#dock .actions .btn')].find(b => /Open its page|Open in wiki/.test(b.textContent)), m = document.querySelector('#dock .msgline'); if (m) m.id = 'zz-ml';
        return { title: document.querySelector('#dock .title-block h2')?.firstChild?.textContent, open: a && a.tagName + ' ' + a.getAttribute('href'), msg: m && m.tagName + ' ' + m.getAttribute('href'), hash: location.hash }; })()`);
      assert(dock.title === 'temperature' && dock.open === 'A #/demo/wiki/term/temperature' && /^A #\/demo\/learn\/m\/2026-/.test(dock.msg) && dock.hash === '#/demo/learn', 'the term in the side panel: ' + JSON.stringify(dock));
      await page.click('#zz-ml', 600);
      assert(await page.eval(`document.querySelector('#dock .crumb b')?.textContent === 'Message' && location.hash === '#/demo/learn'`), 'a plain click on a message line: the message in the side panel, as before');
      // Ctrl+click on "Show in conversation": a new tab at the message; this one as it was
      const show = await page.eval(`(() => { const b = [...document.querySelectorAll('#dock .actions .btn')].find(b => /Show in conversation/.test(b.textContent)); b.id = 'zz-show'; return b.tagName + ' ' + b.getAttribute('href'); })()`);
      assert(/^A #\/demo\/learn\/m\/2026-/.test(show), '"Show in conversation": ' + show);
      const before = await page.tabs(), at = await page.center('#zz-show');
      await page.mouse('mouseMoved', at[0], at[1]);
      await page.mouse('mousePressed', at[0], at[1], { clickCount: 1, modifiers: 2 }); await page.mouse('mouseReleased', at[0], at[1], { clickCount: 1, modifiers: 2 });
      await until(async () => (await page.tabs()).length > before.length, 'a tab opened by Ctrl+click', 5000);
      opened = (await page.tabs()).filter(t => !before.some(b => b.id === t.id));
      await page.front();
      assert(opened.length === 1 && opened[0].url.endsWith(show.slice(2)) && await page.eval(`document.querySelector('#dock .crumb b')?.textContent === 'Message' && location.hash === '#/demo/learn'`), 'Ctrl+click: ' + JSON.stringify(opened));
      // a fresh page on a message line's address: the conversation at it
      const id = show.split('/').pop();
      await page.nav('about:blank', 150); await page.nav(`${BASE}/#/demo/learn/m/${id}`, 900);
      await page.waitFor(`document.querySelector('[id="m-${id}"].flash')`, { timeout: 6000 });
    } finally {
      if (opened.length) await page.closeTabs(opened.map(t => t.id));
      await page.front().catch(() => {});
    }
  });
  // The sidebar's reviews stopped at eight, and the count with them: with months of a topic, what
  // was due past the eighth was nowhere (docs/design.md, "No list is cut without saying so")
  await test('Due for review: past eight, the count is all of them and a last row shows the rest', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    const r = await page.eval(`(async () => { const m = await import('/js/app.js'), notes = m.app.topic.notes, was = notes?.items;
      const items = Array.from({ length: 12 }, (_, i) => ({ id: 'zz' + i, kind: 'review', status: 'open', skill: '1.1', text: 'Re-test ' + i }));
      m.app.topic.notes = { ...(notes || {}), items: [...(was || []), ...items] }; m.renderLeft();
      const look = () => ({ count: document.querySelector('#left .group:has(.review-list) .count')?.textContent, rows: document.querySelectorAll('#left .review-list .rv').length, more: document.querySelector('#dueMore')?.textContent || '' });
      const before = look(); document.querySelector('#dueMore').click(); const all = look();
      document.querySelector('#dueMore').click(); const back = look();
      m.app.topic.notes = notes; m.renderLeft(); return { before, all, back }; })()`);
    const n = Number(r.before.count);
    assert(n > 12 && r.before.rows === 8 && r.before.more === `Show all ${n}`, 'eight shown, all counted: ' + JSON.stringify(r));
    assert(r.all.rows === n && r.all.more === 'Show fewer' && r.back.rows === 8, 'the row shows them all, and folds back: ' + JSON.stringify(r));
  });
  await test('the rest of what leads to a place is a link too (#206, #212): the top bar\'s views, the wiki\'s and the notebook\'s tabs, the sidebar\'s skills and reviews, search results, a message\'s skill chips and number, the Questions page\'s message links, the tree\'s and the map\'s nodes; Ctrl or ⌘ (a Mac) with a click is the browser\'s (a new tab), a plain click does what it did, and each looks as it did', async () => {
    let opened = [];
    const newTabs = async before => (await page.tabs()).filter(t => !before.some(b => b.id === t.id));
    // a real Ctrl+click (CDP modifiers: 2) on it: the addresses of the tabs it opened
    const ctrlClick = async sel => {
      const before = await page.tabs(), at = await page.center(sel);
      if (!at) throw new Error('nothing to click: ' + sel);
      await page.mouse('mouseMoved', at[0], at[1]);
      await page.mouse('mousePressed', at[0], at[1], { clickCount: 1, modifiers: 2 }); await page.mouse('mouseReleased', at[0], at[1], { clickCount: 1, modifiers: 2 });
      await until(async () => (await newTabs(before)).length, 'a tab opened by Ctrl+click on ' + sel, 5000);
      const n = await newTabs(before); opened.push(...n); await page.front();
      return n.map(t => t.url.replace(/^[^#]*/, '')).join(' ');
    };
    // ⌘+click (a Mac; Chrome on Linux has no new tab for it): the app leaves it to the browser,
    // nothing of its own (the default not prevented, the address and the side panel as they were)
    const metaLeft = sel => page.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}), h0 = location.hash, d0 = document.querySelector('#dock .crumb')?.textContent;
      let seen = null; const spy = ev => { seen = ev.defaultPrevented; ev.preventDefault(); }; window.addEventListener('click', spy);
      e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true })); window.removeEventListener('click', spy);
      return seen === false && location.hash === h0 && document.querySelector('#dock .crumb')?.textContent === d0; })()`);
    // a link, with its address, that looks as the button it was: no underline, not the browser's link blue
    const link = sel => page.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return 'none'; const c = getComputedStyle(e);
      return e.tagName.toUpperCase() + ' ' + e.getAttribute('href') + (c.textDecorationLine !== 'none' ? ' UNDERLINED' : '') + (c.color === 'rgb(0, 0, 238)' ? ' BLUE' : ''); })()`);
    const crumb = () => page.eval(`(document.querySelector('#dock .crumb b')?.textContent || '') + ' | ' + (document.querySelector('#dock .title-block h2')?.textContent || '') + ' | ' + location.hash`);
    try {
      // the top bar: each view a link to this topic's; a plain click goes there; Ctrl and ⌘ are the browser's (#212: "click on wiki with cmd")
      await page.nav('about:blank', 150); await page.nav(`${BASE}/#/demo/learn`, 1200);
      await page.waitFor(`document.querySelector('.views a.on')?.dataset.view === 'learn'`, { timeout: 5000 });
      for (const v of ['learn', 'map', 'tree', 'wiki', 'notebook', 'questions']) assert(await link(`.views a[data-view="${v}"]`) === `A #/demo/${v}`, `the top bar's ${v}: ` + await link(`.views a[data-view="${v}"]`));
      const bar = await page.eval(`(() => { const r = e => e.getBoundingClientRect(), a = document.querySelector('.views a[data-view="wiki"]'), on = document.querySelector('.views a.on'), c = getComputedStyle(a);
        return { h: r(a).height, inRow: Math.abs(r(a).top - r(on).top) < 1, weight: getComputedStyle(on).fontWeight, ico: !!a.querySelector('.ico') }; })()`);
      assert(bar.h === 24 && bar.inRow && +bar.weight >= 600 && bar.ico, 'the top bar looks as it did: ' + JSON.stringify(bar));
      assert(await ctrlClick('.views a[data-view="wiki"]') === '#/demo/wiki', 'Ctrl+click on Wiki: a new tab on the wiki');
      assert(await page.eval(`location.hash === '#/demo/learn' && document.querySelector('.views a.on').dataset.view === 'learn'`), 'Ctrl+click leaves this tab where it was');
      assert(await metaLeft('.views a[data-view="wiki"]'), '⌘+click on Wiki is the browser\'s');
      await page.click('.views a[data-view="wiki"]', 700);
      assert(await page.eval(`location.hash === '#/demo/wiki' && document.querySelector('.views a.on').dataset.view === 'wiki' && document.body.dataset.view === 'wiki'`), 'a plain click on Wiki opens it here');
      // the wiki's tabs, and a skill chip in a page row (a link inside the row's link: Ctrl+click opens the chip's)
      for (const [i, tab] of ['home', 'pages', 'glossary'].entries()) assert(await link(`.view .tabs a.tab:nth-child(${i + 1})`) === `A #/demo/wiki/${tab}`, 'a wiki tab: ' + await link(`.view .tabs a.tab:nth-child(${i + 1})`));
      assert(await ctrlClick('.view .tabs a.tab:nth-child(3)') === '#/demo/wiki/glossary', 'Ctrl+click on the Glossary tab');
      await page.click('.view .tabs a.tab:nth-child(2)', 700);
      assert(await page.eval(`location.hash === '#/demo/wiki/pages' && document.querySelector('.view .tabs a.tab.on')?.textContent === 'Pages'`), 'a plain click on a wiki tab');
      const psk = await page.eval(`(() => { const c = document.querySelector('.page-list:not(.term-pages) .page-row .chip-skill'); c.id = 'zz-psk'; c.scrollIntoView({ block: 'center' }); return c.textContent; })()`);
      assert(await link('#zz-psk') === `A #/demo/wiki/skill/${psk}`, 'a skill chip in a page row: ' + await link('#zz-psk'));
      assert(await ctrlClick('#zz-psk') === `#/demo/wiki/skill/${psk}` && await page.eval(`location.hash === '#/demo/wiki/pages'`), 'Ctrl+click on a skill chip in a page row: the chip\'s address, not the row\'s');
      await page.click('#zz-psk', 700);
      assert(await page.eval(`location.hash`) === `#/demo/wiki/skill/${psk}`, 'a plain click on that chip: the skill\'s page');
      // the notebook's tabs
      await page.eval(`location.hash = '#/demo/notebook/cheatsheet'`); await sleep(700);
      assert(await link('.view .tabs a.tab.on') === 'A #/demo/notebook/cheatsheet', 'a notebook tab: ' + await link('.view .tabs a.tab.on'));
      // the left sidebar: a skill row leads to its wiki page (a plain click: the side panel, as before); its fold button only folds
      await page.eval(`location.hash = '#/demo/learn'`); await sleep(900);
      // (the sidebar is drawn again on a click: the row found by its skill)
      const rowId = await page.eval(`document.querySelector('#left .trow.child .sid').textContent`), row = `#left .trow[href="#/demo/wiki/skill/${rowId}"]`;
      assert(await link(row) === `A #/demo/wiki/skill/${rowId}`, 'a sidebar row: ' + await link(row));
      assert(await page.eval(`(() => { const r = document.querySelector(${JSON.stringify(row)}), n = r.querySelector('.name'); return getComputedStyle(r).textAlign === 'left' && n.getBoundingClientRect().left - r.querySelector('.sid').getBoundingClientRect().right < 12; })()`), 'a sidebar row\'s name is where it was, next to its number');
      await page.click(row, 600);
      assert((await crumb()).endsWith(`| #/demo/learn`) && (await crumb()).includes(rowId), 'a plain click on a sidebar row: the skill in the side panel, the address unchanged: ' + await crumb());
      assert(await ctrlClick(row) === `#/demo/wiki/skill/${rowId}`, 'Ctrl+click on a sidebar row');
      const rows0 = await page.eval(`document.querySelectorAll('#left .trow').length`);
      await page.click('#left .trow.parent .tw', 500);
      assert(await page.eval(`document.querySelectorAll('#left .trow').length`) < rows0 && await page.eval(`location.hash`) === '#/demo/learn', 'the fold button in a row folds it and goes nowhere');
      await page.click('#left .trow.parent .tw', 500);
      const rv = await page.eval(`(() => { const r = document.querySelector('#left .rv-name'); return r && r.tagName === 'A' ? r.getAttribute('href') : r && r.tagName; })()`);
      assert(/^#\/demo\/wiki\/skill\/\d/.test(rv), 'a "Due for review" entry: ' + rv);
      // a message's head: its skill chip and its number (a fixture message tagged 1.1)
      await page.eval(`location.hash = '#/demo/learn/m/2026-01-05.3'`);
      await page.waitFor(`document.querySelector('[id="m-2026-01-05.3"] .msg-head .chip-skill')`, { timeout: 5000 });
      const hc = await link('[id="m-2026-01-05.3"] .msg-head .chip-skill'), mid = await link('[id="m-2026-01-05.3"] .msg-head .msg-id');
      assert(hc === 'A #/demo/wiki/skill/1.1' && mid === 'A #/demo/learn/m/2026-01-05.3', 'a message\'s head: ' + JSON.stringify({ hc, mid }));
      await page.eval(`document.querySelector('[id="m-2026-01-05.3"] .msg-head .chip-skill').id = 'zz-hc'`);
      assert(await metaLeft('#zz-hc'), '⌘+click on a skill chip is the browser\'s');
      // search: each result a link to where it leads; a plain click as before; Shift stays the app's (the side panel)
      await page.eval(`document.querySelector('#searchBtn').click()`);
      await page.waitFor(`!!document.querySelector('.search-input')`, { timeout: 3000 });
      await page.eval(`(() => { const i = document.querySelector('.search-input'); i.value = 'token'; i.dispatchEvent(new Event('input')); })()`);
      await page.waitFor(`document.querySelectorAll('.sr').length > 2`, { timeout: 3000 });
      const srs = await page.eval(`[...document.querySelectorAll('.sr')].map(r => r.dataset.type + ' ' + r.tagName + ' ' + r.getAttribute('href'))`);
      const want = { term: /^#\/demo\/wiki\/term\//, skill: /^#\/demo\/wiki\/skill\//, page: /^#\/demo\/wiki\/page\//, node: /^#\/demo\/map\//, msg: /^#\/demo\/learn\/m\// };
      assert(srs.every(s => { const [type, tag, href] = s.split(' '); return tag === 'A' && want[type].test(href); }), 'search results: ' + srs.join(', '));
      await page.eval(`document.querySelector('.sr[data-type="term"]').id = 'zz-sr'`);
      const sr = await page.eval(`document.querySelector('#zz-sr').dataset.id`);
      assert(await ctrlClick('#zz-sr') === `#/demo/wiki/term/${encodeURIComponent(sr)}` && await page.eval(`!!document.querySelector('.search-input')`), 'Ctrl+click on a result: a new tab, the search left open');
      await page.eval(`document.querySelector('.sr[data-type="msg"]').id = 'zz-srm'`);
      const srm = await page.eval(`document.querySelector('#zz-srm').dataset.id`);
      const hs = await page.eval('location.hash');
      await page.eval(`document.querySelector('#zz-srm').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))`); await sleep(500);
      assert(await page.eval(`!document.querySelector('.search-input') && document.querySelector('#dock .crumb b')?.textContent === 'Message' && location.hash === '${hs}'`), 'Shift+click on a message result: the side panel, as before: ' + await crumb() + ' ' + srm);
      // the Questions page: a reply's link
      await page.eval(`location.hash = '#/demo/questions'`); await sleep(900);
      const aq = await link('.aq-reply');
      assert(/^A #\/demo\/learn\/m\/2026-/.test(aq), 'a reply on the Questions page: ' + aq);
      await page.click('.aq-reply', 600);
      assert(await page.eval(`document.querySelector('#dock .crumb b')?.textContent === 'Message' && location.hash === '#/demo/questions'`), 'a plain click on it: the message in the side panel');
      // the tree: a node leads to the tree at it (a foundation too)
      await page.eval(`location.hash = '#/demo/tree'`); await sleep(1000);
      await page.waitFor(`document.querySelector('.tree-node[data-id="1.1"]')`, { timeout: 4000 });
      const tn = await link('.tree-node[data-id="1.1"]'), tf = await link('.tree-node[data-id="linalg"]');
      assert(tn === 'A #/demo/tree/1.1' && tf === 'A #/demo/tree/linalg', 'tree nodes: ' + JSON.stringify({ tn, tf }));
      assert(await page.eval(`getComputedStyle(document.querySelector('.tree-node[data-id="1.1"]')).display === 'flex'`), 'a tree node is laid out as it was');
      assert(await ctrlClick('.tree-node[data-id="1.1"]') === '#/demo/tree/1.1', 'Ctrl+click on a tree node');
      await page.click('.tree-node[data-id="1.1"]', 600);
      assert(await page.eval(`document.querySelector('.tree-node.sel')?.dataset.id === '1.1' && location.hash === '#/demo/tree/1.1'`) && (await crumb()).includes('1.1'), 'a plain click on a tree node selects it: ' + await crumb());
      // the map: a node is an SVG link to the map at it; a plain click and Enter select it here
      await page.eval(`location.hash = '#/demo/map'`); await sleep(1000);
      await page.waitFor(`document.querySelector('.map-node[data-node="tok"]')`, { timeout: 4000 });
      assert(await link('.map-node[data-node="tok"]') === 'A #/demo/map/tok', 'a map node: ' + await link('.map-node[data-node="tok"]'));
      assert(await ctrlClick('.map-node[data-node="tok"] .map-box') === '#/demo/map/tok' && await page.eval(`location.hash === '#/demo/map'`), 'Ctrl+click on a map node: a new tab, this one as it was');
      await page.click('.map-node[data-node="tok"] .map-box', 600);
      assert(await page.eval(`location.hash === '#/demo/map/tok' && document.querySelector('.map-node.sel')?.dataset.node === 'tok' && document.querySelector('#dock .crumb b')?.textContent === 'Concept map node'`), 'a plain click on a map node selects it: ' + await crumb());
      await page.eval(`document.querySelector('.map-node[data-node="special"]').focus()`);
      await page.key('Enter'); await sleep(500);
      assert(await page.eval(`location.hash === '#/demo/map/special' && document.querySelector('.map-node.sel')?.dataset.node === 'special'`), 'Enter on a focused map node selects it: ' + await crumb());
      // another topic: the top bar's links follow it
      await page.eval(`location.hash = '#/cells/learn'`); await sleep(1000);
      assert(await link('.views a[data-view="wiki"]') === 'A #/cells/wiki', 'the top bar in another topic: ' + await link('.views a[data-view="wiki"]'));
      await page.shot('links-206');
    } finally {
      if (opened.length) await page.closeTabs(opened.map(t => t.id));
      await page.front().catch(() => {});
    }
  });

  await test('the Notebook leads somewhere by real links too (#231): its tabs, Progress\'s rows and buttons, the sessions and their Earlier/Later, a skill\'s name; a plain click goes as before, Ctrl+click opens a new tab', async () => {
    let opened = [];
    try {
      await page.nav('about:blank', 150); await page.nav(`${BASE}/#/demo/notebook/progress`, 1200);
      await page.waitFor(`document.querySelector('.notebook .ov-grid .ov-row')`, { timeout: 5000 });
      const a = `const a = e => e ? e.tagName + ' ' + e.getAttribute('href') : null;`;
      const pr = await page.eval(`(() => { ${a} const btn = re => a([...document.querySelectorAll('.notebook .ov-grid .btn')].find(b => re.test(b.textContent)));
        return { tab: a(document.querySelector('.notebook .tabs [data-tab="sessions"]')), skill: a(document.querySelector('.notebook .ov-grid .ov-row:has(.sid)')),
          tree: btn(/Skill tree/), you: btn(/Open .You/), day: a([...document.querySelectorAll('.notebook .ov-grid .ov-row')].find(r => r.querySelector('.ov-date'))),
          found: [...document.querySelectorAll('.notebook .ov-grid .ov-row')].map(a).find(x => /\\/tree\\//.test(x || '')), buttons: document.querySelectorAll('.notebook .ov-grid button.ov-row').length }; })()`);
      assert(pr.tab === 'A #/demo/notebook/sessions' && /^A #\/demo\/wiki\/skill\/[\d.]+$/.test(pr.skill) && pr.tree === 'A #/demo/tree' && pr.you === 'A #/demo/notebook/you'
        && /^A #\/demo\/notebook\/session\/\d{4}-\d\d-\d\d$/.test(pr.day) && /^A #\/demo\/tree\/./.test(pr.found) && pr.buttons === 0, 'Progress: ' + JSON.stringify(pr));
      // a plain click on a skill row: the skill in the side panel, the address unchanged (as before)
      await page.eval(`document.querySelector('.notebook .ov-grid .ov-row:has(.sid)').id = 'zz-nbsk'`);
      await page.click('#zz-nbsk', 600);
      assert(await page.eval(`location.hash === '#/demo/notebook/progress' && document.querySelector('#dock .crumb b')?.textContent === 'Skill'`), 'a plain click on a skill row: ' + await page.eval(`location.hash + ' ' + document.querySelector('#dock .crumb b')?.textContent`));
      // Ctrl+click on a recent day: a new tab at that day, this one where it was
      await page.eval(`[...document.querySelectorAll('.notebook .ov-grid .ov-row')].find(r => r.querySelector('.ov-date')).id = 'zz-nbday'`);
      const before = await page.tabs(), at = await page.center('#zz-nbday');
      await page.mouse('mouseMoved', at[0], at[1]);
      await page.mouse('mousePressed', at[0], at[1], { clickCount: 1, modifiers: 2 }); await page.mouse('mouseReleased', at[0], at[1], { clickCount: 1, modifiers: 2 });
      await until(async () => (await page.tabs()).length > before.length, 'a tab opened by Ctrl+click', 5000);
      opened = (await page.tabs()).filter(t => !before.some(b => b.id === t.id));
      await page.front();
      assert(opened.length === 1 && opened[0].url.endsWith(pr.day.slice(2)) && await page.eval(`location.hash === '#/demo/notebook/progress'`), 'Ctrl+click on a day: ' + JSON.stringify(opened));
      // the sessions: each a link to its day; a plain click opens it here; All sessions and the day's neighbours are links
      await page.click('.notebook .tabs [data-tab="sessions"]', 700);
      const ss = await page.eval(`(() => { ${a} const s = [...document.querySelectorAll('.sess')]; return { n: s.length, all: s.every(x => x.tagName === 'A' && /^#\\/demo\\/notebook\\/session\\//.test(x.getAttribute('href'))) }; })()`);
      assert(ss.n >= 2 && ss.all && await page.eval(`location.hash === '#/demo/notebook/sessions'`), 'sessions: ' + JSON.stringify(ss));
      await page.eval(`document.querySelectorAll('.sess')[1].id = 'zz-sess'`);
      const target = await page.eval(`document.getElementById('zz-sess').getAttribute('href')`);
      await page.click('#zz-sess', 700);
      assert(await page.eval(`location.hash`) === target, 'a plain click on a session opens it: ' + await page.eval('location.hash'));
      const sd = await page.eval(`(() => { ${a} const b = re => a([...document.querySelectorAll('.notebook .actions .btn')].find(x => re.test(x.textContent))); return { all: b(/All sessions/), earlier: b(/Earlier day/), later: b(/Later day/) }; })()`);
      assert(sd.all === 'A #/demo/notebook/sessions' && /^A #\/demo\/notebook\/session\/\d{4}-/.test(sd.earlier || sd.later), 'a session\'s buttons: ' + JSON.stringify(sd));
      // the skills: a skill's name leads to its wiki page
      await page.click('.notebook .tabs [data-tab="skills"]', 700);
      assert(await page.eval(`(() => { const n = document.querySelector('.sheet .wsk .gl-name'); return n.tagName === 'A' && /^#\\/demo\\/wiki\\/skill\\//.test(n.getAttribute('href')); })()`), 'a skill\'s name is a link');
    } finally {
      if (opened.length) await page.closeTabs(opened.map(t => t.id));
      await page.front().catch(() => {});
    }
  });
  await test('a short form of a term linked in a question is listed by post unless the message names the term in full; an alias that begins with an article is refused and check warns about one; post --skill takes a foundation', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-alias-'));
    fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[337] };
    delete cenv.LEARN_SESSION;
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8' });
    const q = body => `Some text.\n\n:::question\n${body}\n:::`;
    try {
      const tr = run(['post', '--topic', 'cells', '--expect', 'x'], q('probe?'));
      const flags = /--track a or --track b/.test(tr.stderr) ? ['--track', 'a'] : [];
      const postQ = text => { const r = run(['post', '--topic', 'cells', '--expect', 'x', ...flags], text); assert(r.status === 0, r.stderr); return r.stdout; };
      let out = postQ(q('What is the membrane itself made of, in a soap bubble?'));
      assert(/auto-links: "membrane" → cell membrane: in the question, short for the term's name.*post --corrects \d{4}-\d\d-\d\d\.\d+ /.test(out), out);
      out = postQ('The cell membrane again.\n\n' + q('What is the membrane made of?'));
      assert(!/auto-links:/.test(out), 'full name in the message, still listed: ' + out);
      out = postQ('Outside the question the membrane is not listed.\n\n' + q('Nor in code: `membrane`, is it?'));
      assert(!/auto-links:/.test(out), out);
      // post --skill takes a foundation as note --skill does; an unknown one says "not posted"
      const dflags = /--track a or --track b/.test(run(['post', '--topic', 'demo'], 'probe').stderr) ? ['--track', 'a'] : [];
      let fp = run(['post', '--topic', 'demo', '--skill', '@linalg', ...dflags], 'About vectors, a foundation.');
      const fid = (fp.stdout.match(/posted message (\S+)/) || [])[1];
      assert(fp.status === 0 && fid, 'post --skill @foundation: ' + fp.stdout + fp.stderr);
      assert(new RegExp('^' + fid.replace('.', '\\.') + ' \\[linalg\\]', 'm').test(run(['msgs', 'demo', '--skill', '@linalg']).stdout), 'msgs --skill @foundation');
      fp = run(['post', '--topic', 'demo', '--skill', '@nope', ...dflags], 'x');
      assert(fp.status === 1 && /not posted: no skill or foundation @nope in demo \(foundations: @linalg/.test(fp.stderr), fp.stderr);
      let r = run(['term', 'add', 'cells', 'electron transport chain', '--short', 'x', '--aliases', 'respiratory chain, the chain']);
      assert(r.status === 1 && /begins with an article/.test(r.stderr) && !/electron transport chain/.test(fs.readFileSync(path.join(copy, 'topics/cells/glossary.md'), 'utf8')), r.stdout + r.stderr);
      r = run(['term', 'add', 'cells', 'antenna complex', '--short', 'x', '--aliases', 'antenna, theory of light, A site, The Golgi']);
      assert(r.status === 0, 'an alias that only starts like an article was refused: ' + r.stderr);
      fs.appendFileSync(path.join(copy, 'topics/cells/glossary.md'), '\n## electron transport chain\naliases: the chain\nMoves electrons.\n');
      r = run(['check', 'cells']);
      assert(/alias "the chain" begins with an article/.test(r.stdout + r.stderr), r.stdout + r.stderr);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('term pages during the lesson: post names the terms a message taught and their page file; resume lists focus terms without one', async () => {
    const out = post('cells', 'The **nucleus** holds the DNA; **DNA polymerase** copies it. **Ribosomes** come later.');
    assert(/^term pages \(after re-arming wait;.*"nucleus" \(new: \S*topics\/cells\/terms\/nucleus\.md\), "DNA polymerase" \(new: \S*dna-polymerase\.md\), and of the new terms above\./m.test(out), out);
    fs.mkdirSync(path.join(HOME, 'topics/cells/terms'), { recursive: true });
    fs.writeFileSync(path.join(HOME, 'topics/cells/terms/nucleus.md'), 'The nucleus is where the DNA is kept.');
    assert(/"nucleus" \(extend \S*nucleus\.md\)/.test(post('cells', 'Inside the **nucleus**.')), 'existing page');
    assert(!/term pages/.test(post('cells', 'No bold terms here.')), 'reminder without bold terms');
    const r = learn('resume', 'cells');
    assert(/## Term pages \(1 of \d+ terms have one/.test(r), r.slice(r.indexOf('## Term pages'), r.indexOf('## Term pages') + 300));
    fs.rmSync(path.join(HOME, 'topics/cells/terms/nucleus.md'));
  });
  await test('term status is not read again from every lesson at each new entry: a message read once is kept, a corrected one is read again (terms.js termStatus)', async () => {
    const code = "const T = require('./web/js/terms.js'); const G = [];"
      + " for (let i = 0; i < 150; i++) G.push({ term: 'zork' + i + ' body', aliases: ['zb' + i], short: 'made up' });"
      + " const L = []; for (let i = 0; i < 1500; i++) L.push({ id: 'l' + i, text: 'The zork' + (i % 150) + ' body meets the zork' + ((i * 7) % 150) + ' body. '.repeat(3) + 'More words here about nothing in particular. '.repeat(10) });"
      + " let t = performance.now(); const a = T.termStatus(G, L); const first = performance.now() - t;"
      + " t = performance.now(); T.termStatus(G, [...L, { id: 'new', text: 'and the zork1 body' }]); const again = performance.now() - t;"
      + " const before = a.get('zork3 body').status; L[3] = { ...L[3], text: 'The **zork3 body** is explained here.' }; const b = T.termStatus(G, L);"
      + " process.stdout.write(JSON.stringify({ fast: again < first / 3, first: Math.round(first), again: Math.round(again), before, after: b.get('zork3 body').status }));";
    const r = JSON.parse(execFileSync(process.execPath, ['-e', code], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(r.fast, 'the second call read every lesson again: ' + JSON.stringify(r));
    assert(r.before === 'mentioned' && r.after === 'explained', 'a corrected message is read again: ' + JSON.stringify(r));
  });
  await test('asked before: post says when a question box is close to one the learner answered (correctly) hours or days ago; not for one they got wrong, nor a new one', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-asked-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[348], LEARN_SESSION: '' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    try {
      const tr = /--track a or --track b/.test(run(['post', '--topic', 'demo'], 'probe').stderr) ? ['--track', 'a'] : [];
      const post = (text, ...a) => { const r = run(['post', '--topic', 'demo', ...tr, ...a], text); assert(r.status === 0, r.stderr); return r.stdout; };
      // the fixture's 2026-01-08.8, answered and graded correct: "What goes wrong if the learning rate is far too large? And far too small?"
      let out = post('Back to training.\n\n:::question\nWhat goes wrong when the learning rate is much too large, and when it is much too small?\n:::', '--expect', 'diverges / crawls');
      const id = (out.match(/posted message (\S+)/) || [])[1];
      assert(new RegExp(`^asked before: the learner already answered this question: 2026-01-08\\.8 \\(2026-01-08, right in \\S+\\): "What goes wrong.*post --corrects ${id.replace('.', '\\.')}`, 'm').test(out), out);
      // 2026-01-06.5 was answered wrong: coming back to it is spaced review, not a repeat
      out = post('Back to attention.\n\n:::question\nWhy would q and k come from two different matrices, rather than scoring x_bank · x_river directly?\n:::', '--expect', 'asymmetry');
      assert(!/^asked before:/m.test(out), 'a question they got wrong: ' + out);
      out = post('Something new.\n\n:::question\nWhat would happen to the output if every attention weight were equal?\n:::', '--expect', 'an average');
      assert(!/^asked before:/m.test(out), 'a new question: ' + out);
      // "I don't know" with no --key (not graded yet), by the app's button or the question's own option: nothing shown, no repeat
      const day = path.join(copy, 'topics', 'demo', 'journal', '2026-01-08.jsonl');
      fs.appendFileSync(day, [
        { id: '2026-01-08.90', ts: '2026-01-08T12:00:00.000Z', role: 'tutor', kind: 'message', question: true, skills: ['6.2'], topic: 'demo', text: ':::question\nWhy does momentum help gradient descent through a long narrow ravine?\n- [ ] it damps the zigzag across the ravine and builds speed along it\n- [ ] it makes each step cheaper\n:::' },
        { id: '2026-01-08.91', ts: '2026-01-08T12:01:00.000Z', role: 'user', kind: 'answer', replyTo: '2026-01-08.90', idk: true, text: 'I don’t know', topic: 'demo' },
        { id: '2026-01-08.92', ts: '2026-01-08T12:02:00.000Z', role: 'tutor', kind: 'message', question: true, skills: ['6.2'], topic: 'demo', text: ':::question\nWhy does weight decay keep the weights of a network small during long training?\n- [ ] each step pulls every weight a little toward zero\n- [ ] the gradient gets smaller\n- [ ] I don\'t know\n:::' },
        { id: '2026-01-08.93', ts: '2026-01-08T12:03:00.000Z', role: 'user', kind: 'answer', replyTo: '2026-01-08.92', choice: ['c'], text: 'c) I don\'t know', topic: 'demo' },
      ].map(e => JSON.stringify(e) + '\n').join(''));
      out = post('Back to optimizers.\n\n:::question\nWhy does momentum help gradient descent through a long, narrow ravine?\n:::', '--expect', 'damps the zigzag, builds speed along the ravine');
      assert(!/^asked before:/m.test(out), 'a question they said they don\'t know (the app\'s button): ' + out);
      out = post('Back to regularization.\n\n:::question\nWhy does weight decay keep the weights of a network small during long training?\n:::', '--expect', 'each step pulls every weight toward zero');
      assert(!/^asked before:/m.test(out), 'a question they said they don\'t know (its own option): ' + out);
      // a review prepared ahead (--queue) and a choice with its key are read too (#228: a queued batch
      // of tapped choices re-asked ideas answered right days before, and the check had left them out)
      assert(run(['track', 'demo', 'open', 'Lesson', 'Reviews']).status === 0);
      const q = (text, ...a) => { const r = run(['post', '--topic', 'demo', '--queue', ...a], text); assert(r.status === 0, r.stderr); return r.stdout; };
      out = q(':::question\nWhat happens when the learning rate is far too large?\n- [ ] training is slow but it gets there\n- [ ] each step overshoots the minimum, so the loss bounces or blows up\n- [ ] the weights stop changing\n:::', '--key', 'b', '--skill', '6.2');
      const qid = (out.match(/posted message (\S+)/) || [])[1];
      assert(new RegExp(`^asked before: .*2026-01-08\\.8 \\(2026-01-08, right in .*question withdraw ${qid.replace('.', '\\.')}`, 'm').test(out), 'a queued choice question on an idea answered right: ' + out);
      // the same skill, another idea: not a repeat
      out = q(':::question\nWhy does training usually shuffle the data into a new order at every pass?\n- [ ] so that no run of similar examples pulls the weights one way for many steps\n- [ ] to make each pass faster\n- [ ] so the loss is computed on fewer examples\n:::', '--key', 'a', '--skill', '6.2');
      assert(!/^asked before:/m.test(out), 'a new idea on the same skill: ' + out);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('no grade: questions closed without a grade are counted (not a skip, not one unanswered or not replied to yet); post says so under the first box after the second, once; signals and the snapshot count them', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-nograde-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    fs.rmSync(path.join(copy, 'topics', 'cells', 'journal'), { recursive: true, force: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[348], LEARN_SESSION: '' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    const node = code => execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}), G = require(${JSON.stringify(path.join(CODE, 'app', 'signals.js'))}); ${code}`], { env: cenv, encoding: 'utf8' });
    const append = es => JSON.parse(node(`console.log(JSON.stringify(S.appendJournal('cells', ${JSON.stringify(es)})))`));
    const post = text => { const r = run(['post', '--topic', 'cells', '--expect', 'x'], text); assert(r.status === 0, r.stderr); return { out: r.stdout, id: (r.stdout.match(/posted message (\S+)/) || [])[1] }; };
    const nudge = /^no grade:/m;
    try {
      const t0 = Date.now() - 3 * 3600e3, at = min => new Date(t0 + min * 60e3).toISOString();
      const [q1] = append([{ role: 'tutor', kind: 'message', question: true, text: ':::question\nWhere is the DNA kept?\n:::', ts: at(0) }]);
      const [a1] = append([{ role: 'user', kind: 'answer', replyTo: q1.id, text: 'in the nucleus', ts: at(1) }]);
      const [, q2] = append([{ role: 'tutor', kind: 'grade', target: a1.id, questionId: q1.id, verdict: 'correct', ts: at(2) },
        { role: 'tutor', kind: 'message', question: true, replyTo: a1.id, text: 'Right.\n\n:::question\nWhat copies it?\n:::', ts: at(2) }]);
      const [a2] = append([{ role: 'user', kind: 'answer', replyTo: q2.id, text: 'a guess: some enzyme', ts: at(3) }]);
      const [q3] = append([{ role: 'tutor', kind: 'message', question: true, replyTo: a2.id, text: 'You named it a guess, so no grade.\n\n:::question\nWhat does a ribosome read?\n:::', ts: at(4) }]);
      append([{ role: 'user', kind: 'action', replyTo: q3.id, text: 'skip', ts: at(5) }]);
      const closed = () => JSON.parse(node(`console.log(JSON.stringify(G.closedQuestions('cells')))`));
      let c = closed();
      assert(c.length === 2 && c[0].id === q1.id && c[0].graded && c[1].id === q2.id && !c[1].graded && c[1].reply === q3.id, 'graded, ungraded; the skip is not counted: ' + JSON.stringify(c));
      // one closed without a grade: nothing said
      let p = post('Then this.\n\n:::question\nWhere are proteins folded?\n:::');
      assert(!nudge.test(p.out), 'one of two: ' + p.out);
      const q5 = p.id;
      const [a5] = append([{ role: 'user', kind: 'answer', replyTo: q5, text: 'no idea, we never had that' }]);
      assert(closed().length === 2, 'an answer not replied to yet is not closed');
      // the reply that closes the second without a grade, with the next box: said
      p = post('That needed a piece I hadn\'t given, so no grade. Here it is.\n\n:::question\nSo where is it folded?\n:::');
      assert(new RegExp(`^no grade: 2 of the last 3 questions the learner answered here \\(24 h\\) closed without a grade \\(${q2.id.replace('.', '\\.')}, ${q5.replace('.', '\\.')}\\).*which fact does its answer turn on.*post --corrects ${p.id.replace('.', '\\.')}.*"Ask only for what can be deduced"`, 'm').test(p.out), p.out);
      c = closed();
      assert(c.length === 3 && c[2].id === q5 && c[2].answer === a5.id && !c[2].graded, JSON.stringify(c));
      // the next box, nothing closed since: said once is enough
      p = post('And one more.\n\n:::question\nWhat folds it?\n:::');
      assert(!nudge.test(p.out), 'said again: ' + p.out);
      const sig = run(['signals', 'cells', '--days', '1']).stdout;
      assert(new RegExp(`2 of 3 answered questions closed without a grade: ${q2.id.replace('.', '\\.')}, ${q5.replace('.', '\\.')}`).test(sig), sig);
      const snap = node(`console.log(G.snapshotLines(Date.now() - 86400e3).join('\\n'))`);
      assert(/- cells: [^\n]*; 2 of 3 answered question\(s\) closed without a grade \(/.test(snap), snap);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('wiki: a page citing a lesson corrected after the page was written is flagged; a correction of the question box alone is not', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-corr-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[348], LEARN_SESSION: '' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    try {
      const tr = /--track a or --track b/.test(run(['post', '--topic', 'demo'], 'probe').stderr) ? ['--track', 'a'] : [];
      const post = (text, ...a) => { const r = run(['post', '--topic', 'demo', ...tr, ...a], text); assert(r.status === 0, r.stderr); return (r.stdout.match(/posted message (\S+)/) || [])[1]; };
      const a = post('Temperature divides every logit.\n\n:::question\nWhat does T = 2 do?\n:::', '--expect', 'flattens'), b = post('Temperature also scales the gradient.');
      const f = path.join(copy, 'topics/demo/terms/temperature.md');
      fs.appendFileSync(f, `\nAs taught in [one lesson](msg:${a}) and [another](msg:${b}).\n`);
      const g = path.join(copy, 'topics/demo/terms/softmax.md');   // cites a longer id that begins with b's
      fs.writeFileSync(g, `# softmax\n\nSee [a lesson](msg:${b}9).\n`);
      const old = new Date(Date.now() - 60e3); fs.utimesSync(f, old, old); fs.utimesSync(g, old, old);
      let r = run(['post', '--topic', 'demo', '--corrects', a, '--note', 'new question'], 'Temperature divides every logit.\n\n:::question\nWhat does T = 3 do?\n:::');
      assert(r.status === 0, r.stderr);
      r = run(['post', '--topic', 'demo', '--corrects', b, '--note', 'it was wrong'], 'Temperature does not touch the weights.');
      assert(r.status === 0, r.stderr);
      const w = run(['wiki', 'demo', '--only', 'stale', '--all']).stdout;
      assert(new RegExp(`cites ${b.replace('.', '\\.')}, corrected since`).test(w) && !new RegExp(`cites ${a.replace('.', '\\.')}, corrected`).test(w), w);
      assert((w.match(/corrected since/g) || []).length === 1, 'only the page that cites it, not one citing a longer id: ' + w);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('explained or only mentioned: each glossary term\'s status from the lessons (bold in one, or a page); post says once when a question box leans on a term never explained; term show, resume and the learner\'s card say it', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-untaught-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[347], LEARN_SESSION: '' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    try {
      for (const [name, short] of [['glimmer gland', 'A made-up gland that sends a signal.'], ['flux body', 'A made-up organelle.'], ['zarn factor', 'A made-up factor.'], ['plain wall', 'An everyday name.']])
        assert(run(['term', 'add', 'cells', name, '--short', short]).status === 0, 'term add ' + name);
      fs.mkdirSync(path.join(copy, 'topics/cells/terms'), { recursive: true });
      fs.writeFileSync(path.join(copy, 'topics/cells/terms/zarn-factor.md'), 'What the zarn factor does.');
      const tr = /--track a or --track b/.test(run(['post', '--topic', 'cells'], 'probe').stderr) ? ['--track', 'a'] : [];
      const post = (text, ...a) => { const r = run(['post', '--topic', 'cells', ...tr, ...a], text); assert(r.status === 0, r.stderr); return r.stdout; };
      const status = name => (run(['term', 'show', 'cells', name]).stdout.match(/^status: .*$/m) || [''])[0];
      assert(status('glimmer gland') === 'status: not used in a lesson yet', status('glimmer gland'));
      // used in passing (and in a hover note, which is no teaching); flux body given in bold
      post('The glimmer gland sends its signal, and the **flux body** (a made-up organelle) takes it in. A [plain wall](tip:the glimmer gland is behind it) too.');
      assert(/^status: mentioned, not explained: used in 1 lesson message since \S+, none gave it in bold, no page$/m.test(run(['term', 'show', 'cells', 'glimmer gland']).stdout), status('glimmer gland'));
      assert(/^status: explained in \S+ \(in bold\)$/.test(status('flux body')) && /^status: explained on its page only, never in a lesson$/.test(status('zarn factor')), status('flux body') + ' / ' + status('zarn factor'));
      // a question box that leans on it, and only there: said, once; terms explained (bold, a page), and an everyday name, are not
      let out = post('Next step.\n\n:::question\nWhat does the glimmer gland send to the flux body, past the zarn factor and the plain wall?\n:::', '--expect', 'the signal');
      const id = (out.match(/posted message (\S+)/) || [])[1];
      assert(new RegExp(`^untaught: the question box leans on "glimmer gland", which no lesson has explained \\(never given in bold, no page; used in 2 lesson messages\\).*post --corrects ${id.replace('.', '\\.')}`, 'm').test(out), out);
      assert(!/flux body|zarn factor|plain wall/.test(out.match(/^untaught:.*$/m)[0]), 'only the untaught term: ' + out);
      out = post('Again.\n\n:::question\nAnd what does the glimmer gland do at night?\n:::', '--expect', 'rests');
      assert(!/^untaught:/m.test(out), 'said once a term: ' + out);
      // a box whose message explains the term above it (in bold) is fine
      assert(run(['term', 'add', 'cells', 'mote cell', '--short', 'A made-up cell.']).status === 0);
      out = post('A **mote cell** is a made-up cell that floats.\n\n:::question\nWhere does the mote cell float?\n:::', '--expect', 'up');
      assert(!/^untaught:/m.test(out), 'explained in the same message: ' + out);
      // the rubric leans on a term this message gives only as a clause in another row's cell: a
      // mention (#250); a term a cell opens with is that row's subject, taught by it
      out = post('| cell | what it does |\n|---|---|\n| **drift cell** | eats debris and calls for help: sends signals that reach the brain, where they raise the **blaze level** |\n\n:::question\nThe drift cells are spared and the rest are gone. Does the blaze level rise?\n:::', '--expect', 'Yes: drift cells send the signals that raise the blaze level.');
      assert(/^mentioned, not taught: your --expect leans on "blaze level", which no lesson explained before and this message gives only in a table cell about something else/m.test(out) && !/^mentioned[^\n]*drift cell/m.test(out), out);
      out = post('The **blaze level** is the set temperature the brain holds; drift cell signals raise it.\n\n:::question\nWhat happens to the blaze level when drift cells signal?\n:::', '--expect', 'it rises');
      assert(!/^mentioned, not taught:/m.test(out), 'taught in prose: ' + out);
      // a name new to the topic, used in passing, gets the glossary reminder too (#245); once used, it is no longer new
      out = post('The flux body also feeds the zentocytes nearby.');
      assert(/^glossary: names? new to this topic, not in bold, with no term: "zentocytes"/m.test(out), out);
      out = post('The zentocytes rest at night.');
      assert(!/zentocytes/.test(out.match(/^glossary:.*$/m)?.[0] || ''), 'only new to the topic once: ' + out);
      // resume lists it among the terms used and never explained, most used first
      const r = run(['resume', 'cells']).stdout;
      assert(/^Used in lessons, never explained \(no lesson gave it in bold, no page; the learner's card says "mentioned, not explained yet"\), most used first: glimmer gland \(3\)[,.]/m.test(r) && !/never explained[^\n]*(flux body|zarn factor|mote cell)/.test(r), r.slice(r.indexOf('## Glossary'), r.indexOf('## Glossary') + 900));
      // a word another course has a page for was taught there: not "never explained" here
      assert(run(['term', 'add', 'demo', 'glimmer gland', '--short', 'The same made-up gland.']).status === 0);
      fs.mkdirSync(path.join(copy, 'topics/demo/terms'), { recursive: true });
      fs.writeFileSync(path.join(copy, 'topics/demo/terms/glimmer-gland.md'), 'What the glimmer gland does.');
      assert(/^status: taught in the course .+ \(it has its page there\), used in 3 lesson messages here$/.test(status('glimmer gland')) && !/never explained[^\n]*glimmer gland/.test(run(['resume', 'cells']).stdout), status('glimmer gland'));
      fs.rmSync(path.join(copy, 'topics/demo/terms/glimmer-gland.md'));
      // bold once in a lesson, and it is explained from then on
      post('The **glimmer gland** is a made-up gland at the base of the cell.');
      assert(/^status: explained in /.test(status('glimmer gland')) && !/never explained[^\n]*glimmer gland/.test(run(['resume', 'cells']).stdout), status('glimmer gland'));
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
    // the learner's side: the card, the term's panel and the glossary rows say it
    learn('term', 'add', 'cells', 'quillon body', '--short', 'A made-up body.');
    post('cells', 'The quillon body sits next to it.');
    await page.nav(`${BASE}/#/cells/wiki/term/quillon body`, 1200);
    const p = await page.waitFor(`(() => { const s = document.querySelector('.sheet'); const c = s && s.querySelector('.chip-untaught'); if (!c) return null;
      return { chip: c.textContent, heads: [...s.querySelectorAll('.group-h')].map(g => g.textContent), btn: [...s.querySelectorAll('.actions .btn')].map(b => b.textContent).join('|') }; })()`, { timeout: 5000 });
    assert(p.chip === 'mentioned, not explained yet' && p.heads.some(x => /^Mentioned in/.test(x)) && /Explain this(?! again)/.test(p.btn), JSON.stringify(p));
    await page.nav(`${BASE}/#/cells/wiki/glossary`, 1200);
    const marks = await page.waitFor(`(() => { const rows = [...document.querySelectorAll('.gl-row')]; return rows.length ? rows.filter(r => r.querySelector('.gl-untaught')).map(r => r.querySelector('.gl-name').textContent) : null; })()`, { timeout: 5000 });
    assert(marks.some(x => x.includes('quillon body')) && !marks.some(x => /nucleus|DNA polymerase/.test(x)), 'marked rows: ' + marks);
    await page.shot('term-untaught');
  });
  await test('resume lists the words the last question boxes lean on that the learner may not have: no glossary term, not everyday English (nor a common word with a prefix, a suffix or another joined to it), never in bold, never written by the learner (#200); and the places named in lessons never shown on a picture (#205)', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-boxwords-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[349], LEARN_SESSION: '' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    try {
      const tr = /--track a or --track b/.test(run(['post', '--topic', 'cells'], 'probe').stderr) ? ['--track', 'a'] : [];
      const post = (text, ...a) => { const r = run(['post', '--topic', 'cells', ...tr, ...a], text); assert(r.status === 0, r.stderr); return r.stdout; };
      const line = () => (run(['resume', 'cells']).stdout.match(/^Words the last question boxes lean on[^\n]*$/m) || [''])[0];
      assert(!line(), 'no boxes, no line');
      post('Plants keep their sugar for later.\n\n:::question\nWhich carbohydrate does a plant keep, and how would an overactive pump in a freshwater cell cope with it?\n:::', '--expect', 'starch');
      post('The **zymoplast** is a made-up store of sugar.\n\n:::question\nWhere would you look for a zymoplast, and what does an organelle have to do with it?\n:::', '--expect', 'near');
      let l = line();
      assert(/carbohydrate/.test(l) && !/overactive|freshwater|zymoplast|organelle|plant|sugar|cope/.test(l), 'listed: the word of a subject the box takes for granted; not a common word with a prefix or another joined, one given in bold, a glossary term, an everyday one: ' + l);
      // the learner writes it (asks what it is, uses it in an answer): it is theirs now, and the tutor has heard of it
      fs.writeFileSync(path.join(copy, 'w.js'), `require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}).appendJournal('cells', [{ role: 'user', kind: 'answer', text: 'What is a carbohydrate?' }]);`);
      assert(spawnSync(process.execPath, [path.join(copy, 'w.js')], { env: cenv, encoding: 'utf8' }).status === 0);
      l = line();
      assert(!/carbohydrate/.test(l), 'not once the learner has written it: ' + l);
      // a place the lessons keep naming, explained only in words: named until a lesson shows it (#205)
      const places = () => (run(['resume', 'cells']).stdout.match(/^Places named in lessons but never shown on a picture[^\n]*$/m) || [''])[0];
      assert(run(['term', 'add', 'cells', 'quillon gland', '--short', 'A small gland behind the knee that makes a made-up hormone.']).status === 0);
      // a body with a heading would start another term inside glossary.md: refused, with where a term page goes
      const hd = run(['term', 'add', 'cells', 'quillon duct', '--short', 'A made-up duct.', '--body', '-'], '## Where it is\nBehind the knee.\n');
      assert(hd.status !== 0 && /heading line.*terms\/quillon-duct\.md/.test(hd.stderr) && !/quillon duct/.test(fs.readFileSync(path.join(copy, 'topics/cells/glossary.md'), 'utf8')), hd.stderr);
      for (let i = 0; i < 4; i++) post(`Lesson ${i}: the **quillon gland** answers the signal.`);
      assert(/quillon gland \(4\)/.test(places()), 'named after four lessons in words: ' + places());
      post('Here it is:\n\n![the knee from behind](visual:ball-crosses)\n\nThe quillon gland sits there.');
      assert(!/quillon gland/.test(places()), 'not once a lesson naming it carries a picture: ' + places());
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('post nudges for what fast lessons miss: a question box pointing outside itself, a word the lessons lean on with no term, the wiki behind a skill, a shorthand for a part of a visual; resume and wiki show the debt and the open rubrics', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-nudge-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[343], LEARN_SESSION: '' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    try {
      // every page of the topic written long ago, and a day of 64 synthetic lessons on 4.2 since
      for (const d of ['pages', 'terms']) for (const f of fs.readdirSync(path.join(copy, 'topics/demo', d))) fs.utimesSync(path.join(copy, 'topics/demo', d, f), new Date('2025-01-01'), new Date('2025-01-01'));
      const D = '2026-01-20', filler = i => `Lesson ${i}: we look again at how the model picks the next word from the scores it gives, and why a small change in one score can move the whole picture of what comes out next.`;
      const lines = Array.from({ length: 64 }, (_, i) => JSON.stringify({ id: `${D}.${i + 1}`, ts: `${D}T08:${String(i).padStart(2, '0')}:00.000Z`, topic: 'demo', role: 'tutor', kind: 'message', skills: ['4.2'],
        text: filler(i) + (i >= 62 ? ' The zorbitol in it matters here.' : '') }));
      fs.writeFileSync(path.join(copy, 'topics/demo/journal', `${D}.jsonl`), lines.join('\n') + '\n');
      const tr = /--track a or --track b/.test(run(['post', '--topic', 'demo'], 'probe').stderr) ? ['--track', 'a'] : [];
      const post = (text, ...a) => { const r = run(['post', '--topic', 'demo', ...tr, ...a], text); assert(r.status === 0, r.stderr); return r.stdout; };
      // a word new to the topic, no term, now in three lessons: said once, by the third
      let out = post(filler(70) + ' And zorbitol once more.', '--skill', '4.1');
      assert(/^words: "zorbitol" is now in 3 of your last 30 lesson messages/m.test(out), out);
      assert(!/^words:/m.test(post(filler(71) + ' Zorbitol, a fourth time.', '--skill', '4.1')), 'said again at four');
      // the question box: "the rule" with no rule outside it, "in bold", "Of the two," flagged; a table that is there, "each of the two helices", not
      out = post('Some text with **a bold claim**.\n\n:::question\nBy the rule in bold, what happens next? Of the two, softmax and argmax, which one keeps the order?\n:::', '--expect', 'x');
      assert(/^question box: the learner reads it on its own.*"the rule" \("rule" is not in this message outside the box\); "in bold".*"Of the two" \(two of what/m.test(out) && /^  The box alone: By the rule in bold/m.test(out), out);
      // a box that opens by pointing back at the message or the question before
      out = post('A man is hurt in a fall.\n\n:::question\nThe same person, an hour later: what happens to his blood pressure?\n:::', '--expect', 'x');
      assert(/^question box: .*"The same person" \(the box opens by pointing at something before it/m.test(out), out);
      assert(!/question box:/.test(post(':::question\nTwo people eat the same lunch; one runs. Where does the fat go?\n:::', '--expect', 'x')), 'the same further in, naming its thing');
      out = post('| a | b |\n|---|---|\n| 1 | 2 |\n\n:::question\nFrom the table, which row is larger, and in each of the two helices?\n:::', '--expect', 'the RUBRICMARK', '--skill', '4.2');
      const qid = (out.match(/posted message (\S+)/) || [])[1];
      assert(!/question box:/.test(out), 'a table that is in the message, or two helices: ' + out);
      // the wiki behind 4.2: said at 8 lessons since its pages were written, then every 4 (not between)
      const debt = () => JSON.parse(spawnSync(process.execPath, ['-e', `console.log(JSON.stringify(require(${JSON.stringify(path.join(CODE, 'app', 'wikireview.js'))}).debt('demo', ['4.2'])[0].n))`], { env: cenv, encoding: 'utf8' }).stdout);
      let n = debt(), said = [], line = '';
      assert(n >= 8, 'lessons on 4.2 since its pages: ' + n);
      for (let k = 0; k < 5; k++) { out = post(filler(80 + k), '--skill', '4.2'); n++; const m = out.match(/^wiki: (\d+) lessons on 4\.2 \(.*$/m); if (m) { said.push(n); line = m[0]; assert(+m[1] === n, line); } }
      assert(said.length >= 1 && said.every(x => (x - 8) % 4 === 0) && /its pages were last written \(\S+\.md/.test(line), 'wiki debt said at ' + said.join(',') + ' (n now ' + n + '): ' + line);
      // resume: the terms used lately with no page (whatever their skill), the words, the skills behind
      const r = run(['resume', 'demo']).stdout, tp = r.slice(r.indexOf('## Term pages'), r.indexOf('## Term pages') + 1500);
      assert(/Used in the last \d+ lessons and without a page/.test(tp) && /Words the last 30 lessons keep using that are no glossary term.*zorbitol \(\d\)/.test(tp) && /Wiki behind: \d+ lessons on 4\.2/.test(tp), tp);
      // the wiki report: the open question's rubric, so an editor knows what not to write yet
      const w = run(['wiki', 'demo']).stdout;
      assert(new RegExp(`Open questions \\(\\d+\\)[\\s\\S]*${qid.replace('.', '\\.')}[\\s\\S]*answer needs: the RUBRICMARK[\\s\\S]*pages near it: [^\\n]*pages/`).test(w), w.slice(w.indexOf('Open questions'), w.indexOf('Open questions') + 600));
      // a part of an embedded visual called by a shorthand; one written in the drawing (its parts: line), a colour or a definition is fine
      const vf = path.join(copy, 'topics/cells/visuals/ball-crosses.js');
      fs.writeFileSync(vf, fs.readFileSync(vf, 'utf8').replace(/^use: .*$/m, '$&\nparts: the names written in it: "gate" (the gap in the wall), "left room"'));
      const ctr = /--track a or --track b/.test(run(['post', '--topic', 'cells'], 'probe').stderr) ? ['--track', 'a'] : [];
      const cpost = t => { const x = run(['post', '--topic', 'cells', ...ctr], t); assert(x.status === 0, x.stderr); return x.stdout; };
      out = cpost('Look.\n\n![The ball\'s arrow turns round](visual:ball-crosses)');
      assert(/^visual ball-crosses: the caption of ball-crosses names "The ball's arrow", a part the learner can find only by what is drawn.*written in the drawing \(its `parts:` line\): "gate", "left room"/m.test(out), out);
      out = cpost('Look.\n\n![The gate band is where it squeezes; the blue arrow leaves](visual:ball-crosses)');
      assert(!/^visual ball-crosses: the caption/m.test(out), 'a name written in the drawing, or a colour: ' + out);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('show: ids repeat across topics, so show takes --topic t or t/<id> and says when an id is in two topics', async () => {
    const ids = topic => fs.readdirSync(path.join(HOME, 'topics', topic, 'journal')).flatMap(f => fs.readFileSync(path.join(HOME, 'topics', topic, 'journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).id));
    const demo = new Set(ids('demo')), both = ids('cells').find(id => demo.has(id));
    assert(both, 'no id in both topics to test with');
    const showErr = (...a) => spawnSync(process.execPath, [BIN, 'show', ...a], { env: ENV, encoding: 'utf8' });
    const a = showErr('--topic', 'cells', both), b = showErr(`cells/${both}`), c = showErr(both), d = showErr('--topic', 'demo', both);
    assert(a.status === 0 && b.stdout === a.stdout && d.status === 0 && d.stdout !== a.stdout, 'show --topic / t/<id>: ' + a.stderr + b.stderr);
    assert(/also in (cells|demo): `show (cells|demo)\//.test(c.stderr), 'no hint about the other topic: ' + c.stderr);
    assert(/^learn: not found: 2099-01-01\.1 in cells/m.test(showErr('--topic', 'cells', '2099-01-01.1').stderr), 'missing id');
    assert(/show \[--topic t\] <id>[^·\n]*· show <topic>\/<id>/.test(learn('help')), 'help lists the topic/id form');
  });
  await test('reading view: show / recent / resume print what was said (drawings folded, hover notes as their words), shorten by block, and resume has the learner\'s own words; --raw is the source', async () => {
    // its own data home (the pristine fixture plus one day), so nothing here leans on the tests before it
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-reading-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[341], LEARN_SESSION: '' };
    const run = (args, input) => spawnSync(process.execPath, [BIN, ...args], { env: cenv, encoding: 'utf8', timeout: 20000, input });
    const D = '2026-01-09', long = w => Array.from({ length: 90 }, (_, i) => `${w}${i}`).join(' ') + '.';
    const code = '// CODEMARK a curve with its points\nconst pts = [' + Array.from({ length: 600 }, (_, i) => i * 7 % 101).join(', ') + '];\nctx.d3.select(el).append("svg");';
    const question = ':::question\nQUESTIONSTART Look at [row 2 of the table](msg:#table-row2): which token wins,\n\nand why does the rest QUESTIONEND\n:::';
    const table = ['| token | logit | share |', '|---|---|---|', ...Array.from({ length: 9 }, (_, i) => `| tok${i} | ${i}.5 | ROW${i} |`)].join('\n');
    const src = ['# A heading', `OPENING ${long('alpha')} CLOSING`,
      'The [query](tip:what this token looks for (here: a place word)) meets [the stored side](more:keys | one per earlier token) of {{bank|bank k}}, see [softmax](term:softmax) and [the recap](msg:2026-01-05.16) and [the page](wiki:page/residual-stream).',
      '![A ball crosses the wall](visual:ball-crosses?step=2)', '![The fork](media:fork.png)',
      '```viz js\n' + code + '\n```', '```viz bars\n{ items: [{label:"river", value:0.6}, {label:"money", value:0.3}], title: "SMALLBARS" }\n```',
      '```python\nprint("[kept](tip:as it is)")\n```', table, `MIDDLE ${long('beta')} MIDEND`, question].join('\n\n');
    const E = (n, o) => JSON.stringify({ id: `${D}.${n}`, ts: `${D}T10:${String(n).padStart(2, '0')}:00.000Z`, topic: 'demo', ...o });
    fs.writeFileSync(path.join(copy, 'topics/demo/journal', `${D}.jsonl`), [
      E(1, { role: 'tutor', kind: 'message', text: src, question: true, skills: ['4.2'] }),
      E(2, { role: 'user', kind: 'answer', replyTo: `${D}.1`, text: 'tok8 wins i think,\nbecuase its the biggest??', toTutor: 'fewer tables please' }),
      E(3, { role: 'tutor', kind: 'grade', target: `${D}.2`, questionId: `${D}.1`, verdict: 'partial', skill: '4.2' }),
      E(4, { role: 'tutor', kind: 'message', text: '# Next\n\nThe biggest logit wins the largest share. A second sentence that is not the gist.\n\nMore text.' }),
      E(5, { role: 'user', kind: 'ask', text: 'what is a share exactly' }),
      E(6, { role: 'user', kind: 'answer', text: '', toTutor: 'slower from here' }),
      E(7, { role: 'tutor', kind: 'message', text: 'A share is its probability.\n\n:::question\nSECONDQ what do the shares sum to\n:::', question: true }),
      E(8, { role: 'user', kind: 'answer', replyTo: `${D}.7`, text: 'one' }),
      E(9, { role: 'tutor', kind: 'grade', target: `${D}.8`, questionId: `${D}.7`, verdict: 'correct', skill: '3.1' }),
      E(10, { role: 'tutor', kind: 'message', text: 'Right.\n\n:::question\nTHIRDQ and with T very large\n:::', question: true }),
      E(11, { role: 'user', kind: 'answer', replyTo: `${D}.10`, text: 'NEWESTANSWER all equal' }),
      E(12, { role: 'tutor', kind: 'message', text: 'Yes, all equal.' }),
    ].join('\n') + '\n');
    try {
      // 1. show: the reading view by default, the exact source with --raw
      const show = run(['show', `demo/${D}.1`]).stdout, raw = run(['show', `demo/${D}.1`, '--raw']).stdout;
      assert(raw.includes(src) && !show.includes('const pts'), 'show --raw is the source; show has no drawing code');
      assert(new RegExp(`^\\[drawing: viz js "CODEMARK a curve with its points", \\d\\.\\d KB; show ${D}\\.1 --raw for the code\\]$`, 'm').test(show), 'the drawing, as one line: ' + show.match(/^\[drawing[^\n]*/m)?.[0]);
      assert(show.includes('```viz bars\n{ items:') && show.includes('SMALLBARS'), 'a small declarative drawing stays: its numbers are what the learner saw');
      assert(show.includes('[picture: A ball crosses the wall (visual:ball-crosses?step=2)]') && show.includes('[picture: The fork (media:fork.png)]'), 'pictures: ' + show.match(/^\[picture[^\n]*/m)?.[0]);
      assert(show.includes('The query meets the stored side of bank, see softmax and [the recap](msg:2026-01-05.16) and [the page](wiki:page/residual-stream).'), 'hover notes and colour marks as their words; msg: and wiki: addresses kept');
      assert(show.includes('print("[kept](tip:as it is)")') && show.includes(table) && show.includes(question) && show.includes(long('beta')), 'code, the table, the question and the prose are whole');
      assert(show.length < raw.length / 2, `show ${show.length} of ${raw.length} chars`);
      const bad = run(['show', `demo/${D}.1`, '--source']);
      assert(bad.status === 1 && /unknown option --source/.test(bad.stderr), 'unknown flag: ' + bad.stderr);
      // a correction started from the reading view would put the folded line where the drawing was: refused, pointing at --raw
      const corr = run(['post', '--topic', 'demo', '--corrects', `${D}.1`, '--note', 'typo'], show.split('\n').slice(2).join('\n'));
      assert(corr.status !== 0 && /copied from the reading view[\s\S]*show 2026-01-09\.1 --raw/.test(corr.stderr), 'correction from the reading view: ' + corr.stderr + corr.stdout);
      assert(run(['show', `demo/${D}.1`, '--raw']).stdout === raw, 'the refused correction changed nothing');

      // 2. shortened by block (recent, resume): drawings go first, then the middle of long paragraphs, then table rows; the question is whole
      const rec = run(['recent', '12', '--topic', 'demo']).stdout, one = rec.slice(rec.indexOf(`${D}.1 [tutor ?]`), rec.indexOf(`${D}.2 [answer`));
      assert(one.includes(question.replace(/^/gm, '  ')), 'the question block, whole: ' + one);
      assert(one.includes('| token | logit | share |') && one.includes('ROW0') && one.includes('ROW3') && !one.includes('ROW8') && /… 5 more rows/.test(one), 'the table keeps its header and first rows, and says how many went: ' + one);
      assert(/OPENING alpha0 [^\n]* … \d+ chars … [^\n]*alpha89\. CLOSING/.test(one), 'a long paragraph loses its middle, and says how much: ' + one);
      assert(/\n  … 1 paragraph, \d+ chars\n/.test(one) && !one.includes('MIDEND'), 'still too long: a whole paragraph from the middle goes, and the line says so: ' + one);
      assert(/\[drawing: viz js "CODEMARK[^\n]*KB\]/.test(one) && /\[drawing: viz bars "SMALLBARS", \d+ chars\]/.test(one) && !one.includes('items:'), 'drawings are a line each, the small one too: ' + one);
      assert(one.length < 2200, `recent prints ${one.length} chars of it`);
      const full = run(['recent', '12', '--topic', 'demo', '--full']).stdout, rraw = run(['recent', '12', '--topic', 'demo', '--raw']).stdout;
      assert(full.includes('ROW8') && full.includes(long('beta')) && !full.includes('const pts') && rraw.includes('const pts') && rraw.includes('(tip:what this token'), 'recent --full: the reading view uncut; --raw: the source');
      assert(rec.includes(`${D}.2 [answer → ${D}.1]\n  tok8 wins i think,\n  becuase its the biggest??\n  [instruction to the tutor, not part of the answer] fewer tables please`), 'the learner\'s messages are never cut or changed');

      // 3. resume: the learner's own words, uncut, each under a line of what it replied to; the newest stand in the last entries, once
      const r = run(['resume', 'demo']).stdout, own = r.slice(r.indexOf('## The learner\'s own words'), r.indexOf('## Last 6 journal entries')), last = r.slice(r.indexOf('## Last 6 journal entries'));
      assert(/^## The learner's own words: their last 17 answers and questions, whole unless longer than 1500 characters \(the newest 2 are in the entries below; each under one line/.test(own), own.slice(0, 200));
      assert(own.includes(`${D}.2 [answer] graded partial (4.2)\n  to ${D}.1: QUESTIONSTART Look at row 2 of the table: which token wins, and why does the rest QUESTIONEND\n  > tok8 wins i think,\n  > becuase its the biggest??\n  [instruction to the tutor, not part of the answer] fewer tables please`), 'an answer, verbatim, under its question: ' + own.slice(own.indexOf(`${D}.2`)));
      assert(own.includes(`${D}.5 [ask]\n  after ${D}.4: The biggest logit wins the largest share.\n  > what is a share exactly`), 'an ask, under the first sentence of the message before it: ' + own.slice(own.indexOf(`${D}.5`)));
      assert(own.includes(`${D}.6 [instruction]\n  after ${D}.4: (the same)\n  [instruction to the tutor, not part of the answer] slower from here`), 'an instruction, marked: ' + own.slice(own.indexOf(`${D}.6`)));
      assert(/2026-01-05\.3 \[answer\] graded correct \(1\.1\)\n  to 2026-01-05\.2: [^\n]{20,141}\n  > I think the text gets chopped/.test(own), 'older ones too, the reply line within its length');
      assert(!own.includes('NEWESTANSWER') && !own.includes(`${D}.8 [`) && last.includes(`${D}.11 [answer]\n  NEWESTANSWER all equal`) && last.includes(`${D}.8 [answer]\n  one`), 'the newest are in the last entries, not twice');
      assert(last.includes('  :::question\n  THIRDQ and with T very large\n  :::') && !/\]\(tip:|const pts/.test(r), 'the last entries are in the reading view');
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('reading view: code spans and formulas stay as written; show never changes a learner\'s message; a correction copied from the reading view is refused for its hover notes too; "(the same)" never points at an entry left out for size', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-reading2-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[341], LEARN_SESSION: '' };
    const run = (args, input) => spawnSync(process.execPath, [BIN, ...args], { env: cenv, encoding: 'utf8', timeout: 20000, input });
    const D = '2026-01-09', E = (n, o) => JSON.stringify({ id: `${D}.${n}`, ts: `${D}T10:${String(n).padStart(2, '0')}:00.000Z`, topic: 'demo', ...o });
    const first = 'Plain `{{ user|upper }}` and $\\frac{{a}}{{b}}$ with [a note](tip:holds $z_i$ (twice)) on {{bank|bank k}}.', src = `${first}\n\nA second paragraph with a tpyo.`;
    const mine = 'what does {{ user|upper }} do in [my](tip:x) template';
    fs.writeFileSync(path.join(copy, 'topics/demo/journal', `${D}.jsonl`), [
      E(1, { role: 'tutor', kind: 'message', text: src }),
      E(2, { role: 'user', kind: 'ask', text: mine }),
      ...[3, 4, 5, 6, 7, 8].map(n => E(n, { role: 'user', kind: 'ask', text: `BIGASK${n} ` + 'word '.repeat(1700) })),
      E(9, { role: 'user', kind: 'ask', text: 'SECONDASK on the same message' }),
      ...[10, 12, 14].flatMap(n => [E(n, { role: 'tutor', kind: 'message', text: `Reply ${n}.` }), E(n + 1, { role: 'user', kind: 'ask', text: `ask ${n + 1}` })]),
    ].join('\n') + '\n');
    try {
      const show = run(['show', `demo/${D}.1`]).stdout;
      assert(show.includes('Plain `{{ user|upper }}` and $\\frac{{a}}{{b}}$ with a note on bank.'), 'a code span and a formula are what the learner saw; the note (with its formula) and the colour mark around them go: ' + show);
      assert(run(['show', `demo/${D}.2`]).stdout.includes(mine), 'the learner\'s message, as typed');
      // a correction from the reading view of a message without a drawing: its hover note would go, silently
      const body = t => t.split('\n').slice(2).join('\n').replace('tpyo', 'typo');
      const flat = run(['post', '--topic', 'demo', '--corrects', `${D}.1`, '--note', 'typo'], body(show));
      assert(flat.status !== 0 && /as the reading view prints it[\s\S]*show 2026-01-09\.1 --raw/.test(flat.stderr), 'refused: ' + flat.stderr + flat.stdout);
      const ok = run(['post', '--topic', 'demo', '--corrects', `${D}.1`, '--note', 'typo'], body(run(['show', `demo/${D}.1`, '--raw']).stdout));
      assert(ok.status === 0 && run(['show', `demo/${D}.1`, '--raw']).stdout.includes(`${first}\n\nA second paragraph with a typo.`), 'from --raw it goes through, note and mark kept: ' + ok.stderr);
      // show's own lines in the text (#169): its header and "(corrected …)" at the top are taken off,
      // with a word; such a line further down is refused
      const whole = run(['show', `demo/${D}.1`, '--raw']).stdout;
      assert(/^2026-01-09\.1 tutor message \S+\n\(corrected /.test(whole), 'show --raw header: ' + whole.slice(0, 200));
      const top = run(['post', '--topic', 'demo', '--corrects', `${D}.1`, '--note', 'one word'], whole.replace('typo.', 'typo, fixed.'));
      const nowRaw = run(['show', `demo/${D}.1`, '--raw']).stdout;
      assert(top.status === 0 && /took off the first lines/.test(top.stderr) && nowRaw.split('\n').slice(3).join('\n').startsWith(first) && (nowRaw.match(/tutor message/g) || []).length === 1, 'header at the top: ' + top.stderr + nowRaw);
      const mid = run(['post', '--topic', 'demo', '--corrects', `${D}.1`, '--note', 'x'], `${first}\n\n${D}.3 tutor message 2026-01-09T10:00:00.000Z\n\nmore`);
      assert(mid.status !== 0 && /not posted: the text has a line that `show` prints/.test(mid.stderr), 'header further down: ' + mid.stderr);
      const fresh = run(['post', '--topic', 'demo', '--meta'], `${D}.1 tutor message 2026-01-09T10:00:00.000Z\n\nfresh words`);
      const posted = fs.readdirSync(path.join(copy, 'topics/demo/journal')).flatMap(f => fs.readFileSync(path.join(copy, 'topics/demo/journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))).filter(e => /fresh words/.test(e.text || ''));
      assert(fresh.status === 0 && /took off the first line /.test(fresh.stderr) && posted.length === 1 && posted[0].text === 'fresh words', 'a new post: ' + fresh.stderr + JSON.stringify(posted));
      // six long asks after one message: each is cut in its middle (one pasted document must not empty the section), and together
      // they still push the oldest out; the first one left was said after the same message as those gone, which now has to be named
      const r = run(['resume', 'demo']).stdout, own = r.slice(r.indexOf('## The learner\'s own words'), r.indexOf('## Last 6 journal entries'));
      const firstAfter = own.match(new RegExp(`${D.replace(/-/g, '\\-')}\\.\\d+ \\[ask\\]\\n  after ${D}\\.1: (\\S+)`));
      assert(/older left out for size/.test(own) && !own.includes('BIGASK3 ') && own.includes('BIGASK8 ') && /chars left out here: bin\/learn show 2026-01-09\.8/.test(own) && firstAfter && firstAfter[1] === 'Plain' && own.includes('SECONDASK'), own.slice(0, 1500));
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('images: bin/learn image keeps a Commons file (fake API) or a local file in the topic; media: shows it with its credit, offline; click zooms', async () => {
    const http = await import('node:http');
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const hits = [];
    let throttled = 0;
    const fake = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x'); hits.push(u.pathname + ' ' + (req.headers['user-agent'] || ''));
      if (u.pathname === '/w/api.php' && u.searchParams.get('generator') === 'search')
        return res.end(JSON.stringify({ query: { pages: [{ index: 1, title: 'File:Test cell.png', imageinfo: [{ width: 1, height: 1, mime: 'image/png', extmetadata: { LicenseShortName: { value: 'CC0' }, Artist: { value: 'Jane Doe' } } }] }] } }));
      // a bigger raster file: Commons throttles its original and, once, its 500px thumbnail
      if (u.pathname === '/w/api.php' && u.searchParams.get('titles') === 'File:Big cell.png') {
        const w = Number(u.searchParams.get('iiurlwidth')) || 0, base = `http://127.0.0.1:${fake.address().port}/commons`;
        return res.end(JSON.stringify({ query: { pages: [{ title: 'File:Big cell.png', imageinfo: [{ width: 800, height: 400, mime: 'image/png', user: 'Uploader1', url: `${base}/b/bc/Big_cell.png`,
          ...(w ? { thumburl: w < 800 ? `${base}/thumb/b/bc/Big_cell.png/${w}px-Big_cell.png?utm_source=x` : `${base}/b/bc/Big_cell.png`, thumbwidth: Math.min(w, 800), thumbheight: Math.min(w, 800) / 2 } : {}),
          descriptionurl: 'https://commons.wikimedia.org/wiki/File:Big_cell.png', extmetadata: { LicenseShortName: { value: 'CC0' }, Credit: { value: 'Own work' } } }] }] } }));
      }
      if (u.pathname === '/commons/b/bc/Big_cell.png' || (u.pathname.endsWith('/500px-Big_cell.png') && !throttled++))
        { res.writeHead(429, { 'retry-after': '0' }); return res.end('use thumbnails'); }
      if (u.pathname.endsWith('px-Big_cell.png')) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(PNG); }
      if (u.pathname === '/w/api.php') return res.end(JSON.stringify({ query: { pages: [u.searchParams.get('titles') !== 'File:Test cell.png' ? { title: u.searchParams.get('titles'), missing: true } : {
        title: 'File:Test cell.png', imageinfo: [{ width: 1, height: 1, mime: 'image/png', url: `http://127.0.0.1:${fake.address().port}/commons/a/ab/Test_cell.png`,
          descriptionurl: 'https://commons.wikimedia.org/wiki/File:Test_cell.png', extmetadata: { Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:Jd">Jane Doe</a>' },
          LicenseShortName: { value: 'CC BY-SA 4.0' }, ImageDescription: { value: 'A <i>test</i> cell' } } }] }] } }));
      if (u.pathname === '/commons/a/ab/Test_cell.png') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(PNG); }
      res.writeHead(404); res.end();
    });
    await new Promise(r => fake.listen(0, '127.0.0.1', r));
    const env = { ...ENV, LEARN_COMMONS_API: `http://127.0.0.1:${fake.address().port}/w/api.php` };
    // async: the fake server runs in this process, so a blocking execFileSync would starve it
    const { execFile } = await import('node:child_process');
    const img = (...a) => new Promise((res, rej) => execFile(process.execPath, [BIN, 'image', ...a], { env, encoding: 'utf8' }, (e, out, err) => e ? rej(Object.assign(e, { stderr: err })) : res(out)));
    const fails = p => p.then(() => '', e => String(e.stderr));
    try {
      assert(/File:Test cell\.png  1×1 png  CC0 · Jane Doe/.test(await img('search', 'test cell')), 'search');
      const out = await img('cells', 'https://commons.wikimedia.org/wiki/File:Test_cell.png');
      assert(/saved cells\/media\/test-cell\.png .*CC BY-SA 4\.0 · Jane Doe/.test(out) && /!\[caption\]\(media:test-cell\.png\)/.test(out), out);
      assert(hits.every(h => /^\S+ learn-tutor\//.test(h)), 'generic user agent: ' + hits);
      const big = await img('cells', 'File:Big cell.png');
      const bigHits = hits.filter(h => h.includes('Big_cell.png')).map(h => h.split(' ')[0]);
      assert(/saved cells\/media\/big-cell\.png \(330×165\) · CC0 · Uploader1 \(uploader\)/.test(big), 'standard thumbnail, smaller after a 429, uploader as author: ' + big);
      assert(bigHits.join() === '/commons/thumb/b/bc/Big_cell.png/500px-Big_cell.png,/commons/thumb/b/bc/Big_cell.png/330px-Big_cell.png', 'never the original: ' + bigHits);
      const missing = await fails(img('cells', 'File:Nope.png'));
      assert(/no file "File:Nope\.png" on Commons/.test(missing), missing);
    } finally { fake.close(); }
    const mine = path.join(HOME, 'fig.png'); fs.writeFileSync(mine, PNG);
    assert(/needs --author and --license/.test(await fails(img('cells', mine))), 'local file without credit');
    assert(/saved cells\/media\/fig\.png/.test(await img('cells', mine, '--author', 'Me', '--license', 'CC0')), 'local file');
    const idx = JSON.parse(fs.readFileSync(path.join(HOME, 'topics/cells/media/index.json'), 'utf8'));
    assert(idx['test-cell.png'].author === 'Jane Doe' && idx['test-cell.png'].description === 'A test cell' && fs.readFileSync(path.join(HOME, 'topics/cells/media/test-cell.png')).equals(PNG), JSON.stringify(idx));
    assert(/test-cell\.png  CC BY-SA 4\.0 · Jane Doe/.test(await img('list', 'cells')), 'list');
    assert((await fetch(`${BASE}/media/cells/%2e%2e%2ftopic.json`)).status === 404 && (await fetch(`${BASE}/media/cells/index.json`)).status === 404, 'only images are served');
    await sleep(500);   // the topic reloads with the new media index
    post('cells', '![A test cell](media:test-cell.png)\n\nThe same file, hotlinked: ![hotlinked](https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Test_cell.png/320px-Test_cell.png)\n\n![My figure](media:fig.png?w=40)');
    const id = lastTutor('cells').id, sel = `[id="m-${id}"] .msg-body`;
    const nope = (() => { try { post('cells', '![gone](media:nope.png)'); return ''; } catch (e) { return String(e.stderr); } })();
    assert(/link media:nope\.png: not in media\//.test(nope) && lastTutor('cells').id === id, 'missing media posted: ' + nope);
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const f = [...document.querySelectorAll('${sel} .media-fig')]; return f.length === 3 && f.every(x => x.querySelector('img').complete) &&
      f.map(x => ({ src: x.querySelector('img').getAttribute('src'), w: x.querySelector('img').naturalWidth, mw: x.style.getPropertyValue('--w'), mh: getComputedStyle(x.querySelector('img')).maxHeight, cap: x.querySelector('.media-cap').innerText.replace(/\\s+/g, ' ') })); })()`, { timeout: 4000 });
    assert(r.map(x => x.src).join() === '/media/cells/test-cell.png,/media/cells/test-cell.png,/media/cells/fig.png' && r.every(x => x.w === 1), JSON.stringify(r));
    // ?w=40: drawn at most 40 px wide (its file name without the ?w), and every image under a height cap
    assert(r.map(x => x.mw).join() === ',,40px' && r.every(x => /px$/.test(x.mh)), 'image width / height cap: ' + JSON.stringify(r.map(x => [x.mw, x.mh])));
    assert(/^A test cell Jane Doe · CC BY-SA 4\.0 · source$/.test(r[0].cap) && /^My figure Me · CC0$/.test(r[2].cap), JSON.stringify(r.map(x => x.cap)));
    await page.click(`${sel} .media-fig img`, 300);
    const lb = await page.eval(`(() => { const l = document.querySelector('.lightbox'); return l && { img: l.querySelector('img').getAttribute('src'), cap: l.querySelector('.lightbox-cap')?.innerText.replace(/\\s+/g, ' ') }; })()`);
    assert(lb && lb.img.endsWith('/media/cells/test-cell.png') && /A test cell/.test(lb.cap) && /Jane Doe/.test(lb.cap), 'lightbox: ' + JSON.stringify(lb));
    await page.shot('image-lightbox');
    await page.key('Escape'); await sleep(100);
    assert(await page.eval(`!document.querySelector('.lightbox')`), 'Escape closes the lightbox');
  });
  await test('term page: pictures from lessons whose caption names the term; a new page file shows up live', async () => {
    post('cells', '![The cell membrane, up close](media:fig.png)');
    await page.nav(`${BASE}/#/cells/wiki/term/cell%20membrane`, 1000);
    const pics = await page.waitFor(`(() => { const p = [...document.querySelectorAll('.sheet .term-pic')]; return p.length && p.map(x => ({ src: x.querySelector('img')?.getAttribute('src'), from: x.querySelector('.linkish').textContent })); })()`, { timeout: 4000 });
    assert(pics.length === 1 && pics[0].src === '/media/cells/fig.png' && /^from /.test(pics[0].from), 'pictures: ' + JSON.stringify(pics));
    assert(/organelle/.test(await page.eval(`document.querySelector('.sheet .links-from')?.innerText || ''`)), 'organelle (see: cell membrane) links here');
    fs.mkdirSync(path.join(HOME, 'topics/cells/terms'), { recursive: true });
    fs.writeFileSync(path.join(HOME, 'topics/cells/terms/membrane.md'), '# membrane\n\nA page named after an alias, written while the page is open.\n');
    await page.waitFor(`/named after an alias/.test(document.querySelector('.sheet .term-page')?.innerText || '')`, { timeout: 5000 });
    assert(/^cells: ok/m.test(learn('check', 'cells')), 'an alias-named page checks out');
  });
  await test('viz figure: a real image with the rest dimmed, numbered focus regions + list (linked hover), an arrow, a blanked label; full size on click', async () => {
    // a busy 400×300 "textbook diagram" with labels everywhere
    const svgFile = path.join(HOME, 'busy.svg');
    fs.writeFileSync(svgFile, `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300"><rect width="400" height="300" fill="#f4f1e8"/>
      ${[...Array(10)].map((_, i) => `<circle cx="${40 + (i % 5) * 80}" cy="${80 + Math.floor(i / 5) * 120}" r="26" fill="hsl(${i * 36},60%,60%)"/><text x="${40 + (i % 5) * 80}" y="${125 + Math.floor(i / 5) * 120}" font-size="13" text-anchor="middle">label ${i + 1}</text>`).join('')}</svg>`);
    learn('image', 'cells', svgFile, '--author', 'Test Author', '--license', 'CC0');
    const fig = (src, more = '') => ['Only two parts matter here.', '', '```viz figure', `{ src: "${src}", caption: "Look at **1** and **2** only",`,
      '  focus: [ { x: .02, y: .1, w: .2, h: .36, label: "the first circle", key: "first" }, { x: 240, y: 170, w: 80, h: 120, label: "the ninth one" } ],',
      '  arrows: [ { from: [.95, .1], to: [.75, .25], label: "start here" } ],', `  hide: [ { x: .3, y: .38, w: .4, h: .07 } ]${more} }`, '```'].join('\n');
    const bad = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells'], { env: ENV, input: fig('nope.png'), encoding: 'utf8' });
    assert(bad.status === 1 && /media:nope\.png: viz figure src not in media/.test(bad.stderr), 'missing figure image posted: ' + bad.stderr);
    post('cells', fig('busy.svg') + '\n\nSee {{the first one|first}}.');
    const id = lastTutor('cells').id, sel = `[id="m-${id}"] .viz-figure`;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const v = document.querySelector('${sel}'); if (!v || !v.querySelector('.fig-region') || !v.querySelector('.media-credit')) return null;   // the credit comes with media/index.json, a moment after the post
      const regs = [...v.querySelectorAll('.fig-region')], st = v.querySelector('.fig-stage').getBoundingClientRect();
      return { regions: regs.length, nums: regs.map(g => g.querySelector('text').textContent).join(), list: [...v.querySelectorAll('.fig-list li')].map(li => li.innerText.replace(/\\s+/g, ' ')),
        mask: v.querySelectorAll('mask rect').length, hide: v.querySelectorAll('.fig-hide').length, arrow: v.querySelector('.fig-arrow-label')?.textContent,
        box2: (() => { const b = regs[1].querySelector('rect'); return [b.getAttribute('x'), b.getAttribute('width')].join(); })(),
        credit: v.querySelector('.media-credit')?.textContent, cap: v.querySelector('.media-cap-text')?.textContent, w: Math.round(st.width), err: !!v.querySelector('.viz-err-msg') }; })()`, { timeout: 5000 });
    assert(r.regions === 2 && r.nums === '1,2' && r.list.join('|') === '1 the first circle|2 the ninth one' && r.mask === 3 && r.hide === 1 && r.arrow === 'start here', JSON.stringify(r));
    assert(r.box2 === '240,80' && r.credit === 'Test Author · CC0' && r.cap === 'Look at 1 and 2 only' && r.w > 300 && !r.err, 'pixels / credit / size: ' + JSON.stringify(r));
    // the numbers in the badges read in both themes, and the checker measures them against the badge, not the page
    const figCheck = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', id], { env: ENV, encoding: 'utf8' });
    assert(!/unreadable text: "[12]"/.test(figCheck.stdout) && /1 drawing/.test(figCheck.stdout), 'badge numbers readable: ' + figCheck.stdout + figCheck.stderr);
    await page.eval(`document.querySelector('${sel} .fig-list li').id = 'zz-fig1'`);
    await page.hover('#zz-fig1', 300);
    const hl = await page.eval(`[...document.querySelectorAll('[id="m-${id}"] [data-k="first"]')].map(e => e.classList.contains('hl') + ':' + e.tagName.toLowerCase())`);
    assert(hl.includes('true:g') && hl.includes('true:span'), 'hovering the list row lights the region and the prose: ' + JSON.stringify(hl));
    await page.shot('viz-figure');
    await page.mouse('mouseMoved', 5, 5);
    await page.click(`${sel} .fig-stage`, 400);
    const big = await page.eval(`(() => { const b = document.querySelector('.lightbox .fig-big'); return b && { w: Math.round(b.getBoundingClientRect().width), regions: b.querySelectorAll('.fig-region').length, list: !!document.querySelector('.lightbox .fig-list') }; })()`);
    assert(big && big.w > r.w && big.regions === 2 && big.list, 'full size: ' + JSON.stringify(big));
    await page.shot('viz-figure-full');
    await page.key?.('Escape');
    await page.eval(`document.querySelector('.lightbox')?.click()`); await sleep(200);
    assert(!(await page.eval(`!!document.querySelector('.lightbox')`)), 'lightbox closes');
  });
  await test('viz figure crop: only that part is shown, in its own shape, with regions in the coordinates of the whole image; a badge on a light key colour has dark numbers, on a dark one white', async () => {
    learn('legend', 'cells', 'set', 'limekey', '#bfe04a', 'a lime key');
    learn('legend', 'cells', 'set', 'navykey', '#1f3a6e', 'a navy key');
    try {
      post('cells', ['Cropped.', '', '```viz figure', '{ src: "busy.svg", crop: { x: 200, y: 150, w: 200, h: 150 },',
        '  focus: [ { x: 220, y: 170, w: 60, h: 60, label: "light", key: "limekey" }, { x: .8, y: .6, w: .15, h: .3, label: "dark", key: "navykey" } ] }', '```'].join('\n'));
      const id = lastTutor('cells').id, sel = `[id="m-${id}"] .viz-figure`;
      await page.nav(`${BASE}/#/cells/learn`, 1200);
      const r = await page.waitFor(`(() => { const v = document.querySelector('${sel}'); if (!v || !v.querySelector('.fig-region')) return null;
        const st = v.querySelector('.fig-stage').getBoundingClientRect(), img = v.querySelector('.fig-stage img').getBoundingClientRect(), box = v.querySelector('.fig-region rect').getBoundingClientRect();
        const lum = c => { const p = (c.match(/[\\d.]+/g) || []).map(Number); return p.length ? p.slice(0, 3).reduce((a, b) => a + b, 0) / 3 : -1; };
        const ink = [...v.querySelectorAll('.fig-badge-n')].map(t => getComputedStyle(t).fill), rows = [...v.querySelectorAll('.fig-n')].map(n => getComputedStyle(n).color);
        return { ar: Math.round(st.width / st.height * 100) / 100, scale: Math.round(img.width / st.width * 100) / 100, left: Math.round((img.left - st.left) / st.width * 100) / 100,
          boxIn: box.left >= st.left - 1 && box.top >= st.top - 1, boxAt: Math.round((box.left - st.left) / st.width * 100) / 100, ink, rows }; })()`, { timeout: 5000 });
      assert(r.ar === 1.33 && r.scale === 2 && r.left === -1 && r.boxIn && r.boxAt === 0.1, 'crop: ' + JSON.stringify(r));
      // (canvas-read colours come as rgb or oklch: compare through a canvas)
      const dark = await page.eval(`(() => { const c = document.createElement('canvas').getContext('2d'); const L = s => { c.fillStyle = s; c.fillRect(0, 0, 1, 1); const d = c.getImageData(0, 0, 1, 1).data; return (d[0] + d[1] + d[2]) / 3; };
        return ${JSON.stringify(r.ink.concat(r.rows))}.map(L); })()`);
      assert(dark[0] < 80 && dark[1] > 200 && dark[2] < 80 && dark[3] > 200, 'badge numbers follow the key colour: ' + JSON.stringify([r.ink, r.rows, dark]));
      await page.eval(`document.querySelector('${sel}').scrollIntoView({ block: 'center' })`); await sleep(200);
      await page.shot('viz-figure-crop');
      const chk = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', id], { env: ENV, encoding: 'utf8' });
      assert(!/unreadable text: "[12]"/.test(chk.stdout), 'viz-check: ' + chk.stdout);
    } finally { learn('legend', 'cells', 'rm', 'limekey'); learn('legend', 'cells', 'rm', 'navykey'); }
  });
  await test('visual language: the topic legend colours keys in prose and drawings, ctx.legend draws the key; wiki, resume, CLI', async () => {
    assert(/added membrane #d6b450 "membrane" in cells's legend$/m.test(learn('legend', 'cells', 'set', 'membrane', '#d6b450', 'membrane', '--term', 'plasma membrane')), 'set');
    learn('legend', 'cells', 'set', 'dna', '#3d7fd0', 'DNA strand');
    assert(/warning: #3D7FD0 is also "DNA strand" \(dna\)/.test(learn('legend', 'cells', 'set', 'zz', '#3D7FD0', 'other')), 'colour clash warned');
    learn('legend', 'cells', 'rm', 'zz');
    const fails = (...a) => { try { learn(...a); return ''; } catch (e) { return String(e.stderr); } };
    assert(/bad colour/.test(fails('legend', 'cells', 'set', 'x', 'not a colour')) && /no glossary term "nope"/.test(fails('legend', 'cells', 'set', 'x', '#fff', 'x', '--term', 'nope')), 'bad input refused');
    const list = learn('legend', 'cells');
    assert(/^  membrane +#d6b450 +membrane  \(term: plasma membrane\)$/m.test(list) && /^  dna +#3d7fd0 +DNA strand$/m.test(list) && !/zz/.test(list), list);
    assert(/Visual language[^\n]*\n  membrane +#d6b450/.test(learn('resume', 'cells')), 'resume shows the legend');
    assert(/^cells: ok$/m.test(learn('check', 'cells')), 'check');
    await sleep(400);   // topic.json changed: the browser reloads the topic
    post('cells', ['The {{membrane|membrane}} keeps the {{DNA|dna}} in, unlike {{something else|zz}}.', '',
      '```viz js', 'const b = ctx.h("span", { id: "zz-box", text: "DNA" }); ctx.key(b, "dna"); b.style.background = ctx.color("dna");', 'el.append(b, ctx.legend(["membrane", "dna"]));', '```'].join('\n'));
    const id = lastTutor('cells').id, sel = `[id="m-${id}"] .msg-body`;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const b = document.querySelector('${sel}'); if (!b?.querySelector('#zz-box')) return null; const kc = k => b.querySelector('.lk[data-k="' + k + '"]').style.getPropertyValue('--kc');
      return { dna: kc('dna'), membrane: kc('membrane'), other: kc('zz'), box: getComputedStyle(b.querySelector('#zz-box')).backgroundColor,
        legend: [...b.querySelectorAll('.viz-legend .vl-item')].map(x => x.textContent + ' ' + getComputedStyle(x.querySelector('.vl-sw')).backgroundColor) }; })()`, { timeout: 4000 });
    assert(r.dna === '#3d7fd0' && r.membrane === '#d6b450' && r.other === 'var(--k0)', 'prose keys: ' + JSON.stringify(r));
    assert(r.box === 'rgb(61, 127, 208)' && r.legend.join() === 'membrane rgb(214, 180, 80),DNA strand rgb(61, 127, 208)', 'drawing: ' + JSON.stringify(r));
    await page.eval(`document.querySelector('${sel} .viz-legend .vl-item[data-k="dna"]').id = 'zz-lg'`);
    await page.hover('#zz-lg', 300);
    assert(await page.eval(`document.querySelector('${sel} .lk[data-k="dna"]').classList.contains('hl') && document.querySelector('#zz-box').classList.contains('hl')`), 'hovering a legend item lights up its parts');
    const lkTerm = await page.eval(`(() => { const e = document.querySelector('${sel} .lk[data-k="membrane"]'); return e.classList.contains('term') + ' ' + e.dataset.term + ' ' + e.querySelectorAll('.term').length; })()`);
    assert(/^true .*membrane 0$/.test(lkTerm), 'a coloured highlight is also its glossary term (hover card): ' + lkTerm);
    await page.shot('legend-message');
    await page.nav(`${BASE}/#/cells/wiki/cheatsheet`, 900);
    const rows = await page.waitFor(`[...document.querySelectorAll('.vlg-row')].map(x => [...x.children].map(c => c.textContent).join('/'))`);
    assert(rows.join('|') === '/membrane/cell membrane/membrane|/DNA strand//dna', 'cheat sheet: ' + rows.join('|'));
    await page.shot('legend-cheatsheet');
    await page.nav(`${BASE}/#/cells/wiki/term/cell%20membrane`, 900);
    assert(/membrane in diagrams|in diagrams/.test(await page.waitFor(`document.querySelector('.sheet .title-block .chip-legend')?.textContent`)), 'term page shows its colour');
  });
  // The learner has a colour printer and wants the few important pictures on paper, from the one place the knowledge
  // is kept: the wiki's Cheat sheet (and any page, and one prepared visual alone) prints as a document.
  await test('printing: the cheat sheet prints light on white in both themes, the content alone at full width, folded text open, the visual at its step with legend and caption; Print buttons; one visual alone on one sheet', async () => {
    const file = path.join(HOME, 'topics/cells/cheatsheet.md'), was = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, ['# Cell biology (demo): cheat sheet', '', 'The {{membrane|membrane}} keeps the inside in ([cell membrane](term:cell membrane)).', '',
      '## The crossing', '', '![Watch the ball cross](visual:ball-crosses?step=2)', '',
      '| thing | where | note |', '|---|---|---|', '| ball | left room | starts here |', '| ball | right room | ends here |', '',
      ':::note', 'A callout stays in one piece on paper.', ':::', '',
      ':::details Folded on screen', 'PRINTED-OPEN words that are folded away on screen.', ':::', '',
      ...Array.from({ length: 30 }, (_, i) => [`## Section ${i + 1}`, '', `Paragraph ${i + 1} of the long part: enough text to need more than one sheet of paper when it is printed.`, '']).flat()].join('\n'));
    const rgb = c => (String(c).match(/[\d.]+/g) || []).map(Number);
    const lum = c => { const [r, g, b, a = 1] = rgb(c); return a === 0 ? 255 : (r * 299 + g * 587 + b * 114) / 1000; };
    const look = () => page.eval(`(() => { const q = s => document.querySelector(s), cs = e => getComputedStyle(e), shown = s => { const e = q(s); return !!e && cs(e).display !== 'none' && e.getClientRects().length > 0; };
      const sheet = q('.view-body .sheet'), md = q('.sheet .wiki-md'), viz = q('.sheet .viz-visual'), det = [...document.querySelectorAll('.sheet details')].find(d => /PRINTED-OPEN/.test(d.textContent));
      const detBody = det && [...det.querySelectorAll('p')].find(p => /PRINTED-OPEN/.test(p.textContent)), ref = q('.sheet .ref-term') || q('.sheet .ref');
      return { chrome: ['.toolbar', '#left', '#dock', '.view-bar', '.sheet > .actions', '.print-btn', '.visual-print', '.sc-main', '.sc-dots', '.sc-controls .slider'].filter(shown),
        body: cs(document.body).backgroundColor, bodyOverflow: cs(document.body).overflowY, sheetBg: cs(sheet).backgroundColor, fg: cs(md).color, vizFg: cs(viz.querySelector('.sc-title')).color,
        label: cs(viz.querySelector('.sc-svg text')).fill, sheetW: sheet.getBoundingClientRect().width, winW: innerWidth, docH: document.documentElement.scrollHeight, winH: innerHeight,
        unfolded: !!detBody && detBody.checkVisibility(),
        step: viz.querySelector('.sc-count')?.textContent, title: shown('.sheet .viz-visual .viz-title'), legend: shown('.sheet .viz-visual .viz-legend'), cap: viz.querySelector('.sc-cap.on')?.textContent || '', note: shown('.sheet .viz-visual .visual-note'),
        caps: [...viz.querySelectorAll('.sc-cap')].filter(c => cs(c).display !== 'none').length,
        refBg: ref ? cs(ref).backgroundColor : null, refPad: ref ? cs(ref).paddingLeft : null, table: cs(q('.sheet table')).breakInside, vizBreak: cs(viz).breakInside, callout: cs(q('.sheet .callout')).breakInside, h2: cs(q('.sheet h2')).breakAfter,
        key: cs(q('.sheet .lk[data-k="membrane"]')).printColorAdjust }; })()`);
    try {
      await page.nav(`${BASE}/#/cells/wiki/cheatsheet`, 600);
      for (const theme of ['dark', 'light']) {
        await page.eval(`localStorage['learn:theme'] = '"${theme}"'`);
        await page.nav(`${BASE}/#/cells/wiki/cheatsheet`, 900);
        await page.waitFor(`document.querySelector('.sheet .viz-visual .sc-count')?.textContent === '2 / 3' && !window.__vizLoading`, { timeout: 6000 });
        const scr = await look();
        assert(scr.chrome.includes('.toolbar') && scr.chrome.includes('.print-btn') && scr.chrome.includes('.visual-print') && !scr.unfolded, 'on screen: toolbar, Print buttons, folded text folded: ' + JSON.stringify(scr));
        if (theme === 'dark') { assert(lum(scr.body) < 90 && lum(scr.fg) > 150, 'the dark theme is dark on screen: ' + JSON.stringify(scr)); await page.shot('print-screen-dark'); }
        // what the Print button does: the browser's print, which announces itself to the page
        await page.eval(`window.__printed = 0; window.print = () => { window.__printed++; window.dispatchEvent(new Event('beforeprint')); }`);
        await page.click('.sheet > .actions .print-btn', 200);
        assert(await page.eval(`window.__printed`) === 1, 'the Print button did not print');
        await page.print(true, theme === 'dark');
        await sleep(300);
        const pr = await look();
        assert(!pr.chrome.length, 'printed with the app around it: ' + pr.chrome.join(' '));
        assert(lum(pr.body) > 250 && lum(pr.sheetBg) > 250 && lum(pr.fg) < 80 && lum(pr.vizFg) < 80 && lum(pr.label) < 110, `${theme} theme does not print dark on white: ` + JSON.stringify(pr));
        assert(pr.sheetW > pr.winW - 4 && pr.bodyOverflow === 'visible' && pr.docH > pr.winH * 1.5, 'the page is not laid out as a document at full width: ' + JSON.stringify(pr));
        assert(pr.unfolded, 'folded text is not printed');
        assert(pr.step === '2 / 3' && pr.title && pr.legend && pr.note && /gate lets it pass/.test(pr.cap) && pr.caps === 1, 'the visual prints at its step, with title, legend, caption and note: ' + JSON.stringify(pr));
        assert(lum(pr.refBg) > 250 && pr.refPad === '0px', 'a link still prints as a button: ' + JSON.stringify(pr));
        assert(pr.table === 'avoid' && pr.vizBreak === 'avoid' && pr.callout === 'avoid' && pr.h2 === 'avoid' && pr.key === 'exact', 'page breaks and colours: ' + JSON.stringify(pr));
        await page.size(900, 1500); await sleep(200);
        await page.shot('print-cheatsheet-' + theme);
        await page.size(1400, 900);
        const pdf = await page.pdf();
        fs.writeFileSync(path.join(OUT, `print-cheatsheet-${theme}.pdf`), pdf.buf);
        assert(pdf.buf.subarray(0, 5).toString() === '%PDF-' && pdf.pages >= 2 && pdf.pages <= 6, `the cheat sheet as a PDF: ${pdf.pages} sheets, ${pdf.buf.length} bytes`);
        // after the print everything is as it was: folded again
        await page.print(false, true);
        await page.eval(`window.dispatchEvent(new Event('afterprint'))`); await sleep(150);
        const back = await look();
        assert(!back.unfolded && back.chrome.includes('.toolbar'), 'after printing: ' + JSON.stringify(back));
      }
      // one picture alone: a copy as it stands (step 3 after a click), on one sheet, nothing else
      await page.click('.sheet .viz-visual .sc-main', 100);
      await page.waitFor(`document.querySelector('.sheet .viz-visual .sc-count').textContent === '3 / 3' && /Replay/.test(document.querySelector('.sheet .viz-visual .sc-main').textContent)`, { timeout: 6000 });
      await page.eval(`window.__printed = 0; window.print = () => { window.__printed++; }`);
      const top = await page.eval(`document.querySelector('.view-body').scrollTop`);
      await page.click('.sheet .viz-visual .visual-print', 200);
      await page.print(true, false);
      await sleep(300);
      const solo = await page.eval(`(() => { const s = document.querySelector('body > .print-solo'), v = s?.querySelector('.viz-visual'), cs = e => getComputedStyle(e); if (!v) return null;
        return { printed: window.__printed, others: [...document.body.children].filter(e => e !== s && !['SCRIPT', 'STYLE'].includes(e.tagName) && cs(e).display !== 'none').map(e => e.tagName + '.' + e.className),
          step: v.querySelector('.sc-count').textContent, cap: [...v.querySelectorAll('.sc-cap')].filter(c => cs(c).display !== 'none').map(c => c.textContent).join('|'), title: v.querySelector('.viz-title')?.textContent, legend: v.querySelectorAll('.viz-legend .vl-item').length,
          note: v.querySelector('.visual-note')?.textContent || '', buttons: [...v.querySelectorAll('button')].filter(b => cs(b).display !== 'none' && b.getClientRects().length).length,
          w: v.querySelector('.sc-svg').getBoundingClientRect().width, body: cs(document.body).backgroundColor }; })()`);
      assert(solo && solo.printed === 1 && !solo.others.length, 'one visual alone: ' + JSON.stringify(solo));
      assert(solo.step === '3 / 3' && /comes to rest/.test(solo.cap) && solo.title === 'Watch the ball cross' && solo.legend === 2 && /made-up scene/.test(solo.note) && !solo.buttons && solo.w > 300 && lum(solo.body) > 250, 'the copy is the picture as it stood, with title, legend, caption, note and no buttons: ' + JSON.stringify(solo));
      await page.shot('print-visual-alone');
      const one = await page.pdf();
      fs.writeFileSync(path.join(OUT, 'print-visual-alone.pdf'), one.buf);
      assert(one.pages === 1, `one visual prints on ${one.pages} sheets`);
      await page.print(false, true);
      await page.eval(`window.dispatchEvent(new Event('afterprint'))`); await sleep(150);
      assert(await page.eval(`!document.querySelector('.print-solo') && !document.documentElement.classList.contains('print-solo-on')`) && await page.eval(`document.querySelector('.view-body').scrollTop`) === top, 'the copy stays after the print, or the page moved');
      // a wiki page has the button too, and any wiki page prints as a document
      await page.nav(`${BASE}/#/demo/wiki/pages`, 700);
      await page.click('.page-row', 500);
      assert(await page.eval(`!!document.querySelector('.sheet > .actions .print-btn')`), 'no Print button on a wiki page');
      await page.print(true, true);
      await sleep(200);
      const pg = await page.eval(`({ body: getComputedStyle(document.body).backgroundColor, fg: getComputedStyle(document.querySelector('.sheet .wiki-md')).color, bar: getComputedStyle(document.querySelector('.sheet > .actions')).display, toolbar: getComputedStyle(document.querySelector('.toolbar')).display, w: document.querySelector('.sheet').getBoundingClientRect().width, win: innerWidth })`);
      assert(lum(pg.body) > 250 && lum(pg.fg) < 80 && pg.bar === 'none' && pg.toolbar === 'none' && pg.w > pg.win - 4, 'a wiki page in print: ' + JSON.stringify(pg));
      await page.shot('print-wiki-page');
    } finally {
      fs.writeFileSync(file, was);
      await page.size(1400, 900);
      await page.print(false, true);
      await page.eval(`localStorage.removeItem('learn:theme'); window.dispatchEvent(new Event('afterprint'))`).catch(() => {});
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });
  await test('the cheat sheet\'s archive (#247): what the sheet dropped, folded under it, staying open across a redraw; the sheet\'s Print leaves it out, its own Print puts it on paper alone; check reads its links', async () => {
    const file = path.join(HOME, 'topics/cells/cheatsheet-archive.md');
    try {
      await page.nav(`${BASE}/#/cells/notebook/cheatsheet`, 900);
      assert(await page.eval(`!document.querySelector('.cs-archive') && !!document.querySelector('.sheet .wiki-md')`), 'no archive file, no archive');
      fs.writeFileSync(file, '## Old table (left the sheet 2026-12-10)\n\n| a | b |\n|---|---|\n| ARCHIVED-ROW | 1 |\n\n## Older line (2026-12-01)\n\nThe [cell membrane](term:cell membrane) keeps the inside in.\n');
      await page.waitFor(`!!document.querySelector('.cs-archive')`, { timeout: 5000 });   // (live: a new file in the topic)
      const st = () => page.eval(`(() => { const d = document.querySelector('.cs-archive details'), row = [...document.querySelectorAll('.cs-archive td')].find(x => x.textContent === 'ARCHIVED-ROW'), cs = e => getComputedStyle(e);
        return { open: d.open, count: d.querySelector('summary .count')?.textContent, rowShown: !!row && row.checkVisibility(), archive: cs(document.querySelector('.cs-archive')).display, sheet: cs(document.querySelector('.view-body > .sheet')).display, main: !!document.querySelector('.view-body > .sheet .wiki-md') && cs(document.querySelector('.view-body > .sheet')).display !== 'none' }; })()`);
      let r = await st();
      assert(!r.open && r.count === '2' && !r.rowShown && r.archive !== 'none', 'folded, with its count: ' + JSON.stringify(r));
      await page.click('.cs-archive summary', 200);
      r = await st();
      assert(r.open && r.rowShown, 'opens: ' + JSON.stringify(r));
      await page.shot('cheatsheet-archive');
      // a topic file changing redraws the tab: the archive stays open
      fs.appendFileSync(path.join(HOME, 'topics/cells/cheatsheet.md'), '\nA line added while the archive is open.\n');
      await page.waitFor(`/added while the archive/.test(document.querySelector('.view-body > .sheet .wiki-md')?.textContent || '')`, { timeout: 5000 });
      assert((await st()).open, 'the archive closed on a redraw');
      // the sheet's own print: no archive on paper
      await page.eval(`window.__printed = 0; window.print = () => { window.__printed++; window.dispatchEvent(new Event('beforeprint')); }`);
      await page.click('.view-body > .sheet > .actions .print-btn', 200);
      await page.print(true, false); await sleep(200);
      r = await st();
      assert(r.archive === 'none' && r.main, 'the sheet printed with its archive: ' + JSON.stringify(r));
      await page.print(false); await page.eval(`window.dispatchEvent(new Event('afterprint'))`); await sleep(150);
      // the archive's Print: it alone, open, and the page as it was afterwards
      await page.click('.cs-archive summary', 150);   // (folded first: its Print does not unfold it on screen, nor fold it)
      await page.click('.cs-archive .cs-archive-print', 200);
      await page.print(true, false); await sleep(200);
      r = await st();
      assert(await page.eval(`window.__printed`) === 2 && r.archive !== 'none' && r.rowShown && r.sheet === 'none', 'the archive alone on paper: ' + JSON.stringify(r));
      await page.print(false); await page.eval(`window.dispatchEvent(new Event('afterprint'))`); await sleep(150);
      r = await st();
      assert(!r.open && r.sheet !== 'none' && await page.eval(`!document.documentElement.classList.contains('print-only-on') && !document.querySelector('.print-only')`), 'after the print: ' + JSON.stringify(r));
      fs.appendFileSync(file, '\n[gone](wiki:page/nope)\n');
      assert(/cheatsheet-archive\.md: broken link wiki:page\/nope/.test(learn('check', 'cells')), 'check reads the archive\'s links');
    } finally {
      fs.rmSync(file, { force: true });
      fs.writeFileSync(path.join(HOME, 'topics/cells/cheatsheet.md'), fs.readFileSync(path.join(HOME, 'topics/cells/cheatsheet.md'), 'utf8').replace('\nA line added while the archive is open.\n', ''));
      await page.print(false).catch(() => {});
    }
  });
  await test('print one picture alone: the copy has ids of its own, so its arrowheads and gradients do not point at the original (hidden on paper)', async () => {
    await page.nav(`${BASE}/#/demo/wiki`, 700);
    try {
      const r = await page.eval(`(async () => {
        const svg = '<svg width="300" height="120"><defs><marker id="arr" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="12" markerHeight="12" orient="auto"><path d="M0 0L10 5L0 10z" fill="red"/></marker><linearGradient id="grad"><stop offset="0" stop-color="blue"/><stop offset="1" stop-color="lime"/></linearGradient><path id="arr2" d="M0 0"/></defs>'
          + '<line x1="10" y1="30" x2="200" y2="30" stroke="black" stroke-width="3" marker-end="url(#arr)"/><rect x="10" y="60" width="200" height="40" style="fill: url(&quot;#grad&quot;)"/><use href="#arr2"/></svg>';
        const box = document.createElement('div'); box.className = 'viz test-fig'; box.innerHTML = svg; document.querySelector('.view-body').append(box);
        window.print = () => {};
        (await import('/js/print.js')).printFigure(box);
        const solo = document.querySelector('.print-solo'), refs = [];
        for (const el of solo.querySelectorAll('*')) for (const a of ['marker-end', 'style', 'href']) { const m = (el.getAttribute(a) || '').match(/#([\\w-]+)/); if (m) refs.push(m[1]); }
        const out = { ids: [...solo.querySelectorAll('[id]')].map(e => e.id), refs, inside: refs.map(id => solo.contains(document.getElementById(id))), orig: [...box.querySelectorAll('[id]')].map(e => e.id), line: box.querySelector('line').getAttribute('marker-end') };
        box.remove(); window.dispatchEvent(new Event('afterprint'));
        return out; })()`);
      assert(r.refs.length === 3 && r.inside.every(Boolean) && !r.ids.some(id => r.orig.includes(id)), 'the copy still points at the original: ' + JSON.stringify(r));
      assert(r.orig.join() === 'arr,grad,arr2' && r.line === 'url(#arr)', 'the original was changed: ' + JSON.stringify(r));
    } finally { await page.nav(`${BASE}/#/demo/learn`, 600); }
  });
  await test('viz bars: one label column so every bar starts at the same x, a key colours its bar, unit and max give the scale; viz-check flags bars that start apart', async () => {
    const spec = '{ title: "Pressure", unit: "mmHg", max: 100, items: [{ label: "A", value: 90, key: "dna" }, { label: "a rather longer label", value: 95, key: "membrane" },'
      + ' { label: "a label so long that it cannot be shown whole in the column the labels share", value: 40 }, { label: "other", value: 50, key: "zz" }, { label: "below", value: -20 }] }';
    learn('legend', 'cells', 'set', 'membrane', '#d6b450', 'membrane'); learn('legend', 'cells', 'set', 'dna', '#3d7fd0', 'DNA strand');   // (as the legend test leaves them; here too so this test runs alone)
    await sleep(400);
    post('cells', ['Compare the bars.', '', '```viz bars', spec, '```'].join('\n'));
    const sel = `[id="m-${lastTutor('cells').id}"] .msg-body`;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const b = document.querySelector('${sel} .bars'); if (!b) return null; const rows = [...b.querySelectorAll('.bar-row:not(.bar-axis)')], box = e => e.getBoundingClientRect();
      const probe = document.createElement('span'); probe.style.color = 'var(--k0)'; b.append(probe); const k0 = getComputedStyle(probe).color; probe.style.color = 'var(--accent)'; const accent = getComputedStyle(probe).color; probe.remove();
      return { left: rows.map(x => Math.round(box(x.querySelector('.bar-track')).left)), valRight: rows.map(x => Math.round(box(x.querySelector('.bar-val')).right)),
        share: rows.map(x => +(box(x.querySelector('.bar-fill')).width / box(x.querySelector('.bar-track')).width).toFixed(2)), fill: rows.map(x => getComputedStyle(x.querySelector('.bar-fill')).backgroundColor),
        labelW: rows.map(x => Math.round(box(x.querySelector('.bar-label')).width)), title: rows.map(x => x.querySelector('.bar-label').title), vals: rows.map(x => x.querySelector('.bar-val').textContent),
        scale: [...b.querySelectorAll('.bar-scale span')].map(x => x.textContent), scaleLeft: Math.round(box(b.querySelector('.bar-scale')).left), neg: rows[4].querySelector('.bar-fill').classList.contains('neg'), k0, accent }; })()`, { timeout: 4000 });
    assert(new Set(r.left).size === 1 && new Set(r.valRight).size === 1 && r.scaleLeft === r.left[0], 'every bar starts at the same x, the values end at the same x, the scale sits under the bars: ' + JSON.stringify(r));
    assert(r.share.join() === '0.9,0.95,0.4,0.5,0.2', 'lengths are value / max, from zero: ' + r.share);
    assert(r.fill[0] === 'rgb(61, 127, 208)' && r.fill[1] === 'rgb(214, 180, 80)' && r.fill[3] === r.k0, 'a key colours its bar (legend colour, else a highlight colour): ' + r.fill);
    assert(r.fill[2] === r.fill[4] && ![r.k0, r.accent, r.fill[0], r.fill[1]].includes(r.fill[2]), 'a bar without a key is a grey no key has: ' + JSON.stringify(r));
    assert(r.scale.join('|') === '0|100 mmHg' && r.vals.join() === '90,95,40,50,-20' && r.neg, 'scale and values: ' + JSON.stringify(r));
    assert(r.labelW[2] <= 190 && r.title[2].startsWith('a label so long') && !r.title[0] && !r.title[1], 'a long label is cut at the cap and says itself on hover: ' + JSON.stringify(r));
    await page.eval(`document.querySelector('${sel} .bar-row[data-k="dna"]').id = 'zz-bar'`);
    await page.hover('#zz-bar', 300);
    assert(await page.eval(`document.querySelector('#zz-bar').classList.contains('hl')`), 'a keyed bar takes part in linked highlighting');
    await page.mouse('mouseMoved', 5, 5);
    // a value past max stretches the scale instead of being cut; no unit, no max: no scale line
    const s2 = await page.eval(`(async () => { const { renderInto } = await import(location.origin + '/js/rich.js'); const d = document.createElement('div'); document.querySelector('${sel}').append(d);
      renderInto(d, '\`\`\`viz bars\\n{ max: 10, items: [{ label: "x", value: 20 }, { label: "y", value: 10 }] }\\n\`\`\`\\n\\n\`\`\`viz bars\\n{ items: [3, 6] }\\n\`\`\`', { scope: false });
      const out = [...d.querySelectorAll('.bars')].map(b => ({ w: [...b.querySelectorAll('.bar-fill')].map(f => f.style.width), scale: b.querySelector('.bar-scale')?.textContent || null })); d.remove(); return out; })()`);
    assert(s2[0].w.join() === '100%,50%' && s2[0].scale === '020' && s2[1].w.join() === '50%,100%' && s2[1].scale === null, 'max is never smaller than the largest value: ' + JSON.stringify(s2));
    // the checker: the chart passes at a narrow width and at the usual one in both themes; bars built to start after their own labels are flagged
    const vc = (...a) => spawnSync(process.execPath, [BIN, 'viz-check', ...a], { env: ENV, encoding: 'utf8' });
    const file = path.join(HOME, 'bars-check.md');
    fs.writeFileSync(file, ['```viz bars', spec, '```', '', '```viz js', `const box = ctx.h('div', { class: 'bars', style: { display: 'block' } });`,
      `for (const [l, v] of [['A', 90], ['a rather longer label', 95]]) box.append(ctx.h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', color: 'var(--fg)' } }, ctx.h('span', { text: l }), ctx.h('div', { class: 'bar-track', style: { flex: '1' } }, ctx.h('div', { class: 'bar-fill', style: { width: v + '%' } }))));`,
      'el.append(box);', '```', ''].join('\n'));
    fs.mkdirSync(OUT, { recursive: true });
    for (const w of [360, 900]) {
      const dir = path.join(HOME, 'bars-check-' + w), c = vc('cells', file, '--width', String(w), '--out', dir);
      assert(c.status === 1 && /#1 viz bars \(line 1\): ok/.test(c.stdout) && /#2 viz js \(line 5\): 1 problem/.test(c.stdout) && /bars not aligned: the bars of one chart start at different x/.test(c.stdout), `viz-check at ${w}px: ` + c.stdout + c.stderr);
      for (const t of ['light', 'dark']) fs.copyFileSync(path.join(dir, `1-${t}.png`), path.join(OUT, `bars-${w}-${t}.png`));
    }
    {
      // --out names a folder of the caller's: its neighbours are left alone (the check used to prune
      // all but the newest dozen folders next to it, as it does in its own state/viz-check)
      const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-out-'));
      for (let i = 0; i < 14; i++) fs.mkdirSync(path.join(parent, 'mine-' + i));
      vc('cells', file, '--out', path.join(parent, 'check'));
      const left = fs.readdirSync(parent).filter(f => f.startsWith('mine-')).length;
      fs.rmSync(parent, { recursive: true, force: true });
      assert(left === 14, `viz-check --out removed ${14 - left} folders next to its own`);
    }
  });
  await test('post refuses a message that ends with a question outside :::question (--force for a rhetorical one)', async () => {
    const n = lastTutor('cells').id;
    const err = (() => { try { post('cells', 'Here is the plan.\n\nShall I start with step 1?'); return ''; } catch (e) { return String(e.stderr); } })();
    assert(/not posted: the message ends with a question outside a :::question block/.test(err) && lastTutor('cells').id === n, err);
    execFileSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--force'], { env: ENV, stdio: 'pipe', input: 'Who knew?', encoding: 'utf8' });
    post('cells', 'Plan.\n\n:::question\nShall I start with step 1?\n:::');
    assert(lastTutor('cells').question && lastTutor('cells').id !== n, 'question posts');
  });
  await test('the conversation moves only right after the learner sends: the first reply to their send is shown from its beginning; a reply they did not wait for, a second one, or one after they scrolled waits behind the pill', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    const top = () => page.eval(`(() => { const sc = document.querySelector('#threadScroll'), t = sc.getBoundingClientRect().top;
      const n = [...document.querySelectorAll('#thread > [id]')].find(n => n.getBoundingClientRect().bottom > t + 1); return { id: n.id, off: Math.round(n.getBoundingClientRect().top - t) }; })()`);
    const still = async (a, what) => { await sleep(1500); const b = await top(); assert(b.id === a.id && Math.abs(b.off - a.off) <= 1, `${what} moved the view: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
      assert(await page.eval(`!!document.querySelector('.newpill')`), `${what}: no "New message" pill`); };
    const long = name => [`Start of ${name}.`, ...Array.from({ length: 80 }, (_, i) => `\nParagraph ${i + 1} of ${name}.`)].join('\n');
    const atStart = id => page.waitFor(`(() => { const sc = document.querySelector('#threadScroll'), n = document.querySelector('[id="m-${id}"]');
      if (!n) return null; const d = n.getBoundingClientRect().top - sc.getBoundingClientRect().top; return Math.abs(d) < 60 ? d : null; })()`, { timeout: 5000 });
    const sendIt = async text => {
      await page.click('#composer .mode-ask'); await page.click('#askBox'); await page.type(text);
      await page.click('#composer .send-btn');
      await until(() => journal().find(e => e.role === 'user' && e.text === text), 'sent: ' + text);
      await sleep(400);
    };
    // 1. at the bottom, nothing sent: a tutor message appears below; the view stays, the pill says so
    await page.eval(`(() => { const sc = document.querySelector('#threadScroll'); sc.scrollTop = sc.scrollHeight; })()`);
    await sleep(300);
    let a = await top();
    post('demo', long('an unprompted message'));
    await page.waitFor(`/an unprompted message/.test(document.querySelector('#thread').innerText)`, { timeout: 5000 });
    await still(a, 'a message the learner was not waiting for');
    // 2. their own send: its reply is shown from its beginning, not the bottom
    await sendIt('scroll probe one FAKE-NOREPLY');
    post('demo', long('the awaited reply'));
    assert(await atStart(lastTutor('demo').id) !== null, 'the awaited reply was not shown from its start');
    assert(await page.eval(`(() => { const sc = document.querySelector('#threadScroll'); return sc.scrollHeight - sc.scrollTop - sc.clientHeight > 200; })()`), 'scrolled to the bottom instead');
    await sleep(1200);   // (the smooth scroll ends)
    // 3. a second message after it: the learner is reading the first, nothing moves
    a = await top();
    post('demo', long('a follow-up'));
    await page.waitFor(`/a follow-up/.test(document.querySelector('#thread').innerText)`, { timeout: 5000 });
    await still(a, 'a second message');
    // 4. sent, then scrolled to read something else before the reply came: it waits behind the pill
    await sendIt('scroll probe two FAKE-NOREPLY');
    await sleep(1200);
    const r = await page.eval(`(() => { const b = document.querySelector('#threadScroll').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
    await page.mouse('mouseWheel', r[0], r[1], { deltaX: 0, deltaY: -600 });
    await sleep(600);
    a = await top();
    post('demo', long('a reply after a scroll'));
    await page.waitFor(`/a reply after a scroll/.test(document.querySelector('#thread').innerText)`, { timeout: 5000 });
    await still(a, 'a reply after the learner scrolled');
  });
  await test('bookkeeping never moves the conversation: grade, level, note, term at the bottom; growth, folds and new lines above and below', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    const place = id => page.eval(`(() => { const sc = document.querySelector('#threadScroll'), top = sc.getBoundingClientRect().top;
      const n = ${id ? `document.getElementById(${JSON.stringify(id)})` : `[...document.querySelectorAll('#thread > [id]')].find(n => n.getBoundingClientRect().bottom > top + 1)`};
      return n && { id: n.id, off: Math.round(n.getBoundingClientRect().top - top), st: Math.round(sc.scrollTop), gap: Math.round(sc.scrollHeight - sc.scrollTop - sc.clientHeight) }; })()`);
    const same = (a, b, what) => assert(b && Math.abs(b.off - a.off) <= 1, `${what} moved the text: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
    // 1. at the bottom, where a reply was just read: the tutor's bookkeeping lands below, nothing moves
    await page.eval(`(() => { const sc = document.querySelector('#threadScroll'); sc.scrollTop = sc.scrollHeight; })()`);
    await sleep(400);
    const a = await place();
    assert(a.gap < 2, 'not at the bottom: ' + JSON.stringify(a));
    await page.eval(`window.__probe = [...document.querySelectorAll('#thread .msg-tutor')].at(-1)`);
    learn('level', 'demo', '4.2', '1', 'scroll test');
    learn('note', 'review', '--topic', 'demo', '--skill', '4.2', 'scroll test note');
    learn('term', 'add', 'demo', 'scroll probe', '--short', 'A term added by the scroll test.');
    // (the latest answer, named: the learner's asks of an earlier test came after it)
    const lastAnswer = journal().filter(e => e.role === 'user' && e.kind === 'answer').at(-1).id;
    execFileSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--grade', 'partial', '--grade-of', lastAnswer, '--note', 'scroll test'], { env: ENV, encoding: 'utf8' });
    await page.waitFor(`[...document.querySelectorAll('#thread .sysline')].some(x => /scroll test/.test(x.textContent))`);
    await sleep(1200);   // the topic-file broadcasts arrive and settle
    const b = await place(a.id);
    same(a, b, 'bookkeeping at the bottom');
    assert(Math.abs(b.st - a.st) <= 1 && b.gap > 10, `scrolled to the new line: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
    assert(await page.eval(`window.__probe.isConnected`), 'the conversation was redrawn instead of updated in place');
    assert(!await page.eval(`document.querySelector('.newpill')`), 'bookkeeping showed the "New message" pill');
    // 2. reading in the middle: something above the window grows (an image loading) or folds (tagged as app talk)
    await page.eval(`(() => { const sc = document.querySelector('#threadScroll'); sc.scrollTop = Math.round(sc.scrollHeight / 2); })()`);
    await sleep(400);
    const c = await place();
    await page.eval(`(() => { const top = document.querySelector('#threadScroll').getBoundingClientRect().top;
      const b = [...document.querySelectorAll('#thread .msg-body')].filter(x => x.getBoundingClientRect().bottom < top - 10).at(-1);
      b.append(Object.assign(document.createElement('div'), { className: 'grow-probe', style: 'height: 300px' })); })()`);
    await sleep(300);
    const d = await place(c.id);
    same(c, d, 'content growing above');
    assert(d.st >= c.st + 295, 'scrollTop did not follow the growth: ' + JSON.stringify([c, d]));
    await page.eval(`document.querySelector('.grow-probe').remove()`);
    await sleep(300);
    same(c, await place(c.id), 'content shrinking above');
    const above = await page.eval(`(() => { const top = document.querySelector('#threadScroll').getBoundingClientRect().top;
      return [...document.querySelectorAll('#thread .msg-tutor')].filter(m => m.getBoundingClientRect().bottom < top - 10).at(-1).dataset.id; })()`);
    learn('meta', 'demo', above);
    await page.waitFor(`document.querySelector('[id="m-${above}"].msg-meta.folded')`);
    await sleep(300);
    same(c, await place(c.id), 'an entry above folding');
    learn('meta', 'demo', above, '--off');
    await page.waitFor(`document.querySelector('[id="m-${above}"]:not(.msg-meta) .msg-body')`);
    await sleep(300);
    same(c, await place(c.id), 'an entry above unfolding');
    // 3. a level change below the window: no move, no pill
    learn('level', 'demo', '4.2', '1', 'scroll test again');
    await page.waitFor(`[...document.querySelectorAll('#thread .sysline')].some(x => /scroll test again/.test(x.textContent))`);
    await sleep(800);
    same(c, await place(c.id), 'a level change below');
    assert(!await page.eval(`document.querySelector('.newpill')`), 'a level change showed the "New message" pill');
  });
  await test('bin/learn meta tags an old exchange (append-only): folded in the thread, out of msgs --skill, the skill and session pages, stats, resume; --off undoes it', async () => {
    const file = path.join(HOME, 'topics/demo/journal/2026-01-08.jsonl'), before = fs.readFileSync(file, 'utf8');
    assert(/^2026-01-08\.13 \[4\.4\]/m.test(learn('msgs', 'demo', '--skill', '4.4')), 'not listed before');
    const yours = async () => { await page.nav(`${BASE}/#/demo/notebook/progress`, 900); return Number(await page.waitFor(`[...document.querySelectorAll('.tile')].find(t => /Your messages/.test(t.textContent))?.querySelector('.tile-value span')?.textContent`)); };
    const skillLists = async () => { await page.nav(`${BASE}/#/demo/wiki/skill/4.4`, 900); return page.eval(`[...document.querySelectorAll('.sheet .msgline-id')].some(x => /#13$/.test(x.textContent))`); };
    const n0 = await yours();
    assert(await skillLists(), 'skill page does not list it before');
    const out = learn('meta', 'demo', '2026-01-08.12', '2026-01-08.13');
    assert(/tagged 2026-01-08\.12 \[ask\]/.test(out) && /tagged 2026-01-08\.13 \[tutor\]/.test(out), out);
    assert(fs.readFileSync(file, 'utf8') === before, 'an old journal file was rewritten');
    const tag = journal().at(-1);
    assert(tag.kind === 'tag' && tag.tag === 'meta' && tag.ids.join() === '2026-01-08.12,2026-01-08.13', JSON.stringify(tag));
    assert(/already tagged/.test(learn('meta', 'demo', '2026-01-08.13')), 'tagging twice appends again');
    assert(/is a grade entry/.test((() => { try { learn('meta', 'demo', '2026-01-08.4'); return ''; } catch (e) { return String(e.stderr); } })()), 'tagged a grade');
    assert(!/2026-01-08\.13/.test(learn('msgs', 'demo', '--skill', '4.4')), 'msgs --skill still lists it');
    assert(!/2026-01-08\.1[23] \[/.test(learn('resume', 'demo')), 'resume still shows it');
    assert(/^2026-01-08\.13 \[tutor, app talk\]/m.test(learn('recent', '2000', '--topic', 'demo'))   // (all of it: later tests add messages)
       && /\(app talk\)/.test(learn('show', '2026-01-08.13')), 'recent/show do not mark it');
    assert(!/KV cache last time/.test(learn('grep', 'KV cache', '--topic', 'demo')), 'grep finds it');
    assert(await yours() === n0 - 1, 'stats still count the tagged ask');
    assert(!await skillLists(), 'the skill page lists it');
    await page.nav(`${BASE}/#/demo/wiki/session/2026-01-08`, 900);
    const sess = await page.eval(`({ has: !!document.querySelector('.sheet [data-id="2026-01-08.13"]'), note: /2 messages about the app not shown/.test(document.querySelector('.sheet').innerText) })`);
    assert(!sess.has && sess.note, 'session page: ' + JSON.stringify(sess));
    // (the earlier of the two: the thread draws back to the message asked for, and how many entries
    // the tests before this one added decides whether a page boundary falls between the two)
    await page.nav(`${BASE}/#/demo/learn/m/2026-01-08.12`, 1500);
    const t = await page.eval(`(() => { const n = document.querySelector('[id="m-2026-01-08.13"]'), q = document.querySelector('[id="m-2026-01-08.12"]');
      return { folded: n.matches('.msg-meta.folded') && q.matches('.msg-meta.folded'), body: !!n.querySelector('.msg-body'), preview: n.querySelector('.meta-preview')?.textContent || '' }; })()`);
    assert(t.folded && !t.body && /^Short version/.test(t.preview), 'thread: ' + JSON.stringify(t));
    await page.click('[id="m-2026-01-08.13"] .meta-fold');
    assert(await page.eval(`!!document.querySelector('[id="m-2026-01-08.13"].msg-meta:not(.folded) .msg-body')`), 'does not unfold');
    await page.shot('meta-folded');
    learn('meta', 'demo', '2026-01-08.12', '2026-01-08.13', '--off');
    assert(/^2026-01-08\.13 \[4\.4\]/m.test(learn('msgs', 'demo', '--skill', '4.4')), '--off did not bring it back');
    await page.waitFor(`document.querySelector('[id="m-2026-01-08.13"]:not(.msg-meta) .msg-body')`);
  });
  await test('other courses in the glossary: a switch, off by default, adds their terms labelled with their course (and this course\'s twin of a shared word); in the wiki a click opens that course\'s page, in the side panel a card of it', async () => {
    const gf = path.join(HOME, 'topics/cells/glossary.md'), g0 = fs.readFileSync(gf, 'utf8'), tpf = path.join(HOME, 'topics/cells/terms/organelle.md');
    fs.writeFileSync(gf, g0.trimEnd() + '\n\n## softmax\nskill: 1.1\nIn the cells course, a made-up twin of the demo word.\n');
    try {
      // (a term page there, written before the app first asks for their terms: it keeps them a minute)
      fs.mkdirSync(path.dirname(tpf), { recursive: true });
      fs.writeFileSync(tpf, '# organelle\n\nA made-up page: what an organelle is, in a few words.\n');
      await until(async () => (await api('/api/glossaries')).find(c => c.slug === 'cells').terms.find(t => t.term === 'organelle')?.pageLead === 'A made-up page: what an organelle is, in a few words.', 'its page served');
      await until(async () => (await api('/api/glossaries')).find(c => c.slug === 'cells').terms.some(t => t.term === 'softmax'), 'served');
      await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
      const rows = () => page.eval(`[...document.querySelectorAll('.gl-row')].map(r => ({ name: [...r.querySelector('.gl-name').childNodes].find(n => n.nodeType === 3)?.textContent, other: r.classList.contains('gl-other'), course: r.querySelector('.gl-course')?.textContent || '' }))`);
      let r = await rows();
      assert(r.length > 10 && !r.some(x => x.other || x.course) && await page.eval(`document.querySelector('.gl-others')?.classList.contains('on')`) === false, 'off by default: ' + JSON.stringify({ n: r.length, btn: await page.eval(`document.querySelector('.gl-others')?.outerHTML || null`), on: r.filter(x => x.other || x.course) }));
      await page.click('.gl-others', 600);
      // (cells' terms, as many as earlier tests left there; an earlier test may also have made a third course)
      const cells = (await api('/api/glossaries')).find(c => c.slug === 'cells').terms.map(t => t.term).sort(), N = cells.length;
      const CELLS = `[...document.querySelectorAll('.gl-row.gl-other')].filter(r => /Cell biology/.test(r.querySelector('.gl-course')?.textContent)).length === ${N}`;
      await page.waitFor(CELLS, { timeout: 4000 });
      r = await rows();
      const theirs = r.filter(x => x.other && x.course === 'Cell biology (demo)'), soft = r.filter(x => x.name === 'softmax');
      assert(cells.includes('softmax') && cells.includes('organelle') && theirs.map(x => x.name).sort().join() === cells.join() && theirs.every(x => x.course === 'Cell biology (demo)'), 'their terms, labelled: ' + JSON.stringify(theirs));
      assert(soft.length === 2 && soft.some(x => !x.other && x.course === 'How LLMs work (demo)'), 'the shared word, both labelled: ' + JSON.stringify(soft));
      assert(r.filter(x => !x.other && x.course).length === 1 || r.filter(x => x.other && x.course !== 'Cell biology (demo)').some(x => r.some(y => !y.other && y.name === x.name)), 'only a shared word gets this course\'s label');
      await page.shot('glossary-other-courses');
      const DOCK = `document.querySelector('#dock .gl-others.on') && [...document.querySelectorAll('#dock .gl-item.gl-other')].filter(r => /Cell biology/.test(r.querySelector('.gl-course')?.textContent)).length === ${N}`;
      assert(await page.waitFor(DOCK, { timeout: 3000 }), 'the side panel\'s glossary did not follow');
      // the side panel has the same switch (one setting) and shows a card of the other course's term
      await page.nav(`${BASE}/#/demo/learn`, 900);
      await page.eval(`(async () => { const p = await import('/js/panels.js'); localStorage.setItem('learn:dockTab', '"glossary"'); p.renderDock(); })()`);
      await page.waitFor(DOCK, { timeout: 4000 });
      await page.eval(`[...document.querySelectorAll('#dock .gl-item.gl-other')].find(b => /organelle/.test(b.textContent)).click()`);
      await page.waitFor(`document.querySelector('#dock .title-block h2')?.textContent === 'organelle' && /A specialised structure/.test(document.querySelector('#dock').innerText) && /Cell biology/.test(document.querySelector('#dock .title-block .gl-course').textContent)`, { timeout: 3000 });
      await page.shot('glossary-other-course-card');
      await page.click('#dock .title-block .term-read', 600);
      await page.waitFor(`location.hash === '#/cells/wiki/term/organelle' && document.querySelector('#center .title-block h2')?.textContent === 'organelle'`, { timeout: 4000 });
      // in the wiki a click on their term opens it in its course
      await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
      await page.waitFor(CELLS, { timeout: 4000 });
      await page.eval(`[...document.querySelectorAll('.gl-row.gl-other .gl-name')].find(b => /cell membrane/.test(b.textContent)).click()`);
      await page.waitFor(`location.hash === '#/cells/wiki/term/cell%20membrane'`, { timeout: 4000 });
      // the wiki's term pages too: theirs after this course's, labelled, opening in their course; off, they go
      await page.nav(`${BASE}/#/demo/wiki/pages`, 900);
      const OTHER_PAGE = `[...document.querySelectorAll('.term-pages .page-row.gl-other')].find(r => /organelle/.test(r.innerText) && /Cell biology/.test(r.querySelector('.gl-course')?.textContent) && /A made-up page/.test(r.querySelector('.page-sum').textContent))`;
      await page.waitFor(`document.querySelector('.term-pages')?.parentElement.querySelector('.gl-others.on') && ${OTHER_PAGE}`, { timeout: 4000 });
      const tpRows = await page.eval(`[...document.querySelectorAll('.term-pages > *')].map(r => r.classList.contains('gl-letter') ? '|' + r.textContent : r.classList.contains('gl-other') ? 'other' : 'own')`);
      assert(tpRows[0] === 'own' && tpRows.indexOf('|Other courses') > 0 && tpRows.slice(tpRows.indexOf('|Other courses') + 1).every(x => x === 'other'), 'this course\'s term pages first, then theirs: ' + tpRows);
      await page.shot('term-pages-other-courses');
      await page.eval(`${OTHER_PAGE}.click()`);
      await page.waitFor(`location.hash === '#/cells/wiki/term/organelle'`, { timeout: 4000 });
      await page.nav(`${BASE}/#/demo/wiki/pages`, 900);
      await page.waitFor(OTHER_PAGE, { timeout: 4000 });
      await page.click('.group-h .gl-others', 300);
      await page.waitFor(`!document.querySelector('.term-pages .gl-other') && !document.querySelector('.term-pages .gl-letter') && !document.querySelector('.gl-others.on')`, { timeout: 3000 });
    } finally {
      fs.rmSync(tpf, { force: true });
      fs.writeFileSync(gf, g0);
      await page.eval(`localStorage.removeItem('learn:glossaryOthers')`).catch(() => {});
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });
  await test('glossary sort: newest first by first mention, remembered, in wiki and dock', async () => {
    await page.eval(`localStorage.removeItem('learn:glossarySort')`);
    await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
    await page.waitFor(`document.querySelectorAll('.gl-row').length > 10`);
    await page.mouse('mouseMoved', 2, 2); await sleep(300);   // no hover card left over from where the pointer last was
    assert(await page.eval(`document.querySelector('.sheet .gl-sort button.on')?.dataset.sort`) === 'alpha', 'default is A–Z');
    await page.click('.sheet .gl-sort [data-sort="new"]');
    const order = `(async () => { const { termEntry, introOf } = await import('/js/panels.js');
      const names = [...document.querySelectorAll(SEL)].map(b => [...b.childNodes].find(n => n.nodeType === 3).textContent.trim());
      return { names, ts: names.map(n => introOf(termEntry(n))?.ts || ''), heads: [...document.querySelectorAll(HEAD)].map(x => x.textContent) }; })()`;
    const check = r => {
      const dated = r.ts.filter(Boolean);
      assert(dated.length > 10 && dated.every((t, i) => !i || t <= dated[i - 1]), 'not newest first: ' + JSON.stringify(r.names.map((n, i) => n + ' ' + r.ts[i])));
      assert(r.ts.findIndex(t => !t) < 0 || r.ts.slice(r.ts.findIndex(t => !t)).every(t => !t), 'undated terms not last');
      assert(r.heads.length > 1 && r.heads.every(x => x.length > 1), 'date sections: ' + r.heads);
    };
    const wiki = await page.eval(order.replace('SEL', `'.sheet .gl-row .gl-name'`).replace('HEAD', `'.sheet .gl-letter'`));
    check(wiki);
    await page.shot('glossary-newest');
    assert(await page.eval(`localStorage['learn:glossarySort']`) === '"new"', 'not remembered');
    await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
    assert(await page.eval(`document.querySelector('.sheet .gl-sort button.on')?.dataset.sort`) === 'new', 'not restored after reload');
    const dock = await page.eval(order.replace('SEL', `'#dock .gl-item .gl-term'`).replace('HEAD', `'#dock .gl-letter'`));
    check(dock);
    assert(dock.names.join() === wiki.names.join(), 'dock and wiki order differ');
    await page.click('.sheet .gl-sort [data-sort="alpha"]');
    assert(await page.eval(`document.querySelector('.sheet .gl-letter').textContent`) === 'A', 'back to A–Z');
  });
  await test('glossary filter: ranked by where it matches (name start, inside the name, description), a typo finds the term; wiki and dock', async () => {
    await page.eval(`localStorage.removeItem('learn:glossarySort')`);
    await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
    await page.waitFor(`document.querySelectorAll('.gl-row').length > 10`);
    const filter = (box, q, SEL, HEAD) => page.eval(`(() => { const i = document.querySelector('${box}'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input'));
      return { names: [...document.querySelectorAll('${SEL}')].map(b => [...b.childNodes].find(n => n.nodeType === 3).textContent.trim()), heads: [...document.querySelectorAll('${HEAD}')].map(x => x.textContent) }; })()`);
    for (const [where, box, SEL, HEAD] of [['wiki', '.sheet input[type=search]', '.sheet .gl-row .gl-name', '.sheet .gl-letter'], ['dock', '#dock .dock-search input', '#dock .gl-item .gl-term', '#dock .gl-letter']]) {
      const r = await filter(box, 'token', SEL, HEAD);
      assert(r.names.slice(0, 3).join() === 'token,tokenizer,special tokens', `${where}: "token" should list token, tokenizer, special tokens first (A–Z put a description match first): ${r.names}`);
      assert(r.heads.join('|') === 'Name starts with it|In the name|In the description' && r.names.indexOf('vocabulary') > 2, `${where}: tiers as sections, description matches last: ${r.heads} / ${r.names}`);
      const typo = await filter(box, 'sofmax', SEL, HEAD);
      assert(typo.names.join() === 'softmax' && typo.heads.join() === 'Similar spelling', `${where}: a typo finds the term: ${JSON.stringify(typo)}`);
      const alias = await filter(box, 'byte', SEL, HEAD);
      assert(alias.names[0] === 'BPE', `${where}: an alias counts as a name: ${alias.names}`);
      assert((await filter(box, 'zzzz', SEL, HEAD)).names.length === 0 && await page.eval(`!!document.querySelector('${where === 'wiki' ? '.sheet' : '#dock'} .empty-row')`), `${where}: no match says so`);
      if (where === 'wiki') { await filter(box, 'token', SEL, HEAD); await page.shot('glossary-filter'); }
      const all = await filter(box, '', SEL, HEAD);
      assert(all.heads[0] === 'A' && all.names.length > 10, `${where}: an empty filter is the A–Z list again`);
    }
  });
  await test('core or context (#245): term add --context and term set mark a term; the glossary tags it, shows no level for it and filters by it (remembered); its card says so without a level; check warns about another role', async () => {
    const file = path.join(HOME, 'topics/demo/glossary.md'), was = fs.readFileSync(file, 'utf8');
    try {
      assert(/"softmax" is now context/.test(learn('term', 'set', 'demo', 'soft-max', '--context')), 'term set by an alias');
      assert(/is already context/.test(learn('term', 'set', 'demo', 'softmax', '--context')), 'set twice');
      assert(/added "gating unit" to demo\/glossary\.md as context/.test(learn('term', 'add', 'demo', 'gating unit', '--short', 'A part named in passing.', '--skill', '3.2', '--context')), 'term add --context');
      const after = fs.readFileSync(file, 'utf8');
      assert(after.split('\n').length === was.split('\n').length + 6, 'term set adds one line and term add its entry, nothing else moves: ' + (after.split('\n').length - was.split('\n').length));
      assert(/^## softmax\naliases: soft-max\nskill: 3\.2, 4\.1\nsee: [^\n]+\nrefs: [^\n]+\nrole: context\n/m.test(after), 'the role line goes at the end of the metadata: ' + after.slice(after.indexOf('## softmax'), after.indexOf('## softmax') + 200));
      assert(/^role: context$/m.test(learn('term', 'show', 'demo', 'softmax')), 'term show says it');
      assert(/^demo: ok$/m.test(learn('check', 'demo')), 'check is clean with role lines');
      assert(/, 2 of them context;/.test(learn('resume', 'demo')), 'resume counts them');
      const g = (await api('/api/topic/demo')).glossary;
      assert(g.find(x => x.term === 'softmax').role === 'context' && g.find(x => x.term === 'token').role === null && /^A way to build/.test(g.find(x => x.term === 'BPE').short), 'served: ' + JSON.stringify(g.find(x => x.term === 'softmax')));
      await page.eval(`localStorage.removeItem('learn:glossaryRole'); localStorage.removeItem('learn:glossarySort'); localStorage.removeItem('learn:glossaryOthers')`);
      await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
      await page.waitFor(`document.querySelectorAll('.sheet .gl-row').length > 10 && document.querySelector('.sheet .gl-role')`, { timeout: 4000 });
      const rows = () => page.eval(`[...document.querySelectorAll('.sheet .gl-row .gl-name')].map(b => ({ name: [...b.childNodes].find(n => n.nodeType === 3).textContent.trim(), ctx: !!b.querySelector('.gl-ctx'), lv: b.querySelector('.lv')?.className, dash: !!b.querySelector('.lv.lv-ctx') }))`);
      let r = await rows();
      const sm = r.find(x => x.name === 'softmax'), tok = r.find(x => x.name === 'token');
      assert(sm?.ctx && sm.dash && tok && !tok.ctx && !tok.dash && /\bl\d\b/.test(tok.lv), 'tagged, a dash for the level: ' + JSON.stringify([sm, tok]));
      assert(await page.eval(`[...document.querySelectorAll('.sheet .gl-role button')].map(b => b.dataset.role + ':' + b.classList.contains('on') + ':' + (b.querySelector('.count')?.textContent || '')).join()`) === `all:true:,core:false:${r.length - 2},context:false:2`, 'the filter, on All, with counts');
      await page.shot('glossary-context');
      await page.click('.sheet .gl-role [data-role="context"]');
      r = await rows();
      assert(r.map(x => x.name).sort().join() === 'gating unit,softmax' && r.every(x => x.ctx), 'For context: ' + JSON.stringify(r));
      await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
      r = await rows();
      assert(r.length === 2 && await page.eval(`document.querySelector('.sheet .gl-role button.on').dataset.role`) === 'context', 'remembered after a reload');
      await page.click('.sheet .gl-role [data-role="core"]');
      r = await rows();
      assert(r.length > 10 && !r.some(x => x.ctx || x.name === 'softmax'), 'To learn: ' + r.length);
      // the side panel's list is not filtered (it has no control for it), but tags them too
      const dock = await page.eval(`(() => { const i = [...document.querySelectorAll('#dock .gl-item')].find(x => /^softmax/.test(x.querySelector('.gl-term')?.textContent || '')); return i ? { dash: !!i.querySelector('.lv.lv-ctx'), tag: !!i.querySelector('.gl-ctx') } : null; })()`);
      assert(dock?.dash && dock.tag, 'dock: ' + JSON.stringify(dock));
      await page.click('.sheet .gl-role [data-role="all"]');
      // the card: said in words, the skill without a level
      await page.nav(`${BASE}/#/demo/wiki/term/softmax`, 900);
      await page.waitFor(`document.querySelector('.sheet .title-meta')`, { timeout: 3000 });
      const card = await page.eval(`(() => { const m = document.querySelector('.sheet .title-meta'); return { said: m.querySelector('.chip-ctx')?.textContent, lv: m.querySelectorAll('.lv').length, skills: [...m.querySelectorAll('a.chip')].map(a => a.textContent) }; })()`);
      assert(card.said === 'For context, not to learn' && card.lv === 0 && card.skills.length === 2 && /^3\.2 /.test(card.skills[0]), 'card: ' + JSON.stringify(card));
      await page.nav(`${BASE}/#/demo/wiki/term/token`, 900);
      await page.waitFor(`document.querySelector('.sheet .title-meta')`, { timeout: 3000 });
      assert(await page.eval(`!document.querySelector('.sheet .title-meta .chip-ctx') && document.querySelectorAll('.sheet .title-meta .lv').length > 0`), 'a core term keeps its level');
      // back to core: the line goes; a role that is neither is warned about
      assert(/"softmax" is now core/.test(learn('term', 'set', 'demo', 'softmax', '--core')) && !/## softmax\n(?:[a-z]+: [^\n]*\n)*role:/.test(fs.readFileSync(file, 'utf8')), 'term set --core removes the line');
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('## token\n', '## token\nrole: maybe\n'));
      assert(/role: "maybe" is neither core nor context/.test(learn('check', 'demo')), 'check warns about another role');
      assert(/"token" is now core/.test(learn('term', 'set', 'demo', 'token', '--core')) && !/role: maybe/.test(fs.readFileSync(file, 'utf8')), 'term set --core rewrites a stray role');
    } finally { fs.writeFileSync(file, was); await page.eval(`localStorage.removeItem('learn:glossaryRole')`); }
  });
  await test('the toolbar button opens the System page on the tab used last: instructions, and changes to the app (saved for the builder, the tutor not interrupted, open items listed); again goes back; the old /tell links still work', async () => {
    const jl = journal().length;
    await page.nav(`${BASE}/#/demo/learn`, 1000);
    await page.eval(`localStorage['learn:tellTab'] = '"instructions"'`);
    await page.click('#systemBtn');
    await page.waitFor(`location.hash === '#/demo/system/instructions' && document.activeElement?.id === 'instrBox' && document.querySelector('#systemBtn.on') && document.querySelectorAll('.view.system .tab').length === 6`, { timeout: 3000 });
    await page.click('#tellTab-app');
    await page.waitFor(`document.activeElement?.id === 'feedbackBox' && /Save for the builder/.test(document.querySelector('#feedbackSave').textContent)`, { timeout: 3000 });
    await page.type('UI feedback from the box');
    await page.key('Enter', { meta: true });
    await page.waitFor(`document.querySelector('.tell-note.ok')`, { timeout: 3000 });
    await page.waitFor(`[...document.querySelectorAll('.tell-item')].some(i => /UI feedback from the box/.test(i.innerText))`, { timeout: 3000 });
    await page.shot('feedback');
    const box = await page.eval(`(() => { const r = document.querySelector('#feedbackBox').getBoundingClientRect(); return { w: r.width, h: r.height }; })()`);
    assert(box.w >= 600 && box.h >= 160, 'the feedback box is a real writing surface: ' + JSON.stringify(box));
    const f = fs.readFileSync(path.join(HOME, 'feedback.md'), 'utf8');
    assert(/^- \[ \] \d{4}-\d{2}-\d{2} \(learner, demo · tell\): UI feedback from the box$/m.test(f), f);
    assert(await page.eval(`document.querySelector('#feedbackBox').value === '' && localStorage['learn:draft:feedback'] === '""'`), 'box/draft not cleared');
    assert(journal().length === jl, 'journaled');
    await page.click('#systemBtn');
    await page.waitFor(`location.hash === '#/demo/learn'`, { timeout: 3000 });   // back where it came from (and where the light-theme test reloads)
  });
  await test('System page, Status: the tutor session and its light, tokens from the transcript, delivery (all picked up, none twice), reply times, days, sessions, jobs, server; what is not measured says so; settings switch the theme', async () => {
    // the numbers (GET /api/system) against what this run did
    const sent = fs.readFileSync(path.join(HOME, 'state/server.log'), 'utf8').split('\n').filter(l => / send \S+ \S+ \w+.*: queued/.test(l)).length;
    const y = await api('/api/system?topic=demo');
    assert(y.delivery.today.sent === sent && sent > 5 && y.delivery.week.sent === sent, `sent ${y.delivery.today.sent}, the log has ${sent}`);
    assert(y.delivery.today.picked <= sent && y.delivery.today.picked >= sent * 0.7 && y.delivery.today.pickMedianMs >= 0, 'picked: ' + JSON.stringify(y.delivery.today));
    assert(y.delivery.today.again >= 1, 'the messages this run delivered a second time are counted: ' + JSON.stringify(y.delivery.today));
    assert(y.delivery.today.watchdog >= 1, 'the watchdog restarts of this run are counted: ' + JSON.stringify(y.delivery.today));
    assert(y.tutor.session && y.tutor.limits.handoffTokens === 150000 && y.tutor.limits.warnAt === 0.7 && y.tutor.limits.nowAt === 0.9 && y.tutor.health, 'tutor: ' + JSON.stringify(y.tutor));
    const today = y.days.find(d => d.d === new Date().toLocaleDateString('sv'));
    assert(today && today.sent >= 5 && today.replies >= 5 && today.handoffs >= 1 && today.waitN >= 3, 'today: ' + JSON.stringify(y.days));
    assert(y.latency.topic === 'demo' && y.latency.today.n >= 3 && y.latency.today.median >= 0, 'latency: ' + JSON.stringify(y.latency));
    assert(y.sessions.list.length >= 2 && y.sessions.list.filter(r => r.current).length === 1 && y.sessions.list.some(r => r.tokens > 100000 && !r.current), 'sessions with the context they ended at: ' + JSON.stringify(y.sessions));
    assert(Array.isArray(y.jobs.history) && y.jobs.history.every(x => 'model' in x && 'output' in x), 'jobs: ' + JSON.stringify(y.jobs.history[0]));
    assert(/^[0-9a-f]{7,}$/.test(y.server.head.hash) && y.server.pid > 0 && y.server.uptimeS >= 0 && y.server.clients >= 1, 'server: ' + JSON.stringify(y.server));
    // tokens: summed over the transcript, each API call once
    const sid = JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8')).id;
    const tfile = path.join(HOME, 'claude/projects/fake', sid + '.jsonl');
    const lines = fs.existsSync(tfile) ? fs.readFileSync(tfile, 'utf8').split('\n').filter(Boolean).length : 0;
    assert(lines ? y.tutor.session.usage.turns === lines && y.tutor.session.usage.output === 100 * lines : y.tutor.session.usage === null, 'usage: ' + JSON.stringify(y.tutor.session.usage) + ' lines ' + lines);
    const dup = execFileSync(process.execPath, ['-e', `const fs = require('fs'), os = require('os'), path = require('path');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-usage-')); process.env.CLAUDE_CONFIG_DIR = dir;
      fs.mkdirSync(path.join(dir, 'projects/p/s1/subagents'), { recursive: true });
      const line = (id, out) => JSON.stringify({ type: 'assistant', message: { id, usage: { input_tokens: 1, cache_read_input_tokens: 1000, cache_creation_input_tokens: 10, output_tokens: out } } }) + '\\n';
      fs.writeFileSync(path.join(dir, 'projects/p/s1.jsonl'), line('a', 5) + line('a', 50) + '{"type":"user"}\\n' + line('b', 7) + 'not json "usage"\\n');
      fs.writeFileSync(path.join(dir, 'projects/p/s1/subagents/x.jsonl'), line('c', 3));
      const A = require('./app/agent').agent(); const u = A.usage('s1');
      fs.appendFileSync(path.join(dir, 'projects/p/s1.jsonl'), line('d', 1));
      console.log(JSON.stringify([u, A.usage('s1').output, A.usage('nope')])); fs.rmSync(dir, { recursive: true });`], { env: ENV, cwd: CODE, encoding: 'utf8' });
    assert(dup.trim() === JSON.stringify([{ turns: 2, input: 2, cacheWrite: 20, cacheRead: 2000, output: 57, partial: false, subagents: { n: 1, turns: 1, input: 1, cacheWrite: 10, cacheRead: 1000, output: 3 } }, 58, null]), 'usage: ' + dup);
    // the page
    await page.nav(`${BASE}/#/demo/system/status`, 1200);
    const t = await page.waitFor(`document.querySelector('#sysDelivery') && document.querySelector('.sys-page').innerText`, { timeout: 5000 });
    for (const want of [/TUTOR/i, /Context/, /Tokens, this session/, /DELIVERY/i, new RegExp(`Today: ${sent} messages sent`), /Handed over a second time/, /REPLY TIMES/i, /RECENT DAYS/i, /TUTOR SESSIONS/i, /BACKGROUND JOBS/i, /SERVER/i, y.server.startHead.hash])
      assert(new RegExp(want).test(t), `the page lacks ${want}: ` + t.slice(0, 300));
    assert(await page.eval(`document.querySelector('#sysLight').dataset.level === ${JSON.stringify((await api('/api/status')).health.level)}`), 'the light on the page');
    assert(await page.eval(`document.documentElement.scrollWidth <= innerWidth + 1`), 'horizontal overflow');
    await page.shot('system-status');
    // background jobs: runs are listed with how long they took; the model and tokens of a run without a transcript (the fake) are "not measured"
    if (y.jobs.history.length) assert(await page.eval(`[...document.querySelectorAll('.sys-panel')].find(p => /Background jobs/i.test(p.querySelector('.sys-h').textContent)).querySelectorAll('.not-measured').length`) === 2 * y.jobs.history.length, 'job model and tokens not marked');
    // the model: the one the session reports, and a warning when config.json asked for another (the launcher writes what it asked for in session.json)
    const sfile = path.join(HOME, 'state/session.json'), sbefore = fs.readFileSync(sfile, 'utf8');
    try {
      fs.writeFileSync(sfile, JSON.stringify({ ...JSON.parse(sbefore), model: 'opus' }));
      const ym = await api('/api/system?topic=demo');
      assert(ym.tutor.session.asked === 'opus' && ym.tutor.session.modelDiffers === (!!ym.tutor.context?.model), 'asked: ' + JSON.stringify(ym.tutor.session));
      if (ym.tutor.context?.model) {
        await page.nav(`${BASE}/#/demo/system/status`, 1200);
        await page.waitFor(`document.querySelector('#sysModel.sys-bad')?.textContent === 'fake-tutor' && /asks for “opus”: this session runs another model/.test(document.querySelector('#sysModel').parentNode.textContent)`, { timeout: 5000 });
      }
    } finally { fs.writeFileSync(sfile, sbefore); }
    const mm = execFileSync(process.execPath, ['-e', `const A = require('./app/agent'); const S = require('./app/store');
      console.log(JSON.stringify([[['opus', 'claude-opus-5-5'], ['claude-opus-5-5', 'claude-opus-5-5'], ['opus[1m]', 'claude-opus-5-5'], ['sonnet', 'claude-opus-5-5'], ['claude-opus-5-5', 'claude-fable-5-2']].map(([a, g]) => A.modelMatches(a, g)),
        A.agent().interactive({ kind: 'fresh', id: 'x', model: 'opus', prompt: 'P' }).slice(0, 4), A.agent().interactive({ kind: 'fresh', id: 'x', prompt: 'P' }).includes('--model')]))`], { env: ENV, cwd: CODE, encoding: 'utf8' });
    assert(mm.trim() === JSON.stringify([[true, true, true, false, false], ['--session-id', 'x', '--model', 'opus'], false]), 'model args and matching: ' + mm);
    // it follows what happens: a message sent now is counted without a reload
    await api('/api/send', { topic: 'demo', kind: 'ask', text: 'counted on the system page' });
    await page.waitFor(`/Today: ${sent + 1} messages sent/.test(document.querySelector('#sysDelivery').innerText)`, { timeout: 20000 });
    // a link from before the page was called System, and the tab the button remembers
    await page.nav(`${BASE}/#/demo/tell/app`, 900);
    await page.waitFor(`document.querySelector('#feedbackBox') && document.querySelector('#tellTab-app.on') && document.querySelector('#systemBtn.on')`, { timeout: 3000 });
    // settings: the theme, as buttons
    await page.nav(`${BASE}/#/demo/system/settings`, 900);
    await page.eval(`document.querySelector('#setTheme button[data-v="dark"]').click()`);
    await page.waitFor(`document.documentElement.dataset.theme === 'dark' && document.querySelector('#setTheme button.on').dataset.v === 'dark' && localStorage['learn:theme'] === '"dark"'`, { timeout: 2000 });
    await page.nav(`${BASE}/#/demo/system/status`, 1200);
    await page.waitFor(`document.querySelector('#sysDelivery')`, { timeout: 5000 });
    await page.shot('system-status-dark');
    await page.size(1100, 800);
    await sleep(300);
    assert(await page.eval(`document.documentElement.scrollWidth <= innerWidth + 1`), 'horizontal overflow at 1100px');
    await page.shot('system-status-narrow');
    await page.size(1400, 900);
    await page.nav(`${BASE}/#/demo/system/settings`, 900);
    await page.eval(`document.querySelector('#setTheme button[data-v="auto"]').click()`);
    await page.waitFor(`!document.documentElement.dataset.theme && localStorage['learn:theme'] === '"auto"'`, { timeout: 2000 });
    await page.eval(`localStorage['learn:tellTab'] = '"instructions"'`);
    await page.nav(`${BASE}/#/demo/learn`, 900);
  });
  await test('keyboard shortcuts: one list (web/js/keys.js) that the global keys are bound from; "?" shows it anywhere and System → Shortcuts has the same; every keydown handler in the code is on it; the listed keys do what they say', async () => {
    const { SHORTCUTS, globalShortcuts } = await import('../web/js/keys.js');
    // every key a handler compares (e.key === '…', ev.key === '…') is named by an entry, and every entry names one that exists
    const web = path.join(CODE, 'web'), inCode = new Set();
    for (const dir of ['js', 'viz']) for (const f of fs.readdirSync(path.join(web, dir)).filter(f => f.endsWith('.js') && f !== 'keys.js'))
      for (const m of fs.readFileSync(path.join(web, dir, f), 'utf8').matchAll(/\b(?:e|ev|event)\.key === '([^']*)'/g)) inCode.add(`${dir}/${f} ${JSON.stringify(m[1])}`);
    const listed = new Set(SHORTCUTS.flatMap(g => g.items).flatMap(x => x.at || []).map(([f, k]) => `${f} ${JSON.stringify(k)}`));
    const undocumented = [...inCode].filter(x => !listed.has(x)), gone = [...listed].filter(x => !inCode.has(x));
    assert(!undocumented.length, 'a keydown handler compares a key that web/js/keys.js does not list (add a line there, in the words the learner would look for; `at` names the file and the key): ' + undocumented.join(', '));
    assert(!gone.length, 'web/js/keys.js lists a key whose handler is gone (remove the line or fix its `at`): ' + gone.join(', '));
    await page.nav(`${BASE}/#/demo/learn`, 900);
    // the global ones: an action for each id, and no action without an entry
    const ids = globalShortcuts().map(s => s.id).sort().join();
    assert(await page.eval(`import('/js/app.js').then(m => Object.keys(m.ACTIONS).sort().join())`) === ids, 'app.js ACTIONS and the global entries of keys.js differ: ' + ids);
    // "?" anywhere: the whole list; again or Esc closes it
    const press = (key, o = {}) => page.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true, ...${JSON.stringify(o)} }))`);
    await page.eval(`document.activeElement?.blur()`);
    await press('?');
    const ov = await page.waitFor(`(() => { const o = document.querySelector('.keys-overlay'); return o && { rows: o.querySelectorAll('.keys-row').length, groups: [...o.querySelectorAll('.keys-h b')].map(b => b.textContent), text: o.innerText, fits: o.querySelector('.keys-box').getBoundingClientRect().bottom <= innerHeight }; })()`, { timeout: 3000 });
    assert(ov.rows === SHORTCUTS.reduce((a, g) => a + g.items.length, 0) && ov.groups.join() === SHORTCUTS.map(g => g.group).join() && /Ctrl\+K|⌘K/.test(ov.text) && !/Mod/.test(ov.text) && ov.fits, 'the overlay: ' + JSON.stringify(ov));
    await page.shot('shortcuts');
    await page.dark(false); await sleep(200); await page.shot('shortcuts-light'); await page.dark(true);
    await page.size(1100, 800); await sleep(200);
    assert(await page.eval(`(() => { const b = document.querySelector('.keys-box'), l = b.querySelector('.keys-list'); return b.getBoundingClientRect().right <= innerWidth && l.scrollWidth <= l.clientWidth + 1; })()`), 'the list in a narrow window');
    await page.shot('shortcuts-narrow');
    await page.size(1400, 900);
    await press('Escape');
    await page.waitFor(`!document.querySelector('.keys-overlay')`, { timeout: 2000 });
    await press('?'); await page.waitFor(`!!document.querySelector('.keys-overlay')`, { timeout: 2000 });
    // each view key leads where its line says; a key picked from the list closes the list
    for (const s of globalShortcuts().filter(s => s.id.startsWith('view:'))) {
      await press(s.on[0].key);
      await page.waitFor(`location.hash.startsWith('#/demo/${s.id.slice(5)}') && !document.querySelector('.keys-overlay')`, { timeout: 3000 });
    }
    // the panels, the answer box, the search: as listed
    const cls = c => page.eval(`document.body.classList.contains('${c}')`);
    const left0 = await cls('left-closed'), dock0 = await cls('dock-open');
    await press('['); assert(await cls('left-closed') === !left0, '[ toggles the skills sidebar');
    await press('['); await press(']'); assert(await cls('dock-open') === !dock0, '] toggles the reference panel');
    await press('g'); assert(await cls('dock-open') === dock0, 'g does too');
    await press('q');
    await page.waitFor(`location.hash.startsWith('#/demo/learn') && document.activeElement?.tagName === 'TEXTAREA' && !!document.querySelector('#composer .mode-ask.on')`, { timeout: 3000 });
    // while typing, the plain keys are text; ⌘/Ctrl+K still searches
    await page.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }))`);
    await page.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }))`);
    assert(await page.eval(`location.hash.startsWith('#/demo/learn') && !document.querySelector('.keys-overlay')`), 'a key typed in the box is not a shortcut');
    await page.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))`);
    await page.waitFor(`!!document.querySelector('.search-overlay')`, { timeout: 2000 });
    await page.key('Escape');
    await page.eval(`document.activeElement?.blur()`);
    await press('a');
    await page.waitFor(`!!document.querySelector('#composer .mode-answer.on')`, { timeout: 3000 });
    await page.eval(`document.activeElement?.blur()`);
    // findable without knowing the key: the gear, Shortcuts
    await page.nav(`${BASE}/#/demo/system/keys`, 900);
    const tab = await page.waitFor(`(() => { const t = document.querySelector('#tellTab-keys'); return t?.classList.contains('on') && { rows: document.querySelectorAll('.view.system .keys-row').length, tip: document.querySelector('#systemBtn').title }; })()`, { timeout: 3000 });
    assert(tab.rows === ov.rows && /keyboard shortcuts \(\?\)/.test(tab.tip), 'System → Shortcuts shows the same list: ' + JSON.stringify(tab));
    await page.shot('system-shortcuts');
    await page.eval(`localStorage['learn:tellTab'] = '"instructions"'`);
    await page.nav(`${BASE}/#/demo/learn`, 900);
  });
  await test('System → What’s new shows the app\'s CHANGELOG.md, newest week first; its tab has a dot until it is opened after the file changed', async () => {
    if (!String(await page.eval('location.href').catch(() => '')).startsWith(BASE)) await page.nav(`${BASE}/#/demo/learn`, 300);   // (run alone: no page of the app yet)
    const dot = () => page.eval(`!!document.querySelector('#tellTab-news .tab-dot')`);
    await page.eval(`localStorage.removeItem('learn:newsSeen')`);
    await page.nav(`${BASE}/#/demo/system/keys`, 900);
    await page.waitFor(`!!document.querySelector('#tellTab-news .tab-dot')`, { timeout: 4000 });
    await page.click('#tellTab-news');
    const r = await page.waitFor(`(() => { const b = document.querySelector('#sysNews .wiki-md'); return b && { weeks: [...b.querySelectorAll('h2')].map(x => x.textContent), first: b.firstElementChild?.tagName, items: b.querySelectorAll('li').length, h1: !!b.querySelector('h1'), on: document.querySelector('#tellTab-news').classList.contains('on') }; })()`, { timeout: 4000 });
    const weeks = [...fs.readFileSync(path.join(CODE, 'CHANGELOG.md'), 'utf8').matchAll(/^## (.+)$/gm)].map(m => m[1]);
    assert(weeks.length && JSON.stringify(r.weeks) === JSON.stringify(weeks) && r.items >= weeks.length && !r.h1 && r.on && r.first === 'H2', 'the changelog as a page, opening on the newest week (its intro repeated the panel\'s header): ' + JSON.stringify({ r, weeks }));
    assert(!await dot(), 'opened: the dot goes');
    await page.shot('system-whats-new');
    // seen stays seen; a changed file (another hash than the one kept) brings the dot back
    await page.nav(`${BASE}/#/demo/system/keys`, 900);
    await page.waitFor(`!!document.querySelector('#tellTab-news')`, { timeout: 3000 });
    await sleep(500);
    assert(!await dot(), 'no dot once seen');
    await page.eval(`localStorage['learn:newsSeen'] = '"0"'`);
    await page.nav(`${BASE}/#/demo/system/keys`, 900);
    await page.waitFor(`!!document.querySelector('#tellTab-news .tab-dot')`, { timeout: 4000 });
    await page.click('#tellTab-news');
    await page.waitFor(`!document.querySelector('#tellTab-news .tab-dot') && !!document.querySelector('#sysNews .wiki-md')`, { timeout: 4000 });
    await page.eval(`localStorage['learn:tellTab'] = '"instructions"'`);
    await page.nav(`${BASE}/#/demo/learn`, 900);
  });
  await test('formulas: keyed parts are coloured without hovering; tables are centred', async () => {
    // (a formula of its own: the thread draws the latest 60 entries, and the fixture's formulas
    // scroll out of that as earlier tests add messages)
    execFileSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force'], { env: ENV, stdio: 'pipe', input: 'A keyed formula: $\\k{sq}{x^2} + \\k{one}{1}$, where {{the square|sq}} grows faster.', encoding: 'utf8' });
    await page.nav(`${BASE}/#/demo/learn`, 1000);
    const r = await page.eval(`(() => {
      const k = document.querySelector('.msg-body .katex [data-k]'), fg = getComputedStyle(document.querySelector('.msg-body')).color;
      const t = [...document.querySelectorAll('.msg-body table')].find(t => t.offsetWidth < t.parentElement.offsetWidth - 40);
      return { keyed: !!k, colored: k && getComputedStyle(k).color !== fg,
        centred: !t || Math.abs((t.getBoundingClientRect().left - t.parentElement.getBoundingClientRect().left) - (t.parentElement.getBoundingClientRect().right - t.getBoundingClientRect().right)) < 4 }; })()`);
    assert(r.keyed && r.colored && r.centred, JSON.stringify(r));
  });
  await test('post refuses a viz block that would show an error box (unknown type, syntax error, d3 redeclared); check lists old ones', async () => {
    const before = journal().length;
    const tryPost = text => spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo'], { env: ENV, input: text, encoding: 'utf8' });
    const a = tryPost('Look:\n\n```viz js\nconst d3 = ctx.d3;\nd3.select(el).append("svg");\n```');
    assert(a.status === 1 && /viz js \(line 4 of the message\): SyntaxError: Identifier 'd3' has already been declared \(el, ctx and d3 are already in scope/.test(a.stderr), 'redeclared d3: ' + a.stderr);
    const b = tryPost('```viz bars\n{ items: [{ label: "a", value: 1 }\n```\n\n```viz sankey\n{}\n```\n\n```viz js\nconst s = "open;\n```');
    assert(/viz bars \(line 3/.test(b.stderr) && /unknown viz type "sankey"/.test(b.stderr) && /viz js \(line 10.*Invalid or unexpected token/.test(b.stderr), 'bars/unknown/js: ' + b.stderr);
    assert(journal().length === before, 'a broken viz was posted');
    assert(tryPost('Fine:\n\n```viz js\nel.append(ctx.slider("x", 0, 1, 0.5, 0.1, () => {}));\n```\n\n`viz js` in code is not a block.').status === 0, 'a good viz refused');
    const forced = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force', '--meta'], { env: ENV, input: '```viz js\nlet el = 1;\n```', encoding: 'utf8' });
    assert(forced.status === 0, '--force: ' + forced.stderr);
    assert(/viz js shows an error box \(line 2\): SyntaxError: Identifier 'el'/.test(learn('check', 'demo')), 'check lists it');
  });
  await test('msg: hover preview shows a drawing as a placeholder, never its code or an error; viz js marker ids are scoped per drawing', async () => {
    const draw = color => ['```viz js', 'const svg = d3.select(el).append("svg").attr("width", 120).attr("height", 30);',
      `svg.append("defs").append("marker").attr("id", "ah").attr("viewBox", "0 0 10 10").attr("refX", 10).attr("refY", 5).attr("markerWidth", 6).attr("markerHeight", 6).attr("orient", "auto").append("path").attr("d", "M0,0L10,5L0,10z").attr("fill", "${color}");`,
      `svg.append("line").attr("x1", 5).attr("y1", 15).attr("x2", 110).attr("y2", 15).attr("stroke", "${color}").attr("marker-end", "url(#ah)");`,
      'el.dataset.uid = ctx.uid("ah");', '```'].join('\n');
    // A: the drawing sits where a 1400-character cut used to land, inside its code
    post('demo', 'Long one.\n\n' + 'word '.repeat(270) + '\n\n' + draw('#c33') + '\n\nAfter the drawing.');
    const A = lastTutor('demo').id;
    post('demo', 'Short one.\n\n' + draw('#36c') + '\n\nThe end.');
    const B = lastTutor('demo').id;
    post('demo', `See [the long one](msg:${A}) and [the short one](msg:${B}).`);
    const C = lastTutor('demo').id;
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    await page.waitFor(`document.querySelector('[id="m-${C}"] .ref-msg')`, { timeout: 4000 });
    const card = async i => {
      await page.mouse('mouseMoved', 5, 5); await sleep(400);
      await page.eval(`document.querySelectorAll('[id="m-${C}"] .ref-msg')[${i}].id = 'zz-pv${i}'`);
      await page.hover(`#zz-pv${i}`, 700);
      return page.waitFor(`(() => { const c = document.querySelector('.hovercard.on'); return c && { ph: c.querySelectorAll('.viz-ph').length, err: c.querySelectorAll('.viz-error, .viz-err-msg').length,
        viz: c.querySelectorAll('.viz').length, code: /viz js|d3\\.select|Invalid or unexpected/.test(c.textContent), end: /…\\s*Click/.test(c.textContent) }; })()`, { timeout: 2000 });
    };
    const a = await card(0), b = await card(1);
    assert(!a.err && !a.viz && !a.code && a.end, 'long preview: ' + JSON.stringify(a));
    assert(b.ph === 1 && !b.err && !b.viz && !b.code, 'short preview: ' + JSON.stringify(b));
    await page.shot('msg-preview-drawing');
    await page.mouse('mouseMoved', 5, 5); await sleep(400);
    const ids = await page.eval(`[${JSON.stringify(A)}, ${JSON.stringify(B)}].map(id => { const v = document.querySelector('[id="m-' + id + '"] .viz-js'); const mk = v.querySelector('marker');
      return { marker: mk.id, ref: v.querySelector('line').getAttribute('marker-end'), uid: v.dataset.uid }; })`);
    assert(ids[0].marker !== ids[1].marker && ids.every(x => x.ref === `url(#${x.marker})` && x.uid === x.marker && /^ah-/.test(x.marker)), 'marker ids: ' + JSON.stringify(ids));
  });
  await test('aside callout: off the main line, drawn smaller and dimmed, with its own label when given', async () => {
    post('cells', ['The membrane keeps the inside in.', '', ':::aside', 'Robert Hooke named cells after the small rooms of monks.', ':::', '', ':::aside A number', 'About 37 trillion of them.', ':::', '', 'Back on the main line.'].join('\n'));
    const id = lastTutor('cells').id;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${id}"] .msg-body'), a = m && [...m.querySelectorAll('.callout-aside')]; if (!a || a.length < 2) return null;
      const px = n => parseFloat(getComputedStyle(n).fontSize);
      return { labels: a.map(x => x.querySelector('.callout-label').textContent), smaller: px(a[0].querySelector('.callout-body')) < px(m.querySelector(':scope > p')),
        dimmed: getComputedStyle(a[0].querySelector('.callout-body')).color !== getComputedStyle(m.querySelector(':scope > p')).color, raw: /:::/.test(m.textContent) }; })()`, { timeout: 5000 });
    assert(r.labels.join('|') === 'Aside|A number' && r.smaller && r.dimmed && !r.raw, JSON.stringify(r));
    await page.eval(`document.querySelector('[id="m-${id}"]').scrollIntoView({ block: 'center' })`);
    await page.shot('aside');
  });
  await test('refresh callout: a reminder of what was learned, labelled so and drawn quieter than the new text, with its title when given', async () => {
    post('cells', ['New today: how the pump sets the resting voltage.', '', ':::refresh The membrane', 'The bilayer keeps ions out unless a channel lets them through ([taught here](msg:demo/2026-01-05.5)).', ':::', '', ':::refresh', 'Potassium is high inside.', ':::', '', 'Now the new part: the pump trades three for two.'].join('\n'));
    const id = lastTutor('cells').id;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${id}"] .msg-body'), a = m && [...m.querySelectorAll('.callout-refresh')]; if (!a || a.length < 2) return null;
      const l = a[0].querySelector('.callout-label');
      return { label: l.querySelector('.refresh-label')?.textContent, title: l.querySelector('.refresh-title')?.textContent, note: l.querySelector('.refresh-note')?.textContent, untitled: !a[1].querySelector('.refresh-title'),
        quieter: getComputedStyle(a[0].querySelector('.callout-body')).color !== getComputedStyle(m.querySelector(':scope > p')).color, link: !!a[0].querySelector('a[href*="2026-01-05.5"]'), raw: /:::/.test(m.textContent) }; })()`, { timeout: 5000 });
    assert(r.label === 'Reminder' && r.title === 'The membrane' && r.note === 'learned earlier' && r.untitled && r.quieter && r.link && !r.raw, JSON.stringify(r));
    await page.eval(`document.querySelector('[id="m-${id}"]').scrollIntoView({ block: 'center' })`);
    await page.shot('refresh');
    await page.dark(false); await sleep(250);
    await page.shot('refresh-light');
    await page.dark(true);
  });
  await test('nitty-gritty: folded, its fold names what is inside and that nothing is to be remembered; not counted in a reply\'s length, folded first when shortened', async () => {
    const steps = Array.from({ length: 60 }, (_, i) => `step${i}`).join(' ');
    post('cells', ['What to keep: the signal crosses the membrane by a relay.', '', ':::nitty The relay, step by step', `${steps}.`, '', ':::note', 'A nested note inside.', ':::', '', 'Nobody knows yet how the last step is switched off.', ':::', '', 'Back on the main line.'].join('\n'));
    const id = lastTutor('cells').id;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${id}"] .msg-body'), d = m?.querySelector('details.callout-nitty'); if (!d) return null;
      const s = d.querySelector('summary');
      return { open: d.open, label: s.querySelector('.nitty-label')?.textContent, title: s.querySelector('.nitty-title')?.textContent, note: s.querySelector('.nitty-note')?.textContent,
        hidden: !d.querySelector('.callout-body').checkVisibility(), nested: !!d.querySelector('.callout-note'), raw: /:::/.test(m.textContent), after: /Back on the main line/.test(m.textContent) }; })()`, { timeout: 5000 });
    assert(!r.open && r.hidden && r.label === 'Nitty-gritty' && r.title === 'The relay, step by step' && /nothing here to remember/.test(r.note) && r.nested && !r.raw && r.after, JSON.stringify(r));
    await page.eval(`(() => { const d = document.querySelector('[id="m-${id}"] details.callout-nitty'); d.open = true; d.scrollIntoView({ block: 'center' }); })()`);
    await page.shot('nitty-open');
    // opened, it stays open when the message is drawn again: a correction arriving, a reload (#160)
    const src = lastTutor('cells').text;
    const cor = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--corrects', id, '--note', 'a word'], { env: ENV, input: src.replace('Back on the main line.', 'Back on the main line, corrected.'), encoding: 'utf8' });
    assert(cor.status === 0, cor.stderr);
    const kept = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${id}"]'); return m && /corrected\./.test(m.querySelector('.msg-body').textContent) && { open: m.querySelector('details.callout-nitty').open }; })()`, { timeout: 5000 });
    assert(kept.open, 'the opened fold closed when its message was corrected');
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    assert(await page.waitFor(`document.querySelector('[id="m-${id}"] details.callout-nitty')?.open === true`, { timeout: 4000 }), 'closed by a reload');
    await page.click(`[id="m-${id}"] details.callout-nitty > summary`);
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const shut = await page.waitFor(`(() => { const d = document.querySelector('[id="m-${id}"] details.callout-nitty'); return d && { open: d.open }; })()`, { timeout: 4000 });
    assert(!shut.open, 'closed by hand, it opened again');
    await page.shot('nitty-folded');
    const sig = learn('signals', 'cells', '--days', '1');
    assert(/folded parts not counted: \d+ words in 1 repl/.test(sig), 'signals: ' + sig);
    const { words, foldedWords } = (await import(path.join(CODE, 'app/signals.js'))).default;
    const text = src;   // (as posted: the last entry is the correction now)
    assert(words(text) < 30 && foldedWords(text) > 60, `open ${words(text)}, folded ${foldedWords(text)}`);
    const { shorten } = (await import(path.join(CODE, 'app/reading.js'))).default;
    const short = shorten(text, 200);
    assert(/\[folded :::nitty "The relay, step by step", [\d.]+ (chars|KB) left out\]/.test(short) && /What to keep/.test(short) && /Back on the main line/.test(short) && !/step30/.test(short), short);
  });
  await test('private: personal health content looks exactly like the text around it; withoutPrivate drops it for a shared view; bin/learn private marks a learner message (append-only, --off)', async () => {
    post('cells', ['Insulin moves glucose into the cells.', '', ':::private', 'For you, with the PRIVATE-WORDS you mentioned, this matters more.', ':::', '', 'Next: the liver.'].join('\n'));
    const e = lastTutor('cells');
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${e.id}"] .msg-body'), pv = m?.querySelector('.private-part'); if (!pv) return null;
      const ps = [...m.querySelectorAll('p')], cs = x => getComputedStyle(x);
      return { display: cs(pv).display, same: ps.length === 3 && new Set(ps.map(p => cs(p).color + cs(p).fontSize + cs(p).marginLeft)).size === 1, shown: /PRIVATE-WORDS/.test(m.innerText), raw: /:::/.test(m.textContent) }; })()`, { timeout: 5000 });
    assert(r.display === 'contents' && r.same && r.shown && !r.raw, JSON.stringify(r));
    const { withoutPrivate } = await import(path.join(CODE, 'web/js/markup.js'));
    const out = withoutPrivate(e.text);
    assert(!/PRIVATE-WORDS/.test(out) && /Insulin moves/.test(out) && /Next: the liver/.test(out) && !/:::/.test(out), out);
    assert(withoutPrivate('```\n:::private\nkept\n```') === '```\n:::private\nkept\n```', 'code was changed');
    const J = () => fs.readdirSync(path.join(HOME, 'topics/demo/journal')).sort().flatMap(f => fs.readFileSync(path.join(HOME, 'topics/demo/journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    const mine = J().find(x => x.role === 'user' && x.text);
    const o1 = learn('private', 'demo', mine.id);
    assert(/marked private/.test(o1) && /already marked/.test(learn('private', 'demo', mine.id)), o1);
    const { privateIds } = await import(path.join(CODE, 'web/js/journal.js'));
    assert(privateIds(J()).has(mine.id), 'not marked');
    learn('private', 'demo', mine.id, '--off');
    assert(!privateIds(J()).has(mine.id), 'not taken back');
  });
  await test('sidebar skills: the name gets the row (thin indent, no fold slot on sub-skills); a chapter\'s progress is a thin bar under its title', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    const r = await page.waitFor(`(() => { const p = document.querySelector('#left .trow.parent'), c = document.querySelector('#left .trow.child'); if (!p || !c) return null;
      const x = (row, sel) => row.querySelector(sel).getBoundingClientRect(), bar = p.querySelector('.meter.under')?.getBoundingClientRect();
      return { indent: x(c, '.name').left - x(p, '.name').left, nameShare: x(c, '.name').width / c.getBoundingClientRect().width, tw: !!c.querySelector('.tw'),
        barBelow: bar && bar.top >= x(p, '.name').bottom - 4, barH: bar?.height, barW: bar && bar.width / p.getBoundingClientRect().width, inline: !!p.querySelector('.right .meter') }; })()`);
    assert(r.indent > 0 && r.indent <= 24 && r.nameShare > 0.7 && !r.tw, 'sub-skill rows: ' + JSON.stringify(r));
    assert(r.barBelow && r.barH <= 4 && r.barW > 0.8 && !r.inline, 'chapter bar: ' + JSON.stringify(r));
  });
  await test('grading names its message: --grade-of grades an answer sent from the Ask box or in the other thread and closes the right question; a graded answer is not silently graded again', async () => {
    // the learner's messages, written straight into the journal (no tutor listens on this topic)
    const say = entry => JSON.parse(execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); console.log(JSON.stringify(S.appendJournal('cells', [JSON.parse(process.argv[1])])[0]))`, JSON.stringify({ role: 'user', ...entry })], { env: ENV, encoding: 'utf8' }));
    const run = (input, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', ...a], { env: ENV, input, encoding: 'utf8' });
    const jl = () => fs.readdirSync(path.join(HOME, 'topics/cells/journal')).sort().flatMap(f => fs.readFileSync(path.join(HOME, 'topics/cells/journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    const q = text => { const r = run(`${text}\n\n:::question\n${text} question?\n:::`); assert(r.status === 0, r.stderr); return jl().filter(e => e.role === 'tutor' && e.question).at(-1); };
    // one thread: answered properly, graded; then the next question is answered from the Ask box
    const q0 = q('Grade test zero');
    const a0 = say({ kind: 'answer', text: 'a proper answer', replyTo: q0.id });
    assert(run('', '--grade', 'wrong').status === 0 && jl().at(-1).target === a0.id, 'plain --grade grades the latest answer');
    assert(run('', '--grade', 'partial').status === 0 && jl().at(-1).target === a0.id, 'nothing from the learner since: the tutor can correct its verdict');
    const q1 = q('Grade test one');
    const ask = say({ kind: 'ask', text: 'my answer, typed in the Ask box' });
    assert(learn('pending', 'cells').startsWith(q1.id), 'an ask leaves the question open');
    const again = run('Right.', '--grade', 'correct');
    assert(again.status === 1 && /already has a grade \(partial\)/.test(again.stderr) && again.stderr.includes(`${ask.id} [ask]`) && /--grade-of/.test(again.stderr), 'a graded answer was graded again: ' + again.stderr + again.stdout);
    assert(/not a message from the learner/.test(run('', '--grade', 'correct', '--grade-of', q1.id).stderr) && /no message/.test(run('', '--grade', 'correct', '--grade-of', '2020-01-01.1').stderr), '--grade-of takes only the learner\'s messages');
    const ok = run('Right.', '--grade', 'correct', '--grade-of', ask.id);
    const g1 = jl().find(e => e.kind === 'grade' && e.target === ask.id);
    assert(ok.status === 0 && g1?.questionId === q1.id && ok.stdout.includes(`correct → ${ask.id}`), ok.stderr + ok.stdout);
    assert(/no pending question/.test(learn('pending', 'cells')), 'the grade of an ask closes the question it answered: ' + learn('pending', 'cells'));
    // two threads: an answer sent in thread a that was for thread b's question
    learn('track', 'cells', 'open', 'Thread one', 'Thread two');
    try {
      // (--now: both on screen at once, as the learner saw them before replies were held)
      const mk = (t, text) => { const r = run(`${text}\n\n:::question\n${text}?\n:::`, '--track', t, '--now'); assert(r.status === 0, r.stderr); return jl().filter(e => e.question).at(-1); };
      const qa = mk('a', 'Question of thread a'), qb = mk('b', 'Question of thread b');
      const stray = say({ kind: 'answer', text: 'this answers b', track: 'a', replyTo: qa.id });
      assert(/no answer to grade in thread b.*--grade-of/s.test(run('', '--grade', 'wrong', '--track', 'b').stderr), 'hint for an answer in the other thread');
      const r = run('', '--grade', 'wrong', '--grade-of', stray.id, '--track', 'b');
      assert(r.status === 0 && jl().at(-1).questionId === qb.id && jl().at(-1).track === 'b', r.stderr + JSON.stringify(jl().at(-1)));
      const pend = learn('pending', 'cells');
      assert(pend.includes(qa.id) && !pend.includes(qb.id) && /thread b[^\n]*──\n\(no pending question\)/.test(pend), 'b\'s question closed, a\'s open again: ' + pend);
    } finally { learn('track', 'cells', 'close'); }
    // the learner's own messages: terms typed in lower case still open their cards
    const low = say({ kind: 'ask', text: 'so dna polymerase works inside the nucleus' });
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const terms = await page.waitFor(`(() => { const t = [...document.querySelectorAll('[id="m-${low.id}"] .term')].map(x => x.dataset.term); return t.length ? t : null; })()`, { timeout: 6000 });
    assert(terms.includes('DNA polymerase') && terms.includes('nucleus'), 'lower-case term in the learner\'s message: ' + terms);
    assert(run('Noted.').status === 0, 'reply, so no unanswered message is left behind in this topic');
  });
  await test('a grade can be changed: bin/learn grade appends one that replaces it; the badge, resume and the stats show the new verdict, counted once; a correct grade whose note says wrong is refused', async () => {
    const say = entry => JSON.parse(execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); console.log(JSON.stringify(S.appendJournal('cells', [JSON.parse(process.argv[1])])[0]))`, JSON.stringify({ role: 'user', ...entry })], { env: ENV, encoding: 'utf8' }));
    const run = (input, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', ...a], { env: ENV, input, encoding: 'utf8' });
    const grade = (...a) => spawnSync(process.execPath, [BIN, 'grade', '--topic', 'cells', ...a], { env: ENV, encoding: 'utf8' });
    const jl = () => fs.readdirSync(path.join(HOME, 'topics/cells/journal')).sort().flatMap(f => fs.readFileSync(path.join(HOME, 'topics/cells/journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    const skill = JSON.parse(fs.readFileSync(path.join(HOME, 'topics/cells/topic.json'), 'utf8')).skills.flatMap(function leaves(s) { return s.children?.length ? s.children.flatMap(leaves) : [s]; })[0].id;
    assert(run('Where is it made?\n\n:::question\nWhere is the regrade protein made?\n:::', '--skill', skill).status === 0, 'question');
    const q = jl().filter(e => e.question).at(-1);
    const a = say({ kind: 'answer', text: 'in the nucleus, I mean the ribosome', replyTo: q.id });
    // "correct" with a note that says part of it was wrong: refused (12-01: two such badges)
    const bad = run('Right.', '--grade', 'correct', '--grade-skill', skill, '--note', 'Wrong detail: the nucleus');
    assert(bad.status === 1 && /not posted: the grade is correct but its note says "Wrong"/.test(bad.stderr) && jl().at(-1).id === a.id, 'correct + wrong note: ' + bad.stderr);
    assert(run('Right.', '--grade', 'correct', '--grade-skill', skill, '--note', 'nothing wrong: the nucleus was a slip').status === 0, 'a note that says nothing is wrong passes');
    const g0 = jl().find(e => e.kind === 'grade' && e.target === a.id);
    assert(g0 && !g0.regrades, 'first grade: ' + JSON.stringify(g0));
    // the refusals
    for (const [args, re] of [[[a.id, 'partial'], /--note is required/], [[a.id, 'meh', '--note', 'x'], /verdict is one of correct\|partial\|wrong\|skipped/], [[a.id, 'correct', '--note', 'x'], /graded correct already/],
      [[q.id, 'partial', '--note', 'x'], /has no grade yet: grade it with post --grade partial --grade-of/], [[g0.id, 'partial', '--note', 'x'], /is a grade entry; name the answer/], [[a.id, 'correct', '--skill', skill, '--note', 'it was incorrect'], /graded correct already|its note says "incorrect"/], [[a.id, 'partial', '--bogus', '--note', 'x'], /unknown option --bogus/]]) {
      const r = grade(...args);
      assert(r.status === 1 && re.test(r.stderr), `grade ${args.join(' ')}: ${r.status} ${r.stderr}`);
    }
    const r = grade(a.id, 'partial', '--note', 'the learner said the nucleus was meant, not a slip');
    const g1 = jl().at(-1);
    assert(r.status === 0 && /grade of \S+ changed: correct → partial/.test(r.stdout) && g1.kind === 'grade' && g1.target === a.id && g1.regrades === g0.id && g1.verdict === 'partial' && g1.skill === skill && g1.questionId === q.id, r.stdout + r.stderr + JSON.stringify(g1));
    // one grade per message, as it stands
    const { finalGrades } = await import(path.join(CODE, 'web/js/journal.js'));
    const fin = finalGrades(jl()), mine = fin.filter(g => g.target === a.id);
    assert(mine.length === 1 && mine[0].verdict === 'partial' && mine[0].id === g0.id && mine[0].ts === g0.ts && mine[0].regraded?.from === 'correct', JSON.stringify(mine));
    const res = learn('resume', 'cells');
    assert(res.includes(`[grade changed] partial on ${a.id}`), 'resume: ' + res.slice(-1500));
    assert(/no pending question/.test(learn('pending', 'cells')), 'the question stays closed');
    // the UI: the badge on the answer, the stats' count, the skill panel's history
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const badge = await page.waitFor(`(() => { const b = document.querySelector('[id="m-${a.id}"] .badge[class*="verdict-"]'); return b && JSON.stringify({ cls: b.className, title: b.title }); })()`, { timeout: 6000 });
    assert(/verdict-partial/.test(badge) && /Changed from ✓ Correct: the learner said/.test(badge), 'badge: ' + badge);
    await page.nav(`${BASE}/#/cells/stats`, 1200);
    const want = fin.filter(g => !g.meta), tileText = await page.waitFor(`[...document.querySelectorAll('.tile')].find(t => /Graded checks/i.test(t.textContent))?.querySelector('.tile-value span')?.textContent`, { timeout: 5000 });
    assert(tileText === `${want.filter(g => g.verdict === 'correct').length}/${want.length}`, `stats tile ${tileText}, want ${want.length} grades`);
    assert(run('Noted.').status === 0, 'reply, so no unanswered message is left behind in this topic');
  });
  await test('terms in the learner\'s messages: capitals don\'t count where that is safe (names, plain acronyms), and do where a word would match', async () => {
    const { termMatcher } = await import(path.join(CODE, 'web/js/terms.js'));
    const G = ['DNA', 'Golgi apparatus', 'TIM', 'ZeRO', 'A site', 'W_K'].map(term => ({ term, aliases: term === 'Golgi apparatus' ? ['Golgi'] : [] }));
    const found = (text, o) => termMatcher(G, o).find(text).map(h => h.text).join();
    assert(found('the golgi and dna, DNAs too') === 'DNAs', 'strict (the tutor\'s text): ' + found('the golgi and dna, DNAs too'));
    assert(found('the golgi and dna, DNAs too', { loose: true }) === 'golgi,dna,DNAs', 'loose: ' + found('the golgi and dna, DNAs too', { loose: true }));
    assert(found('three times zero on a site with w_k', { loose: true }) === '', 'words that only look like terms: ' + found('three times zero on a site with w_k', { loose: true }));
  });
  await test('a term\'s name in the learner\'s language (native:): its own field, shown apart from the definition with the language from config, found when typed, never linked in the tutor\'s text', async () => {
    setConfig({ nativeLanguage: 'Esperanto' });
    const gp = path.join(HOME, 'topics/demo/glossary.md'), before = fs.readFileSync(gp, 'utf8');
    try {
      learn('term', 'add', '--topic', 'demo', 'heart chamber', '--short', 'A hollow part of the heart that fills and empties.', '--native', 'kormuro (ventriklo)', '--skill', '1.1');
      assert(/^## heart chamber\nnative: kormuro \(ventriklo\)\nskill: 1\.1\nA hollow/m.test(fs.readFileSync(gp, 'utf8')), 'written as a native: line');
      const t = await api('/api/topic/demo'), g = t.glossary.find(x => x.term === 'heart chamber');
      assert(t.nativeLanguage === 'Esperanto' && g.native === 'kormuro (ventriklo)' && /^A hollow part/.test(g.short), JSON.stringify([t.nativeLanguage, g]));
      assert(/^## heart chamber\nnative: kormuro/.test(learn('term', 'show', '--topic', 'demo', 'Ventriklo')), 'term show by the native name');
      assert(/Names in the learner's language \(Esperanto\): 1 of \d+ terms/.test(learn('resume', 'demo')), 'resume tells the tutor about the field');
      // a definition that still ends with the name is pointed out
      fs.appendFileSync(gp, '\n## zz tail\nskill: 1.1\nSomething. Esperanto: io.\n');
      const chk = learn('check', 'demo');
      assert(/glossary "zz tail": the definition ends with the name in Esperanto/.test(chk) && !/heart chamber/.test(chk), chk);
      fs.writeFileSync(gp, fs.readFileSync(gp, 'utf8').replace(/\n## zz tail[\s\S]*$/, ''));
      const { termMatcher, rankTerms, findTerm } = await import(path.join(CODE, 'web/js/terms.js'));
      const found = (text, o) => termMatcher(t.glossary, o).find(text).map(h => h.text + '>' + h.entry.term).join();
      assert(found('the Kormuro fills, the ventriklo too', { loose: true }) === 'Kormuro>heart chamber,ventriklo>heart chamber', 'the learner\'s text: ' + found('the Kormuro fills, the ventriklo too', { loose: true }));
      assert(found('the kormuro fills') === '', 'the tutor\'s text: ' + found('the kormuro fills'));
      assert(rankTerms(t.glossary, 'kormu')[0]?.t.term === 'heart chamber' && findTerm(t.glossary, 'token').term === 'token', 'filter and lookup');
      // the UI: the term page's head, the hover card (asked for by the native name), the suggestions while typing
      await page.nav(`${BASE}/#/demo/wiki/term/heart%20chamber`, 1200);
      const head = await page.waitFor(`document.querySelector('.term-native .native-name')?.innerText`, { timeout: 4000 });
      assert(/Esperanto/i.test(head) && /kormuro \(ventriklo\)/.test(head), 'term page head: ' + head);
      assert(await page.eval(`!document.querySelector('.def').textContent.includes('kormuro')`), 'the definition stays clean');
      await page.eval(`document.querySelector('.title-block').insertAdjacentHTML('beforeend', '<button class="ref ref-term" data-ref="term" data-id="kormuro" id="zz-nat">card</button>')`);
      await page.hover('#zz-nat', 700);
      const card = await page.waitFor(`(() => { const c = document.querySelector('.hovercard.on'); const n = c?.querySelector('.hc-head .native-name'); return n && JSON.stringify({ native: n.textContent, title: n.title, body: c.querySelector('.hc-body').textContent }); })()`, { timeout: 3000 });
      assert(/"native":"kormuro \(ventriklo\)"/.test(card) && /Its name in Esperanto/.test(card) && !/kormuro/.test(JSON.parse(card).body), card);
      await page.shot('term-native');
      await page.mouse('mouseMoved', 5, 5); await sleep(500);
    } finally { fs.writeFileSync(gp, before); setConfig(); }
  });
  await test('post refuses links to grade entries and unknown skills; --expect stores the rubric', async () => {
    const grade = journal().find(e => e.kind === 'grade');
    const bad = (() => { try { execFileSync(process.execPath, [BIN, 'post', '--topic', 'demo'], { env: ENV, stdio: 'pipe', input: `see [this](msg:${grade.id})`, encoding: 'utf8' }); return ''; } catch (e) { return String(e.stderr); } })();
    assert(/grade entry/.test(bad) && /not posted/.test(bad), bad);
    assert(!journal().some(e => e.text === `see [this](msg:${grade.id})`), 'was posted anyway');
    execFileSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--skill', '4.2', '--expect', 'heads split d_model'], { env: ENV, stdio: 'pipe', input: 'Rubric test.\n\n:::question\nWhy several heads?\n:::', encoding: 'utf8' });
    const q = journal().at(-1);
    assert(q.question && q.expect === 'heads split d_model', JSON.stringify(q));
    assert(/Good answer needs: heads split d_model/.test(learn('pending', 'demo')), 'pending shows rubric');
  });
  await test('skill panel shows needs, unlocks and the tutor’s notes', async () => {
    await page.nav(`${BASE}/#/demo/tree/4.3`, 1200);
    await page.waitFor(`document.querySelector('#dock .deps')`, { timeout: 3000 });
    const t = await page.eval(`document.querySelector('#dock').innerText`);
    assert(/needs/i.test(t) && /unlocks/i.test(t) && /4\.4/.test(t) && /Why the mask/.test(t), t.slice(0, 400));
  });
  await test('skill tree: a deep tree packs into branch panels that fit; Tiers / Branches toggle', async () => {
    // synthetic 10 branches × 4 skills, chained across branches: 40 tiers deep in the Tiers layout
    const tj = path.join(HOME, 'topics/cells/topic.json'), orig = fs.readFileSync(tj, 'utf8');
    const skills = Array.from({ length: 10 }, (_, b) => ({ id: String(b + 1), name: `Branch ${b + 1}`, children: Array.from({ length: 4 }, (_, i) => ({
      id: `${b + 1}.${i + 1}`, name: `Skill ${b + 1}.${i + 1}`, level: (b + i) % 5,
      needs: i ? [`${b + 1}.${i}`, ...(i === 2 && b ? [`${b}.3`, 'maths'] : [])] : b ? [`${b}.4`] : ['maths'] })) }));
    fs.writeFileSync(tj, JSON.stringify({ ...JSON.parse(orig), skills, foundations: [{ id: 'maths', name: 'Maths', level: 2 }] }, null, 2));
    try {
      await page.eval(`localStorage.removeItem('learn:treeLayout'); localStorage.removeItem('learn:treeZoomBranches')`);
      await page.nav(`${BASE}/#/cells/tree`, 1200);
      await page.waitFor(`document.querySelectorAll('.tree-node').length === 41`, { timeout: 5000 });
      const st = await page.eval(`(() => { const s = document.querySelector('.tree-stage'), b = document.querySelector('.tree-body');
        return { mode: [...s.classList].find(c => c.startsWith('mode-')), on: document.querySelector('.tree-mode .on')?.dataset.mode,
          panels: document.querySelectorAll('.tree-lane').length, cols: new Set([...document.querySelectorAll('.tree-lane')].map(l => l.style.left)).size,
          zoom: document.querySelector('#treeZoomLvl').textContent, chips: document.querySelectorAll('.tree-x').length,
          hidden: [...document.querySelectorAll('.tree-edge.x')].every(e => getComputedStyle(e).opacity === '0'),
          fits: s.getBoundingClientRect().width <= b.clientWidth + 1 }; })()`);
      assert(st.mode === 'mode-branches' && st.on === 'branches', 'deep tree defaults to branches: ' + JSON.stringify(st));
      assert(st.panels === 11 && st.cols >= 3, 'packed into columns: ' + JSON.stringify(st));
      assert(parseInt(st.zoom) >= 60 && st.fits, 'readable and fits the width: ' + JSON.stringify(st));
      assert(st.chips > 10 && st.hidden, 'cross-branch links are chips, edges hidden: ' + JSON.stringify(st));
      await page.shot('tree-branches-deep');
      await page.eval(`document.querySelector('.tree-node[data-id="5.3"]').dispatchEvent(new MouseEvent('mouseenter'))`);
      await page.waitFor(`[...document.querySelectorAll('.tree-edge.x.up')].filter(e => getComputedStyle(e).opacity === '1').length >= 2`, { timeout: 2000 });
      await page.shot('tree-branches-hover');
      await page.eval(`document.querySelector('.tree-node[data-id="5.3"]').dispatchEvent(new MouseEvent('mouseleave'))`);
      await page.eval(`document.querySelector('.tree-mode [data-mode="tiers"]').click()`);
      await page.waitFor(`document.querySelector('.tree-stage.mode-tiers') && document.querySelectorAll('.tree-lane').length === 41`, { timeout: 3000 });
      assert(await page.eval(`JSON.parse(localStorage['learn:treeLayout'])`) === 'tiers', 'choice remembered');
      await page.eval(`document.querySelector('.tree-mode [data-mode="branches"]').click()`);
      await page.waitFor(`document.querySelector('.tree-stage.mode-branches')`, { timeout: 3000 });
      await page.eval(`localStorage.removeItem('learn:treeLayout')`);
    } finally { fs.writeFileSync(tj, orig); }
  });
  await test('UI code change: reload waits while the learner is active, keeps the draft', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 1000);
    await page.click('#composer .mode-ask');
    await page.eval(`document.querySelector('#askBox').focus()`); await page.type('half-typed');
    const css = path.join(CODE, 'web', 'tree.css');
    fs.appendFileSync(css, '\n');
    await page.waitFor(`!document.querySelector('#reloadBtn').hidden`, { timeout: 4000 });
    fs.writeFileSync(css, fs.readFileSync(css, 'utf8').replace(/\n$/, ''));
    // the restore is a change too: let its signal reach this page before it reloads, or it reaches
    // the new one and leaves a reload pending that fires after 90 s of no input, in a later test
    await sleep(900);
    assert(await page.eval(`document.querySelector('#askBox').value === 'half-typed'`), 'page reloaded under the learner');
    await page.click('#reloadBtn');
    await page.waitFor(`document.querySelector('#askBox')?.value === 'half-typed' && document.querySelector('#reloadBtn').hidden`, { timeout: 4000 });
    await sleep(900);
    assert(await page.eval(`document.querySelector('#reloadBtn').hidden`), 'a reload left pending on the new page (it fires after 90 s idle, in a later test)');
    await page.eval(`document.querySelector('#askBox').value = ''; localStorage['learn:draft:ask:demo'] = '""'`);
  });
  await test('waiting on you: the away button counts the agents\' decisions and what only the learner can fix, and opens their page; Yes with a line answers one (questions.md and the feedback item); Not now takes one out of the count; Done closes a fix; the gear keeps only its update dot', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    assert(await page.eval(`!document.querySelector('#waitMark') && !document.querySelector('#systemBtn .badge-n')`), 'no count while nothing waits');
    const item = Number(learn('feedback', 'Synthetic: the skill tree could be printed').match(/#(\d+)/)[1]);
    execFileSync(process.execPath, [BIN, 'ask-learner', 'The skill tree gets a **Print** button, like the wiki pages; nothing else changes. I recommend yes: it is one small button.', '--item', String(item)], { env: { ...ENV, LEARN_JOB: 'builder' }, encoding: 'utf8' });
    execFileSync(process.execPath, [BIN, 'ask-learner', 'Shorter recaps after a break of a day or more? I recommend yes: the long ones went unread.'], { env: { ...ENV, LEARN_JOB: 'reviewer' }, encoding: 'utf8' });
    execFileSync(process.execPath, [BIN, 'needs-you', 'Pictures cannot be downloaded: the proxy refuses. In a terminal: `export HTTPS_PROXY=…`, then start `bin/learn` again.'], { env: { ...ENV, LEARN_JOB: 'visuals' }, encoding: 'utf8' });
    await page.waitFor(`document.querySelector('#waitMark')?.textContent === '3' && /3 things wait for you/.test(document.querySelector('#awayBtn').title) && !document.querySelector('#systemBtn .badge-n')`, { timeout: 5000 });
    await page.shot('waiting-toolbar');
    // the button opens the page (not the popover) while something waits
    await page.click('#awayBtn');
    await page.waitFor(`location.hash === '#/demo/waiting' && document.querySelectorAll('.wt-ask').length === 2 && document.querySelector('.wt-need') && !document.querySelector('.away-pop')`, { timeout: 4000 });
    const row = re => `[...document.querySelectorAll('.wt-ask')].find(e => ${re}.test(e.innerText))`;
    const printN = await page.eval(`${row('/Print/')}.dataset.n`), recapN = await page.eval(`${row('/Shorter recaps/')}.dataset.n`);
    assert(/from the agent that builds the app/.test(await page.eval(`${row('/Print/')}.innerText`)) && await page.eval(`!!${row('/Print/')}.querySelector('.wt-about')`) && !(await page.eval(`!!${row('/Shorter/')}.querySelector('.wt-about')`)), 'who asked, and what it is about when it is about a request');
    assert(/Pictures cannot be downloaded[\s\S]*from the visuals agent/.test(await page.eval(`document.querySelector('.wt-need').innerText`)), 'the fix and who left it');
    await page.shot('waiting');
    await page.dark(false); await sleep(250); await page.shot('waiting-light'); await page.dark(true);
    // narrow: a small window with the side panels closed, and the centre squeezed by both panels open
    const docked = await page.eval(`document.body.classList.contains('dock-open')`), lefted = await page.eval(`!document.body.classList.contains('left-closed')`);
    if (docked) await page.click('#dockBtn');
    if (lefted) await page.click('#leftToggle');
    await page.size(560, 900); await sleep(300); await page.shot('waiting-narrow');
    const fits = `(() => { const p = document.querySelector('.wt-page').getBoundingClientRect(); return [...document.querySelectorAll('.wt-acts .btn, .wt-line')].every(b => { const r = b.getBoundingClientRect(); return r.right <= p.right + 1 && r.left >= p.left - 1 && r.width > 20; }); })()`;
    assert(await page.eval(fits), 'the buttons fit a narrow window');
    // (opened again at the desktop's width: under 600px the panels are a phone's overlays, one at a time)
    await page.size(1100, 800); await sleep(300);
    if (docked) await page.click('#dockBtn');
    if (lefted) await page.click('#leftToggle');
    await sleep(200); await page.shot('waiting-squeezed');
    assert(await page.eval(fits), 'the buttons fit between both side panels');
    await page.size(1400, 900); await sleep(200);
    // a line typed survives a redraw (an agent adds something meanwhile), and the focus stays in it
    await page.eval(`${row('/Print/')}.querySelector('.wt-line').focus()`);
    await page.type('only for the tree');
    execFileSync(process.execPath, [BIN, 'needs-you', 'A second synthetic thing to fix.'], { env: ENV, encoding: 'utf8' });
    await page.waitFor(`document.querySelectorAll('.wt-need').length === 2 && document.querySelector('#waitMark')?.textContent === '4'`, { timeout: 4000 });
    assert(await page.eval(`document.activeElement?.classList.contains('wt-line') && document.activeElement.value === 'only for the tree'`), 'the line and the focus were kept');
    // an answer longer than a line: the box grows with it and all of it is kept (a learner's answer
    // stopped at the old 600-character cap, 2026-12-03)
    const h0 = await page.eval(`document.activeElement.offsetHeight`);
    await page.eval(`(() => { const t = document.activeElement; t.value += '\\n' + ' and more'.repeat(80); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    assert(await page.eval(`document.activeElement.offsetHeight`) > h0 + 20, 'the answer box grows with a long answer');
    // Yes with the line: closed in questions.md, written on the feedback item, gone from the count
    await page.click(`.wt-ask[data-n="${printN}"] .wt-yes`);
    await page.waitFor(`document.querySelectorAll('.wt-ask').length === 1 && document.querySelector('#waitMark')?.textContent === '3'`, { timeout: 4000 });
    const qs = fs.readFileSync(path.join(HOME, 'questions.md'), 'utf8');
    assert(/^- \[x\] \d{4}-\d\d-\d\d \(builder, #\d+\): The skill tree gets .* → \d{4}-\d\d-\d\d yes \(learner\): only for the tree \/( and more){80}$/m.test(qs), qs);
    const fl = fs.readFileSync(path.join(HOME, 'feedback.md'), 'utf8').split('\n')[item - 1];
    assert(new RegExp(`^- \\[ \\] .*Synthetic: the skill tree could be printed → learner, \\d{4}-\\d\\d-\\d\\d: yes: only for the tree /( and more){80} \\(decision ${printN}\\)$`).test(fl), 'on the feedback item: ' + fl);
    const snap = learn('away', '--snapshot');
    assert(new RegExp(`- ${printN}\\. answered YES [\\d-]+: "only for the tree /( and more){80}" \\(about feedback #${item}\\)`).test(snap), 'the next run is told: ' + snap.slice(snap.indexOf('## Decisions'), snap.indexOf('## Decisions') + 600));
    // Not now: still open (and on the page, put off), out of the count
    await page.click(`.wt-ask[data-n="${recapN}"] .wt-later`);
    await page.waitFor(`document.querySelector('#waitMark')?.textContent === '2' && document.querySelector('.wt-ask.later') && /put off until/.test(document.querySelector('.wt-ask.later').innerText) && !document.querySelector('.wt-ask.later .wt-later')`, { timeout: 4000 });
    assert(/^- \[ \] .*Shorter recaps.* → \d{4}-\d\d-\d\d not now \(learner\)$/m.test(fs.readFileSync(path.join(HOME, 'questions.md'), 'utf8')) && /put off by the learner until/.test(learn('ask-learner')), 'still open, put off');
    // a fix: Done
    await page.click('.wt-need .btn-primary');
    await page.waitFor(`document.querySelectorAll('.wt-need').length === 1 && document.querySelector('#waitMark')?.textContent === '1'`, { timeout: 4000 });
    assert(/^- \[x\] .*Pictures cannot be downloaded.* → \d{4}-\d\d-\d\d done \(learner\)$/m.test(fs.readFileSync(path.join(HOME, 'needs-you.md'), 'utf8')), 'the file says the learner did it');
    assert(/done \d{4}-\d\d-\d\d \(learner\), was: Pictures/.test(learn('away', '--snapshot')), 'the agents are told');
    // Status: a line to the page, not a second list; the gear carries no count
    await page.click('#systemBtn');
    await page.click('#tellTab-status');
    await page.waitFor(`/One thing waits for you/.test(document.querySelector('#sysWaiting')?.innerText || '') && !document.querySelector('.tab-n') && !document.querySelector('.wt-need')`, { timeout: 4000 });
    await page.click('#sysWaiting');
    await page.waitFor(`location.hash === '#/demo/waiting'`, { timeout: 3000 });
    // the last fix dismissed: nothing counted; the put-off decision is still on the page and a line in the popover
    await page.click('.wt-need .wt-acts .btn:not(.btn-primary)');
    await page.waitFor(`!document.querySelector('#waitMark') && !document.querySelector('.wt-need') && document.querySelector('.wt-ask.later')`, { timeout: 4000 });
    await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.click('#awayBtn');
    await page.waitFor(`document.querySelector('.away-pop #awayWaiting') && /put off for now/.test(document.querySelector('#awayWaiting').innerText) && document.querySelector('#awayGo')`, { timeout: 4000 });
    assert(!/\bnull\b/.test(await page.eval(`document.querySelector('.away-pop').innerText`)), 'a stray "null" in the popover (an empty branch appended as text)');
    await page.shot('away-popover-put-off');
    await page.key('Escape');
    // refused: an answer for a decision that is not open
    await api('/api/asks/answer', { n: 999, how: 'yes' }).then(() => assert(false, 'answered a decision that is not there'), e => assert(/not open/.test(e.message), e.message));
    await api('/api/needs/close', { n: 99, how: 'done' }).then(() => assert(false, 'closed an item that is not there'), e => assert(/not open/.test(e.message), e.message));
    learn('ask-learner', '--done', recapN, 'test over');
    await page.waitFor(`!document.querySelector('#waitMark')`, { timeout: 3000 });
  });
  // #238: "why put yes no buttons here and describe them when you can put options to select
  // directly on the buttons", and a typed line wanted a send of its own
  await test('waiting on you: a decision with --options shows its choices as the buttons (no Yes / No) and the pick is written like an answer; Send sends a typed line alone, closing the decision', async () => {
    const item = Number(learn('feedback', 'Synthetic: the tap options appear twice').match(/#(\d+)/)[1]);
    const bad = spawnSync(process.execPath, [BIN, 'ask-learner', 'x', '--options', 'Only one'], { env: ENV, encoding: 'utf8' });
    assert(bad.status !== 0 && /at least two choices/.test(bad.stderr), 'one option is refused: ' + bad.stderr);
    execFileSync(process.execPath, [BIN, 'ask-learner', 'The tap options show twice at the desk. I recommend showing them once, in the message.', '--item', String(item), '--options', 'Show once|Keep both'], { env: { ...ENV, LEARN_JOB: 'maintain' }, encoding: 'utf8' });
    execFileSync(process.execPath, [BIN, 'ask-learner', 'Synthetic: a longer pause before the recap? I recommend yes.'], { env: { ...ENV, LEARN_JOB: 'maintain' }, encoding: 'utf8' });
    assert(/\[options: Show once \| Keep both\]/.test(learn('ask-learner')), 'the list shows the options');
    await page.nav(`${BASE}/#/demo/waiting`, 900);
    const row = re => `[...document.querySelectorAll('.wt-ask')].find(e => ${re}.test(e.innerText))`;
    await page.waitFor(`document.querySelectorAll('.wt-ask').length === 2`, { timeout: 4000 });
    const optN = await page.eval(`${row('/tap options/')}.dataset.n`), plainN = await page.eval(`${row('/longer pause/')}.dataset.n`);
    assert(JSON.stringify(await page.eval(`[...${row('/tap options/')}.querySelectorAll('.wt-acts .btn')].map(b => b.textContent.trim())`)) === JSON.stringify(['Show once', 'Keep both', 'Not now']), 'its choices and Not now: ' + await page.eval(`${row('/tap options/')}.querySelector('.wt-acts').innerText`));
    assert(await page.eval(`!!${row('/longer pause/')}.querySelector('.wt-yes') && !!${row('/longer pause/')}.querySelector('.wt-no')`), 'no options: Yes / No as before');
    // Send: there, off until something is typed
    assert(await page.eval(`[...document.querySelectorAll('.wt-send')].every(b => b.disabled)`), 'Send is off with nothing typed');
    await page.shot('waiting-options');
    await page.size(390, 760); await sleep(300); await page.shot('waiting-options-phone');
    assert(await page.eval(`(() => { const w = innerWidth; return [...document.querySelectorAll('.wt-acts .btn, .wt-say .btn, .wt-line')].every(b => { const r = b.getBoundingClientRect(); return r.right <= w + 1 && r.left >= -1; }); })()`), 'the choices and Send fit a phone');
    await page.size(1400, 900); await sleep(200);
    // a pick with a line
    await page.eval(`${row('/tap options/')}.querySelector('.wt-line').focus()`);
    await page.type('the message is enough');
    await page.click(`.wt-ask[data-n="${optN}"] .wt-pick:nth-child(1)`);
    await page.waitFor(`document.querySelectorAll('.wt-ask').length === 1`, { timeout: 4000 });
    const qs = fs.readFileSync(path.join(HOME, 'questions.md'), 'utf8');
    assert(/^- \[x\] .*tap options show twice.* \[options: Show once \| Keep both\] → \d{4}-\d\d-\d\d picked "Show once" \(learner\): the message is enough$/m.test(qs), qs);
    const fl = fs.readFileSync(path.join(HOME, 'feedback.md'), 'utf8').split('\n')[item - 1];
    assert(new RegExp(`→ learner, \\d{4}-\\d\\d-\\d\\d: picked "Show once": the message is enough \\(decision ${optN}\\)$`).test(fl), 'on the feedback item: ' + fl);
    assert(new RegExp(`- ${optN}\\. answered: picked "Show once"`).test(learn('away', '--snapshot')), 'the next run is told the pick');
    // a line alone: Send (here with Ctrl+Enter, as the box offers)
    await page.eval(`${row('/longer pause/')}.querySelector('.wt-line').focus()`);
    await page.type('only after a week away');
    assert(await page.eval(`!${row('/longer pause/')}.querySelector('.wt-send').disabled`), 'Send is on once something is typed');
    // (AltGr+Enter, Ctrl+Alt to the page on Windows, is a Polish letter's key, not Send: util.js isSendKey)
    await page.key('Enter', { ctrl: true, alt: true }); await sleep(400);
    assert(await page.eval(`!!${row('/longer pause/')}`), 'AltGr+Enter sends nothing');
    await page.key('Enter', { ctrl: true });
    await page.waitFor(`!document.querySelector('.wt-ask') && !document.querySelector('#waitMark')`, { timeout: 4000 });
    assert(/^- \[x\] .*longer pause.* → \d{4}-\d\d-\d\d replied \(learner\): only after a week away$/m.test(fs.readFileSync(path.join(HOME, 'questions.md'), 'utf8')), 'replied in their words');
    await page.waitFor(`/in your words/.test(document.querySelector('.wt-done')?.textContent || '')`, { timeout: 3000 });
    // refused: a pick that isn't one of the choices, Yes on a decision with choices
    execFileSync(process.execPath, [BIN, 'ask-learner', 'Synthetic: A or B?', '--options', 'A|B'], { env: ENV, encoding: 'utf8' });
    const abN = Number(learn('ask-learner').match(/^(\d+)\. .*Synthetic: A or B\?/m)[1]);
    await api('/api/asks/answer', { n: abN, how: 'picked', pick: 'C' }).then(() => assert(false, 'picked a choice it does not have'), e => assert(/not one of its choices/.test(e.message), e.message));
    await api('/api/asks/answer', { n: abN, how: 'yes' }).then(() => assert(false, 'Yes on a decision with choices'), e => assert(/answered with its choices/.test(e.message), e.message));
    learn('ask-learner', '--done', String(abN), 'test over');
  });
  // #249: "on smaller screen ... the "I'm going away" button might end up outside screen and not possible to scroll down to it"
  await test("I'm going away: on a short desk window and on a phone the popover fits the screen, its body scrolls, and its button stays in view", async () => {
    const reports = path.join(HOME, 'reports'), made = [];
    fs.mkdirSync(reports, { recursive: true });
    // enough reports to make it long (removed after)
    for (let i = 1; i <= 8; i++) { const f = path.join(reports, `2026-01-0${i}-0900-maintain.md`); if (!fs.existsSync(f)) { fs.writeFileSync(f, `# Synthetic report ${i}\n\nNothing.\n`); made.push(f); } }
    const inView = `(() => { const p = document.querySelector('.away-pop'), g = document.querySelector('#awayGo'); if (!p || !g) return 'no popover or button'; const pr = p.getBoundingClientRect(), gr = g.getBoundingClientRect(), b = p.querySelector('.pop-b');
      return pr.bottom <= innerHeight + 1 && gr.bottom <= pr.bottom + 1 && gr.top >= pr.top && gr.bottom <= innerHeight && gr.right <= innerWidth + 1 && gr.left >= -1 ? (b.scrollHeight > b.clientHeight + 4 ? 'ok, scrolls' : 'ok') : JSON.stringify({ pop: [pr.top, pr.bottom], go: [gr.top, gr.bottom, gr.left, gr.right], h: innerHeight, w: innerWidth }); })()`;
    try {
      for (const [w, hgt, name] of [[1100, 430, 'away-popover-short'], [390, 600, 'away-popover-phone']]) {
        await page.size(w, hgt);
        await page.nav(`${BASE}/#/demo/learn`, 900);
        if (w < 600) await page.waitFor(`document.documentElement.classList.contains('phone')`, { timeout: 3000 });
        await page.click('#awayBtn');
        await page.waitFor(`document.querySelector('#awayGo') && document.querySelectorAll('.away-rep').length >= 8`, { timeout: 4000 });
        await sleep(200);
        await page.shot(name);
        const r = await page.eval(inView);
        assert(r === 'ok, scrolls', `${w}×${hgt}: the button is not in view, or the body does not scroll: ${r}`);
        // the last report is reachable by scrolling the body
        assert(await page.eval(`(() => { const b = document.querySelector('.away-pop .pop-b'); b.scrollTop = b.scrollHeight; const l = [...b.querySelectorAll('.away-rep')].pop().getBoundingClientRect(), br = b.getBoundingClientRect(); return l.bottom <= br.bottom + 1 && l.top >= br.top - 1; })()`), `${w}×${hgt}: the last report can be scrolled to`);
        await page.key('Escape');
      }
      // a window made shorter while it is open: it follows
      await page.size(1100, 800);
      await page.nav(`${BASE}/#/demo/learn`, 900);
      await page.click('#awayBtn'); await page.waitFor(`document.querySelector('#awayGo')`, { timeout: 4000 });
      await page.size(1100, 400); await sleep(400);
      assert(await page.eval(inView) === 'ok, scrolls', 'after the window got shorter: ' + await page.eval(inView));
      await page.key('Escape');
    } finally {
      for (const f of made) fs.rmSync(f, { force: true });
      await page.size(1400, 900);
    }
  });
  await test("I'm going away: one button starts one maintenance session, shown while it runs with its newest progress line live and its whole log a click away, then its report and log; it opens with what the system cost (signals); `away did` records delegated work; an open run comes next", async () => {
    await api('/api/feedback', { text: 'something for the builder', topic: 'demo', view: 'learn' });
    // a learner line that reads like a miss: the signals and the session's snapshot name it, with the message it answers
    const miss = await api('/api/send', { topic: 'demo', kind: 'ask', text: "sorry, I don't understand which table you mean?" });
    await until(() => learn('recent', '3', '--topic', 'demo').includes('fake'), 'the fake tutor replied', 8000).catch(() => {});
    const sig = learn('signals', 'demo', '--days', '1');
    assert(new RegExp(`${miss.id.replace('.', '\\.')}  "sorry, I don't understand which table you mean\\?"\\n      answers [\\d.-]+ \\(\\d+ words`).test(sig), sig);
    await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.click('#awayBtn');
    await page.waitFor(`document.querySelector('#awayGo') && document.querySelector('.away-waiting')`, { timeout: 3000 });
    assert(await page.eval(`!document.querySelector('.away-pop input[type=checkbox]') && !document.querySelector('.away-next')`), 'no job checkboxes, and no open run due yet');
    assert(/open feedback item/.test(await page.eval(`document.querySelector('.away-waiting').innerText`)), 'shows what is waiting');
    await page.shot('away-popover');
    fs.writeFileSync(path.join(HOME, 'state/fake-job-seconds'), '5');
    fs.writeFileSync(path.join(HOME, 'state/fake-job-did'), 'reviewer demo sessions read by a subagent');
    assert(/no background run is going/.test(learn('away', 'log', 'nothing runs')), 'away log without a run');
    await page.click('#awayGo');
    await page.waitFor(`/Maintenance/.test(document.querySelector('.away-run')?.innerText || '') && document.querySelector('.away-doing')`, { timeout: 12000 });
    // the newest line of the progress log, live, with its age: the fake's own line (`away log`) comes last before it lingers
    await page.waitFor(`/Merged the fake branch/.test(document.querySelector('#awayLive .away-live-t')?.textContent || '')`, { timeout: 8000 });
    assert(await page.eval(`document.querySelector('#awayLive .away-live-role').textContent === 'maintain' && /\\d\\d:\\d\\d · (just now|\\d+ s ago)/.test(document.querySelector('#awayLive .away-age').textContent)`), 'live line: ' + await page.eval(`document.querySelector('#awayLive').innerText`));
    await page.shot('away-running');
    await page.dark(false); await sleep(200); await page.shot('away-running-light'); await page.dark(true);
    // the whole log in the dock, while it runs: one line per step, a subagent's under its description, no command bodies
    await page.click('#awayLog');
    await page.waitFor(`document.querySelectorAll('#jobLog .jl-line').length >= 6`, { timeout: 4000 });
    const live = await page.eval(`[...document.querySelectorAll('#jobLog .jl-line')].map(l => '[' + (l.querySelector('.jl-role')?.textContent || '') + '] ' + l.querySelector('.jl-text').textContent).join('\\n')`);
    assert(/\[runner\][^\n]*maintain starts/.test(live) && /\[maintain\][^\n]*Check the feedback queue/.test(live) && /\[builder: feedback items\][^\n]*Edit app\/jobs\.js/.test(live) && /Looking at what is waiting\./.test(live) && !/Second line|SECRET|curl/.test(live), 'the log so far: ' + live);
    assert(/running/.test(await page.eval(`document.querySelector('.jl-status').textContent`)), 'says it runs');
    await page.shot('away-log-running');
    await page.waitFor(`/finished after/.test(document.querySelector('#jobLog').innerText) && /ended/.test(document.querySelector('.jl-status').textContent)`, { timeout: 12000 });
    assert(await page.eval(`(b => b.scrollHeight - b.scrollTop - b.clientHeight < 24)(document.querySelector('#jobLog'))`), 'follows new lines at the bottom');
    fs.rmSync(path.join(HOME, 'state/fake-job-seconds'));
    await until(() => { try { return fs.readdirSync(path.join(HOME, 'reports')).some(f => f.endsWith('-maintain.md')); } catch { return false; } }, 'report written', 20000);
    const logF = fs.readdirSync(path.join(HOME, 'state/jobs')).filter(f => f.endsWith('-maintain.log')).sort().pop(), logT = fs.readFileSync(path.join(HOME, 'state/jobs', logF), 'utf8');
    assert(/^\d\d:\d\d:\d\d \[maintain\] started \(model fake-model\)$/m.test(logT) && /\[maintain\] Merged the fake branch\n[^\n]*\[maintain\] agent done: builder: feedback items/.test(logT) && !/SECRET/.test(logT), logT);
    fs.rmSync(path.join(HOME, 'state/fake-job-did'));
    const reps = fs.readdirSync(path.join(HOME, 'reports')).sort(), rep = reps.find(f => f.endsWith('-maintain.md'));
    assert(/# Fake maintain report/.test(fs.readFileSync(path.join(HOME, 'reports', rep), 'utf8')) && !reps.some(f => f.endsWith('-plan.md')), reps.join());
    const prompt = fs.readFileSync(path.join(HOME, 'state/fake-job-maintain.txt'), 'utf8');
    assert(/^# Maintenance/m.test(prompt) && /## Guides you can hand a subagent[^\n]*\n\n- docs\/jobs\/builder\.md: [\s\S]*- docs\/jobs\/task\.md: /.test(prompt) && !/docs\/jobs\/(maintain|open)\.md: /.test(prompt), prompt.slice(-3000));
    assert(/## Snapshot\n\nNow: [^\n]*\n\n## What the system cost since [^\n]*\n[\s\S]*?- demo: [^\n]*1 learner message\(s\) read like a miss \([\d.-]+\): `bin\/learn signals demo --since [\d-]+`[\s\S]*- a tutor's start: `bin\/learn resume` prints [^\n]*demo \d+ KB[\s\S]*## Feedback queue: \d+ open[\s\S]*## Topic demo/.test(prompt), prompt.slice(prompt.indexOf('## Snapshot'), prompt.indexOf('## Snapshot') + 1500));
    const st = await api('/api/jobs');
    assert(!st.running && st.history[0].name === 'maintain' && st.history[0].exit === 0, JSON.stringify(st.history.slice(0, 2)));
    assert(!sessions().filter(x => x.args[0] === '-p').length, 'headless job was logged as a tutor session');
    // the delegated review was recorded as one: in the history (by whom, which report) and the next snapshot; not as a run of its own on the System page
    const did = st.history.find(h => h.name === 'reviewer' && h.via);
    assert(did && did.via === 'maintain' && did.report === rep && did.what === 'demo sessions read by a subagent', JSON.stringify(st.history.slice(0, 3)));
    assert(/- reviewer: [^\n]*\(by maintain: demo sessions read by a subagent\) \(reports\/[\w-]+-maintain\.md\)/.test(learn('away', '--snapshot')), 'the snapshot knows the review was done');
    assert(!(await api('/api/system')).jobs.history.some(h => h.name === 'reviewer'), 'a recorded piece of work is not a run on the System page');
    assert(/usage: away did/.test(spawnSync(process.execPath, [BIN, 'away', 'did', 'maintain', 'x'], { env: ENV, encoding: 'utf8' }).stderr), 'did takes a guide, not a session');
    // the report opens from the popover
    await page.waitFor(`document.querySelector('#awayBtn .badge-n') || document.querySelector('.away-rep.new')`, { timeout: 6000 });
    await page.eval(`document.querySelector('.away-rep.new')?.click() || (document.querySelector('#awayBtn').click(), 0)`);
    await page.waitFor(`document.querySelector('.away-rep.new')?.click() ?? true`, { timeout: 2000 }).catch(() => {});
    await page.waitFor(`/Fake maintain report/.test(document.querySelector('#dock')?.innerText || '') && document.querySelector('#reportLog')`, { timeout: 4000 });
    await page.key('Escape');
    // the last run's log stays a click away, next to its report
    await page.click('#awayBtn');
    await page.waitFor(`document.querySelector('#awayLastLog')`, { timeout: 3000 });
    await page.shot('away-after');
    await page.click('#awayLastLog');
    await page.waitFor(`/report reports\\/[\\w-]+-maintain\\.md/.test(document.querySelector('#jobLog')?.innerText || '') && /ended/.test(document.querySelector('.jl-status').textContent)`, { timeout: 4000 });
    await page.shot('away-log');
    await page.dark(false); await sleep(200); await page.shot('away-log-light'); await page.dark(true);
    // a maintenance run has ended well and no open run ever did: the next away run is the open one, and the popover says so
    assert((await api('/api/jobs')).next === 'open', 'next: ' + (await api('/api/jobs')).next);
    await page.click('#awayBtn');
    await page.waitFor(`/open look/.test(document.querySelector('.away-next')?.innerText || '')`, { timeout: 4000 });
    await page.key('Escape');
  });
  await test('new topic from the browser: START queued, topic-switch handoff, fresh tutor answers', async () => {
    const before = sessions().length;
    await page.nav(`${BASE}/#/new`, 900);
    await page.waitFor(`document.activeElement?.id === 'ntGoal'`, { timeout: 3000 });
    await page.type('How the immune system recognises viruses');
    await page.eval(`document.querySelector('#ntKnow').value = 'high-school biology'`);
    await page.shot('new-topic');
    await page.key('Enter', { meta: true });
    await page.waitFor(`location.hash.includes('/learn') && document.querySelector('.msg.kind-start')`, { timeout: 4000 });
    const slug = await page.eval(`location.hash.split('/')[1]`);
    assert(/^immune-system/.test(slug), slug);
    const meta = JSON.parse(fs.readFileSync(path.join(HOME, 'topics', slug, 'topic.json'), 'utf8'));
    assert(meta.goal.includes('immune') && Array.isArray(meta.skills), JSON.stringify(meta));
    assert(/^.+: ok/m.test(learn('check', slug)), 'scaffold passes check');
    // the demo-topic tutor sees a TOPIC SWITCH and hands off; a fresh session for the new topic replies
    await until(() => sessions().length > before, 'fresh session', 25000);
    const j = () => fs.readdirSync(path.join(HOME, 'topics', slug, 'journal')).flatMap(f => fs.readFileSync(path.join(HOME, 'topics', slug, 'journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    await until(() => j().some(e => e.role === 'tutor' && /Echo \(start\)/.test(e.text || '')), 'tutor replied in the new topic', 25000);
    const sess = JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8'));
    assert(sess.topic === slug && sess.kind === 'handoff', JSON.stringify(sess));
    assert(await page.eval(`[...document.querySelectorAll('#topicSel option')].some(o => o.value === '__new')`), 'new-topic option in the selector');
    await page.waitFor(`/Echo .start./.test(document.querySelector('.thread').innerText)`, { timeout: 5000 });
    await page.shot('new-topic-started');
    // switching topic while staying on the learn view redraws the thread
    await page.eval(`location.hash = '#/demo/learn'`);
    await page.waitFor(`!document.querySelector('.msg.kind-start') && document.querySelectorAll('.thread .msg').length > 5`, { timeout: 3000 });
  });
  await test('messages waiting in two topics at once: each is answered, the sessions don\'t hand off to each other forever', async () => {
    const before = sessions().length;
    const jt = t => fs.readdirSync(path.join(HOME, 'topics', t, 'journal')).flatMap(f => fs.readFileSync(path.join(HOME, 'topics', t, 'journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    await api('/api/send', { topic: 'demo', kind: 'ask', text: 'two topics, first' });
    await api('/api/send', { topic: 'cells', kind: 'ask', text: 'two topics, second' });
    await until(() => jt('demo').some(e => e.role === 'tutor' && /Echo \(ask\): two topics, first/.test(e.text || '')) && jt('cells').some(e => e.role === 'tutor' && /Echo \(ask\): two topics, second/.test(e.text || '')), 'both topics answered', 40000);
    await sleep(2500);   // a ping-pong would keep starting sessions
    const started = sessions().length - before;
    await sleep(2500);
    assert(sessions().length - before === started && started <= 3, `sessions keep starting: ${started} → ${sessions().length - before}`);
    await until(async () => (await api('/api/status')).phase === 'listening', 'tutor listening again', 15000);
  });
  await test('corrections in place: post --corrects appends an entry, the message changes where it stands, marked, with the earlier version one click away; CLI readers see the corrected text', async () => {
    const run = (input, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', ...a], { env: ENV, input, encoding: 'utf8' });
    const file = () => { const d = path.join(HOME, 'topics/cells/journal'); return fs.readdirSync(d).sort().map(f => fs.readFileSync(path.join(d, f), 'utf8')).join(''); };
    const jl = () => file().split('\n').filter(Boolean).map(l => JSON.parse(l));
    assert(run('Mitosis has FIVEPHASES in this telling.\n\n:::question\nName the FIVEPHASES?\n:::', '--expect', 'old rubric').status === 0, 'post');
    const m = jl().at(-1);
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const sel = `[id="m-${m.id}"]`;
    assert(await page.eval(`document.querySelector('${sel} .msg-body').innerText.includes('FIVEPHASES') && !document.querySelector('${sel} .badge-corrected')`), 'the message as posted');
    // refusals: no note, the same text, the learner's message, a grade entry
    const mine = JSON.parse(execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); console.log(JSON.stringify(S.appendJournal('cells', [{ role: 'user', kind: 'ask', text: 'the learner\\'s own words' }])[0]))`], { env: ENV, encoding: 'utf8' }));
    const before = file();
    assert(/say what changed/.test(run('Mitosis has FOURPHASES.', '--corrects', m.id).stderr), 'a correction needs a note');
    assert(/already has/.test(run(m.text, '--corrects', m.id, '--note', 'x').stderr), 'same text');
    assert(/only your own messages/.test(run('rewritten', '--corrects', mine.id, '--note', 'x').stderr), 'the learner\'s words are never rewritten');
    assert(/no --grade/.test(run('x', '--corrects', m.id, '--note', 'x', '--grade', 'correct').stderr), 'no grade with a correction');
    assert(file() === before, 'a refused correction wrote something');
    const ok = run('Mitosis has FOURPHASES in this telling.\n\n:::question\nName the FOURPHASES?\n:::', '--corrects', m.id, '--note', 'four phases, not five', '--expect', 'new rubric');
    assert(ok.status === 0 && ok.stdout.includes(`corrected ${m.id} in place`), ok.stderr + ok.stdout);
    // append-only: every earlier line is untouched, one "correction" line was added
    assert(file().startsWith(before) && jl().length === before.split('\n').filter(Boolean).length + 1 && jl().at(-1).kind === 'correction' && jl().at(-1).target === m.id, 'journal not append-only');
    // the open page: same place, new text, marked, with the note
    await page.waitFor(`document.querySelector('${sel} .badge-corrected')`);
    const now = await page.eval(`(() => { const n = document.querySelector('${sel}'); return { body: n.querySelector('.msg-body').innerText, line: n.querySelector('.corrected-line').innerText, n: document.querySelectorAll('.thread .msg').length, box: document.querySelector('#composer .box-q')?.innerText || '' }; })()`);
    assert(now.body.includes('FOURPHASES') && !now.body.includes('FIVEPHASES') && /four phases, not five/.test(now.line), 'corrected in place: ' + JSON.stringify(now));
    assert(now.box.includes('FOURPHASES'), 'the question above the answer box is the corrected one: ' + now.box);
    await page.eval(`document.querySelector('${sel}').scrollIntoView({ block: 'center' })`); await sleep(300);
    await page.shot('corrected');
    await page.click(`${sel} .prev-version`);
    const prev = await page.eval(`(() => { const n = document.querySelector('${sel}'); return { body: n.querySelector('.msg-body').innerText, cls: n.className, line: n.querySelector('.corrected-line').innerText }; })()`);
    assert(prev.body.includes('FIVEPHASES') && /showing-prev/.test(prev.cls) && /Earlier version/.test(prev.line), 'the earlier version: ' + JSON.stringify(prev));
    await page.shot('corrected-earlier');
    await page.click(`${sel} .cur-version`);
    assert(await page.eval(`document.querySelector('${sel} .msg-body').innerText.includes('FOURPHASES')`), 'back to the corrected version');
    // a reload gets the same from the server
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    assert(await page.eval(`document.querySelector('${sel} .msg-body').innerText.includes('FOURPHASES') && !!document.querySelector('${sel} .badge-corrected') && document.querySelectorAll('.thread .msg').length === ${now.n}`), 'after a reload');
    // CLI readers: the corrected text, once; the earlier one on request; the new rubric
    const showRun = spawnSync(process.execPath, [BIN, 'show', '--topic', 'cells', m.id], { env: ENV, encoding: 'utf8' }), show = showRun.stdout;
    assert(show.includes('FOURPHASES') && !show.includes('FIVEPHASES') && /corrected .*four phases, not five/.test(show) && showRun.stderr.includes('new rubric') && !show.includes('new rubric'), show + showRun.stderr);
    assert(learn('show', '--topic', 'cells', m.id, '--previous').includes('FIVEPHASES'), 'show --previous');
    assert(learn('grep', 'FOURPHASES', '--topic', 'cells').trim().split('\n').length === 1 && !learn('grep', 'FIVEPHASES', '--topic', 'cells').trim(), 'grep reads the corrected text, once');
    const pend = learn('pending', 'cells');
    assert(pend.startsWith(m.id) && pend.includes('FOURPHASES') && pend.includes('new rubric'), 'pending: ' + pend);
    assert(/\[correction\] of /.test(learn('recent', '3', '--topic', 'cells')), 'recent lists the correction');
    // a second correction keeps both earlier versions
    assert(run('Mitosis has FOURPHASES, plus cytokinesis.', '--corrects', m.id, '--note', 'cytokinesis added').status === 0, 'second correction');
    await page.waitFor(`/Earlier versions \\(2\\)/.test(document.querySelector('${sel} .prev-version')?.innerText || '')`);
    assert(!learn('pending', 'cells').includes(m.id), 'a correction that drops the :::question takes it out of the open questions');
    assert(/cells: ok/.test(learn('check', 'cells')), 'check');
  });
  await test('a rubric never reaches the browser: show prints it apart, post refuses a text that carries one, and the server strips it from every entry and hides a "rubric:" line', async () => {
    // (2026-12-04: corrections started from `show --raw`, which printed "(rubric: …)" under the
    // text, put six questions' rubrics on the learner's screen; and every entry went to the
    // browser with its `expect`)
    const SECRET = 'RUBRICSECRET: the spindle fibres pull the sister chromatids apart at anaphase';
    const run = (input, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', ...a], { env: ENV, input, encoding: 'utf8' });
    const jl = () => { const d = path.join(HOME, 'topics/cells/journal'); return fs.readdirSync(d).sort().flatMap(f => fs.readFileSync(path.join(d, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))); };
    const r = run('Spindle check.\n\n:::question\nWhat pulls the two copies apart, and when?\n:::', '--expect', SECRET);
    assert(r.status === 0 && /\+ rubric/.test(r.stdout), r.stderr + r.stdout);
    const q = jl().at(-1);
    assert(q.expect === SECRET, 'the rubric is stored for the tutor');
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    // show: the text on stdout, the rubric apart on stderr, so `show --raw > file` makes a clean correction
    const sh = spawnSync(process.execPath, [BIN, 'show', '--topic', 'cells', q.id, '--raw'], { env: ENV, encoding: 'utf8' });
    assert(sh.stdout.includes('What pulls the two copies apart') && !sh.stdout.includes('RUBRICSECRET') && sh.stderr.includes(SECRET), 'show: ' + sh.stdout + sh.stderr);
    // refused: a correction with show's old "(rubric: …)" line, a message repeating the open rubric, one repeating its own
    const before = jl().length;
    const c1 = run(q.text.replace('Spindle check.', 'Spindle check, again.') + `\n\n(rubric: ${SECRET})`, '--corrects', q.id, '--note', 'reworded');
    assert(c1.status !== 0 && /"rubric:" line/.test(c1.stderr), 'a correction with a rubric line: ' + c1.stderr);
    const c2 = run('Remember: the spindle fibres pull the sister chromatids apart at anaphase, as we said.', '--force');
    assert(c2.status !== 0 && new RegExp(`rubric of open question ${q.id.replace('.', '\\.')}`).test(c2.stderr), 'a message repeating an open rubric: ' + c2.stderr);
    const c3 = run('Name the stage.\n\n:::question\nWhich stage ends with the copies apart at opposite poles of the cell?\n:::', '--expect', 'which stage ends with the copies apart at opposite poles of the cell');
    assert(c3.status !== 0 && /--expect/.test(c3.stderr), 'a question that holds its own rubric: ' + c3.stderr);
    assert(jl().length === before, 'a refused post wrote something');
    // one in the journal anyway (as six were, before the fix): the open page gets it live, hidden
    execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.appendJournal('cells', [JSON.parse(process.argv[1])])`,
      JSON.stringify({ role: 'tutor', kind: 'correction', target: q.id, newText: `${q.text}\n\nNow RUBRICSHOWN.\n\n(rubric: a) ${SECRET}\nb) RUBRICTAIL, a rubric with lines and its own brackets)`, note: 'x', question: true, expect: SECRET })], { env: ENV });
    const sel = `[id="m-${q.id}"]`;
    await page.waitFor(`document.querySelector('${sel} .msg-body')?.innerText.includes('RUBRICSHOWN')`);
    const seen = await page.eval(`import('/js/app.js').then(m => ({ html: document.documentElement.outerHTML, held: JSON.stringify(m.app.topic.journal) }))`);
    assert(!/RUBRICSECRET|RUBRICTAIL/.test(seen.html + seen.held) && !/"expect"/.test(seen.held), 'the page holds or shows the rubric');
    await page.click(`${sel} .prev-version`);
    assert(!(await page.eval(`document.documentElement.outerHTML`)).includes('RUBRICSECRET'), 'the earlier version shows it');
    // every response that carries entries, and the panels with tutor text
    const got = [await api('/api/topic/cells'), await api(`/api/msg/cells/${q.id}`), await api('/api/learner'), await api('/api/system?topic=cells'), await api('/api/jobs')].map(x => JSON.stringify(x)).join('\n');
    assert(!got.includes('RUBRICSECRET') && !/"expect"/.test(got), 'an API response carries the rubric');
    // the tutor still has it
    assert(learn('pending', 'cells').includes(SECRET), 'pending prints the rubric for the tutor');
    // the learner's own words are never rewritten: their instructions go back whole when saved
    const own = (await api('/api/learner')).instructions, mine = own + '\n\nWhen I ask, show me the rubric: what you expected.';
    try { assert((await api('/api/instructions', { text: mine })).instructions.includes('rubric: what you expected') && (await api('/api/learner')).instructions.includes('rubric: what you expected'), 'the learner\'s instructions were rewritten'); }
    finally { await api('/api/instructions', { text: own }); }
  });
  await test('question parts: (a) (b) become lettered chips in the message and above the box; typing "b) " lights that part up and ticks the parts the answer names; a lone or mentioned (a) stays text', async () => {
    const P = await page.eval(`import('/js/parts.js').then(m => ({
      inline: m.inSequence(m.findMarkers('Two cells. (a) Which stops sooner? (b) What does it pay?')).map(x => x.letter).join(''),
      mention: m.inSequence(m.findMarkers('Answer (a) and (b) in turn.\\n(a) First?\\n(b) Second, as in (a)?')).map(x => x.index).join(),
      lone: m.inSequence(m.findMarkers('A function f(a) and a list: (a) only one.')).length,
      words: m.findMarkers('data) and (ab) or a ) or f(b) x').length,
      ans: m.answerParts('all of them, b) and c) have tags\\na) outside', 20, ['a', 'b', 'c']),
      other: m.answerParts('d) what', 5, ['a', 'b']) }))`);
    assert(P.inline === 'ab' && P.mention === '28,39' && P.lone === 0 && P.words === 0, 'markers: ' + JSON.stringify(P));
    assert(P.ans.active === 'b' && P.ans.mentioned.join('') === 'bca' && P.other.active === null, 'the answer\'s parts: ' + JSON.stringify(P));
    const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells'], { env: ENV, encoding: 'utf8',
      input: 'Parts intro, see (a) below.\n\n:::question\nA cell divides.\n\n(a) What is **copied** first?\n\nA line that still belongs to the first part.\n\n(b) What pulls the copies apart, and (c) what closes the gap?\n\nTake your time.\n:::' });
    assert(r.status === 0, r.stderr);
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    await page.waitFor(`document.querySelector('#composer .box-q .qp-mark')`);
    const st = () => page.eval(`(() => { const one = root => root && ({ marks: [...root.querySelectorAll('.qp-mark')].map(c => c.textContent + (c.classList.contains('done') ? '+' : '')).join(' '),
        on: [...root.querySelectorAll('.qp.on, .qp-block.on')].map(x => x.dataset.part + ':' + x.textContent.trim().slice(0, 24)).join(' | '), text: root.innerText });
      return { box: one(document.querySelector('#composer .box-q')), msg: one(document.querySelector('.msg.pending-q .callout-question .callout-body')), intro: document.querySelector('.msg.pending-q .msg-body > p').innerHTML }; })()`);
    let u = await st();
    assert(u.box.marks === 'a b c' && u.msg.marks === 'a b c' && !u.box.on && !u.msg.on, 'chips in both places, nothing lit: ' + JSON.stringify(u));
    assert(!/\(a\)|\(b\)/.test(u.msg.text) && u.intro.includes('(a)') && !u.intro.includes('qp-mark'), 'the markers are replaced in the question only: ' + JSON.stringify(u));
    await page.click('#answerBox'); await page.type('a) the DNA'); await sleep(150);
    u = await st();
    assert(u.box.marks === 'a+ b c' && u.msg.marks === 'a+ b c' && u.box.on === u.msg.on && /^a:a\s*What is copied first\? \| a:A line that still/.test(u.box.on), 'part a lit, with the paragraph that belongs to it: ' + JSON.stringify(u));
    await page.shot('question-parts');
    await page.type('\nc) a ring'); await sleep(150);
    u = await st();
    assert(u.box.marks === 'a+ b c+' && /^c:c\s*what closes the gap\?$/.test(u.msg.on), 'part c lit, without the closing line; b not yet named: ' + JSON.stringify(u));
    // leaving the box keeps the ticks and drops the light; an Ask is about something else
    await page.eval(`document.querySelector('#answerBox').blur()`); await sleep(100);
    u = await st();
    assert(u.msg.marks === 'a+ b c+' && !u.msg.on && !u.box.on, 'blurred: ' + JSON.stringify(u));
    await page.eval(`document.querySelector('.mode-ask').click()`); await sleep(150);
    u = await st();
    assert(u.msg.marks === 'a b c' && !u.msg.on, 'ask mode clears the marks: ' + JSON.stringify(u));
    await page.eval(`document.querySelector('.mode-answer').click()`);
    await page.eval(`(() => { const t = document.querySelector('#answerBox'); t.value = ''; t.dispatchEvent(new Event('input')); })()`);
  });
  await test('review queue: post --queue questions are held by the app and shown one at a time, the next right after the answer that released it (live and after a reload); nothing that arrives while the learner writes changes the text, the target, the thread or the scroll position', async () => {
    const say = entry => JSON.parse(execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); console.log(JSON.stringify(S.appendJournal('cells', [JSON.parse(process.argv[1])])[0]))`, JSON.stringify({ role: 'user', ...entry })], { env: ENV, encoding: 'utf8' }));
    const run = (input, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', ...a], { env: ENV, input, encoding: 'utf8' });
    const jl = () => fs.readdirSync(path.join(HOME, 'topics/cells/journal')).sort().flatMap(f => fs.readFileSync(path.join(HOME, 'topics/cells/journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    const Q = name => `${name} intro.\n\n:::question\n${name} QUESTION?\n:::`;
    const lastQ = () => jl().filter(e => e.question).at(-1);
    // the replay itself (journal.js queueState), on a journal from before questions were held: answered out of order
    const qsCode = "const S = require('./app/store'); let n = 0; const id = () => 'x.' + (++n); const q = queue => ({ id: id(), role: 'tutor', kind: 'message', question: true, queue, track: 'b' });"
      + " const a = r => ({ id: id(), role: 'user', kind: 'answer', replyTo: r, track: 'b' }); const q1 = q(true), q2 = q(true), q3 = q(true), a3 = a(q3.id), a1 = a(q1.id);"
      + " const J = [{ id: id(), kind: 'tracks', open: true }, q1, q2, q3, a3, a1]; const s = S.queueState(J); const names = new Map([[q1.id, 'q1'], [q2.id, 'q2'], [q3.id, 'q3'], [a1.id, 'a1'], [a3.id, 'a3']]);"
      + " const closed = S.queueState([...J, { id: id(), kind: 'tracks', open: false }]);"
      + " process.stdout.write(JSON.stringify({ open: s.open.map(e => names.get(e.id)), held: s.held.length, hidden: s.hidden.size, after: [...s.after].map(x => x.map(i => names.get(i)).join('<')), closed: closed.open.length + closed.held.length }));";
    const replay = JSON.parse(execFileSync(process.execPath, ['-e', qsCode], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(replay.open.join() === 'q2' && replay.held === 0 && replay.hidden === 0 && replay.after.join() === 'q2<a1' && replay.closed === 0, 'replay: one shown at a time; one answered while held is shown where it was posted; the next stands after the answer that released it; folding drops the queue: ' + JSON.stringify(replay));
    // found in review: a shown question the learner keeps answering past must not block the queue for good; the replay and
    // pendingQuestion must not disagree so that questions stay held with nothing on screen; a question is "passed over" from
    // where it was shown, not where it was posted; a queued question is not a reply to the learner's message
    const qs2 = "const S = require('./app/store'); let n = 0; const id = () => 'y.' + String(++n).padStart(3, '0'); const T = { id: id(), kind: 'tracks', open: true };"
      + " const q = (queue, track = 'b', x = {}) => ({ id: id(), ts: '2026-01-01T00:00:' + String(n).padStart(2, '0'), role: 'tutor', kind: 'message', question: true, ...(queue ? { queue } : {}), track, ...x });"
      + " const a = (r, track = 'b', x = {}) => ({ id: id(), ts: '2026-01-01T00:00:' + String(n).padStart(2, '0'), role: 'user', kind: 'answer', ...(r ? { replyTo: r } : {}), track, ...x });"
      + " const out = {};"
      + " { const old = q(true), J = [T, old]; for (let i = 0; i < 3; i++) { const p = q(false); J.push(p, a(p.id)); } const nq = q(true); J.push(nq); const s = S.queueState(J); out.aside = [s.open.length === 1 && s.open[0].id === nq.id, s.held.length, s.hidden.size]; }"
      + " { const pa = q(false, 'a'), pb = q(false), a1 = a(null), a2 = a(null), g = { id: id(), kind: 'grade', target: a1.id, questionId: pa.id }, h1 = q(true); const J = [T, pa, pb, a1, a2, g, h1]; const s = S.queueState(J);"
      + "   out.diverge = [S.pendingQuestion(J, 'b') === null, s.open.length, s.held.length]; }"
      + " { const qs = [1, 2, 3, 4, 5].map(() => q(true)), J = [T, ...qs]; for (const x of qs.slice(0, 4)) J.push(a(x.id)); out.passed = S.passedOver(J, qs[4]); }"
      + " { const pb = q(false), u = { ...a(null), kind: 'ask' }, top = q(true, 'b', { replyTo: u.id }); const J = [T, pb, u, top]; out.waiting = S.awaitingReply(J, 'b')?.id === u.id; }"
      + " process.stdout.write(JSON.stringify(out));";
    const r2 = JSON.parse(execFileSync(process.execPath, ['-e', qs2], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(r2.aside.join() === 'true,0,0', 'a shown review question passed over three times is set aside and the next one is shown: ' + JSON.stringify(r2));
    assert(r2.diverge.join() === 'true,1,0', 'nothing stays held when the thread has no open question: ' + JSON.stringify(r2));
    assert(r2.passed === 0, 'a question just revealed has not been passed over: ' + JSON.stringify(r2));
    assert(r2.waiting === true, 'a queued question is not the reply the learner is waiting for: ' + JSON.stringify(r2));
    assert(/only one thread is open/.test(run(Q('Early'), '--queue', '--expect', 'x').stderr), 'the queue needs the second thread');
    learn('track', 'cells', 'open', 'Lesson thread', 'Review thread');
    try {
      // (--now: both on screen from the start; posted the usual way, b's would wait for the learner's next send)
      assert(run(Q('Lesson-a'), '--track', 'a', '--expect', 'ra').status === 0 && run(Q('Lesson-b'), '--track', 'b', '--expect', 'rb', '--now').status === 0, 'the threads\' own questions');
      const pa = jl().filter(e => e.question).at(-2), pb = jl().filter(e => e.question).at(-1);
      assert(/needs a :::question/.test(run('No question here.', '--queue', '--expect', 'x').stderr) && /--expect/.test(run(Q('NoRubric'), '--queue').stderr), 'a queued question needs a question block and a rubric');
      const r1 = run(Q('Queued-one'), '--queue', '--expect', 'rubric one', '--skill', '1.1'), r2 = run(Q('Queued-two'), '--queue', '--expect', 'rubric two');
      assert(r1.status === 0 && r2.status === 0 && /review queue, thread b: 2 waiting; this one is held/.test(r2.stdout), r1.stderr + r2.stderr + r2.stdout);
      const [q1, q2] = jl().filter(e => e.queue);
      assert(q1.track === 'b' && q2.queue === true, 'queued in thread b: ' + JSON.stringify(q1));
      // corrected while held, never on the learner's screen: no "corrected" mark when it is shown (#214)
      const fix = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--corrects', q2.id, '--note', 'Replaced with a clearer one'], { env: ENV, input: Q('Queued-two').replace('intro.', 'intro, reworded.'), encoding: 'utf8' });
      assert(fix.status === 0 && /before the learner saw it/.test(fix.stdout) && jl().at(-1).unseen === true, fix.stderr + fix.stdout);
      const pend = learn('pending', 'cells');
      assert(pend.includes(pa.id) && pend.includes(pb.id) && (pend.match(/review queue, thread b: held/g) || []).length === 2 && pend.includes('rubric two'), 'pending lists each thread\'s question and what the queue holds: ' + pend);
      assert(/Review queue: 0 on the learner's screen, 2 held/.test(learn('resume', 'cells')), 'resume says what is shown and what is held');

      // ---- the UI, in thread b, staying there after sending
      await page.nav(`${BASE}/#/cells/learn`, 800);
      await page.eval(`localStorage['learn:track:cells'] = '"b"'; localStorage['learn:trackStay:cells'] = 'true'; for (const k of Object.keys(localStorage)) if (/^learn:(draft|qpick):/.test(k) && k.includes('cells')) localStorage.removeItem(k);`);
      // no tutor listens on this topic: what the page sends is recorded and written to the journal, not put in the tutor's inbox
      const open = async () => {
        await page.nav(`${BASE}/#/cells/learn`, 1200);
        await page.eval(`(() => { window.__sent = []; const of = window.fetch; window.fetch = async (u, o) => {
          if (!String(u).endsWith('/api/send')) return of(u, o);
          const b = JSON.parse(o.body); window.__sent.push(b); const { topic, cid, ...e } = b;
          const saved = await (await of('/api/append', { ...o, body: JSON.stringify({ topic, entries: [{ role: 'user', ...e }] }) })).json();
          return new Response(JSON.stringify(saved[0]), { status: 200, headers: { 'content-type': 'application/json' } }); }; })()`);
      };
      await open();
      const ui = () => page.eval(`(() => { const box = document.querySelector('#answerBox'); return { picks: [...document.querySelectorAll('.q-strip .q-pick')].map(b => b.textContent + (b.classList.contains('on') ? '*' : '')),
        box: document.querySelector('#composer .box-q')?.innerText || '', tab: document.querySelector('.track-tab.on .track-st')?.innerText || '', on: document.querySelector('.track-tab.on .track-letter')?.textContent || '',
        pend: document.querySelector('.msg.pending-q')?.dataset.id || null, answerThis: [...document.querySelectorAll('.answer-this')].filter(b => !b.hidden).map(b => b.dataset.q),
        tags: [...document.querySelectorAll('.thread .queue-tag')].map(b => b.textContent), ids: [...document.querySelectorAll('.thread .msg')].map(m => m.dataset.id), thread: document.querySelector('#thread').innerText,
        text: box?.value ?? null, focus: !!box && document.activeElement === box, top: Math.round(document.querySelector('#threadScroll').scrollTop), pill: !!document.querySelector('.newpill'), idle: !!document.querySelector('.thread-idle') }; })()`);
      const arrived = id => page.waitFor(`import('/js/app.js').then(m => m.app.topic.journal.some(e => e.id === '${id}'))`);
      const sent = () => page.eval(`window.__sent`);
      let u = await ui();
      assert(!u.picks.length && u.box.includes('Lesson-b QUESTION') && /your turn/.test(u.tab) && u.pend === pb.id && !u.tags.length && !u.thread.includes('Queued-') && !u.answerThis.length, 'one question on screen, the queued ones are held: ' + JSON.stringify({ ...u, thread: '' }));
      assert(await page.eval(`import('/js/app.js').then(m => m.app.topic.journal.filter(e => e._held).length)`) === 2, 'held questions are marked for the other views');

      // ---- the reproduction: the learner is writing in b, the tutor posts another queued question
      await page.click('#answerBox'); await page.type('half an answer to lesson b'); await sleep(200);
      const before = await ui();
      assert(run(Q('Queued-three'), '--queue', '--expect', 'rubric three').status === 0, 'third queued question');
      const q3 = jl().filter(e => e.queue).at(-1);
      await arrived(q3.id); await sleep(300);
      u = await ui();
      assert(u.text === 'half an answer to lesson b' && u.focus && u.box.includes('Lesson-b QUESTION') && u.on === 'B' && u.top === before.top && !u.picks.length && !u.thread.includes('Queued-') && !u.pill && u.ids.join() === before.ids.join(),
        'a queued question arriving while the learner writes changes nothing on screen: ' + JSON.stringify({ ...u, thread: '', ids: u.ids.length, top0: before.top }));
      await page.key('Enter', { meta: true });
      await page.waitFor(`document.querySelector('.msg.pending-q')?.dataset.id === '${q1.id}'`, { timeout: 4000 });
      const ansB = jl().filter(e => e.role === 'user').at(-1);
      assert((await sent())[0].replyTo === pb.id && ansB.text === 'half an answer to lesson b' && ansB.replyTo === pb.id && ansB.track === 'b', 'the answer went to the question it was written for: ' + JSON.stringify(await sent()));
      // answered: the first queued question is there at once, right after the answer; the others stay held
      u = await ui();
      assert(u.ids.slice(-2).join() === [ansB.id, q1.id].join() && u.tags.join() === 'Review question' && u.box.includes('Queued-one QUESTION') && !u.picks.length && u.text === '' && u.on === 'B'
        && /your turn/.test(u.tab) && !u.idle && !u.thread.includes('Queued-two') && !u.thread.includes('Queued-three'), 'the next question follows the answer, one only, and the thread is the learner\'s turn: ' + JSON.stringify({ ...u, thread: '', ids: u.ids.slice(-3) }));
      const p1 = learn('pending', 'cells'), res1 = learn('resume', 'cells');
      assert(p1.includes('review queue, thread b: shown to the learner now') && (p1.match(/review queue, thread b: held/g) || []).length === 2, 'pending says which one the learner sees: ' + p1);
      assert(/Review queue: 1 on the learner's screen, 2 held/.test(res1) && res1.includes(`${q1.id} SHOWN NOW`) && res1.includes(`${q2.id} held`), 'resume says which one the learner sees');

      // ---- writing the answer to queued one; a grade with feedback comes (held: the learner is answering), then an ordinary question
      await page.click('#answerBox'); await page.type('draft for queued one'); await sleep(200);
      const top1 = (await ui()).top;
      const g = run('Good, and here is why.', '--track', 'b', '--grade', 'correct', '--grade-of', ansB.id);
      assert(g.status === 0 && jl().find(e => e.kind === 'grade' && e.target === ansB.id)?.questionId === pb.id && /^held: the learner sees it right after their next send/m.test(g.stdout), g.stderr + g.stdout);
      const gMsg = jl().filter(e => e.role === 'tutor' && e.kind === 'message').at(-1);
      await page.waitFor(`!!document.querySelector('.held-note')`);
      u = await ui();
      assert(u.text === 'draft for queued one' && u.focus && u.box.includes('Queued-one QUESTION') && u.pend === q1.id && u.top === top1 && !u.pill && u.on === 'B' && !u.thread.includes('Good, and here is why.') && !await page.eval(`!!document.querySelector('.thread .verdict-correct')`),
        'a grade and its feedback are held while the learner answers: nothing on screen changes but a line under the conversation: ' + JSON.stringify({ ...u, thread: '', ids: 0, top1 }));
      // (--now: a question that must not wait, which can still arrive while they write)
      assert(run(Q('Lesson-b2'), '--track', 'b', '--expect', 'rb2', '--now').status === 0, 'an ordinary question next to the revealed one');
      const pb2 = lastQ();
      await page.waitFor(`document.querySelectorAll('.q-strip .q-pick').length === 2`);
      u = await ui();
      // two are open now: the box stays with the one being answered, the other can be picked (and nothing is lost)
      assert(u.text === 'draft for queued one' && u.focus && u.box.includes('Queued-one QUESTION') && u.pend === q1.id && u.top === top1 && u.picks.join() === 'Lesson,Review*' && u.answerThis.join() === pb2.id,
        'a new question while writing does not take the answer: ' + JSON.stringify({ ...u, thread: '', ids: 0, top1 }));
      await page.shot('review-queue');
      await page.click(`.q-pick[data-q="${pb2.id}"]`);
      u = await ui();
      assert(u.picks.join() === 'Lesson*,Review' && u.box.includes('Lesson-b2 QUESTION') && u.text === 'draft for queued one' && u.answerThis.join() === q1.id, 'the learner\'s own pick moves the target, the text stays: ' + JSON.stringify({ ...u, thread: '', ids: 0 }));
      await page.click(`.q-pick[data-q="${q1.id}"]`);
      await page.click('#answerBox'); await page.key('Enter', { meta: true });
      await page.waitFor(`!document.querySelector('.q-strip') && document.querySelector('.msg.pending-q')?.dataset.id === '${pb2.id}'`, { timeout: 4000 });
      const ans1 = jl().filter(e => e.role === 'user').at(-1);
      assert((await sent())[1].replyTo === q1.id && ans1.replyTo === q1.id && ans1.text === 'draft for queued one', 'the answer to the queued question names it: ' + JSON.stringify(await sent()));
      // sent: the feedback held meanwhile is shown right after it, with its grade mark on the answer it grades
      await page.waitFor(`!!document.querySelector('[id="m-${gMsg.id}"]') && !!document.querySelector('[id="m-${ansB.id}"] .verdict-correct') && !document.querySelector('.held-note')`, { timeout: 4000 });
      assert((await ui()).ids.slice(-2).join() === [ans1.id, gMsg.id].join(), 'the held feedback stands after the send that showed it');
      // the thread's own question is open: the next queued one waits for it
      u = await ui();
      assert(u.tags.join() === 'Review' && u.box.includes('Lesson-b2 QUESTION') && !u.thread.includes('Queued-two'), 'the queue waits while the thread has an open question: ' + JSON.stringify({ ...u, thread: '', ids: 0 }));
      const p2 = learn('pending', 'cells');
      assert(p2.includes(pb2.id) && !p2.includes(q1.id) && p2.includes(q2.id) && p2.includes(pa.id) && !p2.includes('shown to the learner now'), 'pending after one queue answer: ' + p2);
      // a question that answers go past says so: how long it has stood, how many answers went elsewhere, in which thread
      assert(p2.split('\n').some(l => l.startsWith(pb2.id) && /\(asked .*; 1 answer since went to other questions\)$/.test(l)), 'pending says what was passed over: ' + p2);
      // (one conversation is the default: an answer in b went past a's question too, and says it was in the other thread)
      assert(p2.split('\n').some(l => l.startsWith(pa.id) && /; 2 answers since went to other questions \(all in thread b\)\)$/.test(l)) && !/PASSED OVER/.test(p2), 'the other thread is counted, and named: ' + p2);
      assert(/Pending question \(thread b\)[\s\S]*?\(asked [^\n]*; 1 answer since went to other questions\)/.test(learn('resume', 'cells')), 'resume says it too');
      const poCode = "const S = require('./app/store'); const q = { id: 'q', role: 'tutor', track: 'b' }; let k = 0; const a = (r, t, kind = 'answer') => ({ id: 'a' + (k++), role: 'user', kind, replyTo: r, track: t });"
        + " const J = [a('x', 'b'), q, a('x', 'b'), a('y', 'b'), a('q2', 'a'), a(undefined, 'a'), a('z', 'b', 'ask'), a('z', 'b'), a('q', 'b'), a(undefined, 'b')];"
        + " process.stdout.write(S.passedOver(J, q) + ' ' + S.passedOver(J, q, { own: true }) + ' ' + S.PASSED_OVER);";
      const po = execFileSync(process.execPath, ['-e', poCode], { env: ENV, cwd: CODE, encoding: 'utf8' });
      assert(po === '5 3 3', 'passedOver counts answers to other questions after it, in both threads (own: its thread only; an answer naming no question in its own thread went to it): ' + po);
      // `wait` (in a copy of the data, so the running tutor doesn't take the message): which question, its rubric, what is left
      const waitOn = msg => {
        const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-queue-'));
        fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
        const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[333] };
        execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`, JSON.stringify({ ...msg, topic: 'cells' })], { env: cenv });
        const w = spawnSync(process.execPath, [BIN, 'wait'], { env: cenv, encoding: 'utf8', timeout: 15000 });
        fs.rmSync(copy, { recursive: true, force: true });
        return w.stdout + w.stderr;
      };
      let w = waitOn(ans1);
      assert(w.includes(`replying-to=${q1.id}`) && w.includes(`answers review-queue question ${q1.id} [skill 1.1]`) && w.includes('rubric: rubric one') && w.includes(`--grade-of ${ans1.id}`) && /2 held; none is on the learner's screen/.test(w), 'wait explains a queue answer: ' + w);
      // graded on its own; the thread's pending question is still the lesson one
      const g1 = run('Good.', '--track', 'b', '--grade', 'correct', '--grade-of', ans1.id);
      assert(g1.status === 0 && jl().find(e => e.kind === 'grade' && e.target === ans1.id)?.questionId === q1.id, g1.stderr + g1.stdout);
      assert(learn('pending', 'cells').includes(pb2.id), 'the lesson question of thread b is still open');

      // ---- the thread's question answered: the second queued one appears after that answer, with no reload
      const ansB2 = say({ kind: 'answer', text: 'my answer to lesson b2', track: 'b', replyTo: pb2.id });
      await page.waitFor(`document.querySelector('.msg.pending-q')?.dataset.id === '${q2.id}'`, { timeout: 4000 });
      u = await ui();
      // (the feedback on queued one was shown as posted: a's question, the only other one open, had been passed over twice by then, journal.js IGNORED)
      assert(u.ids.slice(-2).join() === [ansB2.id, q2.id].join() && u.tags.join() === 'Review,Review question' && u.box.includes('Queued-two QUESTION') && !u.thread.includes('Queued-three'), 'released by the answer, shown after it: ' + JSON.stringify({ ...u, thread: '', ids: u.ids.slice(-3) }));
      assert(await page.eval(`(() => { const m = document.querySelector('[id="m-${q2.id}"]'); return /intro, reworded/.test(m.innerText) && !m.querySelector('.badge-corrected, .corrected-line'); })()`), 'the question corrected while held reads as posted, unmarked');
      // a reload (or another device) shows the same conversation in the same order
      const order = u.ids.slice(-12).join();
      await open();
      u = await ui();
      assert(u.ids.slice(-12).join() === order && u.pend === q2.id && u.box.includes('Queued-two QUESTION') && !u.thread.includes('Queued-three') && /your turn/.test(u.tab), 'after a reload: ' + JSON.stringify({ ...u, thread: '', ids: u.ids.slice(-4) }));
      // the held one is in no other view either
      await page.nav(`${BASE}/#/cells/wiki/session/${q3.ts.slice(0, 10)}`, 900);
      assert(await page.eval(`document.querySelector('#center').innerText.includes('Queued-two') && !document.querySelector('#center').innerText.includes('Queued-three')`), 'the session page shows what was asked, not what is held');

      // ---- not staying: after sending in b the learner is taken to a (its question waits); b has the next one ready meanwhile
      await page.eval(`localStorage.removeItem('learn:trackStay:cells')`);
      await open();
      await page.click('#answerBox'); await page.type('answer to queued two');
      await page.key('Enter', { meta: true });
      await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'A'`, { timeout: 4000 });
      await page.waitFor(`document.querySelector('.track-tab.st-ready:not(.on) .track-letter')?.textContent === 'B'`, { timeout: 4000 });
      const ans2 = jl().filter(e => e.role === 'user').at(-1);
      assert((await sent())[0].replyTo === q2.id && ans2.replyTo === q2.id, 'answer two: ' + JSON.stringify(await sent()));
      w = waitOn(ans2);
      assert(/The learner already has the next one on screen \(0 more held\)\. Top it up/.test(w), 'wait says the next one is on screen and the queue runs low: ' + w);
      // (the review question this send showed is the queue's: not called a held reply of the tutor's as well)
      assert(!/your held repl/.test(w), 'a review question the send revealed is not a held reply: ' + w);
      await page.click('.track-tab:not(.on)');
      await page.waitFor(`document.querySelector('.msg.pending-q')?.dataset.id === '${q3.id}'`, { timeout: 4000 });
      u = await ui();
      assert(u.on === 'B' && /your turn/.test(u.tab) && !u.idle && u.ids.slice(-2).join() === [ans2.id, q3.id].join() && u.box.includes('Queued-three QUESTION'), 'thread b had the third question ready: ' + JSON.stringify({ ...u, thread: '', ids: u.ids.slice(-3) }));
      // skip closes a queued question too
      say({ kind: 'action', text: 'skip', track: 'b', replyTo: q3.id });
      await page.waitFor(`!document.querySelector('.msg.pending-q') && !document.querySelector('.queue-tag.open')`);
      { const pq = learn("pending", "cells"); assert(!/── review queue/.test(pq), "the queue is empty: " + pq); }

      // ---- nothing open in b, the learner writes a remark; a queued question arrives and is shown (nothing else is open: a's question
      // has been passed over by every answer since, journal.js IGNORED), but does not take the remark
      await page.click('#answerBox'); await page.type('a remark, not an answer'); await sleep(200);
      const top2 = (await ui()).top;
      const r4 = run(Q('Queued-four'), '--queue', '--expect', 'rubric four');
      assert(r4.status === 0 && /this one is on the learner's screen now/.test(r4.stdout), r4.stderr + r4.stdout);
      const q4 = jl().filter(e => e.queue).at(-1);
      await page.waitFor(`document.querySelector('#thread').innerText.includes('Queued-four QUESTION')`);
      u = await ui();
      assert(u.text === 'a remark, not an answer' && u.focus && !u.box && u.pend === null && u.top === top2 && u.pill && u.answerThis.join() === q4.id && u.on === 'B', 'a question shown while the learner writes a plain reply is not made its target: ' + JSON.stringify({ ...u, thread: '', ids: 0, top2 }));
      await page.key('Enter', { meta: true });
      // (taken to thread a, whose question waits; back in b the box, empty again, answers the open question)
      await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'A'`, { timeout: 4000 });
      await page.click('.track-tab:not(.on)');
      await page.waitFor(`document.querySelector('.msg.pending-q')?.dataset.id === '${q4.id}'`, { timeout: 4000 });
      assert(!('replyTo' in (await sent())[1]) && learn('pending', 'cells').includes(q4.id), 'the remark closed nothing: ' + JSON.stringify(await sent()));
      assert((await ui()).box.includes('Queued-four QUESTION'), 'with the box empty again it answers the open question');
      say({ kind: 'action', text: 'skip', track: 'b', replyTo: q4.id });
      await page.waitFor(`!document.querySelector('.msg.pending-q')`);

      // ---- the tutor folds the threads into one while the learner writes in b: the text comes along, the box keeps the focus
      await page.click('#answerBox'); await page.type('written in b, kept across the fold'); await sleep(200);
      learn('track', 'cells', 'close');
      await page.waitFor(`document.querySelector('#tracksBar').hidden`);
      u = await ui();
      assert(u.text === 'written in b, kept across the fold' && u.focus && u.thread.includes('Lesson-a QUESTION') && u.thread.includes('Queued-four QUESTION'), 'folding the threads keeps what was being written: ' + JSON.stringify({ ...u, thread: '', ids: 0 }));
      await page.eval(`(() => { const t = document.querySelector('#answerBox'); t.value = ''; t.dispatchEvent(new Event('input')); })()`);
    } finally {
      try { learn('track', 'cells', 'close'); } catch {}
      await page.eval(`for (const k of Object.keys(localStorage)) if (/^learn:(track|trackStay|draft|qpick)/.test(k) && k.includes('cells')) localStorage.removeItem(k);`);
    }
    assert(/cells: ok/.test(learn('check', 'cells')), 'check');
  });
  await test('review questions in one conversation (#166): the one box answers the review question on screen, with "Stay here" and after picking a thread with nothing open; the answer names it and the next held one appears; an answer sent with no question is named by wait and closed by its grade', async () => {
    const slug = 'qone', T = path.join(HOME, 'topics', slug);
    fs.cpSync(path.join(HOME, 'topics/cells'), T, { recursive: true });
    fs.rmSync(path.join(T, 'journal'), { recursive: true, force: true }); fs.mkdirSync(path.join(T, 'journal'));
    const run = (input, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', slug, ...a], { env: ENV, input, encoding: 'utf8' });
    const jl = () => fs.readdirSync(path.join(T, 'journal')).sort().flatMap(f => fs.readFileSync(path.join(T, 'journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    const Q = name => `${name} intro.\n\n:::question\n${name} QUESTION?\n:::`;
    const box = () => page.eval(`document.querySelector('#composer .box-q')?.innerText || ''`);
    // (every wait is on a condition, with the ceiling a machine busy with other test runs needs: 3-5 s ones ran out, #178)
    const answer = async (text, next) => {
      await page.click('#answerBox'); await page.type(text); await page.key('Enter', { meta: true });
      const a = await until(() => jl().find(e => e.role === 'user' && e.text === text), text, 60000);
      await page.waitFor(`!!document.querySelector('[id="m-${next}"]')`, { timeout: 30000 });   // (released by the answer: shown right after it)
      return a;
    };
    try {
      await until(async () => (await api('/api/topics')).some(t => t.slug === slug), 'the server lists the topic', 60000);
      learn('track', slug, 'open', 'Lesson', 'Review');
      // as on 12-04: thread a has nothing open, thread b runs on review questions prepared ahead
      for (const n of ['one', 'two', 'three', 'four']) assert(run(Q('Held-' + n), '--queue', '--expect', 'rubric ' + n).status === 0, 'queued ' + n);
      const qs = jl().filter(e => e.queue);
      // one box, one conversation (the defaults), "Stay here" on
      // (the app's own storage: the test before may have left the page elsewhere, about:blank has none)
      if (!(await page.eval('location.href')).startsWith(BASE)) await page.nav(`${BASE}/#/demo/learn`, 600);
      await page.eval(`localStorage.removeItem('learn:threadsView'); localStorage.removeItem('learn:oneBox'); localStorage['learn:trackStay:${slug}'] = 'true'; for (const k of Object.keys(localStorage)) if (/^learn:(draft|qpick):/.test(k) && k.includes('${slug}')) localStorage.removeItem(k);`);
      // (a fresh load: a page that booted before the topic existed keeps its old topic list, and a
      // change of hash alone left it on the topic it was on; it failed one full run in three)
      await page.nav('about:blank', 100);
      await page.nav(`${BASE}/#/${slug}/learn`, 1200);
      await page.waitFor(`import('/js/app.js').then(m => m.app.topic?.slug === '${slug}')`, { timeout: 30000 });
      // (what the page sends is written to the journal, not put in a tutor's inbox)
      await page.eval(`(() => { window.__sent = []; const of = window.fetch; window.fetch = async (u, o) => {
        if (!String(u).endsWith('/api/send')) return of(u, o);
        const b = JSON.parse(o.body); window.__sent.push(b); const { topic, cid, ...e } = b;
        const saved = await (await of('/api/append', { ...o, body: JSON.stringify({ topic, entries: [{ role: 'user', ...e }] }) })).json();
        return new Response(JSON.stringify(saved[0]), { status: 200, headers: { 'content-type': 'application/json' } }); }; })()`);
      await page.waitFor(`(document.querySelector('#composer .box-q')?.innerText || '').includes('Held-one QUESTION')`, { timeout: 30000 });
      const a1 = await answer('answer to held one', qs[1].id);
      // the send revealed the next one: the box answers it (it stood at "a reply in thread B", no question)
      await page.waitFor(`(document.querySelector('#composer .box-q')?.innerText || '').includes('Held-two QUESTION')`, { timeout: 30000 }).catch(async () => { throw new Error('the box does not answer the review question the send revealed: ' + JSON.stringify(await box())); });
      const a2 = await answer('answer to held two', qs[2].id);
      const sent = await page.eval(`window.__sent`);
      assert(sent[0].replyTo === qs[0].id && sent[1].replyTo === qs[1].id && a1.replyTo === qs[0].id && a2.replyTo === qs[1].id && a2.track === 'b', 'each answer names the review question it was typed under: ' + JSON.stringify(sent));
      assert(await page.eval(`document.querySelector('.track-tab.on .track-letter')?.textContent`) === 'B', 'stayed in b');
      assert(sent[0].stay === true && a1.stay === true, 'an answer with "Stay here" on says so (its reply is not held behind the other thread\'s question, #232): ' + JSON.stringify(sent[0]));
      assert((await box()).includes('Held-three QUESTION') && await page.eval(`document.querySelector('.msg.pending-q')?.dataset.id`) === qs[2].id, 'the next held one is in the box');

      // ---- the net: an answer that arrives with no question linked (the 12-04 entries had none)
      const loose = (await api('/api/append', { topic: slug, entries: [{ role: 'user', kind: 'answer', track: 'b', text: 'sent with no question linked' }] }))[0];
      await page.waitFor(`document.querySelector('#thread').innerText.includes('sent with no question linked')`, { timeout: 30000 });
      // `wait` (in a copy of the data: no tutor of this run takes the message) says which question it most likely answers
      const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-qone-'));
      try {
        fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
        const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[334] };
        execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`, JSON.stringify({ ...loose, topic: slug })], { env: cenv });
        const w = spawnSync(process.execPath, [BIN, 'wait'], { env: cenv, encoding: 'utf8', timeout: 15000 });
        const out = w.stdout + w.stderr;
        assert(!out.includes('replying-to=') && out.includes(`while review question ${qs[2].id} was the one open on the learner's screen in thread b`) && out.includes('rubric: rubric three') && out.includes(`--grade-of ${loose.id}`) && /1 held; the next is shown to the learner once your grade closes this one/.test(out), 'wait names the question on screen: ' + out);
      } finally { fs.rmSync(copy, { recursive: true, force: true }); }
      // its grade closes that question (it said "no open question … to close"), and the next held one appears
      const g = run('Right.', '--track', 'b', '--grade', 'correct', '--grade-of', loose.id);
      assert(g.status === 0 && g.stderr.includes(`closes review question ${qs[2].id}`) && jl().find(e => e.kind === 'grade' && e.target === loose.id)?.questionId === qs[2].id, g.stderr + g.stdout);
      await page.waitFor(`document.querySelector('.msg.pending-q')?.dataset.id === '${qs[3].id}'`, { timeout: 30000 });
      // an answer that named its question keeps it
      const g2 = run('Thanks.', '--track', 'b', '--grade', 'correct', '--grade-of', a2.id);
      assert(g2.status === 0 && jl().filter(e => e.kind === 'grade' && e.target === a2.id).pop()?.questionId === qs[1].id, 'a linked answer keeps its question: ' + g2.stderr);

      // ---- "Stay here" off, the learner picks thread B while nothing is open there; a review question then arrives: the box takes it
      await page.click('#answerBox'); await page.type('answer to held four'); await page.key('Enter', { meta: true });
      assert((await until(() => jl().find(e => e.role === 'user' && e.text === 'answer to held four'), 'answer four', 60000)).replyTo === qs[3].id, 'answer four', 60000);
      await page.waitFor(`!document.querySelector('.msg.pending-q')`, { timeout: 30000 });   // (the last held one: nothing is open in b now)
      await page.eval(`localStorage.removeItem('learn:trackStay:${slug}')`);
      await page.click('.track-tab:not(.on)'); await page.click('.track-tab:not(.on)');   // (to A and back to B: b has nothing open)
      assert(await page.eval(`document.querySelector('.track-tab.on .track-letter')?.textContent`) === 'B' && !(await box()), 'on b, a plain reply');
      assert(run(Q('Held-five'), '--queue', '--expect', 'rubric five').status === 0, 'queued five');
      const q5 = jl().filter(e => e.queue).at(-1);
      await page.waitFor(`(document.querySelector('#composer .box-q')?.innerText || '').includes('Held-five QUESTION')`, { timeout: 30000 });
      await page.click('#answerBox'); await page.type('answer to held five'); await page.key('Enter', { meta: true });
      const a5 = await until(() => jl().find(e => e.role === 'user' && e.text === 'answer to held five'), 'answer five', 60000);
      assert(a5.replyTo === q5.id, 'the answer names the question that arrived in the picked thread: ' + JSON.stringify(a5));
      assert(/qone: ok/.test(learn('check', slug)), 'check');
    } finally {
      await page.eval(`localStorage['learn:oneBox'] = 'false'; localStorage['learn:threadsView'] = '"tabs"'; for (const k of Object.keys(localStorage)) if (/^learn:(track|trackStay|draft|qpick)/.test(k) && k.includes('${slug}')) localStorage.removeItem(k); localStorage.removeItem('learn:topic')`).catch(() => {});
      fs.rmSync(T, { recursive: true, force: true });
      await until(async () => !(await api('/api/topics')).some(t => t.slug === slug), 'the topic is gone', 60000);
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });
  await test('held replies (#164, #170, #171): with two threads, a reply posted while the learner has a question open is held and shown right after their next send, in its thread, with its grade mark and what it grades; posted when nothing is open, in a burst, or in reply to a question of theirs (#176), it shows at once; a reload shows the same; one thread holds nothing', async () => {
    const slug = 'hold', T = path.join(HOME, 'topics', slug);
    fs.cpSync(path.join(HOME, 'topics/cells'), T, { recursive: true });
    fs.rmSync(path.join(T, 'journal'), { recursive: true, force: true }); fs.mkdirSync(path.join(T, 'journal'));
    const run = (input, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', slug, ...a], { env: ENV, input, encoding: 'utf8' });
    const jl = () => fs.readdirSync(path.join(T, 'journal')).sort().flatMap(f => fs.readFileSync(path.join(T, 'journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    const last = () => jl().filter(e => e.role === 'tutor' && e.kind === 'message').at(-1);
    const Q = name => `${name} intro.\n\n:::question\n${name} QUESTION?\n:::`;
    const ids = () => page.eval(`[...document.querySelectorAll('#thread .msg')].map(m => m.dataset.id)`);
    const has = id => page.eval(`!!document.querySelector('[id="m-${id}"]')`);
    const note = () => page.eval(`document.querySelector('.held-note')?.innerText || ''`);
    const box = () => page.eval(`document.querySelector('#composer .box-q')?.innerText || ''`);
    const open = async () => {
      await page.nav(`${BASE}/?load=${Date.now()}#/${slug}/learn`, 1200);   // (a full load: a new topic is not in a page loaded before it)
      // (what the page sends is written to the journal, not put in a tutor's inbox)
      await page.eval(`(() => { const of = window.fetch; window.fetch = async (u, o) => {
        if (!String(u).endsWith('/api/send')) return of(u, o);
        const { topic, cid, ...e } = JSON.parse(o.body);
        const saved = await (await of('/api/append', { ...o, body: JSON.stringify({ topic, entries: [{ role: 'user', ...e }] }) })).json();
        return new Response(JSON.stringify(saved[0]), { status: 200, headers: { 'content-type': 'application/json' } }); }; })()`);
    };
    const answer = async text => {
      await page.click('#answerBox'); await page.type(text); await page.key('Enter', { meta: true });
      return until(() => jl().find(e => e.role === 'user' && e.text === text), text);
    };
    try {
      await until(async () => (await api('/api/topics')).some(t => t.slug === slug), 'the server lists the topic');
      await page.eval(`localStorage.removeItem('learn:threadsView'); localStorage.removeItem('learn:oneBox'); for (const k of Object.keys(localStorage)) if (/^learn:(draft|qpick|track|trackStay):/.test(k) && k.includes('${slug}')) localStorage.removeItem(k);`);
      learn('track', slug, 'open', 'Lesson', 'Review');
      // ---- nothing open on the learner's screen: shown at once; a follow-up in the same thread a moment later goes with it
      const p1 = run(Q('A-one'), '--track', 'a', '--expect', 'ra1');
      assert(p1.status === 0 && /shown to the learner now/.test(p1.stdout), p1.stderr + p1.stdout);
      const qa1 = last();
      assert(qa1.hold === true && qa1.track === 'a', 'post marks a two-thread reply: ' + JSON.stringify(qa1));
      const p2 = run('And a drawing I forgot, for the same question.', '--track', 'a');
      assert(p2.status === 0 && /shown to the learner now/.test(p2.stdout), 'a burst in the same thread is not held behind the question its first message opened: ' + p2.stdout);
      const fa1 = last();
      // ---- the other thread's question, posted while A-one's is on screen: held
      const p3 = run(Q('B-one'), '--track', 'b', '--expect', 'rb1');
      assert(p3.status === 0 && /^held: the learner sees it right after their next send/m.test(p3.stdout) && p3.stdout.includes(qa1.id), 'post says it is held, and behind what: ' + p3.stdout);
      const qb1 = last();
      assert(/held reply, thread b: /.test(learn('pending', slug)) && /Held replies: 1/.test(learn('resume', slug)), 'pending and resume list it');
      await open();
      await page.waitFor(`(document.querySelector('#composer .box-q')?.innerText || '').includes('A-one QUESTION')`, { timeout: 5000 });
      assert(await has(qa1.id) && await has(fa1.id) && !await has(qb1.id) && /^A reply in thread B is ready: it appears when you send your next message/.test(await note()), 'B-one is held, said under the conversation: ' + await note());
      await page.shot('held-reply');
      // ---- the learner answers A-one: B-one appears right after the send, and the box goes to it
      const a1 = await answer('my answer to A-one');
      assert(a1.replyTo === qa1.id && a1.track === 'a', JSON.stringify(a1));
      await page.waitFor(`!!document.querySelector('[id="m-${qb1.id}"]') && !document.querySelector('.held-note')`, { timeout: 5000 });
      let I = await ids();
      assert(I.indexOf(qb1.id) === I.indexOf(a1.id) + 1, 'shown right after the send: ' + I.slice(-4));
      await page.waitFor(`(document.querySelector('#composer .box-q')?.innerText || '').includes('B-one QUESTION')`, { timeout: 3000 });
      assert(await page.eval(`document.querySelector('[id="m-${qb1.id}"] .thread-mark')?.textContent`) === 'B', 'in its thread');
      // ---- the grade of A-one with its feedback and the next A question comes while B-one is on screen: held, the mark too
      const p4 = run(`Right, and here is why.\n\n${Q('A-two')}`, '--track', 'a', '--grade', 'correct', '--grade-of', a1.id, '--expect', 'ra2');
      assert(p4.status === 0 && /^held:/m.test(p4.stdout), p4.stderr + p4.stdout);
      const qa2 = last(), g = jl().find(e => e.kind === 'grade' && e.target === a1.id);
      assert(g.hold && g.ts === qa2.ts, 'the grade goes with its message: ' + JSON.stringify(g));
      await page.waitFor(`/A reply in thread A is ready/.test(document.querySelector('.held-note')?.innerText || '')`, { timeout: 5000 });
      assert(!await has(qa2.id) && !await page.eval(`!!document.querySelector('[id="m-${a1.id}"] .badge[class*="verdict-"]')`) && (await box()).includes('B-one QUESTION'), 'the reply and its grade mark are held, the box stays on B-one');
      // `pending` does not offer the held question as open; a reload shows the same
      const pd = learn('pending', slug);
      assert(/── thread a: [^\n]*\n\(no pending question\)/.test(pd) && pd.includes(`held reply, thread a: ${qa2.id}`), 'pending: ' + pd);
      const before = await ids();
      await open();
      await page.waitFor(`!!document.querySelector('.held-note')`, { timeout: 5000 });
      assert((await ids()).join() === before.join() && !await has(qa2.id) && (await box()).includes('B-one QUESTION'), 'after a reload, the same: ' + JSON.stringify({ before: before.slice(-4), now: (await ids()).slice(-4) }));
      // ---- the learner answers B-one: A's reply appears right after that answer, with its mark, and says what it grades
      const b1 = await answer('my answer to B-one');
      assert(b1.replyTo === qb1.id && b1.track === 'b', JSON.stringify(b1));
      await page.waitFor(`!!document.querySelector('[id="m-${qa2.id}"]') && !!document.querySelector('[id="m-${a1.id}"] .verdict-correct')`, { timeout: 5000 });
      I = await ids();
      assert(I.indexOf(qa2.id) === I.indexOf(b1.id) + 1, 'right after the send that showed it: ' + I.slice(-4));
      const ctx = await page.eval(`document.querySelector('[id="m-${qa2.id}"] .grade-ctx')?.innerText || ''`);
      assert(/A-one QUESTION/.test(ctx) && /my answer to A-one/.test(ctx), 'its answer is not right above it: the question and the answer are shown with it: ' + ctx);
      assert(await page.eval(`document.querySelector('[id="m-${qa2.id}"] .thread-mark')?.textContent`) === 'A' && (await box()).includes('A-two QUESTION'), 'in thread A; the box goes to its question');
      await page.shot('held-reply-shown');
      // a reload: the same order
      const shownOrder = await ids();
      await open();
      await page.waitFor(`!!document.querySelector('[id="m-${qa2.id}"]')`, { timeout: 5000 });
      assert((await ids()).join() === shownOrder.join(), 'after a reload, the same order');
      // the wait is counted from when it could be seen: shown by the learner's own send, with B-one there to read, it was not felt
      const rows = JSON.parse(execFileSync(process.execPath, ['-e', `const S = require('./app/store'); console.log(JSON.stringify(require('./app/sysstats').replyWaits(S.readJournal(${JSON.stringify(slug)}))))`], { cwd: CODE, env: ENV, encoding: 'utf8' }));
      const w = rows.find(r => r.at === a1.ts);
      assert(w && Math.abs(w.s - (Date.parse(b1.ts) - Date.parse(a1.ts)) / 1000) < 0.01 && w.hidden, 'the reply to A-one counts from the send that showed it, hidden: ' + JSON.stringify(w));
      // ---- a question of theirs in B while A-two is open (#176): the reply to it comes at once, and post says why
      const ask = (await api('/api/append', { topic: slug, entries: [{ role: 'user', kind: 'ask', track: 'b', text: 'a question of mine in B' }] }))[0];
      const p6 = run('The answer to your question in B.', '--track', 'b');
      const rb = last();
      assert(p6.status === 0 && /^shown to the learner now \(it replies to their question/m.test(p6.stdout) && rb.replyTo === ask.id, 'the reply to an ask is not held by the other thread\'s question: ' + p6.stdout);
      await page.waitFor(`!!document.querySelector('[id="m-${rb.id}"]') && !document.querySelector('.held-note')`, { timeout: 5000 });
      assert((await box()).includes('A-two QUESTION'), 'the box stays on A-two');
      // ---- a reply held at the fold into one thread is shown there; with one thread nothing is held
      assert(/^held:/m.test(run('A note for later, in A.', '--track', 'a').stdout), 'held: A-two is on screen, and the last send was in B');
      const nb = last();
      learn('track', slug, 'close');
      await page.waitFor(`!!document.querySelector('[id="m-${nb.id}"]')`, { timeout: 5000 });
      const p5 = run(Q('One-thread'), '--expect', 'r1t');
      const q1t = last();
      assert(p5.status === 0 && !q1t.hold && !/held/.test(p5.stdout), 'one thread: no hold: ' + p5.stdout);
      await page.waitFor(`!!document.querySelector('[id="m-${q1t.id}"]') && !document.querySelector('.held-note')`, { timeout: 5000 });
      assert(/hold: ok/.test(learn('check', slug)), 'check');
    } finally {
      await page.eval(`localStorage['learn:oneBox'] = 'false'; localStorage['learn:threadsView'] = '"tabs"'; for (const k of Object.keys(localStorage)) if (/^learn:(track|trackStay|draft|qpick)/.test(k) && k.includes('${slug}')) localStorage.removeItem(k); localStorage.removeItem('learn:topic')`).catch(() => {});
      fs.rmSync(T, { recursive: true, force: true });
      await until(async () => !(await api('/api/topics')).some(t => t.slug === slug), 'the topic is gone');
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });
  await test('held replies, the replay (journal.js queueState): what the learner left in the thread they wrote in does not hold back the reply they wait for; the reply to an ask or a button is never held by the other thread (#175, #176); a question passed over twice holds nothing; a held question withdrawn is shown closed; "Show it now" shows; a review question queued before replies were held goes as it went', async () => {
    const code = "const S = require('./app/store'); let n = 0, s = 0; const id = () => 'h.' + (++n); const ts = () => '2026-01-01T00:' + String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s++ % 60).padStart(2, '0') + '.000Z';"
      + " const T = { id: id(), kind: 'tracks', open: true, ts: ts() };"
      + " const m = (track, x = {}) => ({ id: id(), ts: ts(), role: 'tutor', kind: 'message', track, hold: true, text: 'm', ...x }); const q = (t, x = {}) => m(t, { question: true, ...x });"
      + " const u = (track, kind, r) => ({ id: id(), ts: ts(), role: 'user', kind, track, ...(r ? { replyTo: r } : {}) });"
      + " const st = J => S.queueState(J); const out = {};"
      // an ask in a while a's question is open (nothing in b): the answer to it is not held
      + " { const qa = q('a'), ask = u('a', 'ask'), r = m('a', { ts: '2026-01-01T01:00:00.000Z' }); out.ask = st([T, qa, ask, r]).hidden.has(r.id); }"
      // b's question passed over by two answers in a: a's replies are no longer held behind it
      + " { const qb = q('b', { hold: undefined }), qa = q('a', { hold: undefined }), a1 = u('a', 'answer', qa.id), r1 = q('a', { ts: '2026-01-01T01:00:00.000Z' }), sh = { id: id(), ts: '2026-01-01T01:01:00.000Z', role: 'system', kind: 'tag', tag: 'reveal' }, a2 = { ...u('a', 'answer', r1.id), ts: '2026-01-01T01:02:00.000Z' }, r2 = m('a', { ts: '2026-01-01T01:10:00.000Z' });"
      + "   const J = [T, qb, qa, a1, r1]; out.once = st(J).hidden.has(r1.id); const k = st([...J, sh]); out.reveal = !k.hidden.has(r1.id) && k.after.get(r1.id) === sh.id; out.twice = st([...J, sh, a2, r2]).hidden.has(r2.id); }"
      // a held question withdrawn before it was shown: shown at the next send, not open
      + " { const qa = q('a', { hold: undefined }), hb = q('b'), w = { id: id(), ts: ts(), role: 'tutor', kind: 'withdraw', target: hb.id }, a = u('a', 'answer', qa.id); const J = [T, qa, hb, w, a]; out.withdrawn = [st(J).after.get(hb.id) === a.id, S.pendingQuestion(J, 'b')]; }"
      // a review question from before (no hold): shown at its post when its thread has nothing open, as it always was
      + " { const qa = q('a', { hold: undefined }), old = q('b', { queue: true, hold: undefined }), now = q('b', { queue: true }); out.legacy = [st([T, qa, old]).open.map(e => e.id).join() === old.id, st([T, qa, now]).held.length]; }"
      // a reply held while b's question was open, a --now note shown meanwhile, then a grade (held, with its feedback) closes b's question, the last one open:
      // the held reply stands after the grade, below the note, not back where it was posted (and so the live view draws it: it has an entry that showed it)
      // (x names no entry it replies to: a reply to the ask itself is shown at once, below)
      + " { const qa = q('a', { hold: undefined }), qb = q('b', { hold: undefined }), ask = u('a', 'ask'), x = m('a', { ts: '2026-01-01T02:00:00.000Z' }), y = m('a', { hold: undefined, ts: '2026-01-01T02:10:00.000Z' }),"
      + "   g = { id: id(), ts: '2026-01-01T02:20:00.000Z', role: 'tutor', kind: 'grade', track: 'b', target: ask.id, questionId: qb.id, verdict: 'correct', hold: true }, f = m('b', { ts: g.ts }); const J = [T, qa, qb, ask, x, y, g, f]; const s = st(J), o = S.shownOrder(J, s).map(e => e.id);"
      + "   out.byGrade = [s.hidden.size, s.after.get(x.id) === g.id, o.indexOf(x.id) > o.indexOf(y.id), o.indexOf(f.id) > o.indexOf(x.id)]; }"
      // #176: an ask in a while b's question is on screen: the reply to it comes at once, a follow-up in its burst too; a later message is held again; a reply to an answer is held as before
      + " { const qb = q('b', { hold: undefined }), ask = u('a', 'ask'), r = m('a', { replyTo: ask.id, ts: '2026-01-01T03:00:00.000Z' }), f = m('a', { replyTo: ask.id, ts: '2026-01-01T03:01:00.000Z' }), l = m('a', { replyTo: ask.id, ts: '2026-01-01T03:30:00.000Z' }),"
      + "   an = { ...u('a', 'answer'), ts: '2026-01-01T03:40:00.000Z' }, ra = m('a', { replyTo: an.id, ts: '2026-01-01T03:50:00.000Z' }); const s = st([T, qb, ask, r, f, l]), s2 = st([T, qb, ask, r, f, l, an, ra]); out.toAsk = [...[r, f, l].map(e => s.hidden.has(e.id)), s2.hidden.has(ra.id)].join(); }"
      // #175: a button pressed in a, the same send revealing a review question in b: the reply to the button comes at once, b's question stays on screen
      + " { const qa = q('a', { hold: undefined }), rq = q('b', { queue: true }), act = { ...u('a', 'action', qa.id), text: 'show progress' }, r = m('a', { replyTo: act.id, ts: '2026-01-01T04:00:00.000Z' }), g = { id: id(), ts: '2026-01-01T04:10:00.000Z', role: 'tutor', kind: 'grade', track: 'a', target: act.id, verdict: 'skipped', hold: true }, gm = m('a', { replyTo: act.id, ts: g.ts });"
      + "   const J = [T, qa, rq, act, r]; const s = st(J); out.toAction = [s.hidden.has(rq.id), s.after.get(rq.id) === act.id, s.hidden.has(r.id)].join();"
      + "   const J2 = [T, qa, rq, act, g, gm]; const s2 = st(J2); out.gradeToAction = [s2.hidden.has(g.id), s2.hidden.has(gm.id)].join(); }"
      // "skip" on a review question asks for nothing: the next one is what it brings, and the reply to the skip is held behind it
      + " { const q1 = q('b', { queue: true }), q2 = q('b', { queue: true }), sk = { ...u('b', 'action', q1.id), text: 'skip' }, r = m('b', { replyTo: sk.id, ts: '2026-01-01T05:00:00.000Z' }); const s = st([T, q1, q2, sk, r]); out.skip = [s.open.map(e => e.id).join() === q2.id, s.hidden.has(r.id)].join(); }"
      + " process.stdout.write(JSON.stringify(out));";
    const r = JSON.parse(execFileSync(process.execPath, ['-e', code], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(r.toAsk === 'false,false,true,true', 'the reply to an ask and its burst come at once with the other thread\'s question open; a later message, or a reply to an answer, is held (#176): ' + JSON.stringify(r));
    assert(r.toAction === 'false,true,false' && r.gradeToAction === 'false,false', 'the reply to a button comes at once though the same send showed a review question in b; with a grade, the two go together (#175): ' + JSON.stringify(r));
    assert(r.skip === 'true,true', '"skip" on a review question: the next one shows, the reply to the skip is held: ' + JSON.stringify(r));
    assert(r.byGrade.join() === '0,true,true,true', 'a reply released by a held grade that closed the last open question stands after it, below what was shown meanwhile: ' + JSON.stringify(r));
    assert(r.ask === false, 'a question of their own in the thread whose question stands open: its answer comes at once: ' + JSON.stringify(r));
    assert(r.once === true && r.reveal === true && r.twice === false, 'held behind b\'s question passed over once; "Show it now" shows it there; passed over twice it holds nothing: ' + JSON.stringify(r));
    assert(r.withdrawn[0] === true && r.withdrawn[1] === null, 'a withdrawn held question is shown at the send, and not open: ' + JSON.stringify(r));
    assert(r.legacy[0] === true && r.legacy[1] === 1, 'a queued question without hold goes as before; with hold it waits for a send: ' + JSON.stringify(r));
  });
  // The phone shows b alone, and a's desk question held b's reviews and replies back there (#220,
  // physics 12-09: "mobile button didnt work"); a correction of a question never shown showed
  // "Corrected" the first time it appeared (#214)
  await test('held replies on the phone (journal.js queueState): from the phone\'s note or its sends, only b\'s questions hold b back; a\'s desk question no longer does, until a send from the computer; corrections made while a question was held are not the learner\'s to see', async () => {
    const code = "const S = require('./app/store'); let n = 0, s = 0; const id = () => 'p.' + (++n); const ts = () => '2026-01-01T00:' + String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s++ % 60).padStart(2, '0') + '.000Z';"
      + " const T = { id: id(), kind: 'tracks', open: true, ts: ts() };"
      + " const m = (track, x = {}) => ({ id: id(), ts: ts(), role: 'tutor', kind: 'message', track, hold: true, text: 'm', ...x }); const q = (t, x = {}) => m(t, { question: true, ...x });"
      + " const u = (track, kind, r, x = {}) => ({ id: id(), ts: ts(), role: 'user', kind, track, ...(r ? { replyTo: r } : {}), ...x });"
      + " const tag = () => ({ id: id(), ts: ts(), role: 'system', kind: 'tag', tag: 'phone' });"
      + " const st = J => S.queueState(J); const ids = a => a.map(e => e.id).join(); const out = {};"
      // the phone opened while a's desk question is open: b's review, held behind it, comes at the note
      + " { const qa = q('a', { hold: undefined }), rq = q('b', { queue: true }), p = tag(); const s = st([T, qa, rq, p]); out.opened = [st([T, qa, rq]).held.length, ids(s.open) === rq.id, s.after.get(rq.id) === p.id, s.phone]; }"
      // #220: the phone's ask in b with a's question open: the reviews queued for it are on screen one at a time; an answer brings the next; its grade waits behind that one (b's own)
      + " { const qa = q('a', { hold: undefined }), ask = u('b', 'action', null, { via: 'phone', text: 'phone: review questions' }), r1 = q('b', { queue: true }), r2 = q('b', { queue: true }), an = u('b', 'answer', r1.id, { via: 'phone' }),"
      + "   g = { id: id(), ts: '2026-01-01T01:00:00.000Z', role: 'tutor', kind: 'grade', track: 'b', target: an.id, questionId: r1.id, verdict: 'correct', hold: true }, gm = m('b', { ts: g.ts, replyTo: an.id });"
      + "   const J = [T, qa, ask, r1, r2], s1 = st(J), s2 = st([...J, an, g, gm]); const desk = st([T, qa, { ...ask, via: undefined }, r1, r2]);"
      + "   out.ask = [ids(s1.open) === r1.id, s1.held.length, ids(s2.open) === r2.id, s2.hidden.has(gm.id), desk.open.length, desk.held.length]; }"
      // #211 on the phone: the reply to their answer that closed b's question is not held by a's question; at the desk it is (the box goes to the other thread's question)
      + " { const qa = q('a', { hold: undefined }), qb = q('b', { hold: undefined }), an = u('b', 'answer', qb.id), r = m('b', { replyTo: an.id, ts: '2026-01-01T02:00:00.000Z' });"
      + "   out.reply = [st([T, qa, qb, { ...an, via: 'phone' }, r]).hidden.has(r.id), st([T, qa, qb, an, r]).hidden.has(r.id)]; }"
      // back at the desk: a send from the computer ends it, and a's question holds b's review back again
      + " { const qa = q('a', { hold: undefined }), p = tag(), ask = u('a', 'ask'), r = m('a', { replyTo: ask.id }), qa2 = q('a'), rq = q('b', { queue: true }); const J = [T, qa, p, ask, r, qa2, rq];"
      + "   out.desk = [S.onPhoneNow([T, qa, p]), S.onPhoneNow(J), ids(st(J).held) === rq.id, ids(st([T, qa, p, { ...ask, via: 'phone' }, r, qa2, rq]).open) === rq.id]; }"
      // a key or click at the computer before any send there: the desk's note ends it too
      + " { const qa = q('a', { hold: undefined }), p = tag(), d = { id: id(), ts: ts(), role: 'system', kind: 'tag', tag: 'desk' }, rq = q('b', { queue: true }); out.deskTag = [S.onPhoneNow([T, qa, p, d]), ids(st([T, qa, p, d, rq]).held) === rq.id]; }"
      // #214: corrected while held, then once more after it was shown: only the second is theirs
      + " { const qa = q('a', { hold: undefined }), rq = q('b', { queue: true }), c = () => ({ id: id(), ts: ts(), role: 'tutor', kind: 'correction', target: rq.id, newText: 'x', note: 'Replaced with x' }); const c1 = c(), p = tag(), c2 = c();"
      + "   out.unseen = [st([T, qa, rq, c1]).unseen.get(rq.id), st([T, qa, rq, c1, p, c2]).unseen.get(rq.id), st([T, qa, rq, tag(), c()]).unseen.get(rq.id) || 0]; }"
      + " process.stdout.write(JSON.stringify(out));";
    const r = JSON.parse(execFileSync(process.execPath, ['-e', code], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(r.opened.join() === '1,true,true,true', 'opened on the phone: b\'s review held behind a\'s desk question comes at the note: ' + JSON.stringify(r));
    assert(r.ask.join() === 'true,1,true,true,0,2', 'the phone\'s ask: its reviews come one at a time though a\'s question is open (at the desk they wait); a grade waits behind b\'s next review: ' + JSON.stringify(r));
    assert(r.reply.join() === 'false,true', 'on the phone the reply to their answer comes at once; at the desk it waits for their next send: ' + JSON.stringify(r));
    assert(r.desk.join() === 'true,false,true,true' && r.deskTag.join() === 'false,true', 'a send from the computer, or the desk\'s note, ends the phone: ' + JSON.stringify(r));
    assert(r.unseen.join() === '1,1,0', 'corrections made while held are counted as unseen, later ones not: ' + JSON.stringify(r));
  });
  // #232: at the desk, the reply to an answer sent with "Stay here" on was held behind the other
  // thread's question, though the learner stayed in that thread waiting for it
  await test('held replies: the reply to an answer sent with "Stay here" is not held by the other thread\'s question, only by a review question the send showed in its own (#232)', async () => {
    const code = "const S = require('./app/store'); const Jm = require('./web/js/journal.js'); let n = 0, s = 0; const id = () => 'p.' + (++n); const ts = () => '2026-01-01T00:' + String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s++ % 60).padStart(2, '0') + '.000Z';"
      + " const T = { id: id(), kind: 'tracks', open: true, ts: ts() };"
      + " const m = (track, x = {}) => ({ id: id(), ts: ts(), role: 'tutor', kind: 'message', track, hold: true, text: 'm', ...x }); const q = (t, x = {}) => m(t, { question: true, ...x });"
      + " const u = (track, kind, r, x = {}) => ({ id: id(), ts: ts(), role: 'user', kind, track, ...(r ? { replyTo: r } : {}), ...x });"
      + " const out = {};"
      // #232: a's answer with stay, b's question open: the reply and its grade come at once; without stay both wait
      + " { const qa = q('a', { hold: undefined }), qb = q('b', { hold: undefined }), an = u('a', 'answer', qa.id, { stay: true }), g = { id: id(), ts: '2026-01-01T01:00:00.000Z', role: 'tutor', kind: 'grade', track: 'a', target: an.id, questionId: qa.id, verdict: 'correct', hold: true }, r = m('a', { ts: g.ts, replyTo: an.id });"
      + "   const later = m('a', { ts: '2026-01-01T02:00:00.000Z' }); const s1 = S.queueState([T, qa, qb, an, g, r, later]), s2 = S.queueState([T, qa, qb, { ...an, stay: undefined }, g, r]);"
      + "   out.stay = [s1.hidden.has(g.id), s1.hidden.has(r.id), s1.hidden.has(later.id), s2.hidden.has(g.id), s2.hidden.has(r.id)]; }"
      // ... but a review question the same send showed in its own thread is theirs to answer first: the reply waits behind it
      + " { const qa = q('a', { hold: undefined }), rq = q('a', { queue: true }), qb = q('b', { hold: undefined }), an = u('a', 'answer', qa.id, { stay: true }), r = m('a', { replyTo: an.id, ts: '2026-01-01T04:00:00.000Z' }); const s3 = S.queueState([T, qa, rq, qb, an, r]);"
      + "   out.stayOwn = [s3.open.map(e => e.id).join() === rq.id, s3.hidden.has(r.id)]; }"
      + " process.stdout.write(JSON.stringify(out));";
    const r = JSON.parse(execFileSync(process.execPath, ['-e', code], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(r.stayOwn.join() === 'true,true', '"Stay here", a review shown in the same thread by the send: the reply waits behind it: ' + JSON.stringify(r));
    assert(r.stay.join() === 'false,false,true,true,true', '"Stay here": the reply to the answer and its grade come at once, a later message waits; without it both wait: ' + JSON.stringify(r));
  });
  // #239: the phone is noted in the journal only at its first touch (a glance released b's held replies
  // at the desk), but the phone shows b as if noted from the start
  await test('held replies: the phone shows b as if noted before the journal says so, what that releases at the end; noted, nothing is added (#239)', async () => {
    const code = "const S = require('./app/store'); const Jm = require('./web/js/journal.js'); let n = 0, s = 0; const id = () => 'p.' + (++n); const ts = () => '2026-01-01T00:' + String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s++ % 60).padStart(2, '0') + '.000Z';"
      + " const T = { id: id(), kind: 'tracks', open: true, ts: ts() };"
      + " const m = (track, x = {}) => ({ id: id(), ts: ts(), role: 'tutor', kind: 'message', track, hold: true, text: 'm', ...x }); const q = (t, x = {}) => m(t, { question: true, ...x });"
      + " const u = (track, kind, r, x = {}) => ({ id: id(), ts: ts(), role: 'user', kind, track, ...(r ? { replyTo: r } : {}), ...x });"
      + " const out = {};"
      // #239: at the desk, a's question holding b's reply back: the phone's own view shows it, at the end; the journal's does not; with the journal's note nothing is added
      + " { const qa = q('a', { hold: undefined }), qb = q('b', { hold: undefined }), an = u('b', 'answer', qb.id), r = m('b', { replyTo: an.id, ts: '2026-01-01T03:00:00.000Z' }), J = [T, qa, qb, an, r], P = Jm.phoneHere(J);"
      + "   const sp = S.queueState(P), ord = S.shownOrder(J, sp).map(e => e.id); const tagged = [...J, { id: id(), ts: ts(), role: 'system', kind: 'tag', tag: 'phone' }];"
      + "   out.here = [S.queueState(J).hidden.has(r.id), P.length === J.length + 1, sp.hidden.has(r.id), ord.at(-1) === r.id, ord.length === J.length, Jm.phoneHere(tagged) === tagged]; }"
      + " process.stdout.write(JSON.stringify(out));";
    const r = JSON.parse(execFileSync(process.execPath, ['-e', code], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(r.here.join() === 'true,true,false,true,true,true', 'the phone\'s own view: the held reply shows, at the end; the journal\'s view holds it: ' + JSON.stringify(r));
  });
  // #233: an answer that was only a remark, tagged as one by `question reopen`
  await test('a remark-tagged answer reads as an ask, and its question is open again (#233)', async () => {
    const code = "const S = require('./app/store'); const Jm = require('./web/js/journal.js'); let n = 0, s = 0; const id = () => 'p.' + (++n); const ts = () => '2026-01-01T00:' + String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s++ % 60).padStart(2, '0') + '.000Z';"
      + " const T = { id: id(), kind: 'tracks', open: true, ts: ts() };"
      + " const m = (track, x = {}) => ({ id: id(), ts: ts(), role: 'tutor', kind: 'message', track, hold: true, text: 'm', ...x }); const q = (t, x = {}) => m(t, { question: true, ...x });"
      + " const u = (track, kind, r, x = {}) => ({ id: id(), ts: ts(), role: 'user', kind, track, ...(r ? { replyTo: r } : {}), ...x });"
      + " const out = {};"
      // #233: an answer tagged as a remark: an ask, its question open again; the tag applied twice changes nothing
      + " { const qa = q('a', { hold: undefined }), an = u('a', 'answer', qa.id, { text: 'I already answered that' }), tg = { id: id(), ts: ts(), role: 'tutor', kind: 'tag', tag: 'remark', ids: [an.id] };"
      + "   const before = S.pendingQuestion([T, qa, { ...an }], 'a'); const J = S.applyCorrections([T, qa, an, tg]); S.applyCorrections(J);"
      + "   out.remark = [before, an.kind, an.replyTo || null, an.remarkOn === qa.id, S.pendingQuestion(J, 'a')?.id === qa.id, S.metaIds(J).has(tg.id)]; }"
      // what the learner was shown between the remark and its tag stays shown where it was (b's reply, read already); from the tag on
      // the question is open again: it holds b's next reply, and the reply to the remark is not held
      + " { const qa = q('a', { hold: undefined }), qb = q('b', { hold: undefined }), an = u('a', 'answer', qa.id, { text: 'see above' }), ab = u('b', 'answer', qb.id), rb = m('b', { replyTo: ab.id });"
      + "   const J0 = [T, qa, qb, an, ab, rb], seen = S.queueState(J0).hidden.has(rb.id);"
      + "   const tg = { id: id(), ts: ts(), role: 'tutor', kind: 'tag', tag: 'remark', ids: [an.id] }, ra = m('a', { replyTo: an.id }), qb2 = q('b', { hold: undefined }), ab2 = u('b', 'answer', qb2.id), rb2 = m('b', { replyTo: ab2.id });"
      + "   const J = S.applyCorrections([...J0, tg, ra, qb2, ab2, rb2]), qs = S.queueState(J);"
      + "   const moved = x => qs.hidden.has(x.id) || qs.after.has(x.id); out.replay = [seen, moved(rb), moved(ra), qs.hidden.has(rb2.id)]; }"
      + " process.stdout.write(JSON.stringify(out));";
    const r = JSON.parse(execFileSync(process.execPath, ['-e', code], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(r.remark.join() === ',ask,,true,true,true', 'a remark-tagged answer reads as an ask, its question open again: ' + JSON.stringify(r));
    assert(r.replay.join() === 'false,false,false,true', 'the tag changes what comes after it, not what the learner was shown before it: ' + JSON.stringify(r));
  });
  // #240: the server read only the last two day files for the phone's state, the browser the whole journal
  await test('the phone\'s state on the server: day files are read back until one decides (#240)', async () => {
    // #240: the phone's note three day files back, two days of nothing since: the server reads back to it
    const T2 = path.join(HOME, 'topics/phonedays');
    fs.cpSync(path.join(HOME, 'topics/cells'), T2, { recursive: true });
    fs.rmSync(path.join(T2, 'journal'), { recursive: true, force: true }); fs.mkdirSync(path.join(T2, 'journal'));
    const day = (d, es) => fs.writeFileSync(path.join(T2, 'journal', `2026-03-0${d}.jsonl`), es.map(e => JSON.stringify({ ts: `2026-03-0${d}T10:00:00.000Z`, ...e })).join('\n') + '\n');
    try {
      day(1, [{ id: '2026-03-01.1', role: 'user', kind: 'ask', text: 'from the desk' }, { id: '2026-03-01.2', role: 'system', kind: 'tag', tag: 'phone' }]);
      day(2, [{ id: '2026-03-02.1', role: 'tutor', kind: 'message', text: 'a reply' }]);
      day(3, [{ id: '2026-03-03.1', role: 'tutor', kind: 'message', text: 'another' }]);
      const on = () => execFileSync(process.execPath, ['-e', `process.stdout.write(String(require('./app/store').onPhoneIn('phonedays')))`], { env: ENV, cwd: CODE, encoding: 'utf8' });
      assert(on() === 'true', 'the phone\'s note three files back decides: ' + on());
      day(2, [{ id: '2026-03-02.1', role: 'user', kind: 'ask', text: 'desk again' }]);
      assert(on() === 'false', 'a send from the computer after it decides: ' + on());
      // the desk's key with the journal at the desk already: nothing noted (the server agrees with the browser)
      const r2 = await api('/api/desk', { topic: 'phonedays' });
      assert(r2.marked === false, 'the desk is not noted when the journal has them at the desk: ' + JSON.stringify(r2));
    } finally { fs.rmSync(T2, { recursive: true, force: true }); }
  });
  await test('a long conversation: a jump to an old message (a search hit) draws a window around it, not every message since; it fills in as the learner scrolls, both ways; what arrives meanwhile is offered, and "Go to the latest" goes there', async () => {
    const T = path.join(HOME, 'topics/longread');
    fs.cpSync(path.join(HOME, 'topics/cells'), T, { recursive: true });
    fs.rmSync(path.join(T, 'journal'), { recursive: true, force: true }); fs.mkdirSync(path.join(T, 'journal'));
    const J = [];
    for (let i = 0; i < 400; i++) {
      const id = `2026-02-03.${i + 1}`, ts = `2026-02-03T${String(8 + Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00.000Z`;
      J.push(i % 2 ? { id, ts, role: 'tutor', kind: 'message', text: `Reply ${i}: the lesson goes on.\n\n` + `Paragraph about step ${i}, long enough to take a few lines on the page. `.repeat(3) }
        : { id, ts, role: 'user', kind: 'ask', text: `Question ${i}: what comes next?` });
    }
    fs.writeFileSync(path.join(T, 'journal', '2026-02-03.jsonl'), J.map(e => JSON.stringify(e)).join('\n') + '\n');
    const count = () => page.eval(`document.querySelectorAll('#thread > .msg').length`);
    const target = J[100].id;
    try {
      await until(async () => (await api('/api/topics')).some(t => t.slug === 'longread'), 'the server lists the topic');
      await page.nav(`${BASE}/?long#/longread/learn`, 1500);
      await page.waitFor(`document.querySelectorAll('#thread > .msg').length === 60 && !document.querySelector('#thread > .later')`, { timeout: 8000 });
      // the jump (search's Enter goes to this address): the message and a page around it, two bars
      await page.eval(`location.hash = '#/longread/learn/m/${target}'`);
      await page.waitFor(`document.getElementById('m-${target}')?.classList.contains('flash')`, { timeout: 5000 });
      const w = await page.eval(`({ n: document.querySelectorAll('#thread > .msg').length, first: document.querySelector('#thread > .msg').id, last: [...document.querySelectorAll('#thread > .msg')].pop().id,
        earlier: !!document.querySelector('#thread > .earlier'), later: document.querySelector('#thread > .later')?.innerText.replace(/\\s+/g, ' ') })`);
      assert(w.n <= 61 && w.first === 'm-' + J[70].id && w.last === 'm-' + J[130].id && w.earlier && /Show 60 later messages/.test(w.later) && /Go to the latest/.test(w.later), 'the window: ' + JSON.stringify(w));
      await sleep(900);
      await page.shot('window-around-hit');
      // scrolling down by hand fills in below; up, above; the message being read stays put
      const at = () => page.eval(`Math.round(document.getElementById('m-${J[129].id}').getBoundingClientRect().top)`);
      await page.eval(`(() => { const sc = document.querySelector('#threadScroll'); sc.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 })); sc.scrollTop = sc.scrollHeight - sc.clientHeight - document.getElementById('m-${J[129].id}').offsetHeight; })()`);
      await page.waitFor(`document.querySelectorAll('#thread > .msg').length === 121`, { timeout: 3000 });
      const y0 = await at(); await sleep(300);
      assert(Math.abs(await at() - y0) <= 1, 'the message being read moved when the window grew below');
      await page.eval(`(() => { const sc = document.querySelector('#threadScroll'); sc.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 })); sc.scrollTop = 0; })()`);
      await page.waitFor(`document.querySelectorAll('#thread > .msg').length === 181 && document.querySelector('#thread > .msg').id === 'm-${J[10].id}'`, { timeout: 3000 });
      // a message that arrives meanwhile is not drawn at the end of the window: the pill leads to it, and so does "Go to the latest"
      execFileSync(process.execPath, [BIN, 'post', '--topic', 'longread', '--force'], { env: ENV, stdio: 'pipe', input: 'A message from the end of the conversation.', encoding: 'utf8' });
      const late = lastTutor('longread').id;
      await page.waitFor(`!!document.querySelector('.newpill')`, { timeout: 5000 });
      assert(!(await page.eval(`!!document.getElementById('m-${late}')`)) && /Show 60 later messages/.test(await page.eval(`document.querySelector('#thread > .later').innerText`)), 'drawn at the end of the window');
      await page.click('.newpill');
      await page.waitFor(`!!document.getElementById('m-${late}') && !document.querySelector('#thread > .later') && document.querySelectorAll('#thread > .msg').length <= 61`, { timeout: 3000 });
      // the same through "Go to the latest"
      await page.eval(`location.hash = '#/longread/learn/m/${J[40].id}'`);
      await page.waitFor(`!!document.querySelector('#thread > .later') && !!document.getElementById('m-${J[40].id}')`, { timeout: 3000 });
      await page.eval(`[...document.querySelectorAll('#thread > .later button')].pop().click()`);
      await page.waitFor(`!document.querySelector('#thread > .later') && !!document.getElementById('m-${late}')`, { timeout: 3000 });
      await sleep(300);
      assert(await page.eval(`(() => { const sc = document.querySelector('#threadScroll'); return sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80; })()`), 'not at the end');
    } finally {
      fs.rmSync(T, { recursive: true, force: true });
      await page.eval(`localStorage.removeItem('learn:topic')`).catch(() => {});
      await until(async () => !(await api('/api/topics')).some(t => t.slug === 'longread'), 'the topic is gone');
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });
  await test('leaving Learn for the wiki or another topic and coming back lands where the learner was reading, not at the bottom; a reply that came meanwhile is shown from its start (read to the end) or offered by the pill; a link to a message still goes to it', async () => {
    const T = path.join(HOME, 'topics/placeback');
    fs.cpSync(path.join(HOME, 'topics/cells'), T, { recursive: true });
    fs.rmSync(path.join(T, 'journal'), { recursive: true, force: true }); fs.mkdirSync(path.join(T, 'journal'));
    const J = [];
    for (let i = 0; i < 40; i++) {
      const id = `2026-02-04.${i + 1}`, ts = `2026-02-04T09:${String(i).padStart(2, '0')}:00.000Z`;
      J.push(i % 2 ? { id, ts, role: 'tutor', kind: 'message', text: `Reply ${i}.\n\n` + `A paragraph of reply ${i}, long enough to take a few lines on the page. `.repeat(4) }
        : { id, ts, role: 'user', kind: 'ask', text: `Question ${i}?` });
    }
    fs.writeFileSync(path.join(T, 'journal', '2026-02-04.jsonl'), J.map(e => JSON.stringify(e)).join('\n') + '\n');
    const view = v => page.eval(`location.hash = '#/placeback/${v}'`);
    const top = () => page.eval(`(() => { const sc = document.querySelector('#threadScroll'), t = sc.getBoundingClientRect().top; const m = [...document.querySelectorAll('#thread > .msg')].find(m => m.getBoundingClientRect().bottom > t + 1); return m && { id: m.id, off: Math.round(m.getBoundingClientRect().top - t) }; })()`);
    const post = text => execFileSync(process.execPath, [BIN, 'post', '--topic', 'placeback', '--force'], { env: ENV, stdio: 'pipe', input: text, encoding: 'utf8' });
    try {
      await until(async () => (await api('/api/topics')).some(t => t.slug === 'placeback'), 'the server lists the topic');
      await page.nav(`${BASE}/?place#/placeback/learn`, 1500);
      await page.waitFor(`document.querySelectorAll('#thread > .msg').length === 40`, { timeout: 8000 });
      await page.eval(`(() => { const sc = document.querySelector('#threadScroll'); sc.scrollTop += document.getElementById('m-${J[15].id}').getBoundingClientRect().top - sc.getBoundingClientRect().top; })()`);
      await sleep(300);
      const before = await top();
      assert(before?.id === 'm-' + J[15].id, 'placed: ' + JSON.stringify(before));
      // to the wiki and back with the Learn button: the same message at the same height
      await view('wiki'); await page.waitFor(`document.body.dataset.view === 'wiki'`, { timeout: 3000 });
      await view('learn'); await page.waitFor(`document.body.dataset.view === 'learn' && !!document.getElementById('m-${J[15].id}')`, { timeout: 3000 });
      await sleep(400);
      const after = await top();
      assert(after?.id === before.id && Math.abs(after.off - before.off) <= 2, 'back from the wiki: ' + JSON.stringify({ before, after }));
      // a reply that came while they were on the map: they come back to their place, the pill leads to it
      await view('map'); await page.waitFor(`document.body.dataset.view === 'map'`, { timeout: 3000 });
      post('A reply that came while the learner looked at the map.');
      const r1 = lastTutor('placeback').id;
      await sleep(600);
      await view('learn'); await page.waitFor(`document.body.dataset.view === 'learn' && !!document.getElementById('m-${r1}')`, { timeout: 3000 });
      await sleep(400);
      const again = await top();
      assert(again?.id === before.id && Math.abs(again.off - before.off) <= 2 && await page.eval(`!!document.querySelector('.newpill')`), 'back with something new: ' + JSON.stringify({ before, again }));
      await page.click('.newpill'); await sleep(900);
      // read to the end, away to another topic, a reply comes: back, it is shown from its start
      await page.eval(`(() => { const sc = document.querySelector('#threadScroll'); sc.scrollTop = sc.scrollHeight; })()`); await sleep(300);
      await page.eval(`location.hash = '#/demo/learn'`); await page.waitFor(`document.querySelector('#topicSel').value === 'demo'`, { timeout: 4000 });
      post('Another reply, long enough to be read from its start.\n\n' + 'Its paragraph. '.repeat(200));
      const r2 = lastTutor('placeback').id;
      await sleep(600);
      await view('learn'); await page.waitFor(`!!document.getElementById('m-${r2}')`, { timeout: 4000 });
      await sleep(500);
      const r2top = await page.eval(`Math.round(document.getElementById('m-${r2}').getBoundingClientRect().top - document.querySelector('#threadScroll').getBoundingClientRect().top)`);
      assert(r2top >= 0 && r2top < 40, 'the new reply is not shown from its start: ' + r2top);
      // a link from elsewhere still goes to its message, not to the place
      await view('wiki'); await page.waitFor(`document.body.dataset.view === 'wiki'`, { timeout: 3000 });
      await page.eval(`location.hash = '#/placeback/learn/m/${J[3].id}'`);
      await page.waitFor(`document.getElementById('m-${J[3].id}')?.classList.contains('flash')`, { timeout: 4000 });
    } finally {
      fs.rmSync(T, { recursive: true, force: true });
      await page.eval(`localStorage.removeItem('learn:topic')`).catch(() => {});
      await until(async () => !(await api('/api/topics')).some(t => t.slug === 'placeback'), 'the topic is gone');
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });
  await test('a reload into new UI code comes back to the paragraph being read, in the thread being read, not to an old message link in the address; another tab switching threads does not move this one', async () => {
    const postT = (track, text) => execFileSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--track', track], { env: ENV, stdio: 'pipe', input: text, encoding: 'utf8' });
    learn('track', 'cells', 'open', 'Reload lesson', 'Reload side');
    try {
      postT('b', 'A short message in the second thread.');
      const inB = lastTutor('cells').id;
      for (const n of [1, 2, 3]) postT('a', [`Lesson part ${n}.`, ...Array.from({ length: 40 }, (_, i) => `\nPart ${n}, paragraph ${i + 1}.`)].join('\n'));
      // the address holds a link to the message in B (a click on it, earlier); the learner then went to A
      await page.nav(`${BASE}/#/cells/learn/m/${inB}`, 1500);
      await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'B'`, { timeout: 4000 });
      await page.click('.track-tab:not(.on)');
      await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'A'`, { timeout: 3000 });
      await page.eval(`(() => { const sc = document.querySelector('#threadScroll'); const p = [...document.querySelectorAll('#thread .msg-body > p')].find(p => /Part 2, paragraph 17\./.test(p.textContent)); sc.scrollTop += p.getBoundingClientRect().top - sc.getBoundingClientRect().top - 30; })()`);
      await sleep(400);
      const where = () => page.eval(`(() => { const sc = document.querySelector('#threadScroll'), t = sc.getBoundingClientRect().top;
        const p = [...document.querySelectorAll('#thread .msg-body > p')].find(p => p.getBoundingClientRect().bottom > t + 1); return p && { text: p.textContent, off: Math.round(p.getBoundingClientRect().top - t) }; })()`);
      const before = await where();
      assert(/Part 2, paragraph 1[5-8]\./.test(before?.text), "not placed: " + JSON.stringify(before));
      // another tab of the app switches to B (it writes the shared store): this page stays in A
      await page.eval(`localStorage['learn:track:cells'] = '"b"'`);
      postT('a', 'A short note in A.');   // (any redraw)
      await sleep(800);
      assert(await page.eval(`document.querySelector('.track-tab.on .track-letter')?.textContent`) === 'A', 'another tab switched this one');
      await page.eval(`localStorage['learn:track:cells'] = '"a"'`);
      const b0 = await where();
      const css = path.join(CODE, 'web', 'tree.css');
      fs.appendFileSync(css, '\n');
      await page.waitFor(`!document.querySelector('#reloadBtn').hidden`, { timeout: 4000 });
      fs.writeFileSync(css, fs.readFileSync(css, 'utf8').replace(/\n$/, ''));
      await sleep(900);   // (the restore's own signal, before the reload: see 'UI code change')
      await page.eval(`window.__notReloaded = 1`);
      await page.click('#reloadBtn');
      await page.waitFor(`!window.__notReloaded && document.querySelector('.track-tab.on') && document.querySelector('#thread .msg')`, { timeout: 5000 });
      await sleep(900);
      assert(await page.eval(`document.querySelector('.track-tab.on .track-letter')?.textContent`) === 'A', 'the reload switched to the thread of the link in the address');
      const after = await where();
      assert(after?.text === b0.text && Math.abs(after.off - b0.off) <= 2, 'not the same place after the reload: ' + JSON.stringify([b0, after]));
    } finally { learn('track', 'cells', 'close'); }
  });
  await test('question withdraw: an open question nobody will answer is closed without a new one; the review question held behind it comes through; the message says "withdrawn"; one that is not open is refused', async () => {
    const postB = (text, ...a) => execFileSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--track', 'b', ...a], { env: ENV, stdio: 'pipe', input: text, encoding: 'utf8' });
    learn('track', 'cells', 'open', 'Withdraw lesson', 'Withdraw review');
    try {
      postB('Withdraw probe intro.\n\n:::question\nWITHDRAW-ME: what does a ribosome read?\n:::');
      const q = lastTutor('cells').id;
      postB('Held intro.\n\n:::question\nHELD-REVIEW: name one organelle with its own DNA.\n:::', '--queue', '--expect', 'mitochondria');
      const held = lastTutor('cells').id;
      assert(/HELD-REVIEW[\s\S]*held/.test(learn('pending', 'cells')) || /held/.test(learn('pending', 'cells')), 'the review question is held behind the open one: ' + learn('pending', 'cells'));
      await page.nav(`${BASE}/#/cells/learn/m/${q}`, 1500);
      await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'B' && document.querySelector('[id="m-${q}"].pending-q') && !document.querySelector('[id="m-${held}"]')`, { timeout: 4000 });
      const out = learn('question', 'withdraw', 'cells', q, '--note', 'passed over for two days');
      assert(new RegExp(`withdrawn ${q.replace('.', '\\.')}`).test(out) && new RegExp(`next review question is on screen now: ${held.replace('.', '\\.')}`).test(out), out);
      const pend = learn('pending', 'cells');
      assert(!pend.includes('WITHDRAW-ME') && /shown to the learner now[\s\S]*HELD-REVIEW/.test(pend), 'pending after the withdrawal: ' + pend);
      await page.waitFor(`document.querySelector('[id="m-${q}"] .badge-withdrawn') && !document.querySelector('[id="m-${q}"].pending-q') && document.querySelector('[id="m-${held}"]')`, { timeout: 5000 });
      assert(/passed over for two days/.test(await page.eval(`document.querySelector('[id="m-${q}"] .badge-withdrawn').title`)), 'the note is on the mark');
      await page.shot('question-withdrawn');
      // not open any more, not a question, or already withdrawn: refused
      const again = spawnSync(process.execPath, [BIN, 'question', 'withdraw', 'cells', q], { env: ENV, encoding: 'utf8' });
      assert(again.status !== 0 && /already withdrawn/.test(again.stderr), again.stderr);
      postB('Not a question.');
      const plain = spawnSync(process.execPath, [BIN, 'question', 'withdraw', '--topic', 'cells', lastTutor('cells').id], { env: ENV, encoding: 'utf8' });
      assert(plain.status !== 0 && /not a question/.test(plain.stderr), plain.stderr);
      // the replay: a withdrawn ordinary question is not pending; a withdrawn held one is never shown
      const r = execFileSync(process.execPath, ['-e', `const S = require('./app/store'); const T = { id: 'w.0', kind: 'tracks', open: true };
        const q1 = { id: 'w.1', role: 'tutor', kind: 'message', question: true, track: 'b' }, h1 = { id: 'w.2', role: 'tutor', kind: 'message', question: true, queue: true, track: 'b' }, h2 = { id: 'w.3', role: 'tutor', kind: 'message', question: true, queue: true, track: 'b' };
        const J = [T, q1, h1, h2, { id: 'w.4', kind: 'withdraw', target: 'w.2', track: 'b' }, { id: 'w.5', kind: 'withdraw', target: 'w.1', track: 'b' }]; const s = S.queueState(J);
        console.log(JSON.stringify([S.pendingQuestion(J, 'b'), s.open.map(e => e.id), s.hidden.has('w.2'), s.after.get('w.3')]))`], { env: ENV, cwd: CODE, encoding: 'utf8' });
      assert(r.trim() === JSON.stringify([null, ['w.3'], true, 'w.5']), 'replay: ' + r);
    } finally { learn('track', 'cells', 'close'); }
  });
  // #233: "I already answered that" sent from the answer box closed the question, and nothing reopened it
  await test('question reopen: an answer that was only a remark reads as one, and its question is back in the box; one still open, a graded answer, or one the learner answered past is refused', async () => {
    const post = (text, ...a) => execFileSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--force', ...a], { env: ENV, stdio: 'pipe', input: text, encoding: 'utf8' });
    const fail = (...a) => spawnSync(process.execPath, [BIN, 'question', 'reopen', ...a], { env: ENV, encoding: 'utf8' });
    post('Reopen probe.\n\n:::question\nREOPEN-ME: what does a ribosome make?\n:::', '--expect', 'proteins');
    const q = lastTutor('cells').id;
    let reopened = false;
    try {
      const still = fail('cells', q);
      assert(still.status !== 0 && /it is open/.test(still.stderr), 'an open question: ' + still.stderr);
      const a = await api('/api/send', { topic: 'cells', kind: 'answer', text: 'I already answered that above. FAKE-NEVER', replyTo: q });
      assert(!/REOPEN-ME/.test(learn('pending', 'cells')), 'the remark closed it');
      await page.nav(`${BASE}/#/cells/learn`, 1500);
      await page.waitFor(`!/REOPEN-ME/.test(document.querySelector('#composer .box-q')?.innerText || '')`, { timeout: 4000 });
      const out = learn('question', 'reopen', 'cells', a.id, '--note', 'a remark, not an answer');
      reopened = true;
      assert(new RegExp(`reopened ${q.replace('.', '\\.')}`).test(out) && /answer box again/.test(out), out);
      assert(/REOPEN-ME/.test(learn('pending', 'cells')), 'pending: ' + learn('pending', 'cells'));
      await page.waitFor(`/REOPEN-ME/.test(document.querySelector('#composer .box-q')?.innerText || '') && !!document.querySelector('[id="m-${q}"].pending-q')`, { timeout: 5000 });
      const tag = lastTutor('cells');
      assert(tag.kind === 'tag' && tag.tag === 'remark' && tag.ids[0] === a.id, 'the entry: ' + JSON.stringify(tag));
      await page.shot('question-reopened');
      // the remark is no answer to grade: post --grade before a real answer is refused (it would close the question again)
      const early = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--force', '--grade', 'correct'], { env: ENV, input: 'Still open.', encoding: 'utf8' });
      assert(early.status !== 0 && /is a remark/.test(early.stderr) && /REOPEN-ME/.test(learn('pending', 'cells')), 'a grade before a real answer: ' + early.stderr);
      // answered for real, graded: refused; a later answer past a closed one: refused
      await api('/api/send', { topic: 'cells', kind: 'answer', text: 'Proteins. FAKE-NEVER', replyTo: q });
      post('Right.', '--grade', 'correct');
      reopened = false;
      const graded = fail('cells', q);
      assert(graded.status !== 0 && /graded/.test(graded.stderr), 'a graded answer: ' + graded.stderr);
      post(':::question\nREOPEN-TWO: and where?\n:::', '--expect', 'ribosomes');
      const q2 = lastTutor('cells').id;
      const a2 = await api('/api/send', { topic: 'cells', kind: 'answer', text: 'see above FAKE-NEVER', replyTo: q2 });
      post(':::question\nREOPEN-THREE: one more?\n:::', '--expect', 'anything');
      await api('/api/send', { topic: 'cells', kind: 'answer', text: 'yes FAKE-NEVER', replyTo: lastTutor('cells').id });
      const past = fail('cells', a2.id);
      assert(past.status !== 0 && /answered since/.test(past.stderr), 'answered past: ' + past.stderr);
    } finally { if (reopened) learn('question', 'withdraw', 'cells', q); }
  });
  await test('a draft begun for a question the tutor then withdraws stays with it: marked withdrawn, sent with replyTo that question (wait says so), the other open question left open; one click moves it to the open question instead', async () => {
    const postB = (text, ...a) => execFileSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--track', 'b', ...a], { env: ENV, stdio: 'pipe', input: text, encoding: 'utf8' });
    const J = () => fs.readdirSync(path.join(HOME, 'topics/cells/journal')).sort().flatMap(f => fs.readFileSync(path.join(HOME, 'topics/cells/journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    learn('track', 'cells', 'open', 'Draft lesson', 'Draft review');
    try {
      postB('Draft probe.\n\n:::question\nWD-DRAFT-Q: what does a lysosome hold?\n:::');
      const q = lastTutor('cells').id;
      postB('Held.\n\n:::question\nWD-HELD: name a membrane-bound organelle.\n:::', '--queue', '--expect', 'any one');
      const held = lastTutor('cells').id;
      await page.nav(`${BASE}/#/cells/learn/m/${q}`, 1500);
      await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'B' && document.querySelector('[id="m-${q}"].pending-q') && document.querySelector('#answerBox')`, { timeout: 4000 });
      await page.click('#answerBox'); await page.type('enzymes, half an answer');
      learn('question', 'withdraw', 'cells', q, '--note', 'moved on');
      const box = await page.waitFor(`(() => { const n = document.querySelector('#composer .q-withdrawn-note'); return n && document.querySelector('[id="m-${held}"]') && { note: n.innerText, q: document.querySelector('#composer .box-q')?.innerText || '',
        text: document.querySelector('#answerBox').value, focus: document.activeElement?.id, move: !!document.querySelector('#qwMove') }; })()`, { timeout: 5000 });
      assert(/withdrawn/.test(box.note) && /moved on/.test(box.note) && /WD-DRAFT-Q/.test(box.q) && !/WD-HELD/.test(box.q) && box.text === 'enzymes, half an answer' && box.focus === 'answerBox' && box.move, 'the draft stays with the withdrawn question: ' + JSON.stringify(box));
      await page.shot('draft-withdrawn-dark');
      await page.dark(false); await sleep(250); await page.shot('draft-withdrawn-light'); await page.dark(true);
      const n0 = J().length;
      await page.click('#composer .send-btn', 800);
      const sent = await until(() => J().slice(n0).find(e => e.role === 'user' && e.kind === 'answer'), 'the answer saved');
      assert(sent.replyTo === q && sent.text === 'enzymes, half an answer', 'sent to the withdrawn question: ' + JSON.stringify(sent));
      assert(/WD-HELD/.test(learn('pending', 'cells')), 'the open review question is still open: ' + learn('pending', 'cells'));
      // what the tutor's wait says about it (on a copy, so the running fake tutor is not involved)
      const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-wd-'));
      try {
        fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
        const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[343], LEARN_SESSION: 'wd-session' };
        fs.mkdirSync(path.join(copy, 'state'), { recursive: true });
        fs.writeFileSync(path.join(copy, 'state/session.json'), JSON.stringify({ id: 'wd-session', topic: 'cells', kind: 'fresh', startedAt: new Date(Date.now() - 600e3).toISOString(), launcherPid: 0 }));
        execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`, JSON.stringify({ ...sent, topic: 'cells' })], { env: cenv });
        const w = spawnSync(process.execPath, [BIN, 'wait'], { env: cenv, encoding: 'utf8', timeout: 20000 });
        assert(new RegExp(`answers ${q.replace('.', '\\.')}, a question you withdrew`).test(w.stdout), 'wait: ' + w.stdout + w.stderr);
      } finally { fs.rmSync(copy, { recursive: true, force: true }); }
      // again, and this time the learner moves the draft to the open question
      postB('Another.\n\n:::question\nWD-SECOND: and a peroxisome?\n:::');
      const q2 = lastTutor('cells').id;
      // (the send may have taken the view to the thread the tutor answers in: come back to b, as the learner would)
      await page.nav(`${BASE}/#/cells/learn/m/${q2}`, 1500);
      await page.waitFor(`document.querySelector('[id="m-${q2}"]')`, { timeout: 5000 });
      await page.eval(`(() => { const b = [...document.querySelectorAll('#composer .q-pick')].find(x => x.dataset.q === '${q2}'); if (b) b.click(); })()`);
      await page.click('#answerBox'); await page.type('second draft');
      learn('question', 'withdraw', 'cells', q2);
      await page.waitFor(`document.querySelector('#composer .q-withdrawn-note') && /WD-SECOND/.test(document.querySelector('#composer .box-q')?.innerText || '')`, { timeout: 5000 });
      await page.click('#qwMove', 500);
      const moved = await page.waitFor(`!document.querySelector('#composer .q-withdrawn-note') && { q: document.querySelector('#composer .box-q')?.innerText || '', text: document.querySelector('#answerBox').value }`, { timeout: 3000 });
      assert(/WD-HELD/.test(moved.q) && moved.text === 'second draft', 'moved to the open question, text kept: ' + JSON.stringify(moved));
      await page.eval(`(() => { const t = document.querySelector('#answerBox'); t.value = ''; t.dispatchEvent(new Event('input')); })()`);
    } finally { learn('track', 'cells', 'close'); }
  });
  await test('viz-check: draws a message\'s viz blocks headless in both themes, reports hidden, overlapping, cut-off, unreadable and tiny text, saves PNGs; post reminds', async () => {
    const vc = (...a) => spawnSync(process.execPath, [BIN, 'viz-check', ...a], { env: ENV, encoding: 'utf8' });
    const bad = path.join(HOME, 'bad-drawing.md');
    fs.writeFileSync(bad, ['A drawing.', '', '```viz js', `const svg = d3.select(el).append('svg').attr('viewBox', '0 0 400 160').attr('width', '100%').style('max-width', '400px');`,
      `svg.append('text').attr('x', 20).attr('y', 40).attr('fill', 'var(--fg)').text('helicase');`, `svg.append('text').attr('x', 40).attr('y', 43).attr('fill', 'var(--fg)').text('primase');`,
      `svg.append('text').attr('x', 200).attr('y', 100).attr('fill', 'var(--fg)').text('covered label');`, `svg.append('rect').attr('x', 190).attr('y', 80).attr('width', 130).attr('height', 30).attr('fill', 'steelblue');`,
      `svg.append('text').attr('x', 350).attr('y', 140).attr('fill', 'var(--fg)').text('runs off the edge here');`, `svg.append('text').attr('x', 20).attr('y', 140).attr('fill', 'var(--fg)').attr('font-size', 6).text('tiny');`,
      // a label that begins 1.5px left of the edge loses its first letter on screen; one that ends flush with the edge is whole (same line of the message: the line numbers below stay)
      `svg.append('text').attr('x', 20).attr('y', 90).attr('fill', 'black').text('fixed black');` + ` svg.append('text').attr('x', 90).attr('y', 20).attr('text-anchor', 'end').attr('textLength', 91.5).attr('fill', 'var(--fg)').text('one letter lost');`
        + ` svg.append('text').attr('x', 400).attr('y', 20).attr('text-anchor', 'end').attr('textLength', 80).attr('fill', 'var(--fg)').text('flush right');`
        + ` svg.append('text').attr('transform', 'rotate(-90)').attr('x', -150).attr('y', 9.5).attr('font-size', 12).attr('fill', 'var(--fg)').text('turned axis');`, '```', '', '```viz bars', '{ items: [{ label: "A", value: 3 }, { label: "B", value: 5 }] }', '```', '',
      // text lost at the left: beside the viewBox of an svg drawn wider than it (shows at this width, cut in a narrower column), and past an inner svg's viewport; overflow: visible is left alone
      '```viz js', `const wide = d3.select(el).append('svg').attr('viewBox', '0 0 400 60').attr('width', '100%').attr('height', 60);`,
      `wide.append('text').attr('x', 60).attr('y', 30).attr('text-anchor', 'end').attr('fill', 'var(--fg)').text('beside the viewBox');`, `wide.append('text').attr('x', 200).attr('y', 30).attr('fill', 'var(--fg)').text('inside it');`,
      `const outer = d3.select(el).append('svg').attr('viewBox', '0 0 400 80').attr('width', '100%').style('max-width', '400px');`, `const inner = outer.append('svg').attr('x', 100).attr('y', 10).attr('width', 200).attr('height', 60);`,
      `inner.append('text').attr('x', 30).attr('y', 30).attr('text-anchor', 'end').attr('fill', 'var(--fg)').text('past the inner svg');`, `inner.append('text').attr('x', 100).attr('y', 50).attr('fill', 'var(--fg)').text('within');`,
      `const open = d3.select(el).append('svg').attr('viewBox', '0 0 400 50').attr('width', '100%').style('max-width', '400px').style('overflow', 'visible');`,
      `open.append('text').attr('x', 20).attr('y', 30).attr('text-anchor', 'end').attr('fill', 'var(--fg)').text('overflow shown');`, '```', '',
      // HTML text that wraps: a bold run over two lines and the words after it on its last line do not overlap; two spans placed on each other do
      '```viz js', `const para = ctx.h('div', { style: { width: '220px', color: 'var(--fg)' } });`,
      `para.innerHTML = 'It starts with <b>a bold run of words that is long enough to wrap onto a second line</b> <i>then italic</i> <span>and a span</span>';`,
      `const pile = ctx.h('div', { style: { position: 'relative', height: '40px', color: 'var(--fg)' } });`,
      `pile.innerHTML = '<span style="position:absolute;left:0;top:0">stacked words</span><span style="position:absolute;left:8px;top:3px">on each other</span>';`, `el.append(para, pile);`, '```', ''].join('\n'));
    const r = vc('cells', bad);
    assert(r.status === 1, 'exit 1 on problems: ' + r.stderr + r.stdout);
    for (const want of [/4 drawings/, /#1 viz js \(line 3\)/, /hidden text: "covered label"/, /overlapping text: "helicase" and "primase"/, /text cut off: "runs off the edge here"/, /text cut off: "one letter lost" runs \d+px past the edge/, /#1 viz js \(line 3\): 6 problem/, /tiny text: "tiny"/,
      /unreadable text: "fixed black".*\(dark theme only\)/, /#2 viz bars \(line 14\): ok/,
      /#3 viz js \(line 18\): 2 problem/, /text cut off: "beside the viewBox" lies \d+px outside the svg's viewBox \(0 0 400 60\)/, /text cut off: "past the inner svg" runs \d+px past the edge/,
      /#4 viz js \(line 30\): 1 problem/, /overlapping text: "stacked words" and "on each other"/]) assert(want.test(r.stdout), `missing ${want} in:\n${r.stdout}`);
    assert(!/a bold run/.test(r.stdout), 'wrapped inline text is not an overlap: ' + r.stdout);
    const dir = path.join(HOME, 'state', 'viz-check', 'bad-drawing');
    for (const f of ['1-light.png', '1-dark.png', '2-light.png', 'message-dark.png']) assert(fs.statSync(path.join(dir, f)).size > 1000, 'no PNG ' + f);
    fs.mkdirSync(OUT, { recursive: true }); fs.copyFileSync(path.join(dir, '1-light.png'), path.join(OUT, 'viz-check-1-light.png'));
    // a posted message, by id: post reminds, a clean drawing passes; nothing to check is said so
    const good = 'A flow.\n\n```viz js\nconst svg = d3.select(el).append("svg").attr("viewBox", "0 0 300 60").attr("width", "100%").style("max-width", "300px");\nsvg.append("text").attr("x", 20).attr("y", 30).attr("fill", "var(--fg)").text("a clear label");\n```';
    const p = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells'], { env: ENV, input: good, encoding: 'utf8' });
    const id = (p.stdout.match(/posted message (\S+)/) || [])[1];
    assert(p.status === 0 && id && p.stdout.includes(`bin/learn viz-check ${id}`), 'post reminds to check the drawing: ' + p.stdout + p.stderr);
    const ok = vc('cells', id);
    assert(ok.status === 0 && /nothing measurable is wrong/.test(ok.stdout) && /look at the PNGs/.test(ok.stdout), ok.stdout + ok.stderr);
    assert(/\(and once at 640px\)/.test(ok.stdout) && /· in the picture: 1 label, 3 words/.test(ok.stdout), 'the numbers are always there: ' + ok.stdout);
    const none = spawnSync(process.execPath, [BIN, 'viz-check', '-'], { env: ENV, input: 'just prose', encoding: 'utf8' });
    assert(none.status === 0 && /no viz blocks/.test(none.stdout), none.stdout + none.stderr);
    // how busy a picture is: its labels (each wording once) and their words, not its caption; over the line a warning, not a problem
    const WORDS = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega'.split(' ');
    const busyMd = n => ['```viz js', `const svg = d3.select(el).append('svg').attr('viewBox', '0 0 760 400').attr('width', '100%').style('max-width', '760px');`,
      `const W = ${JSON.stringify(WORDS)};`,
      `for (let i = 0; i < ${n}; i++) svg.append('text').attr('x', 20 + (i % 4) * 185).attr('y', 24 + Math.floor(i / 4) * 30).attr('fill', 'var(--fg)').attr('font-size', 13).text(W[i % 24] + ' ' + W[(i * 7 + 3) % 24] + ' no ' + i);`,
      `for (let i = 0; i < 6; i++) svg.append('text').attr('x', 30 + i * 40).attr('y', 390).attr('fill', 'var(--fg)').attr('font-size', 13).text('K⁺');`,
      `el.append(ctx.md('A caption of several words that is prose and is **not** counted as a label.', 'viz-caption'));`, '```', ''].join('\n');
    const calm = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', '-'], { env: ENV, input: busyMd(12), encoding: 'utf8' });
    assert(calm.status === 0 && /· in the picture: 13 labels, 49 words/.test(calm.stdout) && !/⚠/.test(calm.stdout), 'twelve labels and one repeated six times: ' + calm.stdout + calm.stderr);
    const crowd = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', '-'], { env: ENV, input: busyMd(44), encoding: 'utf8' });
    assert(crowd.status === 0 && /nothing measurable is wrong; 1 busy \(a warning, below\)/.test(crowd.stdout) && /⚠ busy: 45 labels, 177 words in one picture \(the line is 40 labels or 200 words\)[^\n]*slower than prose[^\n]*not a refusal/.test(crowd.stdout), 'a busy picture is warned about, and passes: ' + crowd.stdout + crowd.stderr);
    // one id on two elements of a drawing (ctx.uid gives the same id for the same name): the second gradient would wear the first's colours
    const twin = ['```viz js', `const svg = d3.select(el).append('svg').attr('viewBox', '0 0 300 80').attr('width', '100%').style('max-width', '300px');`,
      `for (const [i, c] of ['crimson', 'teal'].entries()) { const g = svg.append('defs').append('linearGradient').attr('id', ctx.uid('grad')); g.append('stop').attr('offset', 0).attr('stop-color', c); g.append('stop').attr('offset', 1).attr('stop-color', 'gold');`,
      `  svg.append('rect').attr('x', 10 + i * 140).attr('y', 10).attr('width', 120).attr('height', 50).attr('fill', 'url(#' + ctx.uid('grad') + ')'); }`,
      `svg.append('defs').append('clipPath').attr('id', ctx.uid('one')).append('rect').attr('width', 300).attr('height', 80);`, '```', ''].join('\n');
    const dup = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', '-'], { env: ENV, input: twin, encoding: 'utf8' });
    assert(dup.status === 1 && /#1 viz js \(line 1\): 1 problem/.test(dup.stdout) && /one id twice: id "grad-v\d+" is on 2 elements \(<linearGradient>\)[^\n]*ctx\.uid\(name\) gives the same id/.test(dup.stdout), 'a duplicate id is caught: ' + dup.stdout + dup.stderr);
    // what goes wrong only in the narrow column (side panels open) is found by the second look, and said to be from there
    const squeeze = ['```viz js', `const row = ctx.h('div', { style: { position: 'relative', height: '30px', color: 'var(--fg)' } });`,
      `row.innerHTML = '<span style="position:absolute;left:0;top:0">a label on the left side</span><span style="position:absolute;right:0;top:0;width:420px">and one that it meets when the column is narrow</span>';`, `el.append(row);`, '```', ''].join('\n');
    const slim = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', '-'], { env: ENV, input: squeeze, encoding: 'utf8' });
    assert(slim.status === 1 && /overlapping text: "a label on the left side" and "and one that it meets[^\n]*\(only at 640px wide: the column with the side panels open\)/.test(slim.stdout) && /1-narrow-dark\.png/.test(slim.stdout), 'the narrow column is checked too: ' + slim.stdout + slim.stderr);
    assert(fs.statSync(path.join(HOME, 'state', 'viz-check', 'stdin', 'message-narrow-dark.png')).size > 500, 'the narrow sheet is saved');
    const wideOnly = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', '-', '--narrow', '0'], { env: ENV, input: squeeze, encoding: 'utf8' });
    assert(wideOnly.status === 0 && !/640px/.test(wideOnly.stdout), '--narrow 0 switches the second look off: ' + wideOnly.stdout + wideOnly.stderr);
    // labels drawn over a filled backdrop are on it, not under it: in a phone's column (a 760 viewBox drawn at
    // about 0.4) the hit area of a short number is narrower than its box, and points at its edge reach the
    // backdrop behind; every axis number was "partly hidden under <rect>" there (#194). A shape drawn after
    // a label still hides it.
    const backdrop = ['```viz js', `const svg = d3.select(el).append('svg').attr('viewBox', '0 0 760 300').attr('width', '100%').style('max-width', '760px');`,
      `svg.append('rect').attr('width', 760).attr('height', 300).attr('rx', 6).attr('fill', 'var(--well)');`,
      `for (let i = 0; i <= 8; i++) svg.append('text').attr('x', 60).attr('y', 260 - i * 28).attr('text-anchor', 'end').attr('font-size', 12).attr('fill', 'var(--muted)').text(String(i * 2));`,
      `for (let i = 0; i <= 8; i++) svg.append('text').attr('x', 80 + i * 80).attr('y', 285).attr('text-anchor', 'middle').attr('font-size', 12).attr('fill', 'var(--muted)').text(String(i * 5));`,
      `svg.append('text').attr('x', 300).attr('y', 120).attr('font-size', 14).attr('fill', 'var(--fg)').text('under a lid');`, `svg.append('rect').attr('x', 290).attr('y', 100).attr('width', 120).attr('height', 30).attr('fill', 'steelblue');`, '```', ''].join('\n');
    const phoneCol = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', '-', '--narrow', '390'], { env: ENV, input: backdrop, encoding: 'utf8' });
    assert(/hidden text: "under a lid"/.test(phoneCol.stdout) && /#1 viz js \(line 1\): 1 problem/.test(phoneCol.stdout) && /\(and once at 390px\)/.test(phoneCol.stdout), 'numbers on a backdrop at a phone\'s width are not hidden; a lid drawn over a label is: ' + phoneCol.stdout + phoneCol.stderr);
    assert(vc('cells', '2020-01-01.1').status === 1, 'an unknown message is an error');
    // text on a shape filled with a color-mix (Chrome computes it as color(srgb …), or oklab(…) for a mix in oklab) is
    // compared with that fill, not with what lies behind the shape: dark on a light mix reads, pale on it does not
    const mix = path.join(HOME, 'mixed-fill.md');
    fs.writeFileSync(mix, ['```viz js', `const svg = d3.select(el).append('svg').attr('viewBox', '0 0 400 200').attr('width', '100%').style('max-width', '400px');`,
      `svg.append('rect').attr('width', 400).attr('height', 200).attr('fill', '#101820');`,
      ...[['srgb', '#10202e', 'dark on a mixed fill'], ['oklab', '#10202e', 'dark on an oklab mix'], ['srgb', '#f6e08a', 'pale on a mixed fill']].flatMap(([space, ink, words], i) => [
        `svg.append('rect').attr('x', 20).attr('y', ${20 + 60 * i}).attr('width', 360).attr('height', 40).attr('fill', 'color-mix(in ${space}, #f4d35e 80%, white)');`,
        `svg.append('text').attr('x', 40).attr('y', ${46 + 60 * i}).attr('fill', '${ink}').text('${words}');`]), '```', ''].join('\n'));
    const mx = vc('cells', mix);
    assert(mx.status === 1 && /#1 viz js \(line 1\): 1 problem/.test(mx.stdout) && /unreadable text: "pale on a mixed fill"[^\n]*\)$/m.test(mx.stdout) && !/"dark on/.test(mx.stdout), 'text is measured against a color-mix fill: ' + mx.stdout + mx.stderr);
    // a long page with an image far below the fold (the app loads images lazily): the check still ends
    fs.writeFileSync(path.join(HOME, 'lazy-fig.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    learn('image', 'cells', path.join(HOME, 'lazy-fig.png'), '--author', 'Me', '--license', 'CC0');
    const long = path.join(HOME, 'long-page.md');
    fs.writeFileSync(long, good + '\n\n' + Array.from({ length: 150 }, (_, i) => `Paragraph ${i} of a long page.`).join('\n\n') + '\n\n![far down](media:lazy-fig.png)\n');
    const lg = vc('cells', long);
    assert(lg.status === 0 && /nothing measurable is wrong/.test(lg.stdout) && !/had not loaded/.test(lg.stdout), 'long page with an image far down: ' + lg.stdout + lg.stderr);
    // a drawing that never returns: the check gives up with a message and a non-zero exit, and leaves no Chrome behind
    const loop = path.join(HOME, 'loop-drawing.md');
    fs.writeFileSync(loop, '```viz js\nfor (;;) {}\n```\n');
    const t0 = Date.now();
    const hung = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', loop], { env: { ...ENV, LEARN_VIZ_DEADLINE: '6' }, encoding: 'utf8', timeout: 60000 });
    assert(hung.status === 1 && /gave up after 6 s/.test(hung.stderr + hung.stdout) && Date.now() - t0 < 30000, `a hanging drawing ends the check with a message (${Date.now() - t0} ms, status ${hung.status}): ` + hung.stdout + hung.stderr);
    assert(/the page started drawing and stopped answering before its first frame, while Chrome itself still answered/.test(hung.stderr) && !/first try|fresh Chrome/.test(hung.stderr + hung.stdout), 'a drawing that loops from its start is the drawing\'s, not drawn again: ' + hung.stderr);
    // Chrome itself dying (killed under load) is not the drawing's fault: drawn again once in a fresh Chrome, and said;
    // twice in a row is an error that names both
    const goodFile = path.join(HOME, 'good-drawing.md');
    fs.writeFileSync(goodFile, good + '\n');
    const killed = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', goodFile], { env: { ...ENV, LEARN_VIZ_TEST_KILL: '1' }, encoding: 'utf8', timeout: 120000 });
    assert(killed.status === 0 && /^\(headless Chrome failed on the first try \([^\n]*(exited|went away)[^\n]*\); drawn again in a fresh Chrome\)$/m.test(killed.stdout) && /nothing measurable is wrong/.test(killed.stdout), 'a Chrome that dies is replaced once: ' + killed.stdout + killed.stderr);
    const twice = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', goodFile], { env: { ...ENV, LEARN_VIZ_TEST_KILL: '2' }, encoding: 'utf8', timeout: 120000 });
    assert(twice.status !== 0 && /a first try had failed in Chrome too: /.test(twice.stderr + twice.stdout), 'twice is an error: ' + twice.stdout + twice.stderr);
    // nor is a Chrome that never got going: the deadline came before the page had its drawings (here the check
    // page is never served), so no drawing code had run: drawn again once, and said (a full run, 12-04, #163)
    const held = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', goodFile], { env: { ...ENV, LEARN_VIZ_TEST_HOLD: '1' }, encoding: 'utf8', timeout: 120000 });
    assert(held.status === 0 && /^\(headless Chrome failed on the first try \(viz-check gave up after 6 s, before the drawing had started \(the check page was asked for and never got as far as asking for its drawings\)[^\n]*; drawn again in a fresh Chrome\)$/m.test(held.stdout) && /nothing measurable is wrong/.test(held.stdout), 'a Chrome that never got going is replaced once: ' + held.stdout + held.stderr);
    // a prepared visual that comes late (a busy machine) is waited for: the page gave up on it after about 10 s and
    // the check measured an empty box with a frame, "ok" (#177). The checker's load limit is what decides.
    const lateFile = path.join(HOME, 'late-visual.md');
    fs.writeFileSync(lateFile, 'A prepared visual.\n\n![](visual:ball-crosses?step=2)\n');
    const late = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', lateFile, '--narrow', '0'], { env: { ...ENV, LEARN_VIZ_TEST_SLOW: '16000', LEARN_VIZ_LOAD: '60' }, encoding: 'utf8', timeout: 240000 });
    assert(late.status === 0 && /nothing measurable is wrong/.test(late.stdout) && /in the picture: [1-9]\d* labels/.test(late.stdout) && !/finished loading/.test(late.stdout), `a late visual is waited for (status ${late.status}, signal ${late.signal}): ` + late.stdout + late.stderr);
    // a drawing that draws its first frame and then loops: the page is silent while Chrome answers, so it is the
    // drawing's, said once, not drawn again in a fresh Chrome (which only doubled the wait)
    const later = path.join(HOME, 'later-loop-drawing.md');
    fs.writeFileSync(later, '```viz js\nel.textContent = "first frame";\nconst t = setInterval(() => { if (window.__done) { clearInterval(t); setTimeout(() => { for (;;) {} }, 400); } }, 50);\n```\n');
    const t1 = Date.now();
    const looped = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', later], { env: { ...ENV, LEARN_VIZ_DEADLINE: '25' }, encoding: 'utf8', timeout: 120000 });
    const lo = looped.stdout + looped.stderr;
    assert(looped.status === 1 && /stopped answering while Chrome itself still answered/.test(lo) && !/first try|fresh Chrome/.test(lo) && Date.now() - t1 < 60000, `a drawing that loops after drawing is reported as the drawing's, not retried (${Date.now() - t1} ms): ` + lo);
  });
  await test('prepared visuals: listed, found, asked for; embedded with one line and stepped through in the UI; post refuses an unknown one; check renders every step; ready needs a fresh check', async () => {
    // (how a run ended goes with what it printed: one failed once with nothing on stdout, and nothing said whether it was killed, #177)
    const run = (...a) => { const r = spawnSync(process.execPath, [BIN, ...a], { env: ENV, encoding: 'utf8' }); if (r.status !== 0) r.stderr += `\n[bin/learn ${a.slice(0, 4).join(' ')}… ended: status ${r.status}, signal ${r.signal}${r.error ? ', ' + r.error.message : ''}]`; return r; };
    const post = input => spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells'], { env: ENV, input, encoding: 'utf8' });
    const list = learn('visuals', 'cells');
    assert(/1 ready/.test(list) && list.includes('ball-crosses  [1.1]') && list.includes('![caption](visual:ball-crosses)') && /use: +a synthetic test fixture/.test(list), list);
    assert(learn('visuals', 'cells', 'find', 'gate', 'wall').includes('ball-crosses') && /no visual matches/.test(learn('visuals', 'cells', 'find', 'ribosome')), 'find');
    // the queue: a tutor asks in one line
    assert(/queued for the visuals job/.test(learn('visuals', 'cells', 'want', 'a gate that opens and closes', '--skill', '1.2', '--ref', '2026-01-01.1')), 'want');
    const reqs = fs.readFileSync(path.join(HOME, 'topics/cells/visuals/requests.md'), 'utf8');
    assert(/^- \[ \] \d{4}-\d\d-\d\d \(1\.2 · msg 2026-01-01\.1\): a gate that opens and closes$/m.test(reqs), reqs);
    assert(learn('visuals', 'cells').includes('a gate that opens and closes'), 'the list shows what is wanted');
    assert(/- visuals: 1 ready, 0 draft, 1 wanted by tutors/.test(learn('away', '--snapshot')), 'the planner sees it');
    const res = learn('resume', 'cells');
    assert(/## Prepared visuals/.test(res) && res.includes('ball-crosses') && res.includes('visuals want'), 'resume lists them');
    // one line in a message; an unknown name is refused like a missing image
    const bad = post('Look.\n\n![x](visual:no-such-thing)\n');
    assert(bad.status !== 0 && /no such prepared visual/.test(bad.stderr + bad.stdout), 'unknown visual refused: ' + bad.stdout + bad.stderr);
    const ok = post('Watch the ball.\n\n![Where does it end up?](visual:ball-crosses?step=2)\n');
    const id = (ok.stdout.match(/posted message (\S+)/) || [])[1];
    assert(ok.status === 0 && id, ok.stdout + ok.stderr);
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const sel = `.msg[data-id="${id}"] .viz-visual`;
    await page.waitFor(`!!document.querySelector('${sel} .sc-svg circle')`);
    const state = () => page.eval(`(() => { const v = document.querySelector('${sel}'); return { count: v.querySelector('.sc-count').textContent, cx: Math.round(v.querySelector('circle').getAttribute('cx')), title: v.querySelector('.viz-title')?.textContent,
      cap: [...v.querySelectorAll('.sc-cap.on')].map(c => c.textContent.trim()).join('|'), note: v.querySelector('.visual-note')?.textContent, kit: v.querySelector('svg').textContent.includes('kit loaded'), btn: v.querySelector('.sc-main').textContent }; })()`);
    // a name wears its key's colour inside the drawing too: SVG (underlined label) and HTML, both tagged with the key
    const nm = await page.eval(`(() => { const v = document.querySelector('${sel}'); const g = v.querySelector('g.viz-name'), l = g?.querySelector('line'), s = v.querySelector('.visual-body > span.lk[data-k="ball"]');
      return { k: g?.getAttribute('data-k'), text: g?.querySelector('text')?.textContent, w: l ? l.getAttribute('x2') - l.getAttribute('x1') : 0, stroke: l && getComputedStyle(l).stroke, fill: getComputedStyle(v.querySelector('circle')).fill,
        html: s?.textContent, line: s && getComputedStyle(s).borderBottomColor, bg: getComputedStyle(v).getPropertyValue('--bg').trim() !== '' }; })()`);
    // the mark is the key colour pulled a little towards the text colour (so pale and dark keys show in both themes): near it, not equal
    const rgb = c => { const n = (String(c).match(/-?[\d.]+/g) || []).map(Number); return /^color\(/.test(c) ? n.slice(0, 3).map(x => x * 255) : n.slice(0, 3); };
    const near = (a, b) => { const x = rgb(a), y = rgb(b); return x.length === 3 && y.length === 3 && x.every((v, i) => Math.abs(v - y[i]) < 60); };
    // a name inside a sentence: only the named words are underlined and tagged
    const ph = await page.eval(`(() => { const g = document.querySelector('${sel} g.viz-phrase'), l = g?.querySelector('line'), t = g?.querySelector('text'); const b = t?.getBBox();
      return { text: t?.textContent, k: l?.getAttribute('data-k'), w: l ? l.getAttribute('x2') - l.getAttribute('x1') : 0, tw: b?.width || 0, inside: !!(l && b && +l.getAttribute('x1') > b.x + 10 && +l.getAttribute('x2') < b.x + b.width - 5) }; })()`);
    // a phrase moved with a new anchor changes sides, and its underline is measured again
    const fl = await page.eval(`(() => { const g = document.querySelectorAll('${sel} g.viz-phrase')[1], l = g?.querySelector('line'), t = g?.querySelector('text'), b = t?.getBBox();
      return { tr: g?.getAttribute('transform'), anchor: t?.getAttribute('text-anchor'), right: b ? Math.round(b.x + b.width) : null, x1: l ? +l.getAttribute('x1') : null, x2: l ? +l.getAttribute('x2') : null, left: b?.x }; })()`);
    assert(fl.tr === 'translate(590,80)' && fl.anchor === 'end' && fl.right === 0 && fl.x1 > fl.left + 10 && fl.x2 < -15 && fl.x2 > fl.x1, 'phrase.at with an anchor: ' + JSON.stringify(fl));
    assert(ph.text === 'watch it go' && ph.k === 'ball' && ph.w > 3 && ph.w < ph.tw / 2 && ph.inside, 'a phrase underlines only its named part: ' + JSON.stringify(ph));
    assert(nm.k === 'ball' && nm.text === 'the ball' && nm.w > 30 && near(nm.stroke, nm.fill) && nm.html === 'ball (html)' && near(nm.line, nm.fill) && nm.bg, 'names in the key colour, --bg defined: ' + JSON.stringify(nm));
    // a step title may colour a name: drawn in the title, plain words in the dot's tooltip
    const ti = await page.eval(`(() => { const v = document.querySelector('${sel}'); return { lk: v.querySelector('.sc-title .lk[data-k="ball"]')?.textContent, title: v.querySelector('.sc-title').textContent, tip: v.querySelectorAll('.steps-dot')[1].title }; })()`);
    assert(ti.lk === 'It' && ti.title === 'It squeezes through' && ti.tip === 'Step 2: It squeezes through', 'markup in a step title: ' + JSON.stringify(ti));
    // a slider writes its value the way the visual says (a unit, named stops)
    const sl = await page.eval(`(() => { const s = document.querySelector('${sel} .sc-controls .slider'), i = s.querySelector('input'), a = s.querySelector('output').textContent; i.value = 2; i.dispatchEvent(new Event('input', { bubbles: true })); return [a, s.querySelector('output').textContent]; })()`);
    assert(sl[0] === 'gentle' && sl[1] === 'firm', 'slider format: ' + JSON.stringify(sl));
    // a legend entry named in the visual's own words keeps its key
    const lg = await page.eval(`[...document.querySelectorAll('${sel} .viz-legend .vl-item')].map(x => x.dataset.k + '=' + x.textContent)`);
    assert(lg.join('|') === 'ball=ball|wall=the wall, with its gate', 'legend labels: ' + JSON.stringify(lg));
    let st = await state();
    assert(st.count === '2 / 3' && st.cx === 330 && st.title === 'Where does it end up?' && /gate lets it pass/.test(st.cap) && /made-up scene/.test(st.note) && st.kit && /Next/.test(st.btn), 'opens on step 2, as a still: ' + JSON.stringify(st));
    // a label in a drawing is not prose: a drag across one selects nothing; a selection from the prose above the
    // drawing to the caption under it takes the words and skips the labels, and "Ask about this" still comes
    const boxOf = q => page.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}).closest('.msg').querySelector(${JSON.stringify(q)}); if (!e) return null; const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; })()`);
    const picked = () => page.eval(`({ text: String(getSelection()), ask: !!document.querySelector('.selask'), paint: [...document.querySelectorAll('${sel} .sc-svg text')].filter(t => getSelection().containsNode(t, true) && getComputedStyle(t).userSelect !== 'none').length })`);
    await page.eval(`document.querySelector('${sel} .sc-svg').scrollIntoView({ block: 'center' })`); await sleep(200);
    const lb = await page.eval(`(() => { const t = [...document.querySelectorAll('${sel} .sc-svg text')].find(t => t.textContent === 'left room'), b = t.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom, getComputedStyle(t).userSelect]; })()`);
    await page.drag(lb[0] - 4, (lb[1] + lb[3]) / 2, lb[2] + 4, (lb[1] + lb[3]) / 2);
    let pk = await picked();
    assert(lb[4] === 'none' && pk.text.trim() === '' && !pk.ask, 'a drag across a label selects nothing: ' + JSON.stringify([lb, pk]));
    const pb = await boxOf('.msg-body > p'), cb = await boxOf('.sc-cap.on p');
    await page.drag(pb[0] + 1, (pb[1] + pb[3]) / 2, cb[2] - 1, (cb[1] + cb[3]) / 2);
    pk = await picked();
    assert(/Watch the ball/.test(pk.text) && /gate lets it pass/.test(pk.text) && pk.paint === 0 && pk.ask, 'prose around a drawing still selects: ' + JSON.stringify(pk));
    await page.shot('visual-selection');
    // … and what "Ask about this" quotes is the words, not the labels it ran over or the words on the buttons
    await page.click('.selask', 300);
    const quoted = await page.eval(`document.querySelector('.quote-chip .quote-text')?.textContent || ''`);
    assert(/Watch the ball\./.test(quoted) && /The gate lets it pass/.test(quoted) && !/left room|right room|watch it go|kit loaded|Back|Next|Play all/.test(quoted), 'the quote is the prose: ' + quoted);
    await page.click('.quote-chip .icon-btn', 200);
    // (found in review) a link to a term or a message is drawn as a button, and is a word of the text: it stays in the quote; a control does not
    await page.eval(`(() => { const p = document.createElement('p'); p.id = 'refquote'; p.innerHTML = 'Alpha carries <button type="button" class="ref ref-term" data-ref="term" data-id="x">the linked word</button> onward <button type="button" class="btn">PRESSME</button> to the end.'; document.querySelector('${sel}').closest('.msg-body').append(p); const r = document.createRange(); r.selectNodeContents(p); const g = getSelection(); g.removeAllRanges(); g.addRange(r); document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); })()`);
    await page.waitFor(`!!document.querySelector('.selask')`);
    await page.click('.selask', 300);
    const quoted2 = await page.eval(`document.querySelector('.quote-chip .quote-text')?.textContent || ''`);
    assert(/Alpha carries the linked word onward/.test(quoted2) && /to the end/.test(quoted2) && !/PRESSME/.test(quoted2), 'a linked word stays in the quote: ' + quoted2);
    await page.click('.quote-chip .icon-btn', 200);
    await page.eval(`document.getElementById('refquote')?.remove()`);
    await page.click(`${sel} .sc-main`, 100);
    await page.waitFor(`document.querySelector('${sel} .sc-count').textContent === '3 / 3' && /Replay/.test(document.querySelector('${sel} .sc-main').textContent)`);
    st = await state();
    assert(st.cx === 480 && /comes to rest/.test(st.cap), 'Next plays the next step and stops: ' + JSON.stringify(st));
    // the last step switches the slider off (step.off): disabled, not only dimmed; Back brings it back
    const ctl = () => page.eval(`(() => { const s = document.querySelector('${sel} .sc-controls .slider'); return { off: s.classList.contains('sc-off'), disabled: s.querySelector('input').disabled }; })()`);
    assert(JSON.stringify(await ctl()) === '{"off":true,"disabled":true}', 'a step disables a control: ' + JSON.stringify(await ctl()));
    await page.shot('visual');
    await page.eval(`document.querySelector('${sel} .sc-bar .btn').click()`);
    assert((await state()).count === '2 / 3', 'Back');
    assert(JSON.stringify(await ctl()) === '{"off":false,"disabled":false}', 'the control is back on step 2: ' + JSON.stringify(await ctl()));
    // ← → on the focused slider are the slider's own (they don't step the scene); on the scene itself they step it
    const arrow = at => page.eval(`(() => { const v = document.querySelector('${sel}'); v.querySelector('${at}').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })); return v.querySelector('.sc-count').textContent; })()`);
    assert(await arrow('.sc-controls .slider input') === '2 / 3', 'an arrow key on the slider leaves the scene where it is');
    assert(await arrow('.sc-stage') === '1 / 3', 'an arrow key on the scene steps it');
    // where the learner left a scene is kept for that embed only: a new message with the same embed opens at its own
    // step (the place was keyed by the parameters alone, so this test opened at step 3 after the print test, #199)
    {
      const again = post('The same picture, once more.\n\n![Where does it end up?](visual:ball-crosses?step=2)\n');
      const aId = (again.stdout.match(/posted message (\S+)/) || [])[1];
      assert(again.status === 0 && aId, again.stdout + again.stderr);
      await page.waitFor(`!!document.querySelector('.msg[data-id="${aId}"] .viz-visual .sc-count')`);
      const counts = await page.eval(`[document.querySelector('.msg[data-id="${aId}"] .viz-visual .sc-count').textContent, document.querySelector('${sel} .sc-count').textContent]`);
      assert(counts[0] === '2 / 3' && counts[1] === '1 / 3', 'a new embed opens at its own step, the old one stays where it was left: ' + JSON.stringify(counts));
    }
    // an embed that stops early (?upto=) is a still: the end of its last allowed step and that step's caption, with no
    // step controls and no "+N later" (controls that stopped short were read as broken, 2026-12-06), and nothing that names the steps after it
    for (const [upto, cap, cx] of [[2, /gate lets it pass/, 330], [1, /drifts to the gate/, null]]) {
      const up = post(`Predict.\n\n![What next?](visual:ball-crosses?upto=${upto})\n`);
      const upId = (up.stdout.match(/posted message (\S+)/) || [])[1];
      assert(up.status === 0 && upId, up.stdout + up.stderr);
      const usel = `.msg[data-id="${upId}"] .viz-visual`;
      await page.waitFor(`!!document.querySelector('${usel} .sc-svg circle')`);
      const ust = () => page.eval(`(() => { const v = document.querySelector('${usel}'), shown = e => e.getClientRects().length > 0;
        return { bar: shown(v.querySelector('.sc-bar')), buttons: [...v.querySelectorAll('button')].filter(b => shown(b) && !b.classList.contains('visual-print')).map(b => b.textContent),
          cap: v.querySelector('.sc-cap.on')?.textContent.trim(), later: /It settles|later/.test([...v.querySelectorAll('[title]')].map(x => x.title).join('|') + v.querySelector('.visual-body').innerText),
          cx: Math.round(v.querySelector('circle').getAttribute('cx')) }; })()`);
      let u = await ust();
      assert(!u.bar && !u.buttons.length && cap.test(u.cap) && !u.later && (cx == null || u.cx === cx), `upto=${upto} embed: ` + JSON.stringify(u));
      await page.eval(`document.querySelector('${usel} .sc-stage').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))`); await sleep(300);
      u = await ust();
      assert(cap.test(u.cap) && (cx == null || u.cx === cx), `a key does not step a capped embed (upto=${upto}): ` + JSON.stringify(u));
      if (upto === 2) await page.shot('visual-upto');
    }
    // a tab left open all day runs what a background job wrote since it loaded: a visual changed to use a helper just added
    // to the kit renders with the new kit, without a reload (a page-lifetime cache ran it against the old one: "kit.chart is not a function")
    {
      const kitFile = path.join(HOME, 'topics/cells/visuals/_kit.js'), ballFile = path.join(HOME, 'topics/cells/visuals/ball-crosses.js');
      const kitSrc = fs.readFileSync(kitFile, 'utf8'), ballSrc = fs.readFileSync(ballFile, 'utf8');
      try {
        fs.writeFileSync(kitFile, kitSrc.replace(/return \{/, "return { fresh: g => ctx.tools.label(g, 300, 180, 'fresh kit', { size: 11, muted: true }),"));
        fs.writeFileSync(ballFile, ballSrc.replace('if (kit.mark) kit.mark(g);', 'if (kit.mark) kit.mark(g);\nkit.fresh(g);'));
        const nw = post('Again.\n\n![Once more](visual:ball-crosses)\n');
        const nwId = (nw.stdout.match(/posted message (\S+)/) || [])[1];
        assert(nw.status === 0 && nwId, nw.stdout + nw.stderr);
        const nsel = `.msg[data-id="${nwId}"] .viz-visual`;
        await page.waitFor(`!!document.querySelector('${nsel} .sc-svg circle') || !!document.querySelector('${nsel}.viz-error')`);
        const fr = await page.eval(`(() => { const v = document.querySelector('${nsel}'); return { err: v.querySelector('.viz-err-msg')?.textContent || '', fresh: v.textContent.includes('fresh kit') }; })()`);
        assert(!fr.err && fr.fresh, 'an open page uses the current kit and visual: ' + JSON.stringify(fr));
      } finally { fs.writeFileSync(kitFile, kitSrc); fs.writeFileSync(ballFile, ballSrc); }
    }
    assert(page.errors.length === 0, 'no JS errors: ' + page.errors.join('\n'));
    // check: every step rendered and measured; ready only for a file that was checked as it is
    const stale = run('visuals', 'cells', 'ready', 'ball-crosses', '--reviewed', 'test');
    assert(stale.status !== 0 && /never rendered/.test(stale.stderr), 'ready needs a check: ' + stale.stderr + stale.stdout);
    const chk = run('visuals', 'cells', 'check', 'ball-crosses');
    assert(chk.status === 0 && /3 step\(s\), 4 frame\(s\)/.test(chk.stdout) && /#3 step 2: It squeezes through: ok/.test(chk.stdout) && /nothing measurable is wrong/.test(chk.stdout), chk.stdout + chk.stderr);
    // each frame of the sheet highlights on its own: only step 2 lights up the ball (its hl), not every frame after it
    assert(chk.stdout.split('lit up in this frame: ball').length === 2 && /#3 step 2[^\n]*\n  · lit up in this frame: ball/.test(chk.stdout), 'one highlight scope per frame: ' + chk.stdout);
    const dir = path.join(HOME, 'state', 'viz-check', 'visual-cells-ball-crosses');
    for (const f of ['1-dark.png', '4-light.png', 'message-dark.png']) assert(fs.statSync(path.join(dir, f)).size > 1000, 'no PNG ' + f);
    fs.copyFileSync(path.join(dir, '3-dark.png'), path.join(OUT, 'visual-check-step2-dark.png'));
    assert(learn('visuals', 'cells', 'show', 'ball-crosses').includes('steps: 1 The ball reaches the wall · 2 It squeezes through · 3 It settles'), 'the check records the steps');
    assert(!fs.readFileSync(path.join(HOME, 'topics/cells/visuals/index.json'), 'utf8').includes('{{'), 'index.json has the titles as plain words');
    // several --with variants in one run: a frame each, PNGs named after the variant
    const vars = run('visuals', 'cells', 'check', 'ball-crosses', '--with', 'upto=2', '--with', 'step=3&hl=ball');
    assert(vars.status === 0 && /6 frame\(s\)/.test(vars.stdout) && /#5 with upto=2: ok/.test(vars.stdout) && /#6 with step=3&hl=ball: ok/.test(vars.stdout), vars.stdout + vars.stderr);
    for (const f of ['4-dark.png', 'with-upto-2-light.png', 'with-upto-2-dark.png', 'with-step-3-hl-ball-dark.png']) assert(fs.statSync(path.join(dir, f)).size > 1000, 'no PNG ' + f);
    assert(vars.stdout.includes('with-step-3-hl-ball-light.png') && !fs.existsSync(path.join(dir, '5-dark.png')), 'the report points at the named PNGs');
    // a later check of the same file (no --with, as check --all runs it) leaves those variants' PNGs, which a reviewer may be
    // looking at, and says so; a numbered frame it doesn't draw goes; once the file has changed, the old variants go too
    fs.writeFileSync(path.join(dir, '9-dark.png'), 'left by a run with more frames');
    const again = run('visuals', 'cells', 'check', '--all');
    assert(again.status === 0 && /4 frame\(s\)/.test(again.stdout) && /still there from earlier checks of this same file[^\n]*with-step-3-hl-ball-dark\.png[^\n]*with-upto-2-light\.png/.test(again.stdout), 'the report names what was kept: ' + again.stdout + again.stderr);
    for (const f of ['4-dark.png', 'with-upto-2-light.png', 'with-upto-2-dark.png', 'with-step-3-hl-ball-dark.png']) assert(fs.statSync(path.join(dir, f)).size > 1000, 'an earlier variant\'s PNG was deleted: ' + f);
    assert(!fs.existsSync(path.join(dir, '9-dark.png')), 'a numbered PNG this run did not draw is gone');
    assert(/#1 as embedded[^\n]*\n(  · lit[^\n]*\n)?  · in the picture: \d+ labels, \d+ words/.test(again.stdout) && /\(and once at 640px\)/.test(again.stdout), 'each frame says how much there is to read in it: ' + again.stdout);
    // … and only while what draws the file is the same: at another width (or after a change to the app's drawing code, its styles,
    // the legend) the old PNGs go, and the variants the last check measured are drawn again, so their counts stay (#131)
    const otherWidth = run('visuals', 'cells', 'check', 'ball-crosses', '--width', '860');
    const dens = () => (JSON.parse(fs.readFileSync(path.join(HOME, 'topics/cells/visuals/index.json'), 'utf8'))['ball-crosses'].density || []).map(d => d.q).sort().join(' ');
    assert(otherWidth.status === 0 && !/still there from earlier/.test(otherWidth.stdout) && !fs.existsSync(path.join(dir, 'with-step-3-hl-ball-dark.png'))
      && /6 frame\(s\)/.test(otherWidth.stdout) && /\(2 variant\(s\) the last check measured drawn again/.test(otherWidth.stdout) && /#5 with upto=2   \(drawn again: the last check measured it\): ok/.test(otherWidth.stdout)
      && fs.statSync(path.join(dir, 'with-upto-2-dark.png')).size > 1000 && fs.statSync(path.join(dir, 'with-hl-ball-step-3-light.png')).size > 1000
      && dens() === ' hl=ball&step=3 step=1 step=2 step=3 upto=2', 'the variants are drawn again at the new width, the old PNGs gone: ' + dens() + '\n' + otherWidth.stdout + otherWidth.stderr);
    assert(!/changed since/.test(learn('visuals', 'cells', 'show', 'ball-crosses')), 'the check stays valid for the file');
    run('visuals', 'cells', 'check', 'ball-crosses', '--with', 'upto=2');
    const ballFile = path.join(HOME, 'topics/cells/visuals/ball-crosses.js'), ballSrc = fs.readFileSync(ballFile, 'utf8');
    fs.writeFileSync(ballFile, ballSrc + '\n// changed since the variants were drawn\n');
    const changed = run('visuals', 'cells', 'check', 'ball-crosses', '--no-earlier');
    fs.writeFileSync(ballFile, ballSrc);
    assert(changed.status === 0 && !/still there from earlier|drawn again/.test(changed.stdout) && !fs.existsSync(path.join(dir, 'with-upto-2-dark.png')) && fs.existsSync(path.join(dir, '4-dark.png'))
      && dens() === ' step=1 step=2 step=3', 'PNGs of the file as it was are not left to be taken for current ones; --no-earlier draws only what was asked: ' + dens() + '\n' + changed.stdout + changed.stderr);
    // drive: the embed opened live, its slider moved and its buttons pressed in the order given, a PNG after each;
    // an action that can't be done (the last step switches the slider off) is said, and the ones after it are not tried
    const drv = run('visuals', 'cells', 'drive', 'ball-crosses', '--with', 'step=2', '--drag', 'Push=1', '--click', 'Next', '--drag', 'Push=0', '--click', 'Back');
    assert(drv.status === 1 && /2 of 4 action\(s\) done|3 of 4 action\(s\) done/.test(drv.stdout) && /#1 drag "Push=1": slider set to 3 of 0…3, reads "hard"/.test(drv.stdout) && /#2 click "Next": <button> "[^"]*Next[^"]*"; now at 3 \/ 3/.test(drv.stdout)
      && /#3 drag "Push=0": ✗ the slider "Push" is disabled here/.test(drv.stdout) && /not done: click "Back"/.test(drv.stdout) && !/JS error/.test(drv.stdout), 'drive: ' + drv.stdout + drv.stderr);
    const drvDir = path.join(HOME, 'state', 'viz-check', 'visual-cells-ball-crosses-drive');
    for (const f of ['0-start.png', '1-drag-Push-1.png', '2-click-Next.png']) assert(fs.statSync(path.join(drvDir, f)).size > 1000, 'no PNG ' + f);
    fs.copyFileSync(path.join(drvDir, '2-click-Next.png'), path.join(OUT, 'visual-drive-after-next.png'));
    const drv2 = run('visuals', 'cells', 'drive', 'ball-crosses', '--click', 'Play', '--click', 'Step 3: It settles', '--click', 'no such button');
    assert(drv2.status === 1 && /#1 click "Play": <button> "▶ Play"; now at 1 \/ 3/.test(drv2.stdout) && /#2 click "Step 3: It settles"[^\n]*now at 3 \/ 3/.test(drv2.stdout) && /#3 click "no such button": ✗ nothing to click reads "no such button" \(buttons here: [^\n]*Back/.test(drv2.stdout), 'drive names what it could not find: ' + drv2.stdout + drv2.stderr);
    // a variant with a space in a value is drawn as the embed with %20 would be (the visual gets the space back);
    // one that can't stand in an embed line is refused by name, and the frames after it keep their own names
    const saysFile = path.join(HOME, 'topics/cells/visuals/says-it.js');
    fs.writeFileSync(saysFile, '/* visual\ntitle: Says it\nskills: 1.2\nstatus: draft\n*/\nconst sc = ctx.scene({ w: 300, h: 80, steps: [] });\nsc.label(sc.svg, 150, 40, String(opts.label), { size: opts.label === "two words" || opts.label === "last" ? 13 : 5 });\n');
    const odd = run('visuals', 'cells', 'check', 'says-it', '--with', 'label=two words', '--with', 'label=f(x)', '--with', 'label=last');
    assert(odd.status === 1 && /3 frame\(s\)/.test(odd.stdout) && /#2 with label=two%20words [^\n]*: ok/.test(odd.stdout) && /#3 with label=last: ok/.test(odd.stdout), 'spaces are sent as %20, later frames keep their place: ' + odd.stdout + odd.stderr);
    assert(/✗ with label=f\(x\): a "\(" can't stand in an embed's parameters[^\n]*%28/.test(odd.stdout) && /with-label-last-dark\.png/.test(odd.stdout), 'the variant that cannot be embedded is an error of its own, with what to write: ' + odd.stdout);
    for (const f of ['with-label-two-words-dark.png', 'with-label-last-light.png']) assert(fs.statSync(path.join(HOME, 'state', 'viz-check', 'visual-cells-says-it', f)).size > 500, 'no PNG ' + f);
    fs.rmSync(saysFile);
    // drive: the report points at a picture of the start only when one was saved (a visual that fails shows its error box)
    const voidFile = path.join(HOME, 'topics/cells/visuals/draws-nothing.js');
    fs.writeFileSync(voidFile, '/* visual\ntitle: Nothing\nskills: 1.2\nstatus: draft\n*/\nthrow new Error("no drawing today");\n');
    const drv3 = run('visuals', 'cells', 'drive', 'draws-nothing');
    fs.rmSync(voidFile);
    assert(drv3.status === 1 && /no drawing today/.test(drv3.stdout) && /0-start\.png/.test(drv3.stdout) === fs.existsSync(path.join(HOME, 'state', 'viz-check', 'visual-cells-draws-nothing-drive', '0-start.png')), 'drive names a start PNG only when there is one: ' + drv3.stdout + drv3.stderr);
    // a row of buttons given to sc.control wraps in a narrow column (one came out 1039px wide and pushed the whole visual past its message)
    const rowFile = path.join(HOME, 'topics/cells/visuals/button-row.js');
    fs.writeFileSync(rowFile, '/* visual\ntitle: Button row\nskills: 1.2\nstatus: draft\n*/\nconst sc = ctx.scene({ w: 300, h: 80, steps: [] });\nsc.label(sc.svg, 150, 40, "pick one");\n'
      + 'sc.control(ctx.h("div", { style: { display: "flex", gap: "6px" } }, ["resting", "depolarising", "at the peak", "repolarising", "overshooting", "back at rest"].map(t => ctx.h("button", { class: "btn btn-small", text: t }))));\n');
    const row = run('visuals', 'cells', 'check', 'button-row', '--width', '360');
    const rowDir = path.join(HOME, 'state', 'viz-check', 'visual-cells-button-row');
    if (fs.existsSync(path.join(rowDir, '1-light.png'))) fs.copyFileSync(path.join(rowDir, '1-light.png'), path.join(OUT, 'visual-button-row-360.png'));
    fs.rmSync(rowFile);
    assert(row.status === 0 && !/too wide/.test(row.stdout), 'a button row in sc.control wraps: ' + row.stdout + row.stderr);
    // and the checker itself never shifts names: a part that is not read as a drawing is a problem of that part, the next keeps its picture
    const shift = spawnSync(process.execPath, ['-e', `const P = ['![](visual:ball-crosses?step=1)\\n', '![](visual:ball-crosses?hl=a b)\\n', '![](visual:ball-crosses?step=3)\\n'];
      require(${JSON.stringify(path.join(CODE, 'app', 'vizcheck.js'))}).check({ text: P.join('\\n'), parts: P, names: ['one', 'two', 'three'], topic: 'cells', label: 'shift-test' })
        .then(r => console.log(JSON.stringify(r.drawings.map(d => ({ n: d.n, kinds: d.problems.map(p => p.kind), png: Object.values(d.png).map(f => require('path').basename(f)) })))));`], { env: ENV, encoding: 'utf8', timeout: 90000 });
    const parts3 = JSON.parse(shift.stdout.trim().split('\n').pop() || '[]');
    assert(parts3.length === 3 && parts3[1].kinds.includes('empty') && !parts3[1].png.length && !parts3[2].kinds.length && parts3[2].png.includes('three-dark.png') && parts3[0].png.includes('one-light.png'), 'frames are matched to their parts, not counted: ' + shift.stdout + shift.stderr);
    // --live: Play all on the plain embed whatever --with says, and the report says how far it got
    const short = run('visuals', 'cells', 'check', 'ball-crosses', '--with', 'upto=1', '--live', '1');
    assert(short.status === 0 && /live, ran 1 s: Play all reached step [12] of 3 in 1 s; steps? [23][^\n]*not played \(the whole takes about 6 s[^\n]*--live 8 covers it\)/.test(short.stdout), 'a live run too short says what it missed and what would cover it: ' + short.stdout + short.stderr);
    const whole = run('visuals', 'cells', 'check', 'ball-crosses', '--with', 'upto=1', '--live', '8');
    assert(whole.status === 0 && /live, ran 8 s: Play all played all 3 step\(s\), done after \d s: no errors/.test(whole.stdout), 'a live run plays every step: ' + whole.stdout + whole.stderr);
    assert(run('visuals', 'cells', 'ready', 'ball-crosses').status !== 0, 'ready without --reviewed is refused');
    const rdy = run('visuals', 'cells', 'ready', 'ball-crosses', '--reviewed', 'frames looked at by the test');
    assert(rdy.status === 0 && /reviewed: \d{4}-\d\d-\d\d frames looked at by the test/.test(fs.readFileSync(path.join(HOME, 'topics/cells/visuals/ball-crosses.js'), 'utf8')), rdy.stdout + rdy.stderr);
    // a draft: still usable, but post says so; a broken one is caught by the check
    fs.writeFileSync(path.join(HOME, 'topics/cells/visuals/half-done.js'), '/* visual\ntitle: Half done\nskills: 1.2\nstatus: draft\n*/\nconst sc = ctx.scene({ w: 300, h: 80, steps: [] });\nsc.label(sc.svg, 150, 40, "a");\nsc.label(sc.svg, 152, 42, "b");\nnope();\n');
    const draft = post('![x](visual:half-done)\n');
    assert(draft.status === 0 && /not rendered and reviewed yet/.test(draft.stdout + draft.stderr), 'a draft is flagged: ' + draft.stdout + draft.stderr);
    const broken = run('visuals', 'cells', 'check', 'half-done');
    assert(broken.status === 1 && /error box/.test(broken.stdout) && /nope is not defined/.test(broken.stdout), broken.stdout + broken.stderr);
    assert(run('visuals', 'cells', 'ready', 'half-done', '--reviewed', 'x').status !== 0 && /status: draft/.test(fs.readFileSync(path.join(HOME, 'topics/cells/visuals/half-done.js'), 'utf8')), 'a visual with problems is not marked ready');
    // a step that switches off a control nobody added (a typo in the id): the check says so, where it used to pass in silence
    const typoFile = path.join(HOME, 'topics/cells/visuals/off-typo.js');
    fs.writeFileSync(typoFile, '/* visual\ntitle: Off typo\nskills: 1.2\nstatus: draft\n*/\nconst sc = ctx.scene({ w: 300, h: 80, steps: [{ id: "one", title: "One", off: ["psuh"] }] });\nsc.label(sc.svg, 150, 40, "a");\nsc.control(ctx.slider("Push", 0, 3, 1, 1, () => sc.redraw()), { id: "push" });\nsc.draw(() => {});\n');
    const typo = run('visuals', 'cells', 'check', 'off-typo');
    fs.rmSync(typoFile);
    assert(typo.status === 1 && /JS error[^\n]*step "one" has off: "psuh", but no control has that id \(controls: push/.test(typo.stdout) && !/error box/.test(typo.stdout), 'an off that names no control is reported: ' + typo.stdout + typo.stderr);
    // a visual whose set-up outlasts the page's load limit: the error says it was that limit, and on which visual and frame
    const slowFile = path.join(HOME, 'topics/cells/visuals/slow-start.js');
    fs.writeFileSync(slowFile, '/* visual\ntitle: Slow start\nskills: 1.2\nstatus: draft\n*/\nconst t0 = Date.now(); while (Date.now() - t0 < 2500);\nconst sc = ctx.scene({ w: 300, h: 80, steps: [] });\nsc.label(sc.svg, 150, 40, "late");\n');
    const slow = spawnSync(process.execPath, [BIN, 'visuals', 'cells', 'check', 'slow-start'], { env: { ...ENV, LEARN_VIZ_LOAD: '1' }, encoding: 'utf8', timeout: 90000 });
    fs.rmSync(slowFile);
    assert(slow.status === 1 && /hit its load limit/.test(slow.stderr) && /while drawing #1 of 1: visual slow-start, as embedded with no parameters/.test(slow.stderr), 'a slow set-up is named: ' + slow.stdout + slow.stderr);
    assert(/cells: ok/.test(learn('check', 'cells')), 'check: ' + learn('check', 'cells'));
  });
  await test('visuals check --with a variant that names no step draws it at each of its own steps and says only what is wrong there; a variant of hl alone, or one that names its step, is one frame (#198)', async () => {
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { env: ENV, encoding: 'utf8', timeout: 240000 });
    const file = path.join(HOME, 'topics/cells/visuals/more-steps.js');
    // no steps as embedded; ?more=1 has three, and in its second two labels overlap
    fs.writeFileSync(file, '/* visual\ntitle: More steps\nskills: 1.2\nstatus: draft\n*/\n'
      + 'const sc = ctx.scene({ w: 300, h: 80, steps: opts.more ? [{ id: "a", title: "One" }, { id: "b", title: "Two" }, { id: "c", title: "Three" }] : [] });\n'
      + 'sc.label(sc.svg, 150, 40, "alone here");\nconst b = sc.label(sc.svg, 152, 42, "on top of it");\n'
      + 'sc.draw(f => sc.show(b, !!opts.more && f.t > 1.5 && f.t < 2.5));\n');
    try {
      const r = run('visuals', 'cells', 'check', 'more-steps', '--with', 'more=1', '--with', 'hl=ball', '--with', 'more=1&step=3');
      const out = r.stdout + r.stderr;
      assert(/0 step\(s\), 7 frame\(s\)/.test(out), 'the plain embed, the variant and its 3 steps, hl alone, the variant at a step it names: ' + out);
      assert(/#2 with more=1: ok/.test(out) && /#4 with more=1, step 2: Two: \d problem/.test(out) && /"alone here" and "on top of it" overlap/.test(out), 'the step with the overlap is measured and named: ' + out);
      assert(!/#3 with more=1, step 1/.test(out) && !/#5 with more=1, step 3/.test(out) && /at each of its 3 step\(s\) too: step\(s\) 1, 3 ok; step\(s\) 2 below/.test(out), 'the steps with nothing wrong are one line: ' + out);
      assert(/#6 with hl=ball: ok/.test(out) && /#7 with more=1&step=3: ok/.test(out) && !/with hl=ball, step/.test(out), 'hl alone and a named step are one frame each: ' + out);
      const dir = path.join(HOME, 'state', 'viz-check', 'visual-cells-more-steps');
      assert(fs.statSync(path.join(dir, 'with-more-1-step-2-dark.png')).size > 500, 'a PNG of the variant\'s step');
      const ix = JSON.parse(fs.readFileSync(path.join(HOME, 'topics/cells/visuals/index.json'), 'utf8'))['more-steps'];
      assert(ix.density.some(d => d.q === 'more=1&step=2') && ix.density.some(d => d.q === 'more=1'), 'counted per step of the variant, for post and resume: ' + JSON.stringify(ix.density));
      // the file changes: the earlier variants are drawn again, more=1 with its steps (which are not drawn again as variants of their own)
      fs.appendFileSync(file, '// changed\n');
      const again = run('visuals', 'cells', 'check', 'more-steps');
      assert(/0 step\(s\), 6 frame\(s\)/.test(again.stdout) && /\(2 variant\(s\) the last check measured drawn again/.test(again.stdout) && /#4 with more=1, step 2: Two/.test(again.stdout), 'drawn again with its steps: ' + again.stdout + again.stderr);
    } finally { fs.rmSync(file, { force: true }); }
  });
  await test('how much there is to read in a prepared visual, before it is embedded: visuals and resume print what the last check counted per frame ("not measured" where none did); post says when a question rests on a visual the learner has not been shown, and when a frame is busy', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-density-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[341] };
    const run = (args, input) => spawnSync(process.execPath, [BIN, ...args], { env: cenv, encoding: 'utf8', timeout: 120000, input });
    const post = md => { const r = run(['post', '--topic', 'cells', '--expect', 'the right room'], md); assert(r.status === 0 && /posted message/.test(r.stdout), 'post: ' + r.stdout + r.stderr); return r.stdout; };
    const V = path.join(copy, 'topics/cells/visuals'), Q = '\n\n:::question\nWhere does the ball end up?\n:::\n';
    try {
      // a second ready visual that no check ever drew
      fs.copyFileSync(path.join(V, 'ball-crosses.js'), path.join(V, 'ball-again.js'));
      assert((run(['visuals', 'cells']).stdout.match(/to read: not measured \(`bin\/learn visuals check ball-(crosses|again)` counts the labels and words of each frame\)/g) || []).length === 2, 'never checked: ' + run(['visuals', 'cells']).stdout);
      const chk = run(['visuals', 'cells', 'check', 'ball-crosses', '--with', 'upto=2']);
      assert(chk.status === 0, chk.stdout + chk.stderr);
      const list = run(['visuals', 'cells']).stdout;
      assert(/ball-crosses  \[1\.1\][^]*?\n      to read: as embedded \d+ labels\/\d+ words · step 1 \d+\/\d+ · step 2 \d+\/\d+ · step 3 \d+\/\d+ · \?upto=2 \d+\/\d+\n/.test(list) && !/BUSY/.test(list)
        && /ball-again[^]*to read: not measured/.test(list), 'the counts of the check, per frame: ' + list);
      // a check without --with keeps the variant an earlier check of the same file counted
      run(['visuals', 'cells', 'check', 'ball-crosses', '--narrow', '0']);
      assert(/\?upto=2 \d+\/\d+/.test(run(['visuals', 'cells', 'show', 'ball-crosses']).stdout), 'the variant\'s count stays: ' + run(['visuals', 'cells', 'show', 'ball-crosses']).stdout);
      // shown without a question: nothing to say. Then a question over it: it has been shown, nothing either
      let out = post('Watch the ball.\n\n![The ball](visual:ball-crosses?step=1)\n');
      assert(!/^visual ball-crosses/m.test(out), 'no question, not busy: ' + out);
      out = post('Once more.\n\n![The ball](visual:ball-crosses?step=2)' + Q);
      assert(!/^visual ball-crosses/m.test(out), 'shown before: ' + out);
      // a question over one never shown, embedded twice, one of them with parameters nothing drew
      out = post('Look at this one.\n\n![a](visual:ball-again)\n\nAnd like this: `![x](visual:ball-crosses)` in code is no embed.\n\n![b](visual:ball-again?step=2&hl=ball)' + Q);
      assert(/^visual ball-again \(as embedded: not measured · \?hl=ball&step=2: not measured; `bin\/learn visuals check ball-again --with "hl=ball&step=2"` counts it\): this learner has not been shown it before, and this message asks a question \(and embeds it 2 times\)\. A first showing is reading work of its own[^\n]*post --corrects \d{4}-\d\d-\d\d\.\d+ /m.test(out), 'first showing under a question: ' + out);
      assert(!/^visual ball-again/m.test(post('Again.\n\n![a](visual:ball-again)' + Q)), 'said once: the second time it has been shown');
      // a busy frame (the counts of a real one are small: the index is given a crowded step 3)
      const idx = JSON.parse(fs.readFileSync(path.join(V, 'index.json'), 'utf8'));
      idx['ball-crosses'].density.find(d => d.q === 'step=3').labels = 52;
      fs.writeFileSync(path.join(V, 'index.json'), JSON.stringify(idx));
      const busy = run(['visuals', 'cells', 'find', 'ball', 'wall']).stdout;
      assert(/step 3 52\/\d+ BUSY · [^\n]*\(BUSY: from 40 labels or 200 words a picture is read slower than prose/.test(busy), 'busy in the list: ' + busy);
      out = post('The end of it.\n\n![c](visual:ball-crosses?step=3)\n');
      assert(/^visual ball-crosses \(\?step=3: 52 labels\/\d+ words BUSY\): it is busy as embedded here/m.test(out) && !/has not been shown/.test(out), 'a busy frame is said, question or not: ' + out);
      assert(!/^visual ball-crosses/m.test(post('The start of it.\n\n![c](visual:ball-crosses?step=1)\n')), 'a calm frame of the same visual is not');
      const res = run(['resume', 'cells']).stdout;
      assert(/## Prepared visuals[^]*to read: |## Prepared visuals[^]*ball-crosses \[1\.1\] \(has busy frames\)/.test(res), 'resume says it too: ' + res.slice(res.indexOf('## Prepared visuals'), res.indexOf('## Prepared visuals') + 900));
      // the file changed since the count: said, not hidden
      fs.appendFileSync(path.join(V, 'ball-crosses.js'), '\n// changed\n');
      assert(/to read: [^\n]*\(counted before the file or the kit changed\)/.test(run(['visuals', 'cells', 'show', 'ball-crosses']).stdout), 'stale counts are marked');
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('resume\'s prepared visuals stay short as they grow: whole for the focus and the pending question, one line for what comes next and the open reviews, names for the rest', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-vislist-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { env: { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[343] }, encoding: 'utf8', timeout: 60000 });
    const V = path.join(copy, 'topics/cells/visuals'), src = fs.readFileSync(path.join(V, 'ball-crosses.js'), 'utf8');
    const make = (name, skill, title) => fs.writeFileSync(path.join(V, name + '.js'), src.replace(/^title: .*$/m, 'title: ' + title).replace(/^skills: .*$/m, 'skills: ' + skill));
    try {
      make('sibling-one', '1.2', 'A sibling of the focus');
      make('review-one', '2.2', 'One for an open review');
      make('far-one', '3.2', 'Far from the lesson');
      assert(/focus: 1\.1/.test(run('focus', 'cells', '1.1').stdout), 'focus set');
      assert(run('note', 'review', '--topic', 'cells', '--skill', '2.2', 'a review').status === 0, 'review note');
      const r = run('resume', 'cells').stdout, sec = r.slice(r.indexOf('## Prepared visuals'), r.indexOf('\n## ', r.indexOf('## Prepared visuals') + 5));
      assert(/visuals show <name>` prints one whole/.test(sec), 'how to see one whole: ' + sec);
      assert(/For the focus and the pending question:\n  ball-crosses  \[1\.1\][^\n]*\n      shows: [^]*use: +a synthetic test fixture[^]*\n      !\[caption\]\(visual:ball-crosses\)/.test(sec), 'the focus visual whole: ' + sec);
      assert(/For what comes next and the open reviews:\n  review-one  \[2\.2\]  One for an open review\n  sibling-one  \[1\.2\]  A sibling of the focus\n/.test(sec), 'one line each for next and reviews: ' + sec);
      assert(/^Others: far-one \[3\.2\]$/m.test(sec) && !/Far from the lesson/.test(sec), 'the rest by name: ' + sec);
      assert((sec.match(/shows: /g) || []).length === 1, 'only one whole: ' + sec);
      assert(/far-one  \[3\.2\]  Far from the lesson[^]*shows: /.test(run('visuals', 'cells', 'show', 'far-one').stdout), 'show prints any one whole');
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('glossary cards on a drawing\'s labels: tool labels (the term\'s words in a tspan), hand-drawn text, names by their legend key, bars, legend, figure; highlight keys and controls keep working; labels keep their terms through redraws', async () => {
    fs.writeFileSync(path.join(HOME, 'topics/cells/visuals/term-labels.js'), ['/* visual', 'title: Term labels', 'skills: 1.2', 'status: draft', '*/',
      `const sc = ctx.scene({ w: 600, h: 220, steps: [{ id: 'one', title: 'First', text: 'It works.', dur: 0.3 }, { id: 'two', title: 'Second', text: 'It rests.', dur: 0.3 }] });`,
      `const g = sc.svg.append('g');`,
      `const blob = g.append('circle').attr('id', 'zz-blob').attr('cx', 110).attr('cy', 110).attr('r', 46).attr('fill', ctx.color('dna')).style('cursor', 'pointer');`,
      `ctx.key(blob.node(), 'dna');`,
      `let n = 0; blob.on('click', () => blob.attr('data-clicks', ++n));`,
      `sc.inlabel(g, 110, 114, 'nucleus').attr('id', 'zz-in');`,
      `sc.label(g, 360, 40, 'DNA polymerase binds here').attr('id', 'zz-part');`,
      `sc.label(g, 360, 80, 'a plain label').attr('id', 'zz-plain');`,
      `sc.name(g, 360, 120, 'membrane', 'the outer wall').attr('id', 'zz-name');`,
      `const live = sc.label(g, 360, 160, '').attr('id', 'zz-live');`,
      `g.append('text').attr('id', 'zz-raw').attr('x', 360).attr('y', 200).attr('text-anchor', 'middle').attr('font-size', 13).attr('fill', 'var(--fg)').text('Nucleus, drawn by hand');`,
      `sc.draw(f => { live.text('the nucleus at ' + (f.at('two') >= 1 ? 'rest' : 'work')); });`, ''].join('\n'));
    // (what the tests before this one leave behind, made here too so that --only glossary runs it)
    for (const a of [['DNA polymerase', '--short', 'The enzyme that copies DNA.', '--skill', '1.2', '--aliases', 'polymerase'], ['nucleus', '--short', 'The compartment holding the DNA.', '--skill', '1.2']]) try { learn('term', 'add', 'cells', ...a); } catch {}
    if (!/plasma membrane/.test(learn('legend', 'cells'))) { learn('legend', 'cells', 'set', 'membrane', '#d6b450', 'membrane', '--term', 'plasma membrane'); learn('legend', 'cells', 'set', 'dna', '#3d7fd0', 'DNA strand'); await sleep(500); }
    if (!fs.existsSync(path.join(HOME, 'topics/cells/media/busy.svg'))) {
      fs.writeFileSync(path.join(HOME, 'busy.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300"><rect width="400" height="300" fill="#f4f1e8"/><circle cx="60" cy="90" r="30" fill="#c96"/></svg>');
      learn('image', 'cells', path.join(HOME, 'busy.svg'), '--author', 'Test Author', '--license', 'CC0');
    }
    post('cells', ['Labels with cards.', '', '![The labels](visual:term-labels)', '',
      '```viz bars', '{ items: [{ label: "nucleus", value: 0.6, key: "dna" }, { label: "cytosol", value: 0.4 }] }', '```', '',
      '```viz js', 'el.append(ctx.legend(["dna", { key: "membrane", label: "the wall" }]));', '```', '',
      '```viz figure', '{ src: "busy.svg", focus: [ { x: .02, y: .1, w: .2, h: .36, label: "the nucleus, magnified" } ], arrows: [ { from: [.9, .5], to: [.6, .5], label: "nucleus" } ] }', '```'].join('\n'));
    const id = lastTutor('cells').id, sel = `[id="m-${id}"]`, V = `${sel} .viz-visual`;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const m = document.querySelector('${sel}'), q = s => m?.querySelector(s); if (!q('#zz-part .term') || !q('.fig-arrow-label.term')) return null;
      const part = q('#zz-part'), t = part.querySelector('.term'); window.__zzLive = q('#zz-live .term');
      return { part: t.tagName + ':' + t.textContent + ':' + t.dataset.term, whole: part.textContent, partSelf: part.classList.contains('term'),
        plain: q('#zz-plain').classList.contains('term') || !!q('#zz-plain .term'),
        inl: q('#zz-in').dataset.term + ':' + q('#zz-in').children.length, name: q('#zz-name text').dataset.term,
        raw: q('#zz-raw').dataset.term + ':' + q('#zz-raw').children.length, live: q('#zz-live').textContent + ':' + q('#zz-live .term')?.textContent,
        bars: [...m.querySelectorAll('.bar-label')].map(l => l.textContent + '=' + (l.querySelector('.viz-term')?.dataset.term || '')).join(),
        legend: [...m.querySelectorAll('.viz-js .vl-item')].map(x => x.textContent + '=' + (x.querySelector('.term')?.dataset.term || '') + '=' + (x.getAttribute('title') || '')).join(),
        fig: q('.fig-label .term')?.dataset.term + ':' + q('.fig-arrow-label').dataset.term, caption: !!q('.viz-visual .sc-cap .term'),
        rest: getComputedStyle(q('.bar-label .viz-term')).borderBottomColor }; })()`, { timeout: 6000 });
    assert(r.part === 'tspan:DNA polymerase:DNA polymerase' && r.whole === 'DNA polymerase binds here' && !r.partSelf, 'a tool label: the term\'s words in a tspan, the text as it was: ' + JSON.stringify(r));
    assert(!r.plain && r.inl === 'nucleus:0', 'a label that is no term gets nothing; one that is a term is marked itself: ' + JSON.stringify(r));
    assert(/membrane/.test(r.name) && r.raw === 'nucleus:0' && r.live === 'the nucleus at work:nucleus', 'a name by its legend key; hand-drawn text marked whole, not restructured; a label written by the draw function: ' + JSON.stringify(r));
    assert(r.bars === 'nucleus=nucleus,cytosol=' && /^DNA strand==,the wall=cell membrane=$/.test(r.legend) && r.fig === 'nucleus:nucleus', 'bars, legend (the card instead of the tooltip), figure list and arrow: ' + JSON.stringify(r));
    assert(/, 0\)$/.test(r.rest), 'no underline at rest: ' + r.rest);
    const card = () => page.waitFor(`document.querySelector('.hovercard.on .hc-head b')?.textContent`, { timeout: 2500 });
    const away = async () => { await page.mouse('mouseMoved', 5, 5); await sleep(600); };
    // a tool label lets the pointer through (pointer-events: none): the card comes all the same, on the term's words
    await page.hover(`${V} #zz-part .term`, 700);
    assert(await card() === 'DNA polymerase', 'card over the tspan');
    assert(await page.eval(`(() => { const c = document.querySelector('.hovercard').getBoundingClientRect(), t = document.querySelector('${V} #zz-part .term').getBoundingClientRect(); return Math.abs(c.left - t.left) < 30 && (Math.abs(c.top - t.bottom) < 12 || Math.abs(c.bottom - t.top) < 12); })()`), 'the card sits at the term');
    await page.shot('viz-term-labels');
    const theme = await page.eval(`(() => { const d = document.documentElement, was = d.dataset.theme; d.dataset.theme = was === 'light' ? 'dark' : 'light'; return was; })()`);
    await page.shot('viz-term-labels-other-theme');
    await page.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    await page.hover('.hovercard .hc-body', 700);
    assert(await page.eval(`document.querySelectorAll('.hovercard').length === 1`), 'the card stays while the pointer is on it');
    await away();   // (the card lies over the next label)
    await page.hover(`${V} #zz-plain`, 800);
    assert(await page.eval(`document.querySelectorAll('.hovercard').length === 0`), 'no card over a label that is no term');
    // a name: its card and its linked highlight together, and both go when the pointer leaves
    await page.hover(`${V} #zz-name text`, 700);
    assert(/membrane/.test(await card()) && await page.eval(`document.querySelector('${V} #zz-name').classList.contains('hl') && document.querySelector('${sel} .vl-item[data-k="membrane"]').classList.contains('hl')`), 'a name: card and highlight');
    await away();
    assert(await page.eval(`document.querySelectorAll('.hovercard').length === 0 && !document.querySelector('${sel} .hl')`), 'both gone after leaving');
    // hand-drawn text takes the pointer itself
    await page.hover(`${V} #zz-raw`, 700);
    assert(await card() === 'nucleus', 'card over hand-drawn text');
    await away();
    // a click on a label opens the term, as in prose
    await page.click(`${V} #zz-part .term`, 500);
    assert(await page.waitFor(`document.querySelector('#dock .title-block h2')?.textContent`, { timeout: 3000 }) === 'DNA polymerase', 'click opens the term in the side panel');
    // a label on a control: the card on hover, the click is the control's
    await page.hover(`${V} #zz-in`, 700);
    assert(await card() === 'nucleus', 'card over a label that lies on a control');
    await page.click(`${V} #zz-in`, 500);
    assert(await page.eval(`document.querySelector('${V} #zz-blob').getAttribute('data-clicks') === '1' && document.querySelector('#dock .title-block h2')?.textContent === 'DNA polymerase'`), 'the control got the click and the panel stayed');
    await away();
    // a step: the label the draw function rewrites every frame keeps its term, on the same element
    await page.click(`${V} .sc-main`, 100); await page.waitFor(`/Next/.test(document.querySelector('${V} .sc-main').textContent)`);
    await page.click(`${V} .sc-main`, 100); await page.waitFor(`/Replay/.test(document.querySelector('${V} .sc-main').textContent)`);
    const live = await page.waitFor(`(() => { const l = document.querySelector('${V} #zz-live'), t = l.querySelector('.term'); return l.textContent === 'the nucleus at rest' && t && { same: t === window.__zzLive, text: t.textContent, n: l.querySelectorAll('.term').length, part: document.querySelector('${V} #zz-part .term')?.textContent }; })()`, { timeout: 3000 });
    assert(live.same && live.text === 'nucleus' && live.n === 1 && live.part === 'DNA polymerase', 'after two steps: ' + JSON.stringify(live));
    await page.hover(`${V} #zz-live .term`, 700);
    assert(await card() === 'nucleus', 'card over the rewritten label');
    await away();
    // a bar's label: card, the row's highlight, and a click pins the key and opens the term
    await page.hover(`${sel} .bar-label .viz-term`, 700);
    assert(await card() === 'nucleus' && await page.eval(`document.querySelector('${sel} .bar-row[data-k="dna"]').classList.contains('hl')`), 'bar label: card and highlight');
    await page.shot('viz-term-labels-bars');
    const pinned = () => page.eval(`document.querySelector('${sel} .bar-row[data-k="dna"]').classList.contains('pin')`), was = await pinned();   // (the click on the blob above pinned its key)
    await page.click(`${sel} .bar-label .viz-term`, 500);
    const bar = await page.eval(`document.querySelector('${sel} .bar-row[data-k="dna"]').className + ' / ' + document.querySelector('#dock .title-block h2')?.textContent`);
    assert(await pinned() === !was && / \/ nucleus$/.test(bar), 'bar label click: the pin toggles and the term opens: ' + was + ' -> ' + bar);
    await page.click(`${sel} .bar-label .viz-term`, 300);
    // the figure's arrow label: the card; the click stays the figure's (full size)
    await page.hover(`${sel} .fig-arrow-label`, 700);
    assert(await card() === 'nucleus', 'card over a figure\'s arrow label');
    await away();
  });
  await test('a newer version of the app: a dot on the gear (not a number) and on the Status tab, which lists what changed; the button waits while the tutor writes a reply (the server refuses too), then updates and the page shows what came in', async () => {
    const { upstream: up, code } = CODE_REPOS, head = () => code.g('rev-parse', '--short', 'HEAD').trim();
    await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.eval(`localStorage['learn:tellTab'] = '"instructions"'`);
    assert(await page.eval(`!document.querySelector('#updateMark') && !document.querySelector('#needsMark')`), 'a mark while nothing is new');
    up.commit('Wiki pages print on one sheet', { 'docs/visuals.md': 'x\n' });
    const top = up.commit('Glossary suggestions skip finished words', { 'README.md': 'v2\n' }); up.g('push', '-q');
    learn('update', '--check');
    await page.waitFor(`!!document.querySelector('#updateMark') && /A newer version of the app is out \\(2 changes\\)/.test(document.querySelector('#systemBtn').title)`, { timeout: 6000 });
    await page.shot('update-toolbar');
    // a new version opens Status once, like something that needs them
    await page.click('#systemBtn');
    await page.waitFor(`location.hash === '#/demo/system/status/new' && document.querySelector('#sysUpdate .upd-c') && document.querySelector('#tellTab-status .tab-dot')`, { timeout: 6000 });
    const list = await page.eval(`[...document.querySelectorAll('#sysUpdate .upd-s')].map(x => x.textContent).join(' | ')`);
    assert(list === 'Glossary suggestions skip finished words | Wiki pages print on one sheet', 'the list: ' + list);
    assert(await page.eval(`(() => { const a = document.querySelector('#sysUpdate').getBoundingClientRect(), b = document.querySelector('#sysLight')?.getBoundingClientRect(); return !b || a.bottom <= b.top; })()`), 'above the numbers');
    await page.waitFor(`document.querySelector('#updateBtn') && !document.querySelector('#updateBtn').disabled`, { timeout: 4000 });
    await page.shot('update-offered');
    // the tutor is writing a reply: the button waits and says why, and the server refuses as well
    await api('/api/send', { topic: 'demo', kind: 'ask', text: 'a slow question FAKE-DELAY-4000' });
    await page.waitFor(`document.querySelector('#updateBtn')?.disabled && /writing a reply/.test(document.querySelector('#updateWhy').textContent)`, { timeout: 8000 });
    const refused = await api('/api/update/apply', {});
    assert(!refused.updated && refused.busy && /writing a reply|starting|on its way/.test(refused.why) && head() !== top, 'updated mid-reply: ' + JSON.stringify(refused));
    await page.waitFor(`document.querySelector('#updateBtn') && !document.querySelector('#updateBtn').disabled`, { timeout: 30000 });   // (after the reply; a handoff first in a full run)
    await page.click('#updateBtn');
    await page.waitFor(`/The app was updated/.test(document.querySelector('#sysUpdate')?.textContent || '') && !document.querySelector('#updateMark') && !document.querySelector('#tellTab-status .tab-dot')`, { timeout: 15000 });
    assert(head() === top, 'the checkout was not updated: ' + head());
    assert(await page.eval(`[...document.querySelectorAll('#sysUpdate .upd-s')].map(x => x.textContent).join(' | ')`) === list, 'what came in');
    await page.waitFor(`/up to date with origin\\/main/.test(document.querySelector('#updateState')?.textContent || '')`, { timeout: 6000 });
    await page.shot('update-done');
    await page.nav(`${BASE}/#/demo/learn`, 600);
  });
  await test('light theme', async () => {
    if (!String(await page.eval('location.href').catch(() => '')).startsWith(BASE)) await page.nav(`${BASE}/#/demo/learn`, 300);   // (run alone: no page of the app yet, so no localStorage)
    await page.eval(`localStorage['learn:theme'] = '"light"'`);
    await page.nav(`${BASE}/?t=light#/demo/learn`, 1200);
    assert(await page.eval(`document.documentElement.dataset.theme === 'light'`), 'theme');
    await page.shot('learn-light');
    await page.eval(`localStorage['learn:theme'] = '"auto"'`);
  });
  await test('narrow window (1100px) keeps the layout', async () => {
    await page.size(1100, 800);
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    const overflow = await page.eval(`document.documentElement.scrollWidth > window.innerWidth + 1`);
    assert(!overflow, 'horizontal overflow');
    await page.shot('learn-narrow');
    await page.size(1400, 900);
  });

  // bin/learn readonly (#204): a copy of the learning as plain files, for any static web server, to
  // show someone. Served here at a sub-path by a server of a few lines (no app code), as it would be
  // on someone's site: the mark, the conversation with its pictures, a wiki page, the map and a
  // visual are there; nothing to write with is, and no request writes or reaches a live API. What is
  // private, app talk, the learner model and rubrics are not in its files.
  await test('bin/learn readonly: a static copy that works at a sub-path of any web server, marked, with nothing to write and nothing private in it', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-ro-home-'));
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'learn-ro-')), 'copy');
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(home, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(home, 'learner'), { recursive: true });
    fs.writeFileSync(path.join(home, 'feedback.md'), '# Feedback\n\n- [ ] 2026-01-09 (learner): FEEDBACK-WORDS\n');
    const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    fs.mkdirSync(path.join(home, 'topics/demo/media'));
    fs.writeFileSync(path.join(home, 'topics/demo/media/dot.png'), PNG1);
    fs.writeFileSync(path.join(home, 'topics/demo/media/active.svg'), '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="9" height="9"/></svg>');
    fs.writeFileSync(path.join(home, 'topics/demo/media/index.json'), JSON.stringify({ 'dot.png': { author: 'A', license: 'CC0', source: 'https://example.org' } }));
    fs.mkdirSync(path.join(home, 'topics/demo/uploads'));
    fs.writeFileSync(path.join(home, 'topics/demo/uploads/2026-01-09-photo.png'), PNG1);
    fs.writeFileSync(path.join(home, 'topics/demo/uploads/2026-01-09-data.csv'), 'a,b\n1,2\n');
    fs.writeFileSync(path.join(home, 'topics/demo/uploads/2026-01-09-unsent.png'), PNG1);
    const at = n => `2026-01-09T10:0${n}:00.000Z`, E = (n, o) => ({ id: `2026-01-09.${n}`, ts: at(n), topic: 'demo', ...o });
    const day = [
      E(1, { role: 'tutor', kind: 'message', text: 'A picture of a dot: ![a dot](media:dot.png)\n\n:::private\nSECRET-HEALTH words\n:::\n\nWhat do you see?', question: true, expect: 'RUBRIC-WORDS', skills: ['1.1'], track: 'a' }),
      E(2, { role: 'user', kind: 'answer', text: 'My photo of it. ASIDE-FREE', replyTo: '2026-01-09.1', toTutor: ['ASIDE-WORDS'], files: [{ name: '2026-01-09-photo.png', type: 'image/png', size: 70, orig: 'photo.png' }, { name: '2026-01-09-data.csv', type: 'application/octet-stream', size: 8, orig: 'data.csv' }], track: 'a' }),
      E(3, { role: 'user', kind: 'ask', text: 'PRIVATE-WORDS about my medication', track: 'a' }),
      E(4, { role: 'tutor', kind: 'tag', tag: 'private', ids: ['2026-01-09.3'] }),
      E(5, { role: 'user', kind: 'meta', meta: true, text: 'APPTALK-WORDS: the button is odd' }),
    ];
    fs.writeFileSync(path.join(home, 'topics/demo/journal/2026-01-09.jsonl'), day.map(e => JSON.stringify(e)).join('\n') + '\n');
    fs.mkdirSync(path.join(home, 'topics/cells/journal'), { recursive: true });
    fs.writeFileSync(path.join(home, 'topics/cells/journal/2026-01-09.jsonl'), JSON.stringify({ id: '2026-01-09.1', ts: at(1), topic: 'cells', role: 'tutor', kind: 'message', text: 'Watch it cross:\n\n![the ball crosses](visual:ball-crosses)' }) + '\n');
    const env = { ...ENV, LEARN_HOME: home };
    const ro = (...a) => spawnSync(process.execPath, [BIN, 'readonly', ...a], { env, encoding: 'utf8' });
    let srv = null;
    try {
      // where it may go: not into the data home, the code checkout, or a folder that holds something else
      assert(/inside the data home/.test(ro(path.join(home, 'x')).stderr), 'into the data home');
      assert(/inside the code checkout/.test(ro(path.join(CODE, 'ro-copy')).stderr) && !fs.existsSync(path.join(CODE, 'ro-copy')), 'into the code checkout');
      fs.mkdirSync(out); fs.writeFileSync(path.join(out, 'mine.txt'), 'x');
      assert(/not empty/.test(ro(out).stderr) && fs.existsSync(path.join(out, 'mine.txt')), 'over a folder with other things in it');
      fs.rmSync(out, { recursive: true });
      const r = ro(out);
      assert(r.status === 0, r.stderr);
      assert(/demo \(How LLMs work \(demo\)\): \d+ messages, 3 wiki pages, 1 term page, 1 picture, 0 visual files, 1 attached file/.test(r.stdout) && /cells .*2 visual files/.test(r.stdout), 'what went in: ' + r.stdout);
      assert(/1 SVG picture with script in it[^\n]*demo\/active\.svg/.test(r.stdout) && !fs.existsSync(path.join(out, 'media/demo/active.svg')), 'an SVG that would run script on the site: ' + r.stdout);
      assert(/1 message marked private/.test(r.stdout) && /1 app-talk entry/.test(r.stdout) && /1 attached file that aren't images or PDFs/.test(r.stdout) && /the learner model/.test(r.stdout), 'what was left out: ' + r.stdout);
      assert(r.stdout.includes(`python3 -m http.server 8000 --bind 127.0.0.1 --directory ${JSON.stringify(out)}`), 'the command to look at it: ' + r.stdout);
      assert(ro(out).status === 0, 'made again over an earlier copy');
      // what is in its files
      const files = []; const walk = d => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, n.name); if (n.isDirectory()) walk(p); else files.push(p); } }; walk(out);
      const data = files.filter(f => /\.(json|html|txt)$/.test(f)).map(f => fs.readFileSync(f, 'utf8')).join('\n');
      // (the misconceptions on a skill, topic.json, are the learner model as much as notes.json's)
      for (const w of ['SECRET-HEALTH', 'PRIVATE-WORDS', 'APPTALK-WORDS', 'ASIDE-WORDS', 'RUBRIC-WORDS', 'FEEDBACK-WORDS', 'Synthetic fixture profile', 'Thought logits were already probabilities', 'Mixed up loss and accuracy', home]) assert(!data.includes(w), `${w} is in the copy`);
      assert(data.includes('ASIDE-FREE') && data.includes('media:dot.png'), 'the lesson itself is in it');
      for (const f of ['media/demo/dot.png', 'uploads/demo/2026-01-09-photo.png', 'visuals/cells/ball-crosses.js', 'visuals/cells/_kit.js', 'api/topic/demo.json', 'api/topic/cells.json', 'api/glossaries.json', 'js/app.js'])
        assert(fs.existsSync(path.join(out, f)), 'missing ' + f);
      for (const f of ['uploads/demo/2026-01-09-data.csv', 'uploads/demo/2026-01-09-unsent.png', 'feedback.md', 'config.json', 'api/pill']) assert(!fs.existsSync(path.join(out, f)), 'in it: ' + f);
      assert(!files.some(f => /\.(cjs|mjs)$/.test(f) || f.includes(`${path.sep}app${path.sep}`)), 'server code in the copy');
      // served as plain files, under /sub/, by a server that knows nothing of the app
      const log = [];
      const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
      srv = http.createServer((q, s) => {
        log.push(`${q.method} ${q.url}`);
        let p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
        if (q.method !== 'GET' || !p.startsWith('/sub/')) { s.writeHead(q.method !== 'GET' ? 405 : 404); return s.end(); }
        p = p.slice(4); if (p.endsWith('/')) p += 'index.html';
        const f = path.join(out, path.normalize(p));
        if (!f.startsWith(out) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end(); }
        s.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
      });
      await new Promise(res => srv.listen(Number(SPARE[201]), '127.0.0.1', res));
      const SUB = `http://127.0.0.1:${SPARE[201]}/sub/`;
      await page.nav(`${SUB}#/demo/learn`, 1500);
      await page.waitFor(`document.querySelectorAll('#thread .msg').length > 10`);
      assert(/^Read-only copy · /.test(await page.eval(`document.querySelector('#roBadge')?.textContent`)) && await page.eval(`document.documentElement.classList.contains('readonly')`), 'the mark');
      await page.waitFor(`[...document.querySelectorAll('#thread img')].filter(i => i.complete && i.naturalWidth > 0).length >= 2`, { timeout: 5000 }).catch(() => {});
      const imgs = await page.eval(`JSON.stringify([...document.querySelectorAll('#thread img')].map(i => [i.getAttribute('src'), i.complete && i.naturalWidth > 0]))`);
      assert(/"media\/demo\/dot\.png",true/.test(imgs) && /"uploads\/demo\/2026-01-09-photo\.png",true/.test(imgs), 'the picture and the attached photo: ' + imgs);
      assert(!(await page.eval(`document.querySelector('#thread').innerText.includes('PRIVATE-WORDS') || !!document.querySelector('.att-file')`)), 'a private message or the CSV chip shown');
      // nothing to write with: no box, no tutor status, no away or settings, no button that asks the tutor, no new topic
      const shownToWrite = `[...document.querySelectorAll('textarea, input:not([type=search]):not([type=range]):not([type=checkbox]), .writes, #status, #awayBtn, #systemBtn, .corner-btns, .choice-send')].filter(e => e.offsetParent || e.getClientRects().length).map(e => e.id || e.className).join(' ')`;
      const noWrite = async where => { const w = await page.eval(shownToWrite); assert(!w, `${where}: shown: ${w}`); };
      await noWrite('learn');
      assert(!(await page.eval(`[...document.querySelectorAll('#topicSel option')].some(o => o.value === '__new')`)), 'new topic offered');
      await page.shot('readonly-learn');
      await page.nav(`${SUB}#/demo/wiki/page/residual-stream`, 1200);
      await page.waitFor(`document.querySelector('.page-md')?.innerText.includes('layer by layer')`);
      await page.nav(`${SUB}#/demo/map`, 1200);
      await page.waitFor(`document.querySelectorAll('.map-node').length > 3`);
      await page.eval(`document.querySelector('.map-node').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`); await sleep(400);
      await noWrite('map, a node open');
      await page.nav(`${SUB}#/demo/questions`, 900); await noWrite('questions');
      await page.nav(`${SUB}#/demo/notebook/you`, 900);
      assert(!(await page.eval(`!!document.querySelector('.tabs [data-tab="you"]')`)) && await page.eval(`!!document.querySelector('.tabs [data-tab="cheatsheet"].on')`), 'the learner model is not in the copy, its tab neither');
      await page.nav(`${SUB}#/demo/system`, 900);
      assert(await page.eval(`document.body.dataset.view`) === 'learn', 'the settings page in a copy');
      await page.nav(`${SUB}#/cells/learn`, 1200);
      await page.waitFor(`document.querySelector('#thread .visual-body svg, #thread .viz-err-msg')`, { timeout: 6000 });
      assert(!(await page.eval(`!!document.querySelector('#thread .viz-err-msg')`)), 'the visual did not draw: ' + await page.eval(`document.querySelector('#thread').innerText.slice(0, 300)`));
      // the app's own requests are answered from the copy; a write is refused in the page, never sent
      const card = await page.eval(`fetch('/api/msg/demo/2026-01-09.1').then(r => r.json()).then(j => j.topic + ' ' + j.entry.id + ' ' + (j.entry.expect || ''))`);
      assert(card === 'demo 2026-01-09.1 ', 'another topic\'s message, for its card: ' + card);
      assert(await page.eval(`fetch('/api/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(r => r.status)`) === 403, 'a write');
      assert(await page.eval(`fetch('/api/waiting').then(r => r.json()).then(j => j.asks.open.length)`) === 0, 'an empty answer for what is not in the copy');
      const bad = log.filter(l => !l.startsWith('GET /sub/') || /\/api\/(?!(topics|glossaries|learner)\.json|topic\/[a-z0-9-]+\.json)/.test(l));
      assert(!bad.length, 'requests a copy should never make: ' + bad.join(', '));
    } finally {
      srv?.close();
      fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(path.dirname(out), { recursive: true, force: true });
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });

  console.log('\nLanguage');
  // The learner's language (config.json "language"; docs/formats.md): asked on the new-topic page
  // while there is no topic, the page in it at once, kept after the first topic (the topics, notes
  // and wiki are written in it). English, the default, is unchanged: t() returns its key.
  await test('language: every key the UI looks up has a Polish entry (test/i18n.mjs); English stays the default with nothing to choose once topics exist', async () => {
    const r = spawnSync(process.execPath, [path.join(CODE, 'test', 'i18n.mjs')], { encoding: 'utf8' });
    assert(r.status === 0, 'test/i18n.mjs:\n' + r.stdout + r.stderr);
    const js = await (await fetch(`${BASE}/js/settings.js`)).text();
    assert(/LANG = "en"/.test(js) && /LANGUAGES = null/.test(js) && !/i18n/.test(js), 'settings.js with topics and no language: ' + js);
    await page.nav(`${BASE}/#/new`, 900);
    assert(await page.eval(`!!document.querySelector('.nt-form') && !document.querySelector('.nt-setup') && document.documentElement.lang !== 'pl'`), 'a setup to choose with topics there');
    let refused = ''; try { await api('/api/setup', { language: 'pl' }); } catch (e) { refused = e.message; }
    const cfg = fs.existsSync(path.join(HOME, 'config.json')) ? fs.readFileSync(path.join(HOME, 'config.json'), 'utf8') : '';
    assert(/before the first topic/.test(refused) && !/"language"/.test(cfg), 'the language changed with topics there: ' + refused + ' ' + cfg);
    await page.nav(`${BASE}/#/demo/learn`, 900);
  });

  await test('language: chosen on the first screen (the page turns Polish at once, the draft kept), stored in config.json, closed with the first topic; resume and a read-only copy carry it', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-lang-'));
    const port = SPARE[202], base = `http://localhost:${port}`, env = { ...ENV, LEARN_HOME: home, LEARN_PORT: port };
    const srv = serveOwn(env);
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'learn-lang-ro-')), 'copy');
    try {
      await srv.up(() => fetch(`${base}/api/ping`).then(r => r.ok).catch(() => false));
      await page.nav(`${base}/`, 1200);
      await page.waitFor(`document.querySelector('.nt-lang')`);
      const seg = await page.eval(`JSON.stringify([...document.querySelectorAll('.nt-lang button')].map(b => [b.textContent, b.classList.contains('on')]))`);
      assert(seg === '[["English",true],["Polski",false]]', 'the choice: ' + seg);
      await page.eval(`(() => { const g = document.querySelector('#ntGoal'); g.value = 'Jak działa tęcza'; g.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await page.click('.nt-lang button[lang="pl"]', 300);
      await page.waitFor(`document.documentElement.lang === 'pl' && !!document.querySelector('.nt-form')`);
      const r = await page.eval(`JSON.stringify({ head: document.querySelector('.nt-card:not(.nt-setup) .group-h').textContent, goal: document.querySelector('#ntGoal').value, on: document.querySelector('.nt-lang button.on')?.textContent, start: document.querySelector('.nt-start').textContent.trim() })`);
      const o = JSON.parse(r);
      assert(o.head.startsWith('Cześć! Czego chcesz się nauczyć?') && o.goal === 'Jak działa tęcza' && o.on === 'Polski' && o.start === 'Zaczynamy', 'after choosing Polish: ' + r);
      assert(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).language === 'pl', 'config.json');
      await page.shot('language-choice');
      // the first topic closes the choice
      await page.click('.nt-start', 300);
      await page.waitFor(`/\\/learn$/.test(location.hash)`);
      const slug = (await page.eval(`location.hash`)).split('/')[1];
      const js = await (await fetch(`${base}/js/settings.js`)).text();
      assert(/import d from '..\/i18n\/pl.js'/.test(js) && /LANG = "pl"/.test(js) && /LANGUAGES = null/.test(js), 'settings.js after the first topic: ' + js);
      const back = await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ language: 'en' }) });
      assert(back.status === 400 && JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).language === 'pl', 'changed after the first topic: ' + back.status);
      await page.nav(`${base}/#/new`, 900);
      assert(await page.eval(`!document.querySelector('.nt-setup') && document.documentElement.lang === 'pl'`), 'still offered after the first topic');
      // the tutor is told, in English, to write Polish
      const res = spawnSync(process.execPath, [BIN, 'resume', slug], { env, encoding: 'utf8' });
      assert(res.status === 0 && /LANGUAGE: the learner reads Polish only/.test(res.stdout), 'resume: ' + res.stdout.slice(0, 400) + res.stderr);
      // a read-only copy speaks it too, and offers nothing to choose
      const ro = spawnSync(process.execPath, [BIN, 'readonly', out], { env, encoding: 'utf8' });
      assert(ro.status === 0, ro.stderr);
      const rojs = fs.readFileSync(path.join(out, 'js', 'settings.js'), 'utf8');
      assert(/LANG = "pl"/.test(rojs) && /LANGUAGES = null/.test(rojs) && fs.existsSync(path.join(out, 'i18n', 'pl.js')), 'the copy: ' + rojs);
    } finally {
      srv.kill();
      fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(path.dirname(out), { recursive: true, force: true });
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });

  // Who is learning, on the same first screen: a child gets the child rules (the brief, the one-box
  // page), an age kept as a year of birth, and own words without the adult default; switching back
  // gives the adult default again and forgets the age. Closed with the first topic, like the language.
  await test('setup: "a child" on the first screen (the page turns to child mode at once, an age kept as a year of birth, the adult default "Crocker\'s rules." taken out of their own words and put back for an adult); the tutor is told, the child rules can\'t be changed after the first topic', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-setup-'));
    const port = SPARE[204], base = `http://localhost:${port}`, env = { ...ENV, LEARN_HOME: home, LEARN_PORT: port };
    const srv = serveOwn(env);
    const cfg = () => JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'));
    const own = () => (fs.readFileSync(path.join(home, 'learner', 'profile.md'), 'utf8').match(/^## In my own words[^\n]*\n([\s\S]*?)(?=^## )/m) || [])[1] || '';
    try {
      await srv.up(() => fetch(`${base}/api/ping`).then(r => r.ok).catch(() => false));
      await page.nav(`${base}/`, 1200);
      await page.waitFor(`document.querySelector('.nt-who button.on')?.dataset.v === 'adult'`);
      assert(/Crocker's rules\./.test(own()), 'the adult default in a fresh profile: ' + own());
      await page.click('.nt-who button[data-v="child"]', 300);
      await page.waitFor(`document.documentElement.dataset.audience === 'child' && !!document.querySelector('#ntAge')`);
      assert(await page.eval(`!document.querySelector('#ntWhy') && !document.querySelector('#ntKnow') && document.querySelector('.nt-who button.on')?.dataset.v === 'child'`), 'the child page: one box');
      assert(cfg().audience === 'child' && !/Crocker/.test(own()), 'stored: ' + JSON.stringify(cfg()) + ' / ' + own());
      await page.eval(`(() => { const a = document.querySelector('#ntAge'); a.value = '9'; a.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await until(() => cfg().birthYear === new Date().getFullYear() - 9, 'the age as a year of birth: ' + JSON.stringify(cfg()));
      await page.shot('setup-child');
      // back to an adult: the default comes back, the age goes; and a child again
      await page.click('.nt-who button[data-v="adult"]', 300);
      await page.waitFor(`document.documentElement.dataset.audience !== 'child' && !!document.querySelector('#ntWhy') && !document.querySelector('#ntAge')`);
      assert(cfg().audience === 'adult' && cfg().birthYear == null && /Crocker's rules\./.test(own()), 'back to an adult: ' + JSON.stringify(cfg()));
      await page.click('.nt-who button[data-v="child"]', 300);
      await page.waitFor(`document.documentElement.dataset.audience === 'child' && !!document.querySelector('#ntAge')`);
      assert((await page.eval(`document.querySelector('#ntAge').value`)) === '', 'the age came back');
      let bad = ''; try { await (async () => { const r = await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ age: 40 }) }); if (!r.ok) throw new Error((await r.json()).error); })(); } catch (e) { bad = e.message; }
      assert(/3 to 18/.test(bad), 'an age out of range: ' + bad);
      // an age typed and Start pressed at once: saved before the topic closes the setup
      await page.eval(`(() => { const a = document.querySelector('#ntAge'); a.value = '9'; a.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      // the first topic closes it; the tutor is told who it teaches
      await page.eval(`(() => { const g = document.querySelector('#ntGoal'); g.value = 'Why is the sky blue'; g.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await page.eval(`document.querySelector('.nt-start').click()`);
      await page.waitFor(`/\\/learn$/.test(location.hash)`);
      assert(cfg().birthYear === new Date().getFullYear() - 9, 'the age typed just before Start: ' + JSON.stringify(cfg()));
      const slug = (await page.eval(`location.hash`)).split('/')[1];
      const res = spawnSync(process.execPath, [BIN, 'resume', slug], { env, encoding: 'utf8' });
      assert(res.status === 0 && /YOUNG LEARNER: the learner is a child, about 9 years old now/.test(res.stdout) && /never change "audience"/.test(res.stdout) && /NEW TOPIC: .*young-learner\.md/.test(res.stdout), 'resume: ' + res.stdout.slice(0, 600) + res.stderr);
      const back = await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ audience: 'adult' }) });
      assert(back.status === 400 && cfg().audience === 'child', 'changed after the first topic');
      assert(/SETUP = null/.test(await (await fetch(`${base}/js/settings.js`)).text()), 'the setup still offered');
      // the instructions page asks a child about themselves
      await page.nav(`${base}/#/${slug}/system/instructions`, 1200);
      await page.waitFor(`!!document.querySelector('#instrBox')`);
      assert(/about yourself/.test(await page.eval(`document.querySelector('#instrBox').placeholder`)), 'the child\'s instructions page');
    } finally {
      srv.kill(); fs.rmSync(home, { recursive: true, force: true });
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });

  // Every view in Polish on the fixture topics: no error in the page (a t() used without its import
  // fails only when its code runs), and what of the app's own chrome is still English is listed, for
  // whoever adds the next strings (the content itself is the fixture's, English, and not looked at).
  await test('language: every view runs in Polish without an error; English left in the app\'s own chrome is listed', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-pl-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(home, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(home, 'learner'), { recursive: true });
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ language: 'pl' }));
    const port = SPARE[203], base = `http://localhost:${port}`;
    const srv = serveOwn({ ...ENV, LEARN_HOME: home, LEARN_PORT: port });
    const left = new Map();
    try {
      await srv.up(() => fetch(`${base}/api/ping`).then(r => r.ok).catch(() => false));
      const views = ['demo/learn', 'demo/tree', 'demo/map', 'demo/wiki', 'demo/wiki/page/residual-stream', 'demo/notebook/cheatsheet', 'demo/notebook/you', 'demo/questions', 'demo/system', 'demo/tell', 'demo/waiting', 'cells/learn', 'new'];
      for (const v of views) {
        await page.nav(`${base}/#/${v}`, 1300);
        assert(await page.eval(`document.documentElement.lang`) === 'pl', v + ': not in Polish');
        if (page.errors.length) throw new Error(`${v}: browser errors:\n    ` + page.errors.join('\n    '));
        // the chrome: everything but what the tutor, the topic and the learner wrote
        const words = await page.eval(`(() => {
          const skip = '.msg-body, .md, .page-md, .term-body, .gloss-def, .visual-body, .cheat, .map-node, .tree-name, .skill-name, svg text, code, pre, kbd, textarea, #topicSel, .profile-md, .notes-md';
          const out = new Set(), en = /\\b(the|and|you|your|with|from|this|that|for|is|are|not|of|to|click|open|show|hide|close)\\b/i;
          const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let n; (n = walk.nextNode());) { const el = n.parentElement, s = n.nodeValue.trim();
            if (s.length > 3 && el && el.getClientRects().length && !el.closest(skip) && en.test(s)) out.add(s.slice(0, 90)); }
          for (const el of document.querySelectorAll('[title], [placeholder], [aria-label]')) { if (el.closest(skip)) continue;
            for (const a of ['title', 'placeholder', 'aria-label']) { const s = el.getAttribute(a); if (s && en.test(s)) out.add('@' + a + ': ' + s.slice(0, 90)); } }
          return [...out]; })()`);
        for (const w of words) if (!left.has(w)) left.set(w, v);
      }
      if (left.size) console.log(`    (English left in the chrome, ${left.size}: maybe content, maybe a string to wrap)\n` + [...left].slice(0, 60).map(([w, v]) => `      ${v}: ${w}`).join('\n'));
    } finally {
      srv.kill(); fs.rmSync(home, { recursive: true, force: true });
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });

  console.log('\nPhone');
  // the text of the question the box answers: its copy above the box, or (hidden, as a phone starts:
  // #243) the question in the message the box marks
  const BOXQ = `(document.querySelector('#composer .box-q') || document.querySelector('#thread .msg.pending-q .callout-question'))?.innerText || ''`;
  // The tutor learned they were on the phone only from their first message, and then they waited
  // while it prepared: opening the app there tells a listening tutor, once (#185 follow-up).
  // (first of the phone tests: the server tells a topic's tutor once an hour)
  await test('phone: opening the app on a phone tells the listening tutor once (not a message, nothing in the conversation, nothing to reply to); not again on a reload; never from a desktop', async () => {
    const opened = () => fakeLog().filter(l => l.event === 'waited' && /OPENED THE APP ON THE PHONE/.test(l.out));
    await tutorOnDemo();
    const n0 = opened().length, j0 = journal().length;
    await page.nav(`${BASE}/#/demo/learn`, 300);
    await page.eval(`localStorage.removeItem('learn:phoneOpenTold:demo')`);
    // the desktop, a narrow window included: nothing
    await page.size(390, 844);
    await page.nav(`${BASE}/#/demo/learn`, 1500);
    assert(opened().length === n0 && journal().length === j0 && !fs.readdirSync(path.join(HOME, 'state/inbox')).some(f => /phone-open/.test(f)), 'a desktop window says nothing about a phone');
    try {
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/demo/learn`, 300);
      const out = (await until(() => opened()[n0], 'wait printed the phone notice')).out;
      assert(/── THE LEARNER OPENED THE APP ON THE PHONE ── Not a message/.test(out) && !/── (ANSWER|ASK|ACTION|PHONE-OPEN) /.test(out) && /\(no reply: /.test(out) && !/\(reply: /.test(out), 'wait: a notice, nothing to reply to: ' + out);
      // thread b closed or open, the tutor is told what fits: never to open b on the desk unasked
      assert(/queued in thread b \(|prepared, not posted: thread b isn't open/.test(out) && !/open b first/.test(out), 'wait: reviews ready without opening b unasked: ' + out);
      await sleep(800);
      // nothing in the journal for a phone that only came to the front (a glance at it in a pocket, #239)
      assert(journal().length === j0, 'opening is not noted: ' + JSON.stringify(journal().slice(j0)));
      // its first touch: only the app's note that the phone is in hand, for what it holds back (journal.js queueState, #220)
      await page.tap('#threadScroll', 300);
      await until(() => journal().length > j0, 'the phone noted at its first touch');
      await sleep(300);
      const added = journal().slice(j0);
      assert(added.length === 1 && added[0].kind === 'tag' && added[0].tag === 'phone' && added[0].role === 'system', 'nothing in the conversation: ' + JSON.stringify(added));
      assert(!fakeLog().some(l => l.event === 'replied' && /phone-open/.test(l.id || '')), 'the tutor did not take it for a message');
      // a reload, the app back from the background, a touch: not again (the app's own hour, and the server's; the journal has the phone)
      await page.nav(`${BASE}/#/demo/learn`, 1500);
      await page.tap('#threadScroll', 300);
      await sleep(500);
      assert(opened().length === n0 + 1 && journal().length === j0 + 1, 'told once, noted once: ' + opened().length + ' ' + JSON.stringify(journal().slice(j0)));
      const again = await api('/api/phone-open', { topic: 'demo' });
      assert(!again.told && /hour/.test(again.why) && !again.retry, 'the server tells a topic\'s tutor once an hour: ' + JSON.stringify(again));
    } finally {
      await page.size(1400, 900);
    }
    // a `wait` on older code prints any queued entry as "── <KIND>  id=… ──" and its text: the notice
    // must read for what it is there too, never as an answer or an ask
    const e = JSON.parse(execFileSync(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(path.join(CODE, 'app/session.js'))}).phoneOpenEntry('demo')))`], { env: ENV, encoding: 'utf8' }));
    assert(!['answer', 'ask', 'action', 'start', 'meta'].includes(e.kind) && e.role !== 'user' && /^\(Not a message from the learner/.test(e.text), 'what an older wait would print: ' + JSON.stringify(e));
  });
  // The learner reads and answers on a phone too (#185): a side panel there used to cover the
  // screen with its close button off it to the right, and the page scrolled sideways.
  await test('phone (390px, touch): every view fits the width, the bar too; the side panels cover the screen and close by their button, Esc and Back; text big enough to read and to type in; the desktop is as it was', async () => {
    // a fresh page: no reload left pending by an earlier test (one fires after 90 s without input).
    // (In the full suite the #189 steps below came back with an empty history log, a new page: that was
    // not such a reload but the tab's history being full, #203, now a step of its own below.)
    await page.eval(`location.reload()`).catch(() => {}); await sleep(1500);
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    const origin0 = await page.eval(`performance.timeOrigin`), pending0 = await page.eval(`!document.querySelector('#reloadBtn')?.hidden`);
    const desk = await page.eval(`({ dock: document.body.classList.contains('dock-open'), left: !document.body.classList.contains('left-closed'), stored: localStorage['learn:dockOpen'] })`);
    const state = () => page.eval(`({ dock: document.body.classList.contains('dock-open'), left: !document.body.classList.contains('left-closed'), overlay: !!history.state?.overlay })`);
    // (one thread: with two open the phone shows b alone, which may hold no message to measure)
    try { learn('track', '--topic', 'demo', 'close'); await sleep(300); } catch {}
    const deskZoom = await page.eval(`localStorage['learn:mapZoom'] ?? null`);
    // a desktop window narrowed past a phone's width: the panels close (open, they were two
    // overlays stacked, and Back left the page), and widened, they are back as they were
    await page.size(390, 844); await sleep(300);
    let n = await state();
    assert(!n.dock && !n.left && !n.overlay, 'narrowed: the panels closed: ' + JSON.stringify(n));
    await page.size(1400, 900); await sleep(300);
    n = await state();
    assert(n.dock === desk.dock && n.left === desk.left && await page.eval(`localStorage['learn:dockOpen']`) === desk.stored, 'widened: as they were: ' + JSON.stringify({ n, desk }));
    // widened with a panel open in the narrow window, a step taken inside it: its history entries
    // go with it, so the desktop's next Back is a real one (they stayed, and two Backs did nothing, #189)
    // (each step waits for what it does, not a fixed time; and every history call and popstate of the page from here
    // is logged, so a failure says what moved: this once landed on an entry without zzBefore in the full suite, and
    // passed alone and under load)
    const trace = () => page.eval(`(() => { const L = window.__hlog = [], t0 = performance.now(), at = () => Math.round(performance.now() - t0);
      for (const k of ['pushState', 'replaceState', 'go', 'back']) { const f = history[k].bind(history); history[k] = (...a) => { L.push(at() + ' ' + k + ' ' + JSON.stringify(a[0] ?? null) + ' @' + (new Error().stack.split('\\n')[2] || '').trim().replace(/^at /, '').replace(location.origin, '')); return f(...a); }; }
      addEventListener('popstate', () => L.push(at() + ' popstate ' + JSON.stringify(history.state)));
      addEventListener('hashchange', () => L.push(at() + ' hashchange ' + location.hash)); })()`);
    const hlog = () => page.eval(`(window.__hlog || []).join(' | ')`);
    const isPhone = on => page.waitFor(`document.documentElement.classList.contains('phone') === ${on}`);
    const deeper = async () => {
      await page.eval(`document.querySelector('#dockBtn').click()`); await page.waitFor(`!!history.state?.overlay && document.body.classList.contains('dock-open')`);
      await page.eval(`document.querySelector('.dock-head .seg button').click()`); await page.waitFor(`!!document.querySelector('.dock-body .gl-item')`);
      await page.eval(`document.querySelector('.dock-body .gl-item').click()`); await page.waitFor(`history.state?.dockStep === 1`);
      return page.eval(`({ dock: document.body.classList.contains('dock-open'), step: history.state?.dockStep || 0, overlay: !!history.state?.overlay, len: history.length })`);
    };
    // Both again with the tab's history full (#203): Chrome keeps 50 entries a tab and, full, drops the oldest one a page
    // pushed over without a tap (these scripted clicks are not taps), not the oldest of all. With 50 other pages before
    // the app's, that is the entry under the panel: go(-2) counted from the entries pushed went past the app's own, to the
    // page before it, which loaded (every full suite failed here on 12-07: a long suite's tab is full). The app's Back
    // goes no further than its own entries (web/js/back.js).
    for (const full of [false, true]) {
      const at = full ? ' (the tab\'s history full)' : '';
      if (full) {
        for (let i = 0; i < 50; i++) await page.nav(`data:text/html,${i}`, 20);
        await page.nav(`${BASE}/#/demo/learn`, 300); await page.waitFor(`!!document.querySelector('.thread')`);
      }
      const origin = await page.eval(`performance.timeOrigin`);
      await page.size(390, 844); await isPhone(true); await sleep(200);
      await trace();
      await page.eval(`history.replaceState({ ...(history.state || {}), zzBefore: 1 }, '')`);
      const deep = await deeper();
      await page.size(1400, 900); await isPhone(false);
      await page.waitFor(`!history.state?.overlay`).catch(() => {}); await sleep(300);
      n = { ...(await state()), before: await page.eval(`history.state?.zzBefore === 1`), hash: await page.eval(`location.hash`), len: await page.eval('history.length') };
      assert(deep.dock && deep.step === 1 && deep.overlay && (!full || deep.len === 50) && n.before && !n.overlay && n.hash === '#/demo/learn' && n.dock === desk.dock && n.left === desk.left, 'widened from a panel two entries deep' + at + ': back on the entry from before it: ' + JSON.stringify({ deep, n, desk, log: await hlog(), reloadedSinceStart: (await page.eval(`performance.timeOrigin`)) !== origin, reloadPendingAtStart: pending0 }));
      // the same two entries deep, and the page reloaded (a new version of the app, a pull to refresh): the app starts with
      // the panels closed and takes both entries back (from the entries themselves: it took one, the panel's own count was
      // gone with the reload, and the step's entry stayed, a Back that did nothing)
      await page.size(390, 844); await isPhone(true); await sleep(200);
      await page.eval(`history.replaceState({ ...(history.state || {}), zzBefore: 2 }, '')`);
      const deep2 = await deeper();
      await page.nav(`${BASE}/#/demo/learn`, 300);
      await page.waitFor(`!!document.querySelector('.thread') && !history.state?.overlay`).catch(() => {}); await sleep(300);
      const re = await page.eval(`({ before: history.state?.zzBefore === 2, overlay: !!history.state?.overlay, step: history.state?.dockStep || 0, dock: document.body.classList.contains('dock-open'), href: location.href })`);
      assert(deep2.step === 1 && (!full || deep2.len === 50) && re.before && !re.overlay && !re.dock, 'reloaded two entries deep' + at + ': the panel closed and both its entries taken back: ' + JSON.stringify({ deep2, re }));
      // a step back by the panel's own Back, then the panel closed by its button: on the page under it, in the app (full:
      // Chrome dropped the entry under the panel again, and none of the app's own is left below the panel's: that entry is
      // made the page's, and the closing goes on as after a Back)
      const origin3 = await page.eval(`performance.timeOrigin`);
      await page.eval(`history.replaceState({ ...(history.state || {}), zzBefore: 3 }, '')`);
      const deep3 = await deeper();
      await page.eval(`document.querySelector('.dock-body .crumb button').click()`); await page.waitFor(`history.state?.overlay && !history.state?.dockStep`).catch(() => {});
      await page.eval(`document.querySelector('.dock-head .icon-btn').click()`);
      await page.waitFor(`!history.state?.overlay && !document.body.classList.contains('dock-open')`).catch(() => {}); await sleep(300);
      const cl = await page.eval(`({ before: history.state?.zzBefore === 3, overlay: !!history.state?.overlay, step: history.state?.dockStep || 0, dock: document.body.classList.contains('dock-open'), same: performance.timeOrigin === ${origin3}, back: window.navigation?.currentEntry.index > 0 && navigation.entries()[navigation.currentEntry.index - 1].sameDocument })`);
      assert(deep3.step === 1 && (!full || deep3.len === 50) && cl.before && !cl.overlay && !cl.step && !cl.dock && cl.same && (!full || cl.back === false), 'a step back in the panel, then closed by its button' + at + ': on the page under it, in the app: ' + JSON.stringify({ deep3, cl }));
      await page.size(1400, 900); await isPhone(false);
    }
    try {
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/demo/learn`, 1500);
      assert(await page.eval(`document.documentElement.classList.contains('phone')`), 'the phone layout is on');
      // the topic's name reads whole: drawn over the select, on two lines if need be (the select cut it at "How LLMs v")
      const tn = await page.eval(`(() => { const n = document.querySelector('.topic-name'), s = document.querySelector('#topicSel'), b = n.getBoundingClientRect(), sb = s.getBoundingClientRect();
        return { text: n.textContent, opt: s.selectedOptions[0]?.text, whole: n.scrollHeight <= n.clientHeight + 1, inside: b.left >= sb.left && b.right <= sb.right && b.top >= sb.top && b.bottom <= sb.bottom, color: getComputedStyle(s).color }; })()`);
      assert(tn.text && tn.text === tn.opt && tn.whole && tn.inside && tn.color === 'rgba(0, 0, 0, 0)', 'the topic\'s name on a phone: ' + JSON.stringify(tn));
      // a glossary word has no href on a touch screen: a long press on a link opens the link menu, not a
      // selection for "Ask about this"; a link to a message keeps its own (#202)
      const words = await page.eval(`(() => { const t = [...document.querySelectorAll('.thread .term')]; return { n: t.length, href: t.filter(a => a.hasAttribute('href')).length }; })()`);
      assert(words.n > 0 && words.href === 0, 'glossary words on a phone: ' + JSON.stringify(words));
      let s = await state();
      assert(!s.dock && !s.left, 'a phone starts with the conversation, the panels closed: ' + JSON.stringify(s));
      for (const v of ['learn', 'map', 'tree', 'wiki', 'notebook', 'questions', 'system']) {
        await page.nav(`${BASE}/#/demo/${v}`, 900);
        const r = await page.eval(`(() => {
          const bar = [...document.querySelectorAll('.toolbar > *, .views a')].filter(e => e.offsetParent && e.getBoundingClientRect().width);
          return { w: innerWidth, sw: document.documentElement.scrollWidth, out: bar.filter(e => { const b = e.getBoundingClientRect(); return b.left < -0.5 || b.right > innerWidth + 0.5 || b.width < 30; }).map(e => e.id || e.className),
            label: document.querySelector('.views a.on')?.innerText.trim() };
        })()`);
        // (innerWidth stays 390: a page wider than the screen makes a phone zoom out to show it all)
        assert(r.w === 390 && r.sw <= 390, `${v}: the page is wider than the phone (${r.sw}px in ${r.w})`);
        assert(!r.out.length && (r.label || v === 'system'), `${v}: the bar's controls are not all on the screen, whole: ${r.out.join(', ')} (${r.label})`);
        await page.shot('phone-' + v);
        // the box for a question of their own: its placeholder whole in the box (it was cut at "kept here,")
        if (v === 'questions') {
          const ph = await page.eval(`(() => { const i = document.querySelector('#qAdd'), c = getComputedStyle(i), x = document.createElement('canvas').getContext('2d'); x.font = c.font;
            return { text: i.placeholder, need: Math.ceil(x.measureText(i.placeholder).width), room: i.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) }; })()`);
          assert(ph.text && ph.need <= ph.room, 'the kept question\'s placeholder fits the phone: ' + JSON.stringify(ph));
        }
        // the map opens at Fit: the whole of it on the screen (at 100% it was three screens wide),
        // and the desktop's zoom is left as it was
        if (v === 'map') {
          const m = await page.eval(`(() => { const b = document.querySelector('.map-svg').getBoundingClientRect(), v = document.querySelector('.map-canvas').parentElement.getBoundingClientRect();
            return { left: b.left, right: b.right, w: innerWidth, lvl: document.querySelector('#zoomLvl').textContent, stored: localStorage['learn:mapZoom'] ?? null, mid: Math.round((b.top + b.bottom) / 2 - (v.top + v.bottom) / 2), short: b.height < v.height / 2 }; })()`);
          assert(m.left >= 0 && m.right <= m.w && parseInt(m.lvl) < 100 && m.stored === deskZoom, 'the map on a phone starts at Fit: ' + JSON.stringify({ m, deskZoom }));
          // and in the middle of the canvas, not at its top over two thirds of empty dots
          assert(m.short && Math.abs(m.mid) <= 2, 'the map at Fit, in the middle of the screen: ' + JSON.stringify(m));
          // zoomed in, the map drawn again (map.json changed; a node's card closed by Back) keeps
          // the zoom and the place: it went back to Fit each time (#190)
          const zin = () => page.eval(`document.querySelector('.zoom button[title="Zoom in"]').click()`);
          await zin(); await zin(); await zin();
          await page.eval(`(() => { const b = document.querySelector('.map-canvas').parentElement; b.scrollLeft = 40; b.scrollTop = 30; })()`);
          const zoomed = () => page.eval(`(() => { const b = document.querySelector('.map-canvas').parentElement; return { lvl: document.querySelector('#zoomLvl').textContent, x: b.scrollLeft, y: b.scrollTop, title: document.querySelector('.view-bar h1').textContent }; })()`);
          const z0 = await zoomed();
          const mp = path.join(HOME, 'topics/demo/map.json'), mj = fs.readFileSync(mp, 'utf8');
          try {
            fs.writeFileSync(mp, mj.replace(/"title": "[^"]*/, '$& (redrawn)'));
            await page.waitFor(`/redrawn/.test(document.querySelector('.view-bar h1').textContent)`, { timeout: 5000 });
          } finally { fs.writeFileSync(mp, mj); }
          await page.waitFor(`!/redrawn/.test(document.querySelector('.view-bar h1').textContent)`, { timeout: 5000 });
          const z1 = await zoomed();
          await page.eval(`document.querySelector('.map-node').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`); await sleep(400);
          const card = await page.eval(`document.body.classList.contains('dock-open') && !!history.state?.overlay`);
          await page.eval(`history.back()`); await sleep(600);
          const z2 = await zoomed();
          assert(parseInt(z0.lvl) > parseInt(m.lvl) && z0.x > 0 && card && [z1, z2].every(z => z.lvl === z0.lvl && z.x === z0.x && z.y === z0.y) && !await page.eval(`document.body.classList.contains('dock-open')`),
            'the zoom and the place kept through a new map.json and a node\'s card closed by Back: ' + JSON.stringify({ fit: m.lvl, z0, z1, z2, card }));
          // Fit chosen again, a new map.json: at Fit still
          await page.eval(`[...document.querySelectorAll('.zoom button')].find(b => b.textContent === 'Fit').click()`);
          const fit = await zoomed();
          await page.eval(`import('/js/map.js').then(m => m.onTopic('map.json'))`); await sleep(200);
          assert((await zoomed()).lvl === fit.lvl && fit.lvl === m.lvl, 'Fit stays Fit when drawn again: ' + JSON.stringify({ fit, m }));
        }
      }
      await page.dark(false); await sleep(200); await page.shot('phone-wiki-light'); await page.dark(true);
      await page.nav(`${BASE}/#/demo/learn`, 1200);
      // the input: text at 16px (a smaller one makes iOS zoom in on focus), Send on the screen and big enough for a thumb
      // (#askBox: an earlier test can leave the box in Ask mode, which renames it)
      const box = await page.eval(`(() => { const t = document.querySelector('#answerBox, #askBox'), b = document.querySelector('.send-btn').getBoundingClientRect(); return { font: parseFloat(getComputedStyle(t).fontSize), send: [b.right <= innerWidth, b.bottom <= innerHeight, b.height >= 40], md: parseFloat(getComputedStyle(document.querySelector('.thread .md')).fontSize) }; })()`);
      assert(box.font >= 16 && box.send.every(Boolean) && box.md >= 15, 'the input and the text on a phone: ' + JSON.stringify(box));
      // the empty box's hint is one line (the desk's three took most of the box with the keyboard up), naming the markup
      const hl = await page.eval(`(() => { const hs = [...document.querySelectorAll('#composer .ta-back .ta-hint')], lh = hs[0] && parseFloat(getComputedStyle(hs[0]).lineHeight);
        return { n: hs.length, text: hs.map(x => x.textContent).join('|'), one: hs.every(x => x.getBoundingClientRect().height <= lh * 1.2 && x.scrollWidth <= x.clientWidth + 1) }; })()`);
      assert(hl.n === 1 && hl.one && /> /.test(hl.text), 'the empty box\'s hint on a phone: ' + JSON.stringify(hl));
      // the search: its results, without the keyboard line (arrows, Enter, Tab, Esc: nothing to a finger)
      await page.tap('#searchBtn', 400);
      await page.type('softmax'); await sleep(300);
      const sr = await page.eval(`({ rows: document.querySelectorAll('.search-box .sr-row, .search-box [class*="sr-"]').length, hint: getComputedStyle(document.querySelector('.search-hint')).display })`);
      assert(sr.rows > 0 && sr.hint === 'none', 'the search on a phone: ' + JSON.stringify(sr));
      await page.shot('phone-search');
      await page.key('Escape'); await sleep(300);
      // the skills sidebar: over the screen, closed by its own button
      await page.tap('#leftToggle', 400);
      s = await state();
      const cover = sel => page.eval(`(() => { const b = document.querySelector('${sel}').getBoundingClientRect(); return b.left === 0 && b.top === 0 && b.width === innerWidth && b.height === innerHeight; })()`);
      assert(s.left && s.overlay && await cover('#left'), 'the sidebar covers the screen: ' + JSON.stringify(s));
      await page.shot('phone-skills');
      await page.tap('#leftClose', 400);
      s = await state();
      assert(!s.left && !s.overlay, 'closed by its button, and the history entry it pushed is gone: ' + JSON.stringify(s));
      // the glossary: a term tapped in the conversation opens it over the screen, its close button on the screen
      // (in the full suite, earlier tests can leave the conversation's end with no glossary term in
      // it: a tutor remark that names one gives the step its term)
      if (!await page.eval(`!!document.querySelector('.thread .ref-term, .thread .term')`)) {
        // (two threads still open: post wants a thread, and the phone shows b)
        const say = (...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force', ...a], { env: ENV, input: 'A remark on the softmax, for the glossary on a phone.', encoding: 'utf8' });
        let r = say();
        if (r.status) r = say('--track', 'b', '--now');
        await until(() => page.eval(`!!document.querySelector('.thread .ref-term, .thread .term')`), 'a term in the conversation (post: ' + r.status + ' ' + String(r.stderr).slice(0, 300) + ')');
      }
      await page.eval(`(() => { const t = [...document.querySelectorAll('.thread .ref-term, .thread .term')].pop(); t.id = 'zz-phone-term'; })()`);
      await page.tap('#zz-phone-term', 600);
      s = await state();
      const close = await page.eval(`(() => { const b = document.querySelector('.dock-head .icon-btn').getBoundingClientRect(); return b.right <= innerWidth && b.left > innerWidth / 2 && b.top >= 0 && b.height >= 36; })()`);
      assert(s.dock && s.overlay && await cover('#dock') && close && await page.eval(`!!document.querySelector('.dock-body .crumb')`), 'a term opens over the screen, the close button in reach: ' + JSON.stringify(s));
      await page.shot('phone-term');
      await page.tap('.dock-head .icon-btn', 400);
      s = await state();
      assert(!s.dock && !s.overlay, 'closed by its button: ' + JSON.stringify(s));
      await page.tap('#dockBtn', 400);
      await page.shot('phone-glossary');
      await page.key('Escape'); await sleep(300);
      s = await state();
      assert(!s.dock && !s.overlay, 'closed by Esc: ' + JSON.stringify(s));
      await page.tap('#dockBtn', 400);
      await page.eval(`history.back()`); await sleep(400);
      s = await state();
      assert(!s.dock && !s.overlay && await page.eval(`location.hash === '#/demo/learn'`), 'closed by Back, and still in the app: ' + JSON.stringify(s));
      // Back inside the panel steps back through it: a term picked in the glossary goes back to
      // the glossary, and only the glossary (its first page) closes it
      const dockPage = () => page.eval(`({ dock: document.body.classList.contains('dock-open'), crumb: !!document.querySelector('.dock-body .crumb'), list: !!document.querySelector('.dock-body .gl-list'), overlay: !!history.state?.overlay, hash: location.hash })`);
      await page.tap('#dockBtn', 400);
      await page.tap('.dock-head .seg button', 300);   // (the panel opens on the term it last showed)
      await page.tap('.dock-body .gl-item', 400);
      s = await dockPage();
      assert(s.dock && s.crumb && s.overlay, 'a term from the glossary: ' + JSON.stringify(s));
      await page.eval(`history.back()`); await sleep(400);
      s = await dockPage();
      assert(s.dock && !s.crumb && s.list && s.overlay, 'Back from the term: the glossary again, the panel still open: ' + JSON.stringify(s));
      await page.eval(`history.back()`); await sleep(400);
      s = await dockPage();
      assert(!s.dock && !s.overlay && s.hash === '#/demo/learn', 'Back from the glossary closes the panel, in the app: ' + JSON.stringify(s));
      // the panel's own Back button takes the same step; its close button takes every step with it
      await page.tap('#dockBtn', 400);
      await page.tap('.dock-head .seg button', 300);
      await page.tap('.dock-body .gl-item', 400);
      await page.tap('.dock-body .crumb .btn', 400);
      s = await dockPage();
      assert(s.dock && s.list && s.overlay, 'the panel\'s Back button: the glossary: ' + JSON.stringify(s));
      await page.tap('.dock-body .gl-item', 400);
      await page.tap('.dock-head .icon-btn', 500);
      s = await dockPage();
      assert(!s.dock && !s.overlay && s.hash === '#/demo/learn', 'closed from a term by its button, no step of it left in the history: ' + JSON.stringify(s));
      // a term opened straight from the conversation is the panel's first page: Back closes it
      await page.tap('#zz-phone-term', 600);
      await page.eval(`history.back()`); await sleep(400);
      s = await dockPage();
      assert(!s.dock && !s.overlay, 'Back from a term opened from the conversation closes the panel: ' + JSON.stringify(s));
      // from inside the panel to a page in the middle: the panel's entries go, and one Back
      // returns to the conversation (they stayed behind the page, and Back did nothing visible)
      await page.tap('#zz-phone-term', 600);
      await page.tap('.dock-head .seg button', 300);
      await page.tap('.dock-body .gl-item', 400);
      await page.eval(`[...document.querySelectorAll('.dock-body button, .dock-body a')].find(b => /Open its page|Open in wiki/.test(b.textContent)).click()`); await sleep(700);
      s = await dockPage();
      assert(!s.dock && !s.overlay && /^#\/demo\/wiki\/term\//.test(s.hash), 'the term\'s page, the panel closed: ' + JSON.stringify(s));
      await page.eval(`history.back()`); await sleep(500);
      s = await dockPage();
      assert(!s.dock && !s.overlay && s.hash === '#/demo/learn', 'one Back from the page: the conversation, on the entry from before the panel: ' + JSON.stringify(s));
      // a map address naming a node: the node on the map, not its card over it
      const node = await page.eval(`import('/js/app.js').then(m => m.app.topic.map?.nodes?.[0]?.id)`);
      await page.nav(`${BASE}/#/demo/map/${encodeURIComponent(node)}`, 1200);
      s = await dockPage();
      assert(node && !s.dock && !s.overlay && await page.eval(`!!document.querySelector('.map-node.sel')`), 'a node named in the address: shown on the map: ' + JSON.stringify({ node, s }));
      await page.nav(`${BASE}/#/demo/learn`, 1200);
      // a popover fits the screen
      await page.tap('#status', 300);
      const pop = await page.eval(`(() => { const b = document.querySelector('.popover').getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth; })()`);
      await page.key('Escape');
      assert(pop, 'the tutor popover fits the phone');
      // on its side: the views join the controls' row, and the conversation keeps part of the height
      await page.phone(844, 390);
      await page.nav(`${BASE}/#/demo/learn`, 1200);
      const side = await page.eval(`({ phone: document.documentElement.classList.contains('phone'), sw: document.documentElement.scrollWidth, bar: document.querySelector('.toolbar').offsetHeight, read: document.querySelector('#threadScroll').clientHeight })`);
      await page.shot('phone-landscape');
      assert(side.phone && side.sw <= 844 && side.bar < 60 && side.read >= 60, 'a phone on its side: ' + JSON.stringify(side));
      // a touch tablet on its side is not a phone, and stays a tablet while the keyboard takes half
      // its height: the layout is the screen's, not the window's (the window under 500 px high
      // switched the phone's layout on while typing, the panels closing and opening with the keyboard, #191)
      await page.phone(1280, 800);
      await page.nav(`${BASE}/#/demo/learn`, 1200);
      const tablet = await state();
      await page.phone(1280, 380, 1280, 800); await sleep(400);
      const typing = { ...(await state()), phone: await page.eval(`document.documentElement.classList.contains('phone')`), h: await page.eval(`innerHeight`) };
      await page.phone(1280, 800); await sleep(300);
      assert(!typing.phone && typing.h === 380 && typing.dock === tablet.dock && typing.left === tablet.left && !await page.eval(`document.documentElement.classList.contains('phone')`), 'a tablet with the keyboard open keeps its layout: ' + JSON.stringify({ tablet, typing }));
    } finally {
      await page.size(1400, 900);
      await page.nav(`${BASE}/#/demo/learn`, 1200);
    }
    const after = await page.eval(`({ phone: document.documentElement.classList.contains('phone'), dock: document.body.classList.contains('dock-open'), left: !document.body.classList.contains('left-closed'), stored: localStorage['learn:dockOpen'] })`);
    assert(!after.phone && after.dock === desk.dock && after.left === desk.left && after.stored === desk.stored, 'the desktop is as it was: ' + JSON.stringify({ desk, after }));
  });
  // The phone is "not a replacement for the main one … mostly reviews", "somewhat orthogonal to the
  // desktop session", and the tutor "should be aware that I connected through mobile" (#185).
  await test('phone: what is sent from it says so (via "phone") and `wait` and `resume` tell the tutor; the phone shows thread b by itself and, with nothing waiting, asks for reviews; they come one at a time in b; the desk keeps thread a and its question; the next message from the computer says it is back', async () => {
    try { learn('track', '--topic', 'demo', 'close'); } catch {}
    await tutorOnDemo();
    const dq = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force', '--expect', 'anything'], { env: ENV, input: 'At the desk.\n\n:::question\nThe desk lesson question?\n:::', encoding: 'utf8' });
    assert(dq.status === 0, dq.stderr);
    const deskQ = journal().filter(e => e.role === 'tutor').at(-1);
    const user = () => journal().filter(e => e.role === 'user').at(-1);
    const waited = id => until(() => fakeLog().filter(l => l.event === 'waited' && l.out.includes(`id=${id} `)).at(-1)?.out, 'wait printed ' + id, 15000);
    try {
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/demo/learn`, 1500);
      // one thread: its open question is the desk's; the phone offers its own line
      await page.waitFor(`/waits for the desk/.test(document.querySelector('#phoneBar')?.innerText || '') && !!document.querySelector('#phoneReviews') && !!document.querySelector('#phoneReading')`, { timeout: 5000 });
      await page.shot('phone-line-empty');
      await page.tap('#phoneReviews', 100);
      // the (fake) tutor opens b for the ask, sent in a, and prepares there a moment: b's tab says
      // it is writing, a's no longer does (it said "writing…" until the reviews came)
      await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'B' && !/Fake phone review/.test(document.querySelector('#composer')?.innerText || '')`, { timeout: 15000 });
      const tabs = await page.eval(`Object.fromEntries([...document.querySelectorAll('.track-tab')].map(x => [x.querySelector('.track-letter').textContent, x.querySelector('.track-st-t')?.textContent || '']))`);
      assert(tabs.B === 'writing…' && tabs.A !== 'writing…', 'the tabs while the tutor prepares in b: ' + JSON.stringify(tabs));
      // the (fake) tutor opens thread b for the phone and queues two reviews there: the phone is in b, the first on screen
      await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'B' && /Fake phone review 1/.test(${BOXQ}) && !document.querySelector('#phoneBar')`, { timeout: 15000 });
      const asked = journal().find(e => e.role === 'user' && /^phone: review/.test(e.text || '') && e.ts > deskQ.ts);
      assert(asked?.via === 'phone' && asked.kind === 'action' && !asked.replyTo, 'the ask from the phone, no reply to the desk question: ' + JSON.stringify(asked));
      const w1 = await waited(asked.id);
      assert(/── THE LEARNER IS ON THE PHONE ── [^\n]*Teaching to the phone/.test(w1) && new RegExp(`id=${asked.id}  topic=demo.*via=phone`).test(w1), 'wait tells the tutor: ' + w1);
      await page.shot('phone-line-review');
      // an answer: in b, from the phone, and the next review at once, still in b (never taken to a)
      await page.tap('#answerBox', 200); await page.type('a phone answer'); await page.tap('.send-btn', 300);
      await page.waitFor(`/Fake phone review 2/.test(${BOXQ}) && document.querySelector('.track-tab.on .track-letter')?.textContent === 'B'`, { timeout: 8000 });
      const ans = user();
      assert(ans.via === 'phone' && ans.track === 'b' && ans.kind === 'answer' && ans.text === 'a phone answer', 'answered in b, from the phone: ' + JSON.stringify(ans));
      const w2 = await waited(ans.id);
      // (what follows from it is said at the first of a run of phone messages, not above every one)
      assert(/via=phone/.test(w2) && /── THE LEARNER IS ON THE PHONE ── \(as with their last message/.test(w2) && !/Small screen/.test(w2), 'every message from the phone says so, the how once: ' + w2);
      assert(/→ ON THE PHONE: their last message/.test(learn('resume', 'demo')), 'resume says it too');
      await page.shot('phone-line-next');
    } finally {
      await page.size(1400, 900);
    }
    // the desk: thread a's question is still open, nothing of the phone's line took it
    await page.nav(`${BASE}/#/demo/learn`, 1500);
    assert(await page.eval(`import('/js/app.js').then(m => m.app.d.pendingBy?.a?.id)`) === deskQ.id, 'the desk lesson keeps its open question');
    assert(!(await page.eval(`!!document.querySelector('#phoneBar')`)), 'no phone bar on the desktop');
    await api('/api/send', { topic: 'demo', kind: 'ask', text: 'Back at the desk: what was the open question?', track: 'a' });
    const back = user();
    assert(!back.via, 'a message from the computer has no via: ' + JSON.stringify(back));
    assert(/── BACK AT THE COMPUTER ──/.test(await waited(back.id)), 'wait says they are back');
    assert(!/ON THE PHONE/.test(learn('resume', 'demo')), 'resume no longer says phone');
  });
  // One thread, the lesson's questions answered on the phone: the full "waits for the desk" bar came
  // back over each next question, in the middle of their work (#225, "popup re review vs reading even
  // though we were already doing questions"). A visit just begun still says it in full.
  await test('phone, one thread: the lesson question answered from the phone, the next one comes with the asks as a compact row, not the "waits for the desk" bar', async () => {
    try { learn('track', '--topic', 'demo', 'close'); } catch {}
    await tutorOnDemo();
    const dq = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force', '--expect', 'anything'], { env: ENV, input: 'At the desk.\n\n:::question\nThe one-thread lesson question?\n:::', encoding: 'utf8' });
    assert(dq.status === 0, dq.stderr);
    const q = journal().filter(e => e.role === 'tutor').at(-1);
    try {
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/demo/learn`, 1500);
      // (the earlier tests' phone sends are not an hour old: the visit counts as begun only when the last send was from the desk)
      if (journal().filter(e => e.role === 'user' && !e.imported).at(-1)?.via === 'phone') {
        await api('/api/send', { topic: 'demo', kind: 'ask', text: 'From the desk, before the phone.' });
        await until(() => fakeLog().find(l => l.event === 'replied' && journal().find(e => e.id === l.id && /before the phone/.test(e.text || ''))), 'the reply to the desk');
      }
      const pend = await page.eval(`import('/js/app.js').then(m => m.app.d.pending?.id)`);
      await page.waitFor(`/waits for the desk/.test(document.querySelector('#phoneBar:not(.compact)')?.innerText || '')`, { timeout: 5000 });
      await api('/api/send', { topic: 'demo', kind: 'answer', text: 'my phone answer', replyTo: pend || q.id, via: 'phone' });
      await page.waitFor(`import('/js/app.js').then(m => { const p = m.app.d.pending; return !!p && p.id !== ${JSON.stringify(pend || q.id)} && /Fake follow-up/.test(p.text); })`, { timeout: 15000 });
      await page.waitFor(`!!document.querySelector('#phoneBar.compact #phoneReviews') && !/waits for the desk/.test(document.querySelector('#composer').innerText)`, { timeout: 5000 });
      await page.shot('phone-one-thread-working');
    } finally {
      await page.size(1400, 900);
      // (back at the desk, as the test before left it: the tests after begin a phone visit of their own)
      await api('/api/send', { topic: 'demo', kind: 'ask', text: 'Back at the desk after the one-thread phone.' });
      await until(() => fakeLog().find(l => l.event === 'replied' && journal().find(e => e.id === l.id && /one-thread phone/.test(e.text || ''))), 'the reply at the desk');
    }
  });
  // The phone bar where it used to be missing: after a review the app graded from its key (no reply
  // comes to it, so the phone waited on one forever), and above b's own lesson question (b is a
  // second lesson line by default, and the phone offered nothing but that question)
  await test('phone: the bar comes back after the last review was a pick the app graded; with b\'s own lesson question open its two asks are a compact row above it; a double tap sends one ask', async () => {
    try { learn('track', '--topic', 'demo', 'close'); } catch {}
    learn('track', '--topic', 'demo', 'open', 'Main thread', 'On the phone');
    const postB = (text, ...a) => { const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--track', 'b', ...a], { env: ENV, input: text, encoding: 'utf8' }); assert(r.status === 0, r.stderr); return journal().filter(e => e.role === 'tutor').at(-1); };
    const bar = () => page.eval(`(() => { const b = document.querySelector('#phoneBar'); return b ? { compact: b.classList.contains('compact'), n: b.querySelectorAll('button:not([disabled])').length, h: Math.min(...[...b.querySelectorAll('button')].map(x => x.getBoundingClientRect().height)), q: ${BOXQ} } : null; })()`);
    try {
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/demo/learn`, 1200);
      // (b empty: what earlier tests left open there is withdrawn)
      for (const id of await page.eval(`import('/js/app.js').then(m => [m.app.d.pendingBy.b?.id, ...(m.app.d.queueBy.b || []).map(e => e.id)].filter(Boolean))`)) learn('question', 'withdraw', 'demo', id);
      // a queued review with a key, picked: graded by the app, and the tutor (told no reply is needed) gives none
      const q = postB(':::question\nPhone pick: which one?\n- [ ] this\n- [ ] that\n:::', '--queue', '--key', 'b');
      // (a choice question on the phone: its cards in the conversation, not repeated in the box, #225;
      // nothing sent from the phone yet: a visit just begun, so the asks are there as a compact row, #218)
      await page.waitFor(`document.querySelector('[id="m-${q.id}"] .choices.live') && !document.querySelector('#composer .box-q') && !!document.querySelector('#phoneBar.compact')`);
      await api('/api/send', { topic: 'demo', kind: 'answer', text: 'b) that\n\nFAKE-NEVER', replyTo: q.id, track: 'b', choice: ['b'], via: 'phone' });
      await until(() => journal().find(e => e.kind === 'grade' && e.by === 'key' && e.target === journal().find(x => x.replyTo === q.id)?.id), 'the key grade');
      // (the tutor read it and has nothing more: the bar, saying so)
      await page.waitFor(`!!document.querySelector('#phoneBar:not(.compact) #phoneReviews') && /Nothing more is waiting here/.test(document.querySelector('#phoneBar').innerText)`, { timeout: 8000 });
      // while the tutor is at work after a phone answer (the batch ran dry between two reviews), no bar: it came up mid-flow (#225); back when it is done
      const busy = await page.eval(`(async () => { const { app } = await import('/js/app.js'), L = await import('/js/learn.js'), s0 = app.status, r = [];
        app.status = { ...s0, phase: 'thinking' }; L.onStatus(); r.push(!!document.querySelector('#phoneBar'));
        app.status = { ...s0, phase: 'listening', inbox: ['demo/x'] }; L.onStatus(); r.push(!!document.querySelector('#phoneBar'));
        app.status = s0; L.onStatus(); r.push(!!document.querySelector('#phoneBar')); return r.join(); })()`);
      assert(busy === 'false,false,true', 'the bar while the tutor works on the phone\'s answer: ' + busy);
      // b's own lesson question: it stays in the box, the asks a compact row above it
      postB('A lesson step in b.\n\n:::question\nThe b lesson question?\n:::', '--force', '--expect', 'anything');
      await page.waitFor(`!!document.querySelector('#phoneBar.compact') && /The b lesson question/.test(${BOXQ})`, { timeout: 5000 });
      const b = await bar();
      assert(b.compact && b.n === 2 && b.h >= 34, 'the compact row: ' + JSON.stringify(b));
      await page.shot('phone-line-lesson-q');
      // a double tap: one ask
      const n0 = journal().filter(e => e.role === 'user' && /^phone: something to read/.test(e.text || '')).length;
      await page.eval(`(() => { const x = document.querySelector('#phoneReading'); x.click(); x.click(); })()`);
      await until(() => fakeLog().find(l => l.event === 'replied' && journal().find(e => e.id === l.id && /^phone: something to read/.test(e.text || '') && e.track === 'b')), 'the reading');
      await sleep(600);
      const asks = journal().filter(e => e.role === 'user' && /^phone: something to read/.test(e.text || ''));
      assert(asks.length === n0 + 1 && asks.at(-1).track === 'b' && !asks.at(-1).replyTo, 'one ask, in b, no answer to b\'s question: ' + JSON.stringify(asks.slice(n0)));
      // the reading came; b's question is still open, and the row with it
      await page.waitFor(`!!document.querySelector('#phoneBar.compact') && /The b lesson question/.test(${BOXQ})`, { timeout: 5000 });
    } finally {
      await page.size(1400, 900);
    }
  });
  // The phone opened with a review queued in b for the desk, held behind a's desk question: the
  // phone showed nothing and offered nothing until the learner sent something (#218, #220); the
  // review had been corrected while held, and said "Corrected" on its first showing (#214). And
  // the box on a phone: no row of small buttons, a big Send (#216, #219); a popover that fits (#225).
  await test('phone: opened with a review held behind the desk\'s question, it shows in b at once, the asks a row above it, with no "Corrected" for what was changed before it was shown; the box has a big Send and no small buttons; the status popover fits a short screen', async () => {
    try { learn('track', '--topic', 'demo', 'close'); } catch {}
    learn('track', '--topic', 'demo', 'open', 'Main thread', 'Reviews');
    const post = (text, ...a) => { const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', ...a], { env: ENV, input: text, encoding: 'utf8' }); assert(r.status === 0, r.stderr); return r.stdout; };
    try {
      await page.nav(`${BASE}/#/demo/learn`, 1200);
      for (const id of await page.eval(`import('/js/app.js').then(m => [m.app.d.pendingBy.b?.id, ...(m.app.d.queueBy.b || []).map(e => e.id), ...m.app.d.qs.held.map(e => e.id)].filter(Boolean))`)) learn('question', 'withdraw', 'demo', id);
      // at the desk: a's question on screen, a review queued in b and held behind it, then corrected
      await api('/api/send', { topic: 'demo', kind: 'ask', text: 'At the desk again. FAKE-NEVER', track: 'a' });
      post('The desk step.\n\n:::question\nThe desk question for later?\n:::', '--track', 'a', '--force', '--expect', 'anything');
      post(':::question\nHeld review: first wording?\n:::', '--track', 'b', '--queue', '--expect', 'anything');
      const rq = journal().filter(e => e.role === 'tutor' && e.queue).at(-1);
      const out = post(':::question\nHeld review: better wording?\n:::', '--corrects', rq.id, '--note', 'Replaced with a clearer one', '--expect', 'anything');
      assert(!/error/i.test(out), out);
      await page.waitFor(`import('/js/app.js').then(m => m.app.d.qs.held.some(e => e.id === '${rq.id}'))`, { timeout: 5000 });
      // the phone: the review comes at once, the asks a row above it; the note goes in the journal at
      // the phone's first touch, not before (a glance at a phone in a pocket, #239)
      const j0 = journal().length;
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/demo/learn`, 1500);
      await page.waitFor(`/better wording/.test(${BOXQ}) && !!document.querySelector('#phoneBar.compact')`, { timeout: 8000 });
      assert(!journal().slice(j0).some(e => e.kind === 'tag' && e.tag === 'phone'), 'not noted before a touch: ' + JSON.stringify(journal().slice(j0)));
      await page.tap('#threadScroll', 300);
      await until(() => journal().slice(j0).some(e => e.kind === 'tag' && e.tag === 'phone'), 'the phone noted in the journal at its first touch');
      await sleep(300);
      assert(await page.eval(`/better wording/.test(${BOXQ}) && document.querySelectorAll('[id="m-${rq.id}"]').length === 1`), 'the review stays, drawn once, when the note comes');
      // the box's copy of an ordinary question starts hidden on a phone (#243): the eye shows it,
      // and the choice is kept for the device
      const qstate = () => page.eval(`({ q: !!document.querySelector('#composer .box-q'), label: document.querySelector('#composer .hideq')?.getAttribute('aria-label'), kept: localStorage['learn:qcollapsed'] ?? null })`);
      let qs = await qstate();
      assert(!qs.q && qs.label === 'Show question' && qs.kept === null, 'hidden at first on a phone: ' + JSON.stringify(qs));
      await page.tap('#composer .hideq', 300);
      qs = await qstate();
      assert(qs.q && qs.label === 'Hide question' && qs.kept === 'false', 'shown with the eye, and kept: ' + JSON.stringify(qs));
      await page.tap('#composer .hideq', 300);
      assert(!(await qstate()).q, 'hidden again');
      await page.eval(`localStorage.removeItem('learn:qcollapsed')`);
      const m = await page.eval(`(() => { const n = document.getElementById('m-${rq.id}'); return n ? { corrected: !!n.querySelector('.corrected-line, .badge-corrected, .prev-version'), text: n.innerText } : null; })()`);
      assert(m && !m.corrected && /better wording/.test(m.text), 'corrected before it was shown: no "Corrected" on it: ' + JSON.stringify(m));
      // the box: no row of small buttons, Send a thumb's size on the thumb's side, the same with the keyboard up
      const box = () => page.eval(`(() => { const f = document.querySelector('#composer .box-f'), s = f.querySelector('.send-btn').getBoundingClientRect(), q = f.querySelector('.quick');
        return { quick: !q || getComputedStyle(q).display === 'none', h: Math.round(s.height), w: Math.round(s.width), fw: Math.round(f.getBoundingClientRect().width), right: Math.round(innerWidth - s.right) }; })()`);
      const b1 = await box();
      assert(b1.quick && b1.h >= 46 && b1.w >= b1.fw * 0.5 && b1.right <= 24, 'the box on a phone: ' + JSON.stringify(b1));
      // its header on one row at 390 px (Answer/Ask, the thread tabs, the threads' info, Hide question, hide the box), every control a thumb can hit (#234)
      const head = await page.eval(`(() => { const hb = document.querySelector('#composer .box-h'), r = hb.getBoundingClientRect();
        const kids = [...hb.querySelectorAll('.mode-seg button, .track-tab, .track-info, .hideq, .hide-composer')].filter(x => x.offsetParent).map(x => { const b = x.getBoundingClientRect(); return { c: x.className.split(' ')[0], top: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right) }; });
        return { h: Math.round(r.height), w: Math.round(r.width), kids }; })()`);
      assert(head.kids.length >= 6 && new Set(head.kids.map(k => Math.round(k.top / 8))).size === 1 && head.h <= 52 && head.kids.every(k => k.right <= head.w + 12 && k.h >= 30 && k.w >= 30), 'the box header on one row: ' + JSON.stringify(head));
      await page.shot('phone-opened-review');
      await page.tap('#answerBox', 300);
      await page.phone(390, 420, 390, 844); await sleep(400);
      const b2 = { ...(await box()), bar: await page.eval(`getComputedStyle(document.querySelector('#phoneBar')).display`) };
      assert(b2.quick && b2.h >= 44 && b2.bar === 'none', 'with the keyboard up (the asks out of the way while writing): ' + JSON.stringify(b2));
      await page.shot('phone-opened-review-typing');
      // the tutor's status popover on that short screen: inside it, scrolling within itself
      await page.eval(`document.activeElement?.blur()`); await sleep(200);
      await page.tap('#status', 300);
      const pop = await page.eval(`(() => { const p = document.querySelector('.popover'); if (!p) return null; const b = p.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: innerHeight, scrolls: getComputedStyle(p).overflowY }; })()`);
      await page.shot('phone-status-short');
      await page.key('Escape');
      assert(pop && pop.top >= 0 && pop.bottom <= pop.h && pop.scrolls === 'auto', 'the popover fits a short phone screen: ' + JSON.stringify(pop));
      // the input hidden for reading: the asks in the corner, inside the screen
      await page.phone(390, 844); await sleep(300);
      await page.tap('#hideComposer', 400);
      const corner = await page.eval(`(() => { const b = document.querySelector('#phoneBar')?.getBoundingClientRect(), r = [...document.querySelectorAll('.corner-row > *')].map(x => x.getBoundingClientRect()); return b ? { left: Math.round(Math.min(b.left, ...r.map(x => x.left))), right: Math.round(Math.max(b.right, ...r.map(x => x.right))), w: innerWidth } : null; })()`);
      await page.shot('phone-opened-corner');
      await page.tap('.corner-answer', 400);
      assert(corner && corner.left >= 0 && corner.right <= corner.w, 'the asks in the corner fit: ' + JSON.stringify(corner));
      // the notes under the conversation say it in a line or two on the phone (#235): a reply held in b
      // behind b's review, and a phone message the tutor was given and hasn't answered
      await page.waitFor(`!!document.querySelector('#answerBox')`, { timeout: 3000 });
      const one = sel => page.eval(`(() => { const n = document.querySelector('${sel}'); return n ? { text: n.innerText.replace(/\\s+/g, ' ').trim(), h: Math.round(n.getBoundingClientRect().height) } : null; })()`);
      post('A reply held while b\'s review is on the phone.', '--track', 'b', '--force');
      await page.waitFor(`!!document.querySelector('.held-note')`, { timeout: 5000 });
      const notes = { held: await one('.held-note') };
      await page.shot('phone-held-note');
      await api('/api/send', { topic: 'demo', kind: 'ask', text: 'A phone ask left unanswered. FAKE-NEVER', track: 'b', via: 'phone' });
      const ask = journal().filter(e => e.role === 'user').at(-1);
      await page.waitFor(`!document.querySelector('.held-note')`, { timeout: 5000 });
      await page.eval(`(async () => { const { app } = await import('/js/app.js'), L = await import('/js/learn.js'); app.status = { ...app.status, phase: 'listening', inbox: [], stalled: ['demo/${ask.id}'] }; L.onStatus(); })()`);
      notes.stalled = await one('.typing.stalled');
      await page.eval(`import('/js/app.js').then(async ({ app }) => { const L = await import('/js/learn.js'); app.status = { ...app.status, stalled: [] }; L.onStatus(); })`);
      assert(notes.held && /^A reply ready in B: it comes with your next send\./.test(notes.held.text) && notes.held.h <= 84, 'the held note in a line (and its button): ' + JSON.stringify(notes));
      assert(notes.stalled && /^No reply yet\. Given to the tutor /.test(notes.stalled.text) && !/If one should have come/.test(notes.stalled.text) && notes.stalled.h <= 84, 'the stalled note in a line (and its buttons): ' + JSON.stringify(notes));
    } finally {
      await page.size(1400, 900);
    }
    // back at the computer: its first key says so, before any send, once
    const n0 = journal().length;
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    assert(journal().length === n0, 'opening the desk says nothing');
    await page.key('Shift'); await page.key('Shift');
    await until(() => journal().slice(n0).some(e => e.kind === 'tag' && e.tag === 'desk'), 'the desk noted');
    await sleep(500);
    assert(journal().slice(n0).length === 1, 'noted once: ' + JSON.stringify(journal().slice(n0)));
  });

  // A prepared visual on a phone (#194): its note was squeezed beside a long tag to a word or two a line, and
  // its labels came out at 5 to 8 px (a 600 to 760 wide viewBox in a 340 px column); "Full screen" shows the
  // same picture over the screen at its own size, closed by its button, Back and Esc
  await test('phone: a prepared visual\'s note reads in lines under its tag; "Full screen" shows the live picture at its own size over the screen, and its button, Back and Esc close it', async () => {
    const src = fs.readFileSync(path.join(HOME, 'topics/cells/visuals/ball-crosses.js'), 'utf8')
      .replace(/^simplified: .*$/m, 'simplified: a made-up scene for the tests, with a first sentence long enough to need several lines on a phone. Nothing here is real.\nkind: Study means + model');
    fs.writeFileSync(path.join(HOME, 'topics/cells/visuals/ball-noted.js'), src);
    const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--force'], { env: ENV, input: 'On the phone.\n\n![The ball on a phone](visual:ball-noted?step=2)\n', encoding: 'utf8' });
    const id = (r.stdout.match(/posted message (\S+)/) || [])[1];
    assert(r.status === 0 && id, r.stdout + r.stderr);
    const sel = `.msg[data-id="${id}"] .viz-visual`;
    const view = () => page.eval(`(() => { const v = document.querySelector('${sel}'), b = v.getBoundingClientRect(), svg = v.querySelector('.sc-svg'), t = [...svg.querySelectorAll('text')].find(x => x.textContent === 'left room'), m = t.getScreenCTM();
      return { big: v.classList.contains('viz-big'), cover: b.left === 0 && b.top === 0 && b.width === innerWidth && b.height === innerHeight, svgW: Math.round(svg.getBoundingClientRect().width), px: +(parseFloat(getComputedStyle(t).fontSize) * Math.sqrt(m.a * m.d - m.b * m.c)).toFixed(1),
        count: v.querySelector('.sc-count')?.textContent, hint: getComputedStyle(v.querySelector('.visual-big-hint')).display !== 'none', close: (() => { const c = v.querySelector('.visual-big-head .icon-btn').getBoundingClientRect(); return c.width > 0 && c.right <= innerWidth && c.top >= 0 && c.height >= 36; })(), vizBig: !!history.state?.vizBig, hash: location.hash, sw: document.documentElement.scrollWidth }; })()`);
    try {
      // the desktop: no full screen button and no head, Print as it was
      await page.nav(`${BASE}/#/cells/learn`, 1500);
      await page.waitFor(`!!document.querySelector('${sel} .sc-svg circle')`);
      const desk = await page.eval(`(() => { const v = document.querySelector('${sel}'); return { big: getComputedStyle(v.querySelector('.visual-big-btn')).display, head: getComputedStyle(v.querySelector('.visual-big-head')).display, print: getComputedStyle(v.querySelector('.visual-print')).display }; })()`);
      assert(desk.big === 'none' && desk.head === 'none' && desk.print !== 'none', 'the desktop as it was: ' + JSON.stringify(desk));
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/cells/learn`, 1500);
      await page.waitFor(`!!document.querySelector('${sel} .sc-svg circle')`);
      await page.eval(`document.querySelector('${sel}').scrollIntoView({ block: 'center' })`); await sleep(200);
      const note = await page.eval(`(() => { const n = document.querySelector('${sel} .visual-note'), b = n.querySelector('.visual-note-body'), tag = n.querySelector('.visual-note-tag'), print = n.querySelector('.visual-print'), big = n.querySelector('.visual-big-btn');
        return { note: n.getBoundingClientRect().width, body: b.getBoundingClientRect().width, under: b.getBoundingClientRect().top >= tag.getBoundingClientRect().bottom - 1, print: getComputedStyle(print).display, big: big.getBoundingClientRect().height }; })()`);
      assert(note.body >= note.note * 0.6 && note.under && note.print === 'none' && note.big >= 32, 'the note under its tag, the width of the box; Full screen instead of Print: ' + JSON.stringify(note));
      let v = await view();
      assert(!v.big && v.svgW < 390 && v.px < 9, 'in the column: the whole picture, small: ' + JSON.stringify(v));
      await page.shot('phone-visual');
      await page.tap(`${sel} .visual-big-btn`, 500);
      v = await view();
      assert(v.big && v.cover && v.svgW === 600 && v.px >= 11.5 && v.close && v.vizBig && v.count === '2 / 3' && v.sw <= 390 && v.hint, 'full screen: over the screen, at its own size, the same step: ' + JSON.stringify(v));
      await page.shot('phone-visual-full'); await page.dark(false); await sleep(200); await page.shot('phone-visual-full-light'); await page.dark(true);
      // still live: Next steps it there
      await page.tap(`${sel} .sc-main`, 400);
      assert((await view()).count === '3 / 3', 'the steps work in the full screen view');
      await page.tap(`${sel} .visual-big-head .icon-btn`, 500);
      v = await view();
      assert(!v.big && !v.vizBig && v.hash === '#/cells/learn', 'closed by its button, its history entry gone: ' + JSON.stringify(v));
      await page.tap(`${sel} .visual-big-btn`, 400);
      await page.eval(`history.back()`); await sleep(400);
      v = await view();
      assert(!v.big && v.hash === '#/cells/learn', 'closed by Back, in the app: ' + JSON.stringify(v));
      await page.tap(`${sel} .visual-big-btn`, 400);
      await page.key('Escape'); await sleep(400);
      v = await view();
      assert(!v.big && !v.vizBig, 'closed by Esc: ' + JSON.stringify(v));
      // the same picture in the side panel (a message opened there): full screen over the panel; Back
      // and Esc close the picture and leave the panel as it was (one Back closed both, or stepped the
      // panel back under it; Esc closed the panel and left an entry with nothing open)
      const hist = () => page.eval(`({ len: history.length, overlay: !!history.state?.overlay, vizBig: history.state?.vizBig || 0, dock: document.body.classList.contains('dock-open'), big: document.querySelectorAll('.viz-visual.viz-big').length, on: document.documentElement.classList.contains('viz-big-on') })`);
      const dsel = `#dock .viz-visual[data-visual="ball-noted"]`;
      // the conversation drawn again while it is full screen (the tutor's tags or pictures changed): the same live
      // picture stays full screen, at its step, and one Back closes it (#196: it closed and left its entry, a dead Back)
      await page.tap(`${sel} .visual-big-btn`, 400);
      await page.eval(`window.__bigBox = document.querySelector('${sel}')`);
      const t0 = { ...(await hist()), count: (await view()).count };
      await page.eval(`import('/js/learn.js').then(m => m.onTopic('tags.json'))`); await sleep(400);
      const t1 = { ...(await hist()), same: await page.eval(`document.querySelector('${sel}') === window.__bigBox && window.__bigBox.classList.contains('viz-big')`), count: (await view()).count };
      assert(t1.same && t1.big === 1 && t1.on && t1.vizBig === t0.vizBig && t1.len === t0.len && t1.count === t0.count, 'the conversation drawn again: the picture stays full screen, as it was: ' + JSON.stringify({ t0, t1 }));
      await page.eval(`history.back()`); await sleep(400);
      v = await hist();
      assert(!v.big && !v.vizBig && !v.on, 'then one Back closes it: ' + JSON.stringify(v));
      const base = await hist();
      await page.eval(`import('/js/panels.js').then(m => m.openDock('msg', '${id}'))`);
      await page.waitFor(`!!document.querySelector('${dsel} .sc-svg circle')`);
      const inDock = await hist();
      for (const how of ['back', 'esc']) {
        await page.tap(`${dsel} .visual-big-btn`, 400);
        const open = await hist();
        if (how === 'back') await page.eval(`history.back()`); else await page.key('Escape');
        await sleep(400);
        const after = await hist();
        assert(open.big === 1 && open.dock && after.dock && after.overlay && !after.big && !after.vizBig && !after.on && after.len === open.len,
          `full screen inside the side panel, closed by ${how}: the panel stays: ` + JSON.stringify({ base, inDock, open, after }));
      }
      // the panel drawn again (a topic file changed) with its picture full screen: the same live picture stays full screen;
      // a picture whose place is gone closes and takes its entry back, so the next Back is a real one (#196)
      await page.tap(`${dsel} .visual-big-btn`, 400);
      await page.eval(`window.__bigBox = document.querySelector('${dsel}')`);
      const d0 = await hist();
      await page.eval(`import('/js/panels.js').then(m => m.renderDock())`); await sleep(400);
      let kept = { ...(await hist()), same: await page.eval(`document.querySelector('${dsel}') === window.__bigBox && window.__bigBox.classList.contains('viz-big')`) };
      assert(kept.same && kept.dock && kept.big === 1 && kept.vizBig === d0.vizBig && kept.len === d0.len, 'the side panel drawn again: the picture stays full screen: ' + JSON.stringify({ d0, kept }));
      await page.eval(`document.querySelector('#dock .dock-body').replaceChildren()`); await sleep(400);
      v = await hist();
      assert(!v.big && !v.vizBig && !v.on && v.dock && v.overlay, 'its place gone: it closes, its entry taken back, the panel stays: ' + JSON.stringify({ d0, v }));
      await page.eval(`history.back()`); await sleep(400);
      v = await hist();
      assert(!v.dock && !v.overlay && !v.big, 'then Back closes the panel: ' + JSON.stringify(v));
      // somewhere else from inside the picture full screen (a link in its note, a term in it on a wiki
      // page): its entry goes first, and Back from there comes back to the conversation, not to a dead entry
      await page.eval(`history.replaceState({ ...(history.state || {}), zzBase: 1 }, '')`);
      await page.tap(`${sel} .visual-big-btn`, 400);
      await page.eval(`import('/js/app.js').then(m => m.go('wiki'))`);
      await page.waitFor(`location.hash === '#/cells/wiki'`); await sleep(300);
      const away = await hist();
      await page.eval(`history.back()`);
      await page.waitFor(`location.hash === '#/cells/learn' && !!document.querySelector('${sel} .sc-svg circle')`); await sleep(300);
      v = { ...(await hist()), zzBase: await page.eval(`history.state?.zzBase === 1`) };
      assert(!away.vizBig && !away.big && !away.on && v.zzBase && !v.vizBig && !v.big && away.len === v.len, 'away from a full screen picture and back: ' + JSON.stringify({ away, v }));
      // a window widened past a phone's width with the picture full screen (and a panel opened from a
      // label inside it): their entries go with them, the desktop's next Back is a real one (#189)
      await page.eval(`history.replaceState({ ...(history.state || {}), zzBase: 1 }, '')`);
      await page.tap(`${sel} .visual-big-btn`, 400);
      await page.eval(`import('/js/panels.js').then(m => m.openDock('term', 'organelle'))`); await sleep(400);
      const deep = await hist();
      await page.size(1400, 900); await sleep(600);
      v = { ...(await hist()), zzBase: await page.eval(`history.state?.zzBase === 1`), cls: await page.eval(`!!document.querySelector('.viz-big')`) };
      assert(deep.vizBig && deep.overlay && v.zzBase && !v.vizBig && !v.overlay && !v.cls && !v.on, 'widened from a full screen picture with a panel over it: back on the entry from before: ' + JSON.stringify({ deep, v }));
      // on its side: the whole picture at its own size, nothing to scroll
      await page.phone(844, 390);
      await page.nav(`${BASE}/#/cells/learn`, 1500);
      await page.waitFor(`!!document.querySelector('${sel} .sc-svg circle')`);
      await page.eval(`document.querySelector('${sel} .visual-big-btn').click()`); await sleep(400);
      const side = await page.eval(`(() => { const st = document.querySelector('${sel} .sc-stage'); return { scroll: st.scrollWidth - st.clientWidth, w: Math.round(st.querySelector('.sc-svg').getBoundingClientRect().width), hint: getComputedStyle(document.querySelector('${sel} .visual-big-hint')).display !== 'none' }; })()`);
      await page.shot('phone-visual-full-landscape');
      await page.eval(`history.back()`); await sleep(300);
      assert(side.scroll <= 1 && side.w === 600 && !side.hint, 'a phone on its side: the whole picture at its own size: ' + JSON.stringify(side));
      // reloaded with the picture full screen (the app reloads itself for a new version while the phone is put away):
      // the start takes its entry back with the panels', so the first Back is a real one (it stayed: a Back that did nothing)
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/cells/learn`, 1500);
      await page.waitFor(`!!document.querySelector('${sel} .sc-svg circle')`);
      await page.eval(`history.replaceState({ ...(history.state || {}), zzBase: 3 }, '')`);
      await page.tap(`${sel} .visual-big-btn`, 400);
      const rb = await hist();
      await page.nav(`${BASE}/#/cells/learn`, 300);
      await page.waitFor(`!!document.querySelector('${sel} .sc-svg circle') && !history.state?.vizBig`).catch(() => {}); await sleep(300);
      v = { ...(await hist()), zzBase: await page.eval(`history.state?.zzBase === 3`) };
      assert(rb.vizBig === 1 && v.zzBase && !v.vizBig && !v.big && !v.on, 'reloaded with a picture full screen: its entry taken back: ' + JSON.stringify({ rb, v }));
    } finally {
      await page.size(1400, 900);
      fs.rmSync(path.join(HOME, 'topics/cells/visuals/ball-noted.js'), { force: true });
    }
  });

  await test('phone: a viz js drawing the column shrinks has "Full screen" too: its svg at its own width over the screen, the box scrolled sideways with its head in view; one that fits has no button; the desktop none (#197)', async () => {
    const svgOf = (w, h, label) => `const svg = d3.select(el).append('svg').attr('viewBox', '0 0 ${w} ${h}').attr('width', '100%').style('max-width', '${w}px');\nsvg.append('rect').attr('x', 4).attr('y', 4).attr('width', ${w - 8}).attr('height', ${h - 8}).attr('fill', 'none').attr('stroke', 'var(--muted)');\nsvg.append('text').attr('x', 20).attr('y', ${h / 2}).attr('font-size', 12).attr('fill', 'var(--fg)').text('${label}');`;
    const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--force'], { env: ENV, input: 'Two drawings.\n\n```viz js\n' + svgOf(640, 220, 'a label far too small') + '\n```\n\nAnd a small one.\n\n```viz js\n' + svgOf(200, 60, 'fits') + '\n```\n', encoding: 'utf8' });
    const id = (r.stdout.match(/posted message (\S+)/) || [])[1];
    assert(r.status === 0 && id, r.stdout + r.stderr);
    const [wide, small] = [0, 1].map(i => `document.querySelectorAll('.msg[data-id="${id}"] .viz-js')[${i}]`);
    const look = () => page.eval(`(() => { const v = ${wide}, s = ${small}, b = v.getBoundingClientRect(), svg = v.querySelector('svg'), t = svg.querySelector('text'), m = t.getScreenCTM(), c = v.querySelector('.visual-big-head .icon-btn').getBoundingClientRect(), shown = e => !!e && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0;
      return { btn: shown(v.querySelector('.viz-big-row')), smallBtn: shown(s.querySelector('.viz-big-row')), big: v.classList.contains('viz-big'), cover: b.left === 0 && b.top === 0 && b.width === innerWidth && b.height === innerHeight,
        svgW: Math.round(svg.getBoundingClientRect().width), px: +(parseFloat(getComputedStyle(t).fontSize) * Math.sqrt(m.a * m.d - m.b * m.c)).toFixed(1), close: c.width > 0 && c.left >= 0 && c.right <= innerWidth && c.top >= 0, vizBig: history.state?.vizBig || 0,
        hint: shown(v.querySelector(".visual-big-hint")), sw: document.documentElement.scrollWidth }; })()`);
    try {
      await page.nav(`${BASE}/#/cells/learn`, 1500);
      await page.waitFor(`!!${wide}?.querySelector('svg text')`);
      let v = await look();
      assert(!v.btn && !v.smallBtn && !v.big, 'the desktop: no full screen button: ' + JSON.stringify(v));
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/cells/learn`, 1500);
      await page.waitFor(`!!${wide}?.querySelector('svg text')`);
      await page.eval(`${wide}.scrollIntoView({ block: 'center' })`); await sleep(300);
      v = await look();
      assert(v.btn && !v.smallBtn && !v.big && v.px < 9, 'in the column: the shrunk drawing has the button, the one that fits none: ' + JSON.stringify(v));
      await page.shot('phone-vizjs');
      await page.tap(`.msg[data-id="${id}"] .viz-js .visual-big-btn`, 500);
      v = await look();
      assert(v.big && v.cover && v.svgW === 640 && v.px >= 11.5 && v.close && v.vizBig === 1 && v.hint && v.sw <= 390 && !v.btn, 'full screen at its own size: ' + JSON.stringify(v));
      await page.eval(`${wide}.scrollLeft = 1000`); await sleep(200);
      v = await look();
      assert(v.close, 'scrolled sideways, the close button stays in view: ' + JSON.stringify(v));
      await page.eval(`${wide}.scrollLeft = 0`);
      await page.shot('phone-vizjs-full');
      await page.eval(`history.back()`); await sleep(400);
      v = await look();
      assert(!v.big && !v.vizBig && v.btn && v.px < 9, 'Back closes it, the drawing back in the column: ' + JSON.stringify(v));
      await page.tap(`.msg[data-id="${id}"] .viz-js .visual-big-btn`, 400);
      await page.key('Escape'); await sleep(400);
      v = await look();
      assert(!v.big && !v.vizBig, 'Esc closes it: ' + JSON.stringify(v));
      assert(page.errors.length === 0, 'no JS errors: ' + page.errors.join('\n'));
    } finally { await page.size(1400, 900); }
  });

  console.log('\nBody (3D)');
  // Notebook → Body (web/js/body.js): the model built by `bin/learn anatomy fetch` from a synthetic
  // BodyParts3D (a zip of a few boxes and its parts lists, written here: no test fetches anything),
  // in a home of its own with one topic about the body.
  await test('Body: anatomy fetch builds the model from the source, status and init per topic, the page draws and filters it', async () => {
    const bhome = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-body-')), src = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-bp3d-'));
    const benv = { ...ENV, LEARN_HOME: bhome, LEARN_PORT: SPARE[205] };
    const blearn = (...a) => execFileSync(process.execPath, [BIN, ...a], { env: benv, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
    // the source: OBJ boxes in a zip, as BodyParts3D's are (millimetres, +z up, -y front, +x the body's left)
    const box = (name, [cx, cy, cz], [sx, sy, sz]) => {
      const v = [], f = [];
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) v.push(`v ${cx + x * sx / 2} ${cy + y * sy / 2} ${cz + z * sz / 2}`);
      for (const q of [[1, 3, 4, 2], [5, 6, 8, 7], [1, 2, 6, 5], [3, 7, 8, 4], [1, 5, 7, 3], [2, 4, 8, 6]]) f.push(`f ${q[0]} ${q[1]} ${q[2]}`, `f ${q[0]} ${q[2]} ${q[3]}`);
      return `#\n# English name : ${name}\n#\n${v.join('\n')}\n${f.join('\n')}\n`;
    };
    const crc32 = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return ~c >>> 0; };
    const zip = (file, entries) => {
      const loc = [], cd = []; let off = 0;
      for (const [name, text] of entries) {
        const data = Buffer.from(text), comp = zlib.deflateRawSync(data), nm = Buffer.from(name);
        const hd = Buffer.alloc(30); hd.writeUInt32LE(0x04034b50, 0); hd.writeUInt16LE(20, 4); hd.writeUInt16LE(8, 8); hd.writeUInt32LE(crc32(data), 14); hd.writeUInt32LE(comp.length, 18); hd.writeUInt32LE(data.length, 22); hd.writeUInt16LE(nm.length, 26);
        const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc32(data), 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
        loc.push(hd, nm, comp); cd.push(c, nm); off += 30 + nm.length + comp.length;
      }
      const dir = Buffer.concat(cd), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(off, 16);
      fs.writeFileSync(path.join(src, file), Buffer.concat([...loc, dir, end]));
    };
    const parts = [['FJ1', 'left kidney', 'Left kidney', [60, -80, 1030], [50, 40, 110]], ['FJ2', 'right kidney', 'Right kidney', [-60, -80, 1020], [50, 40, 110]],
      ['FJ3', 'stomach', 'Stomach', [40, -150, 1100], [90, 60, 110]], ['FJ4', 'spleen', 'Spleen', [100, -60, 1090], [40, 30, 100]],
      ['FJ5', 'wall of ventricle', 'Wall of ventricle', [20, -130, 1220], [90, 80, 90]], ['FJ6', 'skin', 'Skin', [0, -100, 800], [420, 260, 1700]], ['FJ7', 'trachea', 'Trachea', [0, -100, 1340], [22, 18, 110]]];
    const list = rows => 'concept id\tname\telement file id\n' + rows.map(r => r.join('\t')).join('\n') + '\n';
    fs.writeFileSync(path.join(src, 'isa_element_parts.txt'), list(parts.flatMap(([fj, c]) => [['FMA0', c, fj], ['FMA1', 'organ', fj]])));
    fs.writeFileSync(path.join(src, 'partof_element_parts.txt'), list([['FMA2', 'heart', 'FJ5']]));
    // (an entry whose name tries to leave its folder is not one of the part files: never read, never written)
    zip('isa_BP3D_4.0_obj_99.zip', [...parts.map(([fj, , name, c, sz]) => [`isa_BP3D_4.0_obj_99/${fj}.obj`, box(name, c, sz)]), ['../../escape.obj', box('x', [0, 0, 0], [1, 1, 1])]]);
    zip('BodyParts3D_3.0_obj_99.zip', [['FMA7370', [60, -110, 1260]], ['FMA7371', [60, -100, 1180]], ['FMA7333', [-60, -110, 1260]], ['FMA7383', [-60, -130, 1200]], ['FMA7337', [-60, -100, 1170]]]
      .map(([id, c]) => [`BodyParts3D_3.0_obj_99/${id}.obj`, box('lobe', c, [80, 90, 100])]));
    // the topic: a glossary that names the kidney, the stomach and an alveolus (in a lung), and a map that links the heart to a skill
    const tdir = path.join(bhome, 'topics', 'body');
    fs.mkdirSync(tdir, { recursive: true });
    fs.writeFileSync(path.join(tdir, 'topic.json'), JSON.stringify({ title: 'The body', target: 4, skills: [{ id: '1', name: 'Organs', children: [{ id: '1.1', name: 'The heart', level: 2 }, { id: '1.2', name: 'The kidneys', level: 0 }] }] }));
    fs.writeFileSync(path.join(tdir, 'glossary.md'), '# Glossary\n\n## kidney\nnative: nerka\nskill: 1.2\nOne of two bean-shaped organs that filter the blood.\n\n## stomach\nskill: 1.1\nThe bag the food waits in.\n\n## alveolus\nskill: 1.1\nA tiny air sac of a lung.\n');
    fs.writeFileSync(path.join(tdir, 'map.json'), JSON.stringify({ title: 't', cols: 4, groups: [], nodes: [{ id: 'h', label: 'Heart', col: 0, row: 0, skill: '1.1' }], edges: [] }));
    const srv = serveOwn(benv);
    try {
      await srv.up(() => fetch(`http://localhost:${SPARE[205]}/api/ping`).then(r => r.ok).catch(() => false), 'body server');
      const B = `http://localhost:${SPARE[205]}`;
      // before the fetch: no model, the page says how to get it; no anatomy.json, no Body tab
      assert((await fetch(B + '/anatomy/body.json')).status === 404, 'a model before the fetch');
      assert(/not fetched yet/.test(blearn('anatomy', 'status')), 'status before the fetch');
      await page.nav(`${B}/#/body/notebook/body`, 1500);
      assert(!(await page.eval(`[...document.querySelectorAll('.view .tab')].some(t => t.dataset.tab === 'body')`)), 'a Body tab without anatomy.json');
      let out = blearn('anatomy', 'init', 'body');
      assert(/ventricles 1\.1/.test(out) && fs.existsSync(path.join(tdir, 'anatomy.json')), 'init: ' + out);
      assert(JSON.parse(fs.readFileSync(path.join(tdir, 'anatomy.json'), 'utf8')).skills.ventricles?.[0] === '1.1', 'init links the map\'s Heart node to the heart');
      await page.nav(`${B}/#/body/notebook/body`, 1500);
      await page.waitFor(`/bin\\/learn anatomy fetch/.test(document.querySelector('.body-cmd')?.textContent || '')`, { timeout: 5000 });
      // the fetch
      out = blearn('anatomy', 'fetch', '--from', src);
      assert(/wrote \d+ organs/.test(out), 'fetch: ' + out);
      assert(!fs.existsSync(path.join(path.dirname(src), 'escape.obj')) && !fs.existsSync(path.join(bhome, '..', 'escape.obj')), 'an entry outside its folder was written');
      // what the part files inflate to, all together, is capped (one is capped by itself): a source that is a zip bomb stops
      const bomb = execFileSync(process.execPath, ['-e', `const A = require(${JSON.stringify(path.join(CODE, 'app', 'anatomy.js'))});
        (async () => { const s = await A.opener(${JSON.stringify(src)}, A.ZIP), ix = await A.zipIndex(s);
          try { await A.zipRead(s, ix, null, { max: 600 }); console.log('read it all'); } catch (e) { console.log(e.message); } finally { s.close(); } })()`], { env: benv, encoding: 'utf8' });
      assert(/more than \d+ MB uncompressed/.test(bomb), 'the cap on all the part files: ' + bomb);
      assert(/^cache\/$/m.test(fs.readFileSync(path.join(bhome, '.gitignore'), 'utf8')), 'the cache is not gitignored in the data home');
      const meta = JSON.parse(fs.readFileSync(path.join(bhome, 'cache', 'anatomy', 'body.json'), 'utf8'));
      // a source that changed under its address (here: a part's line gone from the lists) gives fewer organs: the model here is kept
      const src2 = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-bp3d-'));
      for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(src2, f));
      fs.writeFileSync(path.join(src2, 'isa_element_parts.txt'), fs.readFileSync(path.join(src, 'isa_element_parts.txt'), 'utf8').split('\n').filter(l => !/\tspleen\t/.test(l)).join('\n'));
      let poorer = '';
      try { blearn('anatomy', 'fetch', '--from', src2); } catch (e) { poorer = String(e.stderr || e.message); }
      fs.rmSync(src2, { recursive: true, force: true });
      assert(/kept that one/.test(poorer) && /spleen/.test(poorer) && fs.readFileSync(path.join(bhome, 'cache', 'anatomy', 'body.json'), 'utf8') === JSON.stringify(meta, null, 1), 'a poorer model replaced the one there: ' + poorer);
      const ids = meta.organs.map(o => o.id);
      for (const id of ['kidney-left', 'kidney-right', 'stomach', 'spleen', 'ventricles', 'skin', 'trachea', 'lung-left', 'lung-right', 'thyroid']) assert(ids.includes(id), `no ${id} in the model: ${ids}`);
      assert(meta.credit.license === 'CC BY 4.0' && /DBCLS|Database Center/.test(meta.credit.by), 'the credit');
      const lung = meta.organs.find(o => o.id === 'lung-left');
      assert(lung.box[2] > 1110 && lung.box[2] < 1118, 'the lungs from release 3.0 are moved by the fit (their lowest point 1130 before): ' + lung.box);
      // status: covered by name (kidney, stomach), by a thing inside (alveolus: the lungs), by a linked skill (the heart, level 2)
      let st = JSON.parse(blearn('anatomy', 'status', 'body', '--json')).topics[0];
      for (const id of ['kidney-left', 'stomach', 'lung-left', 'ventricles']) assert(st.covered.includes(id), `${id} not covered: ${st.covered}`);
      assert(!st.covered.includes('spleen') && st.fresh.length === st.covered.length && !st.problems.length, 'status: ' + JSON.stringify(st));
      blearn('anatomy', 'status', 'body', '--mark');
      st = JSON.parse(blearn('anatomy', 'status', 'body', '--json')).topics[0];
      assert(st.fresh.length === 0, 'marked organs still new: ' + st.fresh);
      // a bad link in anatomy.json is reported, by status and by check
      const links = JSON.parse(fs.readFileSync(path.join(tdir, 'anatomy.json'), 'utf8'));
      fs.writeFileSync(path.join(tdir, 'anatomy.json'), JSON.stringify({ ...links, terms: { spleen: ['no such term'], nowhere: ['kidney'] } }));
      st = JSON.parse(blearn('anatomy', 'status', 'body', '--json')).topics[0];
      assert(st.problems.some(p => /no such term/.test(p)) && st.problems.some(p => /no organ "nowhere"/.test(p)), 'problems: ' + st.problems);
      assert(/anatomy\.json.*no such term/.test(blearn('check', 'body')), 'bin/learn check says nothing of anatomy.json');
      // a link that is not a list counts for nothing and is reported (the page and status work out coverage from it: a throw
      // there left the page on "Loading"); a chapter's skill counts as the mean of its skills, as the page reckons it
      fs.writeFileSync(path.join(tdir, 'anatomy.json'), JSON.stringify({ ...links, terms: { spleen: 'kidney' }, skills: { spleen: ['1'], skull: '1.1' } }));
      st = JSON.parse(blearn('anatomy', 'status', 'body', '--json')).topics[0];
      assert(st.problems.some(p => /terms\.spleen should be a list/.test(p)) && st.problems.some(p => /skills\.skull should be a list/.test(p)) && st.covered.includes('spleen') && !st.covered.includes('skull'), 'not lists: ' + JSON.stringify(st));
      // JSON that doesn't parse: the file is there (no "init"), its problem is said, --mark doesn't write over it
      fs.writeFileSync(path.join(tdir, 'anatomy.json'), '{ "terms": ');
      st = JSON.parse(blearn('anatomy', 'status', 'body', '--json')).topics[0];
      assert(st.has && st.problems.some(p => /^anatomy\.json:/.test(p)), 'bad JSON: ' + JSON.stringify(st));
      let markErr = '';
      try { blearn('anatomy', 'status', 'body', '--mark'); } catch (e) { markErr = String(e.stderr || e.message); }
      assert(/anatomy\.json/.test(markErr) && !/anatomy init/.test(markErr), '--mark on a bad anatomy.json: ' + markErr);
      assert(fs.readFileSync(path.join(tdir, 'anatomy.json'), 'utf8') === '{ "terms": ', 'mark wrote over a bad anatomy.json');
      fs.writeFileSync(path.join(tdir, 'anatomy.json'), JSON.stringify(links));
      // the server sends the model gzipped to whoever takes it
      const r = await fetch(B + '/anatomy/body.bin', { headers: { 'accept-encoding': 'gzip' } });
      assert(r.ok && (await r.arrayBuffer()).byteLength === meta.bytes, 'body.bin');
      // the page
      await page.nav(`${B}/#/body/notebook/body`, 2000);
      await page.waitFor(`document.querySelector('.body-canvas') && document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      const rows = () => page.eval(`[...document.querySelectorAll('.body-organ')].map(b => b.dataset.organ + (b.classList.contains('fog') ? ':fog' : ''))`);
      let rs = await rows();
      assert(rs.includes('kidney-left') && rs.includes('stomach') && rs.includes('lung-left') && rs.includes('skin') && !rs.some(x => x.startsWith('spleen')), 'covered only: ' + rs);
      // drawn: the middle of the picture is not the background
      const drawn = () => page.eval(`(() => { const c = document.querySelector('.body-canvas'), g = c.getContext('webgl'), p = new Uint8Array(4 * 9); let n = 0;
        for (const [fx, fy] of [[.5, .5], [.45, .55], [.55, .45]]) { g.readPixels(Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1, g.RGBA, g.UNSIGNED_BYTE, p); n += p[3] > 0 ? 1 : 0; } return n; })()`);
      assert(await drawn() > 0, 'nothing drawn in the middle of the picture');
      // a click on an organ in the picture names it, with its glossary term linked
      const at = await page.eval(`(() => { const v = document.querySelector('.body-canvas'); const r = v.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`);
      let picked = null;
      for (let i = 0; i < 40 && !picked; i++) {
        const x = at[0] + at[2] * (0.3 + 0.4 * ((i * 7) % 10) / 10), y = at[1] + at[3] * (0.2 + 0.6 * ((i * 3) % 10) / 10);
        await page.mouse('mousePressed', x, y, { clickCount: 1 }); await page.mouse('mouseReleased', x, y, { clickCount: 1 }); await sleep(120);
        picked = await page.eval(`document.querySelector('.body-card:not([hidden]) .body-card-name')?.textContent || null`);
      }
      assert(picked, 'no organ picked by clicking the picture');
      await page.eval(`document.querySelector('.body-organ[data-organ="kidney-left"]').click()`); await sleep(400);
      const card = await page.eval(`(() => { const c = document.querySelector('.body-card'); return { hidden: c.hidden, name: c.querySelector('.body-card-name')?.textContent, native: c.querySelector('.native-name')?.textContent, page: c.querySelector('[data-act="page"]')?.getAttribute('href') }; })()`);
      assert(!card.hidden && card.name === 'Left kidney' && /nerka/.test(card.native || '') && /#\/body\/wiki\/term\/kidney$/.test(card.page || ''), 'the card: ' + JSON.stringify(card));
      await page.eval(`document.querySelector('.body-organ[data-organ="lung-left"]').click()`); await sleep(400);
      assert(/alveolus/.test(await page.eval(`document.querySelector('.body-card').innerText`)) && await page.eval(`!!document.querySelector('.body-card .body-approx-note')`), 'the lung: covered through alveolus, marked approximate');
      // everything: the rest in pale grey; a system off hides its organs
      await page.eval(`document.querySelector('.body-mode [data-mode="all"]').click()`); await sleep(300);
      rs = await rows();
      assert(rs.includes('spleen:fog') && rs.includes('kidney-left'), 'everything: ' + rs);
      await page.eval(`document.querySelector('[data-system="kidneys"] input').click()`); await sleep(300);
      assert(!(await rows()).some(x => x.startsWith('kidney')), 'kidneys switched off');
      await page.shot('body-desk');
      // the choice is kept; a message arriving does not redraw the picture (a turned view stays turned)
      await page.eval(`window.__bodyCanvas = document.querySelector('.body-canvas')`);
      fs.appendFileSync(path.join(tdir, 'glossary.md'), '\n## spleen\nskill: 1.1\nAn organ that filters the blood.\n');
      await page.waitFor(`document.querySelector('.body-mode [data-mode="all"]').classList.contains('on') && [...document.querySelectorAll('.body-organ')].some(b => b.dataset.organ === 'spleen' && !b.classList.contains('fog'))`, { timeout: 6000 });
      assert(await page.eval(`window.__bodyCanvas === document.querySelector('.body-canvas')`), 'the picture was rebuilt for a glossary change');
      await page.eval(`document.querySelector('[data-system="kidneys"] input').click()`); await sleep(200);
      // the browser takes the GPU back (a phone short of memory): the picture says so, and comes back drawn when it is given back
      await page.eval(`(() => { const c = document.querySelector('.body-canvas'); window.__lostCanvas = c; window.__lose = c.getContext('webgl').getExtension('WEBGL_lose_context'); window.__lose.loseContext(); })()`);
      await page.waitFor(`!!document.querySelector('.body-stage .body-lost')`, { timeout: 4000 });
      await page.eval(`window.__lose.restoreContext()`);
      await page.waitFor(`document.querySelector('.body-canvas') && document.querySelector('.body-canvas') !== window.__lostCanvas && !document.querySelector('.body-lost')`, { timeout: 4000 });
      await sleep(300);
      assert(await drawn() > 0, 'nothing drawn after the GPU came back');
      // the tab drawn again while the model loads (a message arriving, the learner going back and forth): no WebGL
      // context is left behind for a picture no one sees (each one holds GPU memory, and a page gets only ~16)
      await page.eval(`(() => { const get = HTMLCanvasElement.prototype.getContext; window.__getContext = get; window.__gls = [];
        HTMLCanvasElement.prototype.getContext = function (k, o) { const g = get.call(this, k, o); if (k === 'webgl' && g && !window.__gls.some(x => x[1] === g)) window.__gls.push([this, g]); return g; };
        const tab = id => document.querySelector('.view .tab[data-tab="' + id + '"]').click();
        tab('cheatsheet'); tab('body'); tab('cheatsheet'); tab('body'); })()`);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0 && document.querySelector('.body-canvas')`, { timeout: 8000 });
      await sleep(2600);
      const gls = await page.eval(`window.__gls.map(([c, g]) => ({ on: c.isConnected, lost: g.isContextLost() }))`);
      assert(gls.length >= 1 && gls.filter(x => !x.lost).length === 1 && gls.every(x => x.on || x.lost), 'WebGL contexts left behind: ' + JSON.stringify(gls));
      // no WebGL at all: the picture says so, the list and the cards still work, nothing thrown
      await page.eval(`HTMLCanvasElement.prototype.getContext = function (k, o) { return /webgl/.test(k) ? null : window.__getContext.call(this, k, o); }; document.querySelector('.view .tab[data-tab="cheatsheet"]').click(); document.querySelector('.view .tab[data-tab="body"]').click()`);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      const noGl = await page.eval(`(() => { document.querySelector('.body-organ[data-organ="stomach"]').click(); return { msg: document.querySelector('.body-stage')?.innerText || '', canvas: !!document.querySelector('.body-stage canvas'), card: !document.querySelector('.body-card').hidden }; })()`);
      await page.eval(`HTMLCanvasElement.prototype.getContext = window.__getContext`);
      assert(/cannot draw 3D/.test(noGl.msg) && !noGl.canvas && noGl.card, 'without WebGL: ' + JSON.stringify(noGl));
      // a phone: the picture first, the card under it, not over it
      await page.phone(390, 844);
      await page.nav(`${B}/#/body/notebook/body`, 2000);
      await page.waitFor(`document.querySelectorAll('.body-organ').length > 0`, { timeout: 8000 });
      await page.eval(`document.querySelector('.body-organ[data-organ="stomach"]').click()`); await sleep(500);
      const ph = await page.eval(`(() => { const s = document.querySelector('.body-stage').getBoundingClientRect(), c = document.querySelector('.body-card').getBoundingClientRect(); return { stageH: s.height, below: c.top >= s.bottom - 1, sw: document.documentElement.scrollWidth }; })()`);
      assert(ph.stageH > 280 && ph.below && ph.sw <= 390, 'phone: ' + JSON.stringify(ph));
      await page.shot('body-phone');
      assert(page.errors.length === 0, 'no JS errors: ' + page.errors.join('\n'));
    } finally {
      await page.size(1400, 900);
      srv.kill();
      fs.rmSync(bhome, { recursive: true, force: true }); fs.rmSync(src, { recursive: true, force: true });
    }
  });

  if (opt.real) {
    console.log('\nReal topics (read-only copy)');
    const realHome = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-real-'));
    fs.cpSync(path.join(CODE, 'data', 'topics'), path.join(realHome, 'topics'), { recursive: true });
    const rport = SPARE[200];
    const srv = serveOwn({ ...ENV, LEARN_HOME: realHome, LEARN_PORT: rport });
    await srv.up(() => fetch(`http://localhost:${rport}/api/ping`).then(r => r.ok).catch(() => false), 'real server');
    for (const t of await (await fetch(`http://localhost:${rport}/api/topics`)).json()) {
      await test(`real topic ${t.slug}: every message renders cleanly`, async () => {
        await page.nav(`http://localhost:${rport}/?static#/${t.slug}/learn`, 1500);
        await page.eval(`(async () => { for (let i = 0; i < 50 && document.querySelector('.earlier button'); i++) { document.querySelector('.earlier button').click(); await new Promise(r => setTimeout(r, 50)); } })()`);
        const r = await page.eval(`(() => { const t = document.querySelector('.thread')?.innerText || '';
          return { n: document.querySelectorAll('.thread .msg').length, leftovers: (t.match(/\\]\\((msg|term|skill|map|wiki|tip|media):|^:::|\\{\\{/gm) || []).slice(0, 5),
            vizErr: document.querySelectorAll('.thread .viz-error').length, mathErr: document.querySelectorAll('.thread .math-error').length }; })()`);
        assert(!r.leftovers.length && !r.vizErr && !r.mathErr, JSON.stringify(r));
      });
    }
    srv.kill(); fs.rmSync(realHome, { recursive: true, force: true });
  }
}

async function finish(code) {
  try { await page?.close(); } catch {}
  if (launcher && launcher.exitCode == null) {
    launcher.kill('SIGTERM');
    await Promise.race([new Promise(r => launcher.once('exit', r)), sleep(4000)]);
  }
  // belt and braces: anything still holding the port
  // (not this process: a keep-alive fetch to the server shows up in lsof too)
  try { execFileSync('sh', ['-c', `lsof -ti tcp:${PORT} | grep -vx ${process.pid} | xargs kill 2>/dev/null`]); } catch {}
  if (!opt.keep) fs.rmSync(HOME, { recursive: true, force: true }); else console.log('kept ' + HOME);
  fs.rmSync(UPD, { recursive: true, force: true });
  const bad = results.filter(r => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed${bad.length ? `, ${bad.length} failed` : ''} · screenshots in test/out/`);
  process.exit(code ?? (bad.length ? 1 : 0));
}
// any way of stopping the run takes Chrome, the launcher and the temp data down with it
let finishing = false;
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(sig, () => { if (!finishing) { finishing = true; finish(code); } });
main().then(() => finish()).catch(async e => { console.error(e); await finish(1); });
