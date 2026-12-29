// Which agent and model teaches a course, and which ones this machine could use (#292).
//
//   topics/<slug>/tutor.json   the learner's choice for the course, made in the app:
//                              { agent, model (null: the agent's default), at }
//   state/tutors.json          the last look at which agents are ready here (a cache)
//
// One launcher and one tutor serve every course, so the choice belongs to the course and decides
// who is started for it. pick() is the one place that decides, for the launcher, `wait` and the app:
//
//   1. the course's choice (tutor.json)
//   2. `bin/learn --agent / --model`, for this run
//   3. an agent named in config.json (tutorAgent, tutorModel, agent)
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
// the presets that is ready here and a model from the list offered: no command, path or mode.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const S = require('./store');
const Ag = require('./agent');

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
  return c && preset(c.agent) ? { agent: c.agent, model: validModel(c.model) ? c.model : null, at: c.at || null } : null;
}
// agent null: no choice any more
function writeChoice(slug, agent, model = null) {
  if (!agent) { try { fs.unlinkSync(choicePath(slug)); } catch {} return null; }
  if (!preset(agent)) throw new Error('unknown agent');
  if (model != null && !validModel(model)) throw new Error('not a model name');
  const c = { agent, model: model || null, at: new Date().toISOString() };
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
    if (e) { const m = typeof e.asked === 'string' ? e.asked : e.model; return { agent: e.agent, model: validModel(m) ? m : null, asked: !!e.asked, at: e.ts }; }
    nameless ||= said.at(-1);
  }
  return nameless && { agent: 'claude', model: null, asked: false, at: nameless.ts };
}
const made = (A, model, why, at = null) => ({ agent: A, name: A.name, model: model || null, why, at, key: `${A.name}|${model || ''}` });
// flags: { agent, model } of the command line; running: { agent (a name), model, why } teaching now
function pick(topic, { flags = null, running = null } = {}) {
  const own = topic ? readChoice(topic) : null;
  if (own) { const A = preset(own.agent); return made(A, own.model || defaultModel(A), 'choice', own.at); }
  if (flags?.agent || flags?.model) { const A = Ag.agent('tutor', flags.agent || null); return made(A, flags.model || Ag.modelFor('tutor', A), 'flag'); }
  const A = Ag.agent('tutor'), c = S.config(), base = made(A, Ag.modelFor('tutor', A), 'config');
  if (c.tutorAgent || c.agent || c.tutorModel || !topic) return base;
  const last = lastUsed(topic);
  if (!last && running?.why === 'config') return base;   // (the one config.json asks for, as it is now)
  const who = last || running, L = who && preset(who.agent);
  // (the default agent keeps the model config.json asks for, an alias that follows its family, unless it
  // was started with another one: a model of the journal that nobody asked for is the version it was that day)
  if (!L || (last && L.name === base.name && !last.asked)) return base;
  return made(L, who.model, last ? 'last' : 'running');
}
// The tutor a course should have when it isn't the session's: its pick, or null. A session from a
// launcher that can't switch (no `pick` in session.json) is left alone.
function mismatch(sess, topic) {
  if (!sess?.pick || !topic) return null;
  const p = pick(topic, { flags: sess.flags, running: sess });
  if (p.key === sess.pick || p.key === sess.instead?.key || p.why === 'running') return null;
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
function problem(A) {
  if (process.env.LEARN_CLAUDE && A.name === 'claude') return null;
  if (!here(A.name)) return { why: 'not installed', fix: '', installed: false };
  const bad = require('./doctor').agentChecks(A, 'tutor').find(c => !c.ok);
  if (!bad) return null;
  const installed = !/not found on PATH$/.test(bad.detail);
  return { why: installed ? bad.detail : 'not installed', fix: String(bad.fix || '').split(/, or (?:change|set "agent")/)[0], installed };
}
function probeSync() {
  return Object.keys(Ag.PRESETS).filter(here).map(name => {
    const A = Ag.PRESETS[name], p = problem(A);
    let models = []; if (!p) try { models = A.models(); } catch {}
    return { name, label: label(name), ready: !p, ...(p || {}), models: models.filter(m => validModel(m.id)) };
  });
}
// The look itself runs in a process of its own, one at a time: it waits for up to a dozen CLI
// calls, and the server answers the learner's messages on this thread.
const CACHE = path.join(S.STATE, 'tutors.json');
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
        cache = { at: Date.now(), agents: agents || cached()?.agents || null, ...(agents ? {} : { failed: true }) };
        if (agents) try { S.ensureDir(S.STATE); S.writeJSON(CACHE, cache); } catch {}
        probing = null; res(cache);
      });
  });
  return probing;
}
// Is a new look due? Ten minutes, or config.json changed (a permission mode decides whether some can run).
function stale() {
  const c = cached(); if (!c || c.failed) return true;   // (the server looks once a minute at most)
  let conf = 0; try { conf = fs.statSync(path.join(S.ROOT, 'config.json')).mtimeMs; } catch {}
  return Date.now() - c.at > 600e3 || conf > c.at;
}
// models used before that the agent's own list leaves out (an alias in it covers its versions)
function usedModels(name, listed) {
  const seen = new Set();
  const add = (agent, model) => { if (agent === name && validModel(model) && !listed.some(m => Ag.modelMatches(m.id, model))) seen.add(model); };
  try { for (const r of require('./sysstats').readSessions()) add(r.agent, r.model); } catch {}
  for (const t of S.listTopics()) { const l = lastUsed(t), c = readChoice(t); if (l) add(l.agent, l.model); if (c) add(c.agent, c.model); }
  return [...seen].slice(0, 6).map(id => ({ id, label: id }));
}
function offered() {
  return (cached()?.agents || []).map(a => {
    const A = preset(a.name); if (!A) return null;
    let def = defaultModel(A); if (!def) try { def = A.modelOf({}); } catch {}
    return { ...a, default: def || null, models: a.ready ? [...a.models, ...usedModels(a.name, a.models)] : [] };
  }).filter(Boolean);
}

module.exports = { readChoice, writeChoice, choicePath, lastUsed, pick, mismatch, latestCourse, problem, probeSync, probe, probing: () => !!probing, cached, stale, offered, validModel, label, named, preset };
