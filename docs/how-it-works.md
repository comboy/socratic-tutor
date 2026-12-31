# How it works

The README is the short version for people. This is everything else: what each part of the UI
does, where data lives, which agents run and with what permissions, the architecture and the tests.
Agents changing the app start at `AGENTS.md`; this file is background for them and for curious
humans.

## Using it

- **New topic:** the first screen, or "+ New topic…" in the topic selector. Say what you want to
  learn in your own words; optionally what for and what you already know.
- **The input box** is one box with a switch: **Answer** replies to the open question (the tutor
  grades it), **Ask** is a side question, which doesn't close the open question. ⌘↵ sends (Ctrl+Enter
  off the Mac). Esc hides the box in the corner while you read; `a` / `q` bring it back.
- Buttons under the box: just tell me, example, I'm lost, skip, easier/harder, progress.
- Hover an underlined term for its definition; click it for the full entry and every message
  that explained it. Hover a coloured symbol in a formula, a matrix row or a highlighted phrase,
  and the matching parts light up. Select text in any message and press **Ask about this**.
- **Pin** a message to keep it in the side panel while you answer.
- **Search** (`/` or ⌘K) looks through terms, skills, the map, wiki pages and every message. Tab
  narrows it to the messages, or to what you wrote: your message is matched together with the
  tutor's reply, other forms of a word and typos count (below the words as typed), the newest
  first. A result says who, when and which thread, and how the reply begins; Enter shows the
  exchange in the conversation.
