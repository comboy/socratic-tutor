// Rich content: markdown + viz mounting + glossary auto-links + linked highlighting + hover cards.
import { md, vizSpecs, esc, setMedia, setFoundations, refHref } from './md.js';
import { registry, h } from '../viz/index.js';
import { tools as drawTools } from '../viz/scene.js';
import { labelTerms, isControl } from '../viz/terms.js';
import { termMatcher } from './terms.js';
import { markParts } from './parts.js';
import { t } from './i18n.js';
// a touch screen (a phone, a tablet): glossary words carry no href there (see where they are made)
const COARSE = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : { matches: false };

const cfg = { terms: [], matcher: null, resolveTerm: () => null, resolveMsg: () => null, hoverCard: null, onRef: () => {}, blockHref: () => null, legend: [], legendMap: new Map(), skills: [], target: null };
export function configure(o) {
  Object.assign(cfg, o);
  if (o.terms) buildTermIndex(o.terms);
  if (o.tips) { cfg.tipMatcher = o.tips.length ? termMatcher(o.tips) : null; cfg.tipLoose = o.tips.length ? termMatcher(o.tips, { loose: true }) : null; }
  if (o.media) setMedia(o.media.slug, o.media.index);
  if (o.foundations) setFoundations(o.foundations);
  if (o.skills) cfg.skillTree = null;   // (ctx.skills() builds its copy again from the new tree)
  if (o.legend) cfg.legendMap = new Map((o.legend || []).filter(x => x?.key && x.color).map(x => [String(x.key), x.color]));
}

// ---------------------------------------------------------------- render
// Render markdown into el (replacing contents). Returns el.
// skills: the skill ids the text belongs to (a message's, a skill's summary): a glossary form that
// holds only in some chapters (terms.js, `aliases-in:`) links by them. Kept on the element
// (data-skills), so linking it again later (a new term) reads them too; an ancestor's count as well.
export function renderInto(el, src, { terms = true, scope = true, question = false, skills = null } = {}) {
  if (skills?.length) el.dataset.skills = skills.join(' ');
  el.innerHTML = md(src, { question });
  if (scope) el.classList.add('hl-scope');
  finish(el, { terms });
  return el;
}
export function rich(src, cls = '', opts) { const d = document.createElement('div'); d.className = 'md ' + cls; return renderInto(d, src, { scope: false, ...opts }); }

function finish(el, { terms = true } = {}) {
  mountAll(el);
  // (a) (b) (c) in a question become lettered chips (parts.js); before the glossary splits the text
  for (const q of el.querySelectorAll('.callout-question > .callout-body')) markParts(q);
  if (terms) linkTerms(el);
  colorKeys(el.closest('.hl-scope') || el);
}

export function mountAll(root) {
  for (const box of root.querySelectorAll('[data-viz]')) {
    if (box.__mounted) continue;
    box.__mounted = true;
    const spec = vizSpecs.get(box.dataset.viz);
    if (!spec) continue;
    box.__vizSrc = spec.type + '\n' + spec.src;   // (what it draws: a drawing full screen finds its new copy by it when its message is drawn again, viz/big.js)
    const comp = registry[spec.type];
    const ctx = makeCtx(box);
    try {
      if (!comp) throw new Error(`unknown viz type "${spec.type}" (known: ${Object.keys(registry).join(', ')})`);
      const parsed = spec.type === 'js' ? null : new Function(`return (${spec.src}\n)`)();
      comp(box, parsed, ctx, spec.src);
      for (const r of box.__legends || []) if (!r.parentNode) box.append(r);
      if (spec.type === 'js' || spec.type === 'visual') scopeIds(box);   // a visual draws later (it is fetched): the observer follows
      labelTerms(box, labelEnv);   // glossary cards on the drawing's labels (web/viz/terms.js); it follows redraws too
    } catch (e) {
      box.classList.add('viz-error');
      box.append(h('div', { class: 'viz-err-msg', text: `viz ${spec.type}: ${e.message}` }), h('details', {}, h('summary', { text: t('source') }), h('pre', { text: spec.src })));
    }
  }
}

