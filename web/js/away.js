// "I'm away" (toolbar): one button that tells the agents the learner is stepping away. One maintenance
// session looks at the whole system and what's waiting, decides what's worth doing, does the small
// things and hands larger work to helper agents (build the feedback queue, review sessions, edit the
// wiki, visuals, tidy the code); about weekly an open run looks at the whole with no work list first, then maintenance follows. The
// popover shows what runs, and the reports afterwards. No jobs to choose: the agents manage themselves,
// so the learner doesn't. One switch, off by default: the tutor may start the run when it knows of work
// (#306, #308). Server side: app/jobs.js, app/autorun.js, docs/jobs/*.md (maintain.md, open.md).
// While a run goes, its newest progress line is shown live with its age, and the whole progress log
// opens on a page of its own or in the dock (joblog.js): the learner asked to see that something is happening, or that it
// is stuck, and what it works on (2026-12-03).
import { h, $, store, fmtTime, fmtDate, navLink } from './util.js';
import { t, tn, ts } from './i18n.js';
import { icon, tutorMark } from './icons.js';
import { app, go, hrefTo, getJSON, fetchT, waitingCount, waitingAny } from './app.js';
import { openDock } from './panels.js';
import { onLogChange, parseLine } from './joblog.js';

let pop = null, st = null, note = '', loadErr = '', ticker = null;   // (loadErr: why the jobs could not be read, shown instead of 'Loading…')
// what's waiting, shown before going away (the session sees more: app/jobs.js snapshot())
const WAITING = [
  [c => c.feedback, n => tn(n, 'open feedback item', 'open feedback items')],
  [c => c.sessionsSinceReview, n => tn(n, 'session since the last review', 'sessions since the last review')],
  [c => c.focusTermsWithoutPage, n => tn(n, 'focus term without a wiki page', 'focus terms without a wiki page')],
];
const seen = () => store.get('reportsSeen', '');
const unseen = () => (st?.reports || []).filter(r => r.file > seen());

export async function onJobs() {
  try { st = await getJSON('/api/jobs'); loadErr = ''; } catch (e) { st = null; loadErr = e.message; }
  renderAwayBtn();
  if (pop) fill();
  if (st) onLogChange(null, curLog());
}
// the running job's log id ("2026-12-03-1402-maintain"), from state/jobs.json's current.log
const curLog = () => (st?.current?.log ? st.current.log.split(/[\\/]/).pop().replace(/\.log$/, '') : null);
// a progress log changed (server `joblog` event: its id, last line, when): the live line and an open log view catch up
export function onJobLog(m) {
  if (st?.running && m.id === curLog()) { st.tail = m; showLive(); }
  onLogChange(m);
}
function ago(at) {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 1000));
  return s < 5 ? t('just now') : s < 60 ? t('{s} s ago', { s }) : s < 3600 ? t('{m} min ago', { m: Math.floor(s / 60) }) : t('{h} h {m} min ago', { h: Math.floor(s / 3600), m: Math.floor(s % 3600 / 60) });
}
// the newest line of the running job's progress log, and its age (a line that stops changing for long is how a stuck run shows)
function liveNode() {
  return h('div', { class: 'away-live', id: 'awayLive' },
    h('div', { class: 'away-live-l' }, h('span', { class: 'away-live-role' }), h('span', { class: 'away-live-t' })),
    h('div', { class: 'away-live-f' }, h('span', { class: 'away-age pop-hint' }), h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn-small', id: 'awayLogSide', title: t('The progress log in the side panel, beside the lesson'), onclick: () => { const id = curLog(); close(); if (id) openDock('joblog', id); } }, t('Beside the lesson')),
      logLink(curLog(), { class: 'btn btn-small', id: 'awayLog', title: t('The whole progress log of this run, following new lines') }, t('Full log'))));
}
// (before the first course there are no pages: the button beside it is all there is)
const logLink = (id, attrs, label) => (app.topic ? navLink(hrefTo('log', id), { ...attrs, onclick: () => { close(); go('log', id); } }, label) : '');
function showLive() {
  const el = pop?.querySelector('#awayLive');
  if (!el) return;
  const tl = st?.tail, p = tl?.line ? parseLine(tl.line) : null;
  el.querySelector('.away-live-role').textContent = el.querySelector('.away-live-role').title = p?.role || '';
  el.querySelector('.away-live-role').hidden = !p?.role;
  const tx = el.querySelector('.away-live-t');
  tx.textContent = p ? p.text : t('Nothing logged yet.');
  tx.title = p ? tl.line : '';
  el.querySelector('.away-age').textContent = tl?.at ? (p?.time ? `${p.time.slice(0, 5)} · ` : '') + ago(tl.at) : '';
}
// The button's mark: what waits for the learner (decisions, things only they can fix: waiting.js)
// in amber, which wins; else the number of reports not read yet.
export function renderAwayBtn() {
  const b = $('#awayBtn');
  if (!b) return;
  b.classList.toggle('running', !!st?.running);
  b.querySelector('.badge-n')?.remove();
  const n = unseen().length, w = waitingCount();
  const wait = w ? tn(w, 'One thing waits for you (a decision, or something only you can fix): click to see.', '{n} things wait for you (a decision, or something only you can fix): click to see.') + ' ' : '';
  if (st?.running) b.title = wait + t('Background job running: {name}', { name: st.current?.name || t('starting') }) + (st.queue?.length ? t(', then {jobs}', { jobs: st.queue.join(', ') }) : '');
  else b.title = wait + (n ? tn(n, '{n} new report from background jobs', '{n} new reports from background jobs') : t("I'm going away: agents decide what's worth doing meanwhile (your feedback, reviews, wiki pages…)"));
  if (w) b.append(h('span', { class: 'badge-n warn', id: 'waitMark', text: String(w) }));
  else if (n && !st?.running) b.append(h('span', { class: 'badge-n', text: String(n) }));
}

