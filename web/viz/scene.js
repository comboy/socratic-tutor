// A scene: one SVG stage, a list of steps (each with a caption), and ONE draw function of time.
// Used by prepared visuals (web/viz/visual.js, docs/visuals.md) as ctx.scene({...}).
//
// Why a function of time instead of chained transitions: every moment of the animation can then be
// drawn on its own. The learner can step, go back and replay; a tutor can embed one moment as a
// still (`?step=3`); and `bin/learn visuals check` can render each step headless and look at it,
// which is the point of preparing a drawing ahead (a transition that only exists while it runs
// can't be checked).
//
//   const sc = ctx.scene({ w: 760, h: 360, steps: [
//     { id: 'bud',  title: 'A vesicle buds', text: 'markdown caption…', dur: 2.5, hl: ['cargo'] },   // title: inline markdown, {{name|key}} too
//     { id: 'fuse', title: 'It fuses',       text: '…' } ] });
//   const g = sc.svg.append('g');              // sc.svg: a d3 selection, viewBox 0 0 w h
//   …build the shapes once…
//   sc.draw(f => {                             // called for every frame; set positions from f
//     const b = sc.ease(f.at('bud'));          // f.at(id | index): 0 before that step, 0→1 during, 1 after
//     vesicle.attr('cx', sc.lerp(100, 400, b));
//     sc.show(label, f.at('fuse') > 0.5);      // f.seg(id, a, b): progress inside part of a step
//   });                                        // f.t: 0…steps.length, f.i: current step, f.clock: seconds
//
// Controls (the same on every scene, so the learner learns them once): Back, Play/Next (plays one
// step and stops, so the caption can be read), Play all, one dot per step (click = play that step),
// ← / → / space when focused. Nothing moves until the learner asks (docs/design.md, "Never
// interrupt reading"), unless the scene sets `ambient: true` (thermal jiggle that is the point).
import { h } from './core.js';
import { plainNames as plain } from '../js/markup.js';
import { topicSlug } from '../js/md.js';
import { t } from '../js/i18n.js';
import { snapshot, markStep, clearMarks } from './marks.js';

