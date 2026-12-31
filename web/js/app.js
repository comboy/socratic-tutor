// App shell: data, live updates, routing, toolbar, skills sidebar, theme, resizing, keys.
// Inspector panels: panels.js · search: search.js · tutor status: tutor.js · views: learn/map/tree/wiki/notebook/questions.
// The UI's language (i18n.js): imported first, so the static shell (index.html) is translated
// before anything else runs.
import { t, tn, LANG, AUDIENCE } from './i18n.js';
// A read-only copy (bin/learn readonly): readonly.js answers the requests, RO leaves out the writing.
import { RO, markReadOnly } from './readonly.js';
import { h, $, $$, store, phoneWanted, phoneLayout, onPhone, flatSkills, levelOf, overall, meter, levelScale, fmtLevel, LEVEL_NAMES, relDays, derive, daysAgo, lvClass, lvChip, navLink, forBrowser } from './util.js';
import { configure, linkTerms } from './rich.js';
import { roundState } from './rounds.js';
import { onPhoneNow } from './journal.js';
import { topicTips, termMatcher } from './terms.js';
import { icon, hydrateIcons } from './icons.js';
import { openDock, renderDock, setDock, dockStepBack, dropDockSteps, hoverCard, group, showBlock, blockRoot, msgRef, starKeys, linkWords } from './panels.js';
import { openSearch } from './search.js';
import { renderStatus, togglePopover, onTutors } from './tutor.js';
import { toggleAway, onJobs, renderAwayBtn, onJobLog } from './away.js';
import { renderNewTopic } from './newtopic.js';
import * as learn from './learn.js';
import * as mapView from './map.js';
import * as tree from './tree.js';
import * as wiki from './wiki.js';
import * as notebook from './notebook.js';
import { loaded as componentsLoaded } from './components.js';
import * as system from './system.js';
import * as questions from './questions.js';
import * as waiting from './waiting.js';
import { unsaved, writing } from './unsaved.js';
import * as joblog from './joblog.js';
import { shortcutFor } from './keys.js';
import { bigBack } from '../viz/big.js';
import { startDrafts, draftsChanged, pull as pullDrafts } from './drafts.js';
import { backOver, without } from './back.js';

export const app = {
  topics: [], topic: null, d: null, status: { phase: 'offline', queued: 0 },
  view: 'learn', args: [], dockStack: [], learner: null,
  waiting: { asks: { open: [], answered: [] }, needs: { open: [], closed: [] } },   // what waits for the learner (GET /api/waiting)
  update: null,                      // a newer version of the app on its remote (GET /api/update)
};
// system: the toolbar's gear page (settings, feedback, instructions, status). `tell` was
// its name when it had two tabs: old links and bookmarks go on working.
const VIEWS = { learn, map: mapView, tree, wiki, notebook, questions, system, tell: system, waiting, log: joblog };
// a read-only copy has no settings to change, nothing waiting and no tutor: those pages are not in it
if (RO) { delete VIEWS.system; delete VIEWS.tell; delete VIEWS.waiting; delete VIEWS.log; }

// ---------------------------------------------------------------- data
// Every request the learner may wait on has a deadline. A browser keeps at most 6 connections to
// a host over plain http, and a request with none free waits for one without end and without an
// error: the page just says "Sending…" or "Loading…" for ever (2026-12-03, several tabs open from
// another machine). Better a clear message, and a way out, after a while.
export const NO_ANSWER = t('The server didn’t answer. Too many tabs of this app open? Close the others and try again.');
export async function fetchT(url, opts = {}, ms = 20e3) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); }
  catch (e) { throw e.name === 'AbortError' ? new Error(NO_ANSWER) : e; }
  finally { clearTimeout(timer); }
}
export async function getJSON(u, ms) {
  const r = await fetchT(u, {}, ms);
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { status: r.status });
  return j;
}
// A learner's message must never vanish. Each try has a deadline (a request can otherwise wait
// forever, e.g. for a free connection), network failures are retried for a while (the server
// restarts after code changes), and the client id lets the server recognise a retry of a message
// it already saved, so nothing is posted twice. A refusal from the server (4xx) is final.
export async function send(kind, text, extra = {}) {
  const cid = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  // (from a phone: the tutor is told, and teaches to it; docs/method.md "Teaching to the phone")
  const j = await postJSON('/api/send', { topic: app.topic.slug, kind, text, ...extra, ...(onPhone() ? { via: 'phone' } : {}), cid });
  ingest([j]);
  return j;
}
// "Show it now" on replies the app holds until the learner's next send (journal.js queueState):
// a journal entry, so every device and the stats agree on when they were shown
export async function revealHeld() {
  const j = await postJSON('/api/reveal', { topic: app.topic.slug });
  ingest([j]);
  return j;
}
// (deadline: for all the tries together, so a request that waits for a free connection ends in
// about 20 s with a message, not after five full timeouts)
export async function postJSON(url, body, { tries = 5, timeout = 8000, deadline = Math.max(20e3, timeout) } = {}) {
  let last = null;
  const t0 = Date.now();
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise(r => setTimeout(r, Math.min(4000, 600 * 2 ** (i - 1))));
    const left = deadline - (Date.now() - t0);
    if (i && left < 1000) break;
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), Math.min(timeout, left));
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
      const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
      if (!r.ok) { const e = new Error(j.error || `HTTP ${r.status}`); e.final = true; throw e; }
      return j;
    } catch (e) {
      if (e.final) throw e;
      last = e;
    } finally { clearTimeout(timer); }
  }
  throw new Error(last?.name === 'AbortError' ? NO_ANSWER : t("the learn server didn't answer ({why}). Is bin/learn still running in its terminal?", { why: last?.message || t('unreachable') }));
}
// -> false when the topic is gone (its folder deleted while the page had it: the server says 404;
// a read-only copy, null), for the caller to move off it; anything else is thrown as before
// wanted: still what the page is to show when the answer comes? null when not (nothing is shown)
async function loadTopic(slug, keepJournal = false, wanted = () => true) {
  let t;
  try { t = await getJSON('/api/topic/' + slug); } catch (e) { if (!wanted()) return null; if (e.status === 404) return false; throw e; }
  if (!wanted()) return null;
  if (!t?.meta) return false;
  showTopic(t, keepJournal);
  return true;
}
// The open topic is no longer there (deleted by hand, #15 of 2026-12-21): the topic list again,
// and route() takes the page to the one with the latest activity (or the new-topic page when none
// is left), as for an address that names no topic. Nothing to say: it went outside the app.
// (The 'topics' event and a 'topic' one for its files come together: one move, not two.)
let movingOff = false;
async function topicGone() {
  app.topics = await getJSON('/api/topics');
  renderTopicSel();
  if (movingOff || !app.topic || app.topics.some(t => t.slug === app.topic.slug) || app.view === 'new') return;
  movingOff = true;
  try {
    if (store.get('topic', null) === app.topic.slug) store.set('topic', null);
    if (!app.topics.length) app.topic = null;   // (the new-topic page, as on a first start)
    history.replaceState(null, '', '#/');
    await route();
  } finally { movingOff = false; }
}
// what the topic's files said when last shown (all but the journal), to tell after a gap in the
// live updates which of them changed meanwhile: the same 'topic' events, by file, that the gap missed
let shownSig = {};
const PART = { meta: 'topic.json', nativeLanguage: 'topic.json', glossary: 'glossary.md', tags: 'tags.json', media: 'media', map: 'map.json',
  notes: 'notes.json', progress: 'progress.md', cheatsheet: 'cheatsheet.md', cheatsheetAt: 'cheatsheet.md', cheatsheetArchive: 'cheatsheet-archive.md', log: 'log.md', pages: 'pages', termPages: 'terms', starred: 'starred.json' };
