# Tools a subject could use

For whoever starts a course, or builds for one. The learner's intent (feedback #292): words and
options are not the best way to show or to answer everything. A maths course may want an equation
typed and drawn, an anatomy course a place pointed at. What serves is a judgement about this learner
and this lesson, so this is what there is, what each would give, and what we would pick: options,
not a list to work through. Most courses need nothing from it at first.

Three questions settle most cases:

- **Does the learner do something with it that words can't show?** Pointing at the structure or
  drawing the molecule shows a picture of the subject that a sentence hides. Looking at a nicer
  picture rarely needs a library: `viz js`, prepared visuals (`docs/visuals.md`) and d3 are here,
  and you can draw most things.
- **How does the answer reach you?** You read text. A tool with a compact text form (LaTeX, SMILES,
  ABC notation, a program's output, a named region) is worth ten that end in pixels.
- **What does it cost to have?** The app runs offline with no build step and no dependencies: what
  comes in is a file or a few in `web/vendor/` or a component's folder, with its licence and version
  beside it, loaded only when a question uses it.

## What is here

A question asks for its answer in another form with a line, `[answer: math]` or `[answer: point]`
(`docs/formats.md`, "An answer in another form"). The text box always stays. A new form is one
object registered in the browser, plus, when the server should check or read it, one in
`web/js/forms.js` or a component's `answerForms` (`web/js/answer.js` and `web/js/forms.js` say what
each half holds; `web/js/answer-point.js` is a whole one in a hundred lines). Worth building when
a course asks the same kind of thing week after week; once or twice, ask for a photo of their paper
(the box takes files) or for words.

Forms that need no library: putting steps in order, matching pairs, a number line, a point or a
curve on axes, labels on a drawing.

## By subject

Checked 2026-12-26 at each project's repository and package: licence as its licence file has it, the
size of the minified file (gzipped in brackets where measured), the last release. "File": it can be
vendored as it is. Check again before you bring one in.