function close() { pop?.remove(); pop = null; clearInterval(ticker); ticker = null; $('#awayBtn')?.classList.remove('on'); document.removeEventListener('mousedown', outside, true); removeEventListener('resize', place); visualViewport?.removeEventListener('resize', place); }
// Under the button, and never taller than the room below it: the head and the foot (where the "I'm
// going away" button is) stay in view and what is between them scrolls. On a short window it ran
// past the bottom of the screen with the button out of reach (#249).
function place() {
  const b = $('#awayBtn');
  if (!pop || !b) return;
  const r = b.getBoundingClientRect(), vh = visualViewport?.height || innerHeight;
  pop.style.top = r.bottom + 6 + 'px';
  pop.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
  pop.style.maxHeight = Math.max(140, vh - r.bottom - 6 - 8) + 'px';
}
function outside(e) { if (pop && !pop.contains(e.target) && !e.target.closest('#awayBtn')) close(); }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && pop) close(); });

// While something waits for them and nothing runs, the button opens that page first (there is reading and a click
// to do, which a popover is too small for); on the page, the button opens the popover as usual.
export async function toggleAway() {
  if (pop) { close(); return; }
  // (not while a run goes: then the popover is where its progress shows, with a line to the page)
  if (waitingCount() && !st?.running && app.view !== 'waiting' && app.topic) { go('waiting'); return; }
  pop = h('div', { class: 'popover away-pop' });
  document.body.append(pop);
  place();
  addEventListener('resize', place); visualViewport?.addEventListener('resize', place);
  $('#awayBtn').classList.add('on');
  document.addEventListener('mousedown', outside, true);
  note = '';
  fill();
  ticker = setInterval(() => { if (st?.running) showLive(); }, 1000);
  await onJobs();
}

