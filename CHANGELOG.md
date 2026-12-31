# What's new

What changed in the app, a week at a time, newest first. Only what you would notice; the git
history has the details.

## 28 December 2026 – 3 January 2027

- **Wiki pages that stand on their own.** They are being filled in with everything the lessons explained,
  details and side questions included, so a page reads whole without opening another. The course you
  are on comes first.
- **The body in 3D: see one organ clearly.** "Only" next to its name shows it in full with everything
  around it see-through. The eye hides an organ that is in the way (the intestines in front of the
  liver); what you hid is named over the picture, one press from coming back.
- **The body in 3D: several parts together.** What you find in the search box now joins what is already shown, so
  you can see the kidneys with the aorta and the diaphragm. Type them one by one or all at once, with
  commas. Each has a label over the picture; its × takes it out. To see just the new one, untick "Keep what
  is shown", or press "Only this".
- **The 3D body no longer gets stuck on "Loading".** It shows how much has arrived, and if nothing comes
  for a while it says so and lets you try again.
- **Watch the agents work, full page.** The progress log has a page of its own: whole lines, a colour and
  a lane for each helper, and a running clock. "Full log" under the coffee cup opens it.
- **Your tutor can start the agents.** The switch under the coffee cup no longer waits for you to be
  quiet: your tutor, who knows when feedback or material is waiting, starts the run, also while you
  learn. What would disturb you is meant to wait for a pause.
- **One question from earlier when you come back.** After a few hours away your tutor is reminded to ask
  one thing from past days before going on, in a new form. These had quietly stopped, so there was little to
  show what had stayed with you.
- **Links in the title of a reminder or a fold work.** They showed as a long address; now they are links, and
  pressing one opens what it names without opening the fold.
- **Pick the exact model, and how hard it thinks.** "Tutor of this course" now has three menus: agent, model,
  effort. Claude's models are listed by version, and each agent comes back as you last left it. The agents that
  maintain the app have the same menus under the gear, Settings. (Restart `bin/learn` once for the tutor's effort to work.)
- **No silent upgrades.** When a newer version of your model is out, a blue dot appears on the tutor's status, with
  a button to switch or to leave it. "Always the newest" is there as a choice, and tells you when it moved.
- **"You never told me that" can be checked.** Your tutor can look up in a second or two whether, where
  and when something was explained.
- **Search opens in the middle.** Whatever you pick in the search box (a term, a skill, a wiki page, a place
  on the map) opens as the main page, not in the side panel. Back returns you to the line you were reading,
  with your half-written answer. Hold Shift to open it at the side instead.
- **"Stay here" is a checkbox next to the two threads.** Tick it when two at once is too much, untick it when
  you'd rather not wait. Your tutor sees that it is on, leaves the other thread alone and keeps you
  going in this one. (The [i] is gone; to close the second thread, use Settings.)

## 21–27 December 2026

- **What you've typed follows you to another computer.** Unsent text (answers, questions, feedback, a new
  course) is kept by the app as well as the browser: open it on another machine and it's there, with the
  question it answers. If the two machines hold different text, one is in the box and the other is offered
  above it; neither is lost.
- **The buttons that ask the tutor look like it.** They sit in one violet frame, "Asks the tutor", beside
  Send; the buttons that only change the page are outside it.
- **Shorter replies when you're still reading.** Say so, and the tutor is told to keep the next one to
  the step you're on.
- **Pick who teaches each course.** Click the tutor's status: "Tutor of this course" lists the agents
  that are ready on your machine, with their models. A course without a choice goes on with whoever
  taught it last. If the one you picked can't start, another takes over and the page says why.
  (Restart `bin/learn` once for this to work.)
- **Find a part of the body.** The 3D body has a search box: type "diaphragm" (or its name in your
  language, or something inside an organ, like "nephron") and it's shown in place, with everything
  around it see-through. Glossary terms and wiki pages about a part have "Show on the body".
- **Answers that aren't text.** A question can now ask you to write an equation, typed plainly or in
  LaTeX and drawn as you type, or to click a place on a picture. The text box is always there too.
