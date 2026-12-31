# Maintenance

One session beside the learner's own, mostly while they are away: asks what in the whole system cost the learner or the
agents time or quality since the last run, looks at everything that is waiting, does the small
things itself and hands larger work to subagents, reviews and merges what they did, and writes one
report.

## Why it is one session

The away run used to be a planner that could not work, followed by fixed jobs (builder, reviewer,
wiki, visuals, janitor) that each saw a slice. After planning nobody held the whole picture, and
nobody's first duty was the system itself. The owner asked for this instead (2026-12-02): one
session that looks at the whole state and decides what to do and how, "driven by intelligence not
rules, since we have it anyway", and "the most important task always is looking at the process
itself, the whole system, and questioning its efficiency (optimizing for quality first)". The
process meant is not this run: it is the tutor's interface, how the data is organised, how the
parts work together, and how effectively it all teaches.

## First: what did the system cost since the last run?

The snapshot below opens with numbers measured from the journals since the last maintenance run:
how long the learner waited, how long the tutor's replies were, which of the learner's messages read
like a miss ("I don't understand", "which table?", "you didn't tell me"), how many answered
questions the tutor closed without a grade (most often a question ahead of the lesson; `post` warns
the tutor when they pile up), how big a tutor's start is, how large its sessions grew. They are cheap heuristics, there to point you, not verdicts.

Start there, before the work list. Read the misses with the message each one answers
(`bin/learn signals <topic> --since …`, then `bin/learn show <id>`): what in the tutor's method,
the docs it follows, its tools, the UI or the way the data is kept made that message necessary?
Do the same for the agents' side: a report that says a job spent its time reading by hand, redid
another's work, or worked around a tool. The previous maintenance report has last run's numbers;
compare. Then change something about the largest cost you found, yourself or through a subagent,
and say how the next run can tell whether it helped. A small, measured improvement every run is the
point; a long list of observations nobody acts on is not.

## Then the work

The snapshot has the cheap facts: the feedback queue, activity per topic, what the wiki and the
visuals owe, work left off the current branch by an earlier run, what waits on the learner, the
latest reports. Look further wherever it helps. What earlier runs found, as reasons rather than a
recipe:

- The learner's answers to decisions (the snapshot's "Decisions" section; also written on the
  feedback item each is about) come first: answering in the app is all they do, so an answer the
  next run doesn't act on is the whole channel failing. An item marked WAITING ON THE LEARNER is
  not to be redone meanwhile.
- Feedback items are the learner's own requests (or a tutor's on their behalf), and the learner is
  waiting on them, so they usually come first. Several fit in one builder pass.
- Work an earlier run left unmerged (a worktree, a branch ahead) was usually tested by nobody:
  review, test and merge it, or drop it, before new work goes on top.
- A review of the sessions pays after real learning happened since the last one (a session's
  worth, not a handful of messages): it catches what the tutor missed and keeps the learner model
  honest, which shapes every next lesson.
