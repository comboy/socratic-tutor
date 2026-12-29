// A background run's progress log (state/jobs/<stamp>-<name>.log, app/jobs.js), in two places with one
// code: the side panel (logPanel, panels.js DOCK.joblog), beside a lesson, and a page of its own
// (render: #/<topic>/log/<id>; without an id, the run that is going or the last one).
// The learner asked for it (2026-12-03): to see that a run is doing something, or that it is stuck,
// and what it works on, "kind of like tail -f"; then for the page (#314): nothing cut off, and
// nice to watch, as compiler output flowing by is. So the newest line is at the bottom, and a view that
// is scrolled there follows new lines as they arrive (the server pushes a `joblog` event per change;
// the view then asks only for the bytes after the ones it has). Scrolled up, it stays where it is,
// and a button says how many came. The text and the place are kept here, per log: the panel is redrawn
// at every topic update.
//
// Several helper agents work at the same time and their lines are mixed, so each has a colour and a short
// name ("builder 2"); the page has a lane for each on top, with its whole name, whether it works now and
// when it was busy, and a click on a lane shows its lines alone. What a line says of agents starting and
// ending is app/agent.js's wording (streamReader).
//
// It may run for hours in a corner of the screen: lines are only added, one clock ticks a second (text of
// two elements, only in view), the lanes are redrawn at most once a second, and what moves is opacity.
import { h, navLink } from './util.js';
import { t, tn, ts, LOCALE } from './i18n.js';
import { icon } from './icons.js';
import { app, getJSON, go, hrefTo } from './app.js';
import { openDock } from './panels.js';

const HUES = 12, BINS = 240;       // (app.css .jh-0…: the helpers' colours; a lane's marks)
const runs = new Map();            // log id -> what is known of it (below)
const views = new Set();           // the views on screen
let goingOn = null;                // the log of the run that is going now (away.js), if any

