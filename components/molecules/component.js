// The molecules component's hooks into the app on the server side (components/README.md says what
// each hook is). Read by app/components.js; nothing else of the app reaches into this folder.
'use strict';

// (a megabyte: read only when a message holds a molecule)
let OCL = null;
const lib = () => (OCL ||= require('./web/vendor/openchemlib.js'));

module.exports = {
  about: 'Molecules drawn from a line of text (SMILES): ![Ethanol](mol:CCO), flat or in 3D, with lone pairs, partial charges and reactions',
  // ![caption](mol:<SMILES>) in a message or page, for post and check: SMILES that is no molecule is
  // refused with why; what will be drawn is said back as a formula (a note), since SMILES can be fine and the wrong molecule
  markup() {
    const H = require('../../app/host');
    return text => {
      if (!/\]\(mol:/.test(String(text || ''))) return [];
      const C = require('./web/chem.js'), out = [], add = (id, why, more) => out.push({ type: 'mol', id, why, error: false, ...more });
      for (const e of H.embedsOf(text, 'mol')) {
        if (e.broken) { add(e.broken.slice(0, 80), 'the SMILES holds a space, or its round brackets don\'t pair up (or the square ones of its caption)', { error: true }); continue; }
        if (!e.image) { add(e.ref, `written as a link: a molecule is an image line, ![caption](mol:${e.ref}), on its own line`, { error: true }); continue; }
        const r = C.read(lib(), e.ref), before = out.length;
        for (const p of r.problems) add(e.ref, p.why, { error: p.error });
        if (r.opts['3d'] && !r.problems.some(p => p.error)) for (const m of r.sides.flat()) {
          try { require('./web/shape.js').shape(lib(), m, () => require('./web/vendor/shapes.json')); } catch (err) { add(e.ref, `${m.smiles}: ${err.message}`, { error: true }); }
        }
        if (!e.alone) add(e.ref, 'not on a line of its own: it is drawn as a block, so give it its own line');
        if (r.text && !out.slice(before).some(p => p.error)) add(e.ref, `draws ${r.text}`, { note: true });
      }
      return out;
    };
  },
};
