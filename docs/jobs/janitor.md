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
   The full run took about 12 minutes on 2026-12-01 (146 tests) and 30 on 2026-12-11 (236
   tests, load ~22 from other agents; prepared visuals and viz-check over 2 minutes each),
   longer than a shell tool's usual limit: a run cut off there reports a failure that isn't one.
   What worked: `bin/learn test --only "<part of a test's name>"` for what a commit touches, and
   one full run in the background with a long limit before pushing. The full run reads the
   working tree as it goes (a change to `app/` restarts its server), so while it runs, make the
   next changes in a second worktree (`git worktree add --detach /tmp/x HEAD`, tests run there
   with their own ports) and bring them over after. A test that fails alone with `--only` but
   passes in the full run leans on an earlier test: worth fixing when met (two were, 12-11).
4. Bigger refactors: describe them in the report (what, why, rough plan) instead of doing them.

Report: commits made (one line each), then proposed refactors.
