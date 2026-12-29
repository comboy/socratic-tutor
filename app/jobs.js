// Background jobs that run while the learner is away ("I'm going away" in the UI, or `bin/learn away`).
//
// Each job is a headless agent run (app/agent.js) with the prompt in docs/jobs/<name>.md plus a
// short context header. Jobs run one after another in a detached runner process, so they survive
// the server restarting itself. State: state/jobs.json. The run's progress log:
// state/jobs/<stamp>-<name>.log, one short line per step ("14:05:12 [maintain] Read app/jobs.js",
// from the agent's event stream where the adapter has one, app/agent.js progress(); otherwise its
// output as it comes), which the "I'm away" popover shows live. The agent's final message becomes
// a report in reports/<stamp>-<name>.md (same stamp), which the UI shows.
//
// The button doesn't ask which jobs: the learner only signals that they're away. One maintenance
// session (docs/jobs/maintain.md, given snapshot() of what's waiting and what the system cost since
// the last run) decides what's worth doing, does the small things itself and hands larger work to
// subagents briefed with the other guides (builder, wiki, …), awaits and merges them, and writes one
// report. About once a week (config "openEvery", days; 0: never) an open run comes first
// (docs/jobs/open.md): no work list, a look at the whole thing; the maintenance session follows it
// in the same away run and clears the queue, the open run's findings included. (Until 2026-12-04
// the open run replaced the maintenance one: the owner came back to 18 open items after a run they
// had been told would leave none.) Why one session and not a planner
// followed by fixed jobs: after planning nobody held the whole picture, and nobody's first duty was
// the system itself (the owner's request, 2026-12-02).
//
// The tutor can start the same run when it knows of work, if the learner switched that on
// (app/autorun.js). They may then be in a lesson while it works: the prompt says which it is.
//
//   bin/learn away                     maintain, or open then maintain when one is due (config "awayJobs" overrides)
//   bin/learn away builder wiki        these jobs, in this order, each a fresh headless run
//   bin/learn away start "why"         (the tutor) the same run, through the server; refused with the reason when it may not
//   bin/learn away did <job> "what"    (the maintenance session) record that a kind of work was done, so
//                                      "last reviewed" and the like stay true when a subagent did it
//   bin/learn away log [--as <role>] "what"   a line of your own in the running job's progress log (a milestone)
//   bin/learn away --snapshot          what the maintenance session is shown
//   bin/learn away --list | --stop
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFileSync } = require('child_process');
const S = require('./store');
const T = require('./session');
const { agent, agentEnv, modelFor, modelMatches } = require('./agent');
const Auto = require('./autorun');
const Activity = require('./activity');

const JOBS_DIR = path.join(S.CODE, 'docs', 'jobs');
const STATE_FILE = path.join(S.STATE, 'jobs.json');
const LOGS = path.join(S.STATE, 'jobs');
const BIN = path.join(S.CODE, 'bin', 'learn');

