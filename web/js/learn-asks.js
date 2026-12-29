// The buttons that ask the tutor, here and in the other views (tutorButton), and the small panel that
// asks once more before it sends. Its state: that panel (askPop).
import { h } from './util.js';
import { icon, tutorMark } from './icons.js';
import { app } from './app.js';
import { RO } from './readonly.js';
import { t } from './i18n.js';
import { quickAction } from './learn-send.js';

// A control that sends something to the tutor says so before it is pressed: the spark (icons.js
// tutorMark) after its words. The learner pressed "Recap this chapter" in the Notebook while only
// looking around, and a request went out: "there needs to be UX convention for when button
// triggers LLM query vs just taking me somewhere" (#246; docs/design.md, "A button that asks the
// tutor says so"). Where a press is mostly a look around (the Notebook, the map, the side panel,
// the sidebar), it asks once more in a small popover that says what goes to the tutor; confirm:
// false where the press already is a decision (a popover about it, the bar over the box).
// Buttons that only put words in the box (Explain this, Ask about this) send nothing: no mark.
// (before: what to do just before it is sent, as closing the popover it is in)
export function tutorButton({ class: cls = 'btn btn-small', icon: ic = null, label, title = '', text, confirm = true, id = null, before = null }) {
  const b = h('button', { type: 'button', class: cls + ' writes asks-tutor', ...(id ? { id } : {}), title: (title ? title + ' · ' : '') + t('Sends a message to the tutor'),
    onclick: () => { if (confirm) askConfirm(b, text, label, title); else { before?.(); quickAction(text); } } },
    ic ? icon(ic) : null, label, tutorMark());
  return b;
}
let askPop = null;
function closeAskPop() {
  if (!askPop) return;
  askPop.remove(); askPop = null;
  document.removeEventListener('mousedown', outsideAskPop, true);
}
const outsideAskPop = ev => { if (askPop && !askPop.contains(ev.target) && !askPop._from.contains(ev.target)) closeAskPop(); };
// (Esc closes this popover and nothing else: not the side panel under it, not the input)
window.addEventListener('keydown', e => { if (e.key === 'Escape' && askPop) { e.stopImmediatePropagation(); e.preventDefault(); closeAskPop(); } }, true);
// (and with a Back: on a phone the panel it was opened from is an overlay a Back closes without
// changing the hash, and the confirm stayed over the conversation, its "Ask the tutor" still live)
window.addEventListener('hashchange', () => closeAskPop());
window.addEventListener('popstate', () => closeAskPop());
function askConfirm(from, text, label, what) {
  if (RO) return;
  if (askPop?._from === from) { closeAskPop(); return; }
  closeAskPop();
  const go = h('button', { type: 'button', class: 'btn btn-small btn-ask', id: 'askGo', onclick: () => { closeAskPop(); quickAction(text); } }, tutorMark(), t('Ask the tutor'));
  askPop = h('div', { class: 'popover ask-pop', role: 'dialog', 'aria-label': t('Ask the tutor?') },
    h('div', { class: 'pop-b' },
      h('p', { class: 'pop-desc' }, h('b', { text: label }), what ? h('br') : null, what || null),
      h('p', { class: 'pop-hint', text: app.view === 'learn' ? t('This sends a message to the tutor; it answers in the conversation.') : t('This sends a message to the tutor; it answers in the conversation, which opens.') })),
    h('div', { class: 'pop-f' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn btn-small', id: 'askCancel', onclick: closeAskPop }, t('Cancel')), go));
  askPop._from = from;
  document.body.append(askPop);
  const r = from.getBoundingClientRect(), w = Math.min(320, innerWidth - 16);
  askPop.style.width = w + 'px';
  askPop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  if (r.top > innerHeight / 2) askPop.style.bottom = innerHeight - r.top + 6 + 'px'; else askPop.style.top = r.bottom + 6 + 'px';
  document.addEventListener('mousedown', outsideAskPop, true);
  go.focus();
}