const topicSig = t => Object.fromEntries(Object.keys(t).filter(k => k !== 'journal').map(k => [k, JSON.stringify(t[k])]));
const changedParts = t => { const now = topicSig(t); return [...new Set(Object.keys({ ...now, ...shownSig }).filter(k => now[k] !== shownSig[k]).map(k => PART[k] || k))]; };
function showTopic(t, keepJournal = false) {
  shownSig = topicSig(t);
  if (keepJournal && app.topic?.slug === t.slug) t.journal = app.topic.journal;
  app.topic = t;
  app.d = derive(t);
  configure({ terms: t.glossary, media: { slug: t.slug, index: t.media || {} }, foundations: (t.meta.foundations || []).map(f => f.id), legend: Array.isArray(t.meta.legend) ? t.meta.legend : [], tips: tipsOf(t),
    skills: Array.isArray(t.meta.skills) ? t.meta.skills : [], target: Number(t.meta.target) || null });
  document.title = `${t.meta.title} · learn`;
  renderViewCounts();
  onTutors();
}
// The Questions button says how many kept questions are still open (the same number the wiki's
// main page shows): a plain grey count, not a badge, since nothing here asks for attention.
function renderViewCounts() {
  const b = $('.views a[data-view="questions"]');
  if (!b) return;
  const n = (app.topic?.notes?.items || []).filter(x => x.kind === 'question' && x.status !== 'done').length;
  b.querySelector('.count')?.remove();
  if (n) b.append(h('span', { class: 'count', title: tn(n, '{n} kept question still open', '{n} kept questions still open'), text: String(n) }));
}
// the topic's hover notes, for the same words anywhere in it (terms.js topicTips)
const tipsOf = t => { const g = termMatcher(t.glossary); return topicTips(t.journal, p => !!g.lookup(p)); };
function ingest(entries) {
  const known = new Set(app.topic.journal.map(e => e.id));
  const fresh = entries.filter(e => !known.has(e.id));
  if (!fresh.length) return;
  app.topic.journal.push(...fresh);
  app.topic.journal.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  app.d = derive(app.topic);
  // a new hover note: the same words in the messages already drawn get it too (the new message is drawn with it)
  const newTip = fresh.some(e => e.role === 'tutor' && (e.text || e.newText || '').includes('](tip:'));
  if (newTip) configure({ tips: tipsOf(app.topic) });
  if (fresh.some(e => e.role === 'tutor' && e.kind === 'message' && !e._held) && document.hidden) { unread++; document.title = `(${unread}) ${app.topic.meta.title} · learn`; }
  VIEWS[app.view]?.onEntries?.(fresh);
  if (newTip) for (const b of document.querySelectorAll('#thread .msg-body')) linkTerms(b);
  if (fresh.some(e => e.kind === 'level' || e.kind === 'grade')) renderLeft();
  if (fresh.some(e => e.kind === 'correction')) renderDock();   // a pinned or opened message that was just corrected
}
let unread = 0;
document.addEventListener('visibilitychange', () => { if (!document.hidden && app.topic) { unread = 0; document.title = `${app.topic.meta.title} · learn`; } });

// ---------------------------------------------------------------- live updates
// One event stream per browser, not one per tab. A browser keeps at most 6 connections to a host
// over plain http and each open stream holds one, so with enough tabs of the app open a send
// waited for ever for a free connection: the message never left the page. So the tabs elect one
// (a Web Lock, released when that tab closes) to hold the stream and relay its events to the
// others (BroadcastChannel); every tab, hidden or not, stays live.
// Web Locks exist only in a secure context (https, or this machine's own localhost), and the app
// reached from another machine over plain http is not one: there each open tab held its own
// stream, and 6 tabs hung the page (2026-12-03). There, a tab gives up its stream a little while
// after it is hidden and opens it again, catching up on what it missed, when it is shown: only the
// tabs in view hold one. (A hidden tab then no longer counts new replies in its title; a
// BroadcastChannel election without locks would keep that, but hidden tabs' timers are throttled
// to once a minute, which makes a heartbeat unreliable.)
const HIDDEN_GRACE_MS = 5000;
let stale = false;   // live updates were interrupted: the next 'up' fetches everything again
function connect() {
  if (typeof BroadcastChannel === 'function' && navigator.locks) {
    const bus = new BroadcastChannel('learn-events');
    bus.onmessage = ev => onEvent(ev.data);
    navigator.locks.request('learn-events', () => new Promise(() => openStream(m => { bus.postMessage(m); onEvent(m); })));
    return;
  }
  let stop = null, timer = null;
  const sync = () => {
    clearTimeout(timer);
    if (!document.hidden) { if (!stop) stop = openStream(onEvent); }
    else if (stop) timer = setTimeout(() => { stop(); stop = null; stale = true; }, HIDDEN_GRACE_MS);
  };
  document.addEventListener('visibilitychange', sync);
  if (document.hidden) stale = true;   // (opened in the background: whenever it is first shown, it catches up)
  sync();
}
// -> a function that closes the stream for good
function openStream(deliver) {
  let es = null, retry = null, closed = false;
  const start = () => {
    es = new EventSource('/api/events');
    es.onmessage = ev => deliver(JSON.parse(ev.data));
    es.onopen = () => deliver({ type: 'up' });
    es.onerror = () => {
      deliver({ type: 'down' });
      // the browser retries by itself, except after some failures: then start over
      if (es.readyState === EventSource.CLOSED && !closed) retry = setTimeout(start, 2000);
    };
  };
  start();
  return () => { closed = true; clearTimeout(retry); es.close(); };
}
async function onEvent(m) {
  if (m.type === 'status') { app.status = m; renderStatus(); VIEWS[app.view]?.onStatus?.(); }
  else if (m.type === 'entries' && m.topic === app.topic?.slug) ingest(m.entries);
  else if (m.type === 'topic' && m.topic === app.topic?.slug) {
    const stars = starKeys();
    const got = await loadTopic(m.topic, true, () => app.topic?.slug === m.topic);   // (they may have moved to another course meanwhile)
    if (got === null) return;
    if (!got) return topicGone();
    // a star this window put on (panels.js toggleStar) is drawn already: a redraw would only take
    // the page's place and its filter away from under the learner's pointer
    if (m.part === 'starred.json' && starKeys() === stars) return;
    renderLeft(); VIEWS[app.view]?.onTopic?.(m.part); renderDock();
  }
  else if (m.type === 'setup') { if (m.language !== LANG || (m.audience === 'child') !== (AUDIENCE === 'child')) location.reload(); }   // (chosen in another tab, before the first topic: newtopic.js)
  else if (m.type === 'topics') await topicGone();   // (a topic added or gone; the open one gone: off it)
  else if (m.type === 'learner') { app.learner = null; VIEWS[app.view]?.onLearner?.(); onJobs(); }
  else if (m.type === 'tutors') { onTutors(true); VIEWS[app.view]?.onTutors?.(); }
  else if (m.type === 'jobs') onJobs();
  else if (m.type === 'joblog') onJobLog(m);
  else if (m.type === 'needs') loadWaiting();
  else if (m.type === 'drafts') draftsChanged(m.seq);
  else if (m.type === 'update') loadUpdate();
  else if (m.type === 'reload-ui') uiChanged(m.file);
  else if (m.type === 'down') { stale = true; app.status = { offline: true }; renderStatus(); VIEWS[app.view]?.onStatus?.(); }
  // (re)connected: fetch what was missed while the stream was down (or closed in a hidden tab):
  // the new entries always; after a gap, also the topic list, the jobs, the learner's files, and
  // the topic's own files if they changed (a redraw only then: it would restart the drawings)
  else if (m.type === 'up') {
    const gap = stale; stale = false;
    loadWaiting(); loadUpdate();
    if (!document.hidden) pullDrafts();   // (hidden: when it is looked at)
    if (gap) { onEvent({ type: 'topics' }).catch(() => {}); onEvent({ type: 'learner' }); }
    if (!app.topic) return;
    const t = await getJSON('/api/topic/' + app.topic.slug).catch(() => null);
    if (!t || t.slug !== app.topic.slug) return;
    ingest(t.journal);
    const parts = gap ? changedParts(t) : [];
    if (parts.length) { showTopic(t, true); renderLeft(); for (const part of parts) VIEWS[app.view]?.onTopic?.(part); renderDock(); }
  }
}

