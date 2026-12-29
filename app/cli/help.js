// `bin/learn help`: every command, with what it takes. A command that changes changes here too.
'use strict';
const S = require('../store');

const commands = {};

commands.help = () => {
  console.log(`bin/learn [topic] [-c] [--no-open] [--host ip] [-- agent args]   web UI + idle tutor + browser; the only
                                         command the learner needs (already running? it just opens the browser).
                                         -c continues the last agent session instead of a fresh one
                                         --agent claude|codex|gemini|agy [--model m]: the tutor's agent and model for this run
                                         (each course's own tutor is chosen in the app, from the tutor status, and wins;
                                         config.json "tutorAgent" / "tutorModel" set the default; the background jobs keep theirs)
                                         --host 0.0.0.0 (all addresses) or one IP: reachable from other machines, with an
                                         access token (bin/learn status prints the link; docs/setup.md, "Running on a server")
bin/learn ask-learner "what changes, your recommendation and why" [--item n] [--options "A|B"]   a decision for the
                                         learner: on their "Waiting on you" page (the away button); n: the feedback item it decides
                                         (the answer is written on it). --options: the choices as the buttons themselves (2-5, a few
                                         words each), so they pick the thing, not "yes" to a description of it; without: Yes / No.
                                         Not now is always there. No text: list · --done <n> "why": close it unanswered
bin/learn needs-you "what's wrong, what it holds up, what to do"   something only the learner can fix (a login, a permission,
                                         an install): on the same page. No text: list · --done <n> "what you saw": it's fixed
bin/learn allow [code] [--list]          let in the browser from another machine that is waiting (with several: the code on its page); you type this, never an agent
bin/learn second-opinion <brief.md | -> [file…] [--agent x] [--model m]   another model reads copies of the files and
                                         answers; it can't run commands or change anything (reviews: docs/jobs/maintain.md)
bin/learn doctor                         check this machine has what's needed (Node, git, the agent and its login, Chrome)
bin/learn update [--check]               a newer version of the app on its git remote: --check fetches and lists it; plain
                                         fast-forwards a clean checkout when the tutor is idle (the System page's button)
bin/learn serve [--host ip]              web server only (http://localhost:${S.PORT})
bin/learn demo [--empty|--real] [--port n] [--no-open] [--keep]   the UI on a throwaway copy of the demo data
                                         (--empty: the first-run screen; --real: your topics), with a fake tutor
bin/learn test [--only text] [--section heading|file] [--headed] [--keep] [--real]   acceptance tests (fixture data, fake tutor,
                                         headless Chrome; --real also renders your topics, read-only)
               [--parallel [n]] [--coverage]   the sections n at a time (4), each apart · which functions no test ran
bin/learn pill [t] [--write] · pill --all    what you know in a topic, as one portable file (learner/pills/<t>.md)
bin/learn share check [--history] [--terms] · share export <dir>   personal traces in the code repo · a fresh repo to publish
${require('../components').help()}
bin/learn readonly [dir] [--topic a,b] [--learner]   a read-only copy of your learning to show someone: plain files for any
                                         web server, nothing in it can change anything (default ~/learn-readonly; --learner: your profile too)
bin/learn away [jobs…] | --list | --snapshot   learner is away: one maintenance session looks at everything and decides
                                         (about weekly an open one instead); or run these jobs: maintain, open, builder, reviewer, wiki, visuals, janitor, task
bin/learn away start "why"               (the tutor) the same run when there is work for it, if the learner lets the tutor start it; the why is shown to them
bin/learn activity [--days n] | --quiet <min>   when the learner was active and how long the pauses were, and whether they are here now
                                         (--quiet: exit 0 once they have done nothing for that many minutes)
bin/learn away did <job> "what"          (the maintenance session) a kind of work done without a run of its own, e.g. a review
bin/learn away log [--as <role>] "what"  (a background job) a line of your own in the run's progress log, which the learner sees live

Tutor commands (docs/protocol.md). [t] = optional topic, defaults to the current one:
bin/learn resume [t]                     everything needed to pick up a topic, in one compact print
bin/learn wait                           block until the learner sends something
bin/learn post [--topic t] [--skill ids] [--grade v] [--grade-of msg-id] [--grade-skill id] [--note s] [--expect rubric] [--force]  < markdown
bin/learn post --meta [--topic t]  < markdown   a reply about the app (to a META message), kept out of the lesson
bin/learn grade [--topic t] <answer-id> <verdict> --note "why"   change a grade given already (append-only: the latest counts)
bin/learn post --corrects <msg-id> --note "what changed"  < markdown   put right a message you posted, in place: the
                                         learner sees the new text there, marked "corrected", the earlier version one click away;
                                         a note that names it (note --corrects) records it, and closes when nothing is left
bin/learn post --track a|b …             with two threads open: the thread this message belongs to (required then). The app
                                         holds a reply while the learner has a question open and shows it at their next send
                                         (not the reply to their ask or button: shown at once)
bin/learn post --now --track a|b …       not held: shown at once (a correction of what they are working on right now)
bin/learn post --queue --expect "…" …    a review question prepared ahead (thread b): the app holds them and shows the
                                         learner one at a time, at their next send; each answer is graded on its own (--grade-of)
bin/learn post --key b|a,c …             a choice question ("- [ ] …" options in its :::question): the right option(s), for
                                         you and the app only; the app grades the learner's pick the moment they send it
                                         an answer form ("[answer: point]" or "[answer: math]" as the last line in its :::question,
                                         docs/formats.md): for point, the named regions, as '<json>' or @file.json
bin/learn track [t] [open "title a" "title b" | rename a|b "title" | close]   two threads (experiment against latency; docs/method.md)
bin/learn latency [t] [--days n]         how long the learner waited for replies (and how often two threads hid it)
bin/learn signals [t] [--since date|msg-id] [--days n] [--all]   learner messages that read like a miss ('don't understand',
                                         'which table?'), each with the tutor message it answers and its length; reply lengths;
                                         the answered questions closed without a grade
bin/learn meta [t] <id>… [--off]         tag past entries as app talk (append-only; --off takes the tag back)
bin/learn private [t] <id>… [--off]      mark learner messages about their own health (illnesses, medication, supplements):
                                         a shared view would leave them out; nothing changes on screen
bin/learn question withdraw [t] <id> [--note "why"]   close an open question nobody will answer (passed over, no longer
                                         needed) without asking a new one; review questions held behind it come through
bin/learn question reopen [t] <id> [--note "why"]     the learner's "answer" was only a remark ("I already answered that") or a
                                         question back: it reads as a message of theirs from then on, the question it closed is
                                         open again, and your reply to it, if the app was holding it, is shown now
bin/learn level [t] <skill> <0-5> "reason"
bin/learn covered [t] <skill> [n,n…]     what the skill's page still calls uncovered (its "unknown" list); with numbers, those were taught: off the list
bin/learn focus [t] <skill>              set the current focus
bin/learn round [t] [to <level> | next | off]   rounds: the topic in passes, every skill to a level, then deeper
                                         (docs/protocol.md "Rounds"); no argument: how far the current one is
bin/learn note <review|hole|parked|misconception> [--skill id|@foundation] [--ref msg] [--due 3d] [--corrects msg[,msg]] [--in-lesson] "text"
                                         --corrects: an error of the tutor's own, in those messages: resume lists it first ("Put
                                         right"), post --corrects of the last one closes it; --in-lesson: to be said in a lesson too
                                         (closed by note done)
bin/learn note question [--needs 2.1,2.3,@chem] [--ref msg[,msg]] [--short "the answer in a line"] [--answer msg] [--remark "…"] [--skill id] [--by msg] "the question"
                                         a question of the learner's, kept until answered properly; --needs: the skills the
                                         answer builds on, in order (the Questions page shows how far away it is, from their
                                         levels); --by: asked and answered in full at once
bin/learn note update <id> [--needs ids|none] [--ref msg] [--answer msg] [--short "…"] [--remark "…"] [--corrects msg|=msgs|none] [--in-lesson] [--skill id] [--kind k] ["new text"]
                                         change a note in place (--ref / --answer / --corrects add: asked again, another answer)
bin/learn note done <id> ["outcome"] [--by msg]  ·  note list [--all]  ·  note show <id>  ·  note questions [--all]
bin/learn summary [t] <skill> "- bullet with (msg:…) links"   append to a skill's summary
bin/learn term add [t] "name" --short "…" [--skill id] [--full …] [--native "its name in the learner's language"] [--roots "angio = vessel; tensin = tension"] [--hook "a memory hook"] [--local "its name or use where they live"] [--aliases a,b] [--parts …] [--see …] [--refs …] [--context] [--body "…" | --body - < file]
                                         --context: named so the learner can follow, not to learn (no level shown)
bin/learn term set [t] "name" --context | --core   change it later (core, to learn, is the default)
bin/learn term set [t] "name" [--roots "…"] [--hook "…"] [--local "…"] [--native "…"]   one of these lines on a term that exists ("" takes it out)
bin/learn term show [t] <name>  ·  terms [t]  ·  terms-missing [t] [--last n | --all]   bold phrases not in the glossary
bin/learn names [t] [--skill id] [--last n] [--json]     the real names hung on simplified wording with [x](more:name | detail)
bin/learn term pages [t]                 terms with their own page (terms/<name>.md), and the most-mentioned ones without
bin/learn tree [t]                       print the skill tree as an outline · tree [t] --set < outline  (replace it)
bin/learn legend [t] [set <key> <#color> "label" [--term name] | rm <key>]   colours for recurring things in diagrams
bin/learn log [t] "what happened"        append to today's entry in log.md
bin/learn feedback "remark"              a note for the builder about the app or the process (not the lesson)
bin/learn feedback [--all] [--full] · feedback show <n> · feedback done <n> "what changed (commit)"   the queue by number
                                         (#n: the item on line n of feedback.md); whoever finishes an item ticks it with done
bin/learn pending [t] · recent [n] [--topic t] [--full|--raw] · msgs [t] --skill id · status · grep [-i|--case] <regex> [--topic t]
bin/learn shown [t] [skill…]             per skill, each graded question and what its answer turns on: what the learner
                                         has shown, to check reviews against before posting them (all skills if none named)
bin/learn taught [t] "a fact" ["another" …] [--all]   was it said in the lessons, however it was put? The closest sentences (id, when, in the open
                                         or a fold), the graded questions near it, the page that has it, or "nothing close": for the facts a question needs,
                                         before you ask it, and when the learner says it was never given
bin/learn show [--topic t] <id> [--raw] [--previous] · show <topic>/<id>   a message in the reading view (drawings folded to a line); --raw: its exact source (for post --corrects). Ids repeat across topics
                                         (msgs and grep leave out app talk; --all includes it)
bin/learn image [t] <Commons file/URL | file --author a --license l> · image search "words" · image list [t]
                                         keep a real image in the topic (offline, credited): ![caption](media:<file>)
bin/learn viz-check [t] <msg-id | file.md | ->   draw the viz blocks headless (light + dark, and once in a narrow column): JS errors, hidden,
                                         overlapping, cut-off or tiny text, a picture too busy to read, and PNGs to look at; run it right after posting a drawing
bin/learn visuals [t] [find <words> | show <name>]   drawings and animations prepared ahead: ![caption](visual:<name>?step=2);
                                         each with how much there is to read in every frame (labels/words, BUSY), from its last check
bin/learn visuals [t] want "what, and why" [--skill id] [--ref msg-id]   ask for one (the visuals job builds it)
bin/learn visuals [t] check <name>|--all [--mid] [--live 20] [--with "upto=2"]… · ready <name> --reviewed "…"   render every step (and each --with variant) to PNGs, --live: let it play · mark it reviewed
bin/learn visuals [t] drive <name> [--with "step=2"] [--click "Next"]… [--drag "Push=0.75"]…   open it live, press and drag in that order, a PNG after each
bin/learn check [t]                      validate topic files (JSON, skill ids, links, map) after editing
bin/learn wiki [t] [--all] [--only old,untold,fog,ahead,link,dup,size,behind,stale,nofog] [--json]   the wiki for its reviewer: pages with their skills
                                         and sizes, fog that may have lifted (review questions don't count), untaught skills outside fog, broken
                                         links, what no page tells, pasted blocks, chapter pages behind the lessons
bin/learn wiki <t> --read <file>…        pages read against the lessons and rightly left as they are: what came
                                         before no longer flags them (wiki-read.json in the topic); a glossary
                                         card still true after a correction: glossary.md#<term>; cheatsheet.md; a message id:
                                         what no page tells of it belongs on none
bin/learn commit "message" [-- path…]    commit the learning data (the data home and learner/, in whichever repo holds
                                         them); with paths, only those (relative to the data home), so a job and a
                                         tutor don't commit each other's files; then pushed in the background when the repo has a remote
bin/learn push                           push the learning data to its remote now (a failure goes on the app's "Waiting on you" page)
bin/learn handoff [--topic t] [--reason s]   end this tutor session; a fresh one takes over
bin/learn new <slug> "Title"             create an empty topic (the learner usually does this in the browser)
bin/learn import <transcript.jsonl>... --topic t   import old terminal sessions

Data lives in ${S.ROOT}${S.ROOT !== S.realish(S.ROOT) ? ` (→ ${S.realish(S.ROOT)})` : ''}${S.LEARNER_OUTSIDE ? `, the learner folder in ${S.LEARNER}` : ''}.
To use your own repo, clone it as data/ (a real folder: through a symlink the agent's permissions prompt on every file); LEARN_HOME points elsewhere (docs/how-it-works.md, "Your data").`);
};

module.exports = { commands };
