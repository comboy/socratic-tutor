// Acceptance tests: Lesson text
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BASE, BIN, CODE, ENV, HOME, SPARE, api, assert, journal, lastTutor, learn, page, post, require, sessions, setConfig, sleep, test, until } from '../lib/harness.mjs';

export default async function () {
  await test('formulas: keyed parts are coloured without hovering; tables are centred', async () => {
    // (a formula of its own: the thread draws the latest 60 entries, and the fixture's formulas
    // scroll out of that as earlier tests add messages)
    execFileSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force'], { env: ENV, stdio: 'pipe', input: 'A keyed formula: $\\k{sq}{x^2} + \\k{one}{1}$, where {{the square|sq}} grows faster.', encoding: 'utf8' });
    await page.nav(`${BASE}/#/demo/learn`, 1000);
    const r = await page.eval(`(() => {
      const k = document.querySelector('.msg-body .katex [data-k]'), fg = getComputedStyle(document.querySelector('.msg-body')).color;
      const t = [...document.querySelectorAll('.msg-body table')].find(t => t.offsetWidth < t.parentElement.offsetWidth - 40);
      return { keyed: !!k, colored: k && getComputedStyle(k).color !== fg,
        centred: !t || Math.abs((t.getBoundingClientRect().left - t.parentElement.getBoundingClientRect().left) - (t.parentElement.getBoundingClientRect().right - t.getBoundingClientRect().right)) < 4 }; })()`);
    assert(r.keyed && r.colored && r.centred, JSON.stringify(r));
  });
  await test('post refuses a viz block that would show an error box (unknown type, syntax error, d3 redeclared); check lists old ones', async () => {
    const before = journal().length;
    const tryPost = text => spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo'], { env: ENV, input: text, encoding: 'utf8' });
    const a = tryPost('Look:\n\n```viz js\nconst d3 = ctx.d3;\nd3.select(el).append("svg");\n```');
    assert(a.status === 1 && /viz js \(line 4 of the message\): SyntaxError: Identifier 'd3' has already been declared \(el, ctx and d3 are already in scope/.test(a.stderr), 'redeclared d3: ' + a.stderr);
    const b = tryPost('```viz bars\n{ items: [{ label: "a", value: 1 }\n```\n\n```viz sankey\n{}\n```\n\n```viz js\nconst s = "open;\n```');
    assert(/viz bars \(line 3/.test(b.stderr) && /unknown viz type "sankey"/.test(b.stderr) && /viz js \(line 10.*Invalid or unexpected token/.test(b.stderr), 'bars/unknown/js: ' + b.stderr);
    assert(journal().length === before, 'a broken viz was posted');
    assert(tryPost('Fine:\n\n```viz js\nel.append(ctx.slider("x", 0, 1, 0.5, 0.1, () => {}));\n```\n\n`viz js` in code is not a block.').status === 0, 'a good viz refused');
    const forced = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force', '--meta'], { env: ENV, input: '```viz js\nlet el = 1;\n```', encoding: 'utf8' });
    assert(forced.status === 0, '--force: ' + forced.stderr);
    assert(/viz js shows an error box \(line 2\): SyntaxError: Identifier 'el'/.test(learn('check', 'demo')), 'check lists it');
  });
  await test('msg: hover preview shows a drawing as a placeholder, never its code or an error; viz js marker ids are scoped per drawing', async () => {
    const draw = color => ['```viz js', 'const svg = d3.select(el).append("svg").attr("width", 120).attr("height", 30);',
      `svg.append("defs").append("marker").attr("id", "ah").attr("viewBox", "0 0 10 10").attr("refX", 10).attr("refY", 5).attr("markerWidth", 6).attr("markerHeight", 6).attr("orient", "auto").append("path").attr("d", "M0,0L10,5L0,10z").attr("fill", "${color}");`,
      `svg.append("line").attr("x1", 5).attr("y1", 15).attr("x2", 110).attr("y2", 15).attr("stroke", "${color}").attr("marker-end", "url(#ah)");`,
      'el.dataset.uid = ctx.uid("ah");', '```'].join('\n');
    // A: the drawing sits where a 1400-character cut used to land, inside its code
    post('demo', 'Long one.\n\n' + 'word '.repeat(270) + '\n\n' + draw('#c33') + '\n\nAfter the drawing.');
    const A = lastTutor('demo').id;
    post('demo', 'Short one.\n\n' + draw('#36c') + '\n\nThe end.');
    const B = lastTutor('demo').id;
    post('demo', `See [the first](msg:${A}) and [the second](msg:${B}) (link words that are in neither, so the whole message is previewed, not a passage).`);
    const C = lastTutor('demo').id;
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    await page.waitFor(`document.querySelector('[id="m-${C}"] .ref-msg')`, { timeout: 4000 });
    const card = async i => {
      await page.mouse('mouseMoved', 5, 5); await sleep(400);
      await page.eval(`document.querySelectorAll('[id="m-${C}"] .ref-msg')[${i}].id = 'zz-pv${i}'`);
      await page.hover(`#zz-pv${i}`, 700);
      return page.waitFor(`(() => { const c = document.querySelector('.hovercard.on'); return c && { ph: c.querySelectorAll('.viz-ph').length, err: c.querySelectorAll('.viz-error, .viz-err-msg').length,
        viz: c.querySelectorAll('.viz').length, code: /viz js|d3\\.select|Invalid or unexpected/.test(c.textContent), end: /…\\s*Click/.test(c.textContent) }; })()`, { timeout: 2000 });
    };
    const a = await card(0), b = await card(1);
    assert(!a.err && !a.viz && !a.code && a.end, 'long preview: ' + JSON.stringify(a));
    assert(b.ph === 1 && !b.err && !b.viz && !b.code, 'short preview: ' + JSON.stringify(b));
    await page.shot('msg-preview-drawing');
    await page.mouse('mouseMoved', 5, 5); await sleep(400);
    const ids = await page.eval(`[${JSON.stringify(A)}, ${JSON.stringify(B)}].map(id => { const v = document.querySelector('[id="m-' + id + '"] .viz-js'); const mk = v.querySelector('marker');
      return { marker: mk.id, ref: v.querySelector('line').getAttribute('marker-end'), uid: v.dataset.uid }; })`);
    assert(ids[0].marker !== ids[1].marker && ids.every(x => x.ref === `url(#${x.marker})` && x.uid === x.marker && /^ah-/.test(x.marker)), 'marker ids: ' + JSON.stringify(ids));
  });
  await test('aside callout: off the main line, drawn smaller and dimmed, with its own label when given', async () => {
    post('cells', ['The membrane keeps the inside in.', '', ':::aside', 'Robert Hooke named cells after the small rooms of monks.', ':::', '', ':::aside A number', 'About 37 trillion of them.', ':::', '', 'Back on the main line.'].join('\n'));
    const id = lastTutor('cells').id;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${id}"] .msg-body'), a = m && [...m.querySelectorAll('.callout-aside')]; if (!a || a.length < 2) return null;
      const px = n => parseFloat(getComputedStyle(n).fontSize);
      return { labels: a.map(x => x.querySelector('.callout-label').textContent), smaller: px(a[0].querySelector('.callout-body')) < px(m.querySelector(':scope > p')),
        dimmed: getComputedStyle(a[0].querySelector('.callout-body')).color !== getComputedStyle(m.querySelector(':scope > p')).color, raw: /:::/.test(m.textContent) }; })()`, { timeout: 5000 });
    assert(r.labels.join('|') === 'Aside|A number' && r.smaller && r.dimmed && !r.raw, JSON.stringify(r));
    await page.eval(`document.querySelector('[id="m-${id}"]').scrollIntoView({ block: 'center' })`);
    await page.shot('aside');
  });
  await test('refresh callout: a reminder of what was learned, labelled so and drawn quieter than the new text, with its title when given', async () => {
    post('cells', ['New today: how the pump sets the resting voltage.', '', ':::refresh The membrane', 'The bilayer keeps ions out unless a channel lets them through ([taught here](msg:demo/2026-01-05.5)).', ':::', '', ':::refresh', 'Potassium is high inside.', ':::', '', 'Now the new part: the pump trades three for two.'].join('\n'));
    const id = lastTutor('cells').id;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${id}"] .msg-body'), a = m && [...m.querySelectorAll('.callout-refresh')]; if (!a || a.length < 2) return null;
      const l = a[0].querySelector('.callout-label');
      return { label: l.querySelector('.refresh-label')?.textContent, title: l.querySelector('.refresh-title')?.textContent, note: l.querySelector('.refresh-note')?.textContent, untitled: !a[1].querySelector('.refresh-title'),
        quieter: getComputedStyle(a[0].querySelector('.callout-body')).color !== getComputedStyle(m.querySelector(':scope > p')).color, link: !!a[0].querySelector('a[href*="2026-01-05.5"]'), raw: /:::/.test(m.textContent) }; })()`, { timeout: 5000 });
    assert(r.label === 'Reminder' && r.title === 'The membrane' && r.note === 'learned earlier' && r.untitled && r.quieter && r.link && !r.raw, JSON.stringify(r));
    await page.eval(`document.querySelector('[id="m-${id}"]').scrollIntoView({ block: 'center' })`);
    await page.shot('refresh');
    await page.dark(false); await sleep(250);
    await page.shot('refresh-light');
    await page.dark(true);
  });
  await test('a callout\'s title is markdown (#322): links, emphasis, code and formulas drawn in every kind of title; a link in a fold\'s title opens what it names and leaves the fold', async () => {
    const link = 'msg:demo/2026-01-05.5';
    post('cells', ['Titles with something in them.', '', `:::refresh The membrane ([from day 5](${link}))`, 'Ions stay out.', ':::', '', ':::note Why *a* < b & `mRNA` at $k_m$', 'A note.', ':::', '',
      `:::details More on [the gate](${link}) here`, 'Inside the details.', ':::', '', `:::nitty The relay, [step by step](${link}), [in short](tip:six steps)`, 'Inside the relay.', ':::'].join('\n'));
    const id = lastTutor('cells').id;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${id}"] .msg-body'), q = s => m.querySelector(s); if (!m || !q('.callout-nitty')) return null;
      const n = q('.callout-note .callout-label');
      return { refresh: q('.refresh-title').textContent, links: ['.refresh-title', '.callout-details > summary', '.nitty-title'].map(s => q(s + ' a.ref-msg')?.getAttribute('href')), raw: /msg:|%22|\\]\\(/.test(m.textContent),
        note: !!n.querySelector('em') && !!n.querySelector('.katex') && n.querySelector('code')?.textContent, text: n.textContent, caps: getComputedStyle(n.querySelector('.katex')).textTransform + getComputedStyle(n.querySelector('code')).textTransform,
        details: q('.callout-details > summary').innerText }; })()`, { timeout: 5000 });
    assert(r.refresh === 'The membrane (from day 5)' && r.links.every(h => h === '#/demo/learn/m/2026-01-05.5') && !r.raw, JSON.stringify(r));
    assert(r.note === 'mRNA' && /^Why a < b & mRNA/.test(r.text) && r.caps === 'nonenone' && /More on .*the gate here/.test(r.details), JSON.stringify(r));
    await page.eval(`document.querySelector('[id="m-${id}"]').scrollIntoView({ block: 'center' })`);
    await page.shot('callout-titles');
    await page.phone(390, 844); await sleep(500);
    await page.eval(`document.querySelector('[id="m-${id}"]').scrollIntoView({ block: 'center' })`);
    assert(await page.eval(`document.documentElement.scrollWidth`) <= 390, 'a title wider than the phone');
    await page.shot('callout-titles-phone');
    await page.size(1400, 900); await page.nav(`${BASE}/#/cells/learn`, 1200);
    // a press on the note, then on the link: neither opens the fold; one on the words around them does
    const nitty = `[id="m-${id}"] .callout-nitty`, open = () => page.eval(`document.querySelector('${nitty}').open`);
    await page.eval(`document.querySelector('${nitty}').scrollIntoView({ block: 'center' })`);
    await page.click(`${nitty} .tipref`); await sleep(200);
    assert(await page.eval(`/six steps/.test(document.querySelector('.hovercard')?.textContent || '')`) && !(await open()), 'the note in a fold\'s title');
    await page.click(`${nitty} .nitty-label`); await sleep(200); assert(await open(), 'the fold no longer opens');
    await page.click(`${nitty} .nitty-label`); await sleep(200); assert(!(await open()), 'nor closes');
    await page.click(`${nitty} a.ref-msg`);
    await page.waitFor(`location.hash.startsWith('#/demo/learn')`, { timeout: 5000 });
    await page.nav(`${BASE}/#/cells/learn`, 1200);   // (an opened fold is remembered)
    assert(!(await open()), 'the link opened the fold too');
    // the link by the keyboard: it opens what it names, not the fold
    const seenFold = `(() => { window.__folds = 0; document.querySelector('${nitty}').addEventListener('toggle', () => window.__folds++); document.querySelector('${nitty} a.ref-msg').focus(); document.activeElement.click(); return new Promise(r => setTimeout(() => r(window.__folds), 200)); })()`;
    assert(await page.eval(seenFold) === 0, 'the link, pressed by the keyboard, opened the fold');
    // HTML in a title is its text: nothing is lost, and the box holds
    post('cells', [':::note List<T> in Java', 'One.', ':::', '', ':::details The </span></details><div> element, <code> <img src=x onerror=window.__hit=1', 'Two.', ':::', '', ':::nitty When a<b and c>d, *really*', 'Three.', ':::', '', 'After.'].join('\n'));
    const hid = lastTutor('cells').id;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const H = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${hid}"] .msg-body'); if (!m) return null; const T = s => m.querySelector(s)?.textContent;
      return { n: T('.callout-note .callout-title'), d: T('.callout-details .callout-title'), x: T('.nitty-title'), em: !!m.querySelector('.nitty-title em'), bodies: [...m.querySelectorAll('.callout-body')].map(b => b.textContent.trim()).join('|'), top: m.querySelectorAll(':scope > .callout').length, img: !!m.querySelector('img'), hit: !!window.__hit }; })()`, { timeout: 5000 });
    assert(H.n === 'List<T> in Java' && H.d === 'The </span></details><div> element, <code> <img src=x onerror=window.__hit=1' && H.x === 'When a<b and c>d, really' && H.em && H.bodies === 'One.|Two.|Three.' && H.top === 3 && !H.img && !H.hit, 'HTML in titles: ' + JSON.stringify(H));
    // where a title is text: its words
    const { plainLine } = require(path.join(CODE, 'web', 'js', 'markup.js'));
    for (const [md, words] of Object.entries({ 'costs $5 and $6': 'costs $5 and $6', '2 * 3 * 4': '2 * 3 * 4', 'ATP* and more': 'ATP* and more', '__bold__ _it_ ***both***': 'bold it both', '**a *b* c**': 'a b c', 'snake_case_name': 'snake_case_name', '`a*b*c` $x * y$': 'a*b*c x * y', '{{the pump|p}} [here](msg:1#"a (b)")': 'the pump here' }))
      assert(plainLine(md) === words, `"${md}" in plain words: "${plainLine(md)}"`);
    const X = require(path.join(CODE, 'app', 'reading.js'));
    const short = X.shorten('Start.\n\n:::nitty The [relay](msg:2026-01-05.5#"a (b) c"), **slowly**\n' + 'word '.repeat(200) + '\n:::\n\nEnd.', 100);
    assert(/\[folded :::nitty "The relay, slowly", /.test(short), short);
    const { recapBlocks } = await import('file://' + path.join(CODE, 'web', 'js', 'recaps.js'));
    assert(recapBlocks(':::recap The pump ([from day 5](msg:2026-01-05.5)), $k_m$ and snake_case_name\nx\n:::')[0].title === 'The pump (from day 5), k_m and snake_case_name', 'a recap\'s title');
  });
  await test('nitty-gritty: folded, its fold names what is inside and that nothing is to be remembered; not counted in a reply\'s length, folded first when shortened', async () => {
    const steps = Array.from({ length: 60 }, (_, i) => `step${i}`).join(' ');
    post('cells', ['What to keep: the signal crosses the membrane by a relay.', '', ':::nitty The relay, step by step', `${steps}.`, '', ':::note', 'A nested note inside.', ':::', '', 'Nobody knows yet how the last step is switched off.', ':::', '', 'Back on the main line.'].join('\n'));
    const id = lastTutor('cells').id;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${id}"] .msg-body'), d = m?.querySelector('details.callout-nitty'); if (!d) return null;
      const s = d.querySelector('summary');
      return { open: d.open, label: s.querySelector('.nitty-label')?.textContent, title: s.querySelector('.nitty-title')?.textContent, note: s.querySelector('.nitty-note')?.textContent,
        hidden: !d.querySelector('.callout-body').checkVisibility(), nested: !!d.querySelector('.callout-note'), raw: /:::/.test(m.textContent), after: /Back on the main line/.test(m.textContent) }; })()`, { timeout: 5000 });
    assert(!r.open && r.hidden && r.label === 'Nitty-gritty' && r.title === 'The relay, step by step' && /nothing here to remember/.test(r.note) && r.nested && !r.raw && r.after, JSON.stringify(r));
    await page.eval(`(() => { const d = document.querySelector('[id="m-${id}"] details.callout-nitty'); d.open = true; d.scrollIntoView({ block: 'center' }); })()`);
    await page.shot('nitty-open');
    // opened, it stays open when the message is drawn again: a correction arriving, a reload (#160)
    const src = lastTutor('cells').text;
    const cor = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--corrects', id, '--note', 'a word'], { env: ENV, input: src.replace('Back on the main line.', 'Back on the main line, corrected.'), encoding: 'utf8' });
    assert(cor.status === 0, cor.stderr);
    const kept = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${id}"]'); return m && /corrected\./.test(m.querySelector('.msg-body').textContent) && { open: m.querySelector('details.callout-nitty').open }; })()`, { timeout: 5000 });
    assert(kept.open, 'the opened fold closed when its message was corrected');
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    assert(await page.waitFor(`document.querySelector('[id="m-${id}"] details.callout-nitty')?.open === true`, { timeout: 4000 }), 'closed by a reload');
    await page.click(`[id="m-${id}"] details.callout-nitty > summary`);
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const shut = await page.waitFor(`(() => { const d = document.querySelector('[id="m-${id}"] details.callout-nitty'); return d && { open: d.open }; })()`, { timeout: 4000 });
    assert(!shut.open, 'closed by hand, it opened again');
    await page.shot('nitty-folded');
    const sig = learn('signals', 'cells', '--days', '1');
    assert(/folded parts not counted: \d+ words in \d+ repl/.test(sig), 'signals: ' + sig);
    const { words, foldedWords } = (await import(path.join(CODE, 'app/signals.js'))).default;
    const text = src;   // (as posted: the last entry is the correction now)
    assert(words(text) < 30 && foldedWords(text) > 60, `open ${words(text)}, folded ${foldedWords(text)}`);
    const { shorten } = (await import(path.join(CODE, 'app/reading.js'))).default;
    const short = shorten(text, 200);
    assert(/\[folded :::nitty "The relay, step by step", [\d.]+ (chars|KB) left out\]/.test(short) && /What to keep/.test(short) && /Back on the main line/.test(short) && !/step30/.test(short), short);
  });
  await test('private: personal health content looks exactly like the text around it; withoutPrivate drops it for a shared view; bin/learn private marks a learner message (append-only, --off)', async () => {
    post('cells', ['Insulin moves glucose into the cells.', '', ':::private', 'For you, with the PRIVATE-WORDS you mentioned, this matters more.', ':::', '', 'Next: the liver.'].join('\n'));
    const e = lastTutor('cells');
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${e.id}"] .msg-body'), pv = m?.querySelector('.private-part'); if (!pv) return null;
      const ps = [...m.querySelectorAll('p')], cs = x => getComputedStyle(x);
      return { display: cs(pv).display, same: ps.length === 3 && new Set(ps.map(p => cs(p).color + cs(p).fontSize + cs(p).marginLeft)).size === 1, shown: /PRIVATE-WORDS/.test(m.innerText), raw: /:::/.test(m.textContent) }; })()`, { timeout: 5000 });
    assert(r.display === 'contents' && r.same && r.shown && !r.raw, JSON.stringify(r));
    const { withoutPrivate } = await import(path.join(CODE, 'web/js/markup.js'));
    const out = withoutPrivate(e.text);
    assert(!/PRIVATE-WORDS/.test(out) && /Insulin moves/.test(out) && /Next: the liver/.test(out) && !/:::/.test(out), out);
    assert(withoutPrivate('```\n:::private\nkept\n```') === '```\n:::private\nkept\n```', 'code was changed');
    const J = () => fs.readdirSync(path.join(HOME, 'topics/demo/journal')).sort().flatMap(f => fs.readFileSync(path.join(HOME, 'topics/demo/journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    const mine = J().find(x => x.role === 'user' && x.text);
    const o1 = learn('private', 'demo', mine.id);
    assert(/marked private/.test(o1) && /already marked/.test(learn('private', 'demo', mine.id)), o1);
    const { privateIds } = await import(path.join(CODE, 'web/js/journal.js'));
    assert(privateIds(J()).has(mine.id), 'not marked');
    learn('private', 'demo', mine.id, '--off');
    assert(!privateIds(J()).has(mine.id), 'not taken back');
  });
  await test('sidebar skills: the name gets the row (thin indent, no fold slot on sub-skills); a chapter\'s progress is a thin bar under its title', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    const r = await page.waitFor(`(() => { const p = document.querySelector('#left .trow.parent'), c = document.querySelector('#left .trow.child'); if (!p || !c) return null;
      const x = (row, sel) => row.querySelector(sel).getBoundingClientRect(), bar = p.querySelector('.meter.under')?.getBoundingClientRect();
      return { indent: x(c, '.name').left - x(p, '.name').left, nameShare: x(c, '.name').width / c.getBoundingClientRect().width, tw: !!c.querySelector('.tw'),
        barBelow: bar && bar.top >= x(p, '.name').bottom - 4, barH: bar?.height, barW: bar && bar.width / p.getBoundingClientRect().width, inline: !!p.querySelector('.right .meter') }; })()`);
    assert(r.indent > 0 && r.indent <= 24 && r.nameShare > 0.7 && !r.tw, 'sub-skill rows: ' + JSON.stringify(r));
    assert(r.barBelow && r.barH <= 4 && r.barW > 0.8 && !r.inline, 'chapter bar: ' + JSON.stringify(r));
  });
  await test('grading names its message: --grade-of grades an answer sent from the Ask box or in the other thread and closes the right question; a graded answer is not silently graded again', async () => {
    // (terms an earlier test adds in the full suite)
    for (const [t, sk] of [['DNA polymerase', '1.2'], ['nucleus', '1.1']]) try { learn('term', 'add', 'cells', t, '--short', 'A made-up line for the test.', '--skill', sk); } catch {}
    // the learner's messages, written straight into the journal (no tutor listens on this topic)
    const say = entry => JSON.parse(execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); console.log(JSON.stringify(S.appendJournal('cells', [JSON.parse(process.argv[1])])[0]))`, JSON.stringify({ role: 'user', ...entry })], { env: ENV, encoding: 'utf8' }));
    const run = (input, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', ...a], { env: ENV, input, encoding: 'utf8' });
    const jl = () => fs.readdirSync(path.join(HOME, 'topics/cells/journal')).sort().flatMap(f => fs.readFileSync(path.join(HOME, 'topics/cells/journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    const q = text => { const r = run(`${text}\n\n:::question\n${text} question?\n:::`); assert(r.status === 0, r.stderr); return jl().filter(e => e.role === 'tutor' && e.question).at(-1); };
    // one thread: answered properly, graded; then the next question is answered from the Ask box
    const q0 = q('Grade test zero');
    const a0 = say({ kind: 'answer', text: 'a proper answer', replyTo: q0.id });
    assert(run('', '--grade', 'wrong').status === 0 && jl().at(-1).target === a0.id, 'plain --grade grades the latest answer');
    assert(run('', '--grade', 'partial').status === 0 && jl().at(-1).target === a0.id, 'nothing from the learner since: the tutor can correct its verdict');
    const q1 = q('Grade test one');
    const ask = say({ kind: 'ask', text: 'my answer, typed in the Ask box' });
    assert(learn('pending', 'cells').startsWith(q1.id), 'an ask leaves the question open');
    const again = run('Right.', '--grade', 'correct');
    assert(again.status === 1 && /already has a grade \(partial\)/.test(again.stderr) && again.stderr.includes(`${ask.id} [ask]`) && /--grade-of/.test(again.stderr), 'a graded answer was graded again: ' + again.stderr + again.stdout);
    assert(/not a message from the learner/.test(run('', '--grade', 'correct', '--grade-of', q1.id).stderr) && /no message/.test(run('', '--grade', 'correct', '--grade-of', '2020-01-01.1').stderr), '--grade-of takes only the learner\'s messages');
    const ok = run('Right.', '--grade', 'correct', '--grade-of', ask.id);
    const g1 = jl().find(e => e.kind === 'grade' && e.target === ask.id);
    assert(ok.status === 0 && g1?.questionId === q1.id && ok.stdout.includes(`correct → ${ask.id}`), ok.stderr + ok.stdout);
    assert(/no pending question/.test(learn('pending', 'cells')), 'the grade of an ask closes the question it answered: ' + learn('pending', 'cells'));
    // two threads: an answer sent in thread a that was for thread b's question
    learn('track', 'cells', 'open', 'Thread one', 'Thread two');
    try {
      // (--now: both on screen at once, as the learner saw them before replies were held)
      const mk = (t, text) => { const r = run(`${text}\n\n:::question\n${text}?\n:::`, '--track', t, '--now'); assert(r.status === 0, r.stderr); return jl().filter(e => e.question).at(-1); };
      const qa = mk('a', 'Question of thread a'), qb = mk('b', 'Question of thread b');
      const stray = say({ kind: 'answer', text: 'this answers b', track: 'a', replyTo: qa.id });
      assert(/no answer to grade in thread b.*--grade-of/s.test(run('', '--grade', 'wrong', '--track', 'b').stderr), 'hint for an answer in the other thread');
      const r = run('', '--grade', 'wrong', '--grade-of', stray.id, '--track', 'b');
      assert(r.status === 0 && jl().at(-1).questionId === qb.id && jl().at(-1).track === 'b', r.stderr + JSON.stringify(jl().at(-1)));
      const pend = learn('pending', 'cells');
      assert(pend.includes(qa.id) && !pend.includes(qb.id) && /thread b[^\n]*──\n\(no pending question\)/.test(pend), 'b\'s question closed, a\'s open again: ' + pend);
    } finally { learn('track', 'cells', 'close'); }
    // the learner's own messages: terms typed in lower case still open their cards
    const low = say({ kind: 'ask', text: 'so dna polymerase works inside the nucleus' });
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const terms = await page.waitFor(`(() => { const t = [...document.querySelectorAll('[id="m-${low.id}"] .term')].map(x => x.dataset.term); return t.length ? t : null; })()`, { timeout: 6000 });
    assert(terms.includes('DNA polymerase') && terms.includes('nucleus'), 'lower-case term in the learner\'s message: ' + terms);
    assert(run('Noted.').status === 0, 'reply, so no unanswered message is left behind in this topic');
  });
  await test('a grade can be changed: bin/learn grade appends one that replaces it; the badge, resume and the stats show the new verdict, counted once; a correct grade whose note says wrong is refused', async () => {
    const say = entry => JSON.parse(execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); console.log(JSON.stringify(S.appendJournal('cells', [JSON.parse(process.argv[1])])[0]))`, JSON.stringify({ role: 'user', ...entry })], { env: ENV, encoding: 'utf8' }));
    const run = (input, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', ...a], { env: ENV, input, encoding: 'utf8' });
    const grade = (...a) => spawnSync(process.execPath, [BIN, 'grade', '--topic', 'cells', ...a], { env: ENV, encoding: 'utf8' });
    const jl = () => fs.readdirSync(path.join(HOME, 'topics/cells/journal')).sort().flatMap(f => fs.readFileSync(path.join(HOME, 'topics/cells/journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    const skill = JSON.parse(fs.readFileSync(path.join(HOME, 'topics/cells/topic.json'), 'utf8')).skills.flatMap(function leaves(s) { return s.children?.length ? s.children.flatMap(leaves) : [s]; })[0].id;
    assert(run('Where is it made?\n\n:::question\nWhere is the regrade protein made?\n:::', '--skill', skill).status === 0, 'question');
    const q = jl().filter(e => e.question).at(-1);
    const a = say({ kind: 'answer', text: 'in the nucleus, I mean the ribosome', replyTo: q.id });
    // "correct" with a note that says part of it was wrong: refused (12-01: two such badges)
    const bad = run('Right.', '--grade', 'correct', '--grade-skill', skill, '--note', 'Wrong detail: the nucleus');
    assert(bad.status === 1 && /not posted: the grade is correct but its note says "Wrong"/.test(bad.stderr) && jl().at(-1).id === a.id, 'correct + wrong note: ' + bad.stderr);
    assert(run('Right.', '--grade', 'correct', '--grade-skill', skill, '--note', 'nothing wrong: the nucleus was a slip').status === 0, 'a note that says nothing is wrong passes');
    const g0 = jl().find(e => e.kind === 'grade' && e.target === a.id);
    assert(g0 && !g0.regrades, 'first grade: ' + JSON.stringify(g0));
    // the refusals
    for (const [args, re] of [[[a.id, 'partial'], /--note is required/], [[a.id, 'meh', '--note', 'x'], /verdict is one of correct\|partial\|wrong\|skipped/], [[a.id, 'correct', '--note', 'x'], /graded correct already/],
      [[q.id, 'partial', '--note', 'x'], /has no grade yet: grade it with post --grade partial --grade-of/], [[g0.id, 'partial', '--note', 'x'], /is a grade entry; name the answer/], [[a.id, 'correct', '--skill', skill, '--note', 'it was incorrect'], /graded correct already|its note says "incorrect"/], [[a.id, 'partial', '--bogus', '--note', 'x'], /unknown option --bogus/]]) {
      const r = grade(...args);
      assert(r.status === 1 && re.test(r.stderr), `grade ${args.join(' ')}: ${r.status} ${r.stderr}`);
    }
    const r = grade(a.id, 'partial', '--note', 'the learner said the nucleus was meant, not a slip');
    const g1 = jl().at(-1);
    assert(r.status === 0 && /grade of \S+ changed: correct → partial/.test(r.stdout) && g1.kind === 'grade' && g1.target === a.id && g1.regrades === g0.id && g1.verdict === 'partial' && g1.skill === skill && g1.questionId === q.id, r.stdout + r.stderr + JSON.stringify(g1));
    // one grade per message, as it stands
    const { finalGrades } = await import(path.join(CODE, 'web/js/journal.js'));
    const fin = finalGrades(jl()), mine = fin.filter(g => g.target === a.id);
    assert(mine.length === 1 && mine[0].verdict === 'partial' && mine[0].id === g0.id && mine[0].ts === g0.ts && mine[0].regraded?.from === 'correct', JSON.stringify(mine));
    const res = learn('resume', 'cells');
    assert(res.includes(`[grade changed] partial on ${a.id}`), 'resume: ' + res.slice(-1500));
    assert(/no pending question/.test(learn('pending', 'cells')), 'the question stays closed');
    // the UI: the badge on the answer, the stats' count, the skill panel's history
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const badge = await page.waitFor(`(() => { const b = document.querySelector('[id="m-${a.id}"] .badge[class*="verdict-"]'); return b && JSON.stringify({ cls: b.className, title: b.title }); })()`, { timeout: 6000 });
    assert(/verdict-partial/.test(badge) && /Changed from ✓ Correct: the learner said/.test(badge), 'badge: ' + badge);
    await page.nav(`${BASE}/#/cells/stats`, 1200);
    const want = fin.filter(g => !g.meta), tileText = await page.waitFor(`[...document.querySelectorAll('.tile')].find(t => /Graded checks/i.test(t.textContent))?.querySelector('.tile-value span')?.textContent`, { timeout: 5000 });
    assert(tileText === `${want.filter(g => g.verdict === 'correct').length}/${want.length}`, `stats tile ${tileText}, want ${want.length} grades`);
    assert(run('Noted.').status === 0, 'reply, so no unanswered message is left behind in this topic');
  });
  await test('terms in the learner\'s messages: capitals don\'t count where that is safe (names, plain acronyms), and do where a word would match', async () => {
    const { termMatcher } = await import(path.join(CODE, 'web/js/terms.js'));
    const G = ['DNA', 'Golgi apparatus', 'TIM', 'ZeRO', 'A site', 'W_K'].map(term => ({ term, aliases: term === 'Golgi apparatus' ? ['Golgi'] : [] }));
    const found = (text, o) => termMatcher(G, o).find(text).map(h => h.text).join();
    assert(found('the golgi and dna, DNAs too') === 'DNAs', 'strict (the tutor\'s text): ' + found('the golgi and dna, DNAs too'));
    assert(found('the golgi and dna, DNAs too', { loose: true }) === 'golgi,dna,DNAs', 'loose: ' + found('the golgi and dna, DNAs too', { loose: true }));
    assert(found('three times zero on a site with w_k', { loose: true }) === '', 'words that only look like terms: ' + found('three times zero on a site with w_k', { loose: true }));
  });
  await test('a term\'s name in the learner\'s language (native:): its own field, shown apart from the definition with the language from config, found when typed, never linked in the tutor\'s text', async () => {
    setConfig({ nativeLanguage: 'Esperanto' });
    const gp = path.join(HOME, 'topics/demo/glossary.md'), before = fs.readFileSync(gp, 'utf8');
    try {
      learn('term', 'add', '--topic', 'demo', 'heart chamber', '--short', 'A hollow part of the heart that fills and empties.', '--native', 'kormuro (ventriklo)', '--skill', '1.1');
      assert(/^## heart chamber\nnative: kormuro \(ventriklo\)\nskill: 1\.1\nA hollow/m.test(fs.readFileSync(gp, 'utf8')), 'written as a native: line');
      const t = await api('/api/topic/demo'), g = t.glossary.find(x => x.term === 'heart chamber');
      assert(t.nativeLanguage === 'Esperanto' && g.native === 'kormuro (ventriklo)' && /^A hollow part/.test(g.short), JSON.stringify([t.nativeLanguage, g]));
      assert(/^## heart chamber\nnative: kormuro/.test(learn('term', 'show', '--topic', 'demo', 'Ventriklo')), 'term show by the native name');
      assert(/Names in the learner's language \(Esperanto\): 1 of \d+ terms/.test(learn('resume', 'demo')), 'resume tells the tutor about the field');
      // a definition that still ends with the name is pointed out
      fs.appendFileSync(gp, '\n## zz tail\nskill: 1.1\nSomething. Esperanto: io.\n');
      const chk = learn('check', 'demo');
      assert(/glossary "zz tail": the definition ends with the name in Esperanto/.test(chk) && !/heart chamber/.test(chk), chk);
      fs.writeFileSync(gp, fs.readFileSync(gp, 'utf8').replace(/\n## zz tail[\s\S]*$/, ''));
      const { termMatcher, rankTerms, findTerm } = await import(path.join(CODE, 'web/js/terms.js'));
      const found = (text, o) => termMatcher(t.glossary, o).find(text).map(h => h.text + '>' + h.entry.term).join();
      assert(found('the Kormuro fills, the ventriklo too', { loose: true }) === 'Kormuro>heart chamber,ventriklo>heart chamber', 'the learner\'s text: ' + found('the Kormuro fills, the ventriklo too', { loose: true }));
      assert(found('the kormuro fills') === '', 'the tutor\'s text: ' + found('the kormuro fills'));
      assert(rankTerms(t.glossary, 'kormu')[0]?.t.term === 'heart chamber' && findTerm(t.glossary, 'token').term === 'token', 'filter and lookup');
      // the UI: the term page's head, the hover card (asked for by the native name), the suggestions while typing
      await page.nav(`${BASE}/#/demo/wiki/term/heart%20chamber`, 1200);
      const head = await page.waitFor(`document.querySelector('.term-native .native-name')?.innerText`, { timeout: 4000 });
      assert(/Esperanto/i.test(head) && /kormuro \(ventriklo\)/.test(head), 'term page head: ' + head);
      assert(await page.eval(`!document.querySelector('.def').textContent.includes('kormuro')`), 'the definition stays clean');
      await page.eval(`document.querySelector('.title-block').insertAdjacentHTML('beforeend', '<button class="ref ref-term" data-ref="term" data-id="kormuro" id="zz-nat">card</button>')`);
      await page.hover('#zz-nat', 700);
      const card = await page.waitFor(`(() => { const c = document.querySelector('.hovercard.on'); const n = c?.querySelector('.hc-head .native-name'); return n && JSON.stringify({ native: n.textContent, title: n.title, body: c.querySelector('.hc-body').textContent }); })()`, { timeout: 3000 });
      assert(/"native":"kormuro \(ventriklo\)"/.test(card) && /Its name in Esperanto/.test(card) && !/kormuro/.test(JSON.parse(card).body), card);
      await page.shot('term-native');
      await page.mouse('mouseMoved', 5, 5); await sleep(500);
    } finally { fs.writeFileSync(gp, before); setConfig(); }
  });
  await test('a name taken apart (#291): roots, hook and local lines set by term add and term set, shown apart from the definition, grouped by shared root under Names, found when typed; a term without them is as before', async () => {
    const { parseRoots, rootKey, byRoots } = await import(path.join(CODE, 'web/js/terms.js'));
    assert(JSON.stringify(parseRoots('thermo = heat (Greek therme, warmth); meter = measure, gauge')) === JSON.stringify([{ part: 'thermo', meaning: 'heat', origin: 'Greek therme, warmth' }, { part: 'meter', meaning: 'measure, gauge', origin: '' }]), JSON.stringify(parseRoots('thermo = heat (Greek therme, warmth); meter = measure, gauge')));
    { const r = parseRoots('gear = wheel (Latin gerere; cf. gerund, rota = wheel); box = case'); assert(r.length === 2 && r[0].origin === 'Latin gerere; cf. gerund, rota = wheel' && r[1].part === 'box', 'brackets are not split: ' + JSON.stringify(r)); }
    assert(parseRoots('a = x, b = y').length === 2 && parseRoots('just words')[0].part === '' && !parseRoots(null).length, 'commas, no "=", nothing');
    assert(rootKey('-aemia') === rootKey('emia') && rootKey('angio-') === rootKey('angi') && rootKey('geo') === 'geo', 'spellings of a root');
    const gp = path.join(HOME, 'topics/demo/glossary.md'), before = fs.readFileSync(gp, 'utf8');
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { env: ENV, encoding: 'utf8' });
    try {
      await page.eval(`localStorage.removeItem('learn:glossaryRole'); localStorage.removeItem('learn:glossarySort'); localStorage.removeItem('learn:glossaryOthers')`);
      await page.nav(`${BASE}/#/demo/wiki/term/token`, 900);
      await page.waitFor(`document.querySelector('.sheet .title-block')`, { timeout: 4000 });
      assert(await page.eval(`!document.querySelector('.name-row, .name-rows, .roots')`), 'a term without the lines shows nothing new');
      learn('term', 'add', 'demo', 'thermometer', '--short', 'A device that reads how hot a thing is.', '--skill', '1.1', '--roots', 'thermo = heat (Greek therme); meter = measure', '--hook', 'the **red** line climbs', '--local', 'sold as\n"Termo"');
      assert(/^## thermometer\nroots: thermo = heat \(Greek therme\); meter = measure\nhook: the \*\*red\*\* line climbs\nlocal: sold as "Termo"\nskill: 1\.1\nA device/m.test(fs.readFileSync(gp, 'utf8')), 'term add writes the lines');
      learn('term', 'add', 'demo', 'barometer', '--short', 'A device that reads the weight of the air.', '--roots', 'baro- = weight; -meter = measure');
      // one line on a term that exists, the rest of the file as it was; "" takes it out
      const was = fs.readFileSync(gp, 'utf8');
      assert(/"softmax": set hook/.test(learn('term', 'set', 'demo', 'soft-max', '--hook', 'a soft pick of the biggest')), 'term set by an alias');
      const now = fs.readFileSync(gp, 'utf8');
      assert(now.replace('hook: a soft pick of the biggest\n', '') === was, 'only that line is new');
      assert(/"softmax": set hook/.test(learn('term', 'add', 'demo', 'softmax', '--hook', 'the biggest, softly')) && fs.readFileSync(gp, 'utf8') === now.replace('a soft pick of the biggest', 'the biggest, softly'), 'term add without --short on a term that exists does the same');
      const no = run('term', 'set', 'demo', 'softmax', '--hook', 'x', '--short', 'y');
      assert(no.status !== 0 && /Nothing was changed/.test(no.stderr) && !/^hook: x$/m.test(fs.readFileSync(gp, 'utf8')), 'other fields are refused, not dropped: ' + no.stderr);
      learn('term', 'set', 'demo', 'softmax', '--hook', '');
      assert(fs.readFileSync(gp, 'utf8') === was, 'an empty value takes the line out');
      learn('term', 'set', 'demo', 'softmax', '--hook', 'the biggest, softly');
      assert(/^hook: the biggest, softly$/m.test(learn('term', 'show', 'demo', 'softmax')) && /^demo: ok\b/m.test(learn('check', 'demo')) && !/"softmax"/.test(learn('check', 'demo')), 'term show, check');
      const G = (await api('/api/topic/demo')).glossary;
      const groups = byRoots(G).map(x => `${x.kind}:${x.part || ''}:${x.meaning || ''}:${x.terms.map(t => t.term)}`);
      assert(groups.length === 2 && /^root:-?meter:measure:/.test(groups[0]) && groups[1] === 'hook:::softmax', JSON.stringify(groups));
      // the term page: a group of its own, the definition clean, the other name with the root
      await page.nav(`${BASE}/#/demo/wiki/term/thermometer`, 900);
      const rows = await page.waitFor(`(() => { const r = [...document.querySelectorAll('.sheet .name-rows .name-row')].map(x => x.innerText.replace(/\\s+/g, ' ')); return r.length && r.join(' | '); })()`, { timeout: 4000 });
      assert(/thermo heat \(Greek therme\) meter measure/.test(rows) && /the red line climbs/.test(rows) && /sold as "Termo"/.test(rows) && /barometer/.test(rows), rows);
      assert(await page.eval(`!/Greek|climbs|Termo/.test(document.querySelector('.sheet .def').textContent)`), 'the definition stays clean');
      await page.shot('term-roots');
      // the hover card
      await page.eval(`document.querySelector('.title-block').insertAdjacentHTML('beforeend', '<button class="ref ref-term" data-ref="term" data-id="thermometer" id="zz-root">card</button>')`);
      await page.hover('#zz-root', 700);
      const card = await page.waitFor(`document.querySelector('.hovercard.on .hc-name')?.innerText`, { timeout: 3000 });
      assert(/thermo/.test(card) && /heat/.test(card) && /climbs/.test(card), card);
      await page.shot('term-roots-card');
      await page.mouse('mouseMoved', 5, 5); await sleep(500);
      // the wiki's glossary: Names, grouped by shared root; typing finds by a meaning
      await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
      await page.waitFor(`document.querySelector('.sheet .gl-role [data-role="names"]')`, { timeout: 4000 });
      await page.click('.sheet .gl-role [data-role="names"]');
      const seen = await page.eval(`[...document.querySelectorAll('.sheet .gl-letter, .sheet .gl-row .gl-name')].map(x => x.classList.contains('gl-letter') ? '#' + x.textContent : [...x.childNodes].find(n => n.nodeType === 3).textContent.trim()).join()`);
      assert(/^#-?meter = measure,barometer,thermometer,#Memory hooks,softmax$/.test(seen), seen);
      await page.shot('glossary-names');
      // a phone, with every filter there is: nothing scrolls sideways
      learn('term', 'set', 'demo', 'softmax', '--context');
      await api('/api/star', { topic: 'demo', term: 'token', on: true });
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
      await page.waitFor(`document.documentElement.classList.contains('phone') && document.querySelectorAll('.sheet .gl-role button').length === 5`, { timeout: 4000 });
      await page.shot('glossary-names-phone');
      const wide = await page.eval(`(() => { const s = document.querySelector('.sheet .gl-role').getBoundingClientRect(), q = document.querySelector('.sheet .gl-filter input').getBoundingClientRect(); return { right: s.right, q: q.width, doc: document.documentElement.scrollWidth, w: document.querySelector('.sheet').getBoundingClientRect().right }; })()`);
      assert(wide.right <= wide.w - 8 && wide.doc <= 390 && wide.q > 120, 'phone: ' + JSON.stringify(wide));
      await page.size(1400, 900);
      await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
      await page.waitFor(`document.querySelector('.sheet .gl-filter input')`, { timeout: 4000 });
      await page.eval(`(() => { const q = document.querySelector('.sheet .gl-filter input'); q.value = 'therme'; q.dispatchEvent(new Event('input')); })()`);
      assert(await page.eval(`[...document.querySelectorAll('.sheet .gl-row .gl-name')].map(x => x.textContent).join()`).then(x => /thermometer/.test(x) && !/softmax|barometer/.test(x)), 'found by what a root means');
    } finally { fs.writeFileSync(gp, before); fs.rmSync(path.join(HOME, 'topics/demo/starred.json'), { force: true }); await page.size(1400, 900); await page.eval(`localStorage.removeItem('learn:glossaryRole')`); }
  });
  await test('post refuses links to grade entries and unknown skills; --expect stores the rubric', async () => {
    const grade = journal().find(e => e.kind === 'grade');
    const bad = (() => { try { execFileSync(process.execPath, [BIN, 'post', '--topic', 'demo'], { env: ENV, stdio: 'pipe', input: `see [this](msg:${grade.id})`, encoding: 'utf8' }); return ''; } catch (e) { return String(e.stderr); } })();
    assert(/grade entry/.test(bad) && /not posted/.test(bad), bad);
    assert(!journal().some(e => e.text === `see [this](msg:${grade.id})`), 'was posted anyway');
    execFileSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--skill', '4.2', '--expect', 'heads split d_model'], { env: ENV, stdio: 'pipe', input: 'Rubric test.\n\n:::question\nWhy several heads?\n:::', encoding: 'utf8' });
    const q = journal().at(-1);
    assert(q.question && q.expect === 'heads split d_model', JSON.stringify(q));
    assert(/Good answer needs: heads split d_model/.test(learn('pending', 'demo')), 'pending shows rubric');
  });
  await test('skill panel shows needs, unlocks and the tutor’s notes', async () => {
    await page.nav(`${BASE}/#/demo/tree/4.3`, 1200);
    await page.waitFor(`document.querySelector('#dock .deps')`, { timeout: 3000 });
    const t = await page.eval(`document.querySelector('#dock').innerText`);
    assert(/needs/i.test(t) && /unlocks/i.test(t) && /4\.4/.test(t) && /Why the mask/.test(t), t.slice(0, 400));
  });
  await test('skill tree: a deep tree packs into branch panels that fit; Tiers / Branches toggle', async () => {
    // synthetic 10 branches × 4 skills, chained across branches: 40 tiers deep in the Tiers layout
    const tj = path.join(HOME, 'topics/cells/topic.json'), orig = fs.readFileSync(tj, 'utf8');
    const skills = Array.from({ length: 10 }, (_, b) => ({ id: String(b + 1), name: `Branch ${b + 1}`, children: Array.from({ length: 4 }, (_, i) => ({
      id: `${b + 1}.${i + 1}`, name: `Skill ${b + 1}.${i + 1}`, level: (b + i) % 5,
      needs: i ? [`${b + 1}.${i}`, ...(i === 2 && b ? [`${b}.3`, 'maths'] : [])] : b ? [`${b}.4`] : ['maths'] })) }));
    fs.writeFileSync(tj, JSON.stringify({ ...JSON.parse(orig), skills, foundations: [{ id: 'maths', name: 'Maths', level: 2 }] }, null, 2));
    try {
      await page.eval(`localStorage.removeItem('learn:treeLayout'); localStorage.removeItem('learn:treeZoomBranches')`);
      await page.nav(`${BASE}/#/cells/tree`, 1200);
      await page.waitFor(`document.querySelectorAll('.tree-node').length === 41`, { timeout: 5000 });
      const st = await page.eval(`(() => { const s = document.querySelector('.tree-stage'), b = document.querySelector('.tree-body');
        return { mode: [...s.classList].find(c => c.startsWith('mode-')), on: document.querySelector('.tree-mode .on')?.dataset.mode,
          panels: document.querySelectorAll('.tree-lane').length, cols: new Set([...document.querySelectorAll('.tree-lane')].map(l => l.style.left)).size,
          zoom: document.querySelector('#treeZoomLvl').textContent, chips: document.querySelectorAll('.tree-x').length,
          hidden: [...document.querySelectorAll('.tree-edge.x')].every(e => getComputedStyle(e).opacity === '0'),
          fits: s.getBoundingClientRect().width <= b.clientWidth + 1 }; })()`);
      assert(st.mode === 'mode-branches' && st.on === 'branches', 'deep tree defaults to branches: ' + JSON.stringify(st));
      assert(st.panels === 11 && st.cols >= 3, 'packed into columns: ' + JSON.stringify(st));
      assert(parseInt(st.zoom) >= 60 && st.fits, 'readable and fits the width: ' + JSON.stringify(st));
      assert(st.chips > 10 && st.hidden, 'cross-branch links are chips, edges hidden: ' + JSON.stringify(st));
      await page.shot('tree-branches-deep');
      await page.eval(`document.querySelector('.tree-node[data-id="5.3"]').dispatchEvent(new MouseEvent('mouseenter'))`);
      await page.waitFor(`[...document.querySelectorAll('.tree-edge.x.up')].filter(e => getComputedStyle(e).opacity === '1').length >= 2`, { timeout: 2000 });
      await page.shot('tree-branches-hover');
      await page.eval(`document.querySelector('.tree-node[data-id="5.3"]').dispatchEvent(new MouseEvent('mouseleave'))`);
      await page.eval(`document.querySelector('.tree-mode [data-mode="tiers"]').click()`);
      await page.waitFor(`document.querySelector('.tree-stage.mode-tiers') && document.querySelectorAll('.tree-lane').length === 41`, { timeout: 3000 });
      assert(await page.eval(`JSON.parse(localStorage['learn:treeLayout'])`) === 'tiers', 'choice remembered');
      await page.eval(`document.querySelector('.tree-mode [data-mode="branches"]').click()`);
      await page.waitFor(`document.querySelector('.tree-stage.mode-branches')`, { timeout: 3000 });
      await page.eval(`localStorage.removeItem('learn:treeLayout')`);
    } finally { fs.writeFileSync(tj, orig); }
  });
  await test('UI code change: reload waits while the learner is active, keeps the draft', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 1000);
    await page.click('#composer .mode-ask');
    await page.eval(`document.querySelector('#askBox').focus()`); await page.type('half-typed');
    const css = path.join(CODE, 'web', 'tree.css');
    fs.appendFileSync(css, '\n');
    await page.waitFor(`!document.querySelector('#reloadBtn').hidden`, { timeout: 4000 });
    fs.writeFileSync(css, fs.readFileSync(css, 'utf8').replace(/\n$/, ''));
    // the restore is a change too: let its signal reach this page before it reloads, or it reaches
    // the new one and leaves a reload pending that fires after 90 s of no input, in a later test
    await sleep(900);
    assert(await page.eval(`document.querySelector('#askBox').value === 'half-typed'`), 'page reloaded under the learner');
    await page.click('#reloadBtn');
    await page.waitFor(`document.querySelector('#askBox')?.value === 'half-typed' && document.querySelector('#reloadBtn').hidden`, { timeout: 4000 });
    await sleep(900);
    assert(await page.eval(`document.querySelector('#reloadBtn').hidden`), 'a reload left pending on the new page (it fires after 90 s idle, in a later test)');
    await page.eval(`document.querySelector('#askBox').value = ''; localStorage['learn:draft:ask:demo'] = '""'`);
  });
  await test('a page that reloads itself into new code loses nothing typed: hidden or not it waits for an open popover, a text no store has and a full store; a saved draft or a focused checkbox does not hold it; and it is no sign of the learner', async () => {
    const away = hidden => page.eval(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${hidden} }); document.dispatchEvent(new Event('visibilitychange')); })()`);
    const css = path.join(CODE, 'web', 'tree.css'), before = fs.readFileSync(css, 'utf8');
    const stays = async why => { await away(true); await sleep(700); assert(await page.eval(`window.__here === 1`), 'reloaded: ' + why); await away(false); };
    try {
      await page.nav(`${BASE}/#/demo/learn`, 1000);
      await page.click('#composer .mode-ask'); await page.eval(`window.__here = 1; document.querySelector('#askBox').focus()`);
      // the store refuses to save what is typed (full): it is only on this page
      await page.eval(`window.__set = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new Error('full'); }`);
      await page.type('only on this page');
      fs.appendFileSync(css, '\n'); await page.waitFor(`!document.querySelector('#reloadBtn').hidden`, { timeout: 4000 });
      fs.writeFileSync(css, before); await sleep(900);
      await stays('a text that could not be saved');
      await page.eval(`Storage.prototype.setItem = window.__set`); await page.type(', now saved');
      // a box that saves nowhere, and a popover
      await page.eval(`document.body.append(Object.assign(document.createElement('textarea'), { id: 'loose' })); document.querySelector('#loose').focus()`); await page.type('half a thought');
      await stays('a box without a draft'); await page.eval(`document.querySelector('#loose').remove()`);
      await page.eval(`document.body.append(Object.assign(document.createElement('div'), { className: 'popover', id: 'loosePop' }))`);
      await stays('an open popover'); await page.eval(`document.querySelector('#loosePop').remove()`);
      // what holds a page in view: a text in the box they are in, not a checkbox or an empty box
      const writing = el => page.eval(`import('/js/unsaved.js').then(m => { const x = document.body.appendChild(${el}); x.focus(); const r = m.writing(); x.remove(); return r; })`);
      assert(await writing(`Object.assign(document.createElement('textarea'), { value: 'x' })`) === true && await writing(`document.createElement('textarea')`) === false
        && await writing(`Object.assign(document.createElement('input'), { type: 'checkbox', checked: true })`) === false && await writing(`Object.assign(document.createElement('input'), { type: 'range' })`) === false, 'text, not a control');
      // a draft that is saved: the hidden page reloads, and it is there
      await away(true); await page.waitFor(`window.__here !== 1 && document.querySelector('#askBox')?.value === 'only on this page, now saved'`, { timeout: 6000 });
      // the page looked for drafts by itself, and says so, also when it puts the caret in a box
      const asked = () => page.eval(`performance.getEntriesByType('resource').map(x => x.name).filter(x => /api\\/drafts\\?/.test(x))`);
      assert(/[?&]page=1/.test((await asked())[0]), 'the first look after a reload of its own: ' + await asked());
      await page.eval(`document.querySelector('#askBox').blur(); document.querySelector('#askBox').focus(); import('/js/drafts.js').then(m => m.pull())`); await sleep(400);
      assert(/[?&]page=1/.test((await asked()).at(-1)), 'a caret put there by the page: ' + await asked());
      await page.key('Shift'); await page.eval(`import('/js/drafts.js').then(m => m.pull())`); await sleep(400);
      assert(!/[?&]page=1/.test((await asked()).at(-1)), 'a key is the learner: ' + await asked());
    } finally { fs.writeFileSync(css, before); await sleep(900); await page.eval(`localStorage['learn:draft:ask:demo'] = '""'`); await page.nav(`${BASE}/#/demo/learn`, 900); }
  });
  await test('waiting on you: the away button counts the agents\' decisions and what only the learner can fix, and opens their page; Yes with a line answers one (questions.md and the feedback item); Not now takes one out of the count; Done closes a fix; the gear keeps only its update dot', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    assert(await page.eval(`!document.querySelector('#waitMark') && !document.querySelector('#systemBtn .badge-n')`), 'no count while nothing waits');
    const item = Number(learn('feedback', 'Synthetic: the skill tree could be printed').match(/#(\d+)/)[1]);
    execFileSync(process.execPath, [BIN, 'ask-learner', 'The skill tree gets a **Print** button, like the wiki pages; nothing else changes. I recommend yes: it is one small button.', '--item', String(item)], { env: { ...ENV, LEARN_JOB: 'builder' }, encoding: 'utf8' });
    execFileSync(process.execPath, [BIN, 'ask-learner', 'Shorter recaps after a break of a day or more? I recommend yes: the long ones went unread.'], { env: { ...ENV, LEARN_JOB: 'reviewer' }, encoding: 'utf8' });
    execFileSync(process.execPath, [BIN, 'needs-you', 'Pictures cannot be downloaded: the proxy refuses. In a terminal: `export HTTPS_PROXY=…`, then start `bin/learn` again.'], { env: { ...ENV, LEARN_JOB: 'visuals' }, encoding: 'utf8' });
    await page.waitFor(`document.querySelector('#waitMark')?.textContent === '3' && /3 things wait for you/.test(document.querySelector('#awayBtn').title) && !document.querySelector('#systemBtn .badge-n')`, { timeout: 5000 });
    await page.shot('waiting-toolbar');
    // the button opens the page (not the popover) while something waits
    await page.click('#awayBtn');
    await page.waitFor(`location.hash === '#/demo/waiting' && document.querySelectorAll('.wt-ask').length === 2 && document.querySelector('.wt-need') && !document.querySelector('.away-pop')`, { timeout: 4000 });
    const row = re => `[...document.querySelectorAll('.wt-ask')].find(e => ${re}.test(e.innerText))`;
    const printN = await page.eval(`${row('/Print/')}.dataset.n`), recapN = await page.eval(`${row('/Shorter recaps/')}.dataset.n`);
    assert(/from the agent that builds the app/.test(await page.eval(`${row('/Print/')}.innerText`)) && await page.eval(`!!${row('/Print/')}.querySelector('.wt-about')`) && !(await page.eval(`!!${row('/Shorter/')}.querySelector('.wt-about')`)), 'who asked, and what it is about when it is about a request');
    assert(/Pictures cannot be downloaded[\s\S]*from the visuals agent/.test(await page.eval(`document.querySelector('.wt-need').innerText`)), 'the fix and who left it');
    await page.shot('waiting');
    await page.dark(false); await sleep(250); await page.shot('waiting-light'); await page.dark(true);
    // narrow: a small window with the side panels closed, and the centre squeezed by both panels open
    const docked = await page.eval(`document.body.classList.contains('dock-open')`), lefted = await page.eval(`!document.body.classList.contains('left-closed')`);
    if (docked) await page.click('#dockBtn');
    if (lefted) await page.click('#leftToggle');
    await page.size(560, 900); await sleep(300); await page.shot('waiting-narrow');
    const fits = `(() => { const p = document.querySelector('.wt-page').getBoundingClientRect(); return [...document.querySelectorAll('.wt-acts .btn, .wt-line')].every(b => { const r = b.getBoundingClientRect(); return r.right <= p.right + 1 && r.left >= p.left - 1 && r.width > 20; }); })()`;
    assert(await page.eval(fits), 'the buttons fit a narrow window');
    // (opened again at the desktop's width: under 600px the panels are a phone's overlays, one at a time)
    await page.size(1100, 800); await sleep(300);
    if (docked) await page.click('#dockBtn');
    if (lefted) await page.click('#leftToggle');
    await sleep(200); await page.shot('waiting-squeezed');
    assert(await page.eval(fits), 'the buttons fit between both side panels');
    await page.size(1400, 900); await sleep(200);
    // a line typed survives a redraw (an agent adds something meanwhile), and the focus stays in it
    await page.eval(`${row('/Print/')}.querySelector('.wt-line').focus()`);
    await page.type('only for the tree');
    execFileSync(process.execPath, [BIN, 'needs-you', 'A second synthetic thing to fix.'], { env: ENV, encoding: 'utf8' });
    await page.waitFor(`document.querySelectorAll('.wt-need').length === 2 && document.querySelector('#waitMark')?.textContent === '4'`, { timeout: 4000 });
    assert(await page.eval(`document.activeElement?.classList.contains('wt-line') && document.activeElement.value === 'only for the tree'`), 'the line and the focus were kept');
    // an answer longer than a line: the box grows with it and all of it is kept (a learner's answer
    // stopped at the old 600-character cap, 2026-12-03)
    const h0 = await page.eval(`document.activeElement.offsetHeight`);
    await page.eval(`(() => { const t = document.activeElement; t.value += '\\n' + ' and more'.repeat(80); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    assert(await page.eval(`document.activeElement.offsetHeight`) > h0 + 20, 'the answer box grows with a long answer');
    // Yes with the line: closed in questions.md, written on the feedback item, gone from the count
    await page.click(`.wt-ask[data-n="${printN}"] .wt-yes`);
    await page.waitFor(`document.querySelectorAll('.wt-ask').length === 1 && document.querySelector('#waitMark')?.textContent === '3'`, { timeout: 4000 });
    const qs = fs.readFileSync(path.join(HOME, 'questions.md'), 'utf8');
    assert(/^- \[x\] \d{4}-\d\d-\d\d \(builder, #\d+\): The skill tree gets .* → \d{4}-\d\d-\d\d yes \(learner\): only for the tree \/( and more){80}$/m.test(qs), qs);
    const fl = fs.readFileSync(path.join(HOME, 'feedback.md'), 'utf8').split('\n')[item - 1];
    assert(new RegExp(`^- \\[ \\] .*Synthetic: the skill tree could be printed → learner, \\d{4}-\\d\\d-\\d\\d: yes: only for the tree /( and more){80} \\(decision ${printN}\\)$`).test(fl), 'on the feedback item: ' + fl);
    const snap = learn('away', '--snapshot');
    assert(new RegExp(`- ${printN}\\. answered YES [\\d-]+: "only for the tree /( and more){80}" \\(about feedback #${item}\\)`).test(snap), 'the next run is told: ' + snap.slice(snap.indexOf('## Decisions'), snap.indexOf('## Decisions') + 600));
    // Not now: still open (and on the page, put off), out of the count
    await page.click(`.wt-ask[data-n="${recapN}"] .wt-later`);
    await page.waitFor(`document.querySelector('#waitMark')?.textContent === '2' && document.querySelector('.wt-ask.later') && /put off until/.test(document.querySelector('.wt-ask.later').innerText) && !document.querySelector('.wt-ask.later .wt-later')`, { timeout: 4000 });
    assert(/^- \[ \] .*Shorter recaps.* → \d{4}-\d\d-\d\d not now \(learner\)$/m.test(fs.readFileSync(path.join(HOME, 'questions.md'), 'utf8')) && /put off by the learner until/.test(learn('ask-learner')), 'still open, put off');
    // a fix: Done
    await page.click('.wt-need .btn-primary');
    await page.waitFor(`document.querySelectorAll('.wt-need').length === 1 && document.querySelector('#waitMark')?.textContent === '1'`, { timeout: 4000 });
    assert(/^- \[x\] .*Pictures cannot be downloaded.* → \d{4}-\d\d-\d\d done \(learner\)$/m.test(fs.readFileSync(path.join(HOME, 'needs-you.md'), 'utf8')), 'the file says the learner did it');
    assert(/done \d{4}-\d\d-\d\d \(learner\), was: Pictures/.test(learn('away', '--snapshot')), 'the agents are told');
    // Status: a line to the page, not a second list; the gear carries no count
    await page.click('#systemBtn');
    await page.click('#tellTab-status');
    await page.waitFor(`/One thing waits for you/.test(document.querySelector('#sysWaiting')?.innerText || '') && !document.querySelector('.tab-n') && !document.querySelector('.wt-need')`, { timeout: 4000 });
    await page.click('#sysWaiting');
    await page.waitFor(`location.hash === '#/demo/waiting'`, { timeout: 3000 });
    // the last fix dismissed: nothing counted; the put-off decision is still on the page and a line in the popover
    await page.click('.wt-need .wt-acts .btn:not(.btn-primary)');
    await page.waitFor(`!document.querySelector('#waitMark') && !document.querySelector('.wt-need') && document.querySelector('.wt-ask.later')`, { timeout: 4000 });
    await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.click('#awayBtn');
    await page.waitFor(`document.querySelector('.away-pop #awayWaiting') && /put off for now/.test(document.querySelector('#awayWaiting').innerText) && document.querySelector('#awayGo')`, { timeout: 4000 });
    assert(!/\bnull\b/.test(await page.eval(`document.querySelector('.away-pop').innerText`)), 'a stray "null" in the popover (an empty branch appended as text)');
    await page.shot('away-popover-put-off');
    await page.key('Escape');
    // refused: an answer for a decision that is not open
    await api('/api/asks/answer', { n: 999, how: 'yes' }).then(() => assert(false, 'answered a decision that is not there'), e => assert(/not open/.test(e.message), e.message));
    await api('/api/needs/close', { n: 99, how: 'done' }).then(() => assert(false, 'closed an item that is not there'), e => assert(/not open/.test(e.message), e.message));
    learn('ask-learner', '--done', recapN, 'test over');
    await page.waitFor(`!document.querySelector('#waitMark')`, { timeout: 3000 });
  });
  // #238: "why put yes no buttons here and describe them when you can put options to select
  // directly on the buttons", and a typed line wanted a send of its own
  await test('waiting on you: a decision with --options shows its choices as the buttons (no Yes / No) and the pick is written like an answer; Send sends a typed line alone, closing the decision', async () => {
    const item = Number(learn('feedback', 'Synthetic: the tap options appear twice').match(/#(\d+)/)[1]);
    const bad = spawnSync(process.execPath, [BIN, 'ask-learner', 'x', '--options', 'Only one'], { env: ENV, encoding: 'utf8' });
    assert(bad.status !== 0 && /at least two choices/.test(bad.stderr), 'one option is refused: ' + bad.stderr);
    execFileSync(process.execPath, [BIN, 'ask-learner', 'The tap options show twice at the desk. I recommend showing them once, in the message.', '--item', String(item), '--options', 'Show once|Keep both'], { env: { ...ENV, LEARN_JOB: 'maintain' }, encoding: 'utf8' });
    execFileSync(process.execPath, [BIN, 'ask-learner', 'Synthetic: a longer pause before the recap? I recommend yes.'], { env: { ...ENV, LEARN_JOB: 'maintain' }, encoding: 'utf8' });
    assert(/\[options: Show once \| Keep both\]/.test(learn('ask-learner')), 'the list shows the options');
    await page.nav(`${BASE}/#/demo/waiting`, 900);
    const row = re => `[...document.querySelectorAll('.wt-ask')].find(e => ${re}.test(e.innerText))`;
    await page.waitFor(`document.querySelectorAll('.wt-ask').length === 2`, { timeout: 4000 });
    const optN = await page.eval(`${row('/tap options/')}.dataset.n`), plainN = await page.eval(`${row('/longer pause/')}.dataset.n`);
    assert(JSON.stringify(await page.eval(`[...${row('/tap options/')}.querySelectorAll('.wt-acts .btn')].map(b => b.textContent.trim())`)) === JSON.stringify(['Show once', 'Keep both', 'Not now']), 'its choices and Not now: ' + await page.eval(`${row('/tap options/')}.querySelector('.wt-acts').innerText`));
    assert(await page.eval(`!!${row('/longer pause/')}.querySelector('.wt-yes') && !!${row('/longer pause/')}.querySelector('.wt-no')`), 'no options: Yes / No as before');
    // Send: there, off until something is typed
    assert(await page.eval(`[...document.querySelectorAll('.wt-send')].every(b => b.disabled)`), 'Send is off with nothing typed');
    await page.shot('waiting-options');
    await page.size(390, 760); await sleep(300); await page.shot('waiting-options-phone');
    assert(await page.eval(`(() => { const w = innerWidth; return [...document.querySelectorAll('.wt-acts .btn, .wt-say .btn, .wt-line')].every(b => { const r = b.getBoundingClientRect(); return r.right <= w + 1 && r.left >= -1; }); })()`), 'the choices and Send fit a phone');
    await page.size(1400, 900); await sleep(200);
    // a pick with a line
    await page.eval(`${row('/tap options/')}.querySelector('.wt-line').focus()`);
    await page.type('the message is enough');
    await page.click(`.wt-ask[data-n="${optN}"] .wt-pick:nth-child(1)`);
    await page.waitFor(`document.querySelectorAll('.wt-ask').length === 1`, { timeout: 4000 });
    const qs = fs.readFileSync(path.join(HOME, 'questions.md'), 'utf8');
    assert(/^- \[x\] .*tap options show twice.* \[options: Show once \| Keep both\] → \d{4}-\d\d-\d\d picked "Show once" \(learner\): the message is enough$/m.test(qs), qs);
    const fl = fs.readFileSync(path.join(HOME, 'feedback.md'), 'utf8').split('\n')[item - 1];
    assert(new RegExp(`→ learner, \\d{4}-\\d\\d-\\d\\d: picked "Show once": the message is enough \\(decision ${optN}\\)$`).test(fl), 'on the feedback item: ' + fl);
    assert(new RegExp(`- ${optN}\\. answered: picked "Show once"`).test(learn('away', '--snapshot')), 'the next run is told the pick');
    // a line alone: Send (here with Ctrl+Enter, as the box offers)
    await page.eval(`${row('/longer pause/')}.querySelector('.wt-line').focus()`);
    await page.type('only after a week away');
    assert(await page.eval(`!${row('/longer pause/')}.querySelector('.wt-send').disabled`), 'Send is on once something is typed');
    // (AltGr+Enter, Ctrl+Alt to the page on Windows, is a Polish letter's key, not Send: util.js isSendKey)
    await page.key('Enter', { ctrl: true, alt: true }); await sleep(400);
    assert(await page.eval(`!!${row('/longer pause/')}`), 'AltGr+Enter sends nothing');
    await page.key('Enter', { ctrl: true });
    await page.waitFor(`!document.querySelector('.wt-ask') && !document.querySelector('#waitMark')`, { timeout: 4000 });
    assert(/^- \[x\] .*longer pause.* → \d{4}-\d\d-\d\d replied \(learner\): only after a week away$/m.test(fs.readFileSync(path.join(HOME, 'questions.md'), 'utf8')), 'replied in their words');
    await page.waitFor(`/in your words/.test(document.querySelector('.wt-done')?.textContent || '')`, { timeout: 3000 });
    // refused: a pick that isn't one of the choices, Yes on a decision with choices
    execFileSync(process.execPath, [BIN, 'ask-learner', 'Synthetic: A or B?', '--options', 'A|B'], { env: ENV, encoding: 'utf8' });
    const abN = Number(learn('ask-learner').match(/^(\d+)\. .*Synthetic: A or B\?/m)[1]);
    await api('/api/asks/answer', { n: abN, how: 'picked', pick: 'C' }).then(() => assert(false, 'picked a choice it does not have'), e => assert(/not one of its choices/.test(e.message), e.message));
    await api('/api/asks/answer', { n: abN, how: 'yes' }).then(() => assert(false, 'Yes on a decision with choices'), e => assert(/answered with its choices/.test(e.message), e.message));
    learn('ask-learner', '--done', String(abN), 'test over');
  });
  // #249: "on smaller screen ... the "I'm going away" button might end up outside screen and not possible to scroll down to it"
  await test("I'm going away: on a short desk window and on a phone the popover fits the screen, its body scrolls, and its button stays in view", async () => {
    const reports = path.join(HOME, 'reports'), made = [];
    fs.mkdirSync(reports, { recursive: true });
    // enough reports to make it long (removed after)
    for (let i = 1; i <= 8; i++) { const f = path.join(reports, `2026-01-0${i}-0900-maintain.md`); if (!fs.existsSync(f)) { fs.writeFileSync(f, `# Synthetic report ${i}\n\nNothing.\n`); made.push(f); } }
    const inView = `(() => { const p = document.querySelector('.away-pop'), g = document.querySelector('#awayGo'); if (!p || !g) return 'no popover or button'; const pr = p.getBoundingClientRect(), gr = g.getBoundingClientRect(), b = p.querySelector('.pop-b');
      return pr.bottom <= innerHeight + 1 && gr.bottom <= pr.bottom + 1 && gr.top >= pr.top && gr.bottom <= innerHeight && gr.right <= innerWidth + 1 && gr.left >= -1 ? (b.scrollHeight > b.clientHeight + 4 ? 'ok, scrolls' : 'ok') : JSON.stringify({ pop: [pr.top, pr.bottom], go: [gr.top, gr.bottom, gr.left, gr.right], h: innerHeight, w: innerWidth }); })()`;
    try {
      for (const [w, hgt, name] of [[1100, 430, 'away-popover-short'], [390, 600, 'away-popover-phone']]) {
        await page.size(w, hgt);
        await page.nav(`${BASE}/#/demo/learn`, 900);
        if (w < 600) await page.waitFor(`document.documentElement.classList.contains('phone')`, { timeout: 3000 });
        await page.click('#awayBtn');
        await page.waitFor(`document.querySelector('#awayGo') && document.querySelectorAll('.away-rep').length >= 8`, { timeout: 4000 });
        await sleep(200);
        await page.shot(name);
        const r = await page.eval(inView);
        assert(r === 'ok, scrolls', `${w}×${hgt}: the button is not in view, or the body does not scroll: ${r}`);
        // the last report is reachable by scrolling the body
        assert(await page.eval(`(() => { const b = document.querySelector('.away-pop .pop-b'); b.scrollTop = b.scrollHeight; const l = [...b.querySelectorAll('.away-rep')].pop().getBoundingClientRect(), br = b.getBoundingClientRect(); return l.bottom <= br.bottom + 1 && l.top >= br.top - 1; })()`), `${w}×${hgt}: the last report can be scrolled to`);
        await page.key('Escape');
      }
      // a window made shorter while it is open: it follows
      await page.size(1100, 800);
      await page.nav(`${BASE}/#/demo/learn`, 900);
      await page.click('#awayBtn'); await page.waitFor(`document.querySelector('#awayGo')`, { timeout: 4000 });
      await page.size(1100, 400); await sleep(400);
      assert(await page.eval(inView) === 'ok, scrolls', 'after the window got shorter: ' + await page.eval(inView));
      await page.key('Escape');
    } finally {
      for (const f of made) fs.rmSync(f, { force: true });
      await page.size(1400, 900);
    }
  });
  await test("I'm going away: one button starts one maintenance session, shown while it runs with its newest progress line live and its whole log a click away, then its report and log; it opens with what the system cost (signals); `away did` records delegated work; an open run comes next", async () => {
    await api('/api/feedback', { text: 'something for the builder', topic: 'demo', view: 'learn' });
    // a learner line that reads like a miss: the signals and the session's snapshot name it, with the message it answers
    const miss = await api('/api/send', { topic: 'demo', kind: 'ask', text: "sorry, I don't understand which table you mean?" });
    await until(() => learn('recent', '3', '--topic', 'demo').includes('fake'), 'the fake tutor replied', 8000).catch(() => {});
    const sig = learn('signals', 'demo', '--days', '1');
    assert(new RegExp(`${miss.id.replace('.', '\\.')}  "sorry, I don't understand which table you mean\\?"\\n      answers [\\d.-]+ \\(\\d+ words`).test(sig), sig);
    await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.click('#awayBtn');
    await page.waitFor(`document.querySelector('#awayGo') && document.querySelector('.away-waiting')`, { timeout: 3000 });
    assert(await page.eval(`!document.querySelector('.away-pop input[type=checkbox]') && !document.querySelector('.away-next')`), 'no job checkboxes, and no open run due yet');
    assert(/open feedback item/.test(await page.eval(`document.querySelector('.away-waiting').innerText`)), 'shows what is waiting');
    await page.shot('away-popover');
    fs.writeFileSync(path.join(HOME, 'state/fake-job-seconds'), '5');
    fs.writeFileSync(path.join(HOME, 'state/fake-job-did'), 'reviewer demo sessions read by a subagent');
    assert(/no background run is going/.test(learn('away', 'log', 'nothing runs')), 'away log without a run');
    await page.click('#awayGo');
    await page.waitFor(`/Maintenance/.test(document.querySelector('.away-run')?.innerText || '') && document.querySelector('.away-doing')`, { timeout: 12000 });
    // the newest line of the progress log, live, with its age: the fake's own line (`away log`) comes last before it lingers
    await page.waitFor(`/Merged the fake branch/.test(document.querySelector('#awayLive .away-live-t')?.textContent || '')`, { timeout: 8000 });
    assert(await page.eval(`document.querySelector('#awayLive .away-live-role').textContent === 'maintain' && /\\d\\d:\\d\\d · (just now|\\d+ s ago)/.test(document.querySelector('#awayLive .away-age').textContent)`), 'live line: ' + await page.eval(`document.querySelector('#awayLive').innerText`));
    await page.shot('away-running');
    await page.dark(false); await sleep(200); await page.shot('away-running-light'); await page.dark(true);
    // the whole log in the dock, while it runs: one line per step, a subagent's under its description, no command bodies
    await page.click('#awayLogSide');
    await page.waitFor(`document.querySelectorAll('#jobLog .jl-line').length >= 6`, { timeout: 4000 });
    const live = await page.eval(`[...document.querySelectorAll('#jobLog .jl-line')].map(l => '[' + (l.querySelector('.jl-role')?.title || '') + '] ' + l.querySelector('.jl-text').textContent).join('\\n')`);
    assert(/\[runner\][^\n]*maintain starts/.test(live) && /\[maintain\][^\n]*Check the feedback queue/.test(live) && /\[builder: feedback items\][^\n]*Edit app\/jobs\.js/.test(live) && /Looking at what is waiting\./.test(live) && !/Second line|SECRET|curl/.test(live), 'the log so far: ' + live);
    assert(/running/.test(await page.eval(`document.querySelector('.jl-status').textContent`)), 'says it runs');
    await page.shot('away-log-running');
    await page.waitFor(`/finished after/.test(document.querySelector('#jobLog').innerText) && /ended/.test(document.querySelector('.jl-status').textContent)`, { timeout: 12000 });
    assert(await page.eval(`(b => b.scrollHeight - b.scrollTop - b.clientHeight < 24)(document.querySelector('#jobLog'))`), 'follows new lines at the bottom');
    fs.rmSync(path.join(HOME, 'state/fake-job-seconds'));
    await until(() => { try { return fs.readdirSync(path.join(HOME, 'reports')).some(f => f.endsWith('-maintain.md')); } catch { return false; } }, 'report written', 20000);
    const logF = fs.readdirSync(path.join(HOME, 'state/jobs')).filter(f => f.endsWith('-maintain.log')).sort().pop(), logT = fs.readFileSync(path.join(HOME, 'state/jobs', logF), 'utf8');
    assert(/^\d\d:\d\d:\d\d \[maintain\] started \(model fake-model\)$/m.test(logT) && /\[maintain\] Merged the fake branch\n[^\n]*\[maintain\] agent done: builder: feedback items/.test(logT) && /\[builder: feedback items\] background command done: runs a command/.test(logT) && !/SECRET/.test(logT), logT);
    fs.rmSync(path.join(HOME, 'state/fake-job-did'));
    const reps = fs.readdirSync(path.join(HOME, 'reports')).sort(), rep = reps.find(f => f.endsWith('-maintain.md'));
    assert(/# Fake maintain report/.test(fs.readFileSync(path.join(HOME, 'reports', rep), 'utf8')) && !reps.some(f => f.endsWith('-plan.md')), reps.join());
    const prompt = fs.readFileSync(path.join(HOME, 'state/fake-job-maintain.txt'), 'utf8');
    assert(/^# Maintenance/m.test(prompt) && /## Guides you can hand a subagent[^\n]*\n\n- docs\/jobs\/builder\.md: [\s\S]*- docs\/jobs\/task\.md: /.test(prompt) && !/docs\/jobs\/(maintain|open)\.md: /.test(prompt), prompt.slice(-3000));
    assert(/## Snapshot\n\nNow: [^\n]*\n\n## What the system cost since [^\n]*\n[\s\S]*?- demo: [^\n]*1 learner message\(s\) read like a miss \([\d.-]+\): `bin\/learn signals demo --since [\d-]+`[\s\S]*- a tutor's start: `bin\/learn resume` prints [^\n]*demo \d+ KB[\s\S]*## Feedback queue: \d+ open[\s\S]*## Topic demo/.test(prompt), prompt.slice(prompt.indexOf('## Snapshot'), prompt.indexOf('## Snapshot') + 1500));
    const st = await api('/api/jobs');
    assert(!st.running && st.history[0].name === 'maintain' && st.history[0].exit === 0, JSON.stringify(st.history.slice(0, 2)));
    assert(!sessions().filter(x => x.args[0] === '-p').length, 'headless job was logged as a tutor session');
    // the delegated review was recorded as one: in the history (by whom, which report) and the next snapshot; not as a run of its own on the System page
    const did = st.history.find(h => h.name === 'reviewer' && h.via);
    assert(did && did.via === 'maintain' && did.report === rep && did.what === 'demo sessions read by a subagent', JSON.stringify(st.history.slice(0, 3)));
    assert(/- reviewer: [^\n]*\(by maintain: demo sessions read by a subagent\) \(reports\/[\w-]+-maintain\.md\)/.test(learn('away', '--snapshot')), 'the snapshot knows the review was done');
    assert(!(await api('/api/system')).jobs.history.some(h => h.name === 'reviewer'), 'a recorded piece of work is not a run on the System page');
    assert(/usage: away did/.test(spawnSync(process.execPath, [BIN, 'away', 'did', 'maintain', 'x'], { env: ENV, encoding: 'utf8' }).stderr), 'did takes a guide, not a session');
    // the report opens from the popover
    await page.waitFor(`document.querySelector('#awayBtn .badge-n') || document.querySelector('.away-rep.new')`, { timeout: 6000 });
    await page.eval(`document.querySelector('.away-rep.new')?.click() || (document.querySelector('#awayBtn').click(), 0)`);
    await page.waitFor(`document.querySelector('.away-rep.new')?.click() ?? true`, { timeout: 2000 }).catch(() => {});
    await page.waitFor(`/Fake maintain report/.test(document.querySelector('#dock')?.innerText || '') && document.querySelector('#reportLog')`, { timeout: 4000 });
    await page.key('Escape');
    // the last run's log stays a click away, next to its report
    await page.click('#awayBtn');
    await page.waitFor(`document.querySelector('#awayLastLog')`, { timeout: 3000 });
    await page.shot('away-after');
    await page.click('#awayLastLog');
    await page.waitFor(`/report reports\\/[\\w-]+-maintain\\.md/.test(document.querySelector('#logPage')?.innerText || '') && /ended/.test(document.querySelector('.jl-status').textContent)`, { timeout: 4000 });
    await page.shot('away-log');
    await page.dark(false); await sleep(200); await page.shot('away-log-light'); await page.dark(true);
    // a maintenance run has ended well and no open run ever did: the next away run is the open one, and the popover says so
    assert((await api('/api/jobs')).next === 'open', 'next: ' + (await api('/api/jobs')).next);
    await page.click('#awayBtn');
    await page.waitFor(`/open look/.test(document.querySelector('.away-next')?.innerText || '')`, { timeout: 4000 });
    await page.key('Escape');
  });
  // #308: "tutor could also start trigger (e.g. it knows there've been some feedback items…)", instead of a timer
  await test('the tutor starts the away run: when it may and why not; what waits for one is said in a line, once a session; the run is told that the learner may be there, and not again within hours, a failed one neither', async () => {
    const H = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-auto-'));
    const env = { ...ENV, LEARN_HOME: H, LEARN_PORT: SPARE[205] };
    // each case in a process of its own, as after a restart of the server: nothing is remembered but in files
    const js = (code, more = {}) => JSON.parse(execFileSync(process.execPath, ['-e', `const A = require('./app/autorun'), J = require('./app/jobs'), S = require('./app/store'); console.log(JSON.stringify((() => { ${code} })() ?? null))`], { cwd: CODE, env: { ...env, ...more }, encoding: 'utf8' }));
    try {
      const h = 3600e3, base = { on: true, now: 100 * h, started: 60 * h };
      const cases = [[{}, 'may'], [{ on: false }, 'off'], [{ sandbox: true }, 'sandbox'], [{ running: true }, 'running'], [{ started: null }, 'may'], [{ started: 89 * h }, 'recent', 101], [{ started: 88 * h }, 'may']];
      const got = js(`return ${JSON.stringify(cases.map(([c]) => ({ ...base, ...c })))}.map(A.decide)`);
      cases.forEach(([c, why, at], i) => assert(got[i].why === why && got[i].ok === (why === 'may') && (at == null || got[i].at === at * h), `${JSON.stringify(c)}: ${JSON.stringify(got[i])}, expected ${why} ${at ?? ''}`));

      // the same from files
      fs.mkdirSync(path.join(H, 'topics/demo/journal'), { recursive: true }); fs.mkdirSync(path.join(H, 'state'), { recursive: true });
      fs.cpSync(path.join(CODE, 'test/fixture/topics/demo/topic.json'), path.join(H, 'topics/demo/topic.json'));
      const ago = n => new Date(Date.now() - n * h).toISOString(), write = (f, o) => fs.writeFileSync(path.join(H, f), typeof o === 'string' ? o : JSON.stringify(o)), read = f => JSON.parse(fs.readFileSync(path.join(H, f), 'utf8'));
      const said = (n, k = 1) => { fs.rmSync(path.join(H, 'topics/demo/journal'), { recursive: true, force: true }); fs.mkdirSync(path.join(H, 'topics/demo/journal')); const d = ago(n).slice(0, 10); write(`topics/demo/journal/${d}.jsonl`, Array.from({ length: k }, (_, i) => JSON.stringify({ id: `${d}.${i + 1}`, ts: ago(n), role: 'user', kind: 'ask', text: 'hello' }) + '\n').join('')); };
      const hist = (start, more = {}) => write('state/jobs.json', { runner: null, current: null, queue: [], history: [{ name: 'maintain', startedAt: ago(start), endedAt: ago(start - 1), exit: 0, ...more }] });
      const cfg = o => write('config.json', { agent: 'claude', openEvery: 0, ...o }), item = (t, by = 'learner') => fs.appendFileSync(path.join(H, 'feedback.md'), `- [ ] ${ago(0).slice(0, 10)} (${by}): ${t}\n`);
      const start = (why = 'two remarks to build') => js(`try { return J.tutorStart(${JSON.stringify(why)}, { sandboxed: false }).running; } catch (e) { return e.message; }`);
      const line = (o = {}) => js(`return J.tutorLine({ sandboxed: false, ...${JSON.stringify(o)} })`);
      cfg({}); said(10); hist(30); item('one');
      assert(/the learner hasn't switched on/.test(start()) && line() === null, 'off by default: ' + start());
      // a test's or a demo's server never starts one, whatever its data says
      cfg({ awayAuto: true });
      assert(js('return J.tutorLine()') === null && /a demo's or a test's server/.test(js(`try { J.tutorStart('x'); } catch (e) { return e.message; }`)) && !fs.existsSync(path.join(H, 'reports')), 'this server is a test\'s');
      const own = { LEARN_HOME: path.resolve('/no-such-home'), LEARN_PARENT_PID: '', LEARN_CLAUDE: '', LEARN_NO_GIT: '' };   // (only asked about, never made)
      assert(js('return A.sandbox()', own) === false, 'a server of the learner\'s own');
      for (const [k, v] of [['LEARN_PARENT_PID', '1'], ['LEARN_CLAUDE', 'x'], ['LEARN_NO_GIT', '1'], ['LEARN_HOME', H]]) assert(js('return A.sandbox()', { ...own, [k]: v }) === true, `a throwaway by ${k}`);
      hist(3); assert(/started less than 12 hours ago; from \d\d:\d\d on/.test(start()) && line() === null, 'a run three hours ago');
      hist(3, { exit: 1 }); assert(/less than 12 hours/.test(start()), 'a failed one');
      write('state/jobs.json', { runner: { pid: 2 ** 22 + 12345, startedAt: ago(1) }, current: null, queue: [], history: [] }); assert(/less than 12 hours/.test(start()), 'a start that came to nothing');
      // what waits: items newer than the last good run had, the learner's also when written while it worked; not what waits on their decision
      const why = () => (line() || '').split(':')[0];
      hist(30, { mark: { feedback: 1, learner: 1, answers: 0 } }); assert(why() === '', 'an item the run left is not new: ' + line());
      hist(30, { mark: { feedback: 1, learner: 0, answers: 0 } }); assert(why() === '1 new feedback item', 'written while it worked: ' + line());
      hist(30, { mark: { feedback: 1, learner: 1, answers: 0 } }); item('two', 'tutor, demo'); assert(why() === '', 'one of the tutor\'s own isn\'t worth a run: ' + line());
      const fb0 = fs.readFileSync(path.join(H, 'feedback.md'), 'utf8'); item('t3', 'tutor, demo'); item('t4', 'tutor, demo'); assert(why() === '3 new feedback items', 'three are: ' + line()); fs.writeFileSync(path.join(H, 'feedback.md'), fb0);
      write('questions.md', `# Q\n\n- [ ] ${ago(0).slice(0, 10)} (builder) [#2]: yes or no?\n`);
      if (js('return S.openQuestions().map(q => q.item)')[0] === 2) assert(why() === '', 'waits on their answer: ' + line());
      fs.rmSync(path.join(H, 'questions.md'));
      said(10, 30); fs.mkdirSync(path.join(H, 'topics/demo/visuals'), { recursive: true }); write('topics/demo/visuals/requests.md', `- [ ] ${ago(0).slice(0, 10)}: a picture\n`);
      assert(why() === '1 new feedback item, 30 of their messages not reviewed, 1 drawing you asked for', line());
      // an answer to a decision is work too when no run has ended well yet
      const ran0 = fs.readFileSync(path.join(H, 'state/jobs.json'), 'utf8'); hist(30, { exit: 1 });
      write('questions.md', `# Q\n\n- [x] ${ago(0).slice(0, 10)} (builder): this or that? → ${ago(0).slice(0, 10)} yes (learner)\n`);
      assert(js('return S.questions()[0]?.answer?.by') === 'learner', 'the test writes an answer as the app does: ' + JSON.stringify(js('return S.questions()')));
      assert(/1 decision answered/.test(line()), 'answered, before the first good run: ' + line());
      fs.rmSync(path.join(H, 'questions.md')); write('state/jobs.json', ran0);
      // `wait` says it once a session; `resume` counts as having said it
      assert(line({ session: 's1', once: true }) && line({ session: 's1', once: true }) === null && line({ session: 's1' }) && line({ session: 's2', once: true }), 'once a session');
      assert(/say why/.test(start(' ')), 'a start needs its reason');
      // it starts: the button's run, told who started it and why; and not again
      assert(start('two remarks to build') === true, 'started');
      await until(() => { const s = read('state/jobs.json'); return !s.runner && s.history.length === 2; }, 'the run ended', 60000);
      const ran = read('state/jobs.json').history.at(-1);
      assert(ran.by === 'tutor' && ran.why === 'two remarks to build' && ran.exit === 0 && ran.mark.feedback === 2, JSON.stringify(ran));
      const pf = fs.readdirSync(path.join(H, 'state')).find(f => /^fake-job-\w+\.txt$/.test(f)), prompt = fs.readFileSync(path.join(H, 'state', pf), 'utf8');
      assert(/The tutor started it[^\n]*because: two remarks to build\. Nobody said they're away: they may be in a lesson/.test(prompt) && !/The learner said they're away \(the/.test(prompt) && /^Now: .* The learner: .*last message 10 h ago \(demo\)/m.test(prompt), prompt.slice(0, 1200));
      item('three');
      // stopped before its session began: a run all the same, or the next could start at once
      { const keep = fs.readFileSync(path.join(H, 'state/jobs.json'), 'utf8'), p = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', 'learn'], { detached: true, stdio: 'ignore' });
        write('state/jobs.json', { runner: { pid: p.pid, startedAt: ago(0.01) }, current: null, queue: ['maintain'], history: [] }); js('return J.stop().running');
        const s = read('state/jobs.json'); assert(!s.runner && s.history[0]?.exit === 'stopped' && /less than 12 hours/.test(start()), 'stopped while starting: ' + JSON.stringify(s)); write('state/jobs.json', keep); }
      assert(/less than 12 hours/.test(start()) && line() === null, 'not twice');
      const st = js('return J.status().auto'); assert(st.on && st.last.by === 'tutor' && st.last.why === 'two remarks to build', JSON.stringify(st));
      // words that look like options are the reason, not a run started past the server
      const odd = spawnSync(process.execPath, [BIN, 'away', 'start', 'fix', '--run', 'wiki'], { env, encoding: 'utf8' });
      assert(/not started: the app's server isn't running/.test(odd.stderr) && read('state/jobs.json').history.length === 2, odd.stderr + odd.stdout);
      // the button and the command at the same moment: one run
      write('state/jobs.json', { runner: null, current: null, queue: [], history: [] });
      const both = await Promise.all(Array.from({ length: 5 }, () => new Promise(ok => { const c = spawn(process.execPath, [BIN, 'away', 'task'], { env: { ...env, FAKE_JOB_SECONDS: '4' } }); let o = ''; c.stdout.on('data', d => { o += d; }); c.stderr.on('data', d => { o += d; }); c.on('close', () => ok(o)); })));
      assert(both.filter(o => /^started: task/.test(o)).length === 1 && both.filter(o => /already running/.test(o)).length === 4, both.join(' | '));
      await until(() => { const s = read('state/jobs.json'); return !s.runner && s.history.length === 1; }, 'that one run ended', 60000);
      // a command the agent's runtime sent to the background by itself: its end is said, by its description; one that ended at once says nothing more
      const shell = js(`const R = require('./app/agent').agent('job', 'claude').progress({ role: 'r' }), ev = o => R.feed(JSON.stringify(o) + '\\n').map(l => l.text), use = (id, d) => ev({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'SECRET', description: d } }] } });
        const back = id => ev({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id }] } }), sys = (subtype, id, more) => ev({ type: 'system', subtype, tool_use_id: id, task_type: 'local_bash', description: 'SECRET', ...more });
        return [use('a', 'Long one'), sys('task_started', 'a', { is_backgrounded: true }), back('a'), sys('task_notification', 'a', { status: 'completed' }), use('b', 'Short one'), back('b'), sys('task_notification', 'b', { status: 'completed' })];`);
      assert(JSON.stringify(shell) === JSON.stringify([['Long one'], [], [], ['background command done: Long one'], ['Short one'], [], []]), JSON.stringify(shell));
      // when they were here, for whoever times the work
      const act = (...a) => spawnSync(process.execPath, [BIN, 'activity', ...a], { env, encoding: 'utf8' });
      fs.rmSync(path.join(H, 'state/presence.json'), { force: true });
      write('topics/demo/journal/' + ago(0).slice(0, 10) + '.jsonl', [3, 2.9, 1].map((n, i) => JSON.stringify({ id: `x.${i}`, ts: ago(n), role: 'user', kind: 'ask', text: 'hi' })).join('\n') + '\n');
      const a1 = act('--days', '3').stdout; assert(/The learner: not here: last did something in the app 1 h ago; last message 1 h ago \(demo\)/.test(a1) && (/\(2\)/.test(a1) || new Date(Date.now() - 3 * h).getDate() !== new Date(Date.now() - 2.9 * h).getDate()), a1);   // (one sitting, unless midnight fell in it: failed at 02:55 one night)
      assert(act('--quiet', '30').status === 0 && act('--quiet', '90').status === 1 && act('--quiet', 'x').status === 1, 'quiet for');
      write('state/presence.json', { at: ago(0.01) }); assert(/HERE NOW/.test(act().stdout) && act('--quiet', '30').status === 1, 'a click a moment ago');
    } finally { await sleep(300); fs.rmSync(H, { recursive: true, force: true, maxRetries: 5 }); }
  });
  await test("I'm going away: the switch \"Let the tutor start it\" is off by default, sticks after a reload, keeps the rest of config.json, and goes off again; the tutor's command goes through the server, which refuses here", async () => {
    const cfg = () => JSON.parse(fs.readFileSync(path.join(HOME, 'config.json'), 'utf8')), before = cfg(), jobsF = path.join(HOME, 'state/jobs.json'), jobs0 = fs.readFileSync(jobsF, 'utf8');
    const open = async () => { await page.nav(`${BASE}/#/demo/learn`, 900); await page.click('#awayBtn'); await page.waitFor(`document.querySelector('#awayAuto')`, { timeout: 4000 }); };
    const on = () => page.eval(`document.querySelector('#awayAuto').getAttribute('aria-checked')`);
    const tell = () => spawnSync(process.execPath, [BIN, 'away', 'start', 'feedback', 'waits'], { env: ENV, encoding: 'utf8' });
    try {
      await open();
      assert(await on() === 'false' && !await page.eval(`!!document.querySelector('#awayAutoLine')`) && !('awayAuto' in before), 'off, nothing more said');
      assert(/not started: the learner hasn't switched on/.test(tell().stderr), tell().stderr);
      await page.click('#awayAuto');
      await page.waitFor(`document.querySelector('#awayAuto').getAttribute('aria-checked') === 'true' && document.querySelector('#awayAutoLine')?.textContent.length > 10`, { timeout: 4000 });
      assert(JSON.stringify(cfg()) === JSON.stringify({ ...before, awayAuto: true }), JSON.stringify(cfg()));
      // the server heard the click: the learner is here; not a page that looks by itself
      const seenAt = () => Date.parse(JSON.parse(fs.readFileSync(path.join(HOME, 'state/presence.json'), 'utf8')).at);
      assert(Date.now() - seenAt() < 120e3, 'the click is a sign of the learner');
      await page.eval('location.reload()'); await sleep(900);
      await open();
      assert(await on() === 'true', 'still on after a reload');
      assert(/here the tutor can’t start it/.test(await page.eval(`document.querySelector('#awayAutoLine').textContent`)), 'a test server says so');
      const no = tell(); assert(no.status === 1 && /not started: this is a demo's or a test's server/.test(no.stderr), no.stderr);
      await page.shot('away-auto-on');
      await page.size(390, 700); await open(); await page.eval(`document.querySelector('#awayAuto').scrollIntoView({ block: 'center' })`); await sleep(200);
      await page.dark(false); await sleep(200); await page.shot('away-auto-phone-light'); await page.dark(true);
      await page.size(1400, 900); await open();
      await page.click('#awayAuto');
      await page.waitFor(`document.querySelector('#awayAuto').getAttribute('aria-checked') === 'false'`, { timeout: 4000 });
      assert(JSON.stringify(cfg()) === JSON.stringify(before), 'and off again: ' + JSON.stringify(cfg()));
      await page.key('Escape');
    } finally { await page.dark(true); await page.size(1400, 900); fs.writeFileSync(path.join(HOME, 'config.json'), JSON.stringify(before)); fs.writeFileSync(jobsF, jobs0); }
  });
  // #314: "let me be able to see it like as the main page … it scratches something nice to have this flowing"
  await test('the progress log on a page of its own: nothing cut, a colour and a lane per helper, one helper alone, follows new lines unless scrolled up, over midnight, a reload and Back keep it, still for reduced motion, a phone\'s width', async () => {
    const id = '2026-01-02-2350-maintain', f = path.join(HOME, 'state/jobs', id + '.log'), jobsF = path.join(HOME, 'state/jobs.json'), jobs0 = fs.readFileSync(jobsF, 'utf8');
    const names = ['builder: the start of a run and a log page (#308, #314), with tests for both of them', 'builder: single organs in the 3D body (#317)', 'wiki: circulation, kidneys, blood, lungs', "reviewer: the day's lessons with a fact-check", 'independent review of the whole diff'];
    const long = 'Compared every line of the old command\'s output with the new one\'s, topic by topic, and found the only difference in the order of two notes with the same date, which the old code left to chance. ' + 'END-OF-LINE';
    const L = [], at = s => { const x = (23 * 3600 + 50 * 60 + s) % 86400, z = n => String(n).padStart(2, '0'); return `${z(Math.floor(x / 3600))}:${z(Math.floor(x / 60) % 60)}:${z(x % 60)}`; };
    const put = (s, who, text) => L.push(`${at(s)} [${who}] ${text}`);
    put(2, 'runner', 'maintain starts (claude, model opus)'); put(3, 'maintain', 'started (model fake)'); put(40, 'maintain', long);
    names.forEach((n, i) => put(60 + i, 'maintain', `agent started: ${n}`)); put(66, 'maintain', 'agent started: timeout 900 a shell command');
    const what = ['Read app/jobs.js', 'Edit web/js/joblog.js', 'runs a command', 'Run the sections touched', 'Search for "autorun" in app', 'The switch now says what the tutor did last.'];
    for (let i = 0; i < 260; i++) put(70 + i * 9, names[(i * 7 + (i >> 3)) % 5], what[(i * 5) % 6]);
    put(2420, 'maintain', `agent done: ${names[2]}`); put(2425, 'maintain', `agent failed: ${names[3]}`); put(2430, names[0], 'Edit app/server.js');
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, L.join('\n') + '\n');
    // this test's own process stands for the runner: the log is that of a run that is going
    const going = on => fs.writeFileSync(jobsF, JSON.stringify({ ...JSON.parse(jobs0), runner: on ? { pid: process.pid, startedAt: new Date().toISOString() } : null, current: on ? { name: 'maintain', startedAt: new Date().toISOString(), log: `state/jobs/${id}.log` } : null }));
    const atEnd = `(b => b.scrollHeight - b.scrollTop - b.clientHeight < 24)(document.querySelector('#logPage'))`;
    try {
      going(true); assert((await api('/api/jobs')).running, 'taken for a run that goes');
      await page.nav(`${BASE}/#/demo/learn`, 900);
      await page.click('#awayBtn'); await page.waitFor(`document.querySelector('#awayLog')`, { timeout: 4000 });
      assert(/\/log\/2026-01-02-2350-maintain$/.test(await page.eval(`document.querySelector('#awayLog').getAttribute('href')`)), 'a real link');
      await page.click('#awayLog');
      await page.waitFor(`document.querySelectorAll('#logPage .jl-line:not(.jl-now)').length === ${L.length}`, { timeout: 6000 });
      assert(await page.eval(`!document.querySelector('.away-pop') && ${atEnd}`), 'at the newest line');
      // the whole line, and a short whole name for each helper; the lanes have the long ones
      const r = await page.eval(`(() => { const rows = [...document.querySelectorAll('#logPage .jl-line')], t = rows.find(x => /END-OF-LINE/.test(x.textContent)), b = document.querySelector('#logPage'); return JSON.stringify({
        cut: [...document.querySelectorAll('#logPage span, .jl-lane span')].filter(x => x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).overflow !== 'visible').length, wide: b.scrollWidth - b.clientWidth, long: !!t,
        roles: [...new Set(rows.map(x => x.querySelector('.jl-role').textContent))], lanes: [...document.querySelectorAll('.jl-lane')].map(x => [x.querySelector('.jl-who').textContent, x.classList.contains('on'), x.querySelector('.jl-n').textContent, x.querySelector('.jl-marks').getAttribute('d').length > 9]),
        colours: new Set([...document.querySelectorAll('.jl-lane b')].map(x => getComputedStyle(x).color)).size, clock: document.querySelector('.jl-clock').textContent, sum: document.querySelector('.jl-sum').textContent }); })()`), o = JSON.parse(r);
      assert(o.cut === 0 && o.wide <= 0 && o.long, r);
      assert(['runner', 'maintain', 'builder', 'builder 2', 'wiki', 'reviewer', 'independent review'].every(x => o.roles.includes(x)), r);
      assert(o.lanes.length === 6 && o.lanes[1][0] + '' && o.lanes.some(x => x[0] === 'builder the start of a run and a log page (#308, #314), with tests for both of them' && x[1]) && o.lanes.filter(x => !x[1]).map(x => x[0].split(' ')[0]).sort().join() === 'reviewer,wiki' && o.lanes.every(x => x[3]), r);
      assert(o.colours === 6 && /^0:4\d:\d\d$/.test(o.clock) && /· 2 of 5 helpers done$/.test(o.sum), 'over midnight: ' + r);
      await sleep(1300); await page.shot('log-page-running');
      await page.dark(false); await sleep(200); await page.shot('log-page-running-light'); await page.dark(true);
      // new lines: followed at the bottom; scrolled up, nothing moves and a button counts them
      fs.appendFileSync(f, `${at(2440)} [${names[1]}] NEW-1\n${at(2441)} [${names[0]}] NEW-2\n`);
      await page.waitFor(`/NEW-2/.test(document.querySelector('#logPage').textContent) && ${atEnd}`, { timeout: 5000 });
      await page.eval(`document.querySelector('#logPage').scrollTop = 300`); await sleep(200);
      fs.appendFileSync(f, `${at(2442)} [${names[1]}] NEW-3\n`);
      await page.waitFor(`document.querySelector('.jl-down').textContent === '↓ 1 new line' && !document.querySelector('.jl-down').hidden`, { timeout: 5000 });
      assert(await page.eval(`document.querySelector('#logPage').scrollTop`) === 300, 'stays where they read');
      // a reload keeps the place, Back leads to the lesson and Forward here again
      await page.eval('location.reload()'); await sleep(1200);
      await page.waitFor(`document.querySelectorAll('#logPage .jl-line').length > 200`, { timeout: 5000 }); await sleep(200);
      assert(await page.eval(`document.querySelector('#logPage').scrollTop`) === 300, 'the place after a reload');
      await page.click('.jl-down'); assert(await page.eval(`${atEnd} && document.querySelector('.jl-down').hidden`), 'to the newest');
      await page.eval('history.back()'); await page.waitFor(`document.body.dataset.view === 'learn'`, { timeout: 3000 });
      await page.eval('history.forward()'); await page.waitFor(`document.querySelector('.jl-lane')`, { timeout: 3000 });
      // one helper alone, and all again
      const lane = () => page.eval(`[...document.querySelectorAll('.jl-lane')].find(x => x.querySelector('b').textContent === 'builder 2').click()`);
      await lane();
      assert(await page.eval(`(s => s.size === 1 && s.has('builder 2'))(new Set([...document.querySelectorAll('#logPage .jl-line:not([hidden]):not(.jl-now)')].map(x => x.querySelector('.jl-role').textContent)))`), 'its lines alone');
      await page.shot('log-page-one'); await lane();
      assert(await page.eval(`!document.querySelector('#logPage .jl-line[data-h][hidden]')`), 'all again');
      // a phone: the same, one column, nothing wider than the screen
      await page.size(390, 800); await sleep(500);
      assert(await page.eval(`document.documentElement.scrollWidth <= 390 && (b => b.scrollWidth <= b.clientWidth && b.clientHeight > 300)(document.querySelector('#logPage'))`), 'fits a phone');
      await page.shot('log-page-phone'); await page.size(1400, 900); await sleep(300);
      // beside the lesson: the same log in the panel, and back to the page from there
      await page.click('#logBeside');
      await page.waitFor(`document.body.dataset.view === 'learn' && document.querySelectorAll('#jobLog .jl-line').length > 200`, { timeout: 4000 });
      await sleep(300); await page.shot('log-beside');
      await page.click('#logFull'); await page.waitFor(`document.body.dataset.view === 'log'`, { timeout: 3000 });
      await page.eval(`document.querySelector('#dockBtn').classList.contains('on') && document.querySelector('#dockBtn').click()`);
      // it ends: the cursor and the clock stop
      going(false);
      await page.waitFor(`/ended/.test(document.querySelector('.joblog-view .jl-status').textContent) && document.querySelector('.jl-now').hidden && !document.querySelector('.jl-lane.on') && !document.querySelector('#logReport').hidden`, { timeout: 6000 });
      assert(await page.eval(`document.querySelector('.jl-clock').textContent`) === '0:40:40', await page.eval(`document.querySelector('.jl-clock').textContent`));
      await page.shot('log-page-ended');
      // the same address again keeps the helper picked; the log written anew (another file, other helpers): new lanes, no old ones
      await lane(); await page.eval(`dispatchEvent(new HashChangeEvent('hashchange'))`); await sleep(300);
      assert(await page.eval(`document.querySelector('.jl-lane[aria-pressed="true"] b')?.textContent`) === 'builder 2', 'still picked');
      going(true); fs.writeFileSync(f, `${at(2)} [runner] maintain starts\n${at(3)} [maintain] started\n${at(4)} [check bibliographies of it] Read a.js\n${at(5)} [builder: another one] Edit b.js\n`);
      await page.waitFor(`document.querySelectorAll('.jl-lane').length === 3`, { timeout: 5000 });
      const anew = await page.eval(`JSON.stringify([[...document.querySelectorAll('.jl-who')].map(x => x.textContent), [...document.querySelectorAll('.jl-n')].map(x => x.textContent), document.querySelectorAll('.jl-line[hidden]:not(.jl-now)').length, document.querySelector('.jl-lanes').classList.contains('picked')])`);
      assert(anew === JSON.stringify([['maintain', 'check bibliographies of it', 'builder another one'], ['1', '1', '1'], 0, false]), anew);
      // a panel replaced before it was ever on the page is let go: nothing is asked for it any more
      await page.eval(`import('/js/joblog.js').then(m => { for (let i = 0; i < 3; i++) m.logPanel(document.createElement('div'), '2020-01-01-0000-ghost'); })`); await sleep(3300);
      const ghosts = () => page.eval(`performance.getEntriesByType('resource').filter(x => /ghost/.test(x.name)).length`), g0 = await ghosts();
      await page.eval(`import('/js/joblog.js').then(m => m.onLogChange())`); await sleep(400);
      assert(g0 > 0 && await ghosts() === g0, `let go: ${g0}, ${await ghosts()}`);
      going(false);
      // without an id: the last run's, under its own address; an unknown one says so
      await page.nav(`${BASE}/#/demo/log`, 900); assert(/#\/demo\/log\/[\w-]+$/.test(await page.eval('location.hash')), await page.eval('location.hash'));
      await page.nav(`${BASE}/#/demo/log/2020-01-01-0000-nothing`, 900); assert(/no such log/.test(await page.eval(`document.querySelector('#logPage').textContent`)), 'unknown');
    } finally { await page.dark(true); await page.size(1400, 900); fs.writeFileSync(jobsF, jobs0); fs.rmSync(f, { force: true }); }
  });
  await test('new topic from the browser: START queued, topic-switch handoff, fresh tutor answers', async () => {
    const before = sessions().length;
    await page.nav(`${BASE}/#/new`, 900);
    await page.waitFor(`document.activeElement?.id === 'ntGoal'`, { timeout: 3000 });
    await page.type('How the immune system recognises viruses');
    await page.eval(`document.querySelector('#ntKnow').value = 'high-school biology'; document.querySelector('#ntWhy').value = 'to follow the news about vaccines'`);
    await page.shot('new-topic');
    await page.key('Enter', { meta: true });
    await page.waitFor(`location.hash.includes('/learn') && document.querySelector('.msg.kind-start')`, { timeout: 4000 });
    const slug = await page.eval(`location.hash.split('/')[1]`);
    assert(/^immune-system/.test(slug), slug);
    const meta = JSON.parse(fs.readFileSync(path.join(HOME, 'topics', slug, 'topic.json'), 'utf8'));
    assert(meta.goal.includes('immune') && Array.isArray(meta.skills), JSON.stringify(meta));
    // the form's other two answers are kept too, as typed, and every later session reads them (#296)
    assert(meta.why === 'to follow the news about vaccines' && meta.know === 'high-school biology', JSON.stringify(meta));
    const res = learn('resume', slug);
    assert(/^What for, how deep \(learner's words\): to follow the news about vaccines$/m.test(res) && /^What they said they knew when they began \(\d{4}-\d\d-\d\d\): high-school biology$/m.test(res), res.slice(0, 1500));
    assert(/recognises viruses: to follow the news about vaccines$/m.test(learn('pill', slug)), 'the pill says what for');
    assert(/^.+: ok/m.test(learn('check', slug)), 'scaffold passes check');
    // the demo-topic tutor sees a TOPIC SWITCH and hands off; a fresh session for the new topic replies
    await until(() => sessions().length > before, 'fresh session', 25000);
    const j = () => fs.readdirSync(path.join(HOME, 'topics', slug, 'journal')).flatMap(f => fs.readFileSync(path.join(HOME, 'topics', slug, 'journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    await until(() => j().some(e => e.role === 'tutor' && /Echo \(start\)/.test(e.text || '')), 'tutor replied in the new topic', 25000);
    const sess = JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8'));
    assert(sess.topic === slug && sess.kind === 'handoff', JSON.stringify(sess));
    assert(await page.eval(`[...document.querySelectorAll('#topicSel option')].some(o => o.value === '__new')`), 'new-topic option in the selector');
    await page.waitFor(`/Echo .start./.test(document.querySelector('.thread').innerText)`, { timeout: 5000 });
    await page.shot('new-topic-started');
    // switching topic while staying on the learn view redraws the thread
    await page.eval(`location.hash = '#/demo/learn'`);
    await page.waitFor(`!document.querySelector('.msg.kind-start') && document.querySelectorAll('.thread .msg').length > 5`, { timeout: 3000 });
  });
  await test('messages waiting in two topics at once: each is answered, the sessions don\'t hand off to each other forever', async () => {
    const before = sessions().length;
    const jt = t => fs.readdirSync(path.join(HOME, 'topics', t, 'journal')).flatMap(f => fs.readFileSync(path.join(HOME, 'topics', t, 'journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    await api('/api/send', { topic: 'demo', kind: 'ask', text: 'two topics, first' });
    await api('/api/send', { topic: 'cells', kind: 'ask', text: 'two topics, second' });
    await until(() => jt('demo').some(e => e.role === 'tutor' && /Echo \(ask\): two topics, first/.test(e.text || '')) && jt('cells').some(e => e.role === 'tutor' && /Echo \(ask\): two topics, second/.test(e.text || '')), 'both topics answered', 40000);
    await sleep(2500);   // a ping-pong would keep starting sessions
    const started = sessions().length - before;
    await sleep(2500);
    assert(sessions().length - before === started && started <= 3, `sessions keep starting: ${started} → ${sessions().length - before}`);
    await until(async () => (await api('/api/status')).phase === 'listening', 'tutor listening again', 15000);
  });
  await test('corrections in place: post --corrects appends an entry, the message changes where it stands, marked, with the earlier version one click away; CLI readers see the corrected text', async () => {
    const run = (input, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', ...a], { env: ENV, input, encoding: 'utf8' });
    const file = () => { const d = path.join(HOME, 'topics/cells/journal'); return fs.readdirSync(d).sort().map(f => fs.readFileSync(path.join(d, f), 'utf8')).join(''); };
    const jl = () => file().split('\n').filter(Boolean).map(l => JSON.parse(l));
    assert(run('Mitosis has FIVEPHASES in this telling.\n\n:::question\nName the FIVEPHASES?\n:::', '--expect', 'old rubric').status === 0, 'post');
    const m = jl().at(-1);
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const sel = `[id="m-${m.id}"]`;
    assert(await page.eval(`document.querySelector('${sel} .msg-body').innerText.includes('FIVEPHASES') && !document.querySelector('${sel} .badge-corrected')`), 'the message as posted');
    // refusals: no note, the same text, the learner's message, a grade entry
    const mine = JSON.parse(execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); console.log(JSON.stringify(S.appendJournal('cells', [{ role: 'user', kind: 'ask', text: 'the learner\\'s own words' }])[0]))`], { env: ENV, encoding: 'utf8' }));
    const before = file();
    assert(/say what changed/.test(run('Mitosis has FOURPHASES.', '--corrects', m.id).stderr), 'a correction needs a note');
    assert(/already has/.test(run(m.text, '--corrects', m.id, '--note', 'x').stderr), 'same text');
    assert(/only your own messages/.test(run('rewritten', '--corrects', mine.id, '--note', 'x').stderr), 'the learner\'s words are never rewritten');
    assert(/no --grade/.test(run('x', '--corrects', m.id, '--note', 'x', '--grade', 'correct').stderr), 'no grade with a correction');
    assert(file() === before, 'a refused correction wrote something');
    const ok = run('Mitosis has FOURPHASES in this telling.\n\n:::question\nName the FOURPHASES?\n:::', '--corrects', m.id, '--note', 'four phases, not five', '--expect', 'new rubric');
    assert(ok.status === 0 && ok.stdout.includes(`corrected ${m.id} in place`), ok.stderr + ok.stdout);
    // append-only: every earlier line is untouched, one "correction" line was added
    assert(file().startsWith(before) && jl().length === before.split('\n').filter(Boolean).length + 1 && jl().at(-1).kind === 'correction' && jl().at(-1).target === m.id, 'journal not append-only');
    // the open page: same place, new text, marked, with the note
    await page.waitFor(`document.querySelector('${sel} .badge-corrected')`);
    const now = await page.eval(`(() => { const n = document.querySelector('${sel}'); return { body: n.querySelector('.msg-body').innerText, line: n.querySelector('.corrected-line').innerText, box: document.querySelector('#composer .box-q')?.innerText || '' }; })()`);
    assert(now.body.includes('FOURPHASES') && !now.body.includes('FIVEPHASES') && /four phases, not five/.test(now.line), 'corrected in place: ' + JSON.stringify(now));
    assert(now.box.includes('FOURPHASES'), 'the question above the answer box is the corrected one: ' + now.box);
    await page.eval(`document.querySelector('${sel}').scrollIntoView({ block: 'center' })`); await sleep(300);
    await page.shot('corrected');
    await page.click(`${sel} .prev-version`);
    const prev = await page.eval(`(() => { const n = document.querySelector('${sel}'); return { body: n.querySelector('.msg-body').innerText, cls: n.className, line: n.querySelector('.corrected-line').innerText }; })()`);
    assert(prev.body.includes('FIVEPHASES') && /showing-prev/.test(prev.cls) && /Earlier version/.test(prev.line), 'the earlier version: ' + JSON.stringify(prev));
    await page.shot('corrected-earlier');
    await page.click(`${sel} .cur-version`);
    assert(await page.eval(`document.querySelector('${sel} .msg-body').innerText.includes('FOURPHASES')`), 'back to the corrected version');
    // a reload gets the same from the server
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    assert(await page.eval(`document.querySelector('${sel} .msg-body').innerText.includes('FOURPHASES') && !!document.querySelector('${sel} .badge-corrected') && [...document.querySelectorAll('.thread .msg')].filter(m => m.innerText.includes('in this telling')).length === 1`), 'after a reload');
    // CLI readers: the corrected text, once; the earlier one on request; the new rubric
    const showRun = spawnSync(process.execPath, [BIN, 'show', '--topic', 'cells', m.id], { env: ENV, encoding: 'utf8' }), show = showRun.stdout;
    assert(show.includes('FOURPHASES') && !show.includes('FIVEPHASES') && /corrected .*four phases, not five/.test(show) && showRun.stderr.includes('new rubric') && !show.includes('new rubric'), show + showRun.stderr);
    assert(learn('show', '--topic', 'cells', m.id, '--previous').includes('FIVEPHASES'), 'show --previous');
    assert(learn('grep', 'FOURPHASES', '--topic', 'cells').trim().split('\n').length === 1 && !learn('grep', 'FIVEPHASES', '--topic', 'cells').trim(), 'grep reads the corrected text, once');
    const pend = learn('pending', 'cells');
    assert(pend.startsWith(m.id) && pend.includes('FOURPHASES') && pend.includes('new rubric'), 'pending: ' + pend);
    assert(/\[correction\] of /.test(learn('recent', '3', '--topic', 'cells')), 'recent lists the correction');
    // a second correction keeps both earlier versions
    assert(run('Mitosis has FOURPHASES, plus cytokinesis.', '--corrects', m.id, '--note', 'cytokinesis added').status === 0, 'second correction');
    await page.waitFor(`/Earlier versions \\(2\\)/.test(document.querySelector('${sel} .prev-version')?.innerText || '')`);
    assert(!learn('pending', 'cells').includes(m.id), 'a correction that drops the :::question takes it out of the open questions');
    assert(/cells: ok/.test(learn('check', 'cells')), 'check');
  });
  await test('put right (#14): a note naming the tutor\'s messages that say the wrong thing is listed first in resume, apart from the learner\'s misconceptions; post --corrects records each and closes the note after the last, unless it is to be said in a lesson too', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-putright-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[348], LEARN_SESSION: '' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    const notes = () => JSON.parse(fs.readFileSync(path.join(copy, 'topics/demo/notes.json'), 'utf8')).items;
    const note = id => notes().find(x => x.id === id);
    // the whole message from its source, one sentence changed (what a tutor does: show --raw, edit, post --corrects)
    const fix = id => { const raw = run(['show', `demo/${id}`, '--raw']).stdout.split('\n').slice(2).join('\n'); return run(['post', '--topic', 'demo', '--corrects', id, '--note', 'one sentence put right'], raw.trimEnd() + '\n\nPUTRIGHT.'); };
    const [m1, m2, m3, mine] = ['2026-01-05.5', '2026-01-05.7', '2026-01-05.10', '2026-01-05.3'];   // three of the tutor's messages, one of the learner's
    try {
      let r = run(['note', 'misconception', '--topic', 'demo', '--skill', '1.1', '--corrects', `${m1},${m2}`, 'FACTCHECK-A: two messages say the wrong thing']);
      const a = r.stdout.match(/added (n\d+)/)?.[1];
      assert(r.status === 0 && a && /put right: `resume` lists it first.*closes the note after the last one/.test(r.stdout), r.stderr + r.stdout);
      assert(note(a).corrects.join() === `${m1},${m2}` && !note(a).corrected && !note(a).inLesson, JSON.stringify(note(a)));
      r = run(['note', 'misconception', '--topic', 'demo', '--corrects', `msg:${m3}`, '--in-lesson', 'FACTCHECK-B: the learner answered on it']);
      const b = r.stdout.match(/added (n\d+)/)?.[1];
      assert(b && note(b).corrects.join() === m3 && note(b).inLesson === true && /once said/.test(r.stdout), r.stderr + r.stdout);
      // refused: the learner's words, a message that isn't there, a question of theirs; nothing written
      const before = JSON.stringify(notes());
      assert(/the learner's message/.test(run(['note', 'misconception', '--topic', 'demo', '--corrects', mine, 'x']).stderr), 'the learner\'s message refused');
      assert(/no message 2026-01-05\.99/.test(run(['note', 'hole', '--topic', 'demo', '--corrects', '2026-01-05.99', 'x']).stderr), 'unknown message refused');
      assert(/a question is the learner's/.test(run(['note', 'question', '--topic', 'demo', '--corrects', m1, 'x']).stderr), 'a question refused');
      assert(JSON.stringify(notes()) === before, 'a refused note wrote something');
      // the portable pill doesn't carry the tutor's errors as the learner's misconceptions
      assert(!/FACTCHECK/.test(run(['pill', 'demo']).stdout), 'pill: ' + run(['pill', 'demo']).stdout);
      // to be said in a lesson only (no one message holds it): a put-right note too, not in the pill either; a review note can't be one
      r = run(['note', 'misconception', '--topic', 'demo', '--in-lesson', 'FACTCHECK-C: said wrong across a lesson']);
      const c = r.stdout.match(/added (n\d+)/)?.[1];
      assert(c && !/FACTCHECK/.test(run(['pill', 'demo']).stdout), 'in-lesson only, pill: ' + run(['pill', 'demo']).stdout);
      assert(run(['note', 'done', c, '--topic', 'demo', 'said']).status === 0, 'c closed');
      const rev = run(['note', 'review', '--topic', 'demo', '--corrects', m1, 'x']);
      assert(rev.status !== 0 && /not for a review note/.test(rev.stderr), rev.stderr);
      const oldRev = notes().find(x => x.kind === 'review' && x.status === 'open');
      if (oldRev) assert(/not for a review note/.test(run(['note', 'update', oldRev.id, '--topic', 'demo', '--corrects', m1]).stderr), 'update of a review refused');
      // resume: first, before the profile, each with what is left; not among the open misconceptions
      r = run(['resume', 'demo']);
      const out = r.stdout, top = out.indexOf('## Put right: 2 errors of the tutor\'s own');
      assert(top > 0 && top < out.indexOf('## Learner profile'), 'listed near the top: ' + out.slice(0, 1500));
      const sec = out.slice(top, out.indexOf('\n## ', top + 4));
      assert(new RegExp(`  ${a} \\[1\\.1\\] in place: msg:${m1.replace('.', '\\.')}, msg:${m2.replace('.', '\\.')} \\(noted `).test(sec) && new RegExp(`  ${b} in place: msg:${m3.replace('.', '\\.')} · say it in a lesson`).test(sec) && /FACTCHECK-A/.test(sec) && /post --corrects <id>/.test(sec), sec);
      const mis = out.indexOf('## Notes: open misconceptions');
      assert(!/FACTCHECK/.test(mis < 0 ? '' : out.slice(mis, out.indexOf('\n## ', mis + 4))), 'not listed twice');
      // one message put right: recorded, the note stays for the other
      r = fix(m1);
      assert(r.status === 0 && new RegExp(`note ${a}: ${m1.replace('.', '\\.')} is put right; still to put right in place: ${m2.replace('.', '\\.')}\\.`).test(r.stdout), r.stderr + r.stdout);
      assert(note(a).status === 'open' && note(a).corrected.join() === m1, JSON.stringify(note(a)));
      assert(new RegExp(`  ${a} \\[1\\.1\\] in place: msg:${m2.replace('.', '\\.')} · done in place: msg:${m1.replace('.', '\\.')}`).test(run(['resume', 'demo']).stdout), 'resume says what is left');
      // narrowed by hand to what is put right already: nothing left, so it closes there (post could never close it)
      const narrow = run(['note', 'misconception', '--topic', 'demo', '--corrects', `${m1},${m2}`, 'FACTCHECK-D: narrowed']).stdout.match(/added (n\d+)/)?.[1];
      fix(m1);
      r = run(['note', 'update', narrow, '--topic', 'demo', '--corrects', `=${m1}`]);
      assert(r.status === 0 && note(narrow).status === 'done', r.stderr + JSON.stringify(note(narrow)));
      // the last: closed, with what put it right
      r = fix(m2);
      assert(r.status === 0 && new RegExp(`note ${a}: .* every message it names: closed it`).test(r.stdout), r.stdout);
      assert(note(a).status === 'done' && new RegExp(`put right in place: ${m1.replace('.', '\\.')}, ${m2.replace('.', '\\.')}`).test(note(a).outcome), JSON.stringify(note(a)));
      // in a lesson too: recorded, still open, until said
      r = fix(m3);
      assert(r.status === 0 && new RegExp(`note ${b}: .*said in a lesson too.*note done ${b} --by`).test(r.stdout) && note(b).status === 'open' && note(b).corrected.join() === m3, r.stdout + JSON.stringify(note(b)));
      r = run(['resume', 'demo']);
      assert(/## Put right: 1 error of the tutor's own/.test(r.stdout) && new RegExp(`  ${b} done in place: msg:${m3.replace('.', '\\.')} · say it in a lesson`).test(r.stdout), r.stdout.slice(0, 1500));
      assert(run(['note', 'done', b, '--topic', 'demo', '--by', '2026-01-08.13', 'said in the lesson']).status === 0 && !/## Put right/.test(run(['resume', 'demo']).stdout), 'none left: no section');
      // an existing note gets the field later; a message corrected already is said, and counts only from a correction to come
      const old = notes().find(x => x.kind === 'hole' && x.status === 'open').id;
      r = run(['note', 'update', old, '--topic', 'demo', '--corrects', m2]);
      assert(r.status === 0 && new RegExp(`note: ${m2.replace('.', '\\.')} was corrected before`).test(r.stdout) && note(old).corrects.join() === m2 && !note(old).corrected, r.stdout + JSON.stringify(note(old)));
      assert(run(['note', 'update', old, '--topic', 'demo', '--in-lesson']).status === 0 && note(old).inLesson === true && note(old).corrects.join() === m2, 'in a lesson added, the message kept');
      assert(run(['note', 'update', old, '--topic', 'demo', '--corrects', 'none']).status === 0 && !note(old).corrects && note(old).inLesson, 'cleared: ' + JSON.stringify(note(old)));
      // a later correction of a message no open note names touches no note; check knows the fields
      assert(!/^note n/m.test(fix(m1).stdout), 'no note named it');
      assert(/^demo: ok/m.test(run(['check', 'demo']).stdout), run(['check', 'demo']).stdout);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('a rubric never reaches the browser: show prints it apart, post refuses a text that carries one, and the server strips it from every entry and hides a "rubric:" line', async () => {
    // (2026-12-04: corrections started from `show --raw`, which printed "(rubric: …)" under the
    // text, put six questions' rubrics on the learner's screen; and every entry went to the
    // browser with its `expect`)
    const SECRET = 'RUBRICSECRET: the spindle fibres pull the sister chromatids apart at anaphase';
    const run = (input, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', ...a], { env: ENV, input, encoding: 'utf8' });
    const jl = () => { const d = path.join(HOME, 'topics/cells/journal'); return fs.readdirSync(d).sort().flatMap(f => fs.readFileSync(path.join(d, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))); };
    const r = run('Spindle check.\n\n:::question\nWhat pulls the two copies apart, and when?\n:::', '--expect', SECRET);
    assert(r.status === 0 && /\+ rubric/.test(r.stdout), r.stderr + r.stdout);
    const q = jl().at(-1);
    assert(q.expect === SECRET, 'the rubric is stored for the tutor');
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    // show: the text on stdout, the rubric apart on stderr, so `show --raw > file` makes a clean correction
    const sh = spawnSync(process.execPath, [BIN, 'show', '--topic', 'cells', q.id, '--raw'], { env: ENV, encoding: 'utf8' });
    assert(sh.stdout.includes('What pulls the two copies apart') && !sh.stdout.includes('RUBRICSECRET') && sh.stderr.includes(SECRET), 'show: ' + sh.stdout + sh.stderr);
    // refused: a correction with show's old "(rubric: …)" line, a message repeating the open rubric, one repeating its own
    const before = jl().length;
    const c1 = run(q.text.replace('Spindle check.', 'Spindle check, again.') + `\n\n(rubric: ${SECRET})`, '--corrects', q.id, '--note', 'reworded');
    assert(c1.status !== 0 && /"rubric:" line/.test(c1.stderr), 'a correction with a rubric line: ' + c1.stderr);
    const c2 = run('Remember: the spindle fibres pull the sister chromatids apart at anaphase, as we said.', '--force');
    assert(c2.status !== 0 && new RegExp(`rubric of open question ${q.id.replace('.', '\\.')}`).test(c2.stderr), 'a message repeating an open rubric: ' + c2.stderr);
    const c3 = run('Name the stage.\n\n:::question\nWhich stage ends with the copies apart at opposite poles of the cell?\n:::', '--expect', 'which stage ends with the copies apart at opposite poles of the cell');
    assert(c3.status !== 0 && /--expect/.test(c3.stderr), 'a question that holds its own rubric: ' + c3.stderr);
    assert(jl().length === before, 'a refused post wrote something');
    // one in the journal anyway (as six were, before the fix): the open page gets it live, hidden
    execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.appendJournal('cells', [JSON.parse(process.argv[1])])`,
      JSON.stringify({ role: 'tutor', kind: 'correction', target: q.id, newText: `${q.text}\n\nNow RUBRICSHOWN.\n\n(rubric: a) ${SECRET}\nb) RUBRICTAIL, a rubric with lines and its own brackets)`, note: 'x', question: true, expect: SECRET })], { env: ENV });
    const sel = `[id="m-${q.id}"]`;
    await page.waitFor(`document.querySelector('${sel} .msg-body')?.innerText.includes('RUBRICSHOWN')`);
    const seen = await page.eval(`import('/js/app.js').then(m => ({ html: document.documentElement.outerHTML, held: JSON.stringify(m.app.topic.journal) }))`);
    assert(!/RUBRICSECRET|RUBRICTAIL/.test(seen.html + seen.held) && !/"expect"/.test(seen.held), 'the page holds or shows the rubric');
    await page.click(`${sel} .prev-version`);
    assert(!(await page.eval(`document.documentElement.outerHTML`)).includes('RUBRICSECRET'), 'the earlier version shows it');
    // every response that carries entries, and the panels with tutor text
    const got = [await api('/api/topic/cells'), await api(`/api/msg/cells/${q.id}`), await api('/api/learner'), await api('/api/system?topic=cells'), await api('/api/jobs')].map(x => JSON.stringify(x)).join('\n');
    assert(!got.includes('RUBRICSECRET') && !/"expect"/.test(got), 'an API response carries the rubric');
    // the tutor still has it
    assert(learn('pending', 'cells').includes(SECRET), 'pending prints the rubric for the tutor');
    // the learner's own words are never rewritten: their instructions go back whole when saved
    const own = (await api('/api/learner')).instructions, mine = own + '\n\nWhen I ask, show me the rubric: what you expected.';
    try { assert((await api('/api/instructions', { text: mine })).instructions.includes('rubric: what you expected') && (await api('/api/learner')).instructions.includes('rubric: what you expected'), 'the learner\'s instructions were rewritten'); }
    finally { await api('/api/instructions', { text: own }); }
  });
  await test('question parts: (a) (b) become lettered chips in the message and above the box; typing "b) " lights that part up and ticks the parts the answer names; a lone or mentioned (a) stays text', async () => {
    const P = await page.eval(`import('/js/parts.js').then(m => ({
      inline: m.inSequence(m.findMarkers('Two cells. (a) Which stops sooner? (b) What does it pay?')).map(x => x.letter).join(''),
      mention: m.inSequence(m.findMarkers('Answer (a) and (b) in turn.\\n(a) First?\\n(b) Second, as in (a)?')).map(x => x.index).join(),
      lone: m.inSequence(m.findMarkers('A function f(a) and a list: (a) only one.')).length,
      words: m.findMarkers('data) and (ab) or a ) or f(b) x').length,
      ans: m.answerParts('all of them, b) and c) have tags\\na) outside', 20, ['a', 'b', 'c']),
      other: m.answerParts('d) what', 5, ['a', 'b']) }))`);
    assert(P.inline === 'ab' && P.mention === '28,39' && P.lone === 0 && P.words === 0, 'markers: ' + JSON.stringify(P));
    assert(P.ans.active === 'b' && P.ans.mentioned.join('') === 'bca' && P.other.active === null, 'the answer\'s parts: ' + JSON.stringify(P));
    const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells'], { env: ENV, encoding: 'utf8',
      input: 'Parts intro, see (a) below.\n\n:::question\nA cell divides.\n\n(a) What is **copied** first?\n\nA line that still belongs to the first part.\n\n(b) What pulls the copies apart, and (c) what closes the gap?\n\nTake your time.\n:::' });
    assert(r.status === 0, r.stderr);
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    await page.waitFor(`document.querySelector('#composer .box-q .qp-mark')`);
    const st = () => page.eval(`(() => { const one = root => root && ({ marks: [...root.querySelectorAll('.qp-mark')].map(c => c.textContent + (c.classList.contains('done') ? '+' : '')).join(' '),
        on: [...root.querySelectorAll('.qp.on, .qp-block.on')].map(x => x.dataset.part + ':' + x.textContent.trim().slice(0, 24)).join(' | '), text: root.innerText });
      return { box: one(document.querySelector('#composer .box-q')), msg: one(document.querySelector('.msg.pending-q .callout-question .callout-body')), intro: document.querySelector('.msg.pending-q .msg-body > p').innerHTML }; })()`);
    let u = await st();
    assert(u.box.marks === 'a b c' && u.msg.marks === 'a b c' && !u.box.on && !u.msg.on, 'chips in both places, nothing lit: ' + JSON.stringify(u));
    assert(!/\(a\)|\(b\)/.test(u.msg.text) && u.intro.includes('(a)') && !u.intro.includes('qp-mark'), 'the markers are replaced in the question only: ' + JSON.stringify(u));
    await page.click('#answerBox'); await page.type('a) the DNA'); await sleep(150);
    u = await st();
    assert(u.box.marks === 'a+ b c' && u.msg.marks === 'a+ b c' && u.box.on === u.msg.on && /^a:a\s*What is copied first\? \| a:A line that still/.test(u.box.on), 'part a lit, with the paragraph that belongs to it: ' + JSON.stringify(u));
    await page.shot('question-parts');
    await page.type('\nc) a ring'); await sleep(150);
    u = await st();
    assert(u.box.marks === 'a+ b c+' && /^c:c\s*what closes the gap\?$/.test(u.msg.on), 'part c lit, without the closing line; b not yet named: ' + JSON.stringify(u));
    // leaving the box keeps the ticks and drops the light; an Ask is about something else
    await page.eval(`document.querySelector('#answerBox').blur()`); await sleep(100);
    u = await st();
    assert(u.msg.marks === 'a+ b c+' && !u.msg.on && !u.box.on, 'blurred: ' + JSON.stringify(u));
    await page.eval(`document.querySelector('.mode-ask').click()`); await sleep(150);
    u = await st();
    assert(u.msg.marks === 'a b c' && !u.msg.on, 'ask mode clears the marks: ' + JSON.stringify(u));
    await page.eval(`document.querySelector('.mode-answer').click()`);
    await page.eval(`(() => { const t = document.querySelector('#answerBox'); t.value = ''; t.dispatchEvent(new Event('input')); })()`);
  });
  await test('review queue: post --queue questions are held by the app and shown one at a time, the next right after the answer that released it (live and after a reload); nothing that arrives while the learner writes changes the text, the target, the thread or the scroll position', async () => {
    const say = entry => JSON.parse(execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); console.log(JSON.stringify(S.appendJournal('cells', [JSON.parse(process.argv[1])])[0]))`, JSON.stringify({ role: 'user', ...entry })], { env: ENV, encoding: 'utf8' }));
    const run = (input, ...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', ...a], { env: ENV, input, encoding: 'utf8' });
    const jl = () => fs.readdirSync(path.join(HOME, 'topics/cells/journal')).sort().flatMap(f => fs.readFileSync(path.join(HOME, 'topics/cells/journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    const Q = name => `${name} intro.\n\n:::question\n${name} QUESTION?\n:::`;
    const lastQ = () => jl().filter(e => e.question).at(-1);
    // the replay itself (journal.js queueState), on a journal from before questions were held: answered out of order
    const qsCode = "const S = require('./app/store'); let n = 0; const id = () => 'x.' + (++n); const q = queue => ({ id: id(), role: 'tutor', kind: 'message', question: true, queue, track: 'b' });"
      + " const a = r => ({ id: id(), role: 'user', kind: 'answer', replyTo: r, track: 'b' }); const q1 = q(true), q2 = q(true), q3 = q(true), a3 = a(q3.id), a1 = a(q1.id);"
      + " const J = [{ id: id(), kind: 'tracks', open: true }, q1, q2, q3, a3, a1]; const s = S.queueState(J); const names = new Map([[q1.id, 'q1'], [q2.id, 'q2'], [q3.id, 'q3'], [a1.id, 'a1'], [a3.id, 'a3']]);"
      + " const closed = S.queueState([...J, { id: id(), kind: 'tracks', open: false }]);"
      + " process.stdout.write(JSON.stringify({ open: s.open.map(e => names.get(e.id)), held: s.held.length, hidden: s.hidden.size, after: [...s.after].map(x => x.map(i => names.get(i)).join('<')), closed: closed.open.length + closed.held.length }));";
    const replay = JSON.parse(execFileSync(process.execPath, ['-e', qsCode], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(replay.open.join() === 'q2' && replay.held === 0 && replay.hidden === 0 && replay.after.join() === 'q2<a1' && replay.closed === 0, 'replay: one shown at a time; one answered while held is shown where it was posted; the next stands after the answer that released it; folding drops the queue: ' + JSON.stringify(replay));
    // found in review: a shown question the learner keeps answering past must not block the queue for good; the replay and
    // pendingQuestion must not disagree so that questions stay held with nothing on screen; a question is "passed over" from
    // where it was shown, not where it was posted; a queued question is not a reply to the learner's message
    const qs2 = "const S = require('./app/store'); let n = 0; const id = () => 'y.' + String(++n).padStart(3, '0'); const T = { id: id(), kind: 'tracks', open: true };"
      + " const q = (queue, track = 'b', x = {}) => ({ id: id(), ts: '2026-01-01T00:00:' + String(n).padStart(2, '0'), role: 'tutor', kind: 'message', question: true, ...(queue ? { queue } : {}), track, ...x });"
      + " const a = (r, track = 'b', x = {}) => ({ id: id(), ts: '2026-01-01T00:00:' + String(n).padStart(2, '0'), role: 'user', kind: 'answer', ...(r ? { replyTo: r } : {}), track, ...x });"
      + " const out = {};"
      + " { const old = q(true), J = [T, old]; for (let i = 0; i < 3; i++) { const p = q(false); J.push(p, a(p.id)); } const nq = q(true); J.push(nq); const s = S.queueState(J); out.aside = [s.open.length === 1 && s.open[0].id === nq.id, s.held.length, s.hidden.size]; }"
      + " { const pa = q(false, 'a'), pb = q(false), a1 = a(null), a2 = a(null), g = { id: id(), kind: 'grade', target: a1.id, questionId: pa.id }, h1 = q(true); const J = [T, pa, pb, a1, a2, g, h1]; const s = S.queueState(J);"
      + "   out.diverge = [S.pendingQuestion(J, 'b') === null, s.open.length, s.held.length]; }"
      + " { const qs = [1, 2, 3, 4, 5].map(() => q(true)), J = [T, ...qs]; for (const x of qs.slice(0, 4)) J.push(a(x.id)); out.passed = S.passedOver(J, qs[4]); }"
      + " { const pb = q(false), u = { ...a(null), kind: 'ask' }, top = q(true, 'b', { replyTo: u.id }); const J = [T, pb, u, top]; out.waiting = S.awaitingReply(J, 'b')?.id === u.id; }"
      + " process.stdout.write(JSON.stringify(out));";
    const r2 = JSON.parse(execFileSync(process.execPath, ['-e', qs2], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(r2.aside.join() === 'true,0,0', 'a shown review question passed over three times is set aside and the next one is shown: ' + JSON.stringify(r2));
    assert(r2.diverge.join() === 'true,1,0', 'nothing stays held when the thread has no open question: ' + JSON.stringify(r2));
    assert(r2.passed === 0, 'a question just revealed has not been passed over: ' + JSON.stringify(r2));
    assert(r2.waiting === true, 'a queued question is not the reply the learner is waiting for: ' + JSON.stringify(r2));
    assert(/only one thread is open/.test(run(Q('Early'), '--queue', '--expect', 'x').stderr), 'the queue needs the second thread');
    learn('track', 'cells', 'open', 'Lesson thread', 'Review thread');
    try {
      // (--now: both on screen from the start; posted the usual way, b's would wait for the learner's next send)
      assert(run(Q('Lesson-a'), '--track', 'a', '--expect', 'ra').status === 0 && run(Q('Lesson-b'), '--track', 'b', '--expect', 'rb', '--now').status === 0, 'the threads\' own questions');
      const pa = jl().filter(e => e.question).at(-2), pb = jl().filter(e => e.question).at(-1);
      assert(/needs a :::question/.test(run('No question here.', '--queue', '--expect', 'x').stderr) && /--expect/.test(run(Q('NoRubric'), '--queue').stderr), 'a queued question needs a question block and a rubric');
      const r1 = run(Q('Queued-one'), '--queue', '--expect', 'rubric one', '--skill', '1.1'), r2 = run(Q('Queued-two'), '--queue', '--expect', 'rubric two');
      assert(r1.status === 0 && r2.status === 0 && /review queue, thread b: 2 waiting; this one is held/.test(r2.stdout), r1.stderr + r2.stderr + r2.stdout);
      const [q1, q2] = jl().filter(e => e.queue);
      assert(q1.track === 'b' && q2.queue === true, 'queued in thread b: ' + JSON.stringify(q1));
      // corrected while held, never on the learner's screen: no "corrected" mark when it is shown (#214)
      const fix = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--corrects', q2.id, '--note', 'Replaced with a clearer one'], { env: ENV, input: Q('Queued-two').replace('intro.', 'intro, reworded.'), encoding: 'utf8' });
      assert(fix.status === 0 && /before the learner saw it/.test(fix.stdout) && jl().at(-1).unseen === true, fix.stderr + fix.stdout);
      const pend = learn('pending', 'cells');
      assert(pend.includes(pa.id) && pend.includes(pb.id) && (pend.match(/review queue, thread b: held/g) || []).length === 2 && pend.includes('rubric two'), 'pending lists each thread\'s question and what the queue holds: ' + pend);
      assert(/Review queue: 0 on the learner's screen, 2 held/.test(learn('resume', 'cells')), 'resume says what is shown and what is held');

      // ---- the UI, in thread b, staying there after sending
      await page.nav(`${BASE}/#/cells/learn`, 800);
      await page.eval(`localStorage['learn:track:cells'] = '"b"'; localStorage['learn:trackStay:cells'] = 'true'; for (const k of Object.keys(localStorage)) if (/^learn:(draft|qpick):/.test(k) && k.includes('cells')) localStorage.removeItem(k);`);
      // no tutor listens on this topic: what the page sends is recorded and written to the journal, not put in the tutor's inbox
      const open = async () => {
        await page.nav(`${BASE}/#/cells/learn`, 1200);
        await page.eval(`(() => { window.__sent = []; const of = window.fetch; window.fetch = async (u, o) => {
          if (!String(u).endsWith('/api/send')) return of(u, o);
          const b = JSON.parse(o.body); window.__sent.push(b); const { topic, cid, ...e } = b;
          const saved = await (await of('/api/append', { ...o, body: JSON.stringify({ topic, entries: [{ role: 'user', ...e }] }) })).json();
          return new Response(JSON.stringify(saved[0]), { status: 200, headers: { 'content-type': 'application/json' } }); }; })()`);
      };
      await open();
      const ui = () => page.eval(`(() => { const box = document.querySelector('#answerBox'); return { picks: [...document.querySelectorAll('.q-strip .q-pick')].map(b => b.textContent + (b.classList.contains('on') ? '*' : '')),
        box: document.querySelector('#composer .box-q')?.innerText || '', tab: document.querySelector('.track-tab.on .track-st')?.innerText || '', on: document.querySelector('.track-tab.on .track-letter')?.textContent || '',
        pend: document.querySelector('.msg.pending-q')?.dataset.id || null, answerThis: [...document.querySelectorAll('.answer-this')].filter(b => !b.hidden).map(b => b.dataset.q),
        tags: [...document.querySelectorAll('.thread .queue-tag')].map(b => b.textContent), ids: [...document.querySelectorAll('.thread .msg')].map(m => m.dataset.id), thread: document.querySelector('#thread').innerText,
        text: box?.value ?? null, focus: !!box && document.activeElement === box, top: Math.round(document.querySelector('#threadScroll').scrollTop), pill: !!document.querySelector('.newpill'), idle: !!document.querySelector('.thread-idle') }; })()`);
      const arrived = id => page.waitFor(`import('/js/app.js').then(m => m.app.topic.journal.some(e => e.id === '${id}'))`);
      const sent = () => page.eval(`window.__sent`);
      let u = await ui();
      assert(!u.picks.length && u.box.includes('Lesson-b QUESTION') && /your turn/.test(u.tab) && u.pend === pb.id && !u.tags.length && !u.thread.includes('Queued-') && !u.answerThis.length, 'one question on screen, the queued ones are held: ' + JSON.stringify({ ...u, thread: '' }));
      assert(await page.eval(`import('/js/app.js').then(m => m.app.topic.journal.filter(e => e._held).length)`) === 2, 'held questions are marked for the other views');

      // ---- the reproduction: the learner is writing in b, the tutor posts another queued question
      await page.click('#answerBox'); await page.type('half an answer to lesson b'); await sleep(200);
      const before = await ui();
      assert(run(Q('Queued-three'), '--queue', '--expect', 'rubric three').status === 0, 'third queued question');
      const q3 = jl().filter(e => e.queue).at(-1);
      await arrived(q3.id); await sleep(300);
      u = await ui();
      assert(u.text === 'half an answer to lesson b' && u.focus && u.box.includes('Lesson-b QUESTION') && u.on === 'B' && u.top === before.top && !u.picks.length && !u.thread.includes('Queued-') && !u.pill && u.ids.join() === before.ids.join(),
        'a queued question arriving while the learner writes changes nothing on screen: ' + JSON.stringify({ ...u, thread: '', ids: u.ids.length, top0: before.top }));
      await page.key('Enter', { meta: true });
      await page.waitFor(`document.querySelector('.msg.pending-q')?.dataset.id === '${q1.id}'`, { timeout: 4000 });
      const ansB = jl().filter(e => e.role === 'user').at(-1);
      assert((await sent())[0].replyTo === pb.id && ansB.text === 'half an answer to lesson b' && ansB.replyTo === pb.id && ansB.track === 'b', 'the answer went to the question it was written for: ' + JSON.stringify(await sent()));
      // answered: the first queued question is there at once, right after the answer; the others stay held
      u = await ui();
      assert(u.ids.slice(-2).join() === [ansB.id, q1.id].join() && u.tags.join() === 'Review question' && u.box.includes('Queued-one QUESTION') && !u.picks.length && u.text === '' && u.on === 'B'
        && /your turn/.test(u.tab) && !u.idle && !u.thread.includes('Queued-two') && !u.thread.includes('Queued-three'), 'the next question follows the answer, one only, and the thread is the learner\'s turn: ' + JSON.stringify({ ...u, thread: '', ids: u.ids.slice(-3) }));
      const p1 = learn('pending', 'cells'), res1 = learn('resume', 'cells');
      assert(p1.includes('review queue, thread b: shown to the learner now') && (p1.match(/review queue, thread b: held/g) || []).length === 2, 'pending says which one the learner sees: ' + p1);
      assert(/Review queue: 1 on the learner's screen, 2 held/.test(res1) && res1.includes(`${q1.id} SHOWN NOW`) && res1.includes(`${q2.id} held`), 'resume says which one the learner sees');

      // ---- writing the answer to queued one; a grade with feedback comes (held: the learner is answering), then an ordinary question
      await page.click('#answerBox'); await page.type('draft for queued one'); await sleep(200);
      const top1 = (await ui()).top;
      const g = run('Good, and here is why.', '--track', 'b', '--grade', 'correct', '--grade-of', ansB.id);
      assert(g.status === 0 && jl().find(e => e.kind === 'grade' && e.target === ansB.id)?.questionId === pb.id && /^held: the learner sees it right after their next send/m.test(g.stdout), g.stderr + g.stdout);
      const gMsg = jl().filter(e => e.role === 'tutor' && e.kind === 'message').at(-1);
      await page.waitFor(`!!document.querySelector('.held-note')`);
      u = await ui();
      assert(u.text === 'draft for queued one' && u.focus && u.box.includes('Queued-one QUESTION') && u.pend === q1.id && u.top === top1 && !u.pill && u.on === 'B' && !u.thread.includes('Good, and here is why.') && !await page.eval(`!!document.querySelector('.thread .verdict-correct')`),
        'a grade and its feedback are held while the learner answers: nothing on screen changes but a line under the conversation: ' + JSON.stringify({ ...u, thread: '', ids: 0, top1 }));
      // (--now: a question that must not wait, which can still arrive while they write)
      assert(run(Q('Lesson-b2'), '--track', 'b', '--expect', 'rb2', '--now').status === 0, 'an ordinary question next to the revealed one');
      const pb2 = lastQ();
      await page.waitFor(`document.querySelectorAll('.q-strip .q-pick').length === 2`);
      u = await ui();
      // two are open now: the box stays with the one being answered, the other can be picked (and nothing is lost)
      assert(u.text === 'draft for queued one' && u.focus && u.box.includes('Queued-one QUESTION') && u.pend === q1.id && u.top === top1 && u.picks.join() === 'Lesson,Review*' && u.answerThis.join() === pb2.id,
        'a new question while writing does not take the answer: ' + JSON.stringify({ ...u, thread: '', ids: 0, top1 }));
      await page.shot('review-queue');
      await page.click(`.q-pick[data-q="${pb2.id}"]`);
      u = await ui();
      assert(u.picks.join() === 'Lesson*,Review' && u.box.includes('Lesson-b2 QUESTION') && u.text === 'draft for queued one' && u.answerThis.join() === q1.id, 'the learner\'s own pick moves the target, the text stays: ' + JSON.stringify({ ...u, thread: '', ids: 0 }));
      await page.click(`.q-pick[data-q="${q1.id}"]`);
      await page.click('#answerBox'); await page.key('Enter', { meta: true });
      await page.waitFor(`!document.querySelector('.q-strip') && document.querySelector('.msg.pending-q')?.dataset.id === '${pb2.id}'`, { timeout: 4000 });
      const ans1 = jl().filter(e => e.role === 'user').at(-1);
      assert((await sent())[1].replyTo === q1.id && ans1.replyTo === q1.id && ans1.text === 'draft for queued one', 'the answer to the queued question names it: ' + JSON.stringify(await sent()));
      // sent: the feedback held meanwhile is shown right after it, with its grade mark on the answer it grades
      await page.waitFor(`!!document.querySelector('[id="m-${gMsg.id}"]') && !!document.querySelector('[id="m-${ansB.id}"] .verdict-correct') && !document.querySelector('.held-note')`, { timeout: 4000 });
      assert((await ui()).ids.slice(-2).join() === [ans1.id, gMsg.id].join(), 'the held feedback stands after the send that showed it');
      // the thread's own question is open: the next queued one waits for it
      u = await ui();
      assert(u.tags.join() === 'Review' && u.box.includes('Lesson-b2 QUESTION') && !u.thread.includes('Queued-two'), 'the queue waits while the thread has an open question: ' + JSON.stringify({ ...u, thread: '', ids: 0 }));
      const p2 = learn('pending', 'cells');
      assert(p2.includes(pb2.id) && !p2.includes(q1.id) && p2.includes(q2.id) && p2.includes(pa.id) && !p2.includes('shown to the learner now'), 'pending after one queue answer: ' + p2);
      // a question that answers go past says so: how long it has stood, how many answers went elsewhere, in which thread
      assert(p2.split('\n').some(l => l.startsWith(pb2.id) && /\(asked .*; 1 answer since went to other questions\)$/.test(l)), 'pending says what was passed over: ' + p2);
      // (one conversation is the default: an answer in b went past a's question too, and says it was in the other thread)
      assert(p2.split('\n').some(l => l.startsWith(pa.id) && /; 2 answers since went to other questions \(all in thread b\)\)$/.test(l)) && !/PASSED OVER/.test(p2), 'the other thread is counted, and named: ' + p2);
      assert(/Pending question \(thread b\)[\s\S]*?\(asked [^\n]*; 1 answer since went to other questions\)/.test(learn('resume', 'cells')), 'resume says it too');
      const poCode = "const S = require('./app/store'); const q = { id: 'q', role: 'tutor', track: 'b' }; let k = 0; const a = (r, t, kind = 'answer') => ({ id: 'a' + (k++), role: 'user', kind, replyTo: r, track: t });"
        + " const J = [a('x', 'b'), q, a('x', 'b'), a('y', 'b'), a('q2', 'a'), a(undefined, 'a'), a('z', 'b', 'ask'), a('z', 'b'), a('q', 'b'), a(undefined, 'b')];"
        + " process.stdout.write(S.passedOver(J, q) + ' ' + S.passedOver(J, q, { own: true }) + ' ' + S.PASSED_OVER);";
      const po = execFileSync(process.execPath, ['-e', poCode], { env: ENV, cwd: CODE, encoding: 'utf8' });
      assert(po === '5 3 3', 'passedOver counts answers to other questions after it, in both threads (own: its thread only; an answer naming no question in its own thread went to it): ' + po);
      // `wait` (in a copy of the data, so the running tutor doesn't take the message): which question, its rubric, what is left
      const waitOn = msg => {
        const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-queue-'));
        fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
        const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[333] };
        execFileSync(process.execPath, ['-e', `const S = require(${JSON.stringify(path.join(CODE, 'app', 'store.js'))}); S.ensureDir(S.INBOX); S.enqueue(JSON.parse(process.argv[1]))`, JSON.stringify({ ...msg, topic: 'cells' })], { env: cenv });
        const w = spawnSync(process.execPath, [BIN, 'wait'], { env: cenv, encoding: 'utf8', timeout: 15000 });
        fs.rmSync(copy, { recursive: true, force: true });
        return w.stdout + w.stderr;
      };
      let w = waitOn(ans1);
      assert(w.includes(`replying-to=${q1.id}`) && w.includes(`answers review-queue question ${q1.id} [skill 1.1]`) && w.includes('rubric: rubric one') && w.includes(`--grade-of ${ans1.id}`) && /2 held; none is on the learner's screen/.test(w), 'wait explains a queue answer: ' + w);
      // graded on its own; the thread's pending question is still the lesson one
      const g1 = run('Good.', '--track', 'b', '--grade', 'correct', '--grade-of', ans1.id);
      assert(g1.status === 0 && jl().find(e => e.kind === 'grade' && e.target === ans1.id)?.questionId === q1.id, g1.stderr + g1.stdout);
      assert(learn('pending', 'cells').includes(pb2.id), 'the lesson question of thread b is still open');

      // ---- the thread's question answered: the second queued one appears after that answer, with no reload
      const ansB2 = say({ kind: 'answer', text: 'my answer to lesson b2', track: 'b', replyTo: pb2.id });
      await page.waitFor(`document.querySelector('.msg.pending-q')?.dataset.id === '${q2.id}'`, { timeout: 4000 });
      u = await ui();
      // (the feedback on queued one was shown as posted: a's question, the only other one open, had been passed over twice by then, journal.js IGNORED)
      assert(u.ids.slice(-2).join() === [ansB2.id, q2.id].join() && u.tags.join() === 'Review,Review question' && u.box.includes('Queued-two QUESTION') && !u.thread.includes('Queued-three'), 'released by the answer, shown after it: ' + JSON.stringify({ ...u, thread: '', ids: u.ids.slice(-3) }));
      assert(await page.eval(`(() => { const m = document.querySelector('[id="m-${q2.id}"]'); return /intro, reworded/.test(m.innerText) && !m.querySelector('.badge-corrected, .corrected-line'); })()`), 'the question corrected while held reads as posted, unmarked');
      // a reload (or another device) shows the same conversation in the same order
      const order = u.ids.slice(-12).join();
      await open();
      u = await ui();
      assert(u.ids.slice(-12).join() === order && u.pend === q2.id && u.box.includes('Queued-two QUESTION') && !u.thread.includes('Queued-three') && /your turn/.test(u.tab), 'after a reload: ' + JSON.stringify({ ...u, thread: '', ids: u.ids.slice(-4) }));
      // the held one is in no other view either
      await page.nav(`${BASE}/#/cells/wiki/session/${q3.ts.slice(0, 10)}`, 900);
      assert(await page.eval(`document.querySelector('#center').innerText.includes('Queued-two') && !document.querySelector('#center').innerText.includes('Queued-three')`), 'the session page shows what was asked, not what is held');

      // ---- not staying: after sending in b the learner is taken to a (its question waits); b has the next one ready meanwhile
      await page.eval(`localStorage.removeItem('learn:trackStay:cells')`);
      await open();
      await page.click('#answerBox'); await page.type('answer to queued two');
      await page.key('Enter', { meta: true });
      await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'A'`, { timeout: 4000 });
      await page.waitFor(`document.querySelector('.track-tab.st-ready:not(.on) .track-letter')?.textContent === 'B'`, { timeout: 4000 });
      const ans2 = jl().filter(e => e.role === 'user').at(-1);
      assert((await sent())[0].replyTo === q2.id && ans2.replyTo === q2.id, 'answer two: ' + JSON.stringify(await sent()));
      w = waitOn(ans2);
      assert(/The learner already has the next one on screen \(0 more held\)\. Top it up/.test(w), 'wait says the next one is on screen and the queue runs low: ' + w);
      // (the review question this send showed is the queue's: not called a held reply of the tutor's as well)
      assert(!/your held repl/.test(w), 'a review question the send revealed is not a held reply: ' + w);
      await page.click('.track-tab:not(.on)');
      await page.waitFor(`document.querySelector('.msg.pending-q')?.dataset.id === '${q3.id}'`, { timeout: 4000 });
      u = await ui();
      assert(u.on === 'B' && /your turn/.test(u.tab) && !u.idle && u.ids.slice(-2).join() === [ans2.id, q3.id].join() && u.box.includes('Queued-three QUESTION'), 'thread b had the third question ready: ' + JSON.stringify({ ...u, thread: '', ids: u.ids.slice(-3) }));
      // skip closes a queued question too
      say({ kind: 'action', text: 'skip', track: 'b', replyTo: q3.id });
      await page.waitFor(`!document.querySelector('.msg.pending-q') && !document.querySelector('.queue-tag.open')`);
      { const pq = learn("pending", "cells"); assert(!/── review queue/.test(pq), "the queue is empty: " + pq); }

      // ---- nothing open in b, the learner writes a remark; a queued question arrives and is shown (nothing else is open: a's question
      // has been passed over by every answer since, journal.js IGNORED), but does not take the remark
      await page.click('#answerBox'); await page.type('a remark, not an answer'); await sleep(200);
      const top2 = (await ui()).top;
      const r4 = run(Q('Queued-four'), '--queue', '--expect', 'rubric four');
      assert(r4.status === 0 && /this one is on the learner's screen now/.test(r4.stdout), r4.stderr + r4.stdout);
      const q4 = jl().filter(e => e.queue).at(-1);
      await page.waitFor(`document.querySelector('#thread').innerText.includes('Queued-four QUESTION')`);
      u = await ui();
      assert(u.text === 'a remark, not an answer' && u.focus && !u.box && u.pend === null && u.top === top2 && u.pill && u.answerThis.join() === q4.id && u.on === 'B', 'a question shown while the learner writes a plain reply is not made its target: ' + JSON.stringify({ ...u, thread: '', ids: 0, top2 }));
      await page.key('Enter', { meta: true });
      // (taken to thread a, whose question waits; back in b the box, empty again, answers the open question)
      await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'A'`, { timeout: 4000 });
      await page.click('.track-tab:not(.on)');
      await page.waitFor(`document.querySelector('.msg.pending-q')?.dataset.id === '${q4.id}'`, { timeout: 4000 });
      assert(!('replyTo' in (await sent())[1]) && learn('pending', 'cells').includes(q4.id), 'the remark closed nothing: ' + JSON.stringify(await sent()));
      assert((await ui()).box.includes('Queued-four QUESTION'), 'with the box empty again it answers the open question');
      say({ kind: 'action', text: 'skip', track: 'b', replyTo: q4.id });
      await page.waitFor(`!document.querySelector('.msg.pending-q')`);

      // ---- the tutor folds the threads into one while the learner writes in b: the text comes along, the box keeps the focus
      await page.click('#answerBox'); await page.type('written in b, kept across the fold'); await sleep(200);
      learn('track', 'cells', 'close');
      await page.waitFor(`document.querySelector('#tracksBar').hidden`);
      u = await ui();
      assert(u.text === 'written in b, kept across the fold' && u.focus && u.thread.includes('Lesson-a QUESTION') && u.thread.includes('Queued-four QUESTION'), 'folding the threads keeps what was being written: ' + JSON.stringify({ ...u, thread: '', ids: 0 }));
      await page.eval(`(() => { const t = document.querySelector('#answerBox'); t.value = ''; t.dispatchEvent(new Event('input')); })()`);
    } finally {
      try { learn('track', 'cells', 'close'); } catch {}
      await page.eval(`for (const k of Object.keys(localStorage)) if (/^learn:(track|trackStay|draft|qpick)/.test(k) && k.includes('cells')) localStorage.removeItem(k);`);
    }
    assert(/cells: ok/.test(learn('check', 'cells')), 'check');
  });
  await test('a topic that appears whole (bin/learn new, a folder copied in) is in an open page\'s topic list without a reload, and a change of address alone opens it; gone, it leaves the list', async () => {
    const slug = 'appears', T = path.join(HOME, 'topics', slug);
    await page.nav(`${BASE}/?load=${Date.now()}#/demo/learn`, 1200);
    await page.waitFor(`import('/js/app.js').then(m => m.app.topic?.slug === 'demo')`, { timeout: 30000 });
    const listed = () => page.eval(`import('/js/app.js').then(m => m.app.topics.some(t => t.slug === '${slug}'))`);
    assert(!(await listed()), 'not there before');
    try {
      fs.cpSync(path.join(HOME, 'topics/cells'), T, { recursive: true });
      await page.waitFor(`import('/js/app.js').then(m => m.app.topics.some(t => t.slug === '${slug}'))`, { timeout: 30000 }).catch(() => { throw new Error('the open page\'s topic list never got the new topic'); });
      await page.eval(`location.hash = '#/${slug}/learn'`);
      await page.waitFor(`import('/js/app.js').then(m => m.app.topic?.slug === '${slug}')`, { timeout: 30000 });
    } finally {
      // (off the topic first: a page on a topic whose folder goes is another matter)
      await page.eval(`location.hash = '#/demo/learn'`).catch(() => {});
      await page.waitFor(`import('/js/app.js').then(m => m.app.topic?.slug === 'demo')`, { timeout: 30000 }).catch(() => {});
      fs.rmSync(T, { recursive: true, force: true });
    }
    await page.waitFor(`import('/js/app.js').then(m => !m.app.topics.some(t => t.slug === '${slug}'))`, { timeout: 30000 });
  });
  // feedback #15 (2026-12-21): the page threw in onEvent -> loadTopic, the server's topic payload a 500 on the missing topic.json
  await test('a topic whose folder is deleted while a page has it open: no page error, it leaves the menu, the page goes to another topic; the server says 404 for it', async () => {
    const slug = 'vanishes', T = path.join(HOME, 'topics', slug);
    const inApp = expr => page.eval(`import('/js/app.js').then(m => ${expr})`);
    fs.cpSync(path.join(HOME, 'topics/cells'), T, { recursive: true });
    try {
      await until(async () => (await api('/api/topics')).some(t => t.slug === slug), 'the server lists the topic', 60000);
      await page.nav(`${BASE}/?load=${Date.now()}#/${slug}/wiki`, 1200);
      await page.waitFor(`import('/js/app.js').then(m => m.app.topic?.slug === '${slug}')`, { timeout: 30000 });
      await sleep(400);   // (the copy's own file events have come and gone)
      fs.rmSync(T, { recursive: true, force: true });
      // and a 'topic' event for one of its files arriving after it went (the race the watcher now
      // guards against on its side), as the tab holding the event stream relays it to the others
      await page.eval(`new BroadcastChannel('learn-events').postMessage({ type: 'topic', topic: '${slug}', part: 'glossary.md' })`);
      await page.waitFor(`import('/js/app.js').then(m => !m.app.topics.some(t => t.slug === '${slug}') && m.app.topic && m.app.topic.slug !== '${slug}' && !!document.querySelector('#center').firstChild)`, { timeout: 30000 })
        .catch(async () => { throw new Error('the page stayed on the gone topic: ' + JSON.stringify(await inApp(`[m.app.topic?.slug, m.app.topics.map(t => t.slug), location.hash]`))); });
      const sel = await page.eval(`[...document.querySelectorAll('#topicSel option')].map(o => o.value)`);
      assert(!sel.includes(slug) && sel.includes('demo'), 'the menu: ' + JSON.stringify(sel));
      assert(!(await page.eval('location.hash')).includes(slug), 'the address still names it: ' + await page.eval('location.hash'));
      const r = await fetch(`${BASE}/api/topic/${slug}`);
      assert(r.status === 404 && /no such topic/.test((await r.json()).error), 'the topic payload: ' + r.status);
    } finally { fs.rmSync(T, { recursive: true, force: true }); }
  });
}
