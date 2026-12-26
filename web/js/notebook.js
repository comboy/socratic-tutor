// Notebook: everything about the learning that is not the wiki, as tabs: the cheat sheet, the recaps,
// the components' tabs (the body in 3D, for topics about the body: web/js/components.js), progress (where you stand, what's next, the statistics), skills, sessions, the tutor's picture of
// you, books to read, the tutor's notes.
//
// Why a view of its own: the wiki is the learner's Wikipedia of what they know ("wiki should be like
// personal wikipedia based on my own knowledge (already stated many times), separate everything that
// is not wiki outside that Wiki top bar menu item", 2026-12-04). These tabs were wiki tabs, so the
// wiki read as a dashboard with articles in it. The top bar holds six views (docs/design.md), so
// this one took Stats' place (key 5) and Stats became a part of its Progress tab.
import { h, store, flatSkills, levelOf, lvChip, meter, fmtLevel, fmtDate, skillById, overall, LEVEL_NAMES, lvClass, relDays, navLink } from './util.js';
import { rich, legendEntries } from './rich.js';
import { plain } from './md.js';
import { roundState } from './rounds.js';
import { icon } from './icons.js';
import { app, go, hrefTo, learner, getJSON } from './app.js';
import { group, noteRow, NOTE_KIND, openDock, termEntry } from './panels.js';
import * as learnView from './learn.js';
import { messageNode } from './learn.js';
import { printPage, printButton, printOnly } from './print.js';
import { statsBody } from './stats.js';
import { RO } from './readonly.js';
import { t, tn, ts, LOCALE } from './i18n.js';
import { recapsByChapter } from './recaps.js';
import { notebookTabs } from './components.js';

export const routeAlways = true;
// (a component's tab goes after the one it names: web/js/components.js)
const OWN = [['cheatsheet', 'Cheat sheet', 'sheet'], ['recaps', 'Recaps', 'notes'], ['progress', 'Progress', 'progress'], ['skills', 'Skills', 'skills'], ['sessions', 'Sessions', 'sessions'], ['you', 'You', 'hole'], ['reading', 'Books', 'book'], ['notes', 'Tutor notes', 'compose']];
// (worked out when used: the components load on their own, before the app draws: components.js)
const tabs = () => notebookTabs.reduce((all, c) => { const i = all.findIndex(([id]) => id === c.after); all.splice(i < 0 ? all.length : i + 1, 0, [c.id, c.label, c.icon]); return all; }, OWN.slice());
const COMP = { get: id => notebookTabs.find(c => c.id === id), has: id => notebookTabs.some(c => c.id === id) };
const PARENT = { session: 'sessions' };
// the pages that were wiki tabs: wiki/<one of these> leads here (app.js route)
export const MOVED = new Set(['cheatsheet', 'you', 'sessions', 'session', 'notes', 'skills']);
// a read-only copy leaves out the tutor's picture of the learner and its notes, and the reading list
// (made from their own reading history), unless it was made with them (bin/learn readonly
// --learner): those tabs aren't in it
const LEFT_OUT = new Set(RO && !RO.learner ? ['you', 'notes', 'reading'] : []);
// a component's tab is there when it says so (the body's: a topic with an anatomy.json, not in a read-only copy)
const hidden = id => LEFT_OUT.has(id) || (COMP.has(id) && !COMP.get(id).shown(app.topic, RO));

export function render(center, _app, args) {
  let [page, arg] = args;
  const has = id => (P[id] || COMP.has(id)) && !hidden(id);
  if (!page || !has(page)) page = store.get('notebookTab', 'cheatsheet');
  if (!has(page)) page = 'cheatsheet';
  const cur = PARENT[page] || page;
  store.set('notebookTab', cur);
  const body = h('div', { class: 'view-body' });
  center.replaceChildren(h('div', { class: 'view notebook' },
    h('div', { class: 'view-bar tabbed' }, h('div', { class: 'tabs' }, ...tabs().filter(([id]) => !hidden(id)).map(([id, label, ic]) =>
      navLink(hrefTo('notebook', id), { class: 'tab' + (cur === id ? ' on' : ''), 'data-tab': id, onclick: () => go('notebook', id) }, icon(ic), t(label))))),
    body));
  (COMP.get(page)?.render || P[page])(body, arg);
}
// (a component's tab may update itself in place: the body's 3D view, turned by the learner, keeps its place)
export function onTopic(part) { const c = COMP.get(app.args[0] || store.get('notebookTab')); if (c?.refresh?.(part)) return; render(document.getElementById('center'), app, app.args); }
export function onLearner() { if (['you', 'progress', 'reading'].includes(app.args[0] || store.get('notebookTab', 'cheatsheet'))) onTopic(); }
const sheet = (...kids) => { const o = kids[0] && !kids[0].nodeType && typeof kids[0] === 'object' && !Array.isArray(kids[0]) ? kids.shift() : null; return h('div', { class: 'sheet' + (o?.class ? ' ' + o.class : '') }, ...kids); };
const printBtn = what => printButton(t('Print'), t('Print this {what}: on white whatever the theme, the page alone at full width, folded parts open, drawings at the step they show now', { what }), printPage, 'print-btn');
const more = (n, sep = '') => n > 0 ? sep + t('+{n} more', { n }) : '';

