# Molecules

`![Ethanol](mol:CCO)` in a message, a card or a page: the molecule, drawn in the app's own colours,
light and dark. The text is SMILES, the usual one-line notation for a structure, which a language
model writes fluently. Before this a tutor composed about 3 KB of SVG by hand for each molecule.
The syntax is in `docs/formats.md`, "Molecules".

## How it works

- `web/chem.js` reads the text into atoms and bonds with OpenChemLib, and says what is wrong with it.
  `post` and the browser both use it, so what passes is what is drawn. On top of the library's own errors:
  brackets that don't pair, a formula written in place of SMILES (`H2O`), too many bonds (`[NH4]` without its
  charge), an electron left over, a reaction that doesn't balance.
- `web/flat.js` draws it flat. Only the atoms' places and the wedges come from OpenChemLib. Its own SVG has
  fixed colours, no lone pairs or δ's, and prints chirality notes, so the drawing is ours.
- `web/shape.js` works out the shape in space for `3d`, `web/space.js` draws it (SVG, turned by dragging or
  with the arrow keys; it prints).
- `web/embed.js` puts it in the message. The library (1.1 MB, about 60 ms) is loaded with the first molecule
  on a page, the 3D tables (1 MB) with the first `3d`.

## What to trust

- **Lone pairs**: counted from the valence electrons, main group only. A transition metal shows none.
- **δ+ and δ−**: the textbook rule, not a calculation. A bond is polar from 0.4 on Pauling's scale (C–H is
  not, O–H is); an atom's sign is the sum over its bonds; an atom with a full charge shows that instead.
- **3D**: the MMFF94 force field, so water is 104° and ammonia 106°. It has no numbers for boron or xenon,
  and gets SF4 and SO3 wrong; when such an atom is in the middle of all the others the ideal VSEPR shape is
  drawn (SF6, PCl5, XeF4, BF3, SO2). Any other molecule it can't do is refused, not guessed. Lone pairs in 3D
  are placed as far from the bonds and each other as they get. A big ring takes about a second, once.
- **SMILES can be valid and the wrong molecule**: `post` prints the formula it draws.

## Why OpenChemLib

Checked 2026-12-26, sizes unpacked: SmilesDrawer 2.4.2 (MIT, 197 KB) draws well but doesn't check valences
and has no 3D; RDKit's minimal build 2026.9.3 (BSD-3, 7.5 MB of WebAssembly) is the reference, but
heavy for a page and has to be started asynchronously, also in `post`; 3Dmol.js 3.0.0 (BSD-3) only shows
coordinates made elsewhere, in WebGL. OpenChemLib is one plain ES module that Node and the browser load as it is,
and it also holds a structure editor (`CanvasEditor`), if answers are ever to be drawn.

## Vendored (`web/vendor/`)

| File | What | From |
|---|---|---|
| `openchemlib.js` | OpenChemLib JS 9.26.0, unchanged (sha256 `2d7fb693bc4ee83dbc8d3a2fd3cd7edcc0195ac2af3b5daac948b4f99cede4b3`) | `dist/openchemlib.js` of https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz |
| `shapes.json` | the torsion, bond length and MMFF94 tables of its `dist/resources.json` (the keys with `/cod/` and `/mmff94/`; the toxicity and drug-likeness ones left out) | the same package |
| `openchemlib.LICENSE.txt` | BSD-3-Clause, (c) 2015-2017 cheminfo | its `LICENSE` |

Source: https://github.com/cheminfo/openchemlib-js. The package's install scripts were not run.
