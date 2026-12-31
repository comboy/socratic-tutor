// Acceptance tests: Talking to the tutor
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { BASE, BASE_CONFIG, BIN, CODE, ENV, HOME, PORT, SPARE, api, assert, fakeLog, journal, learn, page, sessions, setConfig, sleep, test, until } from '../lib/harness.mjs';

export default async function () {
  // the buttons between the box and Send send a message as they are pressed, and say so before (#302)
  await test('the quick buttons under the box are marked as asking the tutor, at every width; the tools beside them are not', async () => {
    await page.nav(BASE + '/#/demo/learn', 900);
    const look = () => page.eval(`(() => { const g = document.querySelector('.box-f .quick-ask'), cap = g.querySelector('.quick-cap'), r = cap.querySelector('.tutor-mark').getBoundingClientRect(), f = document.querySelector('.box-f').getBoundingClientRect(), s = document.querySelector('.send-btn').getBoundingClientRect();
      return { spark: r.width > 8 && r.left >= f.left, words: cap.querySelector('.cap-l').getBoundingClientRect().width > 0, n: g.querySelectorAll('.btn').length, titles: [...g.querySelectorAll('.btn')].every(b => /Sends a message to the tutor/.test(b.title)),
        outside: [...document.querySelectorAll('.quick > .btn')].every(b => !/Sends a message/.test(b.title)) && !!document.querySelector('.quick > .find-term'), oneRow: document.querySelector('.quick').offsetHeight < 45, sendIn: s.right <= f.right + 1 && s.left >= g.getBoundingClientRect().right - 1 }; })()`);
    try {
      for (const [w, words] of [[2100, true], [1900, false], [1500, true], [1400, false], [700, false]]) {
        await page.size(w, 900); await sleep(300);
        const l = await look();
        assert(l.spark && (l.words || !words) && l.n === 7 && l.titles && l.outside && l.oneRow && l.sendIn, `the quick buttons at ${w}: ` + JSON.stringify(l));
        await page.shot('quick-buttons-' + w);
      }
      await page.size(1400, 900); await page.dark(false); await sleep(200); await page.shot('quick-buttons-light');
    } finally { await page.dark(true); await page.size(1400, 900); await sleep(200); }
  });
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
    // the tabs cost no row: they sit in the input's header, the conversation starts at the top; the checkbox beside them says what it does and why there are two
    const lay = await page.eval(`(() => { const bar = document.querySelector('#tracksBar'), i = document.querySelector('#trackStay')?.closest('label');
      return { inHeader: !!bar.closest('.box-h'), top: Math.round(document.querySelector('#threadScroll').getBoundingClientRect().top - document.querySelector('.learn').getBoundingClientRect().top), tip: i?.title || '', exp: /experiment/i.test(document.querySelector('.learn').innerText) }; })()`);
    assert(lay.inHeader && lay.top === 0 && /^Stay in the thread you are in[^]*Why two threads/.test(lay.tip) && !lay.exp && !await page.eval(`!!document.querySelector('#trackInfo')`), 'tabs in the header, a checkbox and no info button, no EXPERIMENT badge: ' + JSON.stringify(lay));
    // a laptop screen: everything still fits in the header's one line, and the question's own link scrolls the conversation to it
    await page.size(1280, 800); await sleep(300);
    const lap = await page.eval(`(() => { const hd = document.querySelector('.box-h'), r = hd.getBoundingClientRect(); const tabs = [...document.querySelectorAll('.track-tab')].map(t => t.getBoundingClientRect());
      return { h: Math.round(r.height), fits: hd.scrollWidth <= hd.clientWidth + 1, tabsIn: tabs.every(t => t.width > 20 && t.right <= r.right), thread: Math.round(document.querySelector('#threadScroll').clientHeight), jump: !!document.querySelector('.box-q #qJump'), goq: !!document.querySelector('.box-h .goq') }; })()`);
    assert(lap.h <= 36 && lap.fits && lap.tabsIn && lap.jump && !lap.goq, 'laptop height: ' + JSON.stringify(lap));
    await page.shot('two-threads-laptop');
    // narrower, down to a window as narrow as a phone: the checkbox keeps its words, inside the header
    // (below 1000px the open side panel lies over it)
    await page.eval(`import('/js/panels.js').then(m => m.setDock(false))`);
    for (const w of [900, 700, 390]) {
      await page.size(w, 800); await sleep(400);
      const n = await page.eval(`(() => { const hd = document.querySelector('.box-h'), r = hd.getBoundingClientRect(), l = document.querySelector('.track-stay'), s = l.getBoundingClientRect(), hit = document.elementFromPoint(s.left + s.width / 2, s.top + s.height / 2);
        return { in: s.left >= r.left && s.right <= r.right + 1 && s.bottom <= r.bottom + 1, word: l.innerText.trim(), hit: l.contains(hit), h: Math.round(r.height), over: hd.scrollWidth - hd.clientWidth }; })()`);
      assert(n.in && n.word === 'Stay here' && n.hit && n.over <= 1 && n.h <= (w > 600 ? 36 : 84), `the header at ${w}px: ` + JSON.stringify(n));
      await page.shot('two-threads-' + w);
    }
    await page.size(1160, 800); await sleep(300);
    await page.eval(`import('/js/panels.js').then(m => m.setDock(true))`);
    // a laptop with both panels open: the header itself 230 to 650 px wide, one line down to 400, nothing cut or over its neighbour, whatever the threads' states say
    const seen = [];
    await page.eval(`document.body.classList.contains('left-closed') && document.querySelector('#leftToggle').click()`);
    for (let w = 1020; w <= 1440; w += 20) {
      await page.size(w, 800); await sleep(150);
      const n = await page.eval(`(() => { for (const x of document.querySelectorAll('.track-st-t')) x.textContent = 'reply after your send'; for (const d of document.querySelectorAll('.track-st .dots')) d.remove();
        const hd = document.querySelector('.box-h'), r = hd.getBoundingClientRect(), kids = [...hd.querySelectorAll('.mode-seg, .track-tab, .track-stay, .hideq, .hide-composer')].map(x => [x.className.split(' ')[0], x.getBoundingClientRect()]).filter(x => x[1].width);
        const bad = kids.filter(([, k], i) => k.right > r.right + 1 || (i && k.top < kids[i - 1][1].bottom && k.left < kids[i - 1][1].right - 1)).map(x => x[0]); return { w: Math.round(r.width), h: Math.round(r.height), n: kids.length, bad, over: hd.scrollWidth - hd.clientWidth }; })()`);
      seen.push(n.w);
      assert(!n.bad.length && n.over <= 1 && n.h <= (n.w < 400 ? 92 : 36) && n.n === 6, `the header ${n.w}px wide: ` + JSON.stringify(n));
      if (w === 1160 || w === 1300) await page.shot('two-threads-long-status-' + w);
    }
    assert(seen.some(x => x <= 460) && seen.some(x => x > 480 && x < 540) && seen.some(x => x > 560 && x < 660), 'the widths this meant to try: ' + seen);
    await page.size(1280, 800); await sleep(400);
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
    // (one click, and the text box keeps the caret; the checkbox is the same element across the bar's redraws)
    await page.click('#answerBox'); await page.type('closing A');
    await page.click('.track-stay span');
    assert(await page.eval(`document.querySelector('#trackStay').checked && document.activeElement?.id === 'answerBox'`), 'not on, or the caret left the box');
    assert(await page.eval(`(() => { const c = document.querySelector('#trackStay'); return c.type === 'checkbox' && c.labels[0].innerText.trim() === 'Stay here' && c.tabIndex === 0; })()`), 'a labelled checkbox');
    assert(await page.eval(`(() => { const s = document.querySelector('.track-stay').getBoundingClientRect().left; return [...document.querySelectorAll('.track-tab, .track-st-t')].every(x => x.getBoundingClientRect().right <= s); })()`), 'a tab\'s words run under the checkbox');
    await page.shot('two-threads-stay');
    await page.type(' FAKE-NOREPLY');
    await page.key('Enter', { meta: true });
    await sleep(700);
    assert(await page.eval(`document.querySelector('.track-tab.on .track-letter')?.textContent`) === 'A', 'staying, but taken to the other thread');
    const stayed = await until(() => journal().find(e => e.role === 'user' && /^closing A/.test(e.text)), 'the message sent staying');
    assert(stayed.stay === true && stayed.text === 'closing A FAKE-NOREPLY', 'the entry says so, its text as written: ' + JSON.stringify(stayed));
    const toldStay = await until(() => fakeLog().filter(l => l.event === 'waited' && l.out.includes(`id=${stayed.id} `)).at(-1)?.out, 'wait printed it', 15000);
    assert(/── STAYING IN THREAD A ── "Stay here" is on: [^\n]*don't remark on thread b's open question[^\n]*something for them to do next/.test(toldStay), 'wait tells the tutor: ' + toldStay);
    // by keyboard: focused, a redraw later still focused, Space turns it off; the app's keys work from it
    await page.eval(`document.querySelector('#trackStay').focus(); window.__c = document.querySelector('#trackStay'); import('/js/learn-bar.js').then(m => m.drawTrackBar())`); await sleep(200);
    assert(await page.eval(`document.activeElement === window.__c && window.__c.isConnected`), 'a redraw of the bar took the focus');
    await page.key(' ');
    assert(!await page.eval(`document.querySelector('#trackStay').checked`), 'Space did not turn it off');
    await page.key('/');
    await page.waitFor(`!!document.querySelector('.search-overlay')`, { timeout: 2000 }).catch(() => { throw new Error('"/" with the checkbox focused does not open the search'); });
    await page.key('Escape');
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
    // (asked from Settings: the bar holds what is used lesson by lesson)
    await page.nav(`${BASE}/#/demo/system/settings`, 900);
    await page.shot('settings-one-thread');
    await page.eval(`localStorage['learn:trackStay:demo'] = 'true'`);
    await page.click('#oneThreadBtn'); await page.click('#askGo');
    const fold = await until(() => journal().find(e => /^two threads: off/.test(e.text || '')), 'the request to fold b');
    await page.eval(`localStorage.removeItem('learn:trackStay:demo')`);
    assert(!('stay' in fold), 'folding the second thread is no staying in one: ' + JSON.stringify(fold));
    await page.waitFor(`document.body.dataset.view === 'learn'`, { timeout: 5000 });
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
      assert(line.startsWith(`── THREAD B: ITS QUESTION IS NOT BEING ANSWERED ── ${qb.id}`) && /The question of thread b nobody gets to/.test(line) && /8 answers \(8 in thread a\) went past it, and 1 review question is held behind it/.test(line)
        && line.includes(`bin/learn question withdraw ${qb.id}`) && !line.includes(qa.id), 'the line: ' + out);
      assert(out.indexOf('the eighth') < out.indexOf('NOT BEING ANSWERED'), 'after the message');
      const ninth = append([{ role: 'tutor', kind: 'message', track: 'a', question: true, text: 'next in a', ts: at(63) }, { role: 'user', kind: 'answer', track: 'a', text: 'the ninth', ts: at(64) }])[1];
      assert(!/NOT BEING ANSWERED/.test(waitFor(ninth)), 'said again at 9: once per step');
      // their own questions in b, under b's question, go past it too; a question of theirs in a does not (#286)
      append([{ role: 'user', kind: 'ask', track: 'a', text: 'a question of mine in a', ts: at(65) }]);
      for (let i = 0; i < 6; i++) append([{ role: 'user', kind: 'ask', track: 'b', text: 'a question of mine in b', ts: at(66 + i) }, { role: 'tutor', kind: 'message', track: 'b', text: 'its reply in b', ts: at(66 + i) }]);
      const ask = append([{ role: 'user', kind: 'ask', track: 'b', text: 'the seventh question in b', ts: at(75) }])[0];
      const out2 = waitFor(ask), line2 = out2.split('\n').find(l => /NOT BEING ANSWERED/.test(l)) || '';
      assert(line2.startsWith(`── THREAD B: ITS QUESTION IS NOT BEING ANSWERED ── ${qb.id}`) && /9 answers \(9 in thread a\) and 7 questions of theirs in thread b, under it went past it/.test(line2), 'their questions in b count, not the one in a: ' + out2);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
  await test('"Stay here" (#327): the server keeps it on answers, asks and buttons of a thread, only when on; wait says what it means at the first of a run, a word after, and when it goes off; the other thread\'s question isn\'t held up as unanswered; resume and post look at the thread they stay in', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-stay-'));
    fs.cpSync(path.join(HOME, 'topics', 'cells'), path.join(home, 'topics', 'cells'), { recursive: true });
    fs.rmSync(path.join(home, 'topics', 'cells', 'journal'), { recursive: true, force: true });
    const cenv = { ...ENV, LEARN_HOME: home, LEARN_PORT: SPARE[345] };
    delete cenv.LEARN_SESSION;
    const store = `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))});`;
    const append = es => JSON.parse(execFileSync(process.execPath, ['-e', `${store} console.log(JSON.stringify(S.appendJournal('cells', JSON.parse(process.argv[1]))))`, JSON.stringify(es)], { env: cenv, encoding: 'utf8' }));
    const t0 = Date.now() - 3 * 3600e3, at = min => new Date(t0 + min * 60e3).toISOString();
    const run = (args, input = '') => { const r = spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 }); assert(r.status === 0, args.join(' ') + ': ' + r.stderr); return r.stdout; };
    let min = 5;
    const says = more => {
      const [e] = append([{ role: 'user', kind: 'answer', track: 'a', text: 'words of mine', ts: at(min += 5), ...more }]);
      execFileSync(process.execPath, ['-e', `${store} S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`, JSON.stringify(e)], { env: cenv });
      const out = run(['wait']); assert(out.includes(`id=${e.id}`), out);
      append([{ role: 'tutor', kind: 'message', track: e.track, question: true, text: 'next', replyTo: e.id, ts: at(min) }]);
      return out;
    };
    const full = t => new RegExp(`── STAYING IN THREAD ${t} ── "Stay here" is on: .*don't remark on thread ${t === 'A' ? 'b' : 'a'}'s open question.*something for them to do next`);
    try {
      append([{ role: 'tutor', kind: 'tracks', open: true, titles: { a: 'Lesson', b: 'Second' }, ts: at(0) },
        { role: 'tutor', kind: 'message', track: 'a', question: true, text: 'Thread a asks', ts: at(1) },
        { role: 'tutor', kind: 'message', track: 'b', question: true, text: ':::question\nThe question of thread b\n:::', ts: at(2) }]);
      assert(!/STAYING/.test(says()), 'no field (off, or an older page): nothing said');
      let o = says({ stay: true });
      assert(full('A').test(o) && o.indexOf('STAYING') < o.indexOf('words of mine'), 'on: ' + o);
      o = says({ stay: true, kind: 'ask' });
      assert(/── STAYING IN THREAD A ── \(as with their last message\)\n/.test(o) && !full('A').test(o), 'still on, in a word: ' + o);
      assert(full('B').test(says({ stay: true, track: 'b' })), 'staying in the other one: the why again');
      assert(/── NO LONGER STAYING IN ONE THREAD ──/.test(says()), 'off is said');
      assert(!/STAYING/.test(says()), 'once');
      says({ stay: true }); assert(!/STAYING/.test(says({ kind: 'action', text: 'two threads: off (fold the second thread back into the main one)' })), 'no notice above the request to fold b');
      says({ stay: true });
      // a question asked in the other thread meanwhile names the thread they stay in, and nobody takes it for the end of it
      o = says({ kind: 'ask', track: 'b', quote: 'x', stay: 'a' });
      assert(/── STAYING IN THREAD A ── \(as with their last message\)/.test(o) && /track=b/.test(o), 'a question to b, staying in a: ' + o);
      const inA = () => assert(/STAYING IN THREAD A, as of/.test(run(['resume', 'cells'])), 'resume');
      inA();
      // nor app talk, which carries no field
      append([{ role: 'user', kind: 'meta', meta: true, text: 'the font is small', ts: at(min += 1) }]); inA();
      assert(/── NO LONGER STAYING IN ONE THREAD ──/.test(says()), 'off is said after both');
      says({ stay: true }); assert(/── NO LONGER STAYING/.test(says({ kind: 'ask', track: 'b', quote: 'x' })), 'off, and a question to b: said');
      says({ stay: true });
      assert(!/STAYING/.test(says({ via: 'phone' })), 'the phone');
      for (let i = 0; i < 12; i++) assert(!/THREAD B: ITS QUESTION/.test(o = says({ stay: true })), 'b left standing on purpose: ' + o);
      assert(/STAYING IN THREAD A, as of their last message: "Stay here" is on/.test(run(['resume', 'cells'])), 'resume');
      // their thread left with nothing: post and resume say so, though b has its question open
      append([{ role: 'user', kind: 'answer', track: 'a', stay: true, text: 'the last one', ts: at(min += 1) }]);
      o = run(['post', '--topic', 'cells', '--track', 'a'], 'Right.');
      assert(/^thread a: nothing for the learner to answer .*"Stay here" is on: they mean to answer here/m.test(o) && !/^thread b:/m.test(o) && !/track close/.test(o), 'post: ' + o);
      append([{ role: 'user', kind: 'ask', track: 'b', quote: 'x', stay: 'a', text: 'a question to b', ts: new Date().toISOString() }]);
      o = run(['post', '--topic', 'cells', '--track', 'b'], 'Its answer, in b.');
      assert(/^thread a: nothing for the learner to answer .*"Stay here" is on/m.test(o) && !/^thread b:/m.test(o), 'post, after a question to b while staying in a: ' + o);
      assert(/NOTHING IS WAITING FOR THE LEARNER in thread a, where they stay/.test(run(['resume', 'cells'])), 'resume, nothing in a');
      append([{ role: 'user', kind: 'answer', track: 'a', text: 'not staying', ts: new Date().toISOString() }]);
      assert(!/STAYING IN|where they stay/.test(run(['resume', 'cells'])), 'resume, off');
      assert(/cells: ok/.test(run(['check', 'cells'])), 'check');
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
    // the server: the field only when on and in a thread, the text untouched; none from an older page
    const send = b => api('/api/send', { topic: 'demo', text: 'plain words FAKE-NOREPLY', ...b });
    for (const kind of ['answer', 'ask', 'action']) assert((await send({ kind, track: 'a', stay: true })).stay === true, kind + ' keeps it');
    assert((await send({ kind: 'answer', track: 'b', stay: 'a' })).stay === 'a', 'and on an answer that went to the other');
    assert((await send({ kind: 'ask', track: 'b', stay: 'a' })).stay === 'a', 'the thread they stay in, on a question to the other');
    for (const b of [{ track: 'a' }, { track: 'a', stay: false }, { stay: true }, { track: 'a', stay: 'yes' }]) { const e = await send({ kind: 'ask', ...b }); assert(!('stay' in e) && e.text === 'plain words FAKE-NOREPLY', JSON.stringify(e)); }
  });
  await test('wait: the first message after hours away names the due reviews, in a session that was running all along (docs/method.md, one cold review)', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-back-')), H = 3600e3;
    const cenv = { ...ENV, LEARN_HOME: home, LEARN_PORT: String(SPARE[333]), LEARN_SESSION: 'back-1' };
    fs.mkdirSync(path.join(home, 'topics/cells/journal'), { recursive: true });
    fs.mkdirSync(path.join(home, 'state'), { recursive: true });
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(BASE_CONFIG));
    fs.writeFileSync(path.join(home, 'topics/cells/topic.json'), JSON.stringify({ title: 'Cells', skills: [{ id: '1.1', name: 'One', level: 0 }, { id: '1.2', name: 'Two', level: 0 }] }));
    fs.writeFileSync(path.join(home, 'state/session.json'), JSON.stringify({ id: 'back-1', topic: 'cells', startedAt: new Date(Date.now() - 90 * H).toISOString() }));
    const notes = items => fs.writeFileSync(path.join(home, 'topics/cells/notes.json'), JSON.stringify({ next: 9, items }));
    const review = (id, due, more = {}) => ({ id, kind: 'review', skill: '1.1', text: `The review of ${id}`, created: '2026-01-01', status: 'open', due, ...more });
    const store = `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))});`;
    const append = es => JSON.parse(execFileSync(process.execPath, ['-e', `${store} console.log(JSON.stringify(S.appendJournal('cells', JSON.parse(process.argv[1]))))`, JSON.stringify(es)], { env: cenv, encoding: 'utf8' }));
    const ago = h => new Date(Date.now() - h * H).toISOString(), lesson = 'word '.repeat(40);
    // the learner sends it now, h hours after their last message -> what wait printed
    const send = (more = {}) => {
      const [e] = append([{ role: 'user', kind: 'answer', text: 'I am back', ts: new Date().toISOString(), ...more }]);
      execFileSync(process.execPath, ['-e', `${store} S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`, JSON.stringify(e)], { env: cenv });
      const w = spawnSync(process.execPath, [BIN, 'wait'], { env: cenv, encoding: 'utf8', timeout: 20000 });
      assert(w.status === 0 && w.stdout.includes(`id=${e.id}`), `wait: ${w.status} ${w.stdout}${w.stderr}`);
      return w.stdout;
    };
    const clear = () => { for (const f of fs.readdirSync(path.join(home, 'topics/cells/journal'))) fs.unlinkSync(path.join(home, 'topics/cells/journal', f)); };
    // a skill taught 60 h ago and asked 40 h ago (a later-day check, right), one taught and asked at once
    const past = (last = 5) => { clear(); const [, q, a] = append([
      { role: 'tutor', kind: 'message', skills: ['1.1'], text: lesson, ts: ago(60) },
      { role: 'tutor', kind: 'message', skills: ['1.1'], question: true, text: ':::question\nLater?\n:::', ts: ago(40) },
      { role: 'user', kind: 'answer', text: 'kept', ts: ago(39.9) }]);
      const [q2, a2] = append([{ role: 'tutor', kind: 'message', skills: ['1.2'], question: true, text: lesson + '\n\n:::question\nAt once?\n:::', ts: ago(last + 0.1) }, { role: 'user', kind: 'answer', text: 'followed', ts: ago(last) }]);
      append([{ role: 'tutor', kind: 'grade', target: a.id, questionId: q.id, skill: '1.1', verdict: 'correct', ts: ago(39.8) }, { role: 'tutor', kind: 'grade', target: a2.id, questionId: q2.id, skill: '1.2', verdict: 'correct', ts: ago(last - 0.05) }]); };
    try {
      notes([review('n1', '2026-01-05'), review('n2', '2026-01-03'), review('n3', '2026-01-04'), review('n4', '2026-01-06'), review('n5', '2026-01-02', { status: 'done' }), review('n6', '2999-01-01')]);
      past();
      const out = send(), line = out.slice(out.indexOf('── BACK AFTER'));
      assert(/^── BACK AFTER 5 H, 4 REVIEWS DUE ──/.test(line) && out.indexOf('I am back') < out.indexOf('BACK AFTER'), 'said, below the message: ' + out);
      assert(/  n2 \[1\.1\] due 2026-01-03: The review of n2\n  n3 .*\n  n1 .*\n  … and 1 more/.test(line) && !/n5|n6/.test(line), 'the oldest three, not the done or the later one: ' + line);
      assert(/Of their 2 graded answers in the last 7 days, 1 was a clear later-day check \(.*\), 1 fully right/.test(line), 'what the week showed: ' + line);
      assert(!/BACK AFTER/.test(send()), 'said again at the next message');
      past(2); assert(!/BACK AFTER/.test(send()), 'said after two hours');
      past(); assert(!/BACK AFTER/.test(send({ via: 'phone' })), 'said to a tutor answering the phone');
      // none of these uses the return up: the answer after it still gets the line
      for (const first of [{ via: 'phone' }, { kind: 'ask', text: '', toTutor: 'shorter please' }, { kind: 'action', text: 'fresh tutor: save your notes and hand off' }]) {
        past(); append([{ role: 'user', kind: 'answer', text: 'first', ts: ago(0.02), ...first }]);
        assert(/BACK AFTER 5 H/.test(send()), 'the return was used up by ' + JSON.stringify(first));
      }
      const queued = () => append([{ role: 'tutor', kind: 'tracks', open: true, titles: { a: 'A', b: 'B' }, ts: ago(4) }, { role: 'tutor', kind: 'message', track: 'b', question: true, queue: true, expect: 'x', text: ':::question\nA prepared review\n:::', ts: ago(4) }])[1];
      past(); queued(); assert(!/BACK AFTER/.test(send({ track: 'b' })), 'said with a prepared review waiting in their thread');
      past(); { const q = queued(); assert(!/BACK AFTER/.test(send({ track: 'b', replyTo: q.id })), 'said on the answer to a prepared review'); }
      past(); { const q = queued(), o2 = send({ track: 'a' }); assert(/BACK AFTER/.test(o2) && o2.includes(`A prepared review (${q.id}) waits in thread b`), 'one stuck in the other thread is named: ' + o2); }
      // a session that has no topic yet
      const sf = path.join(home, 'state/session.json'), sj = fs.readFileSync(sf, 'utf8');
      past(); fs.writeFileSync(sf, JSON.stringify({ ...JSON.parse(sj), topic: null })); assert(/BACK AFTER 5 H/.test(send()), 'silent in a session with no topic yet'); fs.writeFileSync(sf, sj);
      past(); notes([review('n6', '2999-01-01')]); assert(!/BACK AFTER/.test(send()), 'said with nothing due');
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
  await test('a reply that grades nothing says what it answers when other messages came between (#273): a "re: …" handle with the learner\'s own words, a link that leads to their message; none right under it', async () => {
    learn('track', 'cells', 'open', 'Main', 'Side');
    const lastIn = () => fs.readdirSync(path.join(HOME, 'topics/cells/journal')).sort().flatMap(f => fs.readFileSync(path.join(HOME, 'topics/cells/journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))).filter(e => e.role === 'tutor').at(-1);
    const tpost = (track, text) => { const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--track', track, '--now'], { env: ENV, input: text, encoding: 'utf8' }); assert(r.status === 0, r.stderr); return lastIn(); };
    try {
      await page.eval(`localStorage.removeItem('learn:threadsView')`);
      // (the fake tutor answers an ask at once, right under it: its echo is the reply with nothing between)
      const all = () => fs.readdirSync(path.join(HOME, 'topics/cells/journal')).sort().flatMap(f => fs.readFileSync(path.join(HOME, 'topics/cells/journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
      const echo = id => until(() => all().find(e => e.role === 'tutor' && e.kind === 'message' && e.replyTo === id), 'the fake tutor\'s reply to ' + id);
      const ask = await api('/api/send', { topic: 'cells', kind: 'ask', text: '> a line of the tutor quoted\n\nREPLYCHECK why does the pump need ATP?', track: 'a' });
      const echo1 = await echo(ask.id);
      const side = tpost('b', 'Meanwhile, in the side thread, a note.');
      const reply = tpost('a', 'Because it pushes against the gradient.');
      const more = tpost('a', 'And a second part of the same reply.');
      const ask2 = await api('/api/send', { topic: 'cells', kind: 'ask', text: 'REPLYCHECK and right away?', track: 'a' });
      const reply2 = await echo(ask2.id);
      await page.nav(`${BASE}/#/cells/learn`, 1200);
      const handle = id => page.eval(`document.querySelector('[id="m-${id}"] .msg-head .re-reply')?.innerText.trim() || null`);
      await page.waitFor(`document.querySelector('[id="m-${reply2.id}"]')`, { timeout: 5000 });
      assert(side.track === 'b' && reply.replyTo === ask.id, 'set up: ' + JSON.stringify([ask, side, reply]));
      const h1 = await handle(reply.id), h2 = await handle(more.id);
      assert(h1 === 're: “REPLYCHECK why does the pump need ATP?”' && h2 === h1, 'the other thread came between: the handle, their words without the quoted line: ' + JSON.stringify([h1, h2]));
      assert(!(await handle(echo1.id)) && !(await handle(reply2.id)) && !(await handle(side.id)), 'right under it, or nothing of theirs in its thread: no handle');
      assert(await page.eval(`document.querySelector('[id="m-${reply.id}"] .re-reply').getAttribute('href')`) === `#/cells/learn/m/${ask.id}`, 'a real link to their message');
      await page.eval(`document.querySelector('[id="m-${reply.id}"]').scrollIntoView({ block: 'center' })`); await sleep(300);
      await page.shot('reply-handle');
      await page.click(`[id="m-${reply.id}"] .re-reply`);
      await page.waitFor(`document.querySelector('[id="m-${ask.id}"]').classList.contains('flash')`, { timeout: 3000 });
    } finally {
      learn('track', 'cells', 'close');
      await page.eval(`localStorage['learn:threadsView'] = '"tabs"'`);
    }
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
}
