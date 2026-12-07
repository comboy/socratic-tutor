// Questions (#/<topic>/questions, in the top bar; a tab of the wiki until 2026-12-01, and
// #/<topic>/wiki/questions still leads here): what the learner asked, kept and paid off.
//
// Top: the questions the tutor noted because they are bigger than the lesson at hand (notes.json,
// kind "question"). Each shows the chain of skills its answer builds on with every one's level as
// it is in the tree right now, so "how far am I from understanding this" is computed, never typed.
// Below: "Asked along the way", every question put in an Ask or inside an answer, derived from the
// journal with a link to the tutor's reply. Nothing on this page is kept by hand (web/js/asked.js).
import { h, lvChip, fmtDate, store } from './util.js';
import { md } from './md.js';
import { icon } from './icons.js';
import { app, go, postJSON } from './app.js';
import { group, openDock } from './panels.js';
import { questions, askedAlong, blocksInWords, noteRefs, READY_LEVEL } from './asked.js';
import { finder, excerpt } from './find.js';
import { plain } from './md.js';
import { openSearch } from './search.js';
import { RO } from './readonly.js';

const sheet = (...kids) => h('div', { class: 'sheet' }, ...kids);
const inline = (text, cls = '') => h('span', { class: cls, html: md(String(text), { inline: true }) });
const dayOf = id => String(id).split('.')[0];
const msgBtn = (id, label, title) => h('button', { class: 'linkish small q-link', title: title || 'Open the message', onclick: e => { e.stopPropagation(); openDock('msg', id); } }, label);

// one building block: its level now, its name; the chain reads left to right, in the order to learn them
function blockChip(b) {
  if (b.missing) return h('span', { class: 'chip missing', title: 'No longer in the skill tree', text: b.id });
  return h('button', { class: 'chip chip-btn q-block' + (b.met ? ' met' : '') + (b.foundation ? ' chip-found' : ''),
    title: `${b.name}: level ${Number(b.level.toFixed(1))} of 5` + (b.met ? ' (in place)' : ` (in place from level ${READY_LEVEL})`) + (b.foundation ? ' · a foundation from outside this topic' : ''),
    onclick: () => (b.foundation ? go('tree', b.id) : openDock('skill', b.id)) },
  lvChip(b.level), b.foundation ? null : h('span', { class: 'sid', text: b.id }), h('span', { class: 'q-block-name', text: b.name }), b.met ? icon('check') : null);
}
function chain(q) {
  if (!q.total) return null;
  const kids = [];
  q.blocks.forEach((b, i) => { if (i) kids.push(h('span', { class: 'q-arrow', text: '→' })); kids.push(blockChip(b)); });
  return h('div', { class: 'q-chain' }, ...kids);
}
// the distance in one glance: a pip per block, filled when in place, and the same in words
const pips = q => h('span', { class: 'q-pips', 'aria-hidden': 'true' }, ...q.blocks.map(b => h('i', { class: b.met ? 'on' : '' })));

function card(q) {
  const n = q.note, refs = noteRefs(n);
  const asked = h('span', { class: 'q-asked' }, ...refs.map((r, i) => msgBtn(r, i ? 'again ' + fmtDate(dayOf(r)) : 'asked ' + fmtDate(dayOf(r)), 'Where you asked it')),
    !refs.length && n.created ? h('span', { class: 'muted small', text: (n.own ? 'added here ' : 'noted ') + fmtDate(n.created) }) : null);
  const answered = q.state === 'answered';
  return h('div', { class: `q-card qs-${q.state}`, 'data-id': n.id },
    h('div', { class: 'q-text' }, inline(n.text), asked),
    answered ? h('div', { class: 'q-line q-full' }, icon('check'), h('span', { class: 'q-lab', text: 'Answered' }),
      n.short ? inline(n.short, 'q-short-text') : n.outcome ? inline(n.outcome, 'q-short-text') : null,
      n.by ? msgBtn(n.by, 'the answer', 'The message that answered it') : null,
      ...(n.answers || []).filter(a => a !== n.by).map(a => msgBtn(a, 'short answer')),
      n.short && n.outcome ? h('span', { class: 'muted small', text: n.outcome }) : null) : null,
    !answered && q.total ? h('div', { class: 'q-line q-needs' }, h('span', { class: 'q-lab', text: 'Builds on' }), chain(q)) : null,
    !answered ? h('div', { class: 'q-line q-dist' }, q.total ? pips(q) : null,
      h('span', { class: 'q-words', text: n.own && !n.told && !q.total ? 'new: the tutor sees it with your next message, and takes it up when the lesson gets there'
        : blocksInWords(q) + (q.state === 'ready' ? ': the tutor can answer it properly now' : '') })) : null,
    !answered && q.hasShort ? h('div', { class: 'q-line q-short' }, h('span', { class: 'q-lab', text: 'In short' }),
      n.short ? inline(n.short, 'q-short-text') : null, ...(n.answers || []).map((a, i) => msgBtn(a, i ? 'more' : 'the short answer'))) : null,
    !answered && n.remark ? h('div', { class: 'q-line q-remark muted' }, inline(n.remark)) : null);
}