// SVG ids in a hand-written drawing (an arrowhead <marker id="ah">, a gradient) are global to
// the page, so two messages using the same id share one marker: the first one on the page,
// possibly hidden or in another colour. After a `viz js` block draws (and whenever it redraws),
// its marker/gradient/clip/… ids get the viz's own suffix and its url(#…)/href="#…" references
// follow. ctx.uid(name) gives the same scoped id up front, for code that looks one up later.
const DEF_TAGS = new Set(['marker', 'lineargradient', 'radialgradient', 'clippath', 'mask', 'pattern', 'filter', 'symbol']);
const REF_ATTRS = ['marker-start', 'marker-mid', 'marker-end', 'fill', 'stroke', 'clip-path', 'mask', 'filter', 'href', 'xlink:href', 'style'];
const uidOf = (box, name) => `${name}-${box.dataset.viz}`;
function scopeIds(box) {
  const map = box.__ids || (box.__ids = new Map()), suf = '-' + box.dataset.viz;
  const rewrite = () => {
    for (const d of box.querySelectorAll('[id]')) if (DEF_TAGS.has(d.tagName.toLowerCase()) && !d.id.endsWith(suf)) { map.set(d.id, d.id + suf); d.id += suf; }
    if (!map.size) return;
    for (const el of box.querySelectorAll('*')) for (const a of [...el.attributes]) {
      if (!REF_ATTRS.includes(a.name) || !a.value.includes('#')) continue;
      const v = a.value.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g, (all, q, id) => map.has(id) ? `url(#${map.get(id)})` : all)
        .replace(/^#(.+)$/, (all, id) => map.has(id) ? '#' + map.get(id) : all);
      if (v !== a.value) el.setAttribute(a.name, v);
    }
  };
  rewrite();
  if (!box.__idObs) {
    box.__idObs = new MutationObserver(rewrite);
    box.__idObs.observe(box, { subtree: true, childList: true, attributes: true, attributeFilter: [...REF_ATTRS, 'id'] });
  }
}

function makeCtx(box) {
  const scope = () => box.closest('.hl-scope') || box;
  let T = null;
  return {
    d3: window.d3,
    // SVG drawing helpers (web/viz/scene.js): label, name, inlabel, arrow, show, lerp, ease, …
    get tools() { return T || (T = drawTools(this)); },
    h,
    md: (src, cls = '') => { const d = rich(src, cls); return d; },
    inline: s => (s == null ? '' : md(String(s), { inline: true })),
    key: (el, k) => { el.setAttribute('data-k', k); return el; },
    uid: (name = 'id') => uidOf(box, name),
    color: k => keyColor(scope(), k),
    // A thing's name wearing its colour, the way {{text|key}} does in prose (an underline in the
    // key's colour, lit up with everything else tagged with the key): for the HTML parts of a
    // drawing: a control's label, a table header, a caption built by hand. Text: the legend's
    // label when none is given. In SVG: ctx.tools.name (web/viz/scene.js). Why one helper: a name
    // that is coloured in the message and plain inside the drawing makes the learner match them
    // by memory, which is the effort the colours are there to remove.
    name: (k, text) => h('span', { class: 'lk', 'data-k': k, style: { '--kc': keyColor(scope(), k) }, text: text ?? legendEntries([k])[0].label ?? k }),
    nameOf: k => legendEntries([k])[0].label || k,
    // the topic's legend as a row of swatches (all entries, or these keys); each item carries its
    // key, so hovering it lights up the parts of the drawing tagged with ctx.key(el, key)
    // (a legend the drawing never places is appended under it after the drawing runs).
    // An entry may be { key, label }: this drawing's own words for it ("the gate, open")
    legend: keys => { const r = legendRow(keys, scope()); (box.__legends ||= []).push(r); return r; },
    highlight: keys => setPinned(scope(), keys, true),
    // the topic's skill tree as it stands now, with levels (a chapter's: the average of its skills,
    // as the Tree shows it), and its target level: so a drawing of what the learner knows never goes
    // stale (#282). A copy: a drawing may sort or cut it.
    skills: () => structuredClone(skillTree()),
    target: () => cfg.target ?? null,
    // fixed colours for keys in this scope ({ q: 'var(--vq)' }), so a key keeps one colour
    // whatever order the keys appear in (e.g. one colour per vector type)
    fixColors: map => { const s = scope(); s.__fixed = { ...(s.__fixed || {}), ...map }; colorKeys(s); },
    mountAll: el => { mountAll(el); linkTerms(el); colorKeys(scope()); },
    // o.format(number) -> what the value reads as next to the slider ("37 °C", a log stop's "10 µM")
    slider: (label, min, max, value, step, onChange, o = {}) => {
      const shown = v => (typeof o.format === 'function' ? String(o.format(Number(v))) : String(v));
      const out = h('output', { text: shown(value) });
      const inp = h('input', { type: 'range', min, max, step, value });
      inp.addEventListener('input', () => { out.textContent = shown(inp.value); onChange(Number(inp.value)); });
      return h('label', { class: 'slider' }, h('span', { class: 'slider-label', html: md(String(label), { inline: true }) }), inp, out);
    },
  };
}

