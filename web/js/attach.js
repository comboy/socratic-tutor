// Files attached to a message: a photo of a lab sheet, a page of working, a PDF, a CSV export, any
// file (any type since 2026-12-07: the learner's own system, they said) (feedback #105, the
// learner said yes 2026-12-03, and "it shouldn't impact learning negatively"). So it stays out of
// the way: one small clip button in the box's footer, and a drop or a paste on the box does the
// same; nothing else on screen until a file is there. A file is uploaded the moment it is added
// (app/uploads.js keeps it in the topic's uploads/, on this computer only), shown as a chip above
// the text, and goes with the next message sent from that box. Each box (mode and thread, as the
// drafts) keeps its own files, in the store, so a redraw, a reload or a view change keeps them.
//
// The Learn page (learn-*.js) uses: attachBox(key, slug) when it draws the box, clearAttached(key) once a message
// went, moveAttached(from, to) when a box's draft goes into another, and filesNode(e) under a
// message that has files.
import { h, store } from './util.js';
import { t, ts, LOCALE } from './i18n.js';
import { icon } from './icons.js';
import { asset } from './readonly.js';

// what the app shows by itself, sent as their own type; any other file goes as application/octet-stream
// (app/uploads.js BODY_TYPES) and comes back as a chip that downloads it
const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'];
const MAX = 20 * 1024 * 1024;   // (app/uploads.js MAX_BYTES)
const saved = key => store.get('att:' + key, []);
const save = (key, list) => store.set('att:' + key, list);
// uploads on their way or refused, per box: key -> [{ id, orig, error?, promise }]
const going = new Map();
// a file still on its way (a reload would drop it)
export const uploading = () => [...going.values()].some(l => l.some(x => x.promise));
const trays = new Map();   // key -> the tray on screen now (the box is redrawn often)
const url = (slug, name) => asset(`/uploads/${encodeURIComponent(slug)}/${encodeURIComponent(name)}`);   // (a read-only copy: relative to its page)
// (the decimal point as the UI's language writes it: 1.5 MB, 1,5 MB)
const kb = n => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toLocaleString(LOCALE || 'en', { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false })} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const isPdf = f => f.type === 'application/pdf' || /\.pdf$/.test(f.name || '');
const isImage = f => /^image\//.test(f.type || '') && !/\.bin$/.test(f.name || '');
// the label on a chip: PDF, or the file's extension (CSV, TXT, …)
const label = f => isPdf(f) ? 'PDF' : String(f.name || '').split('.').pop().toUpperCase().slice(0, 5);

