// Wiki: the learner's Wikipedia of what they know: the main page, the pages (chapter and term
// pages), the glossary, and a page per term and per skill, all read here in the middle. What is
// about the learning rather than the knowledge (cheat sheet, progress, sessions, the learner
// model, tutor notes) is in the Notebook (notebook.js); the learner asked for the split, 2026-12-04.
import { h, flatSkills, levelOf, lvChip, meter, fmtDate, skillById, navLink, store } from './util.js';
import { rich } from './rich.js';
import { plain, md } from './md.js';
import { icon } from './icons.js';
import { app, go, hrefTo } from './app.js';
import { termPanel, skillPanel, occurrences, group, sortedGlossary, filteredGlossary, sortToggle, roleToggle, termLv, ctxMark, isContext, nativeName, nameRows, othersToggle, courseTag, hasPage, ensureOthers, otherEntries, untaughtMark, showBlock, starBtn, noMatch, starredEntries, placeButtons } from './panels.js';
import { pageForTerm } from './terms.js';
import { questionsPage } from './questions.js';
import { printPage, printButton } from './print.js';
import { t, tn } from './i18n.js';

export const routeAlways = true;
const TABS = [['home', t('Main page'), 'wiki'], ['pages', t('Pages'), 'page'], ['glossary', t('Glossary'), 'book']];
const PARENT = { term: 'glossary', skill: 'home', page: 'pages' };

