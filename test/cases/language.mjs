// Acceptance tests: Language
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BASE, BIN, CODE, ENV, HOME, SPARE, api, assert, page, serveOwn, test, until } from '../lib/harness.mjs';

export default async function () {
  // The learner's language (config.json "language"; docs/formats.md): asked on the new-topic page
  // while there is no topic, the page in it at once, kept after the first topic (the topics, notes
  // and wiki are written in it). English, the default, is unchanged: t() returns its key.
  await test('language: every key the UI looks up has a Polish entry (test/i18n.mjs); English stays the default with nothing to choose once topics exist', async () => {
    const r = spawnSync(process.execPath, [path.join(CODE, 'test', 'i18n.mjs')], { encoding: 'utf8' });
    assert(r.status === 0, 'test/i18n.mjs:\n' + r.stdout + r.stderr);
    const js = await (await fetch(`${BASE}/js/settings.js`)).text();
    assert(/LANG = "en"/.test(js) && /LANGUAGES = null/.test(js) && !/i18n/.test(js), 'settings.js with topics and no language: ' + js);
    await page.nav(`${BASE}/#/new`, 900);
    assert(await page.eval(`!!document.querySelector('.nt-form') && !document.querySelector('.nt-setup') && document.documentElement.lang !== 'pl'`), 'a setup to choose with topics there');
    let refused = ''; try { await api('/api/setup', { language: 'pl' }); } catch (e) { refused = e.message; }
    const cfg = fs.existsSync(path.join(HOME, 'config.json')) ? fs.readFileSync(path.join(HOME, 'config.json'), 'utf8') : '';
    assert(/before the first topic/.test(refused) && !/"language"/.test(cfg), 'the language changed with topics there: ' + refused + ' ' + cfg);
    await page.nav(`${BASE}/#/demo/learn`, 900);
  });

  await test('language: chosen on the first screen (the page turns Polish at once, the draft kept), stored in config.json, closed with the first topic; resume and a read-only copy carry it', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-lang-'));
    const port = SPARE[202], base = `http://localhost:${port}`, env = { ...ENV, LEARN_HOME: home, LEARN_PORT: port };
    const srv = serveOwn(env);
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'learn-lang-ro-')), 'copy');
    try {
      await srv.up(() => fetch(`${base}/api/ping`).then(r => r.ok).catch(() => false));
      await page.nav(`${base}/`, 1200);
      await page.waitFor(`document.querySelector('.nt-lang')`);
      const seg = await page.eval(`JSON.stringify([...document.querySelectorAll('.nt-lang button')].map(b => [b.textContent, b.classList.contains('on')]))`);
      assert(seg === '[["English",true],["Polski",false]]', 'the choice: ' + seg);
      await page.eval(`(() => { const g = document.querySelector('#ntGoal'); g.value = 'Jak działa tęcza'; g.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await page.click('.nt-lang button[lang="pl"]', 300);
      await page.waitFor(`document.documentElement.lang === 'pl' && !!document.querySelector('.nt-form')`);
      const r = await page.eval(`JSON.stringify({ head: document.querySelector('.nt-card:not(.nt-setup) .group-h').textContent, goal: document.querySelector('#ntGoal').value, on: document.querySelector('.nt-lang button.on')?.textContent, start: document.querySelector('.nt-start').textContent.trim() })`);
      const o = JSON.parse(r);
      assert(o.head.startsWith('Cześć! Czego chcesz się nauczyć?') && o.goal === 'Jak działa tęcza' && o.on === 'Polski' && o.start === 'Zaczynamy', 'after choosing Polish: ' + r);
      assert(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).language === 'pl', 'config.json');
      await page.shot('language-choice');
      // the first topic closes the choice
      await page.click('.nt-start', 300);
      await page.waitFor(`/\\/learn$/.test(location.hash)`);
      const slug = (await page.eval(`location.hash`)).split('/')[1];
      const js = await (await fetch(`${base}/js/settings.js`)).text();
      assert(/import d from '..\/i18n\/pl.js'/.test(js) && /LANG = "pl"/.test(js) && /LANGUAGES = null/.test(js), 'settings.js after the first topic: ' + js);
      const back = await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ language: 'en' }) });
      assert(back.status === 400 && JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).language === 'pl', 'changed after the first topic: ' + back.status);
      await page.nav(`${base}/#/new`, 900);
      assert(await page.eval(`!document.querySelector('.nt-setup') && document.documentElement.lang === 'pl'`), 'still offered after the first topic');
      // the tutor is told, in English, to write Polish
      const res = spawnSync(process.execPath, [BIN, 'resume', slug], { env, encoding: 'utf8' });
      assert(res.status === 0 && /LANGUAGE: the learner reads Polish only/.test(res.stdout), 'resume: ' + res.stdout.slice(0, 400) + res.stderr);
      // a read-only copy speaks it too, and offers nothing to choose
      const ro = spawnSync(process.execPath, [BIN, 'readonly', out], { env, encoding: 'utf8' });
      assert(ro.status === 0, ro.stderr);
      const rojs = fs.readFileSync(path.join(out, 'js', 'settings.js'), 'utf8');
      assert(/LANG = "pl"/.test(rojs) && /LANGUAGES = null/.test(rojs) && fs.existsSync(path.join(out, 'i18n', 'pl.js')), 'the copy: ' + rojs);
    } finally {
      srv.kill();
      fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(path.dirname(out), { recursive: true, force: true });
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });

  // Who is learning, on the same first screen: a child gets the child rules (the brief, the one-box
  // page), an age kept as a year of birth, and own words without the adult default; switching back
  // gives the adult default again and forgets the age. Closed with the first topic, like the language.
  await test('setup: "a child" on the first screen (the page turns to child mode at once, an age kept as a year of birth, the adult default "Crocker\'s rules." taken out of their own words and put back for an adult); the tutor is told, the child rules can\'t be changed after the first topic', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-setup-'));
    const port = SPARE[204], base = `http://localhost:${port}`, env = { ...ENV, LEARN_HOME: home, LEARN_PORT: port };
    const srv = serveOwn(env);
    const cfg = () => JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'));
    const own = () => (fs.readFileSync(path.join(home, 'learner', 'profile.md'), 'utf8').match(/^## In my own words[^\n]*\n([\s\S]*?)(?=^## )/m) || [])[1] || '';
    try {
      await srv.up(() => fetch(`${base}/api/ping`).then(r => r.ok).catch(() => false));
      await page.nav(`${base}/`, 1200);
      await page.waitFor(`document.querySelector('.nt-who button.on')?.dataset.v === 'adult'`);
      assert(/Crocker's rules\./.test(own()), 'the adult default in a fresh profile: ' + own());
      await page.click('.nt-who button[data-v="child"]', 300);
      await page.waitFor(`document.documentElement.dataset.audience === 'child' && !!document.querySelector('#ntAge')`);
      assert(await page.eval(`!document.querySelector('#ntWhy') && !document.querySelector('#ntKnow') && document.querySelector('.nt-who button.on')?.dataset.v === 'child'`), 'the child page: one box');
      assert(cfg().audience === 'child' && !/Crocker/.test(own()), 'stored: ' + JSON.stringify(cfg()) + ' / ' + own());
      await page.eval(`(() => { const a = document.querySelector('#ntAge'); a.value = '9'; a.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await until(() => cfg().birthYear === new Date().getFullYear() - 9, 'the age as a year of birth: ' + JSON.stringify(cfg()));
      await page.shot('setup-child');
      // back to an adult: the default comes back, the age goes; and a child again
      await page.click('.nt-who button[data-v="adult"]', 300);
      await page.waitFor(`document.documentElement.dataset.audience !== 'child' && !!document.querySelector('#ntWhy') && !document.querySelector('#ntAge')`);
      assert(cfg().audience === 'adult' && cfg().birthYear == null && /Crocker's rules\./.test(own()), 'back to an adult: ' + JSON.stringify(cfg()));
      await page.click('.nt-who button[data-v="child"]', 300);
      await page.waitFor(`document.documentElement.dataset.audience === 'child' && !!document.querySelector('#ntAge')`);
      assert((await page.eval(`document.querySelector('#ntAge').value`)) === '', 'the age came back');
      let bad = ''; try { await (async () => { const r = await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ age: 40 }) }); if (!r.ok) throw new Error((await r.json()).error); })(); } catch (e) { bad = e.message; }
      assert(/3 to 18/.test(bad), 'an age out of range: ' + bad);
      // an age typed and Start pressed at once: saved before the topic closes the setup
      await page.eval(`(() => { const a = document.querySelector('#ntAge'); a.value = '9'; a.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      // the first topic closes it; the tutor is told who it teaches
      await page.eval(`(() => { const g = document.querySelector('#ntGoal'); g.value = 'Why is the sky blue'; g.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await page.eval(`document.querySelector('.nt-start').click()`);
      await page.waitFor(`/\\/learn$/.test(location.hash)`);
      assert(cfg().birthYear === new Date().getFullYear() - 9, 'the age typed just before Start: ' + JSON.stringify(cfg()));
      const slug = (await page.eval(`location.hash`)).split('/')[1];
      const res = spawnSync(process.execPath, [BIN, 'resume', slug], { env, encoding: 'utf8' });
      assert(res.status === 0 && /YOUNG LEARNER: the learner is a child, about 9 years old now/.test(res.stdout) && /never change "audience"/.test(res.stdout) && /NEW TOPIC: .*young-learner\.md/.test(res.stdout), 'resume: ' + res.stdout.slice(0, 600) + res.stderr);
      const back = await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ audience: 'adult' }) });
      assert(back.status === 400 && cfg().audience === 'child', 'changed after the first topic');
      assert(/SETUP = null/.test(await (await fetch(`${base}/js/settings.js`)).text()), 'the setup still offered');
      // the instructions page asks a child about themselves
      await page.nav(`${base}/#/${slug}/system/instructions`, 1200);
      await page.waitFor(`!!document.querySelector('#instrBox')`);
      assert(/about yourself/.test(await page.eval(`document.querySelector('#instrBox').placeholder`)), 'the child\'s instructions page');
    } finally {
      srv.kill(); fs.rmSync(home, { recursive: true, force: true });
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });

  // Every view in Polish on the fixture topics: no error in the page (a t() used without its import
  // fails only when its code runs), and what of the app's own chrome is still English is listed, for
  // whoever adds the next strings (the content itself is the fixture's, English, and not looked at).
  await test('language: every view runs in Polish without an error; English left in the app\'s own chrome is listed', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-pl-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(home, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(home, 'learner'), { recursive: true });
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ language: 'pl' }));
    const port = SPARE[203], base = `http://localhost:${port}`;
    const srv = serveOwn({ ...ENV, LEARN_HOME: home, LEARN_PORT: port });
    const left = new Map();
    try {
      await srv.up(() => fetch(`${base}/api/ping`).then(r => r.ok).catch(() => false));
      const views = ['demo/learn', 'demo/tree', 'demo/map', 'demo/wiki', 'demo/wiki/page/residual-stream', 'demo/notebook/cheatsheet', 'demo/notebook/you', 'demo/questions', 'demo/system', 'demo/tell', 'demo/waiting', 'cells/learn', 'new'];
      for (const v of views) {
        await page.nav(`${base}/#/${v}`, 1300);
        assert(await page.eval(`document.documentElement.lang`) === 'pl', v + ': not in Polish');
        if (page.errors.length) throw new Error(`${v}: browser errors:\n    ` + page.errors.join('\n    '));
        // the chrome: everything but what the tutor, the topic and the learner wrote
        const words = await page.eval(`(() => {
          const skip = '.msg-body, .md, .page-md, .term-body, .gloss-def, .visual-body, .cheat, .map-node, .tree-name, .skill-name, svg text, code, pre, kbd, textarea, #topicSel, .profile-md, .notes-md';
          const out = new Set(), en = /\\b(the|and|you|your|with|from|this|that|for|is|are|not|of|to|click|open|show|hide|close)\\b/i;
          const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let n; (n = walk.nextNode());) { const el = n.parentElement, s = n.nodeValue.trim();
            if (s.length > 3 && el && el.getClientRects().length && !el.closest(skip) && en.test(s)) out.add(s.slice(0, 90)); }
          for (const el of document.querySelectorAll('[title], [placeholder], [aria-label]')) { if (el.closest(skip)) continue;
            for (const a of ['title', 'placeholder', 'aria-label']) { const s = el.getAttribute(a); if (s && en.test(s)) out.add('@' + a + ': ' + s.slice(0, 90)); } }
          return [...out]; })()`);
        for (const w of words) if (!left.has(w)) left.set(w, v);
      }
      if (left.size) console.log(`    (English left in the chrome, ${left.size}: maybe content, maybe a string to wrap)\n` + [...left].slice(0, 60).map(([w, v]) => `      ${v}: ${w}`).join('\n'));
    } finally {
      srv.kill(); fs.rmSync(home, { recursive: true, force: true });
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });
}
