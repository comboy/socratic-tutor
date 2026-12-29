// Acceptance tests: Chemistry
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { BASE, BIN, CODE, ENV, HOME, assert, journal, learn, page, require, sleep, test } from '../lib/harness.mjs';

export default async function () {
  // (the phone's tests leave a second thread open: these post to the one there is)
  try { learn('track', '--topic', 'demo', 'close'); } catch {}
  const chemPost = (text, ...more) => spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', ...more], { env: ENV, input: text, encoding: 'utf8' });
  await test('Molecules: SMILES read into atoms, lone pairs, partial charges and shapes; what is no molecule is said, with why (#292)', async () => {
    const W = path.join(CODE, 'components', 'molecules', 'web'), C = require(path.join(W, 'chem.js')), O = require(path.join(W, 'vendor', 'openchemlib.js')), SH = require(path.join(W, 'shape.js'));
    const says = ref => { const r = C.read(O, ref); return [r.text, ...r.problems.map(p => (p.error ? 'E ' : 'W ') + p.why)].join(' | '); };
    for (const [ref, want] of [['O', 'H₂O'], ['CCO', 'C₂H₆O'], ['[NH4+]', 'NH₄⁺'], ['O=S(=O)([O-])[O-]', 'SO₄²⁻'], ['[Na+].[Cl-]', 'Na⁺, Cl⁻'], ['2[H][H].O=O>>2O', '2 H₂ + O₂ → 2 H₂O'], ['CC(=O)[OH:1]?1=acid&lone', 'C₂H₄O₂'], ['*OCCO*', 'C₂H₄O₂R₂']])
      assert(says(ref) === want, `${ref}: ${says(ref)}`);
    for (const [ref, want] of [['[NH4]', /E .*N has at most 3.*\[NH4\+\]/], ['H2O', /E .*a formula, not SMILES/], ['CC(=O', /E .*round brackets/], ['C1CC', /E .*ring closure/], ['C(C)(C)(C)(C)C', /E .*C has at most 4/], ['ethanol', /E .*not SMILES/],
      ['', /E no molecule/], ['CCO?foo', /E "foo" is not one of/], ['CCO?1=x', /E .*no atom is numbered 1/], ['[H][H].O=O>>O', /W not balanced: O 2 → 1/], ['[OH]', /W .*unpaired electron/], ['0O', /E a 0 in front/]]) assert(want.test(says(ref)), `${ref}: ${says(ref)}`);
    const atoms = s => C.species(O, s).atoms.map(a => `${a.el}${a.lone}${a.d > 0 ? '+' : a.d < 0 ? '-' : ''}`).join(' ');
    assert(atoms('O') === 'O2-' && atoms('N') === 'N1-' && atoms('C') === 'C0' && atoms('[NH4+]') === 'N0' && atoms('[Cl-]') === 'Cl4' && atoms('CC(=O)O') === 'C0 C0+ O2- O2-', 'lone pairs and δ: ' + ['O', 'N', 'C', '[NH4+]', '[Cl-]', 'CC(=O)O'].map(atoms).join(' / '));
    // the angles between the bonds of the atom that has most of them, smallest and largest
    const angles = s => {
      const g = SH.shape(O, { ...C.species(O, s), smiles: s }, () => require(path.join(W, 'vendor', 'shapes.json'))), near = g.atoms.map((_, i) => g.bonds.filter(b => b.a === i || b.b === i).map(b => (b.a === i ? b.b : b.a)));
      const c = near.reduce((m, n, i) => (n.length > near[m].length ? i : m), 0), v = near[c].map(i => g.atoms[i].at.map((x, k) => x - g.atoms[c].at[k])), out = [];
      v.forEach((a, i) => v.slice(i + 1).forEach(b => out.push(Math.acos(Math.max(-1, a.reduce((t, x, k) => t + x * b[k], 0) / Math.hypot(...a) / Math.hypot(...b))) * 180 / Math.PI)));
      return [Math.min(...out), Math.max(...out)].map(Math.round);
    };
    for (const [s, lo, hi] of [['O', 104, 104], ['N', 106, 106], ['C', 109, 110], ['O=C=O', 179, 180], ['FB(F)F', 120, 120], ['O=S(=O)=O', 120, 120], ['FS(F)(F)(F)(F)F', 90, 180], ['F[Xe](F)(F)F', 90, 180]]) { const [a, b] = angles(s); assert(Math.abs(a - lo) <= 2 && Math.abs(b - hi) <= 2, `${s}: ${a}–${b}°`); }
    let why = ''; try { angles('OB(O)O'); } catch (e) { why = e.message; } assert(/would be a guess/.test(why), 'a shape made up: ' + why);
  });
  await test('post: a molecule that is none, or a formula KaTeX cannot read, is refused; the formula it draws is said; one key on two symbols and an equation with none are named (#292)', async () => {
    const before = journal().length;
    let r = chemPost('Look:\n\n![Methane?](mol:C(C)(C)(C)(C)C)');
    assert(r.status === 1 && /error: link mol:C\(C\)\(C\)\(C\)\(C\)C: .*C has at most 4/.test(r.stderr), 'five bonds: ' + r.stderr);
    r = chemPost('![Broken](mol:CC(=O)'); assert(r.status === 1 && /round brackets don't pair up/.test(r.stderr), 'brackets: ' + r.stderr);
    r = chemPost('$\\href{https://example.com}{x}$ costs \\$5) and ($x$).'); assert(r.status === 1 && /\\href is not drawn here/.test(r.stderr) && !/error: formula 5/.test(r.stderr), 'a command the page refuses, an escaped dollar: ' + r.stderr);
    r = chemPost('[Ethanol](mol:CCO)'); assert(r.status === 1 && /written as a link/.test(r.stderr), 'a link: ' + r.stderr);
    r = chemPost('The rate is $\\frac{1}$ here, and $\\ce{NH4+$ too.'); assert(r.status === 1 && /error: formula \\frac\{1\}/.test(r.stderr) && /error: formula \\ce\{NH4\+/.test(r.stderr), 'formulas: ' + r.stderr);
    assert(journal().length === before, 'a refused message was posted');
    r = chemPost('In code it is only an example: `![x](mol:C(C)` and `$\\frac{1}$`. It costs \\$5 or \\$6.\n\n![Ethanol](mol:CCO)');
    assert(r.status === 0 && /note: mol:CCO: draws C₂H₆O/.test(r.stderr) && !/error|warning: link/.test(r.stderr), 'a good one: ' + r.stderr);
    r = chemPost('$$\\k{coul}{B} \\neq \\k{coul}{E_{\\text{pot}}}$$ with {{the pull|coul}}.');
    assert(r.status === 0 && /key: \\k\{coul\} is on two different symbols, B and E_\{\\text\{pot\}\}/.test(r.stdout), 'the clash: ' + r.stdout);
    // the same symbol in two states, with a unit, as a word, or as what it equals: no clash; keyed: not plain
    r = chemPost('$$\\k{e}{E_{\\text{pot}}} = \\k{e}{\\vec{E}_1} + \\k{e}{E\\,\\text{J}} + \\k{e}{\\text{energy}} + \\k{e}{\\tfrac12 m v^2}$$ and $\\k{a}{\\ce{HCl}}$, $\\k{a}{\\ce{H3O+}}$.');
    assert(r.status === 0 && !/^\s*(key|no key):/m.test(r.stdout), 'false alarm: ' + r.stdout);
    r = chemPost('$$F = m a$$'); assert(/no key: F = m a \(F, m, a\): the learner hovers/.test(r.stdout), 'plain: ' + r.stdout);
    // one keyed of several, and formulas in a line of text (#300): the bare symbols are named
    r = chemPost('So $p = h/\\lambda \\propto 1/\\k{rad}{r}$, then $p^2/2m$ and $k_e Z e^2$.');
    assert(/no key: p = h\/\\lambda \\propto 1\/\\k\{rad\}\{r\} \(p, h, \\lambda\); p\^2\/2m \(p, m\); k_e Z e\^2 \(k_e, Z, e\): /.test(r.stdout), 'partly keyed, inline: ' + r.stdout);
    // nothing to look up: units, words, species, numbers, one symbol in passing, a symbol keyed in the same message
    r = chemPost('$$\\ce{2H2 + O2 -> 2H2O}$$ $H_2O$, $\\text{Na}^+$, $Na^+ + Cl^-$, $\\delta^+$, $5\\,kg$, $10^{-7}\\text{ mol/L}$, $r^2$, $2\\pi r$, $x$; $\\k{e}{E} = \\k{m}{m}\\,\\k{c}{c}^2$ and so $E/m$, $\\frac{d\\k{e}{E}}{d\\k{m}{m}}$.');
    assert(r.status === 0 && !/no key/.test(r.stdout), 'false alarm: ' + r.stdout + r.stderr);
    // ordinary LaTeX around keyed symbols: an array's columns, a line's gap, colours, spaces, units with prefixes, words in a subscript
    r = chemPost(['$$\\begin{array}{lcr} \\k{a}{a} & \\k{b}{b} & \\k{c}{c} \\end{array}$$', '$$\\begin{aligned} \\k{a}{a} &= \\k{b}{b} \\\\[6pt] \\k{c}{c} &= \\k{b}{b} \\end{aligned}$$', '$$\\textcolor{blue}{\\k{a}{a}} \\hspace{1em} \\k{b}{b}$$',
      '$\\k{a}{a} = 5\\,\\mu m$, $\\k{b}{b} = 10\\,MHz$, $5\\,GeV$, $3\\,N\\,m$, $F_{\\text{net},x}$, $\\k{f}{F_{\\text{net},x}}$ and $F_{\\text{net},x}/\\k{a}{a}$, $\\int \\k{a}{a}\\,d\\k{b}{b}$.'].join('\n\n'));
    assert(r.status === 0 && !/no key/.test(r.stdout), 'layout read as symbols: ' + r.stdout + r.stderr);
    // and what those would hide is still seen: after a line end, a distance d, two constants side by side, after a nested subscript
    r = chemPost('$$\\begin{aligned} \\k{a}{a} &= 1 \\\\x &= 2 \\end{aligned}$$ $\\k{w}{W} = d\\,\\k{f}{F}$, $C_1C_2$, $a_{b_\\text{c}} + y$.');
    assert(/ \(x\); /.test(r.stdout) && /\(d\); C_1C_2 \(C_1, C_2\); [^\n]*\(a_\{b_c\}, y\)/.test(r.stdout), 'missed: ' + r.stdout);
    // a correction is told what is still bare in it
    const id = /posted message (\S+)/.exec(r.stdout)[1], c = spawnSync(process.execPath, [BIN, 'post', '--topic', 'demo', '--corrects', id, '--note', 'x'], { env: ENV, input: '$\\k{e}{E} = m c^2$', encoding: 'utf8' });
    assert(c.status === 0 && /no key: \\k\{e\}\{E\} = m c\^2 \(m, c\)/.test(c.stdout), 'a correction: ' + c.stdout + c.stderr);
  });
  await test('post: a coloured name the page cannot pair ({{$\\vec{r}$|key}}) is refused with the form that works; what is refused is what the renderer breaks on (#301)', async () => {
    const before = journal().length;
    const cases = [['{{$\\vec{r}$|arm}}', 1], ['{{the $\\vec{r}$ arm|arm}}', 1], ['{{$\\k{arm}{r}$|arm}}', 1], ['{{[x](term:cell)|arm}}', 1], ['{{[x](more:real | detail)|arm}}', 1], ['{{$|x|$|arm}}', 1], ['{{one\ntwo|arm}}', 1], ['{{\\(x_1\\)|arm}}', 1, /So \(x_1\) here/], ['{{the norm |x||arm}}', 1, /So the norm  here/],
      // money, and code that only looks like a formula or a link
      ['{{the $5 fee|arm}}', 0, /\$5 fee/], ['{{the \\$5 fee|arm}}', 0, /\$5 fee/], ['{{the `$HOME` variable|arm}}', 0, /\$HOME/], ['{{`[x](term:y)`|arm}}', 0],
      ['{{$x_1$|arm}}', 0], ['{{**bold**|arm}}', 0], ['{{`code`|arm}}', 0], ['{{the arm|arm}}', 0], ['[{{the arm|arm}}](tip:a note)', 0], ['`{{$\\vec{r}$|arm}}`', 0], ['$\\frac{{a}}{{b}}$', 0]];
    // the page's own renderer agrees: a good one leaves no braces and no source on the screen, a refused one does (or a dead link)
    await page.nav(`${BASE}/#/demo/learn`, 600);
    const drawn = JSON.parse(await page.eval(`import('/js/md.js').then(({ md }) => JSON.stringify(${JSON.stringify(cases.map(c => c[0]))}.map(s => { const d = document.createElement('div'); d.innerHTML = md('So ' + s + ' here.'); d.querySelectorAll('code, .katex').forEach(e => e.remove()); return [d.textContent, !!d.querySelector('.lk a')]; })))`));
    const { brokenNames } = createRequire(import.meta.url)('../../app/check.js');
    cases.forEach(([s, bad, shows], i) => { const seen = shows ? !shows.test(drawn[i][0]) === !bad : /\{\{|\}\}|\$|\]\(/.test(drawn[i][0]) || drawn[i][1]; assert(seen === !!bad, `${s} on the page: ${JSON.stringify(drawn[i])}`); assert(!!brokenNames(`So ${s} here.`).length === !!bad, `${s} in post: ${JSON.stringify(brokenNames(s))}`); });
    let r = chemPost('The {{$\\vec{r}$|arm}} turns.');
    assert(r.status === 1 && r.stderr.includes('error: {{$\\vec{r}$|arm}}: the learner would see its braces; the key goes inside the formula: $\\k{arm}{\\vec{r}}$') && /not posted/.test(r.stderr), 'refused: ' + r.stderr);
    assert(journal().length === before, 'a refused message was posted');
    r = chemPost('The $\\k{arm}{\\vec{r}}$ turns.'); assert(r.status === 0, 'the form it suggests: ' + r.stderr);
  });
  await test('post: a reply far over what gets read is told so, sooner when the learner says the last one is still being read; folded parts do not count', async () => {
    const { longNudge, stillReading } = createRequire(import.meta.url)('../../app/signals.js');
    const w = n => Array.from({ length: n }, () => 'word').join(' '), T = (id, text, replyTo, x = {}) => ({ id, role: 'tutor', kind: 'message', text, replyTo, ...x }), U = (text, x = {}) => ({ id: 'u', role: 'user', kind: 'ask', text, replyTo: 't0', ...x });
    const say = (user, n, x) => longNudge(T('t1', w(n), 'u', x), { J: [T('t0', w(480), null), U(user)] });
    assert(say('why is that?', 499) === null && say('why is that?', 520).words === 520 && say('why is that?', 520).said === null, 'over 500');
    for (const s of ['ok still reading and processing but one thing', 'still not grasping it', "this one didn't land", "I haven't yet understood what happened", "I haven't read it all, but why?", 'that reply was way too long', "so I still don't get it"]) { const l = say(s, 350); assert(l?.said === 'u' && l.prev === 480, `"${s}": ${JSON.stringify(l)}`); }
    for (const s of ["I don't understand why it is charged", '> still reading this\n\nnice, next', 'is it still water?',
      // the lesson's own subject, or another reading of theirs: not about the last reply (it shapes the reply through `wait`)
      'the atom did not absorb the photon', "the enzyme didn't digest the starch", 'the enzyme is still processing it', 'did not read the question carefully', 'it would release too much at once', 'the probe did not land on the Moon', "that probe didn't land on the Moon", "somehow it didn't land cleanly", 'the immune response is overwhelmed', 'too much information in the genome', "cells still don't get oxygen", "I haven't read about viruses", 'a shorter message is made', 'the message is too long for one ribosome']) assert(say(s, 350) === null, `"${s}" is not that`);
    assert(say('still reading', 290) === null && say('still reading', 700, { queue: true }) === null && longNudge(T('t1', `${w(200)}\n\n:::nitty More\n${w(900)}\n:::`, null), { J: [] }) === null, 'short, a review, a folded part');
    // and before it is written (`wait` prints it with the message)
    const early = (x, more) => stillReading({ ...U(x), kind: 'ask', replyTo: 't0', ...more }, { J: [T('t0', w(480), null)] });
    assert(early('still reading that')?.prev === 480 && early("> still reading\n\nwhy is it bent?") === null && early('still reading', { kind: 'action' }) === null, 'stillReading');
    const r = chemPost(w(520)); assert(r.status === 0 && /long: 520 words unfolded: [^\n]*:::nitty/.test(r.stdout), 'said by post: ' + r.stdout);
  });
  await test('Chemistry on the page: \\ce with keys inside, molecules flat and in 3D, a key ties a group to the text, dragging turns it; light, dark, a read-only copy (#292)', async () => {
    const r = chemPost(['$$\\ce{\\k{acid}{NH4+} + H2O <=> \\k{base}{NH3} + H3O+}$$ {{ammonium|acid}}, $\\ce{SO4^2-}$.',
      '![Acetic acid, $\\ce{CH3COOH}$: {{the carboxyl group|carb}} & more](mol:C[C:1](=[O:1])[OH:1]?1=carb)', '![Water, [H2O] <b>](mol:O?3d=1&lone&delta)', '![Cis](mol:F/C=C\\F.C[N+](C)(C)C?skeletal)', '![Burning](mol:2[H][H].O=O>>2O?lone)'].join('\n\n'));
    assert(r.status === 0, r.stderr);
    const id = /posted message (\S+)/.exec(r.stdout)[1], M = `document.getElementById('m-${id}')`;
    await page.nav(`${BASE}/#/demo/learn`, 1000);
    await page.waitFor(`${M}?.querySelectorAll('.mol-svg').length === 7 && !window.__vizLoading`, { timeout: 20000 });
    const s = JSON.parse(await page.eval(`(() => { const m = ${M}, q = x => [...m.querySelectorAll(x)]; return JSON.stringify({
      keys: q('.katex [data-k]').map(e => e.dataset.k), subs: q('.katex-display [data-k="acid"] .vlist').length, bad: q('.katex-error, .math-error, .viz-err-msg').map(e => e.textContent),
      labels: q('.mol-svg').map(e => e.getAttribute('aria-label')), cap: q('.viz-caption')[0].innerText, capMath: !!q('.viz-caption')[0].querySelector('.katex'), capKey: q('.viz-caption .lk')[0]?.dataset.k,
      halo: q('.mol-halo').map(e => [e.dataset.k, e.style.getPropertyValue('--kc') !== '', e.querySelectorAll('circle').length]), lobes: q('.mol-3d .mol-lobe').length, deltas: q('.mol-3d .mol-delta').map(e => e.textContent), ops: q('.mol-op').map(e => e.textContent).join('') }); })()`));
    assert(s.keys.join() === 'acid,base' && s.subs && !s.bad.length, 'the reaction: ' + JSON.stringify(s));
    assert(s.labels.join() === 'C₂H₄O₂,H₂O,C₂H₂F₂,C₄H₁₂N⁺,H₂,O₂,H₂O' && s.ops === '2+→2', 'the molecules: ' + JSON.stringify(s));
    assert(s.capMath && s.capKey === 'carb' && /& more/.test(s.cap) && s.halo.length === 1 && s.halo[0][0] === 'carb' && s.halo[0][1] && s.halo[0][2] === 4, 'the caption and the group it names: ' + JSON.stringify(s));
    assert(s.lobes === 2 && s.deltas.sort().join() === 'δ+,δ+,δ−', 'water in space: ' + JSON.stringify(s));
    // pointing at the words lights the group
    await page.eval(`${M}.querySelector('.viz-caption .lk').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`);
    assert(await page.waitFor(`${M}.querySelector('.mol-halo').classList.contains('hl')`, { timeout: 3000 }), 'the group is not lit');
    await page.eval(`${M}.querySelector('.viz-caption .lk').dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))`);
    await page.eval(`${M}.querySelector('.mol-3d').scrollIntoView({ block: 'center' })`); await sleep(500);
    const spot = `(() => { const r = ${M}.querySelector('.mol-3d').getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`, look = `${M}.querySelector('.mol-3d').innerHTML`;
    const was = await page.eval(look), [x, y] = JSON.parse(await page.eval(spot));
    await page.drag(x, y, x + 60, y + 10);
    assert(await page.eval(look) !== was, 'dragging did not turn it');
    await page.shot('chemistry');
    await page.dark(false); await sleep(300); await page.shot('chemistry-light'); await page.dark(true);
    // a copy without a server carries what they are drawn with
    const out = path.join(os.tmpdir(), path.basename(HOME) + '-chem-copy');
    execFileSync(process.execPath, [BIN, 'readonly', out, '--topic', 'demo'], { env: ENV, stdio: 'pipe' });
    for (const f of ['components/molecules/web/vendor/openchemlib.js', 'components/molecules/web/vendor/shapes.json', 'vendor/katex/mhchem.min.js']) assert(fs.existsSync(path.join(out, f)), 'not in the copy: ' + f);
    fs.rmSync(out, { recursive: true, force: true });
  });
}
