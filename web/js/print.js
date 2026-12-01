// Printing: the page on screen (the wiki's Cheat sheet, any page), or one picture alone.
// The look is web/print.css; this is the little that CSS can't do. No second copy of anything is
// kept for paper: what prints is the page itself, as it stands.
import { h } from '../viz/core.js';
import { icon } from './icons.js';

// Folded text (<details>) is printed open, and folded again afterwards. For any print, the
// browser's own Ctrl+P included.
let opened = [], solo = null;
window.addEventListener('beforeprint', () => {
  for (const d of document.querySelectorAll('details:not([open])')) { d.open = true; opened.push(d); }
});
window.addEventListener('afterprint', () => {
  for (const d of opened) d.open = false;
  opened = [];
  solo?.remove(); solo = null;
  document.documentElement.classList.remove('print-solo-on');
});

export function printPage() { window.print(); }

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
  solo = h('div', { class: 'print-solo md' }, copy);
  document.body.append(solo);
  document.documentElement.classList.add('print-solo-on');
  window.print();
}

export const printButton = (label, title, onclick, cls = '') =>
  h('button', { type: 'button', class: 'btn btn-small ' + cls, title, onclick }, icon('print'), label);
