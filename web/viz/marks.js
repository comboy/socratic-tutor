// What a step changed, marked on the drawing itself (web/viz/scene.js, docs/visuals.md "What changed").
//
// Why: a stepped visual used to change the picture and say so in a caption under it, and the learner
// had to find the difference between two pictures by clicking Next and Back ("a find the difference
// between pictures game … very nicely visualized, the UX sucks", #274). So when a step comes to rest
// the scene compares the drawing before and after it, element by element, and marks the result: what
// this step changed glows (a short pulse, then a steady halo), what never changed since the start is
// greyed (pointing at the picture brings it back), and what changed in earlier steps stays as it is.
// No visual has to say what it changes: the drawing is compared as drawn, so every existing visual
// gets it. Only the DOM is read and two attributes written (data-sc), never a shape added, so what
// `visuals check` measures is the drawing as before.
//
// Snapshots are taken of frames the scene really draws (the end of a step, its start), so a draw
// function that keeps state (a simulation, a selection) sees nothing it would not see anyway.

const SKIP = new Set(['defs', 'clipPath', 'mask', 'marker', 'pattern', 'linearGradient', 'radialGradient', 'filter', 'title', 'desc', 'style', 'script', 'metadata']);
const GROUP = new Set(['g', 'svg', 'a', 'switch']);
const IGNORE = new Set(['class', 'data-sc', 'data-k', 'tabindex', 'aria-label', 'id']);
// How far a number may move and still count as the same: a little jiggle (sc.wobble: two moments of it differ by up to about 4 units) is
// not a change; a ball crossing a room is. Colours are mixed per frame, so a few units of a channel too.
const POS = new Set(['x', 'y', 'cx', 'cy', 'x1', 'y1', 'x2', 'y2', 'dx', 'dy', 'transform', 'd', 'points']);
const tol = k => (POS.has(k) ? 5 : /opacity/.test(k) || k === 'style' ? 0.08 : /^(fill|stroke|stop-color|color)$/.test(k) ? 10 : k === '#text' ? -1 : 0.4);
const NUM = /-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi;

function same(k, a, b) {
  if (a === b) return true;
  if (a == null || b == null) return false;
  const t = tol(k);
  if (t < 0) return false;
  if (a.replace(NUM, '#') !== b.replace(NUM, '#')) return false;
  const x = a.match(NUM) || [], y = b.match(NUM) || [];
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i] - y[i]) > t) return false;
  return true;
}
// does entry b differ from entry a? (keys: attribute names; positional: only position may differ)
function differs(a, b, ignorePos = false) {
  for (const k of new Set([...Object.keys(a.at), ...Object.keys(b.at)])) {
    if (ignorePos && POS.has(k)) continue;
    if (!same(k, a.at[k], b.at[k])) return true;
  }
  return false;
}

// did its place change? (any positional attribute)
const POS_KEYS = (a, b) => [...POS].some(k => !same(k, a.at[k], b.at[k]));

// The drawing as it stands: element -> { at: attributes (and #text), hid, leaf, up: parent element }
export function snapshot(svg) {
  const m = new Map();
  (function walk(p, hidden) {
    for (const el of p.children) {
      const tag = el.localName;
      if (SKIP.has(tag)) continue;
      const at = {};
      for (const a of el.attributes) {
        if (IGNORE.has(a.name)) continue;
        at[a.name] = a.name === 'style' ? a.value.replace(/--[\w-]+\s*:[^;]*;?/g, '').replace(/\s+/g, ' ').trim() : a.value;
      }
      if (at.style === '') delete at.style;
      const leaf = !GROUP.has(tag);
      if (tag === 'text') at['#text'] = el.textContent;
      const hid = hidden || /display:\s*none/.test(at.style || '') || at.display === 'none' || at.visibility === 'hidden' || Number(at.opacity ?? 1) < 0.05;
      m.set(el, { at, hid, leaf, up: p === svg ? null : p });
      if (!leaf) walk(el, hid);
    }
  })(svg, false);
  return m;
}

export function clearMarks(svg) {
  for (const el of svg.querySelectorAll('[data-sc]')) el.removeAttribute('data-sc');
  svg.classList.remove('sc-marked', 'sc-fresh');
}

