// Glossary terms on a drawing's labels: a label that names a term shows that term's hover card,
// as the word does in prose (the learner asked: "allow mouseover glossaries on visualizations
// too"). rich.js calls labelTerms(box, env) once a viz box has drawn; from then on an observer
// follows the box, because drawings redraw (a slider, a step, an animation frame) and a prepared
// visual only arrives after its file is fetched.
//
// What gets marked (class "term viz-term" + data-term: the same hook the cards and the side
// panel already listen for, so a label opens the same card as the word in the text):
//  - HTML labels of the components (a bar's label, a flow node, a matrix header, a figure's
//    list, a legend entry, a title, a slider's label): the matching words are wrapped in a span,
//    as in prose. Captions and step texts are rendered prose (.md) and were linked already.
//  - SVG labels made by the drawing tools (ctx.tools.label / name / inlabel / phrase: plain text
//    we built ourselves): the matching words are wrapped in a <tspan>, so "DNA polymerase binds"
//    has its card on the two words that are the term.
//  - SVG text drawn by hand (raw d3): the element itself is marked, never restructured. Redraw
//    code such as selectAll('tspan').data(lines).join('tspan') would take a tspan of ours for
//    one of its own and lose a line. So the whole label carries the card of the term it names
//    (of the term that covers most of it, when there are several).
//  - a name (ctx.tools.name, a {{text|key}} part of a phrase, ctx.name, a legend entry) whose
//    words are no term but whose legend key stands for one: that term, as for {{text|key}} in prose.
//
// A label never takes the pointer away from the drawing. The tools draw their labels with
// pointer-events: none so that what is under a label can still be hovered, clicked and dragged,
// and that stays so: for those labels the pointer is tracked by position (one rect test per
// term label of the drawing under the pointer, per frame) and the label gets the mouseover it
// could not get itself. A click there still goes to what is under the label; it opens the term
// too unless that is a control (isControl), where the control wins: its click has a meaning in
// the drawing, and the card on hover already says what the word means.
const NS = 'http://www.w3.org/2000/svg';
// HTML inside a drawing where a term is not linked: controls, code, what is linked already, and
// text that is not a label (a token of sample text, a credit, a kind tag, an error)
const HTML_SKIP = 'code, pre, a, button, input, textarea, select, option, output, summary, svg, script, style, .katex, .term, .tipref, .moreref, .lk, .md, .tok, .no-terms, .viz-err-msg, .viz-error details, .media-credit, .visual-note-tag, .fig-n, .mx-cell, .bar-val, .sc-count, .sc-later';

// ---------------------------------------------------------------- marking
function mark(el, id) { el.classList.add('term', 'viz-term'); el.setAttribute('data-term', id); return el; }
function unmark(el) { el.classList.remove('term', 'viz-term', 'term-on', 'term-ctl'); el.removeAttribute('data-term'); }
const svgEl = n => n.namespaceURI === NS;
// the term a name's legend key stands for (only for things that are names: they carry the key)
function viaKey(el, env) {
  const k = (el.getAttribute('data-k') || (el.parentNode?.classList?.contains('viz-name') ? el.parentNode.getAttribute('data-k') : '') || '').split(/\s+/)[0];
  return k ? env.legendTerm(k) : null;
}
const whole = (hits, text) => { const lead = text.length - text.trimStart().length; return hits.length === 1 && hits[0].index === lead && hits[0].end === lead + text.trim().length ? hits[0] : null; };
const best = hits => hits.reduce((a, b) => (b.end - b.index > a.end - a.index ? b : a));

