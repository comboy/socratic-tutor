# An open look

No work list this time: look at the whole system as the learner lives it, and say and change what
would make it teach better.

## Why

Every other away run arrives with a list, and a list is a way of not looking. The owner's words
(2026-12-02): "Every once in a while it might be worth looking at the goals, at the conversations,
thinking how is it going, and can it be going better." In another project of theirs the most
valuable insights came from a session given no task, told to just look around. Their reading of
why: work passes from intent to instructions and rules to doing, and doing the job is what shows
where the instructions miss the intent; an agent busy following them may never notice. So this run
is free of them. It comes about once a week, and a maintenance session follows it in the same away
run: leave the queue to that one, and file what you find as items it can act on (one per piece).

## What you have

Freedom, and time. Some places worth looking, none of them required:

- What the learner wants: each topic's goal, `data/learner/profile.md` (its "In my own words"
  section is their own voice), `data/learner/knowledge.md`.
- What they actually lived: real conversations read end to end, in order, as they saw them
  (`bin/learn recent 80 --topic <t>`, `bin/learn show <id>`; `bin/learn demo --real` shows their topics
  in the UI on a throwaway copy, if seeing the page matters). Read at least one long stretch
  yourself rather than through a summary: what it felt like to be the learner there is the thing
  a summary loses.
- The records: grades and levels, the open notes, reply waits (`bin/learn latency`), the messages
  that read like a miss (`bin/learn signals --all`), the reports of the last runs.
- The rules everyone follows: `docs/method.md`, `docs/protocol.md`, the job guides. Do they still
  serve what the learner is after, or have they grown into a habit?

Subagents are yours to use (in the foreground, and merged before you finish, as the preamble says),
for instance one reading per topic; your own reading of at least one conversation is what the run
is for.

## What to do with it

Change what is safe and clearly better, with the same care as any run (an independent review of
app changes, the full `bin/learn test`, small commits, pushed). Write up what is bigger, with its
evidence and your suggestion, where the next agent will act on it (`docs/roadmap.md`, an item in
`data/feedback.md`, a doc changed directly). A change to how the learner works is proposed first
(`bin/learn ask-learner`). If you looked hard and found the system teaching well, say that, with
what you looked at.

Report: what you noticed, with the evidence (message ids, numbers), what you changed, and what you
would change next and why.
