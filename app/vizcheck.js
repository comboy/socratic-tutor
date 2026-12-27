// `bin/learn viz-check`: draw a message's (or a markdown file's) viz blocks in headless Chrome, the
// way the app draws them, in the light and the dark theme; report what can be measured (JS errors,
// error boxes, text over text, text under a shape, text that can't be read against its background
// in one theme, text cut off at the drawing's edge, tiny text, a drawing wider than the message) and save PNGs for the tutor to look at.
//
// Why: `post` only parses a drawing. One evening four drawings went out wrong (hidden labels, a
// helix running the wrong way, a colour that meant something else, a "collision" that didn't
// touch) and each was caught only by a subagent rendering a copy by hand. Half of those a machine
// can measure; the other half need eyes, which is what the PNGs are for. The learner prefers a
// fast reply that is checked right after and corrected in place (`post --corrects`) over a slower
// one checked first, so this is made to run in the background after posting.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const S = require('./store');

const WEB = path.join(S.CODE, 'web');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*viz[ \t]+([A-Za-z0-9_-]+)[^\n]*\n([\s\S]*?)^ {0,3}\1[ \t]*$/gm;

// The page: the app's own styles and renderer around one message, nothing else.
const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/vendor/katex/katex.min.css"><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/tree.css">
<script src="/vendor/d3.min.js"></script><script src="/vendor/marked.min.js"></script><script src="/vendor/katex/katex.min.js"></script><script src="/vendor/katex/mhchem.min.js"></script>
<style>html, body { height: auto; overflow: visible; } body { display: block; } .thread { margin: 0; }</style></head>
<body><div class="thread"><article class="msg msg-tutor kind-message hl-scope"><div class="md msg-body" id="body"></div></article></div>
<script type="module">
  window.__vizStill = !new URLSearchParams(location.search).has('live');   // scenes (web/viz/scene.js) draw the one moment asked for and never run (live: they run, to see that the motion itself works)
  const theme = new URLSearchParams(location.search).get('theme');
  if (theme) document.documentElement.dataset.theme = theme;
  try {
    const { configure, renderInto } = await import('/js/rich.js');
    const d = await (await fetch('/__data')).json();
    configure({ terms: d.glossary, media: { slug: d.slug || 'x', index: d.media || {} }, legend: d.legend || [], skills: d.skills || [], target: d.target || null });
    const body = document.getElementById('body');
    // prepared visuals are fetched: wait for them, with no limit of its own (it gave up after 10 s and the
    // check went on with the box still loading: an "empty" drawing blamed on the visual, and no steps
    // found, so a stepped visual was checked as one frame). The checker's load limit decides, and retries.
    const loaded = async () => { while (window.__vizLoading) await new Promise(r => setTimeout(r, 25)); };
    if (d.parts) {
      // A sheet of frames (visuals check): each part is its own message as far as highlighting goes,
      // so what one frame lights up (a step's hl, ?hl=) is not what the last frame on the page pinned.
      // (and the checker is told before each one starts, so a part whose set-up is slow or never ends can be named)
      for (const [i, part] of d.parts.entries()) {
        await fetch('/__at?i=' + i + '&run=' + new URLSearchParams(location.search).get('run')).catch(() => {});
        const sec = document.createElement('div'); sec.className = 'hl-scope'; sec.dataset.part = i; body.append(sec);
        renderInto(sec, part, { scope: false });
        await loaded();
      }
    } else { renderInto(body, d.text, { scope: false }); await loaded(); }
    // (the app loads images lazily: one far down a long page never starts loading here, and a check that
    // waits for it never ends. Load them all now, and give a slow one 8 s, not for ever.)
    for (const i of document.images) i.loading = 'eager';
    await Promise.race([Promise.all([...document.images].map(i => i.complete ? null : new Promise(r => { i.onload = i.onerror = r; }))), new Promise(r => setTimeout(r, 8000))]);
    window.__slowImages = [...document.images].filter(i => !i.complete).map(i => i.getAttribute('src'));
    await document.fonts?.ready;
  } catch (e) { window.__failed = String(e.stack || e); }
  window.__done = true;