// "14:05:12 [builder: #142] Edit app/jobs.js" -> { time, role, text } (a line of plain output: text only)
export function parseLine(l) {
  const m = l.match(/^(\d\d:\d\d:\d\d) \[([^\]]*)\] (.*)$/);
  return m ? { time: m[1], role: m[2], text: m[3] } : { time: '', role: '', text: l };
}
// the job's name and start from the log's id ("2026-12-03-1402-maintain")
const idParts = id => String(id).match(/^(\d{4}-\d\d-\d\d)-(\d\d)(\d\d)-(.+?)(-\d+)?$/);
export function logTitle(id) {
  const m = idParts(id);
  return m ? `${m[4]}, ${new Date(`${m[1]}T${m[2]}:${m[3]}`).toLocaleString(LOCALE, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : id;
}

// ---------- what a log says
// lines: { time, role, text, kind, who }; helpers: role -> { i, role, label, name, main, first, last, n (its lines), at (10 seconds -> lines), ended }
// t0, t: seconds of the first and last line on the clock of the machine that wrote it (they only grow: past
// midnight a day is added); at: when the last line was written (ms); place: per view, { top, follow }
function runOf(id) {
  // (the logs looked at last, the ones on screen among them: an old one is read again when it is opened again)
  if (!runs.has(id)) for (const k of [...runs.keys()].slice(0, -3)) if (![...views].some(v => v.run.id === k)) runs.delete(k);
  if (!runs.has(id)) runs.set(id, { id, main: idParts(id)?.[4] || '', size: 0, running: false, err: '', loading: false, loaded: false, place: {}, ...empty() });
  return runs.get(id);
}
const empty = () => ({ lines: [], helpers: new Map(), kinds: new Map(), cut: false, t0: null, t: null, at: null });

function helperOf(run, role) {
  let x = run.helpers.get(role);
  if (x) return x;
  const main = role === run.main || role === 'runner', [, kind, rest] = role.match(/^([^:]{1,24}):\s*(.+)$/) || [];
  // a short name that is whole, not cut: what kind of work, and a number from the second one on
  let label = role, name = '';
  if (!main) {
    label = kind || (role.length <= 18 ? role : (role.slice(0, 19).match(/^.*(?= )/) || [role.slice(0, 18)])[0]).trimEnd();
    name = kind ? rest : role.slice(label.length).trim();
    const n = (run.kinds.get(label) || 0) + 1; run.kinds.set(label, n);
    if (n > 1) label += ' ' + n;
  }
  x = { i: run.helpers.size, role, label, name, main, colour: main ? -1 : [...run.helpers.values()].filter(y => !y.main).length % HUES, first: run.t, last: run.t, n: 0, at: new Map(), ended: null };
  run.helpers.set(role, x);
  return x;
}
const kindOf = p => (p.role === 'runner' ? 'runner' : /^agent started/.test(p.text) ? 'start' : /^agent (done|completed): /.test(p.text) ? 'end'
  : /^agent [\w-]+: |^ended with an error|^rate limited|^the API did not answer/.test(p.text) ? 'bad' : /^(Read|Search|Find files|Fetch a page|runs a command)\b/.test(p.text) ? 'look' : /^(Edit|Write) \S+$/.test(p.text) ? 'edit' : '');

function take(run, text) {
  const out = [];
  for (const l of text.split('\n')) {
    if (!l.trim()) continue;
    const p = parseLine(l);
    if (p.time) {
      const [a, b, c] = p.time.split(':').map(Number);
      let s = a * 3600 + b * 60 + c;
      if (run.t != null) { s += Math.floor(run.t / 86400) * 86400; if (s < run.t - 43200) s += 86400; }
      run.t = Math.max(run.t ?? s, s);
      // (the start of a long log is not here: the minute it began is in its name)
      if (run.t0 == null) { const m = run.cut && idParts(run.id); run.t0 = m ? m[2] * 3600 + m[3] * 60 : s; if (run.t0 > s) { run.t += 86400; } }
    }
    p.kind = p.time ? kindOf(p) : 'plain';
    if (p.role) {
      const x = p.who = helperOf(run, p.role);
      x.last = run.t; x.n++; { const k = Math.floor(run.t / 10); x.at.set(k, (x.at.get(k) || 0) + 1); }
      if (x.ended != null && !x.main) x.ended = null;   // (started again under the same name)
      const m = (p.kind === 'end' || p.kind === 'bad') && p.text.match(/^agent [\w-]+: (.+)$/), done = m && run.helpers.get(m[1]);
      if (done) done.ended = run.t;
    }
    run.lines.push(p); out.push(p);
  }
  return out;
}
const helpers = run => [...run.helpers.values()].filter(x => x.role !== 'runner');
const works = (run, x) => run.running && x.ended == null;
// seconds since the last line, and since the first (a run that is over: until its last line)
const silent = run => (run.running && run.at ? Math.max(0, (Date.now() - run.at) / 1000) : 0);
const upTo = run => (run.t ?? 0) + silent(run);
const clock = s => { s = Math.max(0, Math.floor(s)); const z = n => String(n).padStart(2, '0'); return `${Math.floor(s / 3600)}:${z(Math.floor(s / 60) % 60)}:${z(s % 60)}`; };

async function fetchMore(id) {
  const run = runOf(id);
  if (run.loading) { run.again = true; return; }
  run.loading = true;
  let added = [], all = false;
  try {
    const j = await getJSON(`/api/jobs/log/${encodeURIComponent(id)}?from=${run.size}`);
    // a line still being written (an agent's stderr comes in pieces): taken next time, whole
    const k = j.text.lastIndexOf('\n');
    if (j.running && k < j.text.length - 1) { const part = j.text.slice(k + 1); j.text = j.text.slice(0, k + 1); j.size -= new TextEncoder().encode(part).length; }
    // (shorter than it was: another file, and what came is its end at most: read from its start)
    if (j.size < run.size) { Object.assign(run, empty(), { size: 0, loaded: false, again: true }); return; }
    all = j.cut || !run.loaded || !!run.err;
    if (j.cut) Object.assign(run, empty(), { cut: j.cut });
    run.size = j.size; run.running = j.running; run.err = ''; run.at = Date.parse(j.at) || Date.now(); run.loaded = true;
    added = take(run, j.text);
  } catch (e) { run.err = e.message; all = true; }
  finally {
    run.loading = false;
    if (run.again) { run.again = false; fetchMore(id); }
  }
  for (const v of onScreen()) if (v.run === run) { if (all) v.drawAll(); else v.add(added); }
}
// (a view just made is not on the page yet: the dock and the router put it there after building it, at
// once; one that is still nowhere two seconds later was replaced before anyone looked)
function onScreen() {
  for (const v of views) if (v.box.isConnected) v.shown = true; else if (v.shown || Date.now() - v.made > 2000) { views.delete(v); v.gone(); }
  return [...views];
}

// a log changed (server `joblog` event), or the jobs did (the run may have ended; going: the log of the one that runs now)
export function onLogChange(m, going) {
  if (going !== undefined) goingOn = going;
  for (const id of new Set(onScreen().map(v => v.run.id))) if (!m || m.id === id) fetchMore(id);
}

// ---------- a view of it
function lineNode(p, page) {
  const x = p.who;
  return h('div', { class: `jl-line${p.kind ? ' jl-' + p.kind : ''}${x ? (x.main ? ' jl-main' : ' jh-' + x.colour) : ''}`, 'data-h': x ? x.i : -1 },
    p.time ? h('span', { class: 'jl-time', text: page ? p.time : p.time.slice(0, 5), title: p.time }) : null,
    x ? h('span', { class: 'jl-role', text: x.label, title: p.role }) : null,
    h('span', { class: 'jl-text', text: p.text }));
}

// where: 'dock' or 'page'. els: the elements around the lines that it keeps current (page only: lanes, clock, sum)
function makeView(run, where, status, els = {}) {
  const page = where === 'page';
  const place = run.place[where] ||= restored(run.id, where) || { top: 0, follow: true };
  const box = h('div', { class: 'joblog', id: page ? 'logPage' : 'jobLog', 'data-id': run.id, tabindex: '0', role: 'log', 'aria-live': 'off', 'aria-label': t('Progress log') });
  const now = h('div', { class: 'jl-line jl-now' }, h('span', { class: 'jl-time' }), h('span', { class: 'jl-role' }), h('span', { class: 'jl-text' }, h('i', { class: 'jl-cursor' }), h('span', { class: 'jl-wait' })));
  const down = h('button', { class: 'btn btn-small jl-down', type: 'button', hidden: true, onclick: () => { place.follow = true; missed = 0; settle(); } });
  let missed = 0, role = null, only = null, lanesAt = 0;   // (role, only: the helper whose lines alone are shown, and its number)
  const v = { run, box, wrap: h('div', { class: 'jl-wrap' }, box, down), shown: false, made: Date.now(), gone: () => size.disconnect(), drawAll, add, tick, place };
  const settle = () => {
    const put = () => { box.scrollTop = place.follow ? box.scrollHeight : place.top; mark(); };
    if (box.isConnected) put(); else requestAnimationFrame(put);
  };
  const mark = () => { down.hidden = place.follow || !run.lines.length; down.textContent = missed ? tn(missed, '↓ {n} new line', '↓ {n} new lines') : t('↓ To the newest'); };
  box.addEventListener('scroll', () => {
    place.top = box.scrollTop; place.follow = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
    if (place.follow) missed = 0;
    mark();
  }, { passive: true });
  // (the window or a panel changed the width: other line breaks, the same end)
  const size = new ResizeObserver(() => { if (place.follow && box.isConnected) box.scrollTop = box.scrollHeight; }); size.observe(box);
  const hidden = p => only != null && p.who?.i !== only;
  const node = p => { const n = lineNode(p, page); n.hidden = hidden(p); return n; };

  function drawAll() {
    // (the helpers may be counted anew, a log cut or started over: the lanes too, and the one picked by its name)
    els.lanes?.replaceChildren(); only = run.helpers.get(role)?.i ?? null;
    box.replaceChildren(...(run.cut ? [h('div', { class: 'jl-cut', text: t('(the start of a long log is left out)') })] : []), ...run.lines.map(node), now);
    if (!run.lines.length && (run.err || run.loaded)) box.prepend(h('div', { class: 'jl-cut', text: run.err ? ts(run.err) : t('Nothing in this log yet.') }));
    around(true); settle();
  }
  // new lines come in one after the other, as they would in a terminal, also when several arrive together
  function add(lines) {
    if (lines.length && box.querySelector('.jl-cut') && run.lines.length === lines.length) return drawAll();   // ("Nothing in this log yet")
    const f = document.createDocumentFragment();
    lines.forEach((p, i) => { const n = node(p); if (lines.length <= 30) { n.classList.add('jl-new'); n.style.animationDelay = i * 35 + 'ms'; } f.append(n); });
    now.before(f);
    if (!place.follow) missed += lines.filter(p => !hidden(p)).length;
    around(); if (place.follow) settle(); else mark();
  }
  function around(all) {
    status.textContent = run.err || !run.loaded ? '' : run.running ? (page ? t('running|log') : t('running, follows new lines')) : t('ended|log');
    status.className = 'jl-status' + (run.running ? ' on' : '');
    now.hidden = !run.running;
    els.draw?.(run);
    tick(all);
  }
  // each second while it runs (and when lines came): the clock, the line being waited for, the lanes now and then
  function tick(all) {
    if (run.running) {
      const s = upTo(run), quiet = silent(run), busy = helpers(run).filter(x => !x.main && works(run, x));
      now.querySelector('.jl-time').textContent = clock(s % 86400).padStart(8, '0').slice(0, page ? 8 : 5);
      now.querySelector('.jl-wait').textContent = quiet >= 120 ? t('nothing new for {n} min', { n: Math.floor(quiet / 60) }) : page || !busy.length ? '' : tn(busy.length, '{n} helper working', '{n} helpers working');
    }
    if (els.clock && run.t0 != null) els.clock.textContent = clock(upTo(run) - run.t0);
    if (els.lanes && (all || laneOn !== run.running || Date.now() - lanesAt > (missedLanes() ? 950 : 10e3))) { lanesAt = Date.now(); drawLanes(); }
  }
  let laneLines = -1, laneOn = null;
  const missedLanes = () => laneLines !== run.lines.length;
  function drawLanes() {
    laneLines = run.lines.length; laneOn = run.running;
    els.lanes.classList.toggle('picked', only != null);
    const xs = helpers(run), span = Math.max(60, upTo(run) - run.t0);
    const at = s => Math.max(0, Math.min(BINS - 1, Math.floor((s - run.t0) / span * BINS)));
    xs.forEach((x, k) => {
      let el = els.lanes.children[k];
      if (!el) {
        el = h('button', { type: 'button', class: `jl-lane ${x.main ? 'jl-main' : 'jh-' + x.colour}`, 'aria-pressed': String(x.i === only), title: t('Show only its lines; again: all'), onclick: () => pick(x) },
          h('i', { class: 'jl-dot' }), h('span', { class: 'jl-who' }, h('b', { text: x.label }), x.name ? ' ' + x.name : ''),
          h('span', { class: 'jl-when', 'aria-hidden': 'true', html: `<svg viewBox="0 0 ${BINS} 10" preserveAspectRatio="none"><path class="jl-base"/><path class="jl-marks"/></svg>` }),
          h('span', { class: 'jl-n' }));
        els.lanes.append(el);
      }
      const on = works(run, x), n = Array(BINS).fill(0), to = at(on ? upTo(run) : x.ended ?? x.last);
      for (const [s, c] of x.at) n[at(s * 10)] += c;
      const most = Math.max(...n);
      el.classList.toggle('on', on);
      el.querySelector('.jl-base').setAttribute('d', `M${at(x.first)} 9H${to + 1}V10H${at(x.first)}z`);
      // (a lone step is still seen; the busiest stretch fills the lane)
      el.querySelector('.jl-marks').setAttribute('d', n.map((c, b) => { if (!c) return ''; const y = +(3 + 7 * c / most).toFixed(1); return `M${b} 10v-${y}h1v${y}z`; }).join(''));
      const num = el.querySelector('.jl-n');
      num.textContent = x.n.toLocaleString(LOCALE);
      num.title = (on ? t('working') : t('done|helper')) + ', ' + tn(x.n, '{n} step', '{n} steps');
    });
  }
  function pick(x) {
    only = only === x.i ? null : x.i; role = only == null ? null : x.role;
    helpers(run).forEach((x, k) => els.lanes.children[k]?.setAttribute('aria-pressed', String(only === x.i)));
    els.lanes.classList.toggle('picked', only != null);
    for (const n of box.children) if (n.dataset.h != null) n.hidden = only != null && n.dataset.h !== String(only);
    settle();
  }
  views.add(v);
  drawAll();
  fetchMore(run.id);
  beat();
  return v;
}

// one clock for all views, there only while one of them shows a run that is going
let timer = null;
function beat() {
  timer ||= setInterval(() => {
    const vs = onScreen();
    if (!vs.length) { clearInterval(timer); timer = null; return; }
    if (!document.hidden) for (const v of vs) if (v.run.running) v.tick();
  }, 1000);
}

// the app reloads itself for new code, also under somebody who has scrolled up to read: back to the same line
const KEY = (id, where) => `learn:log:${where}:${id}`;
addEventListener('pagehide', () => { for (const v of onScreen()) try { const k = KEY(v.run.id, v.box.id === 'logPage' ? 'page' : 'dock'); if (v.place.follow) sessionStorage.removeItem(k); else sessionStorage.setItem(k, String(v.place.top)); } catch {} });
function restored(id, where) { try { const top = sessionStorage.getItem(KEY(id, where)); return top == null ? null : { top: Number(top), follow: false }; } catch { return null; } }

// ---------- the dock panel (panels.js DOCK.joblog)
export function logPanel(b, id) {
  const status = h('span', { class: 'jl-status' }), v = makeView(runOf(id), 'dock', status);
  b.append(h('div', { class: 'jl-head' }, h('b', { text: logTitle(id) }), status,
    navLink(hrefTo('log', id), { class: 'btn btn-small', id: 'logFull', title: t('The log on a page of its own, with a lane for each helper'), onclick: () => go('log', id) }, t('Full page'))), v.wrap);
}

// ---------- the page
let drawn = 0;
export async function render(center, _app, args) {
  const mine = ++drawn;
  let id = args[0];
  if (!id) {
    center.replaceChildren();
    try { const st = await getJSON('/api/jobs'); id = st.current?.log?.split(/[\\/]/).pop().replace(/\.log$/, '') || st.reports.find(r => r.log)?.log; } catch {}
    if (mine !== drawn || app.view !== 'log') return;
    if (!id) { center.replaceChildren(h('div', { class: 'view joblog-view' }, h('div', { class: 'jl-cut', text: t('No background run has left a log yet.') }))); return; }
    history.replaceState(history.state, '', hrefTo('log', id)); app.args = [id];
  }
  const run = runOf(id), status = h('span', { class: 'jl-status' }), lanes = h('div', { class: 'jl-lanes' }), time = h('b', { class: 'jl-clock' }), sum = h('span', { class: 'jl-sum' });
  const report = h('button', { class: 'btn btn-small', id: 'logReport', hidden: true, onclick: () => openDock('report', id + '.md') }, icon('page'), t('Report'));
  const next = h('button', { class: 'btn btn-small', id: 'logNext', hidden: true, onclick: () => go('log', goingOn) });
  const v = makeView(run, 'page', status, { lanes, clock: time, draw: r => {
    const xs = helpers(r).filter(x => !x.main), done = xs.filter(x => !works(r, x)).length;
    sum.textContent = [tn(r.lines.length, '{n} step', '{n} steps'), xs.length ? tn(xs.length, '{done} of {n} helper done', '{done} of {n} helpers done', { done }) : ''].filter(Boolean).join(' · ');
    report.hidden = r.running || !r.loaded || !!r.err;
    next.hidden = r.running || !goingOn || goingOn === id;
    if (!next.hidden) next.textContent = t('Now running: {name} ›', { name: idParts(goingOn)?.[4] || goingOn });
  } });
  center.replaceChildren(h('div', { class: 'view joblog-view' },
    h('div', { class: 'view-bar jl-bar' }, h('h1', { text: logTitle(id) }), status, time, sum, h('span', { class: 'spacer' }), next, report,
      h('button', { class: 'btn btn-small', id: 'logBeside', title: t('Keep it in the side panel and go back to the lesson'), onclick: () => { go('learn'); openDock('joblog', id); } }, icon('right'), t('Beside the lesson'))),
    lanes, v.wrap));
}
// (the same address again: what is shown, with the helper picked and the place, stays)
export const update = args => { if (!args[0] || document.querySelector('#logPage')?.dataset.id !== args[0]) render(document.querySelector('#center'), app, args); };
