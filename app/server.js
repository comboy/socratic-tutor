// Local web server: static UI + JSON API + Server-Sent Events. Node stdlib only.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');
const S = require('./store');
const T = require('./session');
const J = require('./jobs');
const A = require('./access');
const Y = require('./sysstats');
const U = require('./update');
const F = require('./uploads');
const Tu = require('./tutors');
const Md = require('./models');
const Ag = require('./agent');
const D = require('./drafts');
const Activity = require('./activity');

const WEB = path.join(S.CODE, 'web');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.md': 'text/markdown; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

// server.log: one line per event that matters for "where did my message go?", with the time
const log = (...a) => console.log(new Date().toISOString(), ...a);

const clients = new Set();
// what a browser is sent (rubrics and answer keys never: app/payloads.js forBrowser)
const P = require('./payloads');
const forBrowser = P.forBrowser;
function broadcast(ev) {
  const data = `data: ${forBrowser(ev)}\n\n`;
  for (const res of clients) res.write(data);
}

// ---------- tutor status ----------
// phase: listening | thinking | handoff (old tutor wrapping up / new one booting) | starting | offline
const phoneTold = new Map();   // topic -> { at, session }: when which tutor was last told the app was opened on the phone
const status = { phase: 'offline', queued: 0, inbox: [], stalled: [], pickedAt: 0, tutorAt: 0, context: null, health: null, launcher: false, kind: null };
let ctxAt = 0, ctxFor = null, lastSent = '';
// The status light (app/sysstats.js tutorHealth): whether a fresh tutor would be sensible, and why.
// The slow parts (the session's reply times and message count, from the journal) are looked up
// once a minute. It only informs; a failure here must never touch the status itself.
const slow = { id: null, at: 0, waits: null, turns: 0 };
function tutorHealth(sess, launcher) {
  if (!sess || !launcher) return null;
  if (slow.id !== sess.id || Date.now() - slow.at > 60e3) Object.assign(slow, { id: sess.id, at: Date.now(), waits: Y.sessionWaits(sess), turns: status.context ? 0 : Y.sessionTurns(sess) });
  return Y.tutorHealth({ context: status.context, turns: slow.turns, stalled: status.stalled, watchdogFired: dog.fired, waits: slow.waits });
}
function computeStatus(force) {
  const sess = T.readSession();
  const launcher = T.launcherAlive(sess);
  const ls = T.listeners().filter(l => !l.session || !sess || l.session === sess.id);
  const listening = ls.length > 0;
  // (a notice that the app was opened on the phone is not a message waiting: session.js isPhoneOpen)
  const inbox = S.inboxEntries().filter(e => !T.isPhoneOpen(e)).map(e => `${e.topic}/${e.id}`);
  const queued = inbox.length;
  const hreq = T.readHandoff(), handoffReq = !!hreq;
  const age = sess ? Date.now() - Date.parse(sess.startedAt) : Infinity;
  // "starting" only until this session first listens or picks something up
  if (sess && (listening || status.pickedAt > Date.parse(sess.startedAt))) status.upSession = sess.id;
  const booting = launcher && !listening && age < 4 * 60e3 && status.upSession !== sess?.id;
  let phase;
  // thinking: a message was picked up and this session hasn't replied since. It ends with the
  // reply, with a listener started after the pick-up (the tutor handled it without posting a lesson
  // message, e.g. a thread switch), or when the tutor is gone: never "thinking" forever.
  const picked = status.pickedAt > Math.max(status.tutorAt, sess ? Date.parse(sess.startedAt) : 0);
  const relistened = ls.some(l => l.since >= status.pickedAt);
  if ((handoffReq && launcher) || (booting && sess.kind === 'handoff')) phase = 'handoff';
  else if (picked && launcher && !relistened) phase = 'thinking';
  else if (listening) phase = 'listening';
  // a phone-open notice took the tutor out of `wait` (it prepares reviews, posting none, or only
  // queued ones): it is still there for them, so not "offline" for those minutes. Not "thinking"
  // either: that would read as a reply being written in a thread (review of 2026-12-07)
  else if (launcher && status.noticeAt > Math.max(status.tutorAt || 0, status.pickedAt || 0) && Date.now() - status.noticeAt < 5 * 60e3) phase = 'listening';
  else if (booting) phase = 'starting';
  else phase = 'offline';
  // (a new session at once: its light must not show the size of the one it replaced)
  const fresh = Date.now() - ctxAt > 4000 || force || (sess?.id || null) !== ctxFor;
  if (fresh) {
    ctxAt = Date.now(); ctxFor = sess?.id || null;
    status.context = launcher && sess ? T.contextTokens(sess.id) : null;
  }
  // (a "Fresh tutor" still waiting for the old one to be between replies: "Restart now" can cut it short)
  Object.assign(status, { phase, queued, inbox, launcher, kind: sess?.kind || null, waitingIdle: !!(launcher && hreq?.idle && !hreq.force) });
  try { watchdog({ sess, launcher, listening, booting, handoffReq, phase, inbox }); } catch (e) { log('watchdog: ' + e.message); }
  if (fresh) {
    try { status.health = tutorHealth(sess, launcher); } catch (e) { status.health = null; }
    try { if (launcher) Y.noteSession(sess, status.context); } catch {}
  }
  const pub = JSON.stringify(publicStatus());
  if (pub !== lastSent || force) { lastSent = pub; broadcast({ type: 'status', ...publicStatus() }); }
}
function publicStatus() {
  const { phase, queued, inbox, stalled, context, health, launcher, kind, waitingIdle } = status;
  // inbox: "<topic>/<id>" of the messages not picked up yet (the UI says "delivering" only for those).
  // listening/thinking kept for older UI code paths
  // stalled: "<topic>/<id>" of messages the tutor was given long ago and hasn't answered (the UI says so)
  // health: the status light, { level: ok|warn|now, reasons } (null without a tutor that can be restarted from here)
  // waitingIdle: a "Fresh tutor" asked for, the old tutor not yet between replies (the popover keeps "Restart now")
  return { phase, queued, inbox, stalled, context, health, launcher, kind, waitingIdle, listening: phase === 'listening' || phase === 'thinking', thinking: phase === 'thinking' };
}

// ---------- the learner must never have to unstick it ----------
// Called with every status computation (each second); looks every few seconds.
// - stalled: messages the tutor was given (state/delivered.json) that have no reply well past the
//   point where a running `wait` hands them over again (app/session.js recoverLost). The UI shows
//   it next to the message: a thread that just sits there with no sign is what a lost message
//   looked like for 50 minutes (2026-11-26). Not for a button press: many need no reply.
// - the watchdog: a learner's message is waiting (in the queue, or given to the tutor and
//   unanswered), no `wait` is running, and the agent has been quiet (no transcript writes) for
//   `watchdogSeconds` (config.json; default 300, 0 turns it off; a full test run in the foreground
//   is 200 s of silence from a working agent, a long reply being written about one minute): its turn ended without a reply
//   or without re-arming the listener (it forgot, it hit an error, its `wait` died), and nothing
//   will ever wake it. Then the tutor is replaced, as "Restart the tutor" does: the launcher
//   starts a fresh session and requeues what's unanswered. An agent whose activity can't be read
//   gets three times as long, counted from its last post or pick-up. At most twice in a row
//   without a tutor message in between: if fresh sessions don't answer either, restarting isn't
//   the cure, and the UI goes on offering the button.
const dog = { at: 0, sess: null, quietSince: 0, waitingSince: 0, fired: 0, firedAt: 0 };
function watchdog({ sess, launcher, listening, booting, handoffReq, phase, inbox }) {
  const now = Date.now();
  if (now - dog.at < 3000) return;
  dog.at = now;
  let pending = [];
  try { pending = T.pendingDeliveries(); } catch {}
  const grace = T.redeliverMs();
  status.stalled = ['listening', 'offline'].includes(phase)
    ? pending.filter(p => p.entry.kind !== 'action' && now - p.at > grace + (p.again ? 0 : 30e3) && !inbox.includes(`${p.topic}/${p.id}`)).map(p => `${p.topic}/${p.id}`) : [];
  if (dog.sess !== (sess?.id || null)) { dog.sess = sess?.id || null; dog.quietSince = now; }
  if (listening) dog.quietSince = now;
  const waiting = inbox.length > 0 || pending.length > 0;
  if (!waiting) dog.waitingSince = 0; else if (!dog.waitingSince) dog.waitingSince = now;
  if (status.tutorAt > dog.firedAt) dog.fired = 0;
  const limit = Number(process.env.LEARN_WATCHDOG_MS) || Number(S.config().watchdogSeconds ?? 300) * 1000;
  if (!limit || !waiting || listening || !sess || !launcher || booting || handoffReq || dog.fired >= 2) return;
  const act = T.lastActivity(sess.id);
  const idle = now - Math.max(act ?? 0, status.tutorAt, status.pickedAt, Date.parse(sess.startedAt) || 0);
  const quiet = Math.min(now - dog.quietSince, now - dog.waitingSince, idle);
  if (quiet < (act == null ? 3 * limit : limit)) return;
  dog.fired++; dog.firedAt = now; dog.quietSince = now;
  const topic = sess.topic || (inbox[0] || `${pending[0].topic}/`).split('/')[0];
  log(`watchdog: a message has waited ${Math.round((now - dog.waitingSince) / 1000)} s (${inbox.concat(pending.map(p => `${p.topic}/${p.id}`)).join(' ')}), no wait is running and the agent has been quiet for ${Math.round(idle / 1000)} s: replacing the tutor`);
  T.requestHandoff({ reason: 'the tutor went quiet with a message waiting', topic, force: true, by: 'watchdog' });
}

