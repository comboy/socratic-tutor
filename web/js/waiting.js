// "Waiting on you": what the agents need from the learner, on one page behind the away button.
//  - Decisions (questions.md, `bin/learn ask-learner "…" [--item n] [--options "A|B"]`): a few lines
//    on what changes and the agent's recommendation, answered with its options as the buttons (or
//    Yes / No when it names none) and Not now, with an optional line of text; or that line alone,
//    with Send, when no button says it (#238: "there was supposed to be some send button").
//    The answer goes back by itself: written to questions.md and onto the feedback item the decision
//    is about, committed, and the next run is told (app/jobs.js). "Not now" keeps it open and out of
//    the count for a few days.
//  - What only they can fix (needs-you.md, `bin/learn needs-you`): a login, a permission. Done / Dismiss.
// Why a page of its own: the owner doesn't read reports and wants their time on learning, not on the
// system (2026-12-03: decisions "in the GUI", "NOT a ticket system"); questions asked by the tutor
// in the lesson waited for days and put app talk into lessons. So the away button carries a count
// (app.js), clicking it brings them here while something is waiting, and each entry is a click.
import { h, $, fmtDate, isSendKey, store } from './util.js';
import { followBox, joined } from './drafts.js';
import { t, ts } from './i18n.js';
import { icon } from './icons.js';
import { app, go, postJSON, setWaiting, loadWaiting } from './app.js';
import { rich } from './rich.js';
import { toggleAway } from './away.js';

export const routeAlways = true;
let root = null, note = '';
// decision n -> the line typed for it: kept across redraws (an agent may add one meanwhile), a reload and machines (drafts.js)
const wid = n => 'draft:wait:' + n;
const drafts = { get: n => store.get(wid(n), ''), set: (n, v) => { if (v || drafts.get(n)) store.set(wid(n), v); }, delete: n => store.del(wid(n)) };

export function render(center) {
  root = h('div', { class: 'view-body' });
  center.replaceChildren(h('div', { class: 'view waiting' }, root));
  note = '';
  draw();
}
// the lists changed (an agent added one, another tab answered one)
export function onWaiting() { if (root?.isConnected) draw(); }

// (whole phrases with "from": in other languages the name changes its form after it)
const FROM = { tutor: t('from your tutor'), cli: t('from an agent'), runner: t('from the job runner'), maintain: t('from the maintenance run'), open: t('from the open run'), builder: t('from the agent that builds the app'), reviewer: t('from the reviewer'), wiki: t('from the wiki editor'), visuals: t('from the visuals agent'), janitor: t('from the janitor') };
const from = by => FROM[by] || t('from the {by} agent', { by });

