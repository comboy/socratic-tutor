# Components

Reusable pieces of the tutor that other tutors and courses could use too: the 3D body today, and
in time perhaps diagrams a tutor reaches for, Wikipedia access, electronic circuits, hanzi with
pinyin, speech. One folder each, kept apart from the app so that the folder could move to a
repository of its own when this one gets crowded.

Why it is shaped this way: the learner's decision 13 on feedback #256 (2026-12-12). "Socratic tutor
should be the system and course related materials should be stored locally with courses", and some
pieces "could turn out to be useful for others … so you could [make] some abstraction layer of
repository of common components … it could pollute that repo, so try to keep it organized
reasonably, so that if it's too much we could push out these tools to a separate repo(s)." So:

- **The code is here; the course material is not.** A component's code and the knowledge it needs
  to do its job (the body's catalogue of organs) live in its folder. What a course made with it
  (which organs a lesson covered, the views a lesson uses) lives in that topic's folder in the
  data home, and anything big it downloads (the body model, ~18 MB) in the data home's
  `cache/<name>/`, gitignored.
- **A component reaches the app through one narrow surface,** so moving it means bringing that
  surface along, not untangling imports: on the server `app/host.js` (the data home, a topic's
  files), in the browser `web/js/host.js` (the UI's building blocks, the topic on screen, the
  ways to go somewhere). A component requires nothing else of the app. Add to a host file
  sparingly: every name there is a promise to every component.
- **The app reaches a component through two lists,** `app/components.js` (server) and
  `web/js/components.js` (browser), one line per component. Nothing else in the app names a
  component, so taking one out is deleting its folder and its two lines.

## What a component is

```
components/<name>/
  README.md        what it is for, what it needs, its data and where it comes from (licences)
  component.js     its hooks on the server side (CommonJS), read by app/components.js
  server/          its Node code (never served to a browser)
  web/             its browser code, served as is at /components/<name>/web/ (ES modules, no build)
    index.js       its hooks on the browser side, read by web/js/components.js
    i18n/<code>.js its words in each UI language (English is in the code)
```

Only `web/` is served (`app/components.js` `webFile`), so server code and anything else in the
folder never reaches a browser. A browser file imports the app as `../../../js/host.js`: the page
is served from `web/`'s root, so that path holds at any address, a read-only copy at a sub-path
included (`bin/learn readonly` copies each `web/` to `components/<name>/web/` in the copy).
The server watches `web/` for UI reloads and `component.js` and `server/` for restarts, as it does
`web/` and `app/`.

### Server hooks (`component.js`)

All optional:

- `about`: one line on what it is.
- `commands: { name: (argv, cli) => … }`: `bin/learn <name>` commands. `cli` is what bin/learn
  lends its own: `{ flags, noStrayFlags, topicOf, die }`. `help: [lines]` for `bin/learn help`.
- `routes: { '/prefix/': (req, res, p) => true | false }`: GET requests under a prefix it owns
  (the body's model under `/anatomy/`); return true once answered.
- `topicFiles: { key: 'file.json' }`: a JSON file in a topic's folder sent to the UI with the topic
  (`app.topic.<key>` in the browser; null when the topic has none).
- `check(slug, { bad, warn })`: problems in its topic files, for `bin/learn check`.
- `markup(slug) -> text => [{ type, id, why, error }]`: its markup in a message or page, checked by
  `post` (an error refuses the message, a warning is printed) and `bin/learn check`. With `note: true`
  it is what the drawing will show, which `post` prints for the tutor to check (`app/host.js` `embedsOf` finds the lines).

- `answerForms: { name: { what, clean, read, … } }`: the server's half of a way to answer a question,
  `[answer: <name>]` in its block (`web/js/forms.js` says what each part does; only `what` is needed).

### Browser hooks (`web/index.js`)

It runs when the UI loads, before anything is drawn (`web/js/components.js` imports each one on its
own and the app waits for them; one that fails to load is left out and said in the console, the
rest of the app runs): it adds its words (`addWords({ pl })`) and its markup (below), and exports
what it puts in the app:

- `notebookTabs: [{ id, label, icon, after, shown(topic, RO), render(el, arg), refresh(part) }]`:
  a tab of the Notebook at `#/<topic>/notebook/<id>[/<arg>]`, after the tab `after`, for the
  topics `shown` says; `refresh` updates it in place for a change to the topic's file `part` and
  returns true (else the tab is drawn again).
- `placeLink(kind, x, topic, RO) -> { args, icon, label, title, inside } | null`: where the component
  shows what a glossary term (`kind` `'term'`, `x` its entry) or a wiki page (`'page'`, `{ name, title }`)
  is about ("Show on the body"). `args` are for `go`; the app draws the link on the term's page, in the
  side panel and on the hover card, and on the page's bar. `inside`: the term is something in or from
  what is shown, not that itself (the hover card leaves those out). null in a read-only copy when the
  place is not in it.
- Markup in messages: `![caption](<scheme>:<ref>)` on its own line, drawn by the component. The ref
  arrives as written (no spaces, brackets in pairs: `web/js/markup.js` `EMBED_REF`), and so does the caption (markdown, `ctx.md`).
  `registerEmbed('<scheme>')` claims the scheme, `registerViz('<scheme>', (el, { ref, caption }, ctx) => …)`
  draws it, like any visualization (`web/viz/README.md`), wherever messages are drawn.
- A way to answer: `registerAnswerForm('<name>', { mount, text, … })` draws it in the open question and
  turns it into the text that is sent (`web/js/answer.js`).

## The components

- `body/`: the human body in 3D, a male body from BodyParts3D (real anatomy, CC BY 4.0) and a female
  one from HuBMAP (CC BY 4.0), each organ saying its source. The Notebook's Body
  tab, named views of it (by system, and per lesson from the topic's `anatomy.json`), and
  `![…](body:<view>)` for a tutor to put a view in a lesson. `body/README.md`.
- `molecules/`: a molecule or a reaction drawn from a line of text, `![Ethanol](mol:CCO)`: flat or in
  3D, with lone pairs, partial charges and parts tied to the text. `molecules/README.md`.

The other candidate is `web/viz/`, the visualization components (matrices, plots, the prepared
visuals' runner): reusable, but woven into how every message is drawn, so it stays in the app for
now. If it moves, it moves as one component, with the drawing kit (`web/viz/scene.js`) it shares
with the prepared visuals.

## When this gets too big

Each folder is meant to be liftable: copy it into a repo of its own, keep a `host.js` with the
same names on each side, and replace the folder here with that repo (a git submodule, or a clone
next to this one that `app/components.js` and `web/js/components.js` point at). Tests for a
component are in `test/acceptance.mjs` today, under its own heading (the body's: "Body (3D)");
they would move with it.
