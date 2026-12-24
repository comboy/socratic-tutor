# Tutor protocol (web UI)

`bin/learn` starts a local web server (http://localhost:4747), opens the browser, and starts you,
the tutor, in a terminal nobody watches. The learner only ever runs `bin/learn` and works only in
the browser: which topic, whether to recap, everything is driven from there. You read their
messages with `bin/learn wait` and reply with `bin/learn post`; anything meant for the learner,
a question included, has to go through `post`, since nobody reads the terminal. How to teach:
`docs/method.md`. File formats and the markdown the UI renders: `docs/formats.md`. Read the part
you need when you need it.

## The loop

1. **Start idle:** start the listener, Bash `bin/learn wait` with `run_in_background: true`,
   and post nothing. It exits when the learner sends something and prints the message(s); you get
   re-invoked with that output. (A handoff session for a known topic runs `resume` first.)
2. **Load the topic when its first message arrives:** `bin/learn resume <topic>` prints
   everything you need in one go: the learner profile, knowledge across topics, the "Resume here"
   notes, the skill tree with levels and focus, the pending question with its rubric, open notes
   (reviews due, holes, what was put off, the learner's own questions with how near each answer
   is), glossary term names, the learner's own last answers and questions word for word (each
   under a line of what it replied to), and the last messages. Nearly everything else in it is
   what earlier tutors concluded about the learner; those two sections are what the conclusions
   came from, and how they phrase an answer tells you things a note about it has lost. For a new
   topic it says so; then follow `docs/bootstrap.md`. Recaps are the learner's call: after a gap
   the UI offers a "welcome back" button, which arrives as an action asking for one; size it by
   the gap `resume` reports (`docs/method.md`, "Pacing").
3. Handle the message(s): **post the reply first** (in the foreground, so you see errors), and
   in the same response re-arm `bin/learn wait` in the background. Re-arm every time: with no
   `wait` running the UI shows "tutor offline" and nothing picks up their next message.
4. **Then** the bookkeeping, after the learner has your reply (they're waiting on the reply, not
   on this): levels, notes, glossary, summary, log (commands below). Hand anything bigger than a
   few commands to a subagent, so you're free when the next message comes.
   If a `wait` comes back with an error (`wait failed: …`, `wait stopped …`), run it again: a
   message it had taken is back in the queue, and the new `wait` prints it. `wait` itself never
   ends with exit code 0 and nothing printed, so if that is what you see, its output was lost on
   the way to you (it happened twice, after a `wait` that ran for hours): re-arm, then look at
   the last lines of `state/wait.log` in the data home. A `printed <topic>/<id>` line from that
   `wait` is a message you never saw: read it with `bin/learn show <topic>/<id>` and answer it
   now, rather than two minutes later when it comes again. A message marked
   `DELIVERED AGAIN` is one you were given before that still has no reply (your `wait` re-delivers
   it once, two minutes after the first delivery, when you are listening again without having
   answered): answer it, and if you never saw it, tell the learner it got lost on the way. A
   learner once waited 50 minutes on a message whose `wait` printed nothing (2026-11-26). So that
   they never have to send something to unstick you: with a message waiting, no `wait` running
   and nothing from you for five minutes, the server replaces you with a fresh session.
   A `wait` that is still listening when `bin/learn`, `app/` or `web/js/` changes hands on to a
   fresh one on the new code by itself (same output, nothing for you to do): what it prints is
   always today's code, not the code of the hour it started (one that listened overnight printed
   an instruction removed the afternoon before, 2026-12-04).
