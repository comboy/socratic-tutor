// Tutor status pill (toolbar) and its popover: state, context ("memory") meter, Fresh tutor.
// The pill is also a light: green while nothing suggests a restart, yellow when a fresh tutor would
// be sensible at the next break, red when it should be restarted now (the reasons and the numbers
// behind them: app/sysstats.js tutorHealth). It only informs: the handoff at the threshold and the
// watchdog still act by themselves. The colour is never alone: the pill says it in words, the
// tooltip and the popover give the reason ("Context 310k of 400k").
import { h, $ } from './util.js';
import { t, ts, CHILD } from './i18n.js';
import { icon, tutorMark } from './icons.js';
import { app, fetchT, go } from './app.js';
import { RO } from './readonly.js';
import { modelPick, newsLine, samePick, nameOf as named } from './modelpick.js';

const PHASES = {
  listening: ['on', t('Tutor ready'), t('The tutor is listening for your next message.')],
  thinking: ['think', t('Tutor is thinking'), t('Your message was picked up; a reply is being written.')],
  handoff: ['swap', t('Switching tutor…'), t('A fresh tutor session is taking over. Messages you send now are queued for it.')],
  starting: ['think', t('Tutor starting…'), t('The tutor session is starting up and reading its notes.')],
  offline: ['off', t('Tutor offline'), t('No tutor is listening. Messages are queued until one is.')],
};
const k = n => Math.round(n / 1000) + 'k';

function phaseInfo(s) {
  if (s.offline) return ['off', t('Server down'), t('Lost connection to the bin/learn server.')];
  if (!s.phase) s.phase = s.thinking ? 'thinking' : s.listening ? 'listening' : 'offline';   // server from before phases
  const [cls, text, desc] = PHASES[s.phase] || PHASES.offline;
  return [cls, s.phase === 'listening' && s.queued ? t('{n} queued', { n: s.queued }) : s.phase === 'offline' && s.queued ? t('Tutor offline · {n} queued', { n: s.queued }) : text, desc];
}
const WARN_AT = 0.7, NOW_AT = 0.9;   // as in app/sysstats.js
function ctxLevel(c) { const f = c.tokens / c.limit; return f < WARN_AT ? 'ok' : f < NOW_AT ? 'mid' : 'high'; }
export const LIGHT = {
  ok: { tag: '', short: '', head: t('no restart needed') },
  warn: { tag: t('fresh tutor soon'), short: t('↻ soon'), head: t('a fresh tutor would be sensible') },
  now: { tag: t('restart now'), short: t('↻ now'), head: t('restart the tutor now') },
};
const OK = { level: 'ok', reasons: [] };
// -> { level: ok | warn | now, reasons: [{ level, short, text }] }, in English as the server sends
// them (shown through ts(); `short` is also matched below). From the server (status.health); a
// server from before the light sends only the context size, which gives the same two thresholds.
export function healthOf(s) {
  if (!s || s.offline || !s.launcher) return OK;
  if (s.health) return s.health;
  const c = s.context, f = c ? c.tokens / c.limit : 0;
  if (f < WARN_AT) return OK;
  const level = f < NOW_AT ? 'warn' : 'now';
  return { level, reasons: [{ level, short: `context ${Math.round(f * 100)}%`, text: `Context ${k(c.tokens)} of ${k(c.limit)} (${Math.round(f * 100)}%): ${level === 'now' ? 'close to the automatic switch to a fresh tutor.' : 'a fresh tutor at your next break would be sensible.'}` }] };
}