function kept(el) {
  const qs = questions(app.topic.meta, app.topic.notes);
  const by = s => qs.filter(q => q.state === s);
  const open = qs.filter(q => q.state !== 'answered');
  const s0 = sheet(group([icon('ask'), 'Your questions', h('span', { class: 'count', text: String(open.length) }), h('span', { class: 'spacer' }),
    h('span', { class: 'group-note', text: 'kept until each is answered properly; the levels are live' })]));
  const sec = (title, note, items) => { if (items.length) s0.append(h('div', { class: 'q-sec' }, h('div', { class: 'gl-letter' }, title, h('span', { class: 'count', text: ' ' + items.length }), note ? h('span', { class: 'q-sec-note', text: note }) : null), ...items.map(card))); };
  if (!RO) s0.append(addBox());   // (a read-only copy: the list, nothing to add to it)
  sec('Ready to be answered', 'the building blocks are in place', by('ready'));
  sec('Waiting for building blocks', 'nearest first', by('waiting'));
  sec('Answered in short, more to come', 'the full story waits for its blocks', by('short'));
  if (!open.length) s0.append(h('div', { class: 'empty-row', text: RO ? (qs.length ? 'Every question kept here has been answered.' : 'No questions kept.') : qs.length ? 'Every question you asked so far has been answered. Ask the next one whenever it comes to you.'
    : 'No questions kept yet. Add one above, or ask in the conversation: something bigger than the lesson at hand, the tutor keeps here with what it builds on, and comes back to it when those blocks are in place.' }));
  const done = by('answered').sort((a, b) => String(b.note.by || b.note.closed || '').localeCompare(String(a.note.by || a.note.closed || ''), undefined, { numeric: true }));
  if (done.length) s0.append(h('details', { class: 'notes-done q-done', ...(open.length ? {} : { open: '' }) }, h('summary', { text: `Answered (${done.length})` }), ...done.map(card)));
  el.append(s0);
}

// ---------- a question of their own, added here (#111): kept on the list at once, as a noted
// question; not a message, so nothing interrupts the lesson. The tutor is shown it with the next
// message (`wait`, a low-priority line) and takes it up when the lesson gets there or in a pause.
let addDraft = '', addSaid = '';
function addBox() {
  const inp = h('input', { class: 'input', type: 'text', id: 'qAdd', maxlength: '2000', value: addDraft,
    placeholder: 'A question of your own: kept here, for the tutor to take up when the lesson gets there…' });
  const btn = h('button', { class: 'btn btn-small', id: 'qAddBtn', title: 'Keep this question on the list (Enter)' }, icon('ask'), 'Keep it');
  const said = h('div', { class: 'q-add-said small', role: 'status', text: addSaid });
  const busy = on => { btn.disabled = on; inp.disabled = on; };
  const add = async () => {
    const text = inp.value.trim();
    if (!text) { inp.focus(); return; }
    busy(true); said.classList.remove('error');
    try {
      const j = await postJSON('/api/question', { topic: app.topic.slug, text });
      const items = app.topic.notes?.items || (app.topic.notes = { items: [] }).items;
      if (!items.some(n => n.id === j.note.id)) items.push(j.note);
      addDraft = '';
      addSaid = j.again ? 'That one is on the list already.' : 'Kept. The tutor sees it with your next message, and takes it up when the lesson gets there.';
      onTopic();
      document.querySelector(`.q-card[data-id="${j.note.id}"]`)?.classList.add('flash');
    } catch (e) { busy(false); said.textContent = e.message; said.classList.add('error'); inp.focus(); }
  };
  inp.addEventListener('input', () => { addDraft = inp.value; addSaid = ''; said.textContent = ''; });
  inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); add(); } });
  btn.addEventListener('click', add);
  return h('div', { class: 'group-b q-add' }, h('div', { class: 'q-add-row' }, inp, btn), said);
}

