# UI design principles

For anyone changing the web UI (the builder job, a tutor building a tool, a contributor). The UI is
a tool someone uses for hours to learn hard things, so it follows a desktop-application model, not
a minimalist "modern web" page.

- **Every region is a visible panel,** so the eye always knows where it is. Sidebars use group
  boxes with header bands and list rows with separators; text sits in a container rather than
  floating on the background, and large empty margins are space taken from the content.
- **Things that act look clickable.** Tabs, segmented controls and buttons have borders and
  states. Prefer buttons over links. The active state is clear but not a glaring white block.
- **What leads somewhere is a real link,** whatever it looks like: an `<a href>` to the address
  that opens it (a term or a skill its wiki page, a message the conversation at it, a block of a
  message or a page that block), so a middle or Ctrl/⌘ click, "Open link in new tab" and copying
  the address work as on any page. A plain click stays the app's (the side panel, the hover cards,
  a block shown in place); only Ctrl/⌘, Alt or the middle button go to the browser (Shift stays the
  app's: it extends a selection). On a touch screen glossary words carry no address: a long press
  on a link opens the link menu instead of selecting the word for "Ask about this". The learner asked for
  it (#202: "I should be able to open it in a new tab"). The links in rendered text get their
  address in `md.js` (`refHref`) and the glossary words in `rich.js`; a chip, a row or a button
  that leads to a place (the top bar's views, tabs, the sidebar's skills, search results, the
  wiki's lists, the side panel's "Open its page", a message line, tree and map nodes) is made with
  `util.js` `navLink` and `app.js` `hrefTo`, and keeps its button's look (a link is centred like
  a button: a row needs `text-align: left`). A control inside such a link (a fold button) prevents
  the default as well as stopping propagation, or the link is followed after it; a test that
  dispatches a click on one makes it `cancelable`, as a real click is (#206). Navigation the
  learner can't Ctrl/⌘-click is a bug they notice (#212: "click on wiki with cmd"). A new place
  to link to needs an address `app.js` route() opens on a fresh page. Links in text are not
  draggable, so a selection (for "Ask about this") can start on one as on the words around it.
- **A button that asks the tutor says so.** Pressing a control either takes the learner somewhere
  or sends something to the tutor (a request it answers, tokens spent, the tutor busy with it), and
  the two must be told apart before the press: the learner pressed "Recap this chapter" in the
  Notebook while only looking around, and a request went out ("there needs to be UX convention
  for when button triggers LLM query vs just taking me somewhere", #246). So every control that
  sends something to the tutor, or sets an agent to work (I'm going away, Fresh tutor, Start
  learning), carries the spark after its words (`icons.js` `tutorMark`, violet as the learner's
  own questions; in the button's colour where it is filled), and its tooltip ends "Sends a message
  to the tutor". Where a press is mostly a look around (the Notebook, the map, the side panel, the
  sidebar), it asks once more in a small popover that says what will be sent, Esc or Cancel to
  leave it (`learn-asks.js` `tutorButton`, the way to make such a button). Not where the press already
  is the decision: the welcome-back and phone bars over the box, a popover about the very thing
  (two threads, the away run). Unmarked: what only puts words in the box (Explain this, Ask about
  this, Answer this: nothing goes until they send). The box's own quick buttons (Just tell me,
  Example, Skip…) share one mark: a violet frame around them headed by a spark and "Asks the
  tutor" (the spark alone when narrow). They were unmarked at first, as "everything in the box goes to the tutor",
  and the learner read that as the mark missing (#302): these send at once, while the text beside
  them waits for Send. One frame and not seven sparks, which would be noise; Two threads and Find
  term, which send nothing by a press, stand outside it.
- **Colour carries information,** consistently: the mastery scale is red → amber → green → teal
  (`--lv0..5`), answer is blue, ask is violet, verdicts are green/amber/red, map regions are tinted
  (`--r0..5`), highlight keys cycle `--k0..5`. Decorative colour would dilute that meaning, and
  black and white would throw it away.
- **Soft slate dark theme** (not black, which is harsh over hours of reading) with off-white
  text, a light theme, and "follow system". The system sans font, not a serif. Every new piece
  must work in both themes, since the learner may use either (use the CSS variables in
  `web/app.css`).
- **Dense but calm.** Single-line labels with ellipsis and a tooltip (no labels wrapping word by
  word in narrow sidebars). Resizable panes. Keyboard shortcuts for the frequent things.
- **Never interrupt reading.** Live updates must not blink the page or move what the learner is
  reading: the UI reloads itself for code changes only when the learner is idle, otherwise it
  offers a "reload" button, and a reload comes back to the same paragraph in the same thread.
  New messages show a pill instead of yanking the scroll position. The conversation scrolls or
  changes thread only because the learner just sent something: their own message, the first
  reply to it (shown from its start) if they haven't scrolled or clicked in the conversation
  since, and the other thread's waiting reply right after a send. A reply they weren't waiting
  for, a second message, a thread opening or folding, grades, level changes, tags, redraws,
  images loading, above or below: the text at the top edge stays where it is (`learn-place.js`,
  "keeping the reader's place"). The learner asked for exactly this (2026-12-03: "I keep having
  to look for what I was just reading"). Bookkeeping updates the thread in place. A look-up
  elsewhere keeps the place too: leaving the conversation for the wiki, Questions, the map or
  another topic and coming back lands on the paragraph they left, and what arrived meanwhile is
  offered by the pill, or shown from its start if they had read to the end (`learn-place.js` `leave`,
  `comeBack`; a link to a message still goes to the message, but the browser's Back or Forward to an
  entry they left goes to the place they read there, each time, whatever message its address names: `arrive`). A jump to an old message (a search
  hit, a link) draws a window of the conversation around it that fills in as they scroll, never
  everything since: a month of one topic is thousands of entries and a hundred drawings.
- **While the learner is typing, nothing they didn't do moves anything.** Not the view, not the
  thread, not the question the box answers, not the text. A half-written answer is the most
  expensive thing on the screen: they are holding a thought, and a box that empties, or quietly
  points at another question, costs the thought and then the trust (it happened: a question
  arriving in the second thread retargeted the box and took the text out of it, 2026-12-01, and
  the learner's tutor stopped using the feature). The learner calls the box
  surviving every move and refresh the thing that "never failed me and it's so rare in modern apps"
  (#315, 2026-12-29), so weigh any change near it against that. So: one draft per thread and mode, never per
  question; the first character pins the answer to the question on screen then, and it stays
  there while that question is open, whatever arrives (`learn-threads.js`, `curPending`), and if the tutor
  withdraws it, the draft stays with it, marked "withdrawn", until the learner sends it there or
  moves it with one click to the open question; a reply that
  arrives while the box has the focus and text in it is offered by the "New message" pill
  instead of scrolling to it; threads opening or closing redraw in place and keep the focus.
  Only the learner's own acts (sending, a tab, a pick) move things. A new live update that
  touches the input or the scroll position has to pass this test.
  The page's own reload into new code passes it by asking, not assuming (`web/js/unsaved.js`): a typed
  text that stands in no saved draft, an open popover or a file on its way holds it, in a hidden tab too.
  The same holds between machines (#304, "I often switch machines … sometimes it takes me some time
  to type it all in"): a draft from another machine fills a box that isn't being typed in, and never
  takes the place of other words. When there are two texts for one box, the other one is a single
  line over it with "Put it in the box" (`drafts.js` `keptRows`), as is what a phone's own thread
  holds: offered, not moved, since its writer may be in the middle of it.
- **One question at a time.** Review questions the tutor prepares ahead (`post --queue`) are
  held by the app and revealed one by one, each right after the answer to the one before
  (`journal.js`, `queueState`). The queue exists so the next question needs no wait, not to give
  a choice: shown all at once they read as a tangle ("don't show me all the questions"). Derived
  from the journal, so a reload or another device shows the same conversation.
- **Replies arrive at the learner's send, not in the middle of their work.** With two threads,
  a reply posted while they have a question open is held and shown right after their next send
  (`journal.js`, "Held replies"; the learner, 2026-12-04: "you push it after I send answer; if
  you send it earlier it's distracting and confusing"). Not the reply to a question they asked
  or a button they pressed: that is the thing they are waiting on, and comes at once (#175,
  #176). A held reply is said in one quiet line
  under the conversation, with "Show it now", so a ready reply never reads as a lost one. The
  same test as above for anything new that appears on its own: does it land while they work?
- **Two threads read as one conversation.** With tabs, the learner came back to a thread to
  "Right, …", hunted for their own answer, then for the question under it, and by then the other
  thread was ready again; looking something up meant scrolling two histories (2026-12-03). So
  by default both threads are one column in time order, each message marked A or B (a letter by
  who wrote it, B filled), and the thread "on screen" is the one the box writes in: the thread of
  the question it answers. The box keeps the question it shows until the learner sends or picks
  another (a question arriving in either thread never takes it: `learn-threads.js`, `firstChoice`); after
  a send it goes to the other thread's question, and the view goes to the start of the other
  thread's reply only if they haven't seen it (seen: its top was on screen by their own scrolling,
  not while they were writing). They pick another question with the strip above the box, "Answer
  this" on the message, a tab or `t`, and the text stays. Picking a thread always shows something of
  it: what waits there, else its last message (however old), marked, with a line saying that nothing
  is waiting; when only the tab changed, it read as a switch that didn't work (2026-12-23). One draft for both threads. Settings has
  the tabs, for whoever prefers them. "Stay here" beside the tabs is a checkbox, one click, because it
  is switched by mood in the middle of a lesson (#327: "Sometimes two threads at once is too much, and
  sometimes I do like it and not waiting"); it was a button in a panel behind an info button, with
  "One thread", which is rare and is in Settings now. What a control is for goes in its tooltip, not
  behind an [i]. The tutor is told that it is on, so a thread left alone is not taken for a problem. A
  phone has no checkbox: a send there never leaves its thread. A reply that grades an answer carries what it grades (from
  the grade, never typed by the tutor): a "re: …" handle in its header, open as a band with the
  question and the answer when they are not right above it (other messages between, or the
  question older than half an hour). Typed out above every grade it read heavy in an active
  session (the learner, 2026-12-04: hidden while it's right there, shown when coming back).
  A reply that grades nothing gets a "re: “their words”" link to the message it answers, only
  when something came between or half an hour passed (#273: "some reference that I can click and
  be scrolled back to it"); a click scrolls there (`learn-message.js` `replyHandle`).
- **Reading gets the screen.** On a laptop the input competed with the conversation for height
  (two boxes side by side plus a row of buttons took a third of it). So there is one input box,
  and by default no switch either: the learner just writes, a line begun with `?` is a question
  of theirs, `>` a note to the tutor, the rest answers the question above the box (their own
  design, 2026-12-03: one decision less per message, and their questions quoted and answered
  apart). The header says live what the text will be ("Answer + 1 question", "A question of
  yours") and the box takes its colour; Settings brings back the Answer / Ask switch (each mode
  with its own draft). The quick
  buttons sit in its footer (icons only when narrow), and Esc or the chevron hides it to two
  buttons in the corner; `a` / `q` or those buttons bring it back. The box grows with its text
  only while the conversation keeps 30% of the height, then it scrolls (dragging its top edge is
  the learner's way to a taller one): a ten-line draft used to leave the reply being read a strip
  of 90px on a laptop. A choice question's cards are drawn once, in its message, with their Send,
  "Not sure" and "I don't know"; the box says the question in one line, "Go to question" and the
  pick (four cards repeated above the box took half a 900px window, #242).
- **A thought had while reading is one click to keep.** The learner types their reply while they
  read the tutor's, "because otherwise I forget what I wanted to ask/clarify before I get to the
  end of it", and then the rest of the reply often answers it (2026-12-01; they called it "not a
  big problem", so the answer is small, not a margin-notes system). Typing while reading already
  worked: the view doesn't move, the draft survives a reload, a view change, a reply arriving
  and the box being hidden. What cost was saying which part the remark was about, and the box
  eating the conversation as notes collected. So a selection in the conversation has a second
  action next to "Ask about this": "Quote in my answer" (or reply / question, whatever the box
  is now) puts the words at the end of the draft as a line in quotation marks, the caret under
  it for the remark. Nothing is sent, the mode and the place stay, and a hidden input stays
  hidden (the corner button shows "draft"). The notes are plain paragraphs in the box, so one
  the reply went on to answer is deleted like any text. Quotation marks, not `>`: that already
  means "said to the tutor" (below).
- **A question about a passage goes where the passage is.** "Ask about this" sends to the thread of
  the quoted message, whatever thread the box is on: the box moves to the other thread after each
  send, so follow-up questions pulled one thread's subject into the other for several turns
  (2026-12-23, 12-24). The chip over the text names the thread and is the button that changes it;
  picking a thread after quoting changes it too. Then the box is back on the question it showed.
- **The learner thinks about the topic, not the tool.** Anything about the tool is on one page,
  System (the toolbar's gear, `web/js/system.js`), in six tabs. "Change the app" saves a
  remark for the builder, who works through it while they're away, or with "Tell the tutor now"
  also sends it to the tutor, who answers in the conversation (the UI goes there). "How to teach
  me" is the learner's instructions to every tutor. "Settings" holds the few choices that are
  taste (one box or two, how two threads are shown, term suggestions, theme), and the maintenance agents' model. "Shortcuts" lists the keys (below). "Status" shows what the machinery does: the tutor session and
  its light, tokens, reply times, delivery, jobs, the server (`app/sysstats.js`). "What's new" is
  `CHANGELOG.md`, a few plain lines a week (the learner asked for a skimmable changelog,
  2026-12-10), its tab dotted until opened after it changed; quiet, it can wait. A full page, not
  a popover: the learner asked for room to write (2026-11-26). The button opens the tab used last,
  so the feedback box, which is how they report problems, stays one click away.
  The gear replaced a speech bubble when the page became more than the feedback box (2026-11-28).
  One place for app remarks: an "About the app" button next to Ask was confusing next to a
  separate feedback box.
  Don't make them configure things; pick good defaults, and add a setting only where people
  really differ. App talk in the conversation (those remarks, the tutor's `--meta` replies,
  tagged entries) is shown dimmed and folded to one line, and kept out of the learning record
  (wiki, sessions, stats).
- **What needs the learner finds them, quietly, in one place.** The agents run the system, so
  most things never reach the learner. Two kinds do: a decision only they can make (a change to a
  habit, a matter of taste; `bin/learn ask-learner`, `questions.md`) and something only they can
  fix (a login, a permission, a tool to install; `bin/learn needs-you`, `needs-you.md`). Both are
  on one page, "Waiting on you" (`web/js/waiting.js`), and the away button carries their count in
  amber: visible at a glance, never a popup over the lesson. While the count is up the button
  opens the page; on the page it opens the away popover as usual, which has a line back to the
  page. Why: the owner doesn't read reports, wanted decisions "in the GUI", and asked for it not
  to be "a ticket system" (2026-12-03): so each decision is a few lines with the agent's
  recommendation and one click (its choices as the buttons, or Yes / No; Not now; and an optional
  line, which Send sends alone when no button says it: #238), the answer goes back
  to the agents by itself (written on the feedback item it decides), and "Not now" takes it out
  of the count for three days instead of nagging. A fix has two ways to close, because the agents
  act differently on each: "Done" (they check it works and carry on) and "Dismiss" (they stop
  asking and work around it). The bar for an entry is "the learner can act on it": a bug or a
  design doubt is the agents' own to solve. (Decisions used to be asked by the tutor in the
  lesson, and fixes listed on the Status tab under a count on the gear: the first put app talk
  into lessons and still waited days; the Status tab now has one line leading to the page.) A newer version of the app on its remote
  (`app/update.js`) is news, not a problem: a small blue dot on the gear and the Status tab
  instead of a number (the owner asked for "maybe a dot on settings, then a button there",
  2026-12-02); it opens Status once, where the incoming changes are listed above "Update now".
  A checkout the learner can't update (diverged) gets no dot. A newer version of the model in use is
  the same kind of news: the same dot on the tutor status, a line in its menu with the button for it
  and "Not now", which holds until the next version (#323: "silently upgrading … feels wrong").
- **A run can be watched, and that is a pleasure of its own.** The progress log of a background run
  (`web/js/joblog.js`) is a line in the away popover, a side panel beside the lesson, and a page
  (#314: the learner, a Gentoo user for years, likes "to have this flowing knowing computer is doing
  something for me"). So the page may be a little beautiful, and what moves in it still says
  something: a lane per helper with when it was busy, a dot that pulses while it works, a cursor
  where the next line will be, lines coming in one by one. Nothing on it is cut off: a helper has a
  short whole name in the lines and its full one on its lane. Only opacity is animated (it may stay
  open for hours), and with reduced motion nothing is.
- **Show only what is measured.** The Status tab is what trust in the delivery rests on ("25
  messages sent, all picked up, none had to be delivered again"), so every number on it comes from
  a file that records it (the journal, the agent's transcript, `state/server.log`,
  `state/jobs.json`), and what nothing records says "not measured" instead of an estimate.
- **The tutor's pill is a light.** Green while nothing suggests a restart, yellow when a fresh
  tutor would be sensible at the next break, red when it should be restarted now; the rule and
  the reasons for its numbers are in `app/sysstats.js` (`tutorHealth`). It informs and never acts:
  the handoff at the threshold and the watchdog work by themselves. Colour is never the only
  carrier: the pill says it in words, and the tooltip, the popover and the Status tab give the
  reason ("Context 310k of 400k").
- **Help with writing must not get in the way of writing.** Glossary suggestions in the text box
  (`web/js/complete.js`) open only for the beginning of a term (three letters, not a common or
  finished word), never take Enter, take the arrow keys only when there is a choice, and Esc
  closes the list before it hides the input. "Find term" (Ctrl+Space) is for the case the
  learner described: the word is gone, what it does is remembered.
- **Small delights are part of the job.** The learner, when asking for a tint on the lines they
  address to the tutor: "I like little delightful things you add in the interface, it makes
  learning more enjoyable and so I like to want it more then and it's more efficient". So a
  small touch that makes the tool pleasant is worth its care, as long as it stays quiet and
  carries meaning. That request: a line begun with `>` is said to the tutor, not part of the
  answer; it gets an amber tint while it is typed (a backdrop behind the text box, `learn-composer.js`) and
  is shown as an amber monospace slip under the answer, and the empty box's hint is the one place
  that says so (a `?` line, a question of theirs, the same in violet). The hint is drawn on that
  backdrop, its lines about the markup fainter and smaller than a placeholder: as a placeholder,
  at a glance the learner took it for text already typed (2026-12-04).
- **The wiki's front page is generated, and shows the edge of what's known.** The learner asked
  for a main page per topic "like a wikipedia, linking to other things, but again only containing
  what I've already learned", with what isn't known yet "only optional and with different markup"
  (2026-11-30). So Wiki → Main page is built from the skill tree, the pages' skill links and the
  glossary (never stale, nothing for a tutor to maintain; only the lead is written), grouped by
  chapter so it stays readable with dozens of pages and hundreds of terms, and unreached skills
  are fog: dimmer and dashed, the same look as `:::fog` and the tree's unknown nodes.
- **The wiki is only the wiki, and it is read in the middle.** It had grown into a dashboard:
  eight tabs, of which three were articles, and a main page that opened on levels, reviews due and
  recent sessions. The learner, again (2026-12-04): "wiki should be like personal wikipedia based
  on my own knowledge (already stated many times), separate everything that is not wiki outside
  that Wiki top bar menu item … the content of wiki should be displayed in the middle column". So
  the Wiki has the main page (the topic's name, the lead, what was covered by chapter, the newest
  terms), Pages and Glossary, plus a page per term and per skill; and on a wiki page a term or a
  skill opens its page in the middle (`app.js` onRef, `panels.js` `see`), where a link used to open
  a narrow card in the side panel. Links in the side panel stay there: that is the reference beside
  the conversation. Everything else moved to the **Notebook** (`web/js/notebook.js`), which took
  Stats' place in the bar (key 5; Stats is part of its Progress tab): cheat sheet, progress, skills,
  sessions, "You", tutor notes, opening on the tab used last. Old `wiki/<tab>` addresses and
  `wiki:` links lead to the same tab there.
- **Paper is a look at the wiki, not a second copy.** The learner wants
  the few important reference pictures on paper, but "a single base of knowledge" rather than
  repetition. So nothing is kept for printing: the Notebook's Cheat sheet (the page that embeds the key
  visuals and tables) and every wiki page have a Print button, a prepared visual has a small
  "Print" of its own (that picture alone, on one sheet), the cheat sheet's archive (what the sheet
  dropped once known, #247) is folded under it and printed only from its own Print, and
  `web/print.css` makes any of it,
  Ctrl+P included, a document: light colours on white whatever the theme (a dark page wastes
  ink and reads badly), the content alone at the width of the sheet, no figure, table or callout
  cut by a page break, headings kept with what follows, folded text printed open, links as
  words, drawings at the step they show with title, legend, caption and note but without their
  buttons. Colours are printed as they are (`print-color-adjust`): in the drawings colour is
  the meaning. The light tokens are repeated in `print.css`; change them together with
  `app.css`. Check a change with `page.print()` / `page.pdf()` in the tests (print media in
  headless Chrome) and look at the PDF in `test/out/`.
- **What the learner returns to is in the top bar.** Questions was the sixth tab of the wiki, and
  the learner asked for it "linked from the main top bar just like the wiki is" (2026-12-01):
  their own questions are a place they go back to, and two clicks through another view hid it.
  So it is a view of its own (`6`, after Stats, now the Notebook, so the keys they know keep their numbers), with a
  plain grey count of the kept questions still open; the old `wiki/questions` address and
  `wiki:questions` links lead there. Six views is about what the bar holds: below 1250px the
  view buttons lose their icons (the words say more), and the test checks the bar at 1100 and
  900px. A seventh view should replace something or live inside one.
- **Finding what they said must not need the tutor.** The learner half-remembered asking
  something two hours earlier in the other thread, could not find it, and asked the tutor to
  (2026-12-01): a round trip, and tutor context, for something the app had. The search matched
  every message already; it failed on everything around the match (`web/js/search.js` lists what,
  `web/js/find.js` is the matching). What carries over to any "find" in the app: people remember
  the subject, not the wording, so match the exchange (their message with its reply), accept
  other forms of a word and typos, and rank those under the words as typed; a result has to be
  recognisable without opening it (who, when, which thread, the found words marked, how the reply
  begins); picking it shows it in its place, not alone, and in the middle, whatever its kind and
  whatever page they are on (#325: "I'd like the result to open in the main content and not in the
  sidebar"), since Back brings them to the same paragraph with their half-written answer; Shift opens
  it beside; and a scope that holds results says how
  many, or what is buried under another kind of result is not known to be there. Checked on a
  journal of 3000 messages in the test (well under a keystroke); if it ever gets slow, the place
  to look is `messages()` in search.js (lowercased once per journal state).
- **Every shortcut is on one list, and the list is what binds them.** Shortcuts were added one at
  a time for weeks, each mentioned once in a tooltip, until the learner said they were "worth
  documenting somewhere" (2026-12-01). `web/js/keys.js` is the list; `?` shows it anywhere and
  the gear's Shortcuts tab has the same one, for whoever doesn't know the key. A list written
  beside the code goes stale, so the global keys are bound from it (`app.js` `ACTIONS`, one
  action per entry), and the test greps every `e.key === '…'` in `web/` and fails on a handler
  no entry names. When that test fails after a change of yours: add the line to keys.js, in
  the words the learner would look for, not the code's.
- **No list is cut without saying so.** A list that shows its first few ends in a row that says
  how many there are and leads to all of them; nothing scrolls out of sight behind a hidden
  scrollbar (the wiki's tabs wrap instead). Reported 2026-11-30: the page list stopped after six
  with no way to the rest.
- **A phone is for short things, on a screen of its own.** The learner asked for a phone
  version "not a replacement for the main one", mostly for reviews and some reading (2026-12-07,
  #185), and it began with a bug: on a phone the glossary covered the screen and could not be
  closed, its button off the screen to the right. So on a narrow screen (`html.phone`, set in
  `index.html`; every rule in `web/phone.css`, which is how the desktop stays exactly as it was)
  there is one column: the side panels cover the screen one at a time and close from their top,
  with Esc, and with the phone's Back (a history entry, so Back never leaves the app with a panel
  open); nothing scrolls the page sideways (a wide table scrolls inside itself); text is at least
  15 px and boxes 16 px (smaller ones make iOS zoom in on focus); what is tapped is about 36 px
  high or more. The bar keeps every control, on two rows, the views with icon and word; the
  tutor's pill is its light alone there, its words one tap away (on 360 px they left the topic's
  name three letters), and the name is drawn over its select, on two lines if it needs them (a select
  cuts its text at the edge: "How LLMs v", 2026-12-10). The box has no row of quick buttons there (icons too small for a thumb,
  and a line typed says the same, #219), so Send is big, on the thumb's side, and doesn't move
  when the keyboard comes up (#216); its header is one row, Answer and Ask without their icons
  and Hide question as an eye (#234), the question's copy hidden until the eye shows it (it
  repeats the lines right above; the choice is kept per device, #243), and the notes under the conversation say in a line what the
  desk says in three (#235). While typing, the keyboard takes half the screen, so the
  views and the phone's asks give way to the text and Send. A popover scrolls inside itself
  rather than run off a short screen (#225). The panels' open/closed state is not
  saved from a phone, and a phone starts with the conversation. On a touch screen it is also its
  own place to learn: messages say `via: "phone"`, the conversation is thread b alone and never
  moves to a after a send, the desk lesson keeps its question (and holds nothing back in b:
  `journal.js` queueState; noted in the journal at the phone's first touch, so a phone only glanced
  at changes nothing on the desk, #239), and a bar asks the tutor for reviews or reading when a visit begins
  and whenever b runs out with the tutor idle, never between two reviews of a batch (#218,
  #225; `learn-welcome.js` `phoneBar`, `docs/method.md` "Teaching to the phone"). A desktop window made
  narrow gets the layout, not the phone's line.
- **Sending is deliberate.** Plain Enter is a new line everywhere; Ctrl/⌘+Enter sends
  (`isSendKey` in `web/js/util.js`), but not with Alt down: Windows reports AltGr, the key Polish
  and many other letters are typed with, as Ctrl+Alt, and Enter pressed with it still held is the
  likeliest way a child's long story went out mid-sentence (the tutor replies within seconds, so
  a sent message can't be taken back). For a child (`"audience": "child"`) only the button sends in
  the answer box (the feedback and new-topic boxes keep the shortcut: short texts, less to lose):
  the shortcut shows a line pointing at the button and leaves the text and caret alone. That rule
  came from one accident, and a child may want the shortcut back (one asked, 2026-12-06): config.json
  `"childSendKey": true` gives it back, with the button's key hint, and the Alt guard stays. It is
  a key in config.json, not a setting in the app, because the child rules are the adult's, changed
  at the computer: the setup card promises they can't be switched off from the app. If adults
  report the same slip, the switch could work the other way for them too; nobody has asked.
- **In the learner's language.** English or Polish so far (config.json `"language"`, chosen on
  the first screen before the first topic, and then kept: the topics, notes and wiki are written
  in it, and a UI in another language than its content reads worse than either). Strings stay
  English in the code and go through `t()` / `tn()` / `ts()` (`web/js/i18n.js`); the English
  text is the key, so with no dictionary nothing changes and an untranslated string shows in
  English rather than breaking. Add the Polish entry (`web/i18n/pl/`) with the string;
  `test/i18n.mjs` (run by `bin/learn test`) lists the keys without one. Polish wording: informal
  "ty", and no form that assumes the reader's gender.
- **No dependencies, no build step,** so anyone can clone it and run it. Plain ES modules; d3,
  marked and KaTeX are vendored in `web/vendor/`. A small vendored library is fine when it's
  really needed; each one is more to keep up to date.

- **A part of the body is found by typing it, and shown where it is.** The learner, pondering where
  the diaphragm is, wanted a search box, and the wiki to lead to the model (#305). The Body tab's box
  takes whatever they'd call it (the catalogue's names, the glossary's and their native names, a
  thing inside an organ), overrides what is switched off without changing it, and says when
  something is not in the model, with the nearest that is: an empty result reads as a broken
  search. What is around the part is see-through and the part is drawn over it, since pale but
  solid organs hid the deep ones. The links from terms and pages come from the same names.

- **The body in 3D is real anatomy, filtered to what was learned.** The learner asked for a 3D
  body "only things already covered", by system, with where each organ is (#248). So the Notebook's
  Body tab (`components/body/web/body.js`; topics with an `anatomy.json`) opens on the organs the lessons covered,
  in colour, with the skin as a faint outline to find one's way; "Everything" adds the rest in pale
  grey (the fog of the wiki), each system switches off, and an organ, clicked in the picture or the
  list, says its name with the glossary's words and page. An organ picked stays visible through
  what is in front of it (drawn faint through it): where it sits is the point. The model is
  BodyParts3D (real, verified anatomy, CC BY 4.0, credited on the page); what it lacks and was
  drawn here (thyroid, spinal cord, the lungs' surface) is marked approximate. A second body, a
  woman's (HuBMAP, #268), is switched to at the top, one at a time (two people drawn by different
  people don't mix); what her source lacks is the man's, fitted to her and marked approximate, and
  the list says what neither has. Every organ's card says where it comes from and its licence,
  and how, when it was drawn or moved in (the learner asked for that reference per part). A message arriving
  never redraws the picture, so a view the learner turned stays turned. Named views (the heart cut
  open, where the organs sit, one system alone, a lesson's own) are one click in the list, and
  a view is a picture, not a filter: while it is on the list is its organs, and leaving it gives
  back the learner's own choice (#256). One organ is one press (#317: the liver "very hard to view" behind the intestines): "only" shows it
  in full with what is around it see-through, since where it sits is the point; the eye takes one out
  of the way, and what was taken out is named over the picture until it is back, so a gap in the
  body is never a riddle. A lesson's `![…](body:<view>)` is a card with a link to
  the tab at that view, not the 3D picture in the message: one picture holds ~1M triangles in
  the graphics card, and a conversation with a view every few messages would hold dozens. Our own WebGL viewer
  (`body3d.js`), not three.js: a few hundred lines do all it needs, where three.js is 700 KB more
  for a phone to load. The model is detailed (about a million triangles, 7.5 MB sent once and
  cached; the learner asked for more detail, #258), simplified by quadric error so it stays smooth.
- **A change is shown where it happens.** The learner, of a prepared visual's steps: "a find the
  difference between pictures game … very nicely visualized, the UX sucks" (#274): they clicked
  Next and Back to catch what changed, read a caption under the picture "as if unrelated" that had
  scrolled away, and forgot what else had changed. So a step that comes to rest marks its change on
  the drawing (a glow; the untouched rest greyed until the pointer is on it), the step's title heads
  its caption, the caption and the controls stay in view with any part of the picture, and the
  steps are a strip of numbers (`web/viz/scene.js`, `marks.js`, `docs/visuals.md`). Anything new
  that shows a before and an after owes the same: point at the difference, next to the words about it.
- **Experiments say so.** Two threads (`docs/method.md`) is marked "experiment" in the UI: the
  learner should know it may be changed or dropped, and that their impression is the evidence.

Check visual changes with screenshots: `bin/learn test` writes them to `test/out/` (both themes,
a narrow window), and `bin/learn demo` runs the UI on sample data with a fake tutor.
