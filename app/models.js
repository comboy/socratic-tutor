// The models of the agents: which there are, by version, and whether a newer one is out (#323).
//
// Claude Code has no command that lists its models. It keeps the list its own /model menu shows in
// <claude home>/cache/model-catalog/ (seen with 2.1.358, 2026-12-31): `<account>-cc.json`, the
// models this account may use, each with its name, its effort levels and the CLI version it needs;
// and `published-*.json`, the same for everybody. That is nobody's documented interface, so it is
// read with care, and without it KNOWN below stands in, with the versions seen in sessions run here
// (app/tutors.js usedModels).
//
//   state/models.json   { last: { tutor|job: { <agent>: { model, effort } } }   the last pick per agent, so
//                                 that going back to an agent finds it as it was
//                         seen: { "<agent>|<model>": "<version>" } }   the newest version the learner knows of for
//                                 a model: they were told and said so, or picked the model with it in the list
//
// An alias ("opus") moves to a new version by itself, a version stays until somebody changes it. The
// learner wants to decide that ("silently upgrading … feels wrong"), so nothing here ever switches:
// news() only says what is new, and the app shows it with the button for it.
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('./store');

// ---------- versions ----------
// "claude-opus-5-6", "gpt-6.2-sol", "gemini-4-neon-high" -> { family: 'claude opus', version: [5, 6] }: the first run
// of numbers is the version, the other words the family. null when there is no number (an alias, "gemini-helium-high").
function parse(id) {
  const words = String(id || '').toLowerCase().replace(/\[.*\]$/, '').split('-').filter(w => !/^\d{6,}$/.test(w));   // (a date says nothing here)
  const at = words.findIndex(w => /^\d{1,3}(\.\d+)*$/.test(w));
  if (at < 0) return null;
  let to = at; while (to < words.length && /^\d{1,3}(\.\d+)*$/.test(words[to])) to++;
  return { family: [...words.slice(0, at), ...words.slice(to)].join(' '), version: words.slice(at, to).flatMap(w => w.split('.').map(Number)) };
}
const order = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) return d; } return 0; };
const sameModel = (a, b) => { const x = parse(a), y = parse(b); return a === b || !!(x && y && x.family === y.family && !order(x.version, y.version)); };
// is a newer than b, in the same family?
const newer = (a, b) => { const x = parse(a), y = parse(b); return !!(x && y && x.family === y.family && order(x.version, y.version) > 0); };
const newest = (ids, family) => ids.filter(id => parse(id)?.family === family).sort((a, b) => order(parse(b).version, parse(a).version))[0] || null;
const tag = id => (String(id || '').match(/\[1m\]$/i) || [''])[0];   // Claude's long context, asked for by hand
// the entry of a list a name stands for: its id, else its label (agy's settings hold that), else without "[1m]" or a date
const entry = (models, id) => (id ? models.find(m => m.id === id) || models.find(m => m.label === id) || models.find(m => m.id === id.replace(/\[.*\]$/, ''))
  || models.find(m => !m.alias && sameModel(m.id, id)) : null) || null;

