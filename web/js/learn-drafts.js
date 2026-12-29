// The Learn page (learn.js): what the box holds besides the text typed in it: the passage a question
// is about ("Ask about this"), and drafts begun in another box or on another machine (drafts.js).
// Its state: the passage (quote).
import { $, store } from './util.js';
import { plain, md } from './md.js';
import { app } from './app.js';
import { trackOf } from './journal.js';
import { answerForm, reloadForms } from './answer.js';
import { moveAttached, onAttached } from './attach.js';
import { onDrafts, isMine, keptRows, noteRow, small, putDraft, joined } from './drafts.js';
import { t } from './i18n.js';
import { thread, markPending, switchTrack } from './learn.js';
import { curTrack, draftKey, merged, filled, rawDraftKey, curPending, draftTo, setPin, draftAway, otherTrack, phoneLine } from './learn-threads.js';
import { forgetPicks, wireChoices } from './learn-picks.js';
import { drawTrackBar } from './learn-bar.js';
import { sending } from './learn-send.js';
import { jotLine } from './learn-select.js';
import { prefillAsk, drawComposer, oneBox, composer, pinAnswer, mode } from './learn-composer.js';

export let quote = null;
// "Ask about this" goes to the thread of the message it quotes, not to the one the box happens to
// be on: after a send the box moves to the other thread's question, so a question about a passage
// went there, and its follow-ups pulled that subject into the wrong thread for several turns (seen
// on two evenings, 2026-12-23 and 12-24). The box says where it goes (the chip over the text, the
// marked tab), and the learner can still send it to the other thread: the chip's button, or
// picking that thread after quoting (quote.track).
// -> 'a' | 'b', or null with one thread open
export function quoteTrack() {
  if (!quote || !app.d?.tracks?.open) return null;
  if (quote.track) return quote.track;
  const e = app.d.byId.get(quote.id);
  // (nothing to follow: a message not in the lesson, or one of a second thread closed since, whose
  // place an unrelated one may have taken)
  if (!e || e._meta || e.kind === 'meta' || (e.track === 'b' && e.ts < app.d.tracks.since)) return curTrack();
  return trackOf(e);
}
// the thread the next send goes to
export const boxTrack = () => quoteTrack() || curTrack();
export function setQuote(id, text) {
  quote = { slug: app.topic.slug, id, text };
  keepQuote();
  drawTrackBar();
  prefillAsk(store.get(draftKey('ask'), ''));
}
// (the passage stays with the question half-written about it, over a reload and on another machine)
const quoteKey = () => 'quoted:' + draftKey('ask');
function keepQuote() { store.set(quoteKey(), { id: quote.id, text: quote.text, ...(quote.track ? { track: quote.track } : {}) }); }
export function dropQuote() { store.del(quoteKey()); quote = null; drawTrackBar(); drawComposer(); }
export function moveQuote(from, to, track) { store.del('quoted:' + from); quote.track = track; store.set('quoted:' + to, { id: quote.id, text: quote.text, track }); }
export function quoteGoesTo(track) { quote.track = track; keepQuote(); }
export function quoteSent() { store.del(quoteKey()); quote = null; }
// (one conversation: the thread the t key switches from is the one the box says it writes in)
export const shownTrack = () => (merged() ? boxTrack() : curTrack());

