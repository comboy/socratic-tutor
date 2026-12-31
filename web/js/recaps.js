// Recaps: the `:::recap` blocks of a topic's lessons, by chapter (#210). The learner asked for "a
// complete picture somewhere" of each system, given each time a piece completes it, so that what
// they read as new is new. The journal already holds every recap the tutor wrote, so the list is
// derived from it, never kept by hand: the Notebook's Recaps tab shows it (web/js/notebook.js) and
// `resume` says per chapter when the last one was and what was taught since (app/cli/resume.js), which is
// how a tutor knows the next one is due. Shared by the UI and the CLI (via require). No DOM.

import { plainLine } from './markup.js';

const OPEN = /^:::\s*recap\b[ \t]*(.*)$/;

// The recap blocks of one message's text -> [{ title, titled, body, links: [skill ids linked inside] }].
// title: the block's own (`:::recap The attention layer so far`; titled) in plain words, else its first line in plain words.
// Fenced code is skipped; a block nested inside a recap is part of its body.
export function recapBlocks(text) {
  const out = [], lines = String(text || '').split('\n');
  let fence = null, cur = null, depth = 0;
  for (const line of lines) {
    const f = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (f) { if (!fence) fence = f[1]; else if (line.trim().startsWith(fence)) fence = null; }
    if (fence || f) { if (cur) cur.body.push(line); continue; }
    if (!cur) { const o = line.match(OPEN); if (o) { cur = { own: o[1].trim(), body: [] }; depth = 0; } continue; }
    if (/^:::\s*[a-z]/.test(line)) depth++;
    else if (/^:::\s*$/.test(line)) { if (!depth) { out.push(done(cur)); cur = null; continue; } depth--; }
    cur.body.push(line);
  }
  if (cur) out.push(done(cur));   // (an unclosed block runs to the end, as md.js draws it)
  return out;
}
function done({ own, body }) {
  const text = body.join('\n').replace(/^\s*\n|\s+$/g, '');
  const links = [...new Set([...text.matchAll(/\]\(skill:([^)\s#]+)\)/g)].map(m => m[1]))];
  return { title: plainLine(own) || firstLine(text), titled: !!own, body: text, links };
}
// the first line of a block in plain words, for a title: "**The attention layer so far** (one head…)"
// is "The attention layer so far"; a list item loses its marker; a table or a drawing gives nothing
function firstLine(text) {
  const l = (text.split('\n').find(x => x.trim()) || '').trim();
  if (/^(\||:::|```|~~~|\$\$|!\[)/.test(l)) return '';
  const bold = l.match(/^(?:#+\s*)?\*\*([^*]+)\*\*/);
  // (a parenthesis of nothing but links, "(tokens, why not raw IDs)" as links, is where it was taught: not the title)
  const s = (bold ? bold[1] : l).replace(/^#+\s*|^([-*+]|\d+[.)])\s+/, '').replace(/\s*\(\s*\[[^\]]*\]\([^)]*\)(?:\s*,\s*\[[^\]]*\]\([^)]*\))*\s*\)/g, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\{\{([^{}|\n]+?)(?:\|[^{}\n]+?)?\}\}/g, '$1').replace(/[*_`]/g, '').replace(/\$([^$]*)\$/g, '$1').trim().replace(/[.:;,]$/, '');
  return s.length > 90 ? s.slice(0, 88).replace(/\s+\S*$/, '') + '…' : s;
}

// The chapter (top-level skill) of every skill id in a tree -> Map(id -> { id, name } of its chapter)
export function chapterOf(skills) {
  const m = new Map();
  const walk = (list, top) => { for (const s of list || []) { const c = top || { id: String(s.id), name: s.name }; m.set(String(s.id), c); walk(s.children, c); } };
  walk(skills, null);
  return m;
}

// A topic's recaps and lessons by chapter.
//   J: the journal (corrections applied); skills: topic.json's tree
//   skillsOf(e): a message's skills (default e.skills); skip(e): leave the entry out (app talk, a held reply)
// -> { recaps: [{ id, ts, title, body, skills, chapters }] oldest first,
//      chapters: [{ id, name, recaps (newest first), lessons, last, since: { n, skills } }] in tree order,
//        only chapters that have a recap or a lesson; a recap whose skills place it nowhere is in none }
export function recapsByChapter(J, skills, { skillsOf = e => e.skills || [], skip = () => false } = {}) {
  const ch = chapterOf(skills), recaps = [], by = new Map();
  const get = c => by.get(c.id) || by.set(c.id, { id: c.id, name: c.name, recaps: [], lessons: 0, last: null, since: { n: 0, skills: [] } }).get(c.id);
  const lessons = [];
  for (const e of J) {
    if (e.role !== 'tutor' || e.kind !== 'message' || !e.text || skip(e)) continue;
    const own = skillsOf(e).map(String), cs = [...new Set(own.map(x => ch.get(x)).filter(Boolean))];
    lessons.push({ e, own, cs });
    if (!/^:::\s*recap\b/m.test(e.text)) continue;
    for (const b of recapBlocks(e.text)) {
      const sk = [...new Set([...own, ...b.links])], bcs = [...new Set(sk.map(x => ch.get(x)).filter(Boolean))];
      const r = { id: e.id, ts: e.ts, title: b.title, titled: b.titled, body: b.body, skills: sk, chapters: bcs.map(c => c.id) };
      recaps.push(r);
      for (const c of bcs) get(c).recaps.push(r);
    }
  }
  for (const c of by.values()) { c.recaps.reverse(); c.last = c.recaps[0] || null; }
  // lessons per chapter, and since the chapter's last recap: how many, on which skills (the recap's
  // own message counts as before it)
  for (const { e, own, cs } of lessons) for (const c0 of cs) {
    const c = get(c0);
    c.lessons++;
    if (c.last && (e.ts < c.last.ts || e.id === c.last.id)) continue;
    c.since.n++;
    for (const x of own) if (ch.get(x) === c0 && !c.since.skills.includes(x)) c.since.skills.push(x);
  }
  const order = [...new Set([...ch.values()].map(c => c.id))];
  for (const c of by.values()) c.since.skills.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return { recaps, chapters: order.filter(id => by.has(id)).map(id => by.get(id)) };
}