// The skill tree a drawing reads (ctx.skills()): each skill's id, name, short (its name up to the
// first ": ", the label a crowded drawing has room for), level and needs, with children for a chapter.
// Built once per tree the app configures (topic.json changes reconfigure it), copied per call.
function skillTree() {
  if (cfg.skillTree) return cfg.skillTree;
  const walk = list => (Array.isArray(list) ? list : []).filter(s => s && s.id != null).map(s => {
    const name = String(s.name ?? s.id), kids = walk(s.children);
    const out = { id: String(s.id), name, short: name.split(/:\s/)[0].trim() || name, level: Number(s.level) || 0, needs: (s.needs || []).map(String) };
    if (kids.length) { out.children = kids; out.level = kids.reduce((a, k) => a + k.level, 0) / kids.length; }
    return out;
  });
  return (cfg.skillTree = walk(cfg.skills));
}

// ---------------------------------------------------------------- glossary auto-linking
// Every occurrence of a glossary term (or alias, plural, other capitalisation: terms.js) gets a
// hover card. The first one in a rendered block is underlined clearly, repeats more faintly
// (.term-again), so a term-heavy message doesn't turn into a wall of underlines. Each is a real
// link to the term's wiki page (md.js refHref: a new tab, a middle click), drawn as before.
function buildTermIndex(entries) { cfg.matcher = termMatcher(entries); cfg.looseMatcher = termMatcher(entries, { loose: true }); labelEnv.version++; found.clear(); }
// What web/viz/terms.js needs to put the cards on a drawing's labels. Labels are the author's
// text, so the tutor-text matcher (capitals as written). The answers are kept per string: an
// animation that rewrites a label every frame asks about the same few words again and again.
const found = new Map();
const labelEnv = {
  version: 0, ready: () => !!cfg.matcher,
  find: s => { let r = found.get(s); if (!r) { if (found.size > 400) found.clear(); found.set(s, r = cfg.matcher.find(s)); } return r; },
  legendTerm: k => { const t = (cfg.legend || []).find(x => x?.key === k)?.term; return (t && cfg.matcher.lookup(t)?.term) || null; },
  open: (id, el) => { closeAll(); cfg.onRef('term', id, el); },
};
// Never inside code, formulas, links/buttons, highlight spans, page titles, callout labels and
// <summary> (clickable). Not in viz drawings either, here: an HTML span inside SVG <text> doesn't
// render and a drawing redraws, so its labels get their cards from web/viz/terms.js (below);
// captions and step text are rendered with ctx.md and get their links like any prose.
const SKIP = 'code, pre, a, button, .katex, .term, .tipref, .moreref, .lk, h1, .viz, .mx, .tok, .callout-label, summary, .no-terms, input, textarea, svg';
export function linkTerms(root) {
  if (!cfg.matcher) return;
  // in the learner's own messages capitals don't count (terms.js, "loose")
  const mine = !!root.closest?.('.msg-user');
  const matcher = (mine && cfg.looseMatcher) || cfg.matcher;
  const ctx = { skills: (root.closest?.('[data-skills]')?.dataset.skills || '').split(' ').filter(Boolean) };
  const seen = new Set();
  const textNodes = () => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: n => (n.nodeValue.trim() && !n.parentElement.closest(SKIP) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    const out = []; while (walker.nextNode()) out.push(walker.currentNode);
    return out;
  };
  const nodes = textNodes();
  for (const node of nodes) {
    const text = node.nodeValue;
    const hits = matcher.find(text, ctx);
    if (!hits.length) continue;
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of hits) {
      const id = m.entry.term;
      frag.append(text.slice(last, m.index));
      const s = document.createElement('a');
      s.className = seen.has(id) ? 'term term-again' : 'term';
      // (on a touch screen no href: a long press on a link opens the browser's link menu instead of
      // selecting the word, and "Ask about this" starts from a selection; glossary words are dense,
      // and a new tab from one is a desktop need. Message links keep theirs.)
      if (!COARSE.matches) s.href = refHref('term', id) || '#';
      s.draggable = false; s.tabIndex = -1;   // (out of the Tab order, as the words were: a message has dozens)
      s.dataset.term = id; s.textContent = m.text;
      frag.append(s);
      seen.add(id);
      last = m.end;
    }
    frag.append(text.slice(last));
    node.replaceWith(frag);
  }
  // The topic's hover notes (terms.js topicTips): a phrase a tutor once explained with a tip
  // carries that note wherever it comes up again, with no bookkeeping by the tutor. After the
  // glossary, on the text it left: a term's card wins.
  const tips = (mine && cfg.tipLoose) || cfg.tipMatcher;
  if (tips && !root.closest?.('.no-tips')) for (const node of textNodes()) {
    const text = node.nodeValue, hits = tips.find(text);
    if (!hits.length) continue;
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of hits) {
      frag.append(text.slice(last, m.index));
      frag.append(Object.assign(document.createElement('span'), { className: 'tipref tip-again', textContent: m.text }));
      const sp = frag.lastChild; sp.dataset.tip = m.entry.tip; sp.dataset.from = m.entry.from;
      last = m.end;
    }
    frag.append(text.slice(last));
    node.replaceWith(frag);
  }
  // A coloured highlight ({{lactose|lactose}}) that names a glossary term is that term too: it
  // keeps its colour and gets the hover card. Without this, colouring a word took its card away
  // (the learner noticed at once). The span itself becomes the term, so nothing nests inside it:
  // its own text when that is a term, else the term its legend colour stands for.
  for (const el of root.querySelectorAll('.lk[data-k]:not(.term)')) {
    if (el.parentElement.closest(SKIP) || el.querySelector('.katex')) continue;
    const text = el.textContent.trim();
    const hit = matcher.find(text, ctx).find(m => m.index === 0 && m.end === text.length);
    const key = el.getAttribute('data-k').split(/\s+/)[0];
    const viaLegend = (cfg.legend || []).find(x => x?.key === key)?.term;
    const id = hit ? hit.entry.term : (viaLegend && cfg.resolveTerm(viaLegend) ? viaLegend : null);
    if (id) { el.classList.add('term', 'term-lk'); el.dataset.term = id; }
  }
  // drawings in it: again, for a term added since they drew
  for (const box of root.querySelectorAll?.('.viz[data-viz]') || []) if (box.__vtEnv) labelTerms(box, labelEnv);
}

