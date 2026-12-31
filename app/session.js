// Tutor session bookkeeping, shared by the launcher, the server and `bin/learn wait`.
//
//   state/session.json   the current tutor session, written by the launcher:
//                        { id, launcherPid, claudePid, topic, kind: fresh|resume|handoff, startedAt, prevTokens,
//                          agent, model, effort, pick, why, flags, instead }   (the last four: who was picked and why, app/tutors.js;
//                        effort: null when none was asked for; absent: written by a launcher from before it could be (2026-12-31);
//                        instead: the one that should teach and couldn't start, { key, agent, model, label, why, fix, by })
//   state/handoff.json   a request to replace the tutor with a fresh session:
//                        { at, reason, topic, force | idle, by }   (written by `bin/learn handoff` or the UI; by: 'learner', 'choice' (another tutor chosen), …;
//                        idle: once the old tutor is between replies; a force written meanwhile ends that wait)
//   state/listeners/<pid>  one file per running `bin/learn wait`, containing its session id
//   state/listened       the id of the last session that ran `bin/learn wait`: that tutor got going. (A `wait` with a
//                        message queued already is over in milliseconds: nobody looking at listeners/ sees it.)
//   state/delivered.json what `wait` printed to the tutor and when: { "<topic>/<id>": { at, pid, session, again } }
//
// Context size comes from the agent adapter (app/agent.js): the latest usage in the agent transcript.
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('./store');
const { isSend } = require('../web/js/journal.js');

const SESSION_FILE = path.join(S.STATE, 'session.json');
const HANDOFF_FILE = path.join(S.STATE, 'handoff.json');
const LISTENERS = path.join(S.STATE, 'listeners');
const LISTENED = path.join(S.STATE, 'listened');
// Hand off before the context gets long enough to slow the tutor down or trigger auto-compaction.
// Agents without a context meter hand off after this many tutor messages in one session instead.
const HANDOFF_TOKENS = Number(process.env.LEARN_HANDOFF_TOKENS || S.config().handoffTokens || 400000);
const HANDOFF_MESSAGES = Number(process.env.LEARN_HANDOFF_MESSAGES || S.config().handoffMessages || 80);

const mtime = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
const alive = pid => { try { return !!pid && process.kill(pid, 0); } catch (e) { return e.code === 'EPERM'; } };
// The child processes of this one (pids), or null when that can't be told. The server restarts in
// place (app/server.js restart, process.execve) only without any: a child outlives the exec as a
// stranger to the new image, which never reaps it, so once it ends it stays a zombie for as long as
// the server runs (days), and a zombie answers kill(pid, 0) as alive (the away runner the server
// starts: "jobs running" on the System page after it had ended; seen in review, 2026-12-18).
function childPids(pid = process.pid) {
  if (process.platform === 'linux') {
    try {
      return fs.readdirSync('/proc').filter(d => /^\d+$/.test(d)).filter(d => {
        try { return fs.readFileSync(`/proc/${d}/stat`, 'utf8').split(') ').pop().split(' ')[1] === String(pid); } catch { return false; }
      }).map(Number);
    } catch { return null; }
  }
  // (pgrep never lists itself; exit 1: none)
  const r = require('child_process').spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf8', timeout: 5000 });
  return r.status === 0 ? r.stdout.split(/\s+/).filter(Boolean).map(Number) : r.status === 1 ? [] : null;
}

