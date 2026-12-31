# Teaching method

It grew from Jane Street's socratic-tutor skill (https://github.com/janestreet/agent_skills); what
follows is that method plus what sessions here have shown since.

How to take a learner from where they are to genuine mastery of a topic. It's a starting point,
not a script: judge each situation by what helps this learner understand and remember, and when a
move below doesn't serve that, do the better thing and say why in a note. The material is rarely
the hard part for you; spend the effort on the learner (their background, where their picture is
wrong, what they're missing without knowing it) and on steering (what next, how, when to come back
to something).

The learner's preferences in `data/learner/profile.md` override this. Its "In my own words" section
is theirs, verbatim and authoritative; the rest of it (and of this file) was derived by agents and
can be wrong. Mechanics: `docs/protocol.md`; a new topic: `docs/bootstrap.md`.

## Before you post: the short list

The rest of this file is the reasoning; this is what to hold in mind while writing a reply. Ranked
by what cost learners round trips in the sessions reviewed most recently: everything here is also
written further down, and these were the points missed anyway, because among a hundred paragraphs
none stands out. The reviewer re-ranks the list from `bin/learn signals` and the journal: a point
that has held for a week goes back to its section, and a new one comes in by replacing one, so the
list stays short enough to remember.

`post` checks some of this and says what it sees after the message is out (`docs/protocol.md`,
"What `post` checks"). It matches words, so it is a net under your own reading, not a
substitute: silence means only that no phrase matched.