- **Chemistry is drawn properly.** Lessons can show molecules (flat, with charges or lone pairs, or in
  3D to turn around) and proper reaction equations.
- **Symbols in equations.** The tutor is warned when two different symbols light up together, or when
  an equation's symbols can't be hovered at all.
- **The tutor notices when it isn't landing.** If you keep coming back to the same question saying it
  still doesn't make sense, it's told to change the explanation instead of pointing at the exercise.
- **A new course remembers why you wanted it:** what you typed about the purpose and what you already
  know stays with the course.
- **A printed cheat sheet is shorter:** the small print under each drawing stays folded on paper
  (a drawing printed alone still has it).
- **Names taken apart, kept on the card.** A glossary term can now show what the parts of its name
  mean, a memory hook, and how it is named or used where you live, apart from the definition. In the
  wiki's Glossary, "Names" shows them all together, grouped by the parts they share. The tutor adds
  them as names come up; the filter appears with the first one.
- **The 3D body can play a mechanism in steps.** The first one is a heartbeat: filling, the atria
  squeeze, the ventricles squeeze, relaxing, with the valves lit and the chambers changing size
  (marked schematic). Step through it in the Body tab, or open it from a lesson at a given step.
- **More of the body in 3D:** the thoracic duct (where the gut's fat and the body's lymph return to
  the blood), the four parathyroid glands behind the thyroid, and the caecum with the appendix and
  the sigmoid colon as organs of their own, in both bodies.
- **Gemini through Google's Antigravity as tutor.** `bin/learn --agent agy --model gemini-4-neon-high`
  runs the lessons on it; `bin/learn doctor` says what it still needs on your machine.
- **The map on a course's main page keeps itself up to date.** It colours each skill by your level
  as it stands now, in the wiki and in a lesson, and a click on a square opens that skill.
- **"Ask about this" goes to the thread the message is in.** With two threads, a question about a
  selected passage went to whichever thread the box was on, often the other one. Now it follows the
  passage, and the box says where it goes ("goes to thread A"); click that to ask it in the other
  thread instead.
- **A fresh tutor no longer leaves you with nothing to do.** When a tutor was replaced just after a
  reply that asked nothing, the new one waited for you while you waited for it. Now it posts the
  next step, unless you had said you were stopping.
- **Going back quickly from another course no longer shows the wrong page.** On a busy computer the
  course you had just left could appear a moment later under the address you had gone back to.
- **The tutor is warned before giving away the other thread's question.** A side answer in one
  thread that answers the question open in the other is caught when it is posted; and a question
  left open while you ask your own questions in that thread is noticed sooner.
- **Fewer review questions you've already answered.** The tutor is now warned when a review
  asks again something you got right before, even when it was filed under a neighbouring part of
  the chapter. Reviews should also vary in kind rather than repeating one shape.
- **Picking a thread with nothing waiting takes you to it.** With two threads in one conversation,
  the tab changed and the messages on screen stayed the other thread's. Now you are taken to that
  thread's last message, however old, and a line says that nothing is waiting there.
- **If the tutor crashes mid-lesson, the app stays open.** A tutor killed by the computer (out of
  memory) is replaced by a fresh one that answers what it held; one that stops with an error leaves
  the page working, with the tutor shown offline. A course folder deleted while it is open moves the
  page to another course instead of breaking it.
