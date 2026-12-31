// Acceptance tests: Glossary & feedback: wiki, terms & links
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BASE, BIN, CODE, ENV, HOME, SPARE, api, assert, journal, lastTutor, learn, page, post, require, sleep, test, until } from '../lib/harness.mjs';

export default async function () {
  await test('term page: expansion with bold initials, parts listed and linked', async () => {
    await page.nav(`${BASE}/#/demo/wiki/term/BPE`, 900);
    const r = await page.waitFor(`(() => { const f = document.querySelector('.sheet .title-block .term-full'); return f && { text: f.textContent, strong: f.querySelectorAll('strong').length,
      parts: [...document.querySelectorAll('.sheet .parts .part .gl-term')].map(p => p.firstChild.textContent) }; })()`, { timeout: 4000 });
    assert(r.text === '— Byte-Pair Encoding' && r.strong === 3, JSON.stringify(r));
    assert(r.parts.join() === 'token,vocabulary,tokenizer', JSON.stringify(r.parts));
    await page.shot('term-full-parts');
    // (on a wiki page a part opens its page in the middle, as every term link there does: #154)
    await page.click('.sheet .parts .part');
    await page.waitFor(`document.querySelector('.sheet .title-block h2')?.textContent === 'token'`, { timeout: 3000 });
    assert(!(await page.eval(`!!document.querySelector('.sheet .term-full')`)), 'no expansion shown for a term without full:');
  });
  await test('tooltip: expansion in the header, parts open nested cards', async () => {
    await page.mouse('mouseMoved', 5, 5); await sleep(400);
    await page.eval(`document.querySelector('.sheet .title-block').append(Object.assign(document.createElement('span'), { className: 'term', id: 'zz-bpe', textContent: 'BPE' }))`);
    await page.eval(`document.querySelector('#zz-bpe').dataset.term = 'BPE'`);
    await page.hover('#zz-bpe', 700);
    const r = await page.waitFor(`(() => { const c = document.querySelector('.hovercard.on'); return c && { head: c.querySelector('.hc-head').textContent, parts: [...c.querySelectorAll('.hc-parts .ref-term')].map(b => b.dataset.id) }; })()`, { timeout: 2000 });
    assert(/BPE— Byte-Pair Encoding/.test(r.head) && r.parts.join() === 'token,vocabulary,tokenizer', JSON.stringify(r));
    await page.shot('tooltip-full-parts');
    await page.eval(`document.querySelector('.hovercard .hc-parts .ref-term').id = 'zz-part'`);
    await page.hover('#zz-part', 800);
    const heads = await page.eval(`[...document.querySelectorAll('.hovercard .hc-head b')].map(b => b.textContent)`);
    assert(heads.join() === 'BPE,token', 'nested card: ' + heads);
    await page.mouse('mouseMoved', 5, 5); await sleep(600);
  });
  // A topic that has grown: every list reaches all of its items. (Reported: the wiki's page list
  // stopped after a few, with no way to the rest.)
  const manyPages = async fn => {
    const T = path.join(HOME, 'topics/demo'), made = [];
    const put = (f, text) => { fs.writeFileSync(path.join(T, f), text); made.push(path.join(T, f)); };
    for (let i = 1; i <= 14; i++) put(`pages/zz-extra-${i}.md`, `# Extra page ${i}\n\nA made-up page, number ${i}, about [softmax](skill:${i % 2 ? '3.2' : '4.1'}).\n`);
    for (const t of ['token', 'vocabulary', 'tokenizer', 'special-tokens', 'logits', 'softmax', 'sampling', 'gradient']) put(`terms/${t}.md`, `What the learner knows about ${t}, in a sentence.\n`);
    // the server notices changed files a moment later: wait until it serves them, and afterwards until they're gone
    const served = async n => (await api('/api/topic/demo')).termPages.length === n;
    try { await until(() => served(9), 'the new pages are served'); await fn(); }
    finally { for (const f of made) fs.rmSync(f); await until(() => served(1), 'the extra pages are gone'); await page.size(1400, 900); }
  };
  await test('nothing is cut without a way to the rest: every page on the wiki\'s front page, all term pages one click away, every tab in reach on a laptop screen', async () => {
    await manyPages(async () => {
      await page.size(1280, 720);
      await page.nav(`${BASE}/#/demo/wiki`, 900);
      const r = await page.waitFor(`(() => { const v = document.querySelector('.view'); if (!v || !document.querySelector('.mp-contents')) return null; const box = v.getBoundingClientRect();
        return { pages: [...v.querySelectorAll('.view-body button, .view-body a')].filter(b => /^Extra page \\d+$/.test(b.textContent.trim())).length,
          tabs: [...v.querySelectorAll('.tab')].map(t => { const b = t.getBoundingClientRect(); return b.left >= box.left - 1 && b.right <= box.right + 1 && b.height > 10; }),
          all: [...v.querySelectorAll('.ov-all')].map(b => b.textContent) }; })()`, { timeout: 4000 });
      assert(r.pages === 14, 'every page is listed: ' + r.pages);
      assert(r.tabs.length === 3 && r.tabs.every(Boolean), 'a tab is outside the view: ' + r.tabs);
      await page.shot('wiki-home-many-pages');
      await page.eval(`[...document.querySelectorAll('.mp-links .btn')].find(b => /^Pages/.test(b.textContent)).click()`);
      const n = await page.waitFor(`location.hash.endsWith('/wiki/pages') && document.querySelectorAll('.term-pages .page-row').length`, { timeout: 3000 });
      assert(n === 9 && await page.eval(`document.querySelectorAll('.page-list:not(.term-pages) .page-row').length`) === 16, 'the Pages tab lists all: ' + n);
      // the last row can be scrolled to
      const last = await page.eval(`(() => { const rows = document.querySelectorAll('.term-pages .page-row'), l = rows[rows.length - 1]; l.scrollIntoView(); const b = l.getBoundingClientRect(), v = document.querySelector('.view-body').getBoundingClientRect(); return b.bottom <= v.bottom + 1 && b.top >= v.top - 1; })()`);
      assert(last, 'the last term page can\'t be scrolled into view');
    });
  });
  await test('the wiki is only the wiki, read in the middle: three tabs; a term or skill link on a wiki page opens its page there, not in the side panel; the rest is in the Notebook (key 5, last tab remembered), old wiki addresses lead there', async () => {
    await page.nav(`${BASE}/#/demo/wiki`, 900);
    assert((await page.waitFor(`[...document.querySelectorAll('.view .tab')].map(t => t.textContent)`)).join('|') === 'Main page|Pages|Glossary', 'wiki tabs');
    // a term linked in a term page's text: its page in the middle; the side panel unchanged
    await page.nav(`${BASE}/#/demo/wiki/term/temperature`, 900);
    const dock0 = await page.eval(`document.querySelector('#dock').innerText`);
    const to = await page.waitFor(`(() => { const t = document.querySelector('#center .term-md .term'); if (!t) return null; t.id = 'zz-wterm'; return t.dataset.term; })()`, { timeout: 4000 });
    await page.click('#zz-wterm', 400);
    await page.waitFor(`location.hash === '#/demo/wiki/term/' + encodeURIComponent(${JSON.stringify(to)}) && document.querySelector('#center .title-block h2')`, { timeout: 3000 });
    assert(await page.eval(`document.querySelector('#dock').innerText`) === dock0, 'the side panel changed');
    // the skill chip of a term page: the skill's page, in the middle
    await page.eval(`document.querySelector('#center .title-block .title-meta .chip-btn').click()`);
    await page.waitFor(`/^#\\/demo\\/wiki\\/skill\\//.test(location.hash) && document.querySelector('#center .title-block .sid')`, { timeout: 3000 });
    // the same link in the side panel stays in the side panel
    await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.eval(`(async () => { (await import('/js/panels.js')).openDock('term', 'temperature'); })()`);
    await page.waitFor(`document.querySelector('#dock .title-block h2')?.textContent === 'temperature'`, { timeout: 3000 });
    await page.eval(`document.querySelector('#dock .title-block .title-meta .chip-btn').click()`);
    await page.waitFor(`location.hash === '#/demo/learn' && document.querySelector('#dock .title-block .sid')`, { timeout: 3000 });
    // the Notebook: old addresses lead there; 5 opens it on the tab used last
    await page.nav(`${BASE}/#/demo/wiki/cheatsheet`, 900);
    await page.waitFor(`location.hash === '#/demo/notebook/cheatsheet' && document.querySelector('.view .tab.on')?.textContent === 'Cheat sheet' && document.querySelector('.views a[data-view="notebook"]').classList.contains('on')`, { timeout: 3000 });
    await page.nav(`${BASE}/#/demo/wiki/session/2026-01-06`, 900);
    await page.waitFor(`location.hash === '#/demo/notebook/session/2026-01-06' && document.querySelector('.view .tab.on')?.textContent === 'Sessions' && document.querySelectorAll('.reader .msg').length > 5`, { timeout: 3000 });
    await page.nav(`${BASE}/#/demo/notebook/you`, 900);
    await page.nav(`${BASE}/#/demo/learn`, 900);
    await page.eval(`document.activeElement?.blur()`);
    await page.key('5');
    await page.waitFor(`location.hash === '#/demo/notebook' && document.querySelector('.view .tab.on')?.textContent === 'You'`, { timeout: 3000 });
    assert((await page.eval(`[...document.querySelectorAll('.view .tab')].map(t => t.textContent)`)).join('|') === 'Cheat sheet|Recaps|Progress|Skills|Sessions|You|Books|Tutor notes', 'notebook tabs');
    await page.shot('notebook');
    await page.nav(`${BASE}/#/demo/notebook/cheatsheet`, 900);
    await page.nav(`${BASE}/#/demo/learn`, 600);
  });
  await test('recaps (#210): the :::recap blocks of a topic by chapter, titled, with what was taught since; the Notebook lists them (newest open, older folded, chapters with none offer to ask) and resume says it per chapter in one line each', async () => {
    // the reader (web/js/recaps.js): own title, else the first line in plain words; a nested block and a fence stay in the body
    const code = "import('./web/js/recaps.js').then(R => { const b = R.recapBlocks(['x', ':::recap The pump so far', 'body [s](skill:4.2)', ':::note', 'n', ':::', '```', ':::', '```', 'end', ':::', '', ':::recap', '**Kept short** (a note)', ':::', ':::recap', '- [first](msg:1) item {{q|q}}', ':::'].join('\\n'));"
      + " const J = [{ id: 'a', ts: '1', role: 'tutor', kind: 'message', text: 'lesson', skills: ['1.1'] }, { id: 'b', ts: '2', role: 'tutor', kind: 'message', text: ':::recap One\\nx\\n:::', skills: ['1.2'] }, { id: 'c', ts: '3', role: 'tutor', kind: 'message', text: 'more', skills: ['1.3'] }, { id: 'd', ts: '4', role: 'tutor', kind: 'message', text: 'app talk :::recap', skills: ['2.1'], meta: true }, { id: 'e', ts: '5', role: 'tutor', kind: 'message', text: 'on 2', skills: ['2.1'] }];"
      + " const S = [{ id: '1', name: 'One', children: [{ id: '1.1' }, { id: '1.2' }, { id: '1.3' }] }, { id: '2', name: 'Two', children: [{ id: '2.1' }] }, { id: '3', name: 'Three' }];"
      + " const c = R.recapsByChapter(J, S, { skip: e => e.meta }).chapters.map(c => ({ id: c.id, n: c.recaps.length, lessons: c.lessons, since: c.since }));"
      + " process.stdout.write(JSON.stringify({ b: b.map(x => [x.title, x.links.join(), /:::note[\\s\\S]*```[\\s\\S]*end$/.test(x.body)]), c })); })";
    const u = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { cwd: CODE, encoding: 'utf8' }));
    assert(JSON.stringify(u.b) === JSON.stringify([['The pump so far', '4.2', true], ['Kept short', '', false], ['first item q', '', false]]), 'blocks: ' + JSON.stringify(u.b));
    assert(JSON.stringify(u.c) === JSON.stringify([{ id: '1', n: 1, lessons: 3, since: { n: 1, skills: ['1.3'] } }, { id: '2', n: 0, lessons: 1, since: { n: 1, skills: ['2.1'] } }]), 'chapters: ' + JSON.stringify(u.c));
    // resume: one line per chapter taught
    const r = learn('resume', 'demo'), sec = r.slice(r.indexOf('## Recaps by chapter'), r.indexOf('\n## ', r.indexOf('## Recaps by chapter') + 5));
    assert(/^  3 Next-token prediction: last 2026-01-05\.16 "Text → tokens → IDs; the ID is only a row number"; since: \d+ lessons? on 3\./m.test(sec)
      && /^  4 Attention: last 2026-01-06\.17 "Attention: q · k scores → softmax → weighted sum of v"; since: /m.test(sec)
      && /^  1 Tokenization: none yet; \d+ lessons? on [\d., ]*1\.1/m.test(sec) && sec.split('\n').length <= 8 && sec.length < 1200, sec);
    // the Notebook's tab: a sheet per chapter with recaps, in tree order, the newest whole; the rest offer to ask for one
    await page.nav(`${BASE}/#/demo/notebook/recaps`, 1200);
    const v = await page.waitFor(`(() => { const ch = [...document.querySelectorAll('.rc-chapter')]; if (ch.length < 2) return null;
      return { ch: ch.map(c => c.querySelector('.group-h .sid').textContent), open: ch.map(c => !!c.querySelector('.rc-open .rc-body .md li')), title: ch[1].querySelector('.rc-title').textContent,
        link: ch[0].querySelector('a.rc-from')?.getAttribute('href'), none: [...document.querySelectorAll('.rc-none .rc-row .sid')].map(x => x.textContent), ask: !!document.querySelector('.rc-none .rc-row .btn.writes') }; })()`, { timeout: 4000 });
    assert(v.ch.join() === '3,4' && v.open.every(Boolean) && v.title === '' && /#\/demo\/learn\/m\/2026-01-05\.16$/.test(v.link) && v.none.includes('1') && v.ask, JSON.stringify(v));   // (shown whole and untitled: its first line is the title)
    await page.shot('notebook-recaps');
    // a link chip in parentheses hugs them: its padding read as spaces, "( ↩ tokens , …)"
    const hug = await page.eval(`(() => { const a = [...document.querySelectorAll('.rc-chapter .ref-msg')].find(a => /\\($/.test(a.previousSibling?.textContent || '')); if (!a) return null;
      const c = getComputedStyle(a), r = document.createRange(), t = a.previousSibling; r.setStart(t, t.length - 1); r.setEnd(t, t.length);
      return { pad: parseFloat(c.paddingLeft) + parseFloat(c.paddingRight), gap: Math.round(a.getBoundingClientRect().left - r.getBoundingClientRect().right), before: getComputedStyle(a, '::before').content }; })()`);
    assert(hug && hug.pad <= 6 && hug.gap <= 1 && !/ "$/.test(hug.before), 'a link chip in parentheses: ' + JSON.stringify(hug));
    // a newer one with a title of its own: first, whole, titled; the older one folds under its first line
    execFileSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--skill', '1.1'], { env: ENV, stdio: 'pipe', input: ':::recap\n- The membrane is **two layers** of lipid.\n:::', encoding: 'utf8' });
    execFileSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--skill', '1.2'], { env: ENV, stdio: 'pipe', input: 'Where we are.\n\n:::recap Cell structure so far\n| part | does |\n|---|---|\n| membrane | keeps the inside in |\n:::', encoding: 'utf8' });
    await page.nav(`${BASE}/#/cells/notebook/recaps`, 1200);
    const w = await page.waitFor(`(() => { const c = document.querySelector('.rc-chapter'), it = c && [...c.querySelectorAll('.rc-item')]; if (!it || it.length < 2) return null;
      return { titles: it.map(x => x.querySelector('.rc-title').textContent), open: it[0].matches('.rc-open') && !!it[0].querySelector('table'), folded: it[1].matches('details') && !it[1].open, since: c.querySelector('.group-h .group-note').textContent, ask: !!c.querySelector('.group-h .btn') }; })()`, { timeout: 4000 });
    assert(w.titles.join('|') === 'Cell structure so far|The membrane is two layers of lipid' && w.open && w.folded && w.since === 'nothing taught since the last recap' && !w.ask, JSON.stringify(w));
    await page.dark(false); await sleep(250);
    await page.shot('notebook-recaps-light');
    await page.dark(true);
    // a narrow screen: nothing runs off it sideways (the chapter's band shortens its note, the tabs lose their icons)
    try {
      await page.size(380, 800); await sleep(500);
      const n = await page.eval(`({ wide: Math.max(...[...document.querySelectorAll('.rc-chapter, .rc-chapter .group-h, .view-bar .tabs')].map(e => e.scrollWidth - e.clientWidth)), icons: [...document.querySelectorAll('.view .tab .ico')].filter(i => i.checkVisibility()).length })`);
      assert(n.wide <= 1 && n.icons === 0, JSON.stringify(n));
      await page.shot('notebook-recaps-narrow');
      // every chapter's band laid out alike: the name on the first line, what was taught since on the second at its
      // left, the button to ask on that line at the right and on one line itself (it went by the text's length)
      await page.nav(`${BASE}/#/demo/notebook/recaps`, 1200);
      const bands = await page.eval(`[...document.querySelectorAll('.rc-chapter .group-h')].map(g => { const r = e => e && e.getBoundingClientRect(), n = r(g.querySelector('.rc-chname')), s = r(g.querySelector('.group-note')), b = r(g.querySelector('.btn')), G = r(g);
        return { name: Math.round(n.top - G.top), noteLeft: Math.round(s.left - G.left), below: s.top >= n.bottom - 1, btn: b ? { right: Math.round(G.right - b.right), sameLine: Math.abs((b.top + b.bottom) - (s.top + s.bottom)) < 4, oneLine: b.height < 40 } : null }; })`);
      assert(bands.length >= 2 && bands.every(x => x.below && x.noteLeft === bands[0].noteLeft && x.name === bands[0].name && (!x.btn || (x.btn.sameLine && x.btn.oneLine && x.btn.right === bands.find(y => y.btn)?.btn.right))) && bands.some(x => x.btn),
        'the recap chapters\' bands on a narrow screen: ' + JSON.stringify(bands));
      await page.shot('notebook-recaps-narrow-demo');
    } finally { await page.size(1400, 900); await sleep(300); }
    await page.nav(`${BASE}/#/demo/notebook/recaps`, 1200);
    // asking for one sends the action the tutor reads, after a light confirm: the learner pressed it
    // while looking around, and a request went out (#246). The button says it goes to the tutor (the
    // spark); the Notebook's links to places don't
    const marks = await page.eval(`({ asks: [...document.querySelectorAll('.view .asks-tutor')].map(b => !!b.querySelector('.tutor-mark') && /Sends a message to the tutor/.test(b.title)), links: document.querySelectorAll('.view a .tutor-mark, .view .tab .tutor-mark').length })`);
    assert(marks.asks.length && marks.asks.every(Boolean) && !marks.links, 'the spark on what asks the tutor, and only there: ' + JSON.stringify(marks));
    const before = journal().length;
    const recapBtn = `[...document.querySelectorAll('.rc-none .rc-row')].find(r => r.querySelector('.sid').textContent === '1').querySelector('.asks-tutor')`;
    const popText = () => page.eval(`document.querySelector('.ask-pop')?.innerText || ''`);
    await page.eval(`${recapBtn}.click()`);
    assert(/^Recap this chapter\s+Ask the tutor for a recap of everything this chapter[\s\S]*sends a message to the tutor; it answers in the conversation, which opens/.test(await popText()), 'the confirm says what goes: ' + await popText());
    assert(await page.eval(`document.activeElement?.id === 'askGo' && location.hash.includes('/notebook/')`), 'the confirm has the focus; still in the Notebook');
    await page.shot('ask-tutor-confirm');
    await page.dark(false); await sleep(250); await page.shot('ask-tutor-confirm-light'); await page.dark(true); await sleep(150);
    await page.key('Escape'); await sleep(200);
    assert(!(await popText()) && await page.eval(`location.hash.includes('/notebook/')`), 'Esc closes it, nothing else');
    await page.eval(`${recapBtn}.click()`); await sleep(100);
    await page.click('#askCancel'); await sleep(200);
    assert(!(await popText()) && !journal().slice(before).some(e => e.role === 'user'), 'Cancel: nothing sent');
    await page.eval(`${recapBtn}.click()`); await sleep(100);
    await page.click('#askGo');
    const sent = await until(() => journal().slice(before).find(e => e.role === 'user' && e.kind === 'action'), 'the recap action');
    assert(/^recap 1 \(Tokenization\): the whole chapter so far in one recap/.test(sent.text), sent.text);
    await page.waitFor(`location.hash === '#/demo/learn' && !document.querySelector('.ask-pop')`, { timeout: 3000 });
    // on a phone, a finger opens it from a panel, and the Back that closes the panel takes it along: it stayed
    // over the conversation, its "Ask the tutor" still live (the panel's Back changes no hash)
    try {
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/demo/learn`, 1200);
      await page.eval(`import('/js/panels.js').then(m => m.openDock('skill', '1'))`);
      await page.waitFor(`document.body.classList.contains('dock-open') && !!history.state?.overlay && !!document.querySelector('#dock .asks-tutor')`, { timeout: 4000 });
      const j0 = journal().length;
      await page.tap('#dock .asks-tutor', 300);
      assert(/Quiz me/.test(await popText()), 'a tap opens the confirm: ' + await popText());
      await page.eval(`history.back()`);
      await page.waitFor(`!document.body.classList.contains('dock-open')`, { timeout: 3000 }); await sleep(200);
      assert(!(await popText()) && !journal().slice(j0).some(e => e.role === 'user'), 'Back closed the panel and the confirm with it, nothing sent');
    } finally { await page.size(1400, 900); await sleep(300); }
    await page.nav(`${BASE}/#/demo/learn`, 600);
  });
  await test('books (#209): learner/reading.md is the Notebook\'s Books tab, the open topic\'s section first, an entry added lately marked new; empty, it says who writes it; it follows the file as it changes', async () => {
    const f = path.join(HOME, 'learner', 'reading.md'), arch = path.join(HOME, 'learner', 'reading-archive.md');
    fs.rmSync(f, { force: true }); fs.rmSync(arch, { force: true }); fs.rmSync(path.join(HOME, 'state', 'reading-last.md'), { force: true });
    try {
      await page.nav(`${BASE}/#/demo/notebook/reading`, 1200);
      assert(await page.waitFor(`/No reading list yet/.test(document.querySelector('.view-body')?.innerText || '')`, { timeout: 4000 }), 'empty state');
      const today = new Date().toLocaleDateString("sv-SE");   // (the day here, as the app writes it: UTC is still on yesterday after midnight)
      fs.writeFileSync(f, ['# Reading', '', 'Picked for a synthetic learner.', '', '## Beyond your topics', '- **A Made-up Atlas**, A. Writer (2001) · added 2020-01-01', '', '  Why you: an old entry.', '',
        '## How LLMs work (demo)', `- **Invented Machines**, B. Author (2019) · added ${today}`, '', '  Why you: it deepens the attention chapter.', ''].join('\n'));
      const v = await page.waitFor(`(() => { const md = document.querySelector('.reading-md'); if (!md) return null;
        return { heads: [...md.querySelectorAll('h2')].map(x => x.textContent), lead: /Picked for a synthetic learner/.test(md.querySelector('p')?.textContent || ''), news: [...md.querySelectorAll('li.rd-new')].map(li => li.querySelector('strong')?.textContent), at: document.querySelector('.cs-at')?.textContent,
          added: [...md.querySelectorAll('.rd-added')].map(x => x.textContent.trim()), why: [...md.querySelectorAll('li > p')].filter(p => /^Why you/.test(p.textContent)).length }; })()`, { timeout: 5000 });
      assert(v.heads.join('|') === 'How LLMs work (demo)|Beyond your topics' && v.lead && v.news.join() === 'Invented Machines' && /updated/.test(v.at || '') && v.added.join('|') === `· added ${today}|· added 2020-01-01` && v.why === 2, JSON.stringify(v));
      await page.shot('notebook-books');
      // a book taken off the list is not lost (#275): an edit that just deletes it has the app move it to
      // learner/reading-archive.md (dated, with the section it stood in), shown folded under the list as
      // "Previously recommended"; one the run archived itself is not doubled; a move to "## Read" is not a removal
      assert(!fs.existsSync(arch) && !await page.eval(`!!document.querySelector('.rd-archive')`), 'no archive yet');
      const listed = fs.readFileSync(f, 'utf8');
      fs.writeFileSync(arch, ['# Previously recommended', '', 'Books that were on your reading list and were taken off it, the latest first.', '',
        `- **Invented Machines**, B. Author (2019) · added ${today} · removed ${today} (from "How LLMs work (demo)")`, '', '  Why you: it deepens the attention chapter.', '', '  Taken off: replaced by a better one.', ''].join('\n'));
      fs.writeFileSync(f, ['# Reading', '', 'Picked for a synthetic learner.', '', '## How LLMs work (demo)', `- **A Newer Book**, C. Person (2024) · added ${today}`, '', '  Why you: newer.', '',
        '## Read', '- **Some Read Book**, D. Reader (2010): liked it', ''].join('\n'));
      const o = await page.waitFor(`(() => { const d = document.querySelector('.rd-archive details'); if (!d || !/A Made-up Atlas/.test(d.textContent)) return null; d.open = true;
        return { count: d.querySelector('summary .count')?.textContent, head: d.querySelector('summary')?.textContent, items: [...d.querySelectorAll('.reading-old > ul > li > p > strong, .reading-old > ul > li > strong')].map(x => x.textContent),
          quiet: [...d.querySelectorAll('.rd-added')].map(x => x.textContent.trim()), list: [...document.querySelectorAll('.reading-md:not(.reading-old) strong')].map(x => x.textContent) }; })()`, { timeout: 6000 });
      const archived = fs.readFileSync(arch, 'utf8');
      assert(o && o.count === '2' && /Previously recommended/.test(o.head) && o.items.join('|') === 'A Made-up Atlas|Invented Machines' && o.quiet.includes(`· added 2020-01-01 · removed ${today} (from "Beyond your topics")`)
        && o.list.join('|') === 'A Newer Book|Some Read Book', 'the archive under the list: ' + JSON.stringify(o));
      assert(/^- \*\*A Made-up Atlas\*\*, A\. Writer \(2001\) · added 2020-01-01 · removed \d{4}-\d\d-\d\d \(from "Beyond your topics"\)\n\n  Why you: an old entry\.\n\n- \*\*Invented Machines\*\*/m.test(archived)
        && (archived.match(/Invented Machines/g) || []).length === 1 && /^# Previously recommended\n\nBooks that were/.test(archived), 'the dropped entry is at the top of the archive, whole; the one archived by hand is not doubled: ' + archived);
      assert(/A Made-up Atlas/.test(listed), 'it was on the list before');
      // moving one to "## Read" keeps it on the list: nothing more is archived
      fs.writeFileSync(f, ['# Reading', '', '## Read', '- **A Newer Book**, C. Person (2024): read it', '- **Some Read Book**, D. Reader (2010): liked it', ''].join('\n'));
      await page.waitFor(`/read it/.test(document.querySelector('.reading-md')?.textContent || '')`, { timeout: 6000 });
      assert(!/A Newer Book/.test(fs.readFileSync(arch, 'utf8')), 'a move to Read is not a removal');
      await page.shot('notebook-books-archive');
    } finally { fs.rmSync(f, { force: true }); fs.rmSync(arch, { force: true }); fs.rmSync(path.join(HOME, 'state', 'reading-last.md'), { force: true }); }
    await page.nav(`${BASE}/#/demo/learn`, 600);
  });
  await test('books archive (#275): a list read while half written is not "every book removed" (it is looked at again once it settles); a title edited is the same book; what the app moves it commits', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-books-'));
    try {
      fs.mkdirSync(path.join(home, 'learner'), { recursive: true });
      const env = { ...ENV, LEARN_HOME: home }; delete env.LEARN_NO_GIT;
      spawnSync('git', ['init', '-q'], { cwd: home }); spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'start'], { cwd: home });
      const f = path.join(home, 'learner', 'reading.md'), arch = path.join(home, 'learner', 'reading-archive.md');
      const entry = (title, by) => [`- **${title}**, ${by} · added 2020-01-01`, '', `  Why you: ${title}.`, ''];
      const old = Date.now() / 1000 - 60, aged = () => fs.utimesSync(f, old, old);
      // (one process per call: a sweep that defers sets a timer, and this waits for it)
      const sweep = (wait = 0) => spawnSync(process.execPath, ['-e', `console.log(JSON.stringify(require(${JSON.stringify(path.join(CODE, 'app', 'readinglist.js'))}).sweep())); setTimeout(() => {}, ${wait})`],
        { env: { ...env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }, encoding: 'utf8', timeout: 30000 }).stdout.trim();
      fs.writeFileSync(f, ['# Reading', '', '## Beyond your topics', ...entry('A Made-up Atlas', 'A. Writer (2001)'), ...entry('Invented Machines', 'B. Author (2019)'), ...entry('Fictional Rivers', 'C. Person (2010)')].join('\n'));
      aged(); sweep();
      // half written: the file cut short, a moment old: nothing archived now
      fs.writeFileSync(f, '# Reading\n\n## Beyond your topics\n- **A Made-up At');
      assert(sweep() === '[]' && !fs.existsSync(arch), 'a fresh, cut-short list archives nothing');
      // the whole list lands: nothing was removed, nothing is archived, even once it has settled
      fs.writeFileSync(f, ['# Reading', '', '## Beyond your topics', ...entry('A Made-up Atlas', 'A. Writer (2001)'), ...entry('Invented Machines: How They Work', 'B. Author (2019)'), ...entry('Fictionall Rivers', 'C. Person (2010)')].join('\n'));
      aged();
      assert(sweep() === '[]' && !fs.existsSync(arch), 'a subtitle added and a misspelt title are the same books: ' + (fs.existsSync(arch) && fs.readFileSync(arch, 'utf8')));
      // one really dropped, written just now: archived a few seconds later by the sweep's own second look
      fs.writeFileSync(f, ['# Reading', '', '## Beyond your topics', ...entry('A Made-up Atlas', 'A. Writer (2001)'), ...entry('Fictionall Rivers', 'C. Person (2010)')].join('\n'));
      assert(sweep(4500) === '[]', 'not at once');
      const a = fs.existsSync(arch) ? fs.readFileSync(arch, 'utf8') : '';
      assert(/^- \*\*Invented Machines: How They Work\*\*, B\. Author \(2019\) · added 2020-01-01 · removed \d{4}-\d\d-\d\d \(from "Beyond your topics"\)$/m.test(a) && !/Atlas|Rivers/.test(a), 'the dropped one, once settled: ' + a);
      assert(/left the reading list/.test(spawnSync('git', ['log', '-1', '--format=%s', '--', 'learner/reading-archive.md'], { cwd: home, encoding: 'utf8' }).stdout), 'the archive committed');
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
  await test('rounds: a topic in passes (every skill to a level, then deeper): round to/next/off, resume and level and focus say how far, check validates; the sidebar and Progress show it and offer the next round; a topic without one is unchanged', async () => {
    // the commands, on a copy without a server (level appends to the journal)
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-rounds-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { env: { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[347] }, encoding: 'utf8', timeout: 60000 });
    try {
      assert(/cells: no rounds \(one target: 4\)/.test(run('round', 'cells').stdout), 'none yet');
      const before = run('resume', 'cells').stdout;
      assert(/## Skill tree \(target 4; focus -; /.test(before) && !/Round /.test(before), 'resume without a round is as before');
      assert(/no round yet/.test(run('round', 'cells', 'next').stderr) && /a whole level from 1 to the target \(4\)/.test(run('round', 'cells', 'to', '5').stderr), 'refusals');
      assert(/Round 1 \(since \d{4}-\d\d-\d\d\), every skill to level 1: 0 of 7 skills there\. Below it: 1\.1 \(0\), 1\.2 \(0\)/.test(run('round', 'cells', 'to', '1').stdout), 'round 1 started');
      for (const s of ['1.1', '1.2', '2.1', '2.2', '2.3', '3.1']) assert(!/Round/.test(run('level', 'cells', s, '1', 'x').stdout), 'quiet until the last');
      assert(/Round 1 is done\. Tell the learner[^\n]*every skill to 2[^\n]*bin\/learn round next/.test(run('level', 'cells', '3.2', '1', 'x').stdout), 'the level that completes the round says so');
      assert(/Round 2 [^\n]*every skill to level 2: 0 of 7/.test(run('round', 'cells', 'next').stdout), 'next');
      run('level', 'cells', '1.1', '2', 'x');
      assert(/note: 1\.1 is at 2, already at round 2's level \(2\), while 6 skill\(s\) are still below it/.test(run('focus', 'cells', '1.1').stdout), 'focus past the round is said');
      const r = run('resume', 'cells').stdout;
      assert(/## Skill tree \(target 4; round 2 \(every skill to 2\): 1 of 7 there; focus 1\.1;/.test(r) && /^Round 2 [^\n]*1 of 7 skills there\. Below it: 1\.2 \(1\), 2\.1 \(1\)/m.test(r), 'resume: ' + r.slice(r.indexOf('## Skill tree'), r.indexOf('## Skill tree') + 700));
      const tj = path.join(copy, 'topics/cells/topic.json'), m = JSON.parse(fs.readFileSync(tj, 'utf8'));
      fs.writeFileSync(tj, JSON.stringify({ ...m, round: { n: 1, level: 7 } }));
      assert(/round: level must be a whole level from 1 to the target/.test(run('check', 'cells').stdout + run('check', 'cells').stderr), 'check');
      fs.writeFileSync(tj, JSON.stringify(m));
      assert(/no rounds; the target \(4\) alone/.test(run('round', 'cells', 'off').stdout) && !('round' in JSON.parse(fs.readFileSync(tj, 'utf8'))), 'off');
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
    // the UI, on the demo topic: a round under way, then done
    const T = path.join(HOME, 'topics/demo/topic.json'), saved = fs.readFileSync(T, 'utf8');
    const served = fn => until(async () => fn(await api('/api/topic/demo')), 'the server serves the change');
    try {
      await page.nav(`${BASE}/#/demo/learn`, 900);
      assert(!(await page.eval(`!!document.querySelector('#left .prog-round, #left .meter .tgt.rnd')`)), 'no round: the sidebar as before');
      learn('round', 'demo', 'to', '3');
      const st = JSON.parse(fs.readFileSync(T, 'utf8')), leaves = [];
      const walk = ss => { for (const s of ss || []) s.children?.length ? walk(s.children) : leaves.push(s); }; walk(st.skills);
      const there = leaves.filter(s => (s.level || 0) >= 3).length;
      const row = await page.waitFor(`document.querySelector('#left .prog-round')?.textContent`, { timeout: 8000 });
      assert(row === `Round 1 · every skill to 3${there} of ${leaves.length}` && await page.eval(`!!document.querySelector('#left .prog .meter .tgt.rnd')`), 'sidebar: ' + row);
      await page.shot('rounds-sidebar');
      await page.nav(`${BASE}/#/demo/notebook/progress`, 900);
      assert(new RegExp(`Round 1: every skill to 3 \\(can do with help\\) before any goes deeper · ${there} of ${leaves.length} there`).test(await page.waitFor(`document.querySelector('.ov-grid')?.textContent`)), 'progress: under way');
      // done: every leaf at 3 or more
      const done = JSON.parse(fs.readFileSync(T, 'utf8')); const raise = ss => { for (const s of ss || []) s.children?.length ? raise(s.children) : (s.level = Math.max(s.level || 0, 3)); }; raise(done.skills);
      fs.writeFileSync(T, JSON.stringify(done, null, 2));
      await served(t => !(function low(ss) { return (ss || []).some(s => s.children?.length ? low(s.children) : (s.level || 0) < 3); })(t.meta.skills));
      const btn = await page.waitFor(`[...document.querySelectorAll('.ov-grid .round-done button')].map(b => b.textContent + '|' + b.title).join()`, { timeout: 8000 });
      assert(/^Go deeper: round 2\|Ask the tutor to start round 2: every skill to level 4/.test(btn) && /Round 1 is done: every skill is at 3 or above/.test(await page.eval(`document.querySelector('.ov-grid .round-done').textContent`)), 'the next round offered: ' + btn);
      assert(/done$/.test(await page.eval(`document.querySelector('#left .prog-round').textContent`)), 'sidebar: done');
      await page.shot('rounds-progress-done');
    } finally {
      fs.writeFileSync(T, saved);
      await served(t => !t.meta.round);
      await page.nav(`${BASE}/#/demo/learn`, 600);
    }
  });
  await test('kept: answers to questions asked half a day or more after the skill was last taught, as a Progress tile, a column per skill and a line in the jobs\' snapshot', async () => {
    // the same count the page shows, from the journal the server serves (web/js/kept.js)
    const K = await import(path.join(CODE, 'web/js/kept.js')), Jm = await import(path.join(CODE, 'web/js/journal.js'));
    const dir = path.join(HOME, 'topics/demo/journal'), all = fs.readdirSync(dir).sort().flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    const raw = Jm.applyCorrections(all), meta = Jm.metaIds(raw), hidden = Jm.queueState(raw, meta).hidden, J = raw.filter(e => !meta.has(e.id) && !hidden.has(e.id));
    const tags = JSON.parse(fs.readFileSync(path.join(HOME, 'topics/demo/tags.json'), 'utf8'));
    const r = K.laterChecks(J, Jm.finalGrades(J), { skillsOf: e => [...new Set([...(e.skills || []), ...(tags[e.id] || [])].map(String))] }), right = r.checks.filter(c => c.grade.verdict === 'correct').length;
    assert(r.checks.length >= 1 && r.bySkill.has('3.2'), 'the demo journal has a check on a later day: ' + JSON.stringify([...r.bySkill]));
    await page.nav(`${BASE}/#/demo/notebook/progress`, 900);
    const tile = await page.waitFor(`[...document.querySelectorAll('.tile')].find(t => /^Kept/.test(t.textContent))?.textContent`);
    assert(tile === `Kept${right}/${r.checks.length} fully right when asked half a day or more after the lesson`, 'the tile: ' + tile);
    const cell = id => page.eval(`(() => { const tr = [...document.querySelectorAll('.stats .tbl tbody tr')].find(tr => tr.cells[0].textContent.startsWith(${JSON.stringify(id + ' ')})); return tr && tr.cells[3].textContent; })()`);
    assert(await page.eval(`[...document.querySelectorAll('.stats .tbl thead th')].map(t => t.textContent).join('|')`) === 'Skill|Level|Checks|Kept|Last checked|Last taught', 'the column');
    assert(await cell('3.2') === r.bySkill.get('3.2').map(v => ({ correct: '✓', partial: '½', wrong: '✗', skipped: '?' })[v]).join(''), '3.2: ' + await cell('3.2'));
    const never = [...r.taught].find(id => !r.bySkill.has(id) && /^\d+\.\d+$/.test(id));
    if (never) assert(await cell(never) === 'not yet', `${never}, taught, never asked on a later day: ` + await cell(never));
    await page.eval(`document.querySelector('.stats .tiles').scrollIntoView()`);
    await page.shot('kept-progress');
    await page.eval(`document.querySelector('.stats .tbl').scrollIntoView()`);
    await page.shot('kept-progress-table');
    const snap = learn('away', '--snapshot').split('## Topic demo')[1] || '';
    assert(new RegExp(`\\n- kept \\(answers to questions asked 12 h or more after the skill was last taught\\): ${right} of ${r.checks.length} fully right`).test(snap), 'the snapshot: ' + snap.slice(0, 1500));
  });
  await test('wiki main page: the lead on top; every skill, page and term once, under its chapter of the tree; what was not reached is fog; the questions link', async () => {
    const T = path.join(HOME, 'topics/demo'), topicJson = fs.readFileSync(path.join(T, 'topic.json'), 'utf8');
    const served = fn => until(async () => fn(await api('/api/topic/demo')), 'the server serves the change');
    try {
      // a chapter nobody has started, and a page that links no skill
      const meta = JSON.parse(topicJson);
      meta.skills.push({ id: '9', name: 'Fine-tuning', children: [{ id: '9.1', name: 'Adapters', level: 0, unknown: ['Low-rank updates'] }, { id: '9.2', name: 'Instruction tuning', level: 0 }] });
      fs.writeFileSync(path.join(T, 'topic.json'), JSON.stringify(meta, null, 2));
      fs.writeFileSync(path.join(T, 'pages/zz-loose.md'), '# A loose page\n\nIt links no skill.\n');
      await served(t => t.meta.skills.length === 5 && t.pages.length === 4);
      await page.nav(`${BASE}/#/demo/wiki`, 900);
      const r = await page.waitFor(`(() => { const c = document.querySelector('.mp-contents'); if (!c) return null;
        const txt = (sel, root = c) => [...root.querySelectorAll(sel)].map(x => x.textContent);
        const ch = id => c.querySelector('.mp-ch[data-skill="' + id + '"]');
        return { tab: document.querySelector('.tab.on').textContent, lead: document.querySelector('.mp-top .mp-lead')?.innerText || '', leadH1: document.querySelectorAll('.mp-lead h1').length,
          leadFog: !!document.querySelector('.mp-lead .callout-fog'), chapters: [...c.querySelectorAll('.mp-ch[data-skill]')].map(x => x.dataset.skill),
          skills: txt('.mp-sk-h .sid'), fogRows: txt('.mp-sk.fog .mp-sk-h .sid'), fogChips: txt('.chip.fogged .sid'), fogCh: [...c.querySelectorAll('.mp-ch.fog')].map(x => x.dataset.skill),
          dashed: getComputedStyle(c.querySelector('.chip.fogged')).borderTopStyle, terms: txt('.mp-terms .chip'), pages: txt('.mp-page'),
          att: txt('.mp-page', ch('4')), attTerms: txt('.mp-terms .chip', ch('4')), other: txt('.mp-page', c.querySelector('.mp-other')), now: c.querySelector('.focus-tag')?.parentElement.querySelector('.sid').textContent,
          links: txt('.mp-links .btn') }; })()`, { timeout: 4000 });
      assert(r.tab === 'Main page' && /^A language model reads text as tokens/.test(r.lead) && r.leadH1 === 0 && r.leadFog, 'the lead: ' + JSON.stringify([r.tab, r.lead.slice(0, 60), r.leadH1, r.leadFog]));
      assert(r.chapters.join() === '1,3,4,6,9', 'chapters: ' + r.chapters);
      const G = (await api('/api/topic/demo')).glossary.map(g => g.term);
      assert(r.terms.length === G.length && new Set(r.terms).size === G.length && G.every(t => r.terms.includes(t)), `every term once: ${r.terms.length} of ${G.length}`);
      assert([...r.skills, ...r.fogChips].sort().join() === '1.1,1.2,1.3,3.1,3.2,3.3,4.1,4.2,4.3,4.4,6.1,6.2,6.3,9.1,9.2', 'every skill once: ' + r.skills + ' | ' + r.fogChips);
      // not reached: a row in fog when the learner knows a term of it, else one dashed chip in the chapter's "not covered yet"
      assert(r.fogRows.join() === '1.3,3.3,4.3,6.3' && r.fogChips.join() === '9.1,9.2' && r.fogCh.join() === '9' && r.dashed === 'dashed', 'fog: ' + JSON.stringify([r.fogRows, r.fogChips, r.fogCh, r.dashed]));
      assert(r.pages.length === 3 && r.att.join('|') === 'Softmax notes|How x is built, layer by layer' && r.other.join() === 'A loose page', 'pages under their chapters, the lead not among them: ' + JSON.stringify([r.pages, r.att, r.other]));
      assert(r.attTerms.includes('QKV') && !r.attTerms.includes('token') && r.now === '4.2', 'terms under their skill, the focus marked: ' + r.attTerms + ' ' + r.now);
      await page.shot('wiki-main-page');
      await page.eval(`document.querySelector('.mp-ch[data-skill="9"]').scrollIntoView({ block: 'end' })`);
      await page.shot('wiki-main-page-fog');
      await page.dark(true); await sleep(200); await page.shot('wiki-main-page-fog-dark'); await page.dark(false);
      // the entries lead somewhere: a term to its page, a fogged skill to its skill page
      await page.eval(`[...document.querySelectorAll('.mp-terms .chip')].find(c => c.textContent === 'QKV').click()`);
      await page.waitFor(`location.hash === '#/demo/wiki/term/QKV'`, { timeout: 3000 });
      await page.nav(`${BASE}/#/demo/wiki`, 900);
      await page.eval(`document.querySelector('.chip.fogged').click()`);
      await page.waitFor(`location.hash === '#/demo/wiki/skill/9.1' && /Low-rank updates/.test(document.querySelector('.view-body').innerText)`, { timeout: 3000 });
      // the lead is the main page's text, not one more page in the list
      await page.nav(`${BASE}/#/demo/wiki/pages`, 900);
      assert((await page.waitFor(`[...document.querySelectorAll('.page-list:not(.term-pages) .page-title b')].map(b => b.textContent)`)).join('|') === 'Softmax notes|How x is built, layer by layer|A loose page', 'the Pages tab');
      // the learner's questions: the Questions view when the app has one, else a page of that name
      fs.writeFileSync(path.join(T, 'pages/questions.md'), '# Your questions\n\nWhat you asked, and the answers.\n');
      await served(t => t.pages.some(p => p.name === 'questions'));
      await page.nav(`${BASE}/#/demo/wiki`, 900);
      await page.eval(`[...document.querySelectorAll('.mp-links .btn')].find(b => /Your questions/.test(b.textContent)).click()`);
      await page.waitFor(`/^#\\/demo\\/(questions|wiki\\/page\\/questions)$/.test(location.hash)`, { timeout: 3000 });
    } finally {
      fs.writeFileSync(path.join(T, 'topic.json'), topicJson);
      for (const f of ['pages/zz-loose.md', 'pages/questions.md']) fs.rmSync(path.join(T, f), { force: true });
      await served(t => t.meta.skills.length === 4 && t.pages.length === 3);
    }
  });
  await test('bin/learn wiki: the pages for their reviewer (skills and levels, fog that may have lifted, untaught skills outside fog, broken links, size); resume and the planner say what is owed', async () => {
    const T = path.join(HOME, 'topics/demo'), made = [];
    const put = (f, text, old = true) => { const p = path.join(T, f); fs.writeFileSync(p, text); if (old) fs.utimesSync(p, new Date('2026-01-05T12:00:00Z'), new Date('2026-01-05T12:00:00Z')); made.push(p); };
    try {
      // written on the first day; attention (4.1) and the KV cache were taught on later days
      put('terms/softmax.md', 'Softmax turns [logits](term:logits) into probabilities ([lesson](msg:2026-01-05.7)).\n\nIt comes back in [decoding](skill:3.3) and in [nothing](term:no-such-term), '
        + 'and there is more to say about it here so that this page is long enough not to count as a stub: ' + 'the scores are exponentiated and divided by their sum. '.repeat(5) + '\n\n'
        + ':::fog\n- How attention uses it over the scores ([skill 4.1](skill:4.1)).\n- What the KV cache saves (skill 4.4).\n- Example: `[x](skill:4.2)` in code is no link.\n:::\n');
      put('terms/sampling.md', 'Short.\n');
      put('pages/zz-softmax-more.md', '# Softmax notes, more\n\nSee [multi-head attention](skill:4.2).\n', false);
      const out = learn('wiki', 'demo');
      assert(/^demo: 3 chapter page\(s\), 3 term page\(s\), \d+ words/.test(out) && /Main page lead: pages\/index\.md, \d+ words/.test(out), out.slice(0, 300));
      assert(/^  residual-stream +\d+ w  \d{4}-\d\d-\d\d  4\.1:2 4\.4:0$/m.test(out), 'chapter pages with skills and levels:\n' + out);
      assert(/Skills at level 2\+ that no chapter page links \(\d+\): .*3\.2 Softmax & temperature \(level 4, \d+ lessons\)/.test(out) && !/links \(\d+\):[^\n]*4\.1 Q\/K\/V/.test(out), 'uncovered skills:\n' + out);
      const sec = (out.match(/^  terms\/softmax\.md \("softmax"\)[^\n]*\n((?:    · [^\n]*\n?)+)/m) || [])[1] || '';
      assert(/fog, line 6, names skill 4\.1, and \d+ lessons? on it came since this page was written \(2026-01-06\.\d+[ ;]/.test(sec), 'fog, a skill link:\n' + sec);
      assert(/fog, line 7, names skill 4\.4, and \d+ lessons? on it came since/.test(sec) && !/skill 4\.2/.test(sec), 'fog, a skill named in words; code is no link:\n' + sec);
      assert(/fog, line 7, names "KV cache", first taught after this page was written \(2026-01-0[68]\.\d+\)/.test(sec), 'fog, a term taught since:\n' + sec);
      assert(/links skill 3\.3 \(Decoding strategies: level 0, no lesson tagged\) outside fog, line 3/.test(sec) && !/links skill 4\.1 \(/.test(sec), 'ahead of the lessons:\n' + sec);
      assert(/broken link term:no-such-term \(not in the glossary\)/.test(sec) && /its term was taught again in \d+ lessons? since this page was written/.test(sec), 'broken link, stale:\n' + sec);
      assert(/terms\/sampling\.md[^\n]*\n(    · [^\n]*\n)*    · a stub: 1 words/.test(out), 'stub:\n' + out);
      assert(!/title is close|same subject|much the same skills/.test(out), 'two pages on one subject are wanted (#318), no flag:\n' + out);
      assert(!/terms\/temperature\.md/.test(learn('wiki', 'demo', '--only', 'old,fog,ahead,link,dup,size,behind,stale,nofog').split('To look at')[1]), 'a page with nothing to say about is not listed:\n' + out);
      const only = learn('wiki', 'demo', '--only', 'link');
      assert(/To look at: 1 of 7 pages \(1 broken links\)/.test(only) && !/fog names/.test(only), only);
      const j = JSON.parse(learn('wiki', 'demo', '--json'))[0];
      assert(j.lead && j.pages.find(p => p.file === 'terms/softmax.md').findings.some(f => f.type === 'fog') && j.pages.find(p => p.file === 'pages/residual-stream.md').skills[0].level === 2, 'json');
      // the tutor's start: chapter pages are theirs, and what is owed is said; the planner sees what a wiki run would review
      const res = learn('resume', 'demo');
      assert(/## Wiki pages \(wiki:page\/<name>; you write and extend them/.test(res) && /Skills at level 2\+ that no chapter page links: [^\n]*3\.2 Softmax & temperature/.test(res) && /Main page lead: pages\/index\.md \(written/.test(res) && !/^index: /m.test(res), res.slice(res.indexOf('## Wiki pages'), res.indexOf('## Wiki pages') + 600));
      assert(/- wiki to review: \d+ fog lines that may have lifted, 1 links to untaught skills outside fog, 1 broken links/.test(learn('away', '--snapshot')), learn('away', '--snapshot').match(/- wiki[^\n]*/g).join('\n'));
      fs.renameSync(path.join(T, 'pages/index.md'), path.join(T, 'pages/index.md.off'));
      assert(/Main page lead: none \(pages\/index\.md/.test(learn('wiki', 'demo')) && /Main page lead: none yet\. pages\/index\.md is the opening prose/.test(learn('resume', 'demo')), 'no lead');
    } finally {
      if (fs.existsSync(path.join(T, 'pages/index.md.off'))) fs.renameSync(path.join(T, 'pages/index.md.off'), path.join(T, 'pages/index.md'));
      for (const f of made) fs.rmSync(f, { force: true });
      await until(async () => { const t = await api('/api/topic/demo'); return t.termPages.length === 1 && t.pages.length === 3; }, 'the test pages are gone');
    }
  });
  // A whole chapter taught at length with no page of its own was invisible: other chapters' pages linked a
  // few of its skills, so no skill was "uncovered" (#195). Placed as the main page places a page: under the
  // chapter most of its skill links point into.
  await test('bin/learn wiki: a top-level chapter taught over 10 lessons or more with no chapter page placed under it is said, there and in the planner\'s snapshot', async () => {
    const T = path.join(HOME, 'topics/zz-chapters');
    const lesson = (i, skill) => JSON.stringify({ id: `2026-02-01.${i}`, ts: `2026-02-01T10:${String(i).padStart(2, '0')}:00.000Z`, role: 'tutor', kind: 'message', skills: [skill],
      text: `Lesson ${i}. ` + 'The cell turns the energy of its food into a form it can spend, step by careful step, and each step is told here in plain words. '.repeat(2) });
    try {
      fs.mkdirSync(path.join(T, 'journal'), { recursive: true }); fs.mkdirSync(path.join(T, 'pages'));
      fs.writeFileSync(path.join(T, 'topic.json'), JSON.stringify({ title: 'Chapters (synthetic)', target: 4, created: '2026-02-01', skills: [
        { id: '1', name: 'Structure', children: [{ id: '1.1', name: 'Walls', level: 2 }, { id: '1.2', name: 'Rooms', level: 2 }] },
        { id: '2', name: 'Energy', children: [{ id: '2.1', name: 'Fuel', level: 3 }, { id: '2.2', name: 'Burning', level: 3 }] },
        { id: '3', name: 'Growth', children: [{ id: '3.1', name: 'Dividing', level: 1 }] }] }, null, 2));
      const L = [lesson(1, '1.1'), lesson(2, '1.2'), ...Array.from({ length: 12 }, (_, k) => lesson(3 + k, k % 2 ? '2.2' : '2.1')), lesson(15, '3.1')];
      fs.writeFileSync(path.join(T, 'journal', '2026-02-01.jsonl'), L.join('\n') + '\n');
      // a chapter-1 page that links both of chapter 2's skills too: no skill uncovered, and still none of chapter 2's own
      fs.writeFileSync(path.join(T, 'pages', 'structure.md'), '# Structure\n\n[Walls](skill:1.1), [rooms](skill:1.2) and [a wall](skill:1.1) again; they hold [fuel](skill:2.1) and [burning](skill:2.2).\n');
      let out = learn('wiki', 'zz-chapters');
      assert(/^Chapter 2 Energy taught over 12 lessons has no chapter page of its own/m.test(out) && !/Chapter 1 /.test(out) && !/Chapter 3 /.test(out) && !/that no chapter page links/.test(out), 'chapter 2 has no page of its own:\n' + out);
      assert(/- wiki to review: [^\n]*1 chapters taught at length with no chapter page of their own/.test(learn('away', '--snapshot')), 'the planner counts it: ' + (learn('away', '--snapshot').match(/## Topic zz-chapters[^]*?- wiki to review[^\n]*/) || [''])[0]);
      assert(JSON.parse(learn('wiki', 'zz-chapters', '--json'))[0].lonely[0].lessons === 12, 'in --json');
      // a page of its own (most of its links into chapter 2): said no more
      fs.writeFileSync(path.join(T, 'pages', 'energy.md'), '# Energy\n\n[Fuel](skill:2.1) is [burnt](skill:2.2) in the [rooms](skill:1.2).\n');
      out = learn('wiki', 'zz-chapters');
      assert(!/^Chapter \d/m.test(out), 'a page of its own: ' + out);
    } finally { fs.rmSync(T, { recursive: true, force: true }); }
  });
  // Replies explaining a choice pick were posted with no skill (a placement, #236) and lifted fog no check
  // could see: such a reply goes by the question it answers, and one with no skill to go by by its words.
  await test('bin/learn wiki: a reply posted without a skill counts for the skill of the question it answers (or of its grade); one with no skill anywhere is matched to fog by its rarer words', async () => {
    const T = path.join(HOME, 'topics/zz-untagged'), day0 = new Date('2026-02-01T12:00:00Z');
    const long = 'told here at length in plain words so that it counts as a lesson that taught something, with a detail or two more about it for good measure';
    const E = (n, o) => JSON.stringify({ id: `2026-02-02.${n}`, ts: `2026-02-02T10:${String(n).padStart(2, '0')}:00.000Z`, topic: 'zz-untagged', ...o });
    const Q = (n, skills, text) => E(n, { role: 'tutor', kind: 'message', skills, question: true, answerKey: ['b'], text: `:::question\n${text}\n\n- [ ] one\n- [ ] two\n:::` });
    try {
      fs.mkdirSync(path.join(T, 'journal'), { recursive: true }); fs.mkdirSync(path.join(T, 'pages'));
      fs.writeFileSync(path.join(T, 'topic.json'), JSON.stringify({ title: 'Water (synthetic)', target: 4, created: '2026-02-01', skills: [
        { id: '1', name: 'Moving water', children: [{ id: '1.1', name: 'Pumps', level: 1 }, { id: '1.2', name: 'Valves', level: 1 }, { id: '1.3', name: 'Siphons', level: 0 }] }] }, null, 2));
      fs.writeFileSync(path.join(T, 'journal', '2026-02-02.jsonl'), [
        Q(1, ['1.1'], 'What lifts the water?'), E(2, { role: 'user', kind: 'answer', replyTo: '2026-02-02.1', choice: ['a'], text: 'a) one' }),
        E(3, { role: 'tutor', kind: 'grade', by: 'key', target: '2026-02-02.2', questionId: '2026-02-02.1', verdict: 'wrong', skill: '1.1', right: ['b'] }),
        E(4, { role: 'tutor', kind: 'message', skills: [], replyTo: '2026-02-02.2', text: `The impeller flings water outward and the casing turns that speed into pressure, ${long}.` }),
        Q(5, [], 'What stops the backflow?'), E(6, { role: 'user', kind: 'answer', replyTo: '2026-02-02.5', choice: ['a'], text: 'a) one' }),
        E(7, { role: 'tutor', kind: 'grade', by: 'key', target: '2026-02-02.6', questionId: '2026-02-02.5', verdict: 'wrong', skill: '1.2', right: ['b'] }),
        E(8, { role: 'tutor', kind: 'message', skills: [], replyTo: '2026-02-02.6', text: `A flap hinged at its top closes under backflow and opens under forward flow, ${long}.` }),
        Q(9, [], 'Why does the hose keep emptying the tank?'), E(10, { role: 'user', kind: 'answer', replyTo: '2026-02-02.9', choice: ['a'], text: 'a) one' }),
        E(11, { role: 'tutor', kind: 'grade', by: 'key', target: '2026-02-02.10', questionId: '2026-02-02.9', verdict: 'wrong', skill: null, right: ['b'] }),
        E(12, { role: 'tutor', kind: 'message', skills: [], replyTo: '2026-02-02.10', text: `Over the crest, the longer outlet leg holds the heavier column, and its weight drags the siphon's water onward, ${long}.` }),
      ].join('\n') + '\n');
      const page = path.join(T, 'pages', 'water.md');
      fs.writeFileSync(page, '# Water\n\nAbout [pumps](skill:1.1) and [valves](skill:1.2).\n\n:::fog\n- How the impeller and casing make pressure (skill 1.1).\n- Why a hinged flap closes under backflow (skill 1.2).\n'
        + '- Why the outlet leg\'s column keeps the siphon going over the crest.\n- How the casing is cast.\n:::\n');
      fs.utimesSync(page, day0, day0);
      const out = learn('wiki', 'zz-untagged', '--all');
      assert(/fog, line 6, names skill 1\.1, and 1 lesson on it came since this page was written \(2026-02-02\.4; in common with the line: [^)]*impeller/.test(out), 'by the question\'s skill:\n' + out);
      assert(/fog, line 7, names skill 1\.2, and 1 lesson on it came since this page was written \(2026-02-02\.8;/.test(out), 'by the grade\'s skill:\n' + out);
      assert(/fog, line 8: 1 lesson with no skill tag came since this page was written and shares words with it \(2026-02-02\.12: [^)]*crest/.test(out), 'no skill anywhere: by its words:\n' + out);
      assert(!/fog, line 9/.test(out), 'one word in common ("casing") is not enough:\n' + out);
    } finally { fs.rmSync(T, { recursive: true, force: true }); }
  });
  await test('a level that rises shows what the skill still lists as uncovered; covered takes taught lines off by number, all or nothing', async () => {
    const file = path.join(HOME, 'topics/cells/topic.json'), was = fs.readFileSync(file, 'utf8');
    const T = JSON.parse(was), find = ss => { for (const s of ss || []) { if (String(s.id) === '3.2') return s; const x = find(s.children); if (x) return x; } };
    const sk = find(T.skills); sk.level = 0; sk.unknown = ['first thing', 'second thing', 'third thing'];
    fs.writeFileSync(file, JSON.stringify(T, null, 2));
    try {
      assert(/3\.2: listed as not covered yet[^\n]*covered cells 3\.2[^\n]*\n  1\. first thing\n  2\. second thing/.test(learn('level', 'cells', '3.2', '1', 'covered test')), 'a rise lists them');
      let refused = false; try { learn('covered', 'cells', '3.2', '1,9'); } catch { refused = true; }
      const now = () => find(JSON.parse(fs.readFileSync(file, 'utf8')).skills).unknown.join();
      assert(refused && now() === 'first thing,second thing,third thing', 'a wrong number changed the list: ' + now());
      assert(/covered, off the list: first thing · third thing\n[^\n]*\n  1\. second thing/.test(learn('covered', 'cells', '3.2', '1,3')) && now() === 'second thing', now());
      assert(!/not covered yet/.test(learn('level', 'cells', '3.2', '0', 'covered test done')), 'a level going down lists nothing');
    } finally { fs.writeFileSync(file, was); }
  });
  await test('the cheat sheet\'s state: resume and bin/learn wiki say when it last changed; a skill that rises after that makes it BEHIND, said by level too', async () => {
    const file = path.join(HOME, 'topics/cells/cheatsheet.md'), was = fs.readFileSync(file, 'utf8'), old = new Date('2020-01-02T00:00:00Z');
    assert(/^Cheat sheet: empty/m.test(learn('wiki', 'cells')), 'an empty sheet (a title only) is said to be empty');
    fs.writeFileSync(file, was + '\nThe membrane keeps the inside in.\n');
    fs.utimesSync(file, old, old);
    try {
      const st = learn('level', 'cells', '3.2', '1', 'cheat sheet test');
      assert(/Cheat sheet: last changed 2020-01-02 \(\d+ days ago\), BEHIND: 1 skill rose a level since \(3\.2 [^)]*0→1\)/.test(st), 'level: ' + st);
      assert(/Cheat sheet: last changed 2020-01-02[^\n]*BEHIND/.test(learn('resume', 'cells')), 'resume');
      assert(/^Cheat sheet: last changed 2020-01-02[^\n]*BEHIND/m.test(learn('wiki', 'cells')), 'wiki');
      const now = new Date(); fs.utimesSync(file, now, now);
      assert(/Cheat sheet: last changed \d{4}-\d\d-\d\d, \d+ words; no skill rose a level since: current\./.test(learn('wiki', 'cells')), 'current after an edit: ' + learn('wiki', 'cells').split('\n').find(l => /Cheat sheet/.test(l)));
      assert(!/Cheat sheet/.test(learn('level', 'cells', '3.2', '0', 'cheat sheet test done')), 'a level going down is no reason');
    } finally { fs.writeFileSync(file, was); }
  });
  await test('bin/learn wiki, what counts as taught: a review question (queued, or a question and a greeting) and a lesson sharing no word with the fog line lift no fog; a word in most lessons is no match; a paragraph pasted on three pages; a chapter page the lessons moved past', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-wikifog-'));
    fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[340] };
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { env: cenv, encoding: 'utf8', timeout: 30000 }).stdout;
    const T = path.join(copy, 'topics/demo'), day0 = new Date('2026-01-05T12:00:00Z');
    const put = (f, text) => { fs.writeFileSync(path.join(T, f), text); fs.utimesSync(path.join(T, f), day0, day0); };
    try {
      const same = 'This paragraph was pasted as it is: ' + 'the scores are exponentiated and divided by their sum, so they add up to one. '.repeat(4).trim();
      put('terms/softmax.md', 'Softmax turns [logits](term:logits) into probabilities.\n\n' + same + '\n\n'
        + ':::fog\n- How attention uses it over the scores ([skill 4.1](skill:4.1)).\n- What the KV cache saves (skill 4.4).\n- Why gradients matter here (skill 6.1).\n'
        + '- Why paged memory blocks fragment less (skill 4.4).\n- How temperature reshapes it.\n- What the logits look like after it.\n:::\n');
      fs.writeFileSync(path.join(T, 'terms/logits.md'), 'Logits are the raw scores before softmax.\n');   // a page begun now, after softmax.md
      put('terms/sampling.md', 'Sampling picks the next token.\n\n' + same + '\n\n:::fog\n- More later.\n:::\n');
      put('pages/zz-chapter.md', '# A chapter written on the first day\n\nAbout [attention](skill:4.1) and [the loss](skill:6.1).\n\n' + same + '\n');
      // a later day: on 4.4 a queued review question, a question with a greeting, and a lesson about something
      // else; on 6.1 thirty lessons that all say "gradients" (the subject's own word there) and never "matter"
      const filler = 'and here it goes on for long enough to be a lesson that taught something, with its own detail about memory, layers and heads, told in a few plain sentences';
      const E = (n, o) => JSON.stringify({ id: `2026-01-09.${n}`, ts: `2026-01-09T10:${String(n).padStart(2, '0')}:00.000Z`, role: 'tutor', kind: 'message', question: false, topic: 'demo', ...o });
      fs.writeFileSync(path.join(T, 'journal/2026-01-09.jsonl'), [
        E(1, { skills: ['4.4'], question: true, queue: true, track: 'b', expect: 'the keys and values', text: `A review of the KV cache, ${filler}.\n\n:::question\nWhat does the KV cache save?\n:::` }),
        E(2, { skills: ['4.4'], question: true, text: 'Welcome back. First a quick one from last time.\n\n:::question\nWhat does the KV cache save, and what does it cost?\n:::' }),
        E(3, { skills: ['4.4'], text: `Long contexts are hungry, ${filler}.` }),
        ...Array.from({ length: 30 }, (_, i) => E(4 + i, { skills: ['6.1'], text: `Gradients again, step ${i}, ${filler}.` })),
      ].join('\n') + '\n');
      const out = run('wiki', 'demo', '--all');
      const sec = (out.match(/^  terms\/softmax\.md \("softmax"\)[^\n]*\n((?:    · [^\n]*\n?)+)/m) || [])[1] || '';
      assert(/fog, line 7, names skill 4\.4, and 1 lesson on it came since this page was written \(2026-01-08\.13; in common with the line: [^;)]*cache[^;)]*; not counted: 2 that only asked a review question, 1 that shares no word with the line\)/.test(sec), 'review questions and a lesson on something else are not counted:\n' + sec);
      assert(/fog, line 6, names skill 4\.1, and \d lessons? on it came since this page was written \(2026-01-06\.5[^;]*; in common with the line: [^;)]*attention[^;)]*; not counted: 1 that only asked a review question/.test(sec), 'the fixture\'s own review question on 4.1:\n' + sec);
      assert(!/names skill 6\.1/.test(sec), 'a word most lessons use is no match, and none says "matter":\n' + sec);
      // each line on its own: the paged-memory line shares one word ("memory") with a lesson on 4.4, which is not enough
      // for a line with three words of its own, and the KV-cache line's match no longer carries it
      assert(!/line 9, names skill 4\.4/.test(sec), 'a line is matched on its own words, two of them when it has three or more:\n' + sec);
      // a term whose page was begun after this page (temperature: named in the lessons before, its page written later) is
      // flagged; one the page uses outside its fog (logits) is not, whenever its page was begun
      assert(/fog, line 10, names "temperature", whose page \(terms\/temperature\.md\) was begun after this page was written/.test(sec) && !/names "logits"/.test(sec), 'a term given a page since:\n' + sec);
      // the counts are of lines and blocks: the paragraph on three pages is one duplicate; a line found two ways one fog line
      const dupOnly = run('wiki', 'demo', '--only', 'dup');
      assert(/To look at: 3 of \d+ pages \(1 blocks pasted on three pages or more/.test(dupOnly), 'a block on three pages counts once: ' + dupOnly.split('\n').find(l => /To look at/.test(l)));
      assert(/a paragraph of \d+ words stands word for word on 3 pages \(also terms\/sampling\.md, pages\/zz-chapter\.md|a paragraph of \d+ words stands word for word on 3 pages \(also pages\/zz-chapter\.md, terms\/sampling\.md/.test(sec)
        && (out.match(/stands word for word on 3 pages/g) || []).length === 3, 'a pasted paragraph, said on each of its pages:\n' + out);
      assert(/pages\/zz-chapter\.md[^\n]*\n(    · [^\n]*\n)*    · 3\d lessons on the skills it links came since it was written \(4\.1: \d, 6\.1: 3\d; review questions not counted\)/.test(out), 'a chapter page behind the lessons:\n' + out);
      assert(/To look at: 1 of \d+ pages \(1 chapter pages behind the lessons\)/.test(run('wiki', 'demo', '--only', 'behind')), run('wiki', 'demo', '--only', 'behind'));
      assert(/- wiki to review: \d fog lines that may have lifted,[^\n]*1 chapter pages behind the lessons/.test(run('away', '--snapshot')), 'the planner reads the smaller count: ' + (run('away', '--snapshot').match(/- wiki[^\n]*/g) || []).join('\n'));
      // --read: a page read against the lessons and left as it is no longer flagged for what came before; the rest of its flags stay
      const rd = spawnSync(process.execPath, [BIN, 'wiki', 'demo', '--read', 'softmax', 'pages/zz-chapter.md'], { env: cenv, encoding: 'utf8' });
      assert(rd.status === 0 && /read: terms\/softmax\.md, pages\/zz-chapter\.md/.test(rd.stdout), rd.stdout + rd.stderr);
      const stamps = JSON.parse(fs.readFileSync(path.join(T, 'wiki-read.json'), 'utf8'));
      assert(Object.keys(stamps).join() === 'pages/zz-chapter.md,terms/softmax.md' && stamps['terms/softmax.md'] > '2026-01-10', JSON.stringify(stamps));
      const after = run('wiki', 'demo', '--all'), sec2 = (after.match(/^  terms\/softmax\.md \("softmax"\)[^\n]*\n((?:    · [^\n]*\n?)+)/m) || [])[0] || '';
      assert(/\(read \d{4}-\d\d-\d\d\)/.test(sec2) && !/fog, line|taught again/.test(sec2) && /stands word for word on 3 pages/.test(sec2) && !/pages\/zz-chapter\.md[^\n]*\n(    · [^\n]*\n)*    · \d+ lessons on the skills it links/.test(after), 'read: no since-flags, the duplicate stays:\n' + sec2);
      const bad = spawnSync(process.execPath, [BIN, 'wiki', 'demo', '--read', 'terms/no-such.md'], { env: cenv, encoding: 'utf8' });
      assert(bad.status === 1 && /no terms\/no-such\.md in demo/.test(bad.stderr) && Object.keys(JSON.parse(fs.readFileSync(path.join(T, 'wiki-read.json'), 'utf8'))).length === 2, 'an unknown page: ' + bad.stderr);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('bin/learn wiki: what a lesson explained and no page tells (#316): folded parts and replies too, on the page nearest to it; not what a page tells, app talk, the question box or health; --read <message id> quiets it until it is corrected', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-untold-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[348], LEARN_SESSION: '' }, T = path.join(copy, 'topics/demo');
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { env: cenv, encoding: 'utf8', timeout: 30000 });
    const ferry = 'The old ferry crosses the harbour on a chain laid along the seabed, winched by a diesel engine, and drops the chain behind it so ships can pass above.';
    const mill = 'A windmill turns its cap into the breeze with a small fantail rotor geared to a toothed ring, so no miller has to climb up and push the tail pole at night.';
    const clock = 'A pendulum clock loses seconds in summer because its brass rod lengthens with warmth, and a jar of mercury hung as the bob rises just enough to cancel that.';
    const lamp = 'The lighthouse lens is cut into stepped glass rings, each bending the lamp flame into one flat beam, which saved tonnes of crystal and heat on every tower.';
    try {
      const E = (n, o) => JSON.stringify({ id: `2026-01-09.${n}`, ts: `2026-01-09T10:0${n}:00.000Z`, role: 'tutor', kind: 'message', question: false, topic: 'demo', skills: ['4.1'], ...o });
      const file = path.join(T, 'journal/2026-01-09.jsonl');
      fs.writeFileSync(file, [
        E(1, { text: `${ferry}\n\n:::nitty How the cap turns\n${mill}\n:::\n\n:::private\n${lamp.replace('lighthouse', 'private')}\n:::\n\n:::question\n${lamp}\n:::` }),
        E(2, { text: clock }), E(3, { meta: true, text: lamp }),
      ].join('\n') + '\n');
      fs.writeFileSync(path.join(T, 'pages/zz-clocks.md'), '# Clocks\n\nBrass lengthens with warmth, so the rod of a pendulum clock grows in summer and the clock loses seconds. A jar of mercury as the bob cancels it: the mercury rises.\n');
      const untold = () => JSON.parse(run('wiki', 'demo', '--json').stdout)[0].untold.filter(u => u.id.startsWith('2026-01-09'));
      let u = untold();
      assert(u.length === 2 && u.every(x => x.id === '2026-01-09.1') && u.some(x => !x.fold && /ferry/.test(x.text)) && u.some(x => x.fold && /windmill/.test(x.text)), JSON.stringify(u));
      assert(u.every(x => x.page === 'pages/residual-stream.md'), 'the chapter page of its skill: ' + JSON.stringify(u));
      const out = run('wiki', 'demo', '--only', 'untold').stdout;
      assert(/passages of lessons no page tells/.test(out) && /no page tells this of 2026-01-09\.1 \(skill 4\.1\), folded there: "A windmill/.test(out), out);
      assert(/- wiki to review: [^\n]*\d+ passages of lessons no page tells/.test(run('away', '--snapshot').stdout), 'the snapshot');
      const rd = run('wiki', 'demo', '--read', '2026-01-09.1');
      assert(rd.status === 0 && untold().length === 0, 'belongs on no page: ' + rd.stdout + rd.stderr);
      assert(run('wiki', 'demo', '--read', '2026-01-09.77').status === 1, 'an unknown message');
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('glossary matching: where forms overlap the longest wins, hyphened, spaced or plural, as when every form was tried in turn (longest first)', async () => {
    const { termMatcher } = await import(path.join(CODE, 'web/js/terms.js'));
    const names = L => L.map(term => ({ term, aliases: [] })), hits = (G, t) => termMatcher(G).find(t).map(h => h.text);
    const G = names(['b-cell lymphoma', 'b cell receptor', 'b-cell', 'cell', 'cells of the wall']);
    assert(hits(G, 'a b-cell receptor, a B cell lymphoma, b-cells, cells of the wall, cells').join('|') === 'b-cell receptor|B cell lymphoma|b-cells|cells of the wall|cells', hits(G, 'a b-cell receptor, a B cell lymphoma, b-cells, cells of the wall, cells').join('|'));
    // every pair and triple of a few short words, hyphened or not, against trying each form in turn
    const W = ['a', 'ab', 'abc', 'b', 'bc', 'abs'], forms = [];
    W.forEach((x, i) => W.forEach((y, j) => { if ((i + j) % 2) forms.push(`${x}${i % 2 ? '-' : ' '}${y}`); if ((i * j) % 5 === 1) forms.push(`${x} ${y}-${x}`); }));
    forms.push('ab', 'abc', 'bc');
    const M = termMatcher(names(forms)), keys = forms.map(f => f.replace(/-/g, ' ')).sort((x, y) => y.length - x.length);
    let seed = 5; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let k = 0; k < 400; k++) {
      const t = Array.from({ length: 7 }, () => W[rnd(W.length)]).join(rnd(2) ? '-' : ' ').replace(/ /g, () => (rnd(4) ? ' ' : '-'));
      const re = new RegExp(`(?<![\\p{L}\\p{N}_\\-])(${keys.map(x => x.split(' ').join('[\\s-]+')).join('|')})(?:e?s)?(?![\\p{L}\\p{N}_])`, 'giu');
      const want = [...t.matchAll(re)].map(m => m[0]).join('|'), got = M.find(t).map(h => h.text).join('|');
      assert(got === want, `"${t}": ${got} instead of ${want}`);
    }
  });
  await test('term page: its own page (terms/<name>.md) with fog, terms linking here, page markers; in the wiki and the dock', async () => {
    await page.nav(`${BASE}/#/demo/wiki/term/temperature`, 900);
    const r = await page.waitFor(`(() => { const p = document.querySelector('.sheet .term-page .term-md'); if (!p || !p.querySelector('.viz svg')) return null;
      const fog = p.querySelector('.callout-fog');
      return { h1: p.querySelectorAll('h1').length, h2: p.querySelector('h2')?.textContent, fog: fog?.querySelector('.callout-label').textContent, dashed: fog && getComputedStyle(fog).borderTopStyle,
        katex: p.querySelectorAll('.katex').length, terms: [...new Set([...p.querySelectorAll('.term')].map(t => t.dataset.term))],
        heads: [...document.querySelectorAll('.sheet > .group > .group-h')].map(g => [...g.childNodes].filter(n => !n.classList?.contains('count') && !n.classList?.contains('group-note')).map(n => n.textContent).join('').trim()),
        linked: [...document.querySelectorAll('.sheet .links-from .chip')].map(c => c.textContent) }; })()`, { timeout: 4000 });
    assert(r.h1 === 0 && r.h2 === 'What changes as you turn it' && r.katex >= 2, 'page body: ' + JSON.stringify(r));
    assert(r.fog === 'Not covered yet' && r.dashed === 'dashed', 'fog: ' + JSON.stringify(r));
    assert(r.terms.includes('softmax') && r.terms.includes('sampling'), 'terms linked inside the page: ' + r.terms);
    assert(r.heads.join() === 'Definition,What you know,Related terms,Linked from,Explained in', 'sections: ' + r.heads);
    assert(['softmax', 'sampling'].every(x => r.linked.some(c => c.includes(x))), 'linked from: ' + r.linked);
    assert(await page.eval(`!document.querySelector('.sheet .term-page .term[data-term="temperature"], .sheet .def .term[data-term="temperature"]')`), 'the term links to itself on its own page');
    await page.shot('term-page');
    await page.eval(`document.querySelector('.sheet .callout-fog').scrollIntoView({ block: 'center' })`);
    await page.shot('term-page-fog');
    await page.nav(`${BASE}/#/demo/wiki/pages`, 900);
    assert(/^Temperature T is the number/.test(await page.waitFor(`document.querySelector('.term-pages .page-sum')?.textContent`)), 'page summary is plain text');
    await page.nav(`${BASE}/#/demo/wiki/term/KV%20cache`, 900);
    assert(/No page for this term yet/.test(await page.waitFor(`document.querySelector('.sheet .group .empty-row')?.textContent`)), 'no-page note');
    await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
    const marked = await page.waitFor(`[...document.querySelectorAll('.gl-row')].filter(r => r.querySelector('.gl-has-page')).map(r => [...r.querySelector('.gl-name').childNodes].find(n => n.nodeType === 3).textContent)`);
    assert(marked.join() === 'temperature', 'page markers: ' + marked);
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    // the message may be further back than the first page of the conversation (earlier tests add messages)
    const T = `document.querySelector('.thread .term[data-term="temperature"], .thread .ref-term[data-id="temperature"]')`;
    await page.eval(`(() => { for (let i = 0; i < 5 && !${T}; i++) document.querySelector('.earlier button')?.click(); })()`);
    await page.waitFor(T, { timeout: 3000 });
    await page.eval(`document.querySelector('.thread .term[data-term="temperature"], .thread .ref-term[data-id="temperature"]').id = 'zz-temp'`);
    await page.click('#zz-temp', 300);
    const dock = await page.waitFor(`(() => { const d = document.querySelector('#dock'); return d.querySelector('.term-page .callout-fog') && { title: d.querySelector('.title-block h2').textContent,
      marker: !!d.querySelector('.gl-has-page'), btn: [...d.querySelectorAll('.actions .btn')].map(b => b.textContent).join('|') }; })()`, { timeout: 3000 });
    assert(dock.title === 'temperature' && /Open its page/.test(dock.btn), 'dock: ' + JSON.stringify(dock));
    await page.shot('term-page-dock');
    // at the top of the card, a button opens the page as the main content (the bottom one went unseen)
    await page.click('#dock .title-block .term-read', 300);
    await page.waitFor(`location.hash === '#/demo/wiki/term/temperature' && document.querySelector('#center .term-page .callout-fog')`, { timeout: 3000 });
    await page.nav(`${BASE}/#/demo/learn`, 600);
  });
  await test('a form that holds only in some chapters (aliases-in, #283): each message links it by its own skills, the plain alias elsewhere', async () => {
    // (a topic of its own: messages added to cells would move the window other tests count in)
    const T = path.join(HOME, 'topics/scoped');
    fs.cpSync(path.join(HOME, 'topics/cells'), T, { recursive: true });
    fs.rmSync(path.join(T, 'journal'), { recursive: true, force: true }); fs.mkdirSync(path.join(T, 'journal'));
    const gp = path.join(T, 'glossary.md');
    try {
      fs.appendFileSync(gp, '\n## kind q pump\naliases: kind q\nskill: 1.1\nA made-up pump.\n\n## kind q signal\naliases-in: 2: kind q\nskill: 2.1\nA made-up signal.\n');
      const say = (skill, text) => execFileSync(process.execPath, [BIN, 'post', '--topic', 'scoped', '--skill', skill], { env: ENV, stdio: 'pipe', input: text, encoding: 'utf8' });
      say('1.1', 'The kind q at rest.'); const a = lastTutor('scoped').id;
      say('2.1', 'The kind q in division.'); const b = lastTutor('scoped').id;
      await page.nav(`${BASE}/#/scoped/learn`, 1200);
      const got = await page.waitFor(`(() => { const t = id => document.querySelector('[id="m-' + id + '"] .msg-body .term')?.dataset.term; const r = [t('${a}'), t('${b}')]; return r.every(Boolean) && r.join('|'); })()`, { timeout: 5000 });
      assert(got === 'kind q pump|kind q signal', 'each message by its skills: ' + got);
    } finally { fs.rmSync(T, { recursive: true, force: true }); }
  });
  let termsMsg = null, postOut = '';
  await test('glossary links: every occurrence (bold, lists, tables, callouts, headings, a drawing\'s labels), plurals and case; never in code or links', async () => {
    learn('term', 'add', 'cells', 'DNA polymerase', '--short', 'The enzyme that copies DNA.', '--skill', '1.2', '--aliases', 'polymerase');
    learn('term', 'add', 'cells', 'nucleus', '--short', 'The compartment holding the DNA.', '--skill', '1.2');
    postOut = post('cells', [
      '## How polymerase works', '',
      '**Polymerase** reads the strand. DNA Polymerase is fast; polymerases are many. The polymerase\'s active site.', '',
      'The [template strand](tip:the strand being **read** (3′→5′), not the new one) is read. **Helicase** opens it. **Correct:** yes.', '',
      '- In the nucleus, and in the nuclei of many organelles', '- a **plasma membrane** item', '',
      '| part | job |', '|---|---|', '| polymerase | copies |', '',
      ':::note', 'Polymerase again, inside a callout.', ':::', '',
      '`polymerase` in code, [polymerase](https://example.com/x), {{polymerase|p}} and $x$.', '',
      '```viz bars', '{ items: [{ label: "polymerase", value: 0.6 }, { label: "nucleus", value: 0.4 }] }', '```'].join('\n'));
    termsMsg = lastTutor('cells').id;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const sel = `[id="m-${termsMsg}"] .msg-body`;
    await page.waitFor(`document.querySelector('${sel} .term')`, { timeout: 4000 });
    const r = await page.eval(`(() => { const b = document.querySelector('${sel}'), q = s => [...b.querySelectorAll(s)];
      const pol = q('.term[data-term="DNA polymerase"]:not(.viz-term)');
      return { pol: pol.map(t => t.textContent), again: pol.map(t => t.classList.contains('term-again')),
        where: pol.map(t => t.parentElement.closest('h2, strong, li, td, .callout, p')?.tagName.toLowerCase() + (t.closest('.callout') ? '+callout' : '')),
        nucleus: q('.term[data-term="nucleus"]:not(.viz-term)').map(t => t.textContent), organelle: q('.term[data-term="organelle"]').map(t => t.textContent),
        membrane: q('strong .term[data-term="cell membrane"]').length,
        bad: q('code .term, a .term, .lk .term, .katex .term').length, viz: q('.viz .bar-label .viz-term').map(t => t.dataset.term).join(),
        colors: [getComputedStyle(pol[0]).borderBottomColor, getComputedStyle(pol[1]).borderBottomColor] }; })()`);
    assert(r.pol.join('|') === "polymerase|Polymerase|DNA Polymerase|polymerases|polymerase|polymerase|Polymerase|polymerase", 'every occurrence (the last is a coloured highlight, itself the term): ' + JSON.stringify(r));
    assert(r.again.join() === 'false,true,true,true,true,true,true,false', 'first clear, repeats faint (a coloured highlight keeps its own underline): ' + r.again);
    assert(r.where.join() === 'h2,strong,p,p,p,td,p+callout,p', 'places: ' + r.where);
    assert(r.nucleus.join() === 'nucleus,nuclei' && r.organelle.join() === 'organelles' && r.membrane === 1, 'plurals and bold: ' + JSON.stringify(r));
    assert(r.bad === 0, 'linked inside code, links, highlights or maths');
    assert(r.viz === 'DNA polymerase,nucleus', 'a drawing\'s labels are terms too (their own look, web/viz/terms.js): ' + r.viz);
    assert(r.colors[0] !== r.colors[1], 'repeat looks the same as the first: ' + r.colors);
    await page.shot('terms-every-occurrence');
    await page.eval(`document.querySelectorAll('${sel} .term-again')[2].id = 'zz-again'`);
    await page.hover('#zz-again', 700);
    const head = await page.waitFor(`document.querySelector('.hovercard.on .hc-head b')?.textContent`, { timeout: 2000 });
    assert(head === 'DNA polymerase', 'card for a repeat: ' + head);
    await page.mouse('mouseMoved', 5, 5); await sleep(500);
  });
  await test('tips: [text](tip:…) reads as plain text and shows its note in a hover card', async () => {
    const sel = `[id="m-${termsMsg}"] .msg-body`;
    const r = await page.eval(`(() => { const b = document.querySelector('${sel}'), t = b.querySelector('.tipref');
      return { text: t?.textContent, para: t?.closest('p').innerText, tip: t?.dataset.tip, termInside: !!t?.querySelector('.term') }; })()`);
    assert(r.text === 'template strand' && /^The template strand is read\. Helicase opens it\./.test(r.para) && !r.termInside, JSON.stringify(r));
    assert(r.tip === 'the strand being **read** (3′→5′), not the new one', 'note: ' + r.tip);
    await page.eval(`document.querySelector('${sel} .tipref').id = 'zz-tip'`);
    await page.hover('#zz-tip', 700);
    const c = await page.waitFor(`(() => { const c = document.querySelector('.hovercard.on'); return c && { head: c.querySelector('.hc-head b')?.textContent, kind: c.querySelector('.hc-kind')?.textContent,
      body: c.querySelector('.hc-body')?.innerText, bold: c.querySelector('.hc-body strong')?.textContent }; })()`, { timeout: 2000 });
    assert(c.head === 'template strand' && c.kind === 'in this message' && /the strand being read \(3′→5′\), not the new one/.test(c.body) && c.bold === 'read', JSON.stringify(c));
    await page.shot('tip-card');
    await page.mouse('mouseMoved', 5, 5); await sleep(500);
  });
  await test('glossary coverage: post and terms-missing list bold phrases that are no term or alias', async () => {
    assert(/glossary: bold here but not in the glossary: "Helicase"\./.test(postOut) && !/Correct|Polymerase"|plasma/.test(postOut.split('glossary:')[1]), postOut);
    const out = learn('terms-missing', 'cells');
    assert(new RegExp(`^  Helicase +${termsMsg.replace('.', '\\.')}$`, 'm').test(out) && !/Polymerase|plasma membrane|Correct/.test(out), out);
    learn('term', 'add', 'cells', 'helicase', '--short', 'Unzips DNA.', '--skill', '1.2');
    // (the term is no longer listed; other tests may have left bold words of their own in this topic)
    { const after = learn('terms-missing', 'cells'); assert(!/^  Helicase /m.test(after), 'after adding it: ' + after); }
    assert(!/glossary:/.test(post('cells', 'Now **helicases** are known.')), 'plural of a known term reported');
  });
  await test('a tip\'s words carry its note everywhere in the topic: a later message, an earlier one (live), the learner\'s own lower-case words; a glossary term keeps its own card', async () => {
    post('cells', 'Before any note: the cristae fold the inner membrane, and the matrix space sits inside them.');
    const early = lastTutor('cells').id;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    post('cells', 'The [matrix space](tip:the inside of a mitochondrion, within its inner membrane) holds the enzymes. An [organelle](tip:a one-off note on a glossary word) is a compartment.');
    const tipMsg = lastTutor('cells').id;
    post('cells', 'Later: the Matrix Space again, and organelle again.');
    const later = lastTutor('cells').id;
    await api('/api/send', { topic: 'cells', kind: 'ask', text: 'so the matrix space is inside? FAKE-NOREPLY' });
    const got = await page.waitFor(`(() => { const q = id => document.querySelector('[id="m-' + id + '"] .msg-body'), mine = [...document.querySelectorAll('.msg-user .msg-body')].find(b => /so the matrix space is inside/.test(b.textContent));
      if (!q('${later}') || !mine) return null;
      const t = b => [...b.querySelectorAll('.tipref.tip-again')].map(x => x.textContent + '=' + x.dataset.from);
      return { early: t(q('${early}')), later: t(q('${later}')), mine: t(mine), term: !!q('${later}').querySelector('.term[data-term="organelle"]'), orig: q('${tipMsg}').querySelectorAll('.tipref:not(.tip-again)').length }; })()`, { timeout: 6000 });
    assert(got.early.join() === `matrix space=${tipMsg}` && got.later.join() === `Matrix Space=${tipMsg}` && got.mine.join() === `matrix space=${tipMsg}`, 'the note on the same words: ' + JSON.stringify(got));
    assert(got.term && got.orig === 2, 'a glossary word keeps its card; the tips where they were written stay: ' + JSON.stringify(got));
    await page.eval(`document.querySelector('[id="m-${later}"] .tip-again').id = 'zz-tipagain'`);
    await page.hover('#zz-tipagain', 500);
    const card = await page.waitFor(`document.querySelector('.hovercard.on')?.innerText`, { timeout: 3000 });
    assert(/inside of a mitochondrion/.test(card) && card.includes('note from #' + tipMsg.split('.')[1]), 'card: ' + card);
    await page.mouse('mouseMoved', 5, 5);
  });
  await test('more: [plain words](more:real name | detail) looks unlike a glossary term in the text and in its card, works in a table, and bin/learn names lists it', async () => {
    for (const [t, d] of [['helicase', 'Unzips DNA.'], ['nucleus', 'The compartment holding the DNA.']]) try { learn('term', 'add', 'cells', t, '--short', d, '--skill', '1.2'); } catch {}   // (there already in a full run)
    post('cells', ['The [copying machine](more:DNA polymerase III | the enzyme that does most of the copying (in bacteria); it is a *complex* of ten parts) runs along. [The clamp](more:the β sliding clamp |) holds it, and it is [fast](more:about 1000 letters a second | measured in E. coli).', '',
      '| part | job |', '|---|---|', '| [the opener](more:helicase | unzips the two strands) | opens |', '| the nucleus | holds |', '| a third | row |'].join('\n'));
    const id = lastTutor('cells').id, sel = `[id="m-${id}"] .msg-body`;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    await page.waitFor(`document.querySelectorAll('${sel} .moreref').length === 4`, { timeout: 4000 });
    const r = await page.eval(`(() => { const b = document.querySelector('${sel}'), m = [...b.querySelectorAll('.moreref')], t = b.querySelector('.term'), cs = e => getComputedStyle(e);
      return { text: m.map(x => x.textContent), more: m.map(x => x.dataset.more), inTable: !!m[3].closest('td'), cells: b.querySelectorAll('tbody tr')[0].children.length, termInside: !!b.querySelector('.moreref .term'),
        line: cs(m[0]).borderBottomStyle + '/' + cs(t).borderBottomStyle, sameColor: cs(m[0]).borderBottomColor === cs(t).borderBottomColor, para: m[0].closest('p').innerText.slice(0, 40) }; })()`);
    assert(r.text.join('|') === 'copying machine|The clamp|fast|the opener' && r.inTable && r.cells === 2 && !r.termInside, 'the phrases read as text, one in a table cell that stays two cells: ' + JSON.stringify(r));
    assert(r.more[1] === 'the β sliding clamp |' && /^helicase \| unzips/.test(r.more[3]), 'notes: ' + JSON.stringify(r.more));
    assert(r.line === 'dashed/dotted' && !r.sameColor, 'unlike a glossary term in the text: ' + JSON.stringify(r));
    const card = () => page.waitFor(`(() => { const c = document.querySelector('.hovercard.on'); return c && { more: !!c.querySelector('.hc-more'), said: c.querySelector('.hc-more-said')?.textContent, is: c.querySelector('.hc-more-is')?.textContent || '',
      name: c.querySelector('.hc-more-name')?.textContent || '', kind: c.querySelector('.hc-kind')?.textContent, body: c.querySelector('.hc-body')?.innerText || '', bold: c.querySelector('.hc-body em')?.textContent || '' }; })()`, { timeout: 2500 });
    const over = async n => { await page.mouse('mouseMoved', 5, 5); await sleep(500); await page.eval(`document.querySelectorAll('${sel} .moreref')[${n}].id = 'zz-more${n}'`); await page.hover('#zz-more' + n, 700); return card(); };
    let c = await over(0);
    assert(c.more && c.said === 'copying machine' && c.is === 'is called' && c.name === 'DNA polymerase III' && c.kind === 'more · optional' && /does most of the copying \(in bacteria\)/.test(c.body) && c.bold === 'complex', 'name and detail: ' + JSON.stringify(c));
    await page.shot('more-card');
    c = await over(1);
    assert(c.name === 'the β sliding clamp' && !c.body, 'a name alone: ' + JSON.stringify(c));
    c = await over(3);
    assert(c.name === 'helicase' && /unzips the two strands/.test(c.body), 'in a table: ' + JSON.stringify(c));
    await page.mouse('mouseMoved', 5, 5); await sleep(500);
    post('cells', 'A detail only: the fork moves [quickly](more:both strands are copied at once, one of them in pieces).');
    await page.waitFor(`document.querySelector('[id="m-${lastTutor('cells').id}"] .moreref')`, { timeout: 4000 });
    await page.eval(`document.querySelector('[id="m-${lastTutor('cells').id}"] .moreref').id = 'zz-detail'`);
    await page.hover('#zz-detail', 700);
    c = await card();
    assert(!c.name && !c.is && /both strands are copied at once/.test(c.body), 'no bar: the whole note is detail: ' + JSON.stringify(c));
    await page.mouse('mouseMoved', 5, 5); await sleep(500);
    const out = learn('names', 'cells');
    assert(/5 real names and details/.test(out) && new RegExp(`${id.replace('.', '\\.')}.*"the opener" = helicase \\(term\\): unzips the two strands`).test(out) && /"copying machine" = DNA polymerase III: the enzyme/.test(out) && /"quickly" = \(no name given\): both strands/.test(out), out);
    assert(JSON.parse(learn('names', 'cells', '--json', '--last', '2')).length === 2, 'json, the newest two');
  });
  await test('a link to one table of a message: msg:ID#table-row2 shows that table whole in its card with the row marked, a click opens the message at it; msg:#table is the message\'s own; post refuses a table that is not there', async () => {
    post('cells', ['Two tables.', '', '| part | job |', '|---|---|', '| ribosome | builds |', '| nucleus | holds |', '', 'Then:', '', '| gas | where |', '|---|---|', '| oxygen | in |', '| carbon dioxide | out |', '| nitrogen | both |', '',
      'See [the last row of the second](msg:#table2-row3) and the picture:', '', '```viz bars', '{ items: [{ label: "in", value: 0.6 }, { label: "out", value: 0.4 }] }', '```'].join('\n'));
    const src = lastTutor('cells').id;
    const bad = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells'], { env: ENV, encoding: 'utf8', input: `As in [that table](msg:${src}#table3) and [x](msg:${src}#chart).` });
    assert(bad.status !== 0 && /has 2 tables, the link wants table 3/.test(bad.stdout + bad.stderr) && /"#chart" names no block/.test(bad.stdout + bad.stderr), 'refused: ' + bad.stdout + bad.stderr);
    post('cells', `Later: [the carbon dioxide row](msg:${src}#table2-row2), [the first table](msg:${src}#table) and [the bars](msg:${src}#fig). Plain: [the message](msg:${src}).`);
    const id = lastTutor('cells').id, sel = `[id="m-${id}"] .msg-body`;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    await page.waitFor(`document.querySelectorAll('${sel} .ref-block').length === 3`, { timeout: 4000 });
    const refs = await page.eval(`[...document.querySelectorAll('${sel} .ref-msg')].map((b, i) => (b.id = 'zz-blk' + i, b.dataset.id + '#' + (b.dataset.block || '')))`);
    assert(refs.join() === `${src}#table2-row2,${src}#table,${src}#fig,${src}#`, 'the links: ' + refs);
    const card = () => page.waitFor(`(() => { const c = document.querySelector('.hovercard.on'); return c && { kind: c.querySelector('.hc-kind')?.textContent || '', tables: c.querySelectorAll('table').length, rows: c.querySelectorAll('tbody tr').length,
      first: c.querySelector('th')?.textContent, marked: c.querySelector('tr.hc-row')?.innerText.replace(/\\s+/g, ' ').trim(), viz: !!c.querySelector('.viz .bar-row'), text: c.querySelector('.hc-body').innerText.slice(0, 30), w: c.offsetWidth }; })()`, { timeout: 2500 });
    const away = async () => { await page.mouse('mouseMoved', 5, 5); await sleep(500); };
    await page.hover('#zz-blk0', 700);
    let c = await card();
    assert(c.kind === 'table 2, row 2' && c.tables === 1 && c.rows === 3 && c.first === 'gas' && c.marked === 'carbon dioxide out' && c.w > 420, 'the second table, whole, its row marked: ' + JSON.stringify(c));
    await page.shot('block-card');
    await away(); await page.hover('#zz-blk1', 700); c = await card();
    assert(c.kind === 'table 1' && c.first === 'part' && !c.marked, 'the first table: ' + JSON.stringify(c));
    await away(); await page.hover('#zz-blk2', 700); c = await card();
    assert(c.kind === 'figure' && c.viz && !c.tables, 'the drawing: ' + JSON.stringify(c));
    await away(); await page.hover('#zz-blk3', 700); c = await card();
    assert(!c.kind && /^Two tables/.test(c.text), 'a plain msg: link previews the message as before: ' + JSON.stringify(c));
    await away();
    await page.click('#zz-blk0', 600);
    const dock = await page.waitFor(`(() => { const t = document.querySelectorAll('#dock .msg table')[1]; return t && t.classList.contains('block-flash') && { row: t.querySelector('tr.block-flash')?.innerText.replace(/\\s+/g, ' ').trim() }; })()`, { timeout: 3000 });
    assert(dock.row === 'carbon dioxide out', 'the side panel, at the table and its row: ' + JSON.stringify(dock));
    // the message's own table: a copy of it in the card, and a click leads to it in place
    await page.eval(`document.querySelector('[id="m-${src}"] .ref-block').id = 'zz-own'`);
    await page.eval(`document.querySelector('#zz-own').scrollIntoView({ block: 'center' })`); await sleep(300);
    await page.hover('#zz-own', 700); c = await card();
    assert(c.kind === 'table 2, row 3' && c.marked === 'nitrogen both', 'its own table: ' + JSON.stringify(c));
    await page.click('#zz-own', 500);
    assert(await page.eval(`(() => { const t = document.querySelectorAll('[id="m-${src}"] table')[1]; return t.classList.contains('block-flash') && t.querySelector('tr.block-flash')?.textContent.includes('nitrogen') && !document.querySelector('.hovercard'); })()`), 'own table shown in place');
  });
  await test('a link to a passage of a message (#277): msg:ID#"words" shows that paragraph (or table row) in its card with the words marked, a click opens the message there, marked; a plain link whose words stand in a long message does the same; post refuses words that are not there', async () => {
    post('cells', ['A long reply about pumps.', '', 'First, the membrane keeps ions apart.', '', 'The **sodium pump** pushes sodium out of the cell, three at a time, and it spends ATP on every turn.', '',
      '- one point in a list', '- the gradient is a store of energy', '', '| ion | where |', '|---|---|', '| sodium | out |', '| potassium | in |', '', 'And a last paragraph, so the message is long enough to hunt through.', '', ':::nitty How it turns', 'The folded words about the hinge.', ':::'].join('\n'));
    const src = lastTutor('cells').id;
    const bad = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells'], { env: ENV, encoding: 'utf8', input: `As [said](msg:${src}#"pumps potassium out").` });
    assert(bad.status !== 0 && /the passage "pumps potassium out" is not in/.test(bad.stdout + bad.stderr), 'refused: ' + bad.stdout + bad.stderr);
    post('cells', `Recall [the pump](msg:${src}#"pushes Sodium out of the cell, three"), [the store](msg:${src}#"a store of energy"), [the potassium row](msg:${src}#"potassium") and [the sodium pump](msg:${src}); [the message](msg:${src}); [sodium](msg:${src}).`);
    const id = lastTutor('cells').id, sel = `[id="m-${id}"] .msg-body`;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    await page.waitFor(`document.querySelectorAll('${sel} .ref-passage').length === 3`, { timeout: 4000 });
    await page.eval(`[...document.querySelectorAll('${sel} .ref-msg')].forEach((b, i) => b.id = 'zz-pas' + i)`);
    const card = () => page.waitFor(`(() => { const c = document.querySelector('.hovercard.on'); return c && { kind: c.querySelector('.hc-kind')?.textContent || '', text: c.querySelector('.hc-body')?.innerText.replace(/\\s+/g, ' ').trim(),
      marks: [...c.querySelectorAll('mark.passage-mark')].map(m => m.textContent).join('|'), li: c.querySelectorAll('.hc-body ul > li').length, row: c.querySelector('tr.hc-row')?.innerText.replace(/\\s+/g, ' ').trim(), foot: c.querySelector('.hc-foot')?.textContent }; })()`, { timeout: 2500 });
    const away = async () => { await page.mouse('mouseMoved', 5, 5); await sleep(500); };
    await page.hover('#zz-pas0', 700);
    let c = await card();
    assert(c.kind === 'passage' && /^The sodium pump pushes sodium out of the cell, three at a time/.test(c.text) && !/membrane|gradient/.test(c.text) && c.marks === 'pushes sodium out of the cell, three', 'the paragraph, its words marked: ' + JSON.stringify(c));
    await page.shot('passage-card-dark');
    await page.dark(false); await sleep(250); await page.shot('passage-card-light'); await page.dark(true);
    await away(); await page.hover('#zz-pas1', 700); c = await card();
    assert(c.kind === 'passage' && c.li === 1 && c.text === 'the gradient is a store of energy' && c.marks === 'a store of energy', 'a list item, in its list: ' + JSON.stringify(c));
    await away(); await page.hover('#zz-pas2', 700); c = await card();
    assert(c.kind === 'passage' && c.row === 'potassium in' && c.marks === 'potassium', 'a table cell: the table, its row marked: ' + JSON.stringify(c));
    await away(); await page.hover('#zz-pas3', 700); c = await card();
    assert(c.kind === 'passage' && /^The sodium pump pushes/.test(c.text) && c.marks === 'sodium pump' && /The part about “the sodium pump”/.test(c.foot), 'a plain link whose words stand in the long message: that passage: ' + JSON.stringify(c));
    await away(); await page.hover('#zz-pas4', 700); c = await card();
    assert(!c.kind && /^A long reply about pumps/.test(c.text), 'words that only point ("the message"): the message from its start: ' + JSON.stringify(c));
    // words said in two places (a paragraph and a table cell): which one is meant can't be told
    await away(); await page.hover('#zz-pas5', 700); c = await card();
    assert(!c.kind && /^A long reply about pumps/.test(c.text), 'a plain link whose words stand in two places: the message from its start: ' + JSON.stringify(c));
    // shown a second time, the words are marked again (the first marks, faded, don't stop it)
    const again = await page.eval(`import('/js/panels.js').then(P => { const m = document.querySelector('[id="m-${src}"]'); P.showBlock(m, '"three at a time"'); P.showBlock(m, '"spends ATP"'); P.showBlock(m, '"spends ATP"');
      const marks = [...m.querySelectorAll('mark.passage-mark')].map(x => x.textContent).join('|') + ' / ' + P.findBlock(m, '"sodium"', { unique: true });
      const d = m.querySelector('details.callout-nitty'), shut = !d.open; P.showBlock(m, '"about the hinge"'); return marks + ' / ' + (shut && d.open); })`);
    assert(again === 'spends ATP / null / true', 'marked afresh, once; unique finds none for words in two places; a passage in a folded block unfolds it: ' + again);
    await away();
    await page.click('#zz-pas0', 600);
    const dock = await page.waitFor(`(() => { const p = document.querySelector('#dock .msg p.block-flash'); return p && { text: p.textContent, marks: [...p.querySelectorAll('mark.passage-mark')].map(m => m.textContent).join('|') }; })()`, { timeout: 3000 });
    assert(/^The sodium pump pushes/.test(dock.text) && dock.marks === 'pushes sodium out of the cell, three', 'the side panel, at the passage, marked: ' + JSON.stringify(dock));
    await page.shot('passage-dock');
    await page.click('#zz-pas3', 600);
    const dock2 = await page.waitFor(`(() => { const m = [...document.querySelectorAll('#dock .msg mark.passage-mark')].map(m => m.textContent); return m.includes('sodium pump') && m; })()`, { timeout: 3000 });
    assert(dock2, 'a plain link: the side panel at the passage its words stand in');
    // its address (a new tab): the conversation at the message, the passage marked
    const href = await page.eval(`document.querySelector('#zz-pas0').getAttribute('href')`);
    assert(href === `#/cells/learn/m/${src}/${encodeURIComponent('"pushes Sodium out of the cell, three"')}`, 'the address: ' + href);
    await page.nav('about:blank', 150); await page.nav(BASE + '/' + href, 900);
    const there = await page.waitFor(`(() => { const p = document.querySelector('[id="m-${src}"] p.block-flash'); return p && [...p.querySelectorAll('mark.passage-mark')].map(m => m.textContent).join('|'); })()`, { timeout: 6000 });
    assert(there === 'pushes sodium out of the cell, three', 'a fresh page at the address: ' + there);
  });
  await test('a link to another topic\'s message: msg:<topic>/<id> shows it in a card with its topic\'s name (a block too), a click opens that topic at it with a way back; post refuses an unknown topic, a missing message, and a bare id only another topic has', async () => {
    const refuse = text => { const r = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells'], { env: ENV, encoding: 'utf8', input: text }); return r.status !== 0 ? r.stdout + r.stderr : null; };
    let out = refuse('See [this](msg:nosuch/2026-01-05.2).');
    assert(out && /no topic "nosuch"/.test(out), 'an unknown topic: ' + out);
    out = refuse('See [this](msg:demo/2026-01-05.999).');
    assert(out && /no such message in demo/.test(out), 'a message the other topic does not have: ' + out);
    out = refuse('See [this](msg:2026-01-05.2).');
    assert(out && /demo has one: if that is the one, write msg:demo\/2026-01-05\.2/.test(out), 'a bare id is this topic\'s; the other topic\'s is named: ' + out);
    post('cells', 'As in the other course: [the welcome](msg:demo/2026-01-05.2), [its picture](msg:demo/2026-01-05.2#fig).');
    const src = lastTutor('cells').id, sel = `[id="m-${src}"] .msg-body`;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    await page.waitFor(`document.querySelectorAll('${sel} .ref-other').length === 2`, { timeout: 4000 });
    await page.eval(`[...document.querySelectorAll('${sel} .ref-other')].forEach((b, i) => b.id = 'zz-x' + i)`);
    const card = () => page.waitFor(`(() => { const c = document.querySelector('.hovercard.on'); return c && { topic: c.querySelector('.hc-topic')?.textContent, kind: c.querySelector('.hc-kind')?.textContent || '',
      text: c.querySelector('.hc-body')?.innerText.slice(0, 40), foot: c.querySelector('.hc-foot')?.textContent, viz: !!c.querySelector('.hc-body .viz') }; })()`, { timeout: 3000 });
    await page.hover('#zz-x0', 900);
    let c = await card();
    assert(c.topic === 'How LLMs work (demo)' && /Welcome to/.test(c.text) && /Click to open How LLMs work \(demo\) at this message/.test(c.foot), 'the card, with the topic: ' + JSON.stringify(c));
    await page.shot('cross-topic-card-dark');
    await page.dark(false); await sleep(250); await page.shot('cross-topic-card-light'); await page.dark(true);
    await page.mouse('mouseMoved', 5, 5); await sleep(500);
    await page.hover('#zz-x1', 900); c = await card();
    assert(c.topic === 'How LLMs work (demo)' && c.kind === 'figure' && c.viz, 'a block of the other topic\'s message: ' + JSON.stringify(c));
    await page.mouse('mouseMoved', 5, 5); await sleep(500);
    await page.click('#zz-x0', 1200);
    const there = await page.waitFor(`(() => { const m = document.querySelector('[id="m-2026-01-05.2"]'); const b = document.querySelector('.came-from'); return m && b && { hash: location.hash, sel: document.querySelector('#topicSel').value, flash: m.classList.contains('flash'), back: b.innerText.replace(/\\s+/g, ' ').trim() }; })()`, { timeout: 4000 });
    assert(there.hash === '#/demo/learn/m/2026-01-05.2' && there.sel === 'demo' && there.flash && /Back to Cell biology \(demo\)/.test(there.back), 'that topic, at the message, a way back: ' + JSON.stringify(there));
    await page.shot('cross-topic-opened-dark');
    await page.dark(false); await sleep(250); await page.shot('cross-topic-opened-light'); await page.dark(true);
    await page.click('.came-from .came-back', 1200);
    const back = await page.waitFor(`(() => { const m = document.querySelector('[id="m-${src}"]'); return m && document.querySelector('#topicSel').value === 'cells' && { hash: location.hash, bar: !!document.querySelector('.came-from') }; })()`, { timeout: 4000 });
    assert(back.hash === `#/cells/learn/m/${src}` && !back.bar, 'back at the message the link was in: ' + JSON.stringify(back));
    // the browser's Back does the same; a block link opens the other topic at its block
    await page.eval(`[...document.querySelectorAll('${sel} .ref-other')].forEach((b, i) => b.id = 'zz-x' + i)`);
    await page.click('#zz-x1', 1200);
    await page.waitFor(`document.querySelector('#topicSel').value === 'demo' && document.querySelector('[id="m-2026-01-05.2"] .block-flash')`, { timeout: 4000 });
    await page.eval('history.back()'); await sleep(1200);
    const b2 = await page.waitFor(`document.querySelector('#topicSel').value === 'cells' && { hash: location.hash, bar: !!document.querySelector('.came-from') }`, { timeout: 4000 });
    assert(b2.hash === `#/cells/learn/m/${src}` && !b2.bar, 'browser Back: ' + JSON.stringify(b2));
  });
  await test('search opens in the middle (#325): a term, a skill, a page, a map node, a message, by Enter and by click, the side panel as it was; Shift: beside; Back is at the same paragraph with the half-written answer, also when the address named a message', async () => {
    const clear = `for (const k of Object.keys(localStorage)) if (/^learn:draft/.test(k) && k.includes('demo')) localStorage.removeItem(k)`;
    const find = async (type, q, { shift = false, click = false } = {}) => {
      await page.eval(`document.querySelector('#searchBtn').click()`);
      await page.waitFor(`!!document.querySelector('.search-input')`, { timeout: 3000 });
      await page.eval(`(() => { const i = document.querySelector('.search-input'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input')); })()`);
      const n = await page.waitFor(`(() => { const i = [...document.querySelectorAll('.sr')].findIndex(r => r.dataset.type === '${type}'); return i >= 0 && { i, id: document.querySelectorAll('.sr')[i].dataset.id, href: document.querySelectorAll('.sr')[i].getAttribute('href') }; })()`, { timeout: 3000 });
      const hint = await page.eval(`document.querySelector('.search-hint').textContent`);
      assert(/Enter opens, Back returns \(Shift\+Enter: in the side panel\)/.test(hint), 'the hint: ' + hint);
      if (type === 'term' && !click && !shift) await page.shot('search-opens-in-the-middle');
      const go = click ? `document.querySelectorAll('.sr')[${n.i}].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: ${shift} }))`
        : `(() => { const i = document.querySelector('.search-input'), k = (key, o) => i.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...o })); for (let j = 0; j < ${n.i}; j++) k('ArrowDown'); k('Enter', { shiftKey: ${shift} }); })()`;
      await page.eval(go); await sleep(700);
      return n;
    };
    const dock = () => page.eval(`import('/js/app.js').then(m => JSON.stringify([m.app.dockStack, document.body.classList.contains('dock-open')]))`);
    // the entry at the top edge, and how far from it
    const at = () => page.eval(`(() => { const v = document.querySelector('#threadScroll').getBoundingClientRect().top, m = [...document.querySelectorAll('#thread > [id]')].find(n => n.getBoundingClientRect().bottom > v); return { id: m.id, off: Math.round(m.getBoundingClientRect().top - v) }; })()`);
    const same = (a, b) => a.id === b.id && Math.abs(a.off - b.off) <= 3;
    const back = async () => { await page.eval('history.back()'); await page.waitFor(`document.body.dataset.view === 'learn'`, { timeout: 3000 }); await sleep(600); };
    try {
      await page.nav(`${BASE}/#/demo/learn`, 1000);
      await page.eval(clear); await page.nav(`${BASE}/?again#/demo/learn`, 1000);
      await page.click('#answerBox'); await page.type('half an answer');
      // reading somewhere up in the conversation, not at the end
      await page.eval(`(() => { const s = document.querySelector('#threadScroll'); s.scrollTop = Math.round((s.scrollHeight - s.clientHeight) / 2) + 7; })()`); await sleep(500);
      const p0 = await at(), d0 = await dock();
      assert(await page.eval(`(() => { const s = document.querySelector('#threadScroll'); return s.scrollTop > 100 && s.scrollHeight - s.scrollTop - s.clientHeight > 200; })()`), 'the fixture conversation is long enough to be in the middle of it');
      const wants = { term: ['token', `!!document.querySelector('.view .sheet h2')`], skill: ['token', `!!document.querySelector('.view .sheet h2')`], page: ['', `!!document.querySelector('.page-md')`], node: ['token', `!!document.querySelector('.map-node.sel')`] };
      wants.page[0] = await page.eval(`import('/js/app.js').then(m => m.app.topic.pages.find(p => p.name !== 'index').title)`);
      for (const [type, [q, shown]] of Object.entries(wants)) for (const click of [false, true]) {
        const n = await find(type, q, { click });
        assert(await page.eval(`location.hash`) === n.href && await page.eval(shown), `a ${type} opens in the middle: ` + JSON.stringify([n, await page.eval('location.hash')]));
        // (the map shows the node's card beside it, as a click on a node does)
        if (type !== 'node') assert(await dock() === d0, `a ${type} leaves the side panel alone: ` + await dock());
        else assert(await page.eval(`(() => { const r = document.querySelector('.map-node.sel').getBoundingClientRect(), v = document.querySelector('.view-body').getBoundingClientRect(); return r.left >= v.left - 1 && r.right <= v.right + 1 && r.top >= v.top - 1 && r.bottom <= v.bottom + 1; })()`), 'the node is on the screen');
        await back();
        const p = await at();
        assert(same(p, p0) && await page.eval(`document.querySelector('#answerBox').value`) === 'half an answer', `Back from a ${type}: ` + JSON.stringify({ p0, p }));
      }
      // from another page: the wiki, to another of its pages
      const w = await find('term', 'token'); await find('skill', 'token');
      assert(/^#\/demo\/wiki\/skill\//.test(await page.eval('location.hash')), 'from the wiki, in the wiki');
      await page.eval('history.back()'); await sleep(500);
      assert(await page.eval('location.hash') === w.href, 'Back: the page before');
      await back(); assert(same(await at(), p0), 'and back in the lesson: ' + JSON.stringify([p0, await at()]));
      // a message: in the conversation; Back is where they were reading before it
      const m = await find('msg', 'Welcome');
      assert(await page.eval('location.hash') === `#/demo/learn/m/${m.id}`, 'a message in the conversation');
      await sleep(900); assert(!same(await at(), p0), 'the view went to it');
      await back(); await sleep(300);
      assert(await page.eval('location.hash') === '#/demo/learn' && same(await at(), p0), 'Back from the message: ' + JSON.stringify([p0, await at()]));
      // Forward to the message and Back again: the same place, not the message
      await page.eval('history.forward()'); await sleep(1200);
      assert(!same(await at(), p0), 'Forward: at the message');
      await back(); await sleep(300);
      assert(same(await at(), p0), 'Back a second time: ' + JSON.stringify([p0, await at()]));
      // the address still names a message picked earlier, and they have read on since: Back is where they read
      await find('msg', 'Welcome'); await sleep(900);
      await page.eval(`(() => { const s = document.querySelector('#threadScroll'); s.scrollTop = Math.round((s.scrollHeight - s.clientHeight) * 0.7); })()`); await sleep(1300);
      const p1 = await at();
      await find('term', 'token'); await back();
      assert(same(await at(), p1) && await page.eval(`document.querySelector('#answerBox').value`) === 'half an answer', 'Back to an address with a message: ' + JSON.stringify([p1, await at()]));
      // the map's node is on the screen also when its card's panel was closed and opens over the map's width
      await page.eval(`localStorage['learn:mapZoom'] = '1.6'; import('/js/panels.js').then(m => m.setDock(false))`); await sleep(200);
      for (const id of await page.eval(`import('/js/app.js').then(m => { const ns = m.app.topic.map.nodes; return [ns.reduce((a, b) => (b.col || 0) + (b.w || 1) > (a.col || 0) + (a.w || 1) ? b : a).id, ns.reduce((a, b) => (b.col || 0) < (a.col || 0) ? b : a).id, ns.reduce((a, b) => Math.abs((b.col || 0) - 3) < Math.abs((a.col || 0) - 3) ? b : a).id]; })`)) {
        await page.eval(`import('/js/panels.js').then(m => m.setDock(false)); import('/js/app.js').then(m => m.go('learn'))`); await sleep(500);
        await page.eval(`import('/js/app.js').then(m => m.go('map', '${id}'))`); await sleep(700);
        const m = await page.eval(`(() => { const r = document.querySelector('.map-node.sel').getBoundingClientRect(), v = document.querySelector('.view-body').getBoundingClientRect(); return { r: [r.left, r.right, r.top, r.bottom].map(Math.round), v: [v.left, v.right, v.top, v.bottom].map(Math.round), dock: document.body.classList.contains('dock-open') }; })()`);
        assert(m.dock && m.r[0] >= m.v[0] - 1 && m.r[1] <= m.v[1] + 1 && m.r[2] >= m.v[2] - 1 && m.r[3] <= m.v[3] + 1, `node ${id} behind the panel that opened: ` + JSON.stringify(m));
      }
      await page.eval(`localStorage.removeItem('learn:mapZoom'); import('/js/app.js').then(m => m.go('learn'))`); await sleep(600);
      // Shift: beside, the page stays
      const h0 = await page.eval('location.hash');
      for (const type of ['term', 'skill', 'node', 'msg']) {
        const n = await find(type, 'token', { shift: true, click: type === 'skill' });
        assert(await page.eval('location.hash') === h0 && (await dock()).includes(JSON.stringify({ type, id: n.id })), `Shift opens a ${type} beside: ` + await dock());
      }
    } finally { await page.eval(`${clear}; import('/js/app.js').then(m => { m.app.dockStack = []; })`).catch(() => {}); await page.nav(`${BASE}/#/demo/learn`, 600); }
  });
  await test('links are real links (#202): every link in a message, a wiki page and a card is an <a href> to the address that opens it; a fresh page on each address shows it; Ctrl and middle clicks open a new tab, a plain click does what it did', async () => {
    const pageFile = path.join(HOME, 'topics/demo/pages/zz-links.md');
    const fresh = async (href, ready, what) => { await page.nav('about:blank', 150); await page.nav(BASE + '/' + href, 900); return page.waitFor(ready, { timeout: 8000 }).catch(() => { throw new Error(`a fresh page on ${href}: ${what}`); }); };
    const newTabs = async before => (await page.tabs()).filter(t => !before.some(b => b.id === t.id));
    let opened = [];
    try {
      post('cells', 'A message of the cells course, for a link from another topic.');
      const C = lastTutor('cells').id;
      post('demo', ['Two rows:', '', '| part | n |', '|---|---|', '| x | 1 |', '| y | 2 |'].join('\n'));
      const A = lastTutor('demo').id;
      post('demo', ['Its own table:', '', '| k | v |', '|---|---|', '| p | 3 |', '',
        `Links: [the token](term:token), [the skill](skill:4.2), [the foundation](skill:linalg), [the page](wiki:page/residual-stream), [the map](map:tok),`,
        `[that message](msg:${A}), [its row](msg:${A}#table-row2), [the cells one](msg:cells/${C}), [my table](msg:#table). And the temperature, a glossary word.`].join('\n'));
      const B = lastTutor('demo').id, sel = `[id="m-${B}"] .msg-body`;
      fs.writeFileSync(pageFile, ['# Links page', '', '| p | q |', '|---|---|', '| one | 1 |', '| two | 2 |', '', 'See [the second row](msg:#table-row2).'].join('\n'));
      await page.nav('about:blank', 150); await page.nav(`${BASE}/#/demo/learn/m/${B}`, 1200);
      await page.waitFor(`document.querySelectorAll('${sel} .ref').length === 9 && document.querySelector('${sel} .term[data-term="temperature"]')`, { timeout: 5000 });
      const links = await page.eval(`[...document.querySelectorAll('${sel} .ref, ${sel} .term[data-term="temperature"]')].map((a, i) => (a.id = 'zz-l' + i, { tag: a.tagName, href: a.getAttribute('href'), drag: a.getAttribute('draggable'), tab: a.tabIndex }))`);
      const want = ['#/demo/wiki/term/token', '#/demo/wiki/skill/4.2', '#/demo/tree/linalg', '#/demo/wiki/page/residual-stream', '#/demo/map/tok',
        `#/demo/learn/m/${A}`, `#/demo/learn/m/${A}/table-row2`, `#/cells/learn/m/${C}`, '#', '#/demo/wiki/term/temperature'];
      assert(links.length === want.length && links.every((l, i) => l.tag === 'A' && l.drag === 'false' && l.href === want[i]), 'each link, its address: ' + JSON.stringify(links));
      assert(links.at(-1).tab === -1 && links[0].tab === 0, 'a glossary word stays out of the Tab order (a message has dozens), a link the tutor wrote is in it: ' + JSON.stringify(links));
      // msg:#table: its address is the message it stands in, given when the pointer comes to it
      await page.hover('#zz-l8', 400);
      assert(await page.eval(`document.querySelector('#zz-l8').getAttribute('href')`) === `#/demo/learn/m/${B}/table`, 'msg:#table: ' + await page.eval(`document.querySelector('#zz-l8').getAttribute('href')`));
      // a card's links are links too (a term's parts)
      await page.mouse('mouseMoved', 5, 5); await sleep(400);
      const bpe = await page.eval(`(() => { const t = [...document.querySelectorAll('.thread .term[data-term="BPE"]')].pop(); if (!t) return false; t.id = 'zz-bpe'; t.scrollIntoView({ block: 'center' }); return true; })()`);
      if (bpe) {
        await page.hover('#zz-bpe', 700);
        const parts = await page.waitFor(`(() => { const p = [...document.querySelectorAll('.hovercard .hc-parts .ref-term')]; return p.length && p.map(a => a.tagName + ' ' + a.getAttribute('href')); })()`, { timeout: 2500 });
        assert(parts.includes('A #/demo/wiki/term/token'), 'a card\'s links: ' + parts);
        await page.mouse('mouseMoved', 5, 5); await sleep(500);
      }
      // a plain click does what it did: the term's card in the side panel, the address unchanged
      const hash0 = await page.eval('location.hash');
      await page.eval(`document.querySelector('#zz-l9').scrollIntoView({ block: 'center' })`); await sleep(200);
      await page.click('#zz-l9', 600);
      const dockTerm = () => page.eval(`(document.querySelector('#dock .title-block h2')?.firstChild?.textContent || '') + ' ' + location.hash`);
      assert(await dockTerm() === 'temperature ' + hash0, 'a plain click on a glossary word: its card in the side panel, as before: ' + await dockTerm());
      await page.click('#zz-l0', 600);
      assert(await dockTerm() === 'token ' + hash0, 'a plain click on a term: link: ' + await dockTerm());
      // Ctrl+click and a middle click: a new tab on the address; nothing changes here
      let before = await page.tabs();
      const at = await page.center('#zz-l1');
      await page.mouse('mouseMoved', at[0], at[1]);
      await page.mouse('mousePressed', at[0], at[1], { clickCount: 1, modifiers: 2 }); await page.mouse('mouseReleased', at[0], at[1], { clickCount: 1, modifiers: 2 });
      await until(async () => (await newTabs(before)).length, 'a tab opened by Ctrl+click', 5000);
      opened.push(...await newTabs(before));
      assert(opened.length === 1 && opened[0].url.endsWith('#/demo/wiki/skill/4.2'), 'Ctrl+click: ' + JSON.stringify(opened));
      await page.front();
      assert(await dockTerm() === 'token ' + hash0, 'Ctrl+click leaves this tab as it was: ' + await dockTerm());
      before = await page.tabs();
      const at2 = await page.center('#zz-l9');
      await page.mouse('mouseMoved', at2[0], at2[1]);
      await page.mouse('mousePressed', at2[0], at2[1], { clickCount: 1, button: 'middle' }); await page.mouse('mouseReleased', at2[0], at2[1], { clickCount: 1, button: 'middle' });
      await until(async () => (await newTabs(before)).length, 'a tab opened by a middle click', 5000);
      const mid = await newTabs(before); opened.push(...mid);
      assert(mid.length === 1 && mid[0].url.endsWith('#/demo/wiki/term/temperature'), 'middle click: ' + JSON.stringify(mid));
      await page.front();
      assert(await dockTerm() === 'token ' + hash0, 'a middle click leaves this tab as it was: ' + await dockTerm());
      await page.closeTabs(opened.map(t => t.id)); opened = [];
      // each address, opened fresh (a new tab), shows what the link names
      await fresh(want[0], `document.body.dataset.view === 'wiki' && document.querySelector('#center .title-block h2')?.firstChild?.textContent === 'token'`, 'the term\'s page');
      await fresh(want[1], `document.body.dataset.view === 'wiki' && document.querySelector('#center .title-block h2 .sid')?.textContent === '4.2'`, 'the skill\'s page');
      await fresh(want[2], `document.body.dataset.view === 'tree' && /Linear algebra/.test(document.querySelector('.tree-pop .tree-pop-name')?.textContent || '')`, 'the foundation in the tree');
      await fresh(want[3], `document.body.dataset.view === 'wiki' && document.querySelector('#center .page-md .viz')`, 'the wiki page');
      await fresh(want[4], `document.body.dataset.view === 'map' && document.querySelector('#dock .crumb b')?.textContent === 'Concept map node'`, 'the map at its node');
      await fresh(want[5], `document.querySelector('[id="m-${A}"].flash')`, 'the conversation at the message');
      const row = await fresh(want[6], `document.querySelector('[id="m-${A}"] tr.block-flash')?.textContent`, 'the message at its table\'s row');
      assert(/y\s*2/.test(row), 'the row: ' + row);
      await fresh(want[7], `document.querySelector('#topicSel').value === 'cells' && document.querySelector('[id="m-${C}"].flash')`, 'the other topic at its message');
      await fresh(`#/demo/learn/m/${B}/table`, `document.querySelector('[id="m-${B}"] table.block-flash')`, 'msg:#table of a message');
      // msg:#table on a wiki page: the page at that table and row
      await fresh('#/demo/wiki/page/zz-links', `document.querySelector('#center .page-md a.ref-block')`, 'the page with a msg:#table');
      await page.eval(`document.querySelector('#center .page-md a.ref-block').id = 'zz-pb'`);
      await page.hover('#zz-pb', 400);
      assert(await page.eval(`document.querySelector('#zz-pb').getAttribute('href')`) === '#/demo/wiki/page/zz-links/table-row2', 'msg:#table on a page: ' + await page.eval(`document.querySelector('#zz-pb').getAttribute('href')`));
      await page.click('#zz-pb', 500);
      assert(await page.eval(`location.hash === '#/demo/wiki/page/zz-links' && !!document.querySelector('#center .page-md tr.block-flash')`), 'a plain click shows it in place, as before');
      const prow = await fresh('#/demo/wiki/page/zz-links/table-row2', `document.querySelector('#center .page-md tr.block-flash')?.textContent`, 'the page at its table\'s row');
      assert(/two/.test(prow), 'the page\'s row: ' + prow);
    } finally {
      if (opened.length) await page.closeTabs(opened.map(t => t.id));
      fs.rmSync(pageFile, { force: true });
      await page.front().catch(() => {});
    }
  });
  await test('what leads to a place in the wiki and the side panel is a real link too (#202): chips, rows, "Open its page", a message line carry its address; a plain click goes as before, Ctrl+click opens a new tab', async () => {
    let opened = [];
    try {
      await page.nav('about:blank', 150); await page.nav(`${BASE}/#/demo/wiki`, 1200);
      await page.waitFor(`document.querySelector('.mp-contents .mp-terms .chip')`, { timeout: 5000 });
      const home = await page.eval(`(() => { const a = e => e && e.tagName + ' ' + e.getAttribute('href'); return { chip: a([...document.querySelectorAll('.mp-terms .chip')].find(c => c.textContent === 'token')),
        ch: a(document.querySelector('.mp-ch[data-skill="1"] .mp-ch-h')), sk: a(document.querySelector('.mp-sk-h')), pages: a([...document.querySelectorAll('.mp-links .btn')].find(b => /^Pages/.test(b.textContent))) }; })()`);
      assert(home.chip === 'A #/demo/wiki/term/token' && home.ch === 'A #/demo/wiki/skill/1' && /^A #\/demo\/wiki\/skill\/1\.1$/.test(home.sk) && home.pages === 'A #/demo/wiki/pages', 'the main page: ' + JSON.stringify(home));
      // a plain click: the term's page, in this tab, as before
      await page.eval(`[...document.querySelectorAll('.mp-terms .chip')].find(c => c.textContent === 'token').id = 'zz-chip'`);
      await page.click('#zz-chip', 800);
      assert(await page.eval(`location.hash === '#/demo/wiki/term/token' && document.querySelector('#center .title-block h2')?.firstChild?.textContent === 'token'`), 'a plain click on a term chip opens its page here');
      // its page: the skill chip, the message lines
      const pg = await page.eval(`(() => { const a = e => e && e.tagName + ' ' + e.getAttribute('href'); return { skill: a(document.querySelector('#center .title-meta .chip-btn')), msg: a(document.querySelector('#center .msgline')), id: document.querySelector('#center .msgline')?.querySelector('.msgline-id') && document.querySelector('#center .msgline').getAttribute('href').split('/').pop() }; })()`);
      assert(pg.skill === 'A #/demo/wiki/skill/1.1' && /^A #\/demo\/learn\/m\/2026-/.test(pg.msg), 'the term page: ' + JSON.stringify(pg));
      // the glossary: a name, and Enter in its filter still opens the first
      await page.eval(`location.hash = '#/demo/wiki/glossary'`); await sleep(700);
      assert(await page.eval(`document.querySelector('.sheet .gl-name').tagName === 'A' && /^#\\/demo\\/wiki\\/term\\//.test(document.querySelector('.sheet .gl-name').getAttribute('href'))`), 'a glossary name is a link');
      await page.eval(`(() => { const q = document.querySelector('.sheet input[type=search]'); q.value = 'tokenizer'; q.dispatchEvent(new Event('input')); q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`); await sleep(700);
      assert(await page.eval(`location.hash === '#/demo/wiki/term/tokenizer'`), 'Enter in the filter: ' + await page.eval('location.hash'));
      // a skill chip inside a page row (the row a link, the chip a button in it): the skill's page, not the row's
      await page.eval(`location.hash = '#/demo/wiki/pages'`); await sleep(700);
      const psk = await page.eval(`(() => { const c = document.querySelector('.page-list:not(.term-pages) .page-row .chip-skill'); if (!c) return null; c.id = 'zz-psk'; c.scrollIntoView({ block: 'center' }); return c.textContent; })()`);
      assert(psk, 'a skill chip in a page row');
      await page.click('#zz-psk', 800);
      assert(await page.eval(`location.hash`) === `#/demo/wiki/skill/${psk}`, 'a skill chip in a page row opens the skill: ' + await page.eval('location.hash'));
      // the side panel: "Open its page", a message line, the glossary's rows; a plain click stays in the panel
      await page.eval('location.hash = "#/demo/learn"'); await sleep(900);
      await page.eval(`(() => { document.querySelector('.dock-head .seg button').click(); })()`); await sleep(300);
      const gl = await page.eval(`(() => { const i = [...document.querySelectorAll('#dock .gl-item')].find(x => /^temperature/.test(x.querySelector('.gl-term')?.textContent || '')); i.id = 'zz-gli'; return i.tagName + ' ' + i.getAttribute('href'); })()`);
      assert(gl === 'A #/demo/wiki/term/temperature', 'a row of the side panel\'s glossary: ' + gl);
      await page.click('#zz-gli', 600);
      const dock = await page.eval(`(() => { const a = [...document.querySelectorAll('#dock .actions .btn')].find(b => /Open its page|Open in wiki/.test(b.textContent)), m = document.querySelector('#dock .msgline'); if (m) m.id = 'zz-ml';
        return { title: document.querySelector('#dock .title-block h2')?.firstChild?.textContent, open: a && a.tagName + ' ' + a.getAttribute('href'), msg: m && m.tagName + ' ' + m.getAttribute('href'), hash: location.hash }; })()`);
      assert(dock.title === 'temperature' && dock.open === 'A #/demo/wiki/term/temperature' && /^A #\/demo\/learn\/m\/2026-/.test(dock.msg) && dock.hash === '#/demo/learn', 'the term in the side panel: ' + JSON.stringify(dock));
      await page.click('#zz-ml', 600);
      assert(await page.eval(`document.querySelector('#dock .crumb b')?.textContent === 'Message' && location.hash === '#/demo/learn'`), 'a plain click on a message line: the message in the side panel, as before');
      // Ctrl+click on "Show in conversation": a new tab at the message; this one as it was
      const show = await page.eval(`(() => { const b = [...document.querySelectorAll('#dock .actions .btn')].find(b => /Show in conversation/.test(b.textContent)); b.id = 'zz-show'; return b.tagName + ' ' + b.getAttribute('href'); })()`);
      assert(/^A #\/demo\/learn\/m\/2026-/.test(show), '"Show in conversation": ' + show);
      const before = await page.tabs(), at = await page.center('#zz-show');
      await page.mouse('mouseMoved', at[0], at[1]);
      await page.mouse('mousePressed', at[0], at[1], { clickCount: 1, modifiers: 2 }); await page.mouse('mouseReleased', at[0], at[1], { clickCount: 1, modifiers: 2 });
      await until(async () => (await page.tabs()).length > before.length, 'a tab opened by Ctrl+click', 5000);
      opened = (await page.tabs()).filter(t => !before.some(b => b.id === t.id));
      await page.front();
      assert(opened.length === 1 && opened[0].url.endsWith(show.slice(2)) && await page.eval(`document.querySelector('#dock .crumb b')?.textContent === 'Message' && location.hash === '#/demo/learn'`), 'Ctrl+click: ' + JSON.stringify(opened));
      // a fresh page on a message line's address: the conversation at it
      const id = show.split('/').pop();
      await page.nav('about:blank', 150); await page.nav(`${BASE}/#/demo/learn/m/${id}`, 900);
      await page.waitFor(`document.querySelector('[id="m-${id}"].flash')`, { timeout: 6000 });
    } finally {
      if (opened.length) await page.closeTabs(opened.map(t => t.id));
      await page.front().catch(() => {});
    }
  });
  // The sidebar's reviews stopped at eight, and the count with them: with months of a topic, what
  // was due past the eighth was nowhere (docs/design.md, "No list is cut without saying so")
  await test('Due for review: past eight, the count is all of them and a last row shows the rest', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 900);
    const r = await page.eval(`(async () => { const m = await import('/js/app.js'), notes = m.app.topic.notes, was = notes?.items;
      const items = Array.from({ length: 12 }, (_, i) => ({ id: 'zz' + i, kind: 'review', status: 'open', skill: '1.1', text: 'Re-test ' + i }));
      m.app.topic.notes = { ...(notes || {}), items: [...(was || []), ...items] }; m.renderLeft();
      const look = () => ({ count: document.querySelector('#left .group:has(.review-list) .count')?.textContent, rows: document.querySelectorAll('#left .review-list .rv').length, more: document.querySelector('#dueMore')?.textContent || '' });
      const before = look(); document.querySelector('#dueMore').click(); const all = look();
      document.querySelector('#dueMore').click(); const back = look();
      m.app.topic.notes = notes; m.renderLeft(); return { before, all, back }; })()`);
    const n = Number(r.before.count);
    assert(n > 12 && r.before.rows === 8 && r.before.more === `Show all ${n}`, 'eight shown, all counted: ' + JSON.stringify(r));
    assert(r.all.rows === n && r.all.more === 'Show fewer' && r.back.rows === 8, 'the row shows them all, and folds back: ' + JSON.stringify(r));
  });
  await test('the rest of what leads to a place is a link too (#206, #212): the top bar\'s views, the wiki\'s and the notebook\'s tabs, the sidebar\'s skills and reviews, search results, a message\'s skill chips and number, the Questions page\'s message links, the tree\'s and the map\'s nodes; Ctrl or ⌘ (a Mac) with a click is the browser\'s (a new tab), a plain click does what it did, and each looks as it did', async () => {
    let opened = [];
    const newTabs = async before => (await page.tabs()).filter(t => !before.some(b => b.id === t.id));
    // a real Ctrl+click (CDP modifiers: 2) on it: the addresses of the tabs it opened
    const ctrlClick = async sel => {
      const before = await page.tabs(), at = await page.center(sel);
      if (!at) throw new Error('nothing to click: ' + sel);
      await page.mouse('mouseMoved', at[0], at[1]);
      await page.mouse('mousePressed', at[0], at[1], { clickCount: 1, modifiers: 2 }); await page.mouse('mouseReleased', at[0], at[1], { clickCount: 1, modifiers: 2 });
      await until(async () => (await newTabs(before)).length, 'a tab opened by Ctrl+click on ' + sel, 5000);
      const n = await newTabs(before); opened.push(...n); await page.front();
      return n.map(t => t.url.replace(/^[^#]*/, '')).join(' ');
    };
    // ⌘+click (a Mac; Chrome on Linux has no new tab for it): the app leaves it to the browser,
    // nothing of its own (the default not prevented, the address and the side panel as they were)
    const metaLeft = sel => page.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}), h0 = location.hash, d0 = document.querySelector('#dock .crumb')?.textContent;
      let seen = null; const spy = ev => { seen = ev.defaultPrevented; ev.preventDefault(); }; window.addEventListener('click', spy);
      e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true })); window.removeEventListener('click', spy);
      return seen === false && location.hash === h0 && document.querySelector('#dock .crumb')?.textContent === d0; })()`);
    // a link, with its address, that looks as the button it was: no underline, not the browser's link blue
    const link = sel => page.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return 'none'; const c = getComputedStyle(e);
      return e.tagName.toUpperCase() + ' ' + e.getAttribute('href') + (c.textDecorationLine !== 'none' ? ' UNDERLINED' : '') + (c.color === 'rgb(0, 0, 238)' ? ' BLUE' : ''); })()`);
    const crumb = () => page.eval(`(document.querySelector('#dock .crumb b')?.textContent || '') + ' | ' + (document.querySelector('#dock .title-block h2')?.textContent || '') + ' | ' + location.hash`);
    try {
      // the top bar: each view a link to this topic's; a plain click goes there; Ctrl and ⌘ are the browser's (#212: "click on wiki with cmd")
      await page.nav('about:blank', 150); await page.nav(`${BASE}/#/demo/learn`, 1200);
      await page.waitFor(`document.querySelector('.views a.on')?.dataset.view === 'learn'`, { timeout: 5000 });
      for (const v of ['learn', 'map', 'tree', 'wiki', 'notebook', 'questions']) assert(await link(`.views a[data-view="${v}"]`) === `A #/demo/${v}`, `the top bar's ${v}: ` + await link(`.views a[data-view="${v}"]`));
      const bar = await page.eval(`(() => { const r = e => e.getBoundingClientRect(), a = document.querySelector('.views a[data-view="wiki"]'), on = document.querySelector('.views a.on'), c = getComputedStyle(a);
        return { h: r(a).height, inRow: Math.abs(r(a).top - r(on).top) < 1, weight: getComputedStyle(on).fontWeight, ico: !!a.querySelector('.ico') }; })()`);
      assert(bar.h === 24 && bar.inRow && +bar.weight >= 600 && bar.ico, 'the top bar looks as it did: ' + JSON.stringify(bar));
      assert(await ctrlClick('.views a[data-view="wiki"]') === '#/demo/wiki', 'Ctrl+click on Wiki: a new tab on the wiki');
      assert(await page.eval(`location.hash === '#/demo/learn' && document.querySelector('.views a.on').dataset.view === 'learn'`), 'Ctrl+click leaves this tab where it was');
      assert(await metaLeft('.views a[data-view="wiki"]'), '⌘+click on Wiki is the browser\'s');
      await page.click('.views a[data-view="wiki"]', 700);
      assert(await page.eval(`location.hash === '#/demo/wiki' && document.querySelector('.views a.on').dataset.view === 'wiki' && document.body.dataset.view === 'wiki'`), 'a plain click on Wiki opens it here');
      // the wiki's tabs, and a skill chip in a page row (a link inside the row's link: Ctrl+click opens the chip's)
      for (const [i, tab] of ['home', 'pages', 'glossary'].entries()) assert(await link(`.view .tabs a.tab:nth-child(${i + 1})`) === `A #/demo/wiki/${tab}`, 'a wiki tab: ' + await link(`.view .tabs a.tab:nth-child(${i + 1})`));
      assert(await ctrlClick('.view .tabs a.tab:nth-child(3)') === '#/demo/wiki/glossary', 'Ctrl+click on the Glossary tab');
      await page.click('.view .tabs a.tab:nth-child(2)', 700);
      assert(await page.eval(`location.hash === '#/demo/wiki/pages' && document.querySelector('.view .tabs a.tab.on')?.textContent === 'Pages'`), 'a plain click on a wiki tab');
      const psk = await page.eval(`(() => { const c = document.querySelector('.page-list:not(.term-pages) .page-row .chip-skill'); c.id = 'zz-psk'; c.scrollIntoView({ block: 'center' }); return c.textContent; })()`);
      assert(await link('#zz-psk') === `A #/demo/wiki/skill/${psk}`, 'a skill chip in a page row: ' + await link('#zz-psk'));
      assert(await ctrlClick('#zz-psk') === `#/demo/wiki/skill/${psk}` && await page.eval(`location.hash === '#/demo/wiki/pages'`), 'Ctrl+click on a skill chip in a page row: the chip\'s address, not the row\'s');
      await page.click('#zz-psk', 700);
      assert(await page.eval(`location.hash`) === `#/demo/wiki/skill/${psk}`, 'a plain click on that chip: the skill\'s page');
      // the notebook's tabs
      await page.eval(`location.hash = '#/demo/notebook/cheatsheet'`); await sleep(700);
      assert(await link('.view .tabs a.tab.on') === 'A #/demo/notebook/cheatsheet', 'a notebook tab: ' + await link('.view .tabs a.tab.on'));
      // the left sidebar: a skill row leads to its wiki page (a plain click: the side panel, as before); its fold button only folds
      await page.eval(`location.hash = '#/demo/learn'`); await sleep(900);
      // (the sidebar is drawn again on a click: the row found by its skill)
      const rowId = await page.eval(`document.querySelector('#left .trow.child .sid').textContent`), row = `#left .trow[href="#/demo/wiki/skill/${rowId}"]`;
      assert(await link(row) === `A #/demo/wiki/skill/${rowId}`, 'a sidebar row: ' + await link(row));
      assert(await page.eval(`(() => { const r = document.querySelector(${JSON.stringify(row)}), n = r.querySelector('.name'); return getComputedStyle(r).textAlign === 'left' && n.getBoundingClientRect().left - r.querySelector('.sid').getBoundingClientRect().right < 12; })()`), 'a sidebar row\'s name is where it was, next to its number');
      await page.click(row, 600);
      assert((await crumb()).endsWith(`| #/demo/learn`) && (await crumb()).includes(rowId), 'a plain click on a sidebar row: the skill in the side panel, the address unchanged: ' + await crumb());
      assert(await ctrlClick(row) === `#/demo/wiki/skill/${rowId}`, 'Ctrl+click on a sidebar row');
      const rows0 = await page.eval(`document.querySelectorAll('#left .trow').length`);
      await page.click('#left .trow.parent .tw', 500);
      assert(await page.eval(`document.querySelectorAll('#left .trow').length`) < rows0 && await page.eval(`location.hash`) === '#/demo/learn', 'the fold button in a row folds it and goes nowhere');
      await page.click('#left .trow.parent .tw', 500);
      const rv = await page.eval(`(() => { const r = document.querySelector('#left .rv-name'); return r && r.tagName === 'A' ? r.getAttribute('href') : r && r.tagName; })()`);
      assert(/^#\/demo\/wiki\/skill\/\d/.test(rv), 'a "Due for review" entry: ' + rv);
      // a message's head: its skill chip and its number (a fixture message tagged 1.1)
      await page.eval(`location.hash = '#/demo/learn/m/2026-01-05.3'`);
      await page.waitFor(`document.querySelector('[id="m-2026-01-05.3"] .msg-head .chip-skill')`, { timeout: 5000 });
      const hc = await link('[id="m-2026-01-05.3"] .msg-head .chip-skill'), mid = await link('[id="m-2026-01-05.3"] .msg-head .msg-id');
      assert(hc === 'A #/demo/wiki/skill/1.1' && mid === 'A #/demo/learn/m/2026-01-05.3', 'a message\'s head: ' + JSON.stringify({ hc, mid }));
      await page.eval(`document.querySelector('[id="m-2026-01-05.3"] .msg-head .chip-skill').id = 'zz-hc'`);
      assert(await metaLeft('#zz-hc'), '⌘+click on a skill chip is the browser\'s');
      // search: each result a link to where it leads; a plain click as before; Shift stays the app's (the side panel)
      await page.eval(`document.querySelector('#searchBtn').click()`);
      await page.waitFor(`!!document.querySelector('.search-input')`, { timeout: 3000 });
      await page.eval(`(() => { const i = document.querySelector('.search-input'); i.value = 'token'; i.dispatchEvent(new Event('input')); })()`);
      await page.waitFor(`document.querySelectorAll('.sr').length > 2`, { timeout: 3000 });
      const srs = await page.eval(`[...document.querySelectorAll('.sr')].map(r => r.dataset.type + ' ' + r.tagName + ' ' + r.getAttribute('href'))`);
      const want = { term: /^#\/demo\/wiki\/term\//, skill: /^#\/demo\/wiki\/skill\//, page: /^#\/demo\/wiki\/page\//, node: /^#\/demo\/map\//, msg: /^#\/demo\/learn\/m\// };
      assert(srs.every(s => { const [type, tag, href] = s.split(' '); return tag === 'A' && want[type].test(href); }), 'search results: ' + srs.join(', '));
      await page.eval(`document.querySelector('.sr[data-type="term"]').id = 'zz-sr'`);
      const sr = await page.eval(`document.querySelector('#zz-sr').dataset.id`);
      assert(await ctrlClick('#zz-sr') === `#/demo/wiki/term/${encodeURIComponent(sr)}` && await page.eval(`!!document.querySelector('.search-input')`), 'Ctrl+click on a result: a new tab, the search left open');
      await page.eval(`document.querySelector('.sr[data-type="msg"]').id = 'zz-srm'`);
      const srm = await page.eval(`document.querySelector('#zz-srm').dataset.id`);
      const hs = await page.eval('location.hash');
      await page.eval(`document.querySelector('#zz-srm').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))`); await sleep(500);
      assert(await page.eval(`!document.querySelector('.search-input') && document.querySelector('#dock .crumb b')?.textContent === 'Message' && location.hash === '${hs}'`), 'Shift+click on a message result: the side panel, as before: ' + await crumb() + ' ' + srm);
      // the Questions page: a reply's link
      await page.eval(`location.hash = '#/demo/questions'`); await sleep(900);
      const aq = await link('.aq-reply');
      assert(/^A #\/demo\/learn\/m\/2026-/.test(aq), 'a reply on the Questions page: ' + aq);
      await page.click('.aq-reply', 600);
      assert(await page.eval(`document.querySelector('#dock .crumb b')?.textContent === 'Message' && location.hash === '#/demo/questions'`), 'a plain click on it: the message in the side panel');
      // the tree: a node leads to the tree at it (a foundation too)
      await page.eval(`location.hash = '#/demo/tree'`); await sleep(1000);
      await page.waitFor(`document.querySelector('.tree-node[data-id="1.1"]')`, { timeout: 4000 });
      const tn = await link('.tree-node[data-id="1.1"]'), tf = await link('.tree-node[data-id="linalg"]');
      assert(tn === 'A #/demo/tree/1.1' && tf === 'A #/demo/tree/linalg', 'tree nodes: ' + JSON.stringify({ tn, tf }));
      assert(await page.eval(`getComputedStyle(document.querySelector('.tree-node[data-id="1.1"]')).display === 'flex'`), 'a tree node is laid out as it was');
      assert(await ctrlClick('.tree-node[data-id="1.1"]') === '#/demo/tree/1.1', 'Ctrl+click on a tree node');
      await page.click('.tree-node[data-id="1.1"]', 600);
      assert(await page.eval(`document.querySelector('.tree-node.sel')?.dataset.id === '1.1' && location.hash === '#/demo/tree/1.1'`) && (await crumb()).includes('1.1'), 'a plain click on a tree node selects it: ' + await crumb());
      // the map: a node is an SVG link to the map at it; a plain click and Enter select it here
      await page.eval(`location.hash = '#/demo/map'`); await sleep(1000);
      await page.waitFor(`document.querySelector('.map-node[data-node="tok"]')`, { timeout: 4000 });
      assert(await link('.map-node[data-node="tok"]') === 'A #/demo/map/tok', 'a map node: ' + await link('.map-node[data-node="tok"]'));
      assert(await ctrlClick('.map-node[data-node="tok"] .map-box') === '#/demo/map/tok' && await page.eval(`location.hash === '#/demo/map'`), 'Ctrl+click on a map node: a new tab, this one as it was');
      await page.click('.map-node[data-node="tok"] .map-box', 600);
      assert(await page.eval(`location.hash === '#/demo/map/tok' && document.querySelector('.map-node.sel')?.dataset.node === 'tok' && document.querySelector('#dock .crumb b')?.textContent === 'Concept map node'`), 'a plain click on a map node selects it: ' + await crumb());
      await page.eval(`document.querySelector('.map-node[data-node="special"]').focus()`);
      await page.key('Enter'); await sleep(500);
      assert(await page.eval(`location.hash === '#/demo/map/special' && document.querySelector('.map-node.sel')?.dataset.node === 'special'`), 'Enter on a focused map node selects it: ' + await crumb());
      // another topic: the top bar's links follow it
      await page.eval(`location.hash = '#/cells/learn'`); await sleep(1000);
      assert(await link('.views a[data-view="wiki"]') === 'A #/cells/wiki', 'the top bar in another topic: ' + await link('.views a[data-view="wiki"]'));
      await page.shot('links-206');
    } finally {
      if (opened.length) await page.closeTabs(opened.map(t => t.id));
      await page.front().catch(() => {});
    }
  });

  await test('the Notebook leads somewhere by real links too (#231): its tabs, Progress\'s rows and buttons, the sessions and their Earlier/Later, a skill\'s name; a plain click goes as before, Ctrl+click opens a new tab', async () => {
    let opened = [];
    try {
      await page.nav('about:blank', 150); await page.nav(`${BASE}/#/demo/notebook/progress`, 1200);
      await page.waitFor(`document.querySelector('.notebook .ov-grid .ov-row')`, { timeout: 5000 });
      const a = `const a = e => e ? e.tagName + ' ' + e.getAttribute('href') : null;`;
      const pr = await page.eval(`(() => { ${a} const btn = re => a([...document.querySelectorAll('.notebook .ov-grid .btn')].find(b => re.test(b.textContent)));
        return { tab: a(document.querySelector('.notebook .tabs [data-tab="sessions"]')), skill: a(document.querySelector('.notebook .ov-grid .ov-row:has(.sid)')),
          tree: btn(/Skill tree/), you: btn(/Open .You/), day: a([...document.querySelectorAll('.notebook .ov-grid .ov-row')].find(r => r.querySelector('.ov-date'))),
          found: [...document.querySelectorAll('.notebook .ov-grid .ov-row')].map(a).find(x => /\\/tree\\//.test(x || '')), buttons: document.querySelectorAll('.notebook .ov-grid button.ov-row').length }; })()`);
      assert(pr.tab === 'A #/demo/notebook/sessions' && /^A #\/demo\/wiki\/skill\/[\d.]+$/.test(pr.skill) && pr.tree === 'A #/demo/tree' && pr.you === 'A #/demo/notebook/you'
        && /^A #\/demo\/notebook\/session\/\d{4}-\d\d-\d\d$/.test(pr.day) && /^A #\/demo\/tree\/./.test(pr.found) && pr.buttons === 0, 'Progress: ' + JSON.stringify(pr));
      // a plain click on a skill row: the skill in the side panel, the address unchanged (as before)
      await page.eval(`document.querySelector('.notebook .ov-grid .ov-row:has(.sid)').id = 'zz-nbsk'`);
      await page.click('#zz-nbsk', 600);
      assert(await page.eval(`location.hash === '#/demo/notebook/progress' && document.querySelector('#dock .crumb b')?.textContent === 'Skill'`), 'a plain click on a skill row: ' + await page.eval(`location.hash + ' ' + document.querySelector('#dock .crumb b')?.textContent`));
      // Ctrl+click on a recent day: a new tab at that day, this one where it was
      await page.eval(`[...document.querySelectorAll('.notebook .ov-grid .ov-row')].find(r => r.querySelector('.ov-date')).id = 'zz-nbday'`);
      const before = await page.tabs(), at = await page.center('#zz-nbday');
      await page.mouse('mouseMoved', at[0], at[1]);
      await page.mouse('mousePressed', at[0], at[1], { clickCount: 1, modifiers: 2 }); await page.mouse('mouseReleased', at[0], at[1], { clickCount: 1, modifiers: 2 });
      await until(async () => (await page.tabs()).length > before.length, 'a tab opened by Ctrl+click', 5000);
      opened = (await page.tabs()).filter(t => !before.some(b => b.id === t.id));
      await page.front();
      assert(opened.length === 1 && opened[0].url.endsWith(pr.day.slice(2)) && await page.eval(`location.hash === '#/demo/notebook/progress'`), 'Ctrl+click on a day: ' + JSON.stringify(opened));
      // the sessions: each a link to its day; a plain click opens it here; All sessions and the day's neighbours are links
      await page.click('.notebook .tabs [data-tab="sessions"]', 700);
      const ss = await page.eval(`(() => { ${a} const s = [...document.querySelectorAll('.sess')]; return { n: s.length, all: s.every(x => x.tagName === 'A' && /^#\\/demo\\/notebook\\/session\\//.test(x.getAttribute('href'))) }; })()`);
      assert(ss.n >= 2 && ss.all && await page.eval(`location.hash === '#/demo/notebook/sessions'`), 'sessions: ' + JSON.stringify(ss));
      await page.eval(`document.querySelectorAll('.sess')[1].id = 'zz-sess'`);
      const target = await page.eval(`document.getElementById('zz-sess').getAttribute('href')`);
      await page.click('#zz-sess', 700);
      assert(await page.eval(`location.hash`) === target, 'a plain click on a session opens it: ' + await page.eval('location.hash'));
      const sd = await page.eval(`(() => { ${a} const b = re => a([...document.querySelectorAll('.notebook .actions .btn')].find(x => re.test(x.textContent))); return { all: b(/All sessions/), earlier: b(/Earlier day/), later: b(/Later day/) }; })()`);
      assert(sd.all === 'A #/demo/notebook/sessions' && /^A #\/demo\/notebook\/session\/\d{4}-/.test(sd.earlier || sd.later), 'a session\'s buttons: ' + JSON.stringify(sd));
      // the skills: a skill's name leads to its wiki page
      await page.click('.notebook .tabs [data-tab="skills"]', 700);
      assert(await page.eval(`(() => { const n = document.querySelector('.sheet .wsk .gl-name'); return n.tagName === 'A' && /^#\\/demo\\/wiki\\/skill\\//.test(n.getAttribute('href')); })()`), 'a skill\'s name is a link');
    } finally {
      if (opened.length) await page.closeTabs(opened.map(t => t.id));
      await page.front().catch(() => {});
    }
  });
  await test('a short form of a term linked in a question is listed by post unless the message names the term in full; an alias that begins with an article is refused and check warns about one; post --skill takes a foundation', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-alias-'));
    fs.cpSync(path.join(HOME, 'topics'), path.join(copy, 'topics'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[337] };
    delete cenv.LEARN_SESSION;
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8' });
    const q = body => `Some text.\n\n:::question\n${body}\n:::`;
    try {
      const tr = run(['post', '--topic', 'cells', '--expect', 'x'], q('probe?'));
      const flags = /--track a or --track b/.test(tr.stderr) ? ['--track', 'a'] : [];
      const postQ = text => { const r = run(['post', '--topic', 'cells', '--expect', 'x', ...flags], text); assert(r.status === 0, r.stderr); return r.stdout; };
      let out = postQ(q('What is the membrane itself made of, in a soap bubble?'));
      assert(/auto-links: "membrane" → cell membrane: in the question, short for the term's name.*post --corrects \d{4}-\d\d-\d\d\.\d+ /.test(out), out);
      out = postQ('The cell membrane again.\n\n' + q('What is the membrane made of?'));
      assert(!/auto-links:/.test(out), 'full name in the message, still listed: ' + out);
      out = postQ('Outside the question the membrane is not listed.\n\n' + q('Nor in code: `membrane`, is it?'));
      assert(!/auto-links:/.test(out), out);
      // post --skill takes a foundation as note --skill does; an unknown one says "not posted"
      const dflags = /--track a or --track b/.test(run(['post', '--topic', 'demo'], 'probe').stderr) ? ['--track', 'a'] : [];
      let fp = run(['post', '--topic', 'demo', '--skill', '@linalg', ...dflags], 'About vectors, a foundation.');
      const fid = (fp.stdout.match(/posted message (\S+)/) || [])[1];
      assert(fp.status === 0 && fid, 'post --skill @foundation: ' + fp.stdout + fp.stderr);
      assert(new RegExp('^' + fid.replace('.', '\\.') + ' \\[linalg\\]', 'm').test(run(['msgs', 'demo', '--skill', '@linalg']).stdout), 'msgs --skill @foundation');
      fp = run(['post', '--topic', 'demo', '--skill', '@nope', ...dflags], 'x');
      assert(fp.status === 1 && /not posted: no skill or foundation @nope in demo \(foundations: @linalg/.test(fp.stderr), fp.stderr);
      let r = run(['term', 'add', 'cells', 'electron transport chain', '--short', 'x', '--aliases', 'respiratory chain, the chain']);
      assert(r.status === 1 && /begins with an article/.test(r.stderr) && !/electron transport chain/.test(fs.readFileSync(path.join(copy, 'topics/cells/glossary.md'), 'utf8')), r.stdout + r.stderr);
      r = run(['term', 'add', 'cells', 'antenna complex', '--short', 'x', '--aliases', 'antenna, theory of light, A site, The Golgi']);
      assert(r.status === 0, 'an alias that only starts like an article was refused: ' + r.stderr);
      fs.appendFileSync(path.join(copy, 'topics/cells/glossary.md'), '\n## electron transport chain\naliases: the chain\nMoves electrons.\n');
      r = run(['check', 'cells']);
      assert(/alias "the chain" begins with an article/.test(r.stdout + r.stderr), r.stdout + r.stderr);
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
  await test('term pages during the lesson: post names the terms a message taught and their page file; resume lists focus terms without one', async () => {
    const out = post('cells', 'The **nucleus** holds the DNA; **DNA polymerase** copies it. **Ribosomes** come later.');
    assert(/^term pages \(after re-arming wait;.*"nucleus" \(new: \S*topics\/cells\/terms\/nucleus\.md\), "DNA polymerase" \(new: \S*dna-polymerase\.md\), and of the new terms above\./m.test(out), out);
    fs.mkdirSync(path.join(HOME, 'topics/cells/terms'), { recursive: true });
    fs.writeFileSync(path.join(HOME, 'topics/cells/terms/nucleus.md'), 'The nucleus is where the DNA is kept.');
    assert(/"nucleus" \(extend \S*nucleus\.md\)/.test(post('cells', 'Inside the **nucleus**.')), 'existing page');
    assert(!/term pages/.test(post('cells', 'No bold terms here.')), 'reminder without bold terms');
    const r = learn('resume', 'cells');
    assert(/## Term pages \(1 of \d+ terms have one/.test(r), r.slice(r.indexOf('## Term pages'), r.indexOf('## Term pages') + 300));
    fs.rmSync(path.join(HOME, 'topics/cells/terms/nucleus.md'));
  });
  await test('term status is not read again from every lesson at each new entry: a message read once is kept, a corrected one is read again (terms.js termStatus)', async () => {
    const code = "const T = require('./web/js/terms.js'); const G = [];"
      + " for (let i = 0; i < 150; i++) G.push({ term: 'zork' + i + ' body', aliases: ['zb' + i], short: 'made up' });"
      + " const L = []; for (let i = 0; i < 1500; i++) L.push({ id: 'l' + i, text: 'The zork' + (i % 150) + ' body meets the zork' + ((i * 7) % 150) + ' body. '.repeat(3) + 'More words here about nothing in particular. '.repeat(10) });"
      + " let t = performance.now(); const a = T.termStatus(G, L); const first = performance.now() - t;"
      + " t = performance.now(); T.termStatus(G, [...L, { id: 'new', text: 'and the zork1 body' }]); const again = performance.now() - t;"
      + " const before = a.get('zork3 body').status; L[3] = { ...L[3], text: 'The **zork3 body** is explained here.' }; const b = T.termStatus(G, L);"
      + " process.stdout.write(JSON.stringify({ fast: again < first / 3, first: Math.round(first), again: Math.round(again), before, after: b.get('zork3 body').status }));";
    const r = JSON.parse(execFileSync(process.execPath, ['-e', code], { env: ENV, cwd: CODE, encoding: 'utf8' }));
    assert(r.fast, 'the second call read every lesson again: ' + JSON.stringify(r));
    assert(r.before === 'mentioned' && r.after === 'explained', 'a corrected message is read again: ' + JSON.stringify(r));
  });
  await test('a short form linked to a term of another chapter (#278): post says so the first time from a chapter, every time when it is short for a term of that chapter too; check warns about an alias short for two terms', async () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-chapter-'));
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'topics'), path.join(copy, 'topics'), { recursive: true });
    fs.cpSync(path.join(CODE, 'test', 'fixture', 'learner'), path.join(copy, 'learner'), { recursive: true });
    const cenv = { ...ENV, LEARN_HOME: copy, LEARN_PORT: SPARE[346], LEARN_SESSION: '' };
    const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env: cenv, input, encoding: 'utf8', timeout: 30000 });
    try {
      const tr = /--track a or --track b/.test(run(['post', '--topic', 'cells'], 'probe').stderr) ? ['--track', 'a'] : [];
      const post = (text, skill) => { const r = run(['post', '--topic', 'cells', ...tr, '--skill', skill], text); assert(r.status === 0, r.stderr); return r.stdout; };
      assert(run(['term', 'add', 'cells', 'type 4 pump', '--short', 'A made-up pump of chapter 1.', '--skill', '1.1', '--aliases', 'type 4']).status === 0);
      // in its own chapter: nothing to say
      let out = post('The type 4 is busy at rest.', '1.1');
      assert(!/another chapter/.test(out), 'its own chapter: ' + out);
      // from another chapter, the first time: said, with what to do
      out = post('In division the type-4 kind of signal starts it.', '3.1');
      assert(/auto-links from another chapter: "type-4" → type 4 pump \(1\.1\): .*--skill 3\.1.*first time.*post --corrects \d{4}-\d\d-\d\d\.\d+ .*aliases-in: <chapter>: <form>/.test(out), out);
      // kept: not again from that chapter; the full name in the message: not at all
      out = post('Again the type 4 kind.', '3.2');
      assert(!/another chapter/.test(out), 'second time from chapter 3: ' + out);
      out = post('The type 4 pump, the type 4, in energy.', '2.1');
      assert(!/another chapter/.test(out), 'the full name given: ' + out);
      // short for a term of the message's chapter too: said every time
      assert(run(['term', 'add', 'cells', 'type 4 signal', '--short', 'A made-up signal of chapter 3.', '--skill', '3.1']).status === 0);
      for (let i = 0; i < 2; i++) {
        out = post('Then the type 4 kind fires.', '3.1');
        assert(/auto-links from another chapter: "type 4" → type 4 pump \(1\.1\), though it is short for this chapter's "type 4 signal" too/.test(out), 'short for a term of this chapter too, time ' + (i + 1) + ': ' + out);
      }
      const ck = run(['check', 'cells']);
      assert(/glossary "type 4 pump": alias "type 4" is short for "type 4 signal" too/.test(ck.stdout + ck.stderr), 'check: ' + ck.stdout + ck.stderr);
      // resolved by chapter (#283): the chapter-3 term has the form for chapter 3 (aliases-in), the plain alias stays the pump's
      const gp = path.join(copy, 'topics/cells/glossary.md');
      fs.writeFileSync(gp, fs.readFileSync(gp, 'utf8').replace(/^## type 4 signal\n/m, '$&aliases-in: 3: type 4\naliases-in: 9 2.1: kind four\naliases-in: nonsense\n'));
      const ck2 = run(['check', 'cells']), said = ck2.stdout + ck2.stderr;
      assert(!/alias "type 4" is short for/.test(said), 'resolved: no warning: ' + said);
      assert(/aliases-in: "9" is no chapter or skill/.test(said) && /aliases-in: "nonsense" is not/.test(said) && !/"2\.1" is no chapter/.test(said), 'bad scopes said: ' + said);
      out = post('Then the type 4 kind fires.', '3.1');
      assert(!/another chapter/.test(out), 'a chapter-3 message opens the chapter-3 term: ' + out);
      // the matcher the UI and the checks share: by the text's skills, a chapter holding its sub-skills; elsewhere the plain alias
      const { termMatcher } = await import(path.join(CODE, 'web/js/terms.js'));
      const S = require(path.join(CODE, 'app/store.js')), G = S.parseGlossary(fs.readFileSync(gp, 'utf8')), m = termMatcher(G);
      const who = (text, skills) => m.find(text, { skills }).map(h => h.entry.term).join();
      assert(who('the type 4 and type-4s', ['3.1']) === 'type 4 signal,type 4 signal', 'chapter 3: ' + who('the type 4 and type-4s', ['3.1']));
      assert(who('the type 4', ['1.1']) === 'type 4 pump' && who('the type 4') === 'type 4 pump' && who('the type 4', ['33.1']) === 'type 4 pump', 'elsewhere: the plain alias');
      assert(who('a kind four', ['2.1']) === 'type 4 signal' && who('a kind four', ['1.1']) === '' && who('the type 4 pump', ['3.1']) === 'type 4 pump', 'a scoped form only in its scope; the full name always');
    } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  });
}