let prevPhase = null;
export function renderStatus() {
  const s = app.status, el = $('#status');
  if (prevPhase === 'handoff' && s.phase !== 'handoff') note = '';
  if (prevPhase !== s.phase) onTutors();   // (another session may have taken over)
  prevPhase = s.phase;
  const [cls, text] = phaseInfo(s);
  const c = s.context;
  // the light shows while the tutor is ready (while it writes, the pill says so; the meter keeps its colour)
  const hl = healthOf(s), lit = hl.level !== 'ok' && s.phase === 'listening';
  el.className = 'status ' + cls + (lit ? ' light-' + hl.level : '') + (pop ? ' open' : '');
  el.dataset.light = ['listening', 'thinking'].includes(s.phase) && !s.offline ? hl.level : '';
  el.title = hl.level !== 'ok' && !s.offline ? t('{head}. {reasons} (click)', { head: LIGHT[hl.level].head[0].toUpperCase() + LIGHT[hl.level].head.slice(1), reasons: hl.reasons.map(r => ts(r.text)).join(' ') })
    : t('Tutor status and memory (click)') + (hasNews && !s.offline ? ' · ' + t('there is news about the model you use') : '') + (c && !s.offline ? ' · ' + t('context {used} of {limit}', { used: k(c.tokens), limit: k(c.limit) }) : '');
  el.replaceChildren(h('span', { class: 'dot' }), h('span', { text }),
    lit ? h('span', { class: 'light-tag' }, h('span', { class: 'long', text: LIGHT[hl.level].tag }), h('span', { class: 'short', text: LIGHT[hl.level].short })) : '',
    c && !s.offline ? h('span', { class: 'ctx-mini ' + ctxLevel(c) }, h('i', { style: { width: Math.min(100, c.tokens / c.limit * 100) + '%' } })) : '',
    // (a newer version of the model: news, not a problem, so the same small blue dot as the gear's)
    hasNews && !s.offline ? h('span', { class: 'badge-dot', id: 'modelMark' }) : '');
  if (pop) fillPopover();
}

let pop = null, popMain = null, popFoot = null, popWho = null;
export const popoverOpen = () => !!pop;
function closePopover() { pop?.remove(); pop = null; who = null; picked = null; whoNote = ''; renderStatus(); document.removeEventListener('mousedown', outside, true); }
function outside(e) { if (pop && !pop.contains(e.target) && !e.target.closest('#status')) closePopover(); }
export function togglePopover() {
  if (pop) { closePopover(); return; }
  who = null; picked = null; whoNote = ''; memo = {};
  // (three parts: every status event redraws the first and the last, and a menu open in the middle one must not close)
  popMain = h('div'); popFoot = h('div'); popWho = h('div', { class: 'pop-b tutor-who', id: 'tutorWho', hidden: true });
  pop = h('div', { class: 'popover tutor-pop' }, popMain, popWho, popFoot);
  document.body.append(pop);
  loadTutors();
  const r = $('#status').getBoundingClientRect();
  pop.style.top = r.bottom + 6 + 'px';
  pop.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
  document.addEventListener('mousedown', outside, true);
  renderStatus();
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && pop) closePopover(); });

export async function handoff(force) {
  try {
    const r = await fetchT('/api/handoff', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: app.topic?.slug, force }) });
    const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (!r.ok) throw new Error(j.error);
    note = j.mode === 'now' ? t('Restarting the tutor now.') : t('A fresh tutor takes over as soon as this one has finished its current reply (usually at once).');
  } catch (e) { note = t('Could not switch: {error}', { error: ts(e.message) }); if (!pop) alert(note); }
  if (pop) fillPopover();
}
let note = '';