// ---------- journal change tracking ----------
const seen = new Map(); // slug -> Set(ids)
function seenSet(slug) { if (!seen.has(slug)) seen.set(slug, new Set(S.readJournal(slug).map(e => e.id))); return seen.get(slug); }
// Call before appending to a topic's journal: the seen set must be built from the journal as it
// was, or the new entries would count as already seen and never be broadcast.
function primeSeen(slug) { if (slug && S.listTopics().includes(slug)) seenSet(slug); }
function announce(slug, entries) {
  const set = seenSet(slug);
  const fresh = entries.filter(e => !set.has(e.id));
  fresh.forEach(e => set.add(e.id));
  if (fresh.some(e => e.role === 'tutor' && e.kind === 'message')) status.tutorAt = Date.now();
  if (fresh.length) broadcast({ type: 'entries', topic: slug, entries: fresh });
  computeStatus();
}
function rescanJournal(slug) { announce(slug, S.readJournal(slug)); }

// ---------- topic payload ----------
function topicPayload(slug) { seenSet(slug); return P.topic(slug); }
function learnerPayload() { return P.learner(); }
// closed: the last few, newest first, so the learner sees what became of an item
function needsPayload() {
  const all = S.needs();
  return { open: all.filter(x => x.open), closed: all.filter(x => !x.open).slice(-5).reverse() };
}
// What waits for the learner, for the page behind the away button (web/js/waiting.js): the agents'
// decisions (questions.md; later: put off with "Not now", out of the count until `until`), what
// only they can fix (needs-you.md), and the last few of each that were settled.
// about: the feedback item a decision is about, so the page can show what it was asked for.
function waitingPayload() {
  const all = S.questions(), today = S.localDate();
  let items = []; try { items = S.feedbackItems(); } catch {}
  const about = q => { const it = q.item && items.find(x => x.n === q.item); return it ? { date: it.date, mine: /^learner\b/.test(it.source), text: it.text.slice(0, 1500) } : null; };
  const ask = q => ({ n: q.n, date: q.date, by: q.by, text: q.text, options: q.options, later: S.isLater(q, today) ? S.laterUntil(q) : null, about: about(q), answer: q.answer });
  return { asks: { open: all.filter(q => q.open).map(ask), answered: all.filter(q => !q.open).slice(-5).reverse().map(ask) }, needs: needsPayload() };
}

// ---------- http ----------
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : forBrowser(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = ''; req.on('data', c => { b += c; if (b.length > 5e6) req.destroy(); });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
  });
}

// A fresh session in place of the running one. -> 'now' | 'fresh' (once it is between replies)
function freshTutor(topic, force, reason, by = 'learner') {
  // (a restart already asked for "now" stays that: a later "Fresh tutor" doesn't turn it into a wait)
  const now = force || status.phase === 'offline' || status.phase === 'starting' || !!T.readHandoff()?.force;
  if (by === 'choice' && T.readHandoff()?.by === 'learner') by = 'learner';   // (a fresh one was asked for: taking the choice back doesn't undo that)
  T.requestHandoff({ reason, topic: S.listTopics().includes(topic) ? topic : undefined, by, ...(now ? { force: true } : { idle: true }) });
  computeStatus(true);
  return now ? 'now' : 'fresh';
}
// Which agents are ready takes a dozen commands to find out: one look at a time, and none sooner
// than a minute after the last (`gapMs`), however many pages ask.
let lookedAt = 0;
function lookAtTutors(gapMs = 60e3) {
  if (Tu.probing() || Date.now() - lookedAt < gapMs) return;
  Tu.probe().then(() => { lookedAt = Date.now(); broadcast({ type: 'tutors' }); });
}
function tutorsPayload(topic) {
  const sess = T.readSession(), live = T.launcherAlive(sess), slug = S.listTopics().includes(topic) ? topic : null;
  const agents = Tu.offered();
  const out = { topic: slug, checking: Tu.probing(), checkedAt: Tu.cached()?.at || null, failed: !!Tu.cached()?.failed, agents,
    // the last pick per agent; the background jobs' agent and model (System, Settings)
    last: Md.kept().last, jobs: Tu.jobs(agents),
    custom: null,
    // old: a launcher started before the app could switch tutors (it wrote no `pick`): it starts the same one until it is restarted
    launcher: !live ? 'none' : sess.pick ? 'ok' : 'old',
    running: live ? { agent: sess.agent, label: Tu.label(sess.agent), model: sess.model || null, effort: sess.effort || null, topic: sess.topic || null, noEffort: sess.effort === undefined } : null, pick: null, choice: null, instead: null };
  // a newer version than the one in use, or an alias that moved: said, never acted on (app/models.js)
  const news = (agent, model) => { try { return Tu.news(agents, agent, model); } catch { return null; } };
  if (out.jobs.runs) out.jobs.news = news(out.jobs.agent, out.jobs.runs.model);
  if (!slug) return out;
  try {
    // (a command of one's own in config.json: on offer too, as "no choice")
    const A = Ag.agent('tutor'); if (A.custom) out.custom = Tu.label(A.name);
    const p = Tu.pick(slug, { flags: live ? sess.flags : null, running: live ? sess : null });
    out.choice = Tu.readChoice(slug);
    out.pick = { agent: p.name, label: Tu.label(p.name), model: p.model, effort: p.effort, why: p.why, custom: !Tu.preset(p.name), isRunning: live && Tu.runs(sess, p) };
    out.news = out.pick.custom ? null : news(p.name, p.model || agents.find(a => a.name === p.name)?.default.model);
    // a message here brings it: from another course by the topic switch, to a tutor with none by `wait` (not after an
    // edit of config.json, which waits for the next fresh tutor)
    out.pick.later = !!(live && sess.pick && !out.pick.isRunning && (sess.topic ? sess.topic !== slug : Tu.mismatch(sess, slug)));
    if (live && sess.instead && Tu.runs(sess, p, sess.instead.key)) out.instead = sess.instead;
  } catch (e) { out.error = e.message; }
  return out;
}