- **A short word can open a different card in different chapters.** "type 2" in a lesson on
  blood sugar opens type 2 diabetes, in an immune lesson type 2 immunity, the old lessons
  included: each message links by its own skills (the glossary's `aliases-in:`).
- **A question you ask from the answer box gets its reply right away.** With two threads, the
  tutor's reply to an answer waits for your next send while the other thread's question is open.
  When your "answer" was really a question back, the tutor now marks it as yours: the reply shows
  at once, even if it was already waiting, and the question you didn't answer is back in the box.
- **A tutor's mistake found after the lesson is put right in the next one.** A check of the
  lessons that finds the tutor said something wrong now puts it at the top of what the tutor reads
  first, and it closes when the message is corrected. In the Notebook these show as the tutor's
  own mistakes, no longer among yours.
- **A course made outside the page shows in the course menu without a reload,** and a link to it
  opens it (before, the page went to another course until you reloaded it).

## 14–20 December 2026

- **A link back to an earlier message shows just the part meant.** Hovering it shows the
  paragraph or table row it is about, with the words marked, not the whole reply; a click opens
  the message at that spot and flashes it. Your "About #N" quotes open at the words you quoted.
- **"re:" on replies that came later.** When the tutor's reply doesn't sit right under your
  message (the other thread came between, or time passed), its header says `re: "your words"`,
  and a click takes you back to what you wrote.
- **"type 2" no longer opens the diabetes card in the immune lessons.** The tutor is now warned
  when a short word links to a term from another chapter.
- **The second thread shouldn't go quiet.** The tutor is told when a thread is left with nothing
  for you to answer.
- **Codex as the tutor now hands over before its memory fills,** like Claude does.
- **Pictures with steps point at what changed.** At each step, what changed glows on the drawing
  and what hasn't changed is greyed (point at the picture to bring it back). The step's title and
  text sit with the Back/Next buttons, in a panel that stays beside the picture, and numbered
  buttons let you jump to any step.
- **A female body in Notebook → Body.** Switch between Male and Female above the body. Hers comes
  from the HuBMAP atlas (the Visible Human female), with the womb, ovaries, tubes, breasts, a
  detailed brain and her trunk organs; the bones and few organs it lacks (skull, ribs, arms, the
  stomach…) are fitted in from the male and marked ≈. "Not in this body" lists what is missing.
- **Every organ says where it comes from** on its card: which atlas (or drawn here), and its
  licence, with how an approximate part was made.
- **The brain's deep parts** (thalamus, hippocampus, basal ganglia, amygdala, corpus callosum) in
  both bodies, with views: the brain from the side, cut down the middle, and its deep parts. Also
  a view of the organs of the pelvis.
- **Books never disappear.** A book taken off your reading list moves to "Previously
  recommended", folded under the list in Notebook → Books.

## 7–13 December 2026

- **Star the words you keep forgetting.** A star on each glossary term (in the wiki's glossary,
  on a term's card and its hover card). The starred ones get their own filter in both glossaries
  and a list on the wiki's main page, and the tutor is told which they are, so reviews come
  back to them. Pinning messages stays as it was.
- **Notebook → Body (an experiment).** The human body in 3D, from real anatomy (BodyParts3D),
  with the organs your lessons covered in colour. Turn systems on and off, show everything, turn
  it around, and click an organ for its name and glossary page. The background runs keep it up to
  date, so the tutor isn't bothered with it.
- **Views of the body, one click each.** The Body tab lists views: the heart cut open, where the
  organs sit (from the front, the back, and cut down the middle from the side), the chest cut across, and "only" on each system, so the heart
  and its vessels no longer mean switching everything else off. Views made for your lessons come
  first, and the tutor can put one in a lesson: a card with "Look at it in 3D" that opens the tab
  at that view.
- **A glossary word inside a question no longer gives its answer away.** The tutor is warned when
  a word's card, which you see on hover in the question box, says what the answer needs.
- **A smoother, more detailed body.** About five times the triangles, simplified in a way that
  keeps each organ's shape: no more blocky facets or holes in thin walls such as the heart's.
- **Lymph nodes and nerves in the body.** The lymph nodes, in five regions (head and neck, armpit
  and arm, chest, abdomen, pelvis and leg), the tonsils, the vagus nerves, the sympathetic chains,
  the cranial nerves and the nerves of the trunk and limbs, from a second open atlas (Z-Anatomy)
  and fitted into the same body beside their vessels and bones. They count as covered when your
  glossary names them, like the other organs, and are marked ≈ (each node drawn as a small ball).
  Already in your copy; two views made for your lessons show them: the lymph nodes with the
  thymus and spleen, and the vagus beside the heart and stomach.
- **Tables in lessons say what they compare.** The tutor is asked to give a table a line saying
  the situation and row names that are whole phrases, instead of bare "first meeting" or "some".
- **Choices on the buttons.** A decision on the "Waiting on you" page can come with its options as
  the buttons themselves, instead of a description and Yes / No. A line you type has its own Send.
- **The "I'm going away" popover fits** short windows and phones: its contents scroll and the
  button stays on screen.
- **A choice question shows its options once**, in the message. At the computer the answer box
  says the question in one line, with "Go to question" and your pick.
- **On the phone the answer box starts with its copy of the question hidden** (it repeated the
  lines right above it). The eye shows it, and your choice is remembered.
- **Buttons that ask the tutor say so.** They carry a small violet spark, and in the Notebook, the
  map and the side panels they ask once before sending, so looking around never sends a request.
- **To learn, or just for context.** The glossary tags words the tutor names only so you can
  follow ("context"), shows no level for them, and can show All, To learn or For context.
- **The cheat sheet's Archive.** What the sheet drops once you know it well is kept under it,
  folded, left off the printed sheet, with its own Print.
- **Corrections reach the wiki.** When a lesson is corrected, the tutor is told which wiki pages,
  glossary cards or cheat-sheet lines still say the old thing, and the wiki review lists them first.
- **A Codex tutor waiting for you** checks in about once an hour instead of every minute, which uses
  far less of your ChatGPT allowance, with no slower replies.
- **Fewer questions on things only mentioned.** The tutor is warned when a question leans on
  something given only in passing (a clause in a table), and reminded to give every new name a
  glossary card, not only the bold ones.
- **Is it sticking? "Kept" on the Progress page.** How your answers went when a question came
  half a day or more after its lesson, the honest measure of what stays (most checks come minutes
  after the explanation). Each skill in the table shows its marks, or "not yet" where nothing has
  been asked that late, which is where reviews now go.
- **Tap questions, calmer.** Every one has "I don't know" (counted as skipped, not wrong) and
  "Not sure". A pick is sent with Send, not a second tap. Words typed on a tap question make the
  app ask first whether they are your answer or a remark, so a remark no longer closes it.
- **The phone, again.** A big Send and no row of small buttons. The "reviews or reading?" choice
  comes when you open the phone, and reviews are no longer stuck behind a question at the desk.
  The topic's name fits in the top bar, the answer box's header is one row, its hints one line.
- **Known stays known.** The tutor sees what you have already shown and is warned before asking
  it again; reviews go to real gaps.
- **Notebook: Recaps and Books.** One place with each chapter's summaries, and a reading list
  picked for you, on your topics and beyond.
- **Reminders look different.** Something you learned before, repeated because a new step needs
  it, comes in a quiet "Reminder" box, so new material stands out.
- **Fresh tutor at once.** The old tutor no longer writes notes first; the new one starts as soon
  as the old one is between replies.
- **Other models as tutor.** `bin/learn --agent codex` (or gemini) runs the lessons on another
  model; the away runs stay on Claude. Each message says which model wrote it.
- **What's new** (this page) on the System page.
- **Your language.** Before the first topic the app asks which language you learn in (English or
  Polish so far) and who is learning. The app, the tutor, the wiki and the notes then all use it.
- **Child mode.** For a young learner the tutor follows rules written for children, and only the
  Send button sends an answer, so a long story can't go out half-written. AltGr+Enter (how Polish
  letters are typed on Windows) no longer sends anything, for anyone.
- **A phone version.** On a phone: one column, side panels that cover the screen and close with
  Back, and a short line of its own for reviews and reading. The tutor knows you're on the phone
  and keeps new material for the desk.
- **Choice questions.** Some questions now have options you tap. When the tutor gives the right
  answer ahead, the app marks your pick at once. A tap only counts for the early levels of a skill;
  higher levels still need written answers.
- **Real links.** Terms, skills, messages and pages are links: open them in a new tab or copy the
  address.
- **A read-only copy.** `bin/learn readonly` writes your learning out as plain files you can put on
  any web server to show someone. Private notes stay out.
- **Smaller things.** Attach any kind of file, not just pictures and PDFs. Pictures in lessons keep
  to a sensible size. An animation remembers the step where you left it.

## 30 November – 6 December 2026

- **One box, one conversation.** By default you just write: a line starting with `?` is your own
  question, a line starting with `>` is a note to the tutor (tinted amber), the rest is your answer.
  Both threads now read as one conversation in time order, each message marked A or B, and a
  grade shows which answer it is about.
- **Nothing moves while you work.** While you type, nothing jumps or changes under you. A reply in
  the other thread waits until you send, instead of landing mid-thought (the answer to your own
  question still comes at once). Review questions come one at a time. Back from the wiki or
  another topic, you land on the paragraph you were reading.
- **The wiki is your own encyclopedia.** Each topic has a main page built from what you have
  covered, with what you haven't learned yet shown faded. The wiki now holds only articles; the
  cheat sheet, progress, sessions and notes moved to a new Notebook view. Terms that were used but
  never explained are marked as such.
- **Your questions have a home.** A Questions view in the top bar (key `6`) keeps the questions you
  asked for later, shows which ones you are now ready for, and lets you add your own.
- **Finding things.** Search finds what you only half remember: other word forms, typos, and your
  message together with the reply to it. Every keyboard shortcut is on one list (press `?`).
  Select text and "Quote in my answer" to keep a thought while reading.
- **Print and attach.** Any wiki page, the cheat sheet or a single picture prints cleanly on white
  paper. Attach a photo or a PDF to an answer, or drop it on the conversation.
- **Waiting on you.** Decisions only you can make, and things only you can fix, are on one page
  behind the away button, each with a recommendation and Yes / No / Not now. When a newer version
  of the app is out, a blue dot on the gear leads to "Update now".
- **How the tutor teaches.** A topic is taught in rounds: every skill to a first level before any
  goes deeper. Optional depth comes folded, so you can skip it. After a few hours away, a session
  starts with one review question from memory. Grades open with what they grade, and questions
  ask for one definite thing.

## 23–29 November 2026

- **The System page.** The gear button opens one page for everything about the tool: "How to
  teach me" (your instructions to every tutor), "Change the app" (remarks for the builder),
  Settings, and Status, where a coloured light says whether the tutor should be restarted.
- **Two threads.** A second line of conversation, mostly for reviews, so there is something to do
  while the tutor writes the next reply. A new topic starts with its placement questions in both.
- **Messages can't get lost.** Every message you send is delivered, retried if needed, and a tutor
  that goes quiet is replaced by itself. A message that is stuck says so.
- **Prepared pictures.** Drawings and step-by-step animations are made ahead by a background job,
  and every drawing is checked for cut-off or overlapping labels before you see it.
- **Help while writing.** Glossary terms are suggested as you type, and Ctrl+Space finds a term by
  what it means. Questions with parts (a), (b), (c) show which part you are answering.
- **Corrections in place.** When the tutor gets something wrong it corrects the message itself,
  marked as corrected, with the earlier version kept.
- **Going away.** The "I'm going away" button lets agents improve the app and tidy your notes while
  you're gone. A summary of what you know in a topic can be copied into any other chat.
- **Other machines.** The app can be opened from another computer, with an access code you approve
  in the terminal. `bin/learn` says what is missing (Node, git, the agent, a login) before it
  starts.

## 21–22 November 2026

- **First version.** An AI agent tutors you in any topic, in a local web page: a skill tree with
  levels, the conversation, and a glossary.
- **The glossary everywhere.** Every use of a term shows its definition on hover, and each term
  gets its own wiki page, written during the lessons.
- **Pictures.** Lessons can show images (with credits, click to enlarge), and each topic keeps one
  set of colours for its drawings.
- **Your place is kept.** Only a new reply or your own message scrolls the conversation; a reply
  opens at its beginning, not its end.
- **Remarks about the app** are kept apart from the lesson and out of your notes.