// ---------- Claude's ----------
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];   // (`claude --help`, --effort; one a model lacks is ignored with a warning)
const ALIASES = ['opus', 'sonnet', 'haiku', 'fable'];
// Only where Claude Code left no list. Hand-kept, 2026-12-31: add a version here when it comes out.
const KNOWN = ['claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-5-6', 'claude-haiku-5-5'];
const cap = s => s[0].toUpperCase() + s.slice(1);
// "claude-opus-5-6" -> "Opus 5.6"
function claudeLabel(id) {
  const p = parse(id), name = p?.family.replace(/^claude /, '');
  return p && ALIASES.includes(name) ? `${cap(name)} ${p.version.join('.')}` : id;
}
function catalog(home) {
  const dir = path.join(home, 'cache', 'model-catalog'), read = f => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; } };
  let files = []; try { files = fs.readdirSync(dir); } catch { return null; }
  const found = re => files.filter(f => re.test(f)).map(read).filter(Boolean).sort((a, b) => (b.fetchedAt || 0) - (a.fetchedAt || 0));
  for (const d of found(/-cc\.json$/)) { const m = d.catalog?.config?.models; if (Array.isArray(m) && m.length) return m; }
  for (const d of found(/^published-.*\.json$/)) try {
    const m = JSON.parse(Buffer.from(d.documentBytes, 'base64').toString('utf8')).surfaces.cc.model_selector_config[0].models;
    if (Array.isArray(m) && m.length) return m;
  } catch {}
  return null;
}
// home: Claude Code's folder; cliVersion(): "2.1.358", or null when it can't be told
// -> [{ id, label, efforts, old, alias, now, guess }]: old: not among the ones it puts first; alias: follows the
// newest, which is `now`; guess: from KNOWN
function claudeModels(home, cliVersion = () => null) {
  let list = null;
  try {
    const all = (catalog(home) || []).filter(m => typeof m?.id === 'string' && !m.disabled);
    const cli = all.some(m => m.min_claude_code_version) ? cliVersion() : null, nums = v => String(v).split('.').map(Number);
    list = all.filter(m => !cli || !m.min_claude_code_version || order(nums(cli), nums(m.min_claude_code_version)) >= 0).map(m => {
      const e = m.runtime?.effort_levels || m.thinking?.effort_options?.map(o => o.id);
      return { id: m.id, label: typeof m.name === 'string' && m.name ? m.name : claudeLabel(m.id), efforts: Array.isArray(e) ? e.filter(validEffort) : [], ...(!m.section || m.section === 'main' ? {} : { old: true }) };
    });
  } catch {}
  if (!list?.length) list = KNOWN.map(id => ({ id, label: claudeLabel(id), efforts: EFFORTS, guess: true }));
  const aliases = ALIASES.map(a => ({ a, now: newest(list.map(m => m.id), 'claude ' + a) })).filter(x => x.now)
    .map(({ a, now }) => ({ id: a, label: cap(a), alias: true, now, efforts: entry(list, now).efforts }));
  return [...list, ...aliases];
}
const EFFORT = /^[a-z][a-z-]{0,19}$/;
const validEffort = e => typeof e === 'string' && EFFORT.test(e);

// ---------- what the learner picked and knows ----------
const FILE = path.join(S.STATE, 'models.json');
function kept() { let k = null; try { k = S.readJSON(FILE, null); } catch {} return { last: { tutor: {}, job: {}, ...k?.last }, seen: { ...k?.seen } }; }
function change(fn) { S.ensureDir(S.STATE); S.withLock(FILE, () => { const k = kept(); fn(k); S.writeJSON(FILE, k); }); }
// the version `model` could be replaced by, or (an alias) stands for: the newest of its family in the list
function top(models, model) {
  const m = entry(models, model); if (m?.alias) return m.now;
  const p = parse(m?.id || model); return p && newest(models.filter(x => !x.alias).map(x => x.id), p.family);
}
// a pick was made, with the list in front of them: it is remembered, and what is newer than it is no news
function picked(role, agent, model, effort, models, actual = model) {
  change(k => {
    k.last[role][agent] = { model: model || null, effort: effort || null };
    const t = actual && top(models, actual); if (t) k.seen[`${agent}|${actual}`] = t;
  });
}
const dismiss = (agent, model, to) => change(k => { k.seen[`${agent}|${model}`] = to; });
// What is new about the model in use. ran: the model ids run here before, oldest first.
// -> null | { kind: 'newer', model, from, to } a version of its family is out that is newer than the one in use
//         | { kind: 'moved', … } the alias in use stands for another version than the one they last knew, or last ran
function news(agent, model, models, ran = [], seen = kept().seen) {
  if (!model) return null;
  const m = entry(models, model), to = top(models, model), known = seen[`${agent}|${model}`];
  if (!to) return null;
  const from = m?.alias ? known || ran.findLast(r => newer(to, r)) : m?.id || model;
  if (!from || !newer(to, from) || (known && !newer(to, known))) return null;
  const label = id => entry(models, id)?.label || (agent === 'claude' ? claudeLabel(id) : id);
  return { kind: m?.alias ? 'moved' : 'newer', agent, model, label: label(model), from, fromLabel: label(from), to, toLabel: label(to), back: !!entry(models, from),
    // what the buttons ask for: with the "[1m]" somebody had put on it
    use: to + (tag(to) ? '' : tag(model)), stay: from + (tag(from) ? '' : tag(model)) };
}

module.exports = { parse, newer, sameModel, entry, tag, claudeModels, claudeLabel, validEffort, EFFORTS, kept, picked, dismiss, news, FILE };
