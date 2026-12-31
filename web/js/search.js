// Global search overlay (/ or ⌘K): terms, skills, map nodes, wiki pages and every message.
//
// "Find something I said" is the hard case, and the one this is built around. The learner
// remembered asking, two hours earlier and in the other thread, "whether <X> still works after
// <Y> stops", could not find it and asked the tutor to (2026-12-01): a round trip for something
// the app had. Why the overlay had not served them, each seen on the fixture:
//  - messages came last, under every term and skill whose description had the words, and the
//    list stopped at 60;
//  - a result was "You · Jan 5 · #11" and a cut around the first word: no thread, no time, no
//    sign of what the tutor said, so an exchange could not be recognised;
//  - every word had to be in the one message as typed. What is remembered is the subject, so
//    half the words were in the reply and "stops" was "stopped";
//  - picking one opened that single message in the side panel, not the exchange.
// So: three scopes (Tab switches; each button says how many it holds, which is what tells the
// learner that the messages are there), messages newest first, a result with who, when, which
// thread, the found words marked, and the first line of the reply; the learner's message is
// matched together with its reply; forms of a word and typos match, ranked below the words as
// typed (find.js); and picking a message shows it in the conversation, where the reply follows
// it.
// Every kind of result opens in the middle, from every page (#325: "I'd like the result to open in
// the main content and not in the sidebar"; the panel's glossary has a search of its own): a term and
// a skill their wiki page, a map node the map at it. Terms and skills went to the side panel so that
// the conversation stayed where it was; Back does that now (learn-place.js keepPlace). Shift opens
// any of them beside the page instead.
import { h, $, flatSkills, levelOf, fmtLevel, fmtDate, fmtTime, navLink } from './util.js';
import { t } from './i18n.js';
import { plain } from './md.js';
import { pageForTerm, abbreviates, nameNotes } from './terms.js';
import { icon } from './icons.js';
import { app, go, hrefTo } from './app.js';
import { openDock } from './panels.js';
import { trackOf } from './journal.js';
import { replyIndex } from './asked.js';
import { finder, excerpt } from './find.js';

const SCOPES = [['all', t('Everything'), t('Terms, skills, the map, wiki pages and every message')],
  ['msgs', t('Messages'), t('Every message, yours and the tutor’s, newest first')],
  ['mine', t('What I wrote'), t('Your own questions and answers, each matched together with the tutor’s reply to it, newest first')]];
const MAX = 60;

// The messages as the search reads them, built once per journal state: lowercase texts (and the
// plain text for the excerpt, made only for what is shown).
let corpus = null;
function messages() {
  const J = app.topic.journal;
  if (corpus && corpus.J === J && corpus.n === J.length && corpus.last === J[J.length - 1]?.id) return corpus;
  const replies = replyIndex(J), docs = [];
  const two = J.some(e => e.track === 'b');
  for (const e of J) {
    if (!e.text || e._held || !(e.kind === 'message' || e.role === 'user')) continue;
    const r = e.role === 'user' ? replies.get(e.id) : null, reply = r && !r._held && r.text ? r : null;
    docs.push({ e, low: e.text.toLowerCase(), reply, replyLow: reply ? reply.text.toLowerCase() : '', mine: e.role === 'user' && !e.imported, two });
  }
  docs.reverse();   // newest first
  corpus = { J, n: J.length, last: J[J.length - 1]?.id, docs, texts: docs.map(d => d.low) };
  return corpus;
}
const plains = new WeakMap();
const plainOf = e => { if (!plains.has(e)) plains.set(e, plain(e.text, 100000)); return plains.get(e); };
const firstLine = e => plain(e.text, 400).replace(/^\[(?:code|formula)\]\s*/, '');
// "You asked · Mon, Jan 5, 14:02 · thread B"
function who(d) {
  const e = d.e;
  const role = e.role === 'tutor' ? t('Tutor') : e.kind === 'ask' ? t('You asked') : e.kind === 'answer' ? t('You answered') : t('You');
  return [role, `${fmtDate(e.ts.slice(0, 10), { weekday: 'short', month: 'short', day: 'numeric' })}, ${fmtTime(e.ts)}`, d.two ? t('thread {x}', { x: trackOf(e).toUpperCase() }) : null, e._meta ? t('about the app') : null].filter(Boolean).join(' · ');
}
// text with the found words marked
function marked(cls, { text, marks }, lead = null) {
  const kids = []; let at = 0;
  for (const [a, b] of marks) { if (a > at) kids.push(text.slice(at, a)); kids.push(h('mark', { text: text.slice(a, b) })); at = b; }
  kids.push(text.slice(at));
  return h('span', { class: cls }, lead, ...kids);
}