| Subject | Tool | What it gives the learner | Licence · size · last release | Fits here? How the answer reaches you |
|---|---|---|---|---|
| Maths, typing | **asciimath2tex** (in use) | `sqrt(x+1)/2` typed plainly, drawn as they type | Apache-2.0 · 25 KB · 2024, repository active | File (ES module). LaTeX |
| | **MathLive** | a real equation editor: fractions filled in place, its own maths keyboard on a phone, speech for screen readers | MIT · 827 KB (229) + 300 KB fonts, the KaTeX ones · Oct 2026 | File (ES module), no CDN if `fontsDirectory` is set. LaTeX. See below |
| | MathQuill | the older editor of this kind | MPL-2.0 · 73 KB, needs jQuery · npm release from 2016 | MathLive instead |
| Checking maths | math.js | evaluate or simplify, compare numerically | Apache-2.0 · 639 KB · Nov 2026 | File. You can judge an equation yourself; for drills graded on the spot |
| Plots, geometry | **JSXGraph** | points to drag, constructions, functions with sliders | MIT or LGPL · 1 MB (259) · Dec 2026 | File (ES module). Coordinates of what they moved, as text |
| | d3 (here), function-plot | a curve to look at | function-plot MIT · 208 KB · Dec 2026 | d3 with `viz plot` is enough to look at one |
| | GeoGebra | the best known geometry app | source under the EUPL; the apps and web services non-commercial only | Not to vendor in a project meant to be shared: link to it |
| Chemistry | mhchem (KaTeX's own), SmilesDrawer, OpenChemLib, Ketcher, JSME, 3Dmol.js | reaction equations; a molecule drawn from SMILES; one drawn by the learner; one in 3D | Apache-2.0 33 KB; MIT 193 KB; BSD 1.1 MB; Apache-2.0 21 MB; BSD (its package) 0.4–1.2 MB; BSD 567 KB | Files, Ketcher too big. SMILES or a molfile is text you read. Built as work of its own (#292) |
| Anatomy, histology | `[answer: point]` (here), the 3D body (`components/body/`) | find it on the picture | ours | A named region, or coordinates |
| | **OpenSeadragon** | zoom into a slide as under a microscope | BSD-3 · 344 KB (87) · Sep 2026 | File; the slide cut into tiles once, on the computer. The place in the slide |
| | Annotorious | outline a structure rather than point at it | BSD-3 · 114 KB · Dec 2026 | File. A polygon, comparable with a region |
| Circuits | CircuitJS1 (Falstad) | build a circuit and watch the current | GPL-2.0 · a page of its own, needs a build · active | Its licence is not one to mix in: a link, or a separate page. A circuit exports as text |
| | DigitalJS; Wokwi elements | logic circuits simulated; pictures of boards and parts | BSD-2 2.3 MB, Feb 2026; MIT 436 KB, Mar 2026 | Files. A circuit as JSON |
| Code | **CodeJar** | an editor that indents and colours | MIT · 13 KB · Nov 2026 | File (ES module). The program itself |
| | CodeMirror 6 | the full editor | MIT · its parts have to be bundled first · 2025, now on its author's own server | Needs a build step, so only as a bundle made once |
| | **MicroPython**; Pyodide | run Python in the page | MIT · 0.5 MB; MPL-2.0 · 13 MB, with numpy and others on top | Files. Their code and what it printed. JavaScript needs nothing (a sandboxed frame or worker) |
| | sql.js | a database to query | MIT · 0.7 MB · Nov 2026 | File + wasm. The query and its rows |
| Music | **abcjs** | notation drawn and played from ABC text | MIT · 501 KB (149) · Nov 2026 | File. ABC is text you both read and write |
| | VexFlow, OpenSheetMusicDisplay | finer engraving; MusicXML scores | MIT 1 MB, Dec 2026; BSD-3 1.5 MB, Nov 2026 | Files. To look at more than to answer with |
| Maps, time | **Leaflet** | a map to click and zoom | BSD-2 · 144 KB (42) · 2023, repository active | File, but map tiles come from the net. For country outlines d3 with world-atlas (ISC, 105 KB) works offline |
| | vis-timeline | many events on a zoomable line | Apache-2.0 or MIT · 515 KB · Dec 2026 | File. A drawn timeline is usually enough |
| Languages | **Hanzi Writer** | write a character stroke by stroke, checked as they go | MIT · 36 KB (11) · Sep 2025; the strokes under the Arphic licence, 3 KB a character | File; give it the strokes yourself, by default it fetches them from a CDN. Which strokes were wrong |
| | signature_pad | write or sketch freely | MIT · 16 KB · Dec 2026 | File. An image, sent as an attached picture |
| | WanaKana | type kana on a Latin keyboard | MIT · 20 KB · 2023 | File. Text |
| Physics | **Matter.js**; Planck | bodies that fall and collide | MIT · 82 KB (26) · 2024; MIT · 290 KB · Oct 2026 | Files. The numbers they set. A known formula is better drawn exactly, in a visual |
| | PhET | finished simulations, well tested in teaching | those published before 29 March 2026 CC BY 4.0; later ones not, and moving to non-commercial | Link to one, or keep an older one with its credit; read the licence page first |
| Diagrams | Cytoscape.js; SortableJS | a graph they build; dragging into order | MIT 433 KB, Dec 2026; MIT 44 KB, Feb 2026 | Files. Edges, or an order, as text. Ordering needs no library if buttons move the steps too |

Pictures: Wikimedia Commons through `bin/learn image` comes with its credit. The big open histology
collections found (Digital Histology at VCU, the Open University's, Maastricht's on AnatomyTOOL) are
CC BY-NC-SA: fine for one learner's own data home, not for the shared code.

## What we would do

- **Maths: what is here, then MathLive for a course that is mostly maths.** Nearly all of it would
  sit unused in a course that wants a formula a week: it is larger than all three libraries in
  `web/vendor/` together, and it takes over the keyboard on a phone. The plain typing covers a
  formula and a short working, and shows at once how it was read. When a learner writes equations
  daily, or stumbles over the plain typing, MathLive is the one to try: vendor `mathlive.min.mjs`,
  point `MathfieldElement.fontsDirectory` at `vendor/katex/fonts` (the same fonts) and
  `soundsDirectory` at null, and register it as `math`: its value is LaTeX, so nothing else changes.
- **Anatomy and histology: point first.** OpenSeadragon when a slide is worth moving around in.
- **Programming: CodeJar with MicroPython**, as a component, on the first course that has exercises.
- **Music: abcjs; characters: Hanzi Writer; geometry: JSXGraph.** Each is small for what it gives, and
  its result is text.

Sources: the licence files in each project's repository (github.com, under the names above) and their
packages on npm; [GeoGebra's licence](https://www.geogebra.org/license);
[MathLive, hosting it yourself](https://mathlive.io/mathfield/guides/integration/);
[PhET's licence for its earlier simulations](https://phet.colorado.edu/en/licensing/html) and its
[2025 report](https://phet.colorado.edu/publications/PhET_Impact_Report_2025.pdf) on the change;
[histology collections](https://anatomytool.org/node/60348).
