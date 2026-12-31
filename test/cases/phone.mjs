// Acceptance tests: Phone
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, BIN, CODE, ENV, HOME, api, assert, fakeLog, journal, learn, page, sleep, test, tutorOnDemo, until } from '../lib/harness.mjs';

export default async function () {
  // the text of the question the box answers: its copy above the box, or (hidden, as a phone starts:
  // #243) the question in the message the box marks
  const BOXQ = `(document.querySelector('#composer .box-q') || document.querySelector('#thread .msg.pending-q .callout-question'))?.innerText || ''`;
  // The tutor learned they were on the phone only from their first message, and then they waited
  // while it prepared: opening the app there tells a listening tutor, once (#185 follow-up).
  // (first of the phone tests: the server tells a topic's tutor once an hour)
  await test('phone: opening the app on a phone tells the listening tutor once (not a message, nothing in the conversation, nothing to reply to); not again on a reload; never from a desktop', async () => {
    const opened = () => fakeLog().filter(l => l.event === 'waited' && /OPENED THE APP ON THE PHONE/.test(l.out));
    // what the server answered each phone-open of demo (its log): told, or why not (server.js /api/phone-open)
    const phoneSaid = () => fs.readFileSync(path.join(HOME, 'state/server.log'), 'utf8').split('\n').filter(l => /phone-open demo: /.test(l) && !/ on the phone$/.test(l));
    const sid = () => JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8')).id;
    // The server tells a tutor listening on demo, once an hour a session, and not when the learner's
    // last message came from the phone. Earlier tests in the suite (a phone in the recaps and the
    // starred terms tests) could leave either, and this test waited out its clock on a notice the
    // server had decided not to send (#270): so those are met first.
    await tutorOnDemo();
    const lastUser = journal().filter(e => e.role === 'user' && !e.meta && !e.imported).at(-1);
    if (lastUser?.via === 'phone') {
      const sent = await api('/api/send', { topic: 'demo', kind: 'ask', text: 'Back at the desk: anything?' });
      await until(() => fakeLog().some(l => l.event === 'replied' && l.id === sent.id), 'a reply at the desk', 60000);
      await tutorOnDemo();
    }
    if (phoneSaid().some(l => l.includes(`the tutor is told (session ${sid()})`))) {
      const was = sid();
      await api('/api/handoff', { topic: 'demo', force: true });
      await until(() => sid() !== was, 'a fresh tutor', 60000);
      await tutorOnDemo();
    }
    let n0 = opened().length, j0 = journal().length;
    await page.nav(`${BASE}/#/demo/learn`, 300);
    await page.eval(`localStorage.removeItem('learn:phoneOpenTold:demo')`);
    // the desktop, a narrow window included: nothing
    await page.size(390, 844);
    await page.nav(`${BASE}/#/demo/learn`, 1500);
    assert(opened().length === n0 && journal().length === j0 && !fs.readdirSync(path.join(HOME, 'state/inbox')).some(f => /phone-open/.test(f)), 'a desktop window says nothing about a phone');
    try {
      await page.phone(390, 844);
      const l0 = phoneSaid().length;
      await page.nav(`${BASE}/#/demo/learn`, 300);
      // the server's answer, then the notice through `wait`: events, waited for as long as a busy machine needs
      let said = await until(() => phoneSaid()[l0], 'the server answered the phone', 60000);
      // (a tutor between two waits is "nobody heard": the app says it again when it next comes to the front)
      for (let i = 0; i < 3 && /no tutor listening|another topic/.test(said); i++) {
        await tutorOnDemo();
        n0 = opened().length; j0 = journal().length;
        const l1 = phoneSaid().length;
        await page.eval(`document.dispatchEvent(new Event('visibilitychange'))`);
        said = await until(() => phoneSaid()[l1], 'the server answered the phone again', 60000);
      }
      assert(/the tutor is told/.test(said), 'the server tells the tutor: ' + said);
      const out = (await until(() => opened()[n0], 'wait printed the phone notice', 60000)).out;
      assert(/── THE LEARNER OPENED THE APP ON THE PHONE ── Not a message/.test(out) && !/── (ANSWER|ASK|ACTION|PHONE-OPEN) /.test(out) && /\(no reply: /.test(out) && !/\(reply: /.test(out), 'wait: a notice, nothing to reply to: ' + out);
      // thread b closed or open, the tutor is told what fits: never to open b on the desk unasked
      assert(/queued in thread b \(|prepared, not posted: thread b isn't open/.test(out) && !/open b first/.test(out), 'wait: reviews ready without opening b unasked: ' + out);
      await sleep(800);
      // nothing in the journal for a phone that only came to the front (a glance at it in a pocket, #239)
      assert(journal().length === j0, 'opening is not noted: ' + JSON.stringify(journal().slice(j0)));
      // its first touch: only the app's note that the phone is in hand, for what it holds back (journal.js queueState, #220)
      await page.tap('#threadScroll', 300);
      await until(() => journal().length > j0, 'the phone noted at its first touch');
      await sleep(300);
      const added = journal().slice(j0);
      assert(added.length === 1 && added[0].kind === 'tag' && added[0].tag === 'phone' && added[0].role === 'system', 'nothing in the conversation: ' + JSON.stringify(added));
      assert(!fakeLog().some(l => l.event === 'replied' && /phone-open/.test(l.id || '')), 'the tutor did not take it for a message');
      // a reload, the app back from the background, a touch: not again (the app's own hour, and the server's; the journal has the phone)
      await page.nav(`${BASE}/#/demo/learn`, 1500);
      await page.tap('#threadScroll', 300);
      await sleep(500);
      assert(opened().length === n0 + 1 && journal().length === j0 + 1, 'told once, noted once: ' + opened().length + ' ' + JSON.stringify(journal().slice(j0)));
      const again = await api('/api/phone-open', { topic: 'demo' });
      assert(!again.told && /hour/.test(again.why) && !again.retry, 'the server tells a topic\'s tutor once an hour: ' + JSON.stringify(again));
    } finally {
      await page.size(1400, 900);
    }
    // a `wait` on older code prints any queued entry as "── <KIND>  id=… ──" and its text: the notice
    // must read for what it is there too, never as an answer or an ask
    const e = JSON.parse(execFileSync(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(path.join(CODE, 'app/session.js'))}).phoneOpenEntry('demo')))`], { env: ENV, encoding: 'utf8' }));
    assert(!['answer', 'ask', 'action', 'start', 'meta'].includes(e.kind) && e.role !== 'user' && /^\(Not a message from the learner/.test(e.text), 'what an older wait would print: ' + JSON.stringify(e));
  });
  // The learner reads and answers on a phone too (#185): a side panel there used to cover the
  // screen with its close button off it to the right, and the page scrolled sideways.
  await test('phone (390px, touch): every view fits the width, the bar too; the side panels cover the screen and close by their button, Esc and Back; text big enough to read and to type in; the desktop is as it was', async () => {
    // a fresh page: no reload left pending by an earlier test (one fires after 90 s without input).
    // (In the full suite the #189 steps below came back with an empty history log, a new page: that was
    // not such a reload but the tab's history being full, #203, now a step of its own below.)
    await page.eval(`location.reload()`).catch(() => {}); await sleep(1500);
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    const origin0 = await page.eval(`performance.timeOrigin`), pending0 = await page.eval(`!document.querySelector('#reloadBtn')?.hidden`);
    const desk = await page.eval(`({ dock: document.body.classList.contains('dock-open'), left: !document.body.classList.contains('left-closed'), stored: localStorage['learn:dockOpen'] })`);
    const state = () => page.eval(`({ dock: document.body.classList.contains('dock-open'), left: !document.body.classList.contains('left-closed'), overlay: !!history.state?.overlay })`);
    // (one thread: with two open the phone shows b alone, which may hold no message to measure)
    try { learn('track', '--topic', 'demo', 'close'); await sleep(300); } catch {}
    const deskZoom = await page.eval(`localStorage['learn:mapZoom'] ?? null`);
    // a desktop window narrowed past a phone's width: the panels close (open, they were two
    // overlays stacked, and Back left the page), and widened, they are back as they were
    await page.size(390, 844); await sleep(300);
    let n = await state();
    assert(!n.dock && !n.left && !n.overlay, 'narrowed: the panels closed: ' + JSON.stringify(n));
    await page.size(1400, 900); await sleep(300);
    n = await state();
    assert(n.dock === desk.dock && n.left === desk.left && await page.eval(`localStorage['learn:dockOpen']`) === desk.stored, 'widened: as they were: ' + JSON.stringify({ n, desk }));
    // widened with a panel open in the narrow window, a step taken inside it: its history entries
    // go with it, so the desktop's next Back is a real one (they stayed, and two Backs did nothing, #189)
    // (each step waits for what it does, not a fixed time; and every history call and popstate of the page from here
    // is logged, so a failure says what moved: this once landed on an entry without zzBefore in the full suite, and
    // passed alone and under load)
    const trace = () => page.eval(`(() => { const L = window.__hlog = [], t0 = performance.now(), at = () => Math.round(performance.now() - t0);
      for (const k of ['pushState', 'replaceState', 'go', 'back']) { const f = history[k].bind(history); history[k] = (...a) => { L.push(at() + ' ' + k + ' ' + JSON.stringify(a[0] ?? null) + ' @' + (new Error().stack.split('\\n')[2] || '').trim().replace(/^at /, '').replace(location.origin, '')); return f(...a); }; }
      addEventListener('popstate', () => L.push(at() + ' popstate ' + JSON.stringify(history.state)));
      addEventListener('hashchange', () => L.push(at() + ' hashchange ' + location.hash)); })()`);
    const hlog = () => page.eval(`(window.__hlog || []).join(' | ')`);
    const isPhone = on => page.waitFor(`document.documentElement.classList.contains('phone') === ${on}`);
    const deeper = async () => {
      await page.eval(`document.querySelector('#dockBtn').click()`); await page.waitFor(`!!history.state?.overlay && document.body.classList.contains('dock-open')`);
      await page.eval(`document.querySelector('.dock-head .seg button').click()`); await page.waitFor(`!!document.querySelector('.dock-body .gl-item')`);
      await page.eval(`document.querySelector('.dock-body .gl-item').click()`); await page.waitFor(`history.state?.dockStep === 1`);
      return page.eval(`({ dock: document.body.classList.contains('dock-open'), step: history.state?.dockStep || 0, overlay: !!history.state?.overlay, len: history.length })`);
    };
    // Both again with the tab's history full (#203): Chrome keeps 50 entries a tab and, full, drops the oldest one a page
    // pushed over without a tap (these scripted clicks are not taps), not the oldest of all. With 50 other pages before
    // the app's, that is the entry under the panel: go(-2) counted from the entries pushed went past the app's own, to the
    // page before it, which loaded (every full suite failed here on 12-07: a long suite's tab is full). The app's Back
    // goes no further than its own entries (web/js/back.js).
    for (const full of [false, true]) {
      const at = full ? ' (the tab\'s history full)' : '';
      if (full) {
        for (let i = 0; i < 50; i++) await page.nav(`data:text/html,${i}`, 20);
        await page.nav(`${BASE}/#/demo/learn`, 300); await page.waitFor(`!!document.querySelector('.thread')`);
      }
      const origin = await page.eval(`performance.timeOrigin`);
      await page.size(390, 844); await isPhone(true); await sleep(200);
      await trace();
      await page.eval(`history.replaceState({ ...(history.state || {}), zzBefore: 1 }, '')`);
      const deep = await deeper();
      await page.size(1400, 900); await isPhone(false);
      await page.waitFor(`!history.state?.overlay`).catch(() => {}); await sleep(300);
      n = { ...(await state()), before: await page.eval(`history.state?.zzBefore === 1`), hash: await page.eval(`location.hash`), len: await page.eval('history.length') };
      assert(deep.dock && deep.step === 1 && deep.overlay && (!full || deep.len === 50) && n.before && !n.overlay && n.hash === '#/demo/learn' && n.dock === desk.dock && n.left === desk.left, 'widened from a panel two entries deep' + at + ': back on the entry from before it: ' + JSON.stringify({ deep, n, desk, log: await hlog(), reloadedSinceStart: (await page.eval(`performance.timeOrigin`)) !== origin, reloadPendingAtStart: pending0 }));
      // the same two entries deep, and the page reloaded (a new version of the app, a pull to refresh): the app starts with
      // the panels closed and takes both entries back (from the entries themselves: it took one, the panel's own count was
      // gone with the reload, and the step's entry stayed, a Back that did nothing)
      await page.size(390, 844); await isPhone(true); await sleep(200);
      await page.eval(`history.replaceState({ ...(history.state || {}), zzBefore: 2 }, '')`);
      const deep2 = await deeper();
      await page.nav(`${BASE}/#/demo/learn`, 300);
      await page.waitFor(`!!document.querySelector('.thread') && !history.state?.overlay`).catch(() => {}); await sleep(300);
      const re = await page.eval(`({ before: history.state?.zzBefore === 2, overlay: !!history.state?.overlay, step: history.state?.dockStep || 0, dock: document.body.classList.contains('dock-open'), href: location.href })`);
      assert(deep2.step === 1 && (!full || deep2.len === 50) && re.before && !re.overlay && !re.dock, 'reloaded two entries deep' + at + ': the panel closed and both its entries taken back: ' + JSON.stringify({ deep2, re }));
      // a step back by the panel's own Back, then the panel closed by its button: on the page under it, in the app (full:
      // Chrome dropped the entry under the panel again, and none of the app's own is left below the panel's: that entry is
      // made the page's, and the closing goes on as after a Back)
      const origin3 = await page.eval(`performance.timeOrigin`);
      await page.eval(`history.replaceState({ ...(history.state || {}), zzBefore: 3 }, '')`);
      const deep3 = await deeper();
      await page.eval(`document.querySelector('.dock-body .crumb button').click()`); await page.waitFor(`history.state?.overlay && !history.state?.dockStep`).catch(() => {});
      await page.eval(`document.querySelector('.dock-head .icon-btn').click()`);
      await page.waitFor(`!history.state?.overlay && !document.body.classList.contains('dock-open')`).catch(() => {}); await sleep(300);
      const cl = await page.eval(`({ before: history.state?.zzBefore === 3, overlay: !!history.state?.overlay, step: history.state?.dockStep || 0, dock: document.body.classList.contains('dock-open'), same: performance.timeOrigin === ${origin3}, back: window.navigation?.currentEntry.index > 0 && navigation.entries()[navigation.currentEntry.index - 1].sameDocument })`);
      assert(deep3.step === 1 && (!full || deep3.len === 50) && cl.before && !cl.overlay && !cl.step && !cl.dock && cl.same && (!full || cl.back === false), 'a step back in the panel, then closed by its button' + at + ': on the page under it, in the app: ' + JSON.stringify({ deep3, cl }));
      await page.size(1400, 900); await isPhone(false);
    }
    try {
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/demo/learn`, 1500);
      assert(await page.eval(`document.documentElement.classList.contains('phone')`), 'the phone layout is on');
      // the topic's name reads whole: drawn over the select, on two lines if need be (the select cut it at "How LLMs v")
      const tn = await page.eval(`(() => { const n = document.querySelector('.topic-name'), s = document.querySelector('#topicSel'), b = n.getBoundingClientRect(), sb = s.getBoundingClientRect();
        return { text: n.textContent, opt: s.selectedOptions[0]?.text, whole: n.scrollHeight <= n.clientHeight + 1, inside: b.left >= sb.left && b.right <= sb.right && b.top >= sb.top && b.bottom <= sb.bottom, color: getComputedStyle(s).color }; })()`);
      assert(tn.text && tn.text === tn.opt && tn.whole && tn.inside && tn.color === 'rgba(0, 0, 0, 0)', 'the topic\'s name on a phone: ' + JSON.stringify(tn));
      // a glossary word has no href on a touch screen: a long press on a link opens the link menu, not a
      // selection for "Ask about this"; a link to a message keeps its own (#202)
      const words = await page.eval(`(() => { const t = [...document.querySelectorAll('.thread .term')]; return { n: t.length, href: t.filter(a => a.hasAttribute('href')).length }; })()`);
      assert(words.n > 0 && words.href === 0, 'glossary words on a phone: ' + JSON.stringify(words));
      let s = await state();
      assert(!s.dock && !s.left, 'a phone starts with the conversation, the panels closed: ' + JSON.stringify(s));
      for (const v of ['learn', 'map', 'tree', 'wiki', 'notebook', 'questions', 'system']) {
        await page.nav(`${BASE}/#/demo/${v}`, 900);
        const r = await page.eval(`(() => {
          const bar = [...document.querySelectorAll('.toolbar > *, .views a')].filter(e => e.offsetParent && e.getBoundingClientRect().width);
          return { w: innerWidth, sw: document.documentElement.scrollWidth, out: bar.filter(e => { const b = e.getBoundingClientRect(); return b.left < -0.5 || b.right > innerWidth + 0.5 || b.width < 30; }).map(e => e.id || e.className),
            label: document.querySelector('.views a.on')?.innerText.trim() };
        })()`);
        // (innerWidth stays 390: a page wider than the screen makes a phone zoom out to show it all)
        assert(r.w === 390 && r.sw <= 390, `${v}: the page is wider than the phone (${r.sw}px in ${r.w})`);
        assert(!r.out.length && (r.label || v === 'system'), `${v}: the bar's controls are not all on the screen, whole: ${r.out.join(', ')} (${r.label})`);
        await page.shot('phone-' + v);
        // the box for a question of their own: its placeholder whole in the box (it was cut at "kept here,")
        if (v === 'questions') {
          const ph = await page.eval(`(() => { const i = document.querySelector('#qAdd'), c = getComputedStyle(i), x = document.createElement('canvas').getContext('2d'); x.font = c.font;
            return { text: i.placeholder, need: Math.ceil(x.measureText(i.placeholder).width), room: i.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) }; })()`);
          assert(ph.text && ph.need <= ph.room, 'the kept question\'s placeholder fits the phone: ' + JSON.stringify(ph));
        }
        // the map opens at Fit: the whole of it on the screen (at 100% it was three screens wide),
        // and the desktop's zoom is left as it was
        if (v === 'map') {
          const m = await page.eval(`(() => { const b = document.querySelector('.map-svg').getBoundingClientRect(), v = document.querySelector('.map-canvas').parentElement.getBoundingClientRect();
            return { left: b.left, right: b.right, w: innerWidth, lvl: document.querySelector('#zoomLvl').textContent, stored: localStorage['learn:mapZoom'] ?? null, mid: Math.round((b.top + b.bottom) / 2 - (v.top + v.bottom) / 2), short: b.height < v.height / 2 }; })()`);
          assert(m.left >= 0 && m.right <= m.w && parseInt(m.lvl) < 100 && m.stored === deskZoom, 'the map on a phone starts at Fit: ' + JSON.stringify({ m, deskZoom }));
          // and in the middle of the canvas, not at its top over two thirds of empty dots
          assert(m.short && Math.abs(m.mid) <= 2, 'the map at Fit, in the middle of the screen: ' + JSON.stringify(m));
          // zoomed in, the map drawn again (map.json changed; a node's card closed by Back) keeps
          // the zoom and the place: it went back to Fit each time (#190)
          const zin = () => page.eval(`document.querySelector('.zoom button[title="Zoom in"]').click()`);
          await zin(); await zin(); await zin();
          await page.eval(`(() => { const b = document.querySelector('.map-canvas').parentElement; b.scrollLeft = 40; b.scrollTop = 30; })()`);
          const zoomed = () => page.eval(`(() => { const b = document.querySelector('.map-canvas').parentElement; return { lvl: document.querySelector('#zoomLvl').textContent, x: b.scrollLeft, y: b.scrollTop, title: document.querySelector('.view-bar h1').textContent }; })()`);
          const z0 = await zoomed();
          const mp = path.join(HOME, 'topics/demo/map.json'), mj = fs.readFileSync(mp, 'utf8');
          try {
            fs.writeFileSync(mp, mj.replace(/"title": "[^"]*/, '$& (redrawn)'));
            await page.waitFor(`/redrawn/.test(document.querySelector('.view-bar h1').textContent)`, { timeout: 5000 });
          } finally { fs.writeFileSync(mp, mj); }
          await page.waitFor(`!/redrawn/.test(document.querySelector('.view-bar h1').textContent)`, { timeout: 5000 });
          const z1 = await zoomed();
          await page.eval(`document.querySelector('.map-node').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`); await sleep(400);
          const card = await page.eval(`document.body.classList.contains('dock-open') && !!history.state?.overlay`);
          await page.eval(`history.back()`); await sleep(600);
          const z2 = await zoomed();
          assert(parseInt(z0.lvl) > parseInt(m.lvl) && z0.x > 0 && card && [z1, z2].every(z => z.lvl === z0.lvl && z.x === z0.x && z.y === z0.y) && !await page.eval(`document.body.classList.contains('dock-open')`),
            'the zoom and the place kept through a new map.json and a node\'s card closed by Back: ' + JSON.stringify({ fit: m.lvl, z0, z1, z2, card }));
          // Fit chosen again, a new map.json: at Fit still
          await page.eval(`[...document.querySelectorAll('.zoom button')].find(b => b.textContent === 'Fit').click()`);
          const fit = await zoomed();
          await page.eval(`import('/js/map.js').then(m => m.onTopic('map.json'))`); await sleep(200);
          assert((await zoomed()).lvl === fit.lvl && fit.lvl === m.lvl, 'Fit stays Fit when drawn again: ' + JSON.stringify({ fit, m }));
        }
      }
      await page.dark(false); await sleep(200); await page.shot('phone-wiki-light'); await page.dark(true);
      await page.nav(`${BASE}/#/demo/learn`, 1200);
      // the input: text at 16px (a smaller one makes iOS zoom in on focus), Send on the screen and big enough for a thumb
      // (#askBox: an earlier test can leave the box in Ask mode, which renames it)
      const box = await page.eval(`(() => { const t = document.querySelector('#answerBox, #askBox'), b = document.querySelector('.send-btn').getBoundingClientRect(); return { font: parseFloat(getComputedStyle(t).fontSize), send: [b.right <= innerWidth, b.bottom <= innerHeight, b.height >= 40], md: parseFloat(getComputedStyle(document.querySelector('.thread .md')).fontSize) }; })()`);
      assert(box.font >= 16 && box.send.every(Boolean) && box.md >= 15, 'the input and the text on a phone: ' + JSON.stringify(box));
      // the empty box's hint is one line (the desk's three took most of the box with the keyboard up), naming the markup
      const hl = await page.eval(`(() => { const hs = [...document.querySelectorAll('#composer .ta-back .ta-hint')], lh = hs[0] && parseFloat(getComputedStyle(hs[0]).lineHeight);
        return { n: hs.length, text: hs.map(x => x.textContent).join('|'), one: hs.every(x => x.getBoundingClientRect().height <= lh * 1.2 && x.scrollWidth <= x.clientWidth + 1) }; })()`);
      assert(hl.n === 1 && hl.one && /> /.test(hl.text), 'the empty box\'s hint on a phone: ' + JSON.stringify(hl));
      // the search: its results, without the keyboard line (arrows, Enter, Tab, Esc: nothing to a finger)
      await page.tap('#searchBtn', 400);
      await page.type('softmax'); await sleep(300);
      const sr = await page.eval(`({ rows: document.querySelectorAll('.search-box .sr-row, .search-box [class*="sr-"]').length, hint: getComputedStyle(document.querySelector('.search-hint')).display })`);
      assert(sr.rows > 0 && sr.hint === 'none', 'the search on a phone: ' + JSON.stringify(sr));
      await page.shot('phone-search');
      await page.key('Escape'); await sleep(300);
      // the skills sidebar: over the screen, closed by its own button
      await page.tap('#leftToggle', 400);
      s = await state();
      const cover = sel => page.eval(`(() => { const b = document.querySelector('${sel}').getBoundingClientRect(); return b.left === 0 && b.top === 0 && b.width === innerWidth && b.height === innerHeight; })()`);
      assert(s.left && s.overlay && await cover('#left'), 'the sidebar covers the screen: ' + JSON.stringify(s));
      await page.shot('phone-skills');
      await page.tap('#leftClose', 400);
      s = await state();
      assert(!s.left && !s.overlay, 'closed by its button, and the history entry it pushed is gone: ' + JSON.stringify(s));
      // the glossary: a term tapped in the conversation opens it over the screen, its close button on the screen
      // (in the full suite, earlier tests can leave the conversation's end with no glossary term in
      // it: a tutor remark that names one gives the step its term)
      if (!await page.eval(`!!document.querySelector('.thread .ref-term, .thread .term')`)) {
        // (two threads still open: post wants a thread, and the phone shows b)
        const say = (...a) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force', ...a], { env: ENV, input: 'A remark on the softmax, for the glossary on a phone.', encoding: 'utf8' });
        let r = say();
        if (r.status) r = say('--track', 'b', '--now');
        await until(() => page.eval(`!!document.querySelector('.thread .ref-term, .thread .term')`), 'a term in the conversation (post: ' + r.status + ' ' + String(r.stderr).slice(0, 300) + ')');
      }
      await page.eval(`(() => { const t = [...document.querySelectorAll('.thread .ref-term, .thread .term')].pop(); t.id = 'zz-phone-term'; })()`);
      await page.tap('#zz-phone-term', 600);
      s = await state();
      const close = await page.eval(`(() => { const b = document.querySelector('.dock-head .icon-btn').getBoundingClientRect(); return b.right <= innerWidth && b.left > innerWidth / 2 && b.top >= 0 && b.height >= 36; })()`);
      assert(s.dock && s.overlay && await cover('#dock') && close && await page.eval(`!!document.querySelector('.dock-body .crumb')`), 'a term opens over the screen, the close button in reach: ' + JSON.stringify(s));
      await page.shot('phone-term');
      await page.tap('.dock-head .icon-btn', 400);
      s = await state();
      assert(!s.dock && !s.overlay, 'closed by its button: ' + JSON.stringify(s));
      await page.tap('#dockBtn', 400);
      await page.shot('phone-glossary');
      await page.key('Escape'); await sleep(300);
      s = await state();
      assert(!s.dock && !s.overlay, 'closed by Esc: ' + JSON.stringify(s));
      await page.tap('#dockBtn', 400);
      await page.eval(`history.back()`); await sleep(400);
      s = await state();
      assert(!s.dock && !s.overlay && await page.eval(`location.hash === '#/demo/learn'`), 'closed by Back, and still in the app: ' + JSON.stringify(s));
      // Back inside the panel steps back through it: a term picked in the glossary goes back to
      // the glossary, and only the glossary (its first page) closes it
      const dockPage = () => page.eval(`({ dock: document.body.classList.contains('dock-open'), crumb: !!document.querySelector('.dock-body .crumb'), list: !!document.querySelector('.dock-body .gl-list'), overlay: !!history.state?.overlay, hash: location.hash })`);
      await page.tap('#dockBtn', 400);
      await page.tap('.dock-head .seg button', 300);   // (the panel opens on the term it last showed)
      await page.tap('.dock-body .gl-item', 400);
      s = await dockPage();
      assert(s.dock && s.crumb && s.overlay, 'a term from the glossary: ' + JSON.stringify(s));
      await page.eval(`history.back()`); await sleep(400);
      s = await dockPage();
      assert(s.dock && !s.crumb && s.list && s.overlay, 'Back from the term: the glossary again, the panel still open: ' + JSON.stringify(s));
      await page.eval(`history.back()`); await sleep(400);
      s = await dockPage();
      assert(!s.dock && !s.overlay && s.hash === '#/demo/learn', 'Back from the glossary closes the panel, in the app: ' + JSON.stringify(s));
      // the panel's own Back button takes the same step; its close button takes every step with it
      await page.tap('#dockBtn', 400);
      await page.tap('.dock-head .seg button', 300);
      await page.tap('.dock-body .gl-item', 400);
      await page.tap('.dock-body .crumb .btn', 400);
      s = await dockPage();
      assert(s.dock && s.list && s.overlay, 'the panel\'s Back button: the glossary: ' + JSON.stringify(s));
      await page.tap('.dock-body .gl-item', 400);
      await page.tap('.dock-head .icon-btn', 500);
      s = await dockPage();
      assert(!s.dock && !s.overlay && s.hash === '#/demo/learn', 'closed from a term by its button, no step of it left in the history: ' + JSON.stringify(s));
      // a term opened straight from the conversation is the panel's first page: Back closes it
      await page.tap('#zz-phone-term', 600);
      await page.eval(`history.back()`); await sleep(400);
      s = await dockPage();
      assert(!s.dock && !s.overlay, 'Back from a term opened from the conversation closes the panel: ' + JSON.stringify(s));
      // from inside the panel to a page in the middle: the panel's entries go, and one Back
      // returns to the conversation (they stayed behind the page, and Back did nothing visible)
      await page.tap('#zz-phone-term', 600);
      await page.tap('.dock-head .seg button', 300);
      await page.tap('.dock-body .gl-item', 400);
      await page.eval(`[...document.querySelectorAll('.dock-body button, .dock-body a')].find(b => /Open its page|Open in wiki/.test(b.textContent)).click()`); await sleep(700);
      s = await dockPage();
      assert(!s.dock && !s.overlay && /^#\/demo\/wiki\/term\//.test(s.hash), 'the term\'s page, the panel closed: ' + JSON.stringify(s));
      await page.eval(`history.back()`); await sleep(500);
      s = await dockPage();
      assert(!s.dock && !s.overlay && s.hash === '#/demo/learn', 'one Back from the page: the conversation, on the entry from before the panel: ' + JSON.stringify(s));
      // a map address naming a node: the node on the map, not its card over it
      const node = await page.eval(`import('/js/app.js').then(m => m.app.topic.map?.nodes?.[0]?.id)`);
      await page.nav(`${BASE}/#/demo/map/${encodeURIComponent(node)}`, 1200);
      s = await dockPage();
      assert(node && !s.dock && !s.overlay && await page.eval(`!!document.querySelector('.map-node.sel')`), 'a node named in the address: shown on the map: ' + JSON.stringify({ node, s }));
      await page.nav(`${BASE}/#/demo/learn`, 1200);
      // a popover fits the screen
      await page.tap('#status', 300);
      const pop = await page.eval(`(() => { const b = document.querySelector('.popover').getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth; })()`);
      await page.key('Escape');
      assert(pop, 'the tutor popover fits the phone');
      // on its side: the views join the controls' row, and the conversation keeps part of the height
      await page.phone(844, 390);
      await page.nav(`${BASE}/#/demo/learn`, 1200);
      const side = await page.eval(`({ phone: document.documentElement.classList.contains('phone'), sw: document.documentElement.scrollWidth, bar: document.querySelector('.toolbar').offsetHeight, read: document.querySelector('#threadScroll').clientHeight })`);
      await page.shot('phone-landscape');
      assert(side.phone && side.sw <= 844 && side.bar < 60 && side.read >= 60, 'a phone on its side: ' + JSON.stringify(side));
      // a touch tablet on its side is not a phone, and stays a tablet while the keyboard takes half
      // its height: the layout is the screen's, not the window's (the window under 500 px high
      // switched the phone's layout on while typing, the panels closing and opening with the keyboard, #191)
      await page.phone(1280, 800);
      await page.nav(`${BASE}/#/demo/learn`, 1200);
      const tablet = await state();
      await page.phone(1280, 380, 1280, 800); await sleep(400);
      const typing = { ...(await state()), phone: await page.eval(`document.documentElement.classList.contains('phone')`), h: await page.eval(`innerHeight`) };
      await page.phone(1280, 800); await sleep(300);
      assert(!typing.phone && typing.h === 380 && typing.dock === tablet.dock && typing.left === tablet.left && !await page.eval(`document.documentElement.classList.contains('phone')`), 'a tablet with the keyboard open keeps its layout: ' + JSON.stringify({ tablet, typing }));
    } finally {
      await page.size(1400, 900);
      await page.nav(`${BASE}/#/demo/learn`, 1200);
    }
    const after = await page.eval(`({ phone: document.documentElement.classList.contains('phone'), dock: document.body.classList.contains('dock-open'), left: !document.body.classList.contains('left-closed'), stored: localStorage['learn:dockOpen'] })`);
    assert(!after.phone && after.dock === desk.dock && after.left === desk.left && after.stored === desk.stored, 'the desktop is as it was: ' + JSON.stringify({ desk, after }));
  });
  // The phone is "not a replacement for the main one … mostly reviews", "somewhat orthogonal to the
  // desktop session", and the tutor "should be aware that I connected through mobile" (#185).
  await test('phone: what is sent from it says so (via "phone") and `wait` and `resume` tell the tutor; the phone shows thread b by itself and, with nothing waiting, asks for reviews; they come one at a time in b; the desk keeps thread a and its question; the next message from the computer says it is back', async () => {
    try { learn('track', '--topic', 'demo', 'close'); } catch {}
    await tutorOnDemo();
    const dq = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force', '--expect', 'anything'], { env: ENV, input: 'At the desk.\n\n:::question\nThe desk lesson question?\n:::', encoding: 'utf8' });
    assert(dq.status === 0, dq.stderr);
    const deskQ = journal().filter(e => e.role === 'tutor').at(-1);
    const user = () => journal().filter(e => e.role === 'user').at(-1);
    const waited = id => until(() => fakeLog().filter(l => l.event === 'waited' && l.out.includes(`id=${id} `)).at(-1)?.out, 'wait printed ' + id, 15000);
    try {
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/demo/learn`, 1500);
      // one thread: its open question is the desk's; the phone offers its own line
      await page.waitFor(`/waits for the desk/.test(document.querySelector('#phoneBar')?.innerText || '') && !!document.querySelector('#phoneReviews') && !!document.querySelector('#phoneReading')`, { timeout: 5000 });
      await page.shot('phone-line-empty');
      await page.tap('#phoneReviews', 100);
      // the (fake) tutor opens b for the ask, sent in a, and prepares there a moment: b's tab says
      // it is writing, a's no longer does (it said "writing…" until the reviews came)
      await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'B' && !/Fake phone review/.test(document.querySelector('#composer')?.innerText || '')`, { timeout: 15000 });
      const tabs = await page.eval(`Object.fromEntries([...document.querySelectorAll('.track-tab')].map(x => [x.querySelector('.track-letter').textContent, x.querySelector('.track-st-t')?.textContent || '']))`);
      assert(tabs.B === 'writing…' && tabs.A !== 'writing…', 'the tabs while the tutor prepares in b: ' + JSON.stringify(tabs));
      // the (fake) tutor opens thread b for the phone and queues two reviews there: the phone is in b, the first on screen
      await page.waitFor(`document.querySelector('.track-tab.on .track-letter')?.textContent === 'B' && /Fake phone review 1/.test(${BOXQ}) && !document.querySelector('#phoneBar')`, { timeout: 15000 });
      const asked = journal().find(e => e.role === 'user' && /^phone: review/.test(e.text || '') && e.ts > deskQ.ts);
      assert(asked?.via === 'phone' && asked.kind === 'action' && !asked.replyTo, 'the ask from the phone, no reply to the desk question: ' + JSON.stringify(asked));
      const w1 = await waited(asked.id);
      assert(/── THE LEARNER IS ON THE PHONE ── [^\n]*Teaching to the phone/.test(w1) && new RegExp(`id=${asked.id}  topic=demo.*via=phone`).test(w1), 'wait tells the tutor: ' + w1);
      await page.shot('phone-line-review');
      // (a send from the phone always stays in b: nothing to tick there, and the header stays one row)
      assert(await page.eval(`!document.querySelector('#trackStay') && document.querySelector('.box-h').getBoundingClientRect().height <= 50`), 'no "Stay here" on the phone, one row');
      // an answer: in b, from the phone, and the next review at once, still in b (never taken to a)
      await page.tap('#answerBox', 200); await page.type('a phone answer'); await page.tap('.send-btn', 300);
      await page.waitFor(`/Fake phone review 2/.test(${BOXQ}) && document.querySelector('.track-tab.on .track-letter')?.textContent === 'B'`, { timeout: 8000 });
      const ans = user();
      assert(ans.via === 'phone' && ans.track === 'b' && ans.kind === 'answer' && ans.text === 'a phone answer' && !ans.stay, 'answered in b, from the phone: ' + JSON.stringify(ans));
      const w2 = await waited(ans.id);
      // (what follows from it is said at the first of a run of phone messages, not above every one)
      assert(/via=phone/.test(w2) && /── THE LEARNER IS ON THE PHONE ── \(as with their last message/.test(w2) && !/Small screen/.test(w2), 'every message from the phone says so, the how once: ' + w2);
      assert(/→ ON THE PHONE: their last message/.test(learn('resume', 'demo')), 'resume says it too');
      await page.shot('phone-line-next');
    } finally {
      await page.size(1400, 900);
    }
    // the desk: thread a's question is still open, nothing of the phone's line took it
    await page.nav(`${BASE}/#/demo/learn`, 1500);
    assert(await page.eval(`import('/js/app.js').then(m => m.app.d.pendingBy?.a?.id)`) === deskQ.id, 'the desk lesson keeps its open question');
    assert(!(await page.eval(`!!document.querySelector('#phoneBar')`)), 'no phone bar on the desktop');
    await api('/api/send', { topic: 'demo', kind: 'ask', text: 'Back at the desk: what was the open question?', track: 'a' });
    const back = user();
    assert(!back.via, 'a message from the computer has no via: ' + JSON.stringify(back));
    assert(/── BACK AT THE COMPUTER ──/.test(await waited(back.id)), 'wait says they are back');
    assert(!/ON THE PHONE/.test(learn('resume', 'demo')), 'resume no longer says phone');
  });
  // One thread, the lesson's questions answered on the phone: the full "waits for the desk" bar came
  // back over each next question, in the middle of their work (#225, "popup re review vs reading even
  // though we were already doing questions"). A visit just begun still says it in full.
  await test('phone, one thread: the lesson question answered from the phone, the next one comes with the asks as a compact row, not the "waits for the desk" bar', async () => {
    try { learn('track', '--topic', 'demo', 'close'); } catch {}
    await tutorOnDemo();
    const dq = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--force', '--expect', 'anything'], { env: ENV, input: 'At the desk.\n\n:::question\nThe one-thread lesson question?\n:::', encoding: 'utf8' });
    assert(dq.status === 0, dq.stderr);
    const q = journal().filter(e => e.role === 'tutor').at(-1);
    try {
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/demo/learn`, 1500);
      // (the earlier tests' phone sends are not an hour old: the visit counts as begun only when the last send was from the desk)
      if (journal().filter(e => e.role === 'user' && !e.imported).at(-1)?.via === 'phone') {
        await api('/api/send', { topic: 'demo', kind: 'ask', text: 'From the desk, before the phone.' });
        await until(() => fakeLog().find(l => l.event === 'replied' && journal().find(e => e.id === l.id && /before the phone/.test(e.text || ''))), 'the reply to the desk');
      }
      const pend = await page.eval(`import('/js/app.js').then(m => m.app.d.pending?.id)`);
      await page.waitFor(`/waits for the desk/.test(document.querySelector('#phoneBar:not(.compact)')?.innerText || '')`, { timeout: 5000 });
      await api('/api/send', { topic: 'demo', kind: 'answer', text: 'my phone answer', replyTo: pend || q.id, via: 'phone' });
      await page.waitFor(`import('/js/app.js').then(m => { const p = m.app.d.pending; return !!p && p.id !== ${JSON.stringify(pend || q.id)} && /Fake follow-up/.test(p.text); })`, { timeout: 15000 });
      await page.waitFor(`!!document.querySelector('#phoneBar.compact #phoneReviews') && !/waits for the desk/.test(document.querySelector('#composer').innerText)`, { timeout: 5000 });
      await page.shot('phone-one-thread-working');
    } finally {
      await page.size(1400, 900);
      // (back at the desk, as the test before left it: the tests after begin a phone visit of their own)
      await api('/api/send', { topic: 'demo', kind: 'ask', text: 'Back at the desk after the one-thread phone.' });
      await until(() => fakeLog().find(l => l.event === 'replied' && journal().find(e => e.id === l.id && /one-thread phone/.test(e.text || ''))), 'the reply at the desk');
    }
  });
  // The phone bar where it used to be missing: after a review the app graded from its key (no reply
  // comes to it, so the phone waited on one forever), and above b's own lesson question (b is a
  // second lesson line by default, and the phone offered nothing but that question)
  await test('phone: the bar comes back after the last review was a pick the app graded; with b\'s own lesson question open its two asks are a compact row above it; a double tap sends one ask', async () => {
    try { learn('track', '--topic', 'demo', 'close'); } catch {}
    learn('track', '--topic', 'demo', 'open', 'Main thread', 'On the phone');
    const postB = (text, ...a) => { const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--track', 'b', ...a], { env: ENV, input: text, encoding: 'utf8' }); assert(r.status === 0, r.stderr); return journal().filter(e => e.role === 'tutor').at(-1); };
    const bar = () => page.eval(`(() => { const b = document.querySelector('#phoneBar'); return b ? { compact: b.classList.contains('compact'), n: b.querySelectorAll('button:not([disabled])').length, h: Math.min(...[...b.querySelectorAll('button')].map(x => x.getBoundingClientRect().height)), q: ${BOXQ} } : null; })()`);
    try {
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/demo/learn`, 1200);
      // (b empty: what earlier tests left open there is withdrawn)
      for (const id of await page.eval(`import('/js/app.js').then(m => [m.app.d.pendingBy.b?.id, ...(m.app.d.queueBy.b || []).map(e => e.id)].filter(Boolean))`)) learn('question', 'withdraw', 'demo', id);
      // a queued review with a key, picked: graded by the app, and the tutor (told no reply is needed) gives none
      const q = postB(':::question\nPhone pick: which one?\n- [ ] this\n- [ ] that\n:::', '--queue', '--key', 'b');
      // (a choice question on the phone: its cards in the conversation, not repeated in the box, #225;
      // nothing sent from the phone yet: a visit just begun, so the asks are there as a compact row, #218)
      await page.waitFor(`document.querySelector('[id="m-${q.id}"] .choices.live') && !document.querySelector('#composer .box-q') && !!document.querySelector('#phoneBar.compact')`);
      await api('/api/send', { topic: 'demo', kind: 'answer', text: 'b) that\n\nFAKE-NEVER', replyTo: q.id, track: 'b', choice: ['b'], via: 'phone' });
      await until(() => journal().find(e => e.kind === 'grade' && e.by === 'key' && e.target === journal().find(x => x.replyTo === q.id)?.id), 'the key grade');
      // (the tutor read it and has nothing more: the bar, saying so)
      await page.waitFor(`!!document.querySelector('#phoneBar:not(.compact) #phoneReviews') && /Nothing more is waiting here/.test(document.querySelector('#phoneBar').innerText)`, { timeout: 8000 });
      // while the tutor is at work after a phone answer (the batch ran dry between two reviews), no bar: it came up mid-flow (#225); back when it is done
      const busy = await page.eval(`(async () => { const { app } = await import('/js/app.js'), L = await import('/js/learn.js'), s0 = app.status, r = [];
        app.status = { ...s0, phase: 'thinking' }; L.onStatus(); r.push(!!document.querySelector('#phoneBar'));
        app.status = { ...s0, phase: 'listening', inbox: ['demo/x'] }; L.onStatus(); r.push(!!document.querySelector('#phoneBar'));
        app.status = s0; L.onStatus(); r.push(!!document.querySelector('#phoneBar')); return r.join(); })()`);
      assert(busy === 'false,false,true', 'the bar while the tutor works on the phone\'s answer: ' + busy);
      // b's own lesson question: it stays in the box, the asks a compact row above it
      postB('A lesson step in b.\n\n:::question\nThe b lesson question?\n:::', '--force', '--expect', 'anything');
      await page.waitFor(`!!document.querySelector('#phoneBar.compact') && /The b lesson question/.test(${BOXQ})`, { timeout: 5000 });
      const b = await bar();
      assert(b.compact && b.n === 2 && b.h >= 34, 'the compact row: ' + JSON.stringify(b));
      await page.shot('phone-line-lesson-q');
      // a double tap: one ask
      const n0 = journal().filter(e => e.role === 'user' && /^phone: something to read/.test(e.text || '')).length;
      await page.eval(`(() => { const x = document.querySelector('#phoneReading'); x.click(); x.click(); })()`);
      await until(() => fakeLog().find(l => l.event === 'replied' && journal().find(e => e.id === l.id && /^phone: something to read/.test(e.text || '') && e.track === 'b')), 'the reading');
      await sleep(600);
      const asks = journal().filter(e => e.role === 'user' && /^phone: something to read/.test(e.text || ''));
      assert(asks.length === n0 + 1 && asks.at(-1).track === 'b' && !asks.at(-1).replyTo, 'one ask, in b, no answer to b\'s question: ' + JSON.stringify(asks.slice(n0)));
      // the reading came; b's question is still open, and the row with it
      await page.waitFor(`!!document.querySelector('#phoneBar.compact') && /The b lesson question/.test(${BOXQ})`, { timeout: 5000 });
    } finally {
      await page.size(1400, 900);
    }
  });
  // The phone opened with a review queued in b for the desk, held behind a's desk question: the
  // phone showed nothing and offered nothing until the learner sent something (#218, #220); the
  // review had been corrected while held, and said "Corrected" on its first showing (#214). And
  // the box on a phone: no row of small buttons, a big Send (#216, #219); a popover that fits (#225).
  await test('phone: opened with a review held behind the desk\'s question, it shows in b at once, the asks a row above it, with no "Corrected" for what was changed before it was shown; the box has a big Send and no small buttons; the status popover fits a short screen', async () => {
    try { learn('track', '--topic', 'demo', 'close'); } catch {}
    learn('track', '--topic', 'demo', 'open', 'Main thread', 'Reviews');
    const post = (text, ...a) => { const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', ...a], { env: ENV, input: text, encoding: 'utf8' }); assert(r.status === 0, r.stderr); return r.stdout; };
    try {
      await page.nav(`${BASE}/#/demo/learn`, 1200);
      for (const id of await page.eval(`import('/js/app.js').then(m => [m.app.d.pendingBy.b?.id, ...(m.app.d.queueBy.b || []).map(e => e.id), ...m.app.d.qs.held.map(e => e.id)].filter(Boolean))`)) learn('question', 'withdraw', 'demo', id);
      // at the desk: a's question on screen, a review queued in b and held behind it, then corrected
      await api('/api/send', { topic: 'demo', kind: 'ask', text: 'At the desk again. FAKE-NEVER', track: 'a' });
      post('The desk step.\n\n:::question\nThe desk question for later?\n:::', '--track', 'a', '--force', '--expect', 'anything');
      post(':::question\nHeld review: first wording?\n:::', '--track', 'b', '--queue', '--expect', 'anything');
      const rq = journal().filter(e => e.role === 'tutor' && e.queue).at(-1);
      const out = post(':::question\nHeld review: better wording?\n:::', '--corrects', rq.id, '--note', 'Replaced with a clearer one', '--expect', 'anything');
      assert(!/error/i.test(out), out);
      await page.waitFor(`import('/js/app.js').then(m => m.app.d.qs.held.some(e => e.id === '${rq.id}'))`, { timeout: 5000 });
      // the phone: the review comes at once, the asks a row above it; the note goes in the journal at
      // the phone's first touch, not before (a glance at a phone in a pocket, #239)
      const j0 = journal().length;
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/demo/learn`, 1500);
      await page.waitFor(`/better wording/.test(${BOXQ}) && !!document.querySelector('#phoneBar.compact')`, { timeout: 8000 });
      assert(!journal().slice(j0).some(e => e.kind === 'tag' && e.tag === 'phone'), 'not noted before a touch: ' + JSON.stringify(journal().slice(j0)));
      await page.tap('#threadScroll', 300);
      await until(() => journal().slice(j0).some(e => e.kind === 'tag' && e.tag === 'phone'), 'the phone noted in the journal at its first touch');
      await sleep(300);
      assert(await page.eval(`/better wording/.test(${BOXQ}) && document.querySelectorAll('[id="m-${rq.id}"]').length === 1`), 'the review stays, drawn once, when the note comes');
      // the box's copy of an ordinary question starts hidden on a phone (#243): the eye shows it,
      // and the choice is kept for the device
      const qstate = () => page.eval(`({ q: !!document.querySelector('#composer .box-q'), label: document.querySelector('#composer .hideq')?.getAttribute('aria-label'), kept: localStorage['learn:qcollapsed'] ?? null })`);
      let qs = await qstate();
      assert(!qs.q && qs.label === 'Show question' && qs.kept === null, 'hidden at first on a phone: ' + JSON.stringify(qs));
      await page.tap('#composer .hideq', 300);
      qs = await qstate();
      assert(qs.q && qs.label === 'Hide question' && qs.kept === 'false', 'shown with the eye, and kept: ' + JSON.stringify(qs));
      await page.tap('#composer .hideq', 300);
      assert(!(await qstate()).q, 'hidden again');
      await page.eval(`localStorage.removeItem('learn:qcollapsed')`);
      const m = await page.eval(`(() => { const n = document.getElementById('m-${rq.id}'); return n ? { corrected: !!n.querySelector('.corrected-line, .badge-corrected, .prev-version'), text: n.innerText } : null; })()`);
      assert(m && !m.corrected && /better wording/.test(m.text), 'corrected before it was shown: no "Corrected" on it: ' + JSON.stringify(m));
      // the box: no row of small buttons, Send a thumb's size on the thumb's side, the same with the keyboard up
      const box = () => page.eval(`(() => { const f = document.querySelector('#composer .box-f'), s = f.querySelector('.send-btn').getBoundingClientRect(), q = f.querySelector('.quick');
        return { quick: !q || getComputedStyle(q).display === 'none', h: Math.round(s.height), w: Math.round(s.width), fw: Math.round(f.getBoundingClientRect().width), right: Math.round(innerWidth - s.right) }; })()`);
      const b1 = await box();
      assert(b1.quick && b1.h >= 46 && b1.w >= b1.fw * 0.5 && b1.right <= 24, 'the box on a phone: ' + JSON.stringify(b1));
      // its header on one row at 390 px (Answer/Ask, the thread tabs, the threads' info, Hide question, hide the box), every control a thumb can hit (#234)
      const head = await page.eval(`(() => { const hb = document.querySelector('#composer .box-h'), r = hb.getBoundingClientRect();
        const kids = [...hb.querySelectorAll('.mode-seg button, .track-tab, .track-info, .hideq, .hide-composer')].filter(x => x.offsetParent).map(x => { const b = x.getBoundingClientRect(); return { c: x.className.split(' ')[0], top: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right) }; });
        return { h: Math.round(r.height), w: Math.round(r.width), kids }; })()`);
      assert(head.kids.length >= 6 && new Set(head.kids.map(k => Math.round(k.top / 8))).size === 1 && head.h <= 52 && head.kids.every(k => k.right <= head.w + 12 && k.h >= 30 && k.w >= 30), 'the box header on one row: ' + JSON.stringify(head));
      await page.shot('phone-opened-review');
      await page.tap('#answerBox', 300);
      await page.phone(390, 420, 390, 844); await sleep(400);
      const b2 = { ...(await box()), bar: await page.eval(`getComputedStyle(document.querySelector('#phoneBar')).display`) };
      assert(b2.quick && b2.h >= 44 && b2.bar === 'none', 'with the keyboard up (the asks out of the way while writing): ' + JSON.stringify(b2));
      await page.shot('phone-opened-review-typing');
      // the tutor's status popover on that short screen: inside it, scrolling within itself
      await page.eval(`document.activeElement?.blur()`); await sleep(200);
      await page.tap('#status', 300);
      const pop = await page.eval(`(() => { const p = document.querySelector('.popover'); if (!p) return null; const b = p.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: innerHeight, scrolls: getComputedStyle(p).overflowY }; })()`);
      await page.shot('phone-status-short');
      await page.key('Escape');
      assert(pop && pop.top >= 0 && pop.bottom <= pop.h && pop.scrolls === 'auto', 'the popover fits a short phone screen: ' + JSON.stringify(pop));
      // the input hidden for reading: the asks in the corner, inside the screen
      await page.phone(390, 844); await sleep(300);
      await page.tap('#hideComposer', 400);
      const corner = await page.eval(`(() => { const b = document.querySelector('#phoneBar')?.getBoundingClientRect(), r = [...document.querySelectorAll('.corner-row > *')].map(x => x.getBoundingClientRect()); return b ? { left: Math.round(Math.min(b.left, ...r.map(x => x.left))), right: Math.round(Math.max(b.right, ...r.map(x => x.right))), w: innerWidth } : null; })()`);
      await page.shot('phone-opened-corner');
      await page.tap('.corner-answer', 400);
      assert(corner && corner.left >= 0 && corner.right <= corner.w, 'the asks in the corner fit: ' + JSON.stringify(corner));
      // the notes under the conversation say it in a line or two on the phone (#235): a reply held in b
      // behind b's review, and a phone message the tutor was given and hasn't answered
      await page.waitFor(`!!document.querySelector('#answerBox')`, { timeout: 3000 });
      const one = sel => page.eval(`(() => { const n = document.querySelector('${sel}'); return n ? { text: n.innerText.replace(/\\s+/g, ' ').trim(), h: Math.round(n.getBoundingClientRect().height) } : null; })()`);
      post('A reply held while b\'s review is on the phone.', '--track', 'b', '--force');
      await page.waitFor(`!!document.querySelector('.held-note')`, { timeout: 5000 });
      const notes = { held: await one('.held-note') };
      await page.shot('phone-held-note');
      await api('/api/send', { topic: 'demo', kind: 'ask', text: 'A phone ask left unanswered. FAKE-NEVER', track: 'b', via: 'phone' });
      const ask = journal().filter(e => e.role === 'user').at(-1);
      await page.waitFor(`!document.querySelector('.held-note')`, { timeout: 5000 });
      await page.eval(`(async () => { const { app } = await import('/js/app.js'), L = await import('/js/learn.js'); app.status = { ...app.status, phase: 'listening', inbox: [], stalled: ['demo/${ask.id}'] }; L.onStatus(); })()`);
      notes.stalled = await one('.typing.stalled');
      // (a real status from the server can land between the two and take the note away: set and read at once)
      if (!notes.stalled) notes.stalled = await page.eval(`(async () => { const { app } = await import('/js/app.js'), L = await import('/js/learn.js'); app.status = { ...app.status, phase: 'listening', inbox: [], stalled: ['demo/${ask.id}'] }; L.onStatus(); const n = document.querySelector('.typing.stalled'); return n ? { text: n.innerText.replace(/\\s+/g, ' ').trim(), h: Math.round(n.getBoundingClientRect().height) } : null; })()`);
      await page.eval(`import('/js/app.js').then(async ({ app }) => { const L = await import('/js/learn.js'); app.status = { ...app.status, stalled: [] }; L.onStatus(); })`);
      assert(notes.held && /^A reply ready in B: it comes with your next send\./.test(notes.held.text) && notes.held.h <= 84, 'the held note in a line (and its button): ' + JSON.stringify(notes));
      assert(notes.stalled && /^No reply yet\. Given to the tutor /.test(notes.stalled.text) && !/If one should have come/.test(notes.stalled.text) && notes.stalled.h <= 84, 'the stalled note in a line (and its buttons): ' + JSON.stringify(notes));
    } finally {
      await page.size(1400, 900);
    }
    // back at the computer: its first key says so, before any send, once
    const n0 = journal().length;
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    assert(journal().length === n0, 'opening the desk says nothing');
    await page.key('Shift'); await page.key('Shift');
    await until(() => journal().slice(n0).some(e => e.kind === 'tag' && e.tag === 'desk'), 'the desk noted');
    await sleep(500);
    assert(journal().slice(n0).length === 1, 'noted once: ' + JSON.stringify(journal().slice(n0)));
  });

  // A prepared visual on a phone (#194): its note was squeezed beside a long tag to a word or two a line, and
  // its labels came out at 5 to 8 px (a 600 to 760 wide viewBox in a 340 px column); "Full screen" shows the
  // same picture over the screen at its own size, closed by its button, Back and Esc
  await test('phone: a prepared visual\'s note reads in lines under its tag; "Full screen" shows the live picture at its own size over the screen, and its button, Back and Esc close it', async () => {
    const src = fs.readFileSync(path.join(HOME, 'topics/cells/visuals/ball-crosses.js'), 'utf8')
      .replace(/^simplified: .*$/m, 'simplified: a made-up scene for the tests, with a first sentence long enough to need several lines on a phone. Nothing here is real.\nkind: Study means + model');
    fs.writeFileSync(path.join(HOME, 'topics/cells/visuals/ball-noted.js'), src);
    const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--force'], { env: ENV, input: 'On the phone.\n\n![The ball on a phone](visual:ball-noted?step=2)\n', encoding: 'utf8' });
    const id = (r.stdout.match(/posted message (\S+)/) || [])[1];
    assert(r.status === 0 && id, r.stdout + r.stderr);
    const sel = `.msg[data-id="${id}"] .viz-visual`;
    const view = () => page.eval(`(() => { const v = document.querySelector('${sel}'), b = v.getBoundingClientRect(), svg = v.querySelector('.sc-svg'), t = [...svg.querySelectorAll('text')].find(x => x.textContent === 'left room'), m = t.getScreenCTM();
      return { big: v.classList.contains('viz-big'), cover: b.left === 0 && b.top === 0 && b.width === innerWidth && b.height === innerHeight, svgW: Math.round(svg.getBoundingClientRect().width), px: +(parseFloat(getComputedStyle(t).fontSize) * Math.sqrt(m.a * m.d - m.b * m.c)).toFixed(1),
        count: v.querySelector('.sc-count')?.textContent, hint: getComputedStyle(v.querySelector('.visual-big-hint')).display !== 'none', close: (() => { const c = v.querySelector('.visual-big-head .icon-btn').getBoundingClientRect(); return c.width > 0 && c.right <= innerWidth && c.top >= 0 && c.height >= 36; })(), vizBig: !!history.state?.vizBig, hash: location.hash, sw: document.documentElement.scrollWidth }; })()`);
    try {
      // the desktop: no full screen button and no head, Print as it was
      await page.nav(`${BASE}/#/cells/learn`, 1500);
      await page.waitFor(`!!document.querySelector('${sel} .sc-svg circle')`);
      const desk = await page.eval(`(() => { const v = document.querySelector('${sel}'); return { big: getComputedStyle(v.querySelector('.visual-big-btn')).display, head: getComputedStyle(v.querySelector('.visual-big-head')).display, print: getComputedStyle(v.querySelector('.visual-print')).display }; })()`);
      assert(desk.big === 'none' && desk.head === 'none' && desk.print !== 'none', 'the desktop as it was: ' + JSON.stringify(desk));
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/cells/learn`, 1500);
      await page.waitFor(`!!document.querySelector('${sel} .sc-svg circle')`);
      await page.eval(`document.querySelector('${sel}').scrollIntoView({ block: 'center' })`); await sleep(200);
      const note = await page.eval(`(() => { const n = document.querySelector('${sel} .visual-note'), b = n.querySelector('.visual-note-body'), tag = n.querySelector('.visual-note-tag'), print = n.querySelector('.visual-print'), big = n.querySelector('.visual-big-btn');
        return { note: n.getBoundingClientRect().width, body: b.getBoundingClientRect().width, under: b.getBoundingClientRect().top >= tag.getBoundingClientRect().bottom - 1, print: getComputedStyle(print).display, big: big.getBoundingClientRect().height }; })()`);
      assert(note.body >= note.note * 0.6 && note.under && note.print === 'none' && note.big >= 32, 'the note under its tag, the width of the box; Full screen instead of Print: ' + JSON.stringify(note));
      let v = await view();
      assert(!v.big && v.svgW < 390 && v.px < 9, 'in the column: the whole picture, small: ' + JSON.stringify(v));
      await page.shot('phone-visual');
      await page.tap(`${sel} .visual-big-btn`, 500);
      v = await view();
      assert(v.big && v.cover && v.svgW === 600 && v.px >= 11.5 && v.close && v.vizBig && v.count === '2 / 3' && v.sw <= 390 && v.hint, 'full screen: over the screen, at its own size, the same step: ' + JSON.stringify(v));
      await page.shot('phone-visual-full'); await page.dark(false); await sleep(200); await page.shot('phone-visual-full-light'); await page.dark(true);
      // still live: Next steps it there
      await page.tap(`${sel} .sc-main`, 400);
      assert((await view()).count === '3 / 3', 'the steps work in the full screen view');
      await page.tap(`${sel} .visual-big-head .icon-btn`, 500);
      v = await view();
      assert(!v.big && !v.vizBig && v.hash === '#/cells/learn', 'closed by its button, its history entry gone: ' + JSON.stringify(v));
      await page.tap(`${sel} .visual-big-btn`, 400);
      await page.eval(`history.back()`); await sleep(400);
      v = await view();
      assert(!v.big && v.hash === '#/cells/learn', 'closed by Back, in the app: ' + JSON.stringify(v));
      await page.tap(`${sel} .visual-big-btn`, 400);
      await page.key('Escape'); await sleep(400);
      v = await view();
      assert(!v.big && !v.vizBig, 'closed by Esc: ' + JSON.stringify(v));
      // the same picture in the side panel (a message opened there): full screen over the panel; Back
      // and Esc close the picture and leave the panel as it was (one Back closed both, or stepped the
      // panel back under it; Esc closed the panel and left an entry with nothing open)
      const hist = () => page.eval(`({ len: history.length, overlay: !!history.state?.overlay, vizBig: history.state?.vizBig || 0, dock: document.body.classList.contains('dock-open'), big: document.querySelectorAll('.viz-visual.viz-big').length, on: document.documentElement.classList.contains('viz-big-on') })`);
      const dsel = `#dock .viz-visual[data-visual="ball-noted"]`;
      // the conversation drawn again while it is full screen (the tutor's tags or pictures changed): the same live
      // picture stays full screen, at its step, and one Back closes it (#196: it closed and left its entry, a dead Back)
      await page.tap(`${sel} .visual-big-btn`, 400);
      await page.eval(`window.__bigBox = document.querySelector('${sel}')`);
      const t0 = { ...(await hist()), count: (await view()).count };
      await page.eval(`import('/js/learn.js').then(m => m.onTopic('tags.json'))`); await sleep(400);
      const t1 = { ...(await hist()), same: await page.eval(`document.querySelector('${sel}') === window.__bigBox && window.__bigBox.classList.contains('viz-big')`), count: (await view()).count };
      assert(t1.same && t1.big === 1 && t1.on && t1.vizBig === t0.vizBig && t1.len === t0.len && t1.count === t0.count, 'the conversation drawn again: the picture stays full screen, as it was: ' + JSON.stringify({ t0, t1 }));
      await page.eval(`history.back()`); await sleep(400);
      v = await hist();
      assert(!v.big && !v.vizBig && !v.on, 'then one Back closes it: ' + JSON.stringify(v));
      const base = await hist();
      await page.eval(`import('/js/panels.js').then(m => m.openDock('msg', '${id}'))`);
      await page.waitFor(`!!document.querySelector('${dsel} .sc-svg circle')`);
      const inDock = await hist();
      for (const how of ['back', 'esc']) {
        await page.tap(`${dsel} .visual-big-btn`, 400);
        const open = await hist();
        if (how === 'back') await page.eval(`history.back()`); else await page.key('Escape');
        await sleep(400);
        const after = await hist();
        assert(open.big === 1 && open.dock && after.dock && after.overlay && !after.big && !after.vizBig && !after.on && after.len === open.len,
          `full screen inside the side panel, closed by ${how}: the panel stays: ` + JSON.stringify({ base, inDock, open, after }));
      }
      // the panel drawn again (a topic file changed) with its picture full screen: the same live picture stays full screen;
      // a picture whose place is gone closes and takes its entry back, so the next Back is a real one (#196)
      await page.tap(`${dsel} .visual-big-btn`, 400);
      await page.eval(`window.__bigBox = document.querySelector('${dsel}')`);
      const d0 = await hist();
      await page.eval(`import('/js/panels.js').then(m => m.renderDock())`); await sleep(400);
      let kept = { ...(await hist()), same: await page.eval(`document.querySelector('${dsel}') === window.__bigBox && window.__bigBox.classList.contains('viz-big')`) };
      assert(kept.same && kept.dock && kept.big === 1 && kept.vizBig === d0.vizBig && kept.len === d0.len, 'the side panel drawn again: the picture stays full screen: ' + JSON.stringify({ d0, kept }));
      await page.eval(`document.querySelector('#dock .dock-body').replaceChildren()`); await sleep(400);
      v = await hist();
      assert(!v.big && !v.vizBig && !v.on && v.dock && v.overlay, 'its place gone: it closes, its entry taken back, the panel stays: ' + JSON.stringify({ d0, v }));
      await page.eval(`history.back()`); await sleep(400);
      v = await hist();
      assert(!v.dock && !v.overlay && !v.big, 'then Back closes the panel: ' + JSON.stringify(v));
      // somewhere else from inside the picture full screen (a link in its note, a term in it on a wiki
      // page): its entry goes first, and Back from there comes back to the conversation, not to a dead entry
      await page.eval(`history.replaceState({ ...(history.state || {}), zzBase: 1 }, '')`);
      await page.tap(`${sel} .visual-big-btn`, 400);
      await page.eval(`import('/js/app.js').then(m => m.go('wiki'))`);
      await page.waitFor(`location.hash === '#/cells/wiki'`); await sleep(300);
      const away = await hist();
      await page.eval(`history.back()`);
      await page.waitFor(`location.hash === '#/cells/learn' && !!document.querySelector('${sel} .sc-svg circle')`); await sleep(300);
      v = { ...(await hist()), zzBase: await page.eval(`history.state?.zzBase === 1`) };
      assert(!away.vizBig && !away.big && !away.on && v.zzBase && !v.vizBig && !v.big && away.len === v.len, 'away from a full screen picture and back: ' + JSON.stringify({ away, v }));
      // a window widened past a phone's width with the picture full screen (and a panel opened from a
      // label inside it): their entries go with them, the desktop's next Back is a real one (#189)
      await page.eval(`history.replaceState({ ...(history.state || {}), zzBase: 1 }, '')`);
      await page.tap(`${sel} .visual-big-btn`, 400);
      await page.eval(`import('/js/panels.js').then(m => m.openDock('term', 'organelle'))`); await sleep(400);
      const deep = await hist();
      await page.size(1400, 900); await sleep(600);
      v = { ...(await hist()), zzBase: await page.eval(`history.state?.zzBase === 1`), cls: await page.eval(`!!document.querySelector('.viz-big')`) };
      assert(deep.vizBig && deep.overlay && v.zzBase && !v.vizBig && !v.overlay && !v.cls && !v.on, 'widened from a full screen picture with a panel over it: back on the entry from before: ' + JSON.stringify({ deep, v }));
      // on its side: the whole picture at its own size, nothing to scroll
      await page.phone(844, 390);
      await page.nav(`${BASE}/#/cells/learn`, 1500);
      await page.waitFor(`!!document.querySelector('${sel} .sc-svg circle')`);
      await page.eval(`document.querySelector('${sel} .visual-big-btn').click()`); await sleep(400);
      const side = await page.eval(`(() => { const st = document.querySelector('${sel} .sc-stage'); return { scroll: st.scrollWidth - st.clientWidth, w: Math.round(st.querySelector('.sc-svg').getBoundingClientRect().width), hint: getComputedStyle(document.querySelector('${sel} .visual-big-hint')).display !== 'none' }; })()`);
      await page.shot('phone-visual-full-landscape');
      await page.eval(`history.back()`); await sleep(300);
      assert(side.scroll <= 1 && side.w === 600 && !side.hint, 'a phone on its side: the whole picture at its own size: ' + JSON.stringify(side));
      // reloaded with the picture full screen (the app reloads itself for a new version while the phone is put away):
      // the start takes its entry back with the panels', so the first Back is a real one (it stayed: a Back that did nothing)
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/cells/learn`, 1500);
      await page.waitFor(`!!document.querySelector('${sel} .sc-svg circle')`);
      await page.eval(`history.replaceState({ ...(history.state || {}), zzBase: 3 }, '')`);
      await page.tap(`${sel} .visual-big-btn`, 400);
      const rb = await hist();
      await page.nav(`${BASE}/#/cells/learn`, 300);
      await page.waitFor(`!!document.querySelector('${sel} .sc-svg circle') && !history.state?.vizBig`).catch(() => {}); await sleep(300);
      v = { ...(await hist()), zzBase: await page.eval(`history.state?.zzBase === 3`) };
      assert(rb.vizBig === 1 && v.zzBase && !v.vizBig && !v.big && !v.on, 'reloaded with a picture full screen: its entry taken back: ' + JSON.stringify({ rb, v }));
    } finally {
      await page.size(1400, 900);
      fs.rmSync(path.join(HOME, 'topics/cells/visuals/ball-noted.js'), { force: true });
    }
  });

  await test('phone: a viz js drawing the column shrinks has "Full screen" too: its svg at its own width over the screen, the box scrolled sideways with its head in view; one that fits has no button; the desktop none (#197)', async () => {
    const svgOf = (w, h, label) => `const svg = d3.select(el).append('svg').attr('viewBox', '0 0 ${w} ${h}').attr('width', '100%').style('max-width', '${w}px');\nsvg.append('rect').attr('x', 4).attr('y', 4).attr('width', ${w - 8}).attr('height', ${h - 8}).attr('fill', 'none').attr('stroke', 'var(--muted)');\nsvg.append('text').attr('x', 20).attr('y', ${h / 2}).attr('font-size', 12).attr('fill', 'var(--fg)').text('${label}');`;
    const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--force'], { env: ENV, input: 'Two drawings.\n\n```viz js\n' + svgOf(640, 220, 'a label far too small') + '\n```\n\nAnd a small one.\n\n```viz js\n' + svgOf(200, 60, 'fits') + '\n```\n', encoding: 'utf8' });
    const id = (r.stdout.match(/posted message (\S+)/) || [])[1];
    assert(r.status === 0 && id, r.stdout + r.stderr);
    const [wide, small] = [0, 1].map(i => `document.querySelectorAll('.msg[data-id="${id}"] .viz-js')[${i}]`);
    const look = () => page.eval(`(() => { const v = ${wide}, s = ${small}, b = v.getBoundingClientRect(), svg = v.querySelector('svg'), t = svg.querySelector('text'), m = t.getScreenCTM(), c = v.querySelector('.visual-big-head .icon-btn').getBoundingClientRect(), shown = e => !!e && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0;
      return { btn: shown(v.querySelector('.viz-big-row')), smallBtn: shown(s.querySelector('.viz-big-row')), big: v.classList.contains('viz-big'), cover: b.left === 0 && b.top === 0 && b.width === innerWidth && b.height === innerHeight,
        svgW: Math.round(svg.getBoundingClientRect().width), px: +(parseFloat(getComputedStyle(t).fontSize) * Math.sqrt(m.a * m.d - m.b * m.c)).toFixed(1), close: c.width > 0 && c.left >= 0 && c.right <= innerWidth && c.top >= 0, vizBig: history.state?.vizBig || 0,
        hint: shown(v.querySelector(".visual-big-hint")), sw: document.documentElement.scrollWidth }; })()`);
    try {
      await page.nav(`${BASE}/#/cells/learn`, 1500);
      await page.waitFor(`!!${wide}?.querySelector('svg text')`);
      let v = await look();
      assert(!v.btn && !v.smallBtn && !v.big, 'the desktop: no full screen button: ' + JSON.stringify(v));
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/cells/learn`, 1500);
      await page.waitFor(`!!${wide}?.querySelector('svg text')`);
      await page.eval(`${wide}.scrollIntoView({ block: 'center' })`); await sleep(300);
      v = await look();
      assert(v.btn && !v.smallBtn && !v.big && v.px < 9, 'in the column: the shrunk drawing has the button, the one that fits none: ' + JSON.stringify(v));
      await page.shot('phone-vizjs');
      await page.tap(`.msg[data-id="${id}"] .viz-js .visual-big-btn`, 500);
      v = await look();
      assert(v.big && v.cover && v.svgW === 640 && v.px >= 11.5 && v.close && v.vizBig === 1 && v.hint && v.sw <= 390 && !v.btn, 'full screen at its own size: ' + JSON.stringify(v));
      await page.eval(`${wide}.scrollLeft = 1000`); await sleep(200);
      v = await look();
      assert(v.close, 'scrolled sideways, the close button stays in view: ' + JSON.stringify(v));
      await page.eval(`${wide}.scrollLeft = 0`);
      await page.shot('phone-vizjs-full');
      await page.eval(`history.back()`); await sleep(400);
      v = await look();
      assert(!v.big && !v.vizBig && v.btn && v.px < 9, 'Back closes it, the drawing back in the column: ' + JSON.stringify(v));
      await page.tap(`.msg[data-id="${id}"] .viz-js .visual-big-btn`, 400);
      await page.key('Escape'); await sleep(400);
      v = await look();
      assert(!v.big && !v.vizBig, 'Esc closes it: ' + JSON.stringify(v));
      assert(page.errors.length === 0, 'no JS errors: ' + page.errors.join('\n'));
    } finally { await page.size(1400, 900); }
  });
}
