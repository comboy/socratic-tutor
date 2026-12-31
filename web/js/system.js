// The System page (the toolbar's gear button): everything about the tool rather than the
// topic, in one place, as six tabs.
//  - How to teach me, Change the app: the two writing tabs (tell.js), as they were when this was
//    the "Tell" page. The button opens the tab used last, so the feedback box is where it was.
//  - Settings: the few choices that are the learner's taste (one box or two, how two threads are
//    shown, term suggestions, theme). Kept in this
//    browser, like the drafts and the panel sizes. And one that is the app's, for every browser: the
//    agent, model and effort of the maintenance runs (#323; config.json, app/tutors.js writeJobs).
//  - Shortcuts: every keyboard shortcut, from the one list (keys.js) that also binds the global
//    ones and that `?` shows anywhere.
//  - Status: what the machinery is doing and has done (GET /api/system, app/sysstats.js):
//    the tutor session and its status light, tokens, reply times, delivery, sessions, background
//    jobs, the server. Only what is measured; what isn't says so. On top, a line to the "Waiting
//    on you" page (waiting.js) while the agents wait for a decision or a fix from the learner (it
//    used to list those here; they are on that page now, counted on the away button). Then, when the
//    code repo's remote has a newer version (app/update.js), what changed and the button that
//    updates; the gear and the tab carry a dot (no number: it is news, not a problem).
//  - What's new: the app's CHANGELOG.md, what changed a week at a time in plain words (the learner
//    asked for a skimmable changelog, #230, 2026-12-10, and reads the app, not the repo). Its tab
//    has the same small dot until it is opened after the file changed (nothing on the gear: it can wait).
import { h, $, store, fmtTime, fmtDate, MOD, navLink } from './util.js';
import { t, tn, ts, LOCALE } from './i18n.js';
import { icon, tutorMark } from './icons.js';
import { app, go, hrefTo, getJSON, postJSON, fetchT, THEMES, getTheme, setTheme, waitingCount, waitingAny, loadUpdate, updateOffered, updateSeen, reloadKeepingPlace } from './app.js';
import { rich } from './rich.js';
import { instructionsTab, appTab, leaveTab, onLearner as tellLearner } from './tell.js';
import { completeOn, setCompleteOn } from './complete.js';
import { healthOf, handoff, LIGHT, togglePopover, popoverOpen } from './tutor.js';
import { modelPick, newsLine, samePick } from './modelpick.js';
import { SHORTCUTS } from './keys.js';
import { prefsChanged } from './learn.js';
import { oneThreadButton } from './learn-bar.js';

export const routeAlways = true;
const TABS = [['instructions', t('How to teach me'), 'hole'], ['app', t('Change the app'), 'feedback'], ['settings', t('Settings'), 'sliders'], ['keys', t('Shortcuts'), 'keys'], ['status', t('Status'), 'pulse'], ['news', t('What’s new'), 'news']];
const TIPS = { instructions: t('Your instructions to every tutor'), app: t('Something awkward, missing or broken: tell the builder (or the tutor, now)'), settings: t('One box or two, how two threads are shown, term suggestions, theme, the maintenance agents’ model'), keys: t('Every keyboard shortcut of the app (? shows this list anywhere)'), status: t('The tutor session and its light, tokens used, reply times, delivery, background jobs, the server'), news: t('What changed in the app, a week at a time') };
const FILL = { instructions: instructionsTab, app: appTab, settings: settingsTab, keys: keysTab, status: statusTab, news: newsTab };
let tab = null, timer = null;

export function render(center, _app, args) {
  tab = FILL[args[0]] ? args[0] : 'instructions';
  // (…/status/new: the gear brought them here for something that needs them; the tab they use stays the one it opens)
  if (args[1] !== 'new') store.set('tellTab', tab);
  const body = h('div', { class: 'view-body' });
  center.replaceChildren(h('div', { class: 'view tell system' },
    h('div', { class: 'view-bar tabbed' }, h('div', { class: 'tabs' }, ...TABS.map(([id, label, ic]) =>
      navLink(hrefTo('system', id), { class: 'tab' + (tab === id ? ' on' : ''), id: 'tellTab-' + id, title: TIPS[id], onclick: () => go('system', id) }, icon(ic), label)))),
    body));
  tabMark();
  if (tab !== 'news') changelog().then(tabMark, () => {});
  leaveTab();
  clearInterval(timer); timer = null; statusEl = null; needsEl = null; updEl = null;
  FILL[tab](body);
}
export function onLearner() { tellLearner(); }
// the tutor's status changed (a reply, a handoff): the light and the context follow at once, the numbers after a fetch
export function onStatus() { if (statusEl) { if (data) drawStatus(); soon(); } if (updEl?.isConnected && updateOffered() && !updating) loadUpdate(); }
// what waits for the learner changed (an agent added something, one was answered)
export function onWaiting() { drawNeeds(); }
function tabMark() {
  const el = $('#tellTab-status'), news = $('#tellTab-news');
  if (!el) return;
  el.querySelector('.tab-dot')?.remove();
  if (updateOffered()) el.append(h('span', { class: 'tab-dot', title: t('A newer version of the app is out') }));
  news?.querySelector('.tab-dot')?.remove();
  if (news && newsHash && newsHash !== store.get('newsSeen')) news.append(h('span', { class: 'tab-dot', title: t('Changed since you last looked') }));
}
// the version on offer changed (a check, an update, an agent's commit)
export function onUpdate() { tabMark(); drawUpdate(); if (statusEl && data) drawStatus(); }
export function onTheme() { if (tab === 'settings' && $('.sys-page')) settingsTab($('.view.system .view-body')); }