// ---------------------------------------------------------------- linked highlighting
// A key's colour: a viz's own fixColors, else the topic legend (topic.json "legend": one colour per
// recurring thing, the same in every message and page), else the next of the six highlight colours.
const PALETTE = 6;
function keyColor(scope, k) {
  if (scope.__fixed?.[k]) return scope.__fixed[k];
  if (cfg.legendMap.has(k)) return cfg.legendMap.get(k);
  scope.__colors = scope.__colors || new Map();
  if (!scope.__colors.has(k)) scope.__colors.set(k, scope.__colors.size % PALETTE);
  return `var(--k${scope.__colors.get(k)})`;
}
function colorKeys(scope) {
  for (const el of scope.querySelectorAll('[data-k]')) {
    const k = el.getAttribute('data-k').split(/\s+/)[0];
    if (k) el.style.setProperty('--kc', keyColor(scope, k));
  }
}
const keysOf = el => (el.getAttribute('data-k') || '').split(/\s+/).filter(Boolean);
export function legendEntries(keys) {
  const all = (cfg.legend || []).filter(x => x?.key);
  // (an entry given as { key, label } keeps the key's colour and term and is named as the drawing says)
  return keys ? [].concat(keys).map(k => { const o = k && typeof k === 'object' ? k : { key: k }, e = all.find(x => x.key === o.key) || { key: o.key, label: o.key }; return o.label != null ? { ...e, label: String(o.label) } : e; }) : all;
}
export function legendRow(keys, scope = null) {
  const row = h('div', { class: 'viz-legend' }, ...legendEntries(keys).map(x => h('span', { class: 'vl-item', 'data-k': x.key, title: x.term ? t('{label} (glossary: {term})', { label: x.label || x.key, term: x.term }) : '' },
    h('span', { class: 'vl-sw', style: { background: x.color || (scope ? keyColor(scope, x.key) : 'var(--faint)') } }), h('span', { class: 'vl-label', text: x.label || x.key }))));
  return row;
}
function apply(scope, keys, cls) {
  const set = new Set(keys);
  for (const el of scope.querySelectorAll('[data-k]')) {
    const ks = keysOf(el);
    const hit = ks.find(k => set.has(k));
    el.classList.toggle(cls, !!hit);
    if (hit) el.style.setProperty('--hc', keyColor(scope, hit));
  }
  scope.classList.toggle('has-' + cls, set.size > 0);
}
function setPinned(scope, keys, replace) {
  scope.__pinned = replace ? new Set(keys) : scope.__pinned || new Set();
  apply(scope, [...scope.__pinned], 'pin');
}