export function openSearch({ scope: scope0 = 'all', query = '' } = {}) {
  if ($('.search-overlay') || !app.topic) return;   // (the first screen has nothing to search)
  const input = h('input', { class: 'input search-input', placeholder: t('Search terms, skills, the map and every message…'), type: 'search', value: query });
  const results = h('div', { class: 'search-results' });
  const seg = h('div', { class: 'seg seg-small search-scope', role: 'group' });
  const hint = h('div', { class: 'search-hint' });
  let items = [], sel = 0, total = 0, scope = SCOPES.some(s => s[0] === scope0) ? scope0 : 'all', counts = {};
  const close = () => ov.remove();
  const ov = h('div', { class: 'search-overlay', onclick: e => { if (e.target === ov) close(); } },
    h('div', { class: 'search-box' }, h('div', { class: 'search-top' }, icon('search'), input), h('div', { class: 'search-scopes' }, seg), results, hint));
  document.body.append(ov);
  input.focus();

  const msgItem = (d, F, tier, inReply = false) => ({ type: 'msg', id: d.e.id, d, F, tier, inReply, ts: d.e.ts });
  const run = () => {
    const F = finder(input.value, messages().texts), docs = messages().docs;
    const words = F.raw, has = s => words.every(w => String(s).toLowerCase().includes(w));
    // ---- messages: each alone ("msgs"), and the learner's own together with the reply ("mine")
    const msgs = [], mine = [];
    for (const d of docs) {
      if (F.empty) { msgs.push(msgItem(d, F, 0)); if (d.mine) mine.push(msgItem(d, F, 0)); continue; }   // nothing typed: the latest, to browse
      const own = F.rank(d.low);
      if (own) msgs.push(msgItem(d, F, own));
      if (!d.mine) continue;
      // in their own words: first; found only with the reply's words: after it, tier by tier
      const both = own === 3 || !d.reply ? own : F.rank(d.low + '\n' + d.replyLow);
      if (both) mine.push(msgItem(d, F, own === 3 ? 4 : both, both > own));
    }
    const byTier = (a, b) => b.tier - a.tier;   // (stable: newest first inside a tier)
    msgs.sort(byTier); mine.sort(byTier);
    // ---- everything else, as typed only
    const rest = [];
    if (!F.empty) {
      // (one word that is a term's letters, "icf", names it: terms.js abbreviates)
      const letters = t => words.length === 1 && [t.term, ...t.aliases, plain(t.full || '', 200)].some(f => abbreviates(words[0], f));
      for (const t of app.topic.glossary) if (has(t.term + ' ' + t.aliases.join(' ') + ' ' + (t.native || '') + ' ' + plain(t.full || '', 200)) || has(t.short) || has(nameNotes(t)) || has(pageForTerm(t, app.topic.termPages)?.text || '') || letters(t)) rest.push({ type: 'term', id: t.term, title: t.term, sub: plain(t.short, 120), score: t.term.toLowerCase().startsWith(words.join(' ')) ? 3.5 : has(t.term) || letters(t) ? 3 : 1 });
      for (const s of flatSkills(app.topic.meta.skills)) if (has(s.name) || has(s.summary || '')) rest.push({ type: 'skill', id: s.id, title: `${s.id} ${s.name}`, sub: t('level {l}', { l: fmtLevel(levelOf(s.node)) }), score: has(s.name) ? 2.5 : 1 });
      for (const pg of app.topic.pages || []) if (has(pg.title) || has(pg.text)) rest.push({ type: 'page', id: pg.name, title: pg.title, sub: t('wiki page · {file}', { file: `pages/${pg.name}.md` }), score: has(pg.title) ? 2.8 : 1.2 });
      for (const n of app.topic.map?.nodes || []) if (has(n.label) || has(n.desc || '')) rest.push({ type: 'node', id: n.id, title: n.label, sub: n.sub || '', score: 2 });
      rest.sort((a, b) => b.score - a.score);
    }
    // Everything: what the words name (a term, a skill, a page by its title), then the messages
    // that have them as typed, then where they are only mentioned, then the looser message matches
    const named = rest.filter(x => x.score >= 2), mentioned = rest.filter(x => x.score < 2);
    const all = F.empty ? [] : [...named, ...msgs.filter(x => x.tier === 3), ...mentioned, ...msgs.filter(x => x.tier < 3)];
    counts = { all: all.length, msgs: msgs.length, mine: mine.length };
    const list = { all, msgs, mine }[scope];
    total = list.length; items = list.slice(0, MAX);
    sel = 0; draw();
  };
  const LBL = { term: t('term|search'), skill: t('skill|search'), node: t('map|search'), page: t('page|search') };
  const KIND = { tutor: t('tutor|search'), ask: t('ask|search'), you: t('you|search') };
  // a result is a link to where it leads (Ctrl/⌘ or the middle button: a new tab, #206); Shift stays
  // the app's: the result in the side panel (a wiki page has no card there: it opens as without Shift)
  const TO = { term: id => ['wiki', 'term', id], skill: id => ['wiki', 'skill', id], page: id => ['wiki', 'page', id], node: id => ['map', id], msg: id => ['learn', 'm', id] };
  const row = (it, i) => {
    const attrs = { class: 'sr' + (i === sel ? ' on' : '') + (it.type === 'msg' ? ' sr-msg' : ''), 'data-type': it.type, 'data-id': it.id, shift: true, onclick: ev => pick(it, ev.shiftKey) };
    const a = (...kids) => navLink(hrefTo(...TO[it.type](it.id)), attrs, ...kids);
    if (it.type !== 'msg') return a(h('span', { class: 'sr-type t-' + it.type, text: LBL[it.type] }), h('span', { class: 'sr-title', text: it.title }), h('span', { class: 'sr-sub', text: it.sub }));
    const d = it.d, e = d.e, kind = e.role === 'tutor' ? 'tutor' : e.kind === 'ask' ? 'ask' : 'you';
    const own = it.F.empty ? { text: plainOf(e).slice(0, 170) + (plainOf(e).length > 170 ? '…' : ''), marks: [] } : excerpt(plainOf(e), it.F.needles(d.low));
    // the reply: around what was found in it when the match needed it, else how it begins
    const rep = !d.reply ? null : it.inReply ? excerpt(plainOf(d.reply), it.F.needles(d.replyLow), 150) : { text: firstLine(d.reply).slice(0, 150), marks: [] };
    return a(
      h('span', { class: 'sr-type t-msg t-' + kind, text: KIND[kind] }),
      h('span', { class: 'sr-title sr-who' }, who(d), it.tier && it.tier < 3 ? h('span', { class: 'sr-loose', title: t('Not every word as you typed it: other forms of a word, a likely typo, or most of the words'), text: t('similar|search') }) : null),
      marked('sr-sub', own),
      rep ? marked('sr-sub sr-reply', rep, h('span', { class: 'sr-reply-l', text: t('↳ Tutor: ') })) : d.mine ? h('span', { class: 'sr-sub sr-reply muted', text: t('↳ no reply yet') }) : null);
  };
  const draw = () => {
    seg.replaceChildren(...SCOPES.map(([id, label, title]) => h('button', { class: scope === id ? 'on' : '', 'data-scope': id, title, 'aria-pressed': String(scope === id), onclick: () => { scope = id; run(); input.focus(); } },
      label, input.value.trim() ? h('span', { class: 'count', text: String(counts[id] ?? 0) }) : null)));
    results.replaceChildren(...items.map(row));
    const typed = input.value.trim();
    if (total > items.length) results.append(h('div', { class: 'empty-row', text: typed ? (scope === 'all' ? t('The best {n} of {total} matches. Add a word to narrow it down.', { n: items.length, total }) : t('The latest {n} of {total} matches. Add a word to narrow it down.', { n: items.length, total })) : t('The latest {n} of {total}. Type what you remember of it.', { n: items.length, total }) }));
    else if (!items.length && typed) results.append(h('div', { class: 'empty-row' }, scope === 'all' ? t('Nothing found.') : t('No message found. '),
      scope !== 'all' && counts.all ? h('button', { class: 'linkish', text: t('{n} in Everything', { n: counts.all }), onclick: () => { scope = 'all'; run(); input.focus(); } }) : null));
    hint.textContent = t('↑↓ move · Enter opens, Back returns (Shift+Enter: in the side panel) · Tab: what to search · Esc closes');
    results.children[sel]?.scrollIntoView({ block: 'nearest' });
  };
  const pick = (it, side = false) => {
    close();
    if (side && it.type !== 'page') openDock(it.type, it.id);
    else go(...TO[it.type](it.id));
  };
  input.addEventListener('input', run);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter' && items[sel]) pick(items[sel], e.shiftKey);
    else if (e.key === 'Tab') { e.preventDefault(); const i = SCOPES.findIndex(s => s[0] === scope); scope = SCOPES[(i + (e.shiftKey ? SCOPES.length - 1 : 1)) % SCOPES.length][0]; run(); }
    else if (e.key === 'Escape') close();
  });
  run();
}
