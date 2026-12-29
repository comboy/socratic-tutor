// `bin/learn test --parallel [n]`: every section (test/cases/index.mjs) in a process of its own, n at the same
// time, the longest first, so the longest one decides how long it takes. Each has its own data home, ports and
// browser (harness.mjs) and its own copy of the code, taken once at the start: a test that edits a file of the
// app reloads nobody else's pages, and you can go on editing and committing while it runs.
// And `--coverage`, with or without --parallel: what the tests never ran (coverage.mjs).
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { opt } from './options.mjs';
import { pick } from '../cases/index.mjs';

const CODE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), `learn-parts-${process.pid}-`)), OUT = path.join(CODE, 'test', 'out');
// (what a run that was killed outright left there; another user's is theirs to clear)
for (const d of fs.readdirSync(os.tmpdir())) { const pid = Number(d.match(/^learn-parts-(\d+)-/)?.[1]); if (pid) try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') try { fs.rmSync(path.join(os.tmpdir(), d), { recursive: true, force: true }); } catch {} } }
const COV = opt.coverage && path.join(ROOT, 'coverage');
const env = { ...process.env, ...(COV && { NODE_V8_COVERAGE: COV, TEST_COVERAGE: COV, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${JSON.stringify(path.join(CODE, 'test/lib/coverage-preload.cjs'))}`.trim() }) };
const pass = [...(opt.headed ? ['--headed'] : []), ...(opt.keep ? ['--keep'] : []), ...(opt.real ? ['--real'] : []), ...(opt.only ? ['--only', opt.only] : [])];
const time = ms => `${Math.floor(ms / 60000)}:${String(Math.round(ms / 1000) % 60).padStart(2, '0')}`;

// The code as it is now, uncommitted changes too, in a git repo of its own (a few tests ask git about the
// checkout) that borrows this one's objects. Not a clone of anything: all but the learner's data.
function copyCode(to) {
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 });
  let files;
  try { files = git(CODE, 'ls-files', '-co', '--exclude-standard', '-z').split('\0').filter(Boolean); } catch {}
  if (!files) return fs.cpSync(CODE, to, { recursive: true, filter: f => !['data', '.git', '.claude', 'test/out'].includes(path.relative(CODE, f)) });
  git(CODE, 'clone', '-q', '--shared', '--no-checkout', CODE, to);
  for (const f of files) if (fs.existsSync(path.join(CODE, f))) fs.cpSync(path.join(CODE, f), path.join(to, f), { recursive: true, verbatimSymlinks: true });
  git(to, 'reset', '-q');
}

const running = new Set();
let stopped = 0;
const start = (cwd, args, extra, stdio) => { const c = spawn(process.execPath, [path.join(cwd, 'test', 'acceptance.mjs'), ...args], { env: { ...env, ...extra }, stdio }); running.add(c); c.on('exit', () => running.delete(c)); return c; };
const ended = c => new Promise(res => c.on('close', (code, sig) => res(code ?? sig)));
// (each part takes its own Chrome and servers down; after Ctrl+C, which reached them too, once is enough for them)
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(sig, () => { stopped ||= code; for (const c of running) c.kill('SIGTERM'); });
process.on('exit', () => fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 3 }));

async function part(c, base) {
  const code = path.join(ROOT, 'part-' + c.file), out = path.join(OUT, c.file), t0 = Date.now();
  fs.cpSync(base, code, { recursive: true, verbatimSymlinks: true });
  const p = start(code, ['--section', c.file, ...pass], { TEST_OUT: out, TEST_PORTS: String(pick({ real: true }).findIndex(x => x.file === c.file)), TEST_DATA: path.join(CODE, 'data') }, ['ignore', 'pipe', 'pipe']);
  let text = ''; for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', d => text += d);
  const how = await ended(p), ms = Date.now() - t0;
  let results = null; try { results = JSON.parse(fs.readFileSync(path.join(out, 'results.json'), 'utf8')); } catch {}
  fs.rmSync(code, { recursive: true, force: true, maxRetries: 3 });
  fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'output.txt'), text);
  const failed = (results || []).filter(r => !r.ok).map(r => r.name);
  // (a part that broke off outside a test says so in its output; it counts as a failure whatever passed)
  if (!results || (how !== 0 && !failed.length)) failed.push(`(the part ended with ${how} before it was done)`);
  else if (!results.length && !opt.only) failed.push('(it ran no test)');
  if (!stopped) console.log(`\n${'─'.repeat(100)}\n${text.trim()}\n(${c.file}: ${time(ms)})`);
  return { ...c, ms, n: results?.length || 0, failed };
}

async function parallel() {
  const t0 = Date.now(), queue = pick(opt).sort((a, b) => (b.seconds || 0) - (a.seconds || 0)), done = [];
  for (const c of queue) fs.rmSync(path.join(OUT, c.file), { recursive: true, force: true });   // (only its own: another run may be writing the rest)
  const base = path.join(ROOT, 'code');
  copyCode(base);
  console.log(`learn acceptance · ${queue.length} sections, ${Math.min(opt.parallel, queue.length)} at the same time; each is printed when it ends`);
  const worker = async () => { while (queue.length && !stopped) done.push(await part(queue.shift(), base)); };
  await Promise.all(Array.from({ length: opt.parallel }, worker));
  if (stopped) return stopped;
  const bad = done.filter(d => d.failed.length), n = done.reduce((s, d) => s + d.n, 0), lost = bad.reduce((s, d) => s + d.failed.length, 0);
  console.log(`\n${'═'.repeat(100)}\n${done.sort((a, b) => b.ms - a.ms).map(d => `${time(d.ms).padStart(6)}  ${d.file}: ${d.n} tests${d.failed.length ? `, ${d.failed.length} failed` : ''}`).join('\n')}`);
  for (const d of bad) for (const f of d.failed) console.log(`\x1b[31m✗\x1b[0m ${d.file}: ${f}`);
  if (bad.length) console.log(`(one part alone: bin/learn test --section "${bad.map(d => d.file).join('|')}")`);
  console.log(`\n${lost ? `${lost} failed, of ` : n ? 'all passed: ' : 'none ran: '}${n} tests in ${time(Date.now() - t0)} · output and screenshots in test/out/<section>/`);
  return bad.length || !n ? 1 : 0;
}

if (COV) fs.mkdirSync(COV);
let code = opt.parallel ? await parallel() : await ended(start(CODE, [...pass, ...(opt.section ? ['--section', opt.section] : [])], {}, 'inherit'));
if (typeof code !== 'number') code = 1;
if (COV && !stopped) { console.log('\nWhat ran:'); spawnSync(process.execPath, [path.join(CODE, 'test/lib/coverage.mjs'), COV], { stdio: 'inherit' }); }
process.exit(stopped || code);
