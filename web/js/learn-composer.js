// The Learn page (learn.js): the box the learner writes in: answer, question or note, its hints, its
// buttons, its size, and hiding it in the corner. Its state: the box (composer), answer or ask
// (mode), the question it last showed (seenPend), "answer or remark?" waiting for a click
// (choiceAsking).
import { MOD, isSendKey, h, $, store, phoneLayout, fmtDate, shortId } from './util.js';
import { rich } from './rich.js';
import { plain } from './md.js';
import { icon, tutorMark } from './icons.js';
import { app } from './app.js';
import { trackOf, questionText, passedOver, PASSED_OVER, splitToTutor } from './journal.js';
import { attachComplete, findTerm } from './complete.js';
import { markParts, partsIn, answerParts, showParts } from './parts.js';
import { choiceOf } from './choice.js';
import { withoutForm } from './forms.js';
import { answerForm, formReady } from './answer.js';
import { attachBox } from './attach.js';
import { RO } from './readonly.js';
import { t, tn, SEND_KEY } from './i18n.js';
import { pickQuestion, thread } from './learn.js';
import { pref, curTrack, pinOf, draftAway, wordsKey, draftKey, setPin, filled, pickKey, merged, curPending, pendingChoice, boxQs, curOpen, otherTrack } from './learn-threads.js';
import { pickedAnswer, pickable, madeAbove, wireChoices, unpick, choicesChanged, keepKeys } from './learn-picks.js';
import { revealQuestion } from './learn-place.js';
import { trackBar, drawTrackBar, toggleTracksPop, tracksTip } from './learn-bar.js';
import { quote, quoteTrack, quoteGoesTo, dropQuote, draftRows } from './learn-drafts.js';
import { sending, doSend, sendError, setSendError, quickAction } from './learn-send.js';
import { jotted, jotSeen } from './learn-select.js';
import { welcomeBack } from './learn-welcome.js';

export let composer;
// (made anew with the page: learn.js render)
export function newComposer() { composer = h('div', { class: 'composer', id: 'composer' }); }

const QUICK = [
  [t('Just tell me'), 'just tell me', 'bulb', t('Skip the Socratic part for this question and explain the answer')],
  [t('Example'), 'example', 'example', t('Show a concrete small example')],
  [t("I'm lost"), "I'm lost: re-explain differently, smaller steps, concrete shapes", 'lost', t('Re-explain from a different angle, in smaller steps')],
  [t('Skip'), 'skip', 'skip', t('Skip this question for now')],
  [t('Easier'), 'easier', 'down', t('Make questions easier')],
  [t('Harder'), 'harder', 'up', t('Make questions harder')],
  null,
  [t('Progress'), 'show progress', 'progress', t('Ask the tutor for a progress summary')],
];
const READING_SHARE = 0.3;   // of the view's height, kept for the conversation while the box grows by itself