// ---------------------------------------------------------------- routing
// the address of a view of this topic: what go() goes to, and a link's href (util.js navLink)
export const hrefTo = (view, ...args) => `#/${app.topic.slug}/${view}${args.length ? '/' + args.map(encodeURIComponent).join('/') : ''}`;
export function go(view, ...args) {
  const hash = hrefTo(view, ...args);
  const to = () => {
    if (location.hash !== hash) { location.hash = hash; return; }
    // (asked for again, not come back to: learn-place.js arrive. Nothing in route waits before the view is told)
    app.again = true; route(); app.again = false;
  };
  // a phone, from inside a panel over the screen (a term's "Read its page", a skill's "Wiki page"):
  // the panel's history entries go first, and the new place comes on the entry under them. Pushed
  // over them, they stayed behind it, and Back from the page went to them: Back presses that did
  // nothing visible, as many as the panel had steps. A picture full screen (viz/big.js:
  // a link in its note, a term tapped in it on a wiki page) the same: an entry each, which its
  // popstate takes down.
  const st = history.state || {};
  const n = phoneLayout() ? (overlayOpen() && st.overlay ? Math.max(dropDockSteps(), st.dockStep || 0) + 1 : 0) + (st.vizBig || 0) : 0;
  if (n) {
    document.body.classList.add('left-closed'); $('#leftToggle').classList.remove('on');
    document.body.classList.remove('dock-open'); $('#dockBtn').classList.remove('on');
    closingByBack = true; afterBack = to; backOver(n, bare); return;
  }
  to();
}
// A course takes a moment to load, and the address can move on meanwhile (Back pressed right after
// a link into another course): the course arriving last was then shown under the address of the one
// they had gone back to. Only the newest move shows what it loaded.
let moves = 0;
async function route() {
  const move = ++moves;
  if (app.view === 'learn') learn.leave();   // (where they were reading, for when they come back: learn-place.js)
  const hash = location.hash.replace(/^#\/?/, '');
  // #/new?goal=…: the new-topic page (also the first screen when there are no topics)
  if ((/^new(\?|$)/.test(hash) && !RO) || !app.topics.length) {
    app.view = 'new';
    $$('.views a').forEach(b => b.classList.remove('on'));
    document.body.dataset.view = 'new';
    document.body.classList.toggle('no-topics', !app.topics.length);
    renderTopicSel();
    renderNewTopic($('#center'), new URLSearchParams(hash.split('?')[1] || '').get('goal') || '');
    return;
  }
  document.body.classList.remove('no-topics');
  const parts = hash.split('/').filter(Boolean).map(decodeURIComponent);
  let [slug, view = 'learn', ...args] = parts;
  if (!slug || !app.topics.some(t => t.slug === slug)) slug = store.get('topic', null);
  if (!app.topics.some(t => t.slug === slug)) slug = [...app.topics].sort((a, b) => (b.last || '').localeCompare(a.last || ''))[0]?.slug;   // the latest activity
  // the Notebook took Stats' place (its Progress tab has the statistics), and the wiki's tabs that
  // are not the wiki (cheat sheet, you, sessions, tutor notes, skills) moved there: old links,
  // bookmarks and the tutor's [..](wiki:cheatsheet) lead to the same thing
  const was = view;
  if (view === 'stats') { view = 'notebook'; args = ['progress']; }
  if (view === 'wiki' && notebook.MOVED.has(args[0])) view = 'notebook';
  if (view !== was) history.replaceState(null, '', `#/${slug}/${view}${args.length ? '/' + args.map(encodeURIComponent).join('/') : ''}`);
  if (!VIEWS[view]) view = 'learn';
  // Questions was a tab of the wiki until it got its own place in the top bar: old links, bookmarks
  // and the tutor's [..](wiki:questions) go on working
  if (view === 'wiki' && args[0] === 'questions') { view = 'questions'; args = []; history.replaceState(null, '', `#/${slug}/questions`); }
  const switched = app.topic?.slug !== slug;
  if (switched && app.cameFrom?.to !== slug) app.cameFrom = null;   // (moved on: the way back is no longer theirs to want)
  // (a topic the menu still lists whose folder has gone: off it, as when the server says so)
  const got = switched ? await loadTopic(slug, false, () => move === moves) : true;
  if (got === null) return;
  if (!got) { if (app.topics.some(t => t.slug === slug)) { app.topics = app.topics.filter(t => t.slug !== slug); return route(); } return; }
  if (switched) { store.set('topic', slug); renderLeft(); renderTopicSel(); app.dockStack = []; renderDock(); phoneOpened(); }
  // (opened without one: the address names the course now, so Back returns to this one and not to the last one used)
  if (!parts.length) history.replaceState(history.state, '', hrefTo(view));
  const prev = app.view;
  app.view = view; app.args = args;
  // the top bar's views are links to this topic's (#212: Ctrl/⌘-click opens one in a new tab)
  $$('.views a').forEach(b => { b.classList.toggle('on', b.dataset.view === view); b.setAttribute('href', hrefTo(b.dataset.view)); });
  $('#systemBtn')?.classList.toggle('on', VIEWS[view] === system);
  $('#awayBtn')?.classList.toggle('here', view === 'waiting' || view === 'log');
  document.body.dataset.view = view;
  // (a phone: what the address leads to is in the middle, under a panel that would hide it)
  if (phoneLayout()) closeOverlays();
  if (switched || prev !== view || !$('#center').firstChild || VIEWS[view].routeAlways) VIEWS[view].render($('#center'), app, args);
  else VIEWS[view].update?.(args);
  if (prev === 'new') renderTopicSel();
}
// A msg:<topic>/<id> link: open that topic's conversation at the message. Where the learner was is
// kept twice: the browser's Back comes to the message the link stood in (not the end of the
// conversation), and the learn view there shows a "Back to <topic>" button (app.cameFrom) until
// they go back or move on to another topic.
function openElsewhere(slug, id, el) {
  if (!app.topics.some(t => t.slug === slug)) return;
  const at = app.view === 'learn' && el?.closest('.msg[id^="m-"]')?.id.slice(2);
  const here = at && app.d.byId.has(at) ? `#/${app.topic.slug}/learn/m/${at}` : location.hash || `#/${app.topic.slug}/${app.view}`;
  if (here !== location.hash) history.replaceState(null, '', here);
  app.cameFrom = { slug: app.topic.slug, title: app.topic.meta.title, hash: here, to: slug };
  app.revealBlock = el?.dataset.block ? { id, block: el.dataset.block } : null;
  history.pushState({ from: here }, '', `#/${slug}/learn/m/${id}`);
  route();
}
// the "Back to <topic>" button: the browser's own Back when that leads there (no extra history entry)
export function goBack() {
  const c = app.cameFrom;
  if (!c) return;
  if (history.state?.from === c.hash) history.back(); else location.hash = c.hash;
}
export async function refreshTopics() { app.topics = await getJSON('/api/topics'); renderTopicSel(); }
export async function learner() { if (!app.learner) app.learner = await getJSON('/api/learner'); return app.learner; }
window.addEventListener('hashchange', route);

// ---------------------------------------------------------------- toolbar
function renderTopicSel() {
  $('#topicSel').replaceChildren(...app.topics.map(t => h('option', { value: t.slug, text: t.title, selected: t.slug === app.topic?.slug && app.view !== 'new' })),
    ...(RO ? [] : [h('option', { value: '__new', text: t('+ New topic…'), selected: app.view === 'new' })]));
  topicName();
}
// the name as the phone shows it: over the select, on two lines if it needs them (a select cuts its
// text at its edge, and seven controls left the name ten letters at 390 px; phone.css)
function topicName() { const n = $('.topic-name'); if (n) n.textContent = $('#topicSel').selectedOptions[0]?.text || ''; }   // (n: an index.html from before it)
export const THEMES = ['auto', 'light', 'dark'];
export const getTheme = () => store.get('theme', 'auto');
// the toolbar button cycles; System → Settings has the three as buttons
export function setTheme(th) {
  store.set('theme', th);
  if (th === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = th;
  const b = $('#themeBtn');
  b.replaceChildren(icon(th === 'auto' ? 'auto' : th === 'light' ? 'sun' : 'moon'));
  b.title = t('Theme: {theme} (click to switch)', { theme: th === 'auto' ? t('follows the system') : t(th + '|theme') });
  VIEWS[app.view]?.onTheme?.();
}

// ---------------------------------------------------------------- waiting on the learner
// The agents' decisions (questions.md) and what only the learner can fix (needs-you.md), on one
// page behind the away button (waiting.js). The away button carries the count of what is open and
// not put off ("Not now"), so it is noticed without interrupting the lesson (away.js draws it).
export async function loadWaiting() {
  try { app.waiting = await getJSON('/api/waiting'); } catch { return; }   // an older server: no count
  renderMarks();
  if (app.view === 'waiting') waiting.onWaiting();
  if (VIEWS[app.view] === system) system.onWaiting();
}
export function setWaiting(v) { app.waiting = v; renderMarks(); if (VIEWS[app.view] === system) system.onWaiting(); }
// -> how many things wait for the learner now (decisions put off are not counted until they return)
export const waitingCount = () => app.waiting.asks.open.filter(q => !q.later).length + app.waiting.needs.open.length;
export const waitingAny = () => app.waiting.asks.open.length + app.waiting.needs.open.length;
setInterval(() => { if (app.waiting.asks.open.some(q => q.later)) loadWaiting(); }, 3600e3);   // (a decision put off comes back after a few days)
function renderMarks() {
  renderAwayBtn();
  const b = $('#systemBtn'), up = updateOffered();
  if (!b) return;
  b.querySelector('.badge-n')?.remove();
  b.querySelector('.badge-dot')?.remove();
  b.title = (up ? tn(up, 'A newer version of the app is out ({n} change): click to see what changed.', 'A newer version of the app is out ({n} changes): click to see what changed.') + ' ' : '')
    + t('System: how the tutors should work with you, changes you want in the app, settings, keyboard shortcuts (?), status');
  if (up) b.append(h('span', { class: 'badge-dot', id: 'updateMark' }));
}

// ---------------------------------------------------------------- a newer version of the app
// The code repo's remote has commits this checkout doesn't (app/update.js, checked about once a
// day). A dot on the gear, not a popup: the owner asked for exactly that (2026-12-02). The System
// page's Status tab lists what changed and has the button. A checkout that has diverged (an
// agent's commits not pushed) gets no dot: the learner can't act on it; Status still says so.
export async function loadUpdate() {
  try { app.update = await getJSON('/api/update'); } catch { return; }   // an older server: no dot
  renderMarks();
  if (VIEWS[app.view] === system) system.onUpdate();
}
// -> how many commits are on offer (0: none)
export const updateOffered = () => { const u = app.update; return u?.available && u.behind > 0 && !u.ahead ? u.behind : 0; };
// the gear opens Status once for a version not seen yet (by the remote's newest commit)
const updateKey = () => app.update?.incoming?.[0]?.hash || '';
export const updateUnseen = () => updateOffered() > 0 && store.get('updateSeen', '') !== updateKey();
export function updateSeen() { if (updateOffered()) store.set('updateSeen', updateKey()); }

// ---------------------------------------------------------------- left: skills sidebar
export function renderLeft() {
  const m = app.topic.meta, el = $('#left');
  const collapsed = store.get('collapsed:' + app.topic.slug, {});
  const ov = overall(m);
  const sel = app.dockStack[app.dockStack.length - 1];
  const tree = h('div', { class: 'tree' });
  for (const s of flatSkills(m.skills)) {
    if (s.parent && collapsed[s.parent]) continue;
    const lv = levelOf(s.node), kids = s.children?.length;
    // (a link to the skill's wiki page, for a new tab; a plain click opens it in the side panel)
    tree.append(navLink(hrefTo('wiki', 'skill', s.id), {
      class: `trow ${s.depth ? 'child' : 'parent'}` + (m.focus === s.id ? ' focus' : '') + (lv === 0 ? ' fog' : '') + (sel?.type === 'skill' && sel.id === s.id ? ' sel' : ''),
      title: `${s.id} ${s.name} · ${t('level {l}/5', { l: fmtLevel(lv) })}${m.focus === s.id ? ' · ' + t('current focus') : ''}`,
      onclick: () => openDock('skill', s.id),
    },
      // Rows give their width to the name (the learner reads this at high zoom, where the old fold
      // button + number + inline bar left the text a few letters): a sub-skill is indented by a few
      // pixels and has no empty fold slot; a chapter's progress is a thin bar under its title.
      s.depth ? null : kids ? h('button', { class: 'tw' + (collapsed[s.id] ? '' : ' open'), title: collapsed[s.id] ? t('Expand') : t('Collapse'),
        onclick: e => { e.stopPropagation(); e.preventDefault(); collapsed[s.id] = !collapsed[s.id]; store.set('collapsed:' + app.topic.slug, collapsed); renderLeft(); } }, icon('chev')) : h('span'),
      h('span', { class: 'sid', text: s.id }),
      h('span', { class: 'name', text: s.name }),
      h('span', { class: 'right' }, m.focus === s.id ? h('span', { class: 'focus-tag', text: t('now|focus') }) : null, lvChip(lv)),
      kids && !s.depth ? meter(lv, null, 'under') : null));
    if (s.depth > 1) tree.lastChild.style.paddingLeft = 18 + (s.depth - 1) * 10 + 'px';
  }
  const lastCheck = lastChecks();
  const due = flatSkills(m.skills).filter(s => !s.children?.length && (s.level || 0) >= 2)
    .map(s => ({ s, last: lastCheck.get(s.id) || null })).map(x => ({ ...x, age: x.last ? daysAgo(x.last) : 999 }))
    .filter(x => x.age >= 2).sort((a, b) => b.age - a.age || a.s.level - b.s.level);
  // the tutor's own review notes (notes.json) come first: they say exactly what to re-test
  const today = new Date().toISOString().slice(0, 10);
  const noteDue = (app.topic.notes?.items || []).filter(n => n.kind === 'review' && n.status === 'open' && (!n.due || n.due <= today));
  const noteSkills = new Set(noteDue.map(n => n.skill));
  due.splice(0, due.length, ...noteDue.map(n => ({ note: n, s: (n.skill && flatSkills(m.skills).find(x => x.id === n.skill)) || { id: n.skill || '', name: '', level: 0 } })),
    ...due.filter(x => !noteSkills.has(x.s.id)));
  // (the first eight, and a row that says how many there are and shows them: a list is never cut
  // without saying so, and the count is all of them)
  const dueShown = dueAll ? due : due.slice(0, DUE_SHOWN);
  const anyCollapsed = Object.values(collapsed).some(Boolean), rnd = roundState(m);
  el.replaceChildren(
    // (a phone: the sidebar covers the screen, and closes from its top: app.js, "the side panels are overlays")
    h('div', { class: 'phone-head' }, h('b', { text: t('Skills') }), h('span', { class: 'spacer' }),
      h('button', { class: 'icon-btn', id: 'leftClose', title: t('Close'), 'aria-label': t('Close the skills panel'), onclick: () => setLeft(false) }, icon('close'))),
    group(t('Progress'), h('div', { class: 'prog ' + lvClass(ov) },
      h('div', { class: 'prog-title', text: m.title, title: m.title }),
      h('div', { class: 'prog-row' }, h('span', { class: 'prog-big' }, fmtLevel(Math.round(ov * 10) / 10), h('small', { text: ' / 5' })), h('span', { class: 'prog-name', text: LEVEL_NAMES[Math.round(ov)] })),
      meter(ov, m.target, 'big', rnd?.level),
      h('div', { class: 'prog-sub' }, h('span', { text: t('Target {n} · {name}', { n: m.target, name: LEVEL_NAMES[m.target] }) }), h('span', { text: `${Math.round(ov / 5 * 100)}%` })),
      rnd ? h('div', { class: 'prog-round' + (rnd.done ? ' done' : ''), title: t('Taught in rounds: every skill to level {level} ({name}) before any goes deeper', { level: rnd.level, name: LEVEL_NAMES[rnd.level] })
          + (rnd.final ? t('; this is the last round, to the target') : t(', then the next round; the last one is the target, {target}', { target: rnd.target }))
          + '. ' + t('{there} of {total} skills are there.', { there: rnd.there, total: rnd.total }) },
        h('span', {}, h('b', { text: t('Round {n}', { n: rnd.n }) }), t(' · every skill to {level}', { level: rnd.level })), h('span', { text: rnd.done ? t('done|round') : t('{there} of {total}', { there: rnd.there, total: rnd.total }) })) : null)),
    group([t('Skills'), h('span', { class: 'count', text: String(flatSkills(m.skills).filter(s => !s.children?.length).length) }), h('span', { class: 'spacer' }),
      h('button', { class: 'linkish small', text: anyCollapsed ? t('Expand all') : t('Collapse all'), onclick: () => {
        const next = {}; if (!anyCollapsed) for (const s of m.skills) if (s.children?.length) next[s.id] = true;
        store.set('collapsed:' + app.topic.slug, next); renderLeft();
      } })],
      m.skills?.length ? tree : h('div', { class: 'empty-row', text: t('No skills yet: the tutor maps the topic after your first answers.') }), h('div', { class: 'legend-row' }, levelScale())),
    group([t('Due for review'), h('span', { class: 'count', text: due.length ? String(due.length) : '' })],
      due.length ? h('div', { class: 'review-list' }, ...dueShown.map(x => h('div', { class: 'rv' + (x.note ? ' rv-note' : '') },
        lvChip(x.s.level),
        (x.s.id ? (a, ...k) => navLink(hrefTo('wiki', 'skill', x.s.id), a, ...k) : (a, ...k) => h('span', a, ...k))({ class: 'rv-name', text: x.note ? x.note.text : `${x.s.id} ${x.s.name}`, title: x.note ? x.note.text : x.s.name, onclick: () => x.s.id && openDock('skill', x.s.id) }),
        learn.tutorButton({ icon: 'quiz', label: t('Quiz me'), title: t('Ask the tutor for a review question on this'), text: x.note
          ? `review ${x.s.id}: re-test me on note ${x.note.id} ("${x.note.text}")` : `review ${x.s.id} (${x.s.name}): give me a spaced-review question` }),
        h('span', { class: 'rv-age', text: x.note ? t('tutor’s note · {skill}', { skill: `${x.s.id} ${x.s.name}` }) : x.last ? t('checked {when}', { when: relDays(x.last) }) : t('not checked in the web UI yet') }))),
        due.length > DUE_SHOWN ? h('button', { class: 'rv-more linkish small', id: 'dueMore', onclick: () => { dueAll = !dueAll; renderLeft(); } }, dueAll ? t('Show fewer') : t('Show all {n}', { n: due.length })) : null)
        : h('div', { class: 'empty-row', text: t('Nothing due. Skills at level 2+ appear here after a couple of days without a check.') })),
  );
}
const DUE_SHOWN = 8;
let dueAll = false;
export function lastChecks() {
  const out = new Map();
  for (const e of app.d.grades.values()) if (e.skill) out.set(String(e.skill), e.ts);   // (a changed grade is no new check: journal.js finalGrades)
  return out;
}

// ---------------------------------------------------------------- resizable panes
function initResizers() {
  const root = document.documentElement;
  const w = store.get('widths', {});
  if (w.left) root.style.setProperty('--left-w', w.left + 'px');
  if (w.dock) root.style.setProperty('--dock-w', w.dock + 'px');
  for (const rz of $$('.rz')) {
    rz.addEventListener('mousedown', e => {
      e.preventDefault();
      const which = rz.dataset.rz;
      rz.classList.add('drag'); document.body.classList.add('resizing');
      const move = ev => {
        const v = which === 'left' ? Math.max(220, Math.min(560, ev.clientX)) : Math.max(280, Math.min(760, window.innerWidth - ev.clientX));
        root.style.setProperty(which === 'left' ? '--left-w' : '--dock-w', v + 'px');
        w[which] = v;
      };
      const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); rz.classList.remove('drag'); document.body.classList.remove('resizing'); store.set('widths', w); };
      document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
    });
    rz.addEventListener('dblclick', () => { root.style.removeProperty(rz.dataset.rz === 'left' ? '--left-w' : '--dock-w'); delete w[rz.dataset.rz]; store.set('widths', w); });
  }
}
function setLeft(open) {
  document.body.classList.toggle('left-closed', !open); $('#leftToggle').classList.toggle('on', open);
  if (phoneLayout()) { if (open) { setDock(false); overlayShown(); } else overlayHidden(); }
  else store.set('leftOpen', open);
}

