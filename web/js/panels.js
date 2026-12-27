// Inspector panel (right dock) and the panels it shows: glossary, pinned messages, term, skill,
// message, map node. The same panels render full-width in the wiki. Also: hover-card content.
import { h, $, store, phoneLayout, levelOf, skillById, descendants, lvChip, meter, fmtLevel, LEVEL_NAMES, fmtDate, shortId, navLink } from './util.js';
import { rich, legendEntries } from './rich.js';
import { termMatcher, pageForTerm, rankTerms, TERM_TIERS, findTerm, termStatus, parseRoots, rootKey, nameNotes, byRoots } from './terms.js';
import { plain, md, previewSource, withMedia, refHref } from './md.js';
import { splitMore, passageOf, passageKey } from './markup.js';
import { icon } from './icons.js';
import { t as tr, tn, ts, LOCALE } from './i18n.js';   // (tr: `t` is a glossary term all over this file)
import { app, go, hrefTo, renderLeft, getJSON, postJSON, overlayShown, overlayHidden } from './app.js';
import { RO } from './readonly.js';
import { placeLinks } from './components.js';
import * as learn from './learn.js';
import * as mapView from './map.js';
import { logPanel } from './joblog.js';
import { backOver, lessDeep } from './back.js';

// ---------------------------------------------------------------- inspector (right panel)
export function openDock(type, id, { replace = false } = {}) {
  const was = { stack: [...app.dockStack], tab: store.get('dockTab', 'glossary') };
  if (replace) app.dockStack.pop();
  const top = app.dockStack[app.dockStack.length - 1];
  if (!top || top.type !== type || top.id !== id) {
    // a phone, the panel already on the screen: a step inside it, which Back takes back
    if (phoneLayout() && !replace && document.body.classList.contains('dock-open')) dockStep(was);
    app.dockStack.push({ type, id });
  }
  setDock(true);
  renderDock();
  renderLeft();
}
// A term or a skill, from a panel: on a wiki page (full) the page of it, in the middle where the
// wiki is read; in the side panel, its card there. The learner, 2026-12-04: "the content of wiki
// should be displayed in the middle column" (a page's links opened in the narrow side panel).
const see = (full, type, id) => full ? go('wiki', type, id) : openDock(type, id);
// On a phone the panel is a screen of its own, and Back steps back through it as through a phone's
// screens: a term opened from the glossary goes back to the glossary, a term reached from another
// to that one, and only the panel's first page closes it (Back closing the whole panel from a
// term the learner had just picked in the glossary lost their place in it). Each step is a history
// entry over the panel's own (app.js overlayShown), with what the panel showed before it.
const dockSteps = [];
function dockStep(was) { dockSteps.push(was); history.pushState({ ...(history.state || {}), overlay: true, dockStep: dockSteps.length }, ''); }
// the steps' entries are being taken out of the history with the panel's own (app.js, a window
// going wide): how many there were, forgotten
export function dropDockSteps() { const n = dockSteps.length; dockSteps.length = 0; return n; }
// Back on a phone (app.js popstate): one step back inside the panel, if it has one to take
export function dockStepBack() {
  if (!dockSteps.length || !document.body.classList.contains('dock-open')) return false;
  const { stack, tab } = dockSteps.pop();
  app.dockStack = stack; store.set('dockTab', tab); renderDock(); renderLeft();
  return true;
}
export function setDock(open) {
  document.body.classList.toggle('dock-open', open); $('#dockBtn').classList.toggle('on', open);
  // a phone: a screen of its own over the conversation (app.js, "the side panels are overlays")
  if (phoneLayout()) {
    // (the steps' entries say how many there are: after a reload the panel's own count is gone, and
    // the app's start, closing the panel, left them behind: Backs that did nothing)
    if (!open) return overlayHidden(Math.max(dropDockSteps(), history.state?.dockStep || 0));
    if (!document.body.classList.contains('left-closed')) { document.body.classList.add('left-closed'); $('#leftToggle').classList.remove('on'); }
    overlayShown();
  } else { dockSteps.length = 0; store.set('dockOpen', open); }
}
function backToTab(tab) { store.set('dockTab', tab); app.dockStack = []; renderDock(); renderLeft(); }
export function renderDock() {
  const el = $('#dock');
  if (!app.topic) return;
  const top = app.dockStack[app.dockStack.length - 1];
  const tab = store.get('dockTab', 'glossary');
  const pins = store.get('pins:' + app.topic.slug, []);
  const head = h('div', { class: 'dock-head' },
    h('div', { class: 'seg' },
      h('button', { class: !top && tab === 'glossary' ? 'on' : '', onclick: () => backToTab('glossary') }, icon('book'), tr('Glossary')),
      h('button', { class: !top && tab === 'pinned' ? 'on' : '', onclick: () => backToTab('pinned') }, icon('pin'), tr('Pinned') + (pins.length ? ' · ' + pins.length : ''))),
    h('span', { class: 'spacer' }),
    h('button', { class: 'icon-btn', title: tr('Close panel  ]'), onclick: () => setDock(false) }, icon('close')));
  const body = h('div', { class: 'dock-body' });
  if (top) {
    const label = { term: tr('Glossary term'), fterm: tr('Another course’s term'), msg: tr('Message'), skill: tr('Skill'), node: tr('Concept map node'), report: tr('Report'), joblog: tr('Progress log') }[top.type] || '';
    body.append(h('div', { class: 'crumb' },
      h('button', { class: 'btn btn-small', title: tr('Back'), onclick: () => { if (dockSteps.length && phoneLayout()) return void backOver(1, lessDeep('dockStep')); app.dockStack.pop(); renderDock(); renderLeft(); } }, icon('back'), app.dockStack.length > 1 ? tr('Back') : (tab === 'pinned' ? tr('Pinned') : tr('Glossary'))),
      h('b', { text: label })));
    try { (DOCK[top.type] || (() => body.append('?')))(body, top.id); }
    catch (e) { body.append(h('div', { class: 'error', text: e.message })); }
  } else if (tab === 'pinned') dockPinned(body, pins);
  else dockGlossary(body);
  el.replaceChildren(head, body);
  el.scrollTop = 0;
}

// Core or context: whether the learner is expected to make the word their own, or it was named so
// they can follow (a molecule in a chain, a structure in passing). The tutor's call, glossary
// `role: context` (`bin/learn term add --context`, `term set`). The learner asked for the two kept
// apart, several times (#245: "mentioned vs expected to be becoming part of my knowledge"), and
// for no level on a context term: the one it would inherit from its skill means nothing for "some
// molecule present in a specific chain". A different axis from explained / only mentioned (below).
export const isContext = t => t?.role === 'context';
const CTX_WHY = tr('For context: named so you can follow, not something you are expected to learn');
export const ctxMark = t => isContext(t) ? h('span', { class: 'gl-ctx', title: CTX_WHY, text: tr('context') }) : null;
// a term's level chip, or for a context term a plain dash in its place
export const termLv = (t, lv, title) => isContext(t) ? h('span', { class: 'lv lv-ctx', title: CTX_WHY, text: '–' }) : lvChip(lv, title);

let dockFilter = '';
function dockGlossary(body) {
  const q = h('input', { class: 'input', type: 'search', placeholder: tn(app.topic.glossary.length, 'Filter {n} terms…', 'Filter {n} terms…'), value: dockFilter });
  const list = h('div', { class: 'gl-list' });
  const draw = () => {
    dockFilter = q.value;
    const items = filteredGlossary(q.value, { role: 'starred' });
    list.replaceChildren();
    let section = null;
    for (const { t, section: S } of items) {
      if (S !== section) { section = S; list.append(h('div', { class: 'gl-letter', text: S })); }
      const sk = !t.from && t.skill ? skillById(app.topic.meta, t.skill) : null;
      const lv = t.from ? t.level : sk ? levelOf(sk.node) : 0;
      list.append(navLink(t.from ? `#/${t.from.slug}/wiki/term/${encodeURIComponent(t.term)}` : hrefTo('wiki', 'term', t.term), { class: 'gl-item' + (t.from ? ' gl-other' : '') + (isStarred(t) ? ' starred' : ''), 'data-term': t.from ? null : t.term, onclick: () => t.from ? openDock('fterm', t.from.slug + '/' + t.term) : openDock('term', t.term) },
        termLv(t, lv, t.from ? tr('your level in {course}: {l}', { course: t.from.title, l: fmtLevel(lv) }) : sk ? tr('{skill}: level {l}', { skill: `${sk.id} ${sk.name}`, l: fmtLevel(lv) }) : tr('no skill')),
        h('span', { class: 'gl-term' }, t.term, t.from ? null : starMark(), ctxMark(t), courseTag(t), t.full ? h('span', { class: 'gl-full', text: plain(t.full, 80) }) : null, t.native ? nativeName(t.native) : null, hasPage(t) ? h('span', { class: 'gl-has-page', title: tr('Has its own page') }, icon('page')) : null, untaughtMark(t)),
        h('span', { class: 'gl-short', text: plain(t.short, 1000) })));
    }
    if (!items.length) list.append(noMatch(draw));
  };
  q.addEventListener('input', draw);
  q.addEventListener('keydown', ev => { if (ev.key === 'Enter') list.querySelector('.gl-item')?.click(); });
  const bar = h('div', { class: 'dock-search' }, q, starToggle(draw), sortToggle(draw), othersToggle(draw, { short: true }));
  bar.__redraw = draw;
  body.append(bar, list);
  draw();
  ensureOthers(draw);
}

