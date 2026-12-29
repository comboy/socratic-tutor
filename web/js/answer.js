// Answer forms in the browser (forms.js has the idea and the half shared with the server): what
// draws them, keeps what the learner has made and not sent yet, and turns it into the answer.
// learn-picks.js calls it where it calls the choice cards' code; a new form is one registered object:
//
//   registerAnswerForm('molecule', {
//     mount(el, ctx) -> { sync?(), off?() } | nothing
//         Draw it into el (empty, where the [answer: …] line stands). ctx: q (the question's
//         message), arg (what the tutor wrote after the form's name), art (the message's element),
//         live (it can be answered now; else show `value`, the answer sent, inert, or nothing),
//         value (the draft, or the answer sent; null: none), change(value | null) on every change,
//         send(). problem(): why it can't be answered here, for the line beside Send ('': it can). sync(value): the draft changed elsewhere (taken back in the box). off(): taken away.
//     text(value, q)      the answer in words or markup: what is sent, what the tutor and every reader of the journal read
//     hint(value)         a line beside Send ('' none)
//     ready?(value)       a promise when text() has to wait for something to load first (a send waits for it), else null
//     about?(q)           what the answer is about, as a string (the picture pointed at): a draft made on another is dropped,
//                         and a sent answer is not drawn on a picture a correction put there later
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

// ---- what is made and not sent, per topic, in localStorage as the text drafts are (and with them on the server: drafts.js)
let slug = null, drafts = {};
const keyOf = s => `forms:${s}`;
export function loadForms(s) { if (s !== slug) { slug = s || null; drafts = slug ? store.get(keyOf(slug), {}) || {} : {}; } }
function save() { if (!slug) return; if (Object.keys(drafts).length) store.set(keyOf(slug), drafts); else store.del(keyOf(slug)); }
// (brought in from another machine: read again)
export function reloadForms() { const s = slug; slug = null; loadForms(s); }
export const formDrafts = () => Object.keys(drafts);
export function dropForm(qid) { if (!(qid in drafts)) return; delete drafts[qid]; save(); }
const aboutOf = q => answerForm(q)?.F.about?.(q) ?? undefined;
const draftOf = (q, type) => { const d = drafts[q.id]; return d?.type === type && d.about === aboutOf(q) ? d.value : null; };
// the question as it read when this answer was sent (its picture may have been corrected since)
function asAsked(q, a) {
  if (!q.corrected || a.ts >= q.corrected.ts) return q;
  const v = (q.versions || []).filter(v => v.ts <= a.ts).at(-1);
  return v ? { ...q, text: v.text } : q;
}
// a send waits for what the answer's text needs (a no-op when it is there, or there is no draft)
export async function formReady(q) { const f = answerForm(q), v = f && draftOf(q, f.type); if (v != null) await f.F.ready?.(v); }
// A message drawn again (a correction, a grade) while its form has the focus: call before, and the
// result after, with the new element; the focus and the caret are where they were.
export function keepFormFocus(old) {
  const a = document.activeElement;
  if (!a || !old.contains(a)) return () => {};
  const sel = a.closest('.answer-form') ? `.answer-form ${a.tagName.toLowerCase()}` : a.matches('.pt-live') ? '.pt-live' : null;
  if (!sel) return () => {};
  const i = [...old.querySelectorAll(sel)].indexOf(a), caret = a.tagName === 'TEXTAREA' ? [a.selectionStart, a.selectionEnd] : null;
  return fresh => {
    const put = () => { const b = fresh.querySelectorAll(sel)[i]; if (!b) return false; b.focus({ preventScroll: true }); if (caret && document.activeElement === b) b.setSelectionRange(...caret); return document.activeElement === b; };
    if (!put()) setTimeout(() => { if (document.activeElement === document.body) put(); }, 80);   // (a picture's layer has no size yet)
  };
}

// The draft as an answer, as learn-picks.js pickedAnswer has a pick: { text, extra, label, html }, or null
export function formedAnswer(q) {
  const f = answerForm(q), value = f && draftOf(q, f.type);
  if (value == null) return null;
  const text = f.F.text(value, q);
  return { text, extra: { form: { type: f.type, value } }, form: true, label: '', html: md(text) };
}

// Draw the state of every form under root. on: { live(qid), sent(qid) -> the answer entry | null,
// question(qid), changed(qid): made or taken back, so the box answers this question; cleared(qid): taken back; redraw(qid): only
// what the box says of it, if it shows it; send(qid) }. Called often (every arrival): a form whose state is the
// same is left alone, with the focus and the caret in it.
export function wireForms(root, on) {
  for (const el of root ? root.querySelectorAll('.answer-form') : []) {
    const art = el.closest('article.msg'), qid = art?.id && art.dataset.id, q = qid && on.question(qid), f = answerForm(q);
    if (!f) continue;   // (the side panel's copy, a wiki page: the question alone)
    const a = on.sent(qid), live = !a && on.live(qid), state = live ? 'live' : a ? 'sent:' + a.id : 'idle';
    const value = live ? draftOf(q, f.type) : a?.form?.type === f.type && (!f.F.about || f.F.about(asAsked(q, a)) === f.F.about(q)) ? a.form.value : null;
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
      // later: typed into, so the box is drawn again when the typing pauses (the draft is kept at once: a send takes it whole).
      // The box comes to this question with the first letter, never by the timer: they may have gone to another by then.
      change(v, { later = false } = {}) {
        if (v == null) delete drafts[qid]; else drafts[qid] = { type: f.type, value: v, about: aboutOf(q) };
        st.last = JSON.stringify(v ?? null); save(); st.row();
        clearTimeout(st.wait); if (v == null) on.cleared(qid); else on.changed(qid, { later });
        if (later) st.wait = setTimeout(() => on.redraw(qid), 250);
      },
      // what the box says about the draft is drawn again (a form that needed a moment to load)
      // the line beside Send is written again
      row() { st.row(); },
      redraw() { on.redraw(qid); st.row(); }, send: () => { if (draftOf(q, f.type) != null) on.send(qid); } };
    if (live) {
      const send = h('button', { type: 'button', class: 'btn btn-primary choice-send', title: t('Send this as your answer, with what is in the answer box beside it'), onclick: ctx.send }, t('Send'));
      const clear = h('button', { type: 'button', class: 'btn btn-small af-clear', onclick: () => { ctx.change(null); st.api?.sync?.(null); } }, t('Take it back'));
      const hint = h('span', { class: 'choice-hint', role: 'status' });
      // (a phone: a press leaves the focus where it was, so the keyboard doesn't drop and move the button away)
      send.addEventListener('pointerdown', ev => ev.preventDefault()); send.addEventListener('mousedown', ev => ev.preventDefault());
      st.row = () => { const v = draftOf(q, f.type); send.disabled = v == null; clear.hidden = v == null; const s = st.api?.problem?.() || f.F.hint?.(v, q) || ''; if (hint.textContent !== s) hint.textContent = s; };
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
  try { F.echo(el, e.form.value, asAsked(q, e)); body.prepend(el); } catch (err) { console.error(`answer form ${e.form.type}:`, err); }
}