// ---------------------------------------------------------------- phone: the side panels are overlays
// On a phone there is no room beside the conversation, so the skills sidebar and the reference
// panel (glossary, a term, a message) cover the screen, one at a time, and close as a phone's
// screens do: the close button at their top (always in reach: the learner once could not close
// the glossary at all, its button was off the screen to the right), Esc, and the phone's Back. Back
// is an entry in the history, pushed when a panel opens and taken back when it is closed by a
// button, so Back closes the panel instead of leaving the app. Their open/closed state is not saved
// there: the desktop's choice stays the desktop's, and a phone starts with the conversation.
// A window that crosses the phone's width gets the panels as a load at its size would: going narrow,
// both closed (open, they were two overlays stacked with no history entry, and Back left the
// page); going wide, the desktop's own choice back (a page loaded narrow then widened kept both
// closed). Neither is saved: the desktop's choice stays the desktop's. Going wide with a panel
// open, its entries in the history (the panel's, and one a step inside it) are taken back with it:
// left behind, the next Backs on the desktop did nothing visible (#189).
// (what decides it: util.js phoneWanted, the width and the screen; a resize covers a screen that
// turned or a window moved to another one)
function layoutChanged() {
  const on = phoneWanted();
  if (on === phoneLayout()) return;
  document.documentElement.classList.toggle('phone', on);
  fitHeight();
  if (!$('#leftToggle')) return;
  if (on) {
    document.body.classList.add('left-closed'); $('#leftToggle').classList.remove('on');
    document.body.classList.remove('dock-open'); $('#dockBtn')?.classList.remove('on');
  } else {
    // (and a picture full screen, viz/big.js: an entry each, its popstate takes it down)
    const n = entriesOver(dropDockSteps());
    if (n) { closingByBack = true; backOver(n, bare); }
    setDock(store.get('dockOpen', true)); setLeft(store.get('leftOpen', true));
  }
}
for (const q of ['(max-width: 600px)', '(pointer: coarse)']) matchMedia(q).addEventListener('change', layoutChanged);
addEventListener('resize', layoutChanged);
// The app's height is the part of the screen the keyboard leaves (Android does it by itself with
// index.html's interactive-widget; iOS shrinks only the visual viewport, so the input would sit
// under the keyboard). Not while zoomed in: that is the learner looking closer, not less room.
function fitHeight() {
  const root = document.documentElement, vv = window.visualViewport;
  if (vv && phoneLayout() && vv.scale <= 1.01) root.style.setProperty('--app-h', Math.round(vv.height) + 'px'); else root.style.removeProperty('--app-h');
}
window.visualViewport?.addEventListener('resize', fitHeight); fitHeight();
// The history entries the phone's overlays stand on: a panel's own, the steps inside it (panels.js
// dockStep), pictures full screen (viz/big.js vizBig). Counted from the entry itself, which says how
// deep it is: the panel's own count (steps) is lost with a reload, and then the Back left the panel's
// entries behind; a reload with a picture full screen (the app reloads itself for a new version
// while the phone is put away) left the picture's.
function entriesOver(steps = 0) {
  const st = history.state || {};
  return (st.overlay ? 1 + Math.max(steps, st.dockStep || 0) : 0) + (st.vizBig || 0);
}
// (the entry under them all: back.js, for when Chrome dropped it at its 50-entry cap)
const bare = without('overlay', 'dockStep', 'vizBig');
const overlayOpen = () => document.body.classList.contains('dock-open') || !document.body.classList.contains('left-closed');
export function overlayShown() { if (!history.state?.overlay) history.pushState({ ...(history.state || {}), overlay: true }, ''); }
// (steps: the entries a panel pushed for its own steps, panels.js dockStep, gone with it)
export function overlayHidden(steps = 0) {
  if (!history.state?.overlay) return;
  const n = overlayOpen() ? steps : steps + 1;
  if (n) { closingByBack = true; backOver(n, overlayOpen() ? without('dockStep') : without('overlay', 'dockStep')); }
}
let closingByBack = false, afterBack = null;   // (afterBack: what to do once that Back is done: go)
export function closeOverlays() {
  if (!document.body.classList.contains('left-closed')) setLeft(false);
  if (document.body.classList.contains('dock-open')) setDock(false);
}
addEventListener('popstate', e => {
  if (closingByBack) { closingByBack = false; const f = afterBack; afterBack = null; f?.(); return; }
  // a Back that takes down a picture shown full screen (viz/big.js) is the picture's: a panel it was
  // opened in stays as it was (one Back closed both, or stepped the panel back under it). So is the
  // Back that takes back the entry of a picture drawn away while full screen (#196).
  if (bigBack(e)) return;
  if (phoneLayout() && overlayOpen() && !dockStepBack()) closeOverlays();
});

