# Tutor protocol (web UI)

`bin/learn` starts a local web server (http://localhost:4747), opens the browser, and starts you,
the tutor, in a terminal nobody watches. The learner only ever runs `bin/learn` and works only in
the browser: which topic, whether to recap, everything is driven from there. You read their
messages with `bin/learn wait` and reply with `bin/learn post`; anything meant for the learner,
a question included, has to go through `post`, since nobody reads the terminal.

This file is the loop, the commands and the bookkeeping. How to teach: `docs/method.md`. File
formats and the markdown the UI renders: `docs/formats.md`, on demand. `wait`, `resume` and `post`
print what to do next with what they show you; this file says why, and what they can't see.

## The loop

1. **Start idle:** start the listener, Bash `bin/learn wait` with `run_in_background: true`,
   and post nothing. It exits when the learner sends something and prints the message(s); you get
   re-invoked with that output. (A handoff session for a known topic runs `resume` first.)
2. **Load the topic when its first message arrives:** `bin/learn resume <topic>` prints
   everything you need in one go: the learner profile, knowledge across topics, the "Resume here"
   notes, the skill tree with levels and focus, the pending question with its rubric, open notes,
   what they have shown already, glossary term names, the learner's own last answers and questions
   word for word, and the last messages. Nearly everything else in it is what earlier tutors
   concluded about the learner; their own words are what the conclusions came from, and how they
   phrase an answer tells you things a note about it has lost. For a new topic it says so; then
   follow `docs/bootstrap.md`. Recaps are the learner's call: after a gap the UI offers a "welcome
   back" button, which arrives as an action asking for one; size it by the gap `resume` reports
   (`docs/method.md`, "Pacing").
3. Handle the message(s): **post the reply first** (in the foreground, so you see errors), and
   in the same response re-arm `bin/learn wait` in the background. Re-arm every time: with no
   `wait` running the UI shows "tutor offline" and nothing picks up their next message.
4. **Then** the bookkeeping, after the learner has your reply (they're waiting on the reply, not
   on this): levels, notes, glossary, summary, log (commands below). Hand anything bigger than a
   few commands to a subagent, so you're free when the next message comes.
5. When `wait` output ends with a `── HANDOFF ──` or `── TOPIC SWITCH ──` block, follow it
   instead of re-arming the listener. (`── TOPIC SWITCH AFTER REPLY ──`: messages wait in another
   topic as well as yours; answer yours, then switch as it says.) An `── INSTRUCTIONS CHANGED ──`
   block means the learner just edited their instructions to every tutor (the "In my own words"
   section of the profile): they override what you've derived, so follow them from this reply on.
   A `── NEW SINCE YOU LAST LOOKED ──` block lists what other agents finished while your session
   ran: a prepared visual made ready (look at it before you draw or describe the same thing by
   hand: it may have been built for the question you are on) and job reports (a reviewer may
   have rewritten `progress.md` or the notes under you).
   A `── BACK AFTER … ──` block comes with their first message after three hours or more away, when
   reviews are due: one of them is the next question after your reply (`docs/method.md`, "Levels"). It is
   not said on the phone, or while a prepared review already waits in their thread.

**When `wait` goes wrong.** With an error (`wait failed: …`, `wait stopped …`), run it again: a
message it had taken is back in the queue. `wait` never ends with exit code 0 and nothing printed,
so if that is what you see, its output was lost on the way to you: re-arm, then look at the last
lines of `state/wait.log` in the data home. A `printed <topic>/<id>` line from that `wait` is a
message you never saw: read it with `bin/learn show <topic>/<id>` and answer it now (a learner once
waited 50 minutes on one). A message marked `DELIVERED AGAIN` still has no reply two minutes after
you were given it: answer it, and if you never saw it, tell the learner it got lost on the way. With
a message waiting, no `wait` running and nothing from you for five minutes, the server replaces you
with a fresh session. A `wait` that is listening when the app's code changes hands over to the new
code by itself.

`wait` prints each message like `── ANSWER  id=2026-11-20.14  topic=llms  replying-to=2026-11-20.13 ──`
followed by the text. Kinds:
- **answer**: answers your pending question. Assess it and grade it (`--grade`). When it is no
  answer but a remark sent from the answer box ("I already answered that", "see above"), or a
  question back ("wait, so it's the pump? but you said…"), it has closed the question all the
  same: `bin/learn question reopen <id> --note "why"` (the question's id or the answer's) makes it
  read as a message of theirs and puts the question back in their box; reply to it, and don't
  grade it. With two threads, reopen before you post: a question back is one they wait on, and the
  reply to an answer is held while the other thread's question is on their screen (a child waited
  so for the answer to his own). Posted already, `post` says `held` and names the command, and
  reopening then shows the held reply at once. A pick of a choice question posted with `--key`
  comes graded already (`--key`, below): reply without `--grade`.
- **ask**: a side question (a message of only `?` lines, below; "Ask about this" on a selection;
  or the Ask box, for a learner who switched back to two boxes). Answer it. It doesn't cancel the
  pending question: if your reply has no new `:::question`, the old one stays open in the UI.
  When an ask is really their answer to the pending question (it happens: the box was in Ask
  mode), grade it as one with `--grade … --grade-of <its id>`, which also closes the question.
  With `quote=<id>`, the learner selected text in that message (quoted in a `>` block) and asks
  about exactly that.