// One box. By default the learner just writes (their request, decision 4, 2026-12-03): a line
// begun with "?" is a question of theirs, which the tutor quotes and answers on its own; a line
// begun with ">" is a note to the tutor; everything else answers the question shown above the box
// (a leading "Q " is welcome, as their own "re your question", and changes nothing). A message
// that only asks is sent as an ask (the server decides, app/server.js), so the open question stays
// open. The header says live what the text will be, and the box takes its colour (answer blue,
// question violet). "Ask about this" on a selection still makes a question about those words, with
// its own draft, until it is sent or the quote removed.
// Settings → "Two boxes" brings back the pair: Answer (closes the open question; the tutor grades
// it) and Ask (a side question; the question stays open), each with its own draft.
// Either way each thread keeps its own draft (one draft for both threads shown as one
// conversation), and the box can hide in the corner (Esc, or the chevron) so the conversation gets
// the whole height; a, q or the corner buttons bring it back.
export const oneBox = () => pref().one;
export let mode = store.get('composerMode', 'answer');
let seenPend;
let choiceAsking = null;   // { key, q, text }: the box asked whether these words answer this choice question (sendIt)
function setMode(m) { mode = m; if (!oneBox()) store.set('composerMode', m); }
// what the empty box says, drawn faint on its backdrop: the learner took the old placeholder's
// "> …" line for text already typed (#152), so its lines about markup are fainter and smaller
function boxHint(pend, one) {
  if (phoneLayout()) return [phoneHint(pend, one)];
  if (mode === 'ask') return [one ? t('Your question about these words (sent empty, it asks: can you explain this part?)') : t('Ask anything: why…, what was…, show me… (or select text in a message to ask about it)'),
    t('> a line that starts with > is a note to the tutor, not part of your question')];
  // a pick waits to be sent: the box is for its why
  const p = pend && pickedAnswer(pend.id);
  if (p?.form) return [t('Words here go with your answer above, or just send.')];
  if (p) return [t('A line of why here goes with your pick ({pick}), or just send.', { pick: p.label }), t('To write your own answer instead, take the pick back (× above)')];
  if (pend && answerForm(pend)) return [t('Answer in the question above, or in words here.'), t('> a line that starts with > is a note to the tutor, not part of your answer')];
  if (pend && choiceOf(pend.text)) return [pickable(pend.id) ? t('Pick an option above. Words written here, a remark or your own answer: Send asks which.') : t('Your answer to the question above.'),
    t('> a line that starts with > is a note to the tutor, not part of your answer')];
  if (!one) return [pend ? t('Type your answer. Thinking out loud is fine.') : t('No open question right now. You can still reply to the tutor here.'), t('> a line that starts with > is a note to the tutor, not part of your answer')];
  return [pend ? t('Your answer to the question above. Thinking out loud is fine.') : t('No open question right now: write to the tutor here.'),
    t('? a line that starts with ? is a question of yours: the tutor quotes it and answers it'),
    t('> a line that starts with > is a note to the tutor, not part of your answer')];
}
// the phone's: one short line. The desk's two or three took most of the box with the keyboard up;
// the markup is still named, in a word each (the tint says the rest once a line is typed)
function phoneHint(pend, one) {
  if (mode === 'ask') return one ? t('Your question about these words') : t('Your question · > a note to the tutor');
  if (pend && pickedAnswer(pend.id)) return t('A line of why, or just send');
  if (pend && answerForm(pend)) return t('Answer above, or in words here');
  if (pend && choiceOf(pend.text)) return pickable(pend.id) ? t('Pick above, or write here') : t('Your answer · > a note to the tutor');
  if (!one) return pend ? t('Your answer · > a note to the tutor') : t('Write to the tutor · > a note');
  return pend ? t('Your answer · ? a question · > a note') : t('To the tutor · ? a question · > a note');
}
// a new line begun with "? " at the end of the box, as typed (undo takes it back), the caret after it
function startAsk(ta, text = '') {
  const v = ta.value;
  ta.focus();
  ta.setSelectionRange(v.length, v.length);
  if (!text && /(^|\n)\?\s*$/.test(v)) return;
  const add = (v && !v.endsWith('\n') ? '\n' : '') + '? ' + text;
  let done = false;
  try { done = document.execCommand('insertText', false, add); } catch {}
  if (!done) { ta.setRangeText(add, v.length, v.length, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
}
// The first character of an answer pins it to the question the box shows then ({ auto }: the pin
// goes when the text does). Typed, or put there by "Quote in my answer" (jot).
export function pinAnswer(text, pend) {
  const t = curTrack();
  if (mode !== 'answer') return;   // (with one thread the pin only keeps a draft on a question withdrawn meanwhile: curPending)
  const p = pinOf(t);
  if (text.trim() && draftAway(t)) return;   // (it stays with what it was begun for, until they pick another)
  if (text.trim() && store.get(wordsKey(), null) !== (pend?.id || '')) store.set(wordsKey(), pend?.id || '');
  // (one conversation: a reply begun with no question open remembers its thread; emptied, the box
  // keeps showing the question it showed)
  const track = pend ? trackOf(pend) : (p?.id === '' && p.track) || t || 'a', to = store.get('draftto:' + draftKey('answer', t), null);
  if (text.trim()) { if (p?.id !== (pend?.id || '') || p.auto === 'view' || to?.id !== p.id || to.track !== track) setPin(t, { id: pend?.id || '', auto: p?.id === (pend?.id || '') && p.auto === false ? false : true, track }); }
  else if (!filled(draftKey('answer', t))) { if (p?.auto) store.set(pickKey(t), merged() && p.id ? { id: p.id, auto: 'view' } : null); }
}

export function openComposer(m, focus = true) {
  if (RO) return;
  // (one box: q, or the corner's Ask, begins a "?" line in it)
  const ask = m === 'ask' && oneBox() && !quote;
  if (m && !oneBox()) setMode(m);
  store.set('composerHidden', false);
  if (app.view !== 'learn') { location.hash = `#/${app.topic.slug}/learn`; }
  else drawComposer();
  if (store.get('composerH', 0)) setComposerH(store.get('composerH', 0));
  if (focus) setTimeout(() => { const ta = $('#composer textarea'); ta?.focus(); if (ask && ta) startAsk(ta); }, 30);
}
function hideComposer() {
  store.set('composerHidden', true);
  setComposerH(0, false);
  drawComposer();
  document.activeElement?.blur?.();
}
// the box is drawn for the layout when a choice question is open (choiceQ: its one line is the
// desk's) or the question is shown by default (qCollapsed: hidden on a phone): drawn again when the
// window crosses the phone's width (app.js layoutChanged sets html.phone)
let drawnPhone = phoneLayout();
new MutationObserver(() => { if (phoneLayout() !== drawnPhone) { drawnPhone = phoneLayout(); if (app.topic && app.view === 'learn' && curPending()) drawComposer(true); } })
  .observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
// The words of a choice question without its options, on one line (n: at most so many characters)
const choiceStem = (q, n) => plain((answerForm(q) ? withoutForm(questionText(q.text)).replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, '').replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, '') : questionText(q.text) || q.text).split('\n').filter(l => !/^ {0,3}[-*+] \[[ xX]\]/.test(l)).join('\n'), n);
export function drawComposer(keepFocus) {
  if (!composer) return;
  if (RO) { composer.replaceChildren(); composer.hidden = true; return; }   // (a read-only copy: nothing to write)
  const act = document.activeElement, active = act?.id;
  // (a checkbox has the property too, null: "Stay here" with the focus on it)
  const caret = act && composer.contains(act) && act.selectionStart != null ? [act.selectionStart, act.selectionEnd, act.scrollTop] : null;
  const choice = pendingChoice(), pend = choice.q, tk = curTrack(), one = oneBox();
  // one conversation: the box keeps the question it shows until it is answered or the learner
  // picks another; one arriving meanwhile, in either thread, doesn't take it (firstChoice)
  if (merged() && pend && !choice.pinned) store.set(pickKey(), { id: pend.id, auto: 'view' });
  if (one) mode = quote ? 'ask' : 'answer';
  // a new question arrived: back to answering, unless a side question is half-written
  if (pend?.id !== seenPend) {
    if (seenPend !== undefined && pend && mode === 'ask' && !quote && !store.get(draftKey('ask'), '').trim()) setMode('answer');
    seenPend = pend?.id;
  }
  if (quote) setMode('ask');
  const hidden = store.get('composerHidden', false);
  composer.classList.toggle('collapsed', hidden);
  if (hidden) { composer.replaceChildren(h('div', { class: 'composer-corner' }, welcomeBack(), h('div', { class: 'corner-row' }, trackBar, cornerButtons(pend)))); return; }

  const qtext = pend ? questionText(pend.text) : null;
  // the question's copy above the box, hidden or shown as the learner last chose on this device;
  // never chosen, a phone starts with it hidden: there it repeats the two or three lines right
  // above it, in a box that has a third of the screen (#243, decision 12)
  const qCollapsed = store.get('qcollapsed', phoneLayout());
  const wd = pend && app.d.withdrawn?.get(pend.id);   // the draft's question was withdrawn after it was begun (curPending)
  // One draft per thread and mode, whatever question the box points at: the text in the box never
  // changes because the target did. (It used to be kept per review question, so a question
  // arriving emptied the box under the learner. A draft stored that way is taken over once.)
  const key = draftKey(mode);
  if (mode === 'answer' && pend?.queue) {
    const old = store.get(key + ':' + pend.id, '');
    if (old) { if (!store.get(key, '').trim()) store.set(key, old); store.set(key + ':' + pend.id, ''); }
  }
  const qs = boxQs(), mg = merged(), qt = quoteTrack();
  const strip = qs.length > 1 ? h('div', { class: 'q-strip', title: (qs.length > 2 ? t('They are open.') : t('Both are open.')) + t(' The box answers the marked one; click another to answer it instead (your text stays). Each answer is graded on its own.') },
    h('span', { class: 'q-strip-l', text: tn(qs.length, '{n} open questions, this answers:', '{n} open questions, this answers:') }),
    ...qs.map((q, i) => h('button', { class: 'q-pick' + (q.id === pend?.id ? ' on' : '') + (q.queue ? '' : ' main'), 'data-q': q.id, title: plain(questionText(q.text) || q.text, 200),
      onclick: () => pickQuestion(q.id, false) }, mg ? h('span', { class: 'thread-mark t-' + trackOf(q), text: trackOf(q).toUpperCase() }) : null,
      q.queue ? (!mg && qs.filter(x => x.queue).length > 1 ? t('Review {n}', { n: i + (qs[0].queue ? 1 : 0) }) : t('Review')) : t('Lesson'),
      // answers keep going to other questions: say that it is still here (one conversation: answers in
      // either thread went past it; tabs: only those in its own, the other is out of sight)
      q.id !== pend?.id && passedOver(app.topic.journal, q, { own: !mg }) >= PASSED_OVER ? h('span', { class: 'q-waiting', title: t('Still open since {date}: your answers since went to other questions', { date: fmtDate(q.ts.slice(0, 10), { month: 'short', day: 'numeric' }) }), text: t('waiting|question') }) : null))) : null;
  // The text box itself is made once and kept while it holds the same draft: a reply landing, a
  // question arriving or a status change redraws what is around it, never the box. (A new
  // textarea on every arrival kept the text and the caret, but lost the undo history and a
  // composition in progress, dead keys, IME or a phone's autocorrect, mid-word: #135.)
  const old = composer.querySelector(':scope > .composer-inner > .box');
  let wrap = old?.querySelector(':scope > .ta-wrap'), ta = wrap?.querySelector('textarea');
  const reuse = !!ta && ta.dataset.key === key;
  // (the child's "to send, click the button" stays through a redraw: a reply arriving or the window
  // crossing the phone's width redraws everything around the text box; typing takes it away)
  const hinted = reuse && !!old.querySelector('.send-hint');
  if (!reuse) { ta = textBox(key); wrap = h('div', { class: 'ta-wrap' }, ta._back, ta); }
  else if (ta.value !== store.get(key, '')) ta.value = store.get(key, '');   // (sent, or changed elsewhere)
  ta.id = mode === 'ask' ? 'askBox' : 'answerBox';
  const att = attachBox(key, app.topic.slug);   // files that go with this message (attach.js)
  const hint = boxHint(pend, one), picked = mode === 'answer' && pend ? pickedAnswer(pend.id) : null;
  ta.removeAttribute('placeholder'); ta.setAttribute('aria-placeholder', hint.join('\n'));
  const busy = sending === key;
  ta.readOnly = busy; ta.classList.toggle('sending', busy);
  // One box: what the text will be when sent, said live in the header and on the button, and in
  // the box's colour (an answer, a question of theirs, only a note to the tutor)
  const whatEl = one ? h('span', { class: 'box-what' }) : null;
  const subEl = h('span', { class: 'sub' });
  const sendLabel = h('span', { class: 'send-l' });
  const what = () => {
    const sp = splitToTutor(ta.value), nq = sp.asks.length;
    const pk = mode === 'answer' && pend ? pickedAnswer(pend.id) : null;   // (a pick waiting: the send is an answer, whatever is typed)
    const k = mode === 'ask' ? 'quote' : !one || pk || sp.answer || att.list().length || (!nq && !sp.toTutor) ? 'answer' : nq ? 'ask' : 'note';
    if (one) {
      const box = ta.closest('.box');
      if (box) { box.classList.toggle('box-ask', k === 'ask' || k === 'quote'); box.classList.toggle('box-answer', k !== 'ask' && k !== 'quote'); }
      whatEl.replaceChildren(icon(k === 'ask' || k === 'quote' ? 'ask' : k === 'note' ? 'prompt' : 'send'), h('span', { text:
        k === 'quote' ? t('Question about the selection') : k === 'ask' ? (nq > 1 ? tn(nq, '{n} questions of yours', '{n} questions of yours') : t('A question of yours'))
          : k === 'note' ? t('Note to the tutor') : (pend ? t('Answer|noun') : t('Reply|noun')) + (nq ? tn(nq, ' + {n} question', ' + {n} questions') : '') }));
    }
    subEl.textContent = mode === 'ask' ? (pend && !wd ? t('the question stays open') : '') : wd ? t('goes to the withdrawn question')
      : k === 'ask' ? (pend ? t('the tutor answers it; the question stays open') : t('the tutor answers it')) : k === 'note' ? (pend ? t('the question stays open') : '')
        : pend ? t('closes the question; the tutor grades it') : '';
    sendLabel.textContent = mode === 'ask' || k === 'ask' ? t('Ask ') : pk ? (pk.form ? t('Send answer ') : pk.extra.idk ? t('Send: I don’t know ') : t('Send {pick} ', { pick: pk.label })) : pend && k === 'answer' ? t('Send answer ') : t('Send ');
    sendLabel.parentNode?.classList.toggle('btn-ask', mode === 'ask' || k === 'ask');
    sendLabel.parentNode?.classList.toggle('btn-primary', mode !== 'ask' && k !== 'ask');
  };
  // lines begun with ">" go to the tutor as instructions, and with "?" are questions of theirs:
  // tinted while they are typed (a backdrop behind the transparent box), counted in the header.
  // The empty box shows its hint there too.
  const back = ta._back;
  const ttChip = h('span', { class: 'tt-chip', hidden: true, title: t('Lines you begin with > are said to the tutor (“> shorter please”): it acts on them, they are not graded and not kept as part of your answer') });
  const tint = () => {
    const v = ta.value, inner = back.firstChild;
    what();
    // (the same text, line by line, wrapped as the box wraps it: its width without the scrollbar)
    inner.style.width = ta.clientWidth + 'px';
    if (!v) {
      ttChip.hidden = true;
      inner.replaceChildren(...hint.map((l, i) => h('div', { class: i ? 'ta-hint ta-hint-more' : 'ta-hint', text: l })));
      inner.style.transform = '';
      return;
    }
    const sp = splitToTutor(v), n = sp.lines.filter(Boolean).length, src = v.split('\n');
    ttChip.hidden = !n;
    if (n) ttChip.replaceChildren(icon('prompt'), h('span', { text: sp.text ? tn(n, '{n} line to the tutor', '{n} lines to the tutor') : t('a note to the tutor only') + (pend && mode === 'answer' ? t(': the question stays open') : '') }));
    // ">" amber, "?" violet, and a leading "Q " (one box: their "re your question") a touch of blue
    const mark = src.map((l, i) => sp.lines[i] ? 'tt' : sp.askLines[i] ? 'tq' : one && mode === 'answer' && /^Q\s/.test(l) ? 'tqa' : '');
    if (!mark.some(Boolean)) { inner.replaceChildren(); return; }
    inner.replaceChildren(...src.map((l, i) => h('div', { class: mark[i] ? mark[i] + (mark[i - 1] === mark[i] ? '' : ` ${mark[i]}-first`) + (mark[i + 1] === mark[i] ? '' : ` ${mark[i]}-last`) : null, text: l || '\u200b' })));
    inner.style.transform = `translateY(${-ta.scrollTop}px)`;
  };
  // The box grows with its text, but only while the conversation keeps READING_SHARE of the
  // height: notes are jotted while reading the reply, and a ten-line draft used to leave the reply
  // a strip of 90px on a laptop (measured at 1400x800 with the question shown). Past that the box
  // scrolls; dragging its top edge is the learner's own way to a taller one.
  const fit = () => {
    if (composer.classList.contains('sized')) { ta.style.height = ''; return; }
    const st = ta.scrollTop;   // (the box is kept across redraws: measuring must not scroll a long draft)
    ta.style.height = 'auto';
    const all = composer.parentNode?.clientHeight || 0, rest = composer.offsetHeight - ta.offsetHeight;
    const room = all ? all * (1 - READING_SHARE) - rest : 300;
    ta.style.height = Math.max(64, Math.min(300, room, ta.scrollHeight + 2)) + 'px';
    ta.scrollTop = st;
  };
  // a question in parts, (a) (b) …: the part being answered lights up in the question while the
  // learner writes "b) …", and the parts the answer names so far are ticked (parts.js)
  // A choice question isn't repeated above the box: its cards stand whole in the conversation
  // right above, with their Send, "Not sure" and "I don't know". On the phone the copy here was cut
  // to a fifth of the screen, so the learner kept hiding it to reach the cards ("I fight with trying
  // to hide questions scrolling to choices which don't always fit", #225); at the desk four options
  // took half a 900 px window, the conversation left 370 px (#242, decision 11). So the box says the
  // question in one line (at the desk; the phone's header is enough there), "Go to question" brings
  // the cards into view, and "Your pick" says what Send sends.
  const choiceQ = !!(pend && mode === 'answer' && madeAbove(pend));
  const qBody = pend && mode === 'answer' && !qCollapsed && !choiceQ ? rich(qtext || plain(pend.text, 400), 'hl-scope', { question: true, skills: pend._skills }) : null;
  const qInThread = pend && thread?.querySelector(`[id="m-${CSS.escape(pend.id)}"] .callout-question > .callout-body`);
  if (qBody) { markParts(qBody); wireChoices(qBody, pend.id); }
  const letters = mode === 'answer' ? partsIn(qBody || qInThread) : [];
  const hadParts = !!thread?.querySelector('.qp-answering, .qp-mark.done');
  const parts = () => {
    if (!letters.length) return;
    const st = answerParts(ta.value, ta.selectionStart, letters);
    showParts([qBody, qInThread], document.activeElement === ta ? st : { mentioned: st.mentioned });
  };
  if (hadParts) showParts([thread]);   // another question's marks
  // the first character pins the answer to the question the box shows now (curPending)
  const pin = () => pinAnswer(ta.value, pend);
  requestAnimationFrame(() => { fit(); tint(); });
  // how: what the learner said to "answer or remark?" (choiceAsking): 'answer', 'remark', or not asked yet
  const sendIt = async (how = null) => {
    if (typeof how !== 'string') how = null;   // (the Send button's click event)
    if (sending) return;
    // (an upload still going: the box waits read-only, and the text is read once it is done, so
    // nothing typed meanwhile is sent half or wiped by the send)
    ta.readOnly = true;
    try { await att.ready(); if (mode === 'answer' && pend) await formReady(pend); } finally { ta.readOnly = sending === key; }
    if (sending) return;
    let text = ta.value.trim();
    const files = att.list(), withFiles = files.length ? { files } : {};
    if (mode === 'answer') {
      // a pick waiting (wireChoices): it is the answer, and what is written goes with it as the why
      const p = pend && pickedAnswer(pend.id);
      // Words on an open choice question (more than ">" lines to the tutor): ask first whether they
      // are the answer (#222, #223). Asked again until a button says, so a second press of Send is
      // never the answer by itself.
      // (no pick and only "?" lines: a question of theirs, sent as one and leaving the question open anyway)
      const sp = splitToTutor(text), words = p ? !!(sp.answer || sp.asks.length) : !!sp.answer;
      if (words && !how && pend && !wd && pickable(pend.id) && choiceOf(pend.text)) { choiceAsking = { key, q: pend.id, text }; drawComposer(true); return; }
      const wrote = store.get(wordsKey(), null);
      if (words && !how && p?.form && !wd && wrote != null && wrote !== pend.id) { choiceAsking = { key, q: pend.id, text }; drawComposer(true); return; }
      choiceAsking = null;
      // the equation or mark alone: the words stay, and the box goes back to the question they are for
      if (how === 'alone') {
        if (await doSend('answer', p.text, { replyTo: pend.id, ...p.extra }, null, 'choice')) { unpick(pend.id); choicesChanged(); if (boxQs().some(q => q.id === wrote)) pickQuestion(wrote, false); }
        return;
      }
      // a remark: sent as a question of theirs, the question stays open (and the pick, not sent, stays)
      if (how === 'remark') { await doSend('ask', text, withFiles, ta, key); return; }
      if (p) { if (await doSend('answer', text ? `${p.text}\n\n${text}` : p.text, { replyTo: pend.id, ...p.extra, ...withFiles }, ta, key)) { unpick(pend.id); choicesChanged(); } return; }
      const away = pend ? null : draftAway(), to = pend?.id || away?.id;
      if (text || files.length) await doSend('answer', text, { ...(to ? { replyTo: to } : {}), ...(away?.track && app.d.tracks?.open ? { track: away.track } : {}), ...withFiles }, ta, key);
      return;
    }
    if (!text && !quote && !files.length) return;
    const extra = { ...withFiles };
    if (quote) { text = quote.text.split('\n').map(l => '> ' + l).join('\n') + '\n\n' + (text || t('Can you explain this part?')); extra.quote = quote.id; }
    await doSend('ask', text, extra, ta, key);
  };
  // what the box's own listeners (textBox) do: this draw's, as the question and the mode stand now
  // A child sends with the button only (config.json "audience": "child"): a nine-year-old lost the
  // end of a long story to a key combination he didn't mean, and a keyboard shortcut is not what a
  // child misses. The shortcut says where the button is instead of sending (a row of its own above
  // the footer, like a send error: beside the button it squeezed the quick buttons and, in a narrow
  // window, pushed the button out of the box); the text and the caret stay as they were. The adult
  // who set it up can give the shortcut back at the computer (config.json "childSendKey": true,
  // SEND_KEY; app/store.js sendKey): a child asked for it, 2026-12-06.
  const sendHint = () => {
    const b = composer.querySelector('.send-btn');
    if (!b || b.disabled || composer.querySelector('.send-hint')) return;
    b.closest('.box-f').before(h('div', { class: 'send-hint', role: 'status', text: t('To send, click the “{label}” button.', { label: b.textContent.trim() }) }));
    b.classList.add('hinted');
  };
  const unhint = () => { if (composer.querySelector('.send-hint')) { composer.querySelector('.send-hint').remove(); composer.querySelector('.send-btn')?.classList.remove('hinted'); } };
  // (send: what a choice card's Send and the key use; the key alone is turned into the hint, textBox)
  ta._c = { tint, parts, send: sendIt, hint: sendHint,
    input: () => { if (store.get(key, '') !== ta.value) { store.set(key, ta.value); pin(); } fit();   // (measured again, refit, is not written in)
      parts(); tint(); unhint(); if (sendError) { setSendError(); composer.querySelector('.send-error')?.remove(); }
      if (choiceAsking) { choiceAsking = null; composer.querySelector('.choice-ask')?.remove(); } } };
  // "Answer or remark?" (sendIt): the words as they were when Send was pressed, for this question
  const asking = mode === 'answer' && pend && choiceAsking?.key === key && choiceAsking.q === pend.id && choiceAsking.text === ta.value.trim() ? choiceAsking : null;
  if (!asking) choiceAsking = null;
  const askPick = asking && pickedAnswer(pend.id);   // (its buttons keep the keyboard up on a phone: keepKeys)
  const askRow = askPick?.form ? h('div', { class: 'choice-ask', role: 'group', 'aria-label': t('Send these words with it?') },
    h('div', { class: 'ca-text' }, h('b', { text: t('Send these words with your answer above?') }), h('span', { text: ' ' + t('You wrote them for another question.') })),
    h('div', { class: 'ca-btns' },
      h('button', { type: 'button', class: 'btn ca-alone', onclick: () => sendIt('alone'), ...keepKeys }, t('Only the answer above')),
      h('button', { type: 'button', class: 'btn ca-answer', onclick: () => sendIt('answer'), ...keepKeys }, t('Send both')))) : asking ? h('div', { class: 'choice-ask', role: 'group', 'aria-label': t('Answer or remark?') },
    h('div', { class: 'ca-text' }, askPick
      ? h('b', { text: askPick.extra.idk ? t('Send “I don’t know” with these words?') : t('Send {pick} with these words as your why?', { pick: askPick.label }) })
      : h('b', { text: t('Are these words your answer to “{q}”?', { q: choiceStem(pend, 70) }) }),
      h('span', { text: askPick ? t(' Or ask first: the words go to the tutor, your pick waits and the question stays open.') : t(' Or a remark: the words go to the tutor and the question stays open for a pick.') })),
    h('div', { class: 'ca-btns' },
      h('button', { type: 'button', class: 'btn btn-primary ca-answer', onclick: () => sendIt('answer'), ...keepKeys }, askPick ? (askPick.extra.idk ? t('Send: I don’t know') : t('Send {pick}', { pick: askPick.label })) : t('Yes, my answer')),
      h('button', { type: 'button', class: 'btn btn-ask ca-remark', onclick: () => sendIt('remark'), ...keepKeys }, askPick ? t('Ask first') : t('No, a remark')))) : null;
  const modeBtn = (m, label, ic, title) => h('button', { class: `mode-${m}` + (mode === m ? ' on' : ''), title, onclick: () => { if (mode !== m) { setMode(m); drawComposer(); $('#composer textarea')?.focus(); } } }, icon(ic), label);
  const regions = [
    h('div', { class: 'box-h' },
      one ? whatEl : h('div', { class: 'seg mode-seg' },
        modeBtn('answer', pend ? t('Answer|tab') : t('Reply'), 'send', t('Answer the open question: it closes it and the tutor grades it  (a)')),
        modeBtn('ask', t('Ask'), 'ask', t('A side question or "tell me more": the open question stays open  (q)'))),
      trackBar,
      subEl,
      ttChip,
      h('span', { class: 'spacer' }),
      // (with the question shown below, the way back to its message is on the question itself)
      // (on a phone with the question's copy hidden, the eye beside it is the way to it: both left the
      // header two rows high at 390 px, and the question is a few lines up anyway)
      pend && (mode !== 'answer' || (qCollapsed && !phoneLayout()) || choiceQ) ? h('button', { class: 'btn btn-tiny goq', title: t('Scroll the conversation back to the message that asked the question'), onclick: () => revealQuestion(pend.id) }, icon('up'), t('Go to question')) : null,
      // (on a phone its eye alone, so the header is one row at 390 px: phone.css, #234)
      pend && mode === 'answer' && !choiceQ ? h('button', { class: 'btn btn-tiny hideq', 'aria-label': qCollapsed ? t('Show question') : t('Hide question'), title: t('Show/hide the question text here'), onclick: () => { store.set('qcollapsed', !qCollapsed); drawComposer(); } },
        icon(qCollapsed ? 'eye' : 'eyeoff'), h('span', { class: 'hq-label', text: qCollapsed ? t('Show question') : t('Hide question') })) : null,
      h('button', { class: 'icon-btn hide-composer', id: 'hideComposer', title: t('Hide the input in the corner, for reading  (Esc · a / q bring it back)'), onclick: hideComposer }, icon('chevd'))),
    // the question is shown only while answering it: an Ask is about something else, and the
    // question text would take the room its writer needs (it stays one click away: Go to question)
    mode === 'answer' ? strip : null,
    mode === 'answer' && wd ? h('div', { class: 'q-withdrawn-note', role: 'status' },
      h('span', { class: 'badge badge-withdrawn', text: t('withdrawn') }),
      h('span', { class: 'qw-text', text: t('The tutor withdrew this question after you began your answer{note}. Sent, it still goes to this question.', { note: wd.note ? ` (${wd.note})` : '' }) }),
      qs.length ? h('button', { class: 'btn btn-tiny', id: 'qwMove', title: t('Your text stays; it then answers the question that is open now'), onclick: () => pickQuestion(curOpen(qs).id, false) }, t('Answer the open question instead')) : null) : null,
    // (a choice question at the desk: its words, one line; the cards are in the message, Go to question)
    choiceQ && !phoneLayout() ? h('div', { class: 'box-q1', 'data-q': pend.id, title: choiceStem(pend, 400) },
      mg ? h('span', { class: 'thread-mark t-' + trackOf(pend), title: t('Thread {t}', { t: trackOf(pend).toUpperCase() }), text: trackOf(pend).toUpperCase() }) : null,
      h('span', { class: 'box-q1-t', text: choiceStem(pend, 200) })) : null,
    pend && mode === 'answer' && !qCollapsed && !choiceQ ? h('div', { class: 'box-q', 'data-q': pend.id },
      h('button', { class: 'q-jump', id: 'qJump', title: t('Scroll the conversation back to the message that asked this'), onclick: () => revealQuestion(pend.id) }, icon('up'),
        mg ? h('span', { class: 'thread-mark t-' + trackOf(pend), title: t('Thread {t}', { t: trackOf(pend).toUpperCase() }), text: trackOf(pend).toUpperCase() }) : null, h('span', { text: t('in the conversation') })),
      qBody) : null,
    // the pick that goes with this answer, and the way to take it back (to write one's own instead)
    picked ? h('div', { class: 'quote-chip pick-chip' }, h('span', { class: 'muted small', text: picked.form ? t('Your answer:') : t('Your pick:') }), picked.form ? h('span', { class: 'quote-text form-chip md', html: picked.html }) : h('span', { class: 'quote-text', text: plain(picked.text.replace(/\n\n/g, ' · '), 160) }),
      h('button', { class: 'icon-btn', id: 'pickClear', title: picked.form ? t('Take it back') : t('Take the pick back (to write your own answer instead)'), onclick: () => { unpick(pend.id); choicesChanged(); } }, icon('close'))) : null,
    mode === 'ask' && quote ? h('div', { class: 'quote-chip' }, h('span', { class: 'muted small', text: t('About {id}:', { id: shortId(quote.id) }) }), h('span', { class: 'quote-text', text: t('“{text}”', { text: plain(quote.text, 140) }) }),
      qt ? h('button', { type: 'button', class: 'btn btn-tiny quote-to', id: 'quoteTo', title: t('Your question goes to thread {t}. Click to ask it in thread {o} instead', { t: qt.toUpperCase(), o: otherTrack(qt).toUpperCase() }),
        onclick: () => { quoteGoesTo(otherTrack(qt)); drawTrackBar(); drawComposer(true); } }, t('goes to thread'), h('span', { class: 'thread-mark t-' + qt, text: qt.toUpperCase() })) : null,
      h('button', { class: 'icon-btn', title: t('Remove quote'), onclick: dropQuote }, icon('close'))) : null,
    sendError ? h('div', { class: 'send-error pop-warn', role: 'alert', text: sendError }) : null,
    ...draftRows(key, pend),
    att.tray,
  ].filter(Boolean);
  const foot = h('div', { class: 'box-f' },
      h('div', { class: 'quick' },
        // each sends its message to the tutor as it is pressed (#302): one spark and a frame for the
        // seven of them; what is outside the frame (Two threads, Find term) sends nothing by itself
        h('div', { class: 'quick-ask', role: 'group', 'aria-label': t('Sends a message to the tutor') },
          h('span', { class: 'quick-cap', title: t('Each of these sends a message to the tutor as you press it; what you wrote in the box stays there') }, tutorMark(), h('span', { class: 'cap-l', text: t('Asks the tutor') })),
          ...QUICK.map(q => q ? h('button', { class: 'btn btn-small', title: q[3] + ' · ' + t('Sends a message to the tutor'), onclick: () => quickAction(q[1]) }, icon(q[2]), h('span', { class: 'lbl', text: q[0] })) : h('span', { class: 'sep' }))),
        // one thread open: the second one is a click away (and what it is for, in the panel)
        tk ? null : h('button', { class: 'btn btn-small btn-exp', id: 'twoThreadsBtn', onclick: ev => toggleTracksPop(ev.currentTarget),
          title: tracksTip() + t(' One thread is open now: click to open the second, or to keep one.') }, icon('threads'), h('span', { class: 'lbl', text: t('Two threads') })),
        // not a message to the tutor like its neighbours: a tool for the text being written
        app.topic.glossary.length ? h('span', { class: 'sep' }) : null,
        app.topic.glossary.length ? h('button', { class: 'btn btn-small find-term', id: 'findTermBtn', onmousedown: ev => ev.preventDefault(),
          onclick: () => findTerm(ta, [app.topic.meta.focus, ...(pend?._skills || [])].filter(Boolean)),
          title: t('Forgot the word? Find a glossary term by part of its name or by what it does, and put it in your text  (Ctrl+Space)') }, icon('book'), h('span', { class: 'lbl', text: t('Find term') })) : null),
      att.button,
      busy ? h('button', { class: 'btn send-btn', disabled: true }, h('span', { class: 'dots' }, h('i'), h('i'), h('i')), t('Sending…'))
      // (a phone: the text keeps the focus, so the keyboard stays up and the buttons it hides, phone.css,
      // don't come back under the finger between its press and the click, moving Send away from it)
      : h('button', { class: 'btn send-btn', onclick: sendIt, onmousedown: ev => { if (phoneLayout()) ev.preventDefault(); }, onpointerdown: ev => { if (phoneLayout()) ev.preventDefault(); }, title: ((mode === 'ask' ? t('Send the side question  ') : one ? t('Send: an answer closes the question and the tutor grades it; questions of yours alone leave it open  ') : pend ? t('Closes the question; the tutor grades it  ') : t('Send  ')) + (SEND_KEY ? MOD + '↵' : '')).trim() },
        sendLabel, SEND_KEY ? h('kbd', { text: MOD + '↵' }) : null));
  // the grip stays the same element: a redraw (a reply arriving) during a drag must not end it
  const g = composer.querySelector(':scope > .composer-grip') || grip();
  if (reuse) {
    // everything around the text box is new; the box stays in the page, with its focus, caret,
    // undo history and whatever is being composed in it
    old.className = `box box-${mode}`;
    for (const c of [...old.children]) if (c !== wrap) c.remove();
    wrap.before(...regions); wrap.after(...[askRow, foot].filter(Boolean));
    const inner = old.parentNode, wb = welcomeBack();
    for (const c of [...inner.children]) if (c !== old) c.remove();
    if (wb) inner.prepend(wb);
    for (const c of [...composer.children]) if (c !== g && c !== inner) c.remove();
  } else {
    for (const c of [...composer.children]) if (c !== g) c.remove();
    composer.append(h('div', { class: 'composer-inner' }, welcomeBack(), h('div', { class: `box box-${mode}` }, ...regions, wrap, ...[askRow, foot].filter(Boolean))));
  }
  att.wire(composer.querySelector(':scope > .composer-inner > .box'));   // (once per box: it is kept across redraws)
  what();
  if (hinted) sendHint();
  if (g.parentNode !== composer) composer.prepend(g);
  parts();
  if (keepFocus && active && document.activeElement?.id !== active) {
    const n = document.getElementById(active);
    n?.focus();
    if (n && caret && 'setSelectionRange' in n) { n.setSelectionRange(caret[0], caret[1]); n.scrollTop = caret[2]; }
  }
}

