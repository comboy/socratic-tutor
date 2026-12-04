// The learner's questions: shared by the UI (questions.js) and the CLI (bin/learn, via require). No DOM.
//
// Two things are kept apart here:
//  - a noted question (notes.json, kind "question"): something the learner asked that is bigger than
//    the lesson at hand. The tutor names the skills it needs ("needs", in order); how far away the
//    answer is gets computed from the tree's levels every time, never typed (a hand-kept "how far"
//    column was stale the moment a level changed).
//  - what was asked along the way: derived from the journal, with no upkeep at all.
import { metaIds, trackOf } from './journal.js';

// A building block is "in place" from this level on (2 = can follow along: enough to understand an
// answer that builds on it). The one place this threshold lives: the page, `resume`, `level`.
export const READY_LEVEL = 2;

// where a note was asked: "ref" is the first place, "refs" all of them when it was asked again
export const noteRefs = n => (n?.refs?.length ? n.refs : n?.ref ? [n.ref] : []);

function nodeLevel(s) {
  if (s.children?.length) return s.children.reduce((a, c) => a + nodeLevel(c), 0) / s.children.length;
  return Number(s.level || 0);
}
function findNode(skills, id) {
  for (const s of skills || []) {
    if (String(s.id) === String(id)) return s;
    const hit = findNode(s.children, id);
    if (hit) return hit;
  }
  return null;
}
// a needed block, as it stands in the tree now: a foundation (looked up first, as `note --skill`
// does), a skill (a branch counts with the average of its leaves), or unknown (the tree changed)
export function block(meta, id) {
  const f = (meta.foundations || []).find(x => x.id === id);
  if (f) return { id, name: f.name || id, level: Number(f.level ?? 0), foundation: true, met: Number(f.level ?? 0) >= READY_LEVEL };
  const s = findNode(meta.skills, id);
  if (!s) return { id, name: null, level: 0, missing: true, met: false };
  const level = nodeLevel(s);
  return { id, name: s.name, level, met: level >= READY_LEVEL };
}

// Where a noted question stands:
//   answered  the full answer was given (the note is closed; "by" names the message that carried it)
//   ready     every block it needs is in place and the full answer is still owed
//   short     a short answer exists, the full one waits for blocks (or for the tutor to name them)
//   waiting   blocks are missing
export function questionState(meta, n) {
  const blocks = (n.needs || []).map(id => block(meta, id));
  const met = blocks.filter(b => b.met).length, total = blocks.length;
  const hasShort = !!(n.short || n.answers?.length);
  const state = n.status !== 'open' ? 'answered' : total && met === total ? 'ready' : hasShort ? 'short' : 'waiting';
  return { note: n, blocks, met, total, state, hasShort };
}
// every noted question with its state; open ones nearest first (fewest blocks missing, then the
// larger share in place), the ones whose blocks nobody named yet last
export function questions(meta, notes) {
  const qs = (notes?.items || []).filter(n => n.kind === 'question').map(n => questionState(meta, n));
  const far = q => (q.total ? q.total - q.met : 99);
  return qs.sort((a, b) => far(a) - far(b) || (b.total ? b.met / b.total : 0) - (a.total ? a.met / a.total : 0) || String(a.note.created).localeCompare(String(b.note.created)));
}
export const blocksInWords = q => (!q.total ? 'what it needs first isn’t named yet'
  : q.met === q.total ? (q.total === 1 ? "its building block is in place" : q.total === 2 ? "both building blocks in place" : `all ${q.total} building blocks in place`)
    : `${q.met} of ${q.total} building block${q.total > 1 ? 's' : ''} in place`);