// ---------- asked along the way: generated, so it has to stay usable at hundreds of rows:
// a filter over everything, and days that fold (the latest two are open). The filter matches the
// way the search overlay does (find.js): a question together with its reply, other forms of a
// word and typos too, because what is remembered of a question is its subject, not its wording.
let filter = '';
function along(el) {
  const rows = askedAlong(app.topic.journal, app.topic.notes).reverse();
  const count = rows.reduce((a, r) => a + r.asked.length, 0);
  const q = h('input', { class: 'input', type: 'search', id: 'askedFilter', placeholder: `Filter ${count} question${count === 1 ? '' : 's'}…`, value: filter });
  const list = h('div', { class: 'aq-list' });
  const folded = new Set(store.get('askedFolded:' + app.topic.slug, []));
  for (const r of rows) {
    r.low = (r.asked.join('\n') + '\n' + r.skills.join(' ')).toLowerCase();
    r.replyText = r.reply ? plain(app.d.byId.get(r.reply)?.text || '', 100000) : '';
    r.both = r.low + '\n' + r.replyText.toLowerCase();
  }
  const texts = rows.map(r => r.both);
  const row = (r, F) => h('div', { class: 'aq-row aq-' + r.kind, 'data-id': r.id },
    h('span', { class: 'aq-kind', title: r.kind === 'ask' ? 'Asked with Ask' : 'Asked inside an answer' }, icon(r.kind === 'ask' ? 'ask' : 'compose')),
    h('div', { class: 'aq-text', title: 'Open your message', onclick: () => openDock('msg', r.id) }, ...r.asked.map(t => h('div', { class: 'aq-q', text: t.length > 420 ? t.slice(0, 419) + '…' : t })),
      // found by words of the reply: show them, or the row looks like a wrong match
      F && !F.rank(r.low) ? (() => { const x = excerpt(r.replyText, F.needles(r.replyText.toLowerCase()), 160), kids = []; let at = 0;
        for (const [a, b] of x.marks) { kids.push(x.text.slice(at, a), h('mark', { text: x.text.slice(a, b) })); at = b; }
        return h('div', { class: 'aq-found' }, `${fmtDate(r.day)} · in the reply: `, ...kids, x.text.slice(at)); })() : null),
    h('span', { class: 'aq-meta' },
      ...r.skills.slice(0, 2).map(s => h('span', { class: 'chip', text: s })),
      r.reply ? h('button', { class: 'btn btn-small aq-reply', title: 'Open the tutor’s reply', onclick: () => openDock('msg', r.reply) }, icon('link'), 'reply')
        : h('span', { class: 'muted small', text: 'no reply yet' })));
  const draw = () => {
    const F = filter.trim() ? finder(filter, texts) : null, words = F ? F.raw : [];
    // the questions that match in their own words keep their days; the ones found only with the
    // words of the reply come after them, under their own heading, so one common word doesn't
    // bury the questions that have it under every reply that mentions it
    const shown = F ? rows.filter(r => F.rank(r.low)) : rows;
    const viaReply = F ? rows.filter(r => !F.rank(r.low) && F.rank(r.both)) : [];
    const days = new Map();
    for (const r of shown) (days.get(r.day) || days.set(r.day, []).get(r.day)).push(r);
    list.replaceChildren();
    [...days].forEach(([d, rs], i) => {
      const openNow = words.length ? true : folded.has(d) ? false : folded.has('+' + d) || i < 2;
      const det = h('details', { class: 'aq-day', ...(openNow ? { open: '' } : {}) },
        h('summary', {}, h('b', { text: fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' }) }), h('span', { class: 'count', text: String(rs.reduce((a, r) => a + r.asked.length, 0)) })),
        ...rs.map(r => row(r, F)));
      // (remember what the learner folded or opened themselves; not while a filter opens everything)
      det.firstChild.addEventListener('click', () => setTimeout(() => { if (filter.trim()) return; folded.delete(d); folded.delete('+' + d); folded.add(det.open ? '+' + d : d); store.set('askedFolded:' + app.topic.slug, [...folded].slice(-60)); }));
      list.append(det);
    });
    if (viaReply.length) list.append(h('details', { class: 'aq-day aq-inreply', open: '' },
      h('summary', {}, h('b', { text: 'Found with the words of the reply' }), h('span', { class: 'count', text: String(viaReply.length) })), ...viaReply.map(r => row(r, F))));
    if (!shown.length && !viaReply.length) list.append(rows.length
      // (this list is the sentences that end in "?": what was asked in other words is in the messages)
      ? h('div', { class: 'empty-row' }, 'No question matches. ', h('button', { class: 'linkish', id: 'askedElsewhere', text: 'Search everything you wrote', onclick: () => openSearch({ scope: 'mine', query: filter }) }))
      : h('div', { class: 'empty-row', text: 'Nothing asked yet. Every question you put to the tutor, with Ask or in the middle of an answer, is listed here with a link to its reply.' }));
  };
  q.addEventListener('input', () => { filter = q.value; draw(); });
  el.append(sheet(group([icon('compose'), 'Asked along the way', h('span', { class: 'count', text: String(count) }), h('span', { class: 'spacer' }),
    h('span', { class: 'group-note', text: 'every question from your messages, as you wrote it, with the reply; newest first' })]),
  rows.length > 3 ? h('div', { class: 'group-b' }, q) : null, list));
  draw();
}

export function questionsPage(el) { kept(el); along(el); }

// ---------- the view (app.js VIEWS)
export function render(center) {
  const body = h('div', { class: 'view-body' });
  center.replaceChildren(h('div', { class: 'view questions' }, h('div', { class: 'view-bar' }, h('h1', { text: `Your questions · ${app.topic.meta.title}` })), body));
  questionsPage(body);
}
// a level or a note changed: the cards follow, and the page stays where it is being read
export function onTopic() {
  const body = document.querySelector('.view.questions .view-body');
  if (!body) return;
  const top = body.scrollTop, typing = ['askedFilter', 'qAdd'].includes(document.activeElement?.id) && document.activeElement.id;
  body.replaceChildren(); questionsPage(body);
  body.scrollTop = top;
  if (typing) body.querySelector('#' + typing)?.focus();
}
