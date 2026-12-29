// Acceptance tests: Two threads, held replies & later: visuals prepared ahead
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BASE, BIN, CODE, ENV, HOME, OUT, SPARE, assert, lastTutor, learn, page, post, sleep, test } from '../lib/harness.mjs';

export default async function () {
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
}
