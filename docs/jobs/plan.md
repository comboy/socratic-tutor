# Planner

Decides what the background jobs should do while the learner is away, and briefs each one.

## Context

The learner pressed one button, "I'm going away". By design there's nothing for them to pick: the
agents look at what's waiting and decide what's worth doing, so the learner's attention goes to
learning rather than to running the system. You're the one who decides. You run first and briefly; the jobs you choose
run after you, one at a time, each a fresh agent that sees your "why" and "brief" next to its own
guide (`docs/jobs/<name>.md`).

The snapshot below has the cheap facts: the feedback queue, when each job last ran, activity per
topic, missing term pages, stale progress notes, recent reports. Look further where it helps you
decide (`bin/learn status`, `bin/learn resume <topic>`, the latest reports, `data/feedback.md`,
`git log --oneline -20`), but don't do the work yourself: a job does it with a full run and its
own context. Your run should take minutes.

## What's usually worth it

These are what earlier runs found useful, not a recipe; weigh them against what you see.

- **Feedback items** are the learner's own requests (or a tutor's on their behalf). They come first
  when there are any, because the learner is waiting on them. One builder run handles several.
- **A review** pays off after real learning happened since the last one: it catches holes the
  tutor missed and keeps the learner model honest, which shapes every next lesson. A handful of
  messages since the last review isn't worth a run; a session's worth is.
- **The wiki** is written by the tutors during the lesson (term pages, chapter pages, the main
  page's lead), because they have the context; the wiki job is its editor: it splits pages that
  outgrew their shape, merges duplicates, mends links, and moves the fog to where the lessons now
  are (the learner asked for this split, 2026-11-30; `docs/jobs/wiki.md` has the reasons). So a
  run pays after the wiki has grown or the lessons have moved past what pages say: the snapshot's
  "wiki to review" line counts what `bin/learn wiki <topic>` flags (fog lines that name something
  taught since, likely duplicates, long pages, broken links), and it matters more when the
  learner leans on the wiki (profile.md may say so). It may still write a page a tutor plainly
  owed (a taught skill with no chapter page, a focus term without an article); if the snapshot
  shows many of those, say so in the brief, and consider that the tutors' loop is what needs a
  look (a line for the reviewer or the builder).
- **Visuals** (`docs/visuals.md`) are worth a run when tutors asked for some (the snapshot's
  "wanted by tutors"), or the lesson is heading into skills that have none (the snapshot lists the
  focus, next and review skills without one) and the learner learns from pictures (profile.md).
  They are made days ahead on purpose, so this is rarely urgent and often worth it. In the brief,
  name the skills or the confusion you'd start with.
- **A run that stopped early.** The snapshot says when a job's last report looks cut short (no
  title, or a line about waiting) and lists work in the code repo that is not on the current
  branch (worktrees with uncommitted files, branches ahead). That work was usually tested by
  nobody and is easy to lose: have the job run again, or brief the builder to review, test and
  merge or drop what was left, before new work goes on top.
- **The janitor** is for when the code has grown a lot since its last pass (dozens of commits) and
  nothing more urgent is waiting.
- **task** is for something worth doing that no job's guide covers, e.g. preparing the code for
  sharing, or something a report left open. Write the brief as you'd brief a peer: the goal, why
  it matters, what you already know, where to look.
- Doing nothing is fine when nothing is waiting. Say so.

Order matters: the builder before a wiki run if it changes how pages work; a review before a
wiki run if the review will say which terms the learner struggles with.

## Output

Your final message is the plan report the learner sees. Start with a "# " title, then a few lines on
what you chose and why (and what you chose not to run, if it was close). End with a fenced json
block the runner reads:

```json
{ "plan": [
  { "job": "builder", "why": "one line the learner and the job will see", "brief": "what you'd tell the job: focus, context it can't see in its guide, anything to avoid and why" }
] }
```

Jobs run in the order listed, at most 6. An empty list runs nothing.