// Mark on svg what changed from `from` (the start of the step) to `to` (its end, as drawn now);
// `start` (the scene before its first step) tells what earlier steps changed. Returns what it did
// ({ now, dim } counts, or a reason it marked nothing), for the tests and the check.
export function markStep(svg, from, to, start, o = {}) {
  clearMarks(svg);
  if (!from || !to) return { none: 'no picture of the step\'s start' };
  const now = new Set(), was = new Set();
  for (const [el, b] of to) {
    if (b.hid) continue;
    const a = from.get(el);
    if (!a || a.hid || differs(a, b)) now.add(el);
    else if (start) { const z = start.get(el); if (!z || z.hid || differs(z, b)) was.add(el); }
  }
  // A swarm (six or more of the same kind side by side: signals along a nerve, molecules of a gas)
  // whose members only moved is motion, not the step's news: marking it would light up every dot
  // in every step. It is left as it is, neither marked nor greyed.
  const neutral = new Set(), groups = new Map();
  for (const [el, b] of to) {
    if (b.hid) continue;   // (groups too: molecules drawn as a <g> each, moved by its transform)
    const k = el.parentNode;
    if (!groups.has(k)) groups.set(k, new Map());
    const g = groups.get(k), tag = el.localName;
    if (!g.has(tag)) g.set(tag, []);
    g.get(tag).push(el);
  }
  for (const g of groups.values()) for (const els of g.values()) {
    if (els.length < 6) continue;
    // (members that came into view count with the swarm: a dot passing the end of its nerve is hidden
    // and the next one shown; but a swarm that only appears, molecules fading in, is the news)
    // (in a few, one that changed more than its place, a dot turning red, stays the news; in a crowd
    // of twenty or more, a gas whose molecules change colour with their speed, it is the crowd's churn)
    const moved = els.filter(el => now.has(el)), shown = el => { const a = from.get(el); return a && !a.hid; };
    const crowd = els.length >= 20, went = el => POS_KEYS(from.get(el), to.get(el));
    const slid = new Set(moved.filter(el => shown(el) && (crowd ? went(el) : !differs(from.get(el), to.get(el), true))));
    if (slid.size < 3 || slid.size < moved.length / 2) continue;
    for (const el of els) if (crowd || !now.has(el) || slid.has(el) || !shown(el)) {
      for (const x of crowd ? [el, ...el.querySelectorAll('*')] : [el]) { neutral.add(x); now.delete(x); was.delete(x); }
    }
  }
  // what a leaf inherits from the groups it is in
  const inside = (el, set) => { for (let p = to.get(el)?.up; p; p = to.get(p)?.up) if (set.has(p)) return true; return false; };
  const leaves = [...to].filter(([, b]) => b.leaf && !b.hid).map(([el]) => el);
  const nowLeaves = leaves.filter(el => now.has(el) || inside(el, now));
  if (!nowLeaves.length) return { none: 'nothing changed in this step', leaves: leaves.length };
  // a step that changes most of the picture (a zoom, a new scene) has nothing to point at
  if (nowLeaves.length > 0.6 * leaves.length) return { none: 'the step changes most of the picture', now: nowLeaves.length, leaves: leaves.length };
  // the glow goes on the outermost element that changed (a group fading in glows as one)
  let marked = 0;
  for (const el of now) if (!inside(el, now)) { el.setAttribute('data-sc', 'now'); marked++; }
  // grey what nothing has changed since the scene began; not a background (a shape over a third of
  // the stage), which greyed would only darken the whole picture
  // the step's caption names some things ({{sensor nerves|sensor-nerve}}, its hl keys): those are
  // what it asks the learner to look at, so they are not greyed whether they changed or not
  let dim = 0;
  if (start) {
    const area = (o.w || 760) * (o.h || 360), keep = new Set(o.keys || []);
    const hit = e => (e.getAttribute?.('data-k') || '').split(/\s+/).some(k => keep.has(k));
    const named = el => { for (let e = el; e && e !== svg; e = e.parentNode) if (hit(e)) return true; return [...el.querySelectorAll('[data-k]')].some(hit); };   // (a label with a named word in it)
    // (measured first, greyed after: an attribute set between two getBBox calls makes the browser
    // work out the styles again for each, which on a drawing of a thousand shapes is felt)
    const grey = [];
    for (const el of leaves) {
      if (now.has(el) || was.has(el) || neutral.has(el) || inside(el, now) || inside(el, was) || inside(el, neutral) || (keep.size && named(el))) continue;
      if (/^(rect|path|ellipse|circle|polygon|image)$/.test(el.localName)) { let bb = null; try { bb = el.getBBox(); } catch {} if (bb && bb.width * bb.height > area / 3) continue; }
      grey.push(el);
    }
    for (const el of grey) el.setAttribute('data-sc', 'dim');
    dim = grey.length;
  }
  svg.classList.add('sc-marked');
  if (o.fresh !== false) { svg.classList.remove('sc-fresh'); void svg.getBoundingClientRect(); svg.classList.add('sc-fresh'); }
  return { now: marked, dim, leaves: leaves.length };
}
