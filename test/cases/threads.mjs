// Acceptance tests: Two threads, held replies & later
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromePath } from '../lib/chrome.mjs';
import { BASE, BASE_CONFIG, BIN, CODE, CODE_REPOS, ENV, HOME, OUT, SPARE, api, assert, fakeLog, lastTutor, launcher, learn, page, post, sessTopic, sleep, test, until } from '../lib/harness.mjs';

export default async function () {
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
      await page.waitFor(`(document.querySelector('#composer .box-q')?.innerText || '').includes('Held-one QUESTION')`, { timeout: 30000 }).catch(async () => {
        throw new Error('the box does not show the first review question: ' + JSON.stringify(await page.eval(`import('/js/app.js').then(m => ({ href: location.href, topic: m.app.topic?.slug, view: m.app.view, box: document.querySelector('#composer')?.innerText.slice(0, 200), open: [...m.app.d.queue].map(e => e.id) }))`).catch(e => String(e))));
      });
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
  await test('one conversation, two threads: picking a thread with nothing waiting takes the learner to its last message (old, not drawn yet), marked, with a line saying so; picking the other goes back to its question; a thread with no messages says that; the tabs show that thread alone', async () => {
    const slug = 'quiet', T = path.join(HOME, 'topics', slug);
    fs.cpSync(path.join(HOME, 'topics/cells'), T, { recursive: true });
    fs.rmSync(path.join(T, 'journal'), { recursive: true, force: true }); fs.mkdirSync(path.join(T, 'journal'));
    const clear = () => page.eval(`for (const k of Object.keys(localStorage)) if (/^learn:(draft|qpick|track|trackStay|seen):/.test(k) && k.includes('${slug}')) localStorage.removeItem(k)`);
    const load = () => page.nav(`${BASE}/?load=${Date.now()}#/${slug}/learn`, 1200);
    const onTab = x => page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === '${x}'`, { timeout: 5000 });
    const other = () => page.click('.track-tab:not(.on)');
    const note = () => page.eval(`(() => { const n = document.querySelector('.track-note'); return n && !n.hidden ? n.textContent : ''; })()`);
    // the message's top is on screen, and not under the line that says why
    const atTop = id => `(() => { const n = document.querySelector('[id="m-${id}"]'), v = document.querySelector('#threadScroll').getBoundingClientRect(), l = document.querySelector('.track-note');
      if (!n) return false; const r = n.getBoundingClientRect(); return r.top >= v.top && r.top < v.bottom - 60 && (l.hidden || l.getBoundingClientRect().bottom <= r.top); })()`;
    const where = () => page.eval(`(() => { const v = document.querySelector('#threadScroll').getBoundingClientRect(); return [...document.querySelectorAll('#thread .msg')].filter(m => { const r = m.getBoundingClientRect(); return r.bottom > v.top && r.top < v.bottom; }).map(m => m.innerText.slice(0, 60)); })()`);
    const shows = async (id, what) => page.waitFor(atTop(id), { timeout: 5000 }).catch(async () => { throw new Error(what + '; on screen: ' + JSON.stringify(await where())); });
    try {
      await until(async () => (await api('/api/topics')).some(t => t.slug === slug), 'the server lists the topic', 60000);
      const t0 = Date.now() - 2 * 86400e3, at = min => new Date(t0 + min * 60e3).toISOString();
      const es = [{ role: 'tutor', kind: 'tracks', open: true, titles: { a: 'Lesson', b: 'Review' }, ts: at(0) },
        { role: 'tutor', kind: 'message', track: 'a', text: 'Lesson begins', ts: at(1) }];
      for (let i = 0; i < 90; i++) es.push({ role: i % 2 ? 'tutor' : 'user', kind: i % 2 ? 'message' : 'answer', track: 'a', text: `Lesson line ${i}`, ts: at(100 + i) });
      es.push({ role: 'tutor', kind: 'message', track: 'a', question: true, text: ':::question\nLesson QUESTION?\n:::', ts: at(2000) });
      const put = entries => api('/api/append', { topic: slug, entries });
      await put(es);
      await page.eval(`localStorage.removeItem('learn:threadsView'); localStorage.removeItem('learn:oneBox')`); await clear();
      await load(); await onTab('A');
      // ---- thread b has no message at all
      await other(); await onTab('B');
      await page.waitFor(`!document.querySelector('.track-note').hidden`, { timeout: 3000 });
      assert(/no messages in thread B yet/.test(await note()), 'an empty thread says so: ' + await note());

      // ---- its last message is two days old, a page and more above what is drawn
      fs.rmSync(path.join(T, 'journal'), { recursive: true, force: true }); fs.mkdirSync(path.join(T, 'journal'));
      const b = [{ role: 'user', kind: 'answer', track: 'b', text: 'my old review answer', ts: at(3) }, { role: 'tutor', kind: 'message', track: 'b', text: 'Review closing words', ts: at(4) }];
      const J2 = await put([...es.slice(0, 2), ...b, ...es.slice(2)]), lastB = J2[3].id, qA = J2.at(-1).id;
      assert(J2[3].text === 'Review closing words', 'fixture');
      await clear(); await page.eval(`localStorage['learn:seen:${slug}:b'] = ${JSON.stringify(JSON.stringify(lastB))}`);
      await load(); await onTab('A');
      assert(/nothing waiting/.test(await page.eval(`document.querySelector('.track-tab:not(.on)').title`)) && !await page.eval(`!!document.querySelector('[id="m-${lastB}"]')`), 'b waits with nothing, its messages not drawn');
      await other(); await onTab('B');
      await shows(lastB, 'thread B picked, its last message is not shown');
      assert(/Nothing is waiting in thread B/.test(await note()) && await page.eval(`document.querySelector('[id="m-${lastB}"]').classList.contains('flash')`), 'said and marked: ' + await note());
      // back to a: its open question, and the line about b is gone
      await other(); await onTab('A');
      await shows(qA, 'thread A picked, its question is not shown');
      assert(!await note(), 'the line about b stayed: ' + await note());
      // there and straight back, while the view is still on its way
      await page.eval(`document.querySelector('.track-tab:not(.on)').click()`); await sleep(120);
      await page.eval(`document.querySelector('.track-tab:not(.on)').click()`); await onTab('A'); await sleep(1200);
      await shows(qA, 'there and back quickly: not at A\'s question');

      // ---- the tabs: that thread alone
      await page.eval(`localStorage['learn:threadsView'] = '"tabs"'`); await load(); await onTab('A');
      await other(); await onTab('B');
      await shows(lastB, 'tabs: thread B');
      assert(!await page.eval(`!!document.querySelector('[id="m-${qA}"]')`), 'tabs: thread A is still shown');
    } finally {
      await clear().catch(() => {});
      await page.eval(`localStorage['learn:oneBox'] = 'false'; localStorage['learn:threadsView'] = '"tabs"'; localStorage.removeItem('learn:topic')`).catch(() => {});
      fs.rmSync(T, { recursive: true, force: true });
      await until(async () => !(await api('/api/topics')).some(t => t.slug === slug), 'the topic is gone', 60000);
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });
  await test('"Ask about this" goes to the thread of the message it quotes, wherever the box is, and the box says so; the learner can send it to the other thread; the box is back on its question after; tabs, one thread', async () => {
    const slug = 'quoting', T = path.join(HOME, 'topics', slug);
    fs.cpSync(path.join(HOME, 'topics/cells'), T, { recursive: true });
    fs.rmSync(path.join(T, 'journal'), { recursive: true, force: true }); fs.mkdirSync(path.join(T, 'journal'));
    const J = () => fs.readdirSync(path.join(T, 'journal')).sort().flatMap(f => fs.readFileSync(path.join(T, 'journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    const clear = () => page.eval(`for (const k of Object.keys(localStorage)) if (/^learn:(draft|qpick|track|trackStay|seen):/.test(k) && k.includes('${slug}')) localStorage.removeItem(k)`);
    const load = () => page.nav(`${BASE}/?load=${Date.now()}#/${slug}/learn`, 1200);
    // select a message's paragraph as a drag would, and press "Ask about this"
    const askAbout = async (id, where = '#thread') => {
      await page.eval(`(() => { const p = document.querySelector('${where} .msg[data-id="${id}"] .msg-body p') || document.querySelector('${where} [data-id="${id}"] p'); p.scrollIntoView({ block: 'center' });
        const r = document.createRange(); r.selectNodeContents(p); const g = getSelection(); g.removeAllRanges(); g.addRange(r); document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); })()`);
      await page.waitFor(`!!document.querySelector('.selask')`, { timeout: 3000 });
      await page.click('.selask', 300);
      await page.waitFor(`!!document.querySelector('.quote-chip') && document.activeElement?.tagName === 'TEXTAREA'`, { timeout: 3000 });
    };
    const st = () => page.eval(`({ to: document.querySelector('#quoteTo .thread-mark')?.textContent || '', on: document.querySelector('.track-tab.on .track-letter')?.textContent || '', chip: !!document.querySelector('.quote-chip'),
      q: document.querySelector('.box-q')?.dataset.q || '', val: document.querySelector('#composer textarea').value })`);
    const sendIt = async text => {
      const n = J().length;
      await page.type(text + ' FAKE-NOREPLY');
      await page.click('.send-btn');
      await until(() => J().slice(n).some(e => e.role === 'user'), 'the question is saved');
      await page.waitFor(`!document.querySelector('.quote-chip')`, { timeout: 5000 });
      return J().slice(n).find(e => e.role === 'user');
    };
    try {
      await until(async () => (await api('/api/topics')).some(t => t.slug === slug), 'the server lists the topic', 60000);
      const at = min => new Date(Date.now() - 3600e3 + min * 60e3).toISOString();
      const put = entries => api('/api/append', { topic: slug, entries });
      const [, ma, , mb, qb] = await put([{ role: 'tutor', kind: 'tracks', open: true, titles: { a: 'Lesson', b: 'Review' }, ts: at(0) },
        { role: 'tutor', kind: 'message', track: 'a', text: 'A passage of the lesson about membranes.', ts: at(1) },
        { role: 'user', kind: 'answer', track: 'b', text: 'an earlier answer', ts: at(2) },
        { role: 'tutor', kind: 'message', track: 'b', text: 'A passage of the review about ribosomes.', ts: at(3) },
        { role: 'tutor', kind: 'message', track: 'b', question: true, text: ':::question\nReview QUESTION?\n:::', ts: at(4) }]);
      await page.eval(`localStorage.removeItem('learn:threadsView'); localStorage.removeItem('learn:oneBox')`); await clear();
      await load();
      let s = await st();
      assert(s.on === 'B' && s.q === qb.id && !s.to, 'the box is on b\'s question: ' + JSON.stringify(s));
      // ---- one conversation: a message of a, while the box is on b
      await askAbout(ma.id);
      s = await st();
      assert(s.to === 'A' && s.on === 'A', 'the box does not say the question goes to a: ' + JSON.stringify(s));
      await page.shot('quote-goes-to-thread');
      let e = await sendIt('why two layers?');
      assert(e.kind === 'ask' && e.quote === ma.id && e.track === 'a' && !e.replyTo, 'it went to b: ' + JSON.stringify(e));
      s = await st();
      assert(s.q === qb.id && s.on === 'B' && !s.val, 'the box is not back on b\'s question: ' + JSON.stringify(s));
      // sent to the other thread on purpose: the chip's button; and picking the thread after quoting
      await askAbout(ma.id);
      await page.type('kept ');
      await page.click('#quoteTo', 200);
      s = await st();
      assert(s.to === 'B' && s.on === 'B' && s.val === 'kept ', 'the button: ' + JSON.stringify(s));
      await page.eval(`document.querySelector('#composer textarea').focus()`);
      e = await sendIt('and here?');
      assert(e.track === 'b' && e.quote === ma.id, 'the learner chose b: ' + JSON.stringify(e));
      await askAbout(mb.id);
      assert((await st()).to === 'B', 'a message of b');
      await page.click('.track-tab:not(.on)', 400);
      s = await st();
      assert(s.to === 'A' && s.on === 'A' && s.chip, 'the thread picked after quoting: ' + JSON.stringify(s));
      await page.click('.quote-chip .icon-btn', 200);
      s = await st();
      assert(!s.chip, 'the quote is dropped');
      // ---- tabs: quoted from the side panel, a message of the thread not on screen
      await clear(); await page.eval(`localStorage['learn:threadsView'] = '"tabs"'`); await load();
      await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'A'`, { timeout: 5000 });
      await page.eval(`import('/js/panels.js').then(m => m.openDock('msg', '${mb.id}'))`);
      await page.waitFor(`!!document.querySelector('#dock .msg[data-id="${mb.id}"] p, #dock [data-id="${mb.id}"] p')`, { timeout: 5000 });
      await askAbout(mb.id, '#dock');
      s = await st();
      assert(s.to === 'B' && s.on === 'A', 'tabs: said on the chip, the tab on screen stays: ' + JSON.stringify(s));
      e = await sendIt('which part reads?');
      assert(e.track === 'b' && e.quote === mb.id, 'tabs: ' + JSON.stringify(e));
      s = await st();
      assert(s.on === 'A' && /Sent in B/.test(await page.eval(`document.querySelector('.track-note').textContent`)), 'tabs: they stay where they are, told where it went: ' + JSON.stringify(s));
      // a tab picked after quoting takes the question along, with what is written of it
      await askAbout(ma.id);
      await page.type('half a question');
      await page.click('.track-tab:not(.on)', 500);
      s = await st();
      assert(s.to === 'B' && s.on === 'B' && s.val === 'half a question', 'tabs: the question did not come along: ' + JSON.stringify(s));
      await page.click('.quote-chip .icon-btn', 200);
      // ---- one thread again: nothing to say, no thread on the message
      await clear(); await put([{ role: 'tutor', kind: 'tracks', open: false }]);
      await page.eval(`localStorage.removeItem('learn:threadsView')`); await load();
      await askAbout(mb.id);
      assert(!(await st()).to, 'one thread: no thread named');
      e = await sendIt('one thread?');
      assert(!e.track && e.quote === mb.id, 'one thread: ' + JSON.stringify(e));
    } finally {
      await clear().catch(() => {});
      await page.eval(`localStorage['learn:oneBox'] = 'false'; localStorage['learn:threadsView'] = '"tabs"'; localStorage.removeItem('learn:topic')`).catch(() => {});
      fs.rmSync(T, { recursive: true, force: true });
      await until(async () => !(await api('/api/topics')).some(t => t.slug === slug), 'the topic is gone', 60000);
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });
  await test('a course that loads slowly does not take the page after the learner has gone back: the address and what is shown agree', async () => {
    await page.nav(`${BASE}/?load=${Date.now()}#/demo/wiki/pages`, 900);
    try {
      // (the other course's answer held back for a second)
      await page.eval(`(() => { const f = window.fetch; window._fetch = f; window._slow = 0; window.fetch = async (u, o) => { const r = await f(u, o); if (String(u).includes('/api/topic/cells')) { await new Promise(r => setTimeout(r, 1000)); window._slow++; } return r; }; })()`);
      await page.eval(`location.hash = '#/cells/wiki/glossary'`); await sleep(100);
      await page.eval(`location.hash = '#/demo/wiki/pages'`);
      await page.waitFor(`window._slow > 0`, { timeout: 10000 }); await sleep(500);
      const r = await page.eval(`import('/js/app.js').then(m => ({ hash: location.hash, topic: m.app.topic.slug, pages: !!document.querySelector('.term-pages') }))`);
      assert(r.hash === '#/demo/wiki/pages' && r.topic === 'demo' && r.pages, 'the course left behind took the page: ' + JSON.stringify(r));
      // and going there for good still works
      await page.eval(`location.hash = '#/cells/wiki/glossary'`);
      await page.waitFor(`document.querySelectorAll('.gl-row').length > 0 && /Cell biology/.test(document.title)`, { timeout: 10000 });
    } finally { await page.nav(`${BASE}/?load=${Date.now()}#/demo/learn`, 900); }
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
      // a question back, sent as an answer: the reply to it was posted and held (b's question on screen); the tag shows it, with its
      // follow-up in the burst, at the tag; b's reply posted meanwhile stays held
      + " { const qa = q('a', { hold: undefined }), qb = q('b', { hold: undefined }), an = u('a', 'answer', qa.id, { text: 'so it is the pump? but you said' }), ra = m('a', { replyTo: an.id }), fa = m('a'), rbx = m('b', { replyTo: 'x' });"
      + "   const J0 = [T, qa, qb, an, ra, fa, rbx], held = S.queueState(J0).hidden; const tg = { id: id(), ts: ts(), role: 'tutor', kind: 'tag', tag: 'remark', ids: [an.id] };"
      + "   const qs = S.queueState(S.applyCorrections([...J0, tg])); out.back = [held.has(ra.id), held.has(fa.id), qs.hidden.has(ra.id), qs.after.get(ra.id) === tg.id, qs.after.get(fa.id) === tg.id, qs.hidden.has(rbx.id)]; }"
      + " process.stdout.write(JSON.stringify(out));";
    const r = JSON.parse(execFileSync(process.execPath, ['-e', code], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(r.remark.join() === ',ask,,true,true,true', 'a remark-tagged answer reads as an ask, its question open again: ' + JSON.stringify(r));
    assert(r.replay.join() === 'false,false,false,true', 'the tag changes what comes after it, not what the learner was shown before it: ' + JSON.stringify(r));
    assert(r.back.join() === 'true,true,false,true,true,true', 'a reply held before the tag is shown at it, with its burst; the other thread\'s held reply stays held: ' + JSON.stringify(r.back));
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
      await page.waitFor(`(() => { const sc = document.querySelector('#threadScroll'); return sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80; })()`, { timeout: 4000 });   // (at the end)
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
  // 12-20 (tutor's feedback): a question back sent from the answer box; the reply to it held behind the other thread's question
  await test('a question back sent as an answer: post says its held reply can be shown with question reopen, and reopening shows it at once and puts the question back', async () => {
    const slug = 'askback', T = path.join(HOME, 'topics', slug);
    fs.cpSync(path.join(HOME, 'topics/cells'), T, { recursive: true });
    fs.rmSync(path.join(T, 'journal'), { recursive: true, force: true }); fs.mkdirSync(path.join(T, 'journal'));
    const run = (input, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', slug, ...a], { env: ENV, input, encoding: 'utf8' });
    const qsNow = () => JSON.parse(execFileSync(process.execPath, ['-e', `const S = require('./app/store'); const qs = S.queueState(S.readJournal(${JSON.stringify(slug)})); process.stdout.write(JSON.stringify([...qs.hidden]))`], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    try {
      await until(async () => (await api('/api/topics')).some(t => t.slug === slug), 'the server lists the topic', 60000);
      learn('track', slug, 'open', 'Lesson', 'Review');
      assert(run('Pumps.\n\n:::question\nBACK-A: what moves the ions?\n:::', '--track', 'a', '--expect', 'the pump').status === 0, 'qa');
      const qa = lastTutor(slug);
      assert(run('Review.\n\n:::question\nBACK-B: name an organelle.\n:::', '--track', 'b', '--expect', 'any').status === 0, 'qb');
      const qb = lastTutor(slug);
      // they answer a's question with a question of their own: b's question comes on screen with the send
      const [an] = await api('/api/append', { topic: slug, entries: [{ role: 'user', kind: 'answer', track: 'a', replyTo: qa.id, text: 'wait, so it is the pump? but you said the gradient' }] });
      assert(!qsNow().includes(qb.id), 'b\'s question is on screen');
      const r = run('Yes, the pump: the gradient is what it works against.', '--track', 'a');
      const ra = lastTutor(slug);
      assert(r.status === 0 && /^held: /m.test(r.stdout) && r.stdout.includes(`bin/learn question reopen ${an.id}`) && qsNow().includes(ra.id), 'held, and post names the way out: ' + r.stdout + r.stderr);
      const out = learn('question', 'reopen', slug, an.id, '--note', 'a question back');
      assert(out.includes(`Your reply ${ra.id}, which the app was holding, is on their screen now`) && /answer box again/.test(out), out);
      assert(!qsNow().includes(ra.id) && /BACK-A/.test(learn('pending', slug)), 'shown, and a\'s question is open again: ' + learn('pending', slug));
      assert(/askback: ok/.test(learn('check', slug)), 'check');
    } finally {
      fs.rmSync(T, { recursive: true, force: true });
      await until(async () => !(await api('/api/topics')).some(t => t.slug === slug), 'the topic is gone', 60000);
    }
  });
  // feedback #16 (2026-12-21): an answer the fake tutor replied to late, after the latest answer had
  // become a remark (`question reopen`): its default --grade was refused, the fake tutor crashed, and
  // the launcher took the test server down with it ("fetch failed" for every test after)
  await test('the fake tutor replying to an answer after a later one was reopened as a remark grades the one it replies to, by name; nothing goes down', async () => {
    const slug = 'lateans', T = path.join(HOME, 'topics', slug);
    fs.cpSync(path.join(HOME, 'topics/cells'), T, { recursive: true });
    fs.rmSync(path.join(T, 'journal'), { recursive: true, force: true }); fs.mkdirSync(path.join(T, 'journal'));
    const post = (text, ...a) => execFileSync(process.execPath, [BIN, 'post', '--topic', slug, '--force', ...a], { env: ENV, stdio: 'pipe', input: text, encoding: 'utf8' });
    const J = () => fs.readdirSync(path.join(T, 'journal')).sort().flatMap(f => fs.readFileSync(path.join(T, 'journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    try {
      await until(async () => (await api('/api/topics')).some(t => t.slug === slug), 'the server lists the topic', 60000);
      post('Late probe.\n\n:::question\nLATE-ONE: what does a ribosome make?\n:::', '--expect', 'proteins');
      const q1 = lastTutor(slug).id;
      // the fake tutor takes this one and sits on it for a while (FAKE-DELAY) before replying
      // (its log from now on: message ids repeat across topics, an earlier test's may be there)
      const t0 = new Date().toISOString(), mine = () => fakeLog().filter(l => l.at >= t0);
      const a1 = await api('/api/send', { topic: slug, kind: 'answer', text: 'Proteins. FAKE-DELAY-8000', replyTo: q1 });
      await until(async () => sessTopic() === slug && (await api('/api/status')).phase === 'thinking', 'the tutor on the topic, thinking', 60000);
      // meanwhile: another question, an answer that was only a remark, reopened
      post(':::question\nLATE-TWO: and where are they made?\n:::', '--expect', 'ribosomes');
      const q2 = lastTutor(slug).id;
      const r = await api('/api/send', { topic: slug, kind: 'answer', text: 'I said that already FAKE-NEVER', replyTo: q2 });
      learn('question', 'reopen', slug, r.id, '--note', 'a remark');
      const done = await until(() => mine().find(l => l.id === a1.id && ['replied', 'refused'].includes(l.event)), 'the fake tutor done with the late answer', 30000);
      assert(done.event === 'replied', 'the fake tutor: ' + JSON.stringify(done));
      const grades = J().filter(e => e.kind === 'grade');
      assert(grades.some(g => g.target === a1.id) && !grades.some(g => g.target === r.id), 'graded: ' + JSON.stringify(grades.map(g => g.target)));
      assert(await api('/api/ping') && launcher.exitCode === null, 'the server and the launcher are up');
      // (the remark is taken too, and left: nothing stays queued for a topic about to go, which would
      // send a later test's tutor off to it)
      await until(() => mine().some(l => l.id === r.id && l.event === 'noreply'), 'the fake tutor took the remark', 30000);
    } finally {
      fs.rmSync(T, { recursive: true, force: true });
      await until(async () => !(await api('/api/topics')).some(t => t.slug === slug), 'the topic is gone', 60000);
    }
  });
  // the other half of #16: a real tutor's crash would have taken the learner's server down the same way
  await test('the agent killed by a signal (out of memory) after a while: a fresh tutor takes over and answers what it held; an exit with an error code ends bin/learn but leaves the server up for the open page', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-crash-')), port = SPARE[207], base = `http://localhost:${port}`;
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(home, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(home, 'learner'), { recursive: true });
    fs.mkdirSync(path.join(home, 'state'), { recursive: true });
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(BASE_CONFIG));
    const env = { ...ENV, LEARN_HOME: home, LEARN_PORT: port, CLAUDE_CONFIG_DIR: path.join(home, 'claude'), LEARN_AGENT_SETTLED_MS: '1500' };
    const own = async (p, body) => { const r = await fetch(base + p, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); return r.json(); };
    const flog = () => { try { return fs.readFileSync(path.join(home, 'state/fake-claude.log'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
    const L = spawn(process.execPath, [BIN, 'start', 'demo', '--no-open'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', gone = null;
    L.stdout.on('data', d => out += d); L.stderr.on('data', d => out += d);
    L.on('exit', code => { gone = { code }; });
    try {
      await until(async () => (await own('/api/status').catch(() => null))?.phase === 'listening', 'the own launcher\'s tutor listening', 60000);
      await sleep(1800);   // (past LEARN_AGENT_SETTLED_MS: a crash, not an agent that never got going)
      const m = await own('/api/send', { topic: 'demo', kind: 'ask', text: 'CRASH-ONCE: what is softmax?' });
      await until(() => flog().some(l => l.event === 'replied' && l.id === m.id), 'the fresh tutor answers the message the killed one held: ' + out.slice(-400), 60000);
      assert(!gone && /was killed \(SIGKILL\), not quit: a fresh one takes over/.test(out), 'the launcher: ' + (gone ? 'exited ' + gone.code + ' ' : '') + out.slice(-400));
      assert(flog().filter(l => l.args).length === 2 && flog().some(l => l.event === 'crashing' && l.id === m.id), 'two tutors, the first one crashed: ' + JSON.stringify(flog().map(l => l.event || 'start')));
      // an exit with an error code: the launcher ends, the server stays (the page says the tutor is offline)
      await until(async () => (await own('/api/status')).phase === 'listening', 'listening again', 60000);
      await sleep(1800);
      await own('/api/send', { topic: 'demo', kind: 'ask', text: 'FAKE-EXIT-3 now' });
      await until(() => gone, 'the launcher ends', 30000);
      assert(gone.code === 3 && /stopped \(exit 3\)\. The app stays open in the browser/.test(out), 'the launcher: ' + gone.code + ' ' + out.slice(-400));
      await sleep(500);
      const st = await own('/api/status').catch(e => ({ error: e.message }));
      assert(st.phase === 'offline', 'the server is up, the tutor offline: ' + JSON.stringify(st).slice(0, 200));
    } finally {
      if (!gone) L.kill('SIGTERM');
      await fetch(`${base}/api/shutdown`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
      await sleep(300);
      fs.rmSync(home, { recursive: true, force: true });
    }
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
    assert(/the page started drawing and stopped answering before its first frame, while Chrome itself still answered/.test(hung.stderr) && /It hung the same way twice, in two Chromes: the drawing's doing/.test(hung.stderr), 'a drawing that loops from its start is the drawing\'s, said after a second try: ' + hung.stderr);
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
    // a drawing that draws its first frame and then loops: the page is silent while Chrome answers, twice, so it is the
    // drawing's; seen by the hang limit long before the deadline
    const later = path.join(HOME, 'later-loop-drawing.md');
    fs.writeFileSync(later, '```viz js\nel.textContent = "first frame";\nconst t = setInterval(() => { if (window.__done) { clearInterval(t); setTimeout(() => { for (;;) {} }, 400); } }, 50);\n```\n');
    const t1 = Date.now();
    const looped = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', later], { env: { ...ENV, LEARN_VIZ_STALL: '8' }, encoding: 'utf8', timeout: 120000 });
    const lo = looped.stdout + looped.stderr;
    assert(looped.status === 1 && /gave up after 8 s without a sign of life[^\n]*stopped answering while Chrome itself still answered/.test(lo) && /It hung the same way twice/.test(lo) && Date.now() - t1 < 60000, `a drawing that loops after drawing is reported as the drawing's (${Date.now() - t1} ms): ` + lo);
  });
  await test('viz-check: a Chrome that hangs is stopped with all it started, by its own pids, and the drawing done again once in a fresh one (#303)', async () => {
    const good = path.join(HOME, 'hang-good.md'), log = path.join(HOME, 'fake-chrome.log'), fake = path.join(HOME, 'fake-chrome.sh');
    fs.writeFileSync(good, '```viz js\nd3.select(el).append("svg").attr("viewBox", "0 0 300 80").attr("width", 300).append("text").attr("x", 20).attr("y", 40).attr("font-size", 16).attr("fill", "currentColor").text("fine");\n```\n');
    // a Chrome that never gets going: deaf to SIGTERM, burning CPU, with a child of its own; HANGS times, then the real one
    fs.writeFileSync(fake, '#!/bin/bash\nn=$(grep -c self "$FAKE_LOG" 2>/dev/null)\nif [ "${n:-0}" -ge "$HANGS" ]; then exec "$REAL_CHROME" "$@"; fi\ntrap "" TERM\necho "self $$" >> "$FAKE_LOG"\nsleep 300 &\necho "child $!" >> "$FAKE_LOG"\nwhile :; do :; done\n', { mode: 0o755 });
    const alive = pid => { try { process.kill(pid, 0); return !/^\S+ \(.*\) Z/.test(fs.existsSync(`/proc/${pid}/stat`) ? fs.readFileSync(`/proc/${pid}/stat`, 'utf8') : ''); } catch { return false; } };
    // one that isn't the check's own, with the same name and command: it must be left alone
    const other = spawn('sleep', ['300'], { stdio: 'ignore' });
    const go = (hangs, extra = {}) => { fs.rmSync(log, { force: true }); const t = Date.now(); const r = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', good], { env: { ...ENV, CHROME: fake, REAL_CHROME: chromePath(), FAKE_LOG: log, HANGS: String(hangs), LEARN_VIZ_STALL: '8', ...extra }, encoding: 'utf8', timeout: 120000 });
      return { ...r, ms: Date.now() - t, pids: fs.existsSync(log) ? [...fs.readFileSync(log, 'utf8').matchAll(/\d+/g)].map(m => Number(m[0])) : [] }; };
    try {
      const once = go(1);
      assert(once.status === 0 && once.pids.length === 2 && /\(headless Chrome failed on the first try \(viz-check gave up after 8 s without a sign of life[^\n]*drawn again in a fresh Chrome\)/.test(once.stdout) && /nothing measurable is wrong/.test(once.stdout), `a hung start is replaced once (${once.ms} ms): ` + once.stdout + once.stderr);
      assert(!once.pids.some(alive), 'left running: ' + once.pids.filter(alive));
      const twice = go(9);
      assert(twice.status === 1 && twice.pids.length === 4 && twice.ms < 60000 && /gave up after 8 s without a sign of life/.test(twice.stderr) && /a first try had failed in Chrome too/.test(twice.stderr), `twice is an error, in bounded time (${twice.ms} ms): ` + twice.stdout + twice.stderr);
      assert(!twice.pids.some(alive), 'left running: ' + twice.pids.filter(alive));
      // one that freezes with the drawing on the page (stopped: alive, deaf, answering nothing)
      const froze = go(0, { LEARN_VIZ_TEST_STOP: '1' });
      assert(froze.status === 0 && /first try \(viz-check gave up after 8 s without a sign of life[^\n]*Chrome answered nothing/.test(froze.stdout + froze.stderr) && /nothing measurable is wrong/.test(froze.stdout), `a frozen Chrome is replaced (${froze.ms} ms): ` + froze.stdout + froze.stderr);
      // one that shows its page and then never takes the connection: given up on, nothing left behind, its profile included
      const half = path.join(HOME, 'half-chrome.mjs');
      fs.writeFileSync(half, `#!${process.execPath}
import http from 'node:http'; import fs from 'node:fs'; import { spawn } from 'node:child_process';
const dir = process.argv.find(a => a.startsWith('--user-data-dir=')).slice(16), kid = spawn('sleep', ['300'], { stdio: 'ignore' });
fs.appendFileSync(process.env.FAKE_LOG, 'self ' + process.pid + '\\nchild ' + kid.pid + '\\n'); fs.appendFileSync(process.env.FAKE_LOG + '.dirs', dir + '\\n');
const s = http.createServer((q, r) => r.end(JSON.stringify([{ type: 'page', webSocketDebuggerUrl: 'ws://127.0.0.1:' + s.address().port + '/x' }])));
s.on('upgrade', (q, sock) => { if (process.env.HANGS === '0') process.exit(1); }); s.listen(0, '127.0.0.1', () => fs.writeFileSync(dir + '/DevToolsActivePort', s.address().port + '\\n'));
`, { mode: 0o755 });
      for (const [hangs, what] of [[1, 'no handshake'], [0, 'gone at the handshake, a child left']]) {
        fs.rmSync(log + '.dirs', { force: true });
        const h = go(hangs, { CHROME: half, LEARN_VIZ_STALL: '4' }), dirs = fs.readFileSync(log + '.dirs', 'utf8').trim().split('\n');
        assert(h.status === 1 && h.ms < 40000 && h.pids.length === 4 && dirs.length === 2, `${what} (${h.ms} ms): ` + h.stdout + h.stderr);
        assert(!h.pids.some(alive) && !dirs.some(d => fs.existsSync(d)), `${what}: left behind ${h.pids.filter(alive)} ${dirs.filter(d => fs.existsSync(d))}`);
      }
      // the check itself told to stop: its Chrome, in a group of its own, goes with it
      fs.rmSync(log, { force: true });
      const cut = spawn(process.execPath, [BIN, 'viz-check', 'cells', good], { env: { ...ENV, CHROME: fake, REAL_CHROME: chromePath(), FAKE_LOG: log, HANGS: '9' }, stdio: 'ignore' });
      const pids = await until(() => { const p = fs.existsSync(log) ? [...fs.readFileSync(log, 'utf8').matchAll(/\d+/g)].map(m => Number(m[0])) : []; return p.length === 2 && p; }, 'the fake Chrome');
      const ended = new Promise(r => cut.on('exit', (c, sig) => r(sig || c))); cut.kill('SIGTERM');
      assert(await ended === 'SIGTERM', 'the check ends by the signal it was sent: ' + await ended);
      await until(() => !pids.some(alive), 'its Chrome stopped too');
      assert(alive(other.pid), 'a process that is not the check\'s own was stopped');
    } finally { other.kill(); }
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
    // what the step changed is marked on the drawing (#274: "find the difference between pictures"): the ball that moved and the
    // label that appeared glow, what never changed (the wall, the rooms' names) is greyed; the step's number and title head its
    // caption, the steps are a strip of numbers, and the controls with the caption stay in view under a tall picture (sticky:
    // the message clips rather than hides, or it would hold them)
    const marks = () => page.eval(`(() => { const v = document.querySelector('${sel}'), now = [...v.querySelectorAll('[data-sc="now"]')], dim = [...v.querySelectorAll('[data-sc="dim"]')], name = e => e.localName === 'text' ? e.textContent : e.localName;
      return { now: now.map(name), dim: dim.map(name), glow: now[0] ? getComputedStyle(now[0]).filter : '', grey: dim[0] ? getComputedStyle(dim[0]).filter : '', head: v.querySelector('.sc-text > .sc-where')?.textContent,
        chips: [...v.querySelectorAll('.steps-dot')].map(d => d.textContent).join(''), dock: getComputedStyle(v.querySelector('.sc-dock')).position, clip: getComputedStyle(v.closest('.msg')).overflow }; })()`);
    let mk = await marks();
    assert(mk.now.includes('circle') && mk.now.includes('arrived') && mk.dim.includes('left room') && mk.dim.includes('rect') && !mk.dim.includes('circle') && !mk.now.includes('left room')
      && /drop-shadow/.test(mk.glow) && /opacity/.test(mk.grey) && mk.head === '3 / 3It settles' && mk.chips === '123' && mk.dock === 'sticky' && mk.clip === 'clip', 'the step\'s change marked on the drawing: ' + JSON.stringify(mk));
    // the last step switches the slider off (step.off): disabled, not only dimmed; Back brings it back
    const ctl = () => page.eval(`(() => { const s = document.querySelector('${sel} .sc-controls .slider'); return { off: s.classList.contains('sc-off'), disabled: s.querySelector('input').disabled }; })()`);
    assert(JSON.stringify(await ctl()) === '{"off":true,"disabled":true}', 'a step disables a control: ' + JSON.stringify(await ctl()));
    await page.shot('visual');
    // … and it really stays in view: on a short window, with the top of the picture at the top of the conversation,
    // the caption and controls sit on the conversation's bottom edge, over the picture, not below it out of sight
    try {
      await page.size(1400, 440); await sleep(300);
      const dockAt = hide => page.eval(`(() => { const v = document.querySelector('${sel}'), d = v.querySelector('.sc-dock'), svg = v.querySelector('.sc-svg');
        v.closest('.msg').style.overflow = ${hide ? "'hidden'" : "''"};
        let sc = v.parentElement; while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
        sc.scrollTop += svg.getBoundingClientRect().top - sc.getBoundingClientRect().top - 4;
        const r = d.getBoundingClientRect(), s = svg.getBoundingClientRect(), c = sc.getBoundingClientRect();
        return { dockBottom: Math.round(r.bottom), edge: Math.round(c.bottom), over: r.top < s.bottom }; })()`);
      const stuck = await dockAt(false), held = await dockAt(true);
      await page.eval(`document.querySelector('${sel}').closest('.msg').style.overflow = ''`);
      assert(Math.abs(stuck.dockBottom - stuck.edge) <= 2 && stuck.over, 'the caption stays in view under a tall picture: ' + JSON.stringify(stuck));
      assert(!held.over, 'with the message hiding its overflow (a scroll box) it would not: ' + JSON.stringify(held));
    } finally { await page.size(1400, 900); await sleep(300); await page.eval(`document.querySelector('${sel} .sc-svg').scrollIntoView({ block: 'center' })`); }
    await page.eval(`document.querySelector('${sel} .sc-bar .btn').click()`);
    assert((await state()).count === '2 / 3', 'Back');
    mk = await marks();
    assert(mk.now.includes('circle') && !mk.now.includes('arrived') && mk.dim.includes('left room'), 'Back marks what step 2 changed: ' + JSON.stringify(mk));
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