const NS = 'http://www.w3.org/2000/svg';
// Where the learner left a scene survives re-renders of the page (a message drawn again, the side
// panel redrawn), per embed: its topic, the message it stands in (else the page: a wiki or term page)
// and its parameters. Keyed by the parameters alone, a new message embedding the same visual at the
// same step opened where an older one had been left (step 3 under a tutor's "watch step 2"), even
// one of another topic with a visual of the same name.
const memo = new Map();
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, p) => a + (b - a) * p;
const ease = p => { p = clamp(p); return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; };
// a small seeded generator: the same "random" motion on every run, so a checked frame is the frame the learner sees
function rng(seed = 1) { let a = seed >>> 0 || 1; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// smooth pseudo-random wobble in [-1, 1] as a function of time (sum of three sines; n picks the phase)
const wobble = (time, n = 0, speed = 1) => (Math.sin(time * 1.7 * speed + n * 12.9898) + Math.sin(time * 2.9 * speed + n * 78.233) * 0.6 + Math.sin(time * 4.3 * speed + n * 37.719) * 0.35) / 1.95;

// Drawing helpers that don't need a scene (the topic's kit uses them too): ctx.tools
export function tools(ctx) {
  const d3 = window.d3;
  const sel = x => (x && x.node ? x : d3.select(x));
  const T = {
    clamp, lerp, ease, rng, wobble,
    mix: (a, b, p) => d3.interpolateRgb(a, b)(clamp(p)),
    // the colour of a name's underline: the legend colour pulled a little towards the text colour, so a
    // pale one (membrane tan) shows on the light theme and a dark one (cytosol) on the dark theme
    markColor: key => `color-mix(in srgb, ${ctx.color(key)} 82%, var(--fg))`,
    // text that stays readable on whatever is behind it: theme colour plus a halo in the box's background
    label(parent, x, y, text, o = {}) {
      const t = sel(parent).append('text').attr('x', x).attr('y', y).attr('text-anchor', o.anchor || 'middle')
        .attr('font-size', o.size || 13).attr('font-weight', o.weight || (o.bold ? 650 : null))
        .attr('fill', o.fill || (o.muted ? 'var(--muted)' : 'var(--fg)')).attr('font-style', o.italic ? 'italic' : null)
        .style('pointer-events', 'none');
      if (o.halo !== false) t.attr('paint-order', 'stroke').attr('stroke', o.haloColor || 'var(--well)').attr('stroke-width', o.haloWidth || 3.5).attr('stroke-linejoin', 'round');
      const lines = String(text).split('\n');
      if (lines.length === 1) t.text(text); else lines.forEach((l, i) => t.append('tspan').attr('x', x).attr('dy', i ? '1.2em' : 0).text(l));
      if (o.key) ctx.key(t.node(), o.key);
      t.node().__plain = true;   // built from plain text: a glossary term inside it may be wrapped in a <tspan> (web/viz/terms.js)
      return t;
    },
    // A thing's name wearing its colour inside the drawing, as {{text|key}} does in prose: the label
    // (theme text colour, halo) with a line under it in the key's colour, both tagged with the key so
    // hovering the name, the legend or the prose lights up the same parts. text: the legend's label
    // when left out. o as for label, plus mark: 'underline' (default) | 'swatch' (a dot in front) |
    // 'text' (the letters themselves in the colour: only for colours that read on the background).
    // Returns the <g> (move or T.show it as one).
    name(parent, x, y, key, text, o = {}) {
      if (text && typeof text === 'object') { o = text; text = null; }
      const c = ctx.color(key), size = o.size || 13, mark = o.mark || 'underline';
      const g = sel(parent).append('g').attr('class', 'viz-name').style('pointer-events', 'none');
      ctx.key(g.node(), key);
      const str = String(text ?? (ctx.nameOf ? ctx.nameOf(key) : key));
      const t = T.label(g, x, y, str, { ...o, key: null, fill: mark === 'text' ? c : o.fill });
      const anchor = o.anchor || 'middle', lines = str.split('\n');
      const nodes = lines.length === 1 ? [t.node()] : t.selectAll('tspan').nodes();
      nodes.forEach((n, i) => {
        let w = 0; try { w = n.getComputedTextLength(); } catch {}
        if (!w) w = lines[i].length * size * 0.56;
        const x0 = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2, yy = y + i * size * 1.2;
        if (mark === 'underline') g.insert('line', 'text').attr('x1', x0).attr('x2', x0 + w).attr('y1', yy + 3.5).attr('y2', yy + 3.5).attr('stroke', T.markColor(key)).attr('stroke-width', Math.max(2, size / 6)).attr('stroke-linecap', 'round');
        else if (mark === 'swatch' && i === 0) g.append('circle').attr('cx', x0 - size * 0.55).attr('cy', yy - size * 0.32).attr('r', size * 0.3).attr('fill', c).attr('stroke', 'var(--line)').attr('stroke-width', 0.75);
      });
      return g;
    },
    // One line in which some words are such names: T.phrase(g, x, y, 'tail in the {{cytosol|cytosol}}').
    // The same {{text|key}} as in prose; each named part gets the underline in its colour and its key.
    // o as for label. Returns the <g> with .set(text) (change the words) and .at(x, y, anchor?) (follow
    // a moving thing; with an anchor, 'start' | 'middle' | 'end', the line changes sides too and its
    // underlines follow: a label that flips to the other side of what it names near an edge).
    // A phrase made while hidden is measured again when T.show brings it back.
    phrase(parent, x, y, text, o = {}) {
      const size = o.size || 13;
      let anchor = o.anchor || 'middle';
      const g = sel(parent).append('g').attr('class', 'viz-name viz-phrase').style('pointer-events', 'none');
      const t = T.label(g, 0, 0, '', { ...o, key: null }).style('white-space', 'pre');
      let spans = [], measured = false;
      const fit = () => {
        let w = 0; try { w = t.node().getComputedTextLength(); } catch {}
        const est = !w, per = size * 0.56, total = est ? spans.reduce((n, s) => n + s.str.length, 0) * per : w;
        const x0 = anchor === 'start' ? 0 : anchor === 'end' ? -total : -total / 2;
        let n = 0;
        for (const s of spans) {
          if (s.ln) {
            let a = x0 + n * per, b = a + s.str.length * per;
            if (!est) try { a = t.node().getStartPositionOfChar(n).x; b = t.node().getEndPositionOfChar(n + s.str.length - 1).x; } catch {}
            s.ln.attr('x1', a + 1).attr('x2', b - 1);
          }
          n += s.str.length;
        }
        measured = !est;
      };
      g.set = str => {
        g.selectAll('line').remove(); t.selectAll('tspan').remove(); spans = [];
        String(str).split(/(\{\{[^{}|]+\|[^{}|]+\}\})/).filter(Boolean).forEach(part => {
          const m = part.match(/^\{\{([^{}|]+)\|([^{}|]+)\}\}$/), s = { str: m ? m[1] : part };
          const ts = t.append('tspan').text(s.str);
          if (m) {
            const key = m[2].trim(); ctx.key(ts.node(), key);
            s.ln = g.insert('line', 'text').attr('y1', 3.5).attr('y2', 3.5).attr('stroke', T.markColor(key)).attr('stroke-width', Math.max(2, size / 6)).attr('stroke-linecap', 'round');
            ctx.key(s.ln.node(), key);
          }
          spans.push(s);
        });
        fit(); return g;
      };
      g.at = (px, py, a) => {
        if (a && a !== anchor) { anchor = a; t.attr('text-anchor', a); fit(); }
        return g.attr('transform', `translate(${px},${py})`);
      };
      g.node().__fit = () => { if (!measured) fit(); };
      return g.at(x, y).set(text);
    },
    // text inside a filled shape: dark on the legend's mid-tone colours (reads in both themes)
    inlabel(parent, x, y, text, o = {}) { return T.label(parent, x, y, text, { halo: false, fill: o.fill || '#10202e', size: 12, weight: 600, ...o }); },
    // a straight or bowed arrow; returns the <path>. o: color, width, bow (px sideways), dash, head (false = none), key
    arrow(parent, a, b, o = {}) {
      const p = sel(parent), color = o.color || 'var(--fg)', id = ctx.uid('ah' + String(color).replace(/[^a-z0-9]/gi, ''));
      const svg = p.node().ownerSVGElement || p.node();
      if (o.head !== false && !svg.querySelector('#' + CSS.escape(id))) {
        let defs = d3.select(svg).select('defs'); if (defs.empty()) defs = d3.select(svg).insert('defs', ':first-child');
        defs.append('marker').attr('id', id).attr('viewBox', '0 0 10 10').attr('refX', 8.5).attr('refY', 5).attr('markerWidth', 6.5).attr('markerHeight', 6.5).attr('orient', 'auto-start-reverse')
          .append('path').attr('d', 'M0,1 L9,5 L0,9 z').attr('fill', color);
      }
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, bow = o.bow || 0;
      const d = bow ? `M${a[0]},${a[1]} Q${mx - dy / L * bow},${my + dx / L * bow} ${b[0]},${b[1]}` : `M${a[0]},${a[1]} L${b[0]},${b[1]}`;
      const path = p.append('path').attr('d', d).attr('fill', 'none').attr('stroke', color).attr('stroke-width', o.width || 2).attr('stroke-linecap', 'round')
        .attr('stroke-dasharray', o.dash || null).attr('marker-end', o.head === false ? null : `url(#${id})`).style('pointer-events', 'none');
      if (o.key) ctx.key(path.node(), o.key);
      return path;
    },
    // fade and really hide: an element at opacity 0 still catches the pointer and the checker's eye
    show(s, on, max = 1) {
      const a = on === true ? max : on === false ? 0 : clamp(on) * max;
      sel(s).each(function () {
        const was = this.style.display === 'none';
        this.setAttribute('opacity', a); this.style.display = a < 0.02 ? 'none' : '';
        if (was && a >= 0.02) { if (this.__fit) this.__fit(); else for (const n of this.querySelectorAll('.viz-phrase')) n.__fit && n.__fit(); }   // names made while hidden: measure now
      });
      return s;
    },
    // point at fraction p of a path element's length -> [x, y]
    along(pathNode, p) { const n = pathNode.node ? pathNode.node() : pathNode, L = n.getTotalLength(), q = n.getPointAtLength(clamp(p) * L); return [q.x, q.y]; },
    still: () => !!window.__vizStill,
  };
  return T;
}

export function makeScene(box, ctx, spec = {}, opts = {}) {
  const d3 = window.d3, T = ctx.tools || tools(ctx);
  const W = spec.w || 760, H = spec.h || 360;
  const steps = (spec.steps || []).map((s, i) => ({ dur: 2.5, ...s, id: s.id || 's' + (i + 1) }));
  const N = steps.length;
  // Play all pauses this long on a step, to read its caption (seconds)
  const readTime = s => Math.min(7, 1.4 + String(s.text || '').length * 0.03);
  const still = !!window.__vizStill;                 // headless check: draw one moment, never run
  const calm = still || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const idx = id => { if (typeof id === 'number') return id; const k = steps.findIndex(s => s.id === id); if (k < 0) throw new Error(`scene: no step "${id}" (steps: ${steps.map(s => s.id).join(', ')})`); return k; };
  // which steps this embed may show: ?upto=3 stops there (show the start, ask what comes next)
  const stepNo = v => { if (v == null || v === '') return null; const n = Number(v); if (Number.isFinite(n)) return clamp(Math.round(n), 1, N) - 1; const k = steps.findIndex(s => s.id === String(v)); return k < 0 ? null : k; };
  const last = N ? (stepNo(opts.upto) ?? N - 1) : 0, limit = N ? last + 1 : 0;
  // An embed that stops early is a still: the picture at the end of its last allowed step and that
  // step's caption, with no step controls and no marker for the rest. Controls that stopped short
  // were read as broken, more than once: a Play that only replayed step 1 under "1 / 3", a lone dot
  // with "+2 later" beside it ("don't do not working play buttons … just draw the picture", 2026-12-06).
  const capped = N > 1 && last < N - 1;

  const stage = h('div', { class: 'sc-stage' });
  const svgEl = document.createElementNS(NS, 'svg');
  svgEl.setAttribute('viewBox', `0 0 ${W} ${H}`); svgEl.setAttribute('class', 'sc-svg'); svgEl.style.maxWidth = (spec.maxWidth || W) + 'px'; svgEl.style.setProperty('--sc-w', (spec.maxWidth || W) + 'px');   // (its own size: a phone's full screen view, phone.css)
  stage.append(svgEl);
  // The controls and the step's caption are one panel joined to the picture (the dock), which stays
  // in view while any of the picture is: under a tall picture the caption used to sit below the
  // screen's edge, read "as if unrelated" and scrolled away, and Next was out of reach of the part
  // that changed (#274). On a phone the picture and its caption fit on the screen as they are.
  const dock = h('div', { class: 'sc-dock' });
  const bar = h('div', { class: 'sc-bar' }), text = h('div', { class: 'sc-text' }), controls = h('div', { class: 'sliders sc-controls', hidden: '' });
  dock.append(bar, text);
  box.append(stage, dock, controls);
  box.classList.add('viz-scene'); box.tabIndex = 0;

  const place = box.closest('.msg[data-id]')?.dataset.id || location.hash.split('?')[0];
  const key = `${topicSlug() || ''}|${place}|${opts.name || spec.name || ''}|${opts.step ?? ''}|${opts.t ?? ''}|${opts.upto ?? ''}`;
  const st = { t: 0, playing: false, auto: false, target: 0, clock: 0, raf: 0, lastTs: 0, hold: 0, visible: true };
  const start = opts.t != null && Number.isFinite(Number(opts.t)) ? clamp(Number(opts.t), 0, limit) : stepNo(opts.step) != null ? Math.min(stepNo(opts.step), last) + 1 : null;
  st.t = capped ? (start ?? limit) : memo.has(key) && !still ? memo.get(key) : start ?? 0;
  let drawFn = null;

  // ---- controls: the same on every scene
  const B = (cls, label, title, fn) => h('button', { type: 'button', class: 'btn btn-small ' + cls, title, onclick: e => { e.stopPropagation(); fn(); } }, label);
  const back = B('', t('◀ Back'), t('Back one step (←)'), () => rest(Math.ceil(st.t - 1e-6) - 1));
  const main = B('btn-primary sc-main', '', t('Play the next step (→ or space)'), () => primary());
  const all = B('btn-quiet', t('▶▶ Play all'), t('Play every step in a row, pausing on each'), () => { if (st.t >= limit - 1e-6) st.t = 0; st.auto = true; playTo(Math.floor(st.t + 1e-6) + 1); });
  // the steps as a strip of numbers, the ones seen filled, the current one strong (click = play that
  // step; its title in the tooltip): how many there are and where this one stands, at a glance
  const dots = h('div', { class: 'steps-dots sc-dots' }, steps.map((s, k) => { const title = t('Step {n}: {title}', { n: k + 1, title: plain(s.title) }); return h('button', { type: 'button', class: 'steps-dot', title, 'aria-label': title, onclick: e => { e.stopPropagation(); st.auto = false; st.t = k; playTo(k + 1); } }, String(k + 1)); }));
  const where = h('div', { class: 'sc-where' });
  // captions: all stacked in one grid cell, one visible, so the box never changes height between
  // steps; the step's number and title head the caption, so the words under the picture read as
  // that step's (they sat in the row of buttons, apart from the text they title)
  const caps = steps.map((s, k) => { const c = h('div', { class: 'sc-cap' }); if (s.text && opts.text !== 0 && opts.text !== '0') c.append(ctx.md(s.text)); text.append(c); return c; });
  const captioned = caps.some(c => c.firstChild);
  if (!captioned) text.hidden = true; else text.prepend(where);
  if (capped) bar.hidden = true;
  else if (N && opts.controls !== 0 && opts.controls !== '0') bar.append(...[back, main, N > 2 ? all : null, dots, captioned ? null : where].filter(Boolean)); else if (!N) bar.hidden = true; else if (!captioned) bar.append(where);
  if (!bar.childNodes.length) bar.hidden = true;
  if (bar.hidden && text.hidden) dock.hidden = true;

  const capIndex = () => (st.t <= 0 ? 0 : Math.min(N - 1, Math.ceil(st.t - 1e-6) - 1));
  // Controls a step switches off: { id: 'bind', off: ['temperature'] } disables the control added as
  // sc.control(node, { id: 'temperature' }) while that step shows. Really disabled (no focus, no
  // input, greyed), not only dimmed: a slider that looks off and still moves the drawing contradicts
  // the caption next to it.
  const named = new Map();   // id -> node
  const enable = (x, on = true) => {
    const node = typeof x === 'string' ? named.get(x) : x && x.node ? x.node() : x;
    if (!node) throw new Error(`scene: no control "${x}" (controls: ${[...named.keys()].join(', ') || 'none have an id'})`);
    node.classList.toggle('sc-off', !on);
    for (const c of node.matches('input, button, select, textarea') ? [node] : node.querySelectorAll('input, button, select, textarea')) c.disabled = !on;
    return node;
  };
  const stepRules = id => steps.some(s => (s.off || []).includes(id));
  const offNow = id => (steps[capIndex()]?.off || []).includes(id);
  // An `off` that names no control (a typo) leaves a live slider under a caption that calls it off.
  // Said in the console once the visual's own code has run, where `visuals check` reads it as an
  // error; not thrown, so a lesson doesn't break over it.
  if (steps.some(s => s.off)) setTimeout(() => {
    for (const s of steps) for (const id of [].concat(s.off || [])) if (!named.has(String(id))) console.error(`scene: step "${s.id}" has off: "${id}", but no control has that id (controls: ${[...named.keys()].join(', ') || 'none have an id'}; sc.control(node, { id: "${id}" }))`);
  }, 0);
  let shownCap = -1;
  const fOf = now => {
    const i = N ? Math.min(N - 1, Math.floor(now)) : 0, at = id => clamp(now - idx(id));
    return { t: now, i, id: steps[i]?.id, p: N ? clamp(now - i) : 0, clock: still ? 1.3 + now * 1.9 : st.clock, at, seg: (id, a, b) => clamp((at(id) - a) / (b - a)), is: id => idx(id) === capIndex(), still };
  };
  function frame() {
    const now = st.t;
    if (drawFn) drawFn(fOf(now));
    const c = capIndex();
    if (c !== shownCap) {
      shownCap = c;
      caps.forEach((el, k) => el.classList.toggle('on', k === c));
      [...dots.querySelectorAll('.steps-dot')].forEach((d, k) => { d.classList.toggle('on', k === c); d.classList.toggle('done', k < c); });
      // (a capped embed names its step and not how many there are: nothing hints at the steps after it)
      if (N) where.replaceChildren(capped ? '' : h('span', { class: 'sc-count', text: `${c + 1} / ${N}` }), h('span', { class: 'sc-title', html: ctx.inline(steps[c].title || '') }));
      if (steps[c]?.hl) ctx.highlight(steps[c].hl);
      for (const [id, node] of named) if (stepRules(id)) enable(node, !offNow(id));
    }
    const atRest = !st.playing, end = now >= limit - 1e-6;
    main.textContent = st.playing ? t('❚❚ Pause') : end ? t('↻ Replay') : now <= 0 ? t('▶ Play') : t('Next ▶');
    back.disabled = now <= 0 && atRest;
    box.classList.toggle('sc-playing', st.playing);
  }
  function tick(ts) {
    st.raf = 0;
    const dt = Math.min(0.05, (ts - (st.lastTs || ts)) / 1000); st.lastTs = ts;
    if (!st.visible || document.hidden) { st.lastTs = 0; return; }
    st.clock += dt;
    if (st.playing) {
      if (st.hold > 0) { st.hold -= dt; if (st.hold <= 0) playTo(Math.floor(st.t + 1e-6) + 1); }
      else {
        const k = Math.min(N - 1, Math.floor(st.t + 1e-9));
        st.t = Math.min(st.target, st.t + dt / (steps[k].dur || 2.5));
        if (st.t >= st.target - 1e-9) {
          st.t = st.target;
          if (st.auto && st.t < limit - 1e-6) st.hold = readTime(steps[k]);
          else { st.playing = false; st.auto = false; memo.set(key, st.t); }
          frame(); arrive(); loop();
          return;
        }
      }
    }
    frame();
    loop();
  }
  function loop() { if (!st.raf && !still && (st.playing || (spec.ambient && !calm)) && st.visible) st.raf = requestAnimationFrame(tick); }
  function playTo(target) {
    st.target = clamp(target, 0, limit); st.hold = 0;
    if (calm) { if (marksOn) { frame(); depart(); } st.t = st.target; st.playing = false; st.auto = false; memo.set(key, st.t); frame(); arrive(); return; }
    st.playing = true; st.lastTs = 0; frame(); depart(); loop();
  }
  function rest(t) { st.playing = false; st.auto = false; st.hold = 0; st.t = clamp(t, 0, limit); memo.set(key, st.t); frame(); arrive(); loop(); }

  // ---- what a step changed, marked on the drawing (web/viz/marks.js, #274): when a step comes to
  // rest, the picture of its start and of its end are compared; what changed glows, what never has
  // is greyed. While a step plays nothing is marked: the motion is what to watch then.
  // Pictures are only ever taken of frames the scene draws anyway (a step's start as it begins to
  // play, its end as it stops); one that is missing (a scene opened at step 3) is drawn the way Back
  // would draw it. Not in the headless check (what it measures stays the drawing as drawn), and not
  // where the visual, the step or the embed says marks: false / ?marks=0.
  const marksOn = !still && N > 0 && spec.marks !== false && opts.marks !== 0 && opts.marks !== '0';
  const snaps = new Map();   // a step boundary (t = 0, 1, …) -> the drawing then (marks.js snapshot)
  function depart() {
    if (!marksOn) return;
    clearMarks(svgEl); box.__marks = null;
    if (Number.isInteger(st.t)) snaps.set(st.t, snapshot(svgEl));
  }
  function arrive() {
    if (!marksOn || !drawFn) return;
    const b = st.t;
    if (!Number.isInteger(b) || b < 1 || steps[b - 1].marks === false) { clearMarks(svgEl); box.__marks = null; return; }
    let drew = false;
    for (const k of [0, b - 1]) if (!snaps.has(k)) { drawFn(fOf(k)); snaps.set(k, snapshot(svgEl)); drew = true; }
    if (drew) drawFn(fOf(b));
    snaps.set(b, snapshot(svgEl));
    const s = steps[b - 1], keys = [...[].concat(s.hl || []), ...[...`${s.title || ''} ${s.text || ''}`.matchAll(/\{\{[^{}|]+\|([^{}|]+)\}\}/g)].map(m => m[1].trim())];
    box.__marks = markStep(svgEl, snaps.get(b - 1), snaps.get(b), snaps.get(0), { w: W, h: H, keys });
  }
  function primary() {
    if (st.playing) return rest(st.t);
    if (st.t >= limit - 1e-6) { st.t = 0; return playTo(1); }
    st.auto = false;
    playTo(Number.isInteger(st.t) ? st.t + 1 : st.target > st.t ? st.target : Math.ceil(st.t));
  }
  box.addEventListener('keydown', e => {
    // keys a focused control uses itself stay with it: ← → move a slider, a select or the caret in a
    // text field (they stepped the scene instead, under the learner's hand on the slider); space presses a button
    if (capped || e.target.closest('input, select, textarea, [contenteditable]') || (e.key === ' ' && e.target.closest('button'))) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); if (!st.playing && st.t < limit) primary(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); rest(Math.ceil(st.t - 1e-6) - 1); }
    else if (e.key === ' ') { e.preventDefault(); primary(); }
  });
  if (!still && 'IntersectionObserver' in window) new IntersectionObserver(es => { st.visible = es.some(e => e.isIntersecting); if (st.visible) { st.lastTs = 0; loop(); } }).observe(box);

  const sc = {
    ...T, svg: d3.select(svgEl), w: W, h: H, steps, el: box,
    layer: name => d3.select(svgEl).append('g').attr('class', name ? 'sc-layer-' + name : null),
    // (an embed that opens at the end of a step marks it once the visual's own code has run: what it
    // adds after sc.draw() would otherwise read as appearing in that step)
    draw(fn) { drawFn = fn; frame(); loop(); if ((opts.play === 1 || opts.play === '1') && !still && st.t < limit) playTo(Math.floor(st.t) + 1); else if (marksOn && st.t >= 1) setTimeout(() => { if (!st.playing) arrive(); }); return sc; },
    // a redraw from the visual (a slider, a button): the learner is changing the picture, so the
    // step's marks go, and the pictures taken before are no longer of this drawing
    redraw: () => { if (marksOn) { snaps.clear(); clearMarks(svgEl); box.__marks = null; } frame(); },
    // a slider or other control under the caption: sc.control(ctx.slider(...)). With { id }, steps can
    // switch it off (step.off: [id]) and sc.enable(id, false) does it from the visual's own code
    control(node, o = {}) {
      controls.hidden = false; controls.append(node);
      if (o.id) { named.set(String(o.id), node); if (stepRules(String(o.id))) enable(node, !offNow(String(o.id))); }
      return node;
    },
    enable,
    goto: k => rest(idx(k) + 1), play: k => { st.t = idx(k); playTo(idx(k) + 1); },
    get t() { return st.t; },
  };
  // (part: the frame of a check sheet it was drawn in, app/vizcheck.js; visuals check learns each variant's steps from it)
  (window.__scenes ||= []).push({ name: opts.name || null, part: box.closest('[data-part]')?.dataset.part ?? null, steps: steps.map(s => ({ id: s.id, title: plain(s.title), dur: s.dur || 2.5, read: readTime(s) })), ambient: !!spec.ambient });
  return sc;
}