// Opened on the phone: the tutor is told once a visit, so it can have reviews ready before the
// learner asks (it otherwise learns it from their first message, and they wait while it
// prepares). Sent when a topic opens and when the app comes back to the front; the server tells a
// listening tutor at most once an hour a topic and session (server.js /api/phone-open). Never from a desktop,
// a narrow window included (util.js onPhone). An answer of "nobody heard" (retry) is said again
// at the next return to the front; anything else waits for the hour.
function phoneOpened() {
  if (RO || !onPhone() || !app.topic || document.hidden || /[?&]static\b/.test(location.search)) return;
  const slug = app.topic.slug, k = 'phoneOpenTold:' + slug;
  if (Date.now() - store.get(k, 0) < 3600e3) return;
  postJSON('/api/phone-open', { topic: slug, mark: false }, { tries: 1 }).then(r => { if (!r?.retry) store.set(k, Date.now()); }).catch(() => {});
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) phoneOpened(); });
// In the phone's hand: its first touch or key, while the journal has the learner at the computer
// (a send from there came since), notes the phone there (server.js /api/phone-open, { mark: true }),
// so b's reviews and replies are no longer held behind a's desk question the phone doesn't show
// (journal.js queueState, #220). Not when it merely comes to the front: a phone woken in a pocket,
// glanced at, released b's held replies into the desk's view, where they stayed (#239). The phone
// itself shows b as noted from the start (util.js derive), so nothing waits for that touch.
const phoneSaid = new Map();   // topic -> when its note was last asked for
function inPhoneHand() {
  if (RO || !onPhone() || !app.topic || document.hidden || Date.now() - (phoneSaid.get(app.topic.slug) || 0) < 30e3 || /[?&]static\b/.test(location.search)) return;
  if (onPhoneNow(app.topic.journal)) return;
  phoneSaid.set(app.topic.slug, Date.now());
  postJSON('/api/phone-open', { topic: app.topic.slug, mark: true }, { tries: 1 }).catch(() => {});
}
for (const ev of ['keydown', 'pointerdown']) addEventListener(ev, inPhoneHand, { passive: true, capture: true });
// Back at the computer: the first key or click there, while the journal has them on the phone,
// says so (a { kind: "tag", tag: "desk" } entry), so a's question holds b back again before their
// first send from here. Otherwise a phone merely woken in a pocket left b's grades landing while
// they worked on a's question at the desk, the thing held replies are for (#164, #170).
let deskSaid = 0;
function backAtDesk() {
  if (RO || onPhone() || !app.topic || Date.now() - deskSaid < 30e3 || /[?&]static\b/.test(location.search)) return;
  if (!onPhoneNow(app.topic.journal)) return;
  deskSaid = Date.now();
  postJSON('/api/desk', { topic: app.topic.slug }, { tries: 1 }).catch(() => {});
}
for (const ev of ['keydown', 'pointerdown']) addEventListener(ev, backAtDesk, { passive: true, capture: true });

