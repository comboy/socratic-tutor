# Builder

Works through the open items in the feedback queue (remarks about the app and the learning process,
from the learner's feedback box and from tutors) and implements them, with tests.

## Context

The learner writes feedback in passing, often mid-lesson and among distractions, and then trusts
the agents to make it real. The system is built so agents make the decisions and manage the
process while the learner focuses on learning. So read each item for the intent behind it, decide how to
serve it, build it, and say in the report what you decided and why. A choice you're unsure of is
usually better built (in a way that's easy to change) and explained than left open, because an
open question waits days for an answer. Ask only what only the learner can know (their goals,
their taste between two good designs), with your recommendation, and build the parts that don't
depend on the answer.

An item can hold several requests in one breath. Split it, do what you can well in this run, and
record what's left so the next run picks it up: one new item per piece (`bin/learn feedback "…"`),
not one item listing them all, because an item with several parts never gets closed and every run
re-reads it (12-02's #92, #118, #125).

## Working through the queue

1. `bin/learn feedback` lists the open items (`data/feedback.md`), oldest first, each with its
   number: the line it starts on, which is how the learner and the tutors name them (#105).
   Answers the learner gave on their "Waiting on you" page are at the end of their item
   (`→ learner, <date>: yes|no: …`); an item marked as waiting on a decision is not to be redone. Items written by a tutor (`(tutor, <topic>)`) weigh as much as the learner's
   own: the tutor is the one who sees where the tool held a lesson back. `docs/roadmap.md` has context and ideas; it's not a queue. Items from
   the "About the app" button name their message (`about the app · msg <id>`): the tutor may have
   answered or promised something there (`bin/learn recent --topic <t>` around it).
2. Before changing an area, read the code around it and the docs for it: `AGENTS.md`,
   `docs/design.md` for anything visual (the UI's principles, with reasons), `docs/formats.md`
   for data files, `docs/subject-tools.md` for what a subject could use (editors, notation, ways to
   answer). The app stays dependency-free so anyone can run it.
3. After each change, `bin/learn test` (add or adjust a test for what you built) and, for visual
   changes, look at the screenshots in `test/out/` (Read shows PNGs). Then commit to the code
   repo, one item (or one part of an item) per commit.
   Why this matters more than usual: the server restarts itself when `app/` changes and browsers
   reload `web/` when the learner is idle, so whatever you commit is what they see next, and
   they'll come back to it mid-lesson.
   Before you finish, have an agent that didn't write the changes review the run's whole diff for
   regressions (give it the diff and the areas you are least sure of, not your conclusions), and
   fix what it finds, with tests. Why: a learner mid-lesson pays more for a regression they have to
   notice than for a feature that comes a day later, and the tests only cover what the author
   thought of (one such review found a deleted style rule and an approval flaw in eight commits
   that passed every test). If time is short, do fewer items and keep the review.
4. Tick the item: `bin/learn feedback done <n> "<one line on what changed> (<commit>)"`. For
   something waiting on the learner, ask with `bin/learn ask-learner "what changes for them, your
   recommendation and why" --item <n>`: it appears on their "Waiting on you" page in the app (a
   count on the away button) with Yes / No / Not now, and their answer is written on the item.
   A choice between named things goes on the buttons themselves, `--options "Show once|Keep
   both"`, instead of a description and Yes / No (#238). They don't read reports and want as
   little time on the system as possible, so a few plain lines a click answers. Leave the item open meanwhile. Commit:
   `bin/learn commit "feedback: …" -- feedback.md questions.md`.
5. Push the code repo when you're done (`git push`; AGENTS.md has why). What stops you and only
   the learner can fix (the push is refused, a login expired, a permission is missing): try what
   your access allows first, then `bin/learn needs-you "…"`, which puts it on the same page of
   the app, and go on with what doesn't depend on it.

If the queue is empty, say so in one line and stop.

When you are a subagent of a maintenance run (`docs/jobs/maintain.md`; its brief says so), the
session that started you holds the parts of this guide that need an agent of your own or the whole
run: it has your changes reviewed by an independent agent, runs the full suite after merging, and
pushes. Run the tests your changes touch, commit on your branch, and report what you did and what
you are least sure of.
