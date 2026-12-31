// Which agent and model teaches a course, and which ones this machine could use (#292).
//
//   topics/<slug>/tutor.json   the learner's choice for the course, made in the app:
//                              { agent, model, effort (null: the agent's default), at }
//   state/tutors.json          the last look at which agents are ready here, and their models (a cache)
//
// Also here, as the app offers both from the same list: which agent and model the background jobs run on,
// config.json "jobAgent" / "jobModel" / "jobEffort" (writeJobs). app/models.js has the versions and what is new.
//
// One launcher and one tutor serve every course, so the choice belongs to the course and decides
// who is started for it. pick() is the one place that decides, for the launcher, `wait` and the app:
//
//   1. the course's choice (tutor.json)
//   2. `bin/learn --agent / --model`, for this run
//   3. an agent named in config.json (tutorAgent, tutorModel, agent; tutorEffort goes with them)
//   4. who taught the course last (its journal)
//   5. a course nobody has taught yet: whoever is teaching now, so a new course costs no switch
//   6. the default (Claude Code)
//
// What a person said comes before what is only inferred: 4 and 5 count only where nobody said
// anything, so an edit of config.json still takes effect at the next fresh tutor.
//
// When the tutor changes (a switch costs about a minute and a re-read of the course):
// - the choice is made for the course being taught: once the tutor is between replies, like "Fresh tutor";
// - it is made for another course: nothing now. The first message there is a topic switch, which
//   starts a fresh session anyway, and the launcher starts the right one;
// - a tutor that has no course yet gets its first message, from a course that another one teaches:
//   `wait` puts the message back unread and asks for the other tutor (app/cli/wait.js), so the wrong one
//   never answers. The launcher makes this rare: it starts the one of the course used last.
// Never in the middle of an exchange, and never because a course was only opened.
//
// What a browser sends reaches agents that run commands, so a choice is only ever a name among
// the presets that is ready here, a model from the list offered and a level that model takes: no
// command, path or mode.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const S = require('./store');
const Ag = require('./agent');
const Md = require('./models');

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,79}$/;   // (never begins with "-": it follows --model)
const validModel = m => typeof m === 'string' && MODEL.test(m);
const preset = name => (typeof name === 'string' && Object.hasOwn(Ag.PRESETS, name) ? Ag.PRESETS[name] : null);
const LABEL = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', agy: 'Antigravity' };
const label = name => LABEL[name] || name;
const named = p => label(p.name) + (p.model ? ` (${p.model})` : '');

// ---------- the course's choice ----------
const choicePath = slug => path.join(S.topicDir(slug), 'tutor.json');
function readChoice(slug) {
  let c = null; try { c = S.readJSON(choicePath(slug), null); } catch {}
  return c && preset(c.agent) ? { agent: c.agent, model: validModel(c.model) ? c.model : null, effort: Md.validEffort(c.effort) ? c.effort : null, at: c.at || null } : null;
}
// agent null: no choice any more
function writeChoice(slug, agent, model = null, effort = null) {
  if (!agent) { try { fs.unlinkSync(choicePath(slug)); } catch {} return null; }
  if (!preset(agent)) throw new Error('unknown agent');
  if (model != null && !validModel(model)) throw new Error('not a model name');
  if (effort != null && !Md.validEffort(effort)) throw new Error('not an effort level');
  const c = { agent, model: model || null, ...(effort ? { effort } : {}), at: new Date().toISOString() };
  S.writeJSON(choicePath(slug), c);
  return c;
}

