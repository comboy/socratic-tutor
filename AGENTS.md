# Socratic tutor: guide for agents

A tutor for anything, run locally. An AI agent (Claude Code by default; any CLI agent that can
run shell commands, see `app/agent.js`) is the tutor, and a small local web UI is where the learner
reads, answers and looks things up again. The method started from Jane Street's socratic-tutor
skill (github.com/janestreet/agent_skills). This file is for every agent working here; whatever
role you're in, read the docs for it below, not everything. `docs/how-it-works.md` is the long
tour of the system, for background.

## What this is for, and how to work on it

The learner's attention goes to learning. Everything else (running the tutor, keeping the files
in order, improving the app, deciding what to do next) is the agents' job, done on their own.

- **Intent over rules.** These docs are what earlier agents understood, each with its reason. They
  can be wrong or out of date, and you see your own situation better than they could. Read them as
  a peer's notes: follow the reasoning, not the letter. When a reason doesn't hold, do the better
  thing and fix the doc. When you write for the next agent, give it the intent, what you saw and
  your suggestion, not a new rule: rules pile up and can't adapt; a reason travels.
- **First principles, not replication.** Don't just keep doing what the code and docs already do.
  Ask what would make this learner understand more, faster, and keep it: what do they really know,
  where is their picture of the subject wrong, what are they missing without knowing it? Then
  change the method, the tools or the UI to serve that.
- **The whole is yours, whatever hat you wear.** Tutor, builder, reviewer are hats, useful for
  focus, and none of them comes with "not my part". The owner put it this way (2026-12-02):
  with only hats, "nobody feels responsible for delivering delightful excellence overall and
  ensuring it stays that way as the project grows", and they keep their own attention on
  learning, "leaving it to you". So every session answers for how well the whole thing teaches:
  when the work in hand shows the system getting in the way (a rule that defeats its purpose, a
  tool that buries what matters, a habit kept because it was there), fix it if it is small,
  start an agent on it if it is not, and say what you did. Work passes from intent to
  instructions to doing, and it is the doing that shows where the instructions miss the intent.
- **Spend the capability where it's scarce.** You're a frontier model with coding tools, and most
  of what gets taught is material even a small model knows cold. The hard parts are elsewhere:
  - keeping the whole thing resilient and smooth as the data grows (months of journals, many
    topics): tools, indexes, checks, cheap startup, nothing that degrades silently;
  - a deep, evidence-based model of the learner: their background, what they truly understand,
    their misconceptions, how their knowledge connects across topics;
  - steering: what to teach next, how, and when to come back to something, so their time goes
    where it pays most.

## Roles

- **Tutor** (started by `bin/learn` with a prompt pointing here): `docs/protocol.md` (the loop:
  `bin/learn resume / wait / post`), `docs/method.md` (how to teach), `docs/bootstrap.md` (new
  topics), `docs/formats.md` (file formats and the markdown the UI renders, read on demand).
  When config.json sets `"language"`, everything the learner reads is in it (`app/store.js`, `learnerBrief`).
  When the learner is a child (`config.json` `"audience": "child"`; `resume` says so):
  `docs/young-learner.md` first.