const page = (...kids) => h('div', { class: 'tell-page sys-page' }, ...kids);
const panel = (title, note, ...kids) => h('section', { class: 'sys-panel' },
  h('div', { class: 'sys-h' }, h('b', { text: title }), note ? h('span', { class: 'sys-note' }, note) : null), ...kids);

// ---------------------------------------------------------------- settings
function setting(title, desc, control) {
  return h('div', { class: 'set-row' }, h('div', { class: 'set-text' }, h('div', { class: 'set-title', text: title }), h('div', { class: 'set-desc' }, ...[].concat(desc))), control);
}
function choice(id, options, current, pick) {
  return h('div', { class: 'seg set-seg', id, role: 'group' }, ...options.map(([v, label]) =>
    h('button', { class: v === current ? 'on' : '', 'data-v': String(v), 'aria-pressed': String(v === current), onclick: () => pick(v) }, label)));
}
function settingsTab(body) {
  const redraw = () => settingsTab(body);
  const k = s => h('kbd', { text: s });
  jobsEl = h('div', { id: 'setJobs' });
  body.replaceChildren(page(
    panel(t('Writing'), null,
      setting(t('Suggest glossary terms while I type'),
        [t('In the answer and ask box: when the word you are typing begins a term of this topic’s glossary, a small list opens at the word, each term with a line of its definition. '),
          k('Tab'), t(' puts the term in; '), k('Esc'), t(' closes the list; '), k('↑'), k('↓'), t(' choose when there are several. Enter still starts a new line and everything else types as always. '),
          h('br'), t('Forgot how the word begins? '), k('Ctrl+Space'), t(' or the “Find term” button under the box searches the glossary by what the term means. That works with this switched off too.')],
        choice('setComplete', [[true, t('On')], [false, t('Off')]], completeOn(), v => { setCompleteOn(v); redraw(); })),
      // (read by learn-threads.js: pref)
      setting(t('The box I write in'),
        [t('One box: you just write. A line you begin with '), k('?'), t(' is a question of yours: the tutor quotes it and answers it. A line you begin with '), k('>'), t(' is a note to the tutor. Everything else answers the question shown above the box. '),
          t('Two boxes: Answer and Ask, switched in the box’s header, each with its own draft.')],
        choice('setOneBox', [[true, t('One box')], [false, t('Two boxes')]], store.get('oneBox', true) !== false, v => { store.set('oneBox', v); prefsChanged(); redraw(); }))),
    panel(t('Conversation'), null,
      setting(t('Two threads'),
        [t('When the tutor has two threads open: one conversation shows both in time order, each message marked A or B, and you pick in the box which question you answer. '),
          t('Tabs show one thread at a time; sending in one takes you to the other.')],
        h('span', { class: 'set-pair' },
        choice('setThreadsView', [['one', t('One conversation')], ['tabs', t('Tabs|view')]], store.get('threadsView', 'one') === 'tabs' ? 'tabs' : 'one', v => { store.set('threadsView', v); prefsChanged(); redraw(); }), oneThreadButton()))),
    panel(t('Look'), null,
      setting(t('Theme'), [t('“Auto” follows your system’s light or dark setting. The toolbar’s sun/moon button switches the same thing.')],
        choice('setTheme', THEMES.map(v => [v, t(v[0].toUpperCase() + v.slice(1))]), getTheme(), v => { setTheme(v); redraw(); }))),
    jobsEl,
    h('p', { class: 'sys-foot' }, t('All but the maintenance model are kept in this browser, like your drafts and panel sizes. How the tutors work with you is on the '),
      h('button', { class: 'linkish', onclick: () => go('system', 'instructions') }, t('How to teach me')), t(' tab; the second thread is opened in the conversation, where it is used.'))));
  drawJobsModel();
  loadJobsModel();
}
// The background jobs' agent, model and effort. The menus are the ones of a course's tutor (modelpick.js);
// it changes nothing until "Save", and then from the next run on.
let jobsEl = null, jobsAt = null, jobsPicked = null, jobsNote = '', jobsMemo = {};   // where it is drawn; the server's answer; the menus' value while it differs; what the last save did
async function loadJobsModel() {
  try {
    const r = await getJSON('/api/tutors');
    if (!r.jobs || JSON.stringify(r) === JSON.stringify(jobsAt)) return;   // (a server from before this has none; nothing new: an open menu stays open)
    jobsAt = r;
  } catch { return; }
  drawJobsModel();
}
export function onTutors() { if (tab === 'settings' && jobsEl?.isConnected) loadJobsModel(); }
async function saveJobsModel(v) {
  try { jobsAt = await postJSON('/api/tutors/jobs', v, { tries: 1, timeout: 130e3 }); jobsPicked = null; jobsNote = t('Saved: from the next run on.'); }
  catch (e) { jobsNote = t('Could not save that: {error}', { error: ts(e.message) }); }
  drawJobsModel();
}
function drawJobsModel() {
  if (!jobsEl?.isConnected || !jobsAt) return;
  const j = jobsAt.jobs, agents = jobsAt.agents, not = agents.filter(a => !a.job.ready);
  const desc = [t('The agents that look after the app, your notes and the wiki while you are away. They follow a choice of their own, apart from your tutors.')];
  if (j.custom || j.error) {
    jobsEl.replaceChildren(panel(t('Maintenance'), null, setting(t('Maintenance model'), desc, h('span', { class: 'muted small', text: j.error ? ts(j.error) : t('{who} (config.json)', { who: j.label }) }))));
    return;
  }
  const again = () => h('button', { class: 'btn btn-small', id: 'jobsCheck', disabled: jobsAt.checking, onclick: async () => {
    try { jobsAt = await postJSON('/api/tutors/check', {}, { tries: 1 }); } catch {}
    drawJobsModel();
  } }, jobsAt.checking ? t('Checking…') : t('Check again'));
  // (nobody has looked at the agents yet, or the look failed: nothing to choose from)
  if (agents.every(a => a.job.unseen)) {
    jobsEl.replaceChildren(panel(t('Maintenance'), t('for every browser'), setting(t('Maintenance model'), desc, h('div', { class: 'set-models' },
      h('div', { class: 'pop-hint', id: 'jobsWait', text: jobsAt.checking ? t('Looking at which agents are ready on this computer…') : t('Could not find out which agents are ready on this computer.') }), again()))));
    return;
  }
  const now = { agent: j.agent, model: j.model || null, effort: j.effort || null };
  if (jobsPicked && samePick(jobsPicked, now)) jobsPicked = null;   // (saved meanwhile in another tab)
  const save = h('button', { class: 'btn btn-primary btn-small', id: 'jobsSave', hidden: !jobsPicked, onclick: () => { save.disabled = true; saveJobsModel(jobsPicked); } }, t('Save'));
  const P = modelPick({ id: 'jobs', side: 'job', agents, now, value: jobsPicked || now, last: jobsAt.last.job, memo: jobsMemo,
    onchange: v => { jobsPicked = samePick(v, now) ? null : v; jobsNote = ''; save.hidden = !jobsPicked; note.hidden = true; } });
  const note = h('div', { class: 'pop-hint', id: 'jobsNote', hidden: !jobsNote, text: jobsNote });
  jobsEl.replaceChildren(panel(t('Maintenance'), t('for every browser'),
    setting(t('Maintenance model'), [...desc,
      not.length ? h('details', { class: 'who-not' }, h('summary', { text: t('Not ready on this computer: {names}', { names: not.map(a => a.label).join(', ') }) }),
        ...not.map(a => h('div', {}, h('b', { text: a.label + ': ' }), ts(a.job.why) + (a.job.fix ? '. ' : ''), a.job.fix ? t('To fix it: {how}. ', { how: ts(a.job.fix) }) : '')), again()) : ''],
    h('div', { class: 'set-models' },
      j.news ? newsLine(j.news, t('The maintenance runs'), { id: 'jobsNews', use: model => saveJobsModel({ agent: j.agent, model, effort: P.keepEffort(model) }),
        seen: async () => { try { jobsAt = await postJSON('/api/tutors/seen', { agent: j.news.agent, model: j.news.model, to: j.news.to }, { tries: 1 }); } catch {} drawJobsModel(); } }) : null,
      P.el, h('div', { class: 'who-row' }, note, save)))));
}