// ---------------------------------------------------------------- other courses' terms
// A switch in both glossaries, off by default, that adds the terms of the learner's other courses,
// each labelled with its course; a word that is in this course too gets this course's label as
// well, so the two are told apart. Asked for (2026-12-03) and confirmed as a switch, not a shared
// glossary (decision 5, #128): a course's glossary stays its own, the others are a look across.
// Their entries carry `from` ({ slug, title }), their own `level` (of their skill, in their course)
// and `page`; no skill, refs or parts, which would name this course's things.
const courses = { at: 0, list: [], loading: null };
const OTHERS_FRESH = 60e3;
export const othersOn = () => !!store.get('glossaryOthers', false) && (app.topics || []).length > 1;
function loadOthers() {
  if (courses.loading) return courses.loading;
  courses.loading = getJSON('/api/glossaries').then(all => {
    courses.list = all.flatMap(c => c.terms.map(t => ({ ...t, from: { slug: c.slug, title: c.title }, skill: null, skills: [], refs: [], parts: [], see: [] })));
    courses.at = Date.now();
  }).catch(() => {}).finally(() => { courses.loading = null; });
  return courses.loading;
}
// load (or refresh) them when the switch is on, and draw again when they are there
export function ensureOthers(redraw) { if (othersOn() && Date.now() - courses.at > OTHERS_FRESH) loadOthers().then(() => { if (othersOn()) redraw(); }); }
export const otherEntries = () => othersOn() ? courses.list.filter(t => t.from.slug !== app.topic.slug) : [];
// this course's words that another course has too (lower case), while the switch is on
function twins() { const o = new Set(otherEntries().map(t => t.term.toLowerCase())); return o; }
export function courseTag(t) {
  if (t.from) return h('span', { class: 'gl-course', title: tr('A term of your course {course}', { course: t.from.title }), text: t.from.title });
  return othersOn() && twins().has(t.term.toLowerCase()) ? h('span', { class: 'gl-course gl-course-here', title: tr('This course’s; another of your courses has the word too'), text: app.topic.meta.title }) : null;
}
export const hasPage = t => t.from ? !!t.page : !!termPage(t);
export function othersToggle(redraw, { short = false } = {}) {
  if ((app.topics || []).length < 2) return null;
  const b = h('button', { class: 'btn btn-small gl-others' + (othersOn() ? ' on' : ''), title: tr('Add the terms of your other courses, each labelled with its course'), 'aria-pressed': String(othersOn()), onclick: async () => {
    store.set('glossaryOthers', !othersOn());
    b.classList.toggle('on', othersOn()); b.setAttribute('aria-pressed', String(othersOn()));
    if (othersOn() && !courses.at) await loadOthers();
    redraw();
    // one setting for both glossaries: the other one follows
    if (short) { if (app.view === 'wiki' && app.args[0] === 'glossary') go('wiki', 'glossary'); }
    else if (!app.dockStack.length && store.get('dockTab', 'glossary') === 'glossary') renderDock();
  } }, icon('book'), short ? tr('Others') : tr('Other courses'));
  return b;
}
// A term of another course, in the side panel: what it is there, and the way to its page in that course.
function foreignTerm(body, id) {
  const i = String(id).indexOf('/'), slug = id.slice(0, i), name = id.slice(i + 1);
  const t = courses.list.find(x => x.from.slug === slug && x.term === name);
  if (!t) { body.append(h('div', { class: 'empty-row', text: courses.at ? tr('No term “{name}” in that course.', { name }) : tr('Loading…') })); if (!courses.at) loadOthers().then(renderDock); return; }
  body.append(h('div', { class: 'title-block' },
    h('h2', {}, t.term, t.full ? h('span', { class: 'term-full', html: '— ' + md(t.full, { inline: true }) }) : null),
    t.native ? h('div', { class: 'term-native' }, nativeName(t.native, { label: true })) : null,
    h('div', { class: 'title-meta' }, termLv(t, t.level, tr('your level in {course}', { course: t.from.title })), ctxMark(t), courseTag(t), t.aliases?.length ? h('span', { text: tr('also: {names}', { names: t.aliases.join(', ') }) }) : null),
    navLink(`#/${slug}/wiki/term/${encodeURIComponent(t.term)}`, { class: 'btn btn-small term-read', title: tr('Open it in {course}’s wiki (switches the course)', { course: t.from.title }), onclick: () => { location.hash = `#/${slug}/wiki/term/${encodeURIComponent(t.term)}`; } }, icon('wiki'), t.page ? tr('Read its page in {course}', { course: t.from.title }) : tr('Open in {course}', { course: t.from.title }))));
  body.append(group(tr('Definition'), h('div', { class: 'group-b' }, rich(t.short, 'def hl-scope', { terms: false }), t.body ? rich(t.body, 'hl-scope', { terms: false }) : null)), nameGroup(t) || '');
}

// ---------------------------------------------------------------- glossary order
// 'alpha' (A–Z, sectioned by initial), 'new' (newest first, sectioned by the day the term was
// introduced) or 'recent' (most recently mentioned first, sectioned by that day). Shared by the
// dock and the wiki glossary; remembered in localStorage.
const alpha = (a, b) => a.term.localeCompare(b.term, LOCALE, { sensitivity: 'base' });
// When a term was introduced: the first tutor message mentioning it (or an alias), or the
// earliest of its refs if that is earlier. No metadata needed. Returns { id, day, ts } or null.
export function introOf(t) {
  let best = occurrences(t)[0]?.e || null;
  for (const id of t.refs) {
    const e = app.d.byId.get(id) || (/^\d{4}-\d{2}-\d{2}\.\d+$/.test(id) ? { id, ts: id.slice(0, 10) } : null);
    if (e && (!best || e.ts < best.ts)) best = e;
  }
  return best && { id: best.id, day: String(best.id).split('.')[0], ts: best.ts };
}
// The latest tutor message mentioning a term, { id, day, ts } or null.
export function lastMentionOf(t) {
  const e = occurrences(t).at(-1)?.e;
  return e ? { id: e.id, day: String(e.id).split('.')[0], ts: e.ts } : null;
}
export function sortedGlossary(mode = store.get('glossarySort', 'alpha'), { own = false } = {}) {
  const theirs = own ? [] : otherEntries();   // (other courses' terms: while the switch is on)
  if (mode !== 'new' && mode !== 'recent') return [...app.topic.glossary, ...theirs].sort(alpha).map(t => ({ t, section: t.term[0].toUpperCase() }));
  const when = mode === 'new' ? introOf : lastMentionOf;
  return app.topic.glossary.map(t => ({ t, intro: when(t) }))
    .sort((a, b) => (!a.intro || !b.intro ? !a.intro - !b.intro : b.intro.ts.localeCompare(a.intro.ts)) || alpha(a.t, b.t))
    .map(x => ({ ...x, section: x.intro ? fmtDate(x.intro.day, { weekday: 'short', month: 'short', day: 'numeric' }) : tr('Not in a message yet') }))
    // their dates are another course's lessons: those terms follow, A–Z
    .concat(theirs.sort(alpha).map(t => ({ t, section: tr('Other courses') })));
}
// The glossary as a filter box shows it: everything in the chosen order, or, while something is
// typed, the matches ranked (terms.js rankTerms: name from its start, inside the name, the
// description, similar spelling) with the tier as the section title. The ranking leads because
// with A–Z leading, "RNA" listed "A site" (a description match) first; the chosen order still
// decides inside a tier.
// role: apply the wiki glossary's To learn / Context / Starred filter (roleToggle); 'starred': only
// the Starred one (the side panel, whose control is the star alone: starToggle)
export function filteredGlossary(query, { role = false } = {}) {
  let r = role ? roleNow() : 'all';
  if (role === 'starred' && r !== 'starred') r = 'all';
  const keep = r === 'all' ? null : r === 'starred' ? isStarred : r === 'context' ? isContext : r === 'names' ? nameNotes : t => !isContext(t);
  // the names view: by the roots they share, each term under every one of its own (terms.js byRoots)
  if (r === 'names' && !String(query || '').trim()) return byRoots([...app.topic.glossary, ...otherEntries()].sort(alpha)).flatMap(x => x.terms.map(t => ({ t,
    section: x.kind === 'root' ? `${x.part} = ${x.meaning}` : { once: tr('Roots in one name so far'), hook: tr('Memory hooks'), local: tr('Where you live') }[x.kind] })));
  const all = keep ? sortedGlossary().filter(x => keep(x.t)) : sortedGlossary();
  if (!String(query || '').trim()) return all;
  return rankTerms(all.map(x => x.t), query, t => plain(t.full || '', 400) + ' ' + plain(t.short || '', 2000) + ' ' + nameNotes(t)).map(({ t, tier }) => ({ t, tier, section: tr(TERM_TIERS[tier]) }));
}
// The glossary filtered by role (#245): all, the words to learn, the words named for context.
// Remembered; offered only while the course has a context term (else it would filter nothing,
// and a filter left on "Context" would show an empty glossary).
// Starred (#259): the terms the learner starred, offered once one is.
const STARRED_WHY = tr('The terms you starred: the words you want to come back to');
const ROLES = [['all', tr('All'), tr('Every term')], ['core', tr('To learn'), tr('The terms you are expected to make your own')], ['context', tr('For context'), CTX_WHY], ['starred', tr('Starred'), STARRED_WHY],
  ['names', tr('Names'), tr('Names taken apart, grouped by the roots they share, with the memory hooks')]];
