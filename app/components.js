// The components the app runs (components/README.md; the learner's decision 13 on feedback #256):
// reusable pieces (the 3D body today), each a folder under components/ that could move to a repo of
// its own. This file is the whole of their wiring on the server side: it reads each one's
// component.js and hands its hooks to the places that use them, so the rest of the app names no
// component. The browser side's counterpart is web/js/components.js.
//
//   all()                 [{ name, dir, ...hooks }]
//   webFile(p)            the file a GET /components/<name>/web/<path> serves, or null (only web/ is served)
//   webDirs()             [{ name, dir }]: what the UI reload watches and the read-only copy carries
//   route(req, res, p)    a component's own GET routes (its `routes` prefixes); true when answered
//   commands()            { name: (argv, cli) => … }: bin/learn's commands from components
//   help()                their lines for `bin/learn help`
//   topicFiles(dir)       { key: parsed JSON | null }: a topic's component files, for GET /api/topic
//   check(slug, report)   bin/learn check's problems in them
//   answerForms()         { name: form }: the ways a question can ask for its answer (web/js/forms.js), the components' with them
//   markup(slug)          text -> [{ type, id, why, error, note }]: a component's markup in a message (post, check; note: what it draws, said by post only)
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('./store');

const ROOT = path.join(S.CODE, 'components');
// One line per component in use (a folder under components/ with a component.js). Explicit, so a
// half-made folder, or one a branch left behind, changes nothing until it is named here.
const NAMES = ['body', 'molecules'];

// A component that fails to load (a folder missing, an error in its code) is left out and said on
// stderr: every bin/learn command reads this list, and `wait` or `post` must not stop for it.
let loaded = null;
function all() {
  return loaded ||= NAMES.flatMap(name => {
    try { return [{ name, dir: path.join(ROOT, name), ...require(path.join(ROOT, name, 'component.js')) }]; }
    catch (e) { console.error(`learn: the component ${name} did not load, left out: ${e.message.split('\n')[0]}`); return []; }
  });
}
function webDirs() {
  return NAMES.map(name => ({ name, dir: path.join(ROOT, name, 'web') })).filter(c => fs.existsSync(c.dir));
}
function webFile(p) {
  const m = String(p).match(/^\/components\/([a-z0-9-]+)\/web\/(.+)$/);
  if (!m || !NAMES.includes(m[1])) return null;
  const root = path.join(ROOT, m[1], 'web'), file = path.normalize(path.join(root, m[2]));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return null;
  return file;
}
function route(req, res, p) {
  for (const c of all()) for (const [prefix, fn] of Object.entries(c.routes || {})) if (p.startsWith(prefix) && fn(req, res, p)) return true;
  return false;
}
function commands() {
  const out = {};
  for (const c of all()) Object.assign(out, c.commands || {});
  return out;
}
function answerForms() {
  return Object.assign({}, ...all().map(c => c.answerForms || {}), require('../web/js/forms.js').FORMS);
}
const PAD = ' '.repeat(41);
function help() {
  return all().filter(c => c.help?.length).map(c => c.help.map((l, i) => (i ? PAD : '') + l).join('\n')).join('\n');
}
function topicFiles(dir) {
  const out = {};
  for (const c of all()) for (const [key, file] of Object.entries(c.topicFiles || {})) {
    try { out[key] = S.readJSON(path.join(dir, file), null); } catch (e) { out[key] = { error: e.message }; }
  }
  return out;
}
function check(slug, report) {
  for (const c of all()) if (c.check) try { c.check(slug, report); } catch (e) { report.bad(c.name, e.message); }
}
function markup(slug) {
  const fns = all().filter(c => c.markup).map(c => { try { return c.markup(slug); } catch { return null; } }).filter(Boolean);
  return text => fns.flatMap(fn => fn(text) || []);
}

module.exports = { NAMES, all, webDirs, webFile, route, commands, help, topicFiles, check, markup, answerForms };