// ---------- who teaches ----------
// the model of an agent chosen without one: what config.json asks of that agent, else its own default (null)
function defaultModel(A) {
  const c = S.config();
  let main = 'claude', tutor = null;
  try { main = Ag.agent('job', c.agent || 'claude').name; tutor = Ag.agent('tutor').name; } catch {}
  if (A.name === tutor) return Ag.modelFor('tutor', A);
  return A.name === main && typeof c.model === 'string' && c.model.trim() ? c.model.trim() : null;
}
// the level likewise (null: the CLI's own)
function defaultEffort(A) {
  let tutor = null; try { tutor = Ag.agent('tutor').name; } catch {}
  return A.name === tutor ? Ag.effortFor('tutor', A) : A.effortArgs && mainAgent() === A.name && Md.validEffort(S.config().effort) ? S.config().effort : null;
}
const mainAgent = () => { try { return Ag.agent('job', S.config().agent || 'claude').name; } catch { return 'claude'; } };
// The last tutor message says who taught last. Not the session dividers: a tutor that was started
// and never got going taught nothing. Nor one that only stood in for a tutor that couldn't start: the course
// goes back to its own. (Messages from before they named an agent are Claude's; a later one without
// a name came from outside a tutor's session, so one with a name counts first.)
function lastUsed(slug) {
  if (!slug || !S.listTopics().includes(slug)) return null;
  let nameless = null;
  for (const f of S.journalFiles(slug).slice(-20).reverse()) {
    const said = S.readJournalFile(slug, f).filter(x => x.role === 'tutor' && x.kind === 'message' && !x.imported && !x.standIn), e = said.findLast(x => x.agent);
    // asked: the model it was started with, where that wasn't config.json's (app/agent.js author); before that was kept, the one it ran
    if (e) { const m = typeof e.asked === 'string' ? e.asked : e.model; return { agent: e.agent, model: validModel(m) ? m : null, effort: Md.validEffort(e.effort) ? e.effort : null, asked: !!e.asked, at: e.ts }; }
    nameless ||= said.at(-1);
  }
  return nameless && { agent: 'claude', model: null, asked: false, at: nameless.ts };
}
// one word for who teaches, to compare; the level is in it only when there is one, so it reads as it did before there were levels
const keyOf = (name, model, effort) => `${name}|${model || ''}${effort ? '|' + effort : ''}`;
function made(A, model, why, at = null, effort = null) {
  effort = Ag.fitEffort(A, model, effort);
  return { agent: A, name: A.name, model: model || null, effort: effort || null, why, at, key: keyOf(A.name, model, effort) };
}
// Is this pick what the session runs? One started by a launcher from before the levels (session.json without
// `effort`) can't be given one, so there the level doesn't count: it would be restarted for nothing.
const runs = (sess, p, key = sess.pick || keyOf(sess.agent, sess.model, sess.effort)) => key === (sess.effort === undefined ? keyOf(p.name, p.model) : p.key);
// flags: { agent, model } of the command line; running: { agent (a name), model, why } teaching now
function pick(topic, { flags = null, running = null } = {}) {
  const own = topic ? readChoice(topic) : null;
  if (own) { const A = preset(own.agent); return made(A, own.model || defaultModel(A), 'choice', own.at, own.effort || defaultEffort(A)); }
  if (flags?.agent || flags?.model) { const A = Ag.agent('tutor', flags.agent || null); return made(A, flags.model || Ag.modelFor('tutor', A), 'flag', null, Ag.effortFor('tutor', A)); }
  const A = Ag.agent('tutor'), c = S.config(), base = made(A, Ag.modelFor('tutor', A), 'config', null, Ag.effortFor('tutor', A));
  if (c.tutorAgent || c.agent || c.tutorModel || !topic) return base;
  const last = lastUsed(topic);
  if (!last && running?.why === 'config') return base;   // (the one config.json asks for, as it is now)
  const who = last || running, L = who && preset(who.agent);
  // (the default agent keeps the model config.json asks for, an alias that follows its family, unless it
  // was started with another one: a model of the journal that nobody asked for is the version it was that day)
  if (!L || (last && L.name === base.name && !last.asked)) return base;
  return made(L, who.model, last ? 'last' : 'running', null, who.effort);
}
// The tutor a course should have when it isn't the session's: its pick, or null. A session from a
// launcher that can't switch (no `pick` in session.json) is left alone.
function mismatch(sess, topic) {
  if (!sess?.pick || !topic) return null;
  const p = pick(topic, { flags: sess.flags, running: sess });
  if (runs(sess, p) || (sess.instead && runs(sess, p, sess.instead.key)) || p.why === 'running') return null;
  if (p.why === sess.why && ['config', 'flag'].includes(p.why)) return null;   // (config.json edited meanwhile: the next fresh tutor reads it)
  return p;
}
// the course the learner wrote in last: the best guess of where they go on, for a tutor that starts idle
function latestCourse() {
  let best = null, at = '';
  for (const slug of S.listTopics()) for (const f of S.journalFiles(slug).slice(-2)) {
    const e = S.readJournalFile(slug, f).findLast(x => x.role === 'user');
    if (e?.ts > at) { at = e.ts; best = slug; }
  }
  return best;
}

