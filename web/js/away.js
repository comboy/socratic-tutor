// "I'm away" (toolbar): one button that tells the agents the learner is stepping away. One maintenance
// session looks at the whole system and what's waiting, decides what's worth doing, does the small
// things and hands larger work to helper agents (build the feedback queue, review sessions, edit the
// wiki, visuals, tidy the code); about weekly an open run looks at the whole with no work list. The
// popover shows what runs, and the reports afterwards. Nothing to choose: the agents manage themselves,
// so the learner doesn't. Server side: app/jobs.js, docs/jobs/*.md (maintain.md, open.md).
import { h, $, store, fmtTime, fmtDate } from './util.js';
import { icon } from './icons.js';
import { app, go, getJSON, fetchT, waitingCount, waitingAny } from './app.js';
import { openDock } from './panels.js';

let pop = null, st = null, note = '', loadErr = '';   // (loadErr: why the jobs could not be read, shown instead of 'Loading…')
// what's waiting, shown before going away (the session sees more: app/jobs.js snapshot())
const WAITING = [
  [c => c.feedback, n => `open feedback item${n > 1 ? 's' : ''}`],
  [c => c.sessionsSinceReview, n => `session${n > 1 ? 's' : ''} since the last review`],
  [c => c.focusTermsWithoutPage, n => `focus term${n > 1 ? 's' : ''} without a wiki page`],
];
const seen = () => store.get('reportsSeen', '');
const unseen = () => (st?.reports || []).filter(r => r.file > seen());

export async function onJobs() {
  try { st = await getJSON('/api/jobs'); loadErr = ''; } catch (e) { st = null; loadErr = e.message; }
  renderAwayBtn();
  if (pop) fill();
}
// The button's mark: what waits for the learner (decisions, things only they can fix: waiting.js)
// in amber, which wins; else the number of reports not read yet.
export function renderAwayBtn() {
  const b = $('#awayBtn');
  if (!b) return;
  b.classList.toggle('running', !!st?.running);
  b.querySelector('.badge-n')?.remove();
  const n = unseen().length, w = waitingCount();
  const wait = w ? `${w === 1 ? 'One thing waits' : w + ' things wait'} for you (a decision, or something only you can fix): click to see. ` : '';
  if (st?.running) b.title = wait + `Background job running: ${st.current?.name || 'starting'}${st.queue?.length ? ', then ' + st.queue.join(', ') : ''}`;
  else b.title = wait + (n ? `${n} new report${n > 1 ? 's' : ''} from background jobs` : "I'm going away: agents decide what's worth doing meanwhile (your feedback, reviews, wiki pages…)");
  if (w) b.append(h('span', { class: 'badge-n warn', id: 'waitMark', text: String(w) }));
  else if (n && !st?.running) b.append(h('span', { class: 'badge-n', text: String(n) }));
}

function close() { pop?.remove(); pop = null; $('#awayBtn')?.classList.remove('on'); document.removeEventListener('mousedown', outside, true); }
function outside(e) { if (pop && !pop.contains(e.target) && !e.target.closest('#awayBtn')) close(); }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && pop) close(); });

// While something waits for them, the button opens that page first (there is reading and a click
// to do, which a popover is too small for); on the page, the button opens the popover as usual.
export async function toggleAway() {
  if (pop) { close(); return; }
  if (waitingCount() && app.view !== 'waiting' && app.topic) { go('waiting'); return; }
  pop = h('div', { class: 'popover away-pop' });
  document.body.append(pop);
  const r = $('#awayBtn').getBoundingClientRect();
  pop.style.top = r.bottom + 6 + 'px';
  pop.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
  $('#awayBtn').classList.add('on');
  document.addEventListener('mousedown', outside, true);
  note = '';
  fill();
  await onJobs();
}