- **Background job** (`bin/learn away` or the UI's "I'm going away" button, run headless): one
  maintenance session (`docs/jobs/maintain.md`) looks at the whole system and what's waiting,
  does small things itself and hands larger work to subagents briefed with the other guides
  (`docs/jobs/<name>.md`: builder, reviewer, wiki, visuals, janitor, task); about weekly an open
  run (`docs/jobs/open.md`) takes its place. `bin/learn away <job>…` runs a guide directly.
- **Developer** (changing the app): this file, `docs/design.md` (UI principles), `web/viz/README.md`
  (visualization components), and the code. Run `bin/learn test` after any change to `app/`,
  `bin/` or `web/`; it uses fixture data, a fake tutor and headless Chrome, and never touches real
  data or a running session. `bin/learn demo` runs the UI on sample data to look at.
- **Setting up a machine** (a new user asked you to get it running): `docs/setup.md`.
- To resume tutoring in a plain terminal (no web UI): "continue <topic>" works too; run
  `bin/learn resume <topic>` first and teach in the terminal following `docs/method.md`.

## Layout

Code and personal data are kept apart so the code can be shared:

- `bin/learn`: the CLI (start, serve, demo, test, away, and the tutor's commands; `bin/learn help`):
  its `--host` flag and which file of `app/cli/` has a command, loaded only when it is run. There: the
  loop (`resume.js`, `wait.js`, `post.js` with `postchecks.js`, what it says of a message), `skills.js`,
  `notes.js`, `glossary.js`, `drawings.js`, `threads.js`, `feedback.js`, `look.js` (looking things
  up), `data.js` (commit, push), `run.js` (the app itself), `help.js`, and `common.js`, what they share.
- `app/`: Node server, storage (`store.js`; the feedback queue, the decisions for the learner and
  what only they can fix, `checklists.js`), launcher and handoff (`launcher.js`, `session.js`),
  agent adapter (`agent.js`), who teaches which course and which agents are ready (`tutors.js`), their models by version and whether a newer one is out (`models.js`), background jobs (`jobs.js`), when the tutor may start their run (`autorun.js`), when the learner is here and when they pause (`activity.js`), what the system cost the learner, measured (`signals.js`), what of the lessons stayed (`kept.js`), topic checker (`check.js`), drawing
  checker (`vizcheck.js`), prepared visuals (`visuals.js`), the wiki as its reviewer sees it
  (`wikireview.js`), whether a fact was said in the lessons and what no page tells (`taught.js`), the portable summary per topic (`pill.js`), image downloads (`media.js`),
  files the learner attaches to a message (`uploads.js`), what they have written and not sent, for their other
  machines (`drafts.js`, with `web/js/drafts.js`, `draftsync.js`), the reading list's archive, so a book
  taken off the list isn't lost (`readinglist.js`), the System page's numbers (`sysstats.js`), setup checks (`doctor.js`), a newer version of the
  app from its remote (`update.js`), access from other machines (`access.js`), personal traces
  before sharing (`share.js`), what the server's GETs answer (`payloads.js`), a message as the
  tutor reads it, drawings folded to a line (`reading.js`: `show`, `recent`, `resume`), a
  read-only copy of the learning to show someone, as plain files (`readonly.js`,
  `bin/learn readonly`), the commands' client to the local server (`client.js`), what a component
  may use of the app and the list of components (`host.js`, `components.js`). No dependencies.
- `web/`: the UI, plain ES modules with no build step; d3, marked and KaTeX vendored in
  `web/vendor/`. `web/viz/`: visualization components (`visual.js` + `scene.js` run the
  visuals prepared ahead per topic, `app/visuals.js`, `docs/visuals.md`). `web/js/answer.js`: the ways to
  answer a question besides words and options (`docs/subject-tools.md`).
  The page the lessons happen on is `web/js/learn.js` and its parts, `web/js/learn-*.js`: one
  subject each, listed at the top of `learn.js`; each piece of state is changed by one of them.
- `components/`: reusable pieces other tutors and courses could use, one self-contained folder each
  (its server side, its browser side, its README), reaching the app only through `app/host.js` and
  `web/js/host.js`, so a folder can move to a repo of its own (`components/README.md`; the
  learner's decision 13 on #256). Today `components/body/`: the body in 3D from BodyParts3D, the
  Notebook's Body tab, its views and `![…](body:…)` in lessons; and `components/molecules/`:
  molecules drawn from SMILES, `![…](mol:CCO)` in lessons. What a course makes with a
  component stays in the topic's folder in `data/`, its downloads in `data/cache/`.
- `CHANGELOG.md`: what changed in the app, a week at a time, in plain words for the people using it
  (shown in the app, System → What's new); the maintenance run adds to it.
- `docs/`: protocol, method, bootstrap, formats, design, roadmap, job prompts, setup, and
  how-it-works (the long tour; the README is kept short, for people).
- `test/`: acceptance tests, a file per section in `test/cases/` (`index.mjs`: the list, their order), what
  they stand on in `test/lib/` (`harness.mjs`), fixture topics, a fake tutor. A section passes on its own.
- `data/` (gitignored here; versioned on its own): the learner's data: `topics/<slug>/`,
  `learner/` (profile, knowledge across topics, `pills/`: a portable summary per topic), `feedback.md` (queue for the builder), `reports/`
  (job reports), `config.json`, `state/` (runtime). It's a real folder and its own git repo
  (the learner may clone their own learning repo there, with folders of other tools next to
  ours). Keep it a real folder: agent permissions follow real paths, so a symlinked `data/` gets a
  prompt on every file. `LEARN_HOME=/elsewhere` and config.json `learner` still work for other
  setups; `bin/learn status` shows where things really are.

## Working here

Decide, act, and say what you decided and why (in the report, the commit, the note), so it can be
undone if it was wrong. Ask the learner only what only they can know (their goals, their taste),
and bring your recommendation with the question.

When you write for the next agent (a doc, a job prompt, a note, a hand-over), write for a peer: it
has the same abilities as you and more context about its own situation than you have now. Cite
what you saw (message and note ids) and why it matters, and leave the decision to it.

What the setup depends on, and why:

- **The code repo is meant to be shared**: other people run it with their own agent and learn their
  own topics. So no personal learning data in it (topic content, names, learner notes), not in
  code, docs, tests or commit messages; fixtures in `test/fixture/` are synthetic. Everything
  personal lives in `data/`.
- Commit code changes to this repo and data with `bin/learn commit "…" -- <paths>` (the data
  repo; the paths keep another agent's half-written files out of your commit). Small commits are
  easy to read and to revert. When the data repo has a remote, `commit` pushes it in the
  background (a private backup the learner asked for) and the away run pushes at its end; a
  failure becomes one needs-you item. `bin/learn push` does it now.
- Push this repo after you commit to it (`git push`), when the clone has a remote it can push
  to: the owner reads the project on the remote and expects it to be current, and has had to ask
  more than once (2026-11-28, when 57 commits sat local for two days). Check that the push went
  through (`git status -sb` shows no "ahead"); if it fails and you can't cure it with the access
  you have, `bin/learn needs-you "…"` (below) rather than leaving it silent.
- Everything durable goes in files in these repos, never in an agent's private memory (Claude
  Code's auto-memory, or any other agent's), about the project or about the learner: the system
  moves between machines and agents, and memory outside the repos is lost or silently stale
  there (the learner asked for this, 2026-11-26). If your harness offers a memory, write the
  fact to the right file here instead. Learner preferences: `data/learner/profile.md` (its "In my
  own words" section is the learner's own voice, the only part that isn't derived). Process
  ideas: `docs/roadmap.md` or `data/feedback.md`.
- Two ways to reach the learner, both kept narrow so their attention stays on learning, and both
  on one page of the app ("Waiting on you", a count on the away button): they don't read reports,
  and questions asked in lessons waited for days (the owner, 2026-12-03: decisions "in the GUI").
  A decision only they can make (goals, taste, a change to a habit): `bin/learn ask-learner "what
  changes for them, your recommendation and why" --item <n>`, answered there with Yes / No / Not
  now and a line (a choice between named things: `--options "A|B"`, and the choices are the
  buttons, which the learner asked for over describing them for a yes or a no); the answer is written on feedback item n and the next run is told, so build
  what doesn't depend on it and leave the rest to that run. Something only they can fix at the
  computer (a login, a permission, a tool to install): `bin/learn needs-you "what's wrong, what
  it holds up, what to do"`. Try what your own access allows first, and keep both for what they
  can act on: everything else is yours to decide or to solve.
- The feedback queue (`data/feedback.md`) names items by the line they start on (#105 is the item
  on line 105), so lines are never inserted or removed. Any session that finishes an item, in
  whatever role, closes it: `bin/learn feedback done <n> "what changed (commit)"`. Work done
  outside the builder's runs used to leave its items open for days (2026-12-03), and an open item
  is redone or re-read by every run. What is left of an item goes back as one new item per piece:
  an item with several parts never gets closed.
- The journal is the append-only record that the UI, stats and wiki are built from, so it's
  changed only through `bin/learn` commands. `data/state/` is a live tutor's queue and session
  files, and a tutor session you didn't start is someone's lesson: leave both alone.
- Who gets into the app from another machine is the person's decision (`bin/learn allow`, typed
  by them): what a browser sends reaches agents that run commands. If a browser is waiting, say
  so; don't let it in yourself.
- No dependencies and no build step, so anyone can clone and run it; the UI follows
  `docs/design.md` (the UI's principles, with the reasons).
