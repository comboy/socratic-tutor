// Acceptance tests: Two threads, held replies & later: updates, themes, a copy to show
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { BASE, BIN, CODE, CODE_REPOS, ENV, SPARE, api, assert, learn, page, sleep, test } from '../lib/harness.mjs';

export default async function () {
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
    fs.appendFileSync(path.join(home, 'topics/demo/glossary.md'), '\n## copy probe\nlocal: LOCAL-WORDS in Smalltown\n\nA made-up term.\n');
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
      for (const w of ['SECRET-HEALTH', 'LOCAL-WORDS', 'PRIVATE-WORDS', 'APPTALK-WORDS', 'ASIDE-WORDS', 'RUBRIC-WORDS', 'FEEDBACK-WORDS', 'Synthetic fixture profile', 'Thought logits were already probabilities', 'Mixed up loss and accuracy', home]) assert(!data.includes(w), `${w} is in the copy`);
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
}