function fillPopover() {
  const s = app.status, c = s.context;
  const [cls, text, desc] = phaseInfo(s);
  const busy = s.phase === 'handoff';
  const hl = ['listening', 'thinking', 'offline'].includes(s.phase) ? healthOf(s) : OK;
  // what the restart is for decides which button is the main one: a tutor that doesn't answer never finishes its reply
  const stuck = hl.reasons.some(r => r.level === 'now' && !/^context/.test(r.short));
  popMain.replaceChildren(
    h('div', { class: 'pop-h ' + cls + (hl.level !== 'ok' && s.phase === 'listening' ? ' light-' + hl.level : '') }, h('span', { class: 'dot' }), h('b', { text }), h('span', { class: 'spacer' }),
      h('button', { class: 'icon-btn', title: t('Close'), onclick: closePopover }, icon('close'))),
    h('div', { class: 'pop-b' }, h('p', { class: 'pop-desc', text: desc }),
      hl.level !== 'ok' ? h('div', { class: 'pop-light light-' + hl.level, id: 'popLight' }, h('b', {}, h('span', { class: 'lamp' }), LIGHT[hl.level].head[0].toUpperCase() + LIGHT[hl.level].head.slice(1)),
        ...hl.reasons.map(r => h('div', { text: ts(r.text) }))) : null,
      s.launcher ? h('div', { class: 'pop-sec' },
        h('div', { class: 'pop-label' }, h('span', { text: t('Tutor memory (context)') }), h('span', { class: 'spacer' }),
          h('span', { class: 'mono small', text: c ? `${k(c.tokens)} / ${k(c.limit)}` : '—' })),
        h('div', { class: 'meter ctx-meter ' + (c ? ctxLevel(c) : '') }, h('i', { style: { width: c ? Math.min(100, c.tokens / c.limit * 100) + '%' : '0' } })),
        h('div', { class: 'pop-hint', text: c
          ? t('At {limit} the tutor saves its notes and a fresh session takes over by itself. The light turns yellow from {warn}% and red from {now}%, so you can pick the moment. Everything you learned stays in the topic files, so nothing is lost.', { limit: k(c.limit), warn: Math.round(WARN_AT * 100), now: Math.round(NOW_AT * 100) })
          : t('Shown once the tutor has replied at least once in this session.') }))
        : h('div', { class: 'pop-warn' }, t('This tutor wasn’t started by '), h('code', { text: 'bin/learn' }), t(', so it can’t be switched from here. Run '), h('code', { text: 'bin/learn' }), t(' in a terminal.')),
      s.kind === 'handoff' && !busy ? h('div', { class: 'pop-hint', text: t('This session took over from an earlier one with fresh context.') }) : null,
      app.topic ? h('div', { class: 'pop-hint' }, h('a', { href: `#/${app.topic.slug}/system/instructions`, id: 'instrLink', onclick: () => closePopover() }, t('Your instructions to every tutor')),
        t(': how they should work with you; they override everything the tutors work out themselves. '),
        h('a', { href: `#/${app.topic.slug}/system/status`, id: 'sysLink', onclick: () => closePopover() }, t('System status')), t(': tokens used, reply times, delivery.')) : null,
      note ? h('div', { class: 'pop-note', text: note }) : null));
  popFoot.replaceChildren(s.launcher ? h('div', { class: 'pop-f' },
      h('button', { class: 'btn' + (hl.level !== 'ok' && !stuck ? ' btn-primary' : ''), disabled: busy, title: t('A new session takes over as soon as the tutor is between replies; what you learned is in the topic’s files'), onclick: () => handoff(false) }, icon('auto'), t('Fresh tutor'), tutorMark()),
      h('span', { class: 'spacer' }),
      // (while a "Fresh tutor" waits for the old one to finish its reply, up to three minutes, a restart can still cut it short)
      h('button', { class: 'btn btn-small' + (stuck ? ' btn-primary' : ' btn-quiet'), id: 'restartNow', disabled: busy && !s.waitingIdle, title: t('For a stuck tutor: restart immediately, even in the middle of a reply. Unanswered messages are sent again.'),
        onclick: () => { if (confirm(t('Restart the tutor right now, even in the middle of a reply?'))) handoff(true); } }, t('Restart now'))) : '');
}

