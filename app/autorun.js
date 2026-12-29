// The away run starting by itself (#306): the "Start by itself…" switch in the "I'm away" popover,
// config.json "awayAuto", off by default. Not during a lesson: a run edits the files the open page is
// served from and shares the tutor's quota. So the server looks every few minutes and starts what
// the button starts once the learner has done nothing for a while (decide() has all the conditions).
//
// Everything is read from files at each look, so a restart of the server neither loses nor repeats a
// run: state/jobs.json (what ran, and autoAt, the last start of this kind, written before the run is
// started), the journals, feedback.md, questions.md, and state/presence.json: { at, tick }.
//   at    the learner last did something in the app that the server hears of: anything sent, saved,
//         clicked or typed (a browser's POST; unsent text is saved as they type), and opening the page or
//         coming back to it (it asks for the drafts then). Scrolling and reading are not heard.
//   tick  the last look. A long gap since then means the server was off or the computer asleep, and
//         somebody has just started or woken it: that counts as doing something, or a run would start in
//         the first minutes of the lesson they opened it for.
'use strict';
const path = require('path');
const os = require('os');
const S = require('./store');

const FILE = path.join(S.STATE, 'presence.json');
const EVERY = 5 * 60e3, HOUR = 3600e3, QUIET = 3, GAP = 20;   // (hours: quiet for, and between two starts)

const readPresence = () => { try { return S.readJSON(FILE, {}) || {}; } catch { return {}; } };
function writePresence(p) { S.ensureDir(S.STATE); S.writeJSON(FILE, p); }
let noted = 0;   // (only so that a minute's typing is one write)
function seen(now = Date.now()) {
  if (Math.abs(now - noted) < 60e3) return;
  try { writePresence({ ...readPresence(), at: new Date(now).toISOString() }); noted = now; } catch {}
}
const fresh = (p, now) => Math.abs(now - Date.parse(p.tick)) < 3 * EVERY;   // (either way: a clock set back is no proof of quiet)
function tick(now = Date.now()) {
  const p = readPresence(), iso = new Date(now).toISOString();
  writePresence({ ...p, ...(fresh(p, now) ? {} : { at: iso }), tick: iso });
}

// May a run start now? Times in ms (null: never). -> { start, why, at? }: why not, and when at the earliest.
//   on, sandbox (a demo's or a test's server), running (a run is going)
//   active    the learner last did something
//   message, feedback   their last message; is there feedback (or an answer to a decision) newer than the last run
//   since     when the last run that ended well began: what they wrote while it worked is new to it, and
//             what a failed or stopped run was meant to do still waits
//   started   the last run, whatever came of it: one that fails (no login, no quota) is tried again a
//             day later, not in a loop
function decide({ on, sandbox = false, running = false, now, quietHours = QUIET, active = null, message = null, feedback = false, since = null, started = null }) {
  if (!on) return { start: false, why: 'off' };
  if (sandbox) return { start: false, why: 'sandbox' };
  if (running) return { start: false, why: 'running' };
  if (!feedback && !(message != null && message > (since ?? -Infinity))) return { start: false, why: 'nothing' };
  const quiet = (active ?? -Infinity) + quietHours * HOUR, gap = (started ?? -Infinity) + GAP * HOUR, at = Math.max(quiet, gap);
  return now >= at ? { start: true, why: 'due' } : { start: false, why: quiet >= gap ? 'quiet' : 'recent', at };
}

// A server that must never start a real run by itself: a demo's or a test's, or a throwaway data home.
const sandbox = () => !!(process.env.LEARN_PARENT_PID || process.env.LEARN_CLAUDE || process.env.LEARN_NO_GIT) || S.inside(S.realish(S.ROOT), S.realish(os.tmpdir()));
function quietHours() { const n = Number(S.config().awayAutoHours ?? QUIET); return n >= 1 ? Math.min(n, 720) : QUIET; }

const answered = () => S.questions().filter(q => !q.open && q.answer?.by === 'learner').length;
// How far the lists were (kept with a run in the history). Feedback items are numbered by their line and
// only ever added, so a higher number is a newer item; they carry no time of day. Taken when a run begins
// for what the learner adds (they may come back while it works), and when it ends for the rest: what
// the run itself files is not new.
const byLearner = f => /^learner\b/.test(f.source || '');
function mark(begun = null) {
  try { const n = S.feedbackItems().at(-1)?.n || 0; return begun ? { ...begun, feedback: n } : { feedback: n, learner: n, answers: answered() }; } catch { return null; }
}
function newFeedback(last) {
  const open = S.feedbackItems().filter(f => f.open);
  if (!last) return open.length > 0;
  if (last.mark) return open.some(f => f.n > (byLearner(f) ? last.mark.learner ?? last.mark.feedback : last.mark.feedback)) || answered() > last.mark.answers;
  return open.some(f => (byLearner(f) ? f.date >= S.localDate(new Date(last.endedAt)) : f.date > S.localDate(new Date(last.endedAt))));   // (a run from before marks were kept)
}
// The learner's last message, and the last sign of them (also a tutor they started), over all topics.
function lastWords() {
  let message = null, active = null;
  for (const slug of S.listTopics()) for (const f of S.journalFiles(slug).reverse()) {
    let here = false;
    for (const e of S.readJournalFile(slug, f)) {
      const said = e.role === 'user' && !e.imported, at = Date.parse(e.ts);
      if (!at || !(said || (e.kind === 'session' && !e.handoff))) continue;
      active = Math.max(active ?? at, at);
      if (said) { here = true; message = Math.max(message ?? at, at); }
    }
    if (here) break;
  }
  return { message, active };
}
// The decision as things stand. st: state/jobs.json; kinds: the runs that count as an away run
// -> { on, hours, start, why, at, active, last (the last run's start), byItself (it started by itself) }
function look(st, { running, kinds, sandboxed = sandbox(), now = Date.now() }) {
  const on = S.config().awayAuto === true, hours = quietHours();
  if (!on) return { on, hours, ...decide({ on }) };
  const runs = st.history.filter(h => kinds.includes(h.name) && !h.via), last = runs.at(-1) || null, good = runs.filter(h => h.exit === 0).at(-1) || null;
  const auto = Date.parse(st.autoAt) || null, times = [Date.parse(last?.startedAt), Date.parse(st.runner?.startedAt), auto].filter(Boolean);
  // (the last look long ago: the server or the computer was off, and tick() is about to say so)
  const p = readPresence(), here = fresh(p, now) ? Date.parse(p.at) || null : now, words = lastWords();
  const active = words.active || here ? Math.max(words.active || 0, here || 0) : null, started = times.length ? Math.max(...times) : null;
  const d = decide({ on, sandbox: sandboxed, running, now, quietHours: hours, active, message: words.message, feedback: newFeedback(good), since: Date.parse(good?.startedAt) || null, started });
  const iso = t => (t ? new Date(t).toISOString() : null);
  return { on, hours, ...d, at: iso(d.at), active: iso(active), last: iso(started), byItself: running ? st.runner?.quiet != null : started != null && (started === auto || !!last?.auto) };
}

module.exports = { FILE, EVERY, decide, seen, tick, mark, look, sandbox };