// ---------- which agents are ready here ----------
// With a stand-in for claude (the tests, the demo) the others count only when they have one too:
// a demo must not start somebody's real Codex.
const here = name => !process.env.LEARN_CLAUDE || name === 'claude' || !!process.env['LEARN_' + name.toUpperCase()];
// Runs the agent's commands: seconds. -> null, or what stands in the way: { why, fix, installed }
function problem(A, role = 'tutor') {
  if (process.env.LEARN_CLAUDE && A.name === 'claude') return null;
  if (!here(A.name)) return { why: 'not installed', fix: '', installed: false };
  const bad = require('./doctor').agentChecks(A, role).find(c => !c.ok);
  if (!bad) return null;
  const installed = !/not found on PATH$/.test(bad.detail);
  return { why: installed ? bad.detail : 'not installed', fix: String(bad.fix || '').split(/, or (?:change|set "agent")/)[0], installed };
}
function probeSync() {
  return Object.keys(Ag.PRESETS).filter(here).map(name => {
    const A = Ag.PRESETS[name], p = problem(A);
    // (the jobs have a permission mode of their own, so an agent can be ready for one side only)
    const j = p && !p.installed ? p : problem(A, 'job');
    let models = []; if (!p || !j) try { models = A.models(); } catch {}
    return { name, label: label(name), ready: !p, ...(p || {}), job: { ready: !j, ...(j || {}) }, models: models.filter(m => validModel(m.id)) };
  });
}
// The look itself runs in a process of its own, one at a time: it waits for up to a dozen CLI
// calls, and the server answers the learner's messages on this thread.
const CACHE = path.join(S.STATE, 'tutors.json');
const FORMAT = 2;   // of the cache: a look by older code is done again
let cache, probing = null;
function cached() {
  if (cache === undefined) { cache = null; try { const c = S.readJSON(CACHE, null); if (Array.isArray(c?.agents)) cache = c; } catch {} }
  return cache;
}
function probe() {
  probing ||= new Promise(res => {
    execFile(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(__filename)}).probeSync()))`],
      { cwd: S.CODE, timeout: 120e3, maxBuffer: 4 << 20 }, (err, out) => {
        let agents = null; try { agents = JSON.parse(out); } catch {}
        cache = { v: FORMAT, at: Date.now(), agents: agents || cached()?.agents || null, ...(agents ? {} : { failed: true }) };
        if (agents) try { S.ensureDir(S.STATE); S.writeJSON(CACHE, cache); } catch {}
        probing = null; res(cache);
      });
  });
  return probing;
}
// Is a new look due? `ms`: ten minutes for who is choosing, or config.json changed (a permission mode decides whether some can run).
function stale(ms = 600e3) {
  const c = cached(); if (!c || c.failed || c.v !== FORMAT) return true;   // (the server looks once a minute at most)
  let conf = 0; try { conf = fs.statSync(path.join(S.ROOT, 'config.json')).mtimeMs; } catch {}
  return Date.now() - c.at > ms || conf > c.at;
}
// The models run here before, oldest first: tutor sessions and jobs.
function ran() {
  const out = [], add = (agent, model, at) => { if (validModel(model)) out.push({ agent, model, at: at || '' }); };
  try { for (const r of require('./sysstats').readSessions()) add(r.agent || 'claude', r.model, r.startedAt); } catch {}
  // (jobs.json has the model only where a transcript told it: Claude's)
  try { for (const h of S.readJSON(path.join(S.STATE, 'jobs.json'), {}).history || []) add('claude', h.model, h.startedAt); } catch {}
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}
// Models used before that the agent's own list leaves out. A version of Claude's that its list lacks is one
// it no longer offers, unless it is newer than all of them (a list not refreshed yet) or the list is only our own.
function usedModels(name, listed, before) {
  const seen = new Set(), real = listed.filter(m => !m.alias);
  const has = id => listed.some(m => m.id === id) || real.some(m => (Md.parse(id) ? Md.sameModel(m.id, id) : Ag.modelMatches(m.id, id)));
  const current = id => name !== 'claude' || (!!Md.parse(id) && (real.some(m => m.guess) || (real.some(m => Md.newer(id, m.id)) && !real.some(m => Md.newer(m.id, id)))));
  const add = (agent, model) => { if (agent === name && validModel(model) && !has(model) && current(model)) seen.add(model); };
  // what is in force somewhere, exactly as it was written ("claude-opus-5-6[1m]", one no longer listed): it must stay there to pick
  const own = new Set(), keep = (agent, model) => { if (agent === name && validModel(model) && !listed.some(m => m.id === model)) own.add(model); };
  for (const r of before) add(r.agent, r.model);
  for (const t of S.listTopics()) { const l = lastUsed(t), c = readChoice(t); if (l) (l.asked ? keep : add)(l.agent, l.model); if (c) keep(c.agent, c.model); }
  for (const role of ['tutor', 'job']) try { const A = Ag.agent(role); keep(A.name, Ag.modelFor(role, A)); } catch {}
  if (mainAgent() === name) keep(name, S.config().model);
  const plain = id => (name === 'claude' ? { id, label: Md.claudeLabel(id), efforts: Md.EFFORTS } : { id, label: id });
  return [...[...seen].filter(id => !own.has(id)).slice(-6).map(plain),
    ...[...own].map(id => { const m = Md.entry(listed, id); return m ? { ...m, id, label: Md.tag(id) ? `${m.label} ${Md.tag(id)}` : id } : plain(id); })];
}
// What the app offers: the agents as last looked at, each with its models and what it runs unasked, for the tutor and for the jobs.
function offered() {
  const before = ran();
  return (cached()?.agents || []).map(a => {
    const A = preset(a.name); if (!A) return null;
    let models = a.ready || a.job?.ready ? [...a.models, ...usedModels(a.name, a.models, before)] : [];
    // an alias stands for the newest version there is, one only seen in a session included
    models = models.map(m => (m.alias ? { ...m, now: models.filter(x => !x.alias).reduce((n, x) => (Md.newer(x.id, n) ? x.id : n), m.now) } : m));
    const own = () => { try { return A.modelOf({}) || null; } catch { return null; } };
    const unasked = (model, effort) => { const id = model || own(), m = Md.entry(models, id); return { model: m?.id || id, effort, efforts: m ? m.efforts || [] : A.effortArgs ? A.efforts || [] : [] }; };
    const main = mainAgent() === a.name, c = S.config();
    return { ...a, job: a.job || { ready: false, why: 'not looked at yet', unseen: true }, models, default: unasked(defaultModel(A), defaultEffort(A)),
      jobDefault: unasked(main && validModel(c.model) ? c.model : null, main && A.effortArgs && Md.validEffort(c.effort) ? c.effort : null) };
  }).filter(Boolean);
}
// What a browser asked for, checked against what is offered to that side ('tutor' | 'job'); throws, or
// -> { agent, model, effort, actual: the model that comes to }
async function checked(side, { agent, model = null, effort = null }) {
  if (!cached()?.agents || cached().v !== FORMAT) await probe();   // (a look by older code knows no versions)
  const a = offered().find(x => x.name === agent);
  if (!a) throw new Error('unknown agent');
  const st = side === 'job' ? a.job : a;
  if (!st.ready) throw Object.assign(new Error(`${a.label} is not ready on this computer: ${st.why}`), { status: 409 });
  if (model != null && !(validModel(model) && (a.models.some(m => m.id === model) || (agent === 'claude' && Md.tag(model) && a.models.some(m => m.id === model.slice(0, -4)))))) throw new Error('unknown model');
  const def = side === 'job' ? a.jobDefault : a.default;
  if (effort != null && !(model ? Md.entry(a.models, model).efforts || [] : def.efforts).includes(effort)) throw new Error('unknown effort level');
  return { agent, model: model || null, effort: effort || null, actual: model || def.model, models: a.models };
}

// ---------- the background jobs ----------
// Set in the app (System, Settings) or by hand in config.json; read at every job's start.
function jobs(agents) {
  let A; try { A = Ag.agent('job'); } catch (e) { return { error: e.message }; }
  const c = S.config(), a = agents.find(x => x.name === A.name);
  if (A.custom || !a) return { agent: A.name, label: label(A.name), custom: !!A.custom };
  // (a model or level that is only what "model" and "effort" give both sides is the default, not a choice)
  const model = validModel(c.jobModel) ? c.jobModel : null, effort = Md.validEffort(c.jobEffort) ? Ag.fitEffort(A, model || a.jobDefault.model, c.jobEffort) : null;
  return { agent: A.name, label: label(A.name), model, effort, runs: { model: model || a.jobDefault.model, effort: effort || Ag.fitEffort(A, model || a.jobDefault.model, a.jobDefault.effort) }, custom: false };
}
// Only these three keys are written: the rest of config.json, the permission modes above all, is for whoever is at the computer.
function writeJobs({ agent, model, effort }) {
  let now; try { now = Ag.agent('job'); } catch {}
  if (now?.custom) throw Object.assign(new Error('config.json has a command of its own for the background jobs: change it there'), { status: 409 });
  // (not by name: an "agent" of one's own can be called "claude" too)
  let main = null; try { main = Ag.agent('job', S.config().agent || 'claude'); } catch {}
  const same = main === preset(agent) && !model && !effort;
  S.setConfig({ jobAgent: same ? undefined : agent, jobModel: model || undefined, jobEffort: effort || undefined });
}

// What is new about the model a side runs: null, or app/models.js news().
function news(agents, agent, model) {
  const a = agents.find(x => x.name === agent); if (!a?.models.length) return null;
  return Md.news(agent, model, a.models, ran().filter(r => r.agent === agent).map(r => r.model));
}

module.exports = { keyOf, runs, checked, jobs, writeJobs, news, readChoice, writeChoice, choicePath, lastUsed, pick, mismatch, latestCourse, problem, probeSync, probe, probing: () => !!probing, cached, stale, offered, validModel, label, named, preset };