// ---------- who teaches this course (#292) ----------
// The choice is per course and stays until another is made (app/tutors.js has who teaches without
// one, and when a change takes effect). Offered: the agents that are ready on this computer, with
// the models they list themselves and the effort those take (modelpick.js); the others are named with what
// is missing. Nothing changes on a turn of a menu, only on the button: a switch costs a minute.
// A newer version of the model in use is said here, and by a dot on the status (#323): never taken by itself.
let memo = {};   // (modelpick.js: turned to per agent, not saved)
let who = null, picked = null, whoNote = '';   // the server's answer (GET /api/tutors); the menu's value while it differs; what the last choice did
let hasNews = false, askedNews = { slug: null, at: 0 };
const noteNews = r => { const on = !CHILD && !!(r.news || r.jobs?.news); if (on !== hasNews) { hasNews = on; renderStatus(); } };
// for the dot alone, with the menu closed: when a course is opened, when something changed, else every few hours
async function lookForNews(now) {
  const slug = app.topic?.slug;
  if (!slug || CHILD || RO || (!now && askedNews.slug === slug && Date.now() - askedNews.at < 4 * 3600e3)) return;
  askedNews = { slug, at: Date.now() };
  try { const r = await (await fetchT('/api/tutors?quiet=1&topic=' + encodeURIComponent(slug))).json(); if (app.topic?.slug === slug) noteNews(r); } catch {}
}
export function onTutors(now = false) {
  if (!pop) { lookForNews(now); return; }
  if (who && who.topic !== app.topic?.slug) { who = null; picked = null; whoNote = ''; memo = {}; popWho.hidden = true; }   // (another course on screen)
  loadTutors();
}
async function loadTutors(check = false) {
  if (!app.topic) return;
  const slug = app.topic.slug;
  try {
    const r = check ? await post('/api/tutors/check', { topic: slug }) : await (await fetchT('/api/tutors?topic=' + encodeURIComponent(slug))).json();
    if (!pop || app.topic?.slug !== slug || !r.agents) return;
    if (who && JSON.stringify(who) === JSON.stringify(r)) return;   // (nothing new: an open menu stays open)
    who = r; noteNews(r);
  } catch { return; }   // (a server from before this: the popover is as it was)
  drawWho();
}
async function post(url, body) {
  const r = await fetchT(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, 130e3);
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(j.error);
  return j;
}
const nameOf = x => named(who.agents, x);
async function choose({ agent, model, effort }) {
  try {
    const r = await post('/api/tutor', { topic: who.topic, agent, model, effort });
    if (!pop || app.topic?.slug !== r.topic) return;   // (another course on screen by now: its own menu is there)
    who = r; picked = null; noteNews(r);
    whoNote = r.launcher === 'old' ? ''   // (said in its own words below, for as long as it holds)
      : { switching: t('{who} takes over as soon as the tutor is between replies. That takes about a minute; messages you send meanwhile wait for it.', { who: nameOf(r.pick) }),
        later: t('Saved. {who} takes over when you write in this course.', { who: nameOf(r.pick) }),
        same: t('Saved. {who} is already teaching.', { who: nameOf(r.pick) }) }[r.mode] || t('Saved. {who} teaches this course from the next start of bin/learn.', { who: nameOf(r.pick) });
  } catch (e) { whoNote = t('Could not switch: {error}', { error: ts(e.message) }); }
  drawWho();
}
function drawWho() {
  if (!pop || !who) return;
  popWho.hidden = false;
  const ready = who.agents.filter(a => a.ready), not = who.agents.filter(a => !a.ready), p = who.pick, i = who.instead;
  // what the course has now, as a pick: the choice as it was made, else what it comes to
  const pa = p && who.agents.find(a => a.name === p.agent);
  const none = { agent: null, model: null, effort: null };
  const now = who.choice ? { agent: who.choice.agent, model: who.choice.model, effort: (p?.effort === who.choice.effort && p?.effort) || null } : !p || p.custom ? none
    : { agent: p.agent, model: p.why === 'config' || (pa && p.model === pa.default?.model && !pa.models.some(m => m.id === p.model)) ? null : p.model, effort: p.why === 'config' ? null : p.effort };
  if (picked && samePick(picked, now)) picked = null;   // (chosen meanwhile in another tab)
  const use = h('button', { class: 'btn btn-primary', id: 'tutorUse', hidden: !picked, onclick: () => { use.disabled = true; choose(picked); } }, t('Use this tutor'), tutorMark());
  const P = modelPick({ id: 'tutor', side: 'tutor', agents: who.agents, now, value: picked || now, last: who.last?.tutor, custom: who.custom, memo,
    onchange: v => { picked = samePick(v, now) ? null : v; whoNote = ''; use.hidden = !picked; } });
  const seen = async n => {
    try {
      const r = await post('/api/tutors/seen', { topic: who.topic, agent: n.agent, model: n.model, to: n.to });
      if (app.topic?.slug !== r.topic) return;
      noteNews(r);
      if (!pop) return;   // (closed meanwhile: the next opening asks anew)
      who = r;
    } catch {}
    drawWho();
  };
  const news = who.news, jobNews = who.jobs?.news;
  const later = p?.later && !i && !whoNote && who.running && app.status.phase !== 'handoff';
  const again = () => h('button', { class: 'btn btn-small', id: 'whoCheck', disabled: who.checking, onclick: () => loadTutors(true) }, who.checking ? t('Checking…') : t('Check again'));
  popWho.replaceChildren(h('div', { class: 'pop-sec' },
    h('div', { class: 'pop-label' }, h('span', { text: t('Tutor of this course') })),
    news ? newsLine(news, t('This course'), { id: 'tutorNews', use: model => choose({ agent: news.agent, model, effort: P.keepEffort(model) }), seen: () => seen(news) }) : null,
    ready.length ? h('div', {}, P.el, h('div', { class: 'who-row' }, use)) : h('div', { class: 'pop-hint', text: who.checking ? t('Looking at which agents are ready on this computer…') : t('Could not find out which agents are ready on this computer.') }),
    !ready.length && !not.length && !who.checking ? again() : null,
    i ? h('div', { class: 'pop-warn', id: 'whoInstead' }, h('b', { text: t('{who} could not start: ', { who: i.label }) }), ts(i.why) + '. ', i.fix ? t('To fix it: {how}. ', { how: ts(i.fix) }) : '',
      t('{who} teaches meanwhile. “Fresh tutor” tries again.', { who: i.by })) : null,
    who.launcher === 'old' ? h('div', { class: 'pop-warn', id: 'whoOld' }, t('The bin/learn that is running was started before tutors could be switched here, so it goes on with the same one ({who}). ', { who: nameOf(who.running) }),
      t('Your choice is kept, and works once bin/learn is restarted: quit it in its terminal and start it again (without --agent and --model, which are no longer needed).')) : null,
    who.launcher === 'ok' && who.running?.noEffort && p?.effort ? h('div', { class: 'pop-warn', id: 'whoEffort' }, t('The bin/learn that is running was started before the effort could be chosen. Your choice is kept, and works once bin/learn is restarted: quit it in its terminal and start it again.')) : null,
    later ? h('div', { class: 'pop-hint', id: 'whoLater', text: t('{running} is running now. {who} takes over when you write here (about a minute).', { running: nameOf(who.running), who: nameOf(p) }) }) : null,
    whoNote ? h('div', { class: 'pop-note', id: 'whoNote', text: whoNote }) : null,
    h('div', { class: 'pop-hint', text: t('Each course keeps its tutor until you choose another. What you learned is in the course’s files, so any tutor goes on from there.') }),
    jobNews && !(news && news.model === jobNews.model) ? h('div', { class: 'pop-hint', id: 'whoJobs' }, t('There is a newer version for the maintenance agents too: {model}.', { model: jobNews.toLabel }) + ' ',
      h('button', { class: 'linkish', onclick: () => { closePopover(); go('system', 'settings'); } }, t('Settings')), ' · ',
      h('button', { class: 'linkish', id: 'whoJobsSeen', onclick: () => seen(jobNews) }, t('Not now'))) : null,
    not.length ? h('details', { class: 'who-not', open: notOpen, ontoggle: e => { notOpen = e.target.open; } }, h('summary', { text: t('Not ready on this computer: {names}', { names: not.map(a => a.label).join(', ') }) }),
      ...not.map(a => h('div', {}, h('b', { text: a.label + ': ' }), ts(a.why) + (a.fix ? '. ' : ''), a.fix ? t('To fix it: {how}. ', { how: ts(a.fix) }) : '')),
      again()) : null));
}
let notOpen = false;
