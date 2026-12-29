# Roadmap and ideas

Not a work queue (that's `feedback.md` in the data home, worked through by the builder job). Ideas
worth keeping, roughly in order of how soon they'd pay off.

## Across topics

- **Reports for a parent** (the owner, 2026-12-09, for another session). With `"audience":
  "child"`, an adult who set it up would like to see now and then what the child learned, what
  caught their interest, where they struggled and how the sessions went: a short page or note
  written for the parent (in their language), drawn from the journal, levels, notes and the
  profile, apart from what the child reads.
- **Knowledge probes.** Now and then (the reviewer job, or a "surprise me" button), ask a
  general question that pokes at knowledge from several topics at once, to build a model of the
  patterns available to the learner's brain, not just per-topic levels. Store the results in
  `learner/knowledge.md`.
- **Insight offers.** With that model, the tutor can offer things the learner didn't know they
  wanted to learn: "you know X from biology and Y from LLMs; here's the idea that connects them".
  A small "connections" panel on the home screen.
- **Cross-topic links.** `skill:llms/6.4` and `msg:llms/2026-11-21.5` style links that open
  another topic (the store already resolves `topic/id` message ids), so a biology lesson can link
  the exact LLM explanation it builds on.
- **Foundation topics on demand.** The Tree view shows `foundations` (e.g. calculus) with the
  tutor's estimate; one click starts a short side topic aimed only at what the main topic needs,
  and its levels flow back into the foundation node.

## Tutor's toolbox

- **Papers / sources library** per topic (`library.md`: title, authors, year, link, which skills,
  one-line takeaway), with `[text](ref:key)` citations and a wiki tab. Useful from research-level
  topics on.
- **More answer forms** (`web/js/answer.js`; `docs/subject-tools.md` has the tools per subject). An
  equation and a place on a picture are there (#292). What fits the same hook, when a course asks
  for it: drawing a molecule (OpenChemLib's own editor is in the file `components/molecules`
  carries, untried), putting steps in order, labelling a drawing, code checked by running it.
  Also open: a picture can't be enlarged while it waits for a mark, which histology would need.
- **Viz library growth:** components built for one topic (e.g. a pathway stepper for biology)
  promoted to `web/viz/` with a README entry, so later topics reuse them.
- **A scene in a narrow column.** A prepared visual's SVG scales with the column (viewBox, width
  100%): with the topic tree and the dock both open on a small laptop the column is about 640 px,
  a 760-wide scene is drawn at two thirds and its 12 px labels at 8 (measured with `visuals check
  --width 640`: every label of every visual is "tiny" there). The check's second look at 640
  (`app/vizcheck.js`, NARROW) leaves tiny text out for that reason: no single visual can cure it.
  Open, and the app's to solve: a least scale below which the stage scrolls sideways instead of
  shrinking, or a button that gives the drawing the full window. Worth knowing the learner's
  real column width first (nothing records it). On a phone (#194, 2026-12-07) the button is
  there: "Full screen" under a prepared visual draws it at its own size over the screen; the
  laptop's narrow column has nothing yet. A `viz js` drawing the column shrinks has it too
  (#197; web/viz/big.js); the other viz types (plot, figure with its own lightbox) don't.
- **A magnifier inset in a scene** (`web/viz/scene.js`): a zoomed panel of one region, drawn by
  the same draw function. Asked for by the visuals agent on 2026-12-07: in the human-body synapse
  four of the five steps happen in a 30 px gap. Worth building when a second visual has the same
  small-region problem; until then a close-up drawn as its own panel does the job.
- **`sc.phrase` is one line in one weight** (`web/viz/scene.js`): a visual that wants a wrapped
  paragraph with coloured names stacks phrases by hand, and none can have a bold word. Left as
  it is: a paragraph inside a picture is usually the busy picture the check now warns about, and
  the caption (markdown) is the place for sentences.

## Process

- The reviewer job makes method changes in `docs/method.md` itself, with the evidence and the
  reason, and lists them in its report so the learner can object.
- Measure what helps: time to level-up per skill, review failure rate, which message styles
  (viz vs prose, length) precede correct answers.
- **The method grows by a paragraph per finding** (open run, 2026-12-03). A tutor's start reads
  `docs/method.md` (39 KB), `docs/protocol.md` (34 KB) and the profile (33 KB) before the topic's
  own 80–135 KB. Each finding is well argued, but a rule already written down keeps being missed:
  replies of 400–600 words after "dense, not long" and the profile's line 1 (reviewer 12-03), and
  questions that ask for what wasn't taught yet (12-01 and again 12-03). One reading: at writing
  time a tutor recalls the few points that stand out, and a hundred equal paragraphs make none
  stand out. What the profile did ("If you read only ten lines", ranked by what changes a reply
  today) may be what method.md needs too: a short ranked head, the evidence kept below or in git
  history, and an observation retired once it has held for a week and become how tutors work.
  Measure before and after with `bin/learn signals` (misses per learner message, reply lengths).
  Done 2026-12-04 (reviewer): method.md opens with "Before you post: the short list", eleven
  points ranked by what the human-body sessions of 12-03/12-04 lost round trips on (untaught
  nouns and facts in boxes, the tutor's own shorthand pointing at nothing, the point that
  mattered sitting low in a long reply, a slip graded before asking, no cold review after a
  gap), each pointing to its section; room left for a twelfth (the builder's fold and private
  blocks). Below it, paragraphs that said the same thing were merged (the box read alone; grading,
  "not shown" and the no-grade cases; the queue's history cut to what is still live); the rules
  are the same, plus two the sessions showed missing: ask before grading a line that reads like
  a slip, and name the part of a picture you point at. Baseline (human-body, 12-03 23:00 to
  12-04): 6 of 22 replies over 400 words, 3 misses in 22 learner messages, median 238 words. The
  next review measures the same with `bin/learn signals human-body --since 2026-12-04.61`
  over a comparable stretch (20+ learner messages); also worth counting by hand, since signals
  doesn't: round trips spent on the tutor's wording (an undefined shorthand, an untaught word in
  a box; about ten on 12-04). If neither moves, the short list didn't bind either, and the next
  step is probably mechanical (post warning on length or on untaught terms in a box, #149/#150).

## Reliability of the message path

A review of the whole path (browser → server → inbox → `wait` → the agent → `post` → journal →
browser) on 2026-11-26, after a learner's message was taken from the queue by a `wait` that ended
with exit code 0 and no output. What was fixed is in `docs/how-it-works.md` ("What keeps a message
from getting lost"). What that incident was is not known: the server did not restart at that
moment (same process before and after, per `state/server.log`), `wait`'s code was not being
edited, and a stress run (140 deliveries, under load, with `--host`) lost nothing. One way to get
exactly that symptom was found and closed (a server answer cut off after its headers left a
promise that never settled, and node then exits with 0), but nothing shows it happened then. So
the fixes don't rest on the cause: whatever makes a delivery vanish, the message comes back.

It happened again on 2026-11-28: a `wait` that had run about seven hours took an answer (the
server logged "picked up"), the tutor saw an empty result with exit code 0, and the message came
back as `DELIVERED AGAIN` two minutes later. What reading the code gives: the server is told only
after every write(2) of the message to stdout has succeeded, and no path of `wait` returns 0
without printing; a server restarting under a `wait`, or being down when the message comes, was
tried and changes nothing (there is a test). So the text was written and did not reach the
tutor: the loss is between `wait`'s stdout and the agent. Claude Code gives a background command
a file as stdout (`/tmp/claude-<uid>/<project>/<session>/tasks/<id>.output`) and reads it by
name; a `wait` whose file is deleted while it runs (a cleanup by the harness, a sweep of `/tmp`)
behaves exactly as reported (reproduced in the tests). That this is what happened is a guess:
nothing on disk shows it, and what would delete the file is not known. `wait` now stops with an error when its output file loses its name, and `state/wait.log`
records where each `wait`'s stdout led and what it printed, so the next time can be traced: compare
the `printed` line with the file the tutor's harness read.

If it happens again with the file still in place, the next thing to try is on the tutor's side: a
`wait` that starts while a message printed to the same session seconds ago has no reply could
check the agent's transcript for that message's id (`app/agent.js` knows where it is) and print
it again at once when it isn't there, instead of after the two minutes.

Still open, most worth doing first:

- **The server runs old code for as long as background jobs run.** It restarts on a change in
  `app/` only when no job is running (jobs are its children), and jobs ran for over two hours
  during a lesson that day, with a dozen commits to `app/` waiting. A fix to the server is then
  not live when one thinks it is, and the tutor's CLI (fresh code on every call) talks to a server
  several versions behind. Worth making the job runner independent of the server process, so the
  server can restart at once; until then `server.log` shows the last "restarting" line.
- **A live lesson runs on the working tree.** Every `bin/learn` call of the tutor loads whatever
  is on disk, so an agent editing `bin/learn` or `app/` in several steps can hand the tutor a
  half-state (a syntax error is loud and harmless: the command fails and the tutor retries; a
  file that loads but is half-changed is not). `wait` now loads what it needs before it blocks
  and prints the message before anything else, which covers the worst case. The real cure is to
  run the tutor's commands and the server from the last commit (a `git worktree` of HEAD that the
  launcher updates when a commit passes `node --check`, or when the tests pass), so only finished
  work reaches a lesson. It changes how developers see their change live, so it needs a decision.
- **An agent that exits with an error code is not restarted.** Since 2026-12-21 (feedback #16)
  the launcher reads how the agent ended (`app/launcher.js`, CRASH_SIGNALS): killed by a signal
  nobody here sends to end it (the out-of-memory killer's SIGKILL, a segfault) after it ran a
  while, a fresh tutor takes over, up to three times in ten minutes; an exit with an error code
  ends `bin/learn` but leaves the server up, so the page says "tutor offline" instead of "No
  connection". Restarting on an error code too would be the watchdog's recovery; not done because
  an exit the learner asked for (quitting the agent in its terminal) may also be non-zero, and
  that needs checking per agent.
- **The watchdog reads "idle" from the transcript.** A single foreground command that runs for
  more than five minutes with no `wait` armed, while a message waits, looks idle and gets the
  tutor replaced. That is the price of not leaving the learner waiting on a dead session; if it
  bites, look at the agent's child processes as a second signal (`config.json`
  `watchdogSeconds` tunes or disables it). The same session can't be woken from outside (Claude
  Code has no way in except a background task ending); a nudge would keep the context that a
  restart loses.
- **`post` is not idempotent.** If the server saves a reply and dies before answering, `post` now
  fails loudly (it used to end silently) and the tutor may post again: the reply shows twice.
  The browser's sends carry a client id for this; `post` could carry one too.
- **A `wait` nobody reads.** A `wait` started outside the tutor (another agent trying things in
  the live checkout, with or without `LEARN_SESSION` in its environment) takes messages and
  prints them to nobody. The re-delivery net catches it two minutes later; refusing to listen
  when the launcher's session isn't one's own parent would be immediate, but an agent harness
  that doesn't pass environment variables through would then never hear anything.

## Code structure

Proposals from the first janitor pass (2026-11-26), not done there because each is bigger than a
safe cleanup, or sat in code another agent was changing that hour. Roughly by what they'd save.

- **One test file is where agents collide.** `test/acceptance.mjs` is ~2000 lines (2765 on 2026-11-29) in a single
  `main()`; every feature adds to it, and two agents working the same hour both had it open. The
  sections it already prints (Launcher & protocol, Tutor commands, Rendering, Talking to the
  tutor, Handoff, Views, Glossary & feedback) could be files under `test/cases/`, each exporting
  `(t) => { … }` and getting the harness (`test`, `learn`, `api`, `page`, `HOME`, `ENV`) from the
  runner. Order matters today (later tests read what earlier ones posted), so the first step is
  only the split, same order; making sections independent (`--only` by file) can follow.
  2026-12-11: 8800 lines, 236 tests, 30 minutes with other agents' runs going.
  2026-12-01: 4137 lines, 146 tests, about 12 minutes for a full run, of which the
  prepared-visuals test is close to 3 and the viz-check one close to 1. Three things seen that
  day make the split worth more than it was: a full run no longer fits a shell tool's 10-minute
  limit; two tests failed when run alone because an earlier test had made their glossary terms
  (fixed for those two, others may be the same); and with the machine busy (load ~25) one full
  run in five lost a headless Chrome in the middle of the prepared-visuals test, which passed
  when run again. A runner that can run the sections in parallel, each on its own copy of the
  fixture, would cure the first; a retry of a drawing when Chrome itself exits (not when the
  drawing is wrong) would cure the third where it happens, in `app/vizcheck.js`.
  2026-12-04: that retry is in (`check` draws once more in a fresh Chrome when Chrome would not
  start, went away, or stopped answering after the page had drawn, and says so; since 12-04 also
  whatever went wrong before the page had asked for its drawings, #163, and a page whose own
  thread still answers when the deadline comes); the test browser
  is replaced when it dies between tests; and the driver no longer guesses a DevTools port
  (9300-9800 at random, with several runs and checks at once on one machine two Chromes could
  draw the same one, and one run then drove and closed the other's browser: a likely cause of
  "lost Chrome under load", not proven). A full run took about 40 minutes on 12-03 with five
  agents testing at once (load ~25-29); alone, prepared visuals takes ~3 min and viz-check ~1, a
  Chrome launch ~0.65 s. The split into sections run in parallel is still what would cut it.
- **`bin/learn` held every command** (2754 lines on 2026-12-29). Done that day, by moving text only:
  `bin/learn` is 68 lines (flags, a table of commands, dispatch) and the commands are in `app/cli/`,
  the largest `wait.js` and `resume.js` at about 400 lines. Each command loads its own file, which
  took about a fifth off the start of a cheap one. A listening `wait` watches `app/cli/` too, and
  tries every file there before it hands on. What is left is inside the files: `commands.wait`,
  `commands.post` and `commands.resume` are still single functions of about 300 lines each.
- **"Has this message been answered?" is written twice.** `awaitingReply` (`web/js/journal.js`,
  the UI's "writing…") and `unanswered` (`app/session.js`, re-delivery) both decide whether a
  tutor reply to a learner message exists, with the same rule spelled out separately (replyTo, or
  a later lesson message in the thread) and small differences (a grade counts in one, an action
  is special in the other). When they disagree the UI
  says "writing…" for a message nothing will re-deliver, or the reverse. One `isAnswered(J, u)`
  in `journal.js`, used by both, with the differences as named options.
- **Who counts as "the learner wrote this" is an inline condition in a dozen places**
  (`e.role === 'user' && !e.imported && …` with different extras: not app talk, this thread,
  these kinds) in `app/cli/`, `journal.js`, `session.js`, `stats.js`. Two or three named
  predicates in `journal.js` (a learner turn; a lesson turn, i.e. not app talk; in thread t) would
  make the differences deliberate instead of accidental. 2026-12-11: the first is in,
  `journal.js` `isSend` (and `LEARNER_KINDS`), used by `awaitingReply`, `queueState`,
  `session.js` `unanswered` and the phone's line in `learn.js`; `server.js` (the kinds a send may
  have) and `sysstats.js` (which counts imported entries too) still spell the list out.
- **The inbox's file format is known in four files.** `<ms>-<id>.json`, claimed as
  `….json.<pid>`: written in `store.js`, claimed in `app/cli/wait.js`, released in `session.js`,
  deleted by name in `server.js`. After the 2026-11-26 reliability work it deserves to be one
  small module (`enqueue`, `claim`, `release`, `drop`, `list`) so the next fix is made once.
- **`web/app.css` (~1100 lines) has no check for dead rules.** This pass removed about twenty
  that matched nothing. Many class names are built from a prefix (`'st-' + state`, `lvClass`), so
  a simple test (every class in the CSS appears in `web/` or as a known prefix) needs a short
  allowlist; it would be worth having once the file grows again.
- **The viz-check test fails now and then when the machine is busy** (once in this pass, with
  another agent's test run going; it passed twice alone). `vizcheck.js` already retries a page
  load that never finishes; the test's failure message shows only stdout, so the reason (on
  stderr) is lost. Printing both would tell the next occurrence apart from a real fault.

From the second pass (2026-11-29), after the visuals tooling grew:

- **One timing failure in a test became eleven.** Under a busy machine (load 25 from other
  programs) the two-threads test failed on a race, left its second thread open, and ten later
  tests failed because every post then needed `--track`. That race and that leak are fixed, but
  the cause is the first item above: the tests share one topic's state in order. Until the
  split, a test that changes the mode of the demo topic (threads, the queue, settings) is worth
  a `try … finally` that puts it back; `test()` could also take a `cleanup` and run it itself.
- **`app/visuals.js` is two things.** The catalogue (list, find, want, what resume and the
  planner print) and the check (frames, `--with` variants, the live run and its 30-line report).
  The check is the part every visuals run changes; `app/visualcheck.js` for `check` and
  `checkReport` would leave the catalogue a file one can read in a sitting. The same goes for
  `app/vizcheck.js`: `analyse()` (150 lines that run inside the page) could be a file of its own,
  loaded as text, so it can be read and linted as browser code.
- **Lines of 300 to 900 characters** in the visuals code and `bin/learn` (23 over 250 in
  `visuals.js`, `vizcheck.js`, `scene.js` and `learn.js`; 19 in `bin/learn`, now `app/cli/`) hold a whole sentence
  of logic each, and a one-word change shows up as the whole line in a diff. Not worth a reformat
  (it would hide real changes), but worth breaking a line when touching it: the report sentences
  in `checkReport` are the worst.
- **A prepared visual's source is fetched once per page load** (`web/viz/visual.js`, `cache`).
  The hook that cleared it had no caller and was removed in this pass. If a visual corrected
  while the learner has the page open should redraw without a reload, the place is the live
  update that already tells the page a topic file changed.

## Sharing

The code is shareable as is: all personal data lives in the data home (`data/`, gitignored, its
own repo or a folder of the learner's learning repo). Published as its own repo with the app's
history from the point the data moved out (the earlier commits held lessons). Before making it
public, or pushing after a big change:

1. `bin/learn share check --history` (add `--terms` to also list textbook terms from your topics):
   personal traces in the tracked files, commit messages and history. Example ids and the demo
   topic's name in the docs are fine.
2. A LICENSE (the owner's choice), and `bin/learn demo --empty` still gives a good first run (the
   "What do you want to learn?" screen). A new user needs only Node 22+ and their own agent CLI
   (Claude Code by default, their subscription); `data/` is created on first run.
3. `bin/learn share export <dir>` remains for publishing a copy without history (one commit).

## Learner data beyond this app

- **`learner/` as shared ground.** It can already live outside the data home (config.json
  `learner`), e.g. at the top of a learning repo that other tools also use. Worth keeping its files
  tool-neutral: plain markdown, no `msg:`/`skill:` links, so any agent can read them as context.
- **Learning content outside the app.** Term articles, wiki pages and cheat sheets are markdown
  with the app's extensions (`viz` blocks, workspace links, `media:` images). If they're wanted
  elsewhere (reading on a phone, another tool), generate a plain export (`bin/learn export
  <topic>`: links resolved, viz as static images or dropped, images copied) rather than keeping a
  second copy by hand.