// ---------------------------------------------------------------- keyboard shortcuts
// One list (keys.js), drawn in two places: this tab, for whoever looks for it, and the overlay
// that `?` opens anywhere, for whoever knows the key. The global ones are bound from the same
// list (app.js), so what is shown is what works.
const modText = s => s.replace(/Mod\+/g, MOD);   // ⌘ on a Mac, Ctrl+ elsewhere
const keyCap = k => h('kbd', { text: modText(k === 'Space' ? t('Space|key') : k) });
export function shortcutList() {
  return h('div', { class: 'keys-list' }, ...SHORTCUTS.map(g => h('section', { class: 'keys-group' },
    h('div', { class: 'keys-h' }, h('b', { text: ts(g.group) }), g.note ? h('span', { class: 'keys-note', text: ts(g.note) }) : null),
    ...g.items.map(x => h('div', { class: 'keys-row', 'data-id': x.id || null },
      h('span', { class: 'keys-k' }, ...x.keys.map(keyCap)),
      h('span', { class: 'keys-what' }, ts(x.what), x.more ? h('span', { class: 'keys-more', text: ' · ' + modText(ts(x.more)) }) : null))))));
}
function keysTab(body) {
  body.replaceChildren(page(panel(t('Keyboard shortcuts'), [t('press '), h('kbd', { text: '?' }), t(' anywhere for this list')]), shortcutList()));
  body.querySelector('.sys-panel').append(body.querySelector('.keys-list'));
}
let keysOv = null;
const onKeysEsc = e => { if (e.key === 'Escape') closeShortcuts(); };
export function closeShortcuts() { keysOv?.remove(); keysOv = null; document.removeEventListener('keydown', onKeysEsc, true); }
export function toggleShortcuts() {
  if (keysOv) return closeShortcuts();
  keysOv = h('div', { class: 'keys-overlay', onclick: e => { if (e.target === keysOv) closeShortcuts(); } },
    h('div', { class: 'keys-box', role: 'dialog', 'aria-label': t('Keyboard shortcuts') },
      h('div', { class: 'keys-top' }, icon('keys'), h('b', { text: t('Keyboard shortcuts') }), h('span', { class: 'spacer' }),
        h('span', { class: 'keys-note' }, h('kbd', { text: '?' }), t(' or '), h('kbd', { text: 'Esc' }), t(' closes · also under the gear, Shortcuts')),
        h('button', { class: 'icon-btn', title: t('Close'), onclick: closeShortcuts }, icon('close'))),
      shortcutList()));
  document.body.append(keysOv);
  document.addEventListener('keydown', onKeysEsc, true);
}