const namesCount = () => app.topic.glossary.filter(nameNotes).length;
const hasContext = () => app.topic.glossary.some(isContext);
function roleNow() {
  const r = store.get('glossaryRole', 'all');
  return r === 'starred' ? (starredCount() ? r : 'all') : r === 'names' ? (namesCount() ? r : 'all') : hasContext() ? r : 'all';
}
export function roleToggle(redraw) {
  if (!hasContext() && !starredCount() && !namesCount()) return null;
  const mode = roleNow(), n = { all: app.topic.glossary.length, context: app.topic.glossary.filter(isContext).length, starred: starredCount(), names: namesCount() };
  n.core = n.all - n.context;
  const seg = h('div', { class: 'seg seg-small gl-role', title: hasContext() ? tr('Show the terms to learn, the ones named for context, the starred ones, or all') : n.starred ? tr('Show the terms you starred, or all') : '' });
  for (const [id, label, title] of ROLES) {
    if ((id === 'core' || id === 'context') && !hasContext()) continue;
    if ((id === 'starred' || id === 'names') && !n[id]) continue;
    seg.append(h('button', { class: mode === id ? 'on' : '', 'data-role': id, title, 'aria-pressed': String(mode === id), onclick: () => setRole(id, redraw, 'wiki') },
      id === 'starred' ? icon('star') : null, label, id === 'all' ? null : h('span', { class: 'count', text: String(n[id]) })));
  }
  return seg;
}
// One setting for both glossaries: the controls on the screen follow, and the other glossary is
// drawn again when what it shows changes (the side panel filters by Starred only)
function setRole(id, redraw, from) {
  const was = roleNow();
  store.set('glossaryRole', id);
  const now = roleNow();
  for (const b of document.querySelectorAll('.gl-role button')) { b.classList.toggle('on', b.dataset.role === now); b.setAttribute('aria-pressed', String(b.dataset.role === now)); }
  for (const b of document.querySelectorAll('.gl-star-filter')) { b.classList.toggle('on', now === 'starred'); b.setAttribute('aria-pressed', String(now === 'starred')); b.title = starFilterTitle(); }
  redraw();
  if (from === 'dock') { if (app.view === 'wiki' && app.args[0] === 'glossary') go('wiki', 'glossary'); }
  else if ((was === 'starred') !== (now === 'starred') && !app.dockStack.length && store.get('dockTab', 'glossary') === 'glossary') renderDock();
}
// The side panel's filter: the star alone, the same setting as the wiki glossary's Starred
const starFilterTitle = () => roleNow() === 'starred' ? tr('Showing only the terms you starred ({n}); click for all', { n: starredCount() }) : tr('Show only the terms you starred ({n})', { n: starredCount() });
function starToggle(redraw) {
  if (!starredCount()) return null;
  const on = roleNow() === 'starred';
  return h('button', { class: 'btn btn-small gl-star-filter' + (on ? ' on' : ''), 'aria-pressed': String(on), title: starFilterTitle(),
    onclick: () => setRole(roleNow() === 'starred' ? 'all' : 'starred', redraw, 'dock') },
  icon('star'));
}
// "No matching terms", and under the Starred filter the way back to all of them
export function noMatch(redraw, from = 'dock') {
  if (roleNow() !== 'starred') return h('div', { class: 'empty-row', text: tr('No matching terms.') });
  return h('div', { class: 'empty-row' }, tr('No starred term matches.') + ' ', h('button', { class: 'btn btn-small', onclick: () => setRole('all', redraw, from) }, tr('Show all terms')));
}
const SORTS = [['alpha', tr('A–Z'), tr('Alphabetical')], ['new', tr('Newest'), tr('Newest first: by the first message that used the term')],
  ['recent', tr('Recent'), tr('Most recently mentioned first: by the latest message that used the term')]];
export function sortToggle(redraw) {
  const mode = store.get('glossarySort', 'alpha');
  const seg = h('div', { class: 'seg seg-small gl-sort', title: tr('Sort the glossary') });
  for (const [id, label, title] of SORTS) {
    seg.append(h('button', { class: mode === id ? 'on' : '', 'data-sort': id, title, text: label, onclick: () => {
      store.set('glossarySort', id);
      for (const b of seg.children) b.classList.toggle('on', b.dataset.sort === id);
      redraw();
    } }));
  }
  return seg;
}
// ---------------------------------------------------------------- starred terms (#259)
// The learner's stars on terms, the words they keep forgetting (topics/<t>/starred.json, served as
// app.topic.starred: { term: ISO time }). The star is on the term's card, its hover card and the
// wiki's glossary rows; the side panel's list marks the starred ones; both glossaries filter
// by them, and the wiki's main page lists them. Kept by the server, not in the browser as
// pins are: the tutor is told of them (`resume`), and they follow the learner to the phone.
let starCache = { map: null, G: null, set: new Set() };
function starredSet() {
  const map = app.topic?.starred || {}, G = app.topic?.glossary || [];
  if (starCache.map !== map || starCache.G !== G) {
    const set = new Set();
    for (const k of Object.keys(map)) { const e = findTerm(G, k); if (e) set.add(e.term); }
    starCache = { map, G, set };
  }
  return starCache.set;
}
export const isStarred = t => !!t && !t.from && starredSet().has(t.term);
export const starredCount = () => starredSet().size;
// the starred terms, newest star first
export function starredEntries() {
  const map = app.topic?.starred || {}, at = new Map();
  for (const [k, v] of Object.entries(map)) { const e = findTerm(app.topic.glossary, k); if (e && !(at.has(e) && String(at.get(e)) > String(v))) at.set(e, v); }
  return [...at].sort((a, b) => String(b[1]).localeCompare(String(a[1]))).map(x => x[0]);
}
// what the stars are now, to tell a live update of this window's own star from another's (app.js)
export const starKeys = () => [...starredSet()].sort().join('\n');
// Put on or take off at once (drawn before the server answers); taken back if it refuses.
export async function toggleStar(t, on = !isStarred(t)) {
  const was = app.topic.starred || {}, next = { ...was };
  for (const k of Object.keys(next)) if (k === t.term || findTerm(app.topic.glossary, k)?.term === t.term) delete next[k];   // (as the server does: app/store.js starTerm)
  if (on) next[t.term] = new Date().toISOString();
  app.topic.starred = next;
  syncStars();
  const slug = app.topic.slug;
  try { await postJSON('/api/star', { topic: slug, term: t.term, on }, { tries: 3 }); return on; }
  catch (e) { if (app.topic.slug === slug) { app.topic.starred = was; syncStars(); } throw e; }   // (not onto a topic opened meanwhile)
}
// every star and count on the screen follows, in place: nothing is redrawn, so the list being
// read stays where it is (a starred term unstarred under the Starred filter stays until the next
// draw, so a slip is undone with the same click)
function syncStars() {
  for (const b of document.querySelectorAll('.star-btn')) b.__show?.();
  for (const i of document.querySelectorAll('.gl-item[data-term]')) i.classList.toggle('starred', starredSet().has(i.dataset.term));
  // the filters, made again (the first star brings them, the counts change): the box's own
  // redraw is kept on it (dockGlossary, wiki.js glossary)
  for (const bar of document.querySelectorAll('.gl-filter, .dock-search')) {
    if (!bar.__redraw) continue;
    const dock = bar.classList.contains('dock-search'), old = bar.querySelector(dock ? '.gl-star-filter' : '.gl-role');
    const now = dock ? starToggle(bar.__redraw) : roleToggle(bar.__redraw);
    if (old) old.replaceWith(now || ''); else if (now) bar.querySelector('input')?.after(now);
  }
}
const starMark = () => h('span', { class: 'gl-star', title: tr('Starred') }, icon('star'));
// The star itself. label: with its word (a card); otherwise an icon button (a row, a hover card).
export function starBtn(t, { label = false } = {}) {
  if (!t || t.from || RO) return null;
  const b = h('button', { class: (label ? 'btn btn-small' : 'icon-btn') + ' star-btn', type: 'button' });
  b.__show = () => {
    const on = isStarred(t);
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    b.title = on ? tr('Starred: one of the words you want to come back to. Click to unstar.') : tr('Star it: one of the words you want to come back to (the glossary’s Starred filter; the tutor leans reviews on them)');
    b.setAttribute('aria-label', on ? tr('Unstar') : tr('Star'));
    b.replaceChildren(icon('star'), ...(label ? [on ? tr('Starred') : tr('Star')] : []));
  };
  b.addEventListener('click', ev => {
    ev.preventDefault(); ev.stopPropagation();
    b.classList.remove('err');
    toggleStar(t).catch(e => { b.classList.add('err'); b.title = ts(e.message); });
  });
  b.__show();
  return b;
}

function dockPinned(body, pins) {
  const pinned = pins.map(id => app.d.byId.get(id)).filter(Boolean);
  if (!pinned.length) { body.append(h('div', { class: 'empty-row', text: tr('Pin a tutor message (pin button in its header) to keep it here while you answer, e.g. the one with the matrix you need.') })); return; }
  for (const e of pinned) body.append(h('div', { class: 'pin-card' }, learn.messageNode(e, { compact: true, pinnable: true })));
}

export function togglePin(id) {
  const k = 'pins:' + app.topic.slug;
  const pins = store.get(k, []);
  const i = pins.indexOf(id);
  if (i >= 0) pins.splice(i, 1); else pins.unshift(id);
  store.set(k, pins);
  return i < 0;
}
export function isPinned(id) { return store.get('pins:' + app.topic.slug, []).includes(id); }