// Switched to one box (Settings): a side question half-written in the Ask box comes into it, as
// "?" lines after the answer, so nothing written is left where the learner can no longer see it.
const asAsks = a => a.trim().split('\n').map(l => (!l.trim() || /^[?>]/.test(l) ? l : '? ' + l)).join('\n');
export function takeOverDrafts() {
  // One conversation has one draft (per mode) for both threads: what was half-written in the
  // second thread's box under the tabs comes into it, with the files attached there (#158).
  // (only what was written here: a text from another machine is not moved between boxes under whoever
  // is writing it there; it is offered over the box, otherBoxes)
  if (merged()) for (const m of ['answer', 'ask']) {
    if (filled(rawDraftKey(m, 'b')) && isMine(rawDraftKey(m, 'b'))) moveDraft(rawDraftKey(m, 'b'), rawDraftKey(m, null));
  }
  if (!oneBox() || quote) return;   // (with a quote, the ask draft is the question about it)
  for (const t of [null, 'b']) {
    const ak = rawDraftKey('ask', t), a = store.get(ak, '');
    if (!isMine(ak)) continue;
    moveAttached(ak, rawDraftKey('answer', t));
    if (!a.trim()) continue;
    const k = rawDraftKey('answer', t), d = store.get(k, '');
    const asks = asAsks(a);
    store.set(k, (d.trim() ? d.replace(/\s+$/, '') + '\n' : '') + asks);
    store.set(ak, '');
  }
}