// ---------------------------------------------------------------- boot
// The global shortcuts. Which key means what is in keys.js (the one list, which the `?` overlay
// and System → Shortcuts show); here is what each does. A new one: an entry there and an action
// here, under the same id (the test compares the two).
const toggleDock = () => { setDock(!document.body.classList.contains('dock-open')); renderDock(); };
export const ACTIONS = {
  search: () => openSearch(),
  'view:learn': () => go('learn'), 'view:map': () => go('map'), 'view:tree': () => go('tree'), 'view:wiki': () => go('wiki'), 'view:notebook': () => go('notebook'), 'view:questions': () => go('questions'),
  answer: () => learn.openComposer('answer'),
  ask: () => learn.openComposer('ask'),
  thread: () => { if (app.d?.tracks?.open && app.view === 'learn') learn.switchTrack(learn.shownTrack() === 'b' ? 'a' : 'b', { toReply: true }); },
  dock: toggleDock,
  left: () => setLeft(document.body.classList.contains('left-closed')),
  keys: () => system.toggleShortcuts(),
};
const NO_TOPIC = ['keys'];   // what works on the first screen too
document.addEventListener('keydown', e => {
  // a phone (or a window as narrow): Esc closes the panel that covers the screen
  if (e.key === 'Escape' && phoneLayout() && overlayOpen() && !document.querySelector('.popover, .search-overlay, .lightbox')) { e.preventDefault(); closeOverlays(); return; }
  const typing = !!e.target.closest?.('input:not([type="checkbox"]), textarea, select, [contenteditable]');
  const s = shortcutFor(e, typing);
  if (!s || !ACTIONS[s.id]) return;
  if (!app.topic && !NO_TOPIC.includes(s.id)) return;
  if (s.id === 'search') e.preventDefault();   // (the browser's own quick find, the address bar)
  if (['answer', 'ask', 'keys'].includes(s.id)) e.preventDefault();   // (the letter must not land in the box that opens)
  if (s.id !== 'keys') system.closeShortcuts();   // the list was read; the key they picked from it acts
  ACTIONS[s.id]();
});

