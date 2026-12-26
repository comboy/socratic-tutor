// What a molecule's short text says, read once for both sides: `post` checks it (../component.js, Node),
// the browser draws it (embed.js). No DOM; OpenChemLib (vendor/) is handed in, because the browser
// loads it only when a molecule is on the page and Node only when a message holds one.
//
//   ref:  <species>[.<species>…][>><species>…][?h&skeletal&lone&delta&3d&1=<key>]
//   species: SMILES, with a whole number in front of it for how many (2O: two waters)

const V = { H: 1, He: 2, Li: 1, Be: 2, B: 3, C: 4, N: 5, O: 6, F: 7, Ne: 8, Na: 1, Mg: 2, Al: 3, Si: 4, P: 5, S: 6, Cl: 7, Ar: 8, K: 1, Ca: 2, Se: 6, Br: 7, Kr: 8, I: 7, Xe: 8 };   // valence electrons
// Pauling's electronegativities, for which end of a bond is δ−
const EN = { H: 2.20, Li: 0.98, Be: 1.57, B: 2.04, C: 2.55, N: 3.04, O: 3.44, F: 3.98, Na: 0.93, Mg: 1.31, Al: 1.61, Si: 1.90, P: 2.19, S: 2.58, Cl: 3.16, K: 0.82, Ca: 1.00, Se: 2.55, Br: 2.96, I: 2.66 };
const POLAR = 0.4;   // the textbook line between a polar and a nonpolar bond: C–H (0.35) is nonpolar, O–H (1.24) polar
const METALS = new Set(['Li', 'Be', 'Na', 'Mg', 'Al', 'K', 'Ca']);
// how many bonds an atom of the second row (and H) can have, by its charge: nothing past an octet
const most = { H: q => 1 - Math.abs(q), B: q => 3 - q, C: q => 4 - Math.abs(q), N: q => 3 + q, O: q => 2 + q, F: q => 1 + q };
const FLAGS = ['h', 'skeletal', 'lone', 'delta', '3d'];
const R = 'Lr';                 // stands in for * (R, "the rest"), which the library reads as a carbon
export const FULL_UP_TO = 4;    // with this many atoms besides hydrogen, or fewer, every atom is drawn
export const MAX_3D = 40;

const sub = n => (n > 1 ? String(n).replace(/\d/g, d => '₀₁₂₃₄₅₆₇₈₉'[d]) : '');
const sup = q => (q ? (Math.abs(q) > 1 ? String(Math.abs(q)).replace(/\d/g, d => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d]) : '') + (q > 0 ? '⁺' : '⁻') : '');

// -> { sides: [[{ smiles, n }]] (two for a reaction), opts, keys: { 1: 'acid' }, problems: [{ why, error }] }
export function parseRef(ref) {
  const [text, query = ''] = String(ref).split(/\?(.*)/s), problems = [], opts = {}, keys = {};
  for (const kv of query.split('&').filter(Boolean)) {
    const [k, v] = kv.split(/=(.*)/s);
    if (FLAGS.includes(k)) opts[k] = v !== '0';
    else if (/^\d+$/.test(k) && v) keys[k] = v;
    else problems.push({ why: `"${kv}" is not one of ${FLAGS.map(f => '?' + f).join(' ')}, or <atom number>=<key>`, error: true });
  }
  if (opts.h && opts.skeletal) problems.push({ why: 'h (every atom) and skeletal are opposites: take one', error: true });
  const sides = text.split('>>').map(side => side.split('.').filter(Boolean).map(s => { const m = s.match(/^(\d*)(.*)$/s); return { smiles: m[2], n: Number(m[1] || 1) }; }));
  if (sides.some(s => s.some(m => !m.n))) problems.push({ why: 'a 0 in front of a molecule: how many is 1 or more', error: true });
  if (sides.length > 2 || sides.some(s => !s.length)) problems.push({ why: sides.length > 2 ? 'more than one >>' : text ? 'a side of the reaction is empty' : 'no molecule: write its SMILES, e.g. mol:CCO', error: true });
  return { sides, opts, keys, problems };
}