// ---------------------------------------------------------------- what's new
// CHANGELOG.md (GET /api/changelog), drawn as the wiki draws a page. Seen: a hash of the text, kept
// in this browser, so any change to the file (a new week, a line added) brings the tab's dot back.
let newsHash = null;
const hashOf = s => { let x = 0; for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) | 0; return String(x); };
const changelog = () => getJSON('/api/changelog').then(r => { newsHash = hashOf(r.md || ''); return r.md || ''; });
function newsTab(body) {
  const box = h('div', { class: 'sheet-pad', id: 'sysNews' }, h('div', { class: 'sys-loading muted', text: t('Reading…') }));
  body.replaceChildren(page(panel(t('What’s new'), t('what changed in the app, newest first'), box)));
  changelog().then(md => {
    store.set('newsSeen', newsHash);
    tabMark();
    // (the file's own title and its opening lines, written for someone reading it in the repo, would
    // repeat the panel's header: the page opens on the newest week)
    box.replaceChildren(md.trim() ? rich(md.replace(/^# .*\n+/, '').replace(/^(?!## )[^]*?\n(?=## )/, ''), 'wiki-md news-md', { terms: false }) : h('div', { class: 'muted', text: t('This version of the app has no changelog.') }));
  }, e => box.replaceChildren(h('div', { class: 'pop-warn', text: t('Could not read the changelog: {error}', { error: ts(e.message) }) })));
}

// ---------------------------------------------------------------- waiting on you
// One line to the page behind the away button, while anything is there: the decisions and fixes are
// listed on that page alone (two lists of the same things would be one too many).
let needsEl = null;
function drawNeeds() {
  if (!needsEl?.isConnected) return;
  const w = waitingCount(), any = waitingAny();
  if (!any) { needsEl.replaceChildren(); return; }
  const sec = h('button', { class: 'sys-panel sys-waiting' + (w ? ' has' : ''), id: 'sysWaiting', onclick: () => go('waiting') }, h('span', { class: 'lamp' }),
    h('span', { class: 'sys-waiting-t', text: w ? tn(w, 'One thing waits for you: a decision, or something only you can fix.', '{n} things wait for you: a decision, or something only you can fix.') : tn(any, 'One decision put off for now.', '{n} decisions put off for now.') }),
    h('span', { class: 'muted', text: t('Open ›') }));
  needsEl.replaceChildren(sec);
}

// ---------------------------------------------------------------- a newer version
// What is new on the code repo's remote, before the update (the commits' subjects) and after it
// (the same list, as what was brought in). The button waits while the tutor writes a reply, a
// tutor starts, a message is on its way or background jobs run (the server says why: `busy`),
// and is not there at all when the checkout can't be fast-forwarded (it says why: `blocked`).
let updEl = null, updNote = '', updating = false;
const RECENT_MS = 12 * 3600e3;   // an update is shown at the top for half a day, then only in the Server panel
const commitRow = c => h('div', { class: 'upd-c' }, h('code', { class: 'upd-hash', text: c.hash }), h('span', { class: 'upd-s', text: c.subject }), c.date ? h('span', { class: 'upd-d', text: fmtDate(c.date.slice(0, 10)) }) : null);
const where = u => u.url && /github\.com[/:]/.test(u.url) ? `GitHub (${u.upstream})` : u.upstream;
function drawUpdate() {
  if (!updEl?.isConnected) return;
  const u = app.update, n = updateOffered(), a = u?.applied;
  if (n) updateSeen();
  if (!n && !(a && Date.now() - Date.parse(a.at) < RECENT_MS && u?.available && !u.behind)) { updEl.replaceChildren(); return; }
  let sec;
  if (n) {
    const wait = updating ? t('Updating…') : ts(u.blocked || u.busy) || null;
    sec = panel(t('A newer version of the app'), `${tn(n, '{n} change on {where}', '{n} changes on {where}', { where: where(u) })}${u.checkedAt ? t(' · checked {ago}', { ago: ago(u.checkedAt) }) : ''}`,
      h('div', { class: 'upd-list' }, ...u.incoming.map(commitRow), u.more ? h('div', { class: 'upd-more', text: t('… and {n} more', { n: u.more }) }) : null),
      h('div', { class: 'upd-acts' },
        h('button', { class: 'btn btn-primary', id: 'updateBtn', disabled: !!wait || null, title: wait || t('Fetch these changes and restart into them'), onclick: doUpdate }, icon('auto'), t('Update now')),
        h('span', { class: 'upd-why' + (u.blocked || updNote ? ' warn' : ''), id: 'updateWhy', text: updNote || (updating ? t('Updating…') : ts(u.blocked) || (u.busy ? t('Waiting: {why}.', { why: ts(u.busy) }) : t('A few seconds: the app restarts into it and this page reloads at the same place. Your lesson, drafts and tutor carry on; the tutor is told what changed.'))) })));
  } else {
    sec = panel(t('The app was updated'), `${when(a.at)} · ${a.from} → ${a.to}`,
      h('div', { class: 'upd-list' }, ...a.subjects.map(s => h('div', { class: 'upd-c' }, h('span', { class: 'upd-s', text: s }))), a.more ? h('div', { class: 'upd-more', text: t('… and {n} more', { n: a.more }) }) : null),
      a.relaunch ? h('p', { class: 'sys-p muted', text: t('Everything runs the new version, except the part that starts the tutor in your terminal: it switches the next time you start bin/learn. Nothing needs doing before then.') }) : null);
  }
  sec.id = 'sysUpdate'; sec.classList.add('update-panel'); sec.classList.toggle('has', !!n);
  updEl.replaceChildren(sec);
}
async function doUpdate() {
  updating = true; updNote = ''; drawUpdate();
  let r = null;
  try { r = await postJSON('/api/update/apply', {}, { tries: 1, timeout: 120e3 }); }
  catch (e) { updNote = t('Could not update: {error}', { error: ts(e.message) }); }
  if (r && !r.updated) updNote = ts(r.why);
  if (!r?.updated) { updating = false; await loadUpdate(); drawUpdate(); return; }
  updNote = r.restart ? t('Updated. Restarting into it…') : t('Updated. Reloading…');
  drawUpdate();
  // the server restarts into the new code (when it changed): reload once it answers again
  if (r.restart) {
    const pid = await fetchT('/api/ping', {}, 3000).then(x => x.json()).then(j => j.pid, () => null);
    await new Promise(res => setTimeout(res, 1000));
    for (let i = 0; i < 80; i++) { if (await fetchT('/api/ping', {}, 3000).then(x => x.ok && x.json(), () => null).then(j => j && j.pid !== pid)) break; await new Promise(res => setTimeout(res, 500)); }
  }
  reloadKeepingPlace();
}
// in the Server panel: where this checkout stands against its remote, and "Check now"
function updateRow() {
  const u = app.update;
  if (!u) return null;
  const check = h('button', { class: 'btn btn-tiny', id: 'updateCheck', title: t('Look on the remote for a newer version now (it is looked for about once a day by itself)'), onclick: async e => {
    e.currentTarget.disabled = true;
    try { app.update = await postJSON('/api/update/check', {}, { tries: 1, timeout: 90e3 }); } catch {}
    loadUpdate();
  } }, t('Check now'));
  if (!u.available) return kv(t('Updates'), t('not available: {reason}', { reason: ts(u.reason) }));
  const state = { current: t('up to date with {upstream}', { upstream: u.upstream }), behind: t('{n} newer on {upstream} (above)', { n: u.behind, upstream: u.upstream }), ahead: tn(u.ahead, '{n} commit here not on {upstream} yet', '{n} commits here not on {upstream} yet', { upstream: u.upstream }),
    diverged: t('this checkout and {upstream} both have commits the other lacks ({ahead} here, {behind} there): an agent merges them', { upstream: u.upstream, ahead: u.ahead, behind: u.behind }) }[u.state];
  const checked = u.checkedAt ? t(' · checked {ago}', { ago: ago(u.checkedAt) }) : t(' · not checked yet');
  return kv(t('Updates'), [h('span', { id: 'updateState', text: state + checked }), u.checkError ? h('span', { class: 'muted', text: t(' (that check failed: {error})', { error: u.checkError.replace(/^couldn't check: /, '') }) }) : null, ' ', check],
    t('The app’s code is a git checkout; a newer version is looked for on its remote about once a day'));
}
const ago = iso => { const s = (Date.now() - Date.parse(iso)) / 1000; return s < 90 ? t('just now') : s < 5400 ? t('{n} min ago', { n: Math.round(s / 60) }) : s < 129600 ? t('{n} h ago', { n: Math.round(s / 3600) }) : tn(Math.round(s / 86400), '{n} day ago', '{n} days ago'); };

// ---------------------------------------------------------------- status & usage
let statusEl = null, data = null, loading = false, later = null, failed = '';
const tok = n => n == null ? '—' : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1000 ? Math.round(n / 1000) + 'k' : String(n);
const secs = s => s == null ? '—' : s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;
const ms = v => v == null ? '—' : v < 1000 ? `${Math.round(v)} ms` : secs(v / 1000);
const dur = from => secs((Date.now() - Date.parse(from)) / 1000);
const when = ts => { const d = new Date(ts), today = new Date().toDateString() === d.toDateString(); return (today ? '' : fmtDate(localDay(d)) + ' ') + fmtTime(ts); };
const localDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const kv = (label, value, title) => h('div', { class: 'kv', title: title || null }, h('span', { class: 'kv-k', text: label }), h('span', { class: 'kv-v' }, ...[].concat(value)));
const NOT = () => h('span', { class: 'not-measured', title: t('Nothing records this, so there is no number to show'), text: t('not measured') });
function table(heads, rows, cls = '') {
  return h('div', { class: 'sys-scroll' }, h('table', { class: 'sys-table ' + cls }, h('thead', {}, h('tr', {}, ...heads.map(([label, c, tip]) => h('th', { class: c || '', title: tip || null, text: label })))),
    h('tbody', {}, ...rows.map(r => h('tr', { class: r.cls || '' }, ...r.cells.map((c, i) => h('td', { class: heads[i][1] || '' }, ...[].concat(c ?? '—'))))))));
}

function statusTab(body) {
  needsEl = h('div', { id: 'sysNeeds' });
  updEl = h('div', { id: 'sysUpdateBox' });
  statusEl = h('div', {}, h('div', { class: 'sys-loading muted', text: t('Reading…') }));
  body.replaceChildren(page(needsEl, updEl, statusEl));
  drawNeeds();
  drawUpdate();
  data = null; failed = '';
  load();
  timer = setInterval(() => { if (!document.hidden && statusEl?.isConnected) load(); }, 15000);
}
// fetch again once the status has settled (it changes several times around one reply)
function soon() { clearTimeout(later); later = setTimeout(load, 1200); }
async function load() {
  if (loading || !statusEl?.isConnected) return;
  loading = true;
  try { data = await getJSON('/api/system' + (app.topic ? '?topic=' + encodeURIComponent(app.topic.slug) : '')); failed = ''; }
  catch (e) { failed = /not found/.test(e.message) ? t('The server that is running is older than this page and has no numbers to give yet. It restarts into the new code by itself (when background jobs are running, as soon as they finish).') : t('Could not read the numbers: {error}', { error: ts(e.message) }); }
  loading = false;
  if (statusEl?.isConnected) drawStatus();
}
function drawStatus() {
  const sc = statusEl.closest('.view-body'), top = sc?.scrollTop || 0;
  if (!data) { statusEl.replaceChildren(h('div', { class: 'pop-warn', id: 'sysFailed', text: failed || t('No data.') })); return; }
  const d = data;
  statusEl.replaceChildren(...[
    failed ? h('div', { class: 'pop-warn', text: failed }) : null,
    h('div', { class: 'sys-top' }, h('span', { class: 'muted small', id: 'sysAsOf', text: t('As of {time} · refreshes by itself', { time: new Date(d.at).toLocaleTimeString(LOCALE) }) }), h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn-small', id: 'sysRefresh', onclick: load }, icon('auto'), t('Refresh'))),
    tutorPanel(d), h('div', { class: 'sys-grid' }, deliveryPanel(d), repliesPanel(d)), daysPanel(d), sessionsPanel(d), jobsPanel(d), serverPanel(d)].filter(Boolean));
  if (sc) sc.scrollTop = top;
}

// the light, as the toolbar shows it, with every reason written out
function lightBox() {
  const s = app.status, hl = healthOf(s);
  const phase = s.offline ? t('Server not reachable') : ({ listening: t('Ready'), thinking: t('Writing a reply'), handoff: t('Switching to a fresh tutor'), starting: t('Starting'), offline: t('Offline') })[s.phase] || s.phase;
  const L = LIGHT[hl.level];
  return h('div', { class: 'sys-light light-' + hl.level, id: 'sysLight', 'data-level': hl.level },
    h('span', { class: 'lamp' }), h('div', { class: 'sys-light-t' },
      h('b', { text: `${phase} · ${L.head}` }),
      ...(hl.reasons.length ? hl.reasons.map(r => h('div', { class: 'sys-reason', text: ts(r.text) }))
        : [h('div', { class: 'sys-reason muted', text: s.launcher ? t('Nothing suggests restarting the tutor.') : t('No tutor started by bin/learn is running, so there is nothing to restart from here.') })])),
    s.launcher && hl.level !== 'ok' ? h('button', { class: 'btn btn-primary', id: 'sysFresh', disabled: s.phase === 'handoff', title: t('A new session takes over as soon as the tutor is between replies; what you learned is in the topic’s files'), onclick: () => handoff(false) }, icon('auto'), t('Fresh tutor'), tutorMark()) : null);
}
function tutorPanel(d) {
  const tu = d.tutor, s = tu.session, lim = tu.limits, u = s?.usage;
  const c = app.status.offline ? tu.context : app.status.context || null;   // live, like the light above it
  const f = c ? c.tokens / c.limit : null;
  const meterEl = c ? h('span', { class: 'sys-meter ' + (f < lim.warnAt ? 'ok' : f < lim.nowAt ? 'mid' : 'high'), title: t('Yellow from {warn}%, red from {now}%; at 100% a fresh tutor takes over by itself after the next reply', { warn: Math.round(lim.warnAt * 100), now: Math.round(lim.nowAt * 100) }) },
    h('i', { style: { width: Math.min(100, f * 100) + '%' } }), h('span', { class: 'tick', style: { left: lim.warnAt * 100 + '%' } }), h('span', { class: 'tick', style: { left: lim.nowAt * 100 + '%' } })) : null;
  const rows = [];
  if (s) {
    rows.push(kv(t('Context'), c ? [meterEl, h('span', { id: 'sysContext', text: t('{used} of {limit} ({pct}%)', { used: tok(c.tokens), limit: tok(c.limit), pct: Math.round(f * 100) }) })] : tu.meter ? t('shown after the tutor’s first reply') : [NOT(), t(' (context size unavailable)')],
      t('How much of its working memory the tutor session has filled. The whole conversation so far is re-read with every reply.')));
    rows.push(kv(t('Session'), t('started {when} ({dur} ago){how}{topic}', { when: when(s.startedAt), dur: dur(s.startedAt), how: s.kind === 'handoff' ? t(', took over from an earlier session') : s.kind === 'resume' ? t(', resumed') : '', topic: s.topic ? t(' · topic {topic}', { topic: s.topic }) : t(' · no topic yet') })));
    rows.push(kv(t('Messages posted'), t('{n} in this session', { n: s.turns })));
    rows.push(kv(t('Tokens, this session'), u ? [h('span', { id: 'sysTokens', text: t('{n} written', { n: tok(u.output + u.subagents.output) }) }),
      h('span', { class: 'muted', text: t(' ({tutor} by the tutor{helpers}) · {input} new input · {cached} re-read from cache{partial}', { tutor: tok(u.output), helpers: u.subagents.n ? t(', {tokens} by {agents}', { tokens: tok(u.subagents.output), agents: tn(u.subagents.n, '{n} helper agent', '{n} helper agents') }) : '',
        input: tok(u.input + u.cacheWrite + u.subagents.input + u.subagents.cacheWrite), cached: tok(u.cacheRead + u.subagents.cacheRead), partial: u.partial ? t(' · still counting…') : '' }) })]
      : tu.meter ? t('none yet') : NOT(),
      t('Summed over the session’s transcript. “Re-read from cache” is the conversation being read again with every step: by far the largest number, and the cheapest kind of token.')));
    // the model it reports, next to the one config.json asks for ("model": app/agent.js modelFor)
    // (s.runs: an agent other than Claude reports nothing; the model it was given, or its own config's default)
    if (c?.model || s.asked || s.runs) rows.push(kv(t('Model'), [
      h('span', { id: 'sysModel', class: s.modelDiffers ? 'sys-bad' : null, text: c?.model || s.runs || t('not reported yet') }),
      h('span', { class: 'muted', text: s.asked ? (s.modelDiffers ? t(' · “{model}” was asked for: this session runs another model. A fresh tutor starts with the one asked for.', { model: s.asked }) : t(' · as asked (“{model}”)', { model: s.asked }))
        : tu.agent === 'claude' ? t(' · Claude Code’s default') : t(' · the agent’s own default') }),
      h('span', { class: 'muted', text: (s.effort ? ' · ' + t('effort {level}', { level: s.effort }) : '') + t(' · agent {agent}', { agent: tu.agent }) }),
      app.topic ? h('button', { class: 'btn btn-small', id: 'sysTutor', title: t('Which agent and model teaches this course'), onclick: () => { if (!popoverOpen()) togglePopover(); } }, t('Change…')) : null]));
    if (s.guideChangedAt) rows.push(kv(t('Teaching guide'), t('changed {when}, after this session started: it still follows the older text. A fresh tutor reads the new one.', { when: when(s.guideChangedAt) })));
  }
  const threshold = c || tu.meter
    ? t('switches by itself at {n} tokens of context', { n: tok(c?.limit ?? lim.handoffTokens) })
    : t('switches after {n} messages while context size is unavailable', { n: lim.handoffMessages });
  return panel(t('Tutor'), threshold, lightBox(), rows.length ? h('div', { class: 'kvs' }, ...rows) : null);
}
function deliveryPanel(d) {
  const x = d.delivery, td = x.today, w = x.week, now = x.now;
  const bad = now.stalled > 0, lost = td.sent - td.picked - now.queued;
  const head = !td.sent ? t('No messages sent today yet.')
    : t('Today: {sent} sent, {picked} picked up by the tutor{again}.', { sent: tn(td.sent, '{n} message', '{n} messages'), picked: td.picked === td.sent ? t('all') : td.picked, again: td.again ? t('; {n} had to be handed over a second time', { n: td.again }) : t(', none had to be delivered again') });
  const row = (label, f, tip) => ({ cells: [h('span', { title: tip || null, text: label }), f(td), f(w)] });
  return panel(t('Delivery'), x.since ? t('from the server’s log, kept since {when}', { when: when(x.since) }) : t('no server log yet'),
    h('div', { class: 'sys-verdict ' + (bad || lost > 0 ? 'bad' : td.again || td.watchdog ? 'warn' : 'good'), id: 'sysDelivery' }, h('span', { class: 'lamp' }), head),
    table([['', ''], [t('Today'), 'num'], [t('7 days'), 'num']], [
      row(t('Messages sent'), p => p.sent),
      row(t('Picked up by the tutor'), p => p.sent ? t('{a} of {b}', { a: p.picked, b: p.sent }) : '—'),
      row(t('Time until picked up'), p => p.pickMedianMs == null ? '—' : t('{median} · longest {max}', { median: ms(p.pickMedianMs), max: ms(p.pickMaxMs) }), t('From the server saving your message to the tutor taking it. Long when the tutor was still writing another reply.')),
      row(t('Handed over a second time'), p => p.again, t('A message the tutor was given and left without a reply is given to it again after {s} s, or to the fresh tutor after a restart. Each one would have been lost without that.', { s: x.redeliverSeconds })),
      row(t('Sent twice by the browser, saved once'), p => p.retries, t('The browser repeats a send whose answer it didn’t get (the server was restarting); the server recognises the repeat.')),
      row(t('Tutor replaced because it went quiet'), p => p.watchdog, x.watchdogSeconds ? t('With a message waiting and no sign of work for {s} s, the tutor is replaced by itself.', { s: x.watchdogSeconds }) : t('Switched off in config.json (watchdogSeconds: 0).')),
      row(t('Server restarts into new code'), p => p.restarts),
    ]),
    h('div', { class: 'sys-now' + (bad ? ' bad' : '') }, h('b', { text: t('Right now: ') }),
      t('{queued} waiting to be picked up · {unanswered} with the tutor, not answered yet · {stalled} without a reply for too long', { queued: now.queued, unanswered: now.unanswered, stalled: now.stalled })));
}
function repliesPanel(d) {
  const l = d.latency;
  if (!l) return panel(t('Reply times'), null, h('div', { class: 'empty-row', text: t('Open a topic to see its reply times.') }));
  const row = (label, s) => ({ cells: [label, s.n, s.n ? secs(s.median) : '—', s.n ? secs(s.p75) : '—'] });
  return panel(t('Reply times'), t('topic {topic}', { topic: l.topic }),
    table([['', ''], [t('Replies'), 'num'], [t('Median wait'), 'num', t('Half of the replies came faster than this')], [t('3 of 4 within'), 'num']], [row(t('Today'), l.today), row(t('7 days'), l.week)]),
    h('p', { class: 'sys-p muted' }, t('From your message to the tutor’s next lesson message in the same thread.'),
      l.hidden ? t(' With two threads, {hidden} of the week’s {n} waits were hidden: the other thread had something to read meanwhile.', { hidden: l.hidden, n: l.week.n }) : ''));
}
function daysPanel(d) {
  if (!d.days.length) return null;
  return panel(t('Recent days'), t('the last 7 days with activity, all topics'),
    table([[t('Day'), ''], [t('You'), 'num', t('Messages you sent (answers, questions, buttons)')], [t('Tutor'), 'num', t('Lesson messages the tutor posted')], [t('Graded'), 'num', t('Answers the tutor graded')], [t('Sessions'), 'num', t('Tutor sessions started')],
      [t('Handoffs'), 'num', t('Times a fresh tutor took over from one whose context was full (or that you replaced)')], [t('Median wait'), 'num', t('Half of the replies came faster than this')], [t('3 of 4 within'), 'num']],
      d.days.map(x => ({ cells: [fmtDate(x.d, { weekday: 'short', month: 'short', day: 'numeric' }), x.sent, x.replies, x.grades, x.sessions, x.handoffs, x.waitN ? secs(x.waitMedian) : '—', x.waitN ? secs(x.waitP75) : '—'] })), 'wide'));
}
function sessionsPanel(d) {
  const L = d.sessions.list;
  return panel(t('Tutor sessions'), d.sessions.since ? t('recorded since {when}', { when: when(d.sessions.since) }) : null,
    L.length ? table([[t('Started'), ''], [t('How|session'), ''], [t('Topic'), ''], [t('Lasted'), 'num'], [t('Context at the end'), 'num', t('The size the session’s context had when it was last seen: what a handoff freed')], [t('Tokens written'), 'num', t('By the tutor and its helper agents')]],
      L.map(r => ({ cls: r.current ? 'cur' : '', cells: [when(r.startedAt) + (r.current ? t(' · now') : ''), r.kind === 'handoff' ? t('took over') : r.kind === 'resume' ? t('resumed') : t('fresh start'), r.topic || '—',
        secs((Date.parse(r.seenAt) - Date.parse(r.startedAt)) / 1000), r.tokens == null ? '—' : tok(r.tokens), r.output == null ? '—' : tok(r.output)] })), 'wide')
      : h('div', { class: 'empty-row', text: t('Nothing recorded yet. The server notes each tutor session from now on (earlier ones were not recorded).') }));
}
function jobsPanel(d) {
  const j = d.jobs;
  return panel(t('Background jobs'), t('7 days: {runs}, {time} of work{failed}', { runs: tn(j.week.runs, '{n} run', '{n} runs'), time: secs(j.week.minutes * 60), failed: j.week.failed ? t(', {n} failed', { n: j.week.failed }) : '' }),
    j.running ? h('div', { class: 'sys-now' }, h('b', { text: t('Running now: ') }), `${j.current?.name || t('starting')}${j.current ? t(' (for {dur})', { dur: dur(j.current.startedAt) }) : ''}${j.queue.length ? t(', then {jobs}', { jobs: j.queue.join(', ') }) : ''}`) : null,
    j.history.length ? table([[t('Ended'), ''], [t('Job'), ''], [t('Took'), 'num'], [t('Result'), ''], [t('Model'), ''], [t('Written|tokens'), 'num']],
      j.history.map(x => ({ cells: [x.endedAt ? when(x.endedAt) : '—', x.name, secs(x.minutes * 60), x.exit === 0 ? t('done|job') : h('span', { class: 'sys-bad', text: x.exit === 'stopped' ? t('stopped') : t('failed ({code})', { code: x.exit }) }),
        // (runs from before the model was read from their transcript have none: "not measured")
        x.model ? h('span', { class: x.modelDiffers ? 'sys-bad job-model' : 'job-model', title: x.modelDiffers ? t('config.json asks for “{model}”; this run used another model', { model: x.asked }) : x.asked ? t('as asked (“{model}”)', { model: x.asked }) : t('Claude Code’s default'), text: x.model + (x.modelDiffers ? ' ≠ ' + x.asked : '') + (x.effort ? ' · ' + x.effort : '') }) : NOT(),
        x.output != null ? h('span', { title: t('Tokens the job wrote (its helper agents included)'), text: tok(x.output) }) : NOT()] })), 'wide')
      : h('div', { class: 'empty-row', text: t('No background job has run yet (the coffee-cup button starts them).') }));
}
function serverPanel(d) {
  const s = d.server, hd = s.startHead || s.head;
  return panel(t('Server'), null, h('div', { class: 'kvs' },
    kv(t('Version'), hd ? [h('code', { text: hd.hash }), ` ${hd.subject} (${when(hd.date)})`] : NOT()),
    s.stale || s.pendingRestart ? kv(t('Newer code'), s.pendingRestart ? t('waiting ({why}): the server restarts into it when the background jobs finish', { why: ts(s.pendingRestart) })
      : [t('the checkout is at '), h('code', { text: s.head.hash }), t(' ({subject}); this server loads server changes by itself, changes to the pages reach the browser at once', { subject: s.head.subject })]) : null,
    updateRow(),
    kv(t('Running|server'), t('since {when} ({uptime}) · {restarts} today', { when: when(s.startedAt), uptime: secs(s.uptimeS), restarts: tn(d.delivery.today.restarts, '{n} restart', '{n} restarts') })),
    kv(t('Open in'), t('{connections} · port {port}', { connections: tn(s.clients, '{n} browser connection', '{n} browser connections'), port: s.port }), t('One connection per browser: its tabs share it')),
    kv(t('Data'), [h('code', { text: s.home }), t(' · {topics} · Node {node} · pid {pid}', { topics: tn(s.topics, '{n} topic', '{n} topics'), node: s.node, pid: s.pid })])));
}