- Views (keys `1`–`6`): **Learn**, **Map** (how the subject works, coloured by your level),
  **Tree** (the skills as a tech tree: what builds on what, what you're ready for, and
  foundations from outside the topic), **Wiki** (your Wikipedia of what you know: a main page
  listing what you've covered by chapter, the chapter and term pages, the glossary; read in the
  middle, its links open their pages there), **Notebook** (the cheat sheet, progress with the
  statistics, skills, sessions, "You": what the tutor has noticed about your understanding, the
  tutor's notes), and
  **Questions** (yours: each kept question with the skills its answer builds on and how many
  are in place, and every question you asked along the way with its reply; the button carries
  the number still open).
- **Keyboard:** `?` lists every shortcut (also under the gear, Shortcuts).
- **One box:** you just write. A line you begin with `?` is a question of yours, which the tutor
  quotes and answers on its own; a line begun with `>` is a note to the tutor; the rest answers
  the question shown above the box. A reply that grades an answer shows what it grades (a "re:"
  handle, open when the question and your answer aren't right above it). Settings has the
  Answer / Ask pair instead.
- **Two threads** (experiment): the tutor runs a second, related thread, shown with the first as
  one conversation (each message marked A or B; tabs in Settings). After you send in one, the box
  goes to the other's question, whose reply is usually ready, so you don't wait while it writes
  (`t` switches). Tick "Stay here" to keep to one thread for a while; the tutor is told. A reply that comes while you have a question open waits, and appears right
  after your next send (a line under the conversation says it is ready; "Show it now" shows it);
  the answer to a question you asked or a button you pressed comes at once.
  The tutor can prepare review questions for the second thread ahead: you get them one at a
  time, the next right after your answer. While you are typing, nothing that arrives moves the
  view, your text or the question it answers.
- A message the tutor put right afterwards changes where it stands, marked **corrected**, with
  the earlier version one click away.
- **I'm going away** (coffee-cup button): one click, nothing to choose. One maintenance session
  (`docs/jobs/maintain.md`) starts by asking what in the whole system cost you or the agents time
  or quality since its last run, measured from the journals (how long you waited, how long the
  replies were, which of your messages said something didn't land, how big a tutor's start is),
  and changes something about it. Then it looks at what's waiting and decides: small things it
  does itself; larger work goes to helper agents briefed with the job guides: the builder
  (implements your feedback, with tests), the reviewer (reads recent sessions with fresh eyes:
  gaps, links between topics, process ideas), the wiki editor (the tutor writes the pages as it
  teaches; the editor splits, merges and tidies them as they grow), visuals, the janitor (code
  tidying). It waits for them, has an independent agent review every app change, runs the whole
  test suite, and leaves one report. About once a week an open run comes first
  (`docs/jobs/open.md`): no work list, a fresh look at your goals and real conversations, and
  what would teach better; the maintenance session follows it in the same away run. `bin/learn away builder wiki` still runs chosen jobs directly.
  A switch in the same popover, off by default, lets the tutor start the run: it is told when new
  feedback, unreviewed lessons or wanted drawings are waiting, and decides (`bin/learn away start
  "why"`; at most every 12 hours, `app/autorun.js`). Such a run may go on beside your lesson, so it
  prepares its work apart and brings changes to the app in during a pause: `bin/learn activity`
  shows it when you were active and whether you are there now.
- **When something needs you:** an agent that needs your OK on a change (a decision about your
  goals or your taste), or runs into what only you can fix (a login that expired, a permission, a
  tool to install), leaves a few lines, and the away button shows a number. Clicking it opens
  "Waiting on you": each decision with the agent's recommendation and its choices as buttons (or
  Yes / No), Not now, and a line of your own if you like (Send sends it alone), each fix with Done / Dismiss. Your answer goes back to the agents
  by itself. Everything else the agents decide and fix themselves.
- The UI picks up code changes by itself when you're idle, or shows an "Updated · reload" button,
  so it never blinks while you read.
- **Tell it how you learn, and what to change in the app:** the gear button in the
  toolbar opens the System page. "How to teach me" is your instructions to every tutor, the
  "In my own words" section of `data/learner/profile.md` in your data repo: yours alone (the
  agents never edit it, and it overrides what they derive), committed when you save, and a running
  tutor gets the new version with your next message. A new profile starts with "Crocker's rules."
  "Change the app" saves remarks to `feedback.md` for the builder without interrupting the tutor,
  or with "Tell the tutor now" sends them to it as well (that talk stays in the conversation,
  dimmed and folded, and out of your wiki, sessions and stats); what's still open is listed below.
  "Settings" has the few switches there are (glossary suggestions while you type, theme), and
  "Status" shows the machinery: the tutor session, tokens used, reply times, whether every
  message was delivered, background jobs, the server. What isn't measured says so.
- **The words you keep forgetting:** when you start typing a glossary term in the answer box, a
  small list offers it with its definition (Tab inserts it; Settings switches this off). When the
  word is gone altogether, "Find term" under the box (Ctrl+Space) searches by what it means.
  The rest of the profile, and Notebook → You, is what the tutors have noticed; the knowledge pill
  there is what you know in a topic, as one file you can hand to any other tool.

**What the agents may do.** The tutor runs in a terminal nobody watches (you're in the browser)
and the background jobs run headless, so a permission prompt would stall them. By default both run
in Claude Code's auto mode (`--permission-mode auto`): any tool, with risky actions blocked by
Claude Code rather than asked about. That's what lets the tutor build a visualization mid-lesson,
and the builder job change the app and **commit to your clone** while you're away. Everything runs
on your own Claude Code subscription or API usage. To keep the agents on a shorter leash, set
`tutorPermissionMode` / `jobPermissionMode` (or `"tutorPermissions": "ask"`) in
`data/config.json` (see `docs/formats.md`, "config.json"). On the first run Claude Code may ask you
to trust the folder in the terminal.

The web server listens on 127.0.0.1 only and answers only pages it served itself (requests from
other sites are refused), since what you type there reaches agents that run commands. On a server
(`bin/learn --host <ip>`, see `docs/setup.md`, "Running on a server"), requests from other machines
must also carry an access token (a cookie set by the link `bin/learn status` prints); requests from
the machine itself, an SSH tunnel included, work as before. `app/access.js` has the details.

### Long sessions

The status button (top right) shows the tutor's context use, and it is a light: it turns yellow
when a fresh tutor would be sensible at your next break (the context is 70% full, or replies have
slowed down) and red when it should be restarted now (90%, or a message that got no reply), with
the reason on hover. You don't have to act on it: at the threshold the tutor saves
its notes and a fresh session takes over by itself; you see "switching tutor" for a few seconds.
**Fresh tutor** in that popover does it on demand, as soon as the tutor is between replies and
without asking the old one for anything first (the new one reads the old session's messages);
**Restart now** is for a stuck tutor. Nothing is lost, because everything lives in files rather
than in the conversation.

## Your data

Everything personal lives in `data/` (gitignored in this repo, and **its own git repo**, created
on first run):

```
data/topics/<slug>/     skill tree, glossary, notes, map, pages, journal, …  (one per topic)
data/learner/           profile.md (how you like to learn), knowledge.md (across topics),
                        pills/<topic>.md (what you know in a topic, as one portable file)
data/feedback.md        your remarks about the app, worked through by the builder
data/reports/           what the background jobs did
data/config.json        optional settings (agent, thresholds)
data/state/             runtime only (message queue, tutor session, job state, unsent drafts); not versioned
```

The code in this repo contains no personal data, so it can be shared as is, and your data is
versioned on its own: push `data/` to a private repo of yours to back it up or to use it on another
machine.

**Keeping it in a repo of your own.** `data/` *is* a repo of your own: clone it there on another
machine (`git clone <your private repo> data`). If you want one repo for everything you learn,
other tools' folders or your own notes can sit next to `topics/` in it, and `learner/` (what you
know and how you learn) is plain markdown any tool or agent can read.

Keep `data/` a real folder inside the checkout rather than a symlink to somewhere else. The agent
is started in the checkout, and its permissions follow real paths: through a symlink, every read
and write of your data asks first. (`LEARN_HOME=/path` and `"learner": "../somewhere"` in
`config.json` still work, for setups that need them; `bin/learn status` shows where everything is.)

**A read-only copy, to show someone.** `bin/learn readonly [dir] [--topic a,b]` writes a folder of
plain files (default `~/learn-readonly`) that any static web server serves, at any path
(`https://host/learn-demo/` works): the app's `web/` and, under `api/`, what the server would answer
for the chosen topics (all by default), as JSON files, with their pictures, visuals and the attached
images and PDFs their messages show. There is no server code in it, no agent and no Node needed,
and nothing in it can change anything: the page (`web/js/readonly.js`) answers the app's requests
from those files, refuses every write in the browser without sending it, and leaves out every way
to write (the input, the tutor's status, Away, the System page, buttons that ask the tutor for
something). A "Read-only copy · <date>" mark stays in the toolbar. It leaves the machine, so it
holds the learning and not the person: never what is marked private (`:::private`, `bin/learn
private`), app talk, rubrics and answer keys, `feedback.md`, decisions, reports, `state/`,
`config.json` or other attached files; `--learner` adds the learner model (profile, knowledge,
pills), the tutor's notes about you (notes.json, and the misconceptions and notes on the skills
in topic.json) and your asides to the tutor. The command prints what went in,
what was left out, and the line to look at it first (`python3 -m http.server`). Making it again in
the same folder replaces it; it refuses a folder with anything else in it, and one inside `data/` or
the code checkout. `app/readonly.js` makes it.

## Updating

The app looks for a newer version by itself: about once a day the server runs a plain `git fetch`
of the branch's upstream (nothing personal is sent; no login prompt can appear; a failure is only
"couldn't check", noted on the System page). When the remote has commits this checkout doesn't,
the gear button gets a small blue dot, and System → Status lists them with an "Update now" button
(`app/update.js`; `bin/learn update` is the same from a terminal, `bin/learn update --check`
fetches and lists, `bin/learn status` and `doctor` show the version).

