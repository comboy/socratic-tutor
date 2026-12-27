// What the learner has written and not sent, kept on the server too, so a text begun on one machine
// is there on the next (#304: "I often switch machines I'm accessing through and sometimes it takes
// me some time to type it all in"). The browser's own copy (localStorage) stays the first one; this
// one follows it (web/js/drafts.js), and web/js/draftmerge.js says what a draft is.
//
// state/drafts.json: { epoch, seq, docs: { <id>: { rev, by, n, value, was?, kept? } } }. Runtime
// state: not versioned, not in a read-only copy, not in a demo. No clocks: rev is the number of the change
// (seq, one count for all), and a save names the rev it was made on. One made on an older rev is
// refused with what is there now, and the browser, which has both, decides; nothing is overwritten here.
//   by, n   the browser that wrote it and its own count: a browser's later save passes over its
//           earlier one whatever rev it names (the save on leaving a page doesn't wait for the last one),
//           but never over a cleared one: another tab, late, would bring back what was just sent
//   was     the draft as it was when cleared (what was sent): a machine asleep since then can tell the
//           words it still holds are those, and drops them instead of bringing them back
//   kept    [{ k, value }] texts another machine's draft took the place of, until the learner
//           drops them or a draft or a sent message has their words
//   epoch   made with the file: with another one (state/ was deleted) a browser forgets what it
//           shared and gives its drafts again, instead of taking "not there" for "sent"
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const S = require('./store');
const M = require('../web/js/draftmerge.js');

const FILE = path.join(S.STATE, 'drafts.json');
const VALUE_MAX = 200e3, TOTAL_MAX = 4e6, KEPT_MAX = 8, CLEARED_MAX = 200;   // (characters of JSON; cleared drafts remembered)

function read() {
  const text = S.readText(FILE);
  if (text != null) {
    try { const d = JSON.parse(text); if (d?.epoch && d.docs) return d; } catch {}
    try { fs.renameSync(FILE, FILE + '.bad'); } catch {}   // (torn by hand or a full disk: the browsers have theirs and give them again)
  }
  return { epoch: crypto.randomBytes(8).toString('hex'), seq: 0, docs: {} };
}
function write(d) {
  // cleared drafts are kept for the machines that slept through it, the latest of them; what is
  // written is never dropped for room (a save that doesn't fit is refused: it stays in its browser)
  const gone = Object.keys(d.docs).filter(id => d.docs[id].value == null && !d.docs[id].kept?.length).sort((a, b) => d.docs[a].rev - d.docs[b].rev);
  while (gone.length > CLEARED_MAX || (gone.length && JSON.stringify(d.docs).length > TOTAL_MAX)) delete d.docs[gone.shift()];
  if (JSON.stringify(d.docs).length > TOTAL_MAX) throw new Error('no room for more drafts');
  S.ensureDir(S.STATE);
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(d), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}
const pub = doc => (doc ? { rev: doc.rev, by: doc.by, value: doc.value, ...(doc.was ? { was: doc.was } : {}), ...(doc.kept?.length ? { kept: doc.kept } : {}) } : { rev: 0, by: null, value: null });
const known = id => { const t = M.topicOf(id); return !!M.kindOf(id) && (!t || S.listTopics().includes(t)); };

// the drafts changed after `since`, and the ids of all there are (one a browser knew and isn't there was cleared)
function list(since = 0) {
  const d = read();
  if (!fs.existsSync(FILE)) write(d);   // (the epoch is told once and stays)
  return { epoch: d.epoch, seq: d.seq, ids: Object.keys(d.docs), docs: Object.fromEntries(Object.entries(d.docs).filter(([, x]) => x.rev > since).map(([id, x]) => [id, pub(x)])) };
}
// saves: [{ id, base, n, value?, keep?, drop? }] (value absent: only what is kept changes)
// -> { epoch, seq, changed, results: { <id>: { ok | conflict | error, doc } } }
function save({ client, epoch, saves }) {
  if (typeof client !== 'string' || !/^[\w-]{4,40}$/.test(client)) throw new Error('client required');
  if (!Array.isArray(saves) || saves.length > 200) throw new Error('bad saves');
  const d = read(), results = Object.create(null);
  if (epoch !== d.epoch) return { epoch: d.epoch, seq: d.seq, changed: false, results };   // (it asks for the list again)
  const before = d.seq;
  for (const s of saves) {
    const id = String(s?.id || '');
    if (!known(id)) { results[id] = { error: 'no such draft' }; continue; }
    const had = d.docs[id], cur = had || { rev: 0, by: null, n: 0, value: null };
    const next = { ...cur }, n = Number(s.n) || 0;
    if ('value' in s) {
      if (Number(s.base) !== cur.rev && !(cur.value != null && cur.by === client && n > cur.n)) { results[id] = { conflict: true, doc: pub(had) }; continue; }
      const value = M.norm(id, s.value);
      if (JSON.stringify(value)?.length > VALUE_MAX) { results[id] = { error: 'too long to keep here' }; continue; }
      if (value == null && cur.value != null) next.was = cur.value; else if (value != null) delete next.was;
      Object.assign(next, { value, by: client, n });
    }
    if (s.drop != null) next.kept = (next.kept || []).filter(x => x.k !== s.drop);
    const keep = s.keep == null ? null : M.norm(id, s.keep);
    if (keep && !M.contains(next.value, keep) && !(next.value == null && M.wentWith(next.was, keep)) && !(next.kept || []).some(x => M.contains(x.value, keep))) {
      if ((next.kept || []).length >= KEPT_MAX || JSON.stringify(keep).length > VALUE_MAX) { results[id] = { error: 'too many texts put aside' }; continue; }
      next.kept = [...(next.kept || []), { k: d.seq + 1, value: keep }];
    }
    if (next.kept) next.kept = next.kept.filter(x => !M.contains(next.value, x.value));   // (taken into the draft)
    next.rev = ++d.seq;
    d.docs[id] = next;
    results[id] = { ok: true, doc: pub(next) };
  }
  if (d.seq !== before) write(d);
  return { epoch: d.epoch, seq: d.seq, changed: d.seq !== before, results };
}
// A message went: its draft is cleared here in the same request, so no machine shows it again,
// whatever becomes of the page that sent it. from: { id, client, n, rev, value } of the box it was sent from (value: the draft as it stood).
// Only that draft: another text, written on another machine meanwhile and not seen here, stays.
// answered: the question it answered (its pick or form, waiting on any machine, goes too).
function sent({ topic, from, answered }) {
  const d = read(), before = d.seq;
  const clear = (id, by, n, was) => { const kept = (d.docs[id]?.kept || []).filter(x => !M.wentWith(was, x.value)); d.docs[id] = { ...(kept.length ? { kept } : {}), rev: ++d.seq, by, n, value: null, ...(was ? { was } : {}) }; };
  if (from && M.kindOf(from.id) === 'box' && M.topicOf(from.id) === topic && typeof from.client === 'string') {
    const cur = d.docs[from.id], was = M.norm(from.id, from.value);
    if (!cur || cur.value == null || cur.by === from.client || cur.rev === Number(from.rev) || M.wentWith(was, cur.value))
      clear(from.id, from.client.slice(0, 40), Number(from.n) || 0, was);
  }
  if (answered) for (const id of [`pick:${topic}:${answered}`, `form:${topic}:${answered}`]) if (d.docs[id]?.value != null) clear(id, null, 0);
  if (d.seq !== before) write(d);
  return d.seq !== before;
}
module.exports = { FILE, list, save, sent, VALUE_MAX };