async function boot() {
  markReadOnly();
  hydrateIcons();
  $('#topicSel').addEventListener('change', e => { topicName(); location.hash = e.target.value === '__new' ? '#/new' : `#/${e.target.value}/${app.view === 'new' ? 'learn' : app.view}`; });
  $$('.views a').forEach(b => b.addEventListener('click', e => { if (forBrowser(e)) return; e.preventDefault(); go(b.dataset.view); }));
  $('#searchBtn').addEventListener('click', openSearch);
  $('#status').addEventListener('click', togglePopover);
  // a page, not a popover: the System page (system.js), on the tab used last; again = back
  let beforeTell = null;
  $('#systemBtn')?.addEventListener('click', () => {
    if (VIEWS[app.view] === system) { if (beforeTell && !/\/(tell|system)(\/|$)/.test(beforeTell)) location.hash = beforeTell; else go('learn'); return; }
    beforeTell = location.hash;
    // something new needs them: that first (Status shows it); otherwise the tab used last
    if (updateUnseen()) go('system', 'status', 'new'); else go('system', store.get('tellTab', 'instructions'));
  });
  $('#awayBtn')?.addEventListener('click', toggleAway);
  $('#reloadBtn')?.addEventListener('click', reloadKeepingPlace);
  $('#dockBtn').addEventListener('click', toggleDock);
  $('#leftToggle').addEventListener('click', () => setLeft(document.body.classList.contains('left-closed')));
  setTheme(getTheme());
  $('#themeBtn').addEventListener('click', () => setTheme(THEMES[(THEMES.indexOf(getTheme()) + 1) % 3]));
  configure({
    hoverCard,
    onRef: (type, id, el) => {
      if (type === 'map') { go('map', id); return; }
      if (type === 'wiki') { go('wiki', ...String(id).split('/')); return; }
      // a link to a foundation (knowledge from outside the topic): it lives in the tree, not in a skill panel
      if (type === 'skill' && (app.topic?.meta.foundations || []).some(f => f.id === id)) { go('tree', id); return; }
      // reading the wiki, a term or a skill is its wiki page, in the middle where the wiki is read
      // (not a card in the side panel: "the content of wiki should be displayed in the middle column",
      // the learner, 2026-12-04); a link in the side panel stays there
      if ((type === 'term' || type === 'skill') && app.view === 'wiki' && !el?.closest('#dock')) { go('wiki', type, id); return; }
      if (type === 'msg') {
        // a message of another topic: that topic, at the message (and its block); the way back is a button there
        const r = msgRef(id);
        if (r.slug) { openElsewhere(r.slug, r.id, el); return; }
        id = r.id;
      }
      // msg:#table (a block of the message the link stands in): go to it where it is; msg:ID#table: the message in the side panel, at the block
      // (or the passage, msg:ID#"…"; a plain link whose words stand in the message: there, as its card showed, panels.js linkWords)
      const at = type === 'msg' ? el?.dataset.block || (el && linkWords(el.textContent) ? `"${linkWords(el.textContent)}"` : '') : '';
      if (at) {
        const opts = { unique: !el.dataset.block };   // (a plain link's words: only where one place holds them, as its card)
        if (!id) { showBlock(blockRoot(el), at, opts); return; }
        openDock(type, id);
        requestAnimationFrame(() => showBlock(document.querySelector('#dock'), at, opts));
        return;
      }
      openDock(type, id);
    },
    // the address of a msg:#table link (rich.js placeHref): the text it stands in, at that block: a
    // message (the conversation at it), a wiki page or a term's page (in the middle or the side panel)
    blockHref: (el, block) => {
      const slug = app.topic?.slug, enc = encodeURIComponent;
      if (!slug || el.closest('.hovercard')) return null;
      const m = el.closest('.msg[data-id]');
      if (m) return `#/${slug}/learn/m/${enc(m.dataset.id)}/${enc(block)}`;
      const at = el.closest('#dock') ? app.dockStack[app.dockStack.length - 1] : app.view === 'wiki' ? { type: app.args[0], id: app.args[1] } : null;
      return (at?.type === 'page' || at?.type === 'term') && at.id ? `#/${slug}/wiki/${at.type}/${enc(at.id)}/${enc(block)}` : null;
    },
  });
  // (a phone starts with the conversation: the panels are overlays there, opened by hand)
  // (and the entries a reload left: entriesOver; setDock(false) alone took the panel's, not a picture's)
  if (phoneLayout()) {
    document.body.classList.add('left-closed'); document.body.classList.remove('dock-open'); $('#dockBtn').classList.remove('on');
    const n = entriesOver();
    if (n) { closingByBack = true; backOver(n, bare); }
  }
  else { setDock(store.get('dockOpen', true)); setLeft(store.get('leftOpen', true)); }
  initResizers();
  const draftsIn = startDrafts();   // what was written on another machine: in its box before the box is drawn
  app.topics = await getJSON('/api/topics');
  app.status = await getJSON('/api/status');
  // the components (the body): their tabs, words and markup, before anything is drawn (one that
  // fails to load is left out: components.js)
  await componentsLoaded;
  renderStatus();
  if (!/[?&]static\b/.test(location.search) && !RO) connect();   // ?static: no live updates (headless screenshots); a read-only copy has none

  await draftsIn;
  savedPlace();
  await route();
  renderDock();
  restorePlace();
  if (RO) return;   // (no jobs, nothing waiting, no update in a copy)
  onJobs();
  loadWaiting();
  loadUpdate();
}

