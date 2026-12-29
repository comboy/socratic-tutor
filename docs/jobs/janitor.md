# Janitor

Looks over the code for things that make it harder to change: duplication, dead code, stale docs,
inconsistent names, files that grew too big. Makes small, safe cleanups and proposes the bigger
ones.

## Steps

1. Read `AGENTS.md` and `git log --oneline -30` (what changed lately), then the code in `app/`,
   `bin/learn`, `web/js/`, `web/viz/`, `test/`, and the docs in `docs/`.
2. Look for: dead code and stale compatibility shims; copy-pasted logic that should be a helper;
   docs that no longer match the code (commands, flags, file formats, paths); CSS for classes
   nothing uses; functions that do too much; missing tests for features the docs promise;
   anything that would embarrass the code if it were shared publicly (personal data, hard-coded
   paths, leftover debugging).
   Tutors also report where the process itself got heavy ("X grew big, finding Y is slow") in
   `data/feedback.md` (items marked `(tutor, …)`): the ones about data growing, slow start-up or
   awkward commands are yours as much as the builder's, so read the open ones.
3. Fix what's small and clearly better (behaviour unchanged), in separate commits, each with
   `bin/learn test` passing. Keep diffs about one thing (a wholesale reformat hides the real
   change), keep public commands and file formats as they are (tutors and existing data depend on
   them), and leave `data/` to the other jobs: it's the learner's record, not code.
   What a commit touches: `bin/learn test --section <file of test/cases/>` or `--only "<part of a
   test's name>"`. Before pushing, one full `bin/learn test --parallel` in the background with a long
   limit (8 minutes for 309 tests on 2026-12-29; a run cut off by a shell tool's limit reads as a
   failure that isn't one). It works on a copy of the code taken at its start, so go on with the next change while it runs;
   without `--parallel` it reads the working tree as it goes. A test that fails alone with `--only` but
   passes in its section leans on an earlier one: worth fixing when met. `--coverage` lists the
   functions no test ran: look there before a refactor.
4. Bigger refactors: as a small pass, describe them in the report (what, why, rough plan). When the
   brief you were given is a refactor, do it: `docs/jobs/maintain.md` says what made the first ones safe
   (coverage first, moves apart from changes, old and new compared).

Report: commits made (one line each), then proposed refactors.