export function render(center, _app, args) {
  const [page = 'home', arg, block] = args;
  const cur = PARENT[page] || page;
  const body = h('div', { class: 'view-body' });
  center.replaceChildren(h('div', { class: 'view' },
    h('div', { class: 'view-bar tabbed' }, h('div', { class: 'tabs' }, ...TABS.map(([id, label, ic]) =>
      navLink(hrefTo('wiki', id), { class: 'tab' + (cur === id ? ' on' : ''), onclick: () => go('wiki', id) }, icon(ic), label)))),
    body));
  (P[page] || P.home)(body, arg);
  // #/<topic>/wiki/page/<name>/<block>: one table or figure of the page (a msg:#table link of the page
  // opened in a new tab: md.js refHref, app.js blockHref), led to as a click on that link does
  if (block && (page === 'page' || page === 'term')) requestAnimationFrame(() => showBlock(body.querySelector(page === 'page' ? '.page-md' : '.term-md'), block));
}
export function onTopic() { render(document.getElementById('center'), app, app.args.slice(0, 2)); }   // (the block of an address is led to once: a live update doesn't move the page to it again)
export function onLearner() {}
const sheet = (...kids) => { const o = kids[0] && !kids[0].nodeType && typeof kids[0] === 'object' && !Array.isArray(kids[0]) ? kids.shift() : null; return h('div', { class: 'sheet' + (o?.class ? ' ' + o.class : '') }, ...kids); };
const RESTART = t('Restart the server (bin/learn) to load this topic’s pages.');
// skills a page links to (skill:ID), in order of first mention
export function pageSkills(text) { return [...new Set([...String(text).matchAll(/\]\(skill:([^)\s]+)\)/g)].map(m => m[1]))]; }
function pageSummary(text) {
  const para = String(text).replace(/^#.*$/m, '').split(/\n\s*\n/).map(s => s.trim()).find(s => s && !/^(```|:::|#|\$\$)/.test(s));
  return plain(para || '', 220);
}
// term pages (terms/<name>.md) with their glossary entries, most recently updated first
function termPages() {
  const G = app.topic.glossary;
  return (app.topic.termPages || []).map(p => ({ p, t: G.find(g => pageForTerm(g, [p])) || null }))
    .sort((a, b) => b.p.mtime.localeCompare(a.p.mtime));
}
// a term's page: this course's, or (a term of another course) that course's
const termHref = t => t.from ? `#/${t.from.slug}/wiki/term/${encodeURIComponent(t.term)}` : hrefTo('wiki', 'term', t.term);
function skillChip(id) {
  const sk = skillById(app.topic.meta, id);
  // (in a page row, itself a link: stopPropagation, or the row's own click opened the page after the skill; a
  // Ctrl/⌘ or middle click opens the chip's address, the innermost link's)
  return navLink(hrefTo('wiki', 'skill', id), { class: 'chip chip-skill chip-btn l' + Math.round(sk ? levelOf(sk.node) : 0), text: id, title: sk?.name || t('unknown skill'), onclick: e => { e.stopPropagation(); go('wiki', 'skill', id); } });
}

// (wiki.js prints only a page: the whole tooltip is one key, so a language can word it as a sentence)
const printBtn = () => printButton(t('Print'), t('Print this page: on white whatever the theme, the page alone at full width, folded parts open, drawings at the step they show now'), printPage, 'print-btn');
const P = {
  home(el) { overview(el); },
  questions(el) { questionsPage(el); },   // web/js/questions.js: the learner's questions, kept and generated
  pages(el) {
    const pages = app.topic.pages && listedPages();   // (the lead, pages/index.md, is the main page's own text)
    const list = h('div', { class: 'page-list' });
    for (const pg of pages || []) {
      list.append(navLink(hrefTo('wiki', 'page', pg.name), { class: 'page-row', onclick: () => go('wiki', 'page', pg.name) },
        h('div', { class: 'page-title' }, icon('page'), h('b', { text: pg.title })),
        h('div', { class: 'page-sum', text: pageSummary(pg.text) }),
        h('div', { class: 'chips' }, ...pageSkills(pg.text).map(skillChip), h('span', { class: 'muted small', text: `pages/${pg.name}.md` }))));
    }
    if (!pages?.length) list.append(h('div', { class: 'empty-row', text: pages ? t('No pages yet. The tutor can add standing reference pages as topics/<slug>/pages/<name>.md.') : RESTART }));
    el.append(sheet(group([t('Pages'), h('span', { class: 'count', text: String(pages?.length || 0) }), h('span', { class: 'spacer' }), h('span', { class: 'group-note', text: t('standing reference pages, with live diagrams') })]), list));
    const tp = termPages();
    const tl = h('div', { class: 'page-list term-pages' }), count = h('span', { class: 'count' });
    // (a link to the term's page; a page with no term to open stays a button)
    const row = (g, title, at, sum, open, missing = false) => (missing ? (a, ...k) => h('button', a, ...k) : (a, ...k) => navLink(termHref(g), a, ...k))(
      { class: 'page-row' + (missing ? ' missing' : '') + (g?.from ? ' gl-other' : ''), title: g?.from ? t('Open it in {course}’s wiki', { course: g.from.title }) : '', onclick: open },
      h('div', { class: 'page-title' }, icon('book'), h('b', { text: title }), g?.full ? h('span', { class: 'gl-full-line' }, h('span', { html: md(g.full, { inline: true }) })) : null,
        g ? courseTag(g) : null, h('span', { class: 'spacer' }), h('span', { class: 'muted small', text: at })),
      h('div', { class: 'page-sum', text: sum }));
    // (the "Other courses" switch, one setting with the glossaries': their term pages follow this
    // course's, newest first, each labelled with its course and opening there)
    const drawTerms = () => {
      tl.replaceChildren();
      for (const { p, t: g } of tp) tl.append(row(g, g ? g.term : p.name, g ? fmtDate(p.mtime.slice(0, 10)) : t('no glossary term with this name'), pageSummary(p.text), () => g && go('wiki', 'term', g.term), !g));
      if (!tp.length) tl.append(h('div', { class: 'empty-row', text: app.topic.termPages ? t('No term pages yet. A glossary term gets its own page (terms/<name>.md) once there’s more to say than its definition.') : RESTART }));
      const theirs = otherEntries().filter(t => t.page).sort((a, b) => String(b.pageAt || '').localeCompare(String(a.pageAt || '')));
      if (theirs.length) tl.append(h('div', { class: 'gl-letter', text: t('Other courses') }),
        ...theirs.map(t => row(t, t.term, t.pageAt ? fmtDate(t.pageAt.slice(0, 10)) : '', plain(t.pageLead || t.short || '', 220), () => { location.hash = `#/${t.from.slug}/wiki/term/${encodeURIComponent(t.term)}`; })));
      count.textContent = String(tp.length + theirs.length);
    };
    drawTerms();
    el.append(sheet(group([t('Term pages'), count, othersToggle(drawTerms), h('span', { class: 'spacer' }), h('span', { class: 'group-note', text: t('what you know about a term, gathered on one page; newest first') })]), tl));
    ensureOthers(drawTerms);
  },
  page(el, name) {
    const pg = (app.topic.pages || []).find(p => p.name === name);
    const bar = h('div', { class: 'actions' },
      navLink(hrefTo('wiki', 'pages'), { class: 'btn btn-small', onclick: () => go('wiki', 'pages') }, icon('back'), t('All pages')),
      pg ? h('div', { class: 'chips' }, ...pageSkills(pg.text).map(skillChip)) : null, ...(pg ? placeButtons('page', pg) : []), pg ? printBtn() : null);
    if (!pg) { el.append(sheet(bar, h('div', { class: 'empty-row', text: app.topic.pages ? t('No page "{name}" in this topic.', { name }) : RESTART }))); return; }
    el.append(sheet(bar, h('div', { class: 'sheet-pad' }, rich(pg.text, 'wiki-md page-md hl-scope'))));
  },
  glossary(el) {
    const q = h('input', { class: 'input', type: 'search', placeholder: tn(app.topic.glossary.length, 'Filter {n} terms…', 'Filter {n} terms…') });
    const list = h('div');
    const draw = () => {
      const items = filteredGlossary(q.value, { role: true });
      // (the loop below names its term `t`: the texts it needs are made here)
      const ownPage = t('Has its own page'), msgs = n => t('{n} msg', { n }), openIn = course => t('Open it in {course}’s wiki', { course });
      let section = null;
      list.replaceChildren();
      for (const { t, section: S } of items) {
        if (S !== section) { section = S; list.append(h('div', { class: 'gl-letter', text: S })); }
        const sk = !t.from && t.skill ? skillById(app.topic.meta, t.skill) : null;
        const n = t.from ? 0 : occurrences(t).length;
        // a term of another course (the "Other courses" switch): its page is in that course's wiki
        const open = () => t.from ? (location.hash = `#/${t.from.slug}/wiki/term/${encodeURIComponent(t.term)}`) : go('wiki', 'term', t.term);
        list.append(h('div', { class: 'gl-row' + (t.from ? ' gl-other' : '') },
          navLink(termHref(t), { class: 'gl-name', title: t.from ? openIn(t.from.title) : '', onclick: open }, termLv(t, t.from ? t.level : sk ? levelOf(sk.node) : 0), t.term,
            hasPage(t) ? h('span', { class: 'gl-has-page', title: ownPage }, icon('page')) : null, ctxMark(t), untaughtMark(t)),
          h('div', { class: 'gl-def-col' },
            t.full || t.native ? h('div', { class: 'gl-full-line' }, t.full ? h('span', { html: md(t.full, { inline: true }) }) : null, t.native ? nativeName(t.native) : null) : null,
            rich(t.short, 'gl-def hl-scope', { terms: false }), ...nameRows(t, { line: true })),
          h('div', { class: 'gl-meta' }, courseTag(t), t.size ? h('span', { class: 'chip', text: t.size }) : null, h('span', { class: 'muted small', text: n ? msgs(n) : '' }), starBtn(t))));
      }
      if (!items.length) list.append(noMatch(draw, 'wiki'));
    };
    q.addEventListener('input', draw);
    q.addEventListener('keydown', ev => { if (ev.key === 'Enter' && q.value.trim()) list.querySelector('.gl-name')?.click(); });
    el.append(sheet(group([t('Glossary'), h('span', { class: 'count', text: String(app.topic.glossary.length) }), sortToggle(draw), othersToggle(draw), h('span', { class: 'spacer' }), h('span', { class: 'group-note one-line', title: t('the coloured chip is your level on the skill the term belongs to'), text: t('the coloured chip is your level on the skill the term belongs to') })]),
      Object.assign(h('div', { class: 'group-b gl-filter' }, q, roleToggle(draw)), { __redraw: draw }), list));
    draw(); q.focus(); ensureOthers(draw);
  },
  term(el, name) { const d = sheet(); termPanel(d, name, { full: true }); el.append(d); },
  skill(el, id) { const d = sheet(); skillPanel(d, id, { full: true }); el.append(d); },
};

// ---------------------------------------------------------------- overview (wiki home)
// a list that shows only its first few says so, and its last row leads to all of them
const allRow = (label, tab, ic) => navLink(hrefTo('wiki', tab), { class: 'ov-row ov-all', onclick: () => go('wiki', tab) }, icon(ic), h('span', { class: 'ov-name', text: label }), h('span', { class: 'muted', text: '›' }));

// ---- The main page: the topic's front page, as an encyclopedia has one.
// Generated from what the app knows (the skill tree and its levels, the pages and the skills they
// link, the glossary and the skill each term belongs to), so it is never out of date and costs
// the tutor nothing. The one written part is the lead (pages/index.md, optional): the prose that
// says what the topic is about. Everything listed is something the learner covered; the parts of
// the tree not reached yet are there too, as fog: dimmer, dashed, optional to open.
export const LEAD = 'index';
const leadPage = () => (app.topic.pages || []).find(p => p.name === LEAD) || null;
// the pages a list shows: all but the lead, which is the main page's own text
const listedPages = () => (app.topic.pages || []).filter(p => p.name !== LEAD);
// the chapter (top-level skill) a page belongs under: the one most of its skill links point into
// (the first mentioned wins a tie); null when it links no skill
function pageChapter(pg, chapterOf) {
  const n = new Map();
  for (const id of pageSkills(pg.text)) { const c = chapterOf.get(id); if (c) n.set(c, (n.get(c) || 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}
// Where the learner's questions are: the Questions view once the app has one, else a page a tutor
// wrote under that name.
const questionsLink = () => P.questions ? ['questions'] : listedPages().some(p => p.name === 'questions') ? ['page', 'questions'] : null;
// (a term named for context is quieter: it is on the page, but not something they learned, #245)
const termChip = g => navLink(termHref(g), { class: 'chip chip-btn' + (isContext(g) ? ' chip-ctx' : ''), text: g.term, title: (isContext(g) ? t('For context') + ': ' : '') + plain(g.short, 160), onclick: () => go('wiki', 'term', g.term) });
const pageRow = pg => navLink(hrefTo('wiki', 'page', pg.name), { class: 'ov-row mp-page', title: pageSummary(pg.text), onclick: () => go('wiki', 'page', pg.name) }, icon('page'), h('span', { class: 'ov-name', text: pg.title }));
function contents() {
  const m = app.topic.meta, G = app.topic.glossary, pages = listedPages();
  const chapterOf = new Map();   // skill id -> its top-level skill's id
  for (const top of m.skills || []) for (const s of flatSkills([top])) chapterOf.set(s.id, String(top.id));
  const pagesOf = new Map(), otherPages = [];
  for (const pg of pages) { const c = pageChapter(pg, chapterOf); if (!c) otherPages.push(pg); else { if (!pagesOf.has(c)) pagesOf.set(c, []); pagesOf.get(c).push(pg); } }
  const termsOf = new Map(), otherTerms = [];
  for (const t of G) { const id = (t.skills || [t.skill]).find(x => chapterOf.has(String(x))); if (id == null) otherTerms.push(t); else { if (!termsOf.has(String(id))) termsOf.set(String(id), []); termsOf.get(String(id)).push(t); } }
  const byName = (a, b) => a.term.localeCompare(b.term, undefined, { sensitivity: 'base' });
  const terms = list => h('div', { class: 'chips mp-terms' }, ...list.slice().sort(byName).map(termChip));
  const reached = s => levelOf(s.node || s) > 0 || !!s.summary;
  const fogChip = s => navLink(hrefTo('wiki', 'skill', s.id), { class: 'chip chip-btn fogged', title: t('Not covered yet. ') + (s.unknown?.length ? t('Ahead: ') + s.unknown.map(x => plain(x, 80)).join(' · ') : ''), onclick: () => go('wiki', 'skill', s.id) }, h('span', { class: 'sid', text: s.id }), s.name);
  const q = questionsLink(), asks = (app.topic.notes?.items || []).filter(n => n.kind === 'question' && n.status !== 'done').length;   // the kept ones still open
  const link = (ic, label, n, ...to) => navLink(hrefTo('wiki', ...to), { class: 'btn btn-small', onclick: () => go('wiki', ...to) }, icon(ic), label, n ? h('span', { class: 'count', text: String(n) }) : null);
  const box = sheet({ class: 'mp-contents' }, group([icon('wiki'), t('What you’ve covered'), h('span', { class: 'spacer' }), h('span', { class: 'group-note', text: t('by chapter of the skill tree · dashed: not covered yet') })]),
    h('div', { class: 'mp-links' },
      link('page', t('Pages'), pages.length, 'pages'), link('book', t('Glossary'), G.length, 'glossary'),
      q ? link('ask', t('Your questions'), asks, ...q) : null));
  for (const top of m.skills || []) {
    const lv = levelOf(top), kids = flatSkills(top.children).filter(s => !s.children?.length || termsOf.has(s.id));   // (a group in between is listed only for terms of its own)
    const ownTerms = termsOf.get(String(top.id)) || [], pgs = pagesOf.get(String(top.id)) || [];
    // a subskill is listed when the learner reached it or knows a term of it; the rest of the chapter is its fog
    const shown = kids.filter(s => reached(s) || termsOf.has(s.id)), ahead = kids.filter(s => !shown.includes(s));
    const empty = !shown.length && !pgs.length && !ownTerms.length && !reached(top);
    const ch = h('div', { class: 'mp-ch' + (empty ? ' fog' : ''), 'data-skill': top.id },
      navLink(hrefTo('wiki', 'skill', top.id), { class: 'mp-ch-h', title: empty ? t('Not covered yet') : '', onclick: () => go('wiki', 'skill', top.id) }, lvChip(lv), h('span', { class: 'sid', text: top.id }), h('b', { text: top.name }), meter(lv, m.target)));
    for (const pg of pgs) ch.append(pageRow(pg));
    if (ownTerms.length) ch.append(terms(ownTerms));
    for (const s of shown) {
      const ts = termsOf.get(s.id) || [];
      ch.append(h('div', { class: 'mp-sk' + (reached(s) ? '' : ' fog') },
        navLink(hrefTo('wiki', 'skill', s.id), { class: 'mp-sk-h', onclick: () => go('wiki', 'skill', s.id) }, lvChip(levelOf(s.node)), h('span', { class: 'sid', text: s.id }), h('span', { class: 'ov-name', text: s.name, title: s.name }),
          String(m.focus) === s.id ? h('span', { class: 'focus-tag', text: t('now') }) : null),
        ts.length ? terms(ts) : null));
    }
    if (ahead.length) ch.append(h('div', { class: 'mp-fog' }, h('span', { class: 'mp-fog-label', text: t('Not covered yet') }), ...ahead.map(fogChip)));
    box.append(ch);
  }
  if (otherPages.length || otherTerms.length) box.append(h('div', { class: 'mp-ch mp-other' },
    h('div', { class: 'mp-ch-h' }, h('b', { text: t('Not under a chapter') }), h('span', { class: 'group-note', text: t('pages that link no skill, terms with no skill') })),
    ...otherPages.map(pageRow), otherTerms.length ? terms(otherTerms) : null));
  if (!(m.skills || []).length && !pages.length && !G.length) box.append(h('div', { class: 'empty-row', text: t('Nothing here yet: this page fills in as you learn.') }));
  return box;
}
function overview(el) {
  const m = app.topic.meta, G = app.topic.glossary;
  // the topic's name and the lead, when a tutor wrote one: an encyclopedia's front page, not a dashboard
  // (where the learner stands, what's next and the statistics are the Notebook's Progress tab)
  const lead = leadPage();
  el.append(sheet({ class: 'mp-top' }, h('div', { class: 'group' }, h('div', { class: 'group-h' }, icon('wiki'), m.title, h('span', { class: 'spacer' }),
    h('span', { class: 'group-note', text: t('what you know: {list}', { list: [tn(listedPages().length, '{n} page', '{n} pages'), tn((app.topic.termPages || []).length, '{n} term page', '{n} term pages'), tn(G.length, '{n} term', '{n} terms')].join(' · ') }) }))),
    lead ? h('div', { class: 'sheet-pad mp-lead' }, rich(lead.text.replace(/^\s*#\s+[^\n]*\n/, ''), 'wiki-md page-md hl-scope')) : null));
  // the terms the learner starred (#259: words they keep forgetting), newest star first, above the
  // contents: where the wiki opens, so they come back to them without looking for them
  const starred = starredEntries(), SHOW = 24;
  if (starred.length) el.append(sheet({ class: 'mp-starred' }, group([icon('star'), t('Starred terms'), h('span', { class: 'count', text: String(starred.length) }), h('span', { class: 'spacer' }), h('span', { class: 'group-note', text: t('the words you starred to come back to; newest first') })]),
    h('div', { class: 'group-b chips' }, ...starred.slice(0, SHOW).map(termChip)),
    h('div', { class: 'ov-list' }, navLink(hrefTo('wiki', 'glossary'), { class: 'ov-row ov-all', onclick: () => { store.set('glossaryRole', 'starred'); go('wiki', 'glossary'); } }, icon('book'),
      h('span', { class: 'ov-name', text: starred.length > SHOW ? t('All {n} starred, with their definitions', { n: starred.length }) : t('With their definitions, in the glossary') }), h('span', { class: 'muted', text: '›' })))));
  el.append(contents());
  // the terms learned last, as an encyclopedia shows its recent changes
  const newest = sortedGlossary('new', { own: true }).slice(0, 12);
  if (newest.length) el.append(sheet(group([icon('book'), t('Newest terms'), h('span', { class: 'spacer' }), h('span', { class: 'group-note', text: t('by the first lesson that used them') })]),
    h('div', { class: 'group-b chips' }, ...newest.map(({ t }) => termChip(t))),
    G.length > newest.length ? h('div', { class: 'ov-list' }, allRow(t('All {n} terms', { n: G.length }), 'glossary', 'book')) : null));
}