Updating is a fast-forward (`git merge --ff-only`) and nothing else. It is refused, with the
reason, when the checkout has uncommitted changes in tracked files (an agent at work), or commits
of its own that the remote lacks (the builder job and the developers commit here: ahead or
diverged is theirs to push or rebase, and a diverged checkout gets no dot, since the learner can't
act on it). It also waits while the tutor writes a reply, a tutor starts, a message is on its way
or background jobs run. After it, the server restarts into the new code, the browsers reload the
pages (at the same place), and the running tutor is told at its next message what came in and which
guides changed. The launcher in the terminal keeps the code it started with until `bin/learn` is
next started. `state/update.json` keeps when it last checked and what the last update brought; no
remote, no upstream branch, a detached HEAD or not a git checkout all just make it "not
available". Your data is in `data/`, its own repo, and an update never touches it (one that would write there, or over any file git ignores, is refused). The command is
`bin/learn` for historical reasons (the repo is socratic-tutor, the UI says "learn").

## Setup and troubleshooting

`bin/learn doctor` checks what's needed (Node 22+, git, the agent CLI and its login, Chrome for
the tests); `bin/learn` runs the same checks before it starts. `docs/setup.md` is the guide an
agent follows to get a machine ready.

## Agents

The tutor and the background jobs are CLI agents. Claude Code is the default; Codex, Gemini
CLI and Antigravity (`agy`) are built in, and any other agent that can run shell commands works through its command line
in `data/config.json` (see `docs/formats.md`, "config.json", and `app/agent.js`). The tutor can
run on one while the jobs stay on another, and each course can have its own: the learner chooses it
from the tutor status (agent, model by version, effort; a newer version is said there and never taken by itself, `app/models.js`), and a course without a choice goes on with whoever taught it last. One tutor
runs at a time, so writing in a course that another one teaches replaces the session, as a topic
switch always did (`app/tutors.js`; `docs/setup.md`, "Another model as tutor"). Each tutor message records which agent and
model wrote it. All instructions the tutor needs are in
`AGENTS.md` and `docs/`, not in any agent-specific place.

