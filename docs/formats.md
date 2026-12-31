# File formats and markdown extensions

Reference for the tutor and the builder. Read the section you need when you write a message with
something unusual in it, or edit one of these files. The loop itself is in `docs/protocol.md`.

All personal data lives in the data home (`data/` in this checkout, or `$LEARN_HOME`); the code
never contains any. Layout:

| path (in the data home) | what | who edits |
|---|---|---|
| `topics/<slug>/topic.json` | title, goal (`why`, `know`), target level, focus, nested skill tree with levels, `needs`, `foundations`, `legend` | `bin/learn level/focus/summary/tree/legend`; you for the rest |
| `topics/<slug>/glossary.md` | every term introduced (format below) | `bin/learn term add`, or by hand |
| `topics/<slug>/notes.json` | the tutor's model of the learner: reviews, holes, things put off, misconceptions, and the learner's own questions | `bin/learn note` only |
| `topics/<slug>/progress.md` | "Resume here": the free-form part of the hand-over notes | you |
| `topics/<slug>/log.md` | dated session log, append-only, read on demand | `bin/learn log` |
| `topics/<slug>/cheatsheet.md` | reference sheet (pipeline, formulas, the key pictures), the Notebook's first tab; kept current by the tutor as skills rise and by the wiki job (`docs/protocol.md`, "The cheat sheet"); the page the learner prints (its Print button), so embed the visuals and tables worth having on paper here rather than copying them anywhere | you |
| `topics/<slug>/cheatsheet-archive.md` | what the cheat sheet dropped once the learner held it well, newest first, each under its heading with the day it left (markdown like the sheet); shown folded under the sheet, printed only from its own button | moved there by whoever trims the sheet (`docs/protocol.md`, "The cheat sheet") |
| `topics/<slug>/map.json` | concept map: how the subject works, as far as the learner knows | you (or a subagent) |
| `topics/<slug>/pages/<name>.md` | wiki pages: a chapter's story, a worked example, an interactive walkthrough; `index.md` is the main page's lead | you; the wiki job edits (splits, merges, fog) |
| `topics/<slug>/terms/<name>.md` | a glossary term's own article: what the learner knows about it | you, right after the reply that taught it; the wiki job edits |
| `needs-you.md` | what only the learner can fix (a login, a permission), one `- [ ]` line per item; the UI shows the open ones on "Waiting on you" (the away button) | `bin/learn needs-you`; the learner closes items in the UI |
| `questions.md` | decisions for the learner (format below); the UI shows the open ones on "Waiting on you" with their options (or Yes / No), Not now, and Send for a line alone | `bin/learn ask-learner`; the learner answers in the UI |
| `topics/<slug>/tags.json` | extra skill tags for old journal entries | you |
| `topics/<slug>/wiki-read.json` | `{ "terms/dna.md": "<ISO time>", "glossary.md#<term>": …, … }`: when an editor last read a page (or a glossary card, or `cheatsheet.md`) against the lessons and left it as it was; a card or the sheet read after a correction is no longer flagged for it; `bin/learn wiki` counts "since the page was written" from that time when it is later than the page's own (docs/jobs/wiki.md) | `bin/learn wiki <t> --read <file>…` |
| `topics/<slug>/starred.json` | `{ "terms": { "<term>": "<ISO time starred>" } }`: the glossary terms the learner starred, words they keep forgetting (#259); the glossaries filter by them, the wiki's main page lists them, `resume` names the newest ten for the tutor to lean reviews on, `term show` says so. A star on an alias means its term; one whose term is gone shows nowhere | the learner, with the star in the UI (`POST /api/star`), never by hand |
| `topics/<slug>/tutor.json` | `{ "agent": "claude", "model": "<id>" or null, "effort": "high" (absent: none chosen), "at": "<ISO time>" }`: the tutor the learner chose for this course in the app (the tutor status, "Tutor of this course"; #292). Written by the server. Only a built-in agent's name, a model id and an effort level are read from it, never a command or a permission mode; model null: that agent's default. Absent: no choice made (`app/tutors.js` says who teaches then) |
| `topics/<slug>/media/` | downloaded images + `index.json` (author, licence, source) | `bin/learn image` |
| `topics/<slug>/uploads/` | files the learner attached to a message (any type: images, PDFs, a CSV, …), named `<date>-<words>.<ext>`; on this computer only: the data repo ignores the folder (`topics/*/uploads/` in its `.gitignore`), so they are in no commit and no pushed backup; one no message names goes when taken out of the box, or a week after it was attached (the server's sweep at start) | the server (`app/uploads.js`), never by hand |
| `topics/<slug>/visuals/` | drawings and animations prepared ahead: `<name>.js`, the topic's drawing kit `_kit.js`, `STYLE.md`, `requests.md` (the queue), generated `index.json` (`docs/visuals.md`) | the visuals job, you; `bin/learn visuals` |
| `topics/<slug>/journal/YYYY-MM-DD.jsonl` | every message both ways, grades, level changes, tags (format below) | `bin/learn` only, never by hand |
| `learner/profile.md` | who the learner is, how they like to be taught (all topics) | tutors, reviewer job, the learner |
| `learner/knowledge.md` | knowledge across topics: islands, shaky foundations, connections, suggested topics | tutors, reviewer job |
| `learner/pills/<slug>.md` | the knowledge pill: what the learner knows in a topic as one portable file | generated: `bin/learn pill --all` (the reviewer job) |
| `learner/reading.md` | books recommended to the learner, on their topics and beyond: the Notebook's Books tab (format below) | the maintenance run |
| `learner/reading-archive.md` | books taken off the reading list, the latest first: "Previously recommended", folded under the Books tab (format below) | the maintenance run; the app moves there what an edit dropped |
| `feedback.md` | queue of remarks about the app and process, for the builder job | UI "Change the app" page, `bin/learn feedback`, builder |
| `reports/*.md` | reports from background jobs (`bin/learn away`) | the jobs |
| `config.json` | optional settings (below) | the learner |
| `state/` | runtime only (inbox, session, jobs, `drafts.json`: what is written and not sent, `presence.json`: when the learner last did something in the app (`bin/learn activity`)), gitignored | the app |

The data home is versioned apart from the code: its own git repo, normally a real `data/` folder in
the checkout (a symlink works, but the agent's permissions then prompt on every file). `learner/`
can live outside the data home (config.json's `learner`); a `learner` link keeps the paths above
working either way. Commit with
`bin/learn commit "message" [-- paths]`: it commits the data home and the learner folder in
whichever repo holds each, and nothing else in a shared repo. `bin/learn status` shows where both are.

## Markdown extensions (what the UI renders)

Standard GitHub-flavoured markdown (except that a single `~` is always the word "about": only
`~~two~~` strike text out), plus:

**Callouts**

    :::question
    Why would post-norm weaken the residual benefit?
    :::

    :::recap         (also: note, warn, insight, aside, fog, details <Title>, nitty <Title>, refresh <Title>, private)
    …
    :::

A question in parts: write the markers as `(a)`, `(b)`, `(c)` (or `a)`), in order, inside the
`:::question` block. The UI draws each as a lettered chip, and while the learner types `b) …` in
the answer box that part of the question lights up and the parts their answer names are ticked, so
a dropped part is visible before sending (`web/js/parts.js`). Put the marker at the start of a line
when you can: text and blocks up to the next marker belong to its part.

A choice question: options as a task list inside the `:::question` block, one per line, nothing
between them (the first run of two or more is the choice; at most 8). Pick one by default; the
words "all that apply" in the question (or "pick every …", Polish "zaznacz wszystkie poprawne",
`MULTI` in `web/js/choice.js`) make it pick several, graded partial when some right ones are
picked. Give the right option(s) with `post --key b` (or `--key a,c`), never in the text: write
every option `- [ ]` (`post` refuses an `[x]`), since the text reaches the browser and the key
doesn't (`answerKey`, below). Don't write an "I don't know" option: the app offers one under every
choice question (one written anyway is read the same, `IDK`, and can't be the key). `post` warns
when the keyed option is clearly the longest (more than 1.3 times the mean of the others) or its
letter was the key of the last 4, or 6 of the last 8, pick-one questions of the topic: a learner
spotted both within a dozen picks (2026-12-09), and picks made on that tell measure nothing.

    :::question
    Which carries most of the oxygen in arterial blood? (pick all that apply)
    - [ ] haemoglobin in red cells
    - [ ] oxygen dissolved in plasma
    - [ ] myoglobin
    :::

The UI draws the options as cards lettered a, b, c (full width, a finger's height), live only on
the open question in the conversation and above the answer box, inert everywhere else (wiki,
session pages, print, the side panel); plain text keeps them as a list. On the phone the box
doesn't repeat the question: its cards stand whole in the conversation right above. A tap picks (pick-several: ticks), and Send, under the
cards or the box's own, sends: a second tap on a card never does (a slip of the thumb sent a wrong
answer that way, #215). Beside Send: "Not sure", sent with the pick (`unsure`), and "I don't
know", sent as an answer `I don't know` with `idk: true` and no `choice`. Words in the answer box
go with the pick as the why, but Send asks first, so a remark never closes the question unasked
(#222, #223): with a pick, "Send b with these words?" or "Ask first" (the words go alone as an
`ask`, the pick waits); with no pick, "your answer to <question>?" Yes (an ordinary answer in
words) or "No, a remark" (an `ask`, the question stays open). Lines begun with `>` alone don't ask.
The pick is sent as an ordinary answer whose `text` is `b) <the option's words>` (one paragraph
per pick, then `(not sure)` when so marked) with `choice: ["b"]` beside it, so `wait`, threads,
held replies and the review queue read it as any answer. With a key, the server grades it as it
arrives (`choiceGrade` in `app/store.js`): the learner sees right or wrong at once, the cards mark
the right options, and `wait` tells the tutor it is graded; "I don't know" (the app's or an
option's) is graded `skipped`, the right options shown, and `wait` says when the tutor may still
make it `wrong` (a cold review of something taught). `web/js/choice.js` has the parsing, the
verdict and the checks `post` makes.

An answer in another form: a question can ask for something other than words or options, with one
line of its own at the end of the block. The box below stays, and words alone answer it as ever.

    :::question
    Click the part of the cell that holds its DNA.

    ![A cell](media:cell.png)

    [answer: point]
    :::

- `[answer: point]`: a click (a tap, or the arrow keys) on the last picture or drawing above the line, in
  the question or else in the message before it: `![…](media:…)`, `![…](visual:…)`, any `viz` block (not
  `body:`, whose picture is on a page of its own, nor `mol:`). A correction that puts another picture
  file there drops the regions: give the new ones with it. Name the places with `--key`, as JSON or `@file.json`:
  `[{"name": "nucleus", "x": 0.23, "y": 0.27, "w": 0.24, "h": 0.36}, {"name": "membrane", "points":
  [[0.1, 0.2], …]}]`, in fractions of the picture as shown, from its top left (with a `crop`, of the
  cropped part). `wait` then says which one the mark is in, or the nearest and how far off; without a
  key, the coordinates. In a drawing with keyed parts (`data-k`) it says the key too. The regions and
  that reading never reach the browser, but the picture's caption, file name and a drawing's own code
  do, so none of those should name the answer.
- `[answer: math]`: an equation per line, drawn as they type, written plainly (`x^2/3`, `sqrt(x+1)`,
  `alpha >= 2 pi`) or in LaTeX. It arrives as LaTeX between `$$`.

Give `--expect` as for any question: you grade the answer. One form per question, and not with options
(`post` refuses what can't work). The answer's `text` says it in words or LaTeX, with `form:
{type, value}` beside it, from which the conversation draws it as they gave it. More forms, and what
exists for which subject: `docs/subject-tools.md`.

The title after a block's name is one line of the same markdown: a link, emphasis, `code` or a formula in
it is drawn (`:::refresh The membrane ([from 12-21](msg:…))`), and a link in the title of a folded block
opens what it names without opening the fold. Lists that show titles as text show the link's words.

`details` is collapsed by default. Use it for deeper dives the learner can open. `aside` is a
book's [i] box: something fun or interesting that is off the main line (where a name comes from,
a bit of history, a surprising number), drawn smaller and dimmed so it reads as optional and the
explanation around it stays undiluted; `:::aside Why "ribosome"?` gives it its own label. `fog` is drawn
faded with a dashed border, labelled "Not covered yet": what lies beyond what the learner has
learned (mainly at the end of a term page, see `terms/` below).

`nitty <Title>` is the nitty-gritty: how the thing actually goes, step by step and by name (the
receptor, the relay of enzymes, the numbers), for a learner who wants to peek at the machinery
under the idea. Drawn folded, its fold reading "Nitty-gritty · <Title> · optional · nothing here
to remember". The learner asked for it (2026-12-04): "sections that can be entirely omitted and
that are assumed I remember nothing from them, but that allow me to have a peek at how things
actually are, which hopefully should help me build some intuition, maybe even some random bits of
info will stick". So what holds it to that:
- What the learner should keep stays *outside*, before the block (the 12-04 reply that led to the
  request did it by hand: "What to keep:" in two sentences, then the table of every step). The
  reply must read whole with the block skipped.
- Nothing in it is ever what a question tests, a grade counts, or a review note asks back. If
  something inside turns out to matter, teach it in the open later, as new.
- Say inside where the science is unsure or a step isn't known yet ("how the signal crosses here
  is still argued about"): an honest gap is part of how it really is.
- The title says what is inside ("The relay, step by step", "The numbers"), since the fold is
  all of it that a skipping reader sees. One block per subject; several small ones beat one wall.
- It folds away, so it doesn't count toward a reply's length in `bin/learn signals` and the
  maintenance snapshot (counted apart, with `:::details`), and `recent`/`resume` fold it to a
  line first when they shorten a message. Long is fine inside; outside, the usual brevity holds.

`refresh <Title>` (title optional) is a reminder: something the learner has already been taught,
restated because the step in hand leans on it. Drawn quiet (no band, softer text) and labelled
"↺ Reminder · <Title> · learned earlier", so the learner can tell what to learn now from what to
recall, and skim it when it is still fresh. They asked for it (#228): "provide everything on the
plate when needed, perhaps add some markup to distinguish new stuff from what you are including in
the message to refresh user knowledge". Keep it to what the new step needs (a line to a short
table, a link back to where it was taught: `[taught here](msg:…)`), and nothing new inside: a new
fact in a reminder is read as known and skimmed. It is not a `recap`, which pulls a whole system
together as a reference to keep (below); a reminder is the few pieces this message stands on.

A `recap` with a title (`:::recap The attention layer so far`) names the whole it pulls together; the
Notebook's Recaps tab lists every recap of a topic by chapter (from the message's skills and the
`skill:` links inside it, newest first), titled by that line or, without one, by the block's first
line, and `resume` says per chapter when the last one was and what was taught since, so the next
one comes when a piece completes a picture (the learner, #210: "for everything I have a complete
picture somewhere"). A recap of a system is the complete picture as it stands: every part met so
far, with what is not covered yet said as such, not only the last step.

`private` marks personal health content: the learner's illnesses, medication, supplements they
take, symptoms (their lab results are fine to share, their own words, 2026-12-03). It is drawn
exactly like the text around it (no box, no label: nothing changes on screen), and it is there for
a later read-only view of their learning that others may see, which leaves it out
(`withoutPrivate` in `web/js/markup.js`; the read-only copy, `bin/learn readonly`, is one). The learner's constraint: "I'd
rather never be able to share it even with friends than if it harmed learning workflow". So the
tutor marks it, never the learner, and never at the cost of the lesson: wrap the paragraph that
applies the lesson to their own case (or a whole term-page section about it) in `:::private`, and
when one sentence of a paragraph is personal, give it a paragraph of its own. Their own message
that tells such things is marked with `bin/learn private <id>…` (a tag entry, like `meta`; a
shared view leaves those messages out).

**Math (KaTeX)**: `$inline$` and `$$display$$`. Use `\k{key}{tex}` to tag a part of a
formula with a highlight key, e.g. `$$\k{s}{s_j} = \k{q}{q}\cdot \k{k}{k_j}$$`. One key, one thing:
two symbols on the same key light up together and read as equal (`post` names such a pair, and an
equation with no key at all: the learner expects to hover every symbol). A formula KaTeX can't read
is refused.

**Chemistry in formulas** (mhchem): `$\ce{2H2 + O2 -> 2H2O}$`, typed as you would say it: charges
`\ce{NH4+}`, `\ce{SO4^2-}`; states `\ce{Na+(aq)}`; arrows `->`, `<=>`, `->[heat]`; gas `^` and
precipitate `v` with a space before; isotopes `\ce{^{14}_{6}C}`; units `\pu{5 kJ/mol}`. Keys work inside:
`$$\ce{\k{acid}{NH4+} + H2O <=> \k{base}{NH3} + H3O+}$$`.

**Molecules**: `![Ethanol](mol:CCO)`, on its own line, draws the SMILES after `mol:`. Up to four atoms
besides hydrogen every atom is shown, above that the skeleton. Several side by side with `.`, a reaction
with `>>`, a number for how many: `mol:2[H][H].O=O>>2O`. `*` is R. After `?`, joined by `&`:
- `h` every atom, `skeletal` the skeleton; `lone` lone pairs; `delta` δ+ and δ− on polar bonds
- `3d` balls and sticks to turn, in its real shape (up to 40 atoms); with `lone`, the pairs too: `mol:O?3d&lone`
- `1=acid` ties the atoms numbered 1 in the SMILES to a key: `![Acetic acid](mol:C[C:1](=[O:1])[OH:1]?1=acid)`
  tints that group and lights it with `{{the carboxyl group|acid}}` in the text.

`post` refuses SMILES that is no molecule (and an atom with too many bonds), warns when a reaction
doesn't balance, and prints the formula of what it draws: check it is the one you meant. More: `components/molecules/README.md`.

**Linked highlighting (the core trick)**: every element tagged with a key lights up
whenever the learner hovers any other element with the same key in the same message.
Use it to connect prose ↔ formula ↔ matrix rows ↔ diagram nodes.
- Prose: `{{the query vector|q}}` (text|key) or `{{q}}` (key used as text).
- KaTeX: `\k{q}{q}`.
- Viz: `key`, `rowKeys`, `colKeys`, `cellKeys`, and per-item `key` fields (below).
- An element may carry several keys separated by spaces: `{{q_bank|q bank}}`.
- Clicking a keyed element pins its highlight. Clicking again unpins it.

**References**
- `[text](msg:2026-11-13.42)`: link to an earlier message (hover shows a preview, click
  jumps there). Use it generously to point at earlier explanations instead of repeating
  them. Imported pre-web sessions have ids too (`bin/learn grep` finds them).
  **One table or figure of it**: `[the table of pressures](msg:2026-11-13.42#table)`,
  `#table2` (the second table), `#table-row3` (its third row, marked), `#fig`, `#fig2` (drawings
  and images, in reading order). Hovering shows that table or figure itself, whole; a click opens
  the message at it. `[row 3 of the table above](msg:#table-row3)`, with no id, is a block of the
  message (or wiki page) the link stands in: use it whenever you say "the table", "the second
  row", "the figure": the learner said such a reference sent them "on a hunt" for which table
  was meant. `post` checks that the message has that many tables.
  **One passage of it**: `[the goat antibody](msg:2026-11-13.42#"an antibody made against the stem")`:
  words copied from one paragraph, list item or table cell of the message (case, punctuation and
  `**marks**` don't count; no parentheses or line breaks). Hovering shows that paragraph (the
  list item, the table with its row marked) with the words marked; a click opens the message in
  the side panel at it, marked a while. Use it whenever the link means one fact of a long
  message: the learner said hunting through a whole reply for it was pointless when the tutor
  knows exactly where it is (#277). `post` refuses words that are not in the message. A plain
  link whose own words stand in a long message (`[the goat antibody](msg:…)` over a message that
  says "goat antibody") shows the passage that holds them too; words that only point ("my last
  message", "earlier", "12 Dec") show the message from its start.
  **Another topic's message**: `[the carriers lesson](msg:<topic>/2026-11-13.42)` (with `#table`
  too). Its card shows the message with that topic's name; a click opens that topic at it, with a
  "Back to …" button. A bare id is always this topic's: `post` refuses one that only another topic
  has and says which `msg:<topic>/<id>` to write.
- `[text](term:softmax)`: glossary entry (spaces are fine: `[lr](term:learning rate)`).
  Glossary terms in your text are linked automatically (every occurrence, see glossary.md
  below), so you rarely need this.
- `[text](skill:6.3)`, `[text](map:attention)`: skill page, concept-map node.
- `[text](wiki:glossary)`, `wiki:home`, `wiki:pages`: wiki pages. `wiki:cheatsheet`, `wiki:you`, `wiki:sessions`,
  `wiki:session/2026-11-13`, `wiki:skills`, `wiki:notes` still work: they open the Notebook (cheat sheet, the
  learner model, sessions…), which holds what used to be the wiki's other tabs.
  `wiki:pages` lists the topic's standalone pages and `wiki:page/<name>` opens one (see `pages/` below).
  `wiki:term/<term>` opens a term's full page in the wiki (`term:` opens it in the side panel).
- Every such link (and every glossary word) is a real link: a middle or Ctrl/⌘ click opens what
  it names in a new tab (a term or skill: its wiki page; a message: the conversation at it, at its
  table or figure with `#table`; a foundation: the tree; `map:` the map at the node). A plain click
  does what is said above. The addresses: `#/<topic>/wiki/term/<term>`, `#/<topic>/wiki/skill/<id>`,
  `#/<topic>/learn/m/<id>[/<block>]`, `#/<topic>/wiki/page/<name>[/<block>]`, `#/<topic>/map/<node>`,
  `#/<topic>/tree/<id>`.

**Tips: hover notes for one message**: `[template strand](tip:the strand being read, the one being copied)`.
The phrase reads as ordinary text; hovering it shows the note in the same card as a glossary
term (labelled "in this message"). Use it for a context-specific reminder that isn't a glossary
entry: what a symbol or a label means *here*, which of two things "it" is, a number's unit. The
note is markdown (`**bold**`, `$x$`, glossary terms get their own nested cards), may contain
spaces and one level of parentheses (`(tip:read 3′→5′ (backwards))`), but no line breaks. A real term goes in the glossary instead: it then works in every message.
The same words (3+ letters, not a glossary term) carry the note wherever else they appear in the
topic, earlier or later, the learner's messages included ("note from #N" on the card), so you
needn't repeat a tip; the newest note for a phrase wins. A note meant only for this message
should be on words that won't recur (or be a glossary term with a fuller card).

**More: the real name and more detail behind plain words**:
`[the sensors](more:baroreceptors | stretch-sensing nerve endings in the wall of the carotid sinus and the aortic arch)`.
Before the `|` the actual name of what you described in simple words, after it a line or
three of optional depth; either part may be left out (`(more:baroreceptors |)` is the name alone; with no `|` the
whole note is detail). The phrase gets a grey dashed underline and a small raised `+`, and its
card says "the sensors is called **baroreceptors**" and "more · optional": it looks unlike a
glossary term on purpose. A term is vocabulary the learner is expected to know; this is depth
they may skip, and they asked to be able to tell the two apart at a glance, in the text and in
the card. Same writing rules as a tip (markdown, one level of parentheses, no line breaks; a
`|` is fine, in a table too). It works in wiki pages as well. `bin/learn names [t] [--skill id]`
lists them all (what was said, the name, the detail, the message), for the wiki and for using
the same plain words again. Which of the three to use:
- a word they should know from now on: bold + glossary (`term add`); it works in every message;
- a simplification or analogy whose real name they may be curious about, or a detail that is
  true but not needed here: `more:`;
- a reminder that only means something in this message (which strand "it" is, a unit): `tip:`.

**Images**: `![Replication fork](media:dna-replication-en.png)` shows an image downloaded into
the topic with `bin/learn image`, with the alt text as its caption and the author,
licence and a source link under it. It works offline. Click any image for a large view.
How big it is drawn is yours to choose: a download is 1280 px wide (so the large view stays sharp),
and drawn across the whole column a labelled diagram's numbers and words come out several times the
size of the text around it (a learner said so, 2026-12-07). `media:file.png?w=420` draws it at most
420 px wide (CSS px; never wider than the column or than the file); pick the width at which its
labels read about as large as the text. Without `?w`, it fills the column's width, but never more
than 60% of the window's height.
`bin/learn image "File:DNA replication en.svg"` (or a Commons page/image URL) downloads it,
`bin/learn image search "words"` finds candidates on Wikimedia Commons, and a local file works
too: `bin/learn image fig.png --author "…" --license "CC BY 4.0" [--source url]`. A message that
hotlinks a Commons image shows the local copy once that file has been downloaded. `post` refuses,
and `check` reports, a `media:` file that isn't in the topic's `media/` folder.

**Prepared visuals**: `![Watch which side the sugars end on](visual:budding-and-fusion?step=3)`, on
its own line, shows a drawing or animation made ahead of the lesson (`topics/<slug>/visuals/`):
rendered, looked at and reviewed before you needed it, with the same step controls every time.
Parameters after `?`: `step=3` (open on that moment), `upto=3` (a still of step 3 with no
controls: ask what comes next), `text=0` (no captions), `hl=key,key`, and the visual's own.
`bin/learn visuals` lists them, `visuals find <words>` searches, `resume` shows the ones for where
the lesson is. Works the same in term and wiki pages. Everything else: `docs/visuals.md`.

**The body in 3D**: `![The kidneys against the back wall](body:organs-back)`, on its own line, in a
topic with the Notebook's Body tab (an `anatomy.json`, below). It shows a card with the caption
and the organs the view brings forward, and "Look at it in 3D", which opens the Body tab at that
view; Back returns to the paragraph. Not the 3D picture itself in the message: the model is ~18 MB
and a million triangles, each picture holds its own copy in the graphics card's memory (a page
gets about sixteen, a phone fewer), and the tab keeps one loaded while the learner moves between
views. What follows `body:` is a view's id: the topic's own (`anatomy.json` `views`), a
ready-made one (`heart-inside`, `heart-outside`, `organs-front`, `organs-side`, `organs-back`,
`brain`, `brain-inside`, `brain-deep`, `pelvic-organs`, `chest-across`), a system's (`heart`, `lungs`,
`gut`, `kidneys`, `nerves`, `glands`, `reproductive`, `immune`, `skeleton`), or an organ's (`body:liver`: it in colour, the rest of its system pale). Any of them
takes changes for this once after `?`: `hl=` (these in colour, the rest of the view pale),
`show=`, `faint=` (pale, for where things are: thin landmarks like ribs and spine, since pale is
not see-through and an organ drawn faint in front of the subject hides it), `hide=` (these left out, to
uncover what is behind them: `body:gut?hide=small-intestine,large-intestine,sigmoid-colon` for the liver
and the stomach; named over the picture, where the learner can bring them back), `frame=` (what the camera fits), `from=`
(`front|back|left|right|top`, or `<yaw>,<pitch>` in degrees), `cut=` (`front|back|left|right|top|bottom`:
that half cut away to see inside), `body=` (`male|female`: which of the two bodies; without it the
learner's own, unless the view is about organs of one sex only: `body:uterus` opens the female
body). An organ's id, or several with commas (`body:kidney-left,kidney-right`), shows where it is:
in colour, with the bones and organs around it see-through (what "only" on an organ in the tab
opens, and what its search box adds to: the learner sees a chip per part, takes parts out and adds others); `body:?show=liver` is that organ and nothing else. With no id, `show=` says it all
(`body:?show=kidneys,spine&faint=rib-cage&from=back`). An animation of the topic's (`anatomy.json`
`animations`, below) is named the same way, with the step it opens on: `![One heartbeat](body:heart-beat?step=3)`;
the card says the step, and "Watch it in 3D" opens the tab there with the step buttons. Organ and system ids:
`bin/learn anatomy organs`; the views: `bin/learn anatomy views`. `post` refuses a view that
doesn't exist or a topic without a Body tab, and warns about an organ it doesn't know (left out
of the picture: a model without it draws the rest).

**Visualizations**: fenced block with language `viz <type>`, whose body is a JS object
literal (JSON or relaxed: unquoted keys, trailing commas, comments). Types:

````
```viz matrix
{ name: "W_Q", rows: [[0.1, 0.4], [0.9, -0.2]], rowLabels: ["the","bank"],
  colLabels: ["q1","q2"], rowKeys: ["the","bank"], colKeys: ["d1","d2"],
  heat: true, digits: 2, caption: "…" }
```
```viz vector
{ name: "x_bank", values: [0.3,-1.2,0.8], labels: ["water","money","noun"], key: "x", heat: true }
```
```viz bars        // probability distribution / any labelled values
{ items: [{label:"river", value:0.6, key:"river"}, {label:"money", value:0.3}], format: "pct", sort: true }
```               // bars start at one x and at zero, so lengths compare; an item's key: colours its bar (the legend
                  // colour) and links it to the prose, a bar without a key is grey. unit: "mmHg" writes the scale under
                  // the bars (0 … 100 mmHg); max: 100 sets its far end (a larger value stretches it: no bar is cut);
                  // title:, caption:, digits:. A negative value is a striped bar of its size. Long labels end in …
```viz tokens      // token chips, optional attention arcs from one token
{ tokens: ["the","river","bank"], keys: ["the","river","bank"],
  weights: { from: 2, to: [0.1, 0.7, 0.2] }, causal: true }
```
```viz flow        // small left-to-right pipeline
{ nodes: [{id:"t", label:"tokens", key:"tok", sub:"IDs"}, {id:"e", label:"embedding"}],
  edges: [["t","e","lookup"]] }      // omit edges => chain in order; a node with key: wears that key's colour (its border)
```
```viz plot        // function plot; sliders optional (a toy when present)
{ x: [-4, 4], y: [0, 1], fns: [{ f: "1/(1+Math.exp(-(a*x)))", label: "σ(ax)", key: "sig" }],
  sliders: [{ name: "a", min: 0.1, max: 5, value: 1, step: 0.1 }] }
```
```viz steps       // step-through: each step shows text and highlights keys in the message
{ steps: [ { md: "Compute $q = x W_Q$", hl: ["q","x"] }, { md: "Score every key", hl: ["k","s"] } ] }
```
```viz residual    // a 2-layer toy transformer worked by hand: embedding → (RMSNorm → q/k/v → masked
{ token: "bank" }  // scores → softmax → Σ a·v → W_O → +x → RMSNorm → MLP → +x) × 2, live maths,
```                // step-through, token picker, editable embeddings. Options: web/viz/README.md
```viz figure      // a real image (media: file) with only what matters brought forward: the rest dimmed,
{ src: "replication-fork.png", caption: "Look at **1** and **2** only",   // numbered regions + a list,
  focus: [ { x: .52, y: .18, w: .26, h: .22, label: "helicase unzips it", key: "helicase" },
           { x: .08, y: .56, w: .36, h: .26, label: "lagging strand, in pieces" } ],
  arrows: [ { from: [.95, .5], to: [.62, .5], label: "the fork moves this way" } ],  // e.g. reading direction
  hide: [ { x: 0, y: .9, w: .3, h: .1 } ],   // blank out labels that would distract
  crop: { x: .1, y: 0, w: .8, h: .75 } }     // show only this part (wide empty margins); same coordinates
```                // x, y, w, h: fractions of the whole image from the top left (or pixels: any value > 1);
                   // look at the downloaded file to place them. Hover a row = its region lights up.
                   // A badge's number is dark on a light key colour and white on a dark one by itself.
```viz skillmap    // the topic's skill tree as it stands now: a row per chapter, a square per skill in its
{}                 // level colour (0: dashed), the chapter's average, a key with the target. Read live from
```                // topic.json, so it never goes stale (#282): use it, not levels typed into a drawing.
                   // { chapters: ["2", "5"] } draws only those; caption: as elsewhere. Squares and chapter
                   // names are skill: links (hover card, click opens the skill). Good on pages/index.md.
```viz js          // anything else: a function body with el, ctx and d3 already in scope
// (don't declare them: `const d3 = …` is a SyntaxError). ctx.slider(label,min,max,value,step,onChange)
// returns an element: append it (a 7th argument { format: v => v + " °C" } says how the value reads). ctx.key(element, key), ctx.md(markdownString) -> HTMLElement, ctx.color(key),
// ctx.uid("ah") -> an id unique to this drawing (marker/gradient ids are scoped automatically); the same id
// for the same name, so a second gradient needs its own name: ctx.uid("grad2")
// A thing that has a legend colour wears it wherever it is named, inside the drawing too:
// ctx.tools.name(svgGroup, x, y, "lactose") draws its name underlined in its colour (SVG);
// ctx.name("lactose") gives the same as an HTML element (a control's label, a header); slider labels,
// captions and step text are markdown, so {{lactose|lactose}} works there.
// ctx.skills(): the topic's skill tree now, as in topic.json: [{ id, name, short, level, needs, children? }],
// short = the name up to its first ": ", a chapter's level = the average of its skills (as the Tree shows);
// a copy, yours to sort or cut. ctx.target(): the topic's target level. A drawing of what the learner
// knows reads these instead of typing levels in, which go stale silently.
const svg = ctx.d3.select(el).append("svg").attr("width", 300).attr("height", 80);
```
````

If a toy will be reused, add it as a named component in `web/viz/` (see `web/viz/README.md`)
instead of copying a `viz js` block around. Draw with the topic's legend colours
(`ctx.color(key)`, `ctx.legend()`; see "Visual language" below), not ad-hoc hex values.

Keep visuals small and purposeful: a viz should replace text the learner would otherwise
have to hold in their head. Use concrete small numbers (d=3 or 4), with labelled rows.

## Topic files

### topic.json

```json
{
  "title": "How LLMs work",
  "goal": "the learner's own words from the new-topic form: what they want to learn",
  "why": "what for and how deep, their words (absent when they left it empty)",
  "know": "what they said they already knew when they began (likewise)",
  "target": 4,
  "focus": "6.5",
  "skills": [
    { "id": "6", "name": "Pretraining", "children": [
        { "id": "6.1", "name": "Loss & cross-entropy", "level": 3, "notes": "…" },
        { "id": "6.5", "name": "Data & scaling laws", "level": 0, "needs": ["6.1"] }
    ]}
  ]
}
```
A parent with children shows the average of its children. Its own `level` is ignored.
Ids are stable strings. Don't renumber; append new ids.

Optional `"round": { "n": 1, "level": 2, "since": "2026-12-05" }`: the topic is taught in rounds
and round n takes every leaf skill to `level` (1 to the target) before any goes deeper; set with
`bin/learn round` (docs/protocol.md, "Rounds"). Absent: the target alone.

Optional per-skill fields (all rendered as markdown, so `msg:` links work everywhere):
- `summary`: markdown recap of what the learner has actually covered for this skill, in a
  few bullets with `msg:` links to the explanations. It's the "refresh my memory" text on
  the skill's wiki page. Update it when you teach something new in that skill.
- `misconceptions`: list of short strings, i.e. confusions seen and whether they were resolved.
- `unknown`: list of short strings, i.e. what's in this skill that hasn't been covered yet
  (shown as fog on the skill page). `bin/learn covered <skill>` lists them numbered, and with
  numbers takes off what a lesson has taught since; `level` shows them when a level rises.

### Skill dependencies: `needs` and `foundations` (topic.json)

The Tree view draws the skills as a tech tree ("Tiers", columns by depth) or compactly
("Branches", one panel per top-level branch, links across branches shown on hover). Its edges come
from `needs`:

```json
{
  "foundations": [
    { "id": "linalg", "name": "Linear algebra: vectors, dot products, matrix multiply", "level": 3,
      "why": "attention scores are dot products", "topic": "maths" }
  ],
  "skills": [ { "id": "4", "name": "Attention", "children": [
    { "id": "4.1", "name": "Q, K, V & dot-product scores", "level": 3, "needs": ["2.1", "linalg"] } ] } ]
}
```

- `needs`: ids this skill builds on: skills in this topic, or foundation ids. Soft: the learner
  may start a skill early; the tree shows it as "early" when a need is below level 2.
- `foundations`: knowledge from outside the topic that skills rely on (often maths). `id` is a
  word (skill ids are numbers), `level` is your estimate (`bin/learn level <topic> linalg 2`),
  `why` says what needs it, and `topic` names another topic that covers it, once one exists. A weak
  foundation is a good reason to suggest a short side topic (and to note it in
  `learner/knowledge.md`). `[linear algebra](skill:linalg)` links to one (it opens in the Tree).
- Edit both with `bin/learn tree`: it prints the tree as an outline, and `tree --set` replaces it
  from one (levels, summaries and other fields are kept by id):

      @linalg Linear algebra: vectors, dot products, matrix multiply
      4 Attention
        4.1 Q, K, V & dot-product scores <- 2.1, linalg

### Visual language: `legend` (topic.json)

One colour per recurring thing in the topic (a base, a strand, an enzyme, a class of molecule),
the same in every drawing, highlight and page, so colour carries meaning across lessons instead
of being reinvented in each diagram:

```json
"legend": [
  { "key": "adenine", "color": "#5cb85c", "label": "A (adenine)", "term": "adenine" },
  { "key": "template", "color": "#9aa7b4", "label": "template strand", "term": "template strand" }
]
```

- `{{the template strand|template}}` in prose, `\k{template}{…}` in formulas and `ctx.color("template")`
  in a `viz js` drawing all get the legend colour (keys not in the legend keep the six rotating
  highlight colours). Tag drawn shapes with `ctx.key(el, "template")` so hovering links them up.
- **A name in prose and the same name in a drawing are meant to match.** `{{lactose|lactose}}` in
  the text underlines the word in the legend colour; inside a drawing, write the name with
  `ctx.tools.name(g, x, y, "lactose")` (SVG: the label with the same coloured underline; `text`
  defaults to the legend's label; `{ mark: "swatch" }` puts a dot in front instead, `"text"` colours
  the letters) or `ctx.name("lactose")` (an HTML element, for controls, headers and captions built
  by hand). Both carry the key, so hovering any of them lights up the rest. Why: a learner meeting
  several new things at once asked that colour be on every mention, in both directions, so that
  nothing has to be matched from memory (a name coloured in the message and plain in the drawing
  was read as two different things).
- `el.append(ctx.legend(["adenine", "template"]))` draws the key under a drawing: swatches with
  labels, and hovering one lights up its parts. Prefer it to hand-drawn legends. An entry may be
  `{ key: "template", label: "the strand being read" }` when this drawing needs its own words for it.
- `term` (optional) ties the colour to a glossary term: its page shows the swatch, and in a
  drawing the key's legend entry and its names (`sc.name`, `ctx.name`) show that term's hover card.
- The Notebook's Cheat sheet tab lists the legend ("Colours in diagrams"), and `bin/learn resume` prints
  it, so every session draws with the same colours.
- Edit with `bin/learn legend [t] set <key> <#color> "label" [--term name]` / `legend [t] rm <key>`
  (it warns when a colour already means something else). Mid-tone colours (like `#5b9bd5`) read on
  both themes; dark text (`#10202e`) on a filled shape stays readable.
- One colour means one thing: before giving a new kind of thing a colour, check the legend; reuse
  the entry if it's the same thing, pick an unused colour if it isn't.

### notes.json (via `bin/learn note` only)

```json
{ "next": 4, "items": [
  { "id": "n1", "kind": "review", "skill": "6.4", "text": "why post-norm weakens the residual", "created": "2026-11-21", "due": "2026-11-23", "status": "open" },
  { "id": "n2", "kind": "hole", "skill": "5.1", "text": "…", "ref": "2026-11-13.4", "status": "done", "closed": "2026-11-25", "outcome": "solid now" } ] }
```

Kinds: `review` (re-test later; optional `due`), `hole` (a suspected gap, worth probing when it's
relevant; never interrupt the current thread for it), `parked` (something the tutor put off: a
tangent, a plan, a preference to come back to), `misconception` (a confusion seen; close it when
resolved), `question` (below). The UI shows them on the wiki's "You" page and on skill pages;
`bin/learn resume` lists the open ones.

Any kind but `question` can be a *put-right* note: an error of the tutor's own, found after the
lesson (a fact-check's, mostly), which reaches the learner only when the tutor fixes it.
`resume` lists these first, under "Put right", apart from their kind:

| field | meaning | set with |
|---|---|---|
| `corrects` | the tutor's messages that say the wrong thing, each to be put right in place | `--corrects a,b`; `note update --corrects c` adds, `=a,b` replaces, `none` clears |
| `corrected` | those put right since; when it holds every one of `corrects` (and no `inLesson`), the note closes | set by `post --corrects <id>` |
| `inLesson` | `true`: to be said in a lesson too (the learner built on it, or no one message holds it), so it stays open until `note done` | `--in-lesson` |

Only a correction posted after a message was named counts (one made earlier the same day may have
fixed something else); a message already put right is left out of `corrects`.

A `question` is one the learner asked that is bigger than the lesson at hand, kept until it is
answered properly (the Questions view in the top bar, `#/<topic>/questions`; the link `wiki:questions` from when it was a wiki tab still leads there):

```json
{ "id": "n7", "kind": "question", "skill": "6.2", "text": "the question, in the learner's words",
  "ref": "2026-11-29.18", "refs": ["2026-11-29.18", "2026-11-29.27"],
  "needs": ["1.2", "6.1", "chem"],
  "short": "the short answer, one line", "answers": ["2026-11-29.20"],
  "remark": "a line about how it will be answered",
  "created": "2026-11-29", "status": "done", "closed": "2026-12-04", "by": "2026-12-04.31", "outcome": "taught with the axis lesson" }
```

| field | meaning | set with |
|---|---|---|
| `needs` | the skills (or foundations, stored without the `@`) the full answer builds on, in the order to learn them | `--needs 1.2,6.1,@chem` |
| `ref`, `refs` | where it was asked; `refs` only when asked more than once (`ref` is the first) | `--ref a,b`; `note update --ref c` adds |
| `short`, `answers` | the short answer given meanwhile (markdown, one line) and the message(s) that gave it | `--short "…" --answer msg` |
| `remark` | what the chain can't say ("comes with each chapter") | `--remark "…"` |
| `by` | the message that carried the full answer; setting it closes the note | `note done <id> --by msg`, or `--by` when adding |
| `skill` | what it is about (the chapter), as for other notes | `--skill id` |

How far away an answer is isn't stored: it is computed from `needs` and the tree's levels
whenever it is shown (`web/js/asked.js`: a block is in place at level 2, `READY_LEVEL`; a branch
counts with the average of its leaves). States: *ready* (every block in place, no full answer
yet: `resume` and `level` tell the tutor), *waiting*, *short* (a short answer exists, blocks
missing), *answered* (closed). Only kind `question` takes these fields; `note update <id> --kind
question` turns an old `parked` note that was really the learner's question into one. The page's
second list, "Asked along the way", is not stored anywhere: it is every `ask` entry and every
line begun with "?" or sentence ending in "?" of an `answer` entry's `text` (so not `toTutor`, app talk or imported
entries), with the tutor message whose `replyTo` names it, minus the messages a question note
already points to.

### Pending question rubric

`bin/learn post --expect "what a good answer needs"` stores the rubric on the question message
(field `expect`, never shown to the learner). `bin/learn resume` and `pending` print it, so a fresh
session can grade an answer to a question it didn't ask.

### progress.md and log.md

`progress.md` holds only "## Resume here (read first)": where we are, the plan, the learner's
state of mind, small debts ("msg X linked the wrong id"). It is one current picture, rewritten
in place: dated "Update … read first" paragraphs stacked by successive sessions grew one topic's
to 21 KB (2026-12-04), read in full at every tutor start, with the newest state buried among
older ones. Keep it under ~4 KB (`resume`, and `commit` when it takes the file, flag it past 6); history goes in `log.md`. It is the free-form part of the hand-over;
structured things live elsewhere (pending question + rubric in the journal, reviews/holes/parked and the learner's questions in
notes.json, focus and levels in topic.json). It goes stale quietly, because notes change every
lesson and this file only when someone rewrites it: `check` warns, and `resume` flags under "Resume
here", when it names a note id that's already closed (a mention that says so, "n9 closed", is fine).
`resume` and the hand-over steps also say, in one line, when it calls a question open that has been
answered ("Open question 12-25.42"), and when `log.md` has no entry for 20 or more learner messages.
Rewrite the stale lines then; the next tutor reads this section first. `log.md` is the session history:
`bin/learn log "…"` appends a bullet under today's date. Both are on the learner's Notebook ("Tutor's
notes"): name an open question by its id, never its rubric or the answer it expects (the server
hides a "rubric: …" span, not a paraphrase).

### learner/profile.md, learner/knowledge.md

Short markdown files shared by every topic. `profile.md`: background and how the learner likes to
be taught (sections In my own words / Background / derived sections by subject, such as how to
explain or questions and grading / Working with this workspace / Interface preferences; the
knowledge pill quotes the learning sections, so keep what's about how they learn apart from what's
about this app).
"In my own words" is written by the learner and agents never edit it; the other sections are
derived, so write them as observations with the reason behind each, not as hard rules. `knowledge.md`:
Solid / Shaky foundations / Connections worth making / Suggested topics, one line each with
topic and skill ids, guesses marked "(hypothesis)". `bin/learn resume` prints both whole at every
tutor start of every topic, so each is one current picture under ~15 KB: merge a new observation
into the point it refines rather than appending, and drop what later evidence superseded (git keeps
the history; resume warns past 16 KB).

### learner/pills/<slug>.md

The knowledge pill: where the learner stands in one topic, as a short markdown file to attach to any
chat, tutor or agent so it knows at what level to talk to them. Its reader knows the subject, so it
never explains it, and it isn't the learning process (checks, reasons, notes stay here): skills
grouped by level, foundations, what was corrected recently and may not have stuck (open
`misconception` notes, first clause each), and about them (profile.md: Background, "In my own
words", the leads of the observations about how they learn; sections about this app, "Working with
this workspace" and "Interface preferences", stay out). Many pills together are a picture of the
person. Made by `app/pill.js`, so nobody edits it by hand: improve the sources instead (levels,
skill names that read well on their own, closing a misconception note once it's re-checked).
`bin/learn pill [t]` prints it, `--write` / `--all` saves it; the UI shows it under Notebook → You with
a Copy button.

### learner/reading.md

Books for the learner to read, on the topics they study and beyond them, shown as it is written in
the Notebook's Books tab (the learner asked for "a page they can open", kept current by the
maintenance run, #209). Plain markdown, so any agent writes it by hand:

    # Reading

    ## <a topic's title>
    - **<Title>**, <Author> (<year>) · added 2026-12-10

      Why you: two or three sentences tying it to what the lessons show (the chapter it deepens,
      a question they asked, a misconception it answers) and to what they have read.

    ## Beyond your topics
    - **…**, … · added 2026-12-10

      Why you: …

    ## Read
    - **…**, …: what they said about it (optional: ones they have read since)

- One `## ` section per topic, headed with the topic's title (or its slug): the tab puts the
  section of the topic open in the app first, the rest in the file's order. "Beyond your topics"
  holds the ones unrelated to any topic, and anything else (a section per theme) is fine.
- An entry is a list item: the title in bold, the author, the year, and `added <YYYY-MM-DD>` on its
  first line (the tab marks an entry "new" for two weeks after that date and says the date
  quietly), then, after a blank line and indented two spaces, so it is a paragraph of its own,
  why it is for them. The why is what makes it a recommendation rather than a list: it comes from evidence (the
  journal, knowledge.md, the profile, and their reading history where there is one, such as a
  `learner/books.md` summarising an export of what they read and how they rated it), never from
  a guess about their taste.
- What they read is input, not a recommendation: nothing they have read goes in again. An entry they say they read moves to `## Read`;
  one they turned down goes to the archive (below), with the reason in the profile if it says something about them.
- Keep it to what they could start this month: a handful per topic and a handful beyond, the best
  first. Replace rather than pile up: what leaves goes to the archive.

### learner/reading-archive.md

Books that were on the reading list and were taken off it, so none disappears: the learner asked
for it, not to have to copy the list before getting to them (#275). The Books tab shows it folded
under the list as "Previously recommended", with how many. Nothing is deleted from it.

    # Previously recommended

    Books that were on your reading list and were taken off it, the latest first. Nothing is deleted from here.

    - **<Title>**, <Author> (<year>) · added 2026-12-10 · removed 2026-12-18 (from "Human body")

      Why you: the paragraph as it stood on the list.

      Taken off: one line on why (replaced by a better one on the same thing, the lessons moved on, turned down).

- Taking a book off the list is moving it here: copy the entry to the top (under the lead), add
  ` · removed <date> (from "<section>")` to its first line and a `Taken off:` line, and only then
  delete it from the list (the other way round, the app may see it leave the list first and archive
  it itself, without the why, and yours makes two). Moving one between sections of the list, or to
  `## Read`, is not taking it off.
- The app keeps the promise if an edit forgets: whenever the list is read for the learner (the Books
  tab, the maintenance snapshot) it compares the list with the one it saw last
  (`state/reading-last.md`) and moves any entry that left without reaching the archive, with the
  date and section and no `Taken off:` line (`app/readinglist.js`), and commits the archive. An
  entry is a list item that begins with a bold title, matched by the title (case and punctuation
  aside; a subtitle added or dropped is the same book) or by what follows it on its first line
  (the author and year: a title whose spelling was fixed is the same book). A list written in the
  last few seconds is looked at again a moment later before anything is archived (it may be half
  written).
- A book recommended again goes back on the list as a new entry; its archived one can stay.

### feedback.md

A checklist: `- [ ] 2026-11-21 (learner, llms · learn): text`. Continuation lines are indented.
An item's number is the line it starts on (#105: line 105), so lines are never inserted or
removed; notes are appended to the item's last line. `bin/learn feedback done <n> "what changed
(commit)"` turns `- [ ]` into `- [x]` and adds ` → done: what changed (commit)`; the learner's
answer to a decision about the item adds ` → learner, <date>: yes|no|picked "<choice>"|replied: their line (decision <k>)`.

### questions.md

Decisions for the learner, one line each; `n` is a line's place among all of them:

```
- [ ] 2026-12-03 (builder, #105): what changes for them, the recommendation and why
- [ ] 2026-12-03 (builder): … → 2026-12-03 not now (learner)      open, out of the count for 3 days
- [x] 2026-12-03 (builder, #105): … → 2026-12-04 yes (learner): their line
- [x] 2026-12-03 (builder): … → 2026-12-04: why an agent closed it (ask-learner --done)
- [ ] 2026-12-11 (maintain, #238): … [options: Show once | Keep both]   its choices are the buttons
- [x] 2026-12-11 (maintain, #238): … [options: …] → 2026-12-11 picked "Keep both" (learner): their line
- [x] 2026-12-11 (builder): … → 2026-12-11 replied (learner): their line   sent alone, no button
```

`#105` is the feedback item the decision is about (`ask-learner --item 105`); the options come from
`ask-learner --options "Show once|Keep both"` (2-5, a few words each; without them: Yes / No).

### config.json (optional)

```json
{
  "agent": "claude",
  "model": "opus",
  "handoffTokens": 400000,
  "handoffMessages": 80,
  "agentMcp": false,
  "tutorPermissionMode": "auto",
  "jobPermissionMode": "auto",
  "learner": "../learner",
  "language": "pl",
  "audience": "child",
  "port": 4747
}
```

- `language`: the language of everything the learner reads. With a code the UI has a dictionary
  for (`web/i18n/<code>.js`; so far `pl`) the interface is in it too; any other value (a language
  name) changes only what the tutors and jobs write. Default English. The new-topic page offers the
  choice while there is no topic yet (`POST /api/setup`, with who is learning) and the page reloads in it; after the
  first topic it stays, since topics, notes and the wiki are written in it (change it by hand here
  if you must). What the app shows the learner of the agents' bookkeeping (notes, progress.md, the
  profile, knowledge.md, reports, needs-you lines) is written in it too; docs, commands, commit
  messages and the headings code looks for stay English (`app/store.js`, `learnerBrief`, which
  `resume`, the tutor's first prompt and every job prompt carry). Not the same as `nativeLanguage` below, which labels glossary terms for a learner
  taught in English. UI strings are English in the code and looked up by `t()` (`web/js/i18n.js`):
  a new string without a dictionary entry shows in English, so add the entry with the string.

- `audience`: who is learning, `"adult"` or `"child"` (unset: an adult, as before the setting).
  For a child, tutors and jobs follow `docs/young-learner.md`, `resume` stops asking for two
  threads, the new-topic page asks one question instead of three, and only the button sends an
  answer (`childSendKey`: `true` lets Ctrl/⌘+Enter send it too, as for an adult; the adult's switch,
  set here by hand, since nothing in the app changes the child rules); the child's own words in the profile say who they are and what they like, but don't
  switch those rules off. `birthYear` (a child's): estimated from the age given at setup, so the
  brief gives the age a year later too. Language, audience and age are chosen on the first screen
  before the first topic (`POST /api/setup`, `app/store.js` `setSetup`) and then stay; choosing
  swaps the profile's default own words (an adult's "Crocker's rules.", a child's none) and never
  text the learner wrote. Who the child is beyond that belongs in `learner/profile.md`.
- `port`: the server's port (default 4747; `LEARN_PORT` overrides it), so two learners on one
  machine each have their own without remembering an environment variable.

- `learner`: where `learner/` (profile, knowledge, pills) lives, relative to the data home's real
  location or absolute. Default: `learner/` inside the data home. Set it when the learner folder is
  shared with other tools, e.g. a learning repo with `learner/` at its top and this app's data in
  `tutor/`. The app links `<data home>/learner` to it (gitignored).

- `nativeLanguage`: the learner's own language, by its name (`"German"`): the label of the
  `native:` names in the glossary (glossary.md below). A topic's topic.json may set its own.
  Without it the names are still shown, unlabelled.

- `host`: the address the server listens on. Default `127.0.0.1` (this machine only); an IP such
  as a VPN address or `0.0.0.0` makes it reachable from other machines, with an access token
  (`docs/setup.md`, "Running on a server"). `bin/learn --host <ip>` and `LEARN_HOST` override it.

- `redeliverSeconds` (default 120): a message `wait` printed to the tutor that has no reply after
  this long, with the tutor listening again, is printed to it once more (`DELIVERED AGAIN`).
  `watchdogSeconds` (default 300, `0` turns it off): with a learner's message waiting, no `wait`
  running and the agent quiet this long, the server replaces the tutor with a fresh session
  (three times as long for an agent whose activity can't be read). `app/session.js` and
  `app/server.js` have the reasons.
- `agent`: the CLI agent of the tutor and the background jobs: `"claude"` (default), `"codex"`,
  `"gemini"`, `"agy"` (Antigravity CLI), or `{ "cmd": "x", "interactive": ["{prompt}"], "headless": ["exec", "{prompt}"] }`
  for any other (see `app/agent.js`). `tutorAgent` / `jobAgent` set one side, e.g.
  `"tutorAgent": "codex"` to try another model as tutor while the maintenance runs stay on Claude;
  `bin/learn --agent codex` does it for one run. A fresh tutor reads them again. The learner's choice
  for a course (`topics/<slug>/tutor.json`) wins over all of these, for the tutor only. Where nothing
  names an agent (no `agent`, `tutorAgent` or `tutorModel` here, no `--agent`), a course goes on with the one that
  taught it last; the whole order is at the top of `app/tutors.js`.
- `model`: the model of the tutor and the background jobs, passed as `--model`, for the sides that
  run the main agent (`agent`; a side on another CLI runs that CLI's own default). An alias
  (`"opus"`, `"sonnet"`) follows the newest of its family; a full id pins one. `tutorModel` /
  `jobModel` set one side, whatever agent it runs. Unset: the agent's default at the time, which
  can change under you. A fresh tutor (a handoff) reads it again; `bin/learn --model x` (or
  `bin/learn -- --model x`) wins for that run. The System page shows the model each session and
  job actually reported, in red when it isn't the one asked for.
- `effort`: how hard the model thinks, for the same sides as `model`; `tutorEffort` / `jobEffort` set
  one. Claude Code takes `low` to `max` (`--effort`), Codex the levels its list has for the model
  (`-c model_reasoning_effort=…`: an unknown one fails at every turn). A level the model's
  list lacks is left out. Antigravity has it in the model's name, Gemini CLI has none: ignored there. Unset: the CLI's own setting.
- `jobAgent`, `jobModel` and `jobEffort` are also what System → Settings, "Maintenance model" writes
  (and takes out again, for the default). The permission modes below are never written by the app.
- `handoffTokens`: context size at which the tutor hands over to a fresh session.
  For Codex this is capped at 80% of the reported context window so the tutor has room to finish the reply and hand over.
  `handoffMessages`: the same, by tutor message count, for agents without a context meter.
- `awayJobs`: fixed jobs for the "I'm going away" button / `bin/learn away`, instead of the one
  maintenance session (`docs/jobs/maintain.md`) that decides. Unset by default.
- `awayAuto`: `true` lets the tutor start the away run (`bin/learn away start "why"`) when it knows of
  work for it; the switch in the "I'm away" popover writes it; off by default. At most one every 12
  hours, whoever started the last (`app/autorun.js`).
- `openEvery`: days between open runs (`docs/jobs/open.md`: no work list, a look at the whole
  system), which take the place of a maintenance run when due. Default 7; `0` turns them off.
- `agentMcp`: `true` keeps the agent's MCP servers in tutor sessions (off by default: they cost
  context and the tutor doesn't use them).
- `tutorPermissions`: the tutor runs in a terminal nobody watches and jobs run headless, so by
  default both run in Claude Code's auto mode (`--permission-mode auto`: any tool, risky actions
  blocked, no prompts; see `app/agent.js`). `tutorPermissionMode` / `jobPermissionMode` pick
  another mode, `tutorTools` / `jobTools` add an `--allowedTools` list, and `"ask"` leaves the
  tutor to Claude Code's own settings. Codex: by default its sandbox with network on and
  `--approve-for-me` (its automatic reviewer instead of a person); `"full"` runs it without
  sandbox or approvals, for a machine where the sandbox can't start (`bin/learn doctor` tries
  it). Gemini CLI: `"yolo"` (every action allowed: its other modes stop for a person at each
  shell command), or another `--approval-mode`. Antigravity: `--mode auto`, which needs its
  sandbox (without it, it asks at every command; `bin/learn doctor` tells), or `"full"`. Each CLI has its own modes, so a mode can be set
  per agent with an object: `"tutorPermissionMode": { "codex": "full" }` takes the sandbox off a
  Codex tutor only, and a Claude tutor keeps `"auto"` (an agent the object doesn't name gets
  `"auto"`, or its own default).


### pages/<name>.md (optional)

A standalone wiki page, for reference material the learner wants to reopen: a worked example,
an interactive diagram, a summary that outgrew a message. It's the same markdown as messages
(callouts, KaTeX, `{{text|key}}` highlights, `viz` blocks, `msg:`/`skill:`/`term:` links), shown
under Wiki → Pages and linkable as `[text](wiki:page/<name>)`.
- `<name>` is lowercase a-z, 0-9 and `-` (e.g. `residual-stream`). Other file names are ignored.
- The first `# Heading` is the page title (else the name). The first plain paragraph is the
  summary in the page list.
- `skill:` links in the page put its skills in the page header, and list the page on those
  skills' wiki pages. So link the related skills, e.g. a "Related skills" line at the end.
- The browser updates when the file changes. `bin/learn check` validates its links and warns
  about `wiki:page/<name>` links to pages that don't exist.
- Old messages that link a page can't be edited, so a page name that was ever linked stays:
  when a page is split, the old name becomes the overview that leads to its parts.

**The main page and its lead (`pages/index.md`).** The wiki's first tab is the topic's front
page, and it is generated, so it is never out of date: under "What you've covered", one block
per top-level skill with its chapter pages (a page goes under the chapter most of its `skill:`
links point into), each skill the learner reached with its level, and that skill's terms
(`skill:` in the glossary; the first one, when a term has several). Skills not reached yet are
shown as fog (dimmer, dashed, still clickable); a page that links no skill and a term without a
skill land under "Not under a chapter". `pages/index.md`, when it exists, is shown on top as the
lead: a few sentences of prose on what the topic is and how its chapters hang together, written
from what the learner has covered, with `:::fog` for what's ahead. A picture of the whole
territory there is a ```` ```viz skillmap ```` block (above, Visualizations): it reads the levels
live, where a drawing with the levels written in goes stale. Its `# ` title line is
dropped (the topic's title is the title), and it isn't listed among the pages.
`bin/learn wiki [topic]` lists the pages as an editor needs them (skills and levels, fog that
may have lifted, what no page tells, sizes: `docs/jobs/wiki.md`).

### terms/<name>.md (optional): a page per glossary term

A glossary term's own wiki page: "Wikipedia in terms the learner understands". It gathers what
the learner knows about the term, from every lesson that touched it, so they can reopen one page
instead of hunting through messages. The UI shows it on the term's page (wiki and side panel)
under "What you know", between the definition and the automatic sections: "Built from" (`parts:`),
related terms, "Linked from" (terms built from it or mentioning it, pages mentioning it, map nodes
listing it), "Pictures from your lessons" (images in messages whose caption names the term) and
"Explained in" (every message).

- `<name>` is the term in lower case with words joined by `-` ("KV cache" → `kv-cache.md`,
  "5′ cap" → `5-cap.md`), or the same for one of its aliases. `bin/learn term show <term>`
  prints the exact path (and the page, if there is one); `bin/learn term pages` lists the terms
  that have one and the most-mentioned terms that don't.
- No title line: the term is the title (a leading `# …` line is dropped). Don't repeat the short
  definition either; it's shown right above. Start with what the learner knows beyond it.
- **An article, not an index.** It must read on its own, like a good encyclopedia entry written
  for this learner: someone who forgot the lessons understands the term from this page alone,
  without clicking anything. Explain it in full sentences (the mechanism, the numbers, the
  picture); never put a link where the explanation should be ("explained [here](msg:…)" alone is
  a failure). Lesson links are small references after the sentence they back up (`([lesson](msg:…))`).
  The same goes for chapter pages. And complete: what the lessons explained about it is here,
  details included, even if another page tells it too (`docs/jobs/wiki.md`, "What good looks like").
- Write only what the learner has actually covered, in their words where possible, connecting it
  to the other terms they know (`term:` links). Same markdown as messages: images (`media:`),
  `viz` blocks (re-use the lesson's drawing, so the page shows the picture they learned it from),
  formulas, highlights, `term:`/`skill:`/`wiki:` links. Sections are up to you; a few short ones
  beat one long one ("What it does", "How it works", "Where you've met it", "Careful").
- End with a `:::fog` block: a few bullets on what there is still to learn about it (with the
  skill it belongs to), faded, so the page shows the edge of what they know.
- Keep it current: when a lesson adds something about the term, add it to the page.
  `bin/learn term pages` marks pages whose term was mentioned since the page was last updated.
- `bin/learn check` validates the links, and warns about a file that no term or alias owns.

### journal/YYYY-MM-DD.jsonl

One JSON object per line, appended by `bin/learn` and the server, never edited (ids are
`<date>.<n>`). Common fields: `id`, `ts`, `topic`, `role` (`user`/`tutor`/`system`), `kind`:
- `answer`, `ask`, `action`, `start`, `meta` (the learner; `text`, optional `replyTo`, `quote`, `track`,
  `toTutor`, `choice`, `idk`, `unsure`, `form`, `formRead`, `via`, `stay`). `form: {type, value}`: an
  answer given in another form (above, `web/js/forms.js`); `formRead`: what it comes to by the
  question's `formKey`, for the tutor, never sent to a browser. `stay: true` (an answer, a
  question or a button, two threads; absent when off): sent with "Stay here" on at the desk, the learner
  keeping to that `track` (`"a"`/`"b"` on a message that went to the other thread: the one they stay in); `wait` and `resume` tell the tutor (#327), and the other thread's question does
  not hold back the reply to an answer (with `true` only)
  (`journal.js queueState`, #232). `choice` (an answer): the letters the learner picked in a choice question
  (above), kept by the server only when they name options of the question in `replyTo`; `idk:
  true`, an answer by the app's "I don't know" to a choice question (no `choice`); `unsure: true`,
  a pick marked "not sure" (only with `choice`). `via: "phone"`:
  sent from a phone (a small touch screen, `web/js/util.js` `onPhone`); `wait` and `resume` tell the
  tutor, who teaches to it (`docs/method.md`, "Teaching to the phone"). No `via` is the computer, as
  for every message before 2026-12. `toTutor`: the lines of an answer or ask that the learner began with `>`, which are
  instructions to the tutor ("> shorter please") and not part of the answer. The server takes
  them out of `text` when it saves the message (`splitToTutor` in `web/js/journal.js`: not inside
  a code fence or a `$$` block, not the answer's own "greater than": `>` tight against a number, a
  sign, a bracket or a formula (">0 because…", ">= 3"), or with no word after it ("> 3", "> $x$");
  not the quoted selection that opens an ask with `quote`; up to three spaces before the `>` are
  allowed, and the box tints exactly these lines as they are typed) and keeps them
  here, one per line, without the `>`. So everything that reads `text` reads the answer. A
  message that was only such lines is saved as an `ask` with an empty `text` (it answers nothing:
  the open question stays open, nothing to grade) and counts as app talk, below (`noteOnly`).
  Entries from before this (2026-11-30) keep such lines in `text`; they are not rewritten.
  `files` (an answer or ask): what the learner attached in the box, `[{ "name":
  "2026-12-04-lab-sheet.png", "type": "image/png", "size": 183214, "orig": "IMG_0042.png" }]`.
  `name` is the file in the topic's `uploads/` (made by the server: date, words of the original
  name, a number when taken; any file, 20 MB at most), `orig` what the file was called on the
  learner's side. `type` is `image/png|jpeg|gif|webp` or `application/pdf` when the bytes are one
  (whatever the name said), otherwise `application/octet-stream`, and the name keeps the file's own
  extension (`.csv`, `.txt`; `.bin` with none, or when it claimed `.png`/`.pdf` but isn't). A message with files may have an
  empty `text` (a photo of their working is an answer), and with files it is never `noteOnly`.
  The UI shows images small under the message (a click enlarges), a PDF as a chip that opens
  it, any other file as a chip with its extension, name and size that downloads it;
  `/uploads/<slug>/<name>` serves them under the same access rules as the API, and serves any file
  that isn't an image or PDF as `application/octet-stream`, `attachment` (never as a page of the
  app's origin: what loads there reaches agents that run commands).
  A line the learner began with `?` (not `??` or `?!`, not in a code fence) is a question of their
  own and stays in `text` where it was asked (`asks` of `splitToTutor` lists them; `wait` prints
  them apart, the UI marks them, the Questions page counts each as asked). An `answer` that is
  only such lines (and `>` lines) is saved as an `ask` without `replyTo`: it answers nothing.
- `message` (the tutor; `text`, `skills`, `question`, `expect`, `answerKey`, `replyTo`, `track`;
  `answerKey`: a choice question's right letters (`post --key`), for the tutor and the server only,
  never sent to a browser, like `expect`; `formKey`: the same for an answer form (the regions of
  `[answer: point]`); `queue: true`
  for a review question prepared ahead: held by the app and shown to the learner one at a time,
  after the entry that closed the one before; `hold: true` (on a message and its grade, put by
  `post` while two threads are open, not with `--now`): held while the learner has a question open
  on screen and shown right after their next send, unless its `replyTo` is an `ask` or `action`
  of theirs in its thread, not replied to yet (they wait on it; not a "skip" on a review question). `queueState` in `web/js/journal.js` replays which
  are shown, held or closed, and where each stands in the conversation; `shownOrder` gives the
  journal in the order the learner saw it). `asked` (the model that session was started with, `""` for the agent's
  default; absent when it was config.json's) and `standIn` (it taught because the course's own tutor could not start) say who
  teaches the course next (`app/tutors.js`, `lastUsed`). `agent`, `model` (on what a tutor session posts, a
  message and its grade): the CLI and the model that wrote it, `"claude"` / `"claude-opus-5-5"`
  (the model the session's transcript reports, else the one it was started with; `app/agent.js`
  `author`). Shown on the message time's tooltip. Entries from before 2026-12-10 have neither.
- `grade` (`target`: the learner's message, `questionId`: the question it answered, which is what
  closes that question in `pendingQuestion` / `queueState`; `verdict`, `skill`, `note`; `by: "key"`
  and `right` (the key's letters) on a grade the server wrote from a choice question's key, right
  after the pick it grades, never held (`skipped` for "I don't know"; `unsure: true` for a pick
  marked "not sure"); `regrades`:
  the id of the grade it replaces, when the message was graded already (`bin/learn grade`). A later
  grade on the same message replaces the verdict, skill and note but not the moment of the check:
  whatever counts or shows grades reads `finalGrades` in `web/js/journal.js`, one per message),
  `level` (`skill`, `from`, `to`, `reason`),
  `session` (a divider; `handoff`; `agent` and, when known, `model`: which tutor started)
- `correction` (`target`, `newText`, `note`, `question`, optional `expect`, `answerKey`): the tutor put a
  message of its own right (`bin/learn post --corrects`). Never an edit: the original line stays.
  Readers go through `applyCorrections` (`web/js/journal.js`; `S.readJournal` and the UI do), which
  gives the target message the new `text` (and `question`/`expect`/`answerKey`), `corrected: { ts, note, ids }`
  and `versions: [{ text, ts }, …]` (what it said before, oldest first). `unseen: true` (put by
  `post` when the target was still held, never on the learner's screen): the text changes and
  nothing says so to the learner (no `corrected`; its id goes in the target's `fixed`), since they
  never read what it replaces (#214). `readJournalFile` is the raw lines.
- `tag`: `{"kind": "tag", "tag": "meta", "ids": ["2026-11-22.33", …]}` marks earlier entries
  (`bin/learn meta`); `"off": true` takes the tag back. `{"kind": "tag", "tag": "remark", "ids":
  [answer id]}` (`bin/learn question reopen`): that answer was only a remark; it reads as an `ask`
  from then on (`replyTo` moved to `remarkOn`, `journal.js applyCorrections`), and the question it
  closed is open again (#233). `{"role": "system", "kind": "tag", "tag":
  "reveal"}`: the learner's "Show it now" on held replies (shown at that entry; no message to the
  tutor). `{"role": "system", "kind": "tag", "tag": "phone"}`: the phone in the learner's hand
  (the server appends it at the phone's first touch or key when the last send came from the
  computer; the phone shows b as if it were there from the start, `journal.js phoneHere`, #239); from there until a send from
  the computer, or `{"role": "system", "kind": "tag", "tag": "desk"}` (the first key or click at
  the computer after it), only thread b's questions hold replies and reviews back (`journal.js
  queueState`).
- `tracks`: `{"kind": "tracks", "open": true, "titles": {"a": "…", "b": "…"}}` opens two threads,
  `{"kind": "tracks", "open": false}` goes back to one (`bin/learn track`). While open, lesson
  entries carry `"track": "a"` or `"b"` (none means `a`); each thread has its own pending
  question (`web/js/journal.js`).

**App talk** (`web/js/journal.js`): an entry with `"meta": true` (the learner's "About the app"
message, kind `meta`; a tutor reply posted with `--meta`), a tag entry, an entry a tag names, or a
learner's message that was only instructions to the tutor (`toTutor`, empty `text`). It
stays in the conversation (dimmed, folded; an instruction as a small amber note) but is left out
of the learning record: wiki, session pages, stats, term mentions, `msgs`, `grep`, `resume`, and
the pending question. (`resume` and `recent` do show a past instruction, as one marked line, so a
tutor taking over doesn't miss what the learner asked for two messages ago.)

### anatomy.json (optional): the topic's organs in the 3D body

Its presence gives the topic the Notebook's Body tab (components/body/), the human body in 3D with
the organs the lessons covered in colour. Kept by the maintenance run, never the tutor (feedback
#248); `bin/learn anatomy init <topic>` writes the first one, `bin/learn anatomy status` checks it,
and `bin/learn check` warns about a link that leads nowhere.

```json
{
  "terms": { "kidney-left": ["kidney tubule"], "lung-right": ["gas exchange"] },
  "skills": { "ventricles": ["2.1"], "thyroid": ["6.2"] },
  "seen": ["aorta", "liver"],
  "views": [
    { "id": "two-loops-heart", "name": "The heart's two sides, opened", "skills": ["2.1"],
      "show": ["heart"], "hl": ["left-atrium", "ventricles", "mitral-valve", "aortic-valve"],
      "frame": ["left-atrium", "right-atrium", "ventricles"], "from": "front", "cut": "front",
      "note": "The left side in colour: lungs to body." }
  ]
}
```

An organ is covered when the glossary has a term for it or for something in it (the names in
`components/body/web/anatomy.js`, matched like any lookup: term, alias or native name), when `terms` links a
glossary term to it, or when a skill `skills` links to it is at level 1 or more. Organ ids:
`bin/learn anatomy organs`. `seen`: the organs a run has reported already (`status --mark`), so
the next one says what is new. `views`: pictures made for this topic's lessons, offered first in
the Body tab ("Made for your lessons", with the skill's level) and named in a lesson as
`![…](body:<id>)` (above, "The body in 3D", for what each key does; organs and systems by id, so
an organ a newer model adds slots in). A view needs an `id` (lowercase, digits, dashes), a `name`
the learner reads and something to `show`; `skills` links it to the lesson it is for.
`anatomy status` and `check` report a view that names an unknown organ, system or skill.

`animations`: a view in steps, for a mechanism (#261): played in the Body tab with the prepared
visuals' controls (Back, Next, Play all, a numbered dot per step, the step's title and caption),
offered with the topic's views, and named in a lesson as `![…](body:<id>?step=n)`. Between steps
the camera glides and what the step brings forward (`hl`) glows; `scale` makes an organ bigger or
smaller about the middle of its box (0.5 to 1.5), which is how a heart beat is shown. The meshes
stay the real anatomy, so a scaled organ is a sketch of the motion, not a model of the wall: an
animation that scales anything is marked "schematic" wherever it shows. An animation has an `id`
(not a view's or an organ's), a `name`, `steps`, and optionally `skills`, `note`, `view` (the
view step 1 starts from) and any view key (the start for every step). Each step has a `title`,
optionally `text` (the caption, markdown with the glossary's words linked), any view key, `scale`
(`{ "<organ id>": factor }`, or `[factor, side]` with a side as `cut=` has them: the organ stays
fixed at the middle of that face of its box, so the ventricles scaled about their `top` stay on
the valves, where about their centre they part from them) and `dur` (seconds the glide into it takes; default 0.9). A step says
only what changes: what it doesn't name is as in the step before (`scale` as a whole: `{}` puts
every organ back to its size). Keep each step's picture checkable against the model: what it
highlights is really there, and a size change is no bigger than the mechanism needs. A heart beat
(the ventricles' size from their volumes, the cube root of 96, 120 and 50 mL over 120: 1.0, 1.08, 0.81):

```json
"animations": [
  { "id": "heart-beat", "name": "One heartbeat, in four steps", "skills": ["2.1"], "view": "heart-inside",
    "note": "The heart cut open from the front; the chambers' change of size is schematic.",
    "steps": [
      { "title": "Filling", "hl": ["left-atrium", "right-atrium", "ventricles", "mitral-valve", "tricuspid-valve"], "scale": {},
        "text": "The heart relaxes. Blood from the body runs into the right atrium, from the lungs into the left, and on through the open tricuspid and mitral valves into the ventricles: most of their filling happens now, without any squeeze." },
      { "title": "The atria squeeze", "hl": ["left-atrium", "right-atrium"], "scale": { "left-atrium": [0.9, "bottom"], "right-atrium": [0.9, "bottom"], "ventricles": [1.08, "top"] }, "dur": 0.6,
        "text": "The atria contract and top the ventricles up, to about 120 mL each: at rest only the last fifth or so of their filling." },
      { "title": "The ventricles squeeze", "hl": ["ventricles", "aortic-valve", "pulmonary-valve"], "scale": { "left-atrium": [1.05, "bottom"], "right-atrium": [1.05, "bottom"], "ventricles": [0.81, "top"] }, "dur": 0.6,
        "text": "The ventricles contract. The tricuspid and mitral valves shut (the first heart sound), the aortic and pulmonary valves open, and about 70 mL leaves each side: the right into the lungs, the left into the body. About 50 mL stays. Meanwhile the atria fill again." },
      { "title": "Relaxing", "hl": ["ventricles", "mitral-valve", "tricuspid-valve"], "scale": {},
        "text": "The ventricles relax, the aortic and pulmonary valves close (the second heart sound), the mitral and tricuspid open, and filling starts again. At rest the whole beat takes under a second." }
    ] }
]
```

The model itself is not in the topic: it is built into the data
home's `cache/anatomy/` (gitignored) by `bin/learn anatomy fetch`, from BodyParts3D (CC BY 4.0), with
what it lacks (the lymph nodes by region, the tonsils, the vagus nerves, the sympathetic trunks, the
cranial nerves and the nerves of the trunk and limbs) from Z-Anatomy (CC BY-SA 4.0): read from its
Blender file by `components/body/server/blend.js`, placed in BodyParts3D's body by `components/body/server/zanatomy.js`
(with the landmarks of `zanatomy-warp.json`, which `zanatomy-warp.js` derives) and kept under its skin
(`settle.js`). Those organs are marked approximate, and `body.json`'s `credits` lists each source with
its licence and what was changed (the page shows them under the picture). A second body, a woman's,
is built next to it as `female.json`/`.bin` from HuBMAP's reference organs (CC BY 4.0;
`components/body/server/hubmap.js`, `glb.js`), with what that source lacks carried over from the male
body (`fit.js`). In both, each organ's entry has `src` (the ids of the `credits` it comes from:
`bodyparts3d`, `z-anatomy`, `hubmap`, `here` for drawn by this app) and `approx` (how it was made, when
not taken as it is: the keys of `APPROX` in `components/body/web/anatomy.js`).

### tags.json (optional)

`{"2026-11-12.27": ["4", "4.1"], ...}`: skill tags for journal entries that were posted
without `--skill` (e.g. imported terminal sessions). The UI merges them into the entries.

### glossary.md

```markdown
## softmax
aliases: soft-max
skill: 3
size: —
see: logits, temperature
Turns any list of scores into positive weights that sum to 1: e^x / Σe^x.

Optional longer explanation (any markdown, viz blocks allowed). Shown on the term's page.
(For more than a paragraph, write the term's own page instead: terms/<name>.md, above.)

## PPO
full: **P**roximal **P**olicy **O**ptimization
parts: policy, policy gradient, KL penalty
skill: 7.2
An RL algorithm that improves the policy in small, clipped steps.
```
- `## term` starts an entry. Metadata lines (`aliases`, `aliases-in`, `skill`, `size`, `see`, `refs`,
  `full`, `parts`, `native`, `roots`, `hook`, `local`, `role`) go directly under the heading, in any order. The first paragraph after them is the short definition (the
  hover tooltip), so keep it to 1–2 sentences. Everything after that is the long body.
- `aliases`: other names that mean this term in any sentence, because every form is linked
  wherever it stands. A short form that is also an everyday word ("chain" for the electron
  transport chain, "tail") links in its other senses too, and the learner reads the underline as
  the term (it made one question read as another). So no alias that begins with an article
  (`term add` refuses "the chain"), and `post` lists the short forms it linked inside a question
  when the message never gives the term's full name: reword those when another sense is meant.
  `post` also names a short form linked from a chapter its term isn't in ("type 2", short for a
  term of another chapter, where this chapter has its own "type 2" thing): the first time from
  that chapter, and every time when the short form is short for a term of the message's chapter
  as well; `bin/learn check` warns about an alias that is short for two terms' names (#278).
- `aliases-in: <chapter or skill …>: <form>, <form>`: forms that name the term only in messages
  of those chapters (`aliases-in: 5: type 2` on "type 2 diabetes"). One short form can mean one
  term in one chapter and another in the next ("type 2" for a kind of diabetes in a chapter on
  blood sugar, an immune programme in the immune chapter), and a single owner opened the wrong
  card in half the lessons, old ones included (#278, #283). A scope is a chapter (`5`, which holds
  5.2 and 5.2.1) or a skill (`5.5`); several are separated by spaces; one line per scope, as many
  lines as needed. In a message tagged with a skill in scope the scoped form wins over the same
  form as a plain alias of another term; elsewhere (other chapters, text with no skills) the
  plain alias holds, or nothing is linked if there is none. The UI reads the skills of the
  message (or the skill summary, recap, term page) it renders; `post` and `check` read them too,
  so `check` stops warning about the alias once the other term scopes that form.
- `refs`: message ids where it was explained best (comma separated). The UI also finds
  occurrences automatically, so refs are only for the canonical explanation.
- `skill` may be a comma list (`4.4, 6.1`). The first one is the primary skill.
- `full`: the expansion of an acronym or abbreviated name, as inline markdown (bold the
  initials). Shown after the term in the tooltip header, on the term page and in glossary
  lists ("PPO — Proximal Policy Optimization"). Use it instead of opening the short
  definition with the expansion; older entries that do that still render fine.
- `parts`: the sub-terms the expansion or definition is built from (comma list of glossary
  terms or aliases). Listed with their own short definitions on the term page ("Built
  from"), and as links in the tooltip. Unlike `see` (merely related), these are what the
  term is made of. Add the missing ones to the glossary; `bin/learn check` warns otherwise.
- `native`: the term's name in the learner's own language, where it has an everyday one
  (`native: Herzkammer (Ventrikel)` for a German speaker; `term add … --native "…"`). A learner
  who knows the word in their language and not in English asked for the translation on hover,
  kept out of the definition and visibly apart from it (2026-11-30). So it is a field: the UI
  shows it as a small italic tag in the hover card, at the head of the term page and in the
  glossary lists, and finds the term by it in the filter, the suggestions and the learner's own
  messages (several names: commas or brackets). It is not linked in your text: a word of another
  language can spell an everyday English one. The language's name, for labels, is
  `"nativeLanguage"` in config.json (or in a topic's topic.json); `resume` reminds you while it
  is set, and `check` warns about a definition that still ends with "<Language>: name.".
- `roots`, `hook`, `local`: one line each about the name, all optional (#291: a learner who loses
  names was delighted that they can be decoded, and wanted that kept with some structure):
  - `roots: angio = vessel (Greek angeion); tensin = tension`: the parts of the name and what they
    mean, `part = meaning`, parted by `;`, the origin in brackets if it helps. Write a recurring
    part the same way each time (`-itis`, `-emia`): the UI groups by it. Hyphens, `ae`/`e` and a
    final `o` don't matter (`-aemia` is `-emia`), other spellings do. Only true etymology.
  - `hook: …`: a memory hook for a meaning, a direction, a normal range. A made-up mnemonic goes
    here, so it never passes for etymology.
  - `local: …`: naming or use where the learner lives (the name on a lab sheet, a brand, a custom).
  Set with `term add … --roots "…" --hook "…" --local "…"`; on a term that exists, `term set "name"
  --hook "…"` writes that line alone (`--native` too; `""` takes it out). Shown under the
  definition on the hover card, the term page and the wiki's glossary rows, and found by search.
  The term page links the other terms with the same root, and the wiki glossary's "Names" filter
  lists them all grouped by shared root. They are on the card, so they can answer an open box:
  `post`, `term add` and `term set` warn about it as they do for the definition.
- `role: context`: a word named so the learner can follow, not one they are expected to learn
  (`term add … --context`, `term set "name" --context|--core`); no line means core, to learn.
  The learner asked for the two kept apart (#245): the UI tags a context term "context" on its
  glossary row, card and hover card, shows a dash where its skill's level would be, makes it
  quieter on the wiki's main page, and the Glossary filters All / To learn / For context. It is
  another axis than explained / only mentioned, which is derived from the lessons.
- An unknown key (a typo like `ful:`) ends the metadata block and becomes the definition;
  `bin/learn check` warns about it.
- The glossary can be sorted A–Z or newest first. "Newest" is derived from the first message
  that mentions the term (or its earliest `refs` id), so there is no date field to keep.
- Blank lines between the heading and the metadata are tolerated. The metadata block
  ends at the first line that isn't `key: value`.
- Auto-linking (`web/js/terms.js`) matches the term and each alias separately, everywhere in
  the text: bold, lists, tables, callouts and headings too, but not in code, formulas, existing
  links, `{{…}}` highlights, page titles or callout labels. Every occurrence gets the hover card;
  the first one in a message is underlined clearly, repeats faintly. In viz drawings the labels
  get the card too (bars, flow nodes, matrix headers, a figure's list and arrows, legend entries,
  SVG labels; `web/viz/README.md`), without the underline until the pointer is on the drawing;
  captions and step text are prose and look like it.
- A form in lower case matches any case. A form with capitals keeps them ("KV cache" matches
  "KV Cache" but not "kv cache"; add an alias "kv cache" for that). Words may be separated by
  spaces or a hyphen ("non-polar" = "non polar"). Plurals are allowed: -s/-es, y→ies, us→i,
  um→a, -rion→-ria, and a plural form also matches its singular. The longest form wins where
  names overlap ("residual connection" beats "residual").
- Bold a new term where you define it: `bin/learn post` and `bin/learn terms-missing [t]` list
  bold phrases that match no term or alias, so you can add the ones that are terms.

### map.json

The concept map: how the whole thing works, drawn as boxes on a grid. Nodes are coloured
by the learner's level on the linked skill. Level 0 is drawn as "fog" (unknown territory,
dashed). Clicking a node shows its description, terms, and every message that discussed
those terms.

```json
{
  "title": "How an LLM works",
  "cols": 6,
  "groups": [ { "id": "fwd", "label": "Forward pass (inference)", "col": 0, "row": 0, "w": 6, "h": 3 } ],
  "nodes": [
    { "id": "embed", "label": "Embedding lookup", "col": 1, "row": 1, "skill": "2",
      "terms": ["embedding table", "hidden state"], "desc": "markdown: what happens here",
      "sub": "token id → 4096 floats" }
  ],
  "edges": [ { "from": "tok", "to": "embed", "label": "IDs" } ]
}
```
`col`/`row` are grid cells. Nodes and groups take an optional `w`/`h` span. Groups may
nest (the inner one is drawn on top, so list it after the outer one). Edges between
different top-level groups are drawn faint until a connected node is hovered or selected,
so draw cross-region edges freely. `rowHeight` (default 100) sets the row height. A node may set `"status": "unknown"`
to force fog regardless of level, e.g. for a region the learner hasn't heard of yet.
