// Acceptance tests: Glossary & feedback: pictures, print & the System page
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BASE, BIN, CODE, ENV, HOME, OUT, api, assert, journal, lastTutor, learn, page, post, sleep, test, until } from '../lib/harness.mjs';

export default async function () {
  await test('images: bin/learn image keeps a Commons file (fake API) or a local file in the topic; media: shows it with its credit, offline; click zooms', async () => {
    const http = await import('node:http');
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const hits = [];
    let throttled = 0;
    const fake = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x'); hits.push(u.pathname + ' ' + (req.headers['user-agent'] || ''));
      if (u.pathname === '/w/api.php' && u.searchParams.get('generator') === 'search')
        return res.end(JSON.stringify({ query: { pages: [{ index: 1, title: 'File:Test cell.png', imageinfo: [{ width: 1, height: 1, mime: 'image/png', extmetadata: { LicenseShortName: { value: 'CC0' }, Artist: { value: 'Jane Doe' } } }] }] } }));
      // a bigger raster file: Commons throttles its original and, once, its 500px thumbnail
      if (u.pathname === '/w/api.php' && u.searchParams.get('titles') === 'File:Big cell.png') {
        const w = Number(u.searchParams.get('iiurlwidth')) || 0, base = `http://127.0.0.1:${fake.address().port}/commons`;
        return res.end(JSON.stringify({ query: { pages: [{ title: 'File:Big cell.png', imageinfo: [{ width: 800, height: 400, mime: 'image/png', user: 'Uploader1', url: `${base}/b/bc/Big_cell.png`,
          ...(w ? { thumburl: w < 800 ? `${base}/thumb/b/bc/Big_cell.png/${w}px-Big_cell.png?utm_source=x` : `${base}/b/bc/Big_cell.png`, thumbwidth: Math.min(w, 800), thumbheight: Math.min(w, 800) / 2 } : {}),
          descriptionurl: 'https://commons.wikimedia.org/wiki/File:Big_cell.png', extmetadata: { LicenseShortName: { value: 'CC0' }, Credit: { value: 'Own work' } } }] }] } }));
      }
      if (u.pathname === '/commons/b/bc/Big_cell.png' || (u.pathname.endsWith('/500px-Big_cell.png') && !throttled++))
        { res.writeHead(429, { 'retry-after': '0' }); return res.end('use thumbnails'); }
      if (u.pathname.endsWith('px-Big_cell.png')) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(PNG); }
      if (u.pathname === '/w/api.php') return res.end(JSON.stringify({ query: { pages: [u.searchParams.get('titles') !== 'File:Test cell.png' ? { title: u.searchParams.get('titles'), missing: true } : {
        title: 'File:Test cell.png', imageinfo: [{ width: 1, height: 1, mime: 'image/png', url: `http://127.0.0.1:${fake.address().port}/commons/a/ab/Test_cell.png`,
          descriptionurl: 'https://commons.wikimedia.org/wiki/File:Test_cell.png', extmetadata: { Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:Jd">Jane Doe</a>' },
          LicenseShortName: { value: 'CC BY-SA 4.0' }, ImageDescription: { value: 'A <i>test</i> cell' } } }] }] } }));
      if (u.pathname === '/commons/a/ab/Test_cell.png') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(PNG); }
      res.writeHead(404); res.end();
    });
    await new Promise(r => fake.listen(0, '127.0.0.1', r));
    const env = { ...ENV, LEARN_COMMONS_API: `http://127.0.0.1:${fake.address().port}/w/api.php` };
    // async: the fake server runs in this process, so a blocking execFileSync would starve it
    const { execFile } = await import('node:child_process');
    const img = (...a) => new Promise((res, rej) => execFile(process.execPath, [BIN, 'image', ...a], { env, encoding: 'utf8' }, (e, out, err) => e ? rej(Object.assign(e, { stderr: err })) : res(out)));
    const fails = p => p.then(() => '', e => String(e.stderr));
    try {
      assert(/File:Test cell\.png  1×1 png  CC0 · Jane Doe/.test(await img('search', 'test cell')), 'search');
      const out = await img('cells', 'https://commons.wikimedia.org/wiki/File:Test_cell.png');
      assert(/saved cells\/media\/test-cell\.png .*CC BY-SA 4\.0 · Jane Doe/.test(out) && /!\[caption\]\(media:test-cell\.png\)/.test(out), out);
      assert(hits.every(h => /^\S+ learn-tutor\//.test(h)), 'generic user agent: ' + hits);
      const big = await img('cells', 'File:Big cell.png');
      const bigHits = hits.filter(h => h.includes('Big_cell.png')).map(h => h.split(' ')[0]);
      assert(/saved cells\/media\/big-cell\.png \(330×165\) · CC0 · Uploader1 \(uploader\)/.test(big), 'standard thumbnail, smaller after a 429, uploader as author: ' + big);
      assert(bigHits.join() === '/commons/thumb/b/bc/Big_cell.png/500px-Big_cell.png,/commons/thumb/b/bc/Big_cell.png/330px-Big_cell.png', 'never the original: ' + bigHits);
      const missing = await fails(img('cells', 'File:Nope.png'));
      assert(/no file "File:Nope\.png" on Commons/.test(missing), missing);
    } finally { fake.close(); }
    const mine = path.join(HOME, 'fig.png'); fs.writeFileSync(mine, PNG);
    assert(/needs --author and --license/.test(await fails(img('cells', mine))), 'local file without credit');
    assert(/saved cells\/media\/fig\.png/.test(await img('cells', mine, '--author', 'Me', '--license', 'CC0')), 'local file');
    const idx = JSON.parse(fs.readFileSync(path.join(HOME, 'topics/cells/media/index.json'), 'utf8'));
    assert(idx['test-cell.png'].author === 'Jane Doe' && idx['test-cell.png'].description === 'A test cell' && fs.readFileSync(path.join(HOME, 'topics/cells/media/test-cell.png')).equals(PNG), JSON.stringify(idx));
    assert(/test-cell\.png  CC BY-SA 4\.0 · Jane Doe/.test(await img('list', 'cells')), 'list');
    assert((await fetch(`${BASE}/media/cells/%2e%2e%2ftopic.json`)).status === 404 && (await fetch(`${BASE}/media/cells/index.json`)).status === 404, 'only images are served');
    await sleep(500);   // the topic reloads with the new media index
    post('cells', '![A test cell](media:test-cell.png)\n\nThe same file, hotlinked: ![hotlinked](https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Test_cell.png/320px-Test_cell.png)\n\n![My figure](media:fig.png?w=40)');
    const id = lastTutor('cells').id, sel = `[id="m-${id}"] .msg-body`;
    const nope = (() => { try { post('cells', '![gone](media:nope.png)'); return ''; } catch (e) { return String(e.stderr); } })();
    assert(/link media:nope\.png: not in media\//.test(nope) && lastTutor('cells').id === id, 'missing media posted: ' + nope);
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const f = [...document.querySelectorAll('${sel} .media-fig')]; return f.length === 3 && f.every(x => x.querySelector('img').complete) &&
      f.map(x => ({ src: x.querySelector('img').getAttribute('src'), w: x.querySelector('img').naturalWidth, mw: x.style.getPropertyValue('--w'), mh: getComputedStyle(x.querySelector('img')).maxHeight, cap: x.querySelector('.media-cap').innerText.replace(/\\s+/g, ' ') })); })()`, { timeout: 4000 });
    assert(r.map(x => x.src).join() === '/media/cells/test-cell.png,/media/cells/test-cell.png,/media/cells/fig.png' && r.every(x => x.w === 1), JSON.stringify(r));
    // ?w=40: drawn at most 40 px wide (its file name without the ?w), and every image under a height cap
    assert(r.map(x => x.mw).join() === ',,40px' && r.every(x => /px$/.test(x.mh)), 'image width / height cap: ' + JSON.stringify(r.map(x => [x.mw, x.mh])));
    assert(/^A test cell Jane Doe · CC BY-SA 4\.0 · source$/.test(r[0].cap) && /^My figure Me · CC0$/.test(r[2].cap), JSON.stringify(r.map(x => x.cap)));
    await page.click(`${sel} .media-fig img`, 300);
    const lb = await page.eval(`(() => { const l = document.querySelector('.lightbox'); return l && { img: l.querySelector('img').getAttribute('src'), cap: l.querySelector('.lightbox-cap')?.innerText.replace(/\\s+/g, ' ') }; })()`);
    assert(lb && lb.img.endsWith('/media/cells/test-cell.png') && /A test cell/.test(lb.cap) && /Jane Doe/.test(lb.cap), 'lightbox: ' + JSON.stringify(lb));
    await page.shot('image-lightbox');
    await page.key('Escape'); await sleep(100);
    assert(await page.eval(`!document.querySelector('.lightbox')`), 'Escape closes the lightbox');
  });
  await test('term page: pictures from lessons whose caption names the term; a new page file shows up live', async () => {
    post('cells', '![The cell membrane, up close](media:fig.png)');
    await page.nav(`${BASE}/#/cells/wiki/term/cell%20membrane`, 1000);
    const pics = await page.waitFor(`(() => { const p = [...document.querySelectorAll('.sheet .term-pic')]; return p.length && p.map(x => ({ src: x.querySelector('img')?.getAttribute('src'), from: x.querySelector('.linkish').textContent })); })()`, { timeout: 4000 });
    assert(pics.length === 1 && pics[0].src === '/media/cells/fig.png' && /^from /.test(pics[0].from), 'pictures: ' + JSON.stringify(pics));
    assert(/organelle/.test(await page.eval(`document.querySelector('.sheet .links-from')?.innerText || ''`)), 'organelle (see: cell membrane) links here');
    fs.mkdirSync(path.join(HOME, 'topics/cells/terms'), { recursive: true });
    fs.writeFileSync(path.join(HOME, 'topics/cells/terms/membrane.md'), '# membrane\n\nA page named after an alias, written while the page is open.\n');
    await page.waitFor(`/named after an alias/.test(document.querySelector('.sheet .term-page')?.innerText || '')`, { timeout: 5000 });
    assert(/^cells: ok/m.test(learn('check', 'cells')), 'an alias-named page checks out');
  });
  await test('viz figure: a real image with the rest dimmed, numbered focus regions + list (linked hover), an arrow, a blanked label; full size on click', async () => {
    // a busy 400×300 "textbook diagram" with labels everywhere
    const svgFile = path.join(HOME, 'busy.svg');
    fs.writeFileSync(svgFile, `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300"><rect width="400" height="300" fill="#f4f1e8"/>
      ${[...Array(10)].map((_, i) => `<circle cx="${40 + (i % 5) * 80}" cy="${80 + Math.floor(i / 5) * 120}" r="26" fill="hsl(${i * 36},60%,60%)"/><text x="${40 + (i % 5) * 80}" y="${125 + Math.floor(i / 5) * 120}" font-size="13" text-anchor="middle">label ${i + 1}</text>`).join('')}</svg>`);
    learn('image', 'cells', svgFile, '--author', 'Test Author', '--license', 'CC0');
    const fig = (src, more = '') => ['Only two parts matter here.', '', '```viz figure', `{ src: "${src}", caption: "Look at **1** and **2** only",`,
      '  focus: [ { x: .02, y: .1, w: .2, h: .36, label: "the first circle", key: "first" }, { x: 240, y: 170, w: 80, h: 120, label: "the ninth one" } ],',
      '  arrows: [ { from: [.95, .1], to: [.75, .25], label: "start here" } ],', `  hide: [ { x: .3, y: .38, w: .4, h: .07 } ]${more} }`, '```'].join('\n');
    const bad = spawnSync(process.execPath, [BIN, 'post', '--topic', 'cells'], { env: ENV, input: fig('nope.png'), encoding: 'utf8' });
    assert(bad.status === 1 && /media:nope\.png: viz figure src not in media/.test(bad.stderr), 'missing figure image posted: ' + bad.stderr);
    post('cells', fig('busy.svg') + '\n\nSee {{the first one|first}}.');
    const id = lastTutor('cells').id, sel = `[id="m-${id}"] .viz-figure`;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const v = document.querySelector('${sel}'); if (!v || !v.querySelector('.fig-region') || !v.querySelector('.media-credit')) return null;   // the credit comes with media/index.json, a moment after the post
      const regs = [...v.querySelectorAll('.fig-region')], st = v.querySelector('.fig-stage').getBoundingClientRect();
      return { regions: regs.length, nums: regs.map(g => g.querySelector('text').textContent).join(), list: [...v.querySelectorAll('.fig-list li')].map(li => li.innerText.replace(/\\s+/g, ' ')),
        mask: v.querySelectorAll('mask rect').length, hide: v.querySelectorAll('.fig-hide').length, arrow: v.querySelector('.fig-arrow-label')?.textContent,
        box2: (() => { const b = regs[1].querySelector('rect'); return [b.getAttribute('x'), b.getAttribute('width')].join(); })(),
        credit: v.querySelector('.media-credit')?.textContent, cap: v.querySelector('.media-cap-text')?.textContent, w: Math.round(st.width), err: !!v.querySelector('.viz-err-msg') }; })()`, { timeout: 5000 });
    assert(r.regions === 2 && r.nums === '1,2' && r.list.join('|') === '1 the first circle|2 the ninth one' && r.mask === 3 && r.hide === 1 && r.arrow === 'start here', JSON.stringify(r));
    assert(r.box2 === '240,80' && r.credit === 'Test Author · CC0' && r.cap === 'Look at 1 and 2 only' && r.w > 300 && !r.err, 'pixels / credit / size: ' + JSON.stringify(r));
    // the numbers in the badges read in both themes, and the checker measures them against the badge, not the page
    const figCheck = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', id], { env: ENV, encoding: 'utf8' });
    assert(!/unreadable text: "[12]"/.test(figCheck.stdout) && /1 drawing/.test(figCheck.stdout), 'badge numbers readable: ' + figCheck.stdout + figCheck.stderr);
    await page.eval(`document.querySelector('${sel} .fig-list li').id = 'zz-fig1'`);
    await page.hover('#zz-fig1', 300);
    const hl = await page.eval(`[...document.querySelectorAll('[id="m-${id}"] [data-k="first"]')].map(e => e.classList.contains('hl') + ':' + e.tagName.toLowerCase())`);
    assert(hl.includes('true:g') && hl.includes('true:span'), 'hovering the list row lights the region and the prose: ' + JSON.stringify(hl));
    await page.shot('viz-figure');
    await page.mouse('mouseMoved', 5, 5);
    await page.click(`${sel} .fig-stage`, 400);
    const big = await page.eval(`(() => { const b = document.querySelector('.lightbox .fig-big'); return b && { w: Math.round(b.getBoundingClientRect().width), regions: b.querySelectorAll('.fig-region').length, list: !!document.querySelector('.lightbox .fig-list') }; })()`);
    assert(big && big.w > r.w && big.regions === 2 && big.list, 'full size: ' + JSON.stringify(big));
    await page.shot('viz-figure-full');
    await page.key?.('Escape');
    await page.eval(`document.querySelector('.lightbox')?.click()`); await sleep(200);
    assert(!(await page.eval(`!!document.querySelector('.lightbox')`)), 'lightbox closes');
  });
  await test('viz figure crop: only that part is shown, in its own shape, with regions in the coordinates of the whole image; a badge on a light key colour has dark numbers, on a dark one white', async () => {
    learn('legend', 'cells', 'set', 'limekey', '#bfe04a', 'a lime key');
    learn('legend', 'cells', 'set', 'navykey', '#1f3a6e', 'a navy key');
    try {
      post('cells', ['Cropped.', '', '```viz figure', '{ src: "busy.svg", crop: { x: 200, y: 150, w: 200, h: 150 },',
        '  focus: [ { x: 220, y: 170, w: 60, h: 60, label: "light", key: "limekey" }, { x: .8, y: .6, w: .15, h: .3, label: "dark", key: "navykey" } ] }', '```'].join('\n'));
      const id = lastTutor('cells').id, sel = `[id="m-${id}"] .viz-figure`;
      await page.nav(`${BASE}/#/cells/learn`, 1200);
      const r = await page.waitFor(`(() => { const v = document.querySelector('${sel}'); if (!v || !v.querySelector('.fig-region')) return null;
        const st = v.querySelector('.fig-stage').getBoundingClientRect(), img = v.querySelector('.fig-stage img').getBoundingClientRect(), box = v.querySelector('.fig-region rect').getBoundingClientRect();
        const lum = c => { const p = (c.match(/[\\d.]+/g) || []).map(Number); return p.length ? p.slice(0, 3).reduce((a, b) => a + b, 0) / 3 : -1; };
        const ink = [...v.querySelectorAll('.fig-badge-n')].map(t => getComputedStyle(t).fill), rows = [...v.querySelectorAll('.fig-n')].map(n => getComputedStyle(n).color);
        return { ar: Math.round(st.width / st.height * 100) / 100, scale: Math.round(img.width / st.width * 100) / 100, left: Math.round((img.left - st.left) / st.width * 100) / 100,
          boxIn: box.left >= st.left - 1 && box.top >= st.top - 1, boxAt: Math.round((box.left - st.left) / st.width * 100) / 100, ink, rows }; })()`, { timeout: 5000 });
      assert(r.ar === 1.33 && r.scale === 2 && r.left === -1 && r.boxIn && r.boxAt === 0.1, 'crop: ' + JSON.stringify(r));
      // (canvas-read colours come as rgb or oklch: compare through a canvas)
      const dark = await page.eval(`(() => { const c = document.createElement('canvas').getContext('2d'); const L = s => { c.fillStyle = s; c.fillRect(0, 0, 1, 1); const d = c.getImageData(0, 0, 1, 1).data; return (d[0] + d[1] + d[2]) / 3; };
        return ${JSON.stringify(r.ink.concat(r.rows))}.map(L); })()`);
      assert(dark[0] < 80 && dark[1] > 200 && dark[2] < 80 && dark[3] > 200, 'badge numbers follow the key colour: ' + JSON.stringify([r.ink, r.rows, dark]));
      await page.eval(`document.querySelector('${sel}').scrollIntoView({ block: 'center' })`); await sleep(200);
      await page.shot('viz-figure-crop');
      const chk = spawnSync(process.execPath, [BIN, 'viz-check', 'cells', id], { env: ENV, encoding: 'utf8' });
      assert(!/unreadable text: "[12]"/.test(chk.stdout), 'viz-check: ' + chk.stdout);
    } finally { learn('legend', 'cells', 'rm', 'limekey'); learn('legend', 'cells', 'rm', 'navykey'); }
  });
  await test('visual language: the topic legend colours keys in prose and drawings, ctx.legend draws the key; wiki, resume, CLI', async () => {
    assert(/added membrane #d6b450 "membrane" in cells's legend$/m.test(learn('legend', 'cells', 'set', 'membrane', '#d6b450', 'membrane', '--term', 'plasma membrane')), 'set');
    learn('legend', 'cells', 'set', 'dna', '#3d7fd0', 'DNA strand');
    assert(/warning: #3D7FD0 is also "DNA strand" \(dna\)/.test(learn('legend', 'cells', 'set', 'zz', '#3D7FD0', 'other')), 'colour clash warned');
    learn('legend', 'cells', 'rm', 'zz');
    const fails = (...a) => { try { learn(...a); return ''; } catch (e) { return String(e.stderr); } };
    assert(/bad colour/.test(fails('legend', 'cells', 'set', 'x', 'not a colour')) && /no glossary term "nope"/.test(fails('legend', 'cells', 'set', 'x', '#fff', 'x', '--term', 'nope')), 'bad input refused');
    const list = learn('legend', 'cells');
    assert(/^  membrane +#d6b450 +membrane  \(term: plasma membrane\)$/m.test(list) && /^  dna +#3d7fd0 +DNA strand$/m.test(list) && !/zz/.test(list), list);
    assert(/Visual language[^\n]*\n  membrane +#d6b450/.test(learn('resume', 'cells')), 'resume shows the legend');
    assert(/^cells: ok$/m.test(learn('check', 'cells')), 'check');
    await sleep(400);   // topic.json changed: the browser reloads the topic
    post('cells', ['The {{membrane|membrane}} keeps the {{DNA|dna}} in, unlike {{something else|zz}}.', '',
      '```viz js', 'const b = ctx.h("span", { id: "zz-box", text: "DNA" }); ctx.key(b, "dna"); b.style.background = ctx.color("dna");', 'el.append(b, ctx.legend(["membrane", "dna"]));', '```'].join('\n'));
    const id = lastTutor('cells').id, sel = `[id="m-${id}"] .msg-body`;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const b = document.querySelector('${sel}'); if (!b?.querySelector('#zz-box')) return null; const kc = k => b.querySelector('.lk[data-k="' + k + '"]').style.getPropertyValue('--kc');
      return { dna: kc('dna'), membrane: kc('membrane'), other: kc('zz'), box: getComputedStyle(b.querySelector('#zz-box')).backgroundColor,
        legend: [...b.querySelectorAll('.viz-legend .vl-item')].map(x => x.textContent + ' ' + getComputedStyle(x.querySelector('.vl-sw')).backgroundColor) }; })()`, { timeout: 4000 });
    assert(r.dna === '#3d7fd0' && r.membrane === '#d6b450' && r.other === 'var(--k0)', 'prose keys: ' + JSON.stringify(r));
    assert(r.box === 'rgb(61, 127, 208)' && r.legend.join() === 'membrane rgb(214, 180, 80),DNA strand rgb(61, 127, 208)', 'drawing: ' + JSON.stringify(r));
    await page.eval(`document.querySelector('${sel} .viz-legend .vl-item[data-k="dna"]').id = 'zz-lg'`);
    await page.hover('#zz-lg', 300);
    assert(await page.eval(`document.querySelector('${sel} .lk[data-k="dna"]').classList.contains('hl') && document.querySelector('#zz-box').classList.contains('hl')`), 'hovering a legend item lights up its parts');
    const lkTerm = await page.eval(`(() => { const e = document.querySelector('${sel} .lk[data-k="membrane"]'); return e.classList.contains('term') + ' ' + e.dataset.term + ' ' + e.querySelectorAll('.term').length; })()`);
    assert(/^true .*membrane 0$/.test(lkTerm), 'a coloured highlight is also its glossary term (hover card): ' + lkTerm);
    await page.shot('legend-message');
    await page.nav(`${BASE}/#/cells/wiki/cheatsheet`, 900);
    const rows = await page.waitFor(`[...document.querySelectorAll('.vlg-row')].map(x => [...x.children].map(c => c.textContent).join('/'))`);
    assert(rows.join('|') === '/membrane/cell membrane/membrane|/DNA strand//dna', 'cheat sheet: ' + rows.join('|'));
    await page.shot('legend-cheatsheet');
    await page.nav(`${BASE}/#/cells/wiki/term/cell%20membrane`, 900);
    assert(/membrane in diagrams|in diagrams/.test(await page.waitFor(`document.querySelector('.sheet .title-block .chip-legend')?.textContent`)), 'term page shows its colour');
  });
  // The learner has a colour printer and wants the few important pictures on paper, from the one place the knowledge
  // is kept: the wiki's Cheat sheet (and any page, and one prepared visual alone) prints as a document.
  await test('printing: the cheat sheet prints light on white in both themes, the content alone at full width, folded text open, the visual at its step with legend and caption; Print buttons; one visual alone on one sheet', async () => {
    const file = path.join(HOME, 'topics/cells/cheatsheet.md'), was = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, ['# Cell biology (demo): cheat sheet', '', 'The {{membrane|membrane}} keeps the inside in ([cell membrane](term:cell membrane)).', '',
      '## The crossing', '', '![Watch the ball cross](visual:ball-crosses?step=2)', '',
      '| thing | where | note |', '|---|---|---|', '| ball | left room | starts here |', '| ball | right room | ends here |', '',
      ':::note', 'A callout stays in one piece on paper.', ':::', '',
      ':::details Folded on screen', 'PRINTED-OPEN words that are folded away on screen.', ':::', '',
      ...Array.from({ length: 30 }, (_, i) => [`## Section ${i + 1}`, '', `Paragraph ${i + 1} of the long part: enough text to need more than one sheet of paper when it is printed.`, '']).flat()].join('\n'));
    const rgb = c => (String(c).match(/[\d.]+/g) || []).map(Number);
    const lum = c => { const [r, g, b, a = 1] = rgb(c); return a === 0 ? 255 : (r * 299 + g * 587 + b * 114) / 1000; };
    const look = () => page.eval(`(() => { const q = s => document.querySelector(s), cs = e => getComputedStyle(e), shown = s => { const e = q(s); return !!e && cs(e).display !== 'none' && e.getClientRects().length > 0; };
      const sheet = q('.view-body .sheet'), md = q('.sheet .wiki-md'), viz = q('.sheet .viz-visual'), det = [...document.querySelectorAll('.sheet details')].find(d => /PRINTED-OPEN/.test(d.textContent));
      const detBody = det && [...det.querySelectorAll('p')].find(p => /PRINTED-OPEN/.test(p.textContent)), ref = q('.sheet .ref-term') || q('.sheet .ref');
      return { chrome: ['.toolbar', '#left', '#dock', '.view-bar', '.sheet > .actions', '.print-btn', '.visual-print', '.sc-main', '.sc-dots', '.sc-controls .slider'].filter(shown),
        body: cs(document.body).backgroundColor, bodyOverflow: cs(document.body).overflowY, sheetBg: cs(sheet).backgroundColor, fg: cs(md).color, vizFg: cs(viz.querySelector('.sc-title')).color,
        label: cs(viz.querySelector('.sc-svg text')).fill, sheetW: sheet.getBoundingClientRect().width, winW: innerWidth, docH: document.documentElement.scrollHeight, winH: innerHeight,
        unfolded: !!detBody && detBody.checkVisibility(),
        step: viz.querySelector('.sc-count')?.textContent, title: shown('.sheet .viz-visual .viz-title'), legend: shown('.sheet .viz-visual .viz-legend'), cap: viz.querySelector('.sc-cap.on')?.textContent || '', note: shown('.sheet .viz-visual .visual-note'),
        caps: [...viz.querySelectorAll('.sc-cap')].filter(c => cs(c).display !== 'none').length,
        refBg: ref ? cs(ref).backgroundColor : null, refPad: ref ? cs(ref).paddingLeft : null, table: cs(q('.sheet table')).breakInside, vizBreak: cs(viz).breakInside, callout: cs(q('.sheet .callout')).breakInside, h2: cs(q('.sheet h2')).breakAfter,
        key: cs(q('.sheet .lk[data-k="membrane"]')).printColorAdjust }; })()`);
    try {
      await page.nav(`${BASE}/#/cells/wiki/cheatsheet`, 600);
      for (const theme of ['dark', 'light']) {
        await page.eval(`localStorage['learn:theme'] = '"${theme}"'`);
        await page.nav(`${BASE}/#/cells/wiki/cheatsheet`, 900);
        await page.waitFor(`document.querySelector('.sheet .viz-visual .sc-count')?.textContent === '2 / 3' && !window.__vizLoading`, { timeout: 6000 });
        const scr = await look();
        assert(scr.chrome.includes('.toolbar') && scr.chrome.includes('.print-btn') && scr.chrome.includes('.visual-print') && !scr.unfolded, 'on screen: toolbar, Print buttons, folded text folded: ' + JSON.stringify(scr));
        if (theme === 'dark') { assert(lum(scr.body) < 90 && lum(scr.fg) > 150, 'the dark theme is dark on screen: ' + JSON.stringify(scr)); await page.shot('print-screen-dark'); }
        // what the Print button does: the browser's print, which announces itself to the page
        await page.eval(`window.__printed = 0; window.print = () => { window.__printed++; window.dispatchEvent(new Event('beforeprint')); }`);
        await page.click('.sheet > .actions .print-btn', 200);
        assert(await page.eval(`window.__printed`) === 1, 'the Print button did not print');
        await page.print(true, theme === 'dark');
        await sleep(300);
        const pr = await look();
        assert(!pr.chrome.length, 'printed with the app around it: ' + pr.chrome.join(' '));
        assert(lum(pr.body) > 250 && lum(pr.sheetBg) > 250 && lum(pr.fg) < 80 && lum(pr.vizFg) < 80 && lum(pr.label) < 110, `${theme} theme does not print dark on white: ` + JSON.stringify(pr));
        assert(pr.sheetW > pr.winW - 4 && pr.bodyOverflow === 'visible' && pr.docH > pr.winH * 1.5, 'the page is not laid out as a document at full width: ' + JSON.stringify(pr));
        assert(pr.unfolded, 'folded text is not printed');
        assert(await page.eval(`(() => { const n = document.querySelector('.sheet .visual-note'); const d = document.createElement('details'); d.innerHTML = '<summary>What else</summary><p>small print</p>'; n.append(d); window.dispatchEvent(new Event('beforeprint')); const shown = d.checkVisibility() || d.querySelector('p').checkVisibility(); d.remove(); return !shown; })()`), 'the rest of a drawing\'s note stays folded on paper');
        assert(pr.step === '2 / 3' && pr.title && pr.legend && pr.note && /gate lets it pass/.test(pr.cap) && pr.caps === 1, 'the visual prints at its step, with title, legend, caption and note: ' + JSON.stringify(pr));
        assert(lum(pr.refBg) > 250 && pr.refPad === '0px', 'a link still prints as a button: ' + JSON.stringify(pr));
        assert(pr.table === 'avoid' && pr.vizBreak === 'avoid' && pr.callout === 'avoid' && pr.h2 === 'avoid' && pr.key === 'exact', 'page breaks and colours: ' + JSON.stringify(pr));
        await page.size(900, 1500); await sleep(200);
        await page.shot('print-cheatsheet-' + theme);
        await page.size(1400, 900);
        const pdf = await page.pdf();
        fs.writeFileSync(path.join(OUT, `print-cheatsheet-${theme}.pdf`), pdf.buf);
        assert(pdf.buf.subarray(0, 5).toString() === '%PDF-' && pdf.pages >= 2 && pdf.pages <= 6, `the cheat sheet as a PDF: ${pdf.pages} sheets, ${pdf.buf.length} bytes`);
        // after the print everything is as it was: folded again
        await page.print(false, true);
        await page.eval(`window.dispatchEvent(new Event('afterprint'))`); await sleep(150);
        const back = await look();
        assert(!back.unfolded && back.chrome.includes('.toolbar'), 'after printing: ' + JSON.stringify(back));
      }
      // one picture alone: a copy as it stands (step 3 after a click), on one sheet, nothing else
      await page.click('.sheet .viz-visual .sc-main', 100);
      await page.waitFor(`document.querySelector('.sheet .viz-visual .sc-count').textContent === '3 / 3' && /Replay/.test(document.querySelector('.sheet .viz-visual .sc-main').textContent)`, { timeout: 6000 });
      await page.eval(`window.__printed = 0; window.print = () => { window.__printed++; }`);
      const top = await page.eval(`document.querySelector('.view-body').scrollTop`);
      await page.click('.sheet .viz-visual .visual-print', 200);
      await page.print(true, false);
      await sleep(300);
      const solo = await page.eval(`(() => { const s = document.querySelector('body > .print-solo'), v = s?.querySelector('.viz-visual'), cs = e => getComputedStyle(e); if (!v) return null;
        return { printed: window.__printed, others: [...document.body.children].filter(e => e !== s && !['SCRIPT', 'STYLE'].includes(e.tagName) && cs(e).display !== 'none').map(e => e.tagName + '.' + e.className),
          step: v.querySelector('.sc-count').textContent, cap: [...v.querySelectorAll('.sc-cap')].filter(c => cs(c).display !== 'none').map(c => c.textContent).join('|'), title: v.querySelector('.viz-title')?.textContent, legend: v.querySelectorAll('.viz-legend .vl-item').length,
          note: v.querySelector('.visual-note')?.textContent || '', buttons: [...v.querySelectorAll('button')].filter(b => cs(b).display !== 'none' && b.getClientRects().length).length,
          w: v.querySelector('.sc-svg').getBoundingClientRect().width, body: cs(document.body).backgroundColor }; })()`);
      assert(solo && solo.printed === 1 && !solo.others.length, 'one visual alone: ' + JSON.stringify(solo));
      assert(solo.step === '3 / 3' && /comes to rest/.test(solo.cap) && solo.title === 'Watch the ball cross' && solo.legend === 2 && /made-up scene/.test(solo.note) && !solo.buttons && solo.w > 300 && lum(solo.body) > 250, 'the copy is the picture as it stood, with title, legend, caption, note and no buttons: ' + JSON.stringify(solo));
      await page.shot('print-visual-alone');
      const one = await page.pdf();
      fs.writeFileSync(path.join(OUT, 'print-visual-alone.pdf'), one.buf);
      assert(one.pages === 1, `one visual prints on ${one.pages} sheets`);
      await page.print(false, true);
      await page.eval(`window.dispatchEvent(new Event('afterprint'))`); await sleep(150);
      assert(await page.eval(`!document.querySelector('.print-solo') && !document.documentElement.classList.contains('print-solo-on')`) && await page.eval(`document.querySelector('.view-body').scrollTop`) === top, 'the copy stays after the print, or the page moved');
      // a wiki page has the button too, and any wiki page prints as a document
      await page.nav(`${BASE}/#/demo/wiki/pages`, 700);
      await page.click('.page-row', 500);
      assert(await page.eval(`!!document.querySelector('.sheet > .actions .print-btn')`), 'no Print button on a wiki page');
      await page.print(true, true);
      await sleep(200);
      const pg = await page.eval(`({ body: getComputedStyle(document.body).backgroundColor, fg: getComputedStyle(document.querySelector('.sheet .wiki-md')).color, bar: getComputedStyle(document.querySelector('.sheet > .actions')).display, toolbar: getComputedStyle(document.querySelector('.toolbar')).display, w: document.querySelector('.sheet').getBoundingClientRect().width, win: innerWidth })`);
      assert(lum(pg.body) > 250 && lum(pg.fg) < 80 && pg.bar === 'none' && pg.toolbar === 'none' && pg.w > pg.win - 4, 'a wiki page in print: ' + JSON.stringify(pg));
      await page.shot('print-wiki-page');
    } finally {
      fs.writeFileSync(file, was);
      await page.size(1400, 900);
      await page.print(false, true);
      await page.eval(`localStorage.removeItem('learn:theme'); window.dispatchEvent(new Event('afterprint'))`).catch(() => {});
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });
  await test('the cheat sheet\'s archive (#247): what the sheet dropped, folded under it, staying open across a redraw; the sheet\'s Print leaves it out, its own Print puts it on paper alone; check reads its links', async () => {
    const file = path.join(HOME, 'topics/cells/cheatsheet-archive.md');
    try {
      await page.nav(`${BASE}/#/cells/notebook/cheatsheet`, 900);
      assert(await page.eval(`!document.querySelector('.cs-archive') && !!document.querySelector('.sheet .wiki-md')`), 'no archive file, no archive');
      fs.writeFileSync(file, '## Old table (left the sheet 2026-12-10)\n\n| a | b |\n|---|---|\n| ARCHIVED-ROW | 1 |\n\n## Older line (2026-12-01)\n\nThe [cell membrane](term:cell membrane) keeps the inside in.\n');
      await page.waitFor(`!!document.querySelector('.cs-archive')`, { timeout: 5000 });   // (live: a new file in the topic)
      const st = () => page.eval(`(() => { const d = document.querySelector('.cs-archive details'), row = [...document.querySelectorAll('.cs-archive td')].find(x => x.textContent === 'ARCHIVED-ROW'), cs = e => getComputedStyle(e);
        return { open: d.open, count: d.querySelector('summary .count')?.textContent, rowShown: !!row && row.checkVisibility(), archive: cs(document.querySelector('.cs-archive')).display, sheet: cs(document.querySelector('.view-body > .sheet')).display, main: !!document.querySelector('.view-body > .sheet .wiki-md') && cs(document.querySelector('.view-body > .sheet')).display !== 'none' }; })()`);
      let r = await st();
      assert(!r.open && r.count === '2' && !r.rowShown && r.archive !== 'none', 'folded, with its count: ' + JSON.stringify(r));
      await page.click('.cs-archive summary', 200);
      r = await st();
      assert(r.open && r.rowShown, 'opens: ' + JSON.stringify(r));
      await page.shot('cheatsheet-archive');
      // a topic file changing redraws the tab: the archive stays open
      fs.appendFileSync(path.join(HOME, 'topics/cells/cheatsheet.md'), '\nA line added while the archive is open.\n');
      await page.waitFor(`/added while the archive/.test(document.querySelector('.view-body > .sheet .wiki-md')?.textContent || '')`, { timeout: 5000 });
      assert((await st()).open, 'the archive closed on a redraw');
      // the sheet's own print: no archive on paper
      await page.eval(`window.__printed = 0; window.print = () => { window.__printed++; window.dispatchEvent(new Event('beforeprint')); }`);
      await page.click('.view-body > .sheet > .actions .print-btn', 200);
      await page.print(true, false); await sleep(200);
      r = await st();
      assert(r.archive === 'none' && r.main, 'the sheet printed with its archive: ' + JSON.stringify(r));
      await page.print(false); await page.eval(`window.dispatchEvent(new Event('afterprint'))`); await sleep(150);
      // the archive's Print: it alone, open, and the page as it was afterwards
      await page.click('.cs-archive summary', 150);   // (folded first: its Print does not unfold it on screen, nor fold it)
      await page.click('.cs-archive .cs-archive-print', 200);
      await page.print(true, false); await sleep(200);
      r = await st();
      assert(await page.eval(`window.__printed`) === 2 && r.archive !== 'none' && r.rowShown && r.sheet === 'none', 'the archive alone on paper: ' + JSON.stringify(r));
      await page.print(false); await page.eval(`window.dispatchEvent(new Event('afterprint'))`); await sleep(150);
      r = await st();
      assert(!r.open && r.sheet !== 'none' && await page.eval(`!document.documentElement.classList.contains('print-only-on') && !document.querySelector('.print-only')`), 'after the print: ' + JSON.stringify(r));
      fs.appendFileSync(file, '\n[gone](wiki:page/nope)\n');
      assert(/cheatsheet-archive\.md: broken link wiki:page\/nope/.test(learn('check', 'cells')), 'check reads the archive\'s links');
    } finally {
      fs.rmSync(file, { force: true });
      fs.writeFileSync(path.join(HOME, 'topics/cells/cheatsheet.md'), fs.readFileSync(path.join(HOME, 'topics/cells/cheatsheet.md'), 'utf8').replace('\nA line added while the archive is open.\n', ''));
      await page.print(false).catch(() => {});
    }
  });
  await test('print one picture alone: the copy has ids of its own, so its arrowheads and gradients do not point at the original (hidden on paper)', async () => {
    await page.nav(`${BASE}/#/demo/wiki`, 700);
    try {
      const r = await page.eval(`(async () => {
        const svg = '<svg width="300" height="120"><defs><marker id="arr" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="12" markerHeight="12" orient="auto"><path d="M0 0L10 5L0 10z" fill="red"/></marker><linearGradient id="grad"><stop offset="0" stop-color="blue"/><stop offset="1" stop-color="lime"/></linearGradient><path id="arr2" d="M0 0"/></defs>'
          + '<line x1="10" y1="30" x2="200" y2="30" stroke="black" stroke-width="3" marker-end="url(#arr)"/><rect x="10" y="60" width="200" height="40" style="fill: url(&quot;#grad&quot;)"/><use href="#arr2"/></svg>';
        const box = document.createElement('div'); box.className = 'viz test-fig'; box.innerHTML = svg; document.querySelector('.view-body').append(box);
        window.print = () => {};
        (await import('/js/print.js')).printFigure(box);
        const solo = document.querySelector('.print-solo'), refs = [];
        for (const el of solo.querySelectorAll('*')) for (const a of ['marker-end', 'style', 'href']) { const m = (el.getAttribute(a) || '').match(/#([\\w-]+)/); if (m) refs.push(m[1]); }
        const out = { ids: [...solo.querySelectorAll('[id]')].map(e => e.id), refs, inside: refs.map(id => solo.contains(document.getElementById(id))), orig: [...box.querySelectorAll('[id]')].map(e => e.id), line: box.querySelector('line').getAttribute('marker-end') };
        box.remove(); window.dispatchEvent(new Event('afterprint'));
        return out; })()`);
      assert(r.refs.length === 3 && r.inside.every(Boolean) && !r.ids.some(id => r.orig.includes(id)), 'the copy still points at the original: ' + JSON.stringify(r));
      assert(r.orig.join() === 'arr,grad,arr2' && r.line === 'url(#arr)', 'the original was changed: ' + JSON.stringify(r));
    } finally { await page.nav(`${BASE}/#/demo/learn`, 600); }
  });
  await test('viz bars: one label column so every bar starts at the same x, a key colours its bar, unit and max give the scale; viz-check flags bars that start apart', async () => {
    const spec = '{ title: "Pressure", unit: "mmHg", max: 100, items: [{ label: "A", value: 90, key: "dna" }, { label: "a rather longer label", value: 95, key: "membrane" },'
      + ' { label: "a label so long that it cannot be shown whole in the column the labels share", value: 40 }, { label: "other", value: 50, key: "zz" }, { label: "below", value: -20 }] }';
    learn('legend', 'cells', 'set', 'membrane', '#d6b450', 'membrane'); learn('legend', 'cells', 'set', 'dna', '#3d7fd0', 'DNA strand');   // (as the legend test leaves them; here too so this test runs alone)
    await sleep(400);
    post('cells', ['Compare the bars.', '', '```viz bars', spec, '```'].join('\n'));
    const sel = `[id="m-${lastTutor('cells').id}"] .msg-body`;
    await page.nav(`${BASE}/#/cells/learn`, 1200);
    const r = await page.waitFor(`(() => { const b = document.querySelector('${sel} .bars'); if (!b) return null; const rows = [...b.querySelectorAll('.bar-row:not(.bar-axis)')], box = e => e.getBoundingClientRect();
      const probe = document.createElement('span'); probe.style.color = 'var(--k0)'; b.append(probe); const k0 = getComputedStyle(probe).color; probe.style.color = 'var(--accent)'; const accent = getComputedStyle(probe).color; probe.remove();
      return { left: rows.map(x => Math.round(box(x.querySelector('.bar-track')).left)), valRight: rows.map(x => Math.round(box(x.querySelector('.bar-val')).right)),
        share: rows.map(x => +(box(x.querySelector('.bar-fill')).width / box(x.querySelector('.bar-track')).width).toFixed(2)), fill: rows.map(x => getComputedStyle(x.querySelector('.bar-fill')).backgroundColor),
        labelW: rows.map(x => Math.round(box(x.querySelector('.bar-label')).width)), title: rows.map(x => x.querySelector('.bar-label').title), vals: rows.map(x => x.querySelector('.bar-val').textContent),
        scale: [...b.querySelectorAll('.bar-scale span')].map(x => x.textContent), scaleLeft: Math.round(box(b.querySelector('.bar-scale')).left), neg: rows[4].querySelector('.bar-fill').classList.contains('neg'), k0, accent }; })()`, { timeout: 4000 });
    assert(new Set(r.left).size === 1 && new Set(r.valRight).size === 1 && r.scaleLeft === r.left[0], 'every bar starts at the same x, the values end at the same x, the scale sits under the bars: ' + JSON.stringify(r));
    assert(r.share.join() === '0.9,0.95,0.4,0.5,0.2', 'lengths are value / max, from zero: ' + r.share);
    assert(r.fill[0] === 'rgb(61, 127, 208)' && r.fill[1] === 'rgb(214, 180, 80)' && r.fill[3] === r.k0, 'a key colours its bar (legend colour, else a highlight colour): ' + r.fill);
    assert(r.fill[2] === r.fill[4] && ![r.k0, r.accent, r.fill[0], r.fill[1]].includes(r.fill[2]), 'a bar without a key is a grey no key has: ' + JSON.stringify(r));
    assert(r.scale.join('|') === '0|100 mmHg' && r.vals.join() === '90,95,40,50,-20' && r.neg, 'scale and values: ' + JSON.stringify(r));
    assert(r.labelW[2] <= 190 && r.title[2].startsWith('a label so long') && !r.title[0] && !r.title[1], 'a long label is cut at the cap and says itself on hover: ' + JSON.stringify(r));
    await page.eval(`document.querySelector('${sel} .bar-row[data-k="dna"]').id = 'zz-bar'`);
    await page.hover('#zz-bar', 300);
    assert(await page.eval(`document.querySelector('#zz-bar').classList.contains('hl')`), 'a keyed bar takes part in linked highlighting');
    await page.mouse('mouseMoved', 5, 5);
    // a value past max stretches the scale instead of being cut; no unit, no max: no scale line
    const s2 = await page.eval(`(async () => { const { renderInto } = await import(location.origin + '/js/rich.js'); const d = document.createElement('div'); document.querySelector('${sel}').append(d);
      renderInto(d, '\`\`\`viz bars\\n{ max: 10, items: [{ label: "x", value: 20 }, { label: "y", value: 10 }] }\\n\`\`\`\\n\\n\`\`\`viz bars\\n{ items: [3, 6] }\\n\`\`\`', { scope: false });
      const out = [...d.querySelectorAll('.bars')].map(b => ({ w: [...b.querySelectorAll('.bar-fill')].map(f => f.style.width), scale: b.querySelector('.bar-scale')?.textContent || null })); d.remove(); return out; })()`);
    assert(s2[0].w.join() === '100%,50%' && s2[0].scale === '020' && s2[1].w.join() === '50%,100%' && s2[1].scale === null, 'max is never smaller than the largest value: ' + JSON.stringify(s2));
    // the checker: the chart passes at a narrow width and at the usual one in both themes; bars built to start after their own labels are flagged
    const vc = (...a) => spawnSync(process.execPath, [BIN, 'viz-check', ...a], { env: ENV, encoding: 'utf8' });
    const file = path.join(HOME, 'bars-check.md');
    fs.writeFileSync(file, ['```viz bars', spec, '```', '', '```viz js', `const box = ctx.h('div', { class: 'bars', style: { display: 'block' } });`,
      `for (const [l, v] of [['A', 90], ['a rather longer label', 95]]) box.append(ctx.h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', color: 'var(--fg)' } }, ctx.h('span', { text: l }), ctx.h('div', { class: 'bar-track', style: { flex: '1' } }, ctx.h('div', { class: 'bar-fill', style: { width: v + '%' } }))));`,
      'el.append(box);', '```', ''].join('\n'));
    fs.mkdirSync(OUT, { recursive: true });
    for (const w of [360, 900]) {
      const dir = path.join(HOME, 'bars-check-' + w), c = vc('cells', file, '--width', String(w), '--out', dir);
      assert(c.status === 1 && /#1 viz bars \(line 1\): ok/.test(c.stdout) && /#2 viz js \(line 5\): 1 problem/.test(c.stdout) && /bars not aligned: the bars of one chart start at different x/.test(c.stdout), `viz-check at ${w}px: ` + c.stdout + c.stderr);
      for (const t of ['light', 'dark']) fs.copyFileSync(path.join(dir, `1-${t}.png`), path.join(OUT, `bars-${w}-${t}.png`));
    }
    {
      // --out names a folder of the caller's: its neighbours are left alone (the check used to prune
      // all but the newest dozen folders next to it, as it does in its own state/viz-check)
      const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-out-'));
      for (let i = 0; i < 14; i++) fs.mkdirSync(path.join(parent, 'mine-' + i));
      vc('cells', file, '--out', path.join(parent, 'check'));
      const left = fs.readdirSync(parent).filter(f => f.startsWith('mine-')).length;
      fs.rmSync(parent, { recursive: true, force: true });
      assert(left === 14, `viz-check --out removed ${14 - left} folders next to its own`);
    }
  });
  // A picture of what the learner knows has to follow the tree: a `viz js` drawing with the levels
  // typed in went stale silently (#282). viz skillmap and ctx.skills() read topic.json as it stands.
  await test('viz skillmap: the skill tree with its live levels, a square per skill linking to it; ctx.skills() in viz js; a level change redraws it; viz-check draws it', async () => {
    const tj = path.join(HOME, 'topics/demo/topic.json'), orig = fs.readFileSync(tj, 'utf8');
    const pg = path.join(HOME, 'topics/demo/pages/zz-skillmap.md');
    fs.writeFileSync(pg, ['# ZZ skill map', '', '```viz skillmap', '{ caption: "SKMCAP" }', '```', '', '```viz skillmap', '{ chapters: ["4"] }', '```', '',
      '```viz js', 'const s = ctx.skills(); s[0].children.length = 0;   // a copy: cutting it changes nothing for the next drawing',
      'el.append(ctx.h("pre", { id: "zz-skills", text: JSON.stringify({ n: ctx.skills().length, ch: ctx.skills().map(c => c.id + ":" + c.short + ":" + c.level.toFixed(2)), leaf: ctx.skills()[0].children[0], target: ctx.target() }) }));', '```'].join('\n'));
    try {
      const chk = spawnSync(process.execPath, [BIN, 'check', 'demo'], { env: ENV, encoding: 'utf8' });
      assert(!/skillmap/.test(chk.stdout + chk.stderr), 'check knows the block: ' + chk.stdout + chk.stderr);
      await page.nav(`${BASE}/#/demo/wiki/page/zz-skillmap`, 1200);
      const M = `document.querySelectorAll('.page-md .viz-skillmap')`;
      const r = await page.waitFor(`(() => { const [a, b] = ${M}; if (!a?.querySelector('.skm-row') || !document.querySelector('#zz-skills')) return null;
        const rows = [...a.querySelectorAll('.skm-row')], x = e => Math.round(e.getBoundingClientRect().left);
        return { err: !!document.querySelector('.page-md .viz-err-msg'), rows: rows.map(r => r.querySelector('.skm-ch').textContent + '=' + [...r.querySelectorAll('.skm-sq')].map(q => q.className.match(/l\\d/)[0]).join('') + '/' + r.querySelector('.skm-avg').textContent),
          firstX: new Set(rows.map(r => x(r.querySelector('.skm-sq')))).size, sq: (s => ({ href: s.getAttribute('href'), ref: s.dataset.ref, id: s.dataset.id, label: s.getAttribute('aria-label') }))(rows[0].querySelector('.skm-sq')),
          none: rows.filter(r => r.classList.contains('skm-none')).length, target: a.querySelector('.skm-target')?.textContent, cap: a.querySelector('.viz-caption')?.textContent.trim(),
          only: [...b.querySelectorAll('.skm-row .skm-id')].map(e => e.textContent).join(), js: JSON.parse(document.querySelector('#zz-skills').textContent) }; })()`, { timeout: 5000 });
      assert(!r.err, 'no error box');
      assert(r.rows.join('|') === '1 Tokenization=l2l1l0/1|3 Next-token prediction=l3l4l0/2.3|4 Attention=l2l1l0l0/0.8|6 Pretraining=l3l5l0/2.7', 'rows from the tree: ' + r.rows.join('|'));
      assert(r.firstX === 1 && r.none === 0, 'every row starts at the same x: ' + JSON.stringify(r));
      assert(r.sq.href === '#/demo/wiki/skill/1.1' && r.sq.ref === 'skill' && r.sq.id === '1.1' && /^1\.1 Tokens, IDs & vocabulary: level 2/.test(r.sq.label), 'a square is a skill link: ' + JSON.stringify(r.sq));
      assert(r.target === 'target 4' && r.cap === 'SKMCAP' && r.only === '4', 'key, caption, chapters: ' + JSON.stringify(r));
      assert(r.js.n === 4 && r.js.ch[0] === '1:Tokenization:1.00' && r.js.leaf.id === '1.1' && r.js.leaf.level === 2 && r.js.target === 4, 'ctx.skills(): ' + JSON.stringify(r.js));
      await page.shot('viz-skillmap');
      // a level changes in topic.json: the page draws the new one, nothing typed in to update
      const m = JSON.parse(orig); m.skills[0].children[2].level = 4; fs.writeFileSync(tj, JSON.stringify(m, null, 2));
      const after = await page.waitFor(`(() => { const r = document.querySelector('.page-md .viz-skillmap .skm-row'); const t = [...r.querySelectorAll('.skm-sq')].map(q => q.className.match(/l\\d/)[0]).join('') + '/' + r.querySelector('.skm-avg').textContent; return t === 'l2l1l4/2.3' ? t : null; })()`, { timeout: 5000 });
      assert(after, 'redrawn with the new level');
      // in a lesson too: the conversation is not redrawn for a level, the map in it is (refreshSkillmaps)
      post('demo', 'Where you stand:\n\n```viz skillmap\n{ chapters: ["1"] }\n```\n\nSKMLESSON.');
      await page.nav(`${BASE}/#/demo/learn`, 1200);
      const inLesson = `(() => { const r = [...document.querySelectorAll('#thread .viz-skillmap .skm-row')].pop(); return r ? [...r.querySelectorAll('.skm-sq')].map(q => q.className.match(/l\\d/)[0]).join('') : null; })()`;
      assert(await page.waitFor(`${inLesson} === 'l2l1l4'`, { timeout: 5000 }), 'the lesson map: ' + await page.eval(inLesson));
      m.skills[0].children[2].level = 5; fs.writeFileSync(tj, JSON.stringify(m, null, 2));
      assert(await page.waitFor(`${inLesson} === 'l2l1l5'`, { timeout: 5000 }), 'the lesson map follows a level: ' + await page.eval(inLesson));
      await page.nav(`${BASE}/#/demo/wiki/page/zz-skillmap`, 1200);
      await page.waitFor(`!!document.querySelector('.page-md .viz-skillmap .skm-sq[data-id="1.2"]')`, { timeout: 5000 });
      // the click opens the skill's page
      await page.eval(`document.querySelector('.page-md .viz-skillmap .skm-sq[data-id="1.2"]').click()`);
      assert(await page.waitFor(`location.hash.endsWith('/wiki/skill/1.2')`, { timeout: 3000 }), 'a click opens the skill');
      // viz-check draws it from the topic's tree (and a skill map without a topic says so instead of failing)
      const vc = spawnSync(process.execPath, [BIN, 'viz-check', 'demo', pg], { env: ENV, encoding: 'utf8' });
      assert(/#1 viz skillmap \(line 3\): ok/.test(vc.stdout) && !/Error/.test(vc.stdout), 'viz-check: ' + vc.stdout + vc.stderr);
    } finally { fs.writeFileSync(tj, orig); fs.rmSync(pg, { force: true }); }
  });
  await test('post refuses a message that ends with a question outside :::question (--force for a rhetorical one)', async () => {
    const n = lastTutor('cells').id;
    const err = (() => { try { post('cells', 'Here is the plan.\n\nShall I start with step 1?'); return ''; } catch (e) { return String(e.stderr); } })();
    assert(/not posted: the message ends with a question outside a :::question block/.test(err) && lastTutor('cells').id === n, err);
    execFileSync(process.execPath, [BIN, 'post', '--topic', 'cells', '--force'], { env: ENV, stdio: 'pipe', input: 'Who knew?', encoding: 'utf8' });
    post('cells', 'Plan.\n\n:::question\nShall I start with step 1?\n:::');
    assert(lastTutor('cells').question && lastTutor('cells').id !== n, 'question posts');
  });
  await test('the conversation moves only right after the learner sends: the first reply to their send is shown from its beginning; a reply they did not wait for, a second one, or one after they scrolled waits behind the pill', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    const top = () => page.eval(`(() => { const sc = document.querySelector('#threadScroll'), t = sc.getBoundingClientRect().top;
      const n = [...document.querySelectorAll('#thread > [id]')].find(n => n.getBoundingClientRect().bottom > t + 1); return { id: n.id, off: Math.round(n.getBoundingClientRect().top - t) }; })()`);
    const still = async (a, what) => { await sleep(1500); const b = await top(); assert(b.id === a.id && Math.abs(b.off - a.off) <= 1, `${what} moved the view: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
      assert(await page.eval(`!!document.querySelector('.newpill')`), `${what}: no "New message" pill`); };
    const long = name => [`Start of ${name}.`, ...Array.from({ length: 80 }, (_, i) => `\nParagraph ${i + 1} of ${name}.`)].join('\n');
    const atStart = id => page.waitFor(`(() => { const sc = document.querySelector('#threadScroll'), n = document.querySelector('[id="m-${id}"]');
      if (!n) return null; const d = n.getBoundingClientRect().top - sc.getBoundingClientRect().top; return Math.abs(d) < 60 ? d : null; })()`, { timeout: 5000 });
    const sendIt = async text => {
      await page.click('#composer .mode-ask'); await page.click('#askBox'); await page.type(text);
      await page.click('#composer .send-btn');
      await until(() => journal().find(e => e.role === 'user' && e.text === text), 'sent: ' + text);
      await sleep(400);
    };
    // 1. at the bottom, nothing sent: a tutor message appears below; the view stays, the pill says so
    await page.eval(`(() => { const sc = document.querySelector('#threadScroll'); sc.scrollTop = sc.scrollHeight; })()`);
    await sleep(300);
    let a = await top();
    post('demo', long('an unprompted message'));
    await page.waitFor(`/an unprompted message/.test(document.querySelector('#thread').innerText)`, { timeout: 5000 });
    await still(a, 'a message the learner was not waiting for');
    // 2. their own send: its reply is shown from its beginning, not the bottom
    await sendIt('scroll probe one FAKE-NOREPLY');
    post('demo', long('the awaited reply'));
    assert(await atStart(lastTutor('demo').id) !== null, 'the awaited reply was not shown from its start');
    assert(await page.eval(`(() => { const sc = document.querySelector('#threadScroll'); return sc.scrollHeight - sc.scrollTop - sc.clientHeight > 200; })()`), 'scrolled to the bottom instead');
    await sleep(1200);   // (the smooth scroll ends)
    // 3. a second message after it: the learner is reading the first, nothing moves
    a = await top();
    post('demo', long('a follow-up'));
    await page.waitFor(`/a follow-up/.test(document.querySelector('#thread').innerText)`, { timeout: 5000 });
    await still(a, 'a second message');
    // 4. sent, then scrolled to read something else before the reply came: it waits behind the pill
    await sendIt('scroll probe two FAKE-NOREPLY');
    await sleep(1200);
    const r = await page.eval(`(() => { const b = document.querySelector('#threadScroll').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
    await page.mouse('mouseWheel', r[0], r[1], { deltaX: 0, deltaY: -600 });
    await sleep(600);
    a = await top();
    post('demo', long('a reply after a scroll'));
    await page.waitFor(`/a reply after a scroll/.test(document.querySelector('#thread').innerText)`, { timeout: 5000 });
    await still(a, 'a reply after the learner scrolled');
  });
  await test('bookkeeping never moves the conversation: grade, level, note, term at the bottom; growth, folds and new lines above and below', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 1200);
    // (what is held is the text being read: the paragraph at the top edge, when its message began above it. The
    // message's own top may move by a pixel or two when something in it, out of sight, is drawn again.)
    const place = (id, k = null) => page.eval(`(() => { const sc = document.querySelector('#threadScroll'), top = sc.getBoundingClientRect().top;
      const n = ${id ? `document.getElementById(${JSON.stringify(id)})` : `[...document.querySelectorAll('#thread > [id]')].find(n => n.getBoundingClientRect().bottom > top + 1)`};
      const parts = [...n?.querySelectorAll(':scope > .msg-body > *') || []], k = ${k} ?? (n && n.getBoundingClientRect().top < top ? parts.findIndex(p => p.getBoundingClientRect().bottom > top) : -1);
      return n && { id: n.id, k, off: Math.round((parts[k] || n).getBoundingClientRect().top - top), msgTop: Math.round(n.getBoundingClientRect().top - top), st: Math.round(sc.scrollTop), gap: Math.round(sc.scrollHeight - sc.scrollTop - sc.clientHeight) }; })()`);
    const same = (a, b, what) => assert(b && Math.abs(b.off - a.off) <= 1, `${what} moved the text: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
    // 1. at the bottom, where a reply was just read: the tutor's bookkeeping lands below, nothing moves
    await page.eval(`(() => { const sc = document.querySelector('#threadScroll'); sc.scrollTop = sc.scrollHeight; })()`);
    await sleep(400);
    const a = await place();
    assert(a.gap < 2, 'not at the bottom: ' + JSON.stringify(a));
    await page.eval(`window.__probe = [...document.querySelectorAll('#thread .msg-tutor')].at(-1)`);
    learn('level', 'demo', '4.2', '1', 'scroll test');
    learn('note', 'review', '--topic', 'demo', '--skill', '4.2', 'scroll test note');
    learn('term', 'add', 'demo', 'scroll probe', '--short', 'A term added by the scroll test.');
    // (the latest answer, named: the learner's asks of an earlier test came after it)
    const lastAnswer = journal().filter(e => e.role === 'user' && e.kind === 'answer').at(-1).id;
    execFileSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--grade', 'partial', '--grade-of', lastAnswer, '--note', 'scroll test'], { env: ENV, encoding: 'utf8' });
    await page.waitFor(`[...document.querySelectorAll('#thread .sysline')].some(x => /scroll test/.test(x.textContent))`);
    await sleep(1200);   // the topic-file broadcasts arrive and settle
    const b = await place(a.id, a.k);
    same(a, b, 'bookkeeping at the bottom');
    assert(Math.abs(b.st - a.st) <= 1 && b.gap > 10, `scrolled to the new line: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
    assert(await page.eval(`window.__probe.isConnected`), 'the conversation was redrawn instead of updated in place');
    assert(!await page.eval(`document.querySelector('.newpill')`), 'bookkeeping showed the "New message" pill');
    // 2. reading in the middle: something above the window grows (an image loading) or folds (tagged as app talk)
    await page.eval(`(() => { const sc = document.querySelector('#threadScroll'); sc.scrollTop = Math.round(sc.scrollHeight / 2); })()`);
    await sleep(400);
    const c = await place();
    await page.eval(`(() => { const top = document.querySelector('#threadScroll').getBoundingClientRect().top;
      const b = [...document.querySelectorAll('#thread .msg-body')].filter(x => x.getBoundingClientRect().bottom < top - 10).at(-1);
      b.append(Object.assign(document.createElement('div'), { className: 'grow-probe', style: 'height: 300px' })); })()`);
    await sleep(300);
    const d = await place(c.id, c.k);
    same(c, d, 'content growing above');
    assert(d.st >= c.st + 295, 'scrollTop did not follow the growth: ' + JSON.stringify([c, d]));
    await page.eval(`document.querySelector('.grow-probe').remove()`);
    await sleep(300);
    same(c, await place(c.id, c.k), 'content shrinking above');
    const above = await page.eval(`(() => { const top = document.querySelector('#threadScroll').getBoundingClientRect().top;
      return [...document.querySelectorAll('#thread .msg-tutor')].filter(m => m.getBoundingClientRect().bottom < top - 10).at(-1).dataset.id; })()`);
    learn('meta', 'demo', above);
    await page.waitFor(`document.querySelector('[id="m-${above}"].msg-meta.folded')`);
    await sleep(300);
    same(c, await place(c.id, c.k), 'an entry above folding');
    learn('meta', 'demo', above, '--off');
    await page.waitFor(`document.querySelector('[id="m-${above}"]:not(.msg-meta) .msg-body')`);
    await sleep(300);
    same(c, await place(c.id, c.k), 'an entry above unfolding');
    // 3. a level change below the window: no move, no pill
    learn('level', 'demo', '4.2', '1', 'scroll test again');
    await page.waitFor(`[...document.querySelectorAll('#thread .sysline')].some(x => /scroll test again/.test(x.textContent))`);
    await sleep(800);
    same(c, await place(c.id, c.k), 'a level change below');
    assert(!await page.eval(`document.querySelector('.newpill')`), 'a level change showed the "New message" pill');
  });
  await test('bin/learn meta tags an old exchange (append-only): folded in the thread, out of msgs --skill, the skill and session pages, stats, resume; --off undoes it', async () => {
    const file = path.join(HOME, 'topics/demo/journal/2026-01-08.jsonl'), before = fs.readFileSync(file, 'utf8');
    assert(/^2026-01-08\.13 \[4\.4\]/m.test(learn('msgs', 'demo', '--skill', '4.4')), 'not listed before');
    const yours = async () => { await page.nav(`${BASE}/#/demo/notebook/progress`, 900); return Number(await page.waitFor(`[...document.querySelectorAll('.tile')].find(t => /Your messages/.test(t.textContent))?.querySelector('.tile-value span')?.textContent`)); };
    const skillLists = async () => { await page.nav(`${BASE}/#/demo/wiki/skill/4.4`, 900); return page.eval(`[...document.querySelectorAll('.sheet .msgline-id')].some(x => /#13$/.test(x.textContent))`); };
    const n0 = await yours();
    assert(await skillLists(), 'skill page does not list it before');
    const out = learn('meta', 'demo', '2026-01-08.12', '2026-01-08.13');
    assert(/tagged 2026-01-08\.12 \[ask\]/.test(out) && /tagged 2026-01-08\.13 \[tutor\]/.test(out), out);
    assert(fs.readFileSync(file, 'utf8') === before, 'an old journal file was rewritten');
    const tag = journal().at(-1);
    assert(tag.kind === 'tag' && tag.tag === 'meta' && tag.ids.join() === '2026-01-08.12,2026-01-08.13', JSON.stringify(tag));
    assert(/already tagged/.test(learn('meta', 'demo', '2026-01-08.13')), 'tagging twice appends again');
    assert(/is a grade entry/.test((() => { try { learn('meta', 'demo', '2026-01-08.4'); return ''; } catch (e) { return String(e.stderr); } })()), 'tagged a grade');
    assert(!/2026-01-08\.13/.test(learn('msgs', 'demo', '--skill', '4.4')), 'msgs --skill still lists it');
    assert(!/2026-01-08\.1[23] \[/.test(learn('resume', 'demo')), 'resume still shows it');
    assert(/^2026-01-08\.13 \[tutor, app talk\]/m.test(learn('recent', '2000', '--topic', 'demo'))   // (all of it: later tests add messages)
       && /\(app talk\)/.test(learn('show', '2026-01-08.13')), 'recent/show do not mark it');
    assert(!/KV cache last time/.test(learn('grep', 'KV cache', '--topic', 'demo')), 'grep finds it');
    assert(await yours() === n0 - 1, 'stats still count the tagged ask');
    assert(!await skillLists(), 'the skill page lists it');
    await page.nav(`${BASE}/#/demo/wiki/session/2026-01-08`, 900);
    const sess = await page.eval(`({ has: !!document.querySelector('.sheet [data-id="2026-01-08.13"]'), note: /2 messages about the app not shown/.test(document.querySelector('.sheet').innerText) })`);
    assert(!sess.has && sess.note, 'session page: ' + JSON.stringify(sess));
    // (the earlier of the two: the thread draws back to the message asked for, and how many entries
    // the tests before this one added decides whether a page boundary falls between the two)
    await page.nav(`${BASE}/#/demo/learn/m/2026-01-08.12`, 1500);
    const t = await page.eval(`(() => { const n = document.querySelector('[id="m-2026-01-08.13"]'), q = document.querySelector('[id="m-2026-01-08.12"]');
      return { folded: n.matches('.msg-meta.folded') && q.matches('.msg-meta.folded'), body: !!n.querySelector('.msg-body'), preview: n.querySelector('.meta-preview')?.textContent || '' }; })()`);
    assert(t.folded && !t.body && /^Short version/.test(t.preview), 'thread: ' + JSON.stringify(t));
    await page.click('[id="m-2026-01-08.13"] .meta-fold');
    assert(await page.eval(`!!document.querySelector('[id="m-2026-01-08.13"].msg-meta:not(.folded) .msg-body')`), 'does not unfold');
    await page.shot('meta-folded');
    learn('meta', 'demo', '2026-01-08.12', '2026-01-08.13', '--off');
    assert(/^2026-01-08\.13 \[4\.4\]/m.test(learn('msgs', 'demo', '--skill', '4.4')), '--off did not bring it back');
    await page.waitFor(`document.querySelector('[id="m-2026-01-08.13"]:not(.msg-meta) .msg-body')`);
  });
  await test('other courses in the glossary: a switch, off by default, adds their terms labelled with their course (and this course\'s twin of a shared word); in the wiki a click opens that course\'s page, in the side panel a card of it', async () => {
    const gf = path.join(HOME, 'topics/cells/glossary.md'), g0 = fs.readFileSync(gf, 'utf8'), tpf = path.join(HOME, 'topics/cells/terms/organelle.md');
    fs.writeFileSync(gf, g0.trimEnd() + '\n\n## softmax\nskill: 1.1\nIn the cells course, a made-up twin of the demo word.\n');
    try {
      // (a term page there, written before the app first asks for their terms: it keeps them a minute)
      fs.mkdirSync(path.dirname(tpf), { recursive: true });
      fs.writeFileSync(tpf, '# organelle\n\nA made-up page: what an organelle is, in a few words.\n');
      await until(async () => (await api('/api/glossaries')).find(c => c.slug === 'cells').terms.find(t => t.term === 'organelle')?.pageLead === 'A made-up page: what an organelle is, in a few words.', 'its page served');
      await until(async () => (await api('/api/glossaries')).find(c => c.slug === 'cells').terms.some(t => t.term === 'softmax'), 'served');
      await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
      const rows = () => page.eval(`[...document.querySelectorAll('.gl-row')].map(r => ({ name: [...r.querySelector('.gl-name').childNodes].find(n => n.nodeType === 3)?.textContent, other: r.classList.contains('gl-other'), course: r.querySelector('.gl-course')?.textContent || '' }))`);
      let r = await rows();
      assert(r.length > 10 && !r.some(x => x.other || x.course) && await page.eval(`document.querySelector('.gl-others')?.classList.contains('on')`) === false, 'off by default: ' + JSON.stringify({ n: r.length, btn: await page.eval(`document.querySelector('.gl-others')?.outerHTML || null`), on: r.filter(x => x.other || x.course) }));
      await page.click('.gl-others', 600);
      // (cells' terms, as many as earlier tests left there; an earlier test may also have made a third course)
      const cells = (await api('/api/glossaries')).find(c => c.slug === 'cells').terms.map(t => t.term).sort(), N = cells.length;
      const CELLS = `[...document.querySelectorAll('.gl-row.gl-other')].filter(r => /Cell biology/.test(r.querySelector('.gl-course')?.textContent)).length === ${N}`;
      await page.waitFor(CELLS, { timeout: 4000 });
      r = await rows();
      const theirs = r.filter(x => x.other && x.course === 'Cell biology (demo)'), soft = r.filter(x => x.name === 'softmax');
      assert(cells.includes('softmax') && cells.includes('organelle') && theirs.map(x => x.name).sort().join() === cells.join() && theirs.every(x => x.course === 'Cell biology (demo)'), 'their terms, labelled: ' + JSON.stringify(theirs));
      assert(soft.length === 2 && soft.some(x => !x.other && x.course === 'How LLMs work (demo)'), 'the shared word, both labelled: ' + JSON.stringify(soft));
      assert(r.filter(x => !x.other && x.course).length === 1 || r.filter(x => x.other && x.course !== 'Cell biology (demo)').some(x => r.some(y => !y.other && y.name === x.name)), 'only a shared word gets this course\'s label');
      await page.shot('glossary-other-courses');
      const DOCK = `document.querySelector('#dock .gl-others.on') && [...document.querySelectorAll('#dock .gl-item.gl-other')].filter(r => /Cell biology/.test(r.querySelector('.gl-course')?.textContent)).length === ${N}`;
      assert(await page.waitFor(DOCK, { timeout: 3000 }), 'the side panel\'s glossary did not follow');
      // the side panel has the same switch (one setting) and shows a card of the other course's term
      await page.nav(`${BASE}/#/demo/learn`, 900);
      await page.eval(`(async () => { const p = await import('/js/panels.js'); localStorage.setItem('learn:dockTab', '"glossary"'); p.renderDock(); })()`);
      await page.waitFor(DOCK, { timeout: 4000 });
      await page.eval(`[...document.querySelectorAll('#dock .gl-item.gl-other')].find(b => /organelle/.test(b.textContent)).click()`);
      await page.waitFor(`document.querySelector('#dock .title-block h2')?.textContent === 'organelle' && /A specialised structure/.test(document.querySelector('#dock').innerText) && /Cell biology/.test(document.querySelector('#dock .title-block .gl-course').textContent)`, { timeout: 3000 });
      await page.shot('glossary-other-course-card');
      await page.click('#dock .title-block .term-read', 600);
      await page.waitFor(`location.hash === '#/cells/wiki/term/organelle' && document.querySelector('#center .title-block h2')?.textContent === 'organelle'`, { timeout: 4000 });
      // in the wiki a click on their term opens it in its course
      await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
      await page.waitFor(CELLS, { timeout: 4000 });
      await page.eval(`[...document.querySelectorAll('.gl-row.gl-other .gl-name')].find(b => /cell membrane/.test(b.textContent)).click()`);
      await page.waitFor(`location.hash === '#/cells/wiki/term/cell%20membrane'`, { timeout: 4000 });
      // the wiki's term pages too: theirs after this course's, labelled, opening in their course; off, they go
      await page.nav(`${BASE}/#/demo/wiki/pages`, 900);
      const OTHER_PAGE = `[...document.querySelectorAll('.term-pages .page-row.gl-other')].find(r => /organelle/.test(r.innerText) && /Cell biology/.test(r.querySelector('.gl-course')?.textContent) && /A made-up page/.test(r.querySelector('.page-sum').textContent))`;
      await page.waitFor(`document.querySelector('.term-pages')?.parentElement.querySelector('.gl-others.on') && ${OTHER_PAGE}`, { timeout: 4000 });
      const tpRows = await page.eval(`[...document.querySelectorAll('.term-pages > *')].map(r => r.classList.contains('gl-letter') ? '|' + r.textContent : r.classList.contains('gl-other') ? 'other' : 'own')`);
      assert(tpRows[0] === 'own' && tpRows.indexOf('|Other courses') > 0 && tpRows.slice(tpRows.indexOf('|Other courses') + 1).every(x => x === 'other'), 'this course\'s term pages first, then theirs: ' + tpRows);
      await page.shot('term-pages-other-courses');
      await page.eval(`${OTHER_PAGE}.click()`);
      await page.waitFor(`location.hash === '#/cells/wiki/term/organelle'`, { timeout: 4000 });
      await page.nav(`${BASE}/#/demo/wiki/pages`, 900);
      await page.waitFor(OTHER_PAGE, { timeout: 4000 });
      await page.click('.group-h .gl-others', 300);
      await page.waitFor(`!document.querySelector('.term-pages .gl-other') && !document.querySelector('.term-pages .gl-letter') && !document.querySelector('.gl-others.on')`, { timeout: 3000 });
    } finally {
      fs.rmSync(tpf, { force: true });
      fs.writeFileSync(gf, g0);
      await page.eval(`localStorage.removeItem('learn:glossaryOthers')`).catch(() => {});
      await page.nav(`${BASE}/#/demo/learn`, 900);
    }
  });
  await test('glossary sort: newest first by first mention, remembered, in wiki and dock', async () => {
    await page.eval(`localStorage.removeItem('learn:glossarySort')`);
    await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
    await page.waitFor(`document.querySelectorAll('.gl-row').length > 10`);
    await page.mouse('mouseMoved', 2, 2); await sleep(300);   // no hover card left over from where the pointer last was
    assert(await page.eval(`document.querySelector('.sheet .gl-sort button.on')?.dataset.sort`) === 'alpha', 'default is A–Z');
    await page.click('.sheet .gl-sort [data-sort="new"]');
    const order = `(async () => { const { termEntry, introOf } = await import('/js/panels.js');
      const names = [...document.querySelectorAll(SEL)].map(b => [...b.childNodes].find(n => n.nodeType === 3).textContent.trim());
      return { names, ts: names.map(n => introOf(termEntry(n))?.ts || ''), heads: [...document.querySelectorAll(HEAD)].map(x => x.textContent) }; })()`;
    const check = r => {
      const dated = r.ts.filter(Boolean);
      assert(dated.length > 10 && dated.every((t, i) => !i || t <= dated[i - 1]), 'not newest first: ' + JSON.stringify(r.names.map((n, i) => n + ' ' + r.ts[i])));
      assert(r.ts.findIndex(t => !t) < 0 || r.ts.slice(r.ts.findIndex(t => !t)).every(t => !t), 'undated terms not last');
      assert(r.heads.length > 1 && r.heads.every(x => x.length > 1), 'date sections: ' + r.heads);
    };
    const wiki = await page.eval(order.replace('SEL', `'.sheet .gl-row .gl-name'`).replace('HEAD', `'.sheet .gl-letter'`));
    check(wiki);
    await page.shot('glossary-newest');
    assert(await page.eval(`localStorage['learn:glossarySort']`) === '"new"', 'not remembered');
    await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
    assert(await page.eval(`document.querySelector('.sheet .gl-sort button.on')?.dataset.sort`) === 'new', 'not restored after reload');
    const dock = await page.eval(order.replace('SEL', `'#dock .gl-item .gl-term'`).replace('HEAD', `'#dock .gl-letter'`));
    check(dock);
    assert(dock.names.join() === wiki.names.join(), 'dock and wiki order differ');
    await page.click('.sheet .gl-sort [data-sort="alpha"]');
    assert(await page.eval(`document.querySelector('.sheet .gl-letter').textContent`) === 'A', 'back to A–Z');
  });
  await test('glossary filter: ranked by where it matches (name start, inside the name, description), a typo finds the term; wiki and dock', async () => {
    await page.eval(`localStorage.removeItem('learn:glossarySort')`);
    await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
    await page.waitFor(`document.querySelectorAll('.gl-row').length > 10`);
    const filter = (box, q, SEL, HEAD) => page.eval(`(() => { const i = document.querySelector('${box}'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input'));
      return { names: [...document.querySelectorAll('${SEL}')].map(b => [...b.childNodes].find(n => n.nodeType === 3).textContent.trim()), heads: [...document.querySelectorAll('${HEAD}')].map(x => x.textContent) }; })()`);
    for (const [where, box, SEL, HEAD] of [['wiki', '.sheet input[type=search]', '.sheet .gl-row .gl-name', '.sheet .gl-letter'], ['dock', '#dock .dock-search input', '#dock .gl-item .gl-term', '#dock .gl-letter']]) {
      const r = await filter(box, 'token', SEL, HEAD);
      assert(r.names.slice(0, 3).join() === 'token,tokenizer,special tokens', `${where}: "token" should list token, tokenizer, special tokens first (A–Z put a description match first): ${r.names}`);
      assert(r.heads.join('|') === 'Name starts with it|In the name|In the description' && r.names.indexOf('vocabulary') > 2, `${where}: tiers as sections, description matches last: ${r.heads} / ${r.names}`);
      const typo = await filter(box, 'sofmax', SEL, HEAD);
      assert(typo.names.join() === 'softmax' && typo.heads.join() === 'Similar spelling', `${where}: a typo finds the term: ${JSON.stringify(typo)}`);
      const alias = await filter(box, 'byte', SEL, HEAD);
      assert(alias.names[0] === 'BPE', `${where}: an alias counts as a name: ${alias.names}`);
      assert((await filter(box, 'zzzz', SEL, HEAD)).names.length === 0 && await page.eval(`!!document.querySelector('${where === 'wiki' ? '.sheet' : '#dock'} .empty-row')`), `${where}: no match says so`);
      if (where === 'wiki') { await filter(box, 'token', SEL, HEAD); await page.shot('glossary-filter'); }
      const all = await filter(box, '', SEL, HEAD);
      assert(all.heads[0] === 'A' && all.names.length > 10, `${where}: an empty filter is the A–Z list again`);
    }
  });
  await test('core or context (#245): term add --context and term set mark a term; the glossary tags it, shows no level for it and filters by it (remembered); its card says so without a level; check warns about another role', async () => {
    const file = path.join(HOME, 'topics/demo/glossary.md'), was = fs.readFileSync(file, 'utf8');
    try {
      assert(/"softmax" is now context/.test(learn('term', 'set', 'demo', 'soft-max', '--context')), 'term set by an alias');
      assert(/is already context/.test(learn('term', 'set', 'demo', 'softmax', '--context')), 'set twice');
      assert(/added "gating unit" to demo\/glossary\.md as context/.test(learn('term', 'add', 'demo', 'gating unit', '--short', 'A part named in passing.', '--skill', '3.2', '--context')), 'term add --context');
      const after = fs.readFileSync(file, 'utf8');
      assert(after.split('\n').length === was.split('\n').length + 6, 'term set adds one line and term add its entry, nothing else moves: ' + (after.split('\n').length - was.split('\n').length));
      assert(/^## softmax\naliases: soft-max\nskill: 3\.2, 4\.1\nsee: [^\n]+\nrefs: [^\n]+\nrole: context\n/m.test(after), 'the role line goes at the end of the metadata: ' + after.slice(after.indexOf('## softmax'), after.indexOf('## softmax') + 200));
      assert(/^role: context$/m.test(learn('term', 'show', 'demo', 'softmax')), 'term show says it');
      assert(/^demo: ok$/m.test(learn('check', 'demo')), 'check is clean with role lines');
      assert(/, 2 of them context;/.test(learn('resume', 'demo')), 'resume counts them');
      const g = (await api('/api/topic/demo')).glossary;
      assert(g.find(x => x.term === 'softmax').role === 'context' && g.find(x => x.term === 'token').role === null && /^A way to build/.test(g.find(x => x.term === 'BPE').short), 'served: ' + JSON.stringify(g.find(x => x.term === 'softmax')));
      await page.eval(`localStorage.removeItem('learn:glossaryRole'); localStorage.removeItem('learn:glossarySort'); localStorage.removeItem('learn:glossaryOthers')`);
      await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
      await page.waitFor(`document.querySelectorAll('.sheet .gl-row').length > 10 && document.querySelector('.sheet .gl-role')`, { timeout: 4000 });
      const rows = () => page.eval(`[...document.querySelectorAll('.sheet .gl-row .gl-name')].map(b => ({ name: [...b.childNodes].find(n => n.nodeType === 3).textContent.trim(), ctx: !!b.querySelector('.gl-ctx'), lv: b.querySelector('.lv')?.className, dash: !!b.querySelector('.lv.lv-ctx') }))`);
      let r = await rows();
      const sm = r.find(x => x.name === 'softmax'), tok = r.find(x => x.name === 'token');
      assert(sm?.ctx && sm.dash && tok && !tok.ctx && !tok.dash && /\bl\d\b/.test(tok.lv), 'tagged, a dash for the level: ' + JSON.stringify([sm, tok]));
      assert(await page.eval(`[...document.querySelectorAll('.sheet .gl-role button')].map(b => b.dataset.role + ':' + b.classList.contains('on') + ':' + (b.querySelector('.count')?.textContent || '')).join()`) === `all:true:,core:false:${r.length - 2},context:false:2`, 'the filter, on All, with counts');
      await page.shot('glossary-context');
      await page.click('.sheet .gl-role [data-role="context"]');
      r = await rows();
      assert(r.map(x => x.name).sort().join() === 'gating unit,softmax' && r.every(x => x.ctx), 'For context: ' + JSON.stringify(r));
      await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
      r = await rows();
      assert(r.length === 2 && await page.eval(`document.querySelector('.sheet .gl-role button.on').dataset.role`) === 'context', 'remembered after a reload');
      await page.click('.sheet .gl-role [data-role="core"]');
      r = await rows();
      assert(r.length > 10 && !r.some(x => x.ctx || x.name === 'softmax'), 'To learn: ' + r.length);
      // the side panel's list is not filtered (it has no control for it), but tags them too
      const dock = await page.eval(`(() => { const i = [...document.querySelectorAll('#dock .gl-item')].find(x => /^softmax/.test(x.querySelector('.gl-term')?.textContent || '')); return i ? { dash: !!i.querySelector('.lv.lv-ctx'), tag: !!i.querySelector('.gl-ctx') } : null; })()`);
      assert(dock?.dash && dock.tag, 'dock: ' + JSON.stringify(dock));
      await page.click('.sheet .gl-role [data-role="all"]');
      // the card: said in words, the skill without a level
      await page.nav(`${BASE}/#/demo/wiki/term/softmax`, 900);
      await page.waitFor(`document.querySelector('.sheet .title-meta')`, { timeout: 3000 });
      const card = await page.eval(`(() => { const m = document.querySelector('.sheet .title-meta'); return { said: m.querySelector('.chip-ctx')?.textContent, lv: m.querySelectorAll('.lv').length, skills: [...m.querySelectorAll('a.chip')].map(a => a.textContent) }; })()`);
      assert(card.said === 'For context, not to learn' && card.lv === 0 && card.skills.length === 2 && /^3\.2 /.test(card.skills[0]), 'card: ' + JSON.stringify(card));
      await page.nav(`${BASE}/#/demo/wiki/term/token`, 900);
      await page.waitFor(`document.querySelector('.sheet .title-meta')`, { timeout: 3000 });
      assert(await page.eval(`!document.querySelector('.sheet .title-meta .chip-ctx') && document.querySelectorAll('.sheet .title-meta .lv').length > 0`), 'a core term keeps its level');
      // back to core: the line goes; a role that is neither is warned about
      assert(/"softmax" is now core/.test(learn('term', 'set', 'demo', 'softmax', '--core')) && !/## softmax\n(?:[a-z]+: [^\n]*\n)*role:/.test(fs.readFileSync(file, 'utf8')), 'term set --core removes the line');
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('## token\n', '## token\nrole: maybe\n'));
      assert(/role: "maybe" is neither core nor context/.test(learn('check', 'demo')), 'check warns about another role');
      assert(/"token" is now core/.test(learn('term', 'set', 'demo', 'token', '--core')) && !/role: maybe/.test(fs.readFileSync(file, 'utf8')), 'term set --core rewrites a stray role');
    } finally { fs.writeFileSync(file, was); await page.eval(`localStorage.removeItem('learn:glossaryRole')`); }
  });
  await test('starred terms (#259): a star on the wiki glossary rows, the term card and its hover card; stored per topic through the server; a Starred filter in both glossaries; the main page lists them; resume and term show name them; the phone', async () => {
    const file = path.join(HOME, 'topics/demo/starred.json');
    const stars = () => { try { return Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).terms).sort().join(); } catch { return ''; } };
    fs.rmSync(file, { force: true });
    try {
      // the server: by an alias, it is the term's star; nonsense is refused
      const r = await api('/api/star', { topic: 'demo', term: 'soft-max', on: true });
      assert(r.term === 'softmax' && r.on && stars() === 'softmax', 'starred by an alias: ' + JSON.stringify(r) + ' / ' + stars());
      let err = ''; try { await api('/api/star', { topic: 'demo', term: 'no such word', on: true }); } catch (e) { err = e.message; }
      assert(/no term "no such word"/.test(err), 'an unknown term is refused: ' + err);
      err = ''; try { await api('/api/star', { topic: 'nope', term: 'token', on: true }); } catch (e) { err = e.message; }
      assert(/unknown topic/.test(err), 'an unknown topic is refused: ' + err);
      assert(Object.keys((await api('/api/topic/demo')).starred).join() === 'softmax', 'served with the topic');
      assert(!(await api('/api/star', { topic: 'demo', term: 'softmax', on: false })).on && stars() === '', 'unstarred');
      // two entries that differ only in capitals: each its own star, unstarring one leaves the other
      { const gl = path.join(HOME, 'topics/demo/glossary.md'), was = fs.readFileSync(gl, 'utf8');
        try {
          fs.appendFileSync(gl, '\n## Softmax\nA capitalised twin, for the test.\n');
          assert((await api('/api/star', { topic: 'demo', term: 'Softmax', on: true })).term === 'Softmax' && stars() === 'Softmax', 'the twin spelled so: ' + stars());
          await api('/api/star', { topic: 'demo', term: 'softmax', on: true });
          assert(stars() === 'Softmax,softmax', 'both: ' + stars());
          await api('/api/star', { topic: 'demo', term: 'softmax', on: false });
          assert(stars() === 'Softmax', 'the other stays: ' + stars());
        } finally { fs.writeFileSync(gl, was); fs.rmSync(file, { force: true }); } }
      // the wiki's glossary: a star on every row; no filter until something is starred, then All | Starred (no context terms here)
      await page.size(1400, 900);
      await page.eval(`localStorage.removeItem('learn:glossaryRole'); localStorage.removeItem('learn:glossarySort'); localStorage.removeItem('learn:glossaryOthers'); localStorage['learn:dockTab'] = '"glossary"'`);
      await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
      await page.waitFor(`document.querySelectorAll('.sheet .gl-row').length > 10`, { timeout: 4000 });
      assert(await page.eval(`!document.querySelector('.sheet .gl-role') && document.querySelectorAll('.sheet .gl-row .star-btn').length === document.querySelectorAll('.sheet .gl-row').length && !document.querySelector('.sheet .star-btn.on')`), 'a star on each row, none on, no filter yet');
      const seg = () => page.eval(`[...document.querySelectorAll('.sheet .gl-role button')].map(b => b.dataset.role + ':' + b.classList.contains('on') + ':' + (b.querySelector('.count')?.textContent || '')).join()`);
      const rowStar = name => `(() => { const r = [...document.querySelectorAll('.sheet .gl-row')].find(r => [...r.querySelector('.gl-name').childNodes].find(n => n.nodeType === 3)?.textContent.trim() === ${JSON.stringify(name)}); return r && r.querySelector('.star-btn'); })()`;
      await page.eval(`${rowStar('softmax')}.id = 'zz-sm-star'`);
      await page.click('#zz-sm-star', 200);
      await until(() => stars() === 'softmax', 'softmax starred from its row: ' + stars(), 4000);
      assert(await seg() === 'all:true:,starred:false:1', 'the first star brings the filter: ' + await seg());
      // the tutor's side
      assert(/## Starred terms: 1, starred by the learner[^\n]*\nsoftmax\nWhen a review/.test(learn('resume', 'demo')), 'resume names them: ' + learn('resume', 'demo').match(/## Starred[^]*?\n\n/)?.[0]);
      assert(/^starred by the learner on \d{4}-\d{2}-\d{2}/m.test(learn('term', 'show', 'demo', 'softmax')) && !/starred by/.test(learn('term', 'show', 'demo', 'token')), 'term show says it');
      assert(/^demo: ok$/m.test(learn('check', 'demo')), 'check is clean with a starred.json');
      // a star put on in place: nothing redrawn (the row stays the same element), saved, counted
      await page.eval(`${rowStar('token')}.closest('.gl-row').id = 'zz-tok'; ${rowStar('token')}.id = 'zz-tok-star'`);
      await page.click('#zz-tok-star', 200);
      await until(() => stars() === 'softmax,token', 'token starred: ' + stars(), 4000);
      await sleep(600);   // (the live update of the file comes back: this window's own star redraws nothing)
      assert(await page.eval(`!!document.querySelector('#zz-tok') && document.querySelector('#zz-tok-star').classList.contains('on') && document.querySelector('#zz-tok-star').getAttribute('aria-pressed') === 'true'`), 'the row was not redrawn, its star is on');
      assert(await seg() === 'all:true:,starred:false:2', 'the count follows: ' + await seg());
      await page.shot('glossary-starred-rows');
      await page.click('.sheet .gl-role [data-role="starred"]');
      const names = () => page.eval(`[...document.querySelectorAll('.sheet .gl-row .gl-name')].map(b => [...b.childNodes].find(n => n.nodeType === 3).textContent.trim()).sort().join()`);
      assert(await names() === 'softmax,token', 'Starred: ' + await names());
      await page.shot('glossary-starred');
      // a filter typed that no starred term matches: says so, with the way back to all
      await page.eval(`(() => { const i = document.querySelector('.sheet input[type=search]'); i.value = 'vocab'; i.dispatchEvent(new Event('input')); })()`);
      assert(await page.eval(`/No starred term matches/.test(document.querySelector('.sheet .empty-row')?.textContent || '')`), 'no starred match says so');
      await page.click('.sheet .empty-row button');
      assert((await names()).split(',').includes('vocabulary') && await seg() === 'all:true:,starred:false:2', 'Show all terms: ' + await names() + ' ' + await seg());
      await page.click('.sheet .gl-role [data-role="starred"]');
      // the side panel: the star filter (the same setting), the starred ones marked
      if (!await page.eval(`document.body.classList.contains('dock-open')`)) await page.click('#dockBtn');
      await page.waitFor(`document.querySelector('#dock .gl-star-filter')`, { timeout: 3000 });
      const dock = () => page.eval(`({ on: document.querySelector('#dock .gl-star-filter').classList.contains('on'), n: (document.querySelector('#dock .gl-star-filter').title.match(/\\d+/) || [])[0], items: [...document.querySelectorAll('#dock .gl-item')].map(i => i.dataset.term + (i.classList.contains('starred') ? '*' : '')).sort().join(), shown: [...document.querySelectorAll('#dock .gl-item .gl-star')].filter(s => s.offsetParent).length })`);
      let d = await dock();
      assert(d.on && d.n === '2' && d.items === 'softmax*,token*' && d.shown === 2, 'dock, Starred: ' + JSON.stringify(d));
      // the filter box keeps room to type in: one line at the panel's usual width, the controls under it at its narrowest
      const box = () => page.eval(`(() => { const bar = document.querySelector('#dock .dock-search'), i = bar.querySelector('input').getBoundingClientRect(), b = bar.getBoundingClientRect(); return { input: Math.round(i.width), h: Math.round(b.height), over: [...bar.children].some(c => c.getBoundingClientRect().right > b.right + 1) }; })()`);
      let bx = await box();
      assert(bx.input >= 90 && bx.h < 60 && !bx.over, 'the box at the usual width: ' + JSON.stringify(bx));
      await page.eval(`document.documentElement.style.setProperty('--dock-w', '280px')`); await sleep(100);
      bx = await box();
      await page.eval(`document.documentElement.style.removeProperty('--dock-w')`);
      assert(bx.input >= 150 && !bx.over, 'the box at the narrowest: ' + JSON.stringify(bx));
      await page.click('#dock .gl-star-filter');
      d = await dock();
      assert(!d.on && d.items.split(',').length > 10 && d.shown === 2 && /softmax\*/.test(d.items), 'dock, all, the starred marked: ' + JSON.stringify(d));
      assert(await seg() === 'all:true:,starred:false:2' && await names() !== 'softmax,token', 'the wiki follows the panel: ' + await seg());
      await page.shot('glossary-starred-dock');
      // the term's card: a labelled star; off here, off everywhere
      await page.nav(`${BASE}/#/demo/wiki/term/token`, 900);
      await page.waitFor(`document.querySelector('.sheet .title-meta .star-btn')`, { timeout: 3000 });
      assert(await page.eval(`(() => { const b = document.querySelector('.sheet .title-meta .star-btn'); return b.classList.contains('on') && b.textContent === 'Starred'; })()`), 'the card says Starred');
      await page.click('.sheet .title-meta .star-btn', 200);
      await until(() => stars() === 'softmax', 'token unstarred: ' + stars(), 4000);
      assert(await page.eval(`document.querySelector('.sheet .title-meta .star-btn').textContent === 'Star' && !document.querySelector('#dock .gl-item[data-term="token"]')?.classList.contains('starred')`), 'card and panel follow');
      // the hover card of a term in the text: its star
      await page.mouse('mouseMoved', 5, 5); await sleep(400);
      await page.eval(`document.querySelector('.sheet .title-block').append(Object.assign(document.createElement('span'), { className: 'term', id: 'zz-sm', textContent: 'softmax' })); document.querySelector('#zz-sm').dataset.term = 'softmax'`);
      await page.hover('#zz-sm', 700);
      await page.waitFor(`document.querySelector('.hovercard.on .hc-head .star-btn.on')`, { timeout: 2000 });
      await page.shot('glossary-starred-hovercard');
      await page.mouse('mouseMoved', 5, 5); await sleep(500);
      // the wiki's main page lists them, and leads to the filtered glossary
      await page.nav(`${BASE}/#/demo/wiki`, 900);
      await page.waitFor(`document.querySelector('.mp-starred')`, { timeout: 3000 });
      await page.eval(`document.querySelector('.mp-starred').scrollIntoView()`); await page.shot('glossary-starred-mainpage');
      assert(await page.eval(`[...document.querySelectorAll('.mp-starred .chip')].map(c => c.textContent).join()`) === 'softmax', 'main page');
      await page.click('.mp-starred .ov-all');
      await page.waitFor(`location.hash === '#/demo/wiki/glossary' && document.querySelector('.sheet .gl-role [data-role="starred"].on')`, { timeout: 3000 });
      // resume keeps to one line however many there are
      for (const t of ['token', 'vocabulary', 'tokenizer', 'special tokens', 'BPE', 'embedding table', 'logits', 'unembedding', 'temperature', 'sampling', 'QKV']) await api('/api/star', { topic: 'demo', term: t, on: true });
      const rs = learn('resume', 'demo').match(/## Starred terms: 12[^\n]*\n([^\n]*)/);
      assert(rs && rs[1].split(', ').length === 10 && /^QKV, sampling, /.test(rs[1]) && /\(\+2 more: topics\/demo\/starred\.json\)$/.test(rs[1]), 'resume: newest first, ten, then how many more: ' + rs?.[1]);
      // the phone: the stars are big enough for a thumb, nothing scrolls sideways
      await page.phone(390, 844);
      await page.nav(`${BASE}/#/demo/wiki/glossary`, 900);
      await page.waitFor(`document.documentElement.classList.contains('phone') && document.querySelector('.sheet .gl-row .star-btn')`, { timeout: 4000 });
      await page.shot('glossary-starred-phone');
      const ph = await page.eval(`(() => { const b = document.querySelector('.sheet .gl-row .star-btn').getBoundingClientRect(); return { w: b.width, h: b.height, right: b.right, sideways: document.documentElement.scrollWidth > innerWidth + 1 }; })()`);
      assert(ph.h >= 32 && ph.w >= 32 && ph.right <= 390 && !ph.sideways, 'phone: ' + JSON.stringify(ph));
    } finally {
      fs.rmSync(file, { force: true });
      await page.size(1400, 900);
      await page.eval(`localStorage.removeItem('learn:glossaryRole')`);
    }
  });
  await test('the toolbar button opens the System page on the tab used last: instructions, and changes to the app (saved for the builder, the tutor not interrupted, open items listed); again goes back; the old /tell links still work', async () => {
    const jl = journal().length;
    await page.nav(`${BASE}/#/demo/learn`, 1000);
    await page.eval(`localStorage['learn:tellTab'] = '"instructions"'`);
    await page.click('#systemBtn');
    await page.waitFor(`location.hash === '#/demo/system/instructions' && document.activeElement?.id === 'instrBox' && document.querySelector('#systemBtn.on') && document.querySelectorAll('.view.system .tab').length === 6`, { timeout: 3000 });
    await page.click('#tellTab-app');
    await page.waitFor(`document.activeElement?.id === 'feedbackBox' && /Save for the builder/.test(document.querySelector('#feedbackSave').textContent)`, { timeout: 3000 });
    await page.type('UI feedback from the box');
    await page.key('Enter', { meta: true });
    await page.waitFor(`document.querySelector('.tell-note.ok')`, { timeout: 3000 });
    await page.waitFor(`[...document.querySelectorAll('.tell-item')].some(i => /UI feedback from the box/.test(i.innerText))`, { timeout: 3000 });
    await page.shot('feedback');
    const box = await page.eval(`(() => { const r = document.querySelector('#feedbackBox').getBoundingClientRect(); return { w: r.width, h: r.height }; })()`);
    assert(box.w >= 600 && box.h >= 160, 'the feedback box is a real writing surface: ' + JSON.stringify(box));
    const f = fs.readFileSync(path.join(HOME, 'feedback.md'), 'utf8');
    assert(/^- \[ \] \d{4}-\d{2}-\d{2} \(learner, demo · tell\): UI feedback from the box$/m.test(f), f);
    assert(await page.eval(`document.querySelector('#feedbackBox').value === '' && localStorage['learn:draft:feedback'] === '""'`), 'box/draft not cleared');
    assert(journal().length === jl, 'journaled');
    await page.click('#systemBtn');
    await page.waitFor(`location.hash === '#/demo/learn'`, { timeout: 3000 });   // back where it came from (and where the light-theme test reloads)
  });
  await test('System page, Status: the tutor session and its light, tokens from the transcript, delivery (all picked up, none twice), reply times, days, sessions, jobs, server; what is not measured says so; settings switch the theme', async () => {
    // the numbers (GET /api/system) against what this run did
    const sent = fs.readFileSync(path.join(HOME, 'state/server.log'), 'utf8').split('\n').filter(l => / send \S+ \S+ \w+.*: queued/.test(l)).length;
    const y = await api('/api/system?topic=demo');
    assert(y.delivery.today.sent === sent && sent > 0 && y.delivery.week.sent === sent, `sent ${y.delivery.today.sent}, the log has ${sent}`);
    assert(y.delivery.today.picked <= sent && y.delivery.today.picked >= sent * 0.7 && y.delivery.today.pickMedianMs >= 0, 'picked: ' + JSON.stringify(y.delivery.today));
    assert(y.delivery.today.again >= 1, 'the messages this run delivered a second time are counted: ' + JSON.stringify(y.delivery.today));
    assert(y.delivery.today.watchdog >= 1, 'the watchdog restarts of this run are counted: ' + JSON.stringify(y.delivery.today));
    assert(y.tutor.session && y.tutor.limits.handoffTokens === 150000 && y.tutor.limits.warnAt === 0.7 && y.tutor.limits.nowAt === 0.9 && y.tutor.health, 'tutor: ' + JSON.stringify(y.tutor));
    const today = y.days.find(d => d.d === new Date().toLocaleDateString('sv'));
    assert(today && today.sent >= 5 && today.replies >= 5 && today.handoffs >= 1 && today.waitN >= 3, 'today: ' + JSON.stringify(y.days));
    assert(y.latency.topic === 'demo' && y.latency.today.n >= 3 && y.latency.today.median >= 0, 'latency: ' + JSON.stringify(y.latency));
    assert(y.sessions.list.length >= 2 && y.sessions.list.filter(r => r.current).length === 1 && y.sessions.list.some(r => r.tokens > 100000 && !r.current), 'sessions with the context they ended at: ' + JSON.stringify(y.sessions));
    assert(Array.isArray(y.jobs.history) && y.jobs.history.every(x => 'model' in x && 'output' in x), 'jobs: ' + JSON.stringify(y.jobs.history[0]));
    assert(/^[0-9a-f]{7,}$/.test(y.server.head.hash) && y.server.pid > 0 && y.server.uptimeS >= 0 && y.server.clients >= 1, 'server: ' + JSON.stringify(y.server));
    // tokens: summed over the transcript, each API call once
    const sid = JSON.parse(fs.readFileSync(path.join(HOME, 'state/session.json'), 'utf8')).id;
    const tfile = path.join(HOME, 'claude/projects/fake', sid + '.jsonl');
    const lines = fs.existsSync(tfile) ? fs.readFileSync(tfile, 'utf8').split('\n').filter(Boolean).length : 0;
    assert(lines ? y.tutor.session.usage.turns === lines && y.tutor.session.usage.output === 100 * lines : y.tutor.session.usage === null, 'usage: ' + JSON.stringify(y.tutor.session.usage) + ' lines ' + lines);
    const dup = execFileSync(process.execPath, ['-e', `const fs = require('fs'), os = require('os'), path = require('path');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-usage-')); process.env.CLAUDE_CONFIG_DIR = dir;
      fs.mkdirSync(path.join(dir, 'projects/p/s1/subagents'), { recursive: true });
      const line = (id, out) => JSON.stringify({ type: 'assistant', message: { id, usage: { input_tokens: 1, cache_read_input_tokens: 1000, cache_creation_input_tokens: 10, output_tokens: out } } }) + '\\n';
      fs.writeFileSync(path.join(dir, 'projects/p/s1.jsonl'), line('a', 5) + line('a', 50) + '{"type":"user"}\\n' + line('b', 7) + 'not json "usage"\\n');
      fs.writeFileSync(path.join(dir, 'projects/p/s1/subagents/x.jsonl'), line('c', 3));
      const A = require('./app/agent').agent(); const u = A.usage('s1');
      fs.appendFileSync(path.join(dir, 'projects/p/s1.jsonl'), line('d', 1));
      console.log(JSON.stringify([u, A.usage('s1').output, A.usage('nope')])); fs.rmSync(dir, { recursive: true });`], { env: ENV, cwd: CODE, encoding: 'utf8' });
    assert(dup.trim() === JSON.stringify([{ turns: 2, input: 2, cacheWrite: 20, cacheRead: 2000, output: 57, partial: false, subagents: { n: 1, turns: 1, input: 1, cacheWrite: 10, cacheRead: 1000, output: 3 } }, 58, null]), 'usage: ' + dup);
    // the page
    await page.nav(`${BASE}/#/demo/system/status`, 1200);
    const t = await page.waitFor(`document.querySelector('#sysDelivery') && document.querySelector('.sys-page').innerText`, { timeout: 5000 });
    for (const want of [/TUTOR/i, /Context/, /Tokens, this session/, /DELIVERY/i, new RegExp(`Today: ${sent} messages sent`), /Handed over a second time/, /REPLY TIMES/i, /RECENT DAYS/i, /TUTOR SESSIONS/i, /BACKGROUND JOBS/i, /SERVER/i, y.server.startHead.hash])
      assert(new RegExp(want).test(t), `the page lacks ${want}: ` + t.slice(0, 300));
    assert(await page.eval(`document.querySelector('#sysLight').dataset.level === ${JSON.stringify((await api('/api/status')).health.level)}`), 'the light on the page');
    assert(await page.eval(`document.documentElement.scrollWidth <= innerWidth + 1`), 'horizontal overflow');
    await page.shot('system-status');
    // background jobs: runs are listed with how long they took; the model and tokens of a run without a transcript (the fake) are "not measured"
    if (y.jobs.history.length) assert(await page.eval(`[...document.querySelectorAll('.sys-panel')].find(p => /Background jobs/i.test(p.querySelector('.sys-h').textContent)).querySelectorAll('.not-measured').length`) === 2 * y.jobs.history.length, 'job model and tokens not marked');
    // the model: the one the session reports, and a warning when config.json asked for another (the launcher writes what it asked for in session.json)
    const sfile = path.join(HOME, 'state/session.json'), sbefore = fs.readFileSync(sfile, 'utf8');
    try {
      fs.writeFileSync(sfile, JSON.stringify({ ...JSON.parse(sbefore), model: 'opus' }));
      const ym = await api('/api/system?topic=demo');
      assert(ym.tutor.session.asked === 'opus' && ym.tutor.session.modelDiffers === (!!ym.tutor.context?.model), 'asked: ' + JSON.stringify(ym.tutor.session));
      if (ym.tutor.context?.model) {
        await page.nav(`${BASE}/#/demo/system/status`, 1200);
        await page.waitFor(`document.querySelector('#sysModel.sys-bad')?.textContent === 'fake-tutor' && /asks for “opus”: this session runs another model/.test(document.querySelector('#sysModel').parentNode.textContent)`, { timeout: 5000 });
      }
    } finally { fs.writeFileSync(sfile, sbefore); }
    const mm = execFileSync(process.execPath, ['-e', `const A = require('./app/agent'); const S = require('./app/store');
      console.log(JSON.stringify([[['opus', 'claude-opus-5-5'], ['claude-opus-5-5', 'claude-opus-5-5'], ['opus[1m]', 'claude-opus-5-5'], ['sonnet', 'claude-opus-5-5'], ['claude-opus-5-5', 'claude-fable-5-2']].map(([a, g]) => A.modelMatches(a, g)),
        A.agent().interactive({ kind: 'fresh', id: 'x', model: 'opus', prompt: 'P' }).slice(0, 4), A.agent().interactive({ kind: 'fresh', id: 'x', prompt: 'P' }).includes('--model')]))`], { env: ENV, cwd: CODE, encoding: 'utf8' });
    assert(mm.trim() === JSON.stringify([[true, true, true, false, false], ['--session-id', 'x', '--model', 'opus'], false]), 'model args and matching: ' + mm);
    // it follows what happens: a message sent now is counted without a reload
    await api('/api/send', { topic: 'demo', kind: 'ask', text: 'counted on the system page' });
    await page.waitFor(`/Today: ${sent + 1} messages sent/.test(document.querySelector('#sysDelivery').innerText)`, { timeout: 20000 });
    // a link from before the page was called System, and the tab the button remembers
    await page.nav(`${BASE}/#/demo/tell/app`, 900);
    await page.waitFor(`document.querySelector('#feedbackBox') && document.querySelector('#tellTab-app.on') && document.querySelector('#systemBtn.on')`, { timeout: 3000 });
    // settings: the theme, as buttons
    await page.nav(`${BASE}/#/demo/system/settings`, 900);
    await page.eval(`document.querySelector('#setTheme button[data-v="dark"]').click()`);
    await page.waitFor(`document.documentElement.dataset.theme === 'dark' && document.querySelector('#setTheme button.on').dataset.v === 'dark' && localStorage['learn:theme'] === '"dark"'`, { timeout: 2000 });
    await page.nav(`${BASE}/#/demo/system/status`, 1200);
    await page.waitFor(`document.querySelector('#sysDelivery')`, { timeout: 5000 });
    await page.shot('system-status-dark');
    await page.size(1100, 800);
    await sleep(300);
    assert(await page.eval(`document.documentElement.scrollWidth <= innerWidth + 1`), 'horizontal overflow at 1100px');
    await page.shot('system-status-narrow');
    await page.size(1400, 900);
    await page.nav(`${BASE}/#/demo/system/settings`, 900);
    await page.eval(`document.querySelector('#setTheme button[data-v="auto"]').click()`);
    await page.waitFor(`!document.documentElement.dataset.theme && localStorage['learn:theme'] === '"auto"'`, { timeout: 2000 });
    await page.eval(`localStorage['learn:tellTab'] = '"instructions"'`);
    await page.nav(`${BASE}/#/demo/learn`, 900);
  });
  await test('keyboard shortcuts: one list (web/js/keys.js) that the global keys are bound from; "?" shows it anywhere and System → Shortcuts has the same; every keydown handler in the code is on it; the listed keys do what they say', async () => {
    const { SHORTCUTS, globalShortcuts } = await import('../../web/js/keys.js');
    // every key a handler compares (e.key === '…', ev.key === '…') is named by an entry, and every entry names one that exists
    const web = path.join(CODE, 'web'), inCode = new Set();
    for (const dir of ['js', 'viz']) for (const f of fs.readdirSync(path.join(web, dir)).filter(f => f.endsWith('.js') && f !== 'keys.js'))
      for (const m of fs.readFileSync(path.join(web, dir, f), 'utf8').matchAll(/\b(?:e|ev|event)\.key === '([^']*)'/g)) inCode.add(`${dir}/${f} ${JSON.stringify(m[1])}`);
    const listed = new Set(SHORTCUTS.flatMap(g => g.items).flatMap(x => x.at || []).map(([f, k]) => `${f} ${JSON.stringify(k)}`));
    const undocumented = [...inCode].filter(x => !listed.has(x)), gone = [...listed].filter(x => !inCode.has(x));
    assert(!undocumented.length, 'a keydown handler compares a key that web/js/keys.js does not list (add a line there, in the words the learner would look for; `at` names the file and the key): ' + undocumented.join(', '));
    assert(!gone.length, 'web/js/keys.js lists a key whose handler is gone (remove the line or fix its `at`): ' + gone.join(', '));
    await page.nav(`${BASE}/#/demo/learn`, 900);
    // the global ones: an action for each id, and no action without an entry
    const ids = globalShortcuts().map(s => s.id).sort().join();
    assert(await page.eval(`import('/js/app.js').then(m => Object.keys(m.ACTIONS).sort().join())`) === ids, 'app.js ACTIONS and the global entries of keys.js differ: ' + ids);
    // "?" anywhere: the whole list; again or Esc closes it
    const press = (key, o = {}) => page.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true, ...${JSON.stringify(o)} }))`);
    await page.eval(`document.activeElement?.blur()`);
    await press('?');
    const ov = await page.waitFor(`(() => { const o = document.querySelector('.keys-overlay'); return o && { rows: o.querySelectorAll('.keys-row').length, groups: [...o.querySelectorAll('.keys-h b')].map(b => b.textContent), text: o.innerText, fits: o.querySelector('.keys-box').getBoundingClientRect().bottom <= innerHeight }; })()`, { timeout: 3000 });
    assert(ov.rows === SHORTCUTS.reduce((a, g) => a + g.items.length, 0) && ov.groups.join() === SHORTCUTS.map(g => g.group).join() && /Ctrl\+K|⌘K/.test(ov.text) && !/Mod/.test(ov.text) && ov.fits, 'the overlay: ' + JSON.stringify(ov));
    await page.shot('shortcuts');
    await page.dark(false); await sleep(200); await page.shot('shortcuts-light'); await page.dark(true);
    await page.size(1100, 800); await sleep(200);
    assert(await page.eval(`(() => { const b = document.querySelector('.keys-box'), l = b.querySelector('.keys-list'); return b.getBoundingClientRect().right <= innerWidth && l.scrollWidth <= l.clientWidth + 1; })()`), 'the list in a narrow window');
    await page.shot('shortcuts-narrow');
    await page.size(1400, 900);
    await press('Escape');
    await page.waitFor(`!document.querySelector('.keys-overlay')`, { timeout: 2000 });
    await press('?'); await page.waitFor(`!!document.querySelector('.keys-overlay')`, { timeout: 2000 });
    // each view key leads where its line says; a key picked from the list closes the list
    for (const s of globalShortcuts().filter(s => s.id.startsWith('view:'))) {
      await press(s.on[0].key);
      await page.waitFor(`location.hash.startsWith('#/demo/${s.id.slice(5)}') && !document.querySelector('.keys-overlay')`, { timeout: 3000 });
    }
    // the panels, the answer box, the search: as listed
    const cls = c => page.eval(`document.body.classList.contains('${c}')`);
    const left0 = await cls('left-closed'), dock0 = await cls('dock-open');
    await press('['); assert(await cls('left-closed') === !left0, '[ toggles the skills sidebar');
    await press('['); await press(']'); assert(await cls('dock-open') === !dock0, '] toggles the reference panel');
    await press('g'); assert(await cls('dock-open') === dock0, 'g does too');
    await press('q');
    await page.waitFor(`location.hash.startsWith('#/demo/learn') && document.activeElement?.tagName === 'TEXTAREA' && !!document.querySelector('#composer .mode-ask.on')`, { timeout: 3000 });
    // while typing, the plain keys are text; ⌘/Ctrl+K still searches
    await page.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }))`);
    await page.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }))`);
    assert(await page.eval(`location.hash.startsWith('#/demo/learn') && !document.querySelector('.keys-overlay')`), 'a key typed in the box is not a shortcut');
    await page.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))`);
    await page.waitFor(`!!document.querySelector('.search-overlay')`, { timeout: 2000 });
    await page.key('Escape');
    await page.eval(`document.activeElement?.blur()`);
    await press('a');
    await page.waitFor(`!!document.querySelector('#composer .mode-answer.on')`, { timeout: 3000 });
    await page.eval(`document.activeElement?.blur()`);
    // findable without knowing the key: the gear, Shortcuts
    await page.nav(`${BASE}/#/demo/system/keys`, 900);
    const tab = await page.waitFor(`(() => { const t = document.querySelector('#tellTab-keys'); return t?.classList.contains('on') && { rows: document.querySelectorAll('.view.system .keys-row').length, tip: document.querySelector('#systemBtn').title }; })()`, { timeout: 3000 });
    assert(tab.rows === ov.rows && /keyboard shortcuts \(\?\)/.test(tab.tip), 'System → Shortcuts shows the same list: ' + JSON.stringify(tab));
    await page.shot('system-shortcuts');
    await page.eval(`localStorage['learn:tellTab'] = '"instructions"'`);
    await page.nav(`${BASE}/#/demo/learn`, 900);
  });
  await test('System → What’s new shows the app\'s CHANGELOG.md, newest week first; its tab has a dot until it is opened after the file changed', async () => {
    if (!String(await page.eval('location.href').catch(() => '')).startsWith(BASE)) await page.nav(`${BASE}/#/demo/learn`, 300);   // (run alone: no page of the app yet)
    const dot = () => page.eval(`!!document.querySelector('#tellTab-news .tab-dot')`);
    await page.eval(`localStorage.removeItem('learn:newsSeen')`);
    await page.nav(`${BASE}/#/demo/system/keys`, 900);
    await page.waitFor(`!!document.querySelector('#tellTab-news .tab-dot')`, { timeout: 4000 });
    await page.click('#tellTab-news');
    const r = await page.waitFor(`(() => { const b = document.querySelector('#sysNews .wiki-md'); return b && { weeks: [...b.querySelectorAll('h2')].map(x => x.textContent), first: b.firstElementChild?.tagName, items: b.querySelectorAll('li').length, h1: !!b.querySelector('h1'), on: document.querySelector('#tellTab-news').classList.contains('on') }; })()`, { timeout: 4000 });
    const weeks = [...fs.readFileSync(path.join(CODE, 'CHANGELOG.md'), 'utf8').matchAll(/^## (.+)$/gm)].map(m => m[1]);
    assert(weeks.length && JSON.stringify(r.weeks) === JSON.stringify(weeks) && r.items >= weeks.length && !r.h1 && r.on && r.first === 'H2', 'the changelog as a page, opening on the newest week (its intro repeated the panel\'s header): ' + JSON.stringify({ r, weeks }));
    assert(!await dot(), 'opened: the dot goes');
    await page.shot('system-whats-new');
    // seen stays seen; a changed file (another hash than the one kept) brings the dot back
    await page.nav(`${BASE}/#/demo/system/keys`, 900);
    await page.waitFor(`!!document.querySelector('#tellTab-news')`, { timeout: 3000 });
    await sleep(500);
    assert(!await dot(), 'no dot once seen');
    await page.eval(`localStorage['learn:newsSeen'] = '"0"'`);
    await page.nav(`${BASE}/#/demo/system/keys`, 900);
    await page.waitFor(`!!document.querySelector('#tellTab-news .tab-dot')`, { timeout: 4000 });
    await page.click('#tellTab-news');
    await page.waitFor(`!document.querySelector('#tellTab-news .tab-dot') && !!document.querySelector('#sysNews .wiki-md')`, { timeout: 4000 });
    await page.eval(`localStorage['learn:tellTab'] = '"instructions"'`);
    await page.nav(`${BASE}/#/demo/learn`, 900);
  });
}