document.addEventListener('mouseover', e => {
  const el = e.target.closest?.('[data-k]');
  if (!el) return;
  const scope = el.closest('.hl-scope') || document.body;
  apply(scope, keysOf(el), 'hl');
  el.addEventListener('mouseleave', () => apply(scope, [], 'hl'), { once: true });
});
document.addEventListener('click', e => {
  const el = e.target.closest?.('[data-k]');
  if (!el || e.target.closest('button, input, a')) return;
  const scope = el.closest('.hl-scope') || document.body;
  const ks = keysOf(el);
  const cur = scope.__pinned || new Set();
  const on = ks.some(k => cur.has(k));
  setPinned(scope, on ? [...cur].filter(k => !ks.includes(k)) : [...cur, ...ks], true);
});

// ---------------------------------------------------------------- hover cards
// Cards stack: a link inside card N opens card N+1 and card N stays open.
const cards = [];            // [{ el, for }]
let showT = null, hideT = null;
const levelOf = el => { const c = el.closest?.('.hovercard'); return c ? +c.dataset.level + 1 : 0; };
function closeFrom(level) { while (cards.length > level) cards.pop().el.remove(); }
function scheduleHide(level) { clearTimeout(hideT); hideT = setTimeout(() => closeFrom(level), 240); }
function closeAll() { clearTimeout(showT); clearTimeout(hideT); closeFrom(0); }
function showCardFor(target, level, content = cfg.hoverCard?.(target)) {
  if (!target.isConnected) return;
  // a card that needs a request first (a message of another topic): shown when it comes, if the
  // pointer is still on its link (or the link was clicked meanwhile: then nothing)
  if (typeof content?.then === 'function') { content.then(c => { if (target.matches(':hover') && cards[level]?.for !== target) showCardFor(target, level, c); }); return; }
  closeFrom(level);
  if (!content) return;
  const c = document.createElement('div');
  c.className = 'hovercard';
  c.dataset.level = level;
  c.style.zIndex = 50 + level;
  c.addEventListener('mouseenter', () => { clearTimeout(hideT); if (cards.length > level + 1) scheduleHide(level + 1); });
  c.addEventListener('mouseleave', () => scheduleHide(0));
  c.append(content);
  document.body.append(c);
  cards.push({ el: c, for: target });
  const r = target.getBoundingClientRect();
  const cw = Math.min(+content.dataset?.w || 420, window.innerWidth - 24);   // (a card showing a table asks for more room)
  c.style.width = cw + 'px';
  let left = Math.min(Math.max(12, r.left), window.innerWidth - cw - 12);
  const parent = cards[level - 1]?.el.getBoundingClientRect();
  const ch = c.offsetHeight;
  let top;
  if (parent && (parent.right + 6 + cw < window.innerWidth - 8 || parent.left - 6 - cw > 8)) {
    // nested: beside the parent card, level with the link, so the parent stays readable
    left = parent.right + 6 + cw < window.innerWidth - 8 ? parent.right + 6 : parent.left - 6 - cw;
    top = Math.min(Math.max(8, r.top - 12), window.innerHeight - ch - 8);
  } else {
    top = r.bottom + 8 + ch < window.innerHeight ? r.bottom + 6 : Math.max(8, r.top - ch - 6);
  }
  c.style.left = left + 'px';
  c.style.top = Math.max(8, top) + 'px';
  requestAnimationFrame(() => c.classList.add('on'));
}
// A card whose link was redrawn away (a view change, a re-render) never gets its mouseleave: close
// it on the next pointer move or navigation instead of leaving it stuck over the page.
function dropOrphans() { const i = cards.findIndex(c => !c.for.isConnected); if (i >= 0 && !cards.slice(i).some(c => c.el.matches(':hover'))) closeFrom(i); }
addEventListener('hashchange', closeAll);
document.addEventListener('mousemove', () => { if (cards.length) dropOrphans(); }, { passive: true });
document.addEventListener('mouseover', e => {
  const t = e.target.closest?.('.term, .tipref, .moreref, .ref-msg, .ref-term, .ref-skill');
  if (!t) return;
  const level = levelOf(t);
  clearTimeout(hideT);
  if (cards[level]?.for === t) { closeFrom(level + 1); return; }
  clearTimeout(showT);
  showT = setTimeout(() => showCardFor(t, level), cards.length > level ? 80 : 280);
  t.addEventListener('mouseleave', () => { clearTimeout(showT); scheduleHide(level); }, { once: true });
});
document.addEventListener('click', e => {
  // a tip has nothing to open: a click just shows its card right away
  const tip = e.target.closest?.('.tipref, .moreref');
  if (tip) { if (tip.closest('summary')) e.preventDefault();   // (in a fold's title: its note, not the fold)
    clearTimeout(showT); clearTimeout(hideT); if (cards[levelOf(tip)]?.for !== tip) showCardFor(tip, levelOf(tip)); return; }
  const t = e.target.closest?.('.term, [data-ref]');
  if (!t) return;
  if (t.classList.contains('viz-term') && isControl(t)) return;   // a label that is a control in its drawing: the click is the drawing's
  // a link with a modifier (Ctrl/⌘: a new tab, Alt: save) is the browser's, as on any page; only a
  // plain click is the app's (a middle click never comes here: it is no 'click'). Shift stays the
  // app's: a shift-click extends a selection, and over a glossary word it popped a new window.
  if (t.matches('a[href]') && (e.ctrlKey || e.metaKey || e.altKey || e.button)) { closeAll(); return; }
  e.preventDefault();
  closeAll();
  if (t.classList.contains('term')) cfg.onRef('term', t.dataset.term, t);
  else cfg.onRef(t.dataset.ref, t.dataset.id, t);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeAll(); closeLightbox(); } });
