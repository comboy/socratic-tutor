// Acceptance tests: Answer forms
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { BASE, BIN, CODE, ENV, HOME, api, assert, fakeLog, journal, learn, page, require, sleep, test, tutorOnDemo, until } from '../lib/harness.mjs';

export default async function () {
  // A question that asks for its answer in another form than words or options (feedback #292): an equation
  // drawn as it is typed, a place clicked on a picture. The regions the tutor names never reach a browser.
  const formPost = (input, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', ...a], { env: ENV, input, encoding: 'utf8' });
  const formTap = async sel => { await page.eval(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`); await sleep(250); await page.click(sel); };
  // a click at a fraction of the picture's layer
  const clickAt = async (sel, x, y) => {
    await page.eval(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`); await sleep(300);
    const r = await page.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`);
    const p = [r[0] + r[2] * x, r[1] + r[3] * y];
    await page.mouse('mouseMoved', ...p); await page.mouse('mousePressed', ...p, { clickCount: 1 }); await page.mouse('mouseReleased', ...p, { clickCount: 1 }); await sleep(250);
  };
  // a cell, drawn as a PNG: 600×400, a nucleus at (.35, .45), a mitochondrion at (.72, .62)
  const cellPng = () => {
    const W = 600, H = 400, raw = Buffer.alloc((W * 3 + 1) * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const e = (cx, cy, rx, ry) => ((x / W - cx) / rx) ** 2 + ((y / H - cy) / ry) ** 2 < 1;
      const c = e(.72, .62, .09, .06) ? [214, 120, 60] : e(.35, .45, .12, .18) ? [110, 90, 170] : e(.5, .5, .45, .45) ? [236, 214, 200] : [255, 255, 255];
      raw.set(c, y * (W * 3 + 1) + 1 + x * 3);
    }
    const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), crc = Buffer.alloc(4); n.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([n, b, crc]); };
    const head = Buffer.alloc(13); head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head.set([8, 2, 0, 0, 0], 8);
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  };
  const cellFile = path.join(HOME, 'cell-drawing.png');
  const PICTURE = '![A cell](media:cell-drawing.png)', REGIONS = [{ name: 'the nucleus zone', x: .23, y: .27, w: .24, h: .36 }, { name: 'a mito zone', points: [[.63, .56], [.81, .56], [.81, .68], [.63, .68]] }, { name: 'the whole cell', x: .05, y: .05, w: .9, h: .9 }];
  const cellImage = () => { if (fs.existsSync(path.join(HOME, 'topics/demo/media/cell-drawing.png'))) return; fs.writeFileSync(cellFile, cellPng()); learn('image', 'demo', cellFile, '--author', 'Tests', '--license', 'CC0'); };
  await test('answer forms, the shared half: the line and what it points at are found, regions checked and read, `post` refuses what can\'t work', async () => {
    const F = await import('../../web/js/forms.js');
    assert(F.formOf(':::question\nWhere?\n[answer: point]\n:::').type === 'point' && F.formOf(':::question\nDraw.\n[answer: molecule CC O]\n:::').arg === 'CC O', 'the line');
    assert(!F.formOf(':::question\nWhat does this do?\n```\n[answer: point]\n```\n:::') && !F.formOf('[answer: point]') && !F.formOf(':::question\nThe [answer: point] line\n:::'), 'in code, outside a question or inside a sentence it is no form');
    assert(F.pointTarget(`![one](media:1.png)\n\n:::question\nx\n![two](media:2.png)\n![three](media:3.png)\n[answer: point]\n:::`) === '![three](media:3.png)', 'the last picture above the line');
    assert(F.pointTarget('```viz js\nel.append(1)\n```\n\n:::question\nx\n[answer: point]\n:::').startsWith('```viz js'), 'else one in the message');
    const { key } = F.FORMS.point.key(REGIONS), read = (x, y) => F.FORMS.point.read({ at: [x, y], ratio: 2 / 3 }, key);
    assert(/in "the nucleus zone" \(which is within "the whole cell"\)/.test(read(.35, .45)) && /in "a mito zone"/.test(read(.72, .62)) && /in "the whole cell"$/.test(read(.55, .3)), read(.35, .45) + read(.72, .62));
    assert(/none of your regions; the nearest is "the whole cell", 4% of/.test(read(.01, .5)), read(.01, .5));
    // what a browser may send: only the form asked for, only its shape
    const q = { text: `:::question\nx\n${PICTURE}\n[answer: point]\n:::`, formKey: key };
    assert(F.formAnswer(q, { type: 'point', value: { at: [.5, .5], junk: 'x' } }).form.value.junk === undefined && !F.formAnswer(q, { type: 'math', value: 'x' }) && !F.formAnswer(q, { type: 'point', value: { at: [2, 0] } }) && !F.formAnswer(q, { type: 'point', value: 'x'.repeat(30000) }), 'the value is cleaned');
    cellImage();
    const before = journal().length;
    for (const [text, key, re] of [
      ['Where?\n[answer: point]', null, /needs a picture or drawing to point at/],
      [`Where?\n${PICTURE}\n[answer: hologram]`, null, /no answer form "hologram" \(there are: .*math, point/],
      [`Where?\n${PICTURE}\n- [ ] one\n- [ ] two\n[answer: point]`, null, /one or the other/],
      [`Where?\n${PICTURE}\n[answer: point]`, '[{"name":"n","x":210,"y":108,"w":144,"h":144}]', /not inside the picture.*divide pixels/],
      [`Where?\n${PICTURE}\n[answer: point]`, '[{"name":"n","x":0.1', /--key is not JSON/],
      ['x?\n[answer: math]', '[{"name":"n"}]', /takes no --key/],
      ['Which?', '[{"name":"n"}]', /has no \[answer: …\] line/],
      // a line that would be read as text, a form that is none, an inner block that ends the question
      [`Where?\n${PICTURE}\n[Answer: point]`, null, /"\[Answer: point\]" is not read as an answer form/], [`Where?\n${PICTURE}\n- [answer: point]`, null, /is not read as an answer form/], [`Where?\n${PICTURE} [answer: point]`, null, /is not read as an answer form/],
      [`Where?\n${PICTURE}\n[answer: constructor]`, null, /no answer form "constructor"/], [`Where?\n:::details More\nx\n:::\n${PICTURE}\n[answer: point]`, null, /put the inner block before the question/],
      // a picture under the line, or in code, is not one to point at
      [`Where?\n[answer: point]\n${PICTURE}`, null, /needs a picture or drawing to point at/], [`Where?\n[answer: point]\n:::\n\n${PICTURE}\n\n:::note\nx`, null, /needs a picture/], [`Where?\n\`${PICTURE}\`\n[answer: point]`, null, /needs a picture/],
    ]) { const r = formPost(`:::question\n${text}\n:::`, '--expect', 'e', ...(key ? ['--key', key] : [])); assert(r.status !== 0 && re.test(r.stderr), `${text} ${key}: ${r.stderr}${r.stdout}`); }
    assert(journal().length === before, 'a refused post wrote something');
    // a correction may bring new regions, or keep them; the picture changed under them is said
    const text = `:::question\nWhere?\n${PICTURE}\n[answer: point]\n:::`;
    assert(formPost(text, '--key', JSON.stringify(REGIONS), '--expect', 'e').status === 0, 'posted');
    const id = journal().at(-1).id, now = () => { const e = require(path.join(CODE, 'web/js/journal.js')).applyCorrections(journal()).find(x => x.id === id); return e.formKey.regions.map(r => r.name).join(); };
    assert(formPost(text.replace('Where?', 'Where is it?'), '--corrects', id, '--note', 'n', '--key', JSON.stringify(REGIONS.slice(0, 1))).status === 0 && now() === 'the nucleus zone', now());
    const moved = formPost(`:::question\nWhere?\n${PICTURE.replace('.png', '.png?w=300')}\n[answer: point]\n:::`, '--corrects', id, '--note', 'n');
    assert(moved.status === 0 && now() === 'the nucleus zone' && /the picture to point at changed and .* keeps its regions/.test(moved.stderr), moved.stderr);
    // another picture file: the old regions go; corrected into a choice question: its key is the one said
    assert(F.pointTarget(`![up](media:1.png "t")\n\n:::question\nx\n[answer: point]\n:::\n\n![down](media:2.png)`) === '![up](media:1.png "t")', 'the picture above, not the one below');
    const entry = () => require(path.join(CODE, 'web/js/journal.js')).applyCorrections(journal()).find(x => x.id === id);
    fs.copyFileSync(path.join(HOME, 'topics/demo/media/cell-drawing.png'), path.join(HOME, 'cell-two.png')); learn('image', 'demo', path.join(HOME, 'cell-two.png'), '--author', 'Tests', '--license', 'CC0');
    const other = formPost(`:::question\nWhere?\n![B](media:cell-two.png)\n[answer: point]\n:::`, '--corrects', id, '--note', 'n');
    assert(other.status === 0 && !entry().formKey && /regions of .* are dropped/.test(other.stderr), other.stderr);
    assert(formPost(text, '--corrects', id, '--note', 'n', '--key', JSON.stringify(REGIONS)).status === 0 && entry().formKey, 'regions again');
    const choice = formPost(':::question\nWhich?\n- [ ] one\n- [ ] two\n:::', '--corrects', id, '--note', 'n', '--key', 'b');
    assert(choice.status === 0 && !entry().formKey && entry().answerKey.join() === 'b' && /the key is b\) two/.test(learn('pending', 'demo')), choice.stderr + learn('pending', 'demo'));
    assert(formPost(text, '--corrects', id, '--note', 'n').status === 0 && !entry().answerKey, 'back to a form: the choice key goes');
    learn('question', 'withdraw', id, '--topic', 'demo', '--note', 'test');
  });
  await test('[answer: point]: a click marks the place, a reload keeps it, Send sends it; the tutor reads which region, the browser never gets the regions or that reading; shown on the picture and in the learner\'s message', async () => {
    cellImage();
    await tutorOnDemo();
    await page.nav(`${BASE}/#/demo/learn`, 900);
    fs.writeFileSync(path.join(HOME, 'regions.json'), JSON.stringify(REGIONS));
    const r = formPost(`Look at this cell.\n\n:::question\nClick the part that holds the DNA.\n\n${PICTURE}\n\n[answer: point]\n:::`, '--key', '@' + path.join(HOME, 'regions.json'), '--expect', 'the nucleus zone');
    assert(r.status === 0 && /\+ rubric \+ key\]/.test(r.stdout) && /answer form: point/.test(r.stdout), r.stderr + r.stdout);
    const q = journal().at(-1), M = `[id="m-${q.id}"]`, L = `${M} .pt-layer`;
    assert(q.formKey?.regions.length === 3, JSON.stringify(q));
    assert(/rubric: regions: "the nucleus zone" \(x 0.23/.test(learn('pending', 'demo')), 'pending prints the regions for the tutor');
    // over the picture exactly, live, the box in one line without the picture; nothing to send yet
    await page.waitFor(`document.querySelector('${L}.pt-live') && document.querySelector('${M} .media-fig img').naturalWidth === 600`);
    const over = await page.waitFor(`(() => { const a = document.querySelector('${L}').getBoundingClientRect(), i = document.querySelector('${M} .media-fig img'), r = i.getBoundingClientRect(), p = parseFloat(getComputedStyle(i).paddingLeft), b = { x: r.x + p, y: r.y + p, width: r.width - 2 * p, height: r.height - 2 * p }; return p > 0 && r.width > 200 && ['x', 'y', 'width', 'height'].every(k => Math.abs(a[k] - b[k]) < 1.5); })()`);
    assert(over && await page.eval(`document.querySelector('${M} .af-go .choice-send').disabled && !document.querySelector('#composer .box-q') && document.querySelector('#composer .box-q1').innerText.trim() === 'Click the part that holds the DNA.'`), 'the box: ' + await page.eval(`document.querySelector('#composer').innerText`));
    await clickAt(L, .35, .45);
    assert(await page.eval(`/35% from the left, 45% from the top/.test(document.querySelector('${M} .af-go').innerText) && document.querySelector('${L} .pt-pin') && /Send answer/.test(document.querySelector('#composer .send-btn').innerText) && !document.querySelector('.lightbox')`), 'marked');
    // the keyboard moves it (2% a press)
    await page.eval(`document.querySelector('${L}').focus()`); await page.key('ArrowRight');
    assert(await page.eval(`/37% from the left/.test(document.querySelector('${M} .af-go').innerText)`), 'the arrow key');
    await page.key('ArrowLeft');
    await page.shot('point-marked'); await page.dark(false); await sleep(250); await page.shot('point-marked-light'); await page.dark(true);
    const seen = await page.eval(`import('/js/app.js').then(m => document.documentElement.outerHTML + JSON.stringify(m.app.topic.journal))`);
    const got = [await api('/api/topic/demo'), await api(`/api/msg/demo/${q.id}`)].map(x => JSON.stringify(x)).join('\n');
    assert(!/formKey|nucleus zone|mito zone/.test(seen + got), 'the regions reached the browser');
    // a reload keeps the mark, as it keeps a text draft
    await page.eval('location.reload()'); await sleep(800);
    await page.waitFor(`document.querySelector('${L}.pt-live .pt-pin')`, { timeout: 10000 });
    assert(await page.eval(`/35% from the left/.test(document.querySelector('#composer .form-chip')?.innerText)`), 'the box after a reload');
    // taken back in the box, then given again with a word of why
    await page.click('#pickClear');
    assert(await page.eval(`!document.querySelector('${L} .pt-pin') && document.querySelector('${M} .af-go .choice-send').disabled`), 'taken back');
    await clickAt(L, .35, .45);
    await page.click('#answerBox'); await page.type('the dark round one');
    await formTap(`${M} .af-go .choice-send`);
    const a = await until(() => journal().find(e => e.role === 'user' && e.kind === 'answer' && e.replyTo === q.id), 'the answer');
    assert(/^My mark on the picture: 35% from the left, 45% from the top\n\nthe dark round one$/.test(a.text) && a.form.type === 'point' && Math.abs(a.form.value.at[0] - .35) < .01 && /in "the nucleus zone"/.test(a.formRead), JSON.stringify(a));
    // the tutor is told which region; the learner's browser is not
    await until(() => fakeLog().find(l => l.event === 'replied' && l.id === a.id), 'the tutor\'s reply', 30000);
    const told = fakeLog().find(l => l.event === 'waited' && l.out.includes(`id=${a.id}`))?.out || '';
    assert(/WHAT THAT COMES TO[^\n]*\n[^\n]*in "the nucleus zone" \(which is within "the whole cell"\)/.test(told), told);
    assert(/what that comes to, for you only\] x 0\.35/.test(learn('recent', '6', '--topic', 'demo')), 'recent says it too');
    await page.waitFor(`document.querySelector('[id="m-${a.id}"] .af-echo .pt-pin') && document.querySelector('${L}:not(.pt-live) .pt-pin') && !document.querySelector('${M} .af-go')?.offsetParent`);
    assert(!/formRead|nucleus zone/.test(await page.eval(`import('/js/app.js').then(m => document.documentElement.outerHTML + JSON.stringify(m.app.topic.journal))`)), 'the reading reached the browser');
    assert(await page.eval(`!Object.keys(localStorage).some(k => /forms:demo/.test(k))`), 'the draft is gone');
    await page.eval(`document.querySelector('[id="m-${a.id}"]').scrollIntoView({ block: 'center' })`); await sleep(300);
    await page.shot('point-answered');
    // on paper: the picture with the mark
    await page.print(true); await sleep(200);
    try { assert(await page.eval(`(() => { const p = document.querySelector('${L} .pt-pin'); return p && getComputedStyle(p).display !== 'none'; })()`), 'the mark in print'); } finally { await page.print(false); await page.dark(true); }
  });
  await test('[answer: point] on a drawing: the layer lies over its picture and not its buttons, the part under the mark goes along; on a phone a tap marks it; words alone still answer', async () => {
    await tutorOnDemo();
    const draw = '```viz js\nel.innerHTML = `<svg viewBox="0 0 400 200" style="width:100%"><rect data-k="left-box" x="20" y="40" width="140" height="120" fill="steelblue"/><rect data-k="right-box" x="240" y="40" width="140" height="120" fill="tomato"/></svg><button class="btn">a button</button>`;\n```';
    await page.nav(`${BASE}/#/demo/learn`, 900);
    const r = formPost(`${draw}\n\n:::question\nClick the hot side.\n[answer: point]\n:::`, '--expect', 'the right one');
    assert(r.status === 0 && /No --key: their answer arrives as coordinates only/.test(r.stdout), r.stderr + r.stdout);
    const q = journal().at(-1), M = `[id="m-${q.id}"]`, L = `${M} .viz .pt-layer`;
    await page.waitFor(`(() => { const a = document.querySelector('${L}.pt-live')?.getBoundingClientRect(), b = document.querySelector('${M} .viz svg')?.getBoundingClientRect(); return a && b.width > 100 && Math.abs(a.y - b.y) < 1.5 && Math.abs(a.height - b.height) < 1.5; })()`);
    await page.size(380, 800); await sleep(500);
    try {
      await clickAt(L, .78, .5);
      const w = await page.eval(`(() => { const a = document.querySelector('${L}').getBoundingClientRect(), s = document.querySelector('${M} .af-go .choice-send').getBoundingClientRect(); return { l: a.left, r: a.right, h: s.height, sr: s.right }; })()`);
      assert(w.l >= 0 && w.r <= 380 && w.h >= 44 && w.sr <= 380, JSON.stringify(w));
      await page.shot('point-phone');
      await formTap(`${M} .af-go .choice-send`);
      const a = await until(() => journal().find(e => e.role === 'user' && e.replyTo === q.id), 'the answer from the phone');
      assert(a.form.value.part === 'right-box' && /keyed "right-box"/.test(a.formRead), JSON.stringify(a));
      await until(() => fakeLog().find(l => l.event === 'replied' && l.id === a.id), 'the reply', 30000);
    } finally { await page.size(1400, 900); await sleep(300); }
    formPost(`${draw}\n\n:::question\nClick it again.\n[answer: point]\n:::`, '--expect', 'e');
    const q2 = journal().at(-1);
    await page.waitFor(`document.querySelector('[id="m-${q2.id}"] .pt-live')`);
    await page.click('#answerBox'); await page.type('the red one, on the right'); await page.key('Enter', { meta: true });
    const a2 = await until(() => journal().find(e => e.role === 'user' && e.replyTo === q2.id), 'the answer in words');
    assert(a2.kind === 'answer' && a2.text === 'the red one, on the right' && !a2.form, JSON.stringify(a2));
    await until(() => fakeLog().find(l => l.event === 'replied' && l.id === a2.id), 'the reply', 30000);
  });
  await test('[answer: math]: typed plainly or in LaTeX, drawn as it is typed, buttons put signs in; it arrives as LaTeX and stands drawn in the conversation; a reload keeps it', async () => {
    await tutorOnDemo();
    await page.nav(`${BASE}/#/demo/learn`, 900);
    
    formPost(':::question\nWrite the kinetic energy of a body of mass $m$ at speed $v$.\n[answer: math]\n:::', '--expect', 'one half m v squared');
    const q = journal().at(-1), M = `[id="m-${q.id}"]`, I = `${M} .am-in`;
    await page.waitFor(`document.querySelector('${I}')`);
    await formTap(I); await page.type('E = m v^2');
    await page.waitFor(`document.querySelector('${M} .am-show .katex-display') && document.activeElement.matches('.am-in')`);
    // a sign from a button: the selection goes in the fraction, the caret under it
    await page.eval(`(() => { const ta = document.querySelector('${I}'); ta.setSelectionRange(4, 9); })()`);
    await formTap(`${M} .am-key`); await page.type('2');
    assert(await page.eval(`document.querySelector('${I}').value`) === 'E = (m v^2)/(2)', await page.eval(`document.querySelector('${I}').value`));
    assert(await page.eval(`!!document.querySelector('${M} .am-show .mfrac') && document.activeElement.matches('.am-in')`), 'drawn as a fraction, still typing');
    // half-typed or mixed: no error box; what people's keyboards type is read
    const T = await page.eval(`Promise.all([import('/js/answer-math.js')]).then(([m]) => ['x²+√2', 'Δv/Δt', 'n!/k!', '\\\\frac{1}{2}mv^2', '\\\\frac{1', 'x ≤ 2π', '(a+b)/(c'].map(m.texOf))`);
    assert(T[0] === 'x^{2} + \\sqrt{2}' && T[1] === '\\frac{\\Delta v}{\\Delta t}' && T[2].startsWith('\\frac{n !}') && T[3] === '\\frac{1}{2}mv^2' && T[4] === null && T[5] === 'x \\le 2 \\pi' && T[6], JSON.stringify(T));
    await sleep(400);
    await page.shot('math-typed'); await page.dark(false); await sleep(250); await page.shot('math-typed-light'); await page.dark(true);
    await page.eval('location.reload()'); await sleep(800);
    await page.waitFor(`document.querySelector('${I}')?.value === 'E = (m v^2)/(2)' && document.querySelector('${M} .am-show .mfrac') && document.querySelector('#composer .form-chip .mfrac')`, { timeout: 10000 });
    // two lines, sent from the keyboard
    await page.eval(`(() => { const ta = document.querySelector('${I}'); ta.focus(); ta.setSelectionRange(99, 99); })()`);
    await page.type('\n\\text{so } v = \\sqrt{2E/m}'); await page.key('Enter', { ctrl: true });
    const a = await until(() => journal().find(e => e.role === 'user' && e.replyTo === q.id), 'the answer');
    assert(a.kind === 'answer' && a.text === '$$E = \\frac{m v^{2}}{2}$$\n\n$$\\text{so } v = \\sqrt{2E/m}$$' && a.form.type === 'math' && !a.formRead, JSON.stringify(a));
    await page.waitFor(`document.querySelectorAll('[id="m-${a.id}"] .katex-display').length === 2 && !document.querySelector('${M} .am-in')`);
    await page.shot('math-answered');
    await until(() => fakeLog().find(l => l.event === 'replied' && l.id === a.id), 'the reply', 30000);
    // the phone
    formPost(':::question\nAnd the momentum?\n[answer: math]\n:::', '--expect', 'm v');
    const q2 = journal().at(-1), M2 = `[id="m-${q2.id}"]`;
    await page.waitFor(`document.querySelector('${M2} .am-in')`);
    await page.size(380, 800); await sleep(500);
    try {
      await formTap(`${M2} .am-in`); await page.type('p = mv'); await sleep(400);
      const fit = await page.eval(`[...document.querySelectorAll('${M2} .am-key, ${M2} .am-in, ${M2} .choice-send')].map(b => { const r = b.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.height)]; })`);
      assert(fit.every(([l, r, h]) => l >= 0 && r <= 380 && h >= 40), JSON.stringify(fit));
      await page.shot('math-phone');
      await formTap(`${M2} .af-go .choice-send`);
      const a2 = await until(() => journal().find(e => e.role === 'user' && e.replyTo === q2.id), 'the answer from the phone');
      assert(a2.text === '$$p = m v$$', a2.text);
      await until(() => fakeLog().find(l => l.event === 'replied' && l.id === a2.id), 'the reply', 30000);   // (else it lands in the next test's journal)
    } finally { await page.size(1400, 900); await sleep(300); }
  });
  await test('answer forms and the words in the box: a reload leaves the box on its question, words written for another question are asked about before they go along; a correction keeps the typing, and drops a mark made on another picture', async () => {
    cellImage(); await tutorOnDemo();
    const post = (text, ...a) => { const r = formPost(text, '--expect', 'e', ...a); assert(r.status === 0, r.stderr); return journal().at(-1).id; };
    // two questions open: the lesson's, and a review question
    learn('track', 'demo', 'open', 'one', 'two');
    const A = post(':::question\nWhat is mass?\n:::', '--track', 'a'), B = post(':::question\nWrite a square.\n[answer: math]\n:::', '--track', 'b', '--now');
    try {
      await page.eval(`localStorage.removeItem('learn:threadsView')`);   // (both threads in one conversation, the default)
      await page.nav(`${BASE}/#/demo/learn`, 900);
      const I = `[id="m-${B}"] .am-in`, on = () => page.eval(`document.querySelector('.pending-q')?.dataset.id`), pick = id => page.eval(`document.querySelector('.q-pick[data-q="${id}"]').click()`);
      await page.eval(`document.querySelector('.held-note .btn')?.click()`);
      await page.waitFor(`document.querySelector('${I}') && document.querySelector('.q-pick[data-q="${A}"]')`);
      await formTap(I); await page.type('x^2/2'); await sleep(100);
      await pick(A); await sleep(500);
      assert(await on() === A, 'the timer of the typing took the box back');
      await page.click('#answerBox'); await page.type('words about mass'); await sleep(200);
      await page.eval('location.reload()'); await sleep(800);
      await page.waitFor(`document.querySelector('[id="m-${B}"] .am-show .mfrac')`, { timeout: 10000 }); await sleep(300);
      assert(await on() === A && await page.eval(`document.querySelector('#answerBox').value`) === 'words about mass', 'after a reload the box is on ' + await on());
      // taken back: the box goes back to the question its words are for
      await pick(B); await sleep(200); await formTap(`[id="m-${B}"] .af-clear`); await sleep(200);
      assert(await on() === A && await page.eval(`document.querySelector('#answerBox').value`) === 'words about mass', 'taken back, the box stands on ' + await on());
      // the equation again: its Send asks about the words, and sends it alone
      await formTap(I); await page.type('x^2/2'); await sleep(500);
      assert(await on() === B, 'typing in the form brings the box to it');
      const n = journal().length;
      await formTap(`[id="m-${B}"] .af-go .choice-send`);
      await page.waitFor(`document.querySelector('#composer .choice-ask .ca-alone')`);
      assert(journal().length === n, 'sent without asking'); await page.shot('form-words');
      await page.click('#composer .choice-ask .ca-alone');
      const b = await until(() => journal().find(e => e.role === 'user' && e.replyTo === B), 'the equation');
      assert(b.text === '$$\\frac{x^{2}}{2}$$', b.text);
      await page.waitFor(`document.querySelector('#answerBox').value === 'words about mass' && document.querySelector('.pending-q')?.dataset.id === '${A}'`);
      await until(() => fakeLog().find(l => l.event === 'replied' && l.id === b.id), 'the reply', 30000);
      await page.eval(`(() => { const t = document.querySelector('#answerBox'); t.value = ''; t.dispatchEvent(new Event('input')); })()`);
    } finally { for (const id of [A, B]) spawnSync(process.execPath, [BIN, 'question', 'withdraw', id, '--topic', 'demo', '--note', 'test'], { env: ENV }); learn('track', 'demo', 'close'); await page.eval(`localStorage['learn:threadsView'] = '"tabs"'`); }
    // a correction arrives while they type
    await page.nav(`${BASE}/#/demo/learn`, 900);
    const C = post(':::question\nWrite it.\n[answer: math]\n:::');
    await page.waitFor(`document.querySelector('[id="m-${C}"] .am-in')`);
    await formTap(`[id="m-${C}"] .am-in`); await page.type('a+b'); await page.eval(`document.activeElement.setSelectionRange(1, 1)`);
    formPost(':::question\nWrite it here.\n[answer: math]\n:::', '--corrects', C, '--note', 'n');
    await page.waitFor(`/Write it here/.test(document.querySelector('[id="m-${C}"]').innerText)`); await sleep(200);
    await page.type('c');
    assert(await page.eval(`document.activeElement.value`) === 'ac+b', 'the typing after a correction: ' + await page.eval(`document.activeElement.className + ' ' + document.querySelector('[id="m-${C}"] .am-in').value`));
    learn('question', 'withdraw', C, '--topic', 'demo', '--note', 'test');
    // a mark, and then another picture under it
    const D = post(`${PICTURE}\n\n:::question\nWhere?\n[answer: point]\n:::\n\n![Below](media:cell-drawing.png?w=200)`), L = `[id="m-${D}"] .pt-live`;
    await page.waitFor(`document.querySelector('${L}')`); await clickAt(L, .3, .4);
    assert(await page.eval(`!!document.querySelector('${L} .pt-pin')`), 'marked');
    formPost(`![A cell, larger](media:cell-drawing.png?w=500)\n\n:::question\nWhere?\n[answer: point]\n:::`, '--corrects', D, '--note', 'n');
    await page.waitFor(`/A cell, larger/.test(document.querySelector('[id="m-${D}"]').innerText)`); await sleep(200);
    assert(await page.eval(`!!document.querySelector('${L} .pt-pin')`), 'the same picture, larger: the mark stays');
    formPost(`![Two](media:cell-two.png)\n\n:::question\nWhere?\n[answer: point]\n:::`, '--corrects', D, '--note', 'n');
    await page.waitFor(`/Two/.test(document.querySelector('[id="m-${D}"]').innerText)`); await sleep(200);
    assert(await page.eval(`!!document.querySelector('${L}') && !document.querySelector('${L} .pt-pin')`), 'the mark of the other picture is still there');
    learn('question', 'withdraw', D, '--topic', 'demo', '--note', 'test');
    // a drawing with no picture in it says so
    const E = post('```viz js\nel.append(Object.assign(document.createElement("div"), { textContent: "only words" }))\n```\n\n:::question\nWhere?\n[answer: point]\n:::');
    await page.waitFor(`/can’t be marked/.test(document.querySelector('[id="m-${E}"] .af-go')?.innerText)`);
    learn('question', 'withdraw', E, '--topic', 'demo', '--note', 'test');
    // the comma of a decimal, a bare %, a factorial
    const T = await page.eval(`import('/js/answer-math.js').then(m => ['\\\\frac{1}{2} = 50% of it', '5!=120', 'x!=3'].map(m.texOf).concat(m.decimals('3,5/2 + 1.5', s => s, true), m.decimals('3,5', s => s, false), m.texOf('x^2!=4'), m.decimals('[[1,2],[3,4]]', s => s, true)))`);
    assert(T[0] === '\\frac{1}{2} = 50\\% of it' && /^5 ! ?= 120$/.test(T[1]) && T[2] === 'x \\ne 3' && T[3] === '3{,}5/2 + 1.5' && T[4] === '3,5' && T[5] === 'x^{2} \\ne 4' && T[6] === '[[1,2],[3,4]]', JSON.stringify(T));
  });
  await test('answer forms in a read-only copy: the mark stands on the picture, nothing to write, the regions are not in it', async () => {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'learn-forms-')), 'copy');
    learn('readonly', out, '--topic', 'demo');
    const all = fs.readFileSync(path.join(out, 'api', 'topic', 'demo.json'), 'utf8');
    assert(/"form":\{"type":"point"/.test(all) && !/formKey|formRead|nucleus zone/.test(all), 'the copy\'s data');
    assert(fs.existsSync(path.join(out, 'js', 'answer.js')) && fs.existsSync(path.join(out, 'answer.css')) && fs.existsSync(path.join(out, 'vendor', 'asciimath2tex', 'LICENSE')), 'the copy\'s files');
    fs.rmSync(path.dirname(out), { recursive: true, force: true });
  });
}
