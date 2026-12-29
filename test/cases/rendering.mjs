// Acceptance tests: Rendering
import { BASE, assert, page, sleep, test } from '../lib/harness.mjs';

export default async function () {
  await test('learn view renders every fixture message without leftovers', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 1500);
    await page.waitFor(`document.querySelectorAll('.thread .msg').length > 20`);
    const r = await page.eval(`(() => {
      const t = document.querySelector('.thread').innerText;
      return { leftovers: (t.match(/\\]\\((msg|term|skill|map|wiki|tip|media):|^:::|\\{\\{|\\$\\$|\\\\k\\{/gm) || []),
        vizEmpty: [...document.querySelectorAll('.thread .viz')].filter(v => !v.children.length || v.querySelector('.viz-error')).map(v => v.className),
        katex: document.querySelectorAll('.thread .katex').length, katexErr: document.querySelectorAll('.thread .katex-error, .thread .math-error').length,
        spaced: [...document.querySelectorAll('.thread .ref-term')].map(b => b.dataset.id).filter(x => x.includes(' ')) };
    })()`);
    assert(!r.leftovers.length, 'unrendered markdown: ' + r.leftovers.join(' '));
    assert(!r.vizEmpty.length, 'viz failed: ' + r.vizEmpty.join(', '));
    assert(r.katex > 5 && !r.katexErr, `katex ${r.katex}, errors ${r.katexErr}`);
    assert(r.spaced.includes('learning rate') && r.spaced.includes('KV cache'), 'term links with spaces: ' + r.spaced);
    await page.shot('learn-dark');
  });
  await test('a single tilde is "about", not strikethrough; ~~two~~ still strike', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 600);
    const r = await page.eval(`(async () => { const { md } = await import(location.origin + '/js/md.js'); const a = md('~30–37 trillion cells, of which **~25 trillion** are red; x~y~z'), b = md('this is ~~gone~~ now', { inline: true });
      return { a, b }; })()`);
    assert(!/<del>/.test(r.a) && r.a.includes('~30–37 trillion') && r.a.includes('x~y~z') && /<del>gone<\/del>/.test(r.b), JSON.stringify(r));
  });
  await test('every viz type in the fixture mounts', async () => {
    const types = await page.eval(`[...new Set([...document.querySelectorAll('.thread .viz')].map(v => [...v.classList].find(c => c.startsWith('viz-') && c !== 'viz-error')))].sort().join()`);
    for (const t of ['bars', 'flow', 'matrix', 'plot', 'softmax', 'steps', 'tokens', 'vector']) assert(types.includes('viz-' + t), `viz ${t} missing (have ${types})`);
  });
  await test('linked highlighting: hovering a key lights up its partners', async () => {
    const sel = await page.eval(`(() => { const el = [...document.querySelectorAll('.thread .lk[data-k]')].find(e => { const s = e.closest('.hl-scope'); return s && s.querySelectorAll('[data-k~="' + e.dataset.k.split(' ')[0] + '"]').length > 1; }); if (!el) return null; el.id = 'zz-lk'; return '#zz-lk'; })()`);
    assert(sel, 'no keyed span with partners');
    await page.hover(sel, 200);
    const n = await page.eval(`document.querySelector('#zz-lk').closest('.hl-scope').querySelectorAll('.hl').length`);
    assert(n > 1, 'highlighted ' + n);
    // a flow node with a key wears the key's colour without hovering, the colour its name has in the text; a node without one stays grey
    const f = await page.eval(`(() => { const ns = [...document.querySelectorAll('.thread .flow-node')], k = ns.find(x => x.dataset.k && !x.matches('.hl')), plain = ns.find(x => !x.dataset.k);
      const probe = document.createElement('span'); probe.style.color = 'var(--kc)'; k.append(probe); const kc = getComputedStyle(probe).color; probe.remove();
      return { keyed: getComputedStyle(k).borderTopColor, plain: getComputedStyle(plain).borderTopColor, w: getComputedStyle(k).borderBottomWidth, kc }; })()`);
    assert(f.keyed !== f.plain && f.w === '3px' && f.kc && f.kc !== 'rgb(0, 0, 0)', 'a keyed flow node is coloured: ' + JSON.stringify(f));
  });
  await test('hover cards: term, skill ref, and a nested card from a link inside a card', async () => {
    await page.mouse('mouseMoved', 5, 5); await sleep(400);
    await page.eval(`document.querySelectorAll('.thread .ref-skill')[0].id = 'zz-sk'`);
    await page.hover('#zz-sk', 700);
    await page.waitFor(`document.querySelector('.hovercard.on')`, { timeout: 2000 });
    const inner = await page.eval(`(() => { const l = document.querySelector('.hovercard [data-ref], .hovercard .term'); if (!l) return null; l.id = 'zz-in'; return true; })()`);
    if (inner) {
      await page.hover('#zz-in', 800);
      const cards = await page.eval(`[...document.querySelectorAll('.hovercard')].map(c => c.getBoundingClientRect().top > 0 && c.textContent.length > 10)`);
      assert(cards.length === 2 && cards.every(Boolean), 'nested card: ' + JSON.stringify(cards));
    }
    await page.mouse('mouseMoved', 5, 5); await sleep(600);
    assert(await page.eval(`document.querySelectorAll('.hovercard').length === 0`), 'cards close when leaving');
  });
  await test('welcome back bar after a long gap: offers a recap, "Just continue" dismisses it', async () => {
    await page.nav(`${BASE}/#/demo/learn`, 1000);
    const t = await page.eval(`document.querySelector('.welcome-back')?.innerText || ''`);
    assert(/Welcome back/.test(t) && /days ago/.test(t) && /Recap \+ check the basics/.test(t), t);
    await page.shot('welcome-back');
    await page.eval(`[...document.querySelectorAll('.welcome-back button')].find(b => /Just continue/.test(b.textContent)).click()`);
    await page.waitFor(`!document.querySelector('.welcome-back')`, { timeout: 2000 });
    await page.nav(`${BASE}/#/demo/learn`, 900);
    assert(await page.eval(`!document.querySelector('.welcome-back')`), 'dismissal not remembered');
  });
  await test('composer shows the whole pending question', async () => {
    // the fixture's pending question must show in full
    const q = await page.eval(`document.querySelector('.box-q')?.innerText || ''`);
    assert(q.length > 20, 'box-q: ' + q.slice(0, 80));
    // a long question may be capped in height, but then it must scroll (nothing hidden for good)
    const r = await page.eval(`(() => { const b = document.querySelector('.box-q'); return { clipped: b.scrollHeight > b.clientHeight + 2, scrolls: getComputedStyle(b).overflowY === 'auto' }; })()`);
    assert(!r.clipped || r.scrolls, 'question preview is clipped and not scrollable');
  });
}