</script></body></html>`;

// Runs in the page. -> [{ type, w, h, rect: [x, y, w, h], problems: [{ kind, text }], notes: [...] }]
// Thresholds are deliberately loose: a false alarm costs the tutor a look at a PNG it should look
// at anyway; a miss costs the learner a wrong drawing.
function analyse() {
  const body = document.getElementById('body');
  const style = document.createElement('style');
  // text is found by hit-testing, and drawings often switch pointer events off on labels
  style.textContent = '#body .viz, #body .viz * { pointer-events: auto !important; }';
  document.head.append(style);
  const short = s => { s = String(s).replace(/\s+/g, ' ').trim(); return s.length > 40 ? s.slice(0, 39) + '…' : s; };
  const opacityOf = el => { let o = 1; for (let n = el; n && n.nodeType === 1; n = n.parentNode) o *= Number(getComputedStyle(n).opacity) || 0; return o; };
  // A computed colour -> [r, g, b (0-255), alpha]. Chrome gives rgb()/rgba() for plain colours, but
  // color(srgb r g b / a), 0-1, for a color-mix(in srgb, …), and oklab(…) and the like for a mix in
  // another space: those are painted on a canvas and read back. (A shape whose fill was not understood
  // was skipped, and dark text on a light mixed fill was then "invisible" against the panel behind it.)
  let dab = null;
  const rgba = c => {
    c = String(c).trim();
    const m = c.match(/^rgba?\(([^)]+)\)$/) || c.match(/^color\(srgb\s+([^)]+)\)$/);
    if (m) {
      const p = m[1].split(/[,\s\/]+/).filter(Boolean).map(Number), k = c.startsWith('color') ? 255 : 1;
      return p.length >= 3 && p.every(Number.isFinite) ? [p[0] * k, p[1] * k, p[2] * k, p[3] ?? 1] : null;
    }
    if (!/^[a-z0-9-]+\([^()]*\)$/.test(c) || c.startsWith('url(')) return null;   // none, a gradient, a pattern
    try {
      dab ||= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      dab.clearRect(0, 0, 1, 1); dab.fillStyle = '#010203'; dab.fillStyle = c;
      if (dab.fillStyle === '#010203') return null;   // not a colour the canvas knows
      dab.fillRect(0, 0, 1, 1);
      const d = dab.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    } catch { return null; }
  };
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // an SVG rectangle (x, y, w, h in the user space of matrix m) -> its box on screen; how far box b reaches past box c
  const quad = (m, x, y, w, h) => { const xs = [], ys = []; for (const [px, py] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) { xs.push(m.a * px + m.c * py + m.e); ys.push(m.b * px + m.d * py + m.f); } return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }; };
  const past = (b, c) => Math.max(c.left - b.left, b.right - c.right, c.top - b.top - 2, b.bottom - c.bottom - 2);
  const out = [];
  for (const viz of body.querySelectorAll('.viz')) {
    if (viz.parentElement.closest('.viz')) continue;   // a drawing inside a drawing (viz steps): its parent covers it
    const box = viz.getBoundingClientRect();
    const r = { type: [...viz.classList].find(c => c.startsWith('viz-') && c !== 'viz-error')?.slice(4) || '?', rect: [box.x + scrollX, box.y + scrollY, box.width, box.height], problems: [], notes: [], lit: [...((viz.closest('.hl-scope') || {}).__pinned || [])], part: viz.closest('[data-part]') ? Number(viz.closest('[data-part]').dataset.part) : null };
    out.push(r);
    const bad = (kind, text) => { if (!r.problems.some(p => p.kind === kind && p.text === text)) r.problems.push({ kind, text }); };
    if (viz.classList.contains('viz-error')) { bad('error', viz.querySelector('.viz-err-msg')?.textContent || 'error box'); continue; }
    // (a prepared visual still being fetched is an empty box with a frame: measured, it passed as "ok", #177)
    if (viz.classList.contains('viz-loading')) { bad('empty', 'it had not finished loading when it was measured: nothing of it was checked (run the check again; a machine this busy: LEARN_VIZ_LOAD=30)'); continue; }
    if (box.height < 8 || !viz.querySelector('svg, canvas, img, div, table, span')) { bad('empty', 'the drawing is empty (nothing was appended to el)'); continue; }
    if (viz.scrollWidth > viz.clientWidth + 2) bad('wide', `the drawing is ${viz.scrollWidth}px wide in a ${viz.clientWidth}px column: it scrolls or is cut off (use a viewBox with width 100%)`);
    // Bars are read by length, so the bars of one chart must start at the same x: a chart whose bars
    // each began where their own label ended passed every other check (nothing overlapped) and showed
    // a 90 shorter than it should be next to a 95. Measured on the built-in bar marks (.bars > .bar-track
    // > .bar-fill: viz bars, viz softmax, a viz js that builds on them), where it cannot be a false alarm;
    // hand-drawn SVG rects are not guessed at (stacked and floating bars rightly start apart): eyes, on the PNG.
    for (const chart of viz.querySelectorAll('.bars')) {
      const tracks = [...chart.querySelectorAll('.bar-track')].map(t => ({ t: t.getBoundingClientRect(), f: t.querySelector('.bar-fill')?.getBoundingClientRect() })).filter(x => x.t.width > 0);
      const xs = tracks.map(x => x.t.left), gap = xs.length ? Math.max(...xs) - Math.min(...xs) : 0;
      if (gap > 1.5) bad('baseline', `the bars of one chart start at different x (up to ${Math.round(gap)}px apart), so their lengths can't be compared: give the labels one column`);
      else if (tracks.some(x => x.f && x.f.width > 0 && Math.abs(x.f.left - x.t.left) > 1.5)) bad('baseline', 'a bar does not start at the zero end of its track: lengths can\'t be compared');
    }
    // One id on two elements of a drawing: url(#id) finds the first, so the second gradient, clip path
    // or marker silently wears the first one's (ctx.uid('x') gives the same id on every call, on purpose:
    // it is called once to define and again to refer; a second gradient made with the same name broke
    // without an error, and took two agents a debugging round to find).
    {
      const byId = new Map();
      for (const e of viz.querySelectorAll('[id]')) if (e.id) byId.set(e.id, [...(byId.get(e.id) || []), e.tagName]);
      for (const [id, tags] of byId) if (tags.length > 1) bad('dupid', `id "${short(id)}" is on ${tags.length} elements (${[...new Set(tags)].map(x => '<' + x + '>').join(', ')}): url(#…) and href find only the first, so the other${tags.length > 2 ? 's are' : ' is'} never used. ctx.uid(name) gives the same id every time it is called with one name: give each its own (ctx.uid('grad' + i))`);
    }
    // every piece of text a reader sees: SVG <text>, and text nodes of the HTML parts
    const texts = [];
    // (a label of several lines is measured line by line: the box around all of it has empty corners)
    const svgTexts = [...viz.querySelectorAll('svg text')].flatMap(t => { const ts = [...t.children].filter(c => c.tagName.toLowerCase() === 'tspan' && !c.hasAttribute('data-vt'));   /* data-vt: a glossary term inside a line, not a line */ return ts.length > 1 ? ts : [t]; });
    for (const t of svgTexts) {
      const s = t.textContent.trim(); if (!s) continue;
      if (!t.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || opacityOf(t) < 0.05) continue;
      const b = t.getBoundingClientRect(); if (b.width < 1 || b.height < 1) continue;
      const m = t.getScreenCTM(), scale = m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 1;
      texts.push({ el: t, s, b, px: parseFloat(getComputedStyle(t).fontSize) * scale, svg: t.ownerSVGElement, line: t.tagName.toLowerCase() === 'tspan', turned: !!m && (Math.abs(m.b) > 0.01 || Math.abs(m.c) > 0.01) });
    }
    const walker = document.createTreeWalker(viz, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode, p = n.parentElement, s = n.nodeValue.trim();
      if (!s || p.closest('svg, details, script, style, button, input, select, .katex-mathml')) continue;
      if (!p.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const range = document.createRange(); range.selectNodeContents(n);
      // (text that wraps is measured line by line: the one box around a bold or term span that runs
      // over two lines covers both lines whole, and whatever stands next to it on the last line
      // then "overlaps" it)
      // (text its own box cuts short with an ellipsis ends where the box does: the rest isn't painted,
      // and counted as there it "overlapped" whatever stands beside the box)
      let clip = null;
      for (let a = p; a && viz.contains(a) && !clip; a = a.parentElement) { const cs = getComputedStyle(a); if (cs.textOverflow === 'ellipsis' && cs.overflowX !== 'visible') clip = a.getBoundingClientRect(); }
      for (let b of range.getClientRects()) {
        if (clip) { const l = Math.max(b.left, clip.left), r2 = Math.min(b.right, clip.right); b = { left: l, right: r2, top: b.top, bottom: b.bottom, width: r2 - l, height: b.height }; }
        if (b.width < 1 || b.height < 1) continue;
        texts.push({ el: p, s, b, px: parseFloat(getComputedStyle(p).fontSize), html: true, katex: !!p.closest('.katex') });
      }
    }
    // glyphs fill roughly the middle of their line box: compare those, so neighbouring lines don't count
    const ink = t => { const pad = Math.min(t.b.height * 0.22, 5); return { l: t.b.left, r: t.b.right, t: t.b.top + pad, b: t.b.bottom - pad }; };
    for (const t of texts) {
      // can it be read against what's behind it? (black text is the SVG default: gone in the dark theme)
      const fg = rgba(t.html ? getComputedStyle(t.el).color : getComputedStyle(t.el).fill);
      if (fg && fg[3] > 0.05) {
        const k = ink(t), x = (k.l + k.r) / 2, y = (k.t + k.b) / 2;
        let bg = null;
        for (const u of document.elementsFromPoint(x, y)) {
          // (HTML text sits on its own element's background first: a number in a filled badge)
          if ((u === t.el && !t.html) || (u !== t.el && t.el.contains(u)) || u.closest('text') === t.el || u.tagName === 'text' || u.tagName === 'tspan') continue;
          const cs = getComputedStyle(u), c = rgba(u.closest('svg') && u.tagName !== 'svg' ? cs.fill : cs.backgroundColor);
          if (c && c[3] * (u.closest('svg') && u.tagName !== 'svg' ? Number(cs.fillOpacity || 1) * opacityOf(u) : 1) >= 0.5) { bg = c; break; }
        }
        if (bg) {
          const cr = contrast(fg, bg);
          if (cr < 1.6) bad('faint', `"${short(t.s)}" is ${cr < 1.25 ? 'invisible' : 'barely visible'} against what is behind it (contrast ${cr.toFixed(1)}; draw text with fill var(--fg) or var(--muted), not a fixed black or white)`);
          else if (cr < 2.2 && !r.notes.some(x => x.startsWith('low contrast'))) r.notes.push(`low contrast: "${short(t.s)}" against what is behind it (${cr.toFixed(1)}; 3 or more reads comfortably)`);
        }
      }
      if (!t.katex && t.px < 9.5) bad('tiny', `"${short(t.s)}" is drawn at ${t.px.toFixed(1)}px (hard to read; keep text at 11px or more on screen)`);
      if (t.svg) {
        // What cuts SVG text off: every <svg> above it that hides its overflow. The outermost clips at
        // its element box, an inner one at its viewport (x, y, width, height). And the viewBox: an svg
        // drawn larger than its viewBox needs (width 100% with a fixed height, in a wide column) shows
        // what lies beside the viewBox only at that width; in a narrower column the same text is cut
        // (a label that passed the check at 900px lost its first letter in the app's column).
        // Sideways the limit is under a pixel: a label that began 1.9px left of the edge (text-anchor
        // end, x too small) lost its first letter on screen, "reach" read "each", and passed at 2px.
        // (Up and down a line box has room around the glyphs, so `past` allows 2px there, and 2 more here.)
        // Not for turned text: its box carries the line's room above the letters sideways (a rotated
        // axis label 1px "past" the edge is whole), so the 2px rule stays for it.
        const side = (b, c) => (t.turned ? 0 : Math.max(c.left - b.left, b.right - c.right));
        let cut = 0, off = 0, vbox = null, cutX = 0, offX = 0;
        for (let s = t.svg; s; s = s.ownerSVGElement) {
          if (getComputedStyle(s).overflow === 'visible') continue;
          let port = s.getBoundingClientRect();
          if (s.ownerSVGElement) { const m = s.parentNode.getScreenCTM?.(); port = m ? quad(m, s.x.baseVal.value, s.y.baseVal.value, s.width.baseVal.value, s.height.baseVal.value) : null; }
          if (port) { cut = Math.max(cut, past(t.b, port)); cutX = Math.max(cutX, side(t.b, port)); }
          const vb = s.viewBox?.baseVal, m = s.getScreenCTM?.();
          if (vb && vb.width > 0 && vb.height > 0 && m) { const q = quad(m, vb.x, vb.y, vb.width, vb.height), d = past(t.b, q); if (d > off || side(t.b, q) > Math.max(offX, 0.75)) { off = Math.max(off, d); offX = Math.max(offX, side(t.b, q)); vbox = vb; } }
        }
        if (cut > 2 || cutX > 0.75) bad('cut', `"${short(t.s)}" runs ${Math.max(1, Math.round(cut))}px past the edge of the drawing and is cut off`);
        else if (off > 2 || offX > 0.75) bad('cut', `"${short(t.s)}" lies ${Math.max(1, Math.round(off))}px outside the svg's viewBox (${[vbox.x, vbox.y, vbox.width, vbox.height].map(v => +v.toFixed(1)).join(' ')}): it shows only while the svg is drawn wider or taller than its viewBox, and is cut off in a narrower column (keep text inside the viewBox, or set overflow: visible)`);
      }
      const vb = viz.getBoundingClientRect();
      if (t.b.right > vb.right + 2 || t.b.left < vb.left - 2) bad('cut', `"${short(t.s)}" sticks out of the drawing's box`);
      // is something painted over it? hit-test a grid of points on the text: a shape drawn after a
      // label hides it whole or in part (a thin line through one spot is normal and not counted)
      if (!t.katex) {
        const k = ink(t), covers = new Map();
        let n = 0, hit = 0; const cols = new Set();
        for (let xi = 0; xi < 9; xi++) for (const fy of [0.25, 0.5, 0.75]) {
          const x = k.l + (k.r - k.l) * (xi + 0.5) / 9, y = k.t + (k.b - k.t) * fy;
          n++;
          const top = document.elementFromPoint(x, y);
          if (!top || top === t.el || t.el.contains(top) || top.contains(t.el) || !viz.contains(top)) continue;
          if (top.closest('text') === t.el || (t.html && !top.closest('svg') && getComputedStyle(top).backgroundColor === 'rgba(0, 0, 0, 0)')) continue;
          if (top.tagName.toLowerCase() === 'text' || top.tagName.toLowerCase() === 'tspan' || (!top.closest('svg') && top.textContent.trim())) continue;   // text over text: reported as overlap
          // (a shape the label is drawn over is under it, not over it: in one svg, later is on top. At a
          // small scale the hit area of a few glyphs is narrower than their box, so points at its edge
          // fall through to the background behind: every axis number on a filled backdrop was "partly
          // hidden under <rect>" in a phone's column, #194)
          if (top.ownerSVGElement && top.ownerSVGElement === t.el.ownerSVGElement && (top.compareDocumentPosition(t.el) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
          const cs = getComputedStyle(top);
          const inSvg = top.closest('svg') && top.tagName.toLowerCase() !== 'svg';
          // a hit on a stroke-only shape is its line; on a filled one, its fill
          const filled = inSvg && cs.fill !== 'none' && Number(cs.fillOpacity || 1) > 0;
          const alpha = opacityOf(top) * (inSvg ? (filled ? Number(cs.fillOpacity || 1) : Number(cs.strokeOpacity || 1)) : 1);
          if (alpha < 0.55) continue;
          hit++; cols.add(xi); covers.set(top.tagName.toLowerCase(), (covers.get(top.tagName.toLowerCase()) || 0) + 1);
        }
        if (cols.size >= 2 && hit / n >= 0.15) bad('covered', `"${short(t.s)}" is ${hit / n > 0.6 ? 'hidden' : 'partly hidden'} under ${[...covers.keys()].map(x => '<' + x + '>').join(', ')} drawn over it (${Math.round(100 * hit / n)}% of it; move the label clear, or draw labels last)`);
      }
    }
    for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i], c = texts[j];
      if (a.el === c.el || a.el.contains(c.el) || c.el.contains(a.el) || (a.line && c.line && a.el.parentNode === c.el.parentNode)) continue;
      if (a.katex && c.katex) continue;   // KaTeX stacks its own boxes
      const A = ink(a), C = ink(c);
      const w = Math.min(A.r, C.r) - Math.max(A.l, C.l), hgt = Math.min(A.b, C.b) - Math.max(A.t, C.t);
      if (w <= 1.5 || hgt <= 1.5) continue;
      const small = Math.min((A.r - A.l) * (A.b - A.t), (C.r - C.l) * (C.b - C.t));
      if (w * hgt > 0.12 * small) bad('overlap', `"${short(a.s)}" and "${short(c.s)}" overlap`);
    }
    // How much there is to read in the picture itself (not its caption, legend or controls): see BUSY below.
    {
      const PROSE = '.viz-caption, .viz-title, .sc-text, .sc-bar, .visual-note, .viz-legend, .slider, .sliders, .steps-bar, .md, figcaption';
      const els = new Set(), said = new Set();
      let words = 0;
      for (const t of texts) {
        // (an HTML label whose term got a glossary span, web/viz/terms.js, is still one label)
        const split = t.html && (t.el.closest('.viz-term')?.parentElement || (t.el.querySelector(':scope > .viz-term') ? t.el : null));
        const el = t.svg ? (t.el.closest('text') || t.el) : split || t.el;
        const prose = t.html && el.closest(PROSE);
        if (t.katex || (prose && prose !== viz && viz.contains(prose)) || ((t.svg || split) && els.has(el))) continue;
        els.add(el);
        // (the same words on twenty ions are read once: a label is counted by what it says)
        const ws = (t.svg || split ? el.textContent : t.s).trim().split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)), key = ws.join(' ').toLowerCase();
        if (!ws.length || said.has(key)) continue;
        said.add(key); words += ws.length;
      }
      r.density = { labels: said.size, words };
    }
    if (viz.querySelector('input[type=range], .steps-bar, button')) r.notes.push('interactive (slider, steps or buttons): only the first state was checked');
  }
  style.remove();
  return out;
}