function draw() {
  if (!root?.isConnected) return;
  // keep what is being typed, and where: a redraw must not take the line or the caret away
  const act = document.activeElement, focusN = act?.closest?.('.wt-ask')?.dataset.n, caret = act?.selectionStart;
  const { asks, needs } = app.waiting;
  const now = asks.open.filter(q => !q.later), later = asks.open.filter(q => q.later);
  const page = h('div', { class: 'wt-page' },
    h('div', { class: 'wt-head' },
      h('div', { class: 'wt-title' }, h('h2', { text: t('Waiting on you') }),
        h('p', { class: 'muted', text: t('What the agents can’t decide or fix without you. Everything else goes on meanwhile.') })),
      h('button', { class: 'btn', id: 'wtAway', title: t('Background work: start it, or see what runs'), onclick: () => toggleAway() }, icon('away'), t('I’m going away…'))),
    note ? h('div', { class: 'pop-warn wt-note', text: note }) : null);
  if (now.length || later.length) {
    page.append(panel(t('Your call'), (now.length ? t('{n} to decide', { n: now.length }) : t('none to decide')) + (later.length ? t(' · {n} put off', { n: later.length }) : ''),
      ...now.map(askRow), ...later.map(askRow)));
  }
  if (needs.open.length) page.append(panel(t('Only you can fix'), t('a login, a permission, something to install'), ...needs.open.map(needRow)));
  if (!now.length && !later.length && !needs.open.length) page.append(h('div', { class: 'wt-empty', id: 'wtNone' }, icon('check'),
    h('div', {}, h('b', { text: t('Nothing waits for you.') }), h('div', { class: 'muted', text: t('When an agent needs your OK on a change, or hits something only you can fix, it shows up here and the away button shows a number.') }))));
  const how = a => a?.how === 'yes' ? t('Yes') : a?.how === 'no' ? t('No') : a?.how === 'picked' ? `“${a.pick}”` : a?.how === 'replied' ? t('in your words') : t('closed|decision');
  const done = [...asks.answered.map(q => ({ date: q.answer?.date || q.date, how: how(q.answer), text: q.text, note: q.answer?.note || '' })),
    ...needs.closed.map(x => ({ date: x.closed.date, how: { done: t('you did it'), dismissed: t('dismissed'), resolved: t('no longer needed') }[x.closed.how] || x.closed.how, text: x.text, note: x.closed.note }))]
    .sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 8);
  if (done.length) page.append(h('details', { class: 'wt-done' }, h('summary', { text: t('Settled lately ({n})', { n: done.length }) }),
    ...done.map(d => h('div', { class: 'wt-was' }, h('span', { class: 'wt-how', text: `${d.how}${d.date ? ' · ' + fmtDate(d.date) : ''}` }),
      h('span', { class: 'wt-was-t', text: plain(d.text) + (d.note ? ` (“${d.note}”)` : ''), title: d.text + (d.note ? '\n\n' + t('You wrote: ') + d.note : '') })))));
  const wasOpen = !!root.querySelector('.wt-done[open]');
  root.replaceChildren(page);
  if (wasOpen) root.querySelector('.wt-done')?.setAttribute('open', '');
  for (const i of root.querySelectorAll('.wt-line')) if (i.value) grow(i);
  if (focusN) { const i = root.querySelector(`.wt-ask[data-n="${focusN}"] .wt-line`); if (i) { i.focus(); if (caret != null) i.setSelectionRange(caret, caret); } }
}
const ANSWER_MAX = 4000;   // app/checklists.js answerQuestion keeps the same
// grow the box with its text, up to about ten lines, then it scrolls
// (measuring shrinks it to one line for a moment: keep the page's scroll where it was, or a tall
// box near the bottom would pull the page up at every keystroke)
const grow = t => { const sc = t.closest('.view-body'), y = sc?.scrollTop;
  t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight + 2, 220) + 'px'; if (sc) sc.scrollTop = y; };
