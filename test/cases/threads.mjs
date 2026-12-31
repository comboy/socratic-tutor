// Acceptance tests: Two threads, held replies & later
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BASE, BASE_CONFIG, BIN, CODE, ENV, HOME, SPARE, api, assert, fakeLog, journal, lastTutor, launcher, learn, page, sessTopic, sleep, test, until } from '../lib/harness.mjs';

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
      // the same with "Stay here" on: it names the thread they stay in (b), not the one it went to (#327)
      await page.eval(`document.querySelector('#trackStay').click()`); await askAbout(ma.id);
      e = await sendIt('and with staying on?');
      assert(e.track === 'a' && e.stay === 'b', 'a question to a while staying in b: ' + JSON.stringify(e));
      await page.eval(`document.querySelector('#trackStay').click()`);
      s = await st(); assert(s.on === 'B' && s.q === qb.id, 'still on b: ' + JSON.stringify(s));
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
      + "   out.stay = [s1.hidden.has(g.id), s1.hidden.has(r.id), s1.hidden.has(later.id), s2.hidden.has(g.id), s2.hidden.has(r.id)]; out.stayOther = S.queueState([T, qa, qb, { ...an, stay: 'b' }, g, r]).hidden.has(r.id); }"
      // ... but a review question the same send showed in its own thread is theirs to answer first: the reply waits behind it
      + " { const qa = q('a', { hold: undefined }), rq = q('a', { queue: true }), qb = q('b', { hold: undefined }), an = u('a', 'answer', qa.id, { stay: true }), r = m('a', { replyTo: an.id, ts: '2026-01-01T04:00:00.000Z' }); const s3 = S.queueState([T, qa, rq, qb, an, r]);"
      + "   out.stayOwn = [s3.open.map(e => e.id).join() === rq.id, s3.hidden.has(r.id)]; }"
      + " process.stdout.write(JSON.stringify(out));";
    const r = JSON.parse(execFileSync(process.execPath, ['-e', code], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(r.stayOwn.join() === 'true,true', '"Stay here", a review shown in the same thread by the send: the reply waits behind it: ' + JSON.stringify(r));
    assert(r.stayOther === true, 'an answer sent to the other thread than the one they stay in: its reply waits as usual');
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
      // Back from a hit whose window left out what was being read (near the end, then far from both ends): the
      // same paragraph again; Forward and Back again too, each to where it was left (#325)
      const top = () => page.eval(`(() => { const t = document.querySelector('#threadScroll').getBoundingClientRect().top, m = [...document.querySelectorAll('#thread > .msg')].find(m => m.getBoundingClientRect().bottom > t + 1); return { id: m.id, off: Math.round(m.getBoundingClientRect().top - t) }; })()`);
      const to = id => page.eval(`(() => { const s = document.querySelector('#threadScroll'); s.scrollTop += document.getElementById('m-${id}').getBoundingClientRect().top - s.getBoundingClientRect().top + 25; })()`);
      const nav = async (how, want, what) => { await page.eval(`history.${how}()`); await sleep(1500); const p = await top(); assert(p.id === want.id && Math.abs(p.off - want.off) <= 3, what + ': ' + JSON.stringify({ want, p })); };
      for (const [from, start] of [[J[371].id, 'learn'], [J[251].id, `learn/m/${J[251].id}`]]) {
        await page.nav('about:blank', 100); await page.nav(`${BASE}/?long#/longread/${start}`, 1500);
        await page.waitFor(`!!document.getElementById('m-${from}')`, { timeout: 8000 }); await sleep(1200);
        await to(from); await sleep(300);
        const p0 = await top();
        assert(p0.id === 'm-' + from, 'placed: ' + JSON.stringify(p0));
        await page.eval(`import('/js/app.js').then(m => m.go('learn', 'm', '${target}'))`);
        await page.waitFor(`!!document.getElementById('m-${target}') && !document.getElementById('m-${from}')`, { timeout: 5000 });
        await sleep(1300); await to(J[103].id); await sleep(300);
        const p1 = await top();
        await nav('back', p0, 'Back'); await nav('forward', p1, 'Forward'); await nav('back', p0, 'Back again');
        await page.eval(`import('/js/app.js').then(m => m.go('wiki'))`); await page.waitFor(`document.body.dataset.view === 'wiki'`, { timeout: 3000 });
        await page.eval('location.reload()'); await sleep(1800);   // (the page reloads for new code while they are in the wiki)
        await nav('back', p0, 'Back after a reload elsewhere');
      }
      // the same hit picked twice goes to it twice
      await page.eval(`import('/js/app.js').then(m => m.go('learn', 'm', '${target}'))`); await sleep(1300);
      await to(J[120].id); await sleep(300);
      await page.eval(`import('/js/app.js').then(m => m.go('learn', 'm', '${target}'))`); await sleep(1300);
      assert(await page.eval(`(() => { const r = document.getElementById('m-${target}').getBoundingClientRect(), v = document.querySelector('#threadScroll').getBoundingClientRect(); return r.top >= v.top && r.bottom <= v.bottom; })()`), 'asked for again, the message is not shown');
      await page.nav('about:blank', 100); await page.nav(`${BASE}/?long#/longread/learn/m/${target}`, 1500);
      await page.waitFor(`!!document.getElementById('m-${target}')`, { timeout: 5000 }); await sleep(900);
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
  await test('the reader\'s place, harder: a message arrives with "Stay here" focused; Back over the bare address and over another course; left in the middle of a glide; two quick Backs; what was read since is not new; tabs: an answer for the other thread names the one they stay in', async () => {
    const slug = 'hardplace', T = path.join(HOME, 'topics', slug);
    fs.cpSync(path.join(HOME, 'topics/cells'), T, { recursive: true });
    fs.rmSync(path.join(T, 'journal'), { recursive: true, force: true }); fs.mkdirSync(path.join(T, 'journal'));
    const J = [{ id: '2026-02-05.1', ts: '2026-02-05T08:00:00.000Z', role: 'tutor', kind: 'tracks', open: true, titles: { a: 'Lesson', b: 'Second' } }];
    for (let i = 1; i < 200; i++) J.push({ id: `2026-02-05.${i + 1}`, ts: `2026-02-05T${String(8 + Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00.000Z`, track: 'a',
      ...(i % 2 ? { role: 'tutor', kind: 'message', text: `Reply ${i}.\n\n` + `A paragraph of reply ${i}, long enough to take a few lines on the page. `.repeat(4) } : { role: 'user', kind: 'ask', text: `Question ${i}?` }) });
    J.push({ id: '2026-02-05.201', ts: '2026-02-05T12:00:00.000Z', role: 'tutor', kind: 'message', track: 'b', question: true, text: ':::question\nSecond QUESTION?\n:::' });
    fs.writeFileSync(path.join(T, 'journal', '2026-02-05.jsonl'), J.map(e => JSON.stringify(e)).join('\n') + '\n');
    // (ids are per course: this one has a day the demo course has too)
    const shared = journal().find(e => e.role === 'tutor' && e.kind === 'message' && /^2026-01-05\./.test(e.id)).id;
    fs.writeFileSync(path.join(T, 'journal', '2026-01-05.jsonl'), JSON.stringify({ id: shared, ts: '2026-01-05T08:00:00.000Z', role: 'tutor', kind: 'message', text: 'An early message. '.repeat(60) }) + '\n');
    const post = text => { execFileSync(process.execPath, [BIN, 'post', '--topic', slug, '--track', 'a', '--now', '--force'], { env: ENV, stdio: 'pipe', input: text, encoding: 'utf8' }); return lastTutor(slug).id; };
    const top = () => page.eval(`(() => { const t = document.querySelector('#threadScroll').getBoundingClientRect().top, m = [...document.querySelectorAll('#thread > .msg')].find(m => m.getBoundingClientRect().bottom > t + 1); return m && { id: m.id, off: Math.round(m.getBoundingClientRect().top - t) }; })()`);
    const to = async id => { await page.eval(`(() => { const s = document.querySelector('#threadScroll'); s.scrollTop += document.getElementById('m-${id}').getBoundingClientRect().top - s.getBoundingClientRect().top + 20; })()`); await sleep(300); return top(); };
    const go = (...a) => page.eval(`import('/js/app.js').then(m => { m.go(...${JSON.stringify(a)}); })`);
    const same = (a, b) => a?.id === b?.id && Math.abs(a.off - b.off) <= 3;
    const load = async hash => { await page.nav('about:blank', 100); await page.nav(`${BASE}/?hard${hash}`, 1500); await page.waitFor(`document.querySelectorAll('#thread > .msg').length > 20`, { timeout: 8000 }); await sleep(600); };
    const shown = id => page.eval(`(() => { const n = document.getElementById('m-${id}'), v = document.querySelector('#threadScroll').getBoundingClientRect(), r = n?.getBoundingClientRect(); return !!n && r.top >= v.top - 2 && r.bottom <= v.bottom + 2; })()`);
    const pill = () => page.eval(`!!document.querySelector('.newpill')`);
    try {
      await until(async () => (await api('/api/topics')).some(t => t.slug === slug), 'the server lists the topic', 60000);
      if (!(await page.eval('location.href')).startsWith(BASE)) await page.nav(`${BASE}/#/demo/learn`, 600);
      await page.eval(`localStorage.removeItem('learn:threadsView'); localStorage.removeItem('learn:oneBox')`);
      // ---- a message arrives while the checkbox has the focus: the whole page takes it in
      await load(`#/${slug}/learn`); const p0 = await to(J[171].id);
      await page.eval(`document.querySelector('#trackStay').focus()`);
      for (const n of [1, 2]) {
        const id = post(`A message that comes while the checkbox is focused, ${n}.`);
        await page.waitFor(`!!document.getElementById('m-${id}') && !!document.querySelector('.newpill')`, { timeout: 5000 }).catch(() => { throw new Error('the update stopped half-way: ' + page.errors.join(' ')); });
        await sleep(300);
        assert(!page.errors.length && await page.eval(`document.activeElement?.id`) === 'trackStay' && same(await top(), p0), 'errors, or the focus or the place went: ' + page.errors.join(' ') + JSON.stringify([p0, await top()]));
      }
      // ---- the bare address: it names the course once that is known, and Back is to it, at the place
      await page.eval(`localStorage['learn:topic'] = '"${slug}"'`);
      await load('');
      assert(await page.eval('location.hash') === `#/${slug}/learn` && await page.eval('location.search') === '?hard', 'the address names the course: ' + await page.eval('location.href'));
      const p1 = await to(J[161].id);
      const other = async () => { await page.eval(`(() => { const s = document.querySelector('#topicSel'); s.value = 'demo'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await page.waitFor(`import('/js/app.js').then(m => m.app.topic.slug === 'demo' && !!document.querySelector('#thread > .msg'))`, { timeout: 5000 }); await sleep(500); };
      const topicNow = () => page.eval(`import('/js/app.js').then(m => m.app.topic.slug)`);
      await other(); await page.eval('history.back()'); await sleep(1500);
      assert(await topicNow() === slug && same(await top(), p1), 'Back to the first course: ' + JSON.stringify([await topicNow(), p1, await top()]));
      // an address with a course that is gone leads to the last one used, so to another one after a change: not at the first one's place
      await page.eval(`location.hash = '#/no-such-course/learn'`); await sleep(900);
      await page.eval(`import('/js/learn.js').then(m => m.reveal('${shared}'))`); await sleep(1500);
      assert((await to(shared)).id === 'm-' + shared, 'placed at the message both have');
      await other();
      const seen = await page.eval(`(() => { const s = document.querySelector('#threadScroll'); return s.scrollHeight - s.scrollTop - s.clientHeight < 90; })()`);
      await page.eval('history.back()'); await sleep(1500);
      assert(seen && await topicNow() === 'demo' && await page.eval(`(() => { const s = document.querySelector('#threadScroll'); return s.scrollHeight - s.scrollTop - s.clientHeight < 90; })()`), 'another course took the first one\'s place: ' + JSON.stringify(await top()));

      // ---- left while the view still glides to a message: Forward is at the message
      await load(`#/${slug}/learn`); const p2 = await to(J[171].id);
      await go('learn', 'm', J[151].id); await sleep(120);
      assert(!await shown(J[151].id), 'the glide was over before it could be left');
      await page.eval('history.back()'); await sleep(1500);
      assert(same(await top(), p2), 'Back from a glide: ' + JSON.stringify([p2, await top()]));
      await page.eval('history.forward()'); await sleep(1500);
      assert(await shown(J[151].id), 'Forward stopped where the glide was left: ' + JSON.stringify(await top()));
      // ---- two Backs, the second before the first has settled
      await go('learn', 'm', J[31].id); await sleep(1500);
      await page.eval(`new Promise(r => { addEventListener('hashchange', () => setTimeout(() => { history.back(); r(); }, 40), { once: true }); history.back(); })`); await sleep(1500);
      assert(same(await top(), p2), 'two quick Backs: ' + JSON.stringify([p2, await top()]));
      // (to the end of the conversation, which has no second look of its own to put it right)
      await load(`#/${slug}/learn`); await page.eval(`(() => { const s = document.querySelector('#threadScroll'); s.scrollTop = s.scrollHeight; })()`); await sleep(400);
      await go('learn', 'm', J[185].id); await sleep(1400); await go('learn', 'm', J[175].id); await sleep(1400);
      await page.eval(`new Promise(r => { addEventListener('hashchange', () => setTimeout(() => { history.back(); r(); }, 20), { once: true }); history.back(); })`); await sleep(1500);
      assert(await page.eval(`(() => { const s = document.querySelector('#threadScroll'); return s.scrollHeight - s.scrollTop - s.clientHeight < 80; })()`), 'two quick Backs to the end: ' + JSON.stringify(await top()));
      await to(J[171].id); const p3 = await top();
      // ---- a message that came after they left, read before they come back, is not offered as new; one not read is
      await go('learn', 'm', J[31].id); await sleep(1500);
      const r1 = post('Read before going back.');
      await page.waitFor(`!!document.querySelector('.newpill')`, { timeout: 5000 });
      await page.click('.newpill'); await sleep(1500);
      assert(await shown(r1), 'the message is on screen');
      await page.eval('history.back()'); await sleep(1300);
      assert(same(await top(), p3) && !await pill(), 'a message already read is offered as new');
      await go('learn', 'm', J[31].id); await sleep(1500);
      post('Not read before going back.'); await page.waitFor(`!!document.querySelector('.newpill')`, { timeout: 5000 });
      await page.eval('history.back()'); await sleep(1300);
      assert(same(await top(), p3) && await pill(), 'a message not read yet is offered');

      // ---- tabs, "Stay here" on in a: a draft begun for b's question is sent there, and says they stay in a
      await page.eval(`localStorage['learn:threadsView'] = '"tabs"'; localStorage['learn:track:${slug}'] = '"a"'; localStorage['learn:trackStay:${slug}'] = 'true'`);
      await load(`#/${slug}/learn`);
      await page.click('#answerBox'); await page.type('meant for b FAKE-NOREPLY'); await sleep(200);
      await page.eval(`Promise.all([import('/js/learn-threads.js'), import('/js/util.js')]).then(([m, u]) => u.store.set('draftto:' + m.draftKey('answer', 'a'), { id: '2026-02-05.201', track: 'b' }))`);
      await page.click('.send-btn');
      const e = await until(() => fs.readdirSync(path.join(T, 'journal')).flatMap(f => fs.readFileSync(path.join(T, 'journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))).find(x => x.role === 'user' && /^meant for b/.test(x.text)), 'the answer is saved');
      assert(e.kind === 'answer' && e.track === 'b' && e.stay === 'a', 'the thread they stay in: ' + JSON.stringify(e));
    } finally {
      await page.eval(`localStorage['learn:oneBox'] = 'false'; localStorage['learn:threadsView'] = '"tabs"'; for (const k of Object.keys(localStorage)) if (k.startsWith('learn:') && k.includes('${slug}')) localStorage.removeItem(k); localStorage.removeItem('learn:topic')`).catch(() => {});
      fs.rmSync(T, { recursive: true, force: true });
      await until(async () => !(await api('/api/topics')).some(t => t.slug === slug), 'the topic is gone', 60000);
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
  // the Learn page's own buttons and links that no other test presses (web/js/learn.js and learn-*.js)
  const pageTopic = async (slug, entries) => {
    const T = path.join(HOME, 'topics', slug);
    fs.cpSync(path.join(HOME, 'topics/demo'), T, { recursive: true });
    fs.rmSync(path.join(T, 'journal'), { recursive: true, force: true }); fs.mkdirSync(path.join(T, 'journal'));
    await until(async () => (await api('/api/topics')).some(t => t.slug === slug), 'the server lists the topic', 60000);
    const put = es => api('/api/append', { topic: slug, entries: es });
    return { put, ids: (await put(entries)).map(e => e.id),
      J: () => fs.readdirSync(path.join(T, 'journal')).sort().flatMap(f => fs.readFileSync(path.join(T, 'journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))),
      load: (at = 'learn') => page.nav(`${BASE}/?load=${Date.now()}#/${slug}/${at}`, 1200),
      async drop() { await page.eval(`localStorage['learn:oneBox'] = 'false'; localStorage['learn:threadsView'] = '"tabs"'; localStorage.removeItem('learn:topic'); localStorage.removeItem('learn:qcollapsed'); localStorage['learn:dockTab'] = '"glossary"'; localStorage['learn:composerMode'] = '"answer"'; for (const k of Object.keys(localStorage)) if (/^learn:\w+:/.test(k) && k.includes('${slug}')) localStorage.removeItem(k)`).catch(() => {});
        await page.nav(`${BASE}/?back=${Date.now()}#/demo/learn`, 900); fs.rmSync(T, { recursive: true, force: true }); } };
  };
  await test('a message\'s own buttons: pin it, open it, ask about it (and take that back), its skill, a foundation, what a question was about, a level change, the versions between the first and the last; the conversation\'s: a page later, the latest, all sessions', async () => {
    const at = min => new Date(Date.now() - 6 * 3600e3 + min * 60e3).toISOString();
    const t = await pageTopic('pagebuttons', [
      { role: 'tutor', kind: 'message', text: 'Wording ONE of the first message.', skills: ['3.2', 'linalg'], ts: at(0) },
      ...Array.from({ length: 150 }, (_, i) => ({ role: 'tutor', kind: 'message', text: `Line ${i + 1} of the lesson.`, ts: at(i + 1) })),
      { role: 'tutor', kind: 'level', skill: '3.2', from: 1, to: 2, reason: 'for the test', ts: at(160) }]);
    const first = t.ids[0], M = id => `[id="m-${id}"]`, press = sel => page.eval(`document.querySelector(${JSON.stringify(sel)}).click()`);
    const body = () => page.eval(`document.querySelector('${M(first)} .msg-body').innerText`);
    try {
      for (const n of ['TWO', 'THREE']) await t.put([{ role: 'tutor', kind: 'correction', target: first, newText: `Wording ${n} of the first message.`, note: 'for the test' }]);
      const [ask] = await t.put([{ role: 'user', kind: 'ask', text: '> Wording THREE of the first message.\n\nWhy three?', quote: first }]);
      await t.load();
      // the end of the conversation: the level change, what the question was about
      await press('#thread .sysline .linkish');
      await page.waitFor(`document.body.classList.contains('dock-open') && /3\\.2/.test(document.querySelector('#dock').innerText)`, { timeout: 4000 });
      await press(`${M(ask.id)} .quote-ref`);
      await page.waitFor(`document.querySelector('#dock .msg[data-id="${first}"]')`, { timeout: 4000 });
      // a page further down, and the end, from a window around an old message
      await t.load('learn/m/' + first);
      const last = () => page.eval(`[...document.querySelectorAll('#thread > .msg')].at(-1).dataset.id`);
      const was = await last(), n = await page.eval(`document.querySelectorAll('#thread > .msg').length`);
      assert(was !== ask.id, 'an old message did not open in a window of its own');
      await press('#thread > .later button');
      assert(await page.eval(`document.querySelectorAll('#thread > .msg').length`) === n + 60 && await last() !== was, 'not a page further');
      // its buttons
      assert(/THREE/.test(await body()), 'the last wording: ' + await body());
      await press(`${M(first)} .prev-version`); assert(/TWO/.test(await body()), 'the version before: ' + await body());
      const by = text => page.eval(`[...document.querySelectorAll('${M(first)} .corrected-line button')].find(b => b.textContent === '${text}').click()`);
      await by('Older'); assert(/ONE/.test(await body()), 'an older one: ' + await body());
      await by('Newer'); assert(/TWO/.test(await body()), 'a newer one: ' + await body());
      await press(`${M(first)} .cur-version`);
      await press(`${M(first)} .head-actions .icon-btn`);
      await page.waitFor(`(() => { const b = [...document.querySelectorAll('#dock .dock-head .seg button')].find(b => /· 1$/.test(b.textContent)); b?.click(); return !!b; })()`, { timeout: 4000 });
      await page.waitFor(`document.querySelector('#dock .pin-card .msg[data-id="${first}"]')`, { timeout: 4000 });
      await press(`${M(first)} .head-actions .icon-btn`);
      await page.waitFor(`!document.querySelector('#dock .pin-card')`, { timeout: 4000 });
      await press(`${M(first)} .chip-skill:not(.chip-found)`);
      await page.waitFor(`!document.querySelector('#dock .msg[data-id="${first}"]') && /3\\.2/.test(document.querySelector('#dock').innerText)`, { timeout: 4000 });
      await press(`${M(first)} .msg-id`);
      await page.waitFor(`document.querySelector('#dock .msg[data-id="${first}"]')`, { timeout: 4000 });
      await press(`${M(first)} .head-actions .writes`);
      await page.waitFor(`/Wording THREE/.test(document.querySelector('#composer .quote-chip')?.innerText || '') && document.activeElement?.id === 'askBox'`, { timeout: 4000 });
      await press('#composer .quote-chip .icon-btn[title="Remove quote"]');
      assert(await page.eval(`!document.querySelector('#composer .quote-chip')`), 'the quote stays');
      await press('#thread > .later button:last-child');
      assert(await last() === ask.id && await page.eval(`(() => { const s = document.querySelector('#threadScroll'); return !document.querySelector('#thread > .later') && s.scrollHeight - s.scrollTop - s.clientHeight < 4; })()`), 'not at the latest');
      await press('#thread > .earlier a');
      await page.waitFor(`location.hash === '#/pagebuttons/notebook/sessions'`, { timeout: 4000 });
      await t.load('learn/m/' + first);
      await press(`${M(first)} .chip-found`);
      await page.waitFor(`location.hash === '#/pagebuttons/tree/linalg'`, { timeout: 4000 });
    } finally { await t.drop(); }
  });
  await test('the box\'s own buttons: "Go to question" brings its message back, a button under the box and the recap after a gap send their message with nothing typed lost; a side question begun in the Ask box comes into the one box as "?" lines', async () => {
    const at = min => new Date(Date.now() - 48 * 3600e3 + min * 60e3).toISOString();
    const t = await pageTopic('boxbuttons', [{ role: 'tutor', kind: 'message', question: true, text: 'Before you go on.\n\n:::question\nWhat does the box ask?\n:::', ts: at(0) },
      ...Array.from({ length: 40 }, (_, i) => ({ role: 'tutor', kind: 'message', text: `Line ${i + 1}, after the question.`, ts: at(i + 1) }))]);
    const q = t.ids[0], box = () => page.eval(`document.querySelector('#composer textarea').value`);
    const sent = async (re, press) => { const n = t.J().length; await page.eval(press); return until(() => t.J().slice(n).find(e => e.role === 'user' && e.kind === 'action' && re.test(e.text)), 'sent: ' + re); };
    try {
      await t.load();
      await page.click('#answerBox'); await page.type('half an answer');
      // the question's copy hidden: the button in its place leads to it
      await page.click('#composer .hideq');
      await page.eval(`document.querySelector('#composer .goq').click()`);
      await page.waitFor(`(() => { const r = document.querySelector('[id="m-${q}"] .callout-question').getBoundingClientRect(), s = document.querySelector('#threadScroll').getBoundingClientRect(); return r.top >= s.top - 1 && r.bottom <= s.bottom + 1; })()`, { timeout: 4000 });
      const wb = await sent(/^welcome back \(2 days away\): recap/, `document.querySelector('.welcome-back .asks-tutor').click()`);
      assert(wb.replyTo === q, 'the recap: ' + JSON.stringify(wb));
      await page.waitFor(`!document.querySelector('.welcome-back')`, { timeout: 4000 });
      const ex = await sent(/^example$/, `document.querySelector('#composer .quick-ask button:nth-of-type(2)').click()`);
      assert(ex.replyTo === q && await box() === 'half an answer', 'the example: ' + JSON.stringify([ex, await box()]));
      // two boxes to one: what was begun as a side question
      await page.eval(`localStorage['learn:draft:ask:boxbuttons'] = JSON.stringify('why this?\\n> shorter\\nand that?')`);
      await page.eval(`localStorage['learn:oneBox'] = 'true'`);
      await t.load();
      assert(await box() === 'half an answer\n? why this?\n> shorter\n? and that?', 'the one box: ' + JSON.stringify(await box()));
    } finally { await t.drop(); }
  });
}
