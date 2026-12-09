// A drawing on the whole screen of a phone: a prepared visual (visual.js) or a `viz js` drawing in a
// message (core.js).
//
// On a phone a drawing is drawn at the column's width: a 760-wide picture at about 0.4, its 12 px
// labels at 5 to 8 px (#194, #197). There is no size that suits every picture in 340 px (each was
// composed for about 760), so the phone shows the whole of it in the column, and "Full screen" puts
// the same live picture (its steps, controls and state; nothing is drawn again) over the screen at
// its own size: whole with the phone turned sideways, scrolled sideways inside itself held upright.
// It closes as the side panels do: its button, Esc, and the phone's Back (a history entry of its
// own, `vizBig`, so a glossary card opened from a label inside it closes first).
// vizBig counts the pictures open full screen under that entry and the box keeps its own number
// (data-big-at): a picture full screen in the side panel over one in the conversation is a second,
// and Back takes down the top one only. app.js reads the same two (its popstate: a Back that closes
// a picture leaves the panel under it; a window widened past a phone's width takes the entries back;
// go() takes them back before going somewhere else).
//
// What holds a picture may be drawn again while it is full screen (the conversation when the
// tutor's tags or pictures change, the side panel when a topic file does: #196). The picture stays:
// the live box is put back where its new copy stood (the same drawing at the same place in the same
// message). When there is no such copy (the message or page is gone), it closes and its history
// entry is taken back, so the next Back is a real one, not a press that does nothing.
// (Back over a picture's entry stays in the app when Chrome dropped the one under it: js/back.js)
import { backOver, lessDeep } from '../js/back.js';
import { t } from '../js/i18n.js';

const el = (tag, cls, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const [k, v] of Object.entries(attrs)) if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'html') e.innerHTML = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v);
  e.append(...kids);
  return e;
};
const root = document.documentElement;
const bigDepth = () => history.state?.vizBig || 0;
const bigOnes = () => [...document.querySelectorAll('.viz.viz-big')];

// the full screen button and the head of the full screen view (its caption, a hint, ✕); the CSS
// shows them on a phone only (phone.css)
export const bigButton = box => el('button', 'btn btn-small visual-big-btn', { type: 'button', title: t('The picture on the whole screen, at its own size'), onclick: e => { e.stopPropagation(); bigView(box, true); } }, t('⤢ Full screen'));
export const bigHead = (box, captionHtml = '') => (box.__bigCaption = captionHtml, el('div', 'visual-big-head', {}, el('b', '', { html: captionHtml }), el('span', 'visual-big-hint', { text: t('turn the phone to see it all') }),
  el('button', 'icon-btn', { type: 'button', title: t('Close'), 'aria-label': t('Close the full screen picture'), onclick: e => { e.stopPropagation(); bigView(box, false); } }, '✕')));

export function bigView(box, on) {
  if (on === box.classList.contains('viz-big')) return;
  if (!on && +box.dataset.bigAt === bigDepth()) return void backOver(1, lessDeep('vizBig'));   // (popstate below takes it down)
  if (!on) return takeDown(box);
  const d = bigDepth() + 1;
  box.dataset.bigAt = d; box.classList.add('viz-big'); root.classList.add('viz-big-on');
  history.pushState({ ...(history.state || {}), vizBig: d }, ''); box.scrollTop = 0; box.scrollLeft = 0;
  ownSize(box); wideHint(); open.set(box, placeOf(box)); watch();
}
function takeDown(box) {
  box.classList.remove('viz-big', 'viz-wide'); delete box.dataset.bigAt;
  open.delete(box); watch();
  if (!bigOnes().length) root.classList.remove('viz-big-on');
  if (box.isConnected) box.scrollIntoView({ block: 'nearest' });
}

// A `viz js` drawing's own size: an <svg> with a viewBox drawn narrower than its own width (its
// max-width, its width attribute, else the viewBox's) gets that width in the full screen view
// (phone.css: svg.viz-own). A scene's stage has its own (--sc-w, scene.js).
export function ownWidth(svg) {
  const vb = svg.viewBox?.baseVal;
  if (!vb || !vb.width || svg.closest('.sc-stage')) return 0;
  const mw = /^\s*[\d.]+px\s*$/.test(svg.style.maxWidth) ? parseFloat(svg.style.maxWidth) : 0, wa = /^\s*[\d.]+\s*(px)?\s*$/.test(svg.getAttribute('width') || '') ? parseFloat(svg.getAttribute('width')) : 0;
  return mw || wa || vb.width;
}
const ownSvgs = box => [...box.querySelectorAll('svg')].filter(s => !s.parentElement.closest('svg') && !s.closest('.visual-big-head, button'));
function ownSize(box) {
  for (const s of ownSvgs(box)) { const w = ownWidth(s); if (w) { s.style.setProperty('--own-w', w + 'px'); s.classList.add('viz-own'); } }
}
// shrunk: drawn at under nine tenths of its own size (the button is offered only then, phone.css)
export const shrunk = box => ownSvgs(box).some(s => { const w = ownWidth(s); return w && s.getBoundingClientRect().width < w * 0.9; });