// ---------------------------------------------------------------- drafts from another machine (drafts.js, #304)
// The passage a half-written question is about: back in the box with it, unless that would take an answer half-written here out of sight
export function takeUpQuote() {
  if (quote && quote.slug !== app.topic.slug) quote = null;   // (another course's message)
  if (quote) return;
  const q = store.get(quoteKey(), null), ask = draftKey('ask');
  if (!q || !app.d.byId.has(q.id)) return;
  if (!store.get(ask, '').trim()) { if (isMine(ask)) store.del(quoteKey()); return; }
  if (isMine(ask) || !store.get(draftKey('answer'), '').trim()) quote = { slug: app.topic.slug, ...q };
}
onDrafts((id, what) => {
  const m = /^(?:(pick|form)|draft:(?:answer|ask)):([^:]+)/.exec(id);
  if (m?.[1] && m[2] === app.topic?.slug && what === 'adopted') { reloadForms(); forgetPicks(); }   // (read again, whatever view is open)
  if (!m || m[2] !== app.topic?.slug || app.view !== 'learn' || !composer?.isConnected || !thread) return;
  if (m[1]) { if (what === 'adopted') wireChoices(thread); }
  else if (what === 'adopted') {
    // (the passage as the draft has it now: another one, another thread for it, or none)
    if (id === draftKey('ask')) { const q = store.get(quoteKey(), null); if (quote) quote = q && { slug: app.topic.slug, ...q }; else takeUpQuote(); }
    if (id === draftKey('answer')) { if (!filled(id)) pinAnswer('', curPending()); markPending(); }
  }
  else if (what === 'emptied') { if (sending || (id !== draftKey('answer') && id !== draftKey('ask'))) return; markPending(); }
  drawTrackBar(); drawComposer(true);
});
// a file alone is an answer too: to the question on screen when it was added
onAttached(key => { if (app.topic && app.view === 'learn' && mode === 'answer' && key === draftKey('answer') && !draftTo(merged() ? null : curTrack())) { const q = curPending(); setPin(curTrack(), { id: q?.id || '', auto: true, track: curTrack() || 'a' }); } });
// words put at the end of the box as typed input (undo takes them back)
function addToBox(text) {
  const ta = $('#composer textarea');
  if (!ta || !text) return;
  const add = joined(ta.value, text).slice(ta.value.replace(/\s+$/, '').length);
  if (!add) return;
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(ta.value.trim() ? ta.value.replace(/\s+$/, '').length : 0, ta.value.length);
  let done = false;
  try { done = document.execCommand('insertText', false, add); } catch {}
  if (!done) { ta.setRangeText(add, ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
}
// The rows between the question and the text: what else was written for this box on another machine,
// or for a box this page doesn't show (a phone has thread B's own, the desk one for both threads).
export function draftRows(key, pend) {
  if (sending) return [];
  const empty = () => !store.get(key, '').trim() && !store.get('att:' + key, []).length;
  const use = v => {
    if (empty()) { putDraft(key, v); if (mode === 'answer') pinAnswer(v.text, curPending()); else if (v.quote && !quote) quote = { slug: app.topic.slug, ...v.quote }; drawComposer(true); return; }
    const files = store.get('att:' + key, []), more = (v.files || []).filter(f => !files.some(x => x.name === f.name));
    if (more.length) store.set('att:' + key, [...files, ...more]);
    addToBox((v.quote && v.quote.id !== quote?.id ? jotLine(v.quote.text) : '') + v.text);
    if (more.length) drawComposer(true);
  };
  const rows = keptRows(key, use), tk = curTrack();
  // an answer in another form (an equation, a mark) made there and here
  const f = pend && mode === 'answer' && answerForm(pend), fid = f && `form:${app.topic.slug}:${pend.id}`;
  if (f) rows.push(...keptRows(fid, v => { putDraft(fid, v); reloadForms(); wireChoices(thread); drawComposer(true); }, { label: v => { try { return { html: md(f.F.text(v.value, pend)) }; } catch { return t('an answer'); } }, action: t('Use it instead') }));
  // begun for a question that isn't in this box (draftAway): said, and sent there all the same
  const to = mode === 'answer' ? draftAway() : null, o = to?.track;
  if (to && tk && !merged() && o === otherTrack(tk)) rows.push(noteRow(t('Begun for thread {t}: sent from here, it goes there.', { t: o.toUpperCase() }), '',
    small(t('Take them there'), t('Moves the text to that thread’s box and goes there'), () => { moveDraft(key, rawDraftKey('answer', o)); switchTrack(o); })));
  else if (to) rows.push(noteRow(t('Begun for a question that isn’t on this page yet: it goes to that one.'), ''));
  for (const [id, label] of otherBoxes(key, empty())) {
    const x = store.get(id, '').replace(/\s+/g, ' ').trim(), q = store.get('quoted:' + id, null);
    rows.push(noteRow(label, (q ? '“' + plain(q.text, 40) + '”: ' : '') + (x || t('a file')), small(t('Put it here'), t('What is in the box stays; this is added to it'), () => {
      if (q && !quote && app.d.byId.has(q.id)) {
        const ask = draftKey('ask');
        if (id !== ask) moveDraft(id, ask);   // (thread B's own, where both share a box: the question comes with its passage)
        quote = { slug: app.topic.slug, ...q }; keepQuote();
        drawTrackBar(); drawComposer(true); $('#composer textarea')?.focus(); return; }
      const asks = !q && id.startsWith('draft:ask:') && mode === 'answer', text = store.get(id, '');
      moveDraft(id, key, (q && quote ? jotLine(q.text) : '') + (asks ? asAsks(text) : text)); if (mode === 'answer') pinAnswer(store.get(key, ''), curPending()); drawComposer(true);
    }, 'kd-use')));
  }
  return rows;
}
export function moveDraft(from, to, text = store.get(from, '')) {
  const had = filled(to), target = store.get('draftto:' + from, null);
  store.set(to, joined(store.get(to, ''), text));
  moveAttached(from, to);
  if (!had && target) store.set('draftto:' + to, target);   // (after the files: an empty box holds no question)
  store.set(from, ''); store.del('quoted:' + from);   // (its question goes with that: emptied)
}
// -> [[draft id, what to call it]]: unsent words from another machine in a box that isn't on screen here
function otherBoxes(key, empty) {
  const open = app.d.tracks?.open, out = [], add = (id, label) => { if (id !== key && !out.some(x => x[0] === id) && !isMine(id) && (store.get(id, '').trim() || store.get('att:' + id, []).length)) out.push([id, label]); };
  const there = t('Written on another device:');
  if (merged() || !open) { add(rawDraftKey('answer', 'b'), there); add(rawDraftKey('ask', 'b'), there); }
  // (a phone in its own line, its box empty: one row for what waits at the desk)
  else if (phoneLine() && curTrack() === 'b' && empty) add(rawDraftKey('answer', null), there);
  if (oneBox() && !quote) add(draftKey('ask'), t('A question begun on another device:'));
  return out;
}
