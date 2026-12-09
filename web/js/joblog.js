// A background run's progress log (state/jobs/<stamp>-<name>.log, app/jobs.js), shown in the dock.
// The learner asked for it (2026-12-03): to see that a run is doing something, or that it is stuck,
// and what it works on, "kind of like tail -f". So the newest line is at the bottom, and while the
// view is scrolled to the bottom it follows new lines as they arrive (the server pushes a `joblog`
// event per change; the view then asks only for the bytes after the ones it has). Scrolled up, it
// stays where it is. It survives the dock being redrawn (topic updates redraw it): the text and the
// place are kept here, per log.
import { h } from './util.js';
import { t, ts, LOCALE } from './i18n.js';
import { getJSON } from './app.js';

const logs = new Map();   // id -> { text, size, running, cut, top, follow, loading, err }
let shown = null;         // { id, box, state }: the view on screen, if any

// "14:05:12 [builder: #142] Edit app/jobs.js" -> { time, role, text } (a line of plain output: text only)
export function parseLine(l) {
  const m = l.match(/^(\d\d:\d\d:\d\d) \[([^\]]*)\] (.*)$/);
  return m ? { time: m[1], role: m[2], text: m[3] } : { time: '', role: '', text: l };
}
// the job's name and start from the log's id ("2026-12-03-1402-maintain")
export function logTitle(id) {
  const m = String(id).match(/^(\d{4}-\d\d-\d\d)-(\d\d)(\d\d)-(.+)$/);
  return m ? `${m[4].replace(/-\d+$/, '')}, ${new Date(`${m[1]}T${m[2]}:${m[3]}`).toLocaleString(LOCALE, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : id;
}

function lineNode(l, main) {
  const p = parseLine(l);
  return h('div', { class: 'jl-line' + (p.role ? (p.role === main ? ' jl-main' : p.role === 'runner' ? ' jl-runner' : ' jl-sub') : ' jl-plain') },
    p.time ? h('span', { class: 'jl-time', text: p.time.slice(0, 5), title: p.time }) : null,
    p.role ? h('span', { class: 'jl-role', text: p.role, title: p.role }) : null,
    h('span', { class: 'jl-text', text: p.text }));
}
const mainRole = id => (String(id).match(/^\d{4}-\d\d-\d\d-\d{4}-(.+?)(-\d+)?$/) || [])[1] || '';

// the dock panel (panels.js DOCK.joblog)
export function logPanel(b, id) {
  const state = logs.get(id) || { text: '', size: 0, running: false, cut: false, top: 0, follow: true };
  logs.set(id, state);
  const box = h('div', { class: 'joblog', id: 'jobLog' });
  const status = h('span', { class: 'jl-status' });
  b.append(h('div', { class: 'jl-head' }, h('b', { text: logTitle(id) }), status), box);
  box.addEventListener('scroll', () => { state.top = box.scrollTop; state.follow = box.scrollHeight - box.scrollTop - box.clientHeight < 24; });
  shown = { id, box, status, state };
  draw(true);
  fetchMore(id);
}

function draw(all) {
  if (!shown) return;
  const { box, status, state, id } = shown, main = mainRole(id);
  if (all) {
    box.replaceChildren(...(state.cut ? [h('div', { class: 'jl-cut', text: t('(the start of a long log is left out)') })] : []),
      ...state.text.split('\n').filter(l => l.trim()).map(l => lineNode(l, main)));
    if (!state.text && !state.loading) box.append(h('div', { class: 'jl-cut', text: state.err ? ts(state.err) : t('Nothing in this log yet.') }));
  }
  status.textContent = state.err ? '' : state.running ? t('running, follows new lines') : t('ended|log');
  status.className = 'jl-status' + (state.running ? ' on' : '');
  // (the first draw happens before the dock puts the panel on the page: its place is set once it is there)
  const place = () => { box.scrollTop = state.follow ? box.scrollHeight : state.top; };
  if (box.isConnected) place(); else requestAnimationFrame(place);
}

async function fetchMore(id) {
  const state = logs.get(id);
  if (!state || state.loading) { if (state) state.again = true; return; }
  state.loading = true;
  try {
    const j = await getJSON(`/api/jobs/log/${encodeURIComponent(id)}?from=${state.size}`);
    // a line still being written (an agent's stderr comes in pieces): taken next time, whole
    const k = j.text.lastIndexOf('\n');
    if (j.running && k < j.text.length - 1) { const part = j.text.slice(k + 1); j.text = j.text.slice(0, k + 1); j.size -= new TextEncoder().encode(part).length; }
    const fresh = j.size < state.size;   // (a file that got shorter: start over)
    if (fresh || j.cut) { state.text = j.text; state.cut = j.cut; } else state.text += j.text;
    state.size = j.size; state.running = j.running; state.err = '';
    if (shown?.id === id && shown.box.isConnected) {
      if (fresh || j.cut || !shown.box.querySelector('.jl-line')) draw(true);
      else {
        const main = mainRole(id), at = shown.state.follow;
        for (const l of j.text.split('\n').filter(x => x.trim())) shown.box.append(lineNode(l, main));
        shown.state.follow = at; draw(false);
      }
    }
  } catch (e) { state.err = e.message; if (shown?.id === id) draw(true); }
  finally { state.loading = false; }
  if (state.again) { state.again = false; fetchMore(id); }
}

// a log changed (server `joblog` event), or the jobs did (the run may have ended): the open view catches up
export function onLogChange(m) {
  if (!shown || !shown.box.isConnected) { shown = null; return; }
  if (!m || m.id === shown.id) fetchMore(shown.id);
}
