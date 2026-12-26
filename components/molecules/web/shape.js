// A molecule's shape in space, for ?3d. Where the atoms go: OpenChemLib's conformer generator and the
// MMFF94 force field (water comes out at 104°, ammonia 106°). The force field has no numbers for
// boron, xenon, or phosphorus and sulfur with five and six bonds; for one of those in the middle of its
// neighbours (and for SF4, SO3 and the like, which it gets wrong) the textbook's VSEPR shapes are used, and anything else is refused rather than guessed.
// Used by post (../component.js, to refuse) and embed.js (to draw). No DOM.
const RADIUS = { H: 0.31, B: 0.84, C: 0.76, N: 0.71, O: 0.66, F: 0.57, Si: 1.11, P: 1.07, S: 1.05, Cl: 1.02, Se: 1.20, Br: 1.20, Xe: 1.40, I: 1.39 };   // covalent, Å
export const radius = el => RADIUS[el] ?? 1.3;
const S3 = Math.sqrt(3) / 2, T = 1 / Math.sqrt(3);
// directions of 2 to 6 electron domains; the ones a lone pair takes first come first
const DOMAINS = {
  1: [[1, 0, 0]], 2: [[1, 0, 0], [-1, 0, 0]], 3: [[0, 1, 0], [S3, -0.5, 0], [-S3, -0.5, 0]],
  4: [[T, T, T], [-T, -T, T], [-T, T, -T], [T, -T, -T]],
  5: [[1, 0, 0], [-0.5, S3, 0], [-0.5, -S3, 0], [0, 0, 1], [0, 0, -1]],
  6: [[0, 0, 1], [0, 0, -1], [1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0]],
};
const add = (a, b, k = 1) => a.map((v, i) => v + k * b[i]), dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const n = Math.hypot(...a) || 1; return a.map(v => v / n); };

// k directions as far from these and from each other as they get (lone pairs repel too)
function apart(fixed, k) {
  let p = DOMAINS[Math.min(6, Math.max(k, 1))].slice(0, k).map((d, i) => unit(add(d, [0.13 * (i + 1), -0.21, 0.17 * i])));
  const away = fixed.reduce((s, f) => add(s, f, -1), [0, 0, 0]);
  if (Math.hypot(...away) > 0.05) p = p.map(d => unit(add(d, unit(away), 1.2)));
  for (let step = 0; step < 400; step++) p = p.map((d, i) => {
    let push = [0, 0, 0];
    for (const o of [...fixed, ...p.filter((_, j) => j !== i)]) { const v = add(d, o, -1), r = Math.max(0.05, Math.hypot(...v)); push = add(push, v, 1 / r ** 3); }
    push = add(push, d, -dot(push, d));
    return unit(add(d, push, 0.08));
  });
  return p;
}