function redraw(key, slug) {
  const t = trays.get(key);
  if (!t?.isConnected) return;
  fillTray(t, key, slug);
}
function add(key, slug, file) {
  movedTo.delete(key);   // (a file added here again: this box is in use again)
  const list = going.get(key) || going.set(key, []).get(key);
  const item = { id: Math.random().toString(36).slice(2), orig: file.name || 'file' };
  list.push(item);
  const drop = () => { list.splice(list.indexOf(item), 1); redraw(key, slug); };
  if (file.size > MAX) item.error = t('{size}: the limit is {max} MB', { size: kb(file.size), max: MAX >> 20 });
  if (item.error) { item.drop = drop; redraw(key, slug); return; }
  item.promise = fetch(`/api/upload?topic=${encodeURIComponent(slug)}&name=${encodeURIComponent(item.orig)}`, { method: 'POST', headers: { 'content-type': TYPES.includes(file.type) ? file.type : 'application/octet-stream' }, body: file })
    .then(async r => {
      const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      // (the box's files moved to another box meanwhile, moveAttached: this one goes there too)
      let k = key; for (let i = 0; i < 4 && movedTo.has(k); i++) k = movedTo.get(k);
      save(k, [...saved(k), { name: j.name, type: j.type, size: j.size, ...(j.orig ? { orig: j.orig } : {}) }]);
      attached(k);
      drop(); if (k !== key) redraw(k, slug);
    })
    .catch(e => { item.error = ts(e.message) || t('not uploaded'); item.drop = drop; item.promise = null; redraw(key, slug); });
  redraw(key, slug);
}
function fillTray(tray, key, slug) {
  const done = saved(key), list = going.get(key) || [];
  tray.hidden = !done.length && !list.length;
  // taken out of the box: gone from the computer too (the server keeps one a message names, #157)
  const remove = name => {
    save(key, saved(key).filter(f => f.name !== name)); redraw(key, slug);
    fetch('/api/upload/remove', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: slug, name }) }).catch(() => {});
  };
  tray.replaceChildren(
    ...done.map(f => h('span', { class: 'att-chip', title: t('{name} · {size} · goes with your next message', { name: f.orig || f.name, size: kb(f.size) }) },
      isImage(f) ? h('img', { class: 'att-thumb', src: url(slug, f.name), alt: '' }) : h('span', { class: 'att-pdf' + (isPdf(f) ? '' : ' att-other'), text: label(f) }),
      h('span', { class: 'att-name', text: f.orig || f.name }),
      h('button', { class: 'icon-btn att-x', title: t('Remove it from this message'), onclick: () => remove(f.name) }, icon('close')))),
    ...list.map(it => h('span', { class: 'att-chip' + (it.error ? ' att-err' : ' att-up'), role: it.error ? 'alert' : 'status', title: it.error || t('Uploading…') },
      it.error ? null : h('span', { class: 'dots' }, h('i'), h('i'), h('i')),
      h('span', { class: 'att-name', text: it.error ? t('{name}: not attached ({error})', { name: it.orig, error: it.error }) : it.orig }),
      it.error ? h('button', { class: 'icon-btn att-x', title: t('Dismiss'), onclick: it.drop }, icon('close')) : null)));
}
const wanted = dt => [...(dt?.files || [])];
// Once per box and page: a file it holds that is no longer on the computer (removed in another tab,
// or left unsent long enough for the server's sweep, app/uploads.js) leaves the box and says so,
// rather than the send failing on it.
const checked = new Set();
function verify(key, slug) {
  if (checked.has(key) || !saved(key).length) return;
  checked.add(key);
  for (const f of saved(key)) fetch(url(slug, f.name), { method: 'HEAD' }).then(r => {
    if (r.status !== 404) return;
    save(key, saved(key).filter(x => x.name !== f.name));
    const list = going.get(key) || going.set(key, []).get(key);
    const it = { id: f.name, orig: f.orig || f.name, error: t('no longer on this computer: attach it again') };
    it.drop = () => { list.splice(list.indexOf(it), 1); redraw(key, slug); };
    list.push(it);
    redraw(key, slug);
  }, () => {});
}
// -> { tray, button, wire(box), ready(), list() }
export function attachBox(key, slug) {
  const tray = h('div', { class: 'att-tray', hidden: '' });
  trays.set(key, tray); current = { key, slug, tray };
  fillTray(tray, key, slug);
  verify(key, slug);
  const input = h('input', { type: 'file', multiple: '', hidden: '' });
  input.addEventListener('change', () => { for (const f of input.files) add(key, slug, f); input.value = ''; });
  // (the input beside the button, not in it: its click would reach the button again)
  const button = h('span', { class: 'attach' }, input,
    h('button', { class: 'icon-btn attach-btn', title: t('Attach a file: a photo, a PDF, a CSV, anything (or drop / paste it on the box): it goes with this message, and stays on this computer'), onclick: () => input.click() }, icon('clip')));
  return {
    tray, button,
    // drop and paste on the box: a file is attached, text is left to the box
    // (the box is kept across redraws with its listeners: they read the key of the latest draw)
    wire(box) {
      if (!box) return;
      box._att = { key, slug };
      if (box._attWired) return;
      box._attWired = true;
      box.addEventListener('dragover', ev => { if ([...(ev.dataTransfer?.types || [])].includes('Files')) { ev.preventDefault(); box.classList.add('att-drop'); } });
      box.addEventListener('dragleave', ev => { if (!box.contains(ev.relatedTarget)) box.classList.remove('att-drop'); });
      box.addEventListener('drop', ev => {
        box.classList.remove('att-drop');
        const fs = wanted(ev.dataTransfer);
        if (!fs.length) return;
        ev.preventDefault();
        for (const f of fs) add(box._att.key, box._att.slug, f);
      });
      box.addEventListener('paste', ev => {
        const fs = wanted(ev.clipboardData);
        // (text copied from an office app comes with a picture of itself: the text is what was meant)
        if (!fs.length || [...(ev.clipboardData?.types || [])].some(t => t === 'text/plain' || t === 'text/html')) return;
        ev.preventDefault();
        for (const f of fs) add(box._att.key, box._att.slug, f);
      });
    },
    // every upload of this box has finished (or failed)
    ready: () => Promise.all((going.get(key) || []).map(it => it.promise).filter(Boolean)).then(() => true, () => true),
    list: () => saved(key).map(({ name, orig }) => ({ name, ...(orig ? { orig } : {}) })),
  };
}
// A file dropped anywhere else on the page goes to the box on screen; with no box it is ignored.
// (Not dropped there, the browser would open the file in place of the app.)
let current = null;
const hasFiles = ev => [...(ev.dataTransfer?.types || [])].includes('Files');
document.addEventListener('dragover', ev => { if (hasFiles(ev)) ev.preventDefault(); });
document.addEventListener('drop', ev => {
  if (!hasFiles(ev) || ev.defaultPrevented) return;
  ev.preventDefault();
  if (current?.tray.isConnected) for (const f of wanted(ev.dataTransfer)) add(current.key, current.slug, f);
});
let attached = () => {};
export function onAttached(fn) { attached = fn; }
export function clearAttached(key) { save(key, []); going.delete(key); }
// A box's files go into another box, with its text (learn-drafts.js takeOverDrafts: thread B's box when the
// learner switches to one conversation, an Ask box's into the one box), uploads still on their way too.
const movedTo = new Map();
export function moveAttached(from, to) {
  if (from === to) return;
  const have = saved(from);
  if (going.get(from)?.some(it => it.promise)) movedTo.set(from, to);
  if (!have.length) return;
  const into = saved(to), names = new Set(into.map(f => f.name));
  save(to, [...into, ...have.filter(f => !names.has(f.name))]);
  save(from, []);
}
// under a message: the pictures small (a click shows them large, rich.js), a PDF as a chip that opens
// it, any other file as a chip with its name and size that downloads it (the server serves it as a download)
export function filesNode(e, slug) {
  if (!e.files?.length) return null;
  return h('div', { class: 'md msg-files' }, ...e.files.map(f => isImage(f)
    ? h('img', { class: 'msg-file-img', src: url(slug, f.name), alt: f.orig || f.name, title: `${f.orig || f.name} · ${kb(f.size)}`, loading: 'lazy' })
    : isPdf(f)
      ? h('a', { class: 'att-file', href: url(slug, f.name), target: '_blank', rel: 'noopener', title: t('{name} · {size} · opens in a new tab', { name: f.orig || f.name, size: kb(f.size) }) }, h('span', { class: 'att-pdf', text: 'PDF' }), h('span', { class: 'att-name', text: f.orig || f.name }))
      : h('a', { class: 'att-file', href: url(slug, f.name), download: f.orig || f.name, title: t('{name} · {size} · downloads it', { name: f.orig || f.name, size: kb(f.size) }) },
        h('span', { class: 'att-pdf att-other', text: label(f) }), h('span', { class: 'att-name', text: f.orig || f.name }), h('span', { class: 'att-size', text: kb(f.size) }))));
}