// a count of open notes of one kind, as a chip says it (NOTE_KIND stays English: wiki.js builds on its words)
function noteCount(k, c) {
  return k === 'review' ? tn(c, '{n} re-test', '{n} re-tests') : k === 'hole' ? tn(c, '{n} possible gap', '{n} possible gaps')
    : k === 'parked' ? tn(c, '{n} parked', '{n} parked') : k === 'misconception' ? tn(c, '{n} misconception', '{n} misconceptions')
    : k === 'question' ? tn(c, '{n} your question', '{n} your questions')
    : `${c} ${NOTE_KIND[k][0].toLowerCase()}${c > 1 ? 's' : ''}`;
}

let archiveOpen = false;   // (the archive stays open across redraws: a topic file changing redraws the tab)
const P = {
  cheatsheet(el) {
    // the page worth having on paper: it prints as it is (web/print.css), so there is one copy of the knowledge.
    // When it last changed is said, since a sheet behind the lessons is worth knowing about (the
    // tutor and the wiki job keep it current: docs/protocol.md, "The cheat sheet").
    const at = app.topic.cheatsheetAt;
    el.append(sheet(h('div', { class: 'actions' }, h('span', { class: 'muted small actions-note', text: t('The short reference for this topic: its key pictures, tables and formulas.') }),
      at ? h('span', { class: 'muted small cs-at', title: new Date(at).toLocaleString(LOCALE), text: t('updated {when}', { when: relDays(at) }) }) : null, printBtn(t('cheat sheet|print'))),
    h('div', { class: 'sheet-pad' }, rich(app.topic.cheatsheet || t('*No cheat sheet yet.*'), 'wiki-md hl-scope'))));
    const A = String(app.topic.cheatsheetArchive || '').trim();
    const L = legendEntries();
    if (L.length) el.append(sheet(group([icon('palette'), t('Colours in diagrams'), h('span', { class: 'count', text: String(L.length) }), h('span', { class: 'spacer' }), h('span', { class: 'group-note', text: t('one colour per thing, the same in every diagram and highlight') })]),
      h('div', { class: 'vlg-list hl-scope' }, ...L.map(x => { const g = x.term ? termEntry(x.term) : null; return h('div', { class: 'vlg-row', 'data-k': x.key },
        h('span', { class: 'vl-sw', style: { background: x.color } }), h('span', { text: x.label || x.key }),
        g ? navLink(hrefTo('wiki', 'term', g.term), { class: 'chip chip-btn', onclick: () => go('wiki', 'term', g.term) }, icon('book'), g.term) : h('span'),
        h('span', { class: 'vlg-key', title: t('key: {{text|key}} in messages, ctx.color(key) in drawings'), text: x.key })); }))));
    // What the sheet dropped once the learner held it well, kept within reach: "if I stop using the
    // system for some time old ones might become useful" (#247). Tutors move trimmed items to
    // cheatsheet-archive.md rather than delete them (docs/protocol.md, "The cheat sheet"). Folded,
    // and left out of the sheet's print; its own Print button puts it on paper alone.
    if (A) {
      const n = (A.match(/^##\s/gm) || []).length;
      const box = sheet({ class: 'cs-archive print-on-request' });
      box.append(h('details', { class: 'cs-archive-fold', ...(archiveOpen ? { open: '' } : {}), ontoggle: ev => { archiveOpen = ev.target.open; } },
        h('summary', { class: 'group-h' }, icon('sheet'), t('Archive'), n ? h('span', { class: 'count', text: String(n) }) : null,
          h('span', { class: 'group-note one-line', text: t('what the sheet dropped once you held it well, in case it is useful again') }), h('span', { class: 'spacer' }),
          printButton(t('Print'), t('Print the archive alone (the cheat sheet’s own Print leaves it out)'), ev => { ev.preventDefault(); ev.stopPropagation(); printOnly(box); }, 'cs-archive-print')),
        h('div', { class: 'sheet-pad' }, rich(A, 'wiki-md hl-scope'))));
      el.append(box);
    }
  },
  recaps(el) { recaps(el); },
  progress(el) { progress(el); },
  you(el) { you(el); },
  reading(el) { reading(el); },
  notes(el) {
    el.append(sheet(group(t('Tutor’s hand-over notes (progress.md)')),
      h('div', { class: 'sheet-pad' }, rich(app.topic.progress || '', 'wiki-md notes-md hl-scope', { terms: false }))));
    if (app.topic.log) el.append(sheet(group(t('Session log (log.md)')),
      h('div', { class: 'sheet-pad' }, rich(app.topic.log.replace(/^# .*\n/, ''), 'wiki-md notes-md log-md hl-scope', { terms: false }))));
  },
  skills(el) {
    const s0 = sheet(group(t('All skills, with what you covered')));
    for (const s of flatSkills(app.topic.meta.skills)) {
      const lv = levelOf(s.node);
      s0.append(h('div', { class: `wsk depth-${s.depth}` + (lv === 0 ? ' fog' : '') },
        h('div', { class: 'wsk-head' }, lvChip(lv),
          navLink(hrefTo('wiki', 'skill', s.id), { class: 'gl-name', onclick: () => go('wiki', 'skill', s.id) }, h('span', { class: 'sid', text: s.id }), s.name),
          meter(lv)),
        s.summary && s.depth > 0 ? rich(s.summary, 'wsk-sum hl-scope', { skills: [s.id] }) : null));
    }
    el.append(s0);
  },
  sessions(el) {
    const days = new Map();
    for (const e of app.topic.journal) { if (e._meta || e._held) continue; const d = e.ts.slice(0, 10); if (!days.has(d)) days.set(d, []); days.get(d).push(e); }
    const list = h('div', { class: 'sess-list' });
    for (const [d, es] of [...days].reverse()) {
      const tutor = es.filter(e => e.role === 'tutor' && e.kind === 'message');
      const user = es.filter(e => e.role === 'user');
      const grades = [...app.d.grades.values()].filter(g => g.ts.slice(0, 10) === d && !g._meta);   // as they stand: a changed grade counts once
      const lv = es.filter(e => e.kind === 'level');
      const heads = [...new Set(tutor.flatMap(e => (e.text.match(/^#{1,3} +(.+)$/gm) || []).map(x => x.replace(/^#+ +/, '').replace(/[*_`]/g, ''))))];
      const skills = [...new Set(es.flatMap(e => e._skills || []))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      list.append(navLink(hrefTo('notebook', 'session', d), { class: 'sess', onclick: () => go('notebook', 'session', d) },
        h('div', { class: 'sess-date' }, h('b', { text: fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' }) }), es.some(e => e.imported) ? h('span', { class: 'imported-tag', text: t('terminal') }) : null),
        h('div', { class: 'sess-heads', text: heads.length ? heads.slice(0, 6).join(' · ') + more(heads.length - 6, ' · ') : plain(tutor[0]?.text || '', 160) }),
        h('div', { class: 'sess-stats', text: [tn(tutor.length, '{n} tutor messages', '{n} tutor messages'), tn(user.length, '{n} yours', '{n} yours'), grades.length ? t('{a}/{b} checks correct', { a: grades.filter(g => g.verdict === 'correct').length, b: grades.length }) : '', lv.length ? tn(lv.length, '{n} level change', '{n} level changes') : ''].filter(Boolean).join(' · ') }),
        skills.length ? h('div', { class: 'chips' }, ...skills.slice(0, 14).map(s => { const sk = skillById(app.topic.meta, s); return h('span', { class: 'chip chip-skill l' + Math.round(sk ? levelOf(sk.node) : 0), text: s, title: sk?.name || '' }); }),
          skills.length > 14 ? h('span', { class: 'muted small', text: more(skills.length - 14) }) : null) : null));
    }
    el.append(sheet(group([t('Sessions'), h('span', { class: 'count', text: String(days.size) }), h('span', { class: 'spacer' }), h('span', { class: 'group-note', text: t('open one to re-read it in full') })]), list));
  },
  session(el, d) {
    const all = app.topic.journal.filter(e => e.ts.slice(0, 10) === d && (e.text || e.kind === 'level') && !e._held);   // (not a review question still held back: journal.js queueState)
    const es = all.filter(e => !e._meta), appTalk = all.length - es.length;   // app talk: not part of the lesson
    const days = [...new Set(app.topic.journal.filter(e => !e._meta).map(e => e.ts.slice(0, 10)))];
    const i = days.indexOf(d);
    const th = h('div', { class: 'thread reader' });
    for (const e of es) {
      if (e.kind === 'session') th.append(h('div', { class: 'divider session' }, h('span', { text: ts(e.text) })));
      else if (e.kind === 'level') th.append(h('div', { class: 'sysline', text: `${e.skill}: ${e.from} → ${e.to} · ${e.reason || ''}` }));
      else th.append(messageNode(e, { compact: true }));
    }
    if (appTalk) th.append(h('div', { class: 'empty-row', text: tn(appTalk, '{n} message about the app not shown here (they’re in the conversation, dimmed).', '{n} messages about the app not shown here (they’re in the conversation, dimmed).') }));
    el.append(sheet(
      h('div', { class: 'actions' },
        navLink(hrefTo('notebook', 'sessions'), { class: 'btn btn-small', onclick: () => go('notebook', 'sessions') }, icon('back'), t('All sessions')),
        h('b', { class: 'reader-title', text: fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) }),
        i > 0 ? navLink(hrefTo('notebook', 'session', days[i - 1]), { class: 'btn btn-small', onclick: () => go('notebook', 'session', days[i - 1]) }, t('‹ Earlier day')) : null,
        i < days.length - 1 ? navLink(hrefTo('notebook', 'session', days[i + 1]), { class: 'btn btn-small', onclick: () => go('notebook', 'session', days[i + 1]) }, t('Later day ›')) : null),
      th));
  },
};

// ---------------------------------------------------------------- Recaps: the complete picture of each chapter
// Every :::recap the tutor gave, by chapter, newest first (web/js/recaps.js derives them from the
// journal, so nothing keeps this list by hand). The learner asked for "a complete picture somewhere"
// of each system, given each time a piece completes it (#210): this is where they find them again.
// The newest recap of a chapter is shown whole (it is the picture as it stands); older ones fold.
// A chapter taught since its last recap, or never recapped, offers to ask the tutor for one.
const RECAP_ACTION = c => `recap ${c.id} (${c.name}): the whole chapter so far in one recap, linking the earlier explanations`;
function recaps(el) {
  const { chapters } = recapsByChapter(app.topic.journal, app.topic.meta.skills, { skillsOf: e => e._skills || e.skills || [], skip: e => e._meta || e._held });
  const done = chapters.filter(c => c.recaps.length), none = chapters.filter(c => !c.recaps.length);
  const askBtn = c => learnView.tutorButton({ icon: 'notes', label: t('Recap this chapter'), title: t('Ask the tutor for a recap of everything this chapter has covered so far, in one block'), text: RECAP_ACTION(c) });
  // (shown whole, a recap without a title of its own needs none: its first line, the title made for it, is right below)
  const head = (r, open) => [h('b', { class: 'rc-date', text: fmtDate(r.ts.slice(0, 10), { month: 'short', day: 'numeric' }) }), h('span', { class: 'rc-title', text: open && !r.titled ? '' : r.title || t('Recap'), title: r.title || '' }),
    navLink(hrefTo('learn', 'm', r.id), { class: 'linkish small rc-from', title: t('Open the message it was in'), onclick: ev => { ev.preventDefault(); ev.stopPropagation(); openDock('msg', r.id); } }, icon('link'), t('in the lesson'))];
  const item = (r, open, c) => open
    ? h('div', { class: 'rc-item rc-open' }, h('div', { class: 'rc-head' }, ...head(r, true)), h('div', { class: 'rc-body' }, rich(r.body, 'wiki-md hl-scope', { skills: [c.id] })))
    : h('details', { class: 'rc-item' }, h('summary', { class: 'rc-head' }, ...head(r)), h('div', { class: 'rc-body' }, rich(r.body, 'wiki-md hl-scope', { skills: [c.id] })));
  el.append(sheet(h('div', { class: 'actions' }, h('span', { class: 'muted small actions-note', text: t('Every recap the tutor gave, by chapter: the whole picture as it stood, newest first.') }), done.length ? printBtn(t('recaps|print')) : null)));
  for (const c of done) {
    const since = c.since.n ? tn(c.since.n, '{n} lesson since the last recap', '{n} lessons since the last recap') : t('nothing taught since the last recap');
    el.append(sheet({ class: 'rc-chapter' }, group([icon('notes'), h('span', { class: 'sid', text: c.id }), h('span', { class: 'rc-chname', text: c.name, title: c.name }), h('span', { class: 'count', text: String(c.recaps.length) }), h('span', { class: 'spacer' }),
      h('span', { class: 'group-note one-line', text: since, title: since }), c.since.n ? askBtn(c) : null]),
    ...c.recaps.map((r, i) => item(r, i === 0, c))));
  }
  if (!chapters.length) el.append(sheet(h('div', { class: 'empty-row', text: t('No lessons yet: recaps appear here as the tutor gives them.') })));
  else if (none.length) el.append(sheet({ class: 'rc-none' }, group([t('Chapters with no recap yet'), h('span', { class: 'count', text: String(none.length) })]),
    h('div', { class: 'ov-list' }, ...none.map(c => h('div', { class: 'ov-row rc-row' }, h('span', { class: 'sid', text: c.id }), h('span', { class: 'ov-name', text: c.name, title: c.name }),
      h('span', { class: 'muted small', text: tn(c.lessons, '{n} lesson', '{n} lessons') }), askBtn(c))))));
}

// ---------------------------------------------------------------- Books: what to read next
// learner/reading.md, kept by the maintenance run (docs/jobs/maintain.md) from what the lessons show
// and the learner's own reading history (#209: "a page they can open; maintenance adds/updates
// entries"). Plain markdown, one "## " section per topic and one for the rest (docs/formats.md); the
// open topic's section comes first, and an entry added in the last two weeks says "new".
const NEW_DAYS = 14;
async function reading(el) {
  const box = h('div');
  el.append(box);
  let l;
  try { l = await learner(); } catch (e) { box.append(h('div', { class: 'error', text: t('Could not load the learner files: ') + ts(e.message) })); return; }
  const text = String(l.reading || '').replace(/^# [^\n]*\n/, '');
  const at = l.readingAt;
  box.append(sheet(h('div', { class: 'actions' }, h('span', { class: 'muted small actions-note', text: t('Books for you, on your topics and beyond, picked from your lessons and your reading. The maintenance run keeps the list current.') }),
    at ? h('span', { class: 'muted small cs-at', title: new Date(at).toLocaleString(LOCALE), text: t('updated {when}', { when: relDays(at) }) }) : null)));
  const old = String(l.readingArchive || '').replace(/^# [^\n]*\n/, '').trim();
  if (!text.trim()) box.append(sheet(h('div', { class: 'empty-row', text: t('No reading list yet. The next maintenance run writes one (learner/reading.md).') })));
  else {
    // the sections, the open topic's first (its heading is the topic's title or slug)
    const parts = text.split(/^(?=## )/m), lead = parts[0].startsWith('## ') ? '' : parts.shift();
    const mine = x => { const hd = (x.match(/^## +(.*)/) || [])[1]?.trim().toLowerCase() || ''; return hd === String(app.topic.meta.title || '').trim().toLowerCase() || hd === app.topic.slug; };
    const ordered = [...parts.filter(mine), ...parts.filter(x => !mine(x))];
    const md = rich([lead.trim(), ...ordered].filter(Boolean).join('\n\n'), 'wiki-md reading-md', { terms: false });
    const today = Date.now();
    for (const li of md.querySelectorAll('li')) {
      const own = [...li.childNodes].filter(n => !/^(UL|OL)$/.test(n.nodeName)).map(n => n.textContent).join(' ');   // (not a nested item's)
      const d = own.match(/\badded (\d{4}-\d{2}-\d{2})\b/);
      if (d && today - Date.parse(d[1]) < NEW_DAYS * 86400e3) { li.classList.add('rd-new'); (li.querySelector(':scope > p') || li).prepend(h('span', { class: 'chip rd-new-chip', text: t('new') })); }
    }
    quietDates(md);
    box.append(sheet(h('div', { class: 'sheet-pad' }, md)));
  }
  // Books taken off the list, kept (#275: "so I don't have to worry about some disappearing"):
  // learner/reading-archive.md, the latest first (app/readinglist.js moves there whatever an edit
  // dropped). Folded under the list, with how many, like the cheat sheet's archive.
  if (old) {
    const md = rich(old, 'wiki-md reading-md reading-old', { terms: false }), n = md.querySelectorAll('.reading-old > ul > li, .reading-old > ol > li').length;
    quietDates(md);
    box.append(sheet({ class: 'rd-archive' }, h('details', { class: 'cs-archive-fold', ...(readingOldOpen ? { open: '' } : {}), ontoggle: ev => { readingOldOpen = ev.target.open; } },
      h('summary', { class: 'group-h' }, icon('book'), t('Previously recommended'), n ? h('span', { class: 'count', text: String(n) }) : null,
        h('span', { class: 'group-note one-line', text: t('books once on the list and taken off it, kept here in case you still want them') })),
      h('div', { class: 'sheet-pad' }, md))));
  }
}
let readingOldOpen = false;   // (stays open across redraws: the file changing redraws the tab)
// "· added 2026-12-10", "· removed 2026-12-18 (from …)" are bookkeeping: said quietly
// (and in the learner's language: the file keeps the English words the app matches, the tab shows theirs)
const says = d => d.replace(/\b(added|removed)\b/g, w => t(`${w}|book`)).replace(/\(from "/g, `(${t('from|book')} "`);
function quietDates(md) {
  const DATE = /(?:\s*·?\s*(?:added|removed) \d{4}-\d{2}-\d{2}\b(?: \(from "[^"\n]*"\))?)+/, hits = [], walk = document.createTreeWalker(md, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) if (DATE.test(n.textContent) && n.parentElement.closest('li')) hits.push(n);
  for (const n of hits) { let cur = n; for (let m; cur && (m = cur.textContent.match(DATE));) { const mid = cur.splitText(m.index), after = mid.splitText(m[0].length); mid.replaceWith(h('span', { class: 'rd-added', text: says(m[0]) })); cur = after; } }
}

// ---------------------------------------------------------------- Progress: where you stand, what's next, the numbers
const leaves = () => flatSkills(app.topic.meta.skills).filter(s => !s.children?.length);
// next up: unfinished skills whose needs are at level 2+, focus branch first; in a round (rounds.js),
// unfinished means below the round's level
function nextUp(n = 5) {
  const m = app.topic.meta, r = roundState(m), target = r && !r.done ? r.level : m.target || 4;
  const focusBranch = m.focus ? String(m.focus).split('.')[0] : null;
  const ready = s => (s.needs || []).every(id => { const f = (m.foundations || []).find(x => x.id === id); const k = f ? null : skillById(m, id); return f ? (f.level ?? 0) >= 2 : k ? levelOf(k.node) >= 2 : true; });
  return leaves().filter(s => (s.level || 0) < Math.min(target, 3) && s.id !== m.focus && ready(s))
    .sort((a, b) => (String(b.id).split('.')[0] === focusBranch) - (String(a.id).split('.')[0] === focusBranch) || (b.level || 0) - (a.level || 0) || a.id.localeCompare(b.id, undefined, { numeric: true }))
    .slice(0, n);
}
function skillLine(s, extra) {
  const lv = levelOf(s.node || s);
  return navLink(hrefTo('wiki', 'skill', s.id), { class: 'ov-row', onclick: () => openDock('skill', s.id) }, lvChip(lv), h('span', { class: 'sid', text: s.id }), h('span', { class: 'ov-name', text: s.name, title: s.name }), extra || null);
}
// a list that shows only its first few says so, and its last row leads to all of them
const allRow = (label, to, ic) => navLink(hrefTo(...to), { class: 'ov-row ov-all', onclick: () => go(...to) }, icon(ic), h('span', { class: 'ov-name', text: label }), h('span', { class: 'muted', text: '›' }));

function progress(el) {
  const m = app.topic.meta, ov = overall(m), J = app.topic.journal.filter(e => !e._meta), rnd = roundState(m);
  const focus = m.focus ? skillById(m, m.focus) : null;
  const notes = (app.topic.notes?.items || []).filter(n => n.status === 'open');
  const today = new Date().toISOString().slice(0, 10);
  const due = notes.filter(n => n.kind === 'review' && (!n.due || n.due <= today));
  el.append(sheet(h('div', { class: 'group' }, h('div', { class: 'group-h' }, icon('progress'), m.title),
    h('div', { class: 'group-b ov-head' },
      h('div', { class: 'ov-big ' + lvClass(ov) }, h('b', { text: fmtLevel(Math.round(ov * 10) / 10) }), h('small', { text: ' / 5' }), h('div', { class: 'muted small', text: LEVEL_NAMES[Math.round(ov)] })),
      h('div', { class: 'ov-goal' },
        meter(ov, m.target, 'big', rnd?.level),
        m.goal ? h('p', {}, h('span', { class: 'muted', text: t('Your goal: ') }), [m.goal, m.why].filter(Boolean).join(' · ')) : null,
        h('p', { class: 'muted small', text: [tn(leaves().length, '{n} skills', '{n} skills'), t('{n} at target', { n: leaves().filter(s => (s.level || 0) >= (m.target || 4)).length }), rnd && !rnd.final ? t('{n} at {level} (round {round})', { n: rnd.there, level: rnd.level, round: rnd.n }) : '', tn(app.topic.glossary.length, '{n} terms', '{n} terms'), tn(new Set(J.map(e => e.ts.slice(0, 10))).size, '{n} days of sessions', '{n} days of sessions')].filter(Boolean).join(' · ') }))))));
  const grid = h('div', { class: 'ov-grid' });
  el.append(sheet(grid));
  const nx = nextUp();
  // the round (rounds.js): how far, and once it is done, the next one offered
  const roundRow = !rnd ? null : rnd.done && !rnd.final
    ? h('div', { class: 'group-b round-done' }, h('b', { text: t('Round {n} is done: ', { n: rnd.n }) }), h('span', { text: t('every skill is at {level} or above. ', { level: rnd.level }) }),
      learnView.tutorButton({ icon: 'down', label: t('Go deeper: round {n}', { n: rnd.n + 1 }), title: t('Ask the tutor to start round {n}: every skill to level {level} ({name})', { n: rnd.n + 1, level: rnd.level + 1, name: LEVEL_NAMES[rnd.level + 1] }),
        text: `next round: start round ${rnd.n + 1}, every skill to level ${rnd.level + 1}` }))
    : h('div', { class: 'group-b muted small', text: rnd.done ? t('The last round is done: every skill is at the target, {level}.', { level: rnd.level })
      : (rnd.final ? t('Round {n}, the last: every skill to {level} ({name}) before any goes deeper', { n: rnd.n, level: rnd.level, name: LEVEL_NAMES[rnd.level] }) : t('Round {n}: every skill to {level} ({name}) before any goes deeper', { n: rnd.n, level: rnd.level, name: LEVEL_NAMES[rnd.level] })) + ' · ' + t('{there} of {total} there', { there: rnd.there, total: rnd.total }) });
  grid.append(group([icon('learn'), t('Now and next')], h('div', { class: 'ov-list' }, roundRow,
    focus ? skillLine(focus, h('span', { class: 'focus-tag', text: t('now') })) : h('div', { class: 'empty-row', text: t('No focus set yet.') }),
    ...nx.map(s => skillLine(s, h('span', { class: 'muted small', text: t('ready') }))),
    h('div', { class: 'group-b' }, navLink(hrefTo('tree'), { class: 'btn btn-small', onclick: () => go('tree') }, icon('tree'), t('Skill tree'))))));
  const counts = Object.keys(NOTE_KIND).map(k => [k, notes.filter(n => n.kind === k).length]).filter(([, c]) => c);
  if (!LEFT_OUT.has('you')) grid.append(group([icon('hole'), t('The tutor’s picture of you')], h('div', { class: 'ov-list' },
    due.length ? h('div', { class: 'group-b' }, h('b', { text: tn(due.length, '{n} re-test due. ', '{n} re-tests due. ') }), h('span', { class: 'muted', text: t('The tutor slips these in; you can also ask: ') }),
      learnView.tutorButton({ icon: 'quiz', label: t('Quiz me'), title: t('Ask the tutor for a review question from the due list'), text: 'give me a spaced-review question from the due list' })) : null,
    counts.length ? h('div', { class: 'group-b chips' }, ...counts.map(([k, c]) => h('span', { class: `chip note-chip note-${k}`, text: noteCount(k, c) }))) : h('div', { class: 'empty-row', text: t('No open notes.') }),
    h('div', { class: 'group-b' }, navLink(hrefTo('notebook', 'you'), { class: 'btn btn-small', onclick: () => go('notebook', 'you') }, icon('hole'), t('Open “You”'))))));
  const allDays = [...new Set(J.map(e => e.ts.slice(0, 10)))].reverse(), days = allDays.slice(0, 4);
  grid.append(group([icon('sessions'), t('Recent sessions')], h('div', { class: 'ov-list' }, ...days.map(d => {
    const es = J.filter(e => e.ts.slice(0, 10) === d);
    const heads = [...new Set(es.filter(e => e.role === 'tutor' && e.kind === 'message').flatMap(e => (e.text.match(/^#{1,3} +(.+)$/gm) || []).map(x => x.replace(/^#+ +/, '').replace(/[*_`]/g, ''))))].slice(0, 3);
    const sk = [...new Set(es.flatMap(e => e._skills || []))].slice(0, 6);
    return navLink(hrefTo('notebook', 'session', d), { class: 'ov-row', onclick: () => go('notebook', 'session', d) }, h('b', { class: 'ov-date', text: fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' }) }),
      // (no headings that day: the skills it was about, by name; a bare "1, 4.2" said nothing)
      h('span', { class: 'ov-name', text: heads.join(' · ') || sk.map(id => { const s = skillById(m, id); return s ? `${id} ${s.name}` : id; }).join(' · ') || tn(es.length, '{n} entries', '{n} entries') }));
  }), !days.length ? h('div', { class: 'empty-row', text: t('No sessions yet.') }) : null,
    allDays.length > days.length ? allRow(t('All {n} days of sessions', { n: allDays.length }), ['notebook', 'sessions'], 'sessions') : null)));
  if (m.foundations?.length) grid.append(group([icon('tree'), t('Foundations this topic builds on')], h('div', { class: 'ov-list' }, ...m.foundations.map(f =>
    navLink(hrefTo('tree', f.id), { class: 'ov-row', title: f.why || '', onclick: () => go('tree', f.id) }, lvChip(f.level ?? 0), h('span', { class: 'ov-name', text: f.name }), (f.level ?? 0) < 2 ? h('span', { class: 'chip chip-weak', text: t('shaky') }) : null)))));
  const st = sheet(group([icon('stats'), t('Statistics')]));
  statsBody(st);
  el.append(st);
}

// ---------------------------------------------------------------- "You": the learner model
async function you(el) {
  const L0 = h('div');
  const notes = (app.topic.notes?.items || []).filter(n => n.kind !== 'question');   // the learner's questions have their own page (Questions)
  const open = notes.filter(n => n.status === 'open'), done = notes.filter(n => n.status !== 'open').reverse();
  const s0 = sheet(group([t('What the tutor has noticed'), h('span', { class: 'count', text: String(open.length) }), h('span', { class: 'spacer' }),
    h('span', { class: 'group-note', text: t('kept so nothing gets lost, without derailing the lesson') })]));
  // the tutor's own errors found after the lesson (a note naming the messages to put right, #14): said as the
  // tutor's, not under the learner's misconceptions, which a child reads as theirs
  const putRight = n => !!(n.corrects?.length || n.inLesson), fix = open.filter(putRight);   // (app/store.js isPutRight)
  if (fix.length) s0.append(h('div', { class: 'notes-sec' }, h('div', { class: 'gl-letter', text: t("The tutor's own mistakes, to put right") }), h('div', { class: 'notes-list' }, ...fix.map(noteRow))));
  for (const k of Object.keys(NOTE_KIND)) {
    const items = open.filter(n => n.kind === k && !putRight(n));
    if (!items.length) continue;
    s0.append(h('div', { class: 'notes-sec' }, h('div', { class: 'gl-letter', text: { review: t('To re-test (spaced review)'), hole: t('Possible gaps (probed when relevant)'), parked: t('Put off for later'), misconception: t('Misconceptions being worked on') }[k] }),
      h('div', { class: 'notes-list' }, ...items.map(noteRow))));
  }
  if (!open.length) s0.append(h('div', { class: 'empty-row', text: t('No open notes for this topic.') }));
  if (done.length) s0.append(h('details', { class: 'notes-done' }, h('summary', { text: t('Settled ({n})', { n: done.length }) }), h('div', { class: 'notes-list' }, ...done.map(noteRow))));
  el.append(s0);
  const L = h('div');
  el.prepend(L0);
  el.append(L);
  try {
    const l = await learner();
    L0.replaceChildren(instructionsSheet(l.instructions || ''));
    // the profile without its title and without "In my own words" (shown above, editable)
    const strip = t => String(t || '').replace(/^# [^\n]*\n[\s\S]*?(?=^## )/m, '').replace(/^## In my own words[^\n]*\n[\s\S]*?(?=^## |(?![\s\S]))/m, '');
    L.append(sheet(group([t('Across all your topics'), h('span', { class: 'spacer' }), h('span', { class: 'group-note', text: t('learner/knowledge.md: kept by the tutors and the reviewer') })]),
      h('div', { class: 'sheet-pad' }, rich(strip(l.knowledge) || t('*Nothing yet.*'), 'wiki-md hl-scope', { terms: false }))));
    L.append(sheet(group([t('How you like to learn'), h('span', { class: 'spacer' }), h('span', { class: 'group-note', text: t('learner/profile.md: every tutor reads this; edit it freely') })]),
      h('div', { class: 'sheet-pad' }, rich(strip(l.profile) || t('*Empty.*'), 'wiki-md hl-scope', { terms: false }))));
  } catch (e) { L.append(h('div', { class: 'error', text: t('Could not load the learner files: ') + ts(e.message) })); }
  el.append(pillSheet(app.topic.slug));
}

// Your instructions to every tutor (learner/profile.md, "In my own words"): shown here with the
// rest of the learner model; edited on the Tell page (toolbar), so there's one editor.
function instructionsSheet(text) {
  return sheet(group([t('Your instructions to every tutor'), h('span', { class: 'spacer' }),
    h('button', { class: 'btn btn-small writes', id: 'instrEdit', onclick: () => go('system', 'instructions') }, icon('compose'), t('Edit'))]),
  h('div', { class: 'sheet-pad instr' }, text ? rich(text, 'wiki-md', { terms: false })
    : h('p', { class: 'muted', text: RO ? t('None.') : t('None yet: tell the tutors how to work with you (Edit).') })));
}

// The knowledge pill: what you know in this topic as one portable file (app/pill.js), for seeding
// another tutor or system. Generated on demand from the levels, summaries and notes, so it's current.
function pillSheet(slug) {
  const body = h('div', { class: 'sheet-pad pill-body' });
  const note = h('span', { class: 'group-note pill-note' });
  let text = null;
  const load = async () => { if (text == null) text = (await getJSON('/api/pill/' + slug)).text; return text; };
  const copy = h('button', { class: 'btn btn-small', id: 'pillCopy', onclick: async () => {
    try { await navigator.clipboard.writeText(await load()); note.textContent = t('Copied'); } catch (e) { note.textContent = t('Could not copy: ') + ts(e.message); }
    setTimeout(() => { note.textContent = ''; }, 2500);
  } }, icon('page'), t('Copy'));
  const show = h('button', { class: 'btn btn-small', id: 'pillShow', onclick: async () => {
    if (body.childElementCount) { body.replaceChildren(); show.lastChild.textContent = t('Show'); return; }
    try { body.append(h('div', { class: 'pill-text' }, rich(await load(), 'wiki-md', { terms: false }))); show.lastChild.textContent = t('Hide'); } catch (e) { body.append(h('div', { class: 'error', text: ts(e.message) })); }
  } }, icon('book'), h('span', { text: t('Show') }));
  return sheet(group([t('Your knowledge pill'), h('span', { class: 'spacer' }), note, copy, show]),
    h('div', { class: 'sheet-pad pill-desc' }, h('p', { class: 'muted' }, t('Where you stand in this topic, as one short markdown file: skills by level, foundations, what was corrected recently, your background and how you learn. Attach it to any chat or agent so it talks to you at the right level. Made fresh from your data each time; '),
      h('code', { text: 'bin/learn pill --all' }), t(' saves every topic’s to '), h('code', { text: 'learner/pills/' }), '.')),
    body);
}