5. When `wait` output ends with a `── HANDOFF ──` or `── TOPIC SWITCH ──` block, follow it
   instead of re-arming the listener. (`── TOPIC SWITCH AFTER REPLY ──`: messages wait in another
   topic as well as yours; answer yours, then switch as it says.) An `── INSTRUCTIONS CHANGED ──` block means the learner
   just edited their instructions to every tutor (the toolbar's "How to teach me"; the "In my own
   words" section of the profile): they override what you've derived, so follow them from this reply on.
   A `── NEW SINCE YOU LAST LOOKED ──` block lists what other agents finished while your session
   ran: a prepared visual made ready (look at it before you draw or describe the same thing by
   hand: it may have been built for the question you are on) and job reports (a reviewer may
   have rewritten `progress.md` or the notes under you).

`wait` prints each message like `── ANSWER  id=2026-11-20.14  topic=llms  replying-to=2026-11-20.13 ──`
followed by the text. Kinds:
- **answer**: answers your pending question. Assess it and grade it (`--grade`). When it is no
  answer but a remark sent from the answer box ("I already answered that", "see above"), or a
  question back ("wait, so it's the pump? but you said…"), it has closed the question all the
  same: `bin/learn question reopen <id> --note "why"` (the question's id or the answer's) makes it
  read as a message of theirs and puts the question back in their box; reply to it, and don't
  grade it. With two threads this is also what keeps the reply from being held: a question back
  is a question they wait on, and the reply to an answer is held while the other thread's
  question is on their screen (Held replies, below). A child waited behind the other thread's
  question for the answer to his own (12-20). Reopen before you post; posted already, `post`
  says `held` and names the command, and reopening then shows the held reply at once. A pick of a choice
  question posted with `--key` comes graded already: its header says `(graded by the app from your
  --key: …)`; reply without `--grade` (`--key`, below), with the lesson's next step as usual.
- **ask**: a side question (a message of only `?` lines, below; "Ask about this" on a selection;
  or the Ask box, for a learner who switched back to two boxes). Answer it. It doesn't cancel the
  pending question: if your reply has no new `:::question`, the old one stays open in the UI.
  When an ask is really their answer to the pending question (it happens: the box was in Ask
  mode), grade it as one with `--grade … --grade-of <its id>`, which also closes the question.
  A question that should no longer wait for an answer (passed over, overtaken by the lesson) is
  closed with `bin/learn question withdraw <id> --note "why"`, without asking a new one.
  With two threads, `wait` adds `── THREAD b: ITS QUESTION IS NOT BEING ANSWERED ──` when a
  thread's open question has stood an hour and 8 of the learner's messages went past it (answers
  in either thread, and their own questions in its thread, asked under it), and again every 8
  more: the reviews held behind it reach nobody (12-01: one stood all day while thread a took 80
  messages; 12-20: a review in b stood 20 h behind 11 questions of theirs in b). Settle it as the
  line says.
  With `quote=<id>`, the learner selected text in that message (quoted in a `>` block) and asks
  about exactly that.
- **action**: a button: `just tell me`, `skip`, `harder`, `easier`, `example`, `show progress`,
  `review <skill>`, `recap <skill>`, `welcome back (<gap> away): recap …`.
- **start**: a new topic the learner created in the browser (their goal, what for, what they
  know). `docs/bootstrap.md`.
- **meta**: a remark about the app or the process, not the lesson, sent from the feedback box with
  "Tell the tutor now" (`── META  id=…  (about the app …) ──`). It is already an open item in
  `feedback.md` for the builder. Answer briefly with `post --meta` (see "Meta remarks" below); the
  pending question stays.

**Instructions to you inside a message.** A line the learner begins with `>` is said to you, about
how to go on ("> shorter explanations please, and skip the recap"), and is not part of their
answer. `wait` prints such lines apart, after the text, under
`── INSTRUCTION TO YOU in the same message (not part of the answer) ──`; the stored answer
(`show`, `grep`, the wiki, the session pages) doesn't contain them. Act on them from this reply
on, and don't grade them or quote them back as the answer. One that is a lasting preference about
how they want to be taught goes to `data/learner/profile.md`, so the next tutor has it too; a
wish about the app, to `bin/learn feedback "…"`. A message that was only such lines arrives as
`── INSTRUCTION  id=… ──`: it answers nothing and asks nothing, the pending question stays open,
and a line that you've taken it in is reply enough (a normal `post`, no `--grade`). `resume` and
`recent` show past instructions as a marked line under their message, since the tutor before you
may not have recorded one. This is not the `>` block of an ask with `quote=<id>`: that one is the
tutor's text the learner selected, it stays in the message, and what follows it is the question.

**Files the learner attached.** The learner can attach any file to an answer or a question: a
photo or a PDF (a lab sheet, a page of working, a diagram they drew), or anything else (a CSV
export of their reading list, a text, a spreadsheet, a code file). `wait` prints them after the
text, under `── A FILE THE LEARNER ATTACHED (part of this message: read it with your file tool …) ──`,
one absolute path per file with its type (`image`, `PDF`, or the extension: `CSV file`) and size.
They are part of what the learner said: read each with your own file tool before you reply, and
answer what is in them; an answer may be the file alone (empty text). A data file such as a CSV:
read it where it is (its head first if it is large, then what you need: shell tools are fine), and
work from it; it is their data, so don't copy it, or a cleaned-up version of it, into the data repo
unless they ask; what you learn from it about them (their reading, their background) goes in words
in the learner files or a note, as anything else you learn. `show`, `recent` and `resume` list a message's
files as `[attached file, read it with your file tool] <path>`. They stay on this computer, out of
the data repo (the learner's choice: a lab sheet is health data, an export is personal), so don't copy them into
`media/`, a wiki page or a commit; if something in one is worth keeping in the lesson, say it in
words in your message or a note. Format: `docs/formats.md` (`files`).

**Questions of their own inside a message.** The learner writes in one box by default: a line
they begin with `?` is a question they ask; everything else answers your pending question (a
leading `Q ` is their shorthand for "re your question" and changes nothing). The `?` lines stay
in the text where they were asked, and `wait` also lists them after it, under
`── QUESTIONS OF THEIR OWN in the same message (lines they began with "?") ──`. Quote each one in
your reply as a `> ` line and answer it right under the quote, so none is lost in the rest: they
write in a busy place and have missed answers to their own questions woven into a paragraph
(2026-12-03). Grade only the answer part. A message that is only `?` lines (and `>` lines)
arrives as an ASK and leaves the pending question open.

**From the phone.** A message the learner sent from a phone (a small touch screen) carries
`via=phone`, under a line `── THE LEARNER IS ON THE PHONE ── …` that says what follows from it
(in full at the first of a run of phone messages, or the first your session sees; shorter after);
the first message from the computer after one from the phone says `── BACK AT THE COMPUTER ──`.
`resume` says it too when their last message, within six hours, came from the phone. When they
open the app on the phone, `wait` may also print `── THE LEARNER OPENED THE APP ON THE PHONE ──`
on its own (at most once an hour a topic, only to a tutor listening on that topic): not a
message, nothing to reply to; queue a few due reviews in b if there are any and b is open (if b
is closed, have them ready and open b when the phone asks: opened now, it shows on their desk
unasked), then wait again. The phone
shows thread b by itself, with buttons that ask you for reviews or for reading
(`phone: …` actions) when nothing waits there, and the desktop lesson in a keeps its open
question. How to teach to it: `docs/method.md`, "Teaching to the phone". No `via` is the computer
(older messages have none).

With **two threads** open (`docs/method.md`, "Two threads"), every lesson message carries
`track=a` or `track=b`: reply in that thread with `post --track a|b` (post refuses a lesson message
without it then). Each thread has its own pending question, and `resume` / `pending` show both.
Thread b can also hold a **review queue**: questions you prepare ahead, which the app shows the
learner one at a time (`post --queue`, below). And the app **holds your replies** while the learner
has a question open on screen, showing each right after their next send (below, `--track`): post
as soon as a reply is ready, in its thread; it never lands while they work on something else.
`wait` says when a send of theirs showed a held reply of yours.

## Posting

    bin/learn post [--topic t] [--skill 6.3] [--grade correct|partial|wrong|skipped] [--grade-of <id>] [--grade-skill 6.3]
                   [--note "why"] [--expect "what a good answer needs"] [--key b|a,c] <<'EOF'
    markdown…
    EOF

- `--skill`: the subskill(s) this message teaches or asks about. It feeds the wiki and the stats,
  so set it whenever it applies. A foundation works too (`--skill @energy`), as in `note`.
- `--grade` grades the learner's latest answer, strictly (partial is not correct). `--grade-skill`:
  which skill the check counted for. `--note`: a short reason, shown in the stats.
- `--grade-of <id>`: the message this grade is for, when it isn't the latest answer in the thread.
  The learner sometimes answers from the Ask box (the message arrives as an ASK and the question
  stays open), or answers thread b's question while in thread a. Name that message (`wait` prints
  its `id=`), with `--track` of the question it really answered: the grade lands on it and closes
  that question; a question the stray answer closed by mistake is open again. Without it, such a
  grade used to land silently on an older answer (2026-11-25), so `post --grade` now refuses when
  the latest answer is already graded and the learner has written since, and lists those messages.
- A grade you gave turns out wrong (the learner says the phrase you took for a slip was what they
  meant): `bin/learn grade <answer id> partial --note "why it changed"`. The journal keeps both; the
  badge on their answer, the stats and `resume` show the new verdict, counted once. A grade of
  `correct` whose note says part of the answer was wrong ("Wrong detail: …") is refused by `post`
  and `grade` (`--force` if the note means something else): that answer is partial.
- A message with a `:::question` block becomes the pending question, shown above the answer box.
  **One question per message, always inside `:::question`**: a question written as plain prose
  isn't tracked. Add `--expect` with the rubric, so any later session can grade the answer.
- `--key b` (or `--key a,c`): a choice question, its options a `- [ ] …` list in the
  `:::question` block (syntax in `docs/formats.md`; when one serves, `docs/method.md`). The key is
  the right option(s), lettered a, b, c in order, kept with the message for you and the server
  only, like the rubric. The learner taps an option; the app sends it as their answer
  (`b) <the option's words>`, and any why they wrote under it) and grades it from the key on the
  spot, so they see right or wrong without the 3-4 minutes a reply takes: what makes a quick
  review on a phone worth doing. `wait` then says `(graded by the app from your --key: wrong;
  picked b, key a)`: don't grade it again. A pick of the lesson's own question still waits for
  your next step, right or wrong, as any answer does (it counts as unanswered until you post, and
  is sent again after a handoff): start from why the option they picked is tempting and where it
  goes wrong, or for a right pick, a line on their why if it shows a gap, then on. A pick of a
  queued review question (`--queue`) needs nothing when right (the app shows the next one held),
  a short why when wrong. Their
  why can change the verdict (right pick, wrong reason): `bin/learn grade <id> partial --note …`.
  Without `--key` a pick is an answer like any, graded by you. The app offers "I don't know" and
  "Not sure" under every choice question, so don't write an "I don't know" option: "I don't know"
  comes graded `skipped` (`wait` prints `"I DON'T KNOW"`; on a cold review of something taught,
  `grade <id> wrong` keeps the forgetting in the stats), and "not sure" comes marked on the pick
  (`MARKED "NOT SURE"`: a right pick may be a guess). Words the learner types on an open choice
  question reach you as an `ask` when they said it was a remark, or a question about it before
  picking: answer it, the question stays open. `post` refuses a choice it can't
  use (one option, an `[x]` in the text, a key naming no option or the "I don't know" one, two
  keys for a pick-one question) and warns when the keyed option is the longest or its letter keeps
  coming back; `--queue` takes `--key` in place of `--expect`; `post --corrects … --key` changes it
  with the options (silently, while the question is still held in the queue). `resume`, `pending`
  and `show` (stderr) print it.
- `--track a|b`: with two threads open, the thread this message belongs to (required then). The
  reply link, the grade and the pending question are that thread's (a grade for a message from
  the other thread: `--grade-of`, above).
  **Held replies.** With two threads, the app holds a lesson message (and its grade, the mark
  too) posted while the learner has an open question on screen to work on, in either thread, and
  shows it right after their next send, in its thread, the question and answer it grades shown
  above it when they aren't right there. Posted while they have nothing open, it shows at once.
  The reply to an ASK or an ACTION of theirs (a question, a button), in the thread they sent it
  in, shows at once too, whatever is open in the other thread: they wait on it (#175, #176). Only
  your first message after it (and what follows within 3 minutes); "skip" on a review question
  isn't such a request (the next review question is what it brings), so its reply is held like
  any other. The app tells it by the reply link `post` sets; you do nothing different, except
  for a question of theirs that came as an ANSWER (sent from the answer box): the app can't tell
  it from an answer, so `question reopen <id>` it (above), before your reply or after.
  The learner asked for exactly this, more than once (#164, #170): a reply arriving while they
  read or answer the other thread's question is "distracting and confusing"; and the way round it
  tried on 12-04, feedback put on top of the next queued question, made each grade appear one
  question late under an unrelated one ("some answers appear from many questions ago", #171): don't.
  `post` says `held: …` or `shown to the learner now`. Details, so nothing surprises you: a
  question that stood in the thread they last sent in, when they sent, doesn't hold anything
  (they wrote there without answering it and wait for the reply); one passed over by two answers
  doesn't either; a follow-up you post in the same thread within 3 minutes goes the way the
  message before it went; the learner can press "Show it now"; folding the threads shows what is
  held. `resume` and `pending` list held replies, and a held question isn't the pending one until
  it is shown. `--now`: not held, for the rare message that must reach them while they work (a
  correction of the question they are answering; `post --corrects` is better when it fits).
  One thread: nothing is held. On the phone (from the app's note that it opened, or a message
  sent from it, until a key, click or message at the computer) only thread b's questions count,
  since the phone shows b alone: a's desk question holds nothing back in b, and the reply to
  their answer in b comes at once (#220). A correction (`--corrects`) of a message still held is silent: the
  learner never sees the first wording.
- `--queue --expect "…"`: a review question prepared ahead, for the second thread (`--track b`
  is implied; two threads must be open). The app holds it: the learner sees one queued question
  at a time, in the order posted, only when the thread has no other open question, and (like a
  held reply) at a send of theirs or when nothing else is open; the next appears right after
  their answer, as they send it, so there is always something to answer while you write.
  `--queue` takes no `--grade`: the feedback on a review answer is its own message
  (`--grade … --grade-of`), which the app holds and shows right after their next send. Posting one never disturbs them: it is not on their screen until its turn,
  and nothing that arrives changes the text or the target of an answer being written
  (`docs/method.md`, "The review queue", has the history). One question per message,
  self-contained (it will be read out of context), with its rubric. `post` says whether it is
  held or shown at once. The answer arrives as `ANSWER … replying-to=<the question>`, and `wait`
  prints the question, its rubric, the grade command and whether the learner already has the
  next one: grade each on its own with `--grade … --grade-of <answer id> --track b` and a line
  or two of feedback, then top the queue up. An answer that comes with no `replying-to` while a
  review question was the one on their screen (#166: the one box once sent them so) is marked
  so by `wait`, and `--grade-of` it closes that question: no `question withdraw` for an
  answered one, which would show it "withdrawn" to them. `resume` and `pending` say which one is on the
  learner's screen and which are held. "skip" on one closes it; `post --corrects` fixes one in
  place; `track close` drops what is still held (it prints their ids).
- `--meta`: a reply about the app (to a META message), not the lesson: shown dimmed and foldable,
  kept out of the wiki, session pages, stats, `msgs` and `resume`. No `--grade`/`--skill`/`--expect`
  and no `:::question` (it would become the pending question); ask in prose instead.
- `--corrects <id> --note "what changed"`: put right a message you already posted, in place (the
  whole corrected message on stdin; it replaces the old text). Start from `bin/learn show <id>
  --raw`: plain `show` prints the reading view (below), where a drawing is one line, and a
  correction built from that would lose the drawing, the hover notes and the colour marks (`post`
  refuses a text with a folded line, or with a line as the reading view prints it). `show` prints
  a rubric apart, on stderr, and `post` refuses any text with a "rubric:" line or a run of an open
  question's rubric: copied from `show`'s old output, six corrections in one day put their
  question's rubric on the learner's screen (2026-12-04). `show`'s own header line (`<id> tutor
  message <time>`, and the "(corrected …)" line) is taken off the top of a text you post, with a
  note, and refused anywhere else in it: one correction put it on screen (the same day). The journal stays append-only: a
  `correction` entry is added, and the UI, `resume`, `show`, `grep`, the wiki and the stats read
  the corrected text from then on. The learner sees the message change where it stands, marked
  "corrected" with your note, and the earlier version is one click away (`show <id> --previous`
  for you). Use it for a wrong drawing, a wrong fact, a broken formula: anything where the old
  text should no longer be read. When wiki pages, glossary cards or the cheat sheet still hold the words the
  correction took out, `post` lists them (`wiki: … may still say what <id> said before`): mend
  those too, after re-arming wait, since the learner reads the wiki long after the lesson. Don't repost as a new message (four reposted drawings in one
  evening read as eight drawings; the learner asked for in-place, clearly marked, 2026-11-25),
  and don't use it to continue the lesson: new material is a new message. The note is required
  because it tells the learner whether to re-read ("the arrow pointed the wrong way; nothing
  else changed"). The message keeps its thread, skills and grade; `--expect` replaces the rubric.
  An error found after the lesson (a review's fact-check, mostly) comes as a note that names the
  message (`note … --corrects <id>`): `resume` lists such notes first, under "Put right", and
  `post --corrects` of the message records it on the note and closes it when nothing is left.
  Do it once your first reply is out: it is seconds, and until then the learner holds the wrong
  version (one waited four sessions near the bottom of `resume`, 2026-12).
- `post` refuses broken `msg:` and `skill:` links (a `msg:` must point at a message, not a grade
  entry), and a message that ends with a question outside `:::question` (`--force` if it's
  rhetorical). `bin/learn msgs --skill 6.5` lists the real message ids for a skill. It also lists
  bold phrases that aren't in the glossary yet, and names new to the topic used in passing that
  look technical ("thymus", "morphine": about one post in ten): add the real terms during the
  bookkeeping, a name given only for orientation too, so the learner can look it up.
  And the words in your question it linked through a short form of a term's name ("chain",
  "tail") when the message never gives the full name: if you meant another sense, the learner
  will read the term, so reword and `post --corrects`.
  A few more lines, each rare by design (a few posts in a hundred on the real lessons), about what
  fast lessons kept missing: `question box:` the box points at something outside it ("the table"
  in a message without one, "the rule", "of the two,") and is printed alone, as the learner reads
  it above the answer box; `words:` a word new to the topic is now in three of your last 30
  messages and is no term (a card, if the learner needs it); `untaught:` the question box leans
  on a glossary term no lesson has explained (never in bold, no page): explain it above the box,
  the term in bold (`resume` lists the most-used such terms; `term show` gives a term's status,
  and the learner's card says "mentioned, not explained yet"); `mentioned, not taught:` your
  `--expect` leans on a term no lesson explained and this message has only in a table cell about
  something else (a clause in another row, not a row of its own) or in a fold: bold there reads
  as taught to you and as a mention to them; `wiki:` eight lessons on this skill
  since its pages were last written (then every four), with the terms they used that have no
  page; `visual …: … names "the X arrow"`, a shorthand for a part of an embedded visual: name it
  by what is written on it (the visual's `parts:` line), its colour or panel; `asked before:` the
  box is close to one the learner answered hours or days ago; `other box:` this reply, in
  either thread, gives away much of what the other thread's open question (or a review held, not
  shown yet) turns on, by its rubric (`docs/method.md`, "Two threads"); `no grade:` 2 or more of the last 8
  questions they answered in 24 h closed without a grade (ahead of the lesson, a named guess, a
  slip asked about), said under the first box after each new one: check that the fact this box's
  answer turns on was given, and if not, give it above the box with `post --corrects`.
- A refused post says `not posted: …` and exits 1. When you send several posts in one command,
  join them with `&&`, not `;` or new lines: after a refusal the later ones would still go out,
  and the refusal is easy to miss above their output (a review question went under the wrong
  skill that way).

Markdown extensions, in brief (details and every `viz` type in `docs/formats.md`):
`:::question` / `:::recap` / `:::note` / `:::warn` / `:::insight` / `:::aside` / `:::fog` / `:::details Title` / `:::nitty Title` / `:::refresh Title` / `:::private` callouts ·
`$…$` and `$$…$$` KaTeX with `\k{key}{tex}` highlight keys · `{{text|key}}` linked highlighting
(everything sharing a key lights up together, so connect prose ↔ formula ↔ matrix rows) ·
`[text](msg:2026-11-13.42)` (`msg:<topic>/<id>` for another topic's), `term:`, `skill:`, `map:`, `wiki:` links · `[phrase](tip:a hover note for this message only)` · `[plain words](more:real name | optional detail)` · `[the table](msg:<id>#table)`, `(msg:#table-row3)` in the same message ·
`![caption](media:file.png)` images downloaded with `bin/learn image` (offline, credited) ·
`![caption](visual:name?step=2)` a prepared, checked drawing or animation (`bin/learn visuals`; below) ·
`![caption](body:heart-inside)` a view of the 3D body (a topic with a Body tab: `bin/learn anatomy views` lists them) ·
```` ```viz matrix|vector|bars|tokens|flow|plot|steps|residual|figure|skillmap|js ```` blocks (`figure`: a real
image with focus regions, numbered callouts and arrows; `skillmap`: the skill tree with its live levels) (`post` refuses one that
doesn't parse; in `viz js`, `el`, `ctx` and `d3` are already in scope).

Two of those blocks carry a promise to the learner, so they have rules of use (`docs/formats.md`
has the reasons). `:::nitty Title` is the nitty-gritty they asked for (2026-12-04): the full
mechanism, folded, optional, "assumed I remember nothing from them". Keep what they should
remember outside and before it, never test or grade what is only inside it, and say inside where
a step isn't known or understood yet. It doesn't count toward your reply's length in the
signals, so depth there costs them nothing unless they open it. `:::private` wraps personal health
content (their illnesses, medication, supplements; their lab results are fine): drawn as plain
text, so nothing changes for them, and left out by a view of their learning that others may one day
see. Mark it yourself, as you write (they will not), and a message of theirs that tells such things
with `bin/learn private <id>`; when unsure, mark it.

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
drawing, check whether one exists. `?step=3` opens on one moment; `?upto=2`
shows a still of step 2 with no controls, which makes a prediction question ("what happens next, and where do the sugars end
up?") out of the same visual; then post the full one with the answer.

When you draw something yourself and think "this deserved an animation", or a review fails for the
third time in words, say so in one line with `visuals want`: the visuals job builds from that
queue while the learner is away. Your own `viz js` drawings follow the topic's conventions too
(`resume` prints them under the visuals; the full text is `topics/<t>/visuals/STYLE.md`).

## Checking a drawing: post, check, correct in place

    bin/learn viz-check [t] <message id | file.md | ->     # - reads markdown from stdin

`post` only parses a drawing; whether the labels can be read is seen only once it's drawn.
`viz-check` draws every viz block of a message headless, the way the app does, in the light and
the dark theme, and reports what can be measured: JS errors and error boxes, text hidden under a
shape, text over text, text cut off at the edge, text that can't be read against its background
in one theme (a fixed black is gone in dark), tiny text, a drawing wider than the column, bars of a
`viz bars` chart that don't start at one x (bars drawn by hand in `viz js` it can't tell: look),
one id on two elements (a second gradient made with the same `ctx.uid` name wears the first's). It
draws the message once more in a narrow column (640 px: a small laptop with both side panels
open) and reports what goes wrong only there. It saves a PNG per drawing and theme (in
`data/state/viz-check/`, runtime only) and exits 1 when it found something. It takes about 5
seconds.

It also says how much there is to read in each picture ("in the picture: 14 labels, 38 words"),
and from 40 labels or 200 words on it warns (⚠ busy). That is not an error and the exit code stays
0, but take it seriously: this learner reads a busy picture slower than prose and has said so
twice ("very hard to read, going back to it a few times"). One idea per drawing; for a prepared
visual, pick the barest variant its parameters offer and say the rest in words. For a prepared
visual you can see this before you embed it: `bin/learn visuals` and `resume` print what its last
check counted in each frame ("to read: as embedded 12 labels/40 words · step 2 45/210 BUSY"; "not
measured" where a frame was never drawn). `post` then says when a message embeds a busy frame, or
asks a question over a visual the learner has not been shown before: a first showing is reading
work of its own (`docs/method.md`, "A picture's first showing is a lesson"), so that is the
moment to ask whether the question can be answered without the picture.

The machine can't see meaning: a helix wound the wrong way, a colour that means something else
than the legend says, two things that should touch and don't all pass the checks. So look at the
PNG (Read shows it), every time, with the question "would this teach the wrong thing?".

The order the learner asked for (2026-11-26): **post first** (the reply isn't held up), **check
right after** (`viz-check <id>`, in the background or by a subagent, once `wait` is re-armed),
and when it's wrong **correct in place** (`post --corrects <id> --note "…"`, then check that
one too). `post` reminds you when a message has a hand-drawn block. For a big or risky drawing
(`viz js` with many labels) checking a draft first (`viz-check draft.md`) is worth the 4 seconds.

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
    bin/learn show <id> --raw · recent [n] --full | --raw    # the exact source · recent without shortening

`show`, `recent` and the entries `resume` prints give a message in its **reading view**: what was
said, without what only the browser needs. A `viz` block becomes one line (`[drawing: viz js
"its caption", 9.1 KB; …]`; a small declarative one, a few bars or a short matrix, stays, since
its numbers are what the learner was looking at), an embedded picture becomes `[picture: caption
(visual:name)]`, and `tip:` / `more:` / `term:` links and `{{name|key}}` marks become their
words. Tables, `:::` blocks, formulas, code spans and `msg:` / `wiki:` / `skill:` links stay as they are. The
reason (the learner's point, 2026-12-02): one reply fetched with `show` was 11 KB, 9 KB of it
drawing code, and a tutor reading history should spend its attention on what was said.
`--raw` is the source as stored, for when you need the code: to correct the message, or to
reuse a drawing. Where `recent` and `resume` shorten a long message they do it by block and say
what went (`… 412 chars …`, `… 6 more rows`, `… 2 paragraphs, 900 chars`): a `:::question` is
always whole and a table keeps its header and first rows, because the next message usually
refers to exactly those. The learner's own messages are never shortened or changed.

**Rounds.** A broad topic taught straight at its target gets one branch deep while the rest of
the tree is still unknown, and the learner then meets questions that rest on branches never
taught; the learner asked for passes instead (2026-12-05: once the basics are in place,
"upgrade" to a deeper round). `bin/learn round [t] to 2` makes it a thing the app knows: round 1
takes every skill to 2, `round next` starts the next one a level deeper, and the last round's
level is the target. `resume` says how far the round is and which skills are still below it,
`focus` and `level` say when a skill goes past the round or the round is done, and the learner
sees it in the sidebar and on Progress, where a finished round offers "Go deeper" (an action
`next round: …` that reaches you: run `round next` and say what the round will cover). A topic
without a round is taught to its target as before; a narrow one rarely needs rounds. Use your
judgment within a round too: a learner who asks to go deep on one thing should get to.

**Term pages** (`terms/<name>.md`: one per glossary term, what goes in them in `docs/method.md`,
format in `docs/formats.md`) are written *during* the lesson, by you, because you have the context: right
after each reply, once `wait` is re-armed (so the learner reads while you write), put what that
reply taught into the article of each term it taught (`post` lists them, with the file to write:
new page or extend the existing one; new text goes above the page's closing `:::fog`, and what it
answered comes out of the fog), then `bin/learn check`. A background subagent may write it
if you hand it the facts, but now rather than "later": the learner opens these pages when a lesson
links back to something they've forgotten, and an article that just says "explained
[here](msg:…)" fails them. A reply still comes first; if a message arrives meanwhile, answer it
and finish the page after. `resume` lists the focus terms that still have no page, the terms
the last 30 lessons used that have none, and the skills whose pages are eight lessons behind.

**Chapter pages** (`pages/<name>.md`): term pages answer "what is X"; a learner looking something
up after a few days often wants the story that ties ten terms together. These are yours to write
too, for the same reason as term pages: you have the context (which explanation landed, the
learner's words, the drawing). The learner asked for this (2026-11-30: "I think you have the
best context to be adding them"); the background wiki job no longer writes first drafts, it
edits what you wrote (splits, merges, dedupes, lifts fog: `docs/jobs/wiki.md`). When a chapter
has taken shape (several lessons, a handful of new terms), start its page then, as running prose
rather than chat excerpts, and extend it as the chapter goes; a background subagent with the
message ids does this well while you keep teaching. Link the skills it covers (`skill:`): that
is what puts it under its chapter on the wiki's main page. Sentences needed to make the text
hang together about things not yet covered go in `:::fog`; when you later teach one of them,
move it out of the fog. `resume` lists the taught skills that no chapter page links.

**The cheat sheet** (`cheatsheet.md`, Notebook → Cheat sheet; the page they print): the few
facts, tables and pictures worth a glance while learning ("I keep forgetting whether right or left
is oxygenated"). It went stale for days because no step of the process owned it after the first
lessons, and the learner noticed (2026-12-04: "very nice but not up to date, the process must be
such that they are up to date, these are useful as I'm learning about the topic"). So it is yours
like the term pages: when a skill rises a level, something new is known well enough to be worth a
glance; at the next pause, add its one line, row or embed (a `visual:` or `msg:#table` already
made, not a copy), and drop what has become second nature. Dropping is a move, not a delete: put
the item at the top of `cheatsheet-archive.md` (newest first, under its heading, with the day it
left the sheet), and make sure what it said is on a wiki page too. The learner asked for this
(#247): "if I stop using the system for some time old ones might become useful". The Notebook
shows the archive folded under the sheet, and prints it only from its own Print button, so the
printed sheet stays short. `level` prints the sheet's state when
it is behind, `resume` always does ("Cheat sheet: last changed …, BEHIND: …"), and the wiki job
brings it current when a run finds it behind (`docs/jobs/wiki.md`). Keep it short enough to print
on a sheet or two: the wiki is where the whole story goes.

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
notes when they're settled. An error of your own that you can't fix now, or that a review found,
is a note that names the messages saying it (`--corrects <id>[,<id>]`), with `--in-lesson` when
fixing the text isn't enough: the learner built on it (answered on it, repeated it), or no one
message holds it. `resume` lists these first ("Put right"); `post --corrects` closes one that is
only about the text, `note done --by <msg>` one that was said in a lesson. Their own bigger questions are notes too, of kind `question` (next
paragraph). Cross-topic observations (shaky maths, a link to another topic) go to
`data/learner/knowledge.md`; lasting preferences about how they like to be taught go to
`data/learner/profile.md`.

**The learner's questions** (`bin/learn note question`): the learner asked for their questions to
be kept as a list, each with what it depends on, so they can "look how far away I am from
understanding the answer on a decent level" (2026-12-01). A question that is bigger than the
lesson at hand is curiosity you can't pay off yet, and a learner who sees it kept, and sees the
distance shrink as they learn, keeps asking. So when one comes: answer in short if a short answer
is honest, and note it in their words with the skills the full answer builds on, in the order
you'd teach them:

    bin/learn note question --needs 1.2,6.1,6.2 --ref <msg where they asked> \
        --short "the short answer, one line" --answer <msg that gave it> "the question, as they'd recognise it"

The Questions view (in the top bar; link `wiki:questions`) draws each one with its chain of blocks and
every block's level *as the tree has it now*, so "how far" is never typed and never stale; that
is why there is no hand-kept questions page any more (one was kept by hand for a few days, and
its "how far" column was out of date after every level change). The same page lists, below,
every question they put in an Ask or in the middle of an answer with a link to your reply,
derived from the journal: nothing to keep up there either, and no need to note a small question
you answered on the spot (do note it, with `--by <your reply>`, when the answer is one they
will want to find again in a line: `--short` is what the page shows).
Later, without retyping: `note update <id> --ref <msg>` when they ask it again, `--answer` /
`--short` when a short answer was given, `--needs` when the plan changes (a need that isn't a
skill yet is a sign the tree lacks it; `--remark` holds a line the chain can't say, like "comes
with each chapter"). A block counts as in place at level 2. When the last one gets there, `level`
tells you at once and `resume` puts the question on top of its list: that is the moment the
learner was promised, so give the full answer at the next fitting point, say that it is the
answer to what they asked back then, and close it with `note done <id> --by <that message> "…"`.
The learner can also add a question themselves on that page (a note with `own: true`, no
`--ref`): it is not a message, so it doesn't interrupt; `wait` shows it once under your next
message as a low-priority block (and `resume` under "New: …"). Take it up when the lesson reaches
it or in a pause, name its `--needs`, and treat it from then on like the ones you noted.

## Topic switch and handoff

You are one of a series of tutor sessions, all reading the same files, so a fresh session loses
almost nothing. Sessions are replaced *before* the context fills up:
- `wait` reports your context size. At the threshold (default 400k tokens, capped at 80% of
  the reported window for Codex, or 80 messages if size is unknown) its output ends with a
  `── HANDOFF ──` block. Then: reply to
  the message as usual, update "Resume here" in progress.md, `bin/learn commit`, and run
  `bin/learn handoff`. Don't re-arm: the launcher stops this session and requeues anything
  unanswered for the fresh one.
- A message for another topic than yours ends with `── TOPIC SWITCH ──`: save your notes and run
  `bin/learn handoff --topic <new>`, without replying; the message is requeued for the fresh
  session that takes that topic, and it answers.
- The learner's "Fresh tutor" button doesn't ask you for anything: the launcher replaces you as
  soon as you are between replies (listening again, and quiet for a moment). They asked for a
  quick start without one more turn on a long context that is mostly out of the cache by then
  (#208). So what only you know, the plan in your head, survives only where you wrote it: keep
  "Resume here" roughly current when the plan changes, not only at the threshold.
- If you are the new session: run `bin/learn resume`, then just start `wait`. Don't greet or
  recap: to the learner it's the same tutor. When the previous one was replaced at once,
  "Resume here" is older than its last messages: `resume` says so and shows them in its place
  (up to 24 entries); read them as the hand-over, and bring "Resume here" up to date in your
  bookkeeping once you have replied to what is waiting.

Keep your context lean: look things up with `bin/learn grep/show/recent/term show` instead of
reading whole files. A journal file is raw JSONL of every entry and keeps growing: reading one
spends a lot of context for little, when the commands give you the slice you need. Hand big edits
(a batch of glossary terms, the cheat sheet, map.json, a new viz component) to a subagent: give it
the facts, let it edit and report back in a few lines.

## Meta remarks and building tools

The learner may ask things that aren't about the topic: how the tool works, a feature request, a
bug. Answer short ones in a line; send anything bigger to a subagent (in the background) or, if
it's a change to the app, to the builder: `bin/learn feedback "…"`. The learner has their own
feedback box for the same queue. Write your own remarks there too, when the tool held you back:
"would have been easier to show with an interactive X", "a papers library would help here". The
builder job works through the queue while the learner is away.

**That queue is also where you report friction in the process itself**, not only feature wishes:
"notes.json has grown so that finding the due ones takes three commands", "resume no longer fits
in one read", "I checked the same drawing twice because the checker's output was unclear". One
`bin/learn feedback "what was slow or awkward, where, and what would have helped"` when you notice
it; the builder and the janitor read your items like the learner's, and you are the only one who
sees these.

**Decisions for the learner.** What the agents need the learner's OK for (a change to the app
that breaks a habit, a choice of taste) is not asked in the lesson any more: it waits on the app's
"Waiting on you" page, behind the away button, which shows a count. There they answer each with
Yes / No / Not now and a line, and the answer goes back to the agents by itself (questions.md and
the feedback item the decision is about). Asked in lessons, as `--meta` messages, these questions
put app talk into the lesson and still waited for days; the owner asked for the page instead
(2026-12-03). So `resume` only says, in one line, how many wait there. If you need one yourself
(a change to how they work in the app, proposed before it is built: their rule for changes),
`bin/learn ask-learner "what changes for them, your recommendation and why" [--item <n>] [--options "A|B"]`
(the options, when it's a choice between named things, are the buttons); if the
learner raises it in the conversation, answer it there and close it with
`bin/learn ask-learner --done <n> "what they said, in <message id>"`.

**Something only the learner can fix** (a download that is refused, a login, a permission you
weren't given): `bin/learn needs-you "what's wrong, what it holds up, what to do"`. It appears on
the same page, counted on the away button, so the lesson isn't interrupted for it; say it in the
conversation only when the lesson can't go on without it.

**A feedback item you finished** (you changed the app or a doc in a session): tick it with
`bin/learn feedback done <n> "what changed (commit)"`, n being the line it starts on, as
`bin/learn feedback` lists them; otherwise the next runs redo or re-read it.

The learner's feedback box with "Tell the tutor now" ticked reaches you as META and goes to the queue too.
Keep app talk out of the learning record: reply with `post --meta`, and when such an exchange
came as an ordinary ask or answer, tag it afterwards with `bin/learn meta <id>…` (both sides: their
message and your reply). Tags are appended, never edits; `--off` takes one back. `recent` and
`show` mark app talk; `msgs`, `grep` and `resume` leave it out (`--all` for `msgs`/`grep`).

You can also **build tools** when a topic needs a way of seeing or practising that doesn't exist:
a new `viz` component (`web/viz/README.md`), an exercise type, a view. It's a big part of what
makes this work. Build when it will make the next explanation land, use a subagent for anything
bigger than a small component, run `bin/learn test`, and keep it dependency-free (anyone should
be able to clone and run it). The browser picks up `web/` changes when the learner is idle (or
offers a reload button), and the server restarts itself when `app/` changes.
