// The Learn page (learn.js): words selected in a message, and the two things to do with them: ask
// about them, or quote them in what is being written. Its state: the two buttons (selBtn), and the
// corner button that shows a quote just arrived (jotted).
import { h, $, store } from './util.js';
import { icon } from './icons.js';
import { RO } from './readonly.js';
import { t } from './i18n.js';
import { thread } from './learn.js';
import { draftKey, curPending } from './learn-threads.js';
import { setQuote } from './learn-drafts.js';
import { sending } from './learn-send.js';
import { mode, pinAnswer, drawComposer } from './learn-composer.js';

// select text in any message -> "Ask about this"
// What is quoted is what the learner saw selected: the words. A selection that runs over a drawing
// skips its labels on screen (app.css: SVG text is not selectable), but the browser still hands them
// over as text, with the words on the buttons under it; those are taken out here, so the question
// quotes the prose and not "◀ Back Next ▶". Only when there is such a thing in the selection:
// everything else is quoted as the browser gives it.
// (a link to a term, a message, a skill is drawn as a.ref: those are words of the text and stay)
const NOT_WORDS = 'svg, button:not(.ref), input, select, textarea';
function selectedWords(sel) {
  const txt = String(sel);
  try {
    const frag = sel.getRangeAt(0).cloneContents();
    if (!frag.querySelector(NOT_WORDS)) return txt;
    for (const e of frag.querySelectorAll(NOT_WORDS)) e.remove();
    // (measured in the page, off screen: innerText gives the line breaks only for what is laid out)
    const box = h('div', { class: 'md', style: { position: 'fixed', left: '-9999px', top: '0', width: '600px', opacity: '0', pointerEvents: 'none' } });
    box.append(frag); document.body.append(box);
    const out = box.innerText.replace(/\n{3,}/g, '\n\n');
    box.remove();
    return out;
  } catch { return txt; }
}
// "Quote in my answer": the cheap way to hold a thought while reading on. The learner types their
// reply as they read, or forgets what they wanted to say by the end of the message; the selected
// words go into the draft of the box as it stands (answer or ask; nothing is sent, the mode and the
// view stay), as a line in quotation marks with the caret on the line under it for the remark.
// Several collect, each a paragraph of plain text: one that the rest of the reply answered is
// deleted like any text. Not "> …": a line begun with > is said to the tutor (splitToTutor).
// With the input hidden for reading it stays hidden: the quote waits in the draft, and the
// corner button says so.
export let jotted = null;   // the mode whose corner button shows a quote just arrived
export function jotSeen() { jotted = null; }
export const jotLine = text => { const t = String(text).replace(/\s+/g, ' ').trim(); return '\u201c' + (t.length > 200 ? t.slice(0, 199).trimEnd() + '\u2026' : t) + '\u201d\n'; };
function jot(text) {
  const key = draftKey(mode);
  if (sending === key) return;
  const draft = store.get(key, '');
  const add = (draft.trim() ? (draft.endsWith('\n\n') ? '' : draft.endsWith('\n') ? '\n' : '\n\n') : '') + jotLine(text);
  const ta = !store.get('composerHidden', false) && $('#composer textarea');
  if (!ta) {
    store.set(key, (draft.trim() ? draft : '') + add);
    pinAnswer(store.get(key, ''), curPending());
    jotted = mode;
    drawComposer();
    return;
  }
  // as typed input, at the end: the draft is saved, the box refits, and undo takes it back
  ta.focus({ preventScroll: true });
  if (!draft.trim()) ta.select(); else ta.setSelectionRange(ta.value.length, ta.value.length);
  let done = false;
  try { done = document.execCommand('insertText', false, add); } catch {}
  if (!done) { ta.setRangeText(add, ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
  ta.scrollTop = ta.scrollHeight;
}
let selBtn = null;
document.addEventListener('mouseup', () => setTimeout(() => {
  if (RO) return;   // (its two buttons both write: a read-only copy has neither)
  const sel = window.getSelection();
  const txt = sel && sel.rangeCount && selectedWords(sel).trim();
  selBtn?.remove(); selBtn = null;
  if (!txt || txt.length < 3) return;
  const msg = sel.anchorNode?.parentElement?.closest('.msg');
  if (!msg) return;
  const r = sel.getRangeAt(0).getBoundingClientRect();
  const done = () => { selBtn.remove(); selBtn = null; sel.removeAllRanges(); };
  const live = thread?.isConnected && thread.contains(msg);   // (a message in the session reader has no input next to it)
  const what = mode === 'ask' ? 'question' : curPending() ? 'answer' : 'reply';
  const jotText = {
    question: [t('Quote in my question'), t('Put these words in your question as a quoted line, to say something about them when you have read on. Nothing is sent, and you stay where you are reading.')],
    answer: [t('Quote in my answer'), t('Put these words in your answer as a quoted line, to say something about them when you have read on. Nothing is sent, and you stay where you are reading.')],
    reply: [t('Quote in my reply'), t('Put these words in your reply as a quoted line, to say something about them when you have read on. Nothing is sent, and you stay where you are reading.')],
  }[what];
  selBtn = h('div', { class: 'selacts' },
    h('button', { class: 'btn btn-ask btn-small selask', onmousedown: ev => ev.preventDefault(),
      onclick: () => { done(); setQuote(msg.dataset.id, txt); } }, icon('ask'), t('Ask about this')),
    live && sending !== draftKey(mode) ? h('button', { class: 'btn btn-small seljot', onmousedown: ev => ev.preventDefault(),
      title: jotText[1],
      onclick: () => { done(); jot(txt); } }, icon('compose'), jotText[0]) : null);
  document.body.append(selBtn);
  const w = selBtn.offsetWidth;
  selBtn.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  selBtn.style.top = Math.max(8, r.top - 36) + 'px';
}, 10));
