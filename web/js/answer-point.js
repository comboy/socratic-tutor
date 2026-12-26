// [answer: point]: the learner clicks a place on the picture or drawing above the line. The browser
// knows only where they clicked: what is there (the tutor's named regions, `post --key`) is looked
// up on the server when the answer arrives (forms.js FORMS.point.read) and shown to the tutor alone.
// A drawing's own keyed part under the mark (data-k) goes along, for a drawing that names its parts.
import { h } from './util.js';
import { t } from './i18n.js';
import { rich } from './rich.js';
import { registerAnswerForm } from './answer.js';
import { pointTarget, pictureOf } from './forms.js';

const HOSTS = '.viz:not(.viz-embed), .media-fig, img';   // (forms.js pointTarget finds the same one in the text; an embed, a molecule or the body, is no target)
// the element that holds the picture: the last one above el in the question, else in the message
function hostFor(el, art) {
  const box = el.closest('.callout-body'), above = n => el.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_PRECEDING;
  const own = root => [...(root?.querySelectorAll(HOSTS) || [])].filter(n => above(n) && !n.parentElement.closest('.viz, .media-fig'));
  const n = own(box).at(-1) || own(art).at(-1);
  if (n?.tagName !== 'IMG') return n || null;
  if (n.parentElement.classList.contains('pt-wrap')) return n.parentElement;
  const w = h('span', { class: 'pt-wrap' }); n.replaceWith(w); w.append(n); return w;
}
// the picture itself in it: not its caption, its buttons or their icons
function surfaceOf(host) {
  const stage = host.querySelector('.fig-stage');
  if (stage) return stage;
  const size = n => { const r = n.getBoundingClientRect(); return r.width * r.height; };
  return [...host.querySelectorAll('svg, canvas, img')].filter(n => !n.closest('button, .pt-layer')).sort((a, b) => size(b) - size(a))[0] || null;
}
const pct = v => Math.round(v * 100);
const where = v => ({ x: pct(v.at[0]), y: pct(v.at[1]) });

// where the picture is drawn: an image's white margin (its padding) is not part of it, and the
// regions are fractions of the picture
function pictureRect(s) {
  const r = s.getBoundingClientRect();
  if (s.tagName !== 'IMG' || r.width < 8) return r;
  const c = getComputedStyle(s), px = p => parseFloat(c[p]) || 0, L = px('paddingLeft') + px('borderLeftWidth'), T = px('paddingTop') + px('borderTopWidth');
  return { left: r.left + L, top: r.top + T, width: r.width - L - px('paddingRight') - px('borderRightWidth'), height: r.height - T - px('paddingBottom') - px('borderBottomWidth') };
}

// A layer exactly over the picture, kept there as it loads, resizes or draws itself again
function layerOver(host, layer, onplace = null) {
  const place = () => {
    const s = surfaceOf(host);
    if (layer.parentNode !== host) host.append(layer);
    onplace?.(!!s);
    if (!s) { layer.hidden = true; return; }
    const o = host.getBoundingClientRect(), r = pictureRect(s);
    layer.hidden = r.width < 8 || r.height < 8;
    Object.assign(layer.style, { left: r.left - o.left - host.clientLeft + host.scrollLeft + 'px', top: r.top - o.top - host.clientTop + host.scrollTop + 'px', width: r.width + 'px', height: r.height + 'px' });
    ro.observe(s);
  };
  const ro = new ResizeObserver(place), mo = new MutationObserver(L => { if (L.some(m => !layer.contains(m.target))) place(); });
  host.classList.add('pt-host');
  ro.observe(host); mo.observe(host, { childList: true, subtree: true });
  host.addEventListener('load', place, true);
  place();
  return () => { ro.disconnect(); mo.disconnect(); host.removeEventListener('load', place, true); layer.remove(); host.classList.remove('pt-host'); };
}
const pinAt = v => h('span', { class: 'pt-pin', style: { left: v.at[0] * 100 + '%', top: v.at[1] * 100 + '%' } });
const inert = v => h('span', { class: 'pt-layer', role: 'img', 'aria-label': t('Your mark: {x}% from the left, {y}% from the top', where(v)) }, pinAt(v));

registerAnswerForm('point', {
  about: q => pictureOf(pointTarget(q.text)),
  text: v => t('My mark on the picture: {x}% from the left, {y}% from the top', where(v)),
  hint: v => (v ? t('Your mark: {x}% from the left, {y}% from the top', where(v)) : matchMedia('(pointer: coarse)').matches ? t('Tap the place on the picture, then Send.') : t('Click the place on the picture, then Send.')),
  echo(el, v, q) {
    const src = pointTarget(q.text);
    if (!src) return;
    const d = rich(src, 'pt-echo', { terms: false }), host = d.querySelector('.viz, .media-fig') || d;
    el.append(d);
    layerOver(host, inert(v));
  },
  mount(el, { art, live, value, change, row }) {
    const host = (live || value) && hostFor(el, art);
    const none = () => t('This picture can’t be marked: answer in words in the box below.');
    if (!host) return live ? { problem: none } : null;
    if (!live) return { off: layerOver(host, inert(value)) };
    let now = value;
    const layer = h('button', { type: 'button', class: 'pt-layer pt-live', 'aria-label': t('The picture: click the place you mean. From the keyboard: Enter puts a mark in the middle, the arrow keys move it (Shift: small steps).') });
    const draw = () => layer.replaceChildren(...(now ? [pinAt(now)] : []));
    const set = (x, y) => {
      const c = n => Math.min(1, Math.max(0, n)), r = layer.getBoundingClientRect();
      now = { at: [c(x), c(y)], ratio: r.height / r.width };
      // the drawing's own name for what is under the mark, when it gives its parts keys
      const under = document.elementsFromPoint(r.left + now.at[0] * r.width, r.top + now.at[1] * r.height).find(n => host.contains(n) && !layer.contains(n) && n.closest('[data-k]') && host.contains(n.closest('[data-k]')));
      if (under) now.part = under.closest('[data-k]').getAttribute('data-k');
      draw(); change(now);
    };
    const at = ev => { const r = layer.getBoundingClientRect(); set((ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height); };
    layer.addEventListener('click', ev => { ev.stopPropagation(); if (ev.detail) at(ev); else if (!now) set(.5, .5); });
    layer.addEventListener('keydown', ev => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
      if (!step || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      ev.preventDefault(); ev.stopPropagation();
      const d = ev.shiftKey ? .004 : .02, [x, y] = now?.at || [.5, .5];
      set(x + step[0] * d, y + step[1] * d);
    });
    // the mark dragged (it is under the finger that put it): only from the mark itself, so a swipe over the picture still scrolls
    layer.addEventListener('pointerdown', ev => {
      if (!ev.target.closest('.pt-pin')) return;
      const move = e => { e.preventDefault(); at(e); };
      const up = () => { layer.removeEventListener('pointermove', move); layer.removeEventListener('pointerup', up); layer.removeEventListener('pointercancel', up); };
      try { layer.setPointerCapture(ev.pointerId); } catch {}
      layer.addEventListener('pointermove', move); layer.addEventListener('pointerup', up); layer.addEventListener('pointercancel', up);
    });
    draw();
    // (a drawing with no picture in it, only words and boxes; a prepared visual comes a moment later)
    let found = true;
    const off = layerOver(host, layer, ok => { ok ||= !!host.closest('.viz-visual') && !!window.__vizLoading; if (ok !== found) { found = ok; row(); } });
    return { sync(v) { now = v; draw(); }, off, problem: () => (found ? '' : none()) };
  },
});