const clean = e => String(e?.message || e).replace(/^.*?SmilesParser: /, '').replace(/^Class\$\S+ /, '');
function preCheck(s) {
  let open = 0;
  for (const c of s) { if (c === '(') open++; if (c === ')' && --open < 0) break; }
  if (open) return 'its round brackets don\'t pair up';
  if ((s.match(/\[/g) || []).length !== (s.match(/\]/g) || []).length) return 'its square brackets don\'t pair up';
  if (/%(?!\d\d)/.test(s)) return 'a % must be followed by two digits (a ring number)';
  if (/^[A-Z][A-Za-z]*\d/.test(s) && !/[()=#@[\]]/.test(s) && /^([A-Z][a-z]?\d*)+$/.test(s) && /H/.test(s)) return 'that is a formula, not SMILES: hydrogens are left out (water is O, ammonia N, ethanol CCO), and an ion is in square brackets ([NH4+])';
  return null;
}

// One species -> { atoms: [{ el, x, y, q, h, iso, map, lone, odd, d }], bonds: [{ a, b, order, wedge, ring }], problems, mol }
//   h: hydrogens on it (not atoms of their own) · lone: its lone pairs · odd: one electron on its own
//   d: +1, −1 or 0, its partial charge; hd: its hydrogens' · x, y in bond lengths, y down
export function species(OCL, smiles) {
  const problems = [], bad = why => problems.push({ why, error: true });
  const pre = preCheck(smiles);
  if (pre) { bad(pre); return { atoms: [], bonds: [], problems }; }
  let mol;
  try { mol = OCL.Molecule.fromSmiles(smiles.replace(/\[\*(:\d+)?\]|\*/g, (_, m = '') => `[${R}${m}]`)); }
  catch (e) { bad(`not SMILES: ${clean(e)}`); return { atoms: [], bonds: [], problems }; }
  if (!mol.getAllAtoms()) { bad('no atoms in it'); return { atoms: [], bonds: [], problems }; }
  mol.ensureHelperArrays(OCL.Molecule.cHelperRings);
  const atoms = Array.from({ length: mol.getAllAtoms() }, (_, i) => ({ el: mol.getAtomLabel(i) === R ? 'R' : mol.getAtomLabel(i), x: mol.getAtomX(i), y: mol.getAtomY(i), q: mol.getAtomCharge(i),
    h: mol.getImplicitHydrogens(i), iso: mol.getAtomMass(i) || 0, map: mol.getAtomMapNo(i) || 0, sum: mol.getImplicitHydrogens(i), pull: 0 }));
  const M = OCL.Molecule, rings = mol.getRingSet(), bonds = [];
  for (let i = 0; i < mol.getAllBonds(); i++) {
    const a = mol.getBondAtom(0, i), b = mol.getBondAtom(1, i), type = mol.getBondType(i), order = Math.max(1, mol.getBondOrder(i));
    bonds.push({ a, b, order, wedge: type === M.cBondTypeUp ? 'up' : type === M.cBondTypeDown ? 'down' : null, ring: null });
    atoms[a].sum += order; atoms[b].sum += order;
  }
  for (let r = 0; r < rings.getSize(); r++) {
    const at = rings.getRingAtoms(r), c = { x: 0, y: 0 };
    for (const i of at) { c.x += atoms[i].x / at.length; c.y += atoms[i].y / at.length; }
    for (const i of rings.getRingBonds(r)) if (bonds[i]) bonds[i].ring ||= c;
  }
  // polar bonds: who pulls the electrons
  const pull = (x, y) => { const d = (EN[y] ?? NaN) - (EN[x] ?? NaN); return Math.abs(d) >= POLAR ? d : 0; };   // > 0: y takes them from x
  for (const { a, b, order } of bonds) { const d = pull(atoms[a].el, atoms[b].el) * order; atoms[a].pull += d; atoms[b].pull -= d; }
  for (const t of atoms) {
    const h = pull(t.el, 'H'); t.pull += h * t.h; t.hd = h && t.h ? -Math.sign(h) : 0;
    t.d = t.q ? 0 : Math.sign(Math.round(t.pull * 100));
    const e = V[t.el] == null ? 0 : V[t.el] - t.q - t.sum;
    t.lone = Math.max(0, Math.floor(e / 2)); t.odd = e > 0 && e % 2 === 1;
    const name = `${t.el}${t.h ? 'H' + (t.h > 1 ? t.h : '') : ''}`, max = most[t.el]?.(t.q);
    if (max != null && t.sum > max) bad(`${name} has ${t.sum} bonds, and ${t.el}${t.q ? ` with charge ${t.q > 0 ? '+' : ''}${t.q}` : ''} has at most ${Math.max(0, max)}${t.el === 'N' && !t.q ? ' (four bonds: its charge is missing, [NH4+])' : t.el === 'O' && !t.q ? ' (three bonds: its charge is missing, [OH3+])' : ''}`);
    else if (t.odd && !METALS.has(t.el)) problems.push({ why: `${name} is left with an unpaired electron: right for a radical (NO, •OH); otherwise a hydrogen, a charge or a bond is missing`, error: false });
  }
  // (the library counts the rest: S, P, Cl… and rings whose alternating double bonds can't be placed)
  if (!problems.some(p => p.error)) try { mol.validate(); } catch (e) { if (/valence exceeded/.test(e.message)) bad('an atom has more bonds than it can have'); }
  return { atoms, bonds, problems, mol };
}
export const heavy = m => m.atoms.filter(a => a.el !== 'H').length;

// -> { C: 2, H: 6, O: 1 } and the charge of a species
export function count(m) {
  const n = {}; let q = 0;
  for (const a of m.atoms) { n[a.el] = (n[a.el] || 0) + 1; if (a.h) n.H = (n.H || 0) + a.h; q += a.q; }
  return { n, q };
}
export function formula(m) {
  const { n, q } = count(m), els = Object.keys(n).sort((a, b) => (n.C ? (b === 'C') - (a === 'C') || (b === 'H') - (a === 'H') : 0) || (a < b ? -1 : 1));
  // (no carbon: the order people write, from the least to the most electronegative, hydrogen before O, S and the halogens)
  if (!n.C) { const at = e => (e === 'H' ? (n.N || n.P || n.B || n.Si ? 9 : 2.1) : EN[e] ?? 2); els.sort((a, b) => at(a) - at(b)); if (n.O && els.at(-1) === 'H' && els.length > 2) els.unshift(els.pop()); }
  if (n.O && n.H && els.length === 2 && q < 0) els.reverse();   // OH⁻
  return els.map(e => e + sub(n[e])).join('') + sup(q);
}

// The whole of a ref -> { sides: [[{ ...species, n, formula }]], opts, keys, problems, text }
export function read(OCL, ref) {
  const { sides, opts, keys, problems } = parseRef(ref);
  if (problems.some(p => p.error)) return { sides: [], opts, keys, problems, text: '' };
  const out = sides.map(side => side.map(s => {
    const m = species(OCL, s.smiles);
    for (const p of m.problems) problems.push({ ...p, why: `${s.smiles}: ${p.why}` });
    if (opts['3d'] && !m.problems.some(p => p.error)) { const n = m.atoms.reduce((k, a) => k + 1 + a.h, 0); if (n > MAX_3D) problems.push({ why: `${s.smiles}: ${n} atoms is too many for 3d here (${MAX_3D} at most): draw it flat`, error: true }); }
    return { ...m, n: s.n, smiles: s.smiles, formula: formula(m) };
  }));
  const maps = new Set(out.flat().flatMap(m => m.atoms.map(a => a.map)));
  for (const k of Object.keys(keys)) if (!maps.has(Number(k))) problems.push({ why: `${k}=${keys[k]}: no atom is numbered ${k} (write it in the SMILES: [OH:${k}])`, error: true });
  if (out.length === 2 && !problems.some(p => p.error)) {
    const total = side => { const t = {}; for (const m of side) { const { n, q } = count(m); for (const e in n) t[e] = (t[e] || 0) + n[e] * m.n; t.charge = (t.charge || 0) + q * m.n; } return t; };
    const [l, r] = out.map(total), off = [...new Set([...Object.keys(l), ...Object.keys(r)])].filter(e => (l[e] || 0) !== (r[e] || 0));
    if (off.length) problems.push({ why: `not balanced: ${off.map(e => `${e} ${l[e] || 0} → ${r[e] || 0}`).join(', ')} (a number in front of a molecule says how many: 2O)`, error: false });
  }
  return { sides: out, opts, keys, problems, text: out.map(side => side.map(m => (m.n > 1 ? m.n + ' ' : '') + m.formula).join(out.length > 1 ? ' + ' : ', ')).join(' → ') };
}
