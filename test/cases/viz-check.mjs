// Acceptance tests: Two threads, held replies & later: drawings checked
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromePath } from '../lib/chrome.mjs';
import { BIN, ENV, HOME, OUT, assert, learn, test, until } from '../lib/harness.mjs';

export default async function () {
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
}