// (held upright, a picture wider than the screen says how to see all of it)
function wideHint() {
  for (const b of bigOnes()) { const st = b.querySelector('.sc-stage') || b; b.classList.toggle('viz-wide', st.scrollWidth > st.clientWidth + 1); }
}
addEventListener('resize', wideHint);

// ---- kept across a redraw of what holds it (#196)
const open = new Map();   // box -> where it stands: { id (its message), area, k (its place among the drawings there), src }
const dead = new Set();   // depths whose picture was drawn away under another one still open
let dropping = 0;         // Backs of our own, taking back the entries of pictures drawn away
function placeOf(box) {
  const m = box.closest('.msg[data-id]'), area = box.closest('#dock') ? '#dock' : box.closest('#center') ? '#center' : 'body';
  const scope = m || document.querySelector(area);
  return { id: m?.dataset.id || null, area, k: [...scope.querySelectorAll('.viz[data-viz]')].indexOf(box), src: box.__vizSrc };
}
let mo = null;
function watch() {
  if (!open.size) { mo?.disconnect(); mo = null; return; }
  if (!mo) { mo = new MutationObserver(redrawn); mo.observe(document.body, { childList: true, subtree: true }); }
}
function redrawn() {
  for (const [b, p] of open) {
    if (b.isConnected) {
      // a `viz js` drawing that draws itself again (on a resize: it is wider now) may take the head
      // with it, and draws its svg anew: the head comes back, the new svg gets its own size
      if (!b.querySelector(':scope > .visual-big-head')) b.prepend(bigHead(b, b.__bigCaption));
      ownSize(b); continue;
    }
    open.delete(b);
    const area = document.querySelector(p.area), scope = p.id ? area?.querySelector(`.msg[data-id="${CSS.escape(p.id)}"]`) : area;
    const copy = scope && p.k >= 0 ? [...scope.querySelectorAll('.viz[data-viz]')][p.k] : null;
    if (copy && copy !== b && !copy.classList.contains('viz-big') && copy.__vizSrc != null && copy.__vizSrc === p.src) { copy.replaceWith(b); open.set(b, placeOf(b)); continue; }
    const at = +b.dataset.bigAt;
    b.classList.remove('viz-big', 'viz-wide'); delete b.dataset.bigAt;
    if (!bigOnes().length) root.classList.remove('viz-big-on');
    dead.add(at);
  }
  settle(); watch();
}
// the entry of a picture drawn away goes as soon as it is the top one
function settle() {
  const d = bigDepth();
  if (d && dead.has(d)) { dead.delete(d); dropping++; backOver(1, lessDeep('vizBig')); }
}
addEventListener('popstate', e => {
  if (dropping) { dropping--; e.vizBigDown = true; }
  for (const b of bigOnes()) if (+b.dataset.bigAt > bigDepth()) { takeDown(b); e.vizBigDown = true; }   // (app.js's listener may come after this one)
  for (const d of [...dead]) if (d > bigDepth()) dead.delete(d);
  if (!bigOnes().length) root.classList.remove('viz-big-on');   // (one drawn again while it was open)
  settle();
});
// app.js: was this Back a picture's (taken down, or the entry of one drawn away)? Whichever listener runs first.
export const bigBack = e => !!e.vizBigDown || dropping > 0 || bigOnes().some(b => +b.dataset.bigAt > bigDepth());
// Esc: the top picture, when nothing covers it (a side panel opened over one in the conversation
// closes first, app.js; one inside the panel is over it)
addEventListener('keydown', e => {
  if (e.key !== 'Escape' || document.querySelector('.popover, .search-overlay, .lightbox')) return;
  const b = bigOnes().sort((x, y) => y.dataset.bigAt - x.dataset.bigAt)[0];
  if (b && (b.closest('#dock') || (!document.body.classList.contains('dock-open') && document.body.classList.contains('left-closed')))) { e.preventDefault(); e.stopPropagation(); bigView(b, false); }
}, true);
