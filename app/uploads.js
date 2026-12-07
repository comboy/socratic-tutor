// Files the learner attaches to a message (a photo of a lab sheet, a PDF, a CSV export, any file): kept in
// topics/<slug>/uploads/ of the data home, on this computer only (the data repo ignores the folder,
// S.ignoreUploads: the learner's choice, 2026-12-03), named by the server, never by the browser.
// The journal entry names them (`files: [{ name, type, size, orig }]`, docs/formats.md) and
// `bin/learn wait` gives the tutor their absolute paths, so the agent reads them with its own tools.
//
// What arrives here comes from a browser, and the browser reaches agents that run commands, so:
// the server's usual access rules apply first (app/server.js refused(): this machine or the access
// token, the app's own origin; only this route takes a body that isn't JSON, and only BODY_TYPES,
// none of which a cross-site form can send); an image or a PDF is told by its bytes (the declared
// type and name decide nothing): only those are served as what they are, anything else is served
// as a download (application/octet-stream, attachment), never as a page of the app's origin; the
// size is capped while it arrives; the stored name is made here from a fixed pattern, so no part of
// a request can name a path, and the file is created, never overwritten.
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('./store');

const MAX_BYTES = 20 * 1024 * 1024;
// what the app shows by itself (a picture, a PDF chip), told by the bytes. Not SVG: it can carry
// script. Any other file is taken too (a CSV export, a text, a spreadsheet: the learner's own
// system, 2026-12-07) and kept with the extension it had, as OTHER.
const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const MIME = Object.fromEntries(Object.entries(TYPES).map(([t, x]) => [x, t]));
const OTHER = 'application/octet-stream';
const typeOf = name => MIME[String(name).split('.').pop()] || OTHER;
// the body types the upload route takes (the browser sends OTHER for any file not in TYPES)
const BODY_TYPES = new Set([...Object.keys(TYPES), OTHER]);
// <date>-<words from the original name>[-n].<ext>: the only names stored, served or accepted in a message
const NAME = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(-[a-z0-9]+)*\.[a-z0-9]{1,8}$/;
// the extension a file other than an image or PDF keeps: its own, letters and digits; never one of
// TYPES' (bytes that aren't a PNG are not stored as .png) -> 'csv', 'txt', …, or 'bin'
function extOf(orig) {
  const x = (String(orig || '').match(/\.([a-z0-9]{1,8})$/i)?.[1] || '').toLowerCase();
  return !x || MIME[x] || x === 'jpeg' ? 'bin' : x;
}

