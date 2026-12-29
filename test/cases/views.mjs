// Acceptance tests: Views
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BASE, BIN, CODE, ENV, HOME, SPARE, api, assert, journal, learn, page, sleep, test, until } from '../lib/harness.mjs';

export default async function () {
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
      // (and with the tutor's light on, which takes room: the last button was off the window at 900px)
      for (const [w, lit] of [[1100], [900], [1100, true], [900, true]]) {
        await page.size(w, 800); await sleep(300);
        const bar = await page.eval(`(async () => { ${lit ? `const { app } = await import('/js/app.js'), T = await import('/js/tutor.js'); app.status = { ...app.status, phase: 'listening', offline: false, context: { tokens: 120000, limit: 150000 }, health: { level: 'warn', reasons: [] } }; T.renderStatus(); if (!document.querySelector('#status .light-tag')) throw new Error('no light');` : ''} const t = document.querySelector('.toolbar'), W = window.innerWidth; return { over: t.scrollWidth > t.clientWidth + 1, out: [...t.children].filter(c => c.offsetParent && (c.getBoundingClientRect().right > W + 1 || c.getBoundingClientRect().left < -1)).map(c => c.id || c.className), h: t.offsetHeight, wrap: [...document.querySelectorAll('.views a')].some(b => b.offsetHeight > 30) }; })()`);
        await page.shot('toolbar-' + w + (lit ? '-light-on' : ''));
        assert(!bar.over && !bar.out.length && bar.h <= 48 && !bar.wrap, `the bar at ${w}px${lit ? ', light on' : ''}: ` + JSON.stringify(bar));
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
    const { finder, stem, excerpt } = await import('../../web/js/find.js');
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
}
