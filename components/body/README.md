# body: the human body in 3D

The Notebook's Body tab for a topic about the body: real anatomy you can turn and zoom, a male body
and a female one, the organs
the lessons covered in colour, and the rest in grey or hidden. Asked for by the learner (feedback
#248: "anatomy 3d body model for the browser, ability to show specific systems only, placement for
specific organs … be able to see only things already covered").

## The bodies, where each part comes from, and their licences

Two bodies, one at a time (the switch at the top of the tab): a man and a woman. They are two
people drawn by different people, so they are not mixed into one; what one source lacks is drawn
here or carried over from the other, and marked. The learner asked for a female body and for a
reference per part, "whether it was created by you or is it from some online source" (#268,
decision 14), so every organ in a built model says where it comes from (`src`: the ids of the
model's `credits`) and, when it was not taken as it is, how it was made (`approx`, explained by
`APPROX` in `web/anatomy.js`). The organ's card in the tab shows both ("From: HuBMAP Human
Reference Atlas (CC BY 4.0)", "Approximate: …" with how); `bin/learn anatomy organs` lists them per
body; the credit line under the picture names every source.

| Source (`src`) | Licence | What it gives |
|---|---|---|
| BodyParts3D 4.0, DBCLS, Japan (`bodyparts3d`) | CC BY 4.0 | the male body: its organs, skeleton, brain, vessels, skin; the lungs from its release 3.0 (moved in, approximate) |
| Z-Anatomy, Kervyn and Zielinski (`z-anatomy`) | CC BY-SA 4.0 | in the male body: the lymph nodes, tonsils and nerves, and the brain's caudate, putamen, pallidum, amygdala and corpus callosum (moved in, approximate) |
| HuBMAP Human Reference Atlas, female v1.8, Browne and Schlehlein (`hubmap`) | CC BY 4.0 | the female body: everything not marked otherwise |
| drawn by this app (`here`) | MIT, as the app | the thyroid and parathyroid glands and, in the male body, the spinal cord, from textbook measurements; in both bodies the thoracic duct and the right lymphatic duct, along their textbook course (approximate) |

### The male body

BodyParts3D 4.0 (Database Center for Life Science, Japan): one mesh per anatomical part of an
adult male, all in one frame (millimetres; +z up, −y the front, +x the body's left). `bin/learn
anatomy fetch` reads just the parts it needs from the source's zip over HTTP ranges (~65 MB),
merges them into organs, simplifies them (`server/simplify.js`, about a million triangles) and
writes our own binary format into the data home's `cache/anatomy/` (`body.json`, `body.bin`, ~12 MB
and its gzip; gitignored). What BodyParts3D lacks (the lungs' surface, the thyroid and parathyroids, the
spinal cord, the lymphatic ducts) is drawn from its neighbours, and the lymph nodes, tonsils, nerves and deep parts of the
brain come from Z-Anatomy (`server/zanatomy.js`), all marked approximate.

### The female body

HuBMAP's "3D Reference Organ Set for Female, united" v1.8 (Kristen Browne and Heidi Schlehlein,
HuBMAP, NIH Common Fund; from the Visible Human female of the US National Library of Medicine;
https://doi.org/10.48539/HBM726.WNMT.265), one binary glTF of the whole woman (`server/glb.js`
reads it, `server/hubmap.js` picks the organs: each catalogue organ's `hra` selector over the
file's node names). Pinned to v1.8 by address, size and the SHA-256 of its JSON: v1.9 (published
2026-12-16) dropped the liver, the pancreas and the intestines. Written as `female.json`/`.bin`
(~9 MB). It was the only open, curated whole female body found (2026-12-13 and again 12-18).

What is hers: the skin, the breasts and mammary glands, the uterus, ovaries, uterine tubes and
vagina, the heart with its valves and coronary vessels, the aorta, venae cavae, pulmonary
vessels, a carotid and the vessels of the liver, spleen, kidneys, gut and uterus, the lungs,
trachea, bronchi and larynx, the liver, gallbladder, pancreas, small and large intestine, the
kidneys, ureters and bladder, the spleen, thymus and tonsils, a detailed brain (after the Allen
Human Brain Atlas: the cortex, the thalamus, the basal ganglia, the hippocampus, the amygdala, the
corpus callosum, the hypothalamus, the cerebellum, the brainstem), the spinal cord, and of the
skeleton the spine, the pelvis, the breastbone and the leg bones.

What her source lacks, carried over from the male body and fitted to her (`server/fit.js`;
`approx` `fitted`, `fitted-ribs`, `fitted-arm`, `fitted-foot`): the stomach, the oesophagus, the
diaphragm, the adrenal, thyroid, parathyroid and pituitary glands, the skull, the ribs and costal cartilages
(joined to her own breastbone), the collarbones and shoulder blades, and the bones of the arms,
hands and feet. The learner was open to generated parts if marked ("based on multiple pictures
you should be able to generate something decent"); a man's bone fitted to her is closer to the
truth than one drawn from pictures, and showing nothing there would leave a body without a skull
or ribs, which teaches worse where the organs sit. How they are fitted, and what was measured on
the real build (2026-12-18):

- the trunk and head: a thin-plate spline over 52 structures both bodies have (every vertebra
  from the atlas to the fifth lumbar, the sacrum, the breastbone, the hip and thigh bones, the
  eyes, the brain's three parts, the heart's chambers, the lungs, the liver, spleen, kidneys,
  pancreas, gallbladder, bladder, aorta, colon, trachea and larynx: seven points each, the centre
  and the centres of its halves) and 8 points of the skin (top of the head, nose, chin, back of the
  head, temples, shoulders): 4.7 mm rms left over, the worst the aorta at 12 mm;
- soft parts that land inside her organs (her liver is larger and reaches further left) are pushed
  out to the organ's surface: the stomach from 26% of its points inside her organs to 2%, the
  diaphragm 33% to 1%, the adrenals 50% to 0, the oesophagus 27% to 6%;
- each arm: his arm's middle line (from his skin) laid on hers, turned 14–16°, twisted 15° to her
  palm, scaled ×1.0; each foot laid on her ankle, toe tip and heel to within 10 mm;
- checked by eye on screenshots: the rib cage around her lungs from her spine to her breastbone,
  the skull around her brain (99% of her cerebrum inside it), the arm and hand bones along her
  arm and in her hand (the elbow's knobs at the edge of her skin), the feet in her feet.

### The caecum and the sigmoid colon

Their own organs since #265, so a lesson can light them up. HuBMAP's female body has both as nodes of
its own (with the ileocaecal valve and the appendix), taken as they are. BodyParts3D has both but not
as parts: its caecum is the lower end of its ascending colon part, beside its ileocaecal junction and
appendix parts, and its sigmoid colon the lower end of its descending colon part, which turns in and
down to the rectum. `server/colon.js` cuts those ends off along a horizontal plane, where the
textbooks put the boundary: the caecum below the ileocaecal opening (the middle of where the junction
part meets the colon: z 908 on the real build), the sigmoid colon from where the descending colon
turns towards the middle at the pelvic brim (its inner edge 20 mm or more nearer the middle than the
column above: z 876). The surface is BodyParts3D's own, not marked approximate; only the boundary is
decided here. A term for the large intestine or the colon covers all three, as "heart" covers each
chamber. The fit of the female body still pairs the three as one large intestine, so the warp is the
one measured before (checked: the same 4.7 mm rms).

### The parathyroid glands

No source has them either (#264). Z-Anatomy has four markers of 8 triangles on its own thyroid, which
sits 1–2 cm higher on the airway than the textbook's (its lower poles one ring below the cricoid,
not at the 5th–6th ring) and is a low-poly half; taking it in place of ours would have moved the
thyroid to a worse place for the sake of the markers. So the four glands are drawn on the back of
our thyroid's lobes (`makeParathyroids`): 6 × 4 × 3 mm each, on the inner half of each lobe's back,
the upper pair at the cricoid's lower border, the lower pair near the lower poles, below where the
inferior thyroid arteries come in; the heights agree with where Z-Anatomy puts its markers on its
thyroid, as fractions of its height. The female body's are his, fitted with his thyroid.

### The lymphatic ducts

No source has the thoracic duct or the right lymphatic duct (#263), so `server/lymph.js` draws them
in each body, the way the spinal cord is drawn: at every 4 mm of height a point by the textbook rules
(the cisterna chyli on the first and second lumbar vertebrae right of the aorta; up the front of the
vertebral bodies between the aorta and the azygos vein; across behind the oesophagus at the fifth
thoracic vertebra; up its left side; an arch at the seventh cervical vertebra out to the left venous
angle), each point moved to the nearest place clear of the structures around it, the line smoothed.
In the male body these are BodyParts3D's own parts; in the female one her own spine and aorta, his
oesophagus and diaphragm as fitted to her, and his veins of the neck carried by the fit's warp (her
source has none; his azygos vein is left out, since carried it could land across her aorta, so her
duct keeps just right of the middle of her spine). Measured on the real build (2026-12-23): 43 cm
long in his body, 40 cm in hers (the textbook 38–45 cm). Where BodyParts3D leaves no room it is
said, not hidden: its aorta and inferior vena cava lie against the spine at the cisterna's height,
so the cisterna is only as wide as the gap (5 mm, not the 1–1.5 cm of a real one), and its
oesophagus lies against the spine at T5–T7, so the duct presses into the oesophagus's back wall
where it crosses. Checked by eye on screenshots from the front, the back and the left, in both bodies.

What neither has in the female body (the tab lists them under "Not in this body"): the lymph
nodes, the nerves apart from the spinal cord and the optic nerves, and the urethra. Her systemic arteries and veins are only those of the organs above.

### The brain

The male body's brain is BodyParts3D's: the cerebrum (its gyri and white matter), the cerebellum,
the brainstem, the hypothalamus, the pituitary and pineal glands, and as their own organs the
thalamus and the hippocampus. Its archive lacks the part files for the caudate, putamen, globus
pallidus, amygdala and corpus callosum: those come from Z-Anatomy, whose brain is made of
BodyParts3D's own parts, moved by the shift that lays Z-Anatomy's thalamus and hippocampus on this
body's (9 mm; `approx` `z-anatomy-brain`). The female body's brain is the Allen atlas's, with all
of these. It was in the model from the start but pale grey until a lesson covers it, and
under the skull; the views "The brain, from the left", "The brain cut down the middle" and "The
deep parts of the brain" show it in one click.

## Files

- `component.js`: the hooks (components/README.md): `bin/learn anatomy`, the models' routes
  `/anatomy/body.json|bin` (male) and `/anatomy/female.json|bin`, the topic's `anatomy.json` sent with the topic and checked, and
  `body:` in messages checked by `post`.
- `server/anatomy.js`: the build of both bodies (reading the zip, the OBJ files, the missing parts,
  the binary format), a topic's coverage (`topicState`), `init`, `mark`. `server/simplify.js`:
  quadric edge-collapse simplification. `server/cli.js`: the command.
- `server/zanatomy.js`, `server/blend.js`, `server/zanatomy-warp.js(on)`, `server/settle.js`: Z-Anatomy's
  Blender file read, its parts placed in the male body and kept under its skin.
- `server/glb.js`, `server/hubmap.js`: HuBMAP's glTF read, its organs picked. `server/fit.js`: the
  male parts fitted to the female body. `server/lymph.js`: the lymphatic ducts, drawn in both bodies.
  `server/colon.js`: the caecum and the sigmoid colon cut off BodyParts3D's colon.
- `web/anatomy.js`: the catalogue, shared by server and page (no DOM): systems, organs (which
  BodyParts3D parts and which HuBMAP nodes make each, their names in a glossary, colours, how the
  approximate ones were made), which organs a topic covers,
  and views (`VIEWS`, one per system, `resolveView` for a `body:` ref), and a topic's animations
  (views in steps, with a schematic change of an organ's size: `resolveAnim`, #261).
  `hide` in a view leaves organs out of it; the lists `show`, `hl` and `faint` keep them, so the tab can
  offer them back (#317).
- `web/load.js`: the model from the server. The tab says how much has come, says so when nothing has for
  15 s (a slow load that still delivers is never called stuck), and offers to ask again; it never retries by itself.
- `web/find.js`: finding a part by its name (the tab's search box) and the part a glossary term or a
  wiki page's title is about ("Show on the body", `placeLink` in `web/index.js`), from the catalogue's
  names, the glossary and `anatomy.json` `terms`; no DOM. By hand only: what a system is also called
  (`SYSTEM_NAMES`) and what people look for that the model lacks, with the nearest it has (`NEAR`: a
  row to delete when the part is added, as muscles would be, #266).
  Commas find several at once (`searchAll`): the words before the last comma at their best match, the last as usual.
- What is shown, several parts together (#324: "I often want some context"): a list of picks, a chip each
  on the bar over the picture, × takes one out. It is nothing new in the address: the view of where parts are,
  `body:<ids with commas>` (a system's id too), which lessons already use; `picksOf`, `addPicks` and `dropPicks`
  in `web/anatomy.js` read and change it. The search adds to the list ("Keep what is shown: …" on its results,
  ticked until the learner unticks it: then a find replaces, as it did before), "Keep it in the picture" on the card of a
  see-through organ adds that one, "only" makes it a list of one ("Show the rest" gives the list back), the eye
  hides without unpicking (the chip struck through), "Leave this view" ends it. A composed picture (`VIEWS`, a
  topic's own, a ref with its own `show`/`hl`/`faint`/`frame`) is no list: no chips, and a find leaves it, because its
  cut and framing would hide or misplace what was added.
- `web/body.js`: the tab, `web/body.css` its styles. One organ (#317): the eye on its row (or "Hide
  this" on its card) hides it, "only" is the view of where it is (`body:<organ id>`). The learner's own
  hidden organs are kept in the browser like the systems switched off (`bodyHidden`); in a view they
  are its `hide=`, in the address, so a view stays a picture that leaves their choice alone. `web/body3d.js`: the WebGL viewer (no library; an organ scaled about its centre and a short glow, for animations). `web/index.js`: the
  browser hooks. `web/embed.js`: `![caption](body:<view>)` in a message, a card that opens the tab
  at the view (why not the 3D picture itself: its first comment). `web/i18n/pl.js`: its Polish words.

## Course data (in the topic's folder, not here)

`topics/<slug>/anatomy.json`: links from organs to glossary terms and skills, the organs a
maintenance run has reported, the topic's lesson views and its animations. Kept by the maintenance run, never the
tutor (#248). Format: docs/formats.md, "anatomy.json".

## What it needs from the app

`app/host.js` on the server (data home, topics, glossary, skills, JSON files) and `web/js/host.js`
in the browser (h, navLink, store, t, rich, the topic on screen, go/hrefTo, icons, the glossary's
native-name chip). Nothing else.