const dir = slug => path.join(S.topicDir(slug), 'uploads');
// -> the type the bytes are, or null
function sniff(b) {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}
// a name the learner would recognise, from the one their file had: letters and digits only
function stem(orig) {
  return String(orig || '').replace(/\.[a-z0-9]{1,8}$/i, '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'file';
}
// Store one upload. -> { name, type, size, orig }   (throws with .status for the answer)
function save(slug, bytes, orig) {
  if (!S.listTopics().includes(slug)) throw Object.assign(new Error('unknown topic'), { status: 404 });
  if (!bytes.length) throw Object.assign(new Error('empty file'), { status: 400 });
  if (bytes.length > MAX_BYTES) throw Object.assign(new Error(`too large (the limit is ${MAX_BYTES >> 20} MB)`), { status: 413 });
  const type = sniff(bytes) || OTHER;
  S.ignoreUploads();   // (before the first file is there for a commit to take)
  const d = dir(slug);
  S.ensureDir(d);
  const base = `${S.localDate()}-${stem(orig)}`, ext = TYPES[type] || extOf(orig);
  for (let i = 1; i < 1000; i++) {
    const name = `${base}${i > 1 ? '-' + i : ''}.${ext}`;
    if (!NAME.test(name)) break;
    const file = path.join(d, name);
    if (path.dirname(file) !== d) break;
    try { fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 }); }
    catch (e) { if (e.code === 'EEXIST') continue; throw e; }
    const o = String(orig || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120);
    return { name, type, size: bytes.length, ...(o && o !== name ? { orig: o } : {}) };
  }
  throw Object.assign(new Error('could not name the file'), { status: 500 });
}
// The file of an upload by name, or null (a name of another shape, another topic's folder, missing).
function file(slug, name) {
  if (!S.listTopics().includes(slug) || !NAME.test(String(name || ''))) return null;
  const f = path.join(dir(slug), name);
  try { return fs.statSync(f).isFile() ? f : null; } catch { return null; }
}
// The files a message names, as the journal keeps them: each one stored here for this topic.
// -> [{ name, type, size, orig? }] (throws on one that isn't)
function forMessage(slug, list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > 10) throw new Error('bad files');
  const seen = new Set();
  return list.map(x => {
    const name = typeof x === 'string' ? x : x?.name;
    const f = file(slug, name);
    if (!f) throw new Error(`no such upload: ${String(name).slice(0, 80)}`);
    if (seen.has(name)) return null;
    seen.add(name);
    const orig = typeof x?.orig === 'string' ? x.orig.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120) : '';
    return { name, type: typeOf(name), size: fs.statSync(f).size, ...(orig && orig !== name ? { orig } : {}) };
  }).filter(Boolean);
}
// The upload names any journal entry of the topic has (in its files, or anywhere: read from the raw
// lines, so a torn line or a correction that quotes a name still keeps the file).
const NAMES = /\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]{1,8}/g;
function named(slug) {
  const out = new Set();
  for (const f of S.journalFiles(slug)) for (const m of S.readText(path.join(S.journalDir(slug), f), '').matchAll(NAMES)) out.add(m[0]);
  return out;
}
// Files attached and then not sent (taken out of the box, or the box left) are not kept (#157):
// they are the learner's, on this computer, and nobody would ever see them again.
// Remove one the learner took out of the box. -> { removed } (throws 409 when a message names it:
// what was sent stays, whatever a browser asks)
function remove(slug, name) {
  const f = file(slug, name);
  if (!f) return { removed: false };
  if (named(slug).has(name)) throw Object.assign(new Error('a message has this file'), { status: 409 });
  fs.unlinkSync(f);
  return { removed: true };
}
// At server start: files no message names, older than `days` (a box keeps its files across
// reloads, so one attached on Monday may still be sent on Tuesday: a week, not a day; and a box
// whose file went says so, attach.js). -> ['<slug>/<name>', …] removed
const SWEEP_DAYS = 7;
function sweep(days = SWEEP_DAYS, now = Date.now()) {
  const out = [];
  for (const slug of S.listTopics()) {
    const d = dir(slug);
    let old;
    try { old = fs.readdirSync(d).filter(n => NAME.test(n) && now - fs.statSync(path.join(d, n)).mtimeMs > days * 864e5); } catch { continue; }
    if (!old.length) continue;
    const keep = named(slug);
    for (const n of old) if (!keep.has(n)) { try { fs.unlinkSync(path.join(d, n)); out.push(`${slug}/${n}`); } catch {} }
  }
  return out;
}
// What the tutor is told about a message's files (bin/learn wait, show, recent): the absolute path, to read.
const kind = f => f.type === 'application/pdf' ? 'PDF' : /^image\//.test(f.type) ? 'image' : `${f.name.split('.').pop().toUpperCase()} file`;
const describe = (slug, files) => (files || []).map(f => `${path.join(dir(slug), f.name)}  (${kind(f)}, ${Math.max(1, Math.round(f.size / 1024))} KB${f.orig ? `, sent as "${f.orig}"` : ''})`);

module.exports = { MAX_BYTES, TYPES, MIME, OTHER, BODY_TYPES, typeOf, NAME, dir, sniff, stem, save, file, forMessage, describe, named, remove, sweep, SWEEP_DAYS };