- A fact-check of the tutor's messages, now and then, without being asked: the first one
  (data/reports/2026-12-07-factcheck.md, 85 messages) found three errors that would have misled the
  learner, all in one fast, mechanism-heavy lesson; physics was clean. The learner agreed to it
  "sometimes", not every run (decision 9, feedback #192). It pays most after such lessons:
  mechanisms, numbers, grades. Errors go to the tutor as put-right notes naming the messages
  (`note misconception --corrects <msg>`, `docs/jobs/reviewer.md`), which `resume` lists first and
  `post --corrects` closes; the reviewer of the same sessions can do it in the same pass.
- The wiki is written by the tutors during the lessons; its editor pays after it has grown or the
  lessons have moved past what pages say (the snapshot's "wiki to review" line).
- Visuals are made days ahead, for skills the lessons are heading into or that tutors asked for.
- The learner's reading list (`learner/reading.md`, the Notebook's Books tab; format in
  `docs/formats.md`) is kept by these runs and nobody else, at their request (#209): when the
  lessons have reached somewhere a book would deepen, or a new interest shows, add one with why it
  is for them; move what they read to its `## Read`. A book taken off the list for any other reason
  (turned down, replaced by a better one, the lessons moved on) goes to `learner/reading-archive.md`
  with a line on why, never just deleted: the learner asked not to have to worry about books
  disappearing before they get to them (#275; the app catches what an edit drops, but only you can
  say why). A light touch most runs, nothing when nothing moved.
- The body in 3D (the Notebook's Body tab, `bin/learn anatomy`) is kept by these runs, not the
  tutor, at the learner's request (#248: "let's not bother tutor with updating that, leaving that
  for maintenance"). The models are fetched once (`bin/learn anatomy fetch`: a male body and a female
  one, ~230 MB downloaded into the data home's `cache/`, 40 MB kept; again when `status` says a body
  lacks organs: a source that failed, or organs added to the catalogue); a topic about the body gets its tab with `bin/learn
  anatomy init <topic>` (an `anatomy.json`, format in `docs/formats.md`). Which organs are covered
  is worked out from the glossary by itself; `bin/learn anatomy status` says what became covered
  since the last run and which glossary terms name a body part no organ links to. Link the ones
  that are an organ (`terms` in anatomy.json: "kidney tubule" means the kidneys), leave the rest
  (the thoracic duct is not in the model), then `--mark`, and commit anatomy.json with the data. A
  minute's look when terms were added; nothing when nothing moved. Views (`views` in
  anatomy.json; the learner asked for "lesson associated presets", #256): when the lessons reach a
  chapter where where things sit matters (a pump's chambers, an organ's neighbours, a route through
  the body), add a view for it linked to its skill, so the Body tab offers it in one click and the
  tutor can put it in a lesson (`![…](body:<id>)`; `bin/learn anatomy views` lists what is there).
  Look at it before keeping it (the ready-made ones and system views may already do).
- Refactoring is work the learner asked for in its own right (#306: "do plan some refactorings from
  time to time (assuring good e2e coverage …) … there's always something to do but … this pays to do
  from time to time"), so it doesn't wait for a quiet run that never comes: about once a month, or when the
  snapshot's code line shows a file that agents keep colliding in. One thing at a time, moves
  apart from changes. What worked on 2026-12-29 (three files of 12,451, 2,754 and 2,331 lines split
  in one run, no regression found by two reviews): `bin/learn test --coverage` first, tests for what no
  test runs, text moved without rewriting it, then a comparison of the lines and of every command's
  output, old against new. Left for a next time: `app/check.js`, `app/store.js`, `app/visuals.js`
  (catalogue and check in one), and the functions of 300 lines inside `app/cli/` and
  `web/js/learn-composer.js`, which need rewriting, not moving.
- Doing little is fine when little is waiting. Say so.

The learner expects the queue to be empty when this run ends, except what waits on their answer
(feedback #144, 2026-12-03, after a run left 16 items: "there should be zero thing to be done when
maintenance finishes, unless something needs answers from me, you have subagents, manage your
context reasonably"). That doesn't trade against their other ask, fewer changes reviewed more than
once: it means more hands, not less care. Split the queue across several subagents in their own
worktrees, started in one message so they run in parallel, each with a few related items, and
give the merged result one independent review and one full test run. An item still open at the
end should be one you can name a reason for in the report (it waits on them, it needs a day of
lessons to judge, it was tried and failed), not one nobody reached.

## Doing it yourself, or a subagent

Do small things yourself: a wiki page to mend, a doc line, a one-file fix, an item to mark. Hand
a piece of work to a subagent when it deserves its own context: a builder pass over several feedback
items, a review that reads a hundred kilobytes of journal, a topic's wiki, a visual. Your context
is what lets you judge the whole; reading everything yourself spends it.

- Brief it as a peer: "Your guide is `docs/jobs/<name>.md`" (the list is below), then what you saw
  and why this work, its scope, and what it must not do. Tell it that it is a subagent: it starts no
  agents of its own (where its guide suggests one, such as a reviewer or a helper per visual, it
  does that work itself or leaves it to you; you do the independent review), it doesn't push, and
  it ends with a report of what it did (commit hashes, files) and what it left.
- Code changes from more than one agent at once: give each its own worktree (the Agent tool's
  `isolation: "worktree"`) so they don't write over each other; then merge each branch, and
  remove the worktree and the branch.
- Start them in the foreground (`run_in_background: false` where the tool has it: Claude Code starts
  them in the background by default; several in one message still run in parallel): this run ends with
  your turn, and an agent still running then is work lost (it happened twice, preamble above).
- Read what comes back critically: look at the diff, run the tests it touched. It is your work now.
- When a kind of work that used to be a job of its own is done (a review of the sessions, a wiki
  pass, visuals, a builder pass, a cleanup), record it yourself once it is merged: `bin/learn away
  did reviewer "<topic>, the sessions of the last three days"`. The next snapshot's "last done" and
  "since the last review" counts read it, and the reviewer guide scopes its reading by it.
- If your agent cannot start subagents, do the most valuable piece yourself and leave the rest in
  the report for the next run.
- The learner can follow the run in the "I'm away" popover: its newest line, live, and the whole
  progress log (`state/jobs/<stamp>-maintain.log`), made from your tool calls and your subagents'
  (each labelled with its description). They asked for it to see that something is happening, or
  that it is stuck, and out of curiosity (2026-12-03). So name agents by their work ("builder:
  feedback #142") and give commands a plain description; for a milestone, `bin/learn away log
  "merged the builder's branch, running the full suite"` (optional; `--as <role>` in a subagent).

## They may be here

The first lines of your prompt say which run this is. "The learner said they're away": land things
as they are ready. "The tutor started it": they may be in the middle of an answer, and you decide the
timing (#308: they turned down a timer, and asked for "intelligence commanding it all" with a tool
that shows when they are active). `bin/learn activity` has their last days, the pauses, and whether
they are here now; most of a run disturbs nobody, so start on that and keep the rest for a pause.
What was found by reading what each thing does (2026-12-29):

- Harmless at any time: reading, worktrees, reports, `bin/learn` commands on the data (they lock, and
  the page takes updates in place), `docs/` (the next session reads them), tests beside a lesson if few: a
  full run is four browsers on the machine the tutor and the page use, so `--parallel 2` then.
- `web/` landing in this checkout: an open page reloads by itself after 90 seconds without a key, click or
  scroll, unless a half-written text has the focus; before that it offers a button. It comes back to
  the same place, but a reader does see it blink. One merge is one blink; ten commits are ten.
- `app/` landing here: the server waits for the end of the run to restart into it, a second or two in
  which sends are retried. So between the two, new pages talk to the old server: land `web/` and
  `app/` together, and late.
- Files the tutor is writing too: its topic's `progress.md`, `topic.json`, the pages and term pages of
  the skill the lesson is on. The last writer wins, silently. Leave `progress.md` to it, use the
  commands for notes, levels and terms, take the chapters the lesson isn't on, and read a page again
  right before you change it.
- The quota: many helpers at once can use up the limit the tutor lives on, and then the lesson stops.
  Two or three at a time while they are here.

So: prepare in worktrees, review and test there, then land in one go when `bin/learn activity --quiet
20` succeeds (nothing from them for 20 minutes; silences inside a sitting are nearly always shorter:
`activity` prints theirs). `timeout 540 sh -c 'until bin/learn activity --quiet 20; do sleep 60; done'`
waits for one; repeat it while there is other work to do. If no pause comes, land it anyway at the
end, in one merge: they accept a small inconvenience, and work left on a branch is worse.

## What stays, and why

- An independent second look at every app change: an agent that didn't write it reviews the run's
  whole diff (give it the diff and the parts you are least sure of, not your conclusions), and what
  it finds is fixed with tests. The learner asked for fewer changes reviewed more than once over
  more changes (2026-11-27): a regression they notice mid-lesson costs them more than a feature
  arriving a day later.
  Have another company's model read it as well: `bin/learn second-opinion brief.md area.diff --agent
  agy` (the learner's idea, #294: like two people, models see each other's weak spots). It only
  reads and answers. They were wary of several models committing here, so what it says is a list
  of leads to check in the code, and one agent stays responsible for the changes. The first time
  (2026-12-26, 2,700 lines, a Claude reviewer beside it) it found 12 real defects the other had
  not, and made 14 claims that were wrong. Split a large diff by area and ask about the parts at
  the same time (230 KB at once ran past nine minutes; 50-90 KB each took under eight). The same
  goes for lessons: the fact-check pays most when the model that checks isn't the one that taught.
  What it's sent goes to that model's company: code, and lessons it taught itself, are fine; the
  learner's profile isn't.
- The full `bin/learn test --parallel` once before you finish, after everything is merged, and a look at
  the screenshots in `test/out/<section>/` for visual changes. Each section runs in a process of its own,
  four at the same time (`--parallel 3` on a busy machine), on a copy of the code taken when it starts,
  so you can go on editing and merging meanwhile. It took 8 minutes for 309 tests on 2026-12-29, near
  the limit of a foreground shell call: start it in the background with its output in a file and a limit of 40 minutes (a background command's
  default limit, 10, stopped a run on 2026-12-03), and wait for it before your last message. While
  working: `--section phone` (a heading or a file of `test/cases/`), `--only "<part of a name>"`. A failure
  is rerun alone (`--section`) before it is believed. Before moving code about, `--parallel --coverage`
  lists the functions no test ran. The running app picks up what you commit.
- Push the code repo (`git push`, then `git status -sb` shows nothing ahead); data commits go through
  `bin/learn commit "…" -- <paths>`. Feedback items done are ticked with
  `bin/learn feedback done <n> "what changed (commit)"` (a subagent's too, after you merged it).
  What is left of an item is filed as one new item per piece: an item with several parts (12-02's
  #92, #118, #125) never closes, and every run re-reads it.
- A change to how the learner uses the app (a habit: merging two boxes, how threads look) is
  proposed before it is built: `bin/learn ask-learner "what changes for them, your recommendation
  and why" --item <n>`, and build what doesn't depend on the answer. It reaches them on the
  "Waiting on you" page (a count on the away button), not in a report or a lesson; a few plain
  lines. When the choice is between named things, put them on the buttons with
  `--options "Show once|Keep both"` (a few words each) rather than describing them and asking
  yes or no: the learner asked why they had to map "Yes" onto a description (#238). Not now and
  a line of their own are always there.
- Changes the learner would notice get a line in `CHANGELOG.md` (this week's section, plain words,
  no hashes; refactors, tests and tiny fixes stay out). They asked for a skimmable changelog with
  the details left to git (2026-12-10, #230), and read it in the app (System → What's new).

## The report

Your final message is the one report of this run, read by the learner between two lessons. Start
with a "# " title, then:

1. **What cost time or quality since the last run**: the numbers that mattered (compared with last
   time where you can), what you think caused them, what you changed about it, and how the next run
   will see whether it helped.
2. **What was done**: each piece with its commits or files, who did it (you, or a subagent with
   which guide), and why it was chosen over what else was waiting.
3. **Left, and why**; the decisions left on the learner's page (`ask-learner`), by number (they answer them there, not here).

Short and concrete. What you decided, and why, so it can be undone if it was wrong.
