// The Learn page (learn.js): choice questions, answered by a pick, and the answers made in the
// message in another form (answer.js): what is picked and not sent yet, how the cards look, the pick
// as an answer. Its state: picks, idks, unsures, and the topic they belong to (picksOf).
import { h, store, phoneLayout } from './util.js';
import { app } from './app.js';
import { choiceOf, choiceText } from './choice.js';
import { answerForm, wireForms, loadForms, formDrafts, dropForm, formedAnswer, formReady } from './answer.js';
import './answer-math.js';   // the other ways to answer, each registering itself
import './answer-point.js';
import { RO } from './readonly.js';
import { t } from './i18n.js';
import { pickQuestion, thread } from './learn.js';
import { boxQs, curPending, wordsKey } from './learn-threads.js';
import { doSend } from './learn-send.js';
import { drawComposer, composer } from './learn-composer.js';

// A question whose options are a list (choice.js; md.js draws them as cards) is answered by a pick.
// A tap picks (pick-several: ticks), and Send sends: never a send on a touch of a card. A tap that
// lands while scrolling on a phone would otherwise be a graded answer, and with the tutor's key the
// grade is written the moment it arrives. A second tap on the picked card used to send it, and on
// the phone a slip of the thumb sent a wrong answer that way (#215, human-body 12-08.148; the
// learner: "only separate button instead of double tap"): the confirm is the Send button, under
// the list and in the box, two steps as the learner chose (decision 8, 2026-12-07).
// Beside Send: "Not sure" (sent with the pick, the tutor sees it: #217) and "I don't know", which
// is a skip, not a wrong answer (#224; the app's own, unless the tutor wrote such an option).
// What is written in the answer box goes with the pick as the why. The pick goes as an ordinary
// answer, "b) the option's words", with `choice` beside it, so the tutor, threads, held replies and
// the review queue read it as any answer; with the tutor's key (`post --key`) the server grades it
// at once (app/store.js choiceGrade) and the cards say right and wrong.
// Words typed in the box on an open choice question ask first whether they are the answer
// (sendIt, choiceAsking): a remark about the question before went in as the answer to the next one
// twice in an evening, and a pick sent with "clarify please…" was graded before the clarification
// came (#222, #223). A choice never traps: an answer in words is one tap more.
const picks = new Map();   // question id -> the letters picked, not sent yet
const idks = new Set();    // questions whose "I don't know" is picked, not sent yet
const unsures = new Set(); // questions whose pick is marked "not sure"
// A pick not sent yet outlives the page (#237): after "Ask first" it waits while the tutor answers
// the words, minutes at times, and a reload (new UI code reloads an idle page) or a phone dropping
// the tab lost it. Kept per topic in localStorage, as the drafts are (and on the server with them: drafts.js), saved on every change
// (choicesChanged), and dropped once its question is no longer open: answered, withdrawn, or
// replaced by the tutor's next question (prunePicks, on every new entry).
let picksOf = null;   // the topic the three above hold
export function forgetPicks() { picksOf = null; }   // (read again at the next look: another machine's came in)
const picksKey = slug => `picks:${slug}`;
export function loadPicks() {
  loadForms(app.topic?.slug);
  if (picksOf === app.topic?.slug) return;
  picksOf = app.topic?.slug || null;
  picks.clear(); idks.clear(); unsures.clear();
  if (!picksOf) return;
  for (const [qid, v] of Object.entries(store.get(picksKey(picksOf), {}) || {})) {
    if (Array.isArray(v?.c) && v.c.length) picks.set(qid, v.c.map(String));
    if (v?.idk) idks.add(qid);
    if (v?.unsure) unsures.add(qid);
  }
  prunePicks();
}
function savePicks() {
  if (!picksOf || picksOf !== app.topic?.slug) return;
  const o = {};
  for (const qid of new Set([...picks.keys(), ...idks, ...unsures])) o[qid] = { ...(picks.get(qid)?.length ? { c: picks.get(qid) } : {}), ...(idks.has(qid) ? { idk: true } : {}), ...(unsures.has(qid) ? { unsure: true } : {}) };
  if (Object.keys(o).length) store.set(picksKey(picksOf), o); else store.del(picksKey(picksOf));
}
// a question still open somewhere (either thread, the review queue), not answered by a pick. One this
// page doesn't have yet, or holds back (another machine shows it already), isn't closed: a pick made there must not be dropped from here
const stillOpen = qid => { const d = app.d, q = d.byId.get(qid); return !q || q._held || !d.withdrawn?.has(qid) && !choiceAnswer(qid) && (d.pending?.id === qid || [d.pendingBy?.a, d.pendingBy?.b].some(q => q?.id === qid) || (d.queue || []).some(q => q.id === qid)); };
export function prunePicks() {
  for (const qid of formDrafts()) if (!stillOpen(qid)) dropForm(qid);
  const gone = [...new Set([...picks.keys(), ...idks, ...unsures])].filter(qid => !stillOpen(qid));
  for (const qid of gone) unpick(qid);
  if (gone.length) savePicks();
  return gone.length > 0;
}
// the learner's last answer by picking (or "I don't know"), per question (null: none)
function choiceAnswer(qid) {
  const d = app.d;
  if (!d._choiceAns) { d._choiceAns = new Map(); for (const e of app.topic.journal) if (e.role === 'user' && e.kind === 'answer' && e.replyTo && (Array.isArray(e.choice) || e.idk || e.form)) d._choiceAns.set(e.replyTo, e); }
  return d._choiceAns.get(qid) || null;
}
// the open question a pick goes to: one the box can answer now, not withdrawn, not answered by a pick
export const pickable = qid => !RO && boxQs().some(q => q.id === qid) && !app.d.withdrawn?.has(qid) && !choiceAnswer(qid);
// (a question whose answer is made in its message, picked or in another form: the box says it in one line)
export const madeAbove = q => !!choiceOf(q.text) || !!answerForm(q);
const FORM_ON = { live: qid => pickable(qid), sent: qid => { const a = choiceAnswer(qid); return a?.form ? a : null; }, question: qid => app.d.byId.get(qid),
  // (the box goes to another question only by the learner's own act: a form that finished loading took it
  // there after a reload, with the words written for the question it was on)
  changed(qid, { later = false } = {}) { if (!pickable(qid)) return; if (curPending()?.id !== qid) pickQuestion(qid, false); else if (!later) drawComposer(true); },
  // (taken back: it never brings the box here, and a box it had brought goes back to the question its words were written for)
  cleared(qid) {
    if (curPending()?.id !== qid) return;
    const wrote = store.get(wordsKey(), null), words = composer?.querySelector('textarea#answerBox')?.value.trim();
    if (words && wrote && wrote !== qid && pickable(wrote)) pickQuestion(wrote, false); else drawComposer(true);
  },
  redraw(qid) { if (curPending()?.id === qid) drawComposer(true); }, send: qid => sendChoice(qid) };