// The text box, made once per draft (drawComposer keeps it across redraws). Its listeners call
// what the latest draw left in ta._c, so they act on the question and the mode as they are now.
function textBox(key) {
  const ta = h('textarea', { class: 'input', rows: 3, 'data-key': key });
  ta._back = h('div', { class: 'ta-back', 'aria-hidden': 'true' }, h('div', { class: 'ta-back-in' }));
  ta.value = store.get(key, '');
  ta.addEventListener('scroll', () => { ta._back.firstChild.style.transform = `translateY(${-ta.scrollTop}px)`; });
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (ta.isConnected && ta._back.firstChild.childElementCount) ta._c?.tint(); }).observe(ta);
  // glossary terms while writing (complete.js); first, so a key its list takes doesn't also reach the box
  attachComplete(ta, () => app.topic.glossary);
  for (const ev of ['keyup', 'click', 'focus', 'blur', 'select']) ta.addEventListener(ev, () => ta._c?.parts());
  ta.addEventListener('input', () => ta._c?.input());
  ta.addEventListener('keydown', ev => {
    if (isSendKey(ev)) { ev.preventDefault(); if (SEND_KEY) ta._c?.send(); else ta._c?.hint(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); hideComposer(); }
  });
  return ta;
}
// the hidden input: two buttons in the corner, saying whether a question waits or a draft is kept
function cornerButtons(pend) {
  if (pend && app.d.withdrawn?.has(pend.id)) pend = null;   // (a draft kept on a withdrawn question: nothing waits)
  // (a quote just jotted from the conversation shows on the button it went to: jot, learn-select.js)
  const draftTag = m => (m === 'answer' || !oneBox()) && store.get(draftKey(m), '').trim() ? h('span', { class: 'corner-draft' + (jotted === m ? ' jotted' : ''), title: t('What you wrote is kept here'), text: t('draft') }) : null;
  setTimeout(jotSeen, 0);
  const b = (m, label, ic, title, ...extra) => h('button', { class: `btn corner-btn corner-${m}`, title, onclick: () => openComposer(m) }, icon(ic), label, ...extra);
  return h('div', { class: 'corner-btns' },
    b('answer', pend ? t('Answer|tab') : t('Reply'), 'compose', (pend ? t('A question is waiting. ') : '') + t('Show the input  (a)'),
      pend ? h('span', { class: 'corner-dot', title: t('A question is waiting') }) : null, draftTag('answer')),
    b('ask', t('Ask'), 'ask', oneBox() ? t('Ask a question of yours: begins a "?" line in the box  (q)') : t('Ask a side question  (q)'), draftTag('ask')));
}

