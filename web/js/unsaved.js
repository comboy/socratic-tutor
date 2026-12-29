// May the page reload itself now (into new code, app.js) without losing something typed? The text boxes
// save every key in localStorage (store.set of a draft), so a reload brings them back; but the store can be
// full, a box can save later or nowhere (a word looked up in a popover), and a file can be on its way. So
// nothing is assumed of a box: what was typed in this page, still stands in it and is found nowhere in
// the store holds the reload, in a hidden tab too. The learner's trust in the box is worth more than a
// page that is a few hours old (docs/design.md, "While the learner is typing"); the button is there.
// (Search and filter fields, type=search, are left out: losing a filter costs nothing, and one left filled would hold it for days.)
import { uploading } from './attach.js';

const TEXT = 'textarea, input:not([type]), input[type="text"], input[type="email"], input[type="url"], input[type="tel"], [contenteditable=""], [contenteditable="true"]';
const typed = new Set();   // the boxes typed in since the page opened and not seen saved
let look = null;
// (seen saved soon after a key, it is out of the list: text later sent or saved on the server is in no draft any more)
addEventListener('input', e => { if (!e.isTrusted || !e.target.matches?.(TEXT)) return; typed.add(e.target); clearTimeout(look); look = setTimeout(unsaved, 500); }, true);

const valueOf = el => (el.value ?? el.textContent ?? '');
function stored(value) {
  const s = JSON.stringify(value);
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('learn:') && localStorage.getItem(k).includes(s)) return true; } } catch {}
  return false;
}
export function unsaved() {
  for (const el of typed) if (!el.isConnected || !valueOf(el).trim() || stored(valueOf(el))) typed.delete(el);
  return typed.size > 0 || uploading();
}
// the box they are in has text: ninety seconds without a key is thinking. The words would survive a reload,
// the caret and the thought may not (#308: runs go on beside lessons)
export const writing = () => { const el = document.activeElement; return !document.hidden && !!el?.matches(TEXT) && !!valueOf(el).trim(); };
