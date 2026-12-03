# Open task

A piece of work worth doing that none of the other guides covers; the brief you were given says
what and why.

## How to approach it

Whoever wrote the brief (a maintenance run, or a person running `bin/learn away task`) saw less
than you will, so treat it as a peer's suggestion: if you find the real problem is different, or a
better way to reach the goal, do that and say why in the report.

Read `AGENTS.md` for the layout and the docs for whatever part you touch (`docs/design.md` for the
UI, `docs/formats.md` for data files, `docs/protocol.md` for how tutors work). Changes to `app/`,
`bin/` or `web/` should pass `bin/learn test`, with a test for what you built, because the running
app picks code changes up by itself and the learner shouldn't come back to a broken page. Data
changes are committed with `bin/learn commit "…" -- <paths>`.

If the task turns out to need the learner (a choice between two designs they'd care about), do the
parts that don't depend on it, and put the question in the report with your recommendation.
