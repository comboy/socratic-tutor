// Acceptance tests: Real topics (read-only copy)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CODE, ENV, SPARE, assert, page, serveOwn, test } from '../lib/harness.mjs';

export default async function () {
  const realHome = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-real-'));
  fs.cpSync(path.join(process.env.TEST_DATA || path.join(CODE, 'data'), 'topics'), path.join(realHome, 'topics'), { recursive: true });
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