// One SVG <text>. Cheap when nothing changed (an animation that sets the same words every frame
// costs two comparisons), and it puts back the same <tspan> nodes it used before, so a card open
// over a term stays attached to a live element while the label is redrawn under it.
function svgText(text, env) {
  const sig = text.textContent, marks = text.__vtMarks || [];
  if (text.__vtSig === sig && text.__vtVer === env.version && marks.every(m => m.classList.contains('term') && (m === text || text.contains(m)))) return;
  for (const m of marks) { if (!m.__vtWrap) unmark(m); else if (m.parentNode) m.replaceWith(m.textContent); }
  if (marks.some(m => m.__vtWrap)) text.normalize();
  const out = [], pool = text.__vtPool || (text.__vtPool = []);
  let used = 0;
  if (!text.closest('.no-terms')) for (const el of [text, ...text.querySelectorAll('tspan')]) {
    if (el.closest('.term')) continue;                       // the drawing marked it itself
    const nodes = [...el.childNodes].filter(n => n.nodeType === 3 && n.nodeValue.trim());
    if (!nodes.length) continue;
    const alone = nodes.length === 1 && !el.children.length, hits = nodes.map(n => env.find(n.nodeValue));
    const all = hits.flat();
    if (!all.length) { const id = alone && viaKey(el, env); if (id) out.push(mark(el, id)); continue; }
    const w = alone && whole(hits[0], nodes[0].nodeValue);
    if (w || !text.__plain) { out.push(mark(el, (w || best(all)).entry.term)); continue; }
    nodes.forEach((node, i) => {
      if (!hits[i].length) return;
      const s = node.nodeValue, frag = document.createDocumentFragment();
      let last = 0;
      for (const m of hits[i]) {
        const t = pool[used] || (pool[used] = Object.assign(document.createElementNS(NS, 'tspan'), { __vtWrap: true }));
        used++;
        t.setAttribute('data-vt', '');                       // a part of a line, not a line (app/vizcheck.js)
        t.textContent = m.text;
        frag.append(s.slice(last, m.index), mark(t, m.entry.term));
        out.push(t);
        last = m.end;
      }
      frag.append(s.slice(last));
      node.replaceWith(frag);
    });
  }
  text.__vtMarks = out; text.__vtSig = sig; text.__vtVer = env.version;
}

// HTML labels under root (root: the box, or a part of it that was just added). What is skipped is
// skipped inside the box: the box itself sits in a rendered message, which is .md too.
function htmlLabels(root, env, box) {
  const skip = el => { const s = el.closest(HTML_SKIP); return !!s && ((s !== box && box.contains(s)) || s.matches('.no-terms')); };
  if (skip(root)) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => (n.nodeValue.trim() && !skip(n.parentElement) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const s = node.nodeValue, hits = env.find(s);
    if (!hits.length) continue;
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of hits) {
      const span = document.createElement('span');
      span.textContent = m.text;
      frag.append(s.slice(last, m.index), mark(span, m.entry.term));
      last = m.end;
    }
    frag.append(s.slice(last));
    node.replaceWith(frag);
  }
  // names: a coloured name that is a term, or whose key stands for one (as {{text|key}} in prose);
  // a legend entry says its term in the card instead of a tooltip
  const names = [...(root.matches('.lk[data-k], .vl-item[data-k]') ? [root] : []), ...root.querySelectorAll('.lk[data-k], .vl-item[data-k]')];
  for (const el of names) {
    if (el.classList.contains('term') || el.querySelector('.term, .katex') || skip(el.parentElement)) continue;
    const legend = el.classList.contains('vl-item'), s = el.textContent.trim();
    const hit = legend ? null : whole(env.find(s), s), id = hit ? hit.entry.term : viaKey(el, env);
    if (!id) continue;
    mark(legend ? el.querySelector('.vl-label') || el : el, id);
    if (!legend) el.classList.add('term-lk');
  }
  for (const el of root.querySelectorAll('.vl-item[title]')) if (el.querySelector('.term')) el.removeAttribute('title');
}

function pass(box, nodes) {
  const env = box.__vtEnv;
  if (!env || !env.ready()) return;
  const texts = new Set(), htmls = new Set();
  for (let n of nodes) {
    if (n.nodeType === 3) n = n.parentNode;
    if (!n || n.nodeType !== 1 || !box.contains(n)) continue;   // (the box may not be in the page yet: a message is rendered, then placed)
    if (svgEl(n)) { const t = n.closest('text'); if (t) texts.add(t); else for (const x of n.querySelectorAll('text')) texts.add(x); }
    else { htmls.add(n); for (const x of n.querySelectorAll('svg text')) texts.add(x); }
  }
  for (const t of texts) svgText(t, env);
  for (const el of htmls) if (![...htmls].some(o => o !== el && o.contains(el))) htmlLabels(el, env, box);
}

