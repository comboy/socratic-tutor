// One run of the acceptance tests in this process: the launcher, the sections asked for one after the
// other, the summary, and everything started taken down again.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { reapOrphans } from './chrome.mjs';
import { pick } from '../cases/index.mjs';
import { BASE, HOME, OUT, PORT, UPD, launcher, openPage, opt, page, results, sleep, startLauncher } from './harness.mjs';

async function main() {
  const cases = await Promise.all(pick(opt).map(async c => ({ ...c, run: (await import(`../cases/${c.file}.mjs`)).default })));
  console.log(`learn acceptance · data ${HOME} · ${BASE}`);
  const reaped = reapOrphans();
  if (reaped) console.log(`(stopped ${reaped} headless Chrome(s) left behind by an earlier, killed test run)`);
  fs.rmSync(OUT, { recursive: true, force: true });
  await startLauncher();
  for (const c of cases) {
    if (!c.noBrowser && !await openPage()) return;
    console.log('\n' + c.heading);
    await c.run();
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
  console.log(`\n${results.length - bad.length}/${results.length} passed${bad.length ? `, ${bad.length} failed` : ''} · screenshots in ${OUT.replace(/^.*?(?=test\/out)/, '')}/`);
  if (process.env.TEST_OUT) { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results)); }   // (for lib/parts.mjs)
  process.exit(code ?? (bad.length ? 1 : 0));
}
// any way of stopping the run takes Chrome, the launcher and the temp data down with it
let finishing = false;
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(sig, () => { if (!finishing) { finishing = true; finish(code); } });
main().then(() => finish()).catch(async e => { console.error(e); await finish(1); });
// (a part of a run whose lib/parts.mjs was killed outright: nobody waits for it)
if (process.env.TEST_OUT) { const parent = process.ppid; setInterval(() => { if (process.ppid !== parent && !finishing) { finishing = true; finish(1); } }, 2000).unref(); }
