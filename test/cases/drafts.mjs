// Acceptance tests: Drafts on two machines
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch } from '../lib/chrome.mjs';
import { BASE, BIN, CODE, ENV, HOME, OUT, api, assert, fakeLog, journal, learn, page, require, sleep, test, tutorOnDemo, until } from '../lib/harness.mjs';

export default async function () {
  // What is written and not sent follows the learner to another machine (#304: drafts.js, app/drafts.js):
  // two browsers with nothing in common but the server
  const draftFile = () => { try { return JSON.parse(fs.readFileSync(path.join(HOME, 'state/drafts.json'), 'utf8')); } catch { return { docs: {} }; } };
  const onServer = id => draftFile().docs[id] || {};
  const boxText = p => p.eval(`document.querySelector('#answerBox')?.value ?? null`);
  const rowsOf = p => p.eval(`[...document.querySelectorAll('#composer .kept-draft')].map(r => r.textContent)`);
  const write = async (p, text) => { await p.eval(`(() => { const b = document.querySelector('#answerBox'); b.focus(); b.setSelectionRange(b.value.length, b.value.length); })()`); await p.type(text); };
  // both boxes and the server's copy empty
  const cleanSlate = async (...ps) => {
    for (const p of ps) { await p.block([]); await p.nav('about:blank', 50); }
    fs.rmSync(path.join(HOME, 'state/drafts.json'), { force: true });
    for (const p of ps) { await p.nav(BASE + '/api/ping', 100); await p.eval(`for (const k of Object.keys(localStorage)) if (/^learn:(draft|sync|taken|att|quoted|wordsfor|picks|forms|qpick)/.test(k)) localStorage.removeItem(k); localStorage['learn:oneBox'] = 'true'; localStorage['learn:composerHidden'] = 'false'`); await p.nav(BASE + '/#/demo/learn', 900); }
  };
  let other = null;   // the second machine's browser
  const second = async () => (other && !other.dead ? other : (other = await launch({ width: 1300, height: 850, outDir: OUT })));
  const ID = 'draft:answer:demo';

  await test('drafts: what to do with two versions of one draft (web/js/draftmerge.js), with no clock in it', async () => {
    const { decide, norm, contains } = require('../../web/js/draftmerge.js');
    const v = text => norm(ID, { text }), to = (text, id) => norm(ID, { text, to: { id } });
    assert(decide({ id: ID, L: to('yes', 'q2'), M: { rev: 3, value: null }, R: { rev: 5, by: 'them', value: null, was: [to('yes', 'q1')] }, me: 'me' }) !== 'adopt', 'the same word for another question is not what was sent');
    // L, M: [rev, value] | { old } | null, R: [rev, value, by, was, kept]
    const d = (L, M, R, o = {}) => decide({ id: ID, L: v(L || ''), M: Array.isArray(M) ? { rev: M[0], value: v(M[1]), ...(M[2] ? { cleared: v(M[2]) } : {}) } : M && { old: v(M.old) }, R: { rev: R[0], by: R[2] || 'them', value: v(R[1]), was: (R[3] || []).map(v), kept: (R[4] || []).map((x, k) => ({ k, value: v(x) })) }, me: 'me', ...o });
    for (const [want, got, what] of [
      ['none', d('one', [3, 'one'], [3, 'one']), 'nothing changed'],
      ['push', d('one two', [3, 'one'], [3, 'one']), 'written here'],
      ['adopt', d('one', [3, 'one'], [4, 'one two']), 'written there'],
      ['wait', d('one', [3, 'one'], [4, 'one two'], { typing: true }), 'never under their hands'],
      ['adopt', d('', null, [4, 'one']), 'a new machine'],
      ['keep', d('one three', [3, 'one'], [4, 'one two']), 'both written on: neither is lost'],
      ['keep', d('two', [3, 'one'], [4, 'one two']), 'shortened here: that it is in theirs proves nothing'],
      ['offer', d('mine', null, [4, 'theirs']), 'an old draft'],
      ['none', d('mine', { old: 'mine' }, [9, '']), 'offered: it stays in its box, whatever else changes there'],
      ['adopt', d('mine', { old: 'mine' }, [9, 'live', 'them', [], ['mine']]), 'offered, and a live draft there'],
      ['offer', d('mine', { old: 'mine' }, [9, 'live']), 'offered and dropped since: not before it is safe again'],
      ['adopt', d('one', null, [4, '', 'them', ['one']]), 'an old draft that was sent since'],
      ['keep', d('mine', [0, ''], [4, 'theirs']), 'both begun apart'],
      ['adopt', d('same words', [0, ''], [4, '', 'me', ['same words']]), 'just sent from another tab'],
      ['rebase', d('', [3, 'one'], [4, 'one two', 'me']), 'emptied here after our own save'],
      ['rebase', d('one two three', [3, 'one'], [4, 'one two']), 'theirs is in ours'],
      ['rebase', d('one two three', [3, 'one'], [5, 'one two', 'me']), 'our own earlier save'],
      ['adopt', d('one', [3, 'one'], [4, '', 'them', ['one two']]), 'sent there while this one slept, unchanged here'],
      ['adopt', d('one two', [3, 'one'], [6, 'new', 'them', ['one two']]), 'sent there, and something new begun since'],
      ['flag', d('one three', [3, 'one'], [4, '', 'them', ['one two']]), 'sent there, changed here'],
      ['flag', d('cos(x)', [3, 'sin(x) is cos(x)'], [4, '', 'them', ['sin(x) is cos(x)']]), 'cleared there, shortened here'],
      ['meta', d('is', [3, '', 'sin(x) is cos(x)'], [4, '', 'me', ['sin(x) is cos(x)']]), 'the next words, typed before the send came back'],
      ['flag', d('one', [3, ''], [6, '', 'them', ['one two']]), 'begun here, finished and sent there, its own save never answered'],
      ['flag', d('one', [3, ''], [7, 'new', 'them', ['one two']]), 'and something new begun there'],
      ['meta', d('yes', [3, '', 'yes'], [4, '', 'me', ['yes']]), 'the same word again, after that send'],
      ['adopt', d('one', [3, 'one'], [0, '']), 'cleared so long ago that the server forgot it'],
    ]) assert(got === want, `${what}: ${got}, not ${want}`);
    assert(contains(v('a  b\nc'), v('b c')) && !contains(v('a'), v('b')), 'contains');
  });

  await test('drafts: at random (test/drafts-sim.mjs): two machines, one with two tabs, a slow network that loses and reorders; no word typed is lost, nothing sent comes back, all settles', async () => {
    const r = spawnSync(process.execPath, [path.join(CODE, 'test/drafts-sim.mjs'), '400', String(1 + Math.floor(Math.random() * 1e6))], { encoding: 'utf8', timeout: 90000 });
    assert(r.status === 0, (r.stderr || String(r.error)).slice(-6000));
  });

  await test('drafts: half an answer typed on one machine is in the box on another, for the same question; then changes come over live', async () => {
    const b = await second();
    await cleanSlate(page, b);
    spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--expect', 'e'], { env: ENV, input: ':::question\nWhat is it for?\n:::', encoding: 'utf8' });
    const q = journal().at(-1).id;
    for (const p of [page, b]) await p.waitFor(`document.querySelector('.pending-q')?.dataset.id === '${q}'`);
    const n0 = journal().length;
    await write(page, 'Half an answer, and then');
    await until(() => onServer(ID).value?.text === 'Half an answer, and then', 'the draft on the server');
    assert((fs.statSync(path.join(HOME, 'state/drafts.json')).mode & 0o077) === 0, 'readable by its owner only');
    await b.nav(BASE + '/#/demo/map', 500); await b.nav(BASE + '/#/demo/learn', 900);
    assert(await boxText(b) === 'Half an answer, and then', 'the second machine: ' + await boxText(b));
    assert(q && onServer(ID).value.to?.id === q && await b.eval(`document.querySelector('.pending-q')?.dataset.id`) === q, 'the question it answers goes with it: ' + JSON.stringify([q, onServer(ID).value]));
    // written on there: it comes here by itself, the box not being typed in
    await write(b, ' the rest of it');
    await page.waitFor(`document.querySelector('#answerBox').value === 'Half an answer, and then the rest of it'`, { timeout: 12000 });
    assert(!(await rowsOf(page)).length && !(await rowsOf(b)).length, 'nothing to settle: ' + JSON.stringify([await rowsOf(page), await rowsOf(b)]));
    assert(journal().length === n0 && !fs.existsSync(path.join(HOME, 'topics/demo/drafts.json')), 'nothing of it in the journal or the topic');
    await b.shot('drafts-second-machine');
  });

  await test('drafts: an answer sent on one machine leaves the box on the other, one that slept included, and never comes back', async () => {
    const b = await second();
    await cleanSlate(page, b);
    await write(page, 'The whole answer');
    await b.waitFor(`document.querySelector('#answerBox').value === 'The whole answer'`, { timeout: 12000 });
    await page.block(['*api/*']);   // asleep: nothing reaches it
    await write(b, ', finished here');
    await b.click('.send-btn', 200);
    await until(() => journal().some(e => e.role === 'user' && e.text === 'The whole answer, finished here'), 'sent from the second');
    await until(() => onServer(ID).rev && onServer(ID).value == null, 'cleared on the server');
    assert(await boxText(page) === 'The whole answer', 'the sleeping one still has it');
    await page.block([]);
    await page.eval(`window.dispatchEvent(new Event('focus'))`);
    await page.waitFor(`document.querySelector('#answerBox').value === ''`, { timeout: 12000 });
    await sleep(1500);
    assert(onServer(ID).value == null && await boxText(b) === '' && !(await rowsOf(page)).length, 'it came back: ' + JSON.stringify(onServer(ID)));
  });

  await test('drafts: words added on a machine that slept through the send stay, and the box asks about them', async () => {
    const b = await second();
    await cleanSlate(page, b);
    await write(page, 'First thought');
    await b.waitFor(`document.querySelector('#answerBox').value === 'First thought'`, { timeout: 12000 });
    await page.block(['*api/drafts*']);
    await write(page, ' and a second one');
    await sleep(300);
    await write(b, ' sent'); await b.click('.send-btn', 200);
    await until(() => onServer(ID).rev && onServer(ID).value == null, 'cleared by the send');
    await page.block([]); await page.eval(`window.dispatchEvent(new Event('focus'))`);
    // written in a moment ago on this page: the text stays, and the box asks
    await page.waitFor(`!!document.querySelector('.kept-draft .kd-clear')`, { timeout: 12000 });
    assert(await boxText(page) === 'First thought and a second one' && onServer(ID).value == null, 'kept in the box, not given back to the others');
    await page.shot('drafts-sent-elsewhere');
    // opened again later it is still there, and still asks; kept, it is a draft like any other
    await page.nav('about:blank', 200); await page.nav(BASE + '/#/demo/learn', 1200);
    await page.waitFor(`!!document.querySelector('.kept-draft .kd-stay') && document.querySelector('#answerBox').value === 'First thought and a second one'`, { timeout: 12000 });
    assert(onServer(ID).value == null && await boxText(b) === '', 'given to the others unasked');
    await page.click('.kept-draft .kd-stay', 300);
    await until(() => onServer(ID).value?.text === 'First thought and a second one', 'kept: ' + JSON.stringify(onServer(ID)));
    assert(!(await rowsOf(page)).length, 'still asks');
  });

  await test('drafts: two different texts written apart: both stay, one in the box and one offered over it', async () => {
    const b = await second();
    await cleanSlate(page, b);
    await b.block(['*api/drafts*']);
    await write(b, 'Written on the train');
    await write(page, 'Written at the desk');
    await until(() => onServer(ID).value?.text === 'Written at the desk', 'the first on the server');
    await b.block([]); await b.eval(`window.dispatchEvent(new Event('focus'))`);
    await b.waitFor(`/Written at the desk/.test(document.querySelector('.kept-draft')?.textContent || '')`, { timeout: 15000 });
    assert(await boxText(b) === 'Written on the train', 'the box they write in keeps its text: ' + await boxText(b));
    await b.shot('drafts-two-texts');
    const all = JSON.stringify(onServer(ID));
    assert(/desk/.test(all) && /train/.test(all), 'both are on the server: ' + all);
    await b.click('.kept-draft .kd-use', 300);
    assert(await boxText(b) === 'Written on the train\n\nWritten at the desk' && !(await rowsOf(b)).length, 'added, not in place of: ' + JSON.stringify(await boxText(b)));
    await page.waitFor(`document.querySelector('#answerBox').value === 'Written on the train\\n\\nWritten at the desk' && !document.querySelector('.kept-draft')`, { timeout: 12000 });
  });

  await test('drafts: with the server not taking them, the box works as before; a page left at once and a reload lose nothing', async () => {
    const b = await second();
    await cleanSlate(page, b);
    await page.block(['*api/drafts*']);
    await page.nav('about:blank', 100); await page.nav(BASE + '/#/demo/learn', 2600);
    await write(page, 'Typed offline');
    await sleep(1200);
    await page.nav('about:blank', 100); await page.nav(BASE + '/#/demo/learn', 2600);
    assert(await boxText(page) === 'Typed offline' && !(await rowsOf(page)).length && !await page.eval(`!!document.querySelector('.send-error, .pop-warn')`), 'as before, and no error in the way');
    await page.block([]); await page.eval(`window.dispatchEvent(new Event('focus'))`);
    await until(() => onServer(ID).value?.text === 'Typed offline', 'made up for once it is back');
    // left right after the last key: saved on the way out
    await write(page, ', and the last word'); await page.nav('about:blank', 100);
    await until(() => onServer(ID).value?.text === 'Typed offline, and the last word', 'the save on leaving', 4000);
  });

  await test('drafts: feedback and a new topic follow too; nothing of it in a read-only copy; only the app\'s own pages may write it', async () => {
    const b = await second();
    await cleanSlate(page, b);
    await page.nav(BASE + '/#/demo/system/app', 900);
    await page.eval(`document.querySelector('#feedbackBox').focus()`); await page.type('Private words of a draft');
    await until(() => onServer('draft:feedback').value, 'feedback on the server');
    await b.nav(BASE + '/#/demo/system/app', 900);
    assert(await b.eval(`document.querySelector('#feedbackBox').value`) === 'Private words of a draft', 'on the second machine');
    await b.eval(`document.querySelector('#feedbackBox').select()`); await b.key('Backspace'); await b.eval(`(() => { const x = document.querySelector('#feedbackBox'); x.value = ''; x.dispatchEvent(new Event('input')); })()`);
    await page.waitFor(`document.querySelector('#feedbackBox').value === ''`, { timeout: 12000 });
    await page.nav(BASE + '/#/new', 900); await page.eval(`document.querySelector('#ntWhy').focus()`); await page.type('just curious');
    await until(() => onServer('draft:newtopic').value?.why === 'just curious', 'a new topic on the server');
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-ro-'));
    try {
      learn('readonly', path.join(out, 'copy'));
      const texts = fs.readdirSync(path.join(out, 'copy'), { recursive: true }).map(f => path.join(out, 'copy', f)).filter(f => fs.statSync(f).isFile() && /\.(json|html)$/.test(f));
      assert(texts.length && !texts.some(f => fs.readFileSync(f, 'utf8').includes('just curious')), 'in the read-only copy');
    } finally { fs.rmSync(out, { recursive: true, force: true }); }
    // the same rules as every other change: this app's own origin, JSON, and only drafts of the known shapes
    const { epoch } = await api('/api/drafts'), save = (x, headers = {}) => fetch(BASE + '/api/drafts', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ client: 'test-client', epoch, saves: [x] }) });
    assert((await save({ id: 'draft:feedback', base: 0, n: 1, value: { text: 'x' } }, { origin: 'https://evil.example' })).status === 403 && (await save({ id: 'draft:feedback', base: 0, value: { text: 'x' } }, { 'content-type': 'text/plain' })).status === 403, 'from elsewhere');
    const bad = async x => (await (await save(x)).json()).results[x.id];
    assert((await bad({ id: '../config', base: 0, value: { text: 'x' } })).error && (await bad({ id: 'draft:answer:no-such-topic', base: 0, value: { text: 'x' } })).error && (await bad({ id: ID, base: onServer(ID).rev || 0, value: { text: 'x'.repeat(300000) } })).error, 'an unknown draft or a huge one is refused');
    assert((await bad({ id: 'draft:newtopic', base: 0, n: 1, value: { goal: 'x' } })).conflict && onServer('draft:newtopic').value.why === 'just curious', 'a save on an old state changes nothing');
  });
  await test('drafts: a pick, an equation, a file and a passage quoted go along with the words; an equation made on both is offered, not dropped', async () => {
    const b = await second();
    await tutorOnDemo();
    const ask = (text, ...x) => { const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--expect', 'e', ...x], { env: ENV, input: text, encoding: 'utf8' }); assert(r.status === 0, r.stderr); return journal().at(-1).id; };
    await cleanSlate(page, b);
    const c = ask(':::question\nWhich one is it?\n- [ ] the first\n- [ ] the second\n:::');
    for (const p of [page, b]) await p.waitFor(`!!document.querySelector('[id="m-${c}"] .choices.live')`);
    await page.eval(`document.querySelector('[id="m-${c}"] .choice[data-c="b"]').click()`);
    await b.waitFor(`document.querySelector('[id="m-${c}"] .choice[data-c="b"]').classList.contains('on') && !!document.querySelector('.pick-chip')`, { timeout: 12000 });
    // a file attached here, and a line of why
    await page.eval(`(async () => { const d = new DataTransfer(); d.items.add(new File(['a,b'], 'numbers.csv', { type: 'text/csv' })); document.querySelector('#composer .box').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); })()`);
    await write(page, 'because of the table');
    await b.waitFor(`document.querySelector('.att-chip')?.textContent.includes('numbers.csv') && document.querySelector('#answerBox').value === 'because of the table'`, { timeout: 12000 });
    // sent from the second machine: all of it goes from both
    await b.click('.send-btn', 200); await b.eval(`document.querySelector('.ca-answer')?.click()`);
    const sent = await until(() => journal().find(e => e.role === 'user' && e.replyTo === c), 'the pick sent');
    assert(sent.choice?.join() === 'b' && sent.files?.length === 1, JSON.stringify(sent));
    await page.waitFor(`document.querySelector('#answerBox').value === '' && !document.querySelector('.att-chip') && !document.querySelector('.pick-chip')`, { timeout: 12000 });
    await until(() => onServer('pick:demo:' + c).value == null, 'the pick cleared');
    await until(() => fakeLog().find(l => l.event === 'replied' && l.id === sent.id), 'the reply', 30000);
    // an equation made on both, apart
    const m = ask(':::question\nWrite a square.\n[answer: math]\n:::'), I = `[id="m-${m}"] .am-in`, F = 'form:demo:' + m;
    for (const p of [page, b]) await p.waitFor(`!!document.querySelector('${I}')`);
    await b.block(['*api/drafts*']);
    const into = async (p, x) => { await p.eval(`document.querySelector('${I}').focus()`); await p.type(x); };
    await into(page, 'x^2'); await into(b, 'y^2');
    await until(() => onServer(F).value, 'one equation on the server');
    await b.block([]); await b.eval(`window.dispatchEvent(new Event('focus'))`);
    await b.waitFor(`/x/.test(document.querySelector('.kept-draft .katex')?.textContent || '')`, { timeout: 12000 });
    await b.shot('drafts-equation');
    assert(await b.eval(`document.querySelector('${I}').value`) === 'y^2', 'theirs stays');
    await b.eval(`document.querySelector('.kept-draft .kd-use').click()`);
    await b.waitFor(`document.querySelector('${I}').value === 'x^2'`);
    spawnSync(process.execPath, [BIN, 'question', 'withdraw', m, '--topic', 'demo', '--note', 'test'], { env: ENV });
    await until(() => onServer(F).value == null, 'a withdrawn question takes its equation with it');
    // a question about a passage: the passage comes with it, and survives a reload here
    await cleanSlate(page, b);
    await page.eval(`(() => { const p = [...document.querySelectorAll('.msg-tutor .msg-body p')].at(-1), r = document.createRange(); r.selectNodeContents(p); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); })()`);
    await page.waitFor(`!!document.querySelector('.selask')`); await page.eval(`document.querySelector('.selask').click()`);
    await page.waitFor(`document.activeElement.id === 'askBox'`); await sleep(100); await page.type('what does it mean');
    await until(() => onServer('draft:ask:demo').value?.quote, 'the passage on the server');
    for (const p of [page, b]) {
      await p.nav('about:blank', 100); await p.nav(BASE + '/#/demo/learn', 900);
      await p.waitFor(`!!document.querySelector('.quote-chip') && document.querySelector('#askBox')?.value === 'what does it mean'`);
    }
    await b.click('.send-btn', 300);
    await page.waitFor(`!document.querySelector('.quote-chip') && document.querySelector('#answerBox')?.value === ''`, { timeout: 12000 });
  });

  await test('drafts: a phone shows its own thread, and what waits in the desk\'s box is one row over it; what the phone wrote is offered at the desk, never moved from under it', async () => {
    const b = await second();
    await tutorOnDemo();
    learn('track', 'demo', 'open', 'one', 'two');
    const ask = (text, tk) => { spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--expect', 'e', '--track', tk, '--now'], { env: ENV, input: text, encoding: 'utf8' }); return journal().at(-1).id; };
    const A = ask(':::question\nWhat is mass?\n:::', 'a'), B = ask(':::question\nWhat is charge?\n:::', 'b');
    try {
      await page.eval(`localStorage.removeItem('learn:threadsView')`);
      await cleanSlate(page);
      await b.phone(); await cleanSlate(b);
      await page.waitFor(`!!document.querySelector('.q-pick[data-q="${B}"]')`);
      await page.eval(`document.querySelector('.q-pick[data-q="${B}"]').click()`); await sleep(300);
      await write(page, 'charge is, at the desk');
      await b.waitFor(`/at the desk/.test(document.querySelector('.kept-draft')?.textContent || '')`, { timeout: 12000 });
      assert(await boxText(b) === '', 'the phone\'s own box is its own');
      await b.shot('drafts-phone');
      // the phone writes its own, and the desk is offered it
      await write(b, 'on the phone');
      await page.waitFor(`/on the phone/.test(document.querySelector('.kept-draft')?.textContent || '')`, { timeout: 12000 });
      await page.nav('about:blank', 100); await page.nav(BASE + '/#/demo/learn', 1200);
      assert(await boxText(page) === 'charge is, at the desk' && await boxText(b) === 'on the phone', 'each keeps its own: ' + JSON.stringify([await boxText(page), await boxText(b), await rowsOf(b)]));
      await page.shot('drafts-desk-offered');
      await page.click('.kept-draft .kd-use', 400);
      assert(await boxText(page) === 'charge is, at the desk\n\non the phone', 'put here: ' + await boxText(page));
      await b.waitFor(`document.querySelector('#answerBox').value === ''`, { timeout: 12000 });
      // the desk's words were for thread B's question: on the phone's thread A they are not an answer to A's
      await b.eval(`document.querySelector('.track-tab[data-track="a"], .track-tab').click()`); await sleep(600);
      assert(/thread B/.test((await rowsOf(b)).join()), 'it says which question they were for: ' + JSON.stringify([await rowsOf(b), await boxText(b)]));
    } finally {
      for (const id of [A, B]) spawnSync(process.execPath, [BIN, 'question', 'withdraw', id, '--topic', 'demo', '--note', 'test'], { env: ENV });
      learn('track', 'demo', 'close'); await b.size(1300, 850); await cleanSlate(page, b); await page.eval(`localStorage['learn:threadsView'] = '"tabs"'`);
    }
  });
  const ownStorage = (p, o) => p.eval(`for (const [k, v] of Object.entries(${JSON.stringify(o)})) localStorage['learn:' + k] = JSON.stringify(v)`);
  await test('drafts: a machine opened for the first time with an old draft only offers it; the live text, and the saved instructions, stay', async () => {
    const b = await second();
    await cleanSlate(page, b);
    await write(page, 'Written today');
    await until(() => onServer(ID).value?.text === 'Written today', 'today\'s on the server');
    await b.nav(BASE + '/api/ping', 100);
    await b.eval(`for (const k of Object.keys(localStorage)) if (/^learn:(draft|sync)/.test(k)) localStorage.removeItem(k)`);
    await ownStorage(b, { [ID]: 'Three weeks old', 'draft:instructions': 'Old instructions, never saved', composerH: 320 });
    await b.nav(BASE + '/#/demo/learn', 1500);
    await b.waitFor(`document.querySelector('#answerBox').value === 'Written today' && /Three weeks old/.test(document.querySelector('.kept-draft')?.textContent || '')`, { timeout: 12000 });
    await until(() => onServer('draft:instructions').kept, 'the old instructions offered');
    assert(!onServer('draft:instructions').value && onServer(ID).value.text === 'Written today' && await boxText(page) === 'Written today', JSON.stringify(draftFile().docs));
    await page.waitFor(`/Three weeks old/.test(document.querySelector('.kept-draft')?.textContent || '')`, { timeout: 12000 });
    // nothing on the server: it stays in its own box (as on a machine alone), in nobody else's; changed there, it is a draft like any other
    await cleanSlate(page, b); await b.nav(BASE + '/api/ping', 100);
    await b.eval(`localStorage.removeItem('learn:sync:${ID}')`); await ownStorage(b, { [ID]: 'Old and alone' });
    await b.nav(BASE + '/#/demo/learn', 1500);
    await page.waitFor(`/Old and alone/.test(document.querySelector('.kept-draft')?.textContent || '')`, { timeout: 12000 });
    assert(await boxText(page) === '' && await boxText(b) === 'Old and alone' && !(await rowsOf(b)).length, 'offered here, as it was there: ' + JSON.stringify([await boxText(page), await boxText(b), await rowsOf(b)]));
    await write(b, ', now changed');
    await page.waitFor(`document.querySelector('#answerBox').value === 'Old and alone, now changed' && !document.querySelector('.kept-draft')`, { timeout: 12000 });
    await b.click('.send-btn', 200);
    await page.waitFor(`document.querySelector('#answerBox').value === '' && !document.querySelector('.kept-draft')`, { timeout: 12000 });
    await b.eval(`localStorage.removeItem('learn:composerH')`);
    // sent at once after the update, before anything was shared: gone, and not offered back
    await cleanSlate(b, page); await b.nav(BASE + '/api/ping', 100);
    await b.eval(`localStorage.removeItem('learn:sync:${ID}')`); await ownStorage(b, { [ID]: 'Half typed at the update' });
    await b.nav(BASE + '/#/demo/learn', 0); await b.waitFor(`!!document.querySelector('.send-btn')`);
    await b.eval(`document.querySelector('.send-btn').click()`);
    await until(() => journal().some(e => e.text === 'Half typed at the update'), 'sent');
    await b.waitFor(`document.querySelector('#answerBox').value === ''`); await sleep(2000);
    assert(onServer(ID).value == null && !onServer(ID).kept?.length && !(await rowsOf(b)).length && !(await rowsOf(page)).length && await boxText(b) === '', 'came back: ' + JSON.stringify(onServer(ID)));
  });

  await test('drafts: the words come before their question: they wait for it, and go to no other', async () => {
    const b = await second();
    await tutorOnDemo(); await cleanSlate(page, b);
    learn('track', 'demo', 'open', 'one', 'two');
    const ask = (text, tk) => { spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--expect', 'e', '--track', tk, '--now'], { env: ENV, input: text, encoding: 'utf8' }); return journal().at(-1).id; };
    const q0 = ask(':::question\nWhat is mass?\n:::', 'a'); let q1;
    try {
      for (const p of [page, b]) { await p.eval(`localStorage.removeItem('learn:threadsView')`); await p.nav('about:blank', 50); await p.nav(BASE + '/#/demo/learn', 900); await p.waitFor(`document.querySelector('.pending-q')?.dataset.id === '${q0}'`); }
      // the second machine's stream misses the new question, its drafts arrive
      await b.eval(`window._f = window.fetch; window.fetch = (u, o) => /api\\/topic/.test(String(u)) ? new Promise((_, no) => setTimeout(no, 50)) : window._f(u, o); 0`);
      await b.eval(`(() => { const p = JSON.parse; window._p = p; JSON.parse = (s, r) => { const v = p(s, r); if (v && v.type === 'entries' && !window._late) { (window._missed ||= []).push(s); return { type: 'nothing' }; } return v; }; })()`);
      q1 = ask(':::question\nWhat is charge?\n:::', 'b');
      await page.waitFor(`!!document.querySelector('.q-pick[data-q="${q1}"]')`); await page.eval(`document.querySelector('.q-pick[data-q="${q1}"]').click()`);
      await write(page, 'about charge');
      await b.waitFor(`document.querySelector('#answerBox').value === 'about charge'`, { timeout: 12000 });
      assert(await b.eval(`document.querySelector('.pending-q')?.dataset.id || null`) !== q0 && /isn’t on this page yet/.test((await rowsOf(b)).join()), 'it stands on the other question: ' + JSON.stringify(await rowsOf(b)));
      await b.click('.send-btn', 300);
      const e = await until(() => journal().find(e => e.role === 'user' && e.text === 'about charge'), 'sent');
      assert(e.replyTo === q1 && e.track === 'b', 'sent to ' + JSON.stringify(e));
    } finally {
      for (const id of [q0, q1].filter(Boolean)) spawnSync(process.execPath, [BIN, 'question', 'withdraw', id, '--topic', 'demo', '--note', 'test'], { env: ENV });
      learn('track', 'demo', 'close'); await cleanSlate(page, b); await page.eval(`localStorage['learn:threadsView'] = '"tabs"'`);
    }
  });

  await test('drafts: another machine\'s file is not taken for sent; a late save from another tab brings nothing back; a hidden tab follows', async () => {
    const b = await second();
    await cleanSlate(page, b);
    const { epoch } = await api('/api/drafts'), put = async (client, x) => (await api('/api/drafts', { client, epoch, saves: [{ id: ID, ...x }] })).results[ID];
    const file = { name: '2026-01-01-photo.png', type: 'image/png', size: 5 };
    // a file alone from one machine, a send from another that never saw it
    await put('machine-b', { base: 0, n: 1, value: { text: '', files: [file] } });
    await api('/api/send', { topic: 'demo', kind: 'answer', text: 'my answer', draft: { id: ID, client: 'machine-a', n: 1, rev: 0, value: { text: 'my answer' } } });
    assert(onServer(ID).value?.files?.[0].name === file.name, 'the file went with a message it was not in: ' + JSON.stringify(onServer(ID)));
    // sent, then the same browser's other tab saves the same words with a later count
    await api('/api/send', { topic: 'demo', kind: 'answer', text: 'again', draft: { id: ID, client: 'machine-b', n: 2, rev: onServer(ID).rev, value: { text: 'again' } } });
    assert((await put('machine-b', { base: 0, n: 3, value: { text: 'again' } })).conflict && onServer(ID).value == null, 'a late save over a sent draft');
    // a hidden tab of the same browser
    await cleanSlate(page);
    await write(page, 'part one'); await until(() => onServer(ID).value?.text === 'part one', 'saved');
    const ids = await page.openTabs(BASE + '/#/demo/learn', 1); await sleep(2000);
    await page.eval(`(() => { const x = document.querySelector('#answerBox'); x.value = 'part one, part two'; x.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await until(() => onServer(ID).value?.text === 'part one, part two', 'saved from the first');
    await page.front(); await page.closeTabs(ids); await sleep(300);
    // (the storage event as another tab gives it, this one hidden)
    await page.eval(`(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); localStorage['learn:${ID}'] = JSON.stringify('written in the other tab'); dispatchEvent(new StorageEvent('storage', { key: 'learn:sync:${ID}' })); })()`);
    await page.waitFor(`document.querySelector('#answerBox').value === 'written in the other tab'`, { timeout: 8000 });
    await page.eval(`delete document.hidden`);
    // emptied after a save whose answer never came: it goes, its file with it
    await cleanSlate(page);
    const me = await page.eval(`JSON.parse(localStorage['learn:sync:client'])`), e2 = (await api('/api/drafts')).epoch;
    await page.nav(BASE + '/api/ping', 100);
    await api('/api/drafts', { client: me, epoch: e2, saves: [{ id: ID, base: onServer(ID).rev || 0, n: 9999, value: { text: 'v2', files: [file] } }] });
    await ownStorage(page, { [ID]: '', ['att:' + ID]: [], ['sync:' + ID]: { rev: 0, by: me, value: { text: 'v1' } }, 'sync:epoch': e2, 'sync:n': 10000 });
    await page.nav(BASE + '/#/demo/learn', 1200);
    await until(() => onServer(ID).value == null, 'the emptied box: ' + JSON.stringify(onServer(ID)));
    assert(await boxText(page) === '' && !await page.eval(`!!document.querySelector('.att-chip')`), 'its file came back');
  });
  await test('drafts: a question about a passage written in thread B comes over with its passage; another passage, or none, follows; a plain reply keeps its thread', async () => {
    await tutorOnDemo(); await cleanSlate(page, await second());
    learn('track', 'demo', 'open', 'one', 'two');
    try {
      await page.eval(`localStorage.removeItem('learn:threadsView')`); await page.nav('about:blank', 50); await page.nav(BASE + '/#/demo/learn', 900);
      const [m1, m2] = journal().filter(e => e.role === 'tutor' && e.kind === 'message').slice(-2).map(e => e.id), ASK = 'draft:ask:demo';
      const { epoch } = await api('/api/drafts');
      const put = async (id, value) => { const r = (await api('/api/drafts', { client: 'the-phone', epoch, saves: [{ id, base: onServer(id).rev || 0, n: 1, value }] })).results[id]; assert(r.ok, JSON.stringify(r)); };
      await put(ASK + ':b', { text: 'why is that', quote: { id: m1, text: 'first passage' } });
      await page.waitFor(`/why is that/.test(document.querySelector('.kept-draft')?.textContent || '')`, { timeout: 12000 });
      await page.eval(`document.querySelector('.kept-draft .kd-use').click()`);
      await page.waitFor(`document.querySelector('#askBox')?.value === 'why is that' && /first passage/.test(document.querySelector('.quote-chip')?.textContent || '') && !document.querySelector('.kept-draft')`, { timeout: 5000 });
      await until(() => onServer(ASK).value?.quote?.id === m1 && onServer(ASK + ':b').value == null, 'moved');
      await sleep(3500);   // (no longer being typed in)
      await put(ASK, { text: 'why is that', quote: { id: m2, text: 'second passage' } });
      await page.waitFor(`/second passage/.test(document.querySelector('.quote-chip')?.textContent || '')`, { timeout: 12000 });
      await put(ASK, null);
      await page.waitFor(`!document.querySelector('.quote-chip') && document.querySelector('#answerBox')?.value === ''`, { timeout: 12000 });
      // a plain reply begun for thread B, in a box that stood on thread A
      await page.eval(`localStorage['learn:qpick:demo:m'] = JSON.stringify({ id: '', auto: false, track: 'a' })`);
      await put(ID, { text: 'a word on the second', to: { id: '', track: 'b' }, words: '' });
      await page.waitFor(`document.querySelector('#answerBox')?.value === 'a word on the second'`, { timeout: 12000 });
      await page.eval(`document.querySelector('.send-btn').click()`);
      const e = await until(() => journal().find(e => e.text === 'a word on the second'), 'sent');
      assert(e.track === 'b', 'sent to ' + JSON.stringify(e));
      // (the message is in the journal a moment before the page has heard so)
      assert(await page.waitFor(`!(localStorage['learn:draftto:${ID}'] || localStorage['learn:wordsfor:${ID}'])`, { timeout: 4000 }).catch(() => false), 'the next words, or a file alone, would inherit its question');
    } finally { learn('track', 'demo', 'close'); await cleanSlate(page); await page.eval(`localStorage['learn:threadsView'] = '"tabs"'`); }
  });
  await test('drafts: an old draft in two tabs of one browser stays in its box; a text taken over and reworded at once is not offered again; a pick sent with an empty box forgets nothing', async () => {
    const b = await second();
    await cleanSlate(page, b); await b.nav(BASE + '/api/ping', 100);
    await b.eval(`localStorage.removeItem('learn:sync:${ID}')`); await ownStorage(b, { [ID]: 'an old draft' });
    const tabs = await b.openTabs(BASE + '/#/demo/learn', 1); await b.nav(BASE + '/#/demo/learn', 1500);
    await until(() => onServer(ID).kept, 'offered'); await b.front(); await sleep(2500);
    await api('/api/drafts', { client: 'another-one', epoch: (await api('/api/drafts')).epoch, saves: [{ id: ID, keep: { text: 'my answer is 41 because of X' } }] });
    await b.waitFor(`/because of X/.test(document.querySelector('.kept-draft')?.textContent || '')`, { timeout: 12000 });
    await sleep(1500);
    assert(await boxText(b) === 'an old draft', 'the box was emptied: ' + JSON.stringify([await boxText(b), onServer(ID)]));
    await b.closeTabs(tabs);
    // taken, and reworded before anything is saved
    await b.eval(`(() => { document.querySelector('.kept-draft .kd-use').click(); const x = document.querySelector('#answerBox'); x.value = x.value.replace('41', '42'); x.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await until(() => /42/.test(onServer(ID).value?.text || ''), 'saved');
    assert(!onServer(ID).kept?.length && !(await rowsOf(b)).length && !(await rowsOf(page)).length, 'offered again: ' + JSON.stringify(onServer(ID)));
    await api('/api/send', { topic: 'demo', kind: 'answer', text: 'x', draft: { id: ID, client: 'machine-q', n: 1, rev: onServer(ID).rev, value: onServer(ID).value } });
    const { was, rev } = onServer(ID);
    await api('/api/send', { topic: 'demo', kind: 'answer', text: 'b', draft: { id: ID, client: 'machine-q', n: 2, rev, value: null } });
    assert(onServer(ID).rev === rev && JSON.stringify(onServer(ID).was) === JSON.stringify(was), 'an empty box cleared something');
  });

  await test('drafts: an emptied box forgets the question its words were for, however it was emptied, and shows the one on screen', async () => {
    await tutorOnDemo(); await cleanSlate(page, await second());
    learn('track', 'demo', 'open', 'one', 'two');
    const ask = (text, ...x) => { const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--expect', 'e', ...x], { env: ENV, input: text, encoding: 'utf8' }); assert(r.status === 0, r.stderr); return journal().at(-1).id; };
    const QA = ask(':::question\nWhat is mass?\n:::', '--track', 'a'), QB = ask(':::question\nWhat is charge?\n:::', '--track', 'b', '--now'), TO = `JSON.parse(localStorage['learn:draftto:${ID}'] || 'null')`;
    const asked = `document.querySelector('.pending-q')?.dataset.id`, reload = async () => { await page.nav('about:blank', 50); await page.nav(BASE + '/#/demo/learn', 900); };
    const pick = async id => { await page.eval(`document.querySelector('.q-pick[data-q="${id}"]').click()`); await sleep(200); };
    const drop = name => page.eval(`(() => { const d = new DataTransfer(); d.items.add(new File(['x'], '${name}', { type: 'text/csv' })); document.querySelector('#composer .box').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); })()`);
    try {
      await page.eval(`localStorage.removeItem('learn:threadsView')`); await reload(); await page.waitFor(`!!document.querySelector('.q-pick[data-q="${QB}"]')`);
      // a file for one question, taken out, another for the other question
      await pick(QA); await drop('wrong.csv'); await page.waitFor(`${TO}?.id === '${QA}'`);
      await page.eval(`document.querySelector('.att-x').click()`); await page.waitFor(`!${TO}`);
      await pick(QB); await drop('right.csv'); await page.waitFor(`${TO}?.id === '${QB}'`);
      await page.eval(`document.querySelector('.att-x').click()`); await page.waitFor(`!${TO}`);
      // words for thread B, seen in thread A's tab, deleted there: the box is on A's question again
      await write(page, 'about charge'); await page.eval(`localStorage['learn:threadsView'] = '"tabs"'; localStorage['learn:track:demo'] = '"a"'`); await reload();
      await page.waitFor(`/thread B/.test(document.querySelector('.kept-draft')?.textContent || '')`);
      await page.eval(`(() => { const x = document.querySelector('#answerBox'); x.focus(); x.select(); document.execCommand('delete'); })()`);
      await page.waitFor(`!document.querySelector('.kept-draft') && ${asked} === '${QA}'`, { timeout: 3000 });
      // and moved there: the box left behind starts afresh
      await page.eval(`localStorage.removeItem('learn:threadsView')`); await reload(); await pick(QB); await write(page, 'about charge');
      await page.eval(`localStorage['learn:threadsView'] = '"tabs"'; localStorage['learn:track:demo'] = '"a"'`); await reload();
      await page.waitFor(`!!document.querySelector('.kept-draft .btn')`); await page.eval(`document.querySelector('.kept-draft .btn').click()`); await page.waitFor(`!${TO} && document.querySelector('#answerBox').value === 'about charge'`).catch(() => {});
      assert(!await page.eval(TO) && await boxText(page) === 'about charge', 'moved to B: ' + await page.eval(`JSON.stringify([${TO}, document.querySelector('#answerBox').value, document.querySelector('#composer').innerText, Object.entries(localStorage).filter(([k]) => /draft:answer/.test(k))])`));
      // withdrawn meanwhile, it still isn't an answer to A's question
      spawnSync(process.execPath, [BIN, 'question', 'withdraw', QB, '--topic', 'demo', '--note', 'test'], { env: ENV });
      await page.eval(`document.querySelector('.track-tab').click()`); await page.waitFor(`document.querySelector('#answerBox').value === '' && ${asked} === '${QA}'`);
      await write(page, 'about mass'); await page.click('.send-btn', 300);
      const e = await until(() => journal().find(e => e.text === 'about mass'), 'sent');
      assert(e.replyTo === QA && e.track === 'a', 'sent to ' + JSON.stringify(e));
    } finally {
      for (const id of [QA, QB]) spawnSync(process.execPath, [BIN, 'question', 'withdraw', id, '--topic', 'demo', '--note', 'test'], { env: ENV });
      learn('track', 'demo', 'close'); await cleanSlate(page); await page.eval(`localStorage['learn:threadsView'] = '"tabs"'`);
    }
  });
  await test('drafts: half a text sent from another machine is asked about, not a live draft again; what a sent text contained is not offered after it; a file moved to another box keeps its question', async () => {
    await tutorOnDemo(); await cleanSlate(page, await second()); await (await second()).nav('about:blank', 50);
    const { epoch } = await api('/api/drafts'), save = async (client, n, x) => (await api('/api/drafts', { client, epoch, saves: [{ id: ID, base: onServer(ID).rev || 0, n, ...x }] })).results[ID];
    // the page died before the answer to its last save; the rest was written and sent elsewhere
    await page.nav(BASE + '/api/ping', 100);
    const me = await page.eval(`JSON.parse(localStorage['learn:sync:client'])`);
    await save(me, 50, { value: { text: 'first half' } });
    await api('/api/send', { topic: 'demo', kind: 'answer', text: 'first half and second half', draft: { id: ID, client: 'machine-q', n: 1, rev: onServer(ID).rev, value: { text: 'first half and second half' } } });
    await ownStorage(page, { [ID]: 'first half', ['sync:' + ID]: { rev: 0, by: null, value: null }, 'sync:n': 60 });
    await page.nav(BASE + '/#/demo/learn', 1500);
    await page.waitFor(`!!document.querySelector('.kept-draft .kd-clear')`); await sleep(1500);
    assert(onServer(ID).value == null && await boxText(page) === 'first half', 'a live draft again: ' + JSON.stringify(onServer(ID)));
    await page.click('.kept-draft .kd-clear', 300); assert(await boxText(page) === '', 'cleared by hand');
    // an earlier state of the draft among the kept, hidden while the box has its words
    await save('machine-q', 2, { value: { text: 'one sentence' }, keep: { text: 'one' } });
    await page.waitFor(`document.querySelector('#answerBox').value === 'one sentence'`, { timeout: 12000 });
    assert(onServer(ID).kept?.length === 1 && !(await rowsOf(page)).length, 'hidden: ' + JSON.stringify(onServer(ID)));
    await page.click('.send-btn', 300); await until(() => onServer(ID).value == null, 'sent'); await sleep(1500);
    assert(!onServer(ID).kept?.length && !(await rowsOf(page)).length, 'offered after it was sent: ' + JSON.stringify([onServer(ID), await rowsOf(page)]));
    // a file alone, for thread B's question, moved to B's box
    learn('track', 'demo', 'open', 'one', 'two');
    const post = (text, ...x) => { spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--expect', 'e', ...x], { env: ENV, input: text, encoding: 'utf8' }); return journal().at(-1).id; };
    const QA = post(':::question\nWhat is mass?\n:::', '--track', 'a'), QB = post(':::question\nWhat is charge?\n:::', '--track', 'b', '--now');
    try {
      const f = await (await fetch(`${BASE}/api/upload?topic=demo&name=table.csv`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: 'a,b' })).json();
      await page.nav(BASE + '/api/ping', 100);
      await ownStorage(page, { [ID]: '', ['att:' + ID]: [f], ['draftto:' + ID]: { id: QB, track: 'b' }, ['sync:' + ID]: { rev: onServer(ID).rev, by: me, value: null }, threadsView: 'tabs', 'track:demo': 'a' });
      await page.nav(BASE + '/#/demo/learn', 1200);
      await page.waitFor(`/thread B/.test(document.querySelector('.kept-draft')?.textContent || '')`);
      await page.eval(`document.querySelector('.kept-draft .btn').click()`);
      await page.waitFor(`document.querySelector('.att-chip')?.textContent.includes('table.csv') && JSON.parse(localStorage['learn:draftto:${ID}:b'] || 'null')?.id === '${QB}' && !localStorage['learn:draftto:${ID}']`, { timeout: 5000 });
    } finally {
      for (const id of [QA, QB]) spawnSync(process.execPath, [BIN, 'question', 'withdraw', id, '--topic', 'demo', '--note', 'test'], { env: ENV });
      learn('track', 'demo', 'close'); await cleanSlate(page); await page.eval(`localStorage['learn:threadsView'] = '"tabs"'`);
    }
  });
  try { await other?.close(); } catch {}
}