// env: { ready() -> is there a glossary, version: changes when the glossary does,
//        find(text) -> [{ index, end, text, entry }] (the tutor-text matcher: a label is the
//        author's text, capitals as written; the loose matcher is for what the learner types),
//        legendTerm(key) -> the term a legend key stands for | null, open(term, el) }
export function labelTerms(box, env) {
  box.__vtEnv = env;
  pass(box, [box]);
  if (box.__vtObs) return;
  box.__vtObs = new MutationObserver(recs => {
    const nodes = [];
    for (const r of recs) {
      if (r.type === 'childList') { if (r.addedNodes.length) nodes.push(r.target, ...r.addedNodes); }
      else if (r.type === 'characterData' || (svgEl(r.target) && r.target.closest('text'))) nodes.push(r.target);
    }
    if (nodes.length) pass(box, nodes);
  });
  // class: a redraw that sets a label's class anew wipes the mark off it
  box.__vtObs.observe(box, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
}

// ---------------------------------------------------------------- controls
// Is this part of the drawing something the learner works (click to step, drag)? Then a click on
// it is the drawing's. Seen from: the element kinds, listeners d3 registered (selection.on and
// d3.drag keep them in __on), on… handlers, and a cursor that says "press me".
const PRESS = /^(click|dblclick|mousedown|mouseup|pointerdown|pointerup|touchstart)$/;
export function isControl(el) {
  const box = el.closest('.viz');
  if (!box) return false;
  const at = el.classList.contains('term') && !el.style.cursor ? el.parentElement : el;
  if (/pointer|grab|move|resize|zoom|crosshair|cell/.test(getComputedStyle(at).cursor)) return true;
  for (let n = el; n && n !== box; n = n.parentElement) {
    if (n.matches('button, a, input, select, textarea, label, summary, [role="button"], [onclick], .tok')) return true;
    if (n.onclick || n.onmousedown || n.onpointerdown || (n.__on || []).some(o => PRESS.test(o.type))) return true;
  }
  return false;
}

// ---------------------------------------------------------------- the pointer over labels that let it through
let over = null, raf = 0, lastMove = null;
const inRect = (r, x, y) => r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
function labelAt(e) {
  const box = e.target?.closest?.('.viz');
  if (!box) return null;
  for (const t of box.querySelectorAll('svg .term')) {
    if (!inRect(t.getBoundingClientRect(), e.clientX, e.clientY)) continue;
    if (t.contains(e.target)) return null;                   // it takes the pointer itself
    if (getComputedStyle(t).pointerEvents === 'none') return t;
  }
  return null;
}
const keyed = el => { const out = []; for (let n = el; n && !n.classList?.contains('viz'); n = n.parentElement) if (n.hasAttribute('data-k')) out.push(n); return out; };
function setOver(l, e) {
  if (l === over) return;
  if (over) {
    over.classList.remove('term-on');
    over.ownerSVGElement?.classList.remove('viz-term-over');
    // mouseleave doesn't bubble: the card listens on the label, the linked highlight on whatever carries the key
    for (const n of new Set([over, ...keyed(over)])) n.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }));
    // straight from the label onto its card: the card heard the pointer come in before the label
    // heard it leave (we only know from the move that follows), so the card is told again and stays
    e?.target?.closest?.('.hovercard')?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
  }
  over = l;
  if (!l) return;
  l.classList.add('term-on');
  l.ownerSVGElement?.classList.add('viz-term-over');
  l.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: e.clientX, clientY: e.clientY }));
}
if (typeof document !== 'undefined') {
  document.addEventListener('mousemove', e => {
    lastMove = e;
    if (over) return setOver(over.isConnected ? labelAt(e) : null, e);   // leaving is told at once: the card's timers count from it
    if (!e.target.closest?.('.viz')) return;
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; setOver(labelAt(lastMove), lastMove); });
  }, { passive: true });
  // a label over a control keeps the control's cursor
  document.addEventListener('mouseover', e => { const t = e.target.closest?.('.viz-term'); if (t && e.isTrusted) t.classList.toggle('term-ctl', isControl(t)); });
  document.addEventListener('click', e => {
    const l = labelAt(e), env = l?.closest('.viz')?.__vtEnv;
    if (!l || !env || isControl(e.target) || isControl(l)) return;
    env.open(l.getAttribute('data-term'), l);
  });
}
