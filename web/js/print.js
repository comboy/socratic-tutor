// Printing: the page on screen (the Notebook's Cheat sheet, any wiki page), or one picture alone.
// The look is web/print.css; this is the little that CSS can't do. No second copy of anything is
// kept for paper: what prints is the page itself, as it stands.
import { h } from '../viz/core.js';
import { icon } from './icons.js';

// Folded text (<details>) is printed open, and folded again afterwards. For any print, the
// browser's own Ctrl+P included. Not the rest of a drawing's "what is simplified" note: opened on
// every drawing it made most of a printed cheat sheet small print (2026-12-24); a picture printed
// alone still has it (printFigure).
let opened = [], solo = null, only = null;
window.addEventListener('beforeprint', () => {
  for (const d of document.querySelectorAll('details:not([open])')) {
    if (d.closest('.visual-note')) continue;
    d.open = true; opened.push(d); }
});
window.addEventListener('afterprint', () => {
  for (const d of opened) d.open = false;
  opened = [];
  solo?.remove(); solo = null;
  document.documentElement.classList.remove('print-solo-on');
  only?.classList.remove('print-only'); only = null;
  document.documentElement.classList.remove('print-only-on');
});

export function printPage() { window.print(); }
// One part of the page alone (the cheat sheet's archive, which the page's own print leaves out:
// `.print-on-request` in web/print.css): the rest of the page is off the paper for this print.
export function printOnly(el) {
  only?.classList.remove('print-only');
  only = el; el.classList.add('print-only');
  document.documentElement.classList.add('print-only-on');
  window.print();
}

// One picture alone, on one sheet: a copy of it as it stands now (the step on screen, its title,
// legend, caption and note), set beside the app for the print and taken away after it. A copy, so
// that nothing on screen moves or restarts.
export function printFigure(box) {
  solo?.remove();
  const copy = box.cloneNode(true);
  // (a canvas is copied empty: paint what the original shows)
  const from = box.querySelectorAll('canvas'), to = copy.querySelectorAll('canvas');
  to.forEach((c, i) => { try { c.getContext('2d').drawImage(from[i], 0, 0); } catch {} });
  for (const d of copy.querySelectorAll('details')) d.open = true;
  ownIds(copy);
  solo =h('div', { class: 'print-solo md' }, copy);
  document.body.append(solo);
  document.documentElement.classList.add('print-solo-on');
  window.print();
}

// The copy's ids made its own. A drawing's arrowheads, gradients and clip paths are found by id
// (url(#…), href="#…"), and a copy with the same ids points at the original's: the first in the
// document, which is under display:none while the copy prints, and Chrome then draws nothing
// (checked 2026-12-04: no arrowhead, no gradient on paper). So every id in the copy gets a suffix,
// and every reference to one of them inside the copy follows it.
const REF_ATTRS = ['style', 'fill', 'stroke', 'filter', 'clip-path', 'mask', 'marker-start', 'marker-mid', 'marker-end', 'href', 'xlink:href'];
export function ownIds(root, suffix = '-print') {
  const ids = new Map();
  for (const el of [root, ...root.querySelectorAll('[id]')]) if (el.id) { ids.set(el.id, el.id + suffix); el.id += suffix; }
  if (!ids.size) return;
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(url\\(\\s*['"]?#|^#)(${[...ids.keys()].map(esc).join('|')})(?=['"]?\\s*\\)|$)`, 'g');
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const a of REF_ATTRS) {
      const v = el.getAttribute(a);
      if (v && v.includes('#')) { const w = v.replace(re, (_, pre, id) => pre + ids.get(id)); if (w !== v) el.setAttribute(a, w); }
    }
  }
}

export const printButton =(label, title, onclick, cls = '') =>
  h('button', { type: 'button', class: 'btn btn-small ' + cls, title, onclick }, icon('print'), label);