export function termEntry(name) {
  return findTerm(app.topic.glossary, name);
}
// A term's name in the learner's own language (glossary `native:`), in its own look wherever it is
// shown, so it never reads as part of the definition. The language (config "nativeLanguage") is
// the tooltip, or a label where there is room (`label`).
export function nativeName(text, { label = false } = {}) {
  const lang = app.topic?.nativeLanguage || '';
  return h('span', { class: 'native-name', title: lang ? tr('Its name in {language}', { language: lang }) : tr('Its name in your language') }, label && lang ? h('span', { class: 'native-lang', text: lang }) : null, h('i', { text: text }));
}
// What a name says and how to keep it (glossary `roots:`, `hook:`, `local:`, #291: names are what a
// learner loses first, and one taken apart holds). The roots as a gloss, each part over its
// meaning, so they read as a name taken apart and not as one more sentence of the definition;
// `line`: on one line, for a list. An origin in brackets is the tooltip, and written out on the card.
const gloss = (text, { line = false, origin = false } = {}) => h('span', { class: 'roots' + (line ? ' roots-line' : '') }, ...parseRoots(text).map(r =>
  h('span', { class: 'root', title: r.origin }, r.part ? h('b', { text: r.part }) : null, h('span', { class: 'root-is', text: r.meaning + (origin && r.origin ? ` (${r.origin})` : '') }))));