async function post(url, body) {
  const r = await fetchT(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
}

function fill() {
  if (!pop) return;
  const head = h('div', { class: 'pop-h' }, icon('away'), h('b', { text: st?.running ? 'Working while you’re away' : 'While you’re away' }), h('span', { class: 'spacer' }),
    h('button', { class: 'icon-btn', title: 'Close  Esc', onclick: close }, icon('close')));
  if (!st) { pop.replaceChildren(head, h('div', { class: 'pop-b' }, loadErr ? h('div', { class: 'pop-note pop-warn', text: loadErr }) : h('p', { class: 'pop-hint', text: 'Loading…' }))); return; }
  const body = h('div', { class: 'pop-b' });
  // what waits for them (also what they put off): a line that leads to the page
  const w = waitingCount(), any = waitingAny();
  if (any && app.view !== 'waiting' && app.topic) body.append(h('button', { class: 'away-wt' + (w ? ' has' : ''), id: 'awayWaiting', onclick: () => { close(); go('waiting'); } },
    h('span', { class: 'away-count', text: String(w || any) }), h('span', { text: w ? `${w === 1 ? 'thing waits' : 'things wait'} for you: a decision or a fix` : 'put off for now' }), h('span', { class: 'spacer' }), h('span', { class: 'muted', text: 'Open ›' })));
  let foot = null;
  const title = name => st.available.find(j => j.name === name)?.title || name;
  // what each kind of run is doing, in a line (the two that look at the whole; a guide run directly has its title)
  const doing = { maintain: 'Looking at what cost you time since the last run and at what’s waiting; doing the small things, handing larger work to helper agents, reviewing and testing it all.',
    open: 'An open look, about once a week: your goals and real conversations read end to end, and what would teach better. No work list this time.' };
  if (st.running) {
    const cur = st.current;
    body.append(h('div', { class: 'away-run' }, h('span', { class: 'dots' }, h('i'), h('i'), h('i')),
      h('div', {}, h('b', { text: cur ? title(cur.name) : 'Starting…' }),
        h('div', { class: 'pop-hint', text: (cur ? `since ${fmtTime(cur.startedAt)}` : '') + (st.queue?.length ? ` · then ${st.queue.map(title).join(', ')}` : '') }))));
    if (cur && doing[cur.name]) body.append(h('p', { class: 'pop-hint away-doing', text: doing[cur.name] }));
    body.append(h('p', { class: 'pop-hint', text: 'You can keep learning meanwhile. New features appear after a reload, which happens by itself when you’re idle.' }));
    foot = h('div', { class: 'pop-f' }, h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn-small btn-quiet', onclick: async () => { try { st = await post('/api/jobs/stop'); } catch (e) { note = e.message; } fill(); renderAwayBtn(); } }, 'Stop'));
  } else {
    const waiting = WAITING.map(([n, label]) => [n(st.counts) || 0, label]).filter(([n]) => n);
    const go = h('button', { class: 'btn btn-primary btn-small', id: 'awayGo', onclick: async () => {
      go.disabled = true;
      try { st = await post('/api/away', {}); note = ''; }
      catch (e) { note = 'Could not start: ' + e.message; }
      fill(); renderAwayBtn();
    } }, icon('away'), 'I’m going away');
    body.append(h('p', { class: 'pop-desc' }, 'Step away and the agents (', h('code', { text: st.agent }), ') take it from here: one session looks at what cost you time lately and at what’s waiting, decides what’s worth doing, does it with helper agents where it’s big, and leaves a report here.'),
      st.next === 'open' ? h('p', { class: 'pop-hint away-next', text: 'This time: the open look (about once a week). No work list: your goals and real conversations, read end to end, and what would teach better. Your feedback waits for the next run.' }) : null,
      h('div', { class: 'pop-sec away-waiting' }, h('div', { class: 'pop-label', text: 'Waiting' }),
        waiting.length ? h('div', {}, ...waiting.map(([n, label]) => h('div', { class: 'away-wait' }, h('span', { class: 'away-count', text: String(n) }), h('span', { text: label(n) }))))
          : h('div', { class: 'pop-hint', text: 'Nothing obvious; they may still tidy up or find something.' })),
      h('p', { class: 'pop-hint', text: 'Code changes are tested and committed; your data is committed to its own repo. Restarts are fine while you’re away.' }));
    foot = h('div', { class: 'pop-f' }, h('span', { class: 'pop-hint', text: 'Uses your agent’s quota.' }), h('span', { class: 'spacer' }), go);
  }
  if (note) body.append(h('div', { class: 'pop-note pop-warn', text: note }));
  const reps = st.reports || [];
  if (reps.length) {
    const s0 = seen();
    body.append(h('div', { class: 'pop-label away-rep-h' }, h('span', { text: 'Reports' }), h('span', { class: 'spacer' }),
      unseen().length ? h('button', { class: 'linkish small', text: 'Mark all read', onclick: () => { store.set('reportsSeen', reps[0].file); fill(); renderAwayBtn(); } }) : null),
      h('div', { class: 'away-reps' }, ...reps.slice(0, 8).map(r => h('button', { class: 'away-rep' + (r.file > s0 ? ' new' : ''), onclick: () => {
        if (r.file > seen()) store.set('reportsSeen', r.file);
        close(); renderAwayBtn(); openDock('report', r.file);
      } }, r.file > s0 ? h('span', { class: 'badge badge-best', text: 'new' }) : h('span', { class: 'muted small', text: fmtDate(r.at) }), h('span', { class: 'away-rep-t', text: r.title, title: r.title })))));
  }
  const hist = (st.history || []).filter(x => x.exit !== 0).slice(0, 3);
  if (hist.length) body.append(h('div', { class: 'pop-hint' }, ...hist.map(x => h('div', { text: `${x.name}: ${x.exit === 'stopped' ? 'stopped' : 'exit ' + x.exit} at ${fmtTime(x.endedAt)}` }))));
  pop.replaceChildren(head, body, foot || '');
}
