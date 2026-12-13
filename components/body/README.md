# body: the human body in 3D

The Notebook's Body tab for a topic about the body: real anatomy you can turn and zoom, the organs
the lessons covered in colour, and the rest in grey or hidden. Asked for by the learner (feedback
#248: "anatomy 3d body model for the browser, ability to show specific systems only, placement for
specific organs … be able to see only things already covered").

## The model and its licence

BodyParts3D 4.0 (Database Center for Life Science, Japan), CC BY 4.0: one mesh per anatomical part
of an adult male, all in one frame (millimetres; +z up, −y the front, +x the body's left).
`bin/learn anatomy fetch` reads just the parts it needs from the source's zip over HTTP ranges
(~65 MB), merges them into organs, simplifies them (`server/simplify.js`, about a million
triangles) and writes our own binary format into the data home's `cache/anatomy/` (~18 MB with its
gzip; gitignored). Nothing downloaded is run or served as is. What BodyParts3D lacks (the lungs'
surface, the thyroid, the spinal cord) is drawn from its neighbours and marked approximate on the
page (`web/anatomy.js` `APPROX` says how).

## Files

- `component.js`: the hooks (components/README.md): `bin/learn anatomy`, the model's route
  `/anatomy/body.json|bin`, the topic's `anatomy.json` sent with the topic and checked, and
  `body:` in messages checked by `post`.
- `server/anatomy.js`: the build (reading the zip, the OBJ files, the missing parts, the binary
  format), a topic's coverage (`topicState`), `init`, `mark`. `server/simplify.js`: quadric
  edge-collapse simplification. `server/cli.js`: the command.
- `web/anatomy.js`: the catalogue, shared by server and page (no DOM): systems, organs (which
  BodyParts3D parts make each, their names in a glossary, colours), which organs a topic covers,
  and views (`VIEWS`, one per system, `resolveView` for a `body:` ref).
- `web/body.js`: the tab, `web/body.css` its styles. `web/body3d.js`: the WebGL viewer (no library). `web/index.js`: the
  browser hooks. `web/embed.js`: `![caption](body:<view>)` in a message, a card that opens the tab
  at the view (why not the 3D picture itself: its first comment). `web/i18n/pl.js`: its Polish words.

## Course data (in the topic's folder, not here)

`topics/<slug>/anatomy.json`: links from organs to glossary terms and skills, the organs a
maintenance run has reported, and the topic's lesson views. Kept by the maintenance run, never the
tutor (#248). Format: docs/formats.md, "anatomy.json".

## What it needs from the app

`app/host.js` on the server (data home, topics, glossary, skills, JSON files) and `web/js/host.js`
in the browser (h, navLink, store, t, rich, the topic on screen, go/hrefTo, icons, the glossary's
native-name chip). Nothing else.