## How it works

```
browser ──POST /api/send──▶ server ──▶ state/inbox/*.json ──▶ `bin/learn wait` (tutor, in background)
browser ◀──SSE── server ◀── data/topics/<slug>/journal/*.jsonl ◀── `bin/learn post` (tutor reply)
```

- `bin/learn` (the launcher) starts the server and supervises the agent in your terminal. It
  replaces the session on handoff or topic switch, restarts the server if it dies, and at every
  start puts messages a previous tutor picked up but never answered back in the queue. It opens a
  browser tab only when none is connected. Quitting the agent ends it all; an agent killed by a
  crash signal (out of memory, a segfault) after it ran a while is replaced by a fresh one; an
  agent that exits with an error code ends `bin/learn` but leaves the server up, so the page says
  the tutor is offline rather than losing its connection (`app/launcher.js`).

What keeps a message from getting lost, and where to look when one seems to:

- The browser keeps the text in the box (read-only, "Sending…") until the server has saved it;
  sends retry through a server restart, and a client id stops a retry from posting twice. A
  failure is shown next to the box, with the text still there.
- One event stream per browser, however many tabs are open (a Web Lock picks the tab that holds
  it; the others get its events over a BroadcastChannel). A browser allows six connections to a
  host, and one stream per tab used to use them all up, so sends just hung. Web Locks exist only
  in a secure context, which the app reached from another machine over plain http is not: there a
  tab closes its stream 5 s after it is hidden and reopens it, catching up, when shown, so only
  the tabs in view hold one (a hidden tab then doesn't count new replies in its title). And every
  request the learner waits on ends after about 20 s with "The server didn't answer. Too many
  tabs…?" rather than hanging (`fetchT`, `postJSON` in `web/js/app.js`).
- What is written and not sent is on every machine the learner opens the app from (#304). The
  browser's own copy (localStorage) comes first, at every key; `web/js/drafts.js` sends it to
  `state/drafts.json` (`app/drafts.js`, `/api/drafts`) a second after the typing pauses, at once
  when the page is left, and takes in what others wrote when the page is opened, looked at or told
  of a change. The server numbers the changes, so no clock matters, and refuses a save made on an
  older state; the browser then decides (`web/js/draftmerge.js`, one table; `draftsync.js` carries
  it out). One rule stands above the table: a box with something in it is emptied or replaced only
  when its text is exactly one that was sent, or exactly the last one both sides had. Anything else
  stays, and the other text is one line over the box. A send clears its draft in the same request
  and the server remembers the last few texts sent, so a machine that slept through it drops those
  words instead of bringing them back. An old draft in a browser that never shared any is only
  offered to the others. The words' own question is the one they are sent to, even before it has
  reached the page; an emptied box forgets it. `test/drafts-sim.mjs` runs two machines at random
  against the server's code: change anything here, run it with a few thousand seeds.
  With the words go the question they answer, the files' names, a quoted passage, picks and
  equations; not the caret, the box's size, which thread is on screen or the settings. Without the
  server, drafts are the browser's alone, as they were, and go up later.
- "Delivering…" shows only while the message is in `state/inbox/` (the status carries the queue),
  and "thinking" ends when the tutor listens again, so neither can stick.
- A message `wait` takes from the queue is printed to the tutor or goes back in the queue: the
  claimed file stays (`….json.<pid>`) until its text is written to stdout, and every other way
  out of that process puts it back. What was printed is recorded in `state/delivered.json`; one
  that is still unanswered two minutes later, with the tutor listening again, is printed again
  once (`DELIVERED AGAIN`), by the `wait` that is running, with nothing for the learner to do.
  After that the thread says "No reply yet" next to it, with the restart button.
- With a message waiting, no `wait` running and the agent quiet for five minutes (its turn ended
  without a reply or without re-arming the listener), the server's watchdog replaces the tutor;
  the launcher requeues what's unanswered for the fresh session. `server.log` says when and why.
- A CLI command never ends with exit code 0 and no output because the server went away
  mid-answer: that is an error, and `wait` prints its message before it talks to the server.
  `wait` ending with 0 and nothing printed is an error by construction (its exit handler), and
  being stopped by a signal says so.
- `wait` checks that what it prints can be read: an agent harness gives a background command a
  file as stdout and reads it by name afterwards, and a write into a file deleted meanwhile
  succeeds and reaches nobody. Once its output file has lost its name (or stdout is `/dev/null`)
  it stops with an error before taking a message, so the tutor starts a new one.
  `state/wait.log` has a line for every start, delivery and end of a `wait`: where its stdout
  led, which message it printed, how many bytes, the exit code.
- `state/server.log` has a timestamped line for every message received, picked up and posted, and
  every restart. A restart first checks that the new code loads, and keeps the old server if not.
- The System page's Status tab (`GET /api/system`, `app/sysstats.js`) reads those same files: the
  delivery counts come from `server.log` (a message picked up twice was handed over again), reply
  times and per-day counts from the journals' last seven day files, tokens from the agent's
  transcript (`app/agent.js` `usage`), job runs from `state/jobs.json`. The server also keeps
  `state/sessions.json`, one line per tutor session with the context size it ended at. The tutor's
  status light (`tutorHealth`, sent with every status event) is computed from the same signals.
- Journal appends, notes, terms and levels are written under a lock (`state/locks/`): the
  server, the tutor's parallel CLI calls and the jobs all write the same files.
- `app/`: Node server, storage, launcher, agent adapter, background jobs, topic checker. No
  dependencies. `web/`: the UI as plain ES modules; `web/viz/` holds visualization components.
  What the UI and the CLI both need (reading the journal, terms, markup, choice questions, the
  Kept count: `journal.js`, `terms.js`, `markup.js`, `choice.js`, `forms.js`, `kept.js` and others) lives in
  `web/js/`, touches no DOM, and is `require`d by `app/`, so it is written once: a helper both
  sides need goes there.
- `components/<name>/`: reusable pieces (the 3D body today), each with its own server side, browser
  side and README, reaching the app only through `app/host.js` and `web/js/host.js`, and wired in
  by one line each in `app/components.js` and `web/js/components.js` (commands, routes, topic
  files, checks, Notebook tabs, markup). Only a component's `web/` is served, at
  `/components/<name>/web/`. Course material made with one stays in the topic's folder, its
  downloads in the data home's `cache/`. Why and how: `components/README.md`.
- `docs/`: `protocol.md` (the tutor's loop), `method.md` (how to teach), `bootstrap.md` (new
  topics), `formats.md` (files and markdown extensions), `design.md` (UI principles),
  `roadmap.md`, `jobs/` (background job prompts). `AGENTS.md` is the entry point for agents.

## Tests

`bin/learn test` copies `test/fixture/` (a synthetic topic that uses every feature, an empty one,
and a learner profile) to a temp dir, starts the real launcher with `test/fake-tutor.mjs`
standing in for the agent, and drives the UI in headless Chrome: rendering, hover cards, sending,
grading, handoffs, a new topic with a topic switch, background jobs, every view, both themes.
Screenshots go to `test/out/`. `--real` also renders every message of your real topics from a
read-only copy; `--headed` shows the browser. It never touches `data/` or a running tutor.