const LABEL = { error: 'error box', empty: 'empty', wide: 'too wide', tiny: 'tiny text', cut: 'text cut off', covered: 'hidden text', faint: 'unreadable text', overlap: 'overlapping text', baseline: 'bars not aligned', dupid: 'one id twice' };

// names: a file name per drawing instead of its number (visuals check: one per --with variant)
// parts: the same text cut into pieces of one drawing each, drawn one after the other, each its own highlight scope.
//        With parts, drawing #k IS part k: what the page drew is matched to it by the part it was drawn in, never by
//        counting (a part that was not read as a drawing once shifted every later PNG onto the wrong name), and a
//        part that drew nothing is a problem of that drawing.
// labels: what to call each drawing in an error (visuals check: "step 2: its title")
// live: let the scenes run for that many seconds, with Play all pressed on the first one; the result's `live` says how far it got
const blocksOf = text => {
  // (a prepared visual, ![…](visual:name?step=2), is a drawing too; outside code fences)
  const fenced = [...String(text).matchAll(FENCE)];
  return [...fenced.map(m => ({ at: m.index, type: m[2].toLowerCase() })),
    ...[...String(text).matchAll(/!\[[^\]\n]*\]\(visual:([a-z0-9][a-z0-9-]*)[^)\s]*\)/g)].filter(m => !fenced.some(f => m.index > f.index && m.index < f.index + f[0].length)).map(m => ({ at: m.index, type: 'visual ' + m[1] }))]
    .sort((a, b) => a.at - b.at).map(b => ({ type: b.type, line: text.slice(0, b.at).split('\n').length }));
};
// Runs in the page during a live run, every fraction of a second: where the first scene is, and (press) the
// learner's own buttons to keep it going: Play all once, or, on a scene too short to have one, Next whenever it rests.
function liveStep(press) {
  const s = document.querySelector('#body .viz-scene');
  if (!s) return null;
  const main = s.querySelector('.sc-bar .sc-main'), all = s.querySelector('.sc-bar .btn-quiet'), c = (s.querySelector('.sc-count')?.textContent || '').match(/(\d+)\s*\/\s*(\d+)/);
  const st = { step: c ? Number(c[1]) : 0, of: c ? Number(c[2]) : 0, playing: s.classList.contains('sc-playing'), ended: !!main && /Replay/.test(main.textContent), pressed: window.__livePressed || null };
  if (!press || !main || st.playing || st.ended) return st;
  if (all) { if (!window.__livePressed) { window.__livePressed = st.pressed = 'Play all'; all.click(); } }
  else { window.__livePressed = st.pressed = 'Next'; main.click(); }
  return st;
}
// A second look in a narrow column. The message column is as wide as the window leaves it: about 1040px
// on a wide screen, about 640 on a 1366px laptop with the topic tree (330) and the dock (400) both open.
// A drawing that passed at 900 had "some text overlaps slightly" where the learner read it. So after the
// two themes the page is loaded once more at this width, and what is wrong only there is reported with
// that said. In the dark theme only: what changes with the width is where things land, not their colours,
// and each pass costs about a quarter more time (a label that turns faint over a line only in the light
// theme and only there is missed: seen once). Loaded again, not resized: a drawing that measures its
// text or its box when it draws must do that at the width it is shown at. 0 switches it off.
const NARROW = 640;
// How busy a picture may be before the check says so. Why at all: nothing overlapped in a drawing with
// some 45 labels, so it passed, and the learner said of it "very hard to read, going back to it a few times …
// the list is long … hard to tell what's belonging to where" (and of two such stacked to compare: "trying
// to play find the differences and I'm lost"). Reading a busy picture costs more than reading the same
// thing as prose. Counted: the labels in the picture itself (SVG text, and the text of HTML marks; not the
// caption, the legend or the controls), each distinct wording once (the same symbol on twenty marks is read
// once), and their words. The numbers are always reported, so two variants can be compared; above the
// line there is a warning, never a refusal: the author may have a reason (a table drawn as a picture).
// Where the line is: on the prepared visuals of two real topics (18 visuals, 87 frames, 2026-12-01) the
// two embeds the learner complained of had 41 labels / 216 words and 49 / 313. All frames: 4 to 56
// labels, 13 to 313 words, median about 23 / 95; the plain ones 8 to 27 labels and 20 to 115 words. The line is just under the lighter of the
// two complaints, on either count: it puts 5 of the 18 visuals over it in some frame (a table drawn in
// the picture, a still with side notes), and none of the plain ones. One learner, one complaint with
// numbers: more evidence should move it, and probably down.
const BUSY = { labels: 40, words: 200 };
const busy = d => (d && (d.labels >= BUSY.labels || d.words >= BUSY.words)
  ? `busy: ${d.labels} labels, ${d.words} words in one picture (the line is ${BUSY.labels} labels or ${BUSY.words} words). The learner reads a busy picture slower than prose and has to come back to it; one idea per drawing: a barer default, the rest on request (a parameter, a second panel, a step), or said in the text. A warning, not a refusal: you may have a reason.`
  : null);
