// ![caption](mol:<SMILES>) in a lesson or a page: the molecule, drawn (README.md has the syntax). The
// library (a megabyte) is loaded with the first molecule on the page; after that a drawing is
// made in the same moment as the text around it, so nothing moves.
import { registerEmbed, registerViz, h, t } from '../../../js/host.js';
import { read, parseRef, heavy, FULL_UP_TO } from './chem.js';
import { flat } from './flat.js';
import { shape } from './shape.js';
import { space } from './space.js';

let OCL = null, loading = null, numbers = null, asking = null;
const lib = () => (loading ||= import('./vendor/openchemlib.js').then(m => (OCL = m)).catch(e => { loading = null; throw e; }));
const tables = () => (asking ||= fetch(new URL('./vendor/shapes.json', import.meta.url)).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).then(j => (numbers = j)).catch(e => { asking = null; throw e; }));
const shapes = new Map();   // SMILES -> its shape: worked out once (a sugar takes a second)

function draw(box, ref, ctx) {
  const r = read(OCL, ref), bad = r.problems.find(p => p.error);
  if (bad) throw new Error(bad.why);
  const { opts, keys } = r, keyOf = n => keys[n] || null, row = h('div', { class: 'mol-row' });
  r.sides.forEach((side, i) => {
    if (i) row.append(h('span', { class: 'mol-op mol-arrow', text: '→' }));
    side.forEach((m, j) => {
      if (j && r.sides.length > 1) row.append(h('span', { class: 'mol-op', text: '+' }));
      const full = opts.skeletal ? false : !!(opts.h || opts.lone || opts.delta || heavy(m) <= FULL_UP_TO);
      let svg;
      if (opts['3d']) {
        if (!shapes.has(m.smiles)) shapes.set(m.smiles, shape(OCL, m, () => numbers));
        svg = space(shapes.get(m.smiles), { ...opts, keyOf, color: ctx.color, label: m.formula });
      } else svg = flat(m, { full, lone: opts.lone, delta: opts.delta, keyOf });
      row.append(h('span', { class: 'mol-species' }, m.n > 1 ? h('span', { class: 'mol-op mol-n', text: String(m.n) }) : null, svg));
    });
  });
  box.append(row);
  if (opts['3d']) box.append(h('div', { class: 'mol-hint', text: t('drag to turn it') }));
}

registerEmbed('mol');
registerViz('mol', (el, spec, ctx) => {
  const ref = String(spec?.ref || ''), caption = String(spec?.caption || ''), box = h('div', { class: 'mol-box' });
  el.append(box);
  // (words, formulas and links; a < in it is a sign, not HTML)
  if (caption) el.append(ctx.md(caption.replace(/((?<!\\)\$[^$\n]+\$|\\\(.*?\\\)|\\\[.*?\\\]|`[^`\n]+`)|</g, (_, keep) => keep || '&lt;'), 'viz-caption'));
  const three = !!parseRef(ref).opts['3d'];
  const go = () => {
    try { draw(box, ref, ctx); ctx.mountAll(el); }
    catch (e) { box.replaceChildren(h('div', { class: 'viz-err-msg', text: `${t('This molecule could not be drawn: ')}${e.message}` }), h('code', { text: ref })); }
  };
  if (OCL && (!three || numbers)) return go();
  // (while it loads: room for a small one; what checks or prints a page waits on this count, as for a prepared visual)
  box.classList.add('mol-loading');
  window.__vizLoading = (window.__vizLoading || 0) + 1;
  Promise.all([lib(), three ? tables() : null]).then(go, e => box.replaceChildren(h('div', { class: 'viz-err-msg', text: `${t('This molecule could not be drawn: ')}${e.message}` })))
    .finally(() => { box.classList.remove('mol-loading'); window.__vizLoading--; });
});