// ---------- asked along the way (from the journal)
// The sentences of a text that end in "?", as written. Deliberately simple: a tag question
// ("…, right?") or a rhetorical one is shown too; a line with its link is worth more than a clever
// filter that drops a real question. Code blocks, display maths and quoted lines are not the
// learner's own sentences. A very short question ("why?") gets the sentence before it for context.
export function questionsIn(text) {
  const lines = String(text || '').replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|\$\$[\s\S]*?\$\$/g, '\n').split('\n').filter(l => !/^\s*>/.test(l));
  const out = [];
  for (const line of lines) {
    // a line begun with "?" is a question of theirs as a whole, however it ends (journal.js splitToTutor)
    const own = /^\?(?![?!])\s*(\S.*)$/u.exec(line);
    if (own) { out.push(own[1].trim()); continue; }
    if (!line.includes('?')) continue;
    const parts = []; let at = 0;
    // (a "(?)" in the middle of a sentence is a doubt about a word, not its end)
    for (const m of line.matchAll(/(?<!\()[.!?]+[)\]"'”’*_]*(?=\s|$)/g)) { parts.push({ t: line.slice(at, m.index + m[0].length).trim(), q: m[0].includes('?') }); at = m.index + m[0].length; }
    const bare = t => t.replace(/^(?:[-*•]|\d+[.)])\s+/, '');
    let last = -1;   // index in out of the question just before, on this line
    parts.forEach((p, i) => {
      if (!p.q) { last = -1; return; }
      const t = bare(p.t);
      if (!/[\p{L}\p{N}]/u.test(t)) return;
      if (t.length < 25 && last >= 0) out[last] += ' ' + t;          // "…does it go up? or down?"
      else last = out.push(t.length < 25 && i > 0 ? bare(parts[i - 1].t) + ' ' + t : t) - 1;
    });
  }
  return out;
}

// The tutor's reply to each of the learner's messages: Map(message id -> the reply's entry). One
// backward pass, so the search overlay (search.js) can afford it on a journal of thousands.
export function replyIndex(J, meta = metaIds(J)) {
  const named = new Map();
  for (const e of J) if (e.role === 'tutor' && e.kind === 'message' && !e.queue && e.replyTo && (!named.has(e.replyTo) || meta.has(named.get(e.replyTo).id))) named.set(e.replyTo, e);   // (not a queued review question; a lesson reply over app talk)
  const out = new Map(), next = { a: null, b: null };
  for (let i = J.length - 1; i >= 0; i--) {
    const e = J[i];
    if (e.role === 'tutor' && e.kind === 'message' && !meta.has(e.id) && !e.queue) next[trackOf(e)] = e;
    else if (e.role === 'user') { const r = named.get(e.id) || next[trackOf(e)]; if (r) out.set(e.id, r); }
  }
  return out;
}

// Every question the learner put to the tutor, oldest first:
//   [{ id, day, ts, kind: 'ask' | 'answer', asked: [text…], reply: tutor message id | null, skills }]
// - an Ask is taken whole; from an answer, the sentences ending in "?" (questionsIn);
// - instructions to the tutor (">" lines) are stored apart from "text" already, so they are not
//   here; app talk and entries imported from old terminal sessions are left out;
// - a message that a noted question points to (its ref) is on the list above, not repeated here;
// - the reply is the tutor message that names it (replyTo), else the next lesson message of the
//   tutor in the same thread (as awaitingReply in journal.js reads it).
export function askedAlong(J, notes) {
  const meta = metaIds(J);
  const noted = new Set((notes?.items || []).filter(n => n.kind === 'question').flatMap(noteRefs));
  const replies = replyIndex(J, meta);
  const out = [];
  J.forEach(e => {
    if (e.role !== 'user' || e.imported || meta.has(e.id) || noted.has(e.id) || !['ask', 'answer', 'message'].includes(e.kind)) return;
    let asked;
    if (e.kind === 'ask') {
      // (an Ask about a selection begins with it as a ">" block: the question is what follows)
      const own = String(e.text || '').split('\n').filter(l => !/^\s*>/.test(l)).map(l => l.replace(/^\?(?![?!])\s*/, '')).join('\n').replace(/\n{2,}/g, '\n').trim();
      asked = own ? [own] : [];
    } else asked = questionsIn(e.text);
    if (!asked.length) return;
    const reply = replies.get(e.id) || null;
    if (reply && meta.has(reply.id)) return;   // answered as app talk: it was about the app
    out.push({ id: e.id, day: String(e.id).split('.')[0], ts: e.ts, kind: e.kind === 'ask' ? 'ask' : 'answer', asked, reply: reply?.id || null,
      skills: [...new Set([...(reply?._skills || reply?.skills || [])].map(String))] });
  });
  return out;
}