const plain = t => String(t).replace(/[`*_]/g, '').replace(/\s+/g, ' ').trim().slice(0, 220);
const panel = (title, sub, ...kids) => h('section', { class: 'sys-panel wt-panel' },
  h('div', { class: 'sys-h' }, h('b', { text: title }), sub ? h('span', { class: 'sys-note', text: sub }) : null), ...kids);

function askRow(q) {
  const key = String(q.n);
  // A box that grows with what is typed, not a one-line field: the answer is often more than a
  // line (2026-12-03, a learner's answer stopped at the old 600-character cap: "can't type more,
  // limit (why?!)"). It is stored on one line (questions.md and the feedback item), so a line break
  // becomes " / "; the cap only guards against a paste gone wrong.
  // Send: the line alone, when none of the buttons says it; there whenever something is typed
  // (#238: with only Yes / No under a typed line, the learner looked for a way to just send it)
  const send = h('button', { class: 'btn btn-primary wt-send', title: t('Send what you wrote, without picking a button. The agents read it as your answer.'), onclick: e => answer('replied')(e) }, icon('send'), t('Send'));
  const line = h('textarea', { class: 'wt-line', rows: '1', maxlength: String(ANSWER_MAX), placeholder: q.options ? t('Anything to add, or your own answer (optional, as long as you like)') : t('Anything to add for the agents (optional, as long as you like)'),
    oninput: e => { drafts.set(key, e.target.value); grow(e.target); send.disabled = !e.target.value.trim(); },
    onkeydown: e => { if (isSendKey(e) && line.value.trim()) { e.preventDefault(); send.click(); } } });   // (util.js: not AltGr+Enter, a Polish letter's key)
  line.value = drafts.get(key) || '';
  send.disabled = !line.value.trim();
  const answer = (how, pick) => async e => {
    e.currentTarget.closest('.wt-ask').querySelectorAll('button').forEach(b => { b.disabled = true; });
    try { setWaiting(await postJSON('/api/asks/answer', { n: q.n, how, ...(pick != null ? { pick } : {}), text: how === 'later' ? '' : line.value })); note = ''; if (how !== 'later') drafts.delete(key); }
    catch (err) { note = t('Could not save that: {error}', { error: ts(err.message) }); loadWaiting(); }
    draw();
  };
  // the asker's choices are the buttons themselves (#238: "why put yes no buttons here and describe
  // them when you can put options to select directly on the buttons"); none named: Yes / No
  const choices = q.options?.length
    ? q.options.map(o => h('button', { class: 'btn wt-pick', title: t('Pick this (with what you wrote, if anything)'), onclick: answer('picked', o) }, o))
    : [h('button', { class: 'btn wt-yes', title: t('Yes: go ahead'), onclick: answer('yes') }, icon('check'), t('Yes')),
      h('button', { class: 'btn wt-no', title: t('No: don’t'), onclick: answer('no') }, icon('close'), t('No'))];
  const about = q.about ? h('details', { class: 'wt-about' }, h('summary', { text: q.about.mine ? (q.about.date ? t('What you asked for on {date}', { date: fmtDate(q.about.date) }) : t('What you asked for')) : t('What it is about') }),
    rich(q.about.text, 'wt-about-t', { terms: false })) : null;
  return h('div', { class: 'wt-ask' + (q.later ? ' later' : ''), 'data-n': key },
    rich(q.text, 'wt-text', { terms: false }),
    h('div', { class: 'wt-meta', text: `${from(q.by)} · ${fmtDate(q.date)}${q.later ? t(' · put off until {date}', { date: fmtDate(q.later) }) : ''}` }),
    about,
    followBox(wid(key), { el: () => line, show: v => { line.value = v?.text || ''; if (line.isConnected) grow(line); send.disabled = !line.value.trim(); },
      use: v => { line.value = joined(line.value, v.text); line.dispatchEvent(new Event('input')); } }),
    h('div', { class: 'wt-say' }, line, send),
    h('div', { class: 'wt-acts' + (q.options?.length ? ' wt-picks' : '') },
      ...choices,
      q.later ? null : h('button', { class: 'btn btn-quiet wt-later', title: t('Ask me again in a few days (it leaves the count meanwhile)'), onclick: answer('later') }, t('Not now'))));
}
function needRow(x) {
  const close = how => async e => {
    e.currentTarget.closest('.wt-acts').querySelectorAll('button').forEach(b => { b.disabled = true; });
    try { setWaiting(await postJSON('/api/needs/close', { n: x.n, how })); note = ''; }
    catch (err) { note = t('Could not save that: {error}', { error: ts(err.message) }); loadWaiting(); }
    draw();
  };
  return h('div', { class: 'wt-need', 'data-n': String(x.n) }, h('span', { class: 'lamp' }),
    h('div', { class: 'wt-need-b' }, rich(x.text, 'wt-text', { terms: false }), h('div', { class: 'wt-meta', text: `${from(x.by)} · ${fmtDate(x.date)}` })),
    h('div', { class: 'wt-acts' },
      h('button', { class: 'btn btn-small btn-primary', title: t('You did it. The agents check that it works now and carry on.'), onclick: close('done') }, icon('check'), t('Done|need')),
      h('button', { class: 'btn btn-small', title: t('You won’t do this. The agents stop asking and work around it.'), onclick: close('dismissed') }, t('Dismiss'))));
}