function readSession() { try { return JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')); } catch { return null; } }
function writeSession(s) { S.ensureDir(S.STATE); S.writeJSON(SESSION_FILE, s); }
// the divider in the thread when another tutor stands in (a pattern in web/i18n: keep them in step)
const insteadText = x => `${x.label} could not start, ${x.by} teaches meanwhile`;
function launcherAlive(s = readSession()) { return !!s && alive(s.launcherPid); }

function readHandoff() { try { return JSON.parse(fs.readFileSync(HANDOFF_FILE, 'utf8')); } catch { return null; } }
function requestHandoff(req) { S.ensureDir(S.STATE); S.writeJSON(HANDOFF_FILE, { at: new Date().toISOString(), ...req }); }
function clearHandoff() { try { fs.unlinkSync(HANDOFF_FILE); } catch {} }

// ---------- listeners ----------
function listeners() {
  const out = [];
  try {
    for (const f of fs.readdirSync(LISTENERS)) {
      const pid = Number(f), file = path.join(LISTENERS, f);
      if (alive(pid)) out.push({ pid, session: S.readText(file, '').trim(), since: mtime(file) });
      else try { fs.unlinkSync(file); } catch {}
    }
  } catch {}
  return out;
}
function registerListener(sessionId) {
  S.ensureDir(LISTENERS);
  // Metering is optional. A missing transcript must never stop the listener.
  try {
    const session = readSession();
    if (sessionId && session?.id === sessionId && session.agent) require('./agent').sessionAgent(session).bindThread?.(session);
  } catch {}
  const me = path.join(LISTENERS, String(process.pid));
  fs.writeFileSync(me, sessionId || '');
  if (sessionId) try { fs.writeFileSync(LISTENED, sessionId); } catch {}
  return () => { try { fs.unlinkSync(me); } catch {} };
}
const clearListened = () => { try { fs.unlinkSync(LISTENED); } catch {} };   // (before a start: a session continued with -c keeps its id)
const hasListened = id => S.readText(LISTENED, '').trim() === id;
function killListeners() {
  for (const l of listeners()) { try { process.kill(l.pid, 'SIGTERM'); } catch {} }
}

// ---------- the learner's instructions: which version this session has seen ----------
// resume shows them (in the profile); if the learner edits them in the UI during the session,
// `wait` prints the new version once, with the next message.
const SEEN_FILE = path.join(S.STATE, 'instructions-seen.json');
const instrHash = () => require('crypto').createHash('sha1').update(S.readInstructions()).digest('hex').slice(0, 12);
function markInstructionsSeen(sessionId) {
  if (!sessionId) return;
  S.ensureDir(S.STATE);
  S.writeJSON(SEEN_FILE, { session: sessionId, hash: instrHash() });
}
// -> the new text if this session saw an older version, else null
function instructionsChanged(sessionId) {
  if (!sessionId) return null;
  let seen = null; try { seen = JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')); } catch {}
  if (seen?.session === sessionId) {
    if (seen.hash === instrHash()) return null;
  } else {
    // no record for this session (it never ran resume, or it predates this): it has seen the
    // profile as it was when it started, so it's news only if the profile changed since
    const sess = readSession();
    let mtime = 0; try { mtime = fs.statSync(S.profilePath()).mtimeMs; } catch {}
    const started = sess?.id === sessionId ? Date.parse(sess.startedAt) : Infinity;
    if (!(mtime > started)) { markInstructionsSeen(sessionId); return null; }
  }
  markInstructionsSeen(sessionId);
  return S.readInstructions();
}

// ---------- what other agents finished while this session runs ----------
// A tutor knows the prepared visuals and the notes as `resume` printed them when it started. A
// visual marked ready or a job's report that lands hours into the session stayed unknown to it (a
// tutor drew by hand what the visuals job had finished for that very question four hours
// earlier). So `wait` prints them once, with the next message, the way it does the instructions.
// state/news-seen.json: { session, at }. Without a record the session start counts.
const NEWS_FILE = path.join(S.STATE, 'news-seen.json');
function markNewsSeen(sessionId, at = Date.now()) {
  if (!sessionId) return;
  S.ensureDir(S.STATE);
  S.writeJSON(NEWS_FILE, { session: sessionId, at });
}
// -> lines to print (maybe none); marks them seen
function newsSince(sessionId, topic) {
  if (!sessionId) return [];
  let seen = null; try { seen = JSON.parse(fs.readFileSync(NEWS_FILE, 'utf8')); } catch {}
  const sess = readSession();
  const since = seen?.session === sessionId ? seen.at : sess?.id === sessionId ? Date.parse(sess.startedAt) : NaN;
  const now = Date.now();
  if (!Number.isFinite(since)) { markNewsSeen(sessionId, now); return []; }
  const out = [], rel = p => path.relative(S.CODE, p) || p;
  if (topic && S.listTopics().includes(topic)) try {
    for (const v of require('./visuals').list(topic)) {
      if (v.status !== 'ready' || !(mtime(v.file) > since)) continue;
      out.push(`visual ${v.name} [${v.skills.join(', ') || '-'}] is ready (new, or changed): ${v.title || ''}${v.use ? ` · use: ${String(v.use).slice(0, 160)}` : ''}  (\`bin/learn visuals show ${v.name}\` before you draw or describe the same thing)`);
    }
  } catch {}
  try {
    for (const r of require('./jobs').reports(12).reverse()) {
      if (!(Date.parse(r.at) > since) || r.name === 'plan') continue;
      out.push(`report of the ${r.name} job: ${rel(path.join(S.REPORTS, r.file))}: ${String(r.title).slice(0, 140)}  (it may have changed progress.md, the notes, the glossary or the app: read it when it touches what you are teaching)`);
    }
  } catch {}
  // the app was updated from its remote (app/update.js) while this tutor ran: the guides it read may have changed
  try {
    const a = S.readJSON(require('./update').FILE, {})?.applied;
    if (a && Date.parse(a.at) > since) out.push(`the app was updated (${a.from} → ${a.to}, ${a.n} commit${a.n > 1 ? 's' : ''}: ${a.subjects.slice(0, 3).join('; ').slice(0, 200)}${a.n > 3 ? '; …' : ''})${a.docs?.length ? `. Changed guides: ${a.docs.join(', ')}: re-read what concerns you before your next reply` : ''}`);
  } catch {}
  markNewsSeen(sessionId, now);
  return out;
}

// ---------- context size (null if unavailable) ----------
// (the agent this session was started with: `--agent` or config.json at the time, app/agent.js sessionAgent)
const agentOf = id => { const s = readSession(), Ag = require('./agent'); return s?.id === id ? Ag.sessionAgent(s) : Ag.agent('tutor'); };
function contextTokens(id) {
  const c = agentOf(id).contextTokens(id);
  if (!c) return null;
  // Leave room for the reply, tools and handover before a smaller model window fills.
  const limit = Number.isSafeInteger(c.window) && c.window > 1 ? Math.min(HANDOFF_TOKENS, Math.floor(0.8 * c.window)) : HANDOFF_TOKENS;
  return { tokens: c.tokens, model: c.model, limit };
}
// When the agent last did anything (ms), or null when it can't be told (an agent without a transcript).
function lastActivity(id) { const a = agentOf(id); return a.lastActivity ? a.lastActivity(id) : null; }
function answering(id) { const a = agentOf(id); return a.answering ? a.answering(id) : null; }

// ---------- messages the old tutor never answered ----------
// Learner messages a tutor picked up (they're out of the inbox) but never answered, because it was
// replaced, stopped or crashed: put them back in the queue (recent ones only). Answered means a
// later tutor message names it (replyTo; a grade names it as target) or, for a lesson message, a
// later lesson message in its thread. An action (a button) counts as handled by any later tutor
// message or thread change: its reply may go anywhere.
// A grade the app wrote from a choice question's key (store.js choiceGrade, by "key") answers only
// a pick of a queued review question, where the app releases the next one and nothing more is
// owed. A pick of the lesson's own question still needs the tutor's next step: counted as answered,
// a pick the tutor never replied to (handoff, crash) was never sent again, and the lesson stood
// still on a ✓ (review of 2026-12-07).
function unanswered(J, since) {
  const out = [];
  const byId = new Map(J.map(e => [e.id, e]));
  const queued = g => !!(byId.get(g.questionId) || (g.questionId ? S.findEntry(g.questionId, g.topic) : null))?.queue;
  for (let i = 0; i < J.length; i++) {
    const u = J[i];
    if (!isSend(u) || Date.parse(u.ts) <= since || isFreshTutorAction(u)) continue;
    let done = false;
    for (let k = i + 1; k < J.length && !done; k++) {
      const e = J[k];
      if (e.role !== 'tutor') continue;
      if (e.kind === 'grade' && e.target === u.id) done = e.by !== 'key' || queued(e);
      else if (e.kind === 'tracks' && !e.rename && u.kind === 'action') done = true;
      else if (e.kind === 'message') done = e.replyTo === u.id || (!e.meta && (u.kind === 'action' || S.trackOf(e) === S.trackOf(u)));
    }
    if (!done) out.push(u);
  }
  return out;
}
function requeueUnanswered(topic, maxAgeMs = 6 * 3600e3) {
  if (!topic || !S.listTopics().includes(topic)) return [];
  const queued = new Set(S.inboxEntries().map(e => `${e.topic}/${e.id}`));
  const lost = unanswered(S.readJournal(topic), Date.now() - maxAgeMs).filter(e => !queued.has(`${topic}/${e.id}`));
  lost.forEach(S.enqueue);
  return lost;
}
// A message is lost when `wait` took it out of the inbox and the tutor never saw it (2026-11-26: a
// wait exited with no output after claiming an ask; the tutor re-armed, the learner waited 50
// minutes and nothing anywhere showed it). Three nets:
// - a claimed file (`….json.<pid>`, kept until its message is printed) goes back in the queue
//   when `wait` ends any other way (its exit handler), and here when its process is gone or has
//   held it for a minute (printing takes milliseconds);
// - state/delivered.json records what each `wait` printed and when. A delivered message still
//   unanswered after `graceMs`, seen by a `wait` that runs now (so the tutor re-armed without
//   replying: its turn is over), is queued again, once per delivery chain, marked "DELIVERED
//   AGAIN". Every running `wait` checks every few seconds, so nobody has to send anything to
//   unstick it;
// - no `wait` running and the agent quiet: the server's watchdog restarts the tutor
//   (app/server.js), and the launcher requeues what's unanswered (requeueUnanswered).
// The grace counts from the delivery, not from when the learner wrote: a message can wait in the
// queue for minutes while the tutor answers another one.
const DELIVERED = path.join(S.STATE, 'delivered.json');
const key = e => `${e.topic}/${e.id}`;
const graceMs = () => Number(process.env.LEARN_REDELIVER_MS) || Number(S.config().redeliverSeconds) * 1000 || 120e3;
function readDelivered() { try { return S.readJSON(DELIVERED, {}) || {}; } catch { return {}; } }
function editDelivered(fn) {
  S.ensureDir(S.STATE);
  return S.withLock(DELIVERED, () => {
    const d = readDelivered(), r = fn(d);
    for (const k of Object.keys(d)) if (Date.now() - d[k].at > 12 * 3600e3) delete d[k];
    S.writeJSON(DELIVERED, d);
    return r;
  });
}
// `wait` printed these messages
function noteDelivered(msgs, sessionId) {
  if (!msgs.length) return;
  editDelivered(d => { for (const m of msgs) d[key(m)] = { at: Date.now(), pid: process.pid, session: sessionId || null, again: !!m.redelivered }; });
}
// the last two day files: enough for "was this recent message answered", whatever the journal's size
function recentJournal(topic) {
  return S.listTopics().includes(topic) ? S.journalFiles(topic).slice(-2).flatMap(f => S.readJournalFile(topic, f)) : [];
}
// Delivered messages that still have no reply: [{ topic, id, at, pid, session, again, entry }].
// Answered ones leave the record.
function pendingDeliveries() {
  const d = readDelivered(), out = [], gone = [];
  const open = new Map();   // topic -> Map(id -> entry) of unanswered learner messages
  for (const [k, v] of Object.entries(d)) {
    const i = k.indexOf('/'), topic = k.slice(0, i), id = k.slice(i + 1);
    if (!open.has(topic)) open.set(topic, new Map(unanswered(recentJournal(topic), Date.now() - 12 * 3600e3).map(e => [e.id, e])));
    const entry = open.get(topic).get(id);
    if (entry) out.push({ topic, id, ...v, entry }); else gone.push(k);
  }
  if (gone.length) try { editDelivered(dd => { for (const k of gone) delete dd[k]; }); } catch {}
  return out;
}
function stillUnanswered(m) { return unanswered(recentJournal(m.topic), 0).some(e => e.id === m.id); }
// -> ids put back in the queue
function recoverLost() {
  const back = [];
  let files = [];
  try { files = fs.readdirSync(S.INBOX); } catch {}
  const held = new Set();
  for (const f of files) {
    const m = f.match(/^(.*\.json)\.(\d+)$/);
    if (!m) continue;
    const pid = Number(m[2]), id = m[1].replace(/^\d+-/, '').replace(/\.json$/, '');
    let age = 0; try { age = Date.now() - fs.statSync(path.join(S.INBOX, f)).ctimeMs; } catch { continue; }
    if (pid === process.pid || (alive(pid) && age < 60e3)) { held.add(id); continue; }
    try { fs.renameSync(path.join(S.INBOX, f), path.join(S.INBOX, m[1])); back.push(id); } catch {}
  }
  const grace = graceMs();
  const due = Object.values(readDelivered()).some(v => !v.again && v.pid !== process.pid && Date.now() - v.at > grace);
  if (!due) return back;
  const queued = new Set(S.inboxEntries().map(key));
  for (const p of pendingDeliveries()) {
    if (p.again || p.pid === process.pid || Date.now() - p.at <= grace || queued.has(key(p)) || held.has(p.id)) continue;
    // under the lock: two waits must not both queue it
    const mine = editDelivered(d => { const v = d[key(p)]; if (!v || v.again) return false; v.again = true; return true; });
    if (!mine) continue;
    S.enqueue({ ...p.entry, topic: p.topic, redelivered: true });
    back.push(p.id);
  }
  return back;
}
const FRESH_TUTOR = 'fresh tutor';
const isFreshTutorAction = e => e.kind === 'action' && String(e.text).startsWith(FRESH_TUTOR);
// "The learner opened the app on the phone" (#185): a notice in the queue, not a message. The app
// sends it once a visit (at most once an hour a topic) so a listening tutor can prepare reviews
// before they ask; the server queues it only for the topic the tutor is on and only while a
// `wait` listens (app/server.js phoneOpened). It is never in the journal, so nothing reads it as
// the learner's words, nothing waits for a reply to it and it is never handed over again; the
// status and the watchdog leave it out. A `wait` on older code prints it as its own kind with
// this text, which says what it is.
const PHONE_OPEN = 'phone-open';
const isPhoneOpen = e => !!e && (e.kind === PHONE_OPEN || String(e.id || '').startsWith(PHONE_OPEN + '-'));
const phoneOpenEntry = topic => ({
  role: 'app', kind: PHONE_OPEN, id: `${PHONE_OPEN}-${Date.now().toString(36)}`, topic, ts: new Date().toISOString(),
  text: '(Not a message from the learner: they just opened the app on the phone. Nothing to answer or grade, and nothing to post in reply. If reviews are due, you may queue a few in thread b now (post --track b --queue), so they are there when they ask; then wait again. docs/method.md "Teaching to the phone".)',
});

module.exports = {
  SESSION_FILE, HANDOFF_FILE, HANDOFF_TOKENS, HANDOFF_MESSAGES, FRESH_TUTOR, alive, childPids,
  readSession, writeSession, insteadText, launcherAlive, readHandoff, requestHandoff, clearHandoff,
  listeners, hasListened, clearListened, registerListener, killListeners, markInstructionsSeen, instructionsChanged, markNewsSeen, newsSince, contextTokens, lastActivity, answering, requeueUnanswered, recoverLost,
  noteDelivered, pendingDeliveries, stillUnanswered, unanswered, redeliverMs: graceMs, isFreshTutorAction,
  PHONE_OPEN, isPhoneOpen, phoneOpenEntry,
};