let registered = false;
// m: a species (chem.js); numbers(): the library's tables (vendor/shapes.json), asked for once
// -> { atoms: [{ el, q, map, d, at: [x, y, z] Å }], bonds: [{ a, b, order }], pairs: [{ of, dir }] }
export function shape(OCL, m, numbers) {
  if (m.atoms.some(a => a.el === 'R')) throw new Error('a molecule with an R (*) has no shape of its own: draw it flat');
  if (!registered) { OCL.Resources.register(numbers()); registered = true; }
  const heavyN = m.atoms.length, atoms = m.atoms.map(a => ({ el: a.el, q: a.q, map: a.map, d: a.d, lone: a.lone })), bonds = m.bonds.map(({ a, b, order }) => ({ a, b, order }));
  m.atoms.forEach((a, i) => { for (let k = 0; k < a.h; k++) { bonds.push({ a: i, b: atoms.length, order: 1 }); atoms.push({ el: 'H', q: 0, map: a.map, d: a.hd, lone: 0 }); } });
  const near = atoms.map(() => []);
  for (const b of bonds) { near[b.a].push({ i: b.b, order: b.order }); near[b.b].push({ i: b.a, order: b.order }); }
  // Never asked of the force field, which gets them wrong: five domains or more (it makes SF4 a
  // tetrahedron), and one atom of the third row or below with double bonds in the middle (SO3 a pyramid, SO2 113°)
  const wide = atoms.some((a, i) => near[i].length + a.lone > 4 && near[i].length > 1)
    || (near.some((n, i) => n.length > 1 && n.length === atoms.length - 1 && !['C', 'N', 'O'].includes(atoms[i].el) && n.some(x => x.order > 1)));
  let mol = null, known = false;
  if (atoms.length > 1 && !wide) {
    const src = OCL.Molecule.fromSmiles(m.smiles); src.ensureHelperArrays(OCL.Molecule.cHelperRings); src.addImplicitHydrogens();
    try { mol = new OCL.ConformerGenerator(42).getOneConformerAsMolecule(src); } catch {}
    if (mol) try { new OCL.ForceFieldMMFF94(mol, 'MMFF94s').minimise(); known = true; } catch {}
  }
  let pairs = null;
  if (mol && (known || atoms.length === 2)) {
    atoms.forEach((a, i) => { a.at = [mol.getAtomX(i), mol.getAtomY(i), mol.getAtomZ(i)]; });
    // (the library puts the hydrogens after the rest, in its own order: bonds as it has them)
    if (mol.getAllAtoms() !== atoms.length) throw new Error('its shape could not be worked out');
    const hs = []; for (let b = 0; b < mol.getAllBonds(); b++) { const x = mol.getBondAtom(0, b), y = mol.getBondAtom(1, b), h = Math.max(x, y), c = Math.min(x, y); if (h >= heavyN) hs.push([c, h]); }
    for (const [c, h] of hs) { const b = bonds.find(b => b.b >= heavyN && b.a === c && !b.done); if (b) { near[c].find(n => n.i === b.b && !n.done).done = true; b.done = true; b.to = h; } }
    for (const b of bonds) if (b.to != null) { const a = m.atoms[b.a]; b.b = b.to; atoms[b.to] = { ...atoms[b.to], el: 'H', q: 0, map: a.map, d: a.hd, lone: 0 }; }
    atoms.forEach((_, i) => { near[i] = bonds.filter(b => b.a === i || b.b === i).map(b => ({ i: b.a === i ? b.b : b.a, order: b.order })); });
  } else if (atoms.length === 1) atoms[0].at = [0, 0, 0];
  else {
    const c = near.findIndex(n => n.length === atoms.length - 1), dom = c < 0 ? null : DOMAINS[near[c].length + atoms[c].lone];
    if (!dom) throw new Error('no force field for one of its atoms, so its shape would be a guess: draw it flat, or prepare a visual');
    atoms[c].at = [0, 0, 0];
    near[c].forEach((n, k) => { atoms[n.i].at = dom[atoms[c].lone + k].map(v => v * (radius(atoms[c].el) + radius(atoms[n.i].el))); });
    pairs = dom.slice(0, atoms[c].lone).map(dir => ({ of: c, dir }));
  }
  const mid = atoms.reduce((s, a) => add(s, a.at, 1 / atoms.length), [0, 0, 0]);
  for (const a of atoms) a.at = add(a.at, mid, -1);
  const out = pairs || [];
  atoms.forEach((a, i) => {
    if (!a.lone || out.some(p => p.of === i)) return;
    const dirs = near[i].map(n => unit(add(atoms[n.i].at, a.at, -1)));
    // the two pairs of a C=O oxygen lie in the plane of the carbon's bonds
    const [n] = near[i], other = near[i].length === 1 && n.order === 2 && a.lone === 2 && near[n.i].find(x => x.i !== i);
    if (other) {
      const back = dirs[0].map(v => -v), side = add(atoms[other.i].at, atoms[n.i].at, -1), flat = add(side, back, -dot(side, back));
      if (Math.hypot(...flat) > 0.1) { const u = unit(flat); for (const s of [1, -1]) out.push({ of: i, dir: add(back.map(v => v / 2), u, s * S3) }); return; }
    }
    for (const dir of apart(dirs, a.lone)) out.push({ of: i, dir });
  });
  return { atoms, bonds: bonds.map(({ a, b, order }) => ({ a, b, order })), pairs: out };
}

// How to hold it at first: its longest direction across, its thinnest towards the eye, tilted a little
// so that what is behind shows. -> a 3×3 matrix (rows)
export function firstLook(atoms) {
  const axis = (seen) => {
    let v = unit([0.62, 0.35, 0.7].map((x, i) => x + 0.1 * i));
    for (let k = 0; k < 60; k++) { let n = [0, 0, 0]; for (const a of atoms) n = add(n, a.at, dot(a.at, v)); for (const s of seen) n = add(n, s, -dot(n, s)); if (Math.hypot(...n) < 1e-9) { n = Math.abs(v[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]; for (const s of seen) n = add(n, s, -dot(n, s)); } v = unit(n); }
    return v;
  };
  const x = axis([]), y = axis([x]);
  return turn([x, y, cross(x, y)], 0.35, 0.3);
}
// turned by a radians left–right and b up–down, as the eye sees it
export function turn(m, a, b) {
  const mul = (p, q) => p.map(r => [0, 1, 2].map(j => r[0] * q[0][j] + r[1] * q[1][j] + r[2] * q[2][j]));
  const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
  return mul([[1, 0, 0], [0, cb, -sb], [0, sb, cb]], mul([[ca, 0, sa], [0, 1, 0], [-sa, 0, ca]], m));
}