const densityLine = d => (d.density && d.density.labels ? `in the picture: ${d.density.labels} label${d.density.labels === 1 ? '' : 's'}, ${d.density.words} word${d.density.words === 1 ? '' : 's'}` : null);
// what to add to a problem's line: seen in one theme only, or only in the narrow column
const only = p => (p.narrow ? ` (only at ${p.narrow}px wide: ${p.narrow <= 600 ? 'a phone\'s column' : 'the column with the side panels open'})` : p.themes.length < 2 ? ` (${p.themes[0]} theme only)` : '');
// Headless Chrome itself fails now and then on a busy machine (killed, crashed, too slow to start or
// to answer: a full test run lost one in five on 12-01, the 12-03 runs each needed a re-run, a
// three-drawing check gave up after 168 s and passed in 10 s when run again). That is not the
// drawing's doing, so the check draws once more in a fresh Chrome and says so in its result
// (`retried`), as it does for anything that went wrong before the page had its drawings (the
// drawing had not run yet). A page that hung while Chrome itself still answered is most likely a
// drawing in an endless loop, but not surely: a check hung for over two minutes at 100% CPU and the
// same message passed in 5 s three times after (#303). So that is drawn once more too, and only a
// second hang is called the drawing's. Not drawn again: a set-up that outlasts the load limit, a JS
// error, or a drive, whose actions have already been done once.
async function check(opts) {
  try { return await checkOnce(opts); }
  catch (e) {
    if (!(e.chromeFailed || e.hung) || opts.drive) throw e;
    const first = e.message.split('\n')[0], what = e.hung ? 'the check hung' : 'headless Chrome failed';
    let r;
    try { r = await checkOnce(opts); }
    catch (e2) {
      if (e.hung && e2.hung) e2.message += ' It hung the same way twice, in two Chromes: the drawing\'s doing, not Chrome\'s.';
      else e2.message += ` (a first try had failed${e.hung ? '' : ' in Chrome'} too: ${first})`;
      throw e2;
    }
    r.retried = `${what} on the first try (${first.length > 200 ? first.slice(0, 199) + '…' : first}); drawn again in a fresh Chrome`;
    return r;
  }
}
const tries = { drawn: 0, checks: 0 };
async function checkOnce({ text, topic = null, label = 'check', outDir = null, width = 900, narrow = NARROW, live = 0, names = null, parts = null, labels = null, keep = null, drive = null, log = () => {} }) {
  const blocks = parts ? parts.map(p => blocksOf(p)[0] || { type: 'not a drawing', line: null }) : blocksOf(text);
  if (!blocks.length) return { drawings: [], errors: [], dir: null, none: true };
  // (tests: LEARN_VIZ_TEST_HOLD=n: in the first n checks of this process the check page is never served, as a Chrome that never gets going)
  const hold = ++tries.checks <= (Number(process.env.LEARN_VIZ_TEST_HOLD) || 0);
  const { launch, chromePath, reapOrphans } = await import(path.join(S.CODE, 'test', 'lib', 'chrome.mjs'));
  if (!chromePath()) throw new Error('viz-check needs Chrome or Chromium to draw with, and found none (install one, or set CHROME=/path/to/it; `bin/learn doctor` shows where it looks)');
  // (a check killed outright, by an agent's time limit, could not stop its Chrome: the next one does)
  if (tries.checks === 1) reapOrphans();
  const meta = topic ? S.loadTopicMeta(topic) : {};
  const data = { text, parts, slug: topic, glossary: topic ? S.readGlossary(topic) : [], legend: Array.isArray(meta.legend) ? meta.legend : [], media: topic ? S.readMedia(topic) : {},
    skills: Array.isArray(meta.skills) ? meta.skills : [], target: Number(meta.target) || null };   // (ctx.skills(): a skill map draws the tree as it stands)
  const server = http.createServer((req, res) => {
    progress.moved = Date.now();
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const send = (code, body, type) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    if (p === '/__check.html') { progress.asked++; if (hold) return; return send(200, PAGE, MIME['.html']); }   // (hold: a test's page that never loads)
    if (p === '/__at') { const q = new URL(req.url, 'http://x').searchParams; if (q.get('run') === String(progress.run)) progress.at = Number(q.get('i')); return send(200, 'ok', 'text/plain'); }
    // (the drawings' own buttons in the learner's language, as they will see them: Polish labels are longer)
    if (p === '/js/settings.js') return send(200, require('./payloads').settingsJs(), MIME['.js']);
    if (p === '/__data') { progress.data++; return send(200, JSON.stringify(data), MIME['.json']); }
    // (tests: LEARN_VIZ_TEST_SLOW=ms: the first prepared visual each check serves comes that late, as on a busy machine)
    if (p.startsWith('/visuals/') && Number(process.env.LEARN_VIZ_TEST_SLOW) && !progress.slowed) { progress.slowed = true; return setTimeout(() => server.emit('request', req, res), Number(process.env.LEARN_VIZ_TEST_SLOW)); }
    if (p.startsWith('/visuals/')) { const src = require('./visuals').serve(p); return src == null ? send(404, 'not found', 'text/plain') : send(200, src, MIME['.js']); }
    const mm = p.match(/^\/media\/([a-z0-9][a-z0-9-]*)\/([^/]+)$/);
    let file = mm ? (topic && mm[1] === topic && S.MEDIA_NAME.test(mm[2]) ? path.join(S.mediaDir(topic), mm[2]) : null) : path.normalize(path.join(WEB, p));
    if (!file || (!mm && !file.startsWith(WEB + path.sep)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, 'not found', 'text/plain');
    send(200, fs.readFileSync(file), MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  });
  await new Promise((res, rej) => { server.once('error', rej); server.listen(0, '127.0.0.1', res); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = outDir || path.join(S.STATE, 'viz-check', label.replace(/[^\w.-]+/g, '-'));
  // The folder starts empty, so a PNG in it is of this run: except the ones the caller says are still
  // true and wants left (keep(file name): visuals check, the variants of an earlier run of the same file).
  if (keep && fs.existsSync(dir)) { for (const f of fs.readdirSync(dir)) if (!keep(f)) fs.rmSync(path.join(dir, f), { recursive: true, force: true }); }
  else fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  let page, starts = null, late = null;
  // which part the page said it is drawing (GET /__at), in which load of the page; how often the page
  // was asked for (asked) and asked for its drawings (data: from then on its drawing code may run)
  const progress = { run: 0, at: -1, asked: 0, data: 0, moved: Date.now() };
  // The whole check has a deadline: whatever goes wrong in Chrome (a drawing in an endless loop, a
  // page that never settles), the caller gets an error in bounded time, never a silent hang.
  // (a test's held page has 6 s: the check after it has the usual time)
  const limit = (hold ? 6 : Number(process.env.LEARN_VIZ_DEADLINE) || 150 + 2 * live + Math.min(240, 6 * blocks.length)) * 1000;
  let giveUp;
  const gaveUp = new Promise((_, rej) => { giveUp = rej; });
  gaveUp.catch(() => {});
  const gaveUpAfter = why => { if (late) return; late = `viz-check gave up after ${why}: headless Chrome did not finish drawing (nothing was checked)`; starting.abort(); giveUp(new Error(late)); };
  const starting = new AbortController();
  const deadline = setTimeout(() => gaveUpAfter(`${Math.round(limit / 1000)} s`), limit);
  // And long before that, a check in which nothing moves any more (the page asks for nothing, Chrome
  // answers no command) has hung: it is stopped and drawn again, instead of holding up a tutor for the whole
  // deadline (#303). A check takes about 5 s; 45 s without a sign is a hang on a busy machine too.
  const stall = Math.max((Number(process.env.LEARN_VIZ_STALL) || 45) * 1000, process.env.LEARN_VIZ_LOAD ? Number(process.env.LEARN_VIZ_LOAD) * 1000 + 15000 : 0);
  const watch = setInterval(() => { if (Date.now() - progress.moved > stall) gaveUpAfter(`${Math.round(stall / 1000)} s without a sign of life`); }, 500);
  const drawings = blocks.map((b, i) => ({ n: i + 1, ...b, problems: [], notes: [], png: {} }));
  const errors = [], slow = [];
  // The page has this long to load and draw. With parts (a visual's frames) the clock starts again
  // with every part, so a sheet of many frames is not cut short for being many; a page that draws
  // nothing new for that long is given up on, and the error names the part it was on.
  const loadLimit = (Number(process.env.LEARN_VIZ_LOAD) || 12) * 1000;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pageDone = async () => {
    let seen = progress.at, last = Date.now();
    for (;;) {
      if (progress.at !== seen) { seen = progress.at; last = Date.now(); }
      const left = last + loadLimit - Date.now();
      if (page.dead) throw new Error(page.dead);
      if (left <= 0 || late) return false;
      // (a page busy in a drawing's set-up doesn't answer: the limit holds without it)
      let timer;
      const v = await Promise.race([page.eval('!!window.__done').catch(() => null), new Promise(r => { timer = setTimeout(() => r('late'), left); })]);
      clearTimeout(timer);
      if (v === true) return true;
      if (v !== 'late') await sleep(150);
    }
  };
  const stuckOn = () => {
    const k = progress.at, b = blocks[k];
    if (!parts || !b) return `while drawing the message (${blocks.length} drawing${blocks.length > 1 ? 's' : ''})`;
    return `while drawing #${k + 1} of ${blocks.length}: ${b.type}${labels?.[k] ? ', ' + labels[k] : ''}`;
  };
  let scenes = [], liveState = null, narrowAt = 0, launching = false, drewOnce = false;
  const run = async () => {
    launching = true;
    page = await (starts = launch({ width, height: 900, signal: starting.signal }));
    launching = false;
    progress.moved = Date.now();
    for (const k of ['eval', 'size', 'dark', 'png', 'nav']) { const f = page[k]; page[k] = async (...a) => { const v = await f.apply(page, a); progress.moved = Date.now(); return v; }; }
    if (late) { try { await page.close(); } catch {} return; }
    // (the last pass: once more in the narrow column, see NARROW; not for a live or driven run, or a check that is itself that narrow)
    narrowAt = !live && !drive && narrow && narrow <= width - 100 ? narrow : 0;
    for (const pass of live || drive ? ['dark'] : ['light', 'dark', ...(narrowAt ? ['narrow-dark'] : [])]) {
      if (late) return;
      const slim = pass.startsWith('narrow-'), theme = pass.replace('narrow-', ''), pw = slim ? narrowAt : width;
      await page.size(pw, 900);
      await page.dark(theme === 'dark');
      page.errors.length = 0;
      // (a load that never finishes was seen once in ~40 runs on a busy machine: try again before giving up)
      // (Chrome gone, or failing to load the page, is not a slow drawing: the error keeps its real cause)
      for (let attempt = 1, navErr = null; ; attempt++) {
        progress.run++; progress.at = -1;
        let ok = false, threw = false;
        try { await page.nav(`${base}/__check.html?theme=${theme}&try=${attempt}&run=${progress.run}${live || drive ? '&live=1' : ''}`, 200); ok = await pageDone(); }
        catch (e) { if (late) throw e; if (page.dead) throw new Error(`${e.message} ${stuckOn()}; nothing was checked. Chrome itself failed (killed, crashed, out of memory), which is seldom the drawing's doing.`); navErr = e; threw = true; }
        if (ok) {
          drewOnce = true;
          // (tests: LEARN_VIZ_TEST_KILL=n kills Chrome here in the first n tries of this process, as a busy machine's OOM killer would)
          if (++tries.drawn <= (Number(process.env.LEARN_VIZ_TEST_KILL) || 0)) { process.kill(page.pid, 'SIGKILL'); await sleep(300); }
          // (tests: LEARN_VIZ_TEST_STOP=n freezes it there instead: alive, answering nothing, deaf to SIGTERM)
          else if (tries.drawn <= (Number(process.env.LEARN_VIZ_TEST_STOP) || 0)) process.kill(page.pid, 'SIGSTOP');
          break;
        }
        if (late) return;
        if (attempt >= 3 && threw) throw new Error(`headless Chrome could not load the check page (tried 3 times) ${stuckOn()}: ${navErr.message}; nothing was checked.`);
        if (attempt >= 3) throw new Error(`the check page hit its load limit in headless Chrome (${loadLimit / 1000} s with nothing new drawn; tried 3 times) ${stuckOn()}. Its set-up is slow or never returns: look for heavy work done before the first frame (a long loop, a simulation run to its end); nothing was checked. A machine that is only busy: LEARN_VIZ_LOAD=30 raises the limit.${navErr ? ` (An earlier try failed in Chrome itself: ${navErr.message})` : ''}`);
      }
      const failed = await page.eval('window.__failed || null');
      if (failed) throw new Error('the check page did not load: ' + failed);
      for (const src of await page.eval('window.__slowImages || []')) if (!slow.includes(src)) slow.push(src);
      if (drive) await drive(page);   // visuals drive: the page is live, and the caller presses and drags; what follows measures where that left it
      else if (!live) await sleep(900);   // transitions and entry animations settle
      else {
        // live: press Play all and let it run that long, noting how far it gets and when it ends
        const t0 = Date.now(), look = press => page.eval(`(${liveStep.toString()})(${press})`).catch(() => null);
        let endedAt = null;
        while (Date.now() - t0 < live * 1000) {
          const st = await look(true);
          if (st?.ended && endedAt == null && st.pressed) endedAt = (Date.now() - t0) / 1000;
          await sleep(Math.max(0, Math.min(200, live * 1000 - (Date.now() - t0))));
        }
        if (page.dead) throw new Error(page.dead);
        liveState = await look(false);
        if (liveState) liveState.endedAt = liveState.ended ? endedAt ?? live : null;
      }
      // everything in view: hit-testing and screenshots only see the viewport
      const height = Math.min(12000, Math.max(300, await page.eval('Math.ceil(document.documentElement.scrollHeight)')));
      await page.size(pw, height);
      await new Promise(r => setTimeout(r, 150));
      const found = await page.eval(`(${analyse.toString()})()`);
      // (not swallowed: a Chrome that failed here reads as a visual with no steps, checked as one frame and "fine")
      scenes = await page.eval('window.__scenes || []');
      for (const e of page.errors) if (!errors.some(x => x.text === e)) errors.push({ text: e, themes: [theme] }); else if (!errors.find(x => x.text === e).themes.includes(theme)) errors.find(x => x.text === e).themes.push(theme);
      fs.writeFileSync(path.join(dir, `message-${pass}.png`), await page.png());
      if (slim) {
        // What only the narrow column shows: added to the drawing's problems, marked as such. Not "tiny":
        // a 760-wide viewBox is drawn at two thirds there and every 12px label is 8px, which no single
        // drawing can cure (and which would bury the rest).
        const seenPart = new Set();
        found.forEach((f, i) => {
          if (parts) { if (f.part == null || seenPart.has(f.part)) return; seenPart.add(f.part); i = f.part; }
          const d = drawings[i]; if (!d || !d.rect) return;
          // (new there: not a fault of the same kind on the same label that the wide column already showed, in other words)
          const about = p => (['wide', 'baseline', 'empty', 'error'].includes(p.kind) ? '' : (p.text.match(/^"[^"]*"( and "[^"]*")?/) || [p.text])[0]);
          const fresh = f.problems.filter(p => p.kind !== 'tiny' && !d.problems.some(q => q.kind === p.kind && about(q) === about(p)));
          for (const p of fresh) d.problems.push({ ...p, themes: [theme], narrow: narrowAt });
          if (fresh.length) d.narrowRect = f.rect;
        });
        for (const d of drawings) {
          if (!d.narrowRect) continue;
          const [x, y, w, h] = d.narrowRect, pad = 6, file = path.join(dir, `${names?.[d.n - 1] || d.n}-${pass}.png`);
          fs.writeFileSync(file, await page.png({ x: Math.max(0, x - pad), y: Math.max(0, y - pad), width: Math.min(pw, w + 2 * pad), height: Math.min(4000, h + 2 * pad), scale: 2 }));
          d.png[pass] = file; delete d.narrowRect;
        }
        continue;
      }
      const drawn = new Set();
      found.forEach((f, i) => {
        // with parts: the drawing of the part it stands in (the first one there); else in the order of the page
        if (parts && (f.part == null || !drawings[f.part] || drawn.has(f.part))) return;
        if (parts) i = f.part;
        drawn.add(i);
        const d = drawings[i] || (drawings[i] = { n: i + 1, type: f.type, line: null, problems: [], notes: [], png: {} });
        for (const p of f.problems) { const q = d.problems.find(x => x.kind === p.kind && x.text === p.text); if (q) q.themes.push(theme); else d.problems.push({ ...p, themes: [theme] }); }
        for (const n of f.notes) if (!d.notes.includes(n)) d.notes.push(n);
        d.rect = f.rect; d.lit = f.lit || [];
        if (f.density) { d.density = f.density; d.busy = busy(f.density); }
      });
      for (const d of drawings) {
        if (!drawn.has(d.n - 1)) {
          // a part that drew nothing must not pass as "ok": whoever reads the report would look for a picture that isn't there
          if (parts && !d.problems.some(p => p.kind === 'empty')) d.problems.push({ kind: 'empty', text: `nothing was drawn for this one: ${String(parts[d.n - 1]).trim().slice(0, 120)} was not read as a drawing (an embed is one line, ![caption](visual:name?a=1&b=2), with no spaces or brackets in its parameters: %20 for a space)`, themes: ['light', 'dark'] });
          continue;
        }
        const [x, y, w, h] = d.rect, pad = 6;
        const file = path.join(dir, `${names?.[d.n - 1] || d.n}-${theme}.png`);
        fs.writeFileSync(file, await page.png({ x: Math.max(0, x - pad), y: Math.max(0, y - pad), width: Math.min(width, w + 2 * pad), height: Math.min(4000, h + 2 * pad), scale: 2 }));
        d.png[theme] = file;
      }
      // a block the page never drew (inside a fence the renderer treats otherwise): say so, once
      if (theme === (live || drive ? 'dark' : 'light') && !parts) for (const d of drawings) if (!d.rect) d.notes.push('not found on the page (is the block nested in other markup?)');
    }
  };
  try {
    await Promise.race([run(), gaveUp]);
  } catch (e) {
    if (page && !page.dead && !late) await sleep(300);   // (an error on a closing connection can come just before the exit is seen)
    const err = late ? new Error(late) : e;
    // Chrome's fault rather than the drawing's: it would not start, or it went away. And whatever
    // went wrong before the page had asked for its drawings: no drawing code had run yet, so a
    // deadline that came then, a command Chrome never answered or a page that never loaded was
    // Chrome's or the machine's (a full test run, 12-04: "gave up after 162 s … nothing was checked",
    // passed in 11 s alone right after). Those are drawn again in a fresh Chrome.
    // Once the drawing code may have run, a deadline or a command with no answer asks Chrome who
    // still answers. A drawing that loops (from its start, or after its first frame: a tick, a timer,
    // a later pass) leaves the page's thread silent while the browser answers (`hung`: check() draws
    // it once more before calling it the drawing's). A page that
    // answers was not held by the drawing (a screenshot Chrome never took, a machine too busy), and a
    // Chrome that answers nothing or whose page crashed is Chrome's: those are drawn again.
    err.chromeFailed = launching || !!page?.dead;
    // A page that could not fetch its own parts from the checker (the app's modules, its data) failed
    // in the network between Chrome and this process, not in the app's code: drawn again too.
    if (/^the check page did not load: .*(Failed to fetch|NetworkError|dynamically imported module|Importing a module script failed)/.test(err.message)) {
      err.chromeFailed = true;
      err.message += ' (a fetch from the checker failed in Chrome: not the drawing\'s doing; nothing was checked)';
    }
    const first = (late ? late.split(': headless')[0] : e.message).split('\n')[0];
    // (not the page's own error: one before it asked for its drawings is the app's code, and the same again)
    if (!err.chromeFailed && !progress.data && !/^the check page did not load/.test(err.message)) {
      err.chromeFailed = true;
      err.message = `${first}, before the drawing had started (${progress.asked ? 'the check page was asked for and never got as far as asking for its drawings' : 'Chrome never asked for the check page'}): not the drawing's doing; nothing was checked.`;
    } else if (!err.chromeFailed && (!!late || /no answer from headless Chrome/.test(e.message))) {
      const who = await page.answers(3000).catch(() => 'gone');
      if (who !== 'stuck') {
        err.chromeFailed = true;
        err.message = `${first} ${stuckOn()}: the page had ${drewOnce ? 'drawn' : 'started drawing'}, and ${who === 'page' ? 'it still answered (a machine too busy, or a command Chrome dropped)' : who === 'crashed' ? 'its page had crashed' : 'Chrome answered nothing'}: not the drawing's doing; nothing was checked.`;
      } else if ((err.hung = true) && drewOnce) err.message = `${first} ${stuckOn()}: the page drew, then stopped answering while Chrome itself still answered. A drawing that loops after its first frame (an animation tick, a timer or a handler that never returns); nothing was checked.`;
      else err.message = `${first} ${stuckOn()}: the page started drawing and stopped answering before its first frame, while Chrome itself still answered. A drawing that loops from its start (a loop that never ends, a simulation run to its end before drawing); nothing was checked.`;
    }
    throw err;
  } finally {
    clearTimeout(deadline); clearInterval(watch); starting.abort();
    // (a start given up on: wait until what it started is stopped, or the command ends first and leaves it running)
    try { if (!page) page = await starts; await page?.close(); } catch {}
    server.close(); server.closeAllConnections?.();
  }
  // only the app's own folder of checks: with --out <dir> the folder's neighbours are someone else's
  // (a test's home lost its other folders, and `--out /tmp/x` would have cleared older ones in /tmp)
  if (path.resolve(path.dirname(dir)) === path.resolve(S.STATE, 'viz-check')) pruneOld(path.dirname(dir), dir);
  return { drawings, errors, dir, width, narrow: narrowAt, scenes, slow, live: liveState };
}
// state/viz-check keeps the last few checks; older folders go. Not by count for a prepared visual's
// folder (visual-<topic>-<name>): `visuals check --all` on a topic with more than a dozen visuals
// deleted the first ones' frames before anyone had looked at them. Those go after a month untouched.
function pruneOld(root, keep, n = 12) {
  try {
    const all = fs.readdirSync(root).map(f => path.join(root, f)).filter(f => f !== keep && fs.statSync(f).isDirectory()).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    const visual = f => path.basename(f).startsWith('visual-');
    for (const f of all.filter(f => !visual(f)).slice(n - 1)) fs.rmSync(f, { recursive: true, force: true });
    for (const f of all.filter(visual)) if (Date.now() - fs.statSync(f).mtimeMs > 30 * 86400e3) fs.rmSync(f, { recursive: true, force: true });
  } catch {}
}

function report(r, what) {
  if (r.none) return `${what}: no viz blocks to check.`;
  const lines = [], rel = p => S.shown(p);
  const bad = r.drawings.filter(d => d.problems.length).length, busyN = r.drawings.filter(d => d.busy).length;
  lines.push(`viz-check ${what}: ${r.drawings.length} drawing${r.drawings.length > 1 ? 's' : ''}, light and dark, ${r.width}px wide${r.narrow ? ` (and once at ${r.narrow}px)` : ''}: ${bad || r.errors.length ? `${bad} with problems${r.errors.length ? `, ${r.errors.length} JS error(s)` : ''}` : 'nothing measurable is wrong'}${busyN ? `; ${busyN} busy (a warning, below)` : ''}`);
  if (r.retried) lines.push(`(${r.retried})`);
  for (const e of r.errors) lines.push(`  ✗ JS error (${e.themes.join(', ')}): ${String(e.text).split('\n')[0]}`);
  for (const d of r.drawings) {
    lines.push(`#${d.n} viz ${d.type}${d.line ? ` (line ${d.line})` : ''}: ${d.problems.length ? d.problems.length + ' problem(s)' : 'ok'}`);
    // the same fault on many labels (every axis tick too small): the first few say it
    const shown = new Map();
    for (const p of d.problems) {
      const k = shown.get(p.kind) || 0; shown.set(p.kind, k + 1);
      if (k < 3) lines.push(`  ✗ ${LABEL[p.kind] || p.kind}: ${p.text}${only(p)}`);
    }
    for (const [kind, k] of shown) if (k > 3) lines.push(`  ✗ ${LABEL[kind] || kind}: … and ${k - 3} more like that`);
    if (d.busy) lines.push(`  ⚠ ${d.busy}`);
    else if (densityLine(d)) lines.push(`  · ${densityLine(d)}`);
    for (const n of d.notes) lines.push(`  · ${n}`);
    if (Object.keys(d.png).length) lines.push(`  look: ${Object.values(d.png).map(rel).join('  ')}`);
  }
  for (const src of r.slow || []) lines.push(`  · an image had not loaded after 8 s and was checked without: ${src}`);
  lines.push(`whole message: ${rel(path.join(r.dir, 'message-light.png'))}  ${rel(path.join(r.dir, 'message-dark.png'))}`);
  lines.push('Now look at the PNGs (Read shows them): only eyes can tell whether the drawing shows the right thing: directions, what each colour means, things that should touch or line up, labels next to what they name.');
  return lines.join('\n');
}

// bin/learn viz-check [t] <message id | file.md | -> [--width px] [--narrow px | 0] [--out dir]
async function cli(f, topicOf, readStdin) {
  const src = f._[f._.length - 1];
  if (!src) throw new Error('usage: viz-check [topic] <message id | file.md | -> [--width 900] [--narrow 640 | 0] [--out dir]   (- reads markdown from stdin)');
  let text, topic, label, what;
  const isFile = src !== '-' && fs.existsSync(src) && fs.statSync(src).isFile();
  if (src === '-' || isFile) {
    f._.pop();
    text = isFile ? fs.readFileSync(src, 'utf8') : readStdin();
    try { topic = topicOf(f); } catch { topic = null; }   // a topic gives its legend, glossary and images
    label = isFile ? path.basename(src).replace(/\.\w+$/, '') : 'stdin';
    what = isFile ? S.shown(path.resolve(src)) : 'stdin';
  } else {
    f._.pop();
    const m = String(src).replace(/^msg:|^#/, '').match(/^(?:([a-z0-9][a-z0-9-]*)\/)?(\d{4}-\d{2}-\d{2}\.\d+)$/);
    if (!m) throw new Error(`${src} is not a file or a message id (like 2026-11-25.38)`);
    if (m[1]) f.topic = m[1];
    topic = topicOf(f);
    const e = S.readJournal(topic).find(x => x.id === m[2]);
    if (!e || typeof e.text !== 'string') throw new Error(`no message ${m[2]} in ${topic}`);
    text = e.text; label = `${topic}-${m[2]}`; what = `${topic}/${m[2]}`;
  }
  const r = await check({ text, topic, label, outDir: f.out ? path.resolve(f.out) : null, width: Math.max(320, Math.min(2400, Number(f.width) || 900)), narrow: f.narrow == null ? NARROW : Math.max(0, Number(f.narrow) || 0) });
  console.log(report(r, what));
  if (!r.none && (r.errors.length || r.drawings.some(d => d.problems.length))) {
    if (what.includes('/') && /\d{4}-\d{2}-\d{2}\.\d+$/.test(what)) console.log(`Already posted: fix it and put it right in place with \`bin/learn post --corrects ${what.split('/')[1]} --note "what changed"\` (the whole message on stdin).`);
    process.exitCode = 1;
  }
}

module.exports = { check, report, cli, LABEL, BUSY, NARROW, only, densityLine };