export const unpick = qid => { dropForm(qid); picks.delete(qid); idks.delete(qid); unsures.delete(qid); };
// (a phone: a press on Send and its neighbours leaves the focus in the answer box, as the box's
// Send does, so the keyboard doesn't drop and move the button away between the press and the click)
export const keepKeys = { onmousedown: ev => { if (phoneLayout()) ev.preventDefault(); }, onpointerdown: ev => { if (phoneLayout()) ev.preventDefault(); } };
// Draw the state of every option list under root: live (the open question, in the conversation or
// above the box), answered (the picks, and right/wrong when the app graded them), or inert.
// (boxQ: root is the question above the answer box, for that question)
export function wireChoices(root, boxQ = null) {
  loadPicks();
  if (!boxQ) wireForms(root, FORM_ON);
  for (const el of root ? root.querySelectorAll('.choices') : []) {
    const art = el.closest('article.msg'), boxq = boxQ || el.closest('.box-q')?.dataset.q || null;
    const qid = boxq || art?.dataset.id;
    const q = qid && app.d.byId.get(qid);
    if (!q) continue;
    const a = choiceAnswer(qid), g = a && app.d.grades.get(a.id), key = Array.isArray(g?.right) ? g.right : null;
    const own = choiceOf(q.text)?.idk || null;   // (an option of the question's own that says "I don't know")
    // (the side panel's copy is never live: only the conversation's, with its id, and the box's)
    const live = !a && (!!boxq || !!art?.id) && pickable(qid);
    const mine = picks.get(qid) || [], idk = live && idks.has(qid);
    el.classList.toggle('live', live);
    el.classList.toggle('answered', !!a);
    el.dataset.q = qid;
    for (const b of el.querySelectorAll('.choice')) {
      const c = b.dataset.c, picked = !!a && (a.choice || []).includes(c), dunno = c === own;
      b.disabled = !live;
      b.classList.toggle('idk', dunno);
      b.classList.toggle('on', live && mine.includes(c));
      b.setAttribute('aria-pressed', String(live ? mine.includes(c) : picked));
      b.classList.toggle('picked', picked);
      b.classList.toggle('right', !!key && key.includes(c));
      b.classList.toggle('wrong', !!key && picked && !dunno && !key.includes(c));
      b.querySelector('.choice-mark')?.remove();
      const mark = picked ? (key && !dunno ? (key.includes(c) ? t('✓ your pick') : t('✗ your pick')) : t('your pick')) : key?.includes(c) ? t('✓ right') : '';
      if (mark) b.append(h('span', { class: 'choice-mark', text: mark }));
    }
    el.querySelector(':scope > .choice-go')?.remove();
    el.querySelector(':scope > .choice-said')?.remove();
    // answered "I don't know" with the app's own button: said under the list, where a pick would show
    if (a?.idk) el.append(h('div', { class: 'choice-said', text: t('You said: I don’t know') }));
    if (!live) continue;
    // under the list: Send (in the conversation; above the box, the box's own Send does it), "Not
    // sure" for a pick, and "I don't know" (unless an option says it)
    const multi = el.classList.contains('multi'), letters = mine.length > 0 && !idk;
    const toggle = (cls, on, label, title) => h('button', { type: 'button', class: `btn btn-small ${cls}` + (on ? ' on' : ''), 'aria-pressed': String(on), title, ...keepKeys }, label);
    el.append(h('div', { class: 'choice-go' },
      boxq ? null : h('button', { type: 'button', class: 'btn btn-primary choice-send', disabled: !letters && !idk, title: t('Send your pick as your answer, with what is in the answer box as your why'), ...keepKeys },
        idk ? t('Send: I don’t know') : letters ? t('Send {pick}', { pick: mine.join(', ') }) : t('Send')),
      h('span', { class: 'choice-more' },
        toggle('choice-unsure', unsures.has(qid), t('Not sure'), t('Send the pick marked “not sure”: the tutor sees it')),
        own ? null : toggle('choice-idk', idk, t('I don’t know'), t('Say you don’t know: recorded as a skip, not a wrong answer, and the right option is shown'))),
      boxq ? null : h('span', { class: 'choice-hint', text: multi ? t('Pick all that apply, then Send.') : (matchMedia('(pointer: coarse)').matches ? t('Tap one, then Send.') : t('Pick one, then Send.')) })));
  }
}
export function choicesChanged() {
  savePicks();
  wireChoices(thread);
  drawComposer(true);   // (the box's copy of the list, its Send label, its hint and the pick line say the pick)
}
// (a phone, the answer box focused: a press on an option leaves the focus there too, keepKeys. The
// focus leaving brought the views' row back above the conversation, which moved the card down under
// the finger between the press and the click, and the click went to no option at all)
for (const type of ['mousedown', 'pointerdown']) document.addEventListener(type, ev => { if (phoneLayout() && ev.target.closest?.('.choices.live .choice')) ev.preventDefault(); });
// a tap on an option, on Send, "Not sure" or "I don't know", wherever the list is drawn
document.addEventListener('click', ev => {
  const b = ev.target.closest?.('.choices.live .choice, .choices.live .choice-send, .choices.live .choice-unsure, .choices.live .choice-idk');
  if (!b || b.disabled) return;
  const el = b.closest('.choices'), qid = el.dataset.q;
  if (!qid || !pickable(qid)) return;
  ev.preventDefault();
  loadPicks();
  if (b.classList.contains('choice-send')) { sendChoice(qid); return; }
  if (b.classList.contains('choice-unsure')) {
    // (marked before a pick, it waits for one)
    if (unsures.has(qid)) unsures.delete(qid); else { unsures.add(qid); idks.delete(qid); }
  } else if (b.classList.contains('choice-idk')) {
    if (idks.has(qid)) idks.delete(qid); else { idks.add(qid); picks.delete(qid); unsures.delete(qid); }
  } else {
    // a pick; a second tap on the picked card leaves it picked (it used to send: #215)
    const c = b.dataset.c, mine = picks.get(qid) || [];
    idks.delete(qid);
    picks.set(qid, el.classList.contains('multi') ? (mine.includes(c) ? mine.filter(x => x !== c) : [...mine, c].sort()) : [c]);
    if (!picks.get(qid).length) picks.delete(qid);
  }
  // the box answers the question picked in (the learner's own act, as "Answer this")
  if (curPending()?.id !== qid && boxQs().some(q => q.id === qid)) pickQuestion(qid, false);
  choicesChanged();
});
// The pick as an answer: { text, extra, label } for the question, or null when nothing is picked.
// extra goes with the text to the server: { choice } (and unsure), or { idk }.
export function pickedAnswer(qid) {
  loadPicks();
  const q = app.d.byId.get(qid);
  if (!q) return null;
  const made = formedAnswer(q);
  if (made) return made;
  if (idks.has(qid)) return { text: t('I don’t know'), extra: { idk: true }, label: t('I don’t know') };
  const mine = picks.get(qid), c = mine?.length ? choiceOf(q.text) : null;
  if (!c) return null;
  const unsure = unsures.has(qid);
  // (the doubt in the words too, so every reader of the text sees it: wait, show, the conversation)
  return { text: choiceText(c, mine) + (unsure ? '\n\n' + t('(not sure)') : ''), extra: { choice: mine.slice(), ...(unsure ? { unsure: true } : {}) }, label: mine.join(', ') };
}
// Send a pick: through the answer box when it shows this question (what is written there goes
// with it, as the why, and the files attached); else on its own (a hidden box's draft stays put)
async function sendChoice(qid) {
  const ta = composer?.querySelector('textarea#answerBox');
  if (ta?._c && curPending()?.id === qid) { await ta._c.send(); return; }
  await formReady(app.d.byId.get(qid));
  const p = pickedAnswer(qid);
  if (!p) return;
  if (await doSend('answer', p.text, { replyTo: qid, ...p.extra }, null, 'choice')) { unpick(qid); choicesChanged(); }
}