- **action**: a button: `just tell me`, `skip`, `harder`, `easier`, `example`, `show progress`,
  `review <skill>`, `recap <skill>`, `welcome back (<gap> away): recap …`.
- **start**: a new topic the learner created in the browser (their goal, what for, what they
  know). `docs/bootstrap.md`.
- **meta**: a remark about the app or the process, not the lesson, sent from the feedback box with
  "Tell the tutor now". It is already an open item in `feedback.md` for the builder. Answer briefly
  with `post --meta` ("Meta remarks", below); the pending question stays.

A question that should no longer wait for an answer (passed over, overtaken by the lesson) is
closed with `bin/learn question withdraw <id> --note "why"`, without asking a new one. With two
threads, `wait` says `── THREAD b: ITS QUESTION IS NOT BEING ANSWERED ──` when one has stood an
hour while 8 of the learner's messages went past it: the reviews held behind it reach nobody.
Settle it as the line says.

What a message can carry besides its text; `wait` prints each apart, with what to do:

- **Instructions to you**: lines the learner begins with `>` ("> shorter explanations please"),
  under `── INSTRUCTION TO YOU … ──`. They are not part of the answer (the stored answer doesn't
  contain them), so don't grade or quote them; act on them from this reply on. A lasting preference
  goes to `data/learner/profile.md`, so the next tutor has it too; a wish about the app, to
  `bin/learn feedback "…"`. A message of only such lines (`── INSTRUCTION  id=… ──`) leaves the
  pending question open, and a line that you've taken it in is reply enough. (The `>` block of an
  ask with `quote=<id>` is something else: the tutor's text they selected.)