async function post(url, body) {
  const r = await fetchT(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
}

// The switch: may the tutor start the run when it knows of work (app/autorun.js, #308)? While it is on,
// a line on what came of it last and what to expect of a run beside a lesson.
function autoNode() {
  const a = st.auto;
  if (!a) return '';   // (a server from before it)
  const when = at => (new Date(at).toDateString() === new Date().toDateString() ? '' : fmtDate(at) + ', ') + fmtTime(at);
  const mine = a.last?.by === 'tutor';
  const line = !a.on ? '' : a.why === 'sandbox' ? t('This is a demo or a test copy: here the tutor can’t start it.')
    : a.why === 'running' ? (mine ? t('Your tutor started this one: “{why}”', { why: a.last.why }) : '')
    : (mine ? t('Last started by your tutor {time}: “{why}”', { time: when(a.last.at), why: a.last.why }) : t('It can work while you learn; what would disturb you waits for a pause.'));
  const sw = h('button', { class: 'away-auto', id: 'awayAuto', type: 'button', role: 'switch', 'aria-checked': String(a.on),
    title: t('The same run as the button starts. Your tutor knows when feedback or material is waiting; it may start one at most every {n} hours.', { n: a.gap }), onclick: async () => {
      sw.disabled = true;
      try { st = await post('/api/away/auto', { on: !a.on }); note = ''; }
      catch (e) { note = t('Not saved: {error}', { error: ts(e.message) }); }
      fill(); pop?.querySelector('#awayAuto')?.focus();
    } }, h('span', { text: t('Let the tutor start it when there’s work') }), h('i', { class: 'away-auto-k' }));
  return h('div', { class: 'away-auto-row' }, sw, line ? h('div', { class: 'pop-hint', id: 'awayAutoLine', text: line }) : '');
}

function fill() {
  if (!pop) return;
  const head = h('div', { class: 'pop-h' }, icon('away'), h('b', { text: st?.running ? (st.auto?.last?.by ? t('Working in the background') : t('Working while you’re away')) : t('While you’re away') }), h('span', { class: 'spacer' }),
    h('button', { class: 'icon-btn', title: t('Close  Esc'), onclick: close }, icon('close')));
  if (!st) { pop.replaceChildren(head, h('div', { class: 'pop-b' }, loadErr ? h('div', { class: 'pop-note pop-warn', text: ts(loadErr) }) : h('p', { class: 'pop-hint', text: t('Loading…') }))); return; }
  const body = h('div', { class: 'pop-b' });
  // what waits for them (also what they put off): a line that leads to the page
  const w = waitingCount(), any = waitingAny();
  if (any && app.view !== 'waiting' && app.topic) body.append(h('button', { class: 'away-wt' + (w ? ' has' : ''), id: 'awayWaiting', onclick: () => { close(); go('waiting'); } },
    h('span', { class: 'away-count', text: String(w || any) }), h('span', { text: w ? tn(w, 'thing waits for you: a decision or a fix', 'things wait for you: a decision or a fix') : t('put off for now') }), h('span', { class: 'spacer' }), h('span', { class: 'muted', text: t('Open ›') })));
  let foot = null;
  const title = name => ts(st.available.find(j => j.name === name)?.title) || name;
  // what each kind of run is doing, in a line (the two that look at the whole; a guide run directly has its title)
  const doing = { maintain: t('Looking at what cost you time since the last run and at what’s waiting; doing the small things, handing larger work to helper agents, reviewing and testing it all.'),
    open: t('An open look, about once a week: your goals and real conversations read end to end, and what would teach better. No work list this time.') };
  if (st.running) {
    const cur = st.current;
    body.append(h('div', { class: 'away-run' }, h('span', { class: 'dots' }, h('i'), h('i'), h('i')),
      h('div', {}, h('b', { text: cur ? title(cur.name) : t('Starting…') }),
        h('div', { class: 'pop-hint', text: (cur ? t('since {time}', { time: fmtTime(cur.startedAt) }) : '') + (st.queue?.length ? t(' · then {jobs}', { jobs: st.queue.map(title).join(', ') }) : '') }))));
    if (cur?.log) body.append(liveNode());
    if (cur && doing[cur.name]) body.append(h('p', { class: 'pop-hint away-doing', text: doing[cur.name] }));
    body.append(h('p', { class: 'pop-hint', text: t('You can keep learning meanwhile. New features appear after a reload, which happens by itself when you’re idle.') }));
    foot = h('div', { class: 'pop-f' }, h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn-small btn-quiet', onclick: async () => { try { st = await post('/api/jobs/stop'); } catch (e) { note = ts(e.message); } fill(); renderAwayBtn(); } }, t('Stop')));
  } else {
    const waiting = WAITING.map(([n, label]) => [n(st.counts) || 0, label]).filter(([n]) => n);
    const goBtn = h('button', { class: 'btn btn-primary btn-small', id: 'awayGo', onclick: async () => {
      goBtn.disabled = true;
      try { st = await post('/api/away', {}); note = ''; }
      catch (e) { note = t('Could not start: {error}', { error: ts(e.message) }); }
      fill(); renderAwayBtn();
    } }, icon('away'), t('I’m going away'), tutorMark());   // (it sets agents to work: the spark, design.md)
    body.append(h('p', { class: 'pop-desc' }, t('Step away and the agents ('), h('code', { text: st.agent }), t(') take it from here: one session looks at what cost you time lately and at what’s waiting, decides what’s worth doing, does it with helper agents where it’s big, and leaves a report here.')),
      st.next === 'open' ? h('p', { class: 'pop-hint away-next', text: t('This time it starts with the open look (about once a week): your goals and real conversations, read end to end, and what would teach better. Then the usual maintenance, which clears the queue.') }) : '',
      h('div', { class: 'pop-sec away-waiting' }, h('div', { class: 'pop-label', text: t('Waiting') }),
        waiting.length ? h('div', {}, ...waiting.map(([n, label]) => h('div', { class: 'away-wait' }, h('span', { class: 'away-count', text: String(n) }), h('span', { text: label(n) }))))
          : h('div', { class: 'pop-hint', text: t('Nothing obvious; they may still tidy up or find something.') })),
      h('p', { class: 'pop-hint', text: t('Code changes are tested and committed; your data is committed to its own repo. Restarts are fine while you’re away.') }));
    foot = h('div', { class: 'pop-f' }, h('span', { class: 'pop-hint', text: t('Uses your agent’s quota.') }), h('span', { class: 'spacer' }), goBtn);
  }
  body.append(autoNode());
  if (note) body.append(h('div', { class: 'pop-note pop-warn', text: note }));
  const reps = st.reports || [];
  if (reps.length) {
    const s0 = seen();
    body.append(h('div', { class: 'pop-label away-rep-h' }, h('span', { text: t('Reports') }), h('span', { class: 'spacer' }),
      unseen().length ? h('button', { class: 'linkish small', text: t('Mark all read'), onclick: () => { store.set('reportsSeen', reps[0].file); fill(); renderAwayBtn(); } }) : null),
      h('div', { class: 'away-reps' }, ...reps.slice(0, 8).map((r, i) => {
        const b = h('button', { class: 'away-rep' + (r.file > s0 ? ' new' : ''), onclick: () => {
          if (r.file > seen()) store.set('reportsSeen', r.file);
          close(); renderAwayBtn(); openDock('report', r.file);
        } }, r.file > s0 ? h('span', { class: 'badge badge-best', text: t('new|report') }) : h('span', { class: 'muted small', text: fmtDate(r.at) }), h('span', { class: 'away-rep-t', text: r.title, title: r.title }));
        // the last run's progress log, next to its report (what it did, step by step)
        return i === 0 && r.log ? h('div', { class: 'away-rep-row' }, b, logLink(r.log, { class: 'away-rep-log', id: 'awayLastLog', title: t('The progress log of this run, step by step') }, t('Log|joblog'))) : b;
      })));
  }
  const hist = (st.history || []).filter(x => x.exit !== 0).slice(0, 3);
  if (hist.length) body.append(h('div', { class: 'pop-hint' }, ...hist.map(x => h('div', { text: t('{name}: {how} at {time}', { name: x.name, how: x.exit === 'stopped' ? t('stopped') : t('exit {code}', { code: x.exit }), time: fmtTime(x.endedAt) }) }))));
  pop.replaceChildren(head, body, foot || '');
  showLive();
}