const sentByCid = new Map();   // client id -> saved entry (recent sends)
const routes = {
  // home: which data this server serves, so a launcher never adopts a server of another data home
  // host/open: where it listens and whether other machines can reach it (bin/learn status prints the link)
  'GET /api/ping': () => ({ ok: true, home: S.realish(S.ROOT), pid: process.pid, host: S.HOST, open: A.OPEN }),
  'GET /api/topics': () => P.topics(),
  'GET /api/learner': () => learnerPayload(),
  // every course's glossary (app/payloads.js)
  'GET /api/glossaries': () => P.glossaries(),
  // System → What's new: the app's CHANGELOG.md
  'GET /api/changelog': () => P.changelog(),
  // the System page's numbers: tutor session, tokens, reply times, delivery, jobs, this server
  'GET /api/system': (_req, url) => Y.system({ topic: url.searchParams.get('topic'), status: publicStatus(), clients: clients.size, pendingRestart }),
  // New topic from the browser: scaffold it, journal the learner's request as a START message and
  // queue it. The tutor (on a topic switch, a fresh session) builds the skill tree and runs the
  // diagnostic, as docs/bootstrap.md says.
  // The setup: language, who is learning (adult or child) and a child's age, chosen on the first
  // screen while there is no topic yet (store.js setupOpen); saved to config.json, and the page
  // (every open tab) reloads in it when the language or the audience changed.
  'POST /api/setup': async (req) => {
    const b = await readBody(req);
    const c = S.setSetup({ language: b.language, audience: b.audience, age: b.age });
    log(`setup: ${JSON.stringify({ language: c.language, audience: c.audience, birthYear: c.birthYear })}`);
    if (b.language != null || b.audience != null) broadcast({ type: 'setup', language: c.language || 'en', audience: c.audience || 'adult' });
    return { language: c.language || 'en', audience: c.audience || 'adult', birthYear: c.birthYear ?? null };
  },
  'POST /api/topics/new': async (req) => {
    const b = await readBody(req);
    const goal = String(b.goal || '').trim();
    if (goal.length < 3) throw new Error('Say what you want to learn');
    const title = String(b.title || '').trim() || titleFrom(goal);
    const slug = b.slug && /^[a-z0-9][a-z0-9-]*$/.test(b.slug) && !S.listTopics().includes(b.slug) ? b.slug : S.slugify(title);
    // all three answers stay in topic.json, as typed: the START message is read by the first tutor only (#296)
    const why = String(b.why || '').trim(), know = String(b.know || '').trim();
    S.createTopic(slug, title, { goal, ...(why ? { why } : {}), ...(know ? { know } : {}) });
    primeSeen(slug);
    const lines = [goal];
    // (their own first message: its labels in their language)
    const L = S.uiLanguage() === 'pl' ? ['Po co i jak dokładnie', 'Co już wiem'] : ['What for / how deep', 'What I already know'];
    if (why) lines.push('', `**${L[0]}:** ${why}`);
    if (know) lines.push('', `**${L[1]}:** ${know}`);
    const [saved] = S.appendJournal(slug, [{ role: 'user', kind: 'start', text: lines.join('\n') }]);
    S.enqueue(saved);
    broadcast({ type: 'topics' });
    announce(slug, [saved]);
    return { slug, title, entry: saved };
  },
  // What waits for the learner (waitingPayload above): the page behind the away button, and its count.
  // "Needs you" (needs-you.md): what only they can fix; they close an item as done or dismissed.
  'GET /api/waiting': () => waitingPayload(),
  'GET /api/needs': () => needsPayload(),
  'POST /api/needs/close': async (req) => {
    const b = await readBody(req);
    if (!['done', 'dismissed'].includes(b.how)) throw new Error('how: done or dismissed');
    const q = S.closeNeed(b.n, b.how, 'learner');
    // the browser repeats a send whose answer it didn't get: closed that way already is not an error
    if (!q && S.needs().some(x => x.n === Number(b.n) && !x.open && x.closed.how === b.how && x.closed.by === 'learner')) return waitingPayload();
    if (!q) throw new Error('that item is not open any more');
    log(`needs-you: item ${q.n} ${b.how} by the learner`);
    try { S.commitData(`Needs you: item ${q.n} ${b.how} in the UI`, [S.NEEDS]); } catch (e) { log('needs-you commit: ' + e.message); }
    broadcast({ type: 'needs' });
    return waitingPayload();
  },
  // A decision (questions.md): yes / no, one of its options (picked, with pick), or their line
  // alone (replied) close it (and note it on the feedback item it is about, so the next run sees
  // it there); later ("Not now") keeps it open, out of the count for a few days.
  'POST /api/asks/answer': async (req) => {
    const b = await readBody(req);
    if (!['yes', 'no', 'picked', 'replied', 'later'].includes(b.how)) throw new Error('how: yes, no, picked, replied or later');
    const pick = b.how === 'picked' ? String(b.pick || '') : null;
    const r = S.answerQuestion(b.n, b.how, b.text || '', 'learner', pick);
    if (!r && S.questions().some(x => x.n === Number(b.n) && !x.open && x.answer?.how === b.how && (b.how !== 'picked' || x.answer.pick === pick) && x.answer.by === 'learner')) return waitingPayload();
    if (!r) throw new Error('that question is not open any more');
    const said = b.how === 'later' ? 'not now' : b.how === 'picked' ? `picked "${pick}"` : b.how;
    log(`decision ${r.q.n}: ${said} by the learner${r.item ? ` (noted on feedback #${r.item.n})` : ''}`);
    try { S.commitData(`Decision ${r.q.n}: ${said} in the UI${r.item ? `, noted on feedback #${r.item.n}` : ''}`, [S.QUESTIONS, ...(r.item ? [S.FEEDBACK] : [])]); } catch (e) { log('decision commit: ' + e.message); }
    broadcast({ type: 'needs' });
    return waitingPayload();
  },
  'GET /api/jobs': () => J.status(),
  'POST /api/away': async (req) => { const b = await readBody(req); const st = J.start(b.jobs); broadcast({ type: 'jobs' }); return st; },
  'POST /api/jobs/stop': async (req) => { await readBody(req); const st = J.stop(); broadcast({ type: 'jobs' }); return st; },
  // The tutor starts it (`bin/learn away start "why"`): refused with the reason when it may not (app/autorun.js)
  'POST /api/away/start': async (req) => {
    const b = await readBody(req), st = J.tutorStart(b.why);
    log(`away run: started by the tutor: ${st.auto?.last?.why || ''}`);
    broadcast({ type: 'jobs' });
    return st;
  },
  // The switch in the "I'm away" popover: may the tutor start it?
  'POST /api/away/auto': async (req) => {
    const b = await readBody(req);
    if (typeof b.on !== 'boolean') throw new Error('on: true or false');
    S.setConfig({ awayAuto: b.on || undefined });
    log(`away run by the tutor: ${b.on ? 'on' : 'off'}`);
    broadcast({ type: 'jobs' });
    return J.status();
  },
  // A newer version of the app on the code repo's remote (app/update.js): the gear's dot, the
  // System page's list and its button. busy: why the button must wait now (a reply being written…).
  'GET /api/update': async () => ({ ...await U.info(), busy: updateBusy() }),
  'POST /api/update/check': async (req) => { await readBody(req); const i = await U.check({ force: true }); broadcast({ type: 'update' }); return { ...i, busy: updateBusy() }; },
  'POST /api/update/apply': async (req) => {
    await readBody(req);
    const b = updateBusy();
    if (b) return { updated: false, busy: true, why: b };
    const r = await U.apply({ canApply: updateBusy });
    log(r.updated ? `update: ${r.from} → ${r.to} (${r.n} commits, ${r.files} files)${r.restart ? ', restarting into it' : ''}` : `update: not applied (${r.why})`);
    broadcast({ type: 'update' });
    if (r.updated && r.restart) setTimeout(() => { if (!J.status().running) restart(`updated to ${r.to}`); else pendingRestart = `updated to ${r.to}`; }, 300);
    return r;
  },
  'POST /api/restart': async (req) => { const b = await readBody(req); setTimeout(() => restart(b.reason || 'requested'), 50); return { ok: true }; },
  'POST /api/shutdown': async (req) => { await readBody(req); setTimeout(() => process.exit(0), 50); return { ok: true }; },
  // clients: open event streams, i.e. whether the app is open in a browser (the launcher then doesn't open another tab)
  'GET /api/status': () => ({ ...publicStatus(), clients: clients.size }),
  // Browsers waiting to be let in, and letting one in (app/access.js). The person does this, from a
  // terminal (`bin/learn allow`): a request that got here with a browser's cookie is refused, so no
  // page, and nothing that only drives a page, can admit another browser.
  'GET /api/access/waiting': (req) => { if (!cliRequest(req)) throw Object.assign(new Error('only from the command line: bin/learn allow'), { status: 403 }); return { open: A.OPEN, waiting: A.waiting() }; },
  'POST /api/access/allow': async (req) => {
    if (!cliRequest(req)) throw Object.assign(new Error('only from the command line: bin/learn allow'), { status: 403 });
    const b = await readBody(req);
    const got = A.allow(b.code || null);
    log(got ? `access: bin/learn allow let in ${got.code} at ${got.addr} (${got.browser})` : `access: bin/learn allow${b.code ? ' ' + b.code : ''}: no such browser is waiting`);
    return { allowed: got, waiting: A.waiting() };
  },
  // a file the learner took out of the box before sending it: gone from this computer too (#157)
  'POST /api/upload/remove': async (req) => {
    const b = await readBody(req);
    if (!S.listTopics().includes(b.topic)) throw Object.assign(new Error('unknown topic'), { status: 404 });
    const r = F.remove(b.topic, String(b.name || ''));
    if (r.removed) log(`upload ${b.topic} ${b.name}: removed (taken out of the box)`);
    return r;
  },
  'POST /api/send': async (req) => {
    const b = await readBody(req);
    // the browser retries a send whose answer it didn't get (a timeout, a server restart): the
    // client id makes that retry return the saved entry instead of posting the message twice
    const cid = typeof b.cid === 'string' && b.cid.length <= 64 ? b.cid : null;
    if (cid && sentByCid.has(cid)) { log(`send ${b.topic} ${sentByCid.get(cid).id}: retry, already saved`); return sentByCid.get(cid); }
    if (!S.listTopics().includes(b.topic)) throw new Error('unknown topic');
    // (the server restarted between saving it and answering: the entry carries the client id)
    const had = cid && S.journalFiles(b.topic).slice(-1).flatMap(f => S.readJournalFile(b.topic, f)).find(x => x.cid === cid && x.role === 'user');
    if (had) { log(`send ${b.topic} ${had.id}: retry, already saved (before a restart)`); sentByCid.set(cid, had); return had; }
    if (!['answer', 'ask', 'action', 'start', 'meta'].includes(b.kind)) throw new Error('bad kind');
    const text = String(b.text || '').trim();
    // files attached in the box (app/uploads.js): an answer may be a photo alone
    const files = ['answer', 'ask'].includes(b.kind) ? F.forMessage(b.topic, b.files) : [];
    if (!text && !files.length) throw new Error('empty');
    const e = { role: 'user', kind: b.kind, text };
    if (files.length) e.files = files;
    if (cid) e.cid = cid;
    if (b.kind === 'meta') e.meta = true;
    if (b.replyTo) e.replyTo = b.replyTo;
    // lines begun with ">" are said to the tutor, not part of the answer (journal.js splitToTutor):
    // stored apart, so everything that reads `text` reads the answer. A message that was only
    // that answers nothing: it is saved as an ask (the open question stays open, nothing to grade).
    if (b.kind === 'answer' || b.kind === 'ask') {
      // (split as typed, less blank lines around it: the box tints the lines by the same function)
      const sp = S.splitToTutor(String(b.text || '').replace(/^(\s*\n)+/, '').trimEnd(), { quoted: !!b.quote });
      if (sp.toTutor) {
        e.text = sp.text; e.toTutor = sp.toTutor;
        if (!sp.text && !files.length) { e.kind = 'ask'; delete e.replyTo; }   // (a photo with a note is still an answer)
      }
      // only questions of their own ("?" lines, the one box: learn-composer.js), no answer: it asks, and the
      // open question stays open
      if (e.kind === 'answer' && sp.asks.length && !sp.answer && !files.length) { e.kind = 'ask'; delete e.replyTo; }
    }
    if (b.quote) e.quote = b.quote;
    if (b.track === 'a' || b.track === 'b') e.track = b.track;   // two threads (journal.js)
    // a pick of a choice question's options (web/js/choice.js; the text says the same in words):
    // kept when it names options of the question it answers (store.js choicePicks)
    // "I don't know" from the app's own button under a choice question (`idk`, no picks), and a pick
    // marked "not sure" (`unsure`): both said in the text too, for every reader of it (#217, #224)
    const J = e.kind === 'answer' && e.replyTo && (Array.isArray(b.choice) || b.idk === true) ? S.readJournal(b.topic) : null;
    if (J && Array.isArray(b.choice)) { const p = S.choicePicks(J, e.replyTo, b.choice); if (p) e.choice = p; else log(`send ${b.topic}: picks ${JSON.stringify(b.choice).slice(0, 60)} name no options of ${e.replyTo}; kept as text only`); }
    else if (J && b.idk === true && S.choiceQuestion(J, e.replyTo)) e.idk = true;
    if (e.choice && b.unsure === true) e.unsure = true;
    // an answer in another form than words (web/js/forms.js: a place on a picture, an equation): the text
    // says it, `form` lets the conversation draw it again, `formRead` is what it comes to, for the tutor only
    if (e.kind === 'answer' && e.replyTo && b.form) {
      const q = S.findEntry(e.replyTo, b.topic), f = q?.role === 'tutor' ? require('../web/js/forms.js').formAnswer(q, b.form, require('./components').answerForms()) : null;
      if (f) { e.form = f.form; if (f.read) e.formRead = f.read; } else log(`send ${b.topic}: the form does not fit question ${e.replyTo}; kept as text only`);
    }
    if (b.via === 'phone') e.via = 'phone';   // sent from a phone (web/js/util.js onPhone): `wait` tells the tutor
    // sent with "Stay here" on at the desk (learn-send.js stays): `wait` tells the tutor (#327), and the other
    // thread's question does not hold the reply to an answer back (journal.js queueState, #232)
    // ("a"/"b": they stay in that thread, and this question went to the other one)
    if (e.track && ['answer', 'ask', 'action'].includes(e.kind)) {
      if (b.stay === true || b.stay === e.track) e.stay = true;
      else if (e.kind === 'ask' && (b.stay === 'a' || b.stay === 'b')) e.stay = b.stay;
    }
    primeSeen(b.topic);
    const [saved] = S.appendJournal(b.topic, [e]);
    // its draft goes, on every machine (app/drafts.js); a failure there is not the message's
    try { if (D.sent({ topic: b.topic, from: b.draft, answered: e.kind === 'answer' ? e.replyTo : null })) broadcast({ type: 'drafts' }); }
    catch (err) { log(`send ${b.topic} ${saved.id}: its draft was not cleared: ${err.message}`); }
    // graded at once when the tutor gave the question's key (store.js choiceGrade): before the
    // message is queued, so the tutor's `wait` already says so
    let graded = null;
    if (saved.choice || saved.idk) try { const g = S.choiceGrade([...J, saved], saved); if (g) [graded] = S.appendJournal(b.topic, [g]); }
    catch (err) { log(`send ${b.topic} ${saved.id}: grading the pick failed: ${err.message}`); }
    // the queued copy keeps the text as typed, with the answer beside it: a tutor whose `wait` was
    // started before this code existed prints `text`, and would otherwise never see the ">" lines
    S.enqueue(saved.toTutor ? { ...saved, text, answer: saved.text } : saved);
    if (cid) { sentByCid.set(cid, saved); if (sentByCid.size > 500) sentByCid.delete(sentByCid.keys().next().value); }
    log(`send ${b.topic} ${saved.id} ${saved.kind}${saved.track ? ' track=' + saved.track : ''}: queued (${saved.text.length} chars${saved.toTutor ? `, ${saved.toTutor.length} to the tutor` : ''}${saved.files ? `, ${saved.files.length} file(s)` : ''}${saved.choice ? `, picked ${saved.choice.join(',')}` : ''}${graded ? `, graded ${graded.verdict} from the key (${graded.id})` : ''})`);
    announce(b.topic, graded ? [saved, graded] : [saved]);
    // app remarks for the tutor ("Tell the tutor now"): the tutor gets it (labelled META), and it is also an open item in
    // feedback.md, so later interface work can mine what the learner wanted
    if (saved.meta) {
      try { S.appendFeedback(text.length > 3900 ? text.slice(0, 3900) + '…' : text, `${b.topic} · about the app · msg ${saved.id}`); broadcast({ type: 'learner' }); }
      catch (err) { console.error('feedback.md:', err.message); }
    }
    return saved;
  },
  // What is written and not sent, for the learner's other machines (app/drafts.js). Every open page
  // is told something changed, not what: it asks when it is looked at (web/js/drafts.js).
  'GET /api/drafts': (_req, url) => D.list(Number(url.searchParams.get('since')) || 0),
  'POST /api/drafts': async (req) => {
    const { changed, ...r } = D.save(await readBody(req));
    if (changed) broadcast({ type: 'drafts', seq: r.seq });
    return r;
  },
  // Feedback box (UI / process): appended to <data>/feedback.md for the builder job; not journaled,
  // not queued for the tutor. (With "Tell the tutor now" ticked the UI sends kind "meta" above instead: both.)
  'POST /api/feedback': async (req) => {
    const b = await readBody(req);
    const r = S.appendFeedback(b.text, [b.topic, b.view].filter(Boolean).join(' · '));
    broadcast({ type: 'learner' });
    return r;
  },
  // A question of the learner's own, added on the Questions page (#111): kept on the list at once,
  // as a noted question (notes.json, own: true). Not a message: nothing interrupts the lesson. The
  // tutor is shown it once, as a low-priority line with its next message (`wait`) or in `resume`,
  // and takes it up when the lesson reaches it or in a pause.
  'POST /api/question': async (req) => {
    const b = await readBody(req);
    if (!S.listTopics().includes(b.topic)) throw new Error('unknown topic');
    const text = String(b.text || '').trim();
    if (text.length < 3) throw new Error('Write the question first');
    if (text.length > 2000) throw new Error('That is long for one question: put its gist here, and the rest in a message to the tutor');
    // (the browser retries a send whose answer it didn't get: the same open question is not kept twice)
    const same = S.readNotes(b.topic).items.find(n => n.kind === 'question' && n.status === 'open' && n.text === text);
    if (same) return { note: same, again: true };
    const note = S.addNote(b.topic, { kind: 'question', text, own: true });
    log(`question ${b.topic}/${note.id} added by the learner on the Questions page`);
    try { S.commitData(`Questions: the learner added ${note.id} on the Questions page`, [path.join(S.topicDir(b.topic), 'notes.json')]); } catch (e) { log('question commit: ' + e.message); }
    return { note };
  },
  // A star on a glossary term, or taken off (#259: words the learner keeps forgetting): the
  // Glossary's Starred filter and `resume` (a line for the tutor). starred.json in the topic,
  // committed: the learner's own marks, worth keeping. Nothing goes to the tutor now.
  'POST /api/star': async (req) => {
    const b = await readBody(req);
    if (!S.listTopics().includes(b.topic)) throw Object.assign(new Error('unknown topic'), { status: 404 });
    if (!String(b.term || '').trim()) throw new Error('term required');
    const r = S.starTerm(b.topic, String(b.term), !!b.on);
    log(`star ${b.topic}: "${r.term}" ${r.on ? 'starred' : 'unstarred'}`);
    try { S.commitData(`Glossary: the learner ${r.on ? 'starred' : 'unstarred'} "${r.term}"`, [path.join(S.topicDir(b.topic), 'starred.json')]); } catch (e) { log('star commit: ' + e.message); }
    return { term: r.term, on: r.on, starred: r.terms };
  },
  // The learner's instructions to every tutor (Notebook → You): the "In my own words" section of
  // learner/profile.md. Saved, committed (it's the learner's own text: worth its history), and
  // the running tutor sees the new version with the next message (`bin/learn wait`).
  'POST /api/instructions': async (req) => {
    const b = await readBody(req);
    if (typeof b.text !== 'string') throw new Error('text required');
    const text = S.writeInstructions(b.text);
    log(`instructions saved (${text.length} chars)`);
    try { S.commitData('Learner: custom instructions edited in the UI', [S.profilePath()]); } catch (e) { log('instructions commit: ' + e.message); }
    broadcast({ type: 'learner' });
    return { instructions: text };
  },
  // "Fresh tutor": as soon as the tutor is between replies (idle: the launcher waits for its `wait`,
  // so no reply or bookkeeping is cut), or with force right away (for a stuck tutor). Either way
  // unanswered messages are requeued. The old tutor is no longer asked to save its notes first: that
  // was one more turn on a long context that by then was mostly out of the cache, and a wait of a
  // minute or more, for notes that are mostly in the files already (journal, notes.json, levels);
  // what it alone knew, the plan in its head, the next tutor rebuilds from the session's messages,
  // which `resume` shows when "Resume here" is older than them (the learner, #208).
  'POST /api/handoff': async (req) => {
    const b = await readBody(req);
    if (!T.launcherAlive()) throw new Error('The tutor was not started with bin/learn, so it cannot be replaced from here. Run bin/learn in a terminal.');
    return { mode: freshTutor(b.topic, !!b.force, 'requested by the learner') };
  },
  // Who teaches this course, and who could (app/tutors.js). Answers at once with what the last look
  // at the agents found; a new look, when one is due, runs beside it and is announced when done.
  // quiet: only for the mark on the tutor's status (every page asks): a look once a day will do.
  'GET /api/tutors': (_req, url) => {
    if (Tu.stale(url.searchParams.get('quiet') ? 24 * 3600e3 : undefined)) lookAtTutors();
    return tutorsPayload(url.searchParams.get('topic'));
  },
  'POST /api/tutors/check': async (req) => { const b = await readBody(req); lookAtTutors(5e3); return tutorsPayload(b.topic); },
  // The learner's choice for a course: kept in its folder. It takes effect as soon as the tutor is
  // between replies when that tutor is on this course (or on none), else with the next message here.
  'POST /api/tutor': async (req) => {
    const b = await readBody(req);
    if (!S.listTopics().includes(b.topic)) throw Object.assign(new Error('unknown topic'), { status: 404 });
    const x = b.agent != null ? await Tu.checked('tutor', b) : null;
    const c = Tu.writeChoice(b.topic, x?.agent ?? null, x?.model, x?.effort);
    if (x) Md.picked('tutor', x.agent, x.model, x.effort, x.models, x.actual);
    log(`tutor of ${b.topic}: ${c ? `${[c.agent, c.model, c.effort].filter(Boolean).join(' ')}, chosen by the learner` : 'no choice any more'}`);
    try { S.commitData(`Tutor of ${b.topic}: ${c ? [c.agent, c.model, c.effort].filter(Boolean).join(' ') : 'no choice'}`, [Tu.choicePath(b.topic)]); } catch (e) { log('tutor choice commit: ' + e.message); }
    const sess = T.readSession();
    let mode = 'saved';   // no launcher, or one from before this could be switched: its next start reads it
    if (T.launcherAlive(sess) && sess.pick) {
      let p = null; try { p = Tu.pick(b.topic, { flags: sess.flags, running: sess }); } catch (e) { log('tutor choice: ' + e.message); }   // (a broken config.json; the choice is kept)
      // between: the session's agent was stopped and the next is being got ready. The launcher looks at the choice again then.
      const between = !T.alive(sess.claudePid);
      mode = !p ? 'saved' : sess.topic && sess.topic !== b.topic ? (Tu.runs(sess, p) ? 'same' : 'later') : between ? 'switching' : Tu.runs(sess, p) ? 'same' : 'switching';
      if (mode === 'switching' && !between) freshTutor(b.topic, false, 'the learner chose another tutor', 'choice');
    }
    broadcast({ type: 'tutors' });
    return { mode, ...tutorsPayload(b.topic) };
  },
  // The background jobs' agent, model and level, from the next job on.
  'POST /api/tutors/jobs': async (req) => {
    const b = await readBody(req), x = await Tu.checked('job', b);
    Tu.writeJobs(x);
    Md.picked('job', x.agent, x.model, x.effort, x.models, x.actual);
    log(`background jobs: ${[x.agent, x.model, x.effort].filter(Boolean).join(' ')}, chosen by the learner`);
    broadcast({ type: 'tutors' }); broadcast({ type: 'jobs' });
    return tutorsPayload(b.topic);
  },
  // "Not now" on a newer version: nothing more is said until the next one.
  'POST /api/tutors/seen': async (req) => {
    const b = await readBody(req), a = Tu.offered().find(x => x.name === b.agent);
    if (!a || !Tu.validModel(b.model) || !a.models.some(m => m.id === b.to)) throw new Error('unknown model');
    Md.dismiss(a.name, b.model, b.to);
    broadcast({ type: 'tutors' });
    return tutorsPayload(b.topic);
  },
  'POST /api/append': async (req) => {
    const b = await readBody(req);
    primeSeen(b.topic);
    if (!S.listTopics().includes(b.topic)) throw new Error('unknown topic');
    const saved = S.appendJournal(b.topic, b.entries);
    log(`post ${b.topic} ${saved.map(e => e.id + ' ' + e.kind + (e.track ? ' track=' + e.track : '')).join(', ')}`);
    announce(b.topic, saved);
    return saved;
  },
  // "Show it now": the replies the app holds until the learner's next send are shown at this entry
  // (web/js/journal.js queueState). Not a message: nothing goes to the tutor.
  'POST /api/reveal': async (req) => {
    const b = await readBody(req);
    if (!S.listTopics().includes(b.topic)) throw Object.assign(new Error('unknown topic'), { status: 404 });
    primeSeen(b.topic);
    const [saved] = S.appendJournal(b.topic, [{ role: 'system', kind: 'tag', tag: 'reveal' }]);
    log(`reveal ${b.topic} ${saved.id}: held replies shown`);
    announce(b.topic, [saved]);
    return saved;
  },
  'POST /api/level': async (req) => {
    const b = await readBody(req);
    primeSeen(b.topic);
    const e = S.setLevel(b.topic, b.skill, b.level, b.reason);
    announce(b.topic, [e]);
    broadcast({ type: 'topic', topic: b.topic, part: 'topic.json' });
    return e;
  },
  // The app opened on the phone (web/js/app.js phoneOpened): the tutor is told, if one listens on
  // this topic, so it can prepare reviews before they ask. Not more than once an hour a topic,
  // and not when their last message, within the hour, came from the phone (it knows).
  // And the journal says so, when it doesn't yet (its last send came from the computer): from
  // here on only thread b's questions hold b's reviews and replies back, as the phone shows b
  // alone (a { kind: "tag", tag: "phone" } entry; web/js/journal.js queueState, #220). A send from
  // the computer ends it. ({ mark: true }: only that, the tutor was told within the hour.
  // { mark: false }: only the telling. The app tells when the phone comes to the front but notes
  // the phone only at the first touch or key there: a glance at a phone woken in a pocket released
  // b's held replies into the desk's view, where they stayed, #239.)
  'POST /api/phone-open': async (req) => {
    const b = await readBody(req);
    if (!S.listTopics().includes(b.topic)) throw new Error('unknown topic');
    let marked = false;
    if (b.mark !== false && !S.onPhoneIn(b.topic)) {
      primeSeen(b.topic);
      const saved = S.appendJournal(b.topic, [{ role: 'system', kind: 'tag', tag: 'phone' }]);
      announce(b.topic, saved);
      marked = true;
      log(`phone-open ${b.topic}: ${saved[0].id} on the phone`);
    }
    if (b.mark) return { told: false, marked, why: 'only the mark' };
    // (retry: nobody heard it, so the app may say it again the next time it comes to the front)
    const now = Date.now(), why = (w, retry = false) => (log(`phone-open ${b.topic}: ${w}`), { told: false, marked, why: w, retry });
    const sess = T.readSession(), told = phoneTold.get(b.topic);
    // once an hour to a tutor: a fresh one (a handoff since) hasn't heard it and can still use it
    if (told && told.session === sess?.id && now - told.at < 3600e3) return why('told less than an hour ago');
    // (another topic's tutor would read a notice of this one as a topic switch)
    if (!sess || sess.topic !== b.topic) return why('the tutor is on another topic, or none', true);
    if (!T.listeners().some(l => !l.session || l.session === sess.id)) return why('no tutor listening', true);
    phoneTold.set(b.topic, { at: now, session: sess.id });
    const last = S.journalFiles(b.topic).slice(-2).flatMap(f => S.readJournalFile(b.topic, f)).reverse().find(e => e.role === 'user' && !e.meta && !e.imported);
    if (last?.via === 'phone' && now - Date.parse(last.ts) < 3600e3) return why('their last message came from the phone: the tutor knows');
    S.enqueue(T.phoneOpenEntry(b.topic));
    status.noticeAt = now;   // computeStatus: the tutor preparing for it is not "offline"
    log(`phone-open ${b.topic}: the tutor is told (session ${sess.id})`);
    return { told: true, marked };
  },
  // Back at the computer (web/js/app.js backAtDesk: the first key or click there while the
  // journal has them on the phone): a { kind: "tag", tag: "desk" } entry ends the phone's, so a's
  // question holds b back again before their first send from the desk. Nothing goes to the tutor.
  'POST /api/desk': async (req) => {
    const b = await readBody(req);
    if (!S.listTopics().includes(b.topic)) throw Object.assign(new Error('unknown topic'), { status: 404 });
    if (!S.onPhoneIn(b.topic)) return { marked: false };
    primeSeen(b.topic);
    const saved = S.appendJournal(b.topic, [{ role: 'system', kind: 'tag', tag: 'desk' }]);
    announce(b.topic, saved);
    log(`desk ${b.topic}: ${saved[0].id} back at the computer`);
    return { marked: true };
  },
  'POST /api/picked': async (req) => {
    const b = await readBody(req);
    log(`picked up by the tutor: ${(b.ids || []).join(' ')}`);
    status.pickedAt = Date.now();
    computeStatus(true);
    return { ok: true };
  },
  'POST /api/withdraw': async (req) => {
    // remove a not-yet-picked message from the inbox (learner hit "undo")
    const b = await readBody(req);
    let removed = false;
    try { for (const f of fs.readdirSync(S.INBOX)) if (f.endsWith(`-${b.id}.json`)) { fs.unlinkSync(path.join(S.INBOX, f)); removed = true; } } catch {}
    computeStatus();
    return { removed };
  },
};

// Only this machine's own pages and tools may talk to the server. Any website the learner visits can
// send requests to localhost, and the tutor and the jobs are agents that run commands, so: the Host
// must be localhost (a DNS-rebinding page would carry its own name), and a request that changes
// something must come from the app's own origin (browsers always send Origin on a cross-site POST;
// the CLI sends none) and carry JSON (a cross-site form or no-cors fetch can't set that type).
// Bound to a network address (bin/learn --host), a request from another machine must also carry the
// access token (app/access.js): its cookie is what a rebinding page can't have, so the Host can be
// any name the server is reached by; a browser's change must still come from that same origin.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', ...(A.isLoopback(S.HOST) ? [S.HOST] : [])].map(h => `${h}:${S.PORT}`));
// from this machine, or with the CLI's bearer token: not a browser that is in by its cookie
const cliRequest = req => A.fromThisMachine(req) ? !req.headers.origin && !/^Mozilla\//.test(String(req.headers['user-agent'] || '')) : A.credential(req) === 'bearer';
// -> null (go ahead), or [status, why]
function refused(req) {
  const local = A.fromThisMachine(req);
  const via = local ? 'local' : A.OPEN && A.credential(req);
  if (!via) return [A.OPEN ? 401 : 403, A.OPEN ? 'access token required' : 'not from this machine'];
  const host = String(req.headers.host || '').toLowerCase();
  if (local && !LOCAL_HOSTS.has(host)) return [403, 'unexpected Host'];
  if (req.method === 'GET' || req.method === 'HEAD') return null;
  const origin = req.headers.origin ? String(req.headers.origin).replace(/^https?:\/\//, '').toLowerCase() : null;
  if (local ? origin && !LOCAL_HOSTS.has(origin) : origin ? origin !== host : via === 'cookie') return [403, 'cross-origin request'];
  const type = req.headers['content-type'];
  // (the one exception: a file attached to a message, its bytes as the body, of a type a cross-site
  // form can't send either: a page elsewhere needs a CORS preflight for it, which nothing here answers;
  // any file that isn't an image or a PDF comes as application/octet-stream, attach.js)
  if (isUpload(req) && F.BODY_TYPES.has(String(type || '').split(';')[0].trim().toLowerCase())) return null;
  if ((type || Number(req.headers['content-length']) > 0 || req.headers['transfer-encoding']) && !/^application\/json\b/i.test(type || '')) return [403, 'expected application/json'];
  return null;
}
const isUpload = req => req.method === 'POST' && new URL(req.url, 'http://x').pathname === '/api/upload';
// POST /api/upload?topic=<slug>&name=<the file's own name>, the file as the body: stored in the
// topic's uploads/ (app/uploads.js), answered with what a message's `files` names. The size is
// checked while it arrives: a body over the limit is cut off, not read to the end.
function upload(req, res, url) {
  const slug = url.searchParams.get('topic') || '', orig = url.searchParams.get('name') || '';
  if (!S.listTopics().includes(slug)) { req.resume(); return send(res, 404, { error: 'unknown topic' }); }
  if (Number(req.headers['content-length']) > F.MAX_BYTES) { req.resume(); return send(res, 413, { error: `too large (the limit is ${F.MAX_BYTES >> 20} MB)` }); }
  const chunks = []; let n = 0, over = false;
  req.on('data', c => { if (over) return; n += c.length; if (n > F.MAX_BYTES) { over = true; chunks.length = 0; send(res, 413, { error: `too large (the limit is ${F.MAX_BYTES >> 20} MB)` }); req.destroy(); } else chunks.push(c); });
  req.on('end', () => {
    if (over) return;
    try {
      const saved = F.save(slug, Buffer.concat(chunks), orig);
      log(`upload ${slug} ${saved.name} ${saved.type} ${saved.size} bytes`);
      send(res, 200, saved);
    } catch (e) { log(`upload ${slug}: refused: ${e.message}`); send(res, e.status || 400, { error: e.message }); }
  });
  req.on('error', () => {});
}

let lastRequest = Date.now();
async function handle(req, res) {
  lastRequest = Date.now();
  const url = new URL(req.url, 'http://x');
  const p = decodeURIComponent(url.pathname);
  if (A.tokenVisit(req, res, url)) return;
  const no = refused(req);
  if (no?.[0] === 401) return A.denied(req, res, log);
  if (no) return send(res, no[0], { error: `refused: ${no[1]}` });
  A.keep(req, res);
  // the learner is here: something sent, saved or clicked in a browser, or the page opened or come back to (it asks for the drafts)
  // (page=1: the page looked by itself, after a restart or a reload into new code)
  if ((req.method === 'POST' || (p === '/api/drafts' && !url.searchParams.has('page'))) && !cliRequest(req)) Activity.seen();
  try {
    if (p === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      // retry: reconnect a second after the server restarts (the browser's default is ~3 s)
      res.write(`retry: 1000\ndata: ${JSON.stringify({ type: 'status', ...publicStatus() })}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    const m = p.match(/^\/api\/topic\/([a-z0-9-]+)$/);
    // (a topic deleted while a page had it open: a plain "no such topic", not a crash on its missing topic.json)
    if (m && req.method === 'GET') return S.listTopics().includes(m[1]) ? send(res, 200, topicPayload(m[1])) : send(res, 404, { error: 'no such topic' });
    const pm = p.match(/^\/api\/pill\/([a-z0-9-]+)$/);
    if (pm && req.method === 'GET') return S.listTopics().includes(pm[1]) ? send(res, 200, { topic: pm[1], text: require('./pill').pill(pm[1]) }) : send(res, 404, { error: 'no such topic' });
    // one message of a topic, for a msg:<topic>/<id> link in another one (its hover card): the
    // entry as corrected, with its topic's title and images (a media: picture in it is that topic's)
    const mg = p.match(/^\/api\/msg\/([a-z0-9][a-z0-9-]*)\/(\d{4}-\d{2}-\d{2}\.\d+)$/);
    if (mg && req.method === 'GET') {
      if (!S.listTopics().includes(mg[1])) return send(res, 404, { error: `no topic ${mg[1]}` });
      const e = S.findEntry(`${mg[1]}/${mg[2]}`);
      return e ? send(res, 200, { topic: mg[1], title: S.loadTopicMeta(mg[1]).title, media: S.readMedia(mg[1]), entry: e }) : send(res, 404, { error: `no message ${mg[2]} in ${mg[1]}` });
    }
    const rp = p.match(/^\/api\/report\/([\w.-]+\.md)$/);
    if (rp && req.method === 'GET') { const t = J.readReport(rp[1]); const l = J.tail(rp[1].replace(/\.md$/, '')); return t == null ? send(res, 404, { error: 'no such report' }) : send(res, 200, { file: rp[1], text: t, ...(l?.size ? { log: l.id } : {}) }); }
    // a background run's progress log, from byte ?from= on (the log view follows a running one)
    const lp = p.match(/^\/api\/jobs\/log\/([\w.-]+)$/);
    if (lp && req.method === 'GET') { const l = J.readLog(lp[1], url.searchParams.get('from')); return l ? send(res, 200, l) : send(res, 404, { error: 'no such log' }); }
    if (isUpload(req)) return upload(req, res, url);
    const r = routes[`${req.method} ${p}`];
    // (`post` reads back what it appended, rubric and all: the command line's own entries, not a browser's view)
    if (r) { const v = await r(req, url); return send(res, 200, p === '/api/append' && cliRequest(req) ? JSON.stringify(v) : v); }
    // a file attached to a message (app/uploads.js): only names of the stored shape, in that topic's
    // uploads/; told not to be read as anything but what it is: an image or PDF shown, anything else
    // (a CSV, an .html the learner attached) only ever downloaded, never a page of this origin
    // (HEAD: the box asks whether a file it holds is still there, attach.js)
    if (p.startsWith('/uploads/') && (req.method === 'GET' || req.method === 'HEAD')) {
      const um = p.match(/^\/uploads\/([a-z0-9][a-z0-9-]*)\/([^/]+)$/);
      const file = um && F.file(um[1], um[2]);
      if (!file) return send(res, 404, 'no such file', 'text/plain');
      const type = F.typeOf(path.basename(file));
      res.writeHead(200, { 'content-type': type, 'content-length': fs.statSync(file).size, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin',
        'content-disposition': `${type === F.OTHER ? 'attachment' : 'inline'}; filename="${path.basename(file)}"`, ...(file.endsWith('.pdf') ? {} : { 'content-security-policy': "default-src 'none'; sandbox" }) });
      return req.method === 'HEAD' ? res.end() : fs.createReadStream(file).pipe(res);
    }
    // a topic's downloaded images (bin/learn image)
    if (p.startsWith('/media/') && req.method === 'GET') {
      const mm = p.match(/^\/media\/([a-z0-9][a-z0-9-]*)\/([^/]+)$/);
      const file = mm && S.listTopics().includes(mm[1]) && S.MEDIA_NAME.test(mm[2]) ? path.join(S.mediaDir(mm[1]), mm[2]) : null;
      if (!file || !fs.existsSync(file)) return send(res, 404, 'no such image', 'text/plain');
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'content-length': fs.statSync(file).size, 'cache-control': 'max-age=3600',
        ...(file.endsWith('.svg') ? { 'content-security-policy': "script-src 'none'" } : {}) });
      return fs.createReadStream(file).pipe(res);
    }
    // a topic's prepared visuals (app/visuals.js): the source web/viz/visual.js runs
    if (p.startsWith('/visuals/') && req.method === 'GET') {
      const src = require('./visuals').serve(p);
      return src == null ? send(res, 404, 'no such visual', 'text/plain') : send(res, 200, src, 'text/javascript; charset=utf-8');
    }
    // the components' own routes (app/components.js; the body's model under /anatomy/)
    if (req.method === 'GET' && require('./components').route(req, res, p)) return;
    if (p.startsWith('/api/')) return send(res, 404, { error: 'not found' });
    if (p === '/js/settings.js') return send(res, 200, P.settingsJs({ choose: S.setupOpen() }), 'text/javascript; charset=utf-8');
    // a component's browser files (components/<name>/web/ and nothing else of its folder: app/components.js)
    if (p.startsWith('/components/')) {
      const file = require('./components').webFile(p);
      if (!file) return send(res, 404, 'not found', 'text/plain');
      const whole = fs.readFileSync(file);   // (read first: an agent may be writing it, and the length must be that of what is sent)
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'content-length': whole.length, 'cache-control': 'no-cache' });
      return res.end(whole);
    }
    // static
    let file = path.normalize(path.join(WEB, p === '/' ? 'index.html' : p));
    if (!file.startsWith(WEB)) return send(res, 403, 'forbidden', 'text/plain');
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(WEB, 'index.html');
    const whole = fs.readFileSync(file);   // (read first: an agent may be writing it, and the length must be that of what is sent)
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'content-length': whole.length, 'cache-control': 'no-cache' });
    res.end(whole);
  } catch (e) {
    log(`error ${req.method} ${p}: ${e.message}`);
    if (!res.headersSent) send(res, 400, { error: e.message }); else res.end();
  }
}

// A recursive fs.watch isn't enough on Linux: there it follows every file by inode, so a file
// replaced by an atomic write (tmp + rename: every JSON this app saves, a git checkout, most
// editors) is reported once and never again: levels, notes and UI reloads silently stopped
// arriving after the first change (seen 2026-11-26, Node 24). A watch on a folder does report its
// entries by name, so on Linux each folder in list() gets its own watch. Everywhere, a slow scan
// compares mtime and size of the files in list() (paths relative to root) as the safety net;
// whichever notices a change first reports it, and the other finds the signature already known.
function watchTree(root, list, onChange, every = 2000) {
  const perDir = process.platform === 'linux';
  const sigs = new Map(), dirs = new Map();
  const sig = rel => { try { const st = fs.statSync(path.join(root, rel)); return st.isDirectory() ? 'dir' : `${st.mtimeMs}:${st.size}`; } catch { return null; } };
  const watchDir = d => {
    if (!perDir || dirs.has(d)) return;
    try {
      const w = fs.watch(path.join(root, d), (_ev, name) => { if (name) note(path.join(d, String(name)), true); });
      w.on('error', () => { try { w.close(); } catch {} dirs.delete(d); });
      dirs.set(d, w);
    } catch {}
  };
  let soon = null;
  function note(rel, fire) {
    const s = sig(rel);
    if (s === 'dir' && !dirs.has(rel)) { watchDir(rel); if (perDir && fire && !soon) soon = setTimeout(() => { soon = null; scan(true); }, 60); }   // files written right after the mkdir
    if ((sigs.get(rel) ?? null) === s) return;
    if (s === null) { sigs.delete(rel); const w = dirs.get(rel); if (w) { try { w.close(); } catch {} dirs.delete(rel); } } else sigs.set(rel, s);
    if (fire) onChange(rel);
  }
  function scan(fire) {
    const now = new Set(list());
    for (const rel of now) note(rel, fire);
    for (const rel of [...sigs.keys()]) if (!now.has(rel)) note(rel, fire);
  }
  watchDir('');
  try { scan(false); } catch {}
  if (!perDir) try { fs.watch(root, { recursive: true }, (_ev, rel) => { if (rel) note(rel, true); }); } catch (e) { console.error('watch failed', e.message); }
  setInterval(() => { try { scan(true); } catch (e) { console.error('scan failed', e.message); } }, every).unref();
}
// files under root, as relative paths, down to `depth` levels; skip(rel) leaves a file or folder out
function walk(root, depth, skip = () => false, rel = '', out = []) {
  let names = [];
  try { names = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch {}
  for (const d of names) {
    const r = rel ? path.join(rel, d.name) : d.name;
    if (d.name.startsWith('.') || skip(r)) continue;
    out.push(r);
    if (depth > 1 && d.isDirectory()) walk(root, depth - 1, skip, r, out);
  }
  return out;
}

function watch() {
  const timers = new Map();
  const debounce = (key, fn, ms = 120) => { clearTimeout(timers.get(key)); timers.set(key, setTimeout(fn, ms)); };
  // (a progress log grows a line every few seconds for an hour: a debounce could wait for ever; this runs at most every `ms`, and once after the last change)
  const throttle = (key, fn, ms) => { if (!timers.has(key)) timers.set(key, setTimeout(() => { timers.delete(key); fn(); }, ms)); };
  // topics/<slug>/<file> and one folder level below (journal/, media/, terms/, pages/)
  // (not uploads/: the learner's files change nothing the browsers show, and a folder of photos is a lot to stat every 2 s)
  // A topic that appears whole (`bin/learn new`, a folder copied or restored) is a topic from its
  // first event on, so "not a topic" below never fired for it: open pages kept their old topic
  // list, and a link or address to it led to another topic until a reload. Each slug not listed
  // before says so once. A topic that goes (a folder deleted by hand) is the mirror: the list
  // changed, said once; a page that had it open moves off it (web/js/app.js, 'topics').
  let listed = new Set(S.listTopics());
  const isTopic = slug => S.listTopics().includes(slug);
  watchTree(S.TOPICS, () => walk(S.TOPICS, 3, r => r.split(path.sep)[1] === 'uploads'), rel => {
    const parts = rel.split(path.sep);
    const slug = parts[0], now = S.listTopics();
    if (!slug || !now.includes(slug) || !listed.has(slug)) {
      for (const gone of listed) if (!now.includes(gone)) seen.delete(gone);   // (one made again under its name starts from its own journal)
      listed = new Set(now); debounce('topics', () => broadcast({ type: 'topics' }));
    }
    if (!slug || !now.includes(slug)) return;
    // (checked again when the debounce fires: a folder being deleted sends its files' events
    // first, and the topic is gone by then; a page asked to reload it found nothing)
    if (parts[1] === 'journal') debounce('j:' + slug, () => { if (isTopic(slug)) rescanJournal(slug); });
    else if (/\.(json|md)$/.test(rel) && !rel.endsWith('.tmp')) debounce('t:' + slug + parts[1], () => { if (isTopic(slug)) broadcast({ type: 'topic', topic: slug, part: parts[1] }); });
  });
  // learner files, feedback, reports, job state: tell browsers (the Away popover, the "You" page)
  watchTree(S.ROOT, () => ['feedback.md', 'needs-you.md', 'questions.md', 'state', path.join('state', 'jobs'), path.join('state', 'jobs.json'), path.join('state', 'update.json'), ...walk(S.ROOT, 3, r => !/^(learner|reports)(\/|\\|$)/.test(r))], rel => {
    if (rel === path.join('state', 'jobs.json')) debounce('jobs', () => broadcast({ type: 'jobs' }), 150);
    else if (/^state[\\/]jobs[\\/][\w.-]+\.log$/.test(rel) && !/runner\.log$/.test(rel)) throttle('log:' + rel, () => { const t = J.tail(path.basename(rel, '.log')); if (t) broadcast({ type: 'joblog', ...t }); }, 400);
    else if (rel === 'needs-you.md' || rel === 'questions.md') debounce('needs', () => broadcast({ type: 'needs' }), 150);
    else if (rel === path.join('state', 'update.json')) debounce('update', () => broadcast({ type: 'update' }), 150);
    else if (rel.startsWith('learner') || rel === 'feedback.md' || rel.startsWith('reports')) debounce('learner', () => broadcast({ type: 'learner' }), 200);
  });
  // the learner folder, when config.json keeps it outside the data home
  if (S.LEARNER_OUTSIDE) try { S.ensureDir(S.LEARNER); watchTree(S.LEARNER, () => walk(S.LEARNER, 3), () => debounce('learner', () => broadcast({ type: 'learner' }), 200)); } catch {}
  // UI files: tell browsers the UI changed (they reload when idle, or offer a button)
  watchTree(WEB, () => walk(WEB, 4, r => r.startsWith('vendor')), rel => { if (!rel.startsWith('vendor')) debounce('web', () => broadcast({ type: 'reload-ui', file: rel }), 400); });
  // and the components' browser files (components/<name>/web/)
  for (const c of require('./components').webDirs()) watchTree(c.dir, () => walk(c.dir, 4), rel => debounce('web', () => broadcast({ type: 'reload-ui', file: `components/${c.name}/web/${rel}` }), 400));
  // server code changed (the builder job, or the tutor extending the app): restart into the new code,
  // unless background jobs are running (their runner restarts the server when they finish)
  try {
    fs.watch(path.join(S.CODE, 'app'), (_ev, f) => { if (f && f.endsWith('.js')) debounce('app', () => { if (!J.status().running) restart('app/' + f + ' changed'); else pendingRestart = 'app/' + f + ' changed'; }, 1500); });
    // a component's server code (its component.js and server/) is server code too
    for (const c of require('./components').all()) for (const d of [c.dir, path.join(c.dir, 'server')]) if (fs.existsSync(d)) {
      const rel = path.relative(S.CODE, d);
      fs.watch(d, (_ev, f) => { if (f && f.endsWith('.js')) debounce('app', () => { const why = `${rel}/${f} changed`; if (!J.status().running) restart(why); else pendingRestart = why; }, 1500); });
    }
  } catch {}
  setInterval(computeStatus, 1000);
  // a code change that came while jobs ran: restart once they're done (their runner restarts the
  // server only when they committed something)
  setInterval(() => { if (pendingRestart && !J.status().running) { const r = pendingRestart; pendingRestart = null; restart(r); } }, 5000);
}
let pendingRestart = null;
const updateBusy = () => U.busy(status, J.status().running);
// A newer version of the app: looked for about once a day (app/update.js due/check), a minute
// after the start (not in the way of a launch) and then hourly; a fetch that fails is only noted.
function updateChecks() {
  const tick = () => { if (U.due()) U.check().then(() => broadcast({ type: 'update' }), e => log('update check: ' + e.message)); };
  setTimeout(tick, Number(process.env.LEARN_UPDATE_FIRST_MS) || 60e3).unref();
  setInterval(tick, 3600e3).unref();
}

// Replace this process with a fresh `bin/learn serve` running the current code. Browsers reconnect
// by themselves (EventSource retries) and refetch what they missed.
let server = null;
// The new code must load first: an agent editing app/ in two steps can leave it broken for a
// moment, and a server that restarted into that would just be gone. Then keep the old one running
// and try again on the next change (or in a minute).
let restartRetry = null;
function restart(reason) {
  clearTimeout(restartRetry);
  try { execFileSync(process.execPath, ['-e', `require(${JSON.stringify(path.join(S.CODE, 'app', 'server.js'))})`], { stdio: 'pipe', timeout: 15000 }); }
  catch (e) {
    log(`learn: not restarting (${reason}): the new code doesn't load, keeping this server.\n${String(e.stderr || e.message).trim().split('\n').slice(0, 6).join('\n')}`);
    restartRetry = setTimeout(() => restart(reason), 60e3);
    return;
  }
  log(`learn: restarting (${reason})`);
  try { server.close(); } catch {}
  for (const c of clients) { try { c.end(); } catch {} }
  // In place, under the same pid (process.execve, Node 22.15+/23.11+): whoever started this server
  // stops it by the pid it got. A restart used to be a new process under a new pid, so an agent that
  // stopped the pid it had started missed the live one, which then ran on for days (#269, #267).
  // Same stdout too (server.log, a test's pipe, a terminal). The listening socket closes on exec
  // (libuv opens it close-on-exec); start() retries the port while it is still being let go.
  // Not while this server has a child process (the away runner it started, a git call): the new
  // image would never reap it, and it would stay a zombie that looks alive (T.childPids). Then a new
  // process, as before: the old one's exit hands its children to the system, which reaps them.
  setTimeout(() => {
    const argv = [process.execPath, path.join(S.CODE, 'bin', 'learn'), 'serve'];
    const kids = T.childPids();
    if (typeof process.execve !== 'function') {}
    else if (kids?.length !== 0) log(`learn: restarting as a new process (${kids ? `child process${kids.length > 1 ? 'es' : ''} ${kids.join(', ')} running` : 'its child processes unknown'})`);
    else try { process.execve(process.execPath, argv, process.env); } catch (e) { log(`learn: restart in place failed (${e.message}): starting a new process`); }
    const fd = fs.openSync(path.join(S.STATE, 'server.log'), 'a');
    spawn(process.execPath, argv.slice(1), { detached: true, stdio: ['ignore', fd, fd], env: process.env }).unref();
    setTimeout(() => process.exit(0), 100);
  }, 100);
}
function titleFrom(goal) {
  const t = goal.replace(/^(i (want|would like|'d like) to (learn|understand|know)( about| how)?|teach me( about)?|learn( about)?|how (do|does))\s+/i, '')
    .replace(/^(chc(ę|e|iał(a|)bym)( się)? (nauczyć|dowiedzieć|zrozumieć)( się)?( czegoś)?( o| o tym,?| jak)?|naucz mnie( o)?)\s+/i, '').replace(/[.?!].*$/s, '').trim();
  const short = t.split(/\s+/).slice(0, 6).join(' ');
  return short ? short[0].toUpperCase() + short.slice(1) : S.uiLanguage() === 'pl' ? 'Nowy temat' : 'New topic';
}

function start() {
  S.ensureDir(S.INBOX);
  server = http.createServer(handle);
  let tries = 0;
  if (A.OPEN) A.token(true);
  const listen = () => server.listen(S.PORT, S.HOST, () => {
    A.record();
    log(`learn: ${A.localUrl()} (pid ${process.pid}, data ${S.realish(S.ROOT)}${S.HOST !== '127.0.0.1' ? `, listening on ${S.HOST}` : ''})`);
    if (A.OPEN) for (const l of A.remoteLines()) log(l);
  });
  // a bug in a watcher or a timer must not take the server down mid-lesson: log it and carry on
  process.on('uncaughtException', e => log('uncaught:', e.stack || e.message));
  process.on('unhandledRejection', e => log('unhandled rejection:', e?.stack || e));
  // after a restart the old process may still hold the port for a moment
  server.on('error', e => { if (e.code === 'EADDRINUSE' && ++tries < 40) setTimeout(listen, 100); else { log(e.message); process.exit(1); } });
  listen();
  // started for a process it must not outlive (the tests, bin/learn demo): stop when that is gone. A
  // test run killed outright left its servers holding their ports for days, one where a later run's
  // server was to listen (#178)
  const parent = Number(process.env.LEARN_PARENT_PID) || 0;
  if (parent) setInterval(() => { try { process.kill(parent, 0); } catch (e) { if (e.code === 'ESRCH') process.exit(0); } }, 2000).unref();
  // Nor what it serves (#267): its checkout or data home deleted (S.vanished), seen at two checks in
  // a row (a checkout rewriting files is a moment); or a temporary data home (under the system's temp
  // folder) that no process owns (no LEARN_PARENT_PID, no launcher) and nobody has used for hours: an
  // agent's throwaway, started by hand and forgotten. The learner's own server has neither.
  S.vanished();   // (takes the data home's identity now)
  const tmpHome = !parent && S.inside(S.realish(S.ROOT), S.realish(require('os').tmpdir()));
  const idleMs = Number(process.env.LEARN_IDLE_STOP_MS) || 6 * 3600e3;
  let gone = 0;
  setInterval(() => {
    const why = S.vanished() || (tmpHome && !clients.size && Date.now() - lastRequest > idleMs && !T.launcherAlive()
      ? `a temporary data home nobody has used for ${Math.round((Date.now() - lastRequest) / 60e3)} min, and no process it belongs to` : null);
    if (!why) { gone = 0; return; }
    if (++gone < 2) return;
    log(`learn: stopping: ${why}`);
    process.exit(0);
  }, Number(process.env.LEARN_GONE_CHECK_MS) || 60e3).unref();
  for (const slug of S.listTopics()) seenSet(slug);
  watch();
  updateChecks();
  computeStatus(true);
  setInterval(() => broadcast({ type: 'ping' }), 25000);
  // attached files no message names, left for a week (app/uploads.js sweep, #157)
  setTimeout(() => { try { const gone = F.sweep(); if (gone.length) log(`uploads: removed ${gone.length} never sent (older than ${F.SWEEP_DAYS} days): ${gone.join(', ')}`); } catch (e) { log('uploads sweep: ' + e.message); } }, 3000);
}

module.exports = { start };
if (require.main === module) start();