// msg:#table, a block of the text the link stands in: its address is that text's own (the message,
// the wiki page, the term's page) and the block, known only where it is drawn: given when the
// pointer, a finger or the focus first comes to it, before anything can open it.
function placeHref(a) {
  if (a.__placed || a.dataset.id) return;
  const href = cfg.blockHref(a, a.dataset.block);
  if (href) { a.setAttribute('href', href); a.__placed = true; }
}
for (const ev of ['mouseover', 'focusin', 'pointerdown', 'touchstart', 'contextmenu'])
  document.addEventListener(ev, e => { const a = e.target.closest?.('a.ref-block'); if (a) placeHref(a); }, { capture: true, passive: true });

// ---------------------------------------------------------------- image lightbox
// Click an image in rendered content to see it as large as the window allows, with its caption
// and credit; a click anywhere or Escape closes it.
function closeLightbox() { document.querySelector('.lightbox')?.remove(); }
document.addEventListener('click', e => {
  if (e.target.closest?.('.lightbox')) { if (!e.target.closest('a')) closeLightbox(); return; }
  const img = e.target.closest?.('.md img');
  if (!img || e.target.closest('a, button, .viz')) return;
  const cap = img.closest('.media-fig')?.querySelector('.media-cap');
  const box = h('div', { class: 'lightbox', title: t('Click or press Escape to close') },
    h('img', { src: img.currentSrc || img.src, alt: img.alt }),
    cap ? h('div', { class: 'lightbox-cap', html: cap.innerHTML }) : img.alt ? h('div', { class: 'lightbox-cap', text: img.alt }) : null);
  closeLightbox();
  document.body.append(box);
});

export { esc, md };