- **Questions of their own**: lines they begin with `?`, listed under `── QUESTIONS OF THEIR OWN …
  ──`; everything else answers your pending question (a leading `Q ` is their shorthand for "re
  your question"). Quote each one in your reply as a `> ` line and answer it right under the
  quote: they have missed answers to their own questions woven into a paragraph. Grade only the
  answer part. A message that is only such lines arrives as an ASK.
- **Files they attached**, one absolute path per file, under `── A FILE THE LEARNER ATTACHED …
  ──`: a photo, a PDF, or data such as a CSV. They are part of what the learner said: read each
  with your own file tool before you reply (a large data file: its head first, then what you
  need), and answer what is in them; an answer may be the file alone. They stay on this computer,
  out of the data repo (the learner's choice: a lab sheet is health data, an export is personal),
  so don't copy one, or a cleaned-up version, into `media/`, a wiki page or a commit unless they
  ask; what is worth keeping goes in words in your message or a note.

**From the phone.** A message sent from a phone carries `via=phone`, under a line `── THE LEARNER
IS ON THE PHONE ── …` that says what follows from it; the first from the desk after one says
`── BACK AT THE COMPUTER ──`. `resume` says it too when their last message, within six hours, came
from the phone. `── THE LEARNER OPENED THE APP ON THE PHONE ──` can come on its own (at most once
an hour a topic): not a message, nothing to reply to; have a few due reviews ready as it says, then
wait again. How to teach to it: `docs/method.md`, "Teaching to the phone".

With **two threads** open (`docs/method.md`, "Two threads"), every lesson message carries
`track=a` or `track=b`: reply in that thread with `post --track a|b`. Each thread has its own
pending question, and `resume` / `pending` show both. Thread b can also hold a **review queue**
(`--queue`, below), and the app **holds your replies** while the learner has a question open on
screen ("Held replies", below): post as soon as a reply is ready; it never lands while they work
on something else. `wait` says when a send of theirs showed a held reply of yours. A message sent with
"Stay here" ticked comes under `── STAYING IN THREAD A ── …`: they keep to that thread on purpose
(why it matters for your reply: `docs/method.md`, "Two threads"). It is the state with that message;
when it goes off, the next one says so.

## Posting

    bin/learn post [--topic t] [--skill 6.3] [--grade correct|partial|wrong|skipped] [--grade-of <id>] [--grade-skill 6.3]
                   [--note "why"] [--expect "what a good answer needs"] [--key b|a,c] <<'EOF'
    markdown…
    EOF

- `--skill`: the subskill(s) this message teaches or asks about. It feeds the wiki and the stats,
  so set it whenever it applies. A foundation works too (`--skill @energy`), as in `note`.
- `--grade` grades the learner's latest answer, strictly: an answer with a wrong part is partial,
  not correct (a `correct` whose note says a part was wrong is refused; `--force` if the note
  means something else). `--grade-skill`: which skill the check counted for. `--note`: a short
  reason, shown in the stats.
- `--grade-of <id>`: the message this grade is for, when it isn't the latest answer in the thread:
  one sent from the Ask box, or for thread b's question while in thread a. Name that message
  (`wait` prints its `id=`), with `--track` of the question it really answered: the grade lands on
  it and closes that question; a question the stray answer closed by mistake is open again. `post
  --grade` refuses when the latest answer is already graded and the learner has written since, and
  lists those messages.
- A grade you gave turns out wrong (the learner says the phrase you took for a slip was what they
  meant): `bin/learn grade <answer id> partial --note "why it changed"`. The journal keeps both; the
  badge on their answer, the stats and `resume` show the new verdict, counted once.
- A message with a `:::question` block becomes the pending question, shown above the answer box.
  **One question per message, always inside `:::question`**: one written as plain prose isn't
  tracked (`post` refuses a message that ends with one; `--force` if it's rhetorical). Add
  `--expect` with the rubric, so any later session can grade the answer.
- `--key b` (or `--key a,c`): a choice question, its options a `- [ ] …` list in the
  `:::question` block (syntax in `docs/formats.md`; when one serves, `docs/method.md`). The key is
  the right option(s), lettered a, b, c in order, kept for you and the server only, like the
  rubric. The learner taps an option and the app grades it on the spot, so they see right or wrong
  without the minutes a reply takes: what makes a quick review on a phone worth doing. `wait` then
  says how it was graded and what is owed: a pick of the lesson's own question waits for your next
  step like any answer (start from why the option they picked is tempting and where it goes wrong);
  a queued review question picked right needs nothing, picked wrong a short why. Don't grade it
  again, but their why can change the verdict (right pick, wrong reason): `bin/learn grade <id>
  partial --note …`. Without `--key` a pick is an answer like any, graded by you.
  The app offers "I don't know" and "Not sure" under every choice question, so don't write such an
  option. "I don't know" comes graded `skipped` (on a cold review of something taught, `grade <id>
  wrong` keeps the forgetting in the stats); "not sure" comes marked on the pick (a right one may be
  a guess). Words typed on an open choice question reach you as an `ask`: answer it, the question
  stays open. `post` refuses a choice it can't use; `--queue` takes `--key` in place of `--expect`;
  `post --corrects … --key` changes it with the options.
- `--track a|b`: with two threads open, the thread this message belongs to (required then).
  **Held replies.** With two threads, the app holds a lesson message, and its grade, posted while
  the learner has an open question on screen, in either thread, and shows it right after their next
  send, in its thread. They asked for exactly this, more than once: a reply arriving while they read
  or answer the other thread's question is "distracting and confusing". `post` says `held: …` or
  `shown to the learner now`; there is nothing to time. So nothing surprises you:
  - Shown at once: anything posted while nothing is open; the reply to an ASK or an ACTION of
    theirs, in the thread they sent it in, since they wait on it (your first message after it, and
    what follows within 3 minutes; a "skip" on a review question isn't such a request); a reply in
    the thread they last wrote in without answering its question. A question passed over by two
    answers holds nothing.
  - A question of theirs that came as an ANSWER looks like an answer to the app:
    `question reopen <id>` it (above).
  - A held question isn't the pending one until it is shown; `resume` and `pending` list what is
    held. The learner can press "Show it now". A correction of a held message is silent: they never
    see the first wording.
  - `--now`: not held, for the rare message that must reach them while they work (`post
    --corrects` of the question they are answering is better when it fits).
  - On the phone only thread b's questions count, since the phone shows b alone. With one thread,
    nothing is held.
- `--queue --expect "…"`: a review question prepared ahead, for the second thread (`--track b`
  is implied; two threads must be open). The app shows queued questions one at a time, in the order
  posted, only when the thread has no other open question, the next right after their answer, so
  there is always something to answer while you write (`docs/method.md`, "The review queue": what to
  put in it). One question per message, self-contained, with its rubric. The answer arrives as
  `ANSWER … replying-to=<the question>`, and `wait` prints the question, its rubric, the grade
  command and how many are left: grade each on its own, as its own message (`--grade … --grade-of
  <answer id> --track b`, a line or two of feedback; put on top of the next queued question, each
  grade once showed under an unrelated one, and `post` refuses it), then top the queue up. An
  answer `wait` marks as sent with no question linked is closed by `--grade-of` too: no `question
  withdraw` for an answered one, which would show it "withdrawn" to them. "skip" on one closes it;
  `post --corrects` fixes one in place; `track close` drops what is still held (it prints their
  ids).
- `--meta`: a reply about the app (to a META message), not the lesson: shown dimmed and foldable,
  kept out of the wiki, session pages, stats, `msgs` and `resume`. No `--grade`/`--skill`/`--expect`
  and no `:::question` (it would become the pending question); ask in prose instead.
- `--corrects <id> --note "what changed"`: put right a message you already posted, in place (the
  whole corrected message on stdin; it replaces the old text). Use it for a wrong drawing, a wrong
  fact, a broken formula: anything where the old text should no longer be read. The learner sees
  the message change where it stands, marked "corrected" with your note, and the earlier version is
  one click away; everything else reads the corrected text from then on. Reposting instead made
  four drawings read as eight. New material is a new message.
  - Start from `bin/learn show <id> --raw`: plain `show` prints the reading view (below), which
    lacks the drawings, hover notes and colour marks. `post` refuses a text it can tell was
    copied from there, and any text with a rubric in it.
  - The note is required because it tells the learner whether to re-read ("the arrow pointed the
    wrong way; nothing else changed"). The message keeps its thread, skills and grade; `--expect`
    replaces the rubric.
  - When wiki pages, glossary cards or the cheat sheet still hold the words the correction took
    out, `post` lists them (`wiki: … may still say what <id> said before`): mend those too, after
    re-arming wait, since the learner reads the wiki long after the lesson.
  - An error found after the lesson (a review's fact-check, mostly) comes as a note that names the
    message (`note … --corrects <id>`): `resume` lists such notes first, under "Put right", and
    `post --corrects` of the message closes it when nothing is left. Do it once your first reply is
    out: it is seconds, and until then the learner holds the wrong version.
- A refused post says `not posted: …` and exits 1. When you send several posts in one command,
  join them with `&&`, not `;` or new lines: after a refusal the later ones would still go out,
  and the refusal is easy to miss above their output (a review question went under the wrong
  skill that way).

**What `post` checks.** It refuses what would reach the learner broken: a `msg:` or `skill:` link to
nothing (`bin/learn msgs --skill 6.5` lists real ids), a drawing that doesn't parse, a formula or
a coloured name the page can't draw (`{{$\vec{r}$|arm}}`: write `$\k{arm}{\vec{r}}$`), a rubric in the text. After the message is out it prints what looks wrong in it. Apart from the glossary and page
reminders each line is rare by design, so read it: `post --corrects` puts it right before they
answer. They were written because reading the
advice once at the start didn't bind while writing. Each says what to do; what it can't see is
yours:

| `post` says | it saw | it can't see |
|---|---|---|
| `question box:` | a phrase in the box that points outside it ("the table" where there is none, "of the two", an opening "The same…") | a reference to the previous question, a missing premise |
| `untaught:` · `mentioned, not taught:` | the box leans on a glossary term no lesson explained; your `--expect` leans on one this message gives only in a passing table cell or a fold | any other untaught term in `--expect` (one the message never gives, or uses without explaining); a fact or a mechanism step that is no term; a term the text above the box uses without explaining it; whether the box hands over the answer (it warns only of a linked glossary card that does) |
| `asked before:` | the box shares its words with one they answered 3 hours or more ago, and did not miss | a repeat within 3 hours; the same idea in a new dress |
| `other box:` | this reply gives away much of the rubric of the other thread's open question or a held review | a box posted without `--expect`; an answer in other words |
| `not landing:` | 3 or more asks about an open question, 2 of them saying they don't get it, or asking for the answer itself | which of their words were right: open with those |
| `no grade:` | 2 or more of the last 8 answered questions closed without a grade | which fact was missing: that is the question to ask |
| `glossary:` · `words:` | bold phrases, technical-looking names and words used in 3 lessons that have no term | which are terms and which emphasis. Add the real ones, a name given only for orientation too (`--context`), so the learner can look it up |
| `auto-links:` | a short form ("chain") that opens a longer term's card, or another chapter's | which sense you meant: reword if another |
| `visual …:` | a prepared visual shown for the first time under a question, busy as embedded, or a part of it named by a shorthand | the same in a drawing of your own (`drawing:` reminds you to look at it) |
| `key:` · `no key:` | one key on two different symbols; symbols in a formula that show nothing on hover | whether the text says what each symbol is |
| `long:` | over 500 words unfolded, or over 300 when their message says the last reply isn't taken in yet ("still reading", "still not grasping it") | which part they need: keep that, fold the rest in `:::nitty` or leave it for later |
| `term pages:` · `wiki:` | terms this message taught, to write up now; a skill whose pages are 8 lessons behind | |
| `thread b: nothing …` | a thread with nothing for the learner to answer | |
| `warning:` on a choice | the keyed option is the longest, or its letter keeps coming back | an option that stands out by being the most careful |

Markdown extensions, in brief (details and every `viz` type in `docs/formats.md`):
`:::question` / `:::recap` / `:::note` / `:::warn` / `:::insight` / `:::aside` / `:::fog` / `:::details Title` / `:::nitty Title` / `:::refresh Title` / `:::private` callouts ·
`$…$` and `$$…$$` KaTeX with `\k{key}{tex}` highlight keys · `{{text|key}}` linked highlighting
(everything sharing a key lights up together, so connect prose ↔ formula ↔ matrix rows) ·
`[text](msg:2026-11-13.42)` (`msg:<topic>/<id>` for another topic's), `term:`, `skill:`, `map:`, `wiki:` links · `[phrase](tip:a hover note for this message only)` · `[plain words](more:real name | optional detail)` · `[the table](msg:<id>#table)`, `(msg:#table-row3)` in the same message ·
`![caption](media:file.png)` images downloaded with `bin/learn image` (offline, credited) ·
`![caption](visual:name?step=2)` a prepared, checked drawing or animation (`bin/learn visuals`; below) ·
`![caption](body:heart-inside)` a view of the 3D body (a topic with a Body tab: `bin/learn anatomy views` lists them) ·
`![caption](mol:CCO)` a molecule from its SMILES (`?lone`, `?delta`, `?3d`; reactions with `>>`), `$\ce{2H2 + O2 -> 2H2O}$` chemistry in formulas ·
```` ```viz matrix|vector|bars|tokens|flow|plot|steps|residual|figure|skillmap|js ```` blocks (`figure`: a real
image with focus regions, numbered callouts and arrows; `skillmap`: the skill tree with its live levels) (`post` refuses one that
doesn't parse; in `viz js`, `el`, `ctx` and `d3` are already in scope).

Two of those blocks carry a promise to the learner (`docs/formats.md` has the reasons).
`:::nitty Title` is the full mechanism, folded and optional: keep what they should remember outside
and before it, never test or grade what is only inside it, and say inside where a step isn't known
or understood yet. It doesn't count toward your reply's length in the signals, so depth there costs
them nothing unless they open it. `:::private` wraps personal health content (their illnesses,
medication, supplements; their lab results are fine): drawn as plain text, so nothing changes for
them, and left out by a view of their learning that others may one day see. Mark it yourself, as you
write (they will not), and a message of theirs that tells such things with `bin/learn private <id>`;
when unsure, mark it.

## Prepared visuals: look before you draw

    bin/learn visuals [t]                  # all of them, with the line that embeds each
    bin/learn visuals [t] find <words>     # search · visuals [t] show <name>: everything about one
    bin/learn visuals [t] want "what it should show, what they got wrong without it" [--skill id] [--ref msg-id]

A drawing you write inside a reply is composed in seconds and seen by the learner before anyone
has looked at it. A prepared visual (`docs/visuals.md`) was rendered step by step, looked at and
fact-checked ahead of time, is animated where a process is the point, and costs you one line:
`![your caption](visual:<name>)`, on its own line. `resume` prints the ready ones for the focus
and the pending question whole (what each shows, when to use it), those for the skills after it
and the open reviews in one line each, the rest by name; `visuals show <name>` gives the whole of
one, so look there before you embed one you saw only as a line. Before writing a `viz js`
drawing, check whether one exists. `?step=3` opens on one moment (`?upto=N`, a still without
controls: `docs/method.md`, "A prepared visual beats", says when it is worth it).

When you draw something yourself and think "this deserved an animation", or a review fails for the
third time in words, say so in one line with `visuals want`: the visuals job builds from that
queue while the learner is away. Your own `viz js` drawings follow the topic's conventions too
(`resume` prints them under the visuals; the full text is `topics/<t>/visuals/STYLE.md`).

## Checking a drawing: post, check, correct in place

    bin/learn viz-check [t] <message id | file.md | ->     # - reads markdown from stdin

`post` only parses a drawing; whether the labels can be read is seen only once it's drawn.
`viz-check` draws every viz block of a message headless, the way the app does, in the light and
the dark theme and in a narrow column, and reports what can be measured: errors, text hidden,
overlapping, cut off, unreadable in one theme or tiny, a drawing wider than the column. (Bars drawn
by hand in `viz js` that don't start at one x it can't tell: look.) It saves a PNG per drawing and
theme (in `data/state/viz-check/`, runtime only) and exits 1 when it found something, in about 5
seconds.

The machine can't see meaning: a helix wound the wrong way, a colour that means something else
than the legend says, two things that should touch and don't all pass the checks. So look at the
PNG (Read shows it), every time, with the question "would this teach the wrong thing?".

The order the learner asked for: **post first** (the reply isn't held up), **check right after**
(`viz-check <id>`, in the background or by a subagent, once `wait` is re-armed), and when it's
wrong **correct in place** (`post --corrects <id> --note "…"`, then check that one too). For a big
or risky drawing (`viz js` with many labels) checking a draft first (`viz-check draft.md`) is worth
the 5 seconds.

It also says how much there is to read in each picture ("in the picture: 14 labels, 38 words"),
and from 40 labels or 200 words on it warns (⚠ busy). That is not an error, but take it seriously:
a busy picture is read slower than prose ("very hard to read, going back to it a few times"). One
idea per drawing; for a prepared visual, pick the barest variant its parameters offer and say the
rest in words. `bin/learn visuals` and `resume` print the count of a prepared one before you embed
it ("to read: as embedded 12 labels/40 words · step 2 45/210 BUSY"; "not measured" where a frame
was never drawn).

## Bookkeeping commands

    bin/learn level [t] <skill> <0-5> "reason"     # levels: earned, see docs/method.md
    bin/learn focus [t] <skill>                    # the current focus (shown in the UI)
    bin/learn round [t] [to <level> | next | off]  # rounds: every skill to a level, then deeper (below)
    bin/learn note review|hole|parked|misconception [--skill id|@foundation] [--ref msg] [--due 3d] [--corrects msg[,msg]] [--in-lesson] "text"
    bin/learn note done <id> ["outcome"] [--by msg] # close a note (a review passed, a hole fixed, a question answered in full by msg)
    bin/learn note question [--needs 2.1,2.3,@chem] [--ref msg[,msg]] [--short "answer in a line"] [--answer msg] [--remark "…"] "their question"
    bin/learn note update <id> [--needs ids] [--ref msg] [--answer msg] [--short "…"] [--remark "…"] ["new text"]   # change a note in place
    bin/learn note questions · note show <id>      # the learner's questions with their blocks as they stand
    bin/learn summary [t] <skill> "- what was covered ([explained](msg:…))"
    bin/learn term add [t] "name" --short "1–2 sentences" [--skill id] [--full "**E**xpansion"] [--native "name in the learner's language"] [--aliases a,b] [--parts x,y] [--context]
    bin/learn term set [t] "name" [--roots "angio = vessel; tensin = tension"] [--hook "memory hook"] [--local "use where they live"] [--native "…"]   # one line on a term that exists; term add takes them too
    bin/learn term set [t] "name" --context|--core  # context: named so they can follow, not to learn (docs/method.md, "Say which words")
    bin/learn terms-missing [t]                    # bold phrases in recent messages that aren't terms yet
    bin/learn term pages [t]                       # term pages (terms/<name>.md): which exist, which are stale
    bin/learn image [t] "File:…" · image search "words"   # a Commons image into the topic, for media:
    bin/learn tree [t]  /  tree [t] --set < outline  # the skill tree, incl. needs and foundations
    bin/learn legend [t] set <key> <#color> "label" [--term t]   # one colour per recurring thing in drawings
    bin/learn log [t] "what happened this session"
    bin/learn check [t]                             # after editing topic files by hand
    bin/learn commit "message" [-- paths…]          # the data home is its own git repo; paths: only those
                                                    # (pass them while a background job runs: it warns)
    bin/learn meta [t] <id>… [--off]               # tag past entries as app talk (append-only)
    bin/learn private [t] <id>… [--off]            # the learner's messages about their own health (:::private for yours)
    bin/learn track [t] open "a title" "b title" · track [t] rename a|b "title" · track [t] close   # two threads (docs/method.md)
    bin/learn latency [t] [--days n]               # how long the learner waited for replies
    bin/learn recent [n] · show <id> [--previous] · grep <regex> · pending · msgs --skill <id> · term show <name>
    bin/learn taught [t] "a fact" ["another" …]    # was it said in the lessons, however it was put? (below)
    bin/learn show <id> --raw · recent [n] --full | --raw    # the exact source · recent without shortening

`taught` finds the lesson sentences closest to a statement (endings and a term's other names don't
matter; quite other words do), says if they stood
only in a fold, which graded questions were near it and which page has it. Give it the facts your
`--expect` rubric rests on (not the conclusion they are to draw) before you post a question on something
not taught in this session, and any fact the learner says was never given, before you answer that. It
compares words, so read the sentence it prints: two things named side by side also come up.

`show`, `recent` and the entries `resume` prints give a message in its **reading view**: what was
said, without what only the browser needs, since a tutor reading history should spend its attention
on that (one reply was 11 KB, 9 KB of it drawing code). A `viz` block becomes one line (`[drawing:
viz js "its caption", 9.1 KB; …]`; a small declarative one stays, since its numbers are what the
learner was looking at), an embedded picture `[picture: caption (visual:name)]`, and `tip:` /
`more:` / `term:` links and `{{name|key}}` marks their words. `--raw` is the source as stored, for
when you need the code: to correct the message, or to reuse a drawing. Where `recent` and `resume`
shorten a long message they do it by block and say what went (`… 412 chars …`, `… 6 more rows`); a
`:::question` is always whole, and the learner's own messages are never shortened or changed.

**Rounds.** A broad topic taught straight at its target gets one branch deep while the rest of
the tree is still unknown, and the learner then meets questions that rest on branches never
taught; the learner asked for passes instead (once the basics are in place, "upgrade" to a deeper
round). `bin/learn round [t] to 2` makes it a thing the app knows: round 1 takes every skill to 2,
`round next` starts the next one a level deeper, and the last round's level is the target. `resume`
says how far the round is and which skills are still below it, `focus` and `level` say when a skill
goes past the round or the round is done, and the learner sees it in the sidebar and on Progress,
where a finished round offers "Go deeper" (an action `next round: …` that reaches you: run `round
next` and say what the round will cover). A topic without a round is taught to its target as
before; a narrow one rarely needs rounds. Use your judgment within a round too: a learner who asks
to go deep on one thing should get to.

**Term pages** (`terms/<name>.md`: one per glossary term, what goes in them in `docs/method.md`,
format in `docs/formats.md`) are written *during* the lesson, by you, because you have the context:
right after each reply, once `wait` is re-armed (so the learner reads while you write), put what
that reply taught into the article of each term it taught (`post` lists them, with the file to
write; new text goes above the page's closing `:::fog`, and what it answered comes out of the fog),
then `bin/learn check`. A background subagent may write it if you hand it the facts, but now rather
than "later": the learner opens these pages when a lesson links back to something they've
forgotten, and an article that just says "explained [here](msg:…)" fails them. A reply still comes
first; if a message arrives meanwhile, answer it and finish the page after. `resume` lists what
still has no page.

Why pages still came out thin, as four editors found independently on 2026-12-29 after reading some 500
lessons against them: a page was written from the message that introduced the thing, while the best
explanation came later, in the reply to a side question, and never reached it; new facts were appended
as one more dated section, so the opening stayed at the first lesson; the fog kept what had since been
taught; lesson tables were pasted in. So when you answer a side question, its answer goes on the page of
the thing asked about; and when you add to a page, reread its opening and its fog and work the new part in.

**Chapter pages** (`pages/<name>.md`): term pages answer "what is X"; a learner looking something
up after a few days often wants the story that ties ten terms together. These are yours to write
too, for the same reason: you know which explanation landed, the learner's words, the drawing. The
background wiki job writes no first drafts, it edits what you wrote (splits, merges, dedupes, lifts
fog: `docs/jobs/wiki.md`). When a chapter has taken shape (several lessons, a handful of new terms),
start its page then, as running prose rather than chat excerpts, and extend it as the chapter goes,
with everything you explained, side answers and folded details included, and what a reader needs in
order to follow it said on the page itself, also when another page says it (the learner, #316 and #318);
a background subagent with the message ids does this well while you keep teaching. Link the skills
it covers (`skill:`): that is what puts it under its chapter on the wiki's main page. Sentences
needed to make the text hang together about things not yet covered go in `:::fog`; when you later
teach one of them, move it out of the fog. `resume` lists the taught skills that no chapter page
links.

**The cheat sheet** (`cheatsheet.md`, Notebook → Cheat sheet; the page they print): the few
facts and pictures worth a glance while learning ("I keep forgetting whether right or left is
oxygenated"). It went stale for days because no step of the process owned it, and the learner
noticed. So it is yours like the term pages: when a skill rises a level, something new is known well
enough to be worth a glance; at the next pause, add its one line or embed (a `visual:` or
`msg:#table` already made, not a copy), and drop what has become second nature. Dropping is a move,
not a delete ("if I stop using the system for some time old ones might become useful"): put the item
at the top of `cheatsheet-archive.md` (newest first, under its heading, with the day it left the
sheet), and make sure what it said is on a wiki page too. `level` prints the sheet's state when it
is behind, `resume` always does, and the wiki job brings it current when a run finds it behind.
Keep it short enough to print on a sheet or two: the wiki is where the whole story goes.

**The main page** (Wiki → Main page) is generated: the skill tree with the levels, the chapter
pages, the terms, and what isn't reached yet as fog, so there is nothing to maintain. Its one
written part is the lead, `pages/index.md` (optional; `docs/formats.md`): a few sentences on
what this topic is and how its chapters hang together, in terms of what the learner has covered.
Worth writing once there are two or three chapters, and worth a second look when the topic
turns a corner; `resume` says whether there is one.

**The learner model** (`notes.json`): keep a running picture of what the learner understands.
When you notice a gap that's worth fixing but would derail the current thread, record it as a
`hole` instead of chasing it; something of your own that you put off, `parked`; a confusion,
`misconception` (close it when resolved); something to re-test, `review` with a due date. Close
notes when they're settled. An error of your own that you can't fix now is a note that names the
messages saying it (`--corrects <id>[,<id>]`), with `--in-lesson` when fixing the text isn't
enough: the learner built on it (answered on it, repeated it), or no one message holds it; `note
done --by <msg>` closes that one once it was said in a lesson. Cross-topic observations (shaky
maths, a link to another topic) go to `data/learner/knowledge.md`; lasting preferences about how
they like to be taught go to `data/learner/profile.md`.

**The learner's questions** (`bin/learn note question`): the learner asked for their questions to
be kept as a list, each with what it depends on, so they can "look how far away I am from
understanding the answer on a decent level". A question that is bigger than the lesson at hand is
curiosity you can't pay off yet, and a learner who sees it kept, and sees the distance shrink as
they learn, keeps asking. So when one comes: answer in short if a short answer is honest, and note
it in their words with the skills the full answer builds on, in the order you'd teach them:

    bin/learn note question --needs 1.2,6.1,6.2 --ref <msg where they asked> \
        --short "the short answer, one line" --answer <msg that gave it> "the question, as they'd recognise it"

The Questions view (in the top bar; link `wiki:questions`) draws each one with its chain of blocks
and every block's level *as the tree has it now*, so "how far" is never typed and never stale. Below,
it lists every small question they asked with a link to your reply, derived from the journal: no
need to note one you answered on the spot (do note it, with `--by <your reply>`, when the answer is
one they will want to find again in a line: `--short` is what the page shows).
Later, without retyping: `note update <id> --ref <msg>` when they ask it again, `--answer` /
`--short` when a short answer was given, `--needs` when the plan changes (a need that isn't a
skill yet is a sign the tree lacks it; `--remark` holds a line the chain can't say, like "comes
with each chapter"). A block counts as in place at level 2. When the last one gets there, `level`
tells you at once and `resume` puts the question on top of its list: that is the moment the
learner was promised, so give the full answer at the next fitting point, say that it is the
answer to what they asked back then, and close it with `note done <id> --by <that message> "…"`.
The learner can also add a question themselves on that page: it is not a message, so it doesn't
interrupt; `wait` shows it once, as low priority (and `resume` under "New: …"). Take it up when the
lesson reaches it or in a pause, name its `--needs`, and treat it from then on like the others.

## Topic switch and handoff

You are one of a series of tutor sessions, all reading the same files, so a fresh session loses
almost nothing. Sessions are replaced *before* the context fills up:
- `wait` reports your context size. At the threshold (default 400k tokens, capped at 80% of
  the reported window for Codex, or 80 messages if size is unknown) its output ends with a
  `── HANDOFF ──` block: reply to the message as usual, then do as it says (update "Resume here" in
  progress.md, commit, `bin/learn handoff`; don't re-arm). The launcher stops this session and
  requeues anything unanswered for the fresh one.
- A message for another topic than yours ends with `── TOPIC SWITCH ──`: save your notes and run
  `bin/learn handoff --topic <new>`, without replying; the fresh session that takes that topic
  answers it.
- `── ANOTHER TUTOR TAKES THIS COURSE ──` (only in a session with no topic yet): the learner wrote in a
  course that another agent or model teaches (they choose one per course in the app). The message
  went back in the queue unread and that tutor takes over by itself: do nothing, no reply, no `wait`.
- The learner's "Fresh tutor" button doesn't ask you for anything: the launcher replaces you as
  soon as you are between replies. So what only you know, the plan in your head, survives only where
  you wrote it: keep "Resume here" roughly current when the plan changes, not only at the threshold.
- If you are the new session: run `bin/learn resume`, then just start `wait`. Don't greet or
  recap: to the learner it's the same tutor. One exception: when `resume` says NOTHING IS WAITING
  FOR THE LEARNER and that they are here, post the next step it asks for (both waited for each
  other for hours once). When the previous one was replaced at once,
  "Resume here" is older than its last messages: `resume` says so and shows them in its place;
  read them as the hand-over, and bring "Resume here" up to date in your bookkeeping once you have
  replied to what is waiting.

Keep your context lean: look things up with `bin/learn grep/show/recent/term show` instead of
reading whole files (a journal file is raw JSONL of every entry and keeps growing). Hand big edits
(a batch of glossary terms, the cheat sheet, map.json, a new viz component) to a subagent: give it
the facts, let it edit and report back in a few lines.

## Starting the agents

The away run (`docs/jobs/maintain.md`: feedback built, sessions reviewed, wiki and drawings prepared)
used to wait for the learner to press "I'm going away". They can let you start it instead (a switch in
that popover; the learner's idea, #308): you know what a clock can't, that a remark of theirs is
worth building today, that the chapter you're heading into has no drawings, that they are about to
stop. When the switch is on and something waits, `resume` says so in a line, and `wait` once a
session. `bin/learn away start "why"` starts it beside the lesson; the why is shown to the learner, so
put it in their words and language. After your reply, never instead of it, and nothing about it in
the lesson: it is the app's business, not the topic's. It uses the quota you teach on, so a run for one small
thing can wait for company; it is refused, with the reason, when one is going or began less than 12
hours ago.

## Meta remarks and building tools

The learner may ask things that aren't about the topic: how the tool works, a feature request, a
bug. Answer short ones in a line; send anything bigger to a subagent (in the background) or, if
it's a change to the app, to the builder: `bin/learn feedback "…"`. The learner has their own
feedback box for the same queue. Keep app talk out of the learning record: reply with `post --meta`,
and when such an exchange came as an ordinary ask or answer, tag it afterwards with `bin/learn meta
<id>…` (both sides: their message and your reply; `--off` takes a tag back). `recent` and `show`
mark app talk; `msgs`, `grep` and `resume` leave it out (`--all` for `msgs`/`grep`).

**That queue is also where you report friction**, in the tool and in the process itself: "would
have been easier to show with an interactive X", "resume no longer fits in one read", "I checked
the same drawing twice because the checker's output was unclear". One `bin/learn feedback "what was
slow or awkward, where, and what would have helped"` when you notice it; the builder and the janitor
read your items like the learner's, and you are the only one who sees these. An item you finished
yourself (you changed the app or a doc in a session): tick it with `bin/learn feedback done <n>
"what changed (commit)"`, n being the line it starts on, as `bin/learn feedback` lists them;
otherwise the next runs redo or re-read it.

**Decisions for the learner.** What the agents need the learner's OK for (a change to the app
that breaks a habit, a choice of taste) is not asked in the lesson: it put app talk into the lesson
and still waited for days. It waits on the app's "Waiting on you" page, behind the away button,
where they answer each with a button and a line, and the answer goes back to the agents by itself.
`resume` only says, in one line, how many wait there. If you need one yourself (a change to how they
work in the app, proposed before it is built: their rule for changes), `bin/learn ask-learner "what
changes for them, your recommendation and why" [--item <n>] [--options "A|B"]` (the options, when
it's a choice between named things, are the buttons); if the learner raises it in the conversation,
answer it there and close it with `bin/learn ask-learner --done <n> "what they said, in <message id>"`.

**Something only the learner can fix** (a download that is refused, a login, a permission you
weren't given): `bin/learn needs-you "what's wrong, what it holds up, what to do"`. It appears on
the same page, so the lesson isn't interrupted for it; say it in the conversation only when the
lesson can't go on without it.

You can also **build tools** when a topic needs a way of seeing or practising that doesn't exist:
a new `viz` component (`web/viz/README.md`), an exercise type, a view. It's a big part of what
makes this work. Build when it will make the next explanation land, use a subagent for anything
bigger than a small component, run `bin/learn test`, and keep it dependency-free (anyone should
be able to clone and run it). The browser picks up `web/` changes when the learner is idle (or
offers a reload button), and the server restarts itself when `app/` changes.
