// Answer forms in the browser (forms.js has the idea and the half shared with the server): what
// draws them, keeps what the learner has made and not sent yet, and turns it into the answer.
// learn.js calls it where it calls the choice cards' code; a new form is one registered object:
//
//   registerAnswerForm('molecule', {
//     mount(el, ctx) -> { sync?(), off?() } | nothing
//         Draw it into el (empty, where the [answer: …] line stands). ctx: q (the question's
//         message), arg (what the tutor wrote after the form's name), art (the message's element),
//         live (it can be answered now; else show `value`, the answer sent, inert, or nothing),
//         value (the draft, or the answer sent; null: none), change(value | null) on every change,
//         send(). sync(value): the draft changed elsewhere (taken back in the box). off(): taken away.
//     text(value, q)      the answer in words or markup: what is sent, what the tutor and every reader of the journal read
//     hint(value)         a line beside Send ('' none)
//     echo?(el, value, q) what the learner's own message shows above that text (a picture with their mark)
//   });
//
// `value` is any small JSON (forms.js VALUE_MAX). Send, "Take it back", the draft that outlives a
// reload and the box's "Your answer:" line are the same for every form and are here.
import { h, store } from './util.js';
import { t } from './i18n.js';
import { md } from './md.js';
import { formOf } from './forms.js';

const forms = new Map();
export function registerAnswerForm(type, form) { forms.set(type, form); }
// the question's form, when there is one here that can draw it (else the text box alone answers it)
export const answerForm = q => { const f = q && formOf(q.text); return f && forms.has(f.type) ? { ...f, F: forms.get(f.type) } : null; };

// ---- what is made and not sent, per topic, in localStorage as the text drafts are
let slug = null, drafts = {};
const keyOf = s => `forms:${s}`;
export function loadForms(s) { if (s !== slug) { slug = s || null; drafts = slug ? store.get(keyOf(slug), {}) || {} : {}; } }
function save() { if (!slug) return; if (Object.keys(drafts).length) store.set(keyOf(slug), drafts); else try { localStorage.removeItem('learn:' + keyOf(slug)); } catch {} }
export const formDrafts = () => Object.keys(drafts);
export function dropForm(qid) { if (!(qid in drafts)) return; delete drafts[qid]; save(); }
const draftOf = (q, type) => (drafts[q.id]?.type === type ? drafts[q.id].value : null);

// The draft as an answer, as learn.js pickedAnswer has a pick: { text, extra, label, html }, or null
export function formedAnswer(q) {
  const f = answerForm(q), value = f && draftOf(q, f.type);
  if (value == null) return null;
  const text = f.F.text(value, q);
  return { text, extra: { form: { type: f.type, value } }, form: true, label: '', html: md(text) };
}

// Draw the state of every form under root. on: { live(qid), sent(qid) -> the answer entry | null,
// question(qid), changed(qid), send(qid) }. Called often (every arrival): a form whose state is the
// same is left alone, with the focus and the caret in it.
export function wireForms(root, on) {
  for (const el of root ? root.querySelectorAll('.answer-form') : []) {
    const art = el.closest('article.msg'), qid = art?.id && art.dataset.id, q = qid && on.question(qid), f = answerForm(q);
    if (!f) continue;   // (the side panel's copy, a wiki page: the question alone)
    const a = on.sent(qid), live = !a && on.live(qid), state = live ? 'live' : a ? 'sent:' + a.id : 'idle';
    const value = live ? draftOf(q, f.type) : a?.form?.type === f.type ? a.form.value : null;
    if (el._form?.state === state) {
      if (live && JSON.stringify(value) !== el._form.last) { el._form.last = JSON.stringify(value); el._form.api?.sync?.(value); el._form.row(); }
      continue;
    }
    clearTimeout(el._form?.wait); el._form?.api?.off?.();
    el.classList.toggle('live', live);
    const body = h('div', { class: 'af-body' });
    el.replaceChildren(body);
    const st = el._form = { state, last: JSON.stringify(value), api: null, row() {} };
    const ctx = { q, arg: f.arg, art, live, value,
      // later: typed into, so the box is drawn again when the typing pauses (the draft is kept at once: a send takes it whole)
      change(v, { later = false } = {}) {
        if (v == null) delete drafts[qid]; else drafts[qid] = { type: f.type, value: v };
        st.last = JSON.stringify(v ?? null); save(); st.row();
        clearTimeout(st.wait); st.wait = setTimeout(() => on.changed(qid), later ? 250 : 0);
      },
      // what the box says about the draft is drawn again (a form that needed a moment to load)
      redraw() { on.changed(qid); }, send: () => { if (draftOf(q, f.type) != null) on.send(qid); } };
    if (live) {
      const send = h('button', { type: 'button', class: 'btn btn-primary choice-send', title: t('Send this as your answer, with what is in the answer box beside it'), onclick: ctx.send }, t('Send'));
      const clear = h('button', { type: 'button', class: 'btn btn-small af-clear', onclick: () => { ctx.change(null); st.api?.sync?.(null); } }, t('Take it back'));
      const hint = h('span', { class: 'choice-hint', role: 'status' });
      // (a phone: a press leaves the focus where it was, so the keyboard doesn't drop and move the button away)
      send.addEventListener('pointerdown', ev => ev.preventDefault()); send.addEventListener('mousedown', ev => ev.preventDefault());
      st.row = () => { const v = draftOf(q, f.type); send.disabled = v == null; clear.hidden = v == null; const s = f.F.hint?.(v, q) || ''; if (hint.textContent !== s) hint.textContent = s; };
      el.append(h('div', { class: 'choice-go af-go' }, send, clear, hint));
    }
    try { st.api = f.F.mount(body, ctx) || null; } catch (e) { console.error(`answer form ${f.type}:`, e); el.replaceChildren(); el.classList.remove('live'); }
    st.row();
  }
}
// the learner's own message: what their form shows, above its words
export function echoForm(body, e, q) {
  const F = e.form && forms.get(e.form.type);
  if (!F?.echo || !q) return;
  const el = h('div', { class: 'af-echo' });
  try { F.echo(el, e.form.value, q); body.prepend(el); } catch (err) { console.error(`answer form ${e.form.type}:`, err); }
}