// ---------------------------------------------------------------- UI code changed
// Reload into the new code only when it can't disturb the learner: the tab is hidden, or nothing
// was touched for a while; and nothing typed would be lost by it (unsaved.js), hidden or not. Otherwise
// show a Reload button and keep checking. Drafts are in localStorage already (and on the server:
// drafts.js); the scroll position survives the reload.
let lastInput = Date.now(), reloadPending = false;
for (const ev of ['keydown', 'mousedown', 'wheel', 'touchstart']) addEventListener(ev, () => { lastInput = Date.now(); }, { passive: true, capture: true });
const IDLE_MS = 90e3;
function canReloadNow() {
  if (document.querySelector('.popover, .hovercard, .search-overlay') || writing() || unsaved()) return false;
  return document.hidden || Date.now() - lastInput > IDLE_MS;
}
function uiChanged() {
  reloadPending = true;
  if (canReloadNow()) return reloadByItself();
  const b = $('#reloadBtn');
  if (b) b.hidden = false;
}
setInterval(() => { if (reloadPending && canReloadNow()) reloadByItself(); }, 5000);
document.addEventListener('visibilitychange', () => { if (reloadPending && document.hidden && canReloadNow()) reloadByItself(); });
// (not the learner's doing: drafts.js tells the server so)
function reloadByItself() { try { sessionStorage.setItem('learn:itself', '1'); } catch {} reloadKeepingPlace(); }
// The conversation comes back to the entry (and paragraph) being read, in the thread being read:
// a scroll offset alone lands elsewhere once drawings and images lay out again, and the address
// may still hold an old message link that would be revealed instead (app.restore, learn.render).
export function reloadKeepingPlace() {
  const sc = $('#threadScroll') || $('.view-body');
  const lp = app.view === 'learn' ? learn.place() : null;
  try { sessionStorage.setItem('learn:place', JSON.stringify({ hash: location.hash, top: sc ? sc.scrollTop : 0, bottom: sc ? sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80 : true, learn: lp })); } catch {}
  location.reload();
}
// (read before the first render: the learn view takes its part from app.restore)
function savedPlace() {
  let p = null;
  try { p = JSON.parse(sessionStorage.getItem('learn:place')); sessionStorage.removeItem('learn:place'); } catch {}
  if (p && p.hash === location.hash) app.restore = p;
}
function restorePlace() {
  const p = app.restore;
  app.restore = null;   // (once: a later visit to the learn view must not come back here)
  if (!p || p.learn) return;   // (the learn view put itself back)
  if (p.bottom) return;
  const apply = () => { const sc = $('#threadScroll') || $('.view-body'); if (sc) sc.scrollTop = p.top; };
  requestAnimationFrame(() => { apply(); setTimeout(apply, 150); });
}
boot().catch(e => { document.body.append(h('pre', { class: 'error', text: e.stack || e.message })); });