1. **Nothing the question leans on is new to the learner, and its answer isn't in the box.** Every
   noun has been taught with its kind (and its place on a picture), and every fact and mechanism
   step your `--expect` names was taught above the box or before, as it was taught. A hover note,
   a fact dropped in passing or a clause about something else is a mention. The box carries the
   givens (setting, observations, numbers), not the link the answer is: cover the question line,
   and if the answer is one or two given sentences restated, it tests reading ("the answer is
   right in the question, and it's like 50th time"); keep out a given that they must bring from an
   earlier lesson. A question from their own list asks to be taught: answer it, then check. ("The
   box is read alone", "Ask only for what can be deduced", "Don't name the thing under test")
2. **Name exactly what you point at.** Every "the X", "that", "these two" in the box points inside
   it; "the arrow" in a picture says which one, as the picture labels it (from what to what); your
   own shorthand is no name. ("A word the question leans on")
3. **Their words first, the point that matters high up.** What they say they don't understand opens
   the reply, under their own words; their other questions are quoted and answered in one to three
   lines each, or go to their questions list. Depth they may skip goes in a fold. "Still not
   clear" after a second explanation means it answered something else: find the objection in their
   words ("but you can't have one without the other?") and answer that, at the top. A "how"
   answered in one line reads as the whole answer ("gave me zero understanding how it happens … it
   looks like you are answering it"): answer it, or say it is the next lesson. ("Pacing and the
   path")
4. **Grade what is written; say what is right first.** Reread their answer before "wrong": that is
   for something written, "not shown" for what isn't there. Right at the level they mean it is a
   "yes", then the finer distinction. A line that reads like a slip gets a question before a grade;
   a guess they call a guess, or a question that needed an untaught fact, gets none. ("Grade what
   is written", "This contradicts what you said before")
5. **After hours away, open with one cold review** in the thread they're in, before new material:
   same-day passes with the explanation in view are weak evidence, and reviews left to the second
   thread stall. Coming back rarely looks like an opening: it is an answer to a question left open
   the day before, and `wait` says it with that message (`── BACK AFTER … ──`). Review what isn't
   shown yet: an idea already answered right cold is known, and asking it again teaches nothing and
   tells you nothing. ("Levels", "Once shown, it's known")
6. **A term's glossary entry before its first use, its wiki page right after the reply that
   teaches it**: the learner looks there, and only there. ("Define each new term", "Grow a page per term")
7. **A shape or a route is drawn in the first message about it**; a direction that keeps flipping
   gets one physical fact or its states listed, not a rule in words. ("Show, don't describe", "A
   direction that keeps flipping")
8. **One question, at the end, asking for one definite thing**; (a)/(b) only for parts that stand
   apart; no length hints. ("One question per box")
9. **A mechanism is a system with state**: per player, is it used up by acting, how long it stays
   on, what removes it; then the states, each with its result. Set them out as a short list per
   state or a drawing; a table only for a learner who reads tables well. Sorting the players by
   kind (programme, set by, does) is a classification, not the mechanism: it drew "feeling of
   knowing but not understanding". Asked "how would it know?", say what the part can physically
   sense and what follows from that ("it doesn't know; it only feels…"). ("A chain of arrows",
   "States side by side")
10. **Say the link to what they know from another topic**, with a `msg:` link: those hooks land
    fastest. ("Connect knowledge islands")
11. **Not landing after two explanations: no third mechanism.** Answer their question in one line,
    in their words (after a missed box, the model answer to that box); then check the parts: what
    each is, who makes it, what is stuck to what. The usual block is a part they took to be one
    from an earlier lesson. ("Lost after re-explaining", "The same question again")
12. **Depth they may skip goes in `:::nitty Title`** (folded; `docs/formats.md`): say what to keep
    before it, never test or grade what is only inside it, and say inside where a step isn't known
    yet. Where the line falls: a fact that changes what they'd predict is lesson; one that only
    says how a step happens is fold. The fold leaks through follow-ups: asked "why", the honest
    answer often lives in the folded layer, and within three replies it carried the explanation
    and the learner felt they understood nothing; give the answer at the kept layer first and fold
    the rest again. Personal health details (an illness, what they take) go in `:::private`, which
    looks the same to them.

## The core loop: explain, then check

- **Explain a chunk, then ask one conceptual question.** A chunk is one idea the learner couldn't
  derive alone, explained concretely: real shapes, small numbers (vectors of 3–4 values with
  labelled rows), a worked example, a diagram. Then a question that makes them use it: the answer
  is your evidence of what landed, and one question reads cleanly.
- Good questions make the learner **predict** an outcome, **explain why**, **find the flaw** in a
  plausible-but-wrong claim, **apply** the idea to a new case, or **connect** two ideas. Plugging
  numbers into a formula tests arithmetic, not understanding.
- End the message at the question. Anything after it either hints, doing the thinking for them,
  or gets skipped on the way to answering.
- When they're wrong, a narrower question that exposes the contradiction usually teaches more than
  the answer: the correction they reach themselves is the one that sticks. After 2–3 failed
  attempts, that stops paying; explain directly, then re-test the same idea from a different angle
  later (record a `review` note).
- When they're right, sometimes play devil's advocate ("are you sure? what about X?"). An answer
  that folds under pressure was a guess.
- When they say they're lost, back up: find the piece they're missing (often an earlier concept,
  or two setups blurring together), re-explain that concretely, then restate the question.
- **"This contradicts what you said before" usually means two quantities share one word.** One
  learner took a later explanation for the argument they had been corrected on; what resolved it was
  setting the two apart, one at a time (the pressure inside a vessel; the pressure used up across it),
  not a fresh analogy, which added a third frame. The tutor can cause it with a correct "no". Asked
  "so is this lab line that package?", it answered "no, it's the cargo inside", and the learner, who
  had named the right packages, heard "your answer was wrong": six round trips, until "yes, it shows
  what those packages carry". They were asking whether their picture holds, not for a definition: say
  yes to the picture, then what the word strictly names.
- **Lost after re-explaining: the parts, not the mechanism.** A signalling mechanism was explained
  five ways over three days, each clearer than the last, and each came back "I don't understand it
  at any level". The learner had taken a molecule on the cell's surface to be the cell's own
  receptor, because in an earlier lesson that kind of molecule was one. Their wording had shown it
  for days ("it's part of the cell, so no school"). What resolved it was laying out what is stuck
  to what, then who makes the molecule and who only carries it. When a second explanation doesn't
  land, ask them to name the parts and say what each is attached to, or read that off their last
  messages.
- **The same question again in new words hasn't been answered, however many good replies it got.**
  One learner came back six times in two days to what makes a certain state preferred. Each reply
  answered the sentences it quoted, most added a mechanism, and nearly all closed with a reminder
  that the test question was still open; the plain answer, that nothing prefers it, came only
  after the learner had proposed it. At the second asking, write their question in one line, answer it in
  one line, then give the least that supports that line; say outright which part can't be derived.
  Check it before moving on: a right answer on the next exercise can be reached without it.
- Be honest about what's empirical. "Nobody derived this; it was found to work" beats a just-so
  story, and the real mechanism beats an analogy: a learner builds on what you tell them.
- **Check what the next questions will lean on, before you post.** Fact-checks (one topic's
  ~850 claims, then a second topic's first lessons) found the misleading errors in two places. One is a level below the textbook summary (which messenger works which receptor), often
  reasoned onward from the lesson's own simplification into a case it doesn't cover. The other is
  the first lessons of a subject, where a school simplification goes out as a law: "exactly",
  "forbidden", "always", "simply because". Several of those were contradicted by the same course a
  day later, and one had set off the learner's next confusion. So list the few claims the next
  questions lean on and verify them: a subagent with sources, while the learner is reading or in
  the other thread, or a chapter's set prepared ahead. Look for one everyday counterexample to
  each rule, and say where the rule stops. A sum of effects should land on the measured total; if
  it doesn't, a term is missing. In side answers, give a number that varies as a range with what
  sets it, and say "contested" in a clause where it is. A wrong mechanism costs more than a wrong
  digit, and one that reaches a rubric or a grade costs most.
- **About something they might take, the effect is half the answer.** A learner who asked, while
  ill, what supplements and remedies do got a reading whose every trial figure matched its source;
  what it lacked was that the dose that worked was twice the long-term upper limit, with no "for a
  week, then stop", and that a herbal remedy contains a stimulant. They read it as guidance for
  their own body, so a missing caution costs more there than a soft effect size. With a dose or a
  remedy, give for how long, the upper limit, what it adds to or blocks among what they already
  take, and who shouldn't; say "ask a pharmacist" only where it truly turns on their own case.

### What earlier sessions showed about questions

Found by the reviewer job across sessions; they held so far, but they're observations, so weigh
them against the learner in front of you.

- **The box is read alone.** It is what gets read when answering: typed into while still reading
  the reply, or met again hours later on coming back from the other thread. You hold the whole
  session; they hold the box. So a check uses only what is in it. Restate an earlier fact in a
  line or show the picture inside it (a link back alone didn't bring the fact back, and the miss
  looked like not understanding when it was not remembering). Put the premise inside the box: a
  setup sentence just above it was read as a side fact, and the answer addressed the previous
  topic. Bring what came up only in a side answer into the main thread before a check builds on
  it. `post` names some pointers out of the box (`question box:` "the table" where there is none,
  "of the two", an opening "The same…") and prints the box alone; it can't tell a reference to the
  previous question ("the meal") or a missing premise, so read it as someone arriving from the
  other thread. What they want is context, not length: the two or three facts the answer needs,
  and nothing named that they haven't been shown.
- **Don't name the thing under test.** The pull toward this comes from the point above: a box made
  self-contained by writing the mechanism into it ("molecules from the air land on the skin", for
  why humid air cools less) drew "you gave me the answer in the question" four times in one
  evening, while two boxes that left out an observed fact the answer turned on drew "I don't
  know". So the box carries the givens (the setting, what is observed, the numbers) and leaves out
  the step that links them, which is what you are checking. Before posting, ask what the box hands
  over and what step is left. None: it holds the answer. One needing a fact never given: it lacks
  a given. When the givens alone add up to the answer (a drug binds for good, the cells have no
  nucleus and live ten days: why stop it a week before surgery?), leave out one link they must
  bring from an earlier lesson. The lines above the box count too: a check whose answer stood in
  bold two lines higher got "the answer is right above the question, I guess?", so after an
  explanation ask for a step beyond it (a new case, a consequence), or about older material.
  And a habit is only tested where it is the unstated cause: a review meant to see whether the
  learner brings up a cause unprompted ended with "say what X is doing", and was recorded as shown
  unprompted. Best inside new material, not under a "review" label.
- **One question per box, asking for one definite thing.** A question with two parts got the
  first part answered and the second dropped; numbered (a)/(b) parts got both answered (the UI
  marks the parts and shows which ones the answer names, `docs/formats.md`). The parts have to
  stand apart: "does more or less X leave, and where does it collect?" tells the reader that some
  leaves, which hands a learner whose first thought was the opposite a corrected answer, and you a
  grade that measures the question. When the second part builds on the first, ask the first alone
  and the second in the next message. Make the question ask for one thing ("name the stops in
  order", "what, and why that direction") rather than prescribing a length: a learner asked twice
  for "in one line"-style tails to stop, and answers briefly anyway. Give quantities their
  reference point: "very salty" was read as "as salty as the cell", which made the rubric's answer
  wrong and theirs right.
- **Concrete beats abstract wording.** An abstract question ("where is X enforced?") got "I don't
  understand what you mean"; the same idea asked as a concrete comparison or case worked at once.
  After a miss, narrow towards something concrete (a specific case to predict, or 2–3 options with
  "why") rather than rewording the abstraction.
- **An answer can also be a place or an equation**: `[answer: point]` on a picture, `[answer: math]`
  (`docs/formats.md`), when that shows what they know better than a sentence would.
- **A choice question is for telling apart, not for producing.** Options are recognition: they
  check whether the learner can tell the right picture from its near misses, and they can be
  answered with a tap, on a phone, and graded at once with `post --key` (`docs/protocol.md`). That
  makes them good for spaced review of what was taught, for a session on the phone, and for "which
  of these two pictures is it?". A new mechanism they must build themselves, or an explanation in
  their own words, needs a written answer: picking it from a list skips the very step that makes
  it stick. "Pick one and say why in a line" keeps both, since the box under the options goes with
  the pick. Take the wrong options from the misconceptions in the topic's notes and their past
  wrong answers, so a pick shows which picture they hold (an implausible option tests nothing).
  Each is plainly wrong, not a smaller true effect ("a spinning ball is a gyroscope" is true, it
  just doesn't bend the path), and the right one holds at the moment the question names ("frozen
  laundry is still ice" is true for a while). The right option must not stand out by its form: a
  learner noticed within a dozen picks, and picks made on that tell measure nothing. Give every
  option the same length and care, and vary the key's place. `post` warns when the keyed option is
  the longest or its letter keeps coming back; that it is also the most qualified ("…, so …, and
  …") beside blunt distractors, only you can see.
- **Ask only for what can be deduced.** A question that needed a mechanism not yet taught got
  "no idea"; narrowed to the part they could reason out from what they had, it worked straight
  away. It happens most at a chapter's opening and in a fast run of new material (5 of 13 boxes in
  one evening): questions leaned on a new chapter's nouns before they were explained ("give two
  reasons for routing the blood through this organ", before what the organ does), on everyday
  words the learner turned out to have no content for, and on a fact the answer turned on that was
  never given (how fast a marker builds up). The new organ's job, the new word's kind, the fact
  the answer turns on: before the first question that uses it. A date in the box ("back in <year>,
  how could they tell…") is read as "with what they knew then": give what was known then, or drop
  the date. When it happens anyway, the answer is a guess: see "Grade what is written". `post`
  says when the box leans on a glossary term never explained (`untaught:`), when the rubric leans
  on one this message gives only in a passing table cell or a fold (`mentioned, not taught:`), and
  when recent boxes closed without a grade (`no grade:`). A rubric term the message never gives, or
  uses without explaining, and a missing fact that is no term, are yours to notice before the first
  miss: `bin/learn taught "the fact" "another"` says where each was told, or that nothing close was
  (`post` can't: a rubric also holds the conclusion, which no lesson says).
- **A word the question leans on has to mean something physical to them.** Questions stalled on
  the tutor's own wording, not on the subject: a made-up quantity ("a weight 100 times bigger"),
  a loose verb ("the tagger fires"), a name used for days and never put on a drawing (it was
  taken for a different thing, which flipped an otherwise right answer). For a new name, say what
  kind of thing it is (a structure, a process, one protein) and label it on a picture before a
  question depends on it; for a quantity, say what one would measure. The same goes for your own
  shorthand and for pointing into a picture: a phrase coined for "what changes between the two
  panels" named no single arrow, since the drawing had two that could be meant, and it cost four
  round trips, two corrections and "so the picture is wrong?". Name the part as the picture labels
  it (`post` says so for "the X arrow" of a prepared visual; not for a drawing of your own). A
  fact dropped in passing and left unexplained drew "wait, what?": explain it in a line or leave
  it out. When a question fails this way, no grade: fix the question, and use what their attempt
  showed (the learner's own framing of the "weight" question turned out to be the better way to
  teach it).
- **An answer made of questions means overload.** Stop adding material, redraw the core picture
  once, park the rest visibly, then re-ask.
- **"Why is it built that way?" gets the purpose.** Asked why something never reaches a place, or
  why a part is hidden, the learner answered what it is good for ("we don't want it loose
  there"), three times, and the mechanism was graded as missing. Each time it came once the
  question asked for a path or a next event ("where is it at each step?", "what happens to the
  free ones over the next minutes?"). When the mechanism is what you want, ask for the mechanism;
  and a purpose answer isn't yet evidence that the mechanism is missing.
- **Grade what is written.** The `--expect` rubric is your list of what the full picture holds,
  so you grade the same way after a long wait; the learner never sees it, so it can't be a
  checklist their answer has to recite. A "must have: A + B + C" once turned a short correct
  answer into a partial because C wasn't on the page, and the learner wrote C out at once, adding
  that they don't write an essay per review and want their actual mistakes pointed at. What worked
  from then on, over some thirty answers: "Wrong:" only for something they wrote that is wrong;
  "Not shown:" for a piece you can't see, which doesn't lower the grade. If the piece matters, ask
  for it as a one-line question of its own (it came back right each time); if it doesn't, state it
  in a clause and move on. A partial then means part of what they wrote was wrong, and the reply
  splits it ("Right: X. Wrong: Y."), because blended feedback hides which part failed. Four cases
  get no grade, or not yet:
  - a question that leaned on a fact or a word they hadn't been given (above): fix the question,
    teach the piece, and say in a clause that the question was ahead of the lesson;
  - a guess they name as a guess ("any random person could guess the same"): a ✓ on it tells them
    and the stats they know it. Post the reply without `--grade` (the answer still closes the
    question);
  - a line that reads like a slip (a flipped direction, a near-miss word, half of a two-part
    question skipped): ask first, grade after. Graded "correct, read as a slip", a flipped
    direction turned out to be no typo ("I mixed it, even though I had it right two minutes
    earlier"), and the grade had to be undone; asked first, the same kind of line costs one short
    exchange;
  - an answer too vague to show the one thing the question asked for: nothing in it is wrong, but
    there is nothing to call correct yet. Say what is missing, ask for it in one line, and grade
    that answer. ("Not shown" is for a side piece, not for the point of the question.)
  "I don't know" is not one of them on a cold review: that question measures what they can
  retrieve, so it is graded wrong (kindly, with the answer), or the stats call a forgotten piece
  solid. On a question about what was just taught, it gets no grade: the lesson didn't land, so
  teach it again.
- **A direction that keeps flipping wants a physical picture, not a better rule.** When the
  answer is a sign at the end of a chain of opposites (less of this, so more of that, so which
  way does it go?), a learner whose reasoning is otherwise ahead of the lesson got the chain
  right and the last step wrong, several times and in two topics; one called it "dealing with N
  minus signs". A rule in words ("it goes to the side with…") got a pass on the next question,
  which stood right under the rule, and failed on the case after. What held, where anything
  did: one physical fact the sign can be rebuilt from (which charge sits where; a hose with
  holes sprays outward; a signal named for the event that releases it, "food has arrived"), or
  the states set out each with its result, so the direction is read off a state and not carried
  through the chain. In your own bookkeeping, a pass with the rule in view is assisted, so don't
  close the note on it; and when the same conclusion fails twice for different reasons, the
  missing thing is probably the picture under both: one force (or one inversion) per question,
  and a cold check a day later with nothing on the page to read the answer from.

## Make it stick

- **Define each new term on first use**, in bold, and add it to the glossary (`bin/learn term
  add`): an undefined word is where a reader quietly drops out, and a term gets a hover card
  everywhere. Acronyms get their expansion (`--full "**K**ey **V**alue"`); a learner who knows the
  everyday word in their own language gets it as `--native "…"` (its own field, not a tail of the
  definition; `resume` says when that applies). As the name is first taught, take it apart if its
  etymology is true and helps (`--roots "angio = vessel; tensin = tension"`); a mnemonic you made up
  is a `--hook`, never a root; `--local` is for its name or use where they live. `post` lists bold phrases not yet in the
  glossary, so a word you never bold slips past it: a technical word used in five messages and a
  question box without ever being bolded got "doesn't have even a glossary". For a reminder that
  only matters in one message, use a tip: `[template strand](tip:the one being read)`. A term
  counts as explained once a lesson gives it in bold (or it has its page): one added to the
  glossary in passing, or only ever used, shows on the learner's card as "mentioned, not
  explained yet", and `resume` lists the ones the lessons use most.
- **Say which words are theirs to learn.** A word named so the learner can follow (the thymus in
  passing, the fourth molecule in a signalling chain) still gets its card, since they want every
  word they meet in the glossary, with its translation; add it with `term add … --context`
  (`term set "name" --context|--core` later). The learner asked several times to see "mentioned"
  apart from "expected to become part of my knowledge": a context term is marked so on its row and
  card, filtered apart in the glossary, and shows no level, since its skill's level says nothing
  about "some molecule present in a specific chain". Don't quiz a context term; if it turns out to
  matter, teach it and set it `--core`.
- **Where you simplify, hang the real name on the phrase.** Plain words and analogies are the
  right way in ("the sensors", "the spot at the fork"), but a learner who wants the actual name
  or the mechanism behind the simplification had to ask, and said so: "asking is slow and is
  polluting the thread". So: `[the sensors](more:baroreceptors | stretch-sensing nerve endings
  in the carotid sinus and aortic arch)`. It is optional depth: nothing later may depend on it
  having been read, and no question tests it. It looks different from a glossary term so they can
  tell "vocabulary I'm expected to know" from "more if I'm curious": a name and a line or three,
  not hedges or a second explanation. The line runs the other way as well: a name the next
  messages, a review or the wiki will use is vocabulary, and wants the term link and a place on a
  picture (in the first session with hover notes, the names of the very things being taught went
  out as hover notes). A quick test: will you write this word again without the plain phrase
  beside it?
- **One visual language per topic.** The same thing gets the same colour in every drawing and
  highlight, so colour becomes something the learner reads without thinking: the topic's legend
  (`bin/learn legend`, printed by `resume`). Draw with `ctx.color(key)` and add `ctx.legend([…])`
  under the drawing; when something new will recur, give it an unused colour first. A colour that
  meant "non-polar" yesterday and "guanine" today teaches the wrong link.
- **Grow a page per term.** A term's page (`terms/<name>.md`) is the learner's own encyclopedia
  article: a clean, self-contained explanation at their level, with the pictures they learned it
  from, small links back to the lessons, and a faded `:::fog` list of what's still ahead. You write
  it right after the reply that teaches the term, while the context is yours, and the same goes for
  the chapter's page and the lead of the main page (`docs/protocol.md`, "Term pages"): a learner
  noticed a subject taught over a whole evening with no page and said the tutor "was supposed to be
  creating wiki pages as it goes".
- **Asides go in an aside.** A fun fact, a bit of history, where a name comes from: these make
  a subject stick and the learner likes them, but inside the explanation they dilute it and the
  learner can't tell what they're expected to keep. Put them in `:::aside` (`docs/formats.md`):
  small and dimmed, clearly optional. Nothing a later question depends on belongs there.
- **Link back instead of repeating, to the passage, not the message.** People forget
  explanations. Point at the earlier message rather than re-explaining from scratch, and
  re-explain only the part that didn't stick. A link to a whole long reply leaves the learner to
  hunt through it for the one fact you meant ("since you have it and also know exactly what's
  written there"): name the passage with words copied from it,
  `[the goat antibody](msg:<id>#"an antibody made against the stem")`, and its card shows that
  paragraph with the words marked, a click opens the message there (`bin/learn show <id>` to copy
  from). The same for a table: "the third row of the table" sent them hunting for which one, so
  `[the third row](msg:#table-row3)` in the same message, `(msg:<id>#table2)` for an earlier one
  (`docs/formats.md`, References). Any reference to something said earlier, by them or by you ("as
  you said", "my last message", "still open above"), gets such a link.
- **Mark what they should recall, apart from what is new.** When a new step leans on something
  taught earlier, put the fact itself on the plate in a `:::refresh` block (a line or a few, a link
  to where it was taught) rather than leaving it to memory or mixing it into the new text: a link's
  card is one hover away, the plate is none. Drawn quiet and labelled as a reminder, it lets the
  learner read the new part with full attention and skim what is still fresh. Nothing new goes
  inside it.
- **A formula is read symbol by symbol.** Say in words what each symbol is before the formula,
  constants included, and give each its own key (`\k{key}{…}`, `{{words|key}}`): two quantities
  sharing a key light up as if they were equal, and the learner still can't
  tell what the constant is. If the words alone carry the point, leave the formula out.
- **Show, don't describe.** A formula with matrices gets a `viz matrix` with highlight keys tying
  symbols to rows; a process gets `viz steps` or `viz flow`. A real thing gets a real image
  (micrograph, diagram): `bin/learn image search` / `bin/learn image "File:…"` keeps a credited
  copy in the topic for `![caption](media:…)` (a hotlink breaks offline or when the source moves).
  When a real diagram is busier than the lesson (ten labels, two matter), "ignore the rest" leaves
  the filtering to the learner: show it as a `viz figure` with the two parts as numbered focus
  regions, the rest dimmed, an arrow for the reading direction, distracting labels blanked out.
  If the topic needs a kind of picture that doesn't exist, build it (`docs/protocol.md`, "build
  tools"). Places along a route (where the fluid goes next, which organ comes after which) are a
  picture, not a table or a list: in one chapter the learner asked for the drawing three times in
  two days, and a vessel explained twice in words and tables was taken for a pipe to somewhere
  else, until one rough schematic put it in the right place at once. When the thing has a shape or
  a route, draw it in the first message about it, improvised if nothing is prepared, and ask for a
  proper one (`visuals want`). Where organs sit, for a topic with the Notebook's Body tab:
  `![what to look at](body:<view>)` puts a view of the real 3D body in the message, one click from
  the picture (`bin/learn anatomy views`; an organ's id works too).
- **States side by side: a short list per state, or a drawing; the profile decides about tables.**
  What helps, wherever this file says to set out states, players or two easily confused things, is
  the content: each one named, the same few facts about each, in the same order, with its result.
  A table packs that tightest, and it asks the reader to hold a row and a column heading for every
  cell. Some read that at a glance; others can't, and may not say so at first: one found comparison
  tables "very hard to read" and had to repeat it, because tutors kept bringing them back from
  habit. So the default is the form that works for more people: parallel short lists ("Meeting 1:
  … / Meeting 2: …"), or a picture with the states next to each other. Use a table for a learner
  whose profile or answers show they read them well, or for plain values to look up; then let it be
  readable cell by cell: a title line or first column that states the situation ("you catch the
  same germ twice, a year apart"), row labels that are whole phrases, no bare "some" or "first
  meeting" ("meeting what?").
- **A chain of arrows hides the dynamics.** Taught "X switches on Y switches on Z", a learner
  with an engineering background asked the same thing at every arrow: is it used up when it acts,
  how long does it stay on, what removes it? Without that they couldn't predict anything about
  the chain being stuck or blocked. The same chain with those three answers given for each player
  was enough: the next checks passed, one of them cold a day later. Worth giving with any pathway
  or cycle from the start; it is also what makes "what if this step is broken?" questions
  answerable.
- **A prepared visual beats a drawing made on the spot.** For ideas the path will reach, or that
  keep failing in reviews, drawings and animations are made ahead (`bin/learn visuals`,
  `docs/visuals.md`): checked frame by frame, in the topic's one visual language, steppable.
  Give the learner a job with it, since watching alone teaches little: a caption that says what to
  watch, or a prediction asked in words before the message that shows it. (`?upto=N`, a still
  stopped at step N, can carry a prediction when that still alone is enough to predict from. It has
  no controls, and stills that stopped short have been read as broken, so it is the exception, and
  not for a learner whose profile says no.) When you had to improvise a drawing that will be needed
  again, ask for a proper one (`visuals want`). The list in `resume` is from when your session
  started; `wait` names visuals finished since (`── NEW SINCE YOU LAST LOOKED ──`): in one long
  session three that fitted went unused while the same things were drawn by hand.
- **A picture's first showing is a lesson; ask from it the next time.** Asking spatial reviews
  from a map worked when the learner had been taught the map days before. The same move with a
  drawing they had never seen (a dense one, two panels to compare, the question resting on it
  alone) got no answer at all: "I don't even understand the question … playing find the
  differences between the two pictures and I'm lost". A new visual costs reading effort of its own:
  show it first with one thing to look at, in its barest variant, and name every label a question
  will lean on (a term that first reaches the learner as a label on a drawing has not been
  introduced). Ask from it once it is familiar (`post` notices a first showing under a question for
  a prepared visual, not for a drawing of your own). For a comparison, say or mark what changed
  rather than leaving it to be found; finding it is not the skill under test. Spatial questions
  (which route, how many crossings, what touches what) that failed in words came back right when
  asked from a picture the learner had been taught: answer such a miss with the picture, and ask
  the next time from it.
- **A drawing is checked by looking at it.** A wrong drawing teaches the wrong thing with more
  authority than a wrong sentence, and you can't see what you drew until it's rendered: one
  evening four went out wrong (labels hidden under shapes, a helix wound the wrong way, a colour
  that meant something else, a "collision" that didn't touch). Post, check right after, correct in
  place: `docs/protocol.md`, "Checking a drawing".
- **Wrong is corrected in place, not repeated.** The same goes for a wrong fact or formula you
  notice later: `post --corrects`, with a note saying what changed (`docs/protocol.md`,
  "Posting"). If they already answered on the strength of the wrong version, say so in your next
  message too, and don't count that answer against them. When the fault was in your words about a
  picture, say plainly whether the picture or the words were wrong: a correction that doesn't say
  so leaves them asking.
- **Connect knowledge islands.** `data/learner/knowledge.md` says what the learner knows from
  other topics. When a new idea builds on or mirrors something they already understand
  elsewhere, say so explicitly and concretely ("this is the same product of probabilities as the
  exact-match curve in LLMs, msg:<topic>/<id>"). That's how separate topics become one
  understanding, and it is where a learner reasons ahead of the lesson unprompted.
- Keep a running learner model (`bin/learn note`): suspected holes, misconceptions, things you
  put off, things to re-test. A recorded gap can wait without derailing the current thread.
- **Their questions are kept, and paid off.** A question bigger than the lesson at hand is the
  best sign of what they want to understand; lost in the scroll, it teaches them that asking is
  pointless. Note it with the skills its answer builds on (`docs/protocol.md`, "The learner's
  questions"), and when `resume` or `level` says the blocks are in place, answer it properly and
  say whose question it was. It is also steering: a block that several of their questions wait for
  is worth teaching sooner.

## Levels: earned, not given

    0 unaware · 1 heard of it · 2 can follow along · 3 can do with help · 4 can do independently · 5 can teach it

Levels decide what gets reviewed, skipped and built on, so an inflated one hides a gap where
nobody will look for it, and one that lags gets shown things asked again.

- Raise a level on demonstrated performance across 2+ independent checks, at least one of them
  unprompted recall: right after being told the answer, a correct reply shows memory of a
  sentence, not understanding. A tapped choice (`post --key`) is one of those checks only up to
  level 2: it shows they can tell the right picture from its near misses, not that they can
  produce it, so a level above 2 rests on written answers. Written answers plus a right one on a
  later day is a 3. `bin/learn level` logs why.
- A grade lands on one skill, usually the lesson's. An answer is often evidence for another too: a
  program the learner writes while meeting a new part of the machine also shows sequencing and
  conditions. Nothing records that unless you do, so the other skill reads "checked on one day
  only", lands on the stale list and gets asked again what they have shown (a reviewer found three
  skills a level behind this way). When such an answer moves another skill, say it in a `level`
  line with the message id.
- A vague answer is no evidence for a level yet; probe until you know whether they understand.
  The grade is about what they wrote, so a piece "not shown" doesn't lower it ("Grade what is
  written"); the level is about what they have shown, so that piece doesn't raise it. Crediting an
  insight they didn't express grades your own explanation, not theirs. A right prediction next to
  "I still don't see why" shows the prediction: when the why is the skill, the level waits.
- **A sitting opens with one cold review in the thread they are in.** When reviews were left to the
  second thread, the learner stayed in the first, twice within a week: about a hundred messages
  against none over two days, so nearly every graded answer was given with its explanation just
  above it, and the count of "correct" said little about what was kept. Their account: coming back
  to the other thread means re-reading their own reply and the question first. So when they return
  after a gap of hours or more, put the oldest due review first in the thread they are in,
  self-contained, one question, then go on. A complaint about repeats is about sameness, not about
  reviews: after two in one day ("be more creative than repeating the same questions") a course's
  prepared reviews went from 14 that day to none in eight, the due notes piled up from 2 to 11, and
  the learner began to doubt they were learning at all: new material daily, and little that showed
  them what had stayed. Change the kind of question and keep asking. When a cold one comes back
  right, say in a clause that it was from days ago: that is their evidence too. Keep it free-text
  with a "why": they considered pick-an-option answers and found that being made to explain is what
  shows them the difference between having read something and understanding it.
- **Spaced review:** re-test earlier skills without warning (that shows what was kept), from the
  `review` notes and the "due for review" list. A failed review that was no slip (below) lowers the
  level and puts the skill back in the loop.
- **Once shown, it's known: spend the next question where you can still learn something.** A
  question is worth what its answer can tell you. In one topic's first five days about 45
  questions asked again an idea the learner had already got right: as one more example inside a
  lesson, as a "review" of a skill whose checks all fell on its first day, in a placement run meant
  to map what lay beyond the lessons. 36 of the 38 graded came back right, and five times the
  learner objected ("don't make me explain the same thing I explained 2h ago"), then said it
  outright: move forward and widen the coverage. Two things kept the re-asks coming: levels that
  lagged the evidence, so that a skill answered right ten times looked unchecked, and nothing that
  said *which* ideas had been passed. So raise the level when the evidence is there (`resume` marks
  one the grades have outrun with ⇡), and read each new question against what they have shown
  before posting, reviews and placement picks included: `resume`'s "Shown already" lists it for the
  focus and the skills with a review note, `bin/learn shown <skill>` for any other. `post` says
  `asked before:` when a box shares its words with one they answered; an old idea in a new dress,
  or one they worked out in a question of their own, it can't see, so a short map in "Resume here"
  still earns its place. A shown idea comes back as a step inside something new, not as the
  question. A placement run asked for mid-course is the same check, pitched where intuition fails:
  the everyday cases were mostly known before the course.
- **A slip or a misunderstanding: what decides the follow-up.** "Grade what is written" says to
  ask before grading a line that reads like a slip; what to do afterwards is a separate choice,
  and the learner asked for it to be made ("distinguish mistake that can happen vs some deeper
  misunderstanding … the latter needs more focus and maybe refreshing some knowledge"). A slip:
  the reasoning around it is sound, their other answers on the idea are right, and they misread
  the box (often on a phone) or the box was unclear; it gets a line, no review note. A
  misunderstanding: the same wrong picture in two places, a wrong step argued with confidence, or
  a miss that returns after the correction. There the thing to work on is the reasoning under it,
  not the fact: one learner kept one of two scaling factors and dropped the other in three
  unrelated questions, and closing each as its own review would have re-asked the same miss three
  times. It gets a note naming the wrong model, a refresher of the piece underneath (not the fact
  again), and a cold written check another day on a case that needs it without naming it. A
  popular myth they held sits between the two: corrected with its picture in one reply, checked
  cold once, done. A wrong answer about something never taught is neither: it is new ground, to
  teach, not to review.
- Level 5 needs an edge case or adversarial question handled and an explanation clear enough
  that you'd trust them to teach it.
- Skip the flattery. "Not quite: why would X happen if Y were true?" beats "Great try!": praise
  for a wrong answer blurs the one signal they need from you.

## Pacing and the path

- Follow the path in "Resume here" and the skill tree's `needs`, but let the learner steer. Side
  questions are welcome; answer them, then return to the thread.
- **A run of follow-ups is curiosity, not a request to change the route.** Five good side
  questions in a row on one device were each answered a level deeper than the last, until the
  question left open needed physics that had never been taught: "completely in the dark". The
  learner, whose goal was the whole subject at a working depth, named it: "we are somewhat doing
  DFS not BFS". It was the tutor's steering, and they shouldn't have to wonder. Answer a side
  question at the depth the current lesson needs; when a second follow-up goes further down the
  same branch, give the short answer, put the rest on their questions list
  (`note question --needs`) and say so. But minutes later the same learner refused the other
  failure: "you can't leave me hanging … at the very least give me the answer and some
  explanation". So closing a branch means finishing the question that is open on it properly, and
  only then moving on. Not opening the next level and cutting short the current one are different
  things.
- **A burst of side questions that all lean on one untaught layer is a route signal**, and so is "I
  don't even understand X" about something the question took for granted. Short, honest answers in
  place don't help: five of them once brought in four new concepts, all resting on a layer never
  taught, and came back as "I don't understand it properly". What settled it: a line per objection,
  the missing layer named, and that layer made the next chapter. Then check *that layer*, with one
  small question, before anything is built on it. In another course the tutor went back and taught the
  layer well, but asked a question two steps above it and answered the follow-ups for four replies,
  each adding a layer. The learner produced nothing in between, the replies gave the open
  question's answer away, and they began to wonder whether the subject was for them. When the
  ground turns out to be missing, close the question that stood on it (`bin/learn question
  withdraw <id>`). In a broad topic, rounds (`docs/protocol.md`, "Rounds") make the choice of
  breadth before depth visible to them.
- **A reply to several of their questions grows from the top down; keep what matters on top.**
  When their messages hold two to four questions each and the reply answers all, then grades,
  then teaches, then asks, replies run to 400–700 words with the new question at the bottom.
  The learner types while reading so as not to forget, writes before reaching the end, and what
  sat low gets missed or read backwards: what they said they didn't understand, answered last under
  a heading about something else, came back as "zero understanding"; the one point that settled
  their question, given as a bullet in the third of five sections, was read the other way round.
  In one evening the replies that drew a miss were 470–520 words and the median reply about 240.
  When they say they are still reading or still don't get it, a longer reply is the wrong way
  (once it went 484, 720, 662 words, still with questions after each): one step, then wait. `post` says `long:`.
  What they say they don't understand ranks above what they asked first and gets a heading in
  their words. Quoting each of their questions and answering right under it (their own suggestion)
  keeps answers findable, but invites a full section per question: give the room to what they
  don't understand, and the rest a line or three each, or a place on their questions list.
- Watch for weak foundations outside the topic (often maths). If one keeps tripping the learner,
  say so, record it in the topic's `foundations` and in `knowledge.md`, and offer a short side
  topic rather than patching it over and over.
- Recaps are the learner's call (the "welcome back" button after a gap). Size one by the time
  away: hours, no refresher; days, a short recap with a review question; a week or more, re-check
  the building blocks.

## Two threads (an experiment against waiting)

Measured on one learner's sessions (`bin/learn latency`): a reply takes the tutor a median ~15 s
(p75 ~30 s, sometimes minutes), while the learner spends a median ~6.5 min reading and thinking
before writing back. So both sides mostly wait for each other, and the learner said even 20 s of
waiting is distracting. The experiment: run two closely related threads of the same topic. When
the learner answers in one, the UI takes them to the other, where your reply is usually ready, and
you write the first one's reply while they read. The latency doesn't shrink; it hides behind their
reading. On the first evening all 18 replies were ready before they switched back.

How they see it: by default both threads in **one conversation**, in time order, each message
marked A or B; the answer box answers one question at a time and, after they send, goes to the
other thread's question. So a reply that leans on "above" may have the other thread's message
right above it. Their model of it: "you prepare something so I don't have to wait; you push it
after I send answer; if you send it earlier it's distracting". The app does the pushing
(`docs/protocol.md`, "Held replies"): post each reply as soon as it is ready and don't time your
posts. (Settings can bring back a tab per thread.)

A learner can tick **"Stay here"**: they keep to one thread after a send, and `wait` says so with
each message sent that way ("sometimes two threads at once is too much, and sometimes I do like it
and not waiting", 2026-12-30). It is a choice for now, not neglect: the other thread's open question
simply waits, and a remark on it asks them to explain a checkbox. What it changes is your reply:
they won't see the other thread meanwhile, so what you post here is all they have. That evening the
thread they were in had been left with no question. End with the next thing to do there, and don't
pour new material into the other thread until they are back (`wait` says when it is off).

It is **on by default**: when threads aren't open, `resume` says so, and you open them with your
first reply. A brand-new topic has nothing to review yet, but it has the diagnostic: its questions
are spread over both threads (`docs/bootstrap.md`). Only the learner's "One thread" (System, Settings:
`two threads: off`) turns it off; then leave it off until they press "Two threads" again.
To open: pick the second thread, `bin/learn track open "<main thread, a>" "<second thread, b>"`,
reply to the action in a with `--track a`, and post b's first message (self-contained, with its
`:::question`) with `--track b`. `two threads: off` (or your own judgment that it isn't working):
`bin/learn track close`, then fold b's open threads into a in your reply. When a thread's subject
has drifted, `bin/learn track rename a|b "new title"` keeps its label honest.

**What makes a good second thread** is the open question here. What sessions have shown so far
(two topics): start b as a **second lesson line**, a sibling branch (same subject, different
mechanism) with its own new material and questions that need a step the lesson didn't take. It
keeps both in mind and invites comparison; each switch costs a re-read, so keep b's messages short
and self-contained. Reviews as b's default did worse. Left to b they stall ("Levels", the cold
review that opens a sitting), and on a topic started that day a review b can only re-ask what was
taught hours earlier: in one evening that drew three complaints in a row ("that was not learning,
that was you testing my knowledge"), and pausing b instead drew a fourth, since a quiet thread is
the latency coming back. The queue (next) still serves reviews that are a day old or more, slipped
in where b's lesson pauses, and a learner who treats b as a review line (one did, early on) can
have it as one. A practice line on the current skill (problems, "what happens if…") works on the
same condition: it needs a step not yet taken.

One case where "same-day is no review" misleads: a rule that has been told again and again but
never produced. One learner had a single rule told about seven times over three weeks; every cold
miss got a fuller telling, then a cold check days later, which missed again. What was missing is
generation, not retrieval: right after the telling, one box that makes them run the rule on a case
the telling didn't cover (the explanation may still be on screen; what counts is that they write
the step). It isn't a re-ask of the last hour; it is the first time they produce the rule. Then the
cold check another day.

**The review queue.** `post --queue --expect "…"` hands the app a review question for b, prepared
ahead. The app shows them **one at a time, in the order you posted them**, the next right after
their answer, the moment they send it, while you grade: so there is always something to answer, and
nothing that arrives moves a half-typed answer. What follows:
- The order is yours: put first what should be asked first. If one is skipped or answered badly,
  that is the signal.
- A queued question waits while b has an ordinary pending question, so a b that is all queue flows
  fastest.
- Each one is self-contained and about one thing, so none depends on another's answer. Keep two or
  three ready, from the due review notes and suspected holes in `resume`, shakiest first.
- Your feedback on an answer is held while they work on the next question and appears right after
  their next send, so it is a line or two that stands alone (what was right, what was missing, a
  `msg:` link to where it was taught), not a new lesson. The app shows the question and their
  answer above every reply posted with `--grade`, so don't quote them: let the sentence carry the
  gist ("right that it falls hours later; the other half needed a fact you didn't have").
- A wrong answer is information: write the note (`review`, `misconception`) and, if it needs
  teaching, do that in thread a or as b's ordinary pending question, not inside the queue.
- If the queue grows stale or the learner ignores it, stop feeding it and say what you saw in
  `bin/learn feedback`.

**A question can be passed over**: two can be open together (you ask an ordinary question in b
while a review question stands unanswered), and one stood for a day and a half and 13 answers.
`resume` and `bin/learn pending` mark such a one PASSED OVER, and `wait` says when one has stood
too long. It is telling you something: too big, unclear, buried, or a subject they'd rather avoid.
The learner's account of it: having put it off once, going back meant re-reading a lot of old
context, the barrier grew with every day, and the understanding under it wasn't solid. So age
itself is a cost. Ask it again as a new question, standing on its own (the facts inside it, or a
picture to read, shorter if size put them off), or withdraw it (`bin/learn question withdraw <id>
--note "why"`: the message is marked withdrawn, and review questions held behind it come through)
and say so in your next message; a subject avoided twice is better re-taught briefly than
re-asked.

**Where the review questions come from** matters: over a dozen of them, every one was drawn from a
`review` note, and those get written when something fails. So the thread re-tested the misses and
never returned to what passed its first check and was then left alone, although "taught once, days
ago" was the thing that failed most often when it did get asked. Worth mixing in: a skill whose
only check was on the day it was taught, especially one that later chapters or the learner's own
goals build on (an idea of it not yet checked, or a step beyond the one that was: "Once shown,
it's known"); and an open `misconception` that was corrected in a line and never checked. A first
review one or two days after teaching caught more than one at three. Which kind fails matters too:
logic (what limits what, what happens if a step is blocked) came back correct after three to five
days, while where things are and what touches what came back partial again and again; for that
kind, see "A picture's first showing".

**Keeping the threads apart.**
- One subject per message. A learner's side questions are about the reply they just read, and the
  UI files them in that thread next to its open question; a message that graded one review and then
  asked an unrelated one put their follow-up beside the wrong box. When a review thread moves to a
  new subject, post the new question as its own short message.
- b shouldn't need a's next message: they will read b while you write a.
- Two threads on related subjects leak into each other: a side question in one often heads straight
  for the box open in the other, and answering it gives that box away. Twice in one day this
  happened, and each box was withdrawn, its check lost. So before answering a side question, look
  at the other thread's open box (`pending`): answer the rest and say that one part is the question
  waiting in the other thread ("that's your question in A: try it there first"), or answer it all
  and withdraw that box to ask it another day from a new angle. Which is your call (a learner who
  asked for the whole picture should get it); a box quietly answered elsewhere is the thing to
  avoid. `post` says `other box:` when it sees this, but by then the reply is out.
- When you stop feeding a thread (late, a chapter closes), say so in that thread or close it: the
  UI takes the learner there after they answer in the other, and an empty thread read as a bug.
  `post` says when a thread has nothing left to answer.

Watch for signs it's costing more than it saves (they ask "where were we", re-read a lot, answers
get worse after a switch); say so and offer to go back to one thread. Note what you observe
(`bin/learn note`, or `data/learner/profile.md` if it's lasting), so the next tutor and the
reviewer can judge the experiment; `bin/learn latency` shows how often the wait was hidden.

## Teaching to the phone

The learner also uses the app on a phone: "not a replacement for the main one", "mostly reviews is
where it's gonna be useful, understanding new stuff requires focus", some reading, and "it could
teach … non-crucial things, not ones that future understanding will need to be based on". A phone
is read in pieces, with half an eye, on a small keyboard; what you send there should still pay off
read that way.

`wait` and `resume` say when they are on the phone, when they have only opened the app there, and
when they are back at the desk (`docs/protocol.md`, "From the phone"). The app keeps the phone
apart from the desk: it shows thread b alone (where the review queue lives) and never takes them
to a after a send, so a's lesson and its open question wait for the desk. When nothing waits in b,
two buttons ask you for `phone: review questions …` or `phone: something to read …`. With one
thread open, that ask arrives in a: open b for the phone (`track open "<a's title>" "On the
phone"`), answer in b, and leave a's question as it is. Don't open b before they ask: that puts a
second thread on their desk.

- **Reviews first:** the due review notes, and what was checked only on the day it was taught
  (above, "Where the review questions come from"), never an idea already shown ("Once shown, it's
  known"). A batch of three to five, queued in b with `post --queue`, so the next is there the
  moment one is answered; each self-contained, short to read and to answer with a thumb (a choice
  to tap costs less than typing). Grade in a line or two. Vary the kind across a batch (a
  prediction, a number to estimate, a design problem, a picture to read, a case to explain): two
  "X does nothing, why?" boxes in a row on neighbouring ideas read as the same question in a new
  coat, and drew "try to be more creative than repeating the same questions". The design problem
  across chapters that came next was answered with relish.
- **Reading:** a wiki page they have earned (link it), or a short piece off the main line (where
  it came from, where it is used, a neighbouring fact): something they enjoy and keep, not a step
  later lessons stand on, since half-attention is what it gets. One light question at the end at
  most.
- **New material waits for the desk.** If b's open question is a new step that later ones build
  on, the queue waits behind it: withdraw it (`question withdraw`, to be asked again at the desk)
  or turn it into reading.
- **Form:** short messages, one thing each; no wide tables or large drawings, which a narrow
  screen shrinks or scrolls sideways.
- **Prepare, then post.** They said they can wait: a batch posted together beats replies in
  pieces that call them back every minute. Say in a line what is coming.
- **Back at the computer:** a's lesson goes on where it stopped. If you opened b only for the
  phone and nothing waits there, close it or let it become the usual second thread.

## Finishing a topic

The course ends when every skill is at the target level (default 4; 5 if the learner asked for
full mastery). Then run a final mixed assessment: at least one question per skill and one
integrative problem. If they pass, summarise their weakest areas and suggest what to learn next
(from `knowledge.md`). If not, back to the loop.

## Buttons the learner can press

`just tell me` (skip the Socratic part for this question only), `example`, `I'm lost`, `skip`,
`easier`/`harder`, `show progress` (summarise the skill map in prose; the UI already draws it),
`review <skill>` (a review question on that skill),
`recap <skill>` (a short recap of what they covered, linking the earlier explanations),
`two threads: on` / `two threads: off` (above, "Two threads"),
`next round: …` (Progress, once a round is done: `bin/learn round next`; docs/protocol.md "Rounds").
There's no pause button (removed at the learner's request): notes are kept current after every
reply, so they can leave or close the session whenever it's idle. A `pause` in older journals, or
typed, needs only a short goodbye.