// Drag the composer's top edge to make it taller; double-click returns to automatic size.
export function setComposerH(px, fit = true) {
  const max = Math.max(200, ($('.learn')?.clientHeight || innerHeight) - 140);
  if (!px) { composer.classList.remove('sized'); composer.style.height = ''; }
  else { composer.classList.add('sized'); composer.style.height = Math.min(max, Math.max(190, px)) + 'px'; }
  if (fit) refit();
}
function grip() {
  const g = h('div', { class: 'composer-grip', title: t('Drag to resize · double-click for automatic size') });
  g.addEventListener('pointerdown', ev => {
    ev.preventDefault(); g.setPointerCapture(ev.pointerId);
    const y0 = ev.clientY, h0 = composer.offsetHeight;
    document.body.classList.add('resizing-v');
    const move = e => setComposerH(h0 + (y0 - e.clientY));
    const up = () => {
      g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up);
      document.body.classList.remove('resizing-v');
      store.set('composerH', composer.offsetHeight); refit();
    };
    g.addEventListener('pointermove', move); g.addEventListener('pointerup', up);
  });
  g.addEventListener('dblclick', () => { store.set('composerH', 0); setComposerH(0); refit(); });
  return g;
}
function refit() { for (const t of composer.querySelectorAll('textarea')) t.dispatchEvent(new Event('input')); }

export function prefillAsk(text) {
  if (RO) return;
  // one box: a "?" line at the end of whatever is written there (the box is also the answer)
  if (oneBox() && !quote) {
    const ta = app.view === 'learn' && !store.get('composerHidden', false) && $('#answerBox');
    if (ta) { startAsk(ta, text); return; }
    const k = draftKey('answer'), d = store.get(k, '');
    store.set(k, (d && !d.endsWith('\n') ? d + '\n' : d) + '? ' + text);
    pinAnswer(store.get(k, ''), curPending());
    openComposer();
    return;
  }
  store.set(draftKey('ask'), text);
  openComposer('ask');
  setTimeout(() => { const q = $('#askBox'); if (q) { q.value = text; q.focus(); } }, 50);
}