// name -> { title, desc } from the first lines of docs/jobs/<name>.md ("# Title" + first paragraph).
const MAINTAIN = 'maintain', OPEN = 'open';
const SESSIONS = [MAINTAIN, OPEN];   // the runs that look at the whole (the others are the guides they hand out)
function available() {
  let files = [];
  try { files = fs.readdirSync(JOBS_DIR).filter(f => /^[a-z][a-z0-9-]*\.md$/.test(f)); } catch {}
  const order = ['maintain', 'open', 'builder', 'reviewer', 'wiki', 'visuals', 'janitor', 'task'];
  return files.map(f => {
    const text = S.readText(path.join(JOBS_DIR, f), '');
    const title = (text.match(/^#\s+(.+)$/m) || [])[1] || f.slice(0, -3);
    const desc = (text.replace(/^#.*$/m, '').split(/\n\s*\n/).map(s => s.trim()).find(Boolean) || '').replace(/\s+/g, ' ');
    return { name: f.slice(0, -3), title, desc };
  }).sort((a, b) => ((order.indexOf(a.name) + 1) || 99) - ((order.indexOf(b.name) + 1) || 99) || a.name.localeCompare(b.name));
}

// An open run is due when none ended well in the last `openEvery` days (default 7) and a maintenance
// run has ended well since the last one (so two open runs never follow each other, and the first
// run after this was built is an ordinary one). -> { due, last, every }
function openDue(st = readState()) {
  const n = Number(S.config().openEvery ?? 7), every = Number.isFinite(n) ? n : 7, ok = st.history.filter(h => h.exit === 0 && !h.via);
  const last = ok.filter(h => h.name === OPEN).pop() || null;
  const maintSince = ok.some(h => h.name === MAINTAIN && (!last || h.endedAt > last.endedAt));
  const due = every > 0 && maintSince && (!last || Date.now() - Date.parse(last.endedAt) >= every * 86400e3);
  return { due, last: last?.endedAt || null, every };
}
function defaultRun(st) { return S.config().awayJobs || (openDue(st).due ? [OPEN, MAINTAIN] : [MAINTAIN]); }

// The history keeps the last 50 entries, and the last of each job besides: "when was it last done"
// and openDue() read it, and `away did` entries would otherwise push a week-old run out.
function trimHistory(h) {
  const keep = new Set(h.slice(-50));
  const last = new Map(); for (const x of h) if (x.exit === 0) last.set(x.name + (x.via ? '' : ':run'), x);
  for (const x of last.values()) keep.add(x);
  return h.filter(x => keep.has(x));
}
function readState() { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return { runner: null, current: null, queue: [], history: [] }; } }
function writeState(st) { S.ensureDir(S.STATE); S.writeJSON(STATE_FILE, st); }
// The runner's pid alone isn't proof: after a reboot or a crash that pid can belong to anything,
// and "jobs running" blocks the server's code reloads. So it must also be a learn process.
const runnerCheck = { pid: 0, ok: false, at: 0 };
function isRunner(pid) {
  if (!T.alive(pid)) return false;
  if (process.platform === 'win32') return true;
  if (runnerCheck.pid === pid && Date.now() - runnerCheck.at < 30e3) return runnerCheck.ok;
  let ok = true;
  try { ok = /learn/.test(require('child_process').execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' })); } catch {}
  Object.assign(runnerCheck, { pid, ok, at: Date.now() });
  return ok;
}
function running(st = readState()) { return !!st.runner && isRunner(st.runner.pid); }

// What was kept (web/js/kept.js): answers to questions asked half a day or more after the skill's
// last lesson, and the taught skills that never had one, or whose last one missed. Where a review
// pays: a same-day pass is weak evidence, a later pass is done (docs/method.md, #228).
function keptLine(slug, J, meta) {
  const K = require('../web/js/kept.js'), mi = S.metaIds(J);
  // (skills as the page reads them: a message's own, and those tags.json adds; web/js/util.js)
  const tags = S.readJSON(path.join(S.topicDir(slug), 'tags.json'), {}) || {};
  const skillsOf = e => [...new Set([...(e.skills || []), ...(tags[e.id] || [])].map(String))];
  // (what the learner hasn't been shown yet, a held reply or grade, left out as the page does: web/js/util.js derive)
  const hidden = S.queueState(J, mi).hidden, Jv = J.filter(e => !mi.has(e.id) && !hidden.has(e.id));
  const { checks, bySkill, taught } = K.laterChecks(Jv, S.finalGrades(Jv), { skillsOf });
  const leaves = []; (function walk(a) { for (const s of a || []) if (s.children?.length) walk(s.children); else leaves.push(String(s.id)); })(meta.skills);
  const never = leaves.filter(id => taught.has(id) && !bySkill.has(id));
  const missed = leaves.filter(id => bySkill.has(id) && bySkill.get(id).at(-1) !== 'correct');
  if (!checks.length && !never.length) return '';
  const n = v => checks.filter(c => c.grade.verdict === v).length;
  const rest = [[n('partial'), 'partial'], [n('wrong'), 'wrong'], [n('skipped'), "I don't know"]].filter(([c]) => c).map(([c, w]) => `${c} ${w}`).join(', ');
  return `- kept (answers to questions asked ${K.LATER_HOURS} h or more after the skill was last taught): ${n('correct')} of ${checks.length} fully right${rest ? ` (${rest})` : ''}`
    + `${missed.length ? `; last such check not fully right: ${missed.join(', ')}` : ''}`
    + `${never.length ? `; ${never.length} taught skill(s) never checked that late: ${never.join(', ')}` : ''}`;
}

// Things each job may want to know about (shown next to the checkboxes in the UI).
// glossary terms of the focus skill (and its children) that have no term page yet
function focusTermsWithoutPage(slug) {
  const meta = S.loadTopicMeta(slug), G = S.readGlossary(slug), TP = S.readTermPages(slug);
  const near = new Set(); if (meta.focus) { const f = S.findSkill(meta, meta.focus); if (f) S.walkSkills([f], x => near.add(String(x.id))); }
  // only terms a posted lesson has taught (in bold): cards are often written ahead from a draft
  // lesson, and a page for a term not taught yet would be news to the learner (wiki run, 2026-12-13)
  let taught = null;
  try { const text = S.readJournal(slug).filter(e => e.role === 'tutor' && e.text).map(e => e.text).join('\n\n'); taught = new Set(require('./check').taughtTerms(slug, text).map(t => t.term)); } catch {}
  return G.filter(g => !S.pageForTerm(g, TP) && g.skills.some(x => near.has(String(x))) && (!taught || taught.has(g.term))).map(g => g.term);
}
function counts() {
  const out = { feedback: S.openFeedback().length, sessionsSinceReview: 0 };
  const last = readState().history.filter(h => h.name === 'reviewer' && h.exit === 0).pop();
  const since = last ? last.endedAt : '';
  out.focusTermsWithoutPage = 0;
  for (const slug of S.listTopics()) {
    out.sessionsSinceReview += S.readJournal(slug).filter(e => e.kind === 'session' && !e.handoff && e.ts > since).length;
    try { out.focusTermsWithoutPage += focusTermsWithoutPage(slug).length; } catch {}
  }
  return out;
}

// What it cost since the last look at the whole: per topic, how long the learner waited, how long the
// replies were, which of their messages read like a miss, how many answered questions closed without
// a grade (app/signals.js); how big a tutor's start
// is (resume's size) and how big its sessions grew. Measured, so the report's first section can say
// whether a change helped. -> lines
function processSignals(st, since) {
  const out = [];
  try { out.push(...require('./signals').snapshotLines(Date.parse(since))); } catch (e) { out.push(`- (could not be measured: ${e.message})`); }
  const env = { ...process.env }; delete env.LEARN_SESSION;   // (resume marks nothing seen without a session)
  const sizes = [];
  for (const slug of S.listTopics()) {
    try { const txt = execFileSync(process.execPath, [BIN, 'resume', slug], { env, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'ignore'] }); const n = Buffer.byteLength(txt); sizes.push(`${slug} ${Math.round(n / 1024)} KB (~${Math.round(n / 4000)}k tokens)`); } catch {}
  }
  if (sizes.length) out.push(`- a tutor's start: \`bin/learn resume\` prints ${sizes.join(', ')}`);
  // the learner's profile and knowledge are printed whole at every start of every topic: when they
  // grow past ~25 KB together, appended rules are drowning the ones that matter (12-05: 66 KB)
  try {
    const kb = f => Math.round(Buffer.byteLength(S.readText(path.join(S.LEARNER, f), '')) / 1024);
    const p = kb('profile.md'), k = kb('knowledge.md');
    out.push(`- of which the same in every topic: learner/profile.md ${p} KB, learner/knowledge.md ${k} KB${p + k > 25 ? ' (over ~25 KB together: worth condensing into one current picture)' : ''}`);
  } catch {}
  try {
    const recs = require('./sysstats').readSessions().filter(r => r.startedAt >= since && r.tokens);
    if (recs.length) { const t = recs.map(r => r.tokens).sort((a, b) => a - b); out.push(`- tutor sessions started since: ${recs.length}, context at their last look median ${Math.round(t[t.length >> 1] / 1000)}k tokens, largest ${Math.round(t.at(-1) / 1000)}k`); }
  } catch {}
  return out;
}

// What's waiting, for the maintenance session (and `bin/learn away --snapshot`): cheap facts it would
// otherwise spend its run collecting. It can look further itself.
function snapshot({ needs = true } = {}) {
  const st = readState(), now = Date.now();
  const ago = t => { if (!t) return 'never'; const h = (now - Date.parse(t)) / 36e5; return h < 1 ? `${Math.round(h * 60)} min ago` : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`; };
  const lastRun = n => st.history.filter(h => h.name === n && h.exit === 0).pop();
  const out = [`Now: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`];
  // (a run may go while they learn: what it lands, and when, follows from this)
  try { out[0] += `. The learner: ${Activity.nowLine(now)} (\`bin/learn activity\`: when they were active, day by day)`; } catch {}
  // since the last look at the whole (else a week)
  const lastWhole = st.history.filter(h => SESSIONS.includes(h.name) && h.exit === 0 && !h.via).pop();
  const since = lastWhole?.endedAt || new Date(now - 7 * 86400e3).toISOString();
  out.push('', `## What the system cost since ${lastWhole ? `the last ${lastWhole.name} run (${ago(since)})` : ago(since)}`,
    '(measured from the journals; a "miss" is a learner line that reads like one: skim them with the command shown)', ...processSignals(st, since));
  const od = openDue(st);
  if (running(st) && st.current?.name === OPEN) out.push('- open runs: this run is one');
  else out.push(`- open runs: ${od.every > 0 ? `the last: ${od.last ? ago(od.last) : 'never'}; one is ${od.due ? 'due: the next away run starts with one, then maintains' : `due about every ${od.every} days`}` : 'off (config "openEvery": 0)'}`);
  // the learner's answers come first: an answer is what unblocks an item, and the reason they answer
  // in the app at all is that the next run acts on it without anything more from them
  const qb = S.questionsBrief(S.localDate(new Date(since)));
  if (qb) out.push('', '## Decisions: open on the learner\'s page, and answered since the last run (questions.md; an answer is also on its feedback item)', qb);
  const fb = S.feedbackItems().filter(x => x.open), waits = new Map();
  for (const q of S.openQuestions()) if (q.item) waits.set(q.item, [...(waits.get(q.item) || []), q.n]);
  out.push('', `## Feedback queue: ${fb.length} open item${fb.length === 1 ? '' : 's'} (${path.relative(S.CODE, S.FEEDBACK)}; #n is the line the item starts on: \`bin/learn feedback show <n>\`, \`feedback done <n> "…"\`)`);
  for (const f of fb) {
    const t = `${f.date} (${f.source}): ${f.text.replace(/\s+/g, ' ')}`;
    const ans = t.length > 230 && t.match(/→ learner, \d{4}-\d\d-\d\d: (?:(?!→).)*$/);   // (the learner's answer is at the end: not cut off)
    out.push(`- #${f.n}${waits.has(f.n) ? ` [WAITING ON THE LEARNER: decision ${waits.get(f.n).join(', ')}; don't redo it]` : ''} ` + (t.length > 230 ? t.slice(0, 220) + '…' : t) + (ans ? ' ' + ans[0] : ''));
  }
  out.push('', '## Each kind of work: when it was last done (as a job of its own, or by a maintenance run: `bin/learn away did`)');
  for (const j of available()) { const r = lastRun(j.name); out.push(`- ${j.name}: ${r ? `${ago(r.endedAt)}${r.via ? ` (by ${r.via}: ${r.what || ''})` : ''}${r.report ? ` (reports/${r.report})` : ''}` : 'never'}`); }
  // the learner's reading list is these runs' to keep (docs/jobs/maintain.md, #209)
  { require('./readinglist').sweep(); let at = null; try { at = fs.statSync(path.join(S.LEARNER, 'reading.md')).mtime.toISOString(); } catch {} out.push(`- reading list (learner/reading.md, the Notebook's Books tab): ${at ? `last changed ${ago(at)}` : 'none yet: write one (docs/formats.md)'}`); }
  const failed = st.history.filter(h => h.exit !== 0).slice(-3);
  if (failed.length) out.push(`- recent failures: ${failed.map(h => `${h.name} (${h.exit}, ${ago(h.endedAt)})`).join(', ')}`);
  // a run that looks cut short, unless that job has had a whole run since
  const early = st.history.filter((h, i) => h.early && !st.history.slice(i + 1).some(x => x.name === h.name && x.exit === 0 && !x.early)).slice(-3);
  for (const h of early) out.push(`- ${h.name}, ${ago(h.endedAt)}, may have stopped before it was done (${h.early}; reports/${h.report}): read it and its log, see what it left (below, "work not on the current branch"), and schedule the job again if its work is unfinished`);
  const lastRev = lastRun('reviewer')?.endedAt || '', lastWiki = lastRun('wiki')?.endedAt || '';
  let check = null; try { check = require('./check'); } catch {}
  for (const slug of S.listTopics()) {
    let meta; try { meta = S.loadTopicMeta(slug); } catch { continue; }
    const J = S.readJournal(slug), last = J.at(-1);
    const sess = J.filter(e => e.kind === 'session' && !e.handoff);
    const learnerMsgs = since => J.filter(e => e.role === 'user' && e.ts > since).length;
    out.push('', `## Topic ${slug}: ${meta.title || slug}`, `- last activity ${ago(last?.ts)}; focus ${meta.focus || '-'}; ${J.length} journal entries`,
      `- since the last review: ${sess.filter(e => e.ts > lastRev).length} session(s), ${learnerMsgs(lastRev)} learner message(s)`,
      `- since the last wiki run: ${learnerMsgs(lastWiki)} learner message(s)`);
    try {
      const G = S.readGlossary(slug), TP = S.readTermPages(slug), todo = focusTermsWithoutPage(slug);
      out.push(`- term pages: ${G.filter(g => S.pageForTerm(g, TP)).length} of ${G.length} terms${todo.length ? `; focus terms without one: ${todo.slice(0, 12).join(', ')}${todo.length > 12 ? ` (+${todo.length - 12})` : ''}` : ''}`);
      out.push(`- wiki pages: ${S.readPages(slug).length}`);
      // what a wiki run would find to review (app/wikireview.js; `bin/learn wiki <topic>` has the pages)
      // (counted as a reader counts them: a fog line once, a block pasted on five pages once)
      const WR = require('./wikireview'), wr = WR.reviewTopic(slug), n = WR.counts(wr.docs);
      const parts = [[n.old, 'pages that may still say what a corrected lesson said before'], [wr.cards.length, 'glossary cards that may (corrections of two weeks)'], [n.fog, 'fog lines that may have lifted'], [n.ahead, 'links to untaught skills outside fog'], [n.link, 'broken links'], [wr.untold.length, 'passages of lessons no page tells (`bin/learn wiki <topic> --only untold`)'], [n.dup, 'blocks pasted on three pages or more'], [n.size, 'long or stub pages'], [n.stale, 'term pages whose term was taught again since'], [n.behind, 'chapter pages behind the lessons'],
        [wr.uncovered.length, 'taught skills no chapter page links'], [wr.lonely.length, 'chapters taught at length with no chapter page of their own'], [wr.lead ? 0 : wr.pages.length >= 2 ? 1 : 0, 'main page without a lead']].filter(([c]) => c).map(([c, t]) => `${c} ${t}`);
      if (parts.length) out.push(`- wiki to review: ${parts.join(', ')}`);
    } catch {}
    try { const n = S.readNotes(slug).items.filter(x => x.status === 'open'); out.push(`- open notes: ${n.length} (${S.NOTE_KINDS.map(k => `${n.filter(x => x.kind === k).length} ${k}`).join(', ')})`); } catch {}
    try { const kl = keptLine(slug, J, meta); if (kl) out.push(kl); } catch {}
    try { const vl = require('./visuals').snapshotLine(slug, meta); if (vl) out.push(vl); } catch {}
    try { const dl = S.focusDriftLine(meta, J); if (dl) out.push(`- ${dl}`); } catch {}
    try { const sr = check?.staleNoteRefs(slug) || []; if (sr.length) out.push(`- progress.md names closed notes: ${sr.map(r => r.id).join(', ')} (stale "Resume here")`); } catch {}
    try { const kb = Math.round(S.readText(path.join(S.topicDir(slug), 'progress.md'), '').length / 1000); if (kb > 6) out.push(`- progress.md is ${kb} KB (read at every tutor start; meant as one current picture under ~4 KB)`); } catch {}
  }
  try {
    const lastJ = lastRun('janitor')?.endedAt;
    const n = execFileSync('git', ['rev-list', '--count', ...(lastJ ? [`--since=${lastJ}`] : []), 'HEAD'], { cwd: S.CODE, encoding: 'utf8' }).trim();
    // (the files that grew past a sitting's reading: where the next refactoring pays, #306)
    const files = execFileSync('git', ['ls-files', 'app', 'bin', 'web', 'components', 'test'], { cwd: S.CODE, encoding: 'utf8' }).split('\n').filter(f => /\.(m?js|css)$|^bin\/learn$/.test(f) && !/vendor|fixture|i18n/.test(f));
    const big = files.map(f => [f, S.readText(path.join(S.CODE, f), '').split('\n').length]).filter(([, l]) => l > 900).sort((a, b) => b[1] - a[1]).slice(0, 6);
    out.push('', `## Code: ${n} commit(s) since the last janitor run${big.length ? `; files over 900 lines: ${big.map(([f, l]) => `${f} ${l}`).join(', ')}` : ''}`);
  } catch {}
  const stray = strayWork();
  if (stray.length) out.push('', '## Code: work not on the current branch (a run that stopped early leaves it here: review, test and merge it, or drop it)', ...stray);
  const strays = strayServers();
  if (strays.length) out.push('', '## Other copies of the app still running, over an hour old (servers, launchers, demos: an agent\'s throwaway left behind holds a port for days, #267; stop a stray one with `kill <pid>`; the learner\'s own, on this data home, is not listed)', ...strays);
  const nb = needs && S.needsBrief();
  if (nb) out.push('', '## Waiting on the learner (needs-you.md: on their "Waiting on you" page, behind the away button)', nb);
  const reps = reports(6);
  if (reps.length) out.push('', '## Latest reports (read the relevant ones: they say what was skipped or left open)', ...reps.map(r => `- reports/${r.file}: ${r.title}`));
  return out.join('\n');
}

function reports(n = 20) {
  let files = [];
  try { files = fs.readdirSync(S.REPORTS).filter(f => f.endsWith('.md')).sort().reverse().slice(0, n); } catch {}
  return files.map(f => {
    const text = S.readText(path.join(S.REPORTS, f), '');
    let log = false; try { log = fs.statSync(path.join(LOGS, f.replace(/\.md$/, '.log'))).size > 0; } catch {}
    return { file: f, name: (f.match(/^\d{4}-\d{2}-\d{2}-\d{4}-(.+)\.md$/) || [])[1] || f, at: fs.statSync(path.join(S.REPORTS, f)).mtime.toISOString(), title: (text.match(/^#\s+(.+)$/m) || [])[1] || f, ...(log ? { log: f.replace(/\.md$/, '') } : {}) };
  });
}
function readReport(file) {
  if (!/^[\w.-]+\.md$/.test(file)) throw new Error('bad report name');
  return S.readText(path.join(S.REPORTS, file), null);
}

// ---------------------------------------------------------------- progress log
// One line per step of a run, so the learner can see that it works and on what (and tell a stuck
// run by a last line that stopped changing). Written by the runner (from the agent's events) and by
// `away log`; read by the server for the popover (tail: cheap, the end of the file only).
const logId = id => { if (!/^[\w.-]+$/.test(String(id)) || /^\.|^runner$/.test(id)) throw new Error('bad log name'); return path.join(LOGS, id + '.log'); };
const hms = (d = new Date()) => d.toTimeString().slice(0, 8);
function logLine(file, role, text) {
  role = String(role || '').replace(/[[\]]+/g, ' ').trim();   // ([role] is how a line is read back)
  try { fs.appendFileSync(file, (role ? `${hms()} [${role}] ${text}` : String(text)).replace(/\n*$/, '\n')); } catch {}
}
// the last line of a log and when it was written -> { id, line, at, size } | null
function tail(id) {
  let fd;
  try {
    const f = logId(id); fd = fs.openSync(f, 'r');
    const st = fs.fstatSync(fd), n = Math.min(st.size, 8192), buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, st.size - n);
    const line = buf.toString('utf8').split('\n').map(l => l.trim()).filter(Boolean).pop() || '';
    return { id, line: line.length > 300 ? line.slice(0, 299) + '…' : line, at: st.mtime.toISOString(), size: st.size };
  } catch { return null; } finally { if (fd != null) fs.closeSync(fd); }
}
// a log from byte `from` on (the viewer asks for what is new); a long one from its last 512 KB
function readLog(id, from = 0) {
  let f; try { f = logId(id); } catch { return null; }
  let size, at; try { const x = fs.statSync(f); size = x.size; at = x.mtime.toISOString(); } catch { return null; }
  from = Math.max(0, Math.min(Number(from) || 0, size));
  const cut = size - from > 512 * 1024;
  if (cut) from = size - 512 * 1024;
  const fd = fs.openSync(f, 'r');
  try {
    const buf = Buffer.alloc(size - from); fs.readSync(fd, buf, 0, buf.length, from);
    let text = buf.toString('utf8'); if (cut) text = text.slice(text.indexOf('\n') + 1);
    const st = readState();
    return { id, text, size, at, cut, running: running(st) && currentLogId(st.current) === id };
  } finally { fs.closeSync(fd); }
}
const currentLogId = cur => (cur?.log ? path.basename(cur.log, '.log') : null);
// `away log [--as role] "what"`: a line of the agent's own (a milestone, what it is about to do)
function logCli(argv) {
  let role = process.env.LEARN_JOB || 'agent';
  const k = argv.indexOf('--as'); if (k >= 0) { role = argv[k + 1] || role; argv = argv.filter((_, i) => i !== k && i !== k + 1); }
  const text = argv.join(' ').replace(/\s+/g, ' ').trim();
  if (!text) throw new Error('usage: away log [--as <role>] "what you are doing"');
  const st = readState(), id = running(st) ? currentLogId(st.current) : null;
  if (!id) { console.log('no background run is going: nothing logged'); return; }
  logLine(logId(id), String(role).replace(/[\[\]\s]+/g, ' ').trim().slice(0, 40) || 'agent', text.length > 300 ? text.slice(0, 299) + '…' : text);
  console.log('logged');
}

function status() {
  const st = readState();
  const live = running(st);
  return { running: live, current: live ? st.current : null, tail: live ? tail(currentLogId(st.current)) : null, queue: live ? st.queue : [], next: live ? null : defaultRun(st)[0], auto: (() => { try { return tutorLook(st, live); } catch { return null; } })(), history: st.history.slice(-12).reverse(),
    available: available(), counts: counts(), reports: reports(), agent: (() => { try { return agent('job').name; } catch { return null; } })() };
}

function stamp(d = new Date()) { const z = n => String(n).padStart(2, '0'); return `${S.localDate(d)}-${z(d.getHours())}${z(d.getMinutes())}`; }

// by: { by: 'tutor', why } when the tutor started it (app/autorun.js); null: the learner did
function promptFor(name, reportFile, by = null) {
  const body = S.readText(path.join(JOBS_DIR, name + '.md'), null);
  if (body == null) throw new Error(`no job ${name} (docs/jobs/${name}.md)`);
  const rel = p => path.relative(S.CODE, p) || '.';
  // the maintenance session gets the snapshot and the guides it can hand out; the open run only
  // where to find them (a work list in front of it is what it is meant to be free of)
  const guides = available().filter(j => !SESSIONS.includes(j.name)).map(j => `- docs/jobs/${j.name}.md: ${j.desc}`).join('\n');
  const extra = name === MAINTAIN ? `\n## Guides you can hand a subagent (or follow yourself)\n\n${guides}\n\n## Snapshot\n\n${snapshot({ needs: false })}\n`
    : name === OPEN ? `\n## If you want them\n\nWhat is waiting and what the system cost lately: \`bin/learn away --snapshot\`. The job guides: ${available().filter(j => !SESSIONS.includes(j.name)).map(j => `docs/jobs/${j.name}.md`).join(', ')}.\n` : '';
  return `You are running as a background job ("${name}") for the learning workspace in ${S.CODE}. ${!by ? `The learner said they're away (the "I'm going away" button or \`bin/learn away\`): they aren't using the app for a while.`
    : `The tutor started it, as the learner allows (config.json "awayAuto"), because: ${by.why}. Nobody said they're away: they may be in a lesson right now, and a tutor with them. They accept a small inconvenience, not a lost thought: docs/jobs/maintain.md, "They may be here", has what disturbs them and what doesn't. Build in worktrees, and bring app changes into this checkout whole and in a pause (\`bin/learn activity\` shows when they were active and whether they are here).`} The system is built so agents make the decisions and manage things while the learner focuses on learning (AGENTS.md, "Working here"). Nobody will answer questions during this run, so decide. What truly needs their OK (their goals, their taste between two good designs, a change to a habit): \`bin/learn ask-learner "what changes for them, your recommendation and why" --item <n> [--options "A|B"]\` (n: the feedback item it decides; one call per decision), and build what doesn't depend on it. The question appears on the learner's "Waiting on you" page in the app (a count on the away button). When the choice is between named things, give them as --options: they become the buttons (a few words each, your recommendation first), so the learner picks the thing instead of reading which one "Yes" means (they asked for this, #238); otherwise it is Yes / No. Not now and a line of their own are always there; the answer is written on the item and the next run is told. A few plain lines, no jargon: they read it between two lessons. Not in your report (they don't read reports) and not in a lesson.
- When you hit something only the learner can fix at their computer (a login that expired, a push or a download that is refused, a permission you weren't given, a tool to install, a quota), first try what you can with the access you have; if it still stands, \`bin/learn needs-you "what's wrong, what it holds up, and exactly what to do (the command to type)"\`. The app shows it on the same page, counted on the away button, so it isn't found days later (it happened: a push without credentials, 57 commits). Only what they can act on: a bug, a failing test or a design doubt is yours to solve or to leave for the next run in feedback.md. One short line they can read between two lessons, no jargon. Then go on with the work that doesn't depend on it.
- Code (shareable, no personal data): ${S.CODE}. Commit code changes there with git, in small commits, so each one can be read and reverted on its own. It's meant to be shared with others who learn their own topics, so personal data (topics, names, notes) never goes there, not even in commit messages.
- Learner data (personal, versioned apart from the code): ${rel(S.ROOT)}/${S.LEARNER_OUTSIDE ? `; the learner folder (profile.md, knowledge.md, pills/) is ${rel(S.LEARNER)}/` : ''}. Commit with \`bin/learn commit "…" -- <the files you changed>\`: naming your files keeps another agent's half-written ones out of your commit.
- ${!by ? "They're away, so the server restarting itself after code changes is fine. A tutor process may still be alive, idle in \`bin/learn wait\`" : 'The server restarts itself into code changes at the end of this run. A tutor process is probably alive, and may be teaching'}: ${rel(S.STATE)}/ is its live queue and session state, so leave it and other processes alone, don't post to the learner (they'd find a lesson message from a job), and run the UI only through \`bin/learn test\` / \`bin/learn demo\` (throwaway copies on other ports).
- AGENTS.md has the layout of the repo and the docs for each role.
- The learner can watch this run: each step (a tool call's description, a file read or edited, the line you write before it, an agent starting and ending) shows as a line in the app's "I'm away" popover, and the newest line with its age is how they tell working from stuck. So give Bash and Agent calls a plain description. For a milestone, \`bin/learn away log "what you are doing now"\` adds a line of your own (optional; a subagent can add \`--as <its task>\`). Never a token or a password in a description: the log is shown as it is.
- This run ends when your turn ends, and nothing brings you back: a headless run has no later turn in which a background agent's result could arrive. So an agent you start must be waited for: start subagents in the foreground (several started in one message still run in parallel), and finish, merge and clean up what they did (their branches and worktrees) before your last message. Twice a job's whole report was "waiting for my agents": its tested commits sat on a branch for a day, and another agent's work sat uncommitted in a worktree. The same goes for a command left running in the background.
- Your final message is saved verbatim as the report the learner reads when they're back (${rel(reportFile)}). Start it with a "# " title line, then keep it short and concrete: what you did (with commit hashes or file names), what you skipped and why, the decisions you left on their page (\`ask-learner\`).
- A feedback item you finished: \`bin/learn feedback done <n> "what changed (commit)"\` (n: the line it starts on, as \`bin/learn feedback\` lists them). What you leave of it: one new item per piece (\`bin/learn feedback "…"\`), since an item with several parts never gets closed.
${S.learnerBrief() ? `- ${S.learnerBrief().replace(/\n/g, '\n- ')}\n- Pass the line${S.learnerBrief().includes('\n') ? 's' : ''} above on, word for word, in the brief of every subagent whose work the learner will see (wiki, visuals, glossary, reviews, questions): it reads this prompt only through you.\n` : ''}${needsNote()}
${body}${extra}`;
}

// What is waiting on the learner and what they closed lately, for every job: an open item you can
// see is fixed gets closed, one they marked done gets checked, one they dismissed isn't raised again.
function needsNote() {
  const b = S.needsBrief();
  return b ? `\n## Waiting on the learner (bin/learn needs-you)\n\n${b}\n\nIf your work touches one of these: an open one that is no longer true, close it (\`bin/learn needs-you --done <n> "what you saw"\`); one they marked done, check that it works now and carry on; one they dismissed, work around it and don't raise it again.\n` : '';
}
// A job that ends with an error did nothing, and nearly always for a reason outside the code: the
// agent isn't logged in, is out of quota, or was refused something. The agent can't report that
// itself, so the runner does; the next run of that job that ends well closes it.
const failedLike = name => `The background job “${name}” failed`;
function noteOutcome(name, exit) {
  try {
    if (exit === 0) { for (const x of S.openNeeds()) if (x.text.startsWith(failedLike(name))) S.closeNeed(x.n, 'resolved', 'runner', 'its next run ended well'); }
    else S.addNeed(`${failedLike(name)}, so its work didn't happen. Often the agent could not run: not logged in, out of quota, or refused a permission. What it said is in its latest report (coffee-cup button); \`bin/learn doctor\` in a terminal checks the setup.`, 'runner', { like: failedLike(name) });
  } catch {}
}

// A run that stopped before it was done looks like success to the runner (exit 0): the agent's turn
// ended while it waited for agents it had started in the background, and its last words became the
// report ("Waiting for my agents."). Nothing is certain from the outside, so this only flags what
// such a report looks like: no "# " title (every job is asked for one), or a few lines about waiting.
// The report gets a line saying so and the next maintenance run sees it in its snapshot. -> reason | null
function endedEarly(out) {
  const text = String(out || '').trim(), lines = text.split('\n').filter(l => l.trim());
  if (!text) return null;   // no output at all is reported as such already
  if (!/^#{1,3} ?\S/m.test(text)) return 'its last message has no "# " title line';
  // short is fine ("the queue is empty" is a whole report); short and about waiting is not
  if (lines.length < 4 && text.length < 400 && /\b(waiting (for|on|until)|still (running|working)|once (they|it|the agents?) (finish|return|are done|is done))\b/i.test(text)) return 'its short report speaks of waiting';
  return null;
}
// Work that is in the code repo and not on its current branch: other worktrees with uncommitted
// files, and worktree branches with commits the current branch lacks. That is where a cut-short
// job leaves what it did. -> lines for the snapshot
function strayWork() {
  const git = (args, cwd = S.CODE) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const out = [];
  try {
    const here = fs.realpathSync(S.CODE);
    for (const block of git(['worktree', 'list', '--porcelain']).split('\n\n')) {
      const dir = (block.match(/^worktree (.+)$/m) || [])[1], branch = (block.match(/^branch refs\/heads\/(.+)$/m) || [])[1];
      let dirty = 0, ahead = 0;
      // (a worktree whose folder is gone can still have a branch with commits: go on to the count)
      try { if (!dir || fs.realpathSync(dir) === here) continue; } catch {}
      try { dirty = git(['status', '--porcelain'], dir).split('\n').filter(Boolean).length; } catch {}
      try { ahead = Number(git(['rev-list', '--count', `HEAD..${branch || (block.match(/^HEAD (\w+)$/m) || [])[1]}`])); } catch {}
      if (dirty || ahead) out.push(`- ${path.relative(S.CODE, dir)}${branch ? ` (branch ${branch})` : ''}: ${[ahead && `${ahead} commit(s) not on the current branch`, dirty && `${dirty} uncommitted file(s)`].filter(Boolean).join(', ')}`);
    }
  } catch {}
  return out;
}

// `bin/learn serve|start|demo` processes of other copies of the app (another checkout or data home),
// running for over an hour, read from /proc (Linux; elsewhere nothing). They now stop when their
// checkout or data home is deleted, but one started before that, or one whose temp home is still
// there, can run on. A process whose parent is listed is folded into it. -> lines for the snapshot
function strayServers(minAgeS = 3600, max = 12) {
  if (process.platform !== 'linux') return [];
  let up; try { up = Number(fs.readFileSync('/proc/uptime', 'utf8').split(' ')[0]); } catch { return []; }
  const mine = S.realish(S.ROOT), found = new Map();
  let pids = []; try { pids = fs.readdirSync('/proc').filter(d => /^\d+$/.test(d)); } catch {}
  for (const pid of pids) {
    try {
      const args = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0'), i = args.findIndex(a => /(^|\/)bin\/learn$/.test(a));
      if (i < 0 || !['serve', 'start', 'demo'].includes(args[i + 1])) continue;
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').pop().split(' ');
      const age = up - Number(stat[19]) / 100, ppid = stat[1];
      if (age < minAgeS) continue;
      const env = {}; for (const l of fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0')) { const k = l.indexOf('='); if (k > 0) env[l.slice(0, k)] = l.slice(k + 1); }
      let cwd = '/'; try { cwd = fs.readlinkSync(`/proc/${pid}/cwd`).replace(/ \(deleted\)$/, ''); } catch {}
      const code = path.dirname(path.dirname(path.resolve(cwd, args[i]))), codeGone = !fs.existsSync(path.join(code, 'bin', 'learn'));
      const home = path.resolve(cwd, env.LEARN_HOME || path.join(code, 'data'));
      // (a deleted home is made again at once by the processes still writing their state there: a
      // temporary one without its topics/ is taken as that)
      const homeGone = !fs.existsSync(home) || (S.inside(S.realish(home), S.realish(os.tmpdir())) && !fs.existsSync(path.join(home, 'topics')));
      if (!codeGone && S.realish(home) === mine) continue;
      const days = age / 86400;
      // (a demo's own data is its child's temp copy: its LEARN_HOME says nothing)
      const demo = args[i + 1] === 'demo', verdict = codeGone ? 'stray, its code is deleted' : homeGone && !demo ? 'stray, its data is deleted' : 'both there: look before stopping it';
      found.set(pid, { ppid, text: `- pid ${pid} (${verdict}): bin/learn ${args.slice(i + 1).filter(Boolean).join(' ')}, running ${days >= 1 ? Math.round(days) + ' day(s)' : Math.round(age / 3600) + ' h'}` +
        `${env.LEARN_PORT ? `, port ${env.LEARN_PORT}` : ''}; code ${code}${demo ? '' : `; data ${home}`}` });
    } catch {}
  }
  const top = [...found.entries()].filter(([, x]) => !found.has(x.ppid));
  const kids = pid => [...found.values()].filter(x => x.ppid === pid).length;
  return top.slice(0, max).map(([pid, x]) => x.text + (kids(pid) ? ` (and ${kids(pid)} of its own processes)` : '')).concat(top.length > max ? [`- (+${top.length - max} more)`] : []);
}

// ---------------------------------------------------------------- runner (detached process)
async function runAll(names, by = null) {
  const steps = names.map(job => ({ job }));
  // (under the lock: after start() has written what it started, not before)
  S.withLock(STATE_FILE, () => {
    const st = readState();
    st.runner = { pid: process.pid, startedAt: new Date().toISOString(), ...by };
    st.queue = steps.map(x => x.job); delete st.plan;
    writeState(st);
  });
  const headBefore = gitHead();
  while (steps.length) {
    const step = steps.shift(), name = step.job;
    const s = readState(); s.queue = steps.map(x => x.job);
    const startedAt = new Date().toISOString();
    // the same job twice within a minute (`away task task`) gets its own report
    let id = `${stamp()}-${name}`;
    for (let k = 2; fs.existsSync(path.join(S.REPORTS, id + '.md')) || fs.existsSync(path.join(LOGS, id + '.log')); k++) id = `${stamp()}-${name}-${k}`;
    const reportFile = path.join(S.REPORTS, id + '.md'), logFile = path.join(LOGS, id + '.log');
    // (a session id of our choosing, so its transcript tells which model ran and what it used)
    let A0 = null; try { A0 = agent('job'); } catch {}   // (a bad "agent" in config.json: the start below fails and says so in the report)
    const sid = A0?.sessions ? require('crypto').randomUUID() : null, asked = A0 ? modelFor('job', A0) : null;
    s.current = { name, startedAt, log: path.relative(S.ROOT, logFile), report: path.basename(reportFile), ...(sid ? { session: sid } : {}), ...(asked ? { asked } : {}) };
    writeState(s);
    S.ensureDir(LOGS); S.ensureDir(S.REPORTS);
    const begun = Auto.mark();
    let exit = 1, out = '';
    try {
      const A = A0 || agent('job');
      const prompt = promptFor(name, reportFile, by);
      logLine(logFile, 'runner', `${name} starts (${A.name}${asked ? `, model ${asked}` : ''})`);
      const log = fs.openSync(logFile, 'a');
      // the agent's events become progress lines; an agent without such a stream: its output as it comes
      const R = A.progress ? A.progress({ role: name, cwd: S.CODE }) : null;
      const put = ls => { for (const l of ls) logLine(logFile, l.role, l.text); };
      const env = { LEARN_JOB: name, LEARN_HOME: S.ROOT };
      const child = spawn(A.cmd(), A.headless({ prompt, id: sid, model: asked, env }), { cwd: S.CODE, env: agentEnv(env, A), stdio: ['ignore', 'pipe', log] });
      fs.closeSync(log);   // (the child has its own copy)
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', d => { if (R) put(R.feed(d)); else { out += d; fs.appendFileSync(logFile, d); } });
      // 'close' comes once stdout is read to its end (the result event is the last thing on it); a
      // process the agent left behind holding its stdout would delay it for ever, so 'exit' + 5 s will do
      exit = await new Promise(res => { let t = null; child.on('close', c => { clearTimeout(t); res(c ?? 1); }); child.on('exit', c => { t = setTimeout(() => res(c ?? 1), 5000); }); child.on('error', e => { fs.appendFileSync(logFile, String(e) + '\n'); res(1); }); });
      if (R) { put(R.end()); out = R.result() || ''; }
    } catch (e) { out = `# ${name}: could not start\n\n${e.message}`; }
    const text = out.trim() || `# ${name}: no output\n\nThe job exited with code ${exit}. Log: ${path.relative(S.ROOT, logFile)}`;
    const early = exit === 0 ? endedEarly(out) : null;
    const flag = early ? `> Note from the job runner: this run may have stopped before it was done (${early}). Its work may be unfinished or not merged; the next maintenance run is told.\n\n` : '';
    fs.writeFileSync(reportFile, /^# /.test(text) ? (flag ? text.replace(/^(# [^\n]*)\n*/, `$1\n\n${flag}`) : text) + '\n' : `# ${name}\n\n${flag}${text}\n`);
    // The job has ended, so it can't commit its own report, and nothing else did: they piled up
    // uncommitted in the data repo. Only this runner writes in reports/, so the folder is its to commit.
    if (!process.env.LEARN_NO_GIT) { try { S.commitData(`${name}: report of the run`, [S.REPORTS]); } catch (e) { fs.appendFileSync(logFile, `\n(report not committed: ${e.message})\n`); } }
    logLine(logFile, 'runner', `${name} ended${exit === 0 ? '' : ` (exit ${exit})`}: report ${path.relative(S.ROOT, reportFile)}`);
    const s2 = readState();
    // which model ran and what it wrote, from its transcript (nothing when the agent keeps none)
    let ran = null, used = null;
    if (sid) { try { ran = A0.contextTokens(sid)?.model || null; } catch {} try { const u = A0.usage?.(sid, 2000); if (u && !u.partial) used = u.output + u.subagents.output; } catch {} }
    s2.history.push({ name, startedAt, endedAt: new Date().toISOString(), exit, report: path.basename(reportFile), mark: Auto.mark(begun), ...by, ...(early ? { early } : {}),
      ...(sid ? { session: sid } : {}), ...(asked ? { asked } : {}), ...(ran ? { model: ran } : {}), ...(used != null ? { output: used } : {}),
      ...(asked && ran && !modelMatches(asked, ran) ? { modelDiffers: true } : {}) });
    s2.history = trimHistory(s2.history);
    noteOutcome(name, exit);
    s2.current = null;
    writeState(s2);
  }
  // the run's commits (reports, pages, notes) go to the backup remote, if there is one (store.js pushData)
  try { const r = S.pushData({ by: 'away run' }); if (r.length) fs.appendFileSync(path.join(LOGS, 'runner.log'), `${new Date().toISOString()} push: ${r.map(x => x.state + (x.error ? ' ' + x.error : '')).join(', ')}\n`); } catch {}
  const s3 = readState(); s3.runner = null; s3.queue = []; writeState(s3);
  // code changed (builder/janitor commits)? let the server reload itself
  if (gitHead() !== headBefore) await require('./client').api('POST', '/api/restart', { reason: 'code changed by background jobs' }).catch(() => {});
}
function gitHead() { try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: S.CODE, encoding: 'utf8' }).trim(); } catch { return null; } }

// Start the runner detached. Returns the status.
function start(names, by = null) {
  if (running()) throw new Error('jobs are already running');
  const known = new Set(available().map(j => j.name));
  // no names: the learner only said they're away; one session decides what's worth doing
  names = (names && names.length ? names : defaultRun()).filter(Boolean).map(n => n === 'plan' ? MAINTAIN : n);   // (plan: the planner this replaced)
  for (const n of names) if (!known.has(n)) throw new Error(`unknown job ${n} (have: ${[...known].join(', ')})`);
  S.ensureDir(LOGS);
  // One at a time, also when the button (the server) and `bin/learn away` (a process of its own) are pressed
  // together: looked at again and written under one lock.
  S.withLock(STATE_FILE, () => {
    const st = readState();
    if (running(st)) throw new Error('jobs are already running');
    const out = fs.openSync(path.join(LOGS, 'runner.log'), 'a');
    const child = spawn(process.execPath, [BIN, 'away', '--run', names.join(','), ...(by ? ['--tutor', by.why] : [])], { detached: true, stdio: ['ignore', out, out], env: process.env, cwd: S.CODE });
    child.unref(); fs.closeSync(out);
    Object.assign(st, { runner: { pid: child.pid, startedAt: new Date().toISOString(), ...by }, queue: names, current: null });
    writeState(st);
  });
  return status();
}
// Started by the tutor (app/autorun.js): may it now, and who started the last run (the popover's line)
function tutorLook(st, live, { sandboxed = Auto.sandbox(), now = Date.now() } = {}) {
  const on = S.config().awayAuto === true, run = awayRuns(st).at(-1) || null;
  // (any run counts, a guide run by hand too; st.runner stays when a start came to nothing: it counts as one)
  const started = Math.max(Date.parse(st.history.filter(h => !h.via).at(-1)?.startedAt) || 0, Date.parse(st.runner?.startedAt) || 0) || null;
  const d = Auto.decide({ on, sandbox: sandboxed, running: live, now, started }), x = live ? st.runner : run;
  return { on, gap: Auto.GAP, ...d, ...(d.at ? { at: new Date(d.at).toISOString() } : {}), last: x ? { at: x.startedAt, ...(x.by ? { by: x.by, why: x.why } : {}) } : null };
}
const awayRuns = st => { const kinds = [...SESSIONS, ...[].concat(S.config().awayJobs || [])]; return st.history.filter(h => kinds.includes(h.name) && !h.via); };
// `bin/learn away start "why"`, through the server (app/server.js)
function tutorStart(why, opts = {}) {
  why = String(why || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!why) throw new Error('say why: away start "what waits, in a few words" (the learner sees them)');
  const st = readState(), d = tutorLook(st, running(st), opts);
  if (!d.ok) throw new Error(`not started: ${Auto.refusal(d)}`);
  return start(null, { by: 'tutor', why });
}
// For `resume` and `wait`: a run may be started and there is something for it -> one line, or null.
// once: only what this tutor session hasn't been told since the last run (`wait` prints it once, not at every message).
const TOLD = path.join(S.STATE, 'away-told.json');
function tutorLine({ session = null, once = false, ...opts } = {}) {
  const st = readState(), d = tutorLook(st, running(st), opts);
  if (!d.ok) return null;
  const key = `${session} ${d.last?.at || ''}`;
  if (once && (!session || S.readJSON(TOLD, {})?.key === key)) return null;
  const good = awayRuns(st).filter(h => h.exit === 0).at(-1) || null;
  const what = Auto.reasons({ last: good, reviewed: st.history.filter(h => h.name === 'reviewer' && h.exit === 0).at(-1)?.endedAt });
  if (!what.length) return null;
  if (session) { S.ensureDir(S.STATE); S.writeJSON(TOLD, { key }); }
  return `${what.join(', ')}: the maintenance agents could take it now, beside the lesson, and the learner lets you decide when. Worth a run now, or can it wait for company? \`bin/learn away start "why, in a few words they'll read"\` (after your reply; docs/protocol.md "Starting the agents")`;
}
function stop() {
  const st = readState();
  if (!running(st)) return status();
  try { process.kill(-st.runner.pid, 'SIGTERM'); } catch { try { process.kill(st.runner.pid, 'SIGTERM'); } catch {} }
  // (stopped before its session began, or between two: a run all the same, or the tutor could start the next at once)
  const cur = st.current || { name: st.queue?.[0] || 'maintain', startedAt: st.runner.startedAt };
  st.history.push({ name: cur.name, startedAt: cur.startedAt, endedAt: new Date().toISOString(), exit: 'stopped', mark: Auto.mark(), ...(st.runner.by ? { by: st.runner.by, why: st.runner.why } : {}) });
  st.runner = null; st.current = null; st.queue = [];
  writeState(st);
  return status();
}

// `away did <job> "what"`: the maintenance session did (itself or through a subagent) a kind of work that used
// to be a job of its own, e.g. a review of the sessions. Recorded in the history like a run of that job
// (via: the session that did it), so "since the last review" and the like stay true.
function did(name, what) {
  if (!available().some(j => j.name === name) || SESSIONS.includes(name)) throw new Error(`usage: away did <${available().filter(j => !SESSIONS.includes(j.name)).map(j => j.name).join('|')}> "what was done"`);
  S.withLock(STATE_FILE, () => {
  const st = readState(), cur = running(st) ? st.current : null, at = new Date().toISOString();
  st.history.push({ name, startedAt: at, endedAt: at, exit: 0, via: cur?.name || process.env.LEARN_JOB || 'hand', what: String(what || '').replace(/\s+/g, ' ').slice(0, 200), ...(cur?.report ? { report: cur.report } : {}) });
  st.history = trimHistory(st.history);
  writeState(st);
  });
}

// (through the server, as the button: the runner must not be a child of the tutor's shell, and the server knows what it may)
async function startCli(why) {
  const C = require('./client');
  if (!(await C.serverUp())) throw new Error('not started: the app\'s server isn\'t running here');
  const st = await C.api('POST', '/api/away/start', { why }, 10000);
  console.log(`started: ${st.queue.join(', ')}. It works beside the lesson: go on teaching. Its report comes with a later \`wait\`.`);
}

function cli(argv) {
  if (argv[0] === 'did') { did(argv[1], argv.slice(2).join(' ')); console.log(`recorded: ${argv[1]} done`); return; }
  if (argv[0] === 'log') return logCli(argv.slice(1));
  if (argv[0] === '--run') { const t = argv.indexOf('--tutor'); return runAll(argv[1].split(','), t >= 0 ? { by: 'tutor', why: argv[t + 1] } : null); }
  if (argv[0] === 'start') return startCli(argv.slice(1).join(' '));
  if (argv.includes('--stop')) { stop(); console.log('stopped'); return; }
  if (argv.includes('--snapshot')) { console.log(snapshot()); return; }
  if (argv.includes('--list')) {
    const s = status();
    for (const j of s.available) console.log(`${j.name.padEnd(10)} ${j.title}: ${j.desc.slice(0, 120)}`);
    console.log(`\n${s.running ? `running: ${s.current?.name || 'starting'}${s.queue.length ? ', then ' + s.queue.join(', ') : ''}` : `nothing running; the next away run: ${s.next}${s.next === OPEN ? ' then ' + MAINTAIN : ''}`} · agent ${s.agent} · ${s.counts.feedback} open feedback item(s)`);
    if (s.tail?.line) console.log(`  last step, ${Math.round((Date.now() - Date.parse(s.tail.at)) / 1000)} s ago: ${s.tail.line}  (the whole log: ${s.current.log})`);
    for (const h of s.history.slice(0, 5)) console.log(`  ${h.endedAt.slice(0, 16).replace('T', ' ')} ${h.name}${h.via ? ` (by ${h.via})` : ` exit ${h.exit}`}${h.report ? ' → reports/' + h.report : ''}`);
    return;
  }
  const s = start(argv.filter(a => !a.startsWith('-')));
  const what = { [MAINTAIN]: ' (one session: looks at everything, decides, delegates)', [OPEN]: ' (an open look at the whole, no work list)' };
  console.log(`started: ${s.queue.join(', ')}${s.queue.length === 1 ? what[s.queue[0]] || '' : ''} (reports go to ${path.relative(S.CODE, S.REPORTS)}/)`);
}

module.exports = { available, status, start, tutorStart, tutorLine, stop, reports, readReport, tail, readLog, cli, runAll, snapshot, noteOutcome, endedEarly, strayWork, strayServers, openDue, did };