const inlineMd = text => h('span', { html: md(text, { inline: true }) });
// Its rows: [label, content]; none for a term without the fields, which looks as it always did.
export function nameRows(t, opts) {
  return [t.roots && [tr('The name'), gloss(t.roots, opts)], t.hook && [tr('To remember'), inlineMd(t.hook)], t.local && [tr('Where you live'), inlineMd(t.local)]].filter(Boolean)
    .map(([label, x]) => h('div', { class: 'name-row' }, h('span', { class: 'hc-parts-label', text: label }), x));
}
// On a term's card: the rows, and the other names that share a root with it
function nameGroup(t, full) {
  if (!nameNotes(t)) return null;
  const mine = t.from ? [] : parseRoots(t.roots).filter(r => r.part && rootKey(r.part)).map(r => ({ part: r.part,
    terms: app.topic.glossary.filter(g => g.term !== t.term && g.roots && parseRoots(g.roots).some(x => x.part && rootKey(x.part) === rootKey(r.part))) })).filter(x => x.terms.length);
  return group(tr('Its name'), h('div', { class: 'group-b name-rows' }, ...nameRows(t, { origin: true }),
    ...mine.map(x => h('div', { class: 'name-row' }, h('span', { class: 'hc-parts-label', text: tr('Also with {root}', { root: x.part }) }), h('span', { class: 'chips' }, ...x.terms.map(g => termChip(g, full)))))));
}
// Tutor messages that mention a term (any form, the same matching as the auto-links), oldest
// first: [{ e, n }]. Computed for all terms at once, again only when the journal or glossary changes.
let occAll = { journal: null, n: -1, glossary: null, map: null };
export function occurrences(t) {
  const J = app.topic.journal, G = app.topic.glossary;
  if (occAll.journal !== J || occAll.n !== J.length || occAll.glossary !== G) {
    const m = termMatcher(G), map = new Map();
    for (const e of J) {
      if (e.role !== 'tutor' || e.kind !== 'message' || !e.text || e._meta || e._held) continue;
      const counts = new Map();
      for (const hit of m.find(e.text.replace(/```[\s\S]*?```|`[^`\n]*`/g, ' '), { skills: e._skills })) counts.set(hit.entry.term, (counts.get(hit.entry.term) || 0) + 1);
      for (const [term, n] of counts) (map.get(term) || map.set(term, []).get(term)).push({ e, n });
    }
    occAll = { journal: J, n: J.length, glossary: G, map };
  }
  return occAll.map.get(t.term) || [];
}
// The term's own wiki page (topics/<t>/terms/<name>.md), or null.
export function termPage(t) { return pageForTerm(t, app.topic.termPages); }
// Whether a lesson ever explained the term or only used it (web/js/terms.js termStatus; the
// learner asked for the mark, 2026-12-04: "know if something sitting in glossary is already
// explained or only mentioned"). Computed for all terms at once, again when the journal, the
// glossary or the pages change. -> true for a term lessons use and none explained.
let statusAll = { key: null, map: null };
export function untaught(t) {
  if (!t || t.from) return false;
  const T = app.topic, key = [T.glossary, T.termPages, T.journal, T.journal.length];
  if (!statusAll.key || key.some((x, i) => x !== statusAll.key[i])) {
    const lessons = T.journal.filter(e => e.role === 'tutor' && e.kind === 'message' && e.text && !e._meta && !e.meta && !e._held);
    statusAll = { key, map: termStatus(T.glossary, lessons, { pages: T.termPages || [], elsewhere: new Map(T.explainedElsewhere || []) }) };
  }
  return statusAll.map.get(t.term)?.status === 'mentioned';
}
const UNTAUGHT_WHY = tr('Lessons have used this word, but none has explained it yet (none gave it in bold, and it has no page of its own).');
export const untaughtMark = t => untaught(t) ? h('span', { class: 'gl-untaught', title: UNTAUGHT_WHY, text: tr('not explained yet') }) : null;
// What points at each term, for the "Linked from" box: other terms that are built from it
// (parts:), list it under see:, or mention it in their definition or page; standalone pages that
// mention it. And images in tutor messages whose caption names it. Computed for all terms at once.
let linksAll = { key: null, map: null };
export function linkedFrom(t) {
  const T = app.topic, key = [T.glossary, T.pages, T.termPages, T.journal, T.journal.length];
  if (!linksAll.key || key.some((x, i) => x !== linksAll.key[i])) {
    const m = termMatcher(T.glossary), map = new Map();
    const slot = term => map.get(term) || map.set(term, { parts: new Set(), terms: new Set(), pages: new Set(), pics: [] }).get(term);
    const prose = s => String(s || '').replace(/```[\s\S]*?```|`[^`\n]*`|\$\$[\s\S]*?\$\$/g, ' ');
    const mentions = text => new Set(m.find(prose(text)).map(x => x.entry.term));
    for (const g of T.glossary) {
      for (const p of g.parts) { const e = termEntry(p); if (e && e !== g) slot(e.term).parts.add(g); }
      for (const p of g.see) { const e = termEntry(p); if (e && e !== g) slot(e.term).terms.add(g); }
      for (const term of mentions(g.short + '\n' + g.body + '\n' + (termPage(g)?.text || ''))) if (term !== g.term) slot(term).terms.add(g);
    }
    for (const pg of T.pages || []) for (const term of mentions(pg.text)) slot(term).pages.add(pg);
    for (const e of T.journal) {
      if (e.role !== 'tutor' || e.kind !== 'message' || !e.text || e._meta || e._held) continue;
      for (const im of prose(e.text).matchAll(/!\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g))
        for (const term of mentions(im[1])) slot(term).pics.push({ alt: im[1], src: im[2], msg: e.id });
    }
    linksAll = { key, map };
  }
  const r = linksAll.map.get(t.term) || { parts: new Set(), terms: new Set(), pages: new Set(), pics: [] };
  return { parts: [...r.parts], terms: [...r.terms].filter(g => !r.parts.has(g)), pages: [...r.pages], pics: r.pics };
}
export function snippet(text, needle, n = 180) {
  const p = plain(text, 100000);
  const i = needle ? p.toLowerCase().indexOf(needle.toLowerCase()) : -1;
  if (i < 0) return p.slice(0, n) + (p.length > n ? '…' : '');
  const s = Math.max(0, i - n / 3);
  return (s > 0 ? '…' : '') + p.slice(s, s + n) + (s + n < p.length ? '…' : '');
}
export function group(title, ...kids) { return h('div', { class: 'group' }, h('div', { class: 'group-h' }, ...[].concat(title)), ...kids); }

// "Show on the body": the links to where a component shows this term or page (components.js placeLinks)
export const placeButtons = (kind, x, { inside = true } = {}) => placeLinks(kind, x, app.topic, RO).filter(p => inside || !p.inside)
  .map(p => navLink(hrefTo(...p.args), { class: 'btn btn-small place-link', title: p.title, onclick: () => go(...p.args) }, icon(p.icon), p.label));

export function termPanel(body, name, { full = false } = {}) {
  const t = termEntry(name);
  if (!t) { body.append(h('div', { class: 'empty-row', text: tr('No glossary entry for “{name}”.', { name }) })); return; }
  const sk = t.skill ? skillById(app.topic.meta, t.skill) : null;
  const lv = sk ? levelOf(sk.node) : 0, ctx = isContext(t);
  const page = termPage(t);
  body.append(h('div', { class: 'title-block' },
    h('h2', {}, t.term, t.full ? h('span', { class: 'term-full', html: '— ' + md(t.full, { inline: true }) }) : null),
    t.native ? h('div', { class: 'term-native' }, nativeName(t.native, { label: true })) : null,
    h('div', { class: 'title-meta' },
      starBtn(t, { label: true }),
      ctx ? h('span', { class: 'chip chip-ctx', title: CTX_WHY, text: tr('For context, not to learn') }) : null,
      sk ? navLink(hrefTo('wiki', 'skill', sk.id), { class: 'chip chip-btn', title: ctx ? tr('Came up in {skill}', { skill: `${sk.id} ${sk.name}` }) : '', onclick: () => see(full, 'skill', sk.id) }, ctx ? null : lvChip(lv), `${sk.id} ${sk.name}`) : null,
      ...t.skills.slice(1).map(id => { const s2 = skillById(app.topic.meta, id); return s2 ? navLink(hrefTo('wiki', 'skill', s2.id), { class: 'chip chip-btn', title: s2.name, onclick: () => see(full, 'skill', s2.id) }, ctx ? null : lvChip(levelOf(s2.node)), s2.id) : null; }),
      t.size ? h('span', { class: 'chip', title: tr('size in Llama-2-7B'), text: t.size }) : null,
      ...legendEntries().filter(x => x.term && termEntry(x.term) === t).map(x => h('span', { class: 'chip chip-legend', title: tr('Its colour in diagrams (key "{key}")', { key: x.key }) },
        h('span', { class: 'vl-sw', style: { background: x.color } }), x.label && x.label !== t.term ? tr('{label} in diagrams', { label: x.label }) : tr('in diagrams'))),
      t.aliases.length ? h('span', { text: tr('also: {names}', { names: t.aliases.join(', ') }) }) : null,
      untaught(t) ? h('span', { class: 'chip chip-untaught', title: UNTAUGHT_WHY + tr(' “Explain this” asks for it.'), text: tr('mentioned, not explained yet') }) : null),
    // in the side panel, a term with a page of its own offers it at the top, as the main content:
    // a long article reads better wide (the learner, 2026-12-04; the link at the bottom went unseen)
    !full && page ? navLink(hrefTo('wiki', 'term', t.term), { class: 'btn btn-small term-read', title: tr('Open this term’s page in the middle, as the main content'), onclick: () => go('wiki', 'term', t.term) }, icon('page'), tr('Read its page')) : null,
    ...placeButtons('term', t)));
  // on its own page a term isn't a link to itself
  const own = el => { for (const x of el.querySelectorAll('.term')) if (termEntry(x.dataset.term) === t) x.replaceWith(x.textContent); return el; };
  body.append(group(tr('Definition'), h('div', { class: 'group-b' }, own(rich(t.short, 'def hl-scope', { skills: t.skills })), t.body ? own(rich(t.body, 'hl-scope', { skills: t.skills })) : null)), nameGroup(t, full) || '');
  // the term's own page: what the learner knows about it, written from their lessons
  if (page) body.append(h('div', { class: 'group term-page' }, h('div', { class: 'group-h' }, icon('page'), tr('What you know'), h('span', { class: 'spacer' }),
      h('span', { class: 'group-note', title: `topics/${app.topic.slug}/terms/${page.name}.md`, text: tr('written from your lessons · {date}', { date: fmtDate(page.mtime.slice(0, 10)) }) })),
    h('div', { class: full ? 'sheet-pad' : 'group-b' }, own(rich(page.text, 'wiki-md term-md hl-scope', { skills: t.skills })))));
  else if (full) body.append(group([icon('page'), tr('What you know')], h('div', { class: 'empty-row', text: tr('No page for this term yet. The tutor writes it right after the next lesson that teaches this term; the wiki job (I’m away) catches up on the ones taught earlier.') })));
  if (t.parts.length) body.append(group([tr('Built from'), h('span', { class: 'count', text: String(t.parts.length) })], h('div', { class: 'parts' }, ...t.parts.map(p => partRow(p, full)))));
  if (t.see.length) body.append(group(tr('Related terms'), h('div', { class: 'group-b chips' }, ...t.see.map(s => navLink(hrefTo('wiki', 'term', termEntry(s)?.term || s), { class: 'chip chip-btn' + (termEntry(s) ? '' : ' missing'), text: s, onclick: () => see(full, 'term', s) })))));
  const L = linkedFrom(t);
  const nodes = (app.topic.map?.nodes || []).filter(n => (n.terms || []).some(x => termEntry(x) === t));
  const nLinks = L.parts.length + L.terms.length + L.pages.length + nodes.length;
  if (nLinks) body.append(group([tr('Linked from'), h('span', { class: 'count', text: String(nLinks) })], h('div', { class: 'group-b links-from' },
    L.parts.length ? h('div', { class: 'deps-row' }, h('span', { class: 'deps-label', text: tr('Part of') }), ...L.parts.map(g => termChip(g, full))) : null,
    L.terms.length ? h('div', { class: 'deps-row' }, h('span', { class: 'deps-label', text: tr('Terms') }), ...L.terms.map(g => termChip(g, full))) : null,
    L.pages.length ? h('div', { class: 'deps-row' }, h('span', { class: 'deps-label', text: tr('Pages') }), ...L.pages.map(pg => navLink(hrefTo('wiki', 'page', pg.name), { class: 'chip chip-btn', onclick: () => go('wiki', 'page', pg.name) }, icon('page'), pg.title))) : null,
    nodes.length ? h('div', { class: 'deps-row' }, h('span', { class: 'deps-label', text: tr('On the map') }), ...nodes.map(n => navLink(hrefTo('map', n.id), { class: 'chip chip-btn', title: n.sub || '', onclick: () => go('map', n.id) }, icon('map'), n.label))) : null)));
  if (L.pics.length) body.append(group([tr('Pictures from your lessons'), h('span', { class: 'count', text: String(L.pics.length) })], h('div', { class: 'term-pics' },
    ...L.pics.slice(0, full ? 999 : 6).map(p => h('div', { class: 'term-pic' }, rich(`![${p.alt}](${p.src})`, 'term-pic-img'),
      navLink(hrefTo('learn', 'm', p.msg), { class: 'linkish small', text: tr('from {id}', { id: shortId(p.msg) }), title: tr('Open the message it was in'), onclick: () => openDock('msg', p.msg) })))),
    !full && L.pics.length > 6 ? h('div', { class: 'group-b' }, navLink(hrefTo('wiki', 'term', t.term), { class: 'btn btn-small', text: tr('All {n} in the wiki', { n: L.pics.length }), onclick: () => go('wiki', 'term', t.term) })) : null));
  const occ = occurrences(t);
  const refs = t.refs.map(id => app.d.byId.get(id)).filter(Boolean);
  const list = [...refs.map(e => ({ e, best: true })), ...occ.filter(o => !t.refs.includes(o.e.id)).map(o => ({ e: o.e }))];
  const firstOther = list.find(x => !x.best);
  const only = untaught(t);
  body.append(group([only ? tr('Mentioned in') : tr('Explained in'), h('span', { class: 'count', text: String(list.length) })],
    h('div', { class: 'occ' }, ...list.slice(0, full ? 999 : 12).map(o => msgLine(o.e, t.term, o.best ? 'best' : o === firstOther ? 'first' : null)),
      !full && list.length > 12 ? h('div', { class: 'group-b' }, navLink(hrefTo('wiki', 'term', t.term), { class: 'btn btn-small', text: tr('All {n} in the wiki', { n: list.length }), onclick: () => go('wiki', 'term', t.term) })) : null,
      !list.length ? h('div', { class: 'empty-row', text: tr('Not discussed in any message yet.') }) : null)));
  body.append(h('div', { class: 'actions' },
    only ? h('button', { class: 'btn writes', onclick: () => learn.prefillAsk(tr('Can you explain “{term}”? It has come up, but I haven\'t been taught it.', { term: t.term })) }, icon('ask'), tr('Explain this'))
      : h('button', { class: 'btn writes', onclick: () => learn.prefillAsk(tr('Can you re-explain “{term}”? I forgot how it works.', { term: t.term })) }, icon('ask'), tr('Explain this again')),
    full ? null : navLink(hrefTo('wiki', 'term', t.term), { class: 'btn', onclick: () => go('wiki', 'term', t.term) }, icon('wiki'), page ? tr('Open its page') : tr('Open in wiki'))));
}
function termChip(g, full) {
  const sk = g.skill ? skillById(app.topic.meta, g.skill) : null;
  return navLink(hrefTo('wiki', 'term', g.term), { class: 'chip chip-btn', title: plain(g.short, 1000), onclick: () => see(full, 'term', g.term) }, termLv(g, sk ? levelOf(sk.node) : 0), g.term, termPage(g) ? icon('page') : null);
}
// a sub-term from `parts:`: level chip, name, its short definition
function partRow(name, full) {
  const p = termEntry(name);
  if (!p) return h('div', { class: 'part missing', title: tr('No glossary entry yet') }, lvChip(0), h('span', { class: 'gl-term', text: name }), h('span', { class: 'gl-short', text: tr('not in the glossary yet') }));
  const sk = p.skill ? skillById(app.topic.meta, p.skill) : null;
  return navLink(hrefTo('wiki', 'term', p.term), { class: 'part', onclick: () => see(full, 'term', p.term) }, termLv(p, sk ? levelOf(sk.node) : 0),
    h('span', { class: 'gl-term' }, p.term, ctxMark(p), p.full ? h('span', { class: 'gl-full', text: plain(p.full, 80) }) : null),
    h('span', { class: 'gl-short', text: plain(p.short, 1000) }));
}
export function msgLine(e, needle, badge) {
  return navLink(hrefTo('learn', 'm', e.id), { class: 'msgline', onclick: () => openDock('msg', e.id) },
    h('span', { class: 'msgline-id', text: shortId(e.id) }),
    badge ? h('span', { class: 'badge badge-' + badge, text: badge === 'best' ? tr('best explanation') : tr('first') }) : h('span'),
    h('span', { class: 'msgline-snip', text: snippet(e.text, needle) }));
}

export function skillPanel(body, id, { full = false } = {}) {
  const m = app.topic.meta, s = skillById(m, id);
  if (!s) { body.append(h('div', { class: 'empty-row', text: tr('No skill {id}', { id }) })); return; }
  const lv = levelOf(s.node);
  body.append(h('div', { class: 'title-block' },
    h('h2', {}, h('span', { class: 'sid', text: s.id }), s.name),
    h('div', { class: 'title-meta' }, lvChip(lv), meter(lv, m.target), h('span', { text: `${fmtLevel(lv)} / 5 · ${LEVEL_NAMES[Math.round(lv)]}` }),
      m.focus === s.id ? h('span', { class: 'focus-tag', text: tr('current focus') }) : null)));
  body.append(h('div', { class: 'actions' },
    learn.tutorButton({ class: 'btn btn-primary', icon: 'quiz', label: tr('Quiz me'), title: tr('Ask the tutor for a review question on {id} {name}', { id: s.id, name: s.name }), text: `review ${s.id} (${s.name}): give me a review question` }),
    learn.tutorButton({ class: 'btn', icon: 'notes', label: tr('Recap for me'), title: tr('Ask the tutor for a short recap of what you covered in {id} {name}', { id: s.id, name: s.name }), text: `recap ${s.id} (${s.name}): short recap of what I covered, linking the earlier explanations` }),
    full ? null : navLink(hrefTo('wiki', 'skill', s.id), { class: 'btn', onclick: () => go('wiki', 'skill', s.id) }, icon('wiki'), tr('Wiki page'))));
  if (s.children?.length) body.append(group([tr('Subskills'), h('span', { class: 'count', text: String(s.children.length) })], h('div', { class: 'kids' },
    ...s.children.map(c => navLink(hrefTo('wiki', 'skill', c.id), { class: 'kid' + (levelOf(c) === 0 ? ' fog' : ''), title: c.name, onclick: () => see(full, 'skill', c.id) }, lvChip(levelOf(c)), h('span', { class: 'sid', text: c.id }), h('span', { text: c.name }))))));
  const deps = dependencies(m, s);
  if (deps.needs.length || deps.unlocks.length) body.append(group(tr('Builds on · leads to'), h('div', { class: 'group-b deps' },
    deps.needs.length ? h('div', { class: 'deps-row' }, h('span', { class: 'deps-label', text: tr('Needs') }), ...deps.needs.map(d => depChip(d, full))) : null,
    deps.unlocks.length ? h('div', { class: 'deps-row' }, h('span', { class: 'deps-label', text: tr('Unlocks') }), ...deps.unlocks.map(d => depChip(d, full))) : null)));
  const ids0 = descendants(m, id);
  const notes = (app.topic.notes?.items || []).filter(n => n.skill && ids0.has(n.skill));
  const openN = notes.filter(n => n.status === 'open');
  if (openN.length) body.append(group([tr('Tutor’s notes'), h('span', { class: 'count', text: String(openN.length) })], h('div', { class: 'notes-list' }, ...openN.map(noteRow))));
  if (s.summary) body.append(group(tr('What you covered'), h('div', { class: 'group-b' }, rich(s.summary, 'hl-scope', { skills: [id] }))));
  if (s.notes) body.append(group(tr('Notes'), h('div', { class: 'group-b' }, rich(s.notes, '', { skills: [id] }))));
  if (s.misconceptions?.length) body.append(group(tr('Misconceptions seen'), h('div', { class: 'group-b' }, h('ul', { class: 'plain-list' }, ...s.misconceptions.map(x => h('li', { html: md(x, { inline: true }) }))))));
  if (s.unknown?.length) body.append(group(tr('Not covered yet'), h('div', { class: 'group-b' }, h('ul', { class: 'plain-list fog-list' }, ...s.unknown.map(x => h('li', { html: md(x, { inline: true }) }))))));
  const ids = descendants(m, id), J = app.topic.journal;
  const fin = new Map([...app.d.grades.values()].map(g => [g.id, g]));   // a changed grade: once, as it stands (journal.js finalGrades)
  const hist = J.filter(e => (e.kind === 'level' || fin.has(e.id)) && !e._meta).map(e => fin.get(e.id) || e).filter(e => ids.has(String(e.skill)));
  if (hist.length) body.append(group(tr('Checks & level changes'), h('div', { class: 'hist' }, ...hist.slice().reverse().map(e => h('div', { class: 'hist-row' },
    h('span', { class: 'muted small', text: fmtDate(e.ts) }),
    e.kind === 'level' ? h('span', { class: 'chip', text: `${e.skill}: ${e.from} → ${e.to}` }) : navLink(hrefTo('learn', 'm', e.target), { class: `badge verdict-${e.verdict}`, text: ts(e.verdict), onclick: () => openDock('msg', e.target) }),
    h('span', { class: 'small', text: (e.regraded ? tr('changed from {verdict}: ', { verdict: ts(e.regraded.from) }) : '') + (e.reason || e.note || '') }))))));
  const msgs = J.filter(e => e.role === 'tutor' && e.kind === 'message' && !e._meta && !e._held && e._skills.some(x => ids.has(x)));
  body.append(group([tr('Explanations'), h('span', { class: 'count', text: String(msgs.length) })], h('div', { class: 'occ' }, ...msgs.slice(0, full ? 999 : 15).map(e => msgLine(e, null)),
    !full && msgs.length > 15 ? h('div', { class: 'group-b' }, navLink(hrefTo('wiki', 'skill', id), { class: 'btn btn-small', text: tr('All {n} in the wiki', { n: msgs.length }), onclick: () => go('wiki', 'skill', id) })) : null,
    !msgs.length ? h('div', { class: 'empty-row', text: tr('No messages tagged with this skill yet.') }) : null)));
  const pages = (app.topic.pages || []).filter(pg => [...pg.text.matchAll(/\]\(skill:([^)\s]+)\)/g)].some(x => ids.has(x[1])));
  if (pages.length) body.append(group([tr('Wiki pages'), h('span', { class: 'count', text: String(pages.length) })], h('div', { class: 'group-b chips' }, ...pages.map(pg => navLink(hrefTo('wiki', 'page', pg.name), { class: 'chip chip-btn', text: pg.title, onclick: () => go('wiki', 'page', pg.name) })))));
  const terms = app.topic.glossary.filter(t => (t.skills || []).some(x => ids.has(String(x))));
  if (terms.length) body.append(group([tr('Terms'), h('span', { class: 'count', text: String(terms.length) })], h('div', { class: 'group-b chips' }, ...terms.map(t => navLink(hrefTo('wiki', 'term', t.term), { class: 'chip chip-btn', text: t.term, onclick: () => see(full, 'term', t.term) })))));
}

// ---------------------------------------------------------------- skill dependencies (topic.json `needs`)
export function dependencies(meta, s) {
  const found = new Map((meta.foundations || []).map(f => [f.id, f]));
  const needs = (s.needs || []).map(id => found.has(id) ? { id, foundation: found.get(id) } : { id, skill: skillById(meta, id) });
  const unlocks = [];
  (function walk(list) { for (const x of list || []) { if ((x.needs || []).includes(s.id)) unlocks.push({ id: x.id, skill: skillById(meta, x.id) }); walk(x.children); } })(meta.skills);
  return { needs, unlocks };
}
function depChip(d, full) {
  if (d.foundation) return navLink(hrefTo('tree', d.id), { class: 'chip chip-btn chip-found', title: tr('Foundation (outside this topic): {name}', { name: d.foundation.name }) + (d.foundation.why ? ' · ' + d.foundation.why : ''), onclick: () => go('tree', d.id) },
    lvChip(d.foundation.level ?? 0), d.foundation.name);
  if (!d.skill) return h('span', { class: 'chip missing', text: d.id });
  const lv = levelOf(d.skill.node);
  return navLink(hrefTo('wiki', 'skill', d.id), { class: 'chip chip-btn' + (lv < 2 ? ' chip-weak' : ''), title: lv < 2 ? tr('Below level 2: worth firming up first') : '', onclick: () => see(full, 'skill', d.id) }, lvChip(lv), `${d.id} ${d.skill.name}`);
}

// ---------------------------------------------------------------- tutor's notes (notes.json)
export const NOTE_KIND = { review: ['Re-test', 'quiz'], hole: ['Possible gap', 'hole'], parked: ['Parked', 'ask'], misconception: ['Misconception', 'lost'], question: ['Your question', 'ask'] };
// a note is about a skill, or about a foundation (knowledge from outside the topic, e.g. chemistry)
function noteSkillChip(id) {
  const fd = (app.topic.meta.foundations || []).find(f => f.id === id);
  if (fd) return navLink(hrefTo('tree', id), { class: 'chip chip-btn chip-found', text: fd.name, title: tr('Foundation (outside this topic): {name}', { name: fd.name }), onclick: () => go('tree', id) });
  return navLink(hrefTo('wiki', 'skill', id), { class: 'chip chip-btn', text: id, title: skillById(app.topic.meta, id)?.name || '', onclick: () => openDock('skill', id) });
}
export function noteRow(n) {
  const [name, ic] = NOTE_KIND[n.kind] || [n.kind, 'dot'], label = tr(name);   // (NOTE_KIND stays English: wiki.js builds on its words)
  const due = n.due && n.status === 'open' && n.due <= new Date().toISOString().slice(0, 10);
  return h('div', { class: `note-row note-${n.kind}` + (n.status === 'done' ? ' done' : '') },
    h('span', { class: 'note-kind', title: label }, icon(ic), label),
    h('div', { class: 'note-text' }, h('span', { html: md(n.text, { inline: true }) }),
      n.outcome ? h('span', { class: 'muted small', text: ' → ' + n.outcome }) : null),
    h('span', { class: 'note-meta' },
      n.skill ? noteSkillChip(n.skill) : null,
      n.ref ? navLink(hrefTo('learn', 'm', n.ref), { class: 'icon-btn', title: tr('The message it came from'), onclick: () => openDock('msg', n.ref) }, icon('link')) : null,
      n.due && n.status === 'open' ? h('span', { class: 'small ' + (due ? 'note-due' : 'muted'), text: due ? tr('due') : tr('due {date}', { date: fmtDate(n.due) }) }) : null,
      n.status === 'done' ? h('span', { class: 'muted small', text: n.closed ? fmtDate(n.closed) : tr('done') }) : null));
}

const DOCK = {
  fterm: (b, id) => foreignTerm(b, id),
  report: (b, file) => {
    const box = h('div', { class: 'group-b' }, h('div', { class: 'muted', text: tr('Loading…') }));
    b.append(h('div', { class: 'report' }, box));
    getJSON('/api/report/' + encodeURIComponent(file)).then(j => {
      box.replaceChildren(rich(j.text, 'hl-scope report-md'));
      // the run's progress log, step by step (joblog.js)
      if (j.log) box.before(h('div', { class: 'actions' }, h('button', { class: 'btn btn-small', id: 'reportLog', onclick: () => openDock('joblog', j.log) }, icon('progress'), tr('Progress log of this run'))));
    }).catch(e => box.replaceChildren(h('div', { class: 'error', text: ts(e.message) })));
  },
  joblog: (b, id) => logPanel(b, id),
  term: (b, id) => termPanel(b, id),
  skill: (b, id) => skillPanel(b, id),
  node: (b, id) => mapView.nodePanel(b, id, app),
  msg: (b, id) => {
    const e = app.d.byId.get(id);
    if (!e) { b.append(h('div', { class: 'empty-row', text: tr('Message {id} not found', { id }) })); return; }
    b.append(h('div', { class: 'actions' },
      navLink(hrefTo('learn', 'm', e.id), { class: 'btn btn-small', onclick: () => learn.reveal(e.id) }, icon('learn'), tr('Show in conversation')),
      h('button', { class: 'btn btn-small', onclick: () => { togglePin(id); renderDock(); } }, icon('pin'), isPinned(id) ? tr('Unpin') : tr('Pin'))));
    b.append(learn.messageNode(e, { compact: true }));
  },
};

// ---------------------------------------------------------------- messages of other topics
// msg:<topic>/<id> links to a message of another topic (a course that builds on an earlier one);
// a bare id, or one with this topic's name, is this topic's. -> { slug: null | other topic, id }
export function msgRef(raw) {
  const m = String(raw || '').match(/^([a-z0-9][a-z0-9-]*)\/(.*)$/);
  return m && m[1] !== app.topic?.slug ? { slug: m[1], id: m[2] } : { slug: null, id: m ? m[2] : String(raw || '') };
}
// -> Promise of { topic, title, media, entry }, kept a minute (a card shown again needs no request)
const others = new Map();
export function otherMsg(slug, id) {
  const k = slug + '/' + id, c = others.get(k);
  if (c && Date.now() - c.at < 60e3) return c.p;
  const p = getJSON(`/api/msg/${encodeURIComponent(slug)}/${encodeURIComponent(id)}`).catch(err => { others.delete(k); throw err; });
  others.set(k, { p, at: Date.now() });
  return p;
}

// ---------------------------------------------------------------- hover cards
// One block of a rendered message, by the name a link gives it (msg:ID#table2-row3): the second
// table, its third body row marked. Kinds: table, fig (drawings and images, in reading order).
// Why: "the third row of the table" sent the learner on a hunt for the table; the link's card
// shows that table, and a click leads to it.
const BLOCK = /^(table|fig)(\d*)(?:-row(\d+))?$/;
// (unique: a passage only when one place holds the words; app.js, a plain link's own words)
export function findBlock(root, name, { unique = false } = {}) {
  const words = passageOf(name);
  if (words != null) return findPassage(root, words, unique);
  const m = String(name || '').match(BLOCK);
  if (!m || !root) return null;
  const all = m[1] === 'table' ? [...root.querySelectorAll('table')].filter(x => !x.closest('.viz'))
    : [...root.querySelectorAll('.viz, .media-fig, img')].filter(x => !x.parentElement.closest('.viz, .media-fig'));
  const el = all[(+m[2] || 1) - 1];
  if (!el) return null;
  const row = m[3] && m[1] === 'table' ? el.querySelectorAll('tbody tr')[+m[3] - 1] : null;
  return { el, row, label: `${m[1] === 'table' ? tr('table|block') : tr('figure|block')}${all.length > 1 ? ' ' + (+m[2] || 1) : ''}${row ? tr(', row {n}', { n: +m[3] }) : ''}` };
}
// A passage named by words from it (msg:ID#"…", markup.js passageOf): the innermost paragraph,
// list item, heading or table cell whose text holds them; in a table, the table with that row
// marked, as #table-row3 shows it. -> { el, row, words, label } or null
const PASSAGE_IN = 'p, li, h1, h2, h3, h4, h5, h6, td, th, dt, dd, .media-cap-text, .choice-t';
// the text a reader sees (a formula's text holds its TeX source as well: left out)
function seenText(el) {
  let s = '';
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: n => (n.parentElement.closest('.katex, .viz, .callout-label') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  while (w.nextNode()) s += w.currentNode.nodeValue;
  return s;
}
function findPassage(root, words, unique = false) {
  const k = passageKey(words);
  if (!k || !root) return null;
  const holds = x => !x.closest('.viz') && passageKey(seenText(x)).includes(k);
  const all = [...root.querySelectorAll(PASSAGE_IN)].filter(holds);
  let el = all[0];
  if (!el) return null;
  // a plain link's own words ("the example", "ATP") said in two places: which one it means can't be
  // told, and a card of the first would show the wrong one as the one meant: the message instead
  if (unique && all.filter(x => !all.some(y => y !== x && x.contains(y))).length > 1) return null;
  for (let inner; (inner = [...el.querySelectorAll(PASSAGE_IN)].find(holds)); ) el = inner;   // (a list item's own paragraph)
  const row = el.closest('tr'), table = row && el.closest('table');
  return { el: table || el, row, words, label: tr('passage|block') };
}
// The words of a passage marked where they stand (in a card, the side panel, the conversation).
// Matched as passageKey matches, so the marks may start and end inside a word's styling.
export function markPassage(el, words, cls = 'passage-mark') {
  const k = passageKey(words);
  if (!k || !el) return null;
  const nodes = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: n => (n.parentElement.closest('.katex, .viz, .callout-label') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  while (w.nextNode()) nodes.push(w.currentNode);
  // the text as passageKey reads it, each of its characters with the node and offset it came from
  let norm = '', space = true;
  const at = [];
  nodes.forEach((n, ni) => {
    let o = 0;
    for (const ch of n.nodeValue) {
      const c = ch.normalize('NFKC').toLowerCase();
      if (/^[\p{L}\p{N}]+$/u.test(c)) { for (const x of c) { norm += x; at.push([ni, o, ch.length]); } space = false; }
      else if (!space) { norm += ' '; at.push([ni, o, ch.length]); space = true; }
      o += ch.length;
    }
  });
  const i = norm.indexOf(k);
  if (i < 0) return null;
  const [n0, o0] = at[i], [n1, o1, l1] = at[i + k.length - 1];
  const marks = [];
  for (let ni = n1; ni >= n0; ni--) {
    let n = nodes[ni];
    const from = ni === n0 ? o0 : 0, to = ni === n1 ? o1 + l1 : n.nodeValue.length;
    if (to <= from || !n.nodeValue.slice(from, to).trim()) continue;
    if (to < n.nodeValue.length) n.splitText(to);
    if (from > 0) n = n.splitText(from);
    const m = document.createElement('mark');
    m.className = cls;
    n.replaceWith(m); m.append(n);
    marks.unshift(m);
  }
  return marks;
}
// A plain msg: link whose words stand in the message ([the goat antibody](msg:…)): its card shows
// the passage that holds them rather than the start of a long message, and a click opens it there.
// Not for words that only point ("my last message", "earlier", "12 Dec", "what it did"): those are
// found in any text and would show a wrong paragraph as the one meant.
const POINTING = new Set(`a an the this that these those it its my your our their his her me you we i here there above below
  earlier later before after last first second third next previous same back then now today yesterday ago on in at of to from
  for with as by and or what which when where how why did does do is was were be said wrote told taught explained asked answered
  see saw shown showed message messages reply replies answer answers question questions recap table tables figure figures
  drawing drawings picture pictures diagram diagram image lesson lessons part one two given again thread
  example examples explanation explanations summary analogy point points idea version note notes section paragraph sentence line lines bit
  jan feb mar apr may jun jul aug sep oct nov dec january february march april june july august september october november december`.split(/\s+/));
export function linkWords(text) {
  const k = passageKey(text);
  const ws = k.split(' ').filter(Boolean);
  if (!ws.some(w => !POINTING.has(w) && !/^\d/.test(w) && w.length > 2)) return null;
  while (ws.length > 1 && LEAD.has(ws[0])) ws.shift();   // "the goat antibody" stands in "a goat antibody made…"
  return ws.join(' ');
}
const LEAD = new Set('a an the this that these those my your our their his her its'.split(' '));

// what msg:#table looks in: the message the link stands in, else the whole text around it (a wiki page)
export function blockRoot(t) {
  let r = t.closest('.msg');
  for (let m = t.closest('.md'); !r && m; m = m.parentElement.closest('.md')) if (!m.parentElement.closest('.md')) r = m;
  return r;
}
// Lead the eye to a block and its row where it stands (the conversation, the side panel).
export function showBlock(root, name, opts) {
  const b = findBlock(root, name, opts);
  if (!b) return false;
  // (inside a folded block, :::nitty or :::details: unfolded, or the scroll goes to nothing to see)
  for (let d = (b.row || b.el).closest('details'); d; d = d.parentElement?.closest('details')) d.open = true;
  (b.row || b.el).scrollIntoView({ block: 'center', behavior: 'smooth' });
  // a passage: its paragraph (or row) flashes and its words stay marked a while
  for (const x of b.words != null ? [b.row || b.el] : [b.el, b.row]) if (x) { x.classList.remove('block-flash'); void x.getBoundingClientRect(); x.classList.add('block-flash'); }
  // (marks left by an earlier click, faded by now, go first: this click's words are marked afresh)
  if (b.words != null) {
    const at = b.row || b.el;
    for (const m of at.querySelectorAll('mark.passage-fade')) m.replaceWith(...m.childNodes);
    at.normalize();
    markPassage(at, b.words, 'passage-mark passage-fade');
  }
  return true;
}

export function hoverCard(t) {
  // the real name and more behind a simplified phrase ([the sensors](more:baroreceptors | …)):
  // optional depth, so it looks unlike a glossary term in the text and in its card
  if (t.classList.contains('moreref')) {
    const [name, detail] = splitMore(t.dataset.more);
    return h('div', { class: 'hc-more' },
      h('div', { class: 'hc-head' }, h('span', { class: 'hc-more-said', text: t.textContent }),
        name ? h('span', { class: 'hc-more-is', text: tr('is called') }) : null, name ? h('b', { class: 'hc-more-name', html: md(name, { inline: true }) }) : null,
        h('span', { class: 'spacer' }), h('span', { class: 'hc-kind', text: tr('more · optional') })),
      detail ? rich(detail, 'hc-body hl-scope') : null);
  }
  // a tip written for this one message ([text](tip:…)): the same card as a glossary term
  if (t.classList.contains('tipref')) {
    return h('div', {},
      // (tip-again: the same words, explained with this note in an earlier message: rich.js linkTerms)
      h('div', { class: 'hc-head' }, h('b', { text: t.textContent }), h('span', { class: 'spacer' }),
        h('span', { class: 'hc-kind', text: t.dataset.from ? tr('note from #{id}', { id: t.dataset.from.split('.')[1] || t.dataset.from }) : tr('in this message') })),
      rich(t.dataset.tip || '', 'hc-body hl-scope'));
  }
  if (t.classList.contains('term') || t.dataset.ref === 'term') {
    const e = termEntry(t.dataset.term || t.dataset.id);
    if (!e) return null;
    const occ = occurrences(e);
    const sk = e.skill ? skillById(app.topic.meta, e.skill) : null;
    return h('div', {},
      h('div', { class: 'hc-head' }, isContext(e) ? null : sk ? lvChip(levelOf(sk.node)) : null, h('b', { text: e.term }), ctxMark(e),
        e.full ? h('span', { class: 'hc-full', html: '— ' + md(e.full, { inline: true }) }) : null,
        h('span', { class: 'spacer' }), e.native ? nativeName(e.native) : null, e.size ? h('span', { class: 'chip', text: e.size }) : null, starBtn(e)),
      rich(e.short, 'hc-body hl-scope', { terms: false }),
      nameNotes(e) ? h('div', { class: 'hc-name' }, ...nameRows(e)) : null,
      e.parts.length ? h('div', { class: 'hc-parts' }, h('span', { class: 'hc-parts-label', text: tr('Built from') }),
        ...e.parts.map(p => termEntry(p) ? h('a', { class: 'ref ref-term', href: refHref('term', p) || '#', draggable: 'false', 'data-ref': 'term', 'data-id': p, text: p }) : h('span', { class: 'muted', text: p }))) : null,
      // (the card stays small: a part of the body itself, not everything that is made in one)
      ...placeButtons('term', e, { inside: false }).map(b => h('div', { class: 'hc-place' }, b)),
      h('div', { class: 'hc-foot', text: `${untaught(e) ? tn(occ.length, 'Mentioned in {n} message', 'Mentioned in {n} messages') + tr(', not explained yet') : tn(occ.length, 'Explained in {n} message', 'Explained in {n} messages')}${termPage(e) ? ' · ' + tr('has its own page') : ''} · ${tr('click for details')}` }));
  }
  if (t.dataset.ref === 'msg') {
    // a message of another topic: fetched (a promise; rich.js shows the card when it is there), drawn with that topic's images
    const r = msgRef(t.dataset.id);
    if (r.slug) return otherMsg(r.slug, r.id).then(x => withMedia(x.topic, x.media, () => msgCard(t, x.entry, x)),
      err => h('div', { class: 'hc-body muted', text: ts(err.message) }));
    return msgCard(t, r.id ? app.d.byId.get(r.id) : null, null);
  }
  if (t.dataset.ref === 'skill') {
    const fd = (app.topic.meta.foundations || []).find(f => f.id === t.dataset.id);
    if (fd) return h('div', {}, h('div', { class: 'hc-head' }, lvChip(fd.level ?? 0), h('b', { text: fd.name })),
      h('div', { class: 'hc-body' + (fd.why ? '' : ' muted'), text: fd.why ? tr('Foundation (from outside this topic): {why}', { why: fd.why }) : tr('Foundation: knowledge from outside this topic') }));
    const s = skillById(app.topic.meta, t.dataset.id);
    if (!s) return null;
    return h('div', {}, h('div', { class: 'hc-head' }, lvChip(levelOf(s.node)), h('b', { text: `${s.id} ${s.name}` })),
      s.summary ? rich(s.summary, 'hc-body', { terms: false }) : h('div', { class: 'hc-body muted', text: tr('No summary yet') }));
  }
  return null;
}

// The card of a msg: link. e: the message (null: not found, or msg:#table, a block of the text the
// link stands in); from: { topic, title } when it is another topic's.
const who = e => (e.role === 'tutor' ? tr('Tutor') : tr('You'));
const topicTagOf = from => (from ? h('span', { class: 'hc-topic', title: tr('A message of another topic: {title}', { title: from.title }), text: from.title }) : null);
// One block of it, whole (a card with half a table sends them hunting again), or a passage, its
// words marked. Of another message: drawn from its text (drawings as a line: a passage or a table
// needs none run). Of the text the link stands in (here: msg:#table): a copy of what is on the page.
// auto: a passage found from the link's own words, only worth a card of its own in a long message.
function blockCard(t, e0, from, block, here, auto = false) {
  const plainText = e0 && (/^table/.test(block) || passageOf(block) != null);
  const full = e0 ? rich(plainText ? previewSource(e0.text, Infinity) : e0.text, 'hc-body hc-msg hc-block hl-scope', { terms: false }) : h('div', { class: 'md hc-body hc-msg hc-block hl-scope' });
  if (auto && full.children.length < 4 && full.textContent.length < 900) return null;
  const b = findBlock(e0 ? full : here, block, { unique: auto });
  if (!b) return null;
  let el = e0 ? b.el : b.el.cloneNode(true);
  (e0 ? b.row : b.row && el.querySelectorAll('tr')[[...b.el.querySelectorAll('tr')].indexOf(b.row)])?.classList.add('hc-row');
  for (const x of [el, ...el.querySelectorAll('.block-flash')]) x.classList.remove('block-flash');
  for (const m of el.querySelectorAll('.passage-mark')) m.replaceWith(...m.childNodes);   // (a copy of a passage shown on the page)
  if (b.words != null) markPassage(el.querySelector('.hc-row') || el, b.words);
  if (el.matches('li')) { const list = document.createElement(el.parentElement?.tagName === 'OL' ? 'ol' : 'ul'); if (list.tagName === 'OL') list.start = [...el.parentElement.children].indexOf(el) + 1; list.append(el); el = list; }
  full.replaceChildren(el);
  const foot = !e0 ? tr('Click to go to it') : from ? tr('Click to open {title} at this place', { title: from.title })
    : auto ? tr('The part about “{words}” · click to open the message there', { words: t.textContent.trim() }) : tr('Click to open the message at this place');
  return h('div', { 'data-w': el.matches('table') ? 640 : 520 }, h('div', { class: 'hc-head' }, h('b', { text: e0 ? who(e0) : tr('Here') }),
    topicTagOf(from), e0 ? h('span', { class: 'muted small', text: shortId(e0.id) }) : null, h('span', { class: 'spacer' }), h('span', { class: 'hc-kind', text: b.label })),
    full, h('div', { class: 'hc-foot', text: foot }));
}
function msgCard(t, e, from) {
  const topicTag = topicTagOf(from);
  if (t.dataset.block) {
    // a link to one table or figure: the card is that block, whole (a card with half a table sends them hunting again).
    // Of another message: drawn from its text. Of the text the link stands in (msg:#table): a copy of what is on the page.
    const e0 = e, here = msgRef(t.dataset.id).id ? null : blockRoot(t);
    const card = blockCard(t, e0, from, t.dataset.block, here);
    if (card) return card;
  }
  if (!e) return h('div', { class: 'hc-body muted', text: t.dataset.block && !msgRef(t.dataset.id).id ? tr('Not found in this message') : tr('Message not found') });
  // a plain link whose words stand in a long message: the passage that holds them (linkWords).
  // (Not another topic's: a click opens that topic at the message, so its card shows the message.)
  const words = !t.dataset.block && !from && linkWords(t.textContent);
  if (words) { const card = blockCard(t, e, from, `"${words}"`, null, true); if (card) return card; }
  return h('div', {}, h('div', { class: 'hc-head' }, h('b', { text: who(e) }), topicTag, h('span', { class: 'muted small', text: shortId(e.id) })),
    rich(previewSource(e.text), 'hc-body hc-msg hl-scope', { terms: false }),
    h('div', { class: 'hc-foot', text: from ? tr('Click to open {title} at this message', { title: from.title }) : tr('Click to open in the side panel') }));
}
