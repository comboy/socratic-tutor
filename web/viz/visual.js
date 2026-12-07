// `visual`: a drawing or animation prepared ahead of the lesson, kept in the topic
// (topics/<slug>/visuals/<name>.js) and dropped into a message, a term page or a wiki page with
// one line:
//
//   ![Watch which side the sugar ends up on](visual:budding-and-fusion?step=3)
//
// (or ```viz visual { name: "budding-and-fusion", step: 3 }```). Why prepared: a drawing written
// inside a reply is composed in seconds and can't be looked at before the learner sees it; one
// made ahead is rendered, checked step by step and reviewed first (`bin/learn visuals`,
// docs/visuals.md). The file is the body of function (el, ctx, d3, opts, kit), like `viz js`:
//   opts  the parameters of this embed (?step=3&hl=lumen -> { step: 3, hl: "lumen" })
//   kit   the topic's own drawing kit (visuals/_kit.js): how its recurring things are drawn
//   ctx   as in `viz js`, plus ctx.scene({ w, h, steps }) (web/viz/scene.js) and ctx.tools
import { register, h } from './core.js';
import { makeScene } from './scene.js';
import { topicSlug } from '../js/md.js';
import { visualHeader as header } from '../js/markup.js';
import { printFigure } from '../js/print.js';

// Sources are fetched afresh for every render, and shared only between the embeds mounted in the
// same task (a page of them renders in one go): the learner keeps a tab open all day while
// background jobs rewrite visuals and the kit, and a page-lifetime cache ran a visual written after
// a kit change against the kit the tab had loaded hours before ("kit.chart is not a function",
// 2026-12-06). Fetching both together means a visual never runs with a kit older than itself.
// The files are small and the server local, so a fetch per render costs nothing that shows.
const inflight = new Map();   // url -> Promise<string | null>, for the current task only
function load(url) {
  if (!inflight.has(url)) {
    inflight.set(url, fetch(url, { cache: 'no-store' }).then(r => (r.ok ? r.text() : null)).catch(() => null));
    setTimeout(() => inflight.delete(url));
  }
  return inflight.get(url);
}

function fail(box, msg) {
  box.replaceChildren();
  box.classList.add('viz-error');
  box.append(h('div', { class: 'viz-err-msg', text: 'visual: ' + msg }));
}

// On a phone a scene's viewBox is drawn at the column's width: a 760-wide picture at about 0.4,
// its 12 px labels at 5 to 8 px (#194). There is no size that suits every picture in 340 px (each
// was composed for about 760), so the phone shows the whole of it in the column, and "Full screen"
// puts the same live picture (its steps, controls and state; nothing is drawn again) over the
// screen at its own size: whole with the phone turned sideways, scrolled sideways inside itself
// held upright. It closes as the side panels do: its button, Esc, and the phone's Back (a history
// entry of its own, `vizBig`, so a glossary card opened from a label inside it closes first).
// vizBig counts the pictures open full screen under that entry and the box keeps its own number
// (data-big-at): a picture full screen in the side panel over one in the conversation is a second,
// and Back takes down the top one only. app.js reads the same two (its popstate: a Back that closes
// a picture leaves the panel under it; a window widened past a phone's width takes the entries back).
const bigDepth = () => history.state?.vizBig || 0;
function bigView(box, on) {
  if (on === box.classList.contains('viz-big')) return;
  if (!on && +box.dataset.bigAt === bigDepth()) return history.back();   // (popstate below takes it down)
  if (!on) return takeDown(box);
  const d = bigDepth() + 1;
  box.dataset.bigAt = d; box.classList.add('viz-big'); document.documentElement.classList.add('viz-big-on');
  history.pushState({ ...(history.state || {}), vizBig: d }, ''); box.scrollTop = 0; wideHint();
}
function takeDown(box) {
  box.classList.remove('viz-big', 'viz-wide'); delete box.dataset.bigAt;
  if (!document.querySelector('.viz-visual.viz-big')) document.documentElement.classList.remove('viz-big-on');
  box.scrollIntoView({ block: 'nearest' });
}
const bigOnes = () => [...document.querySelectorAll('.viz-visual.viz-big')];
// (held upright, a picture wider than the screen says how to see all of it)
function wideHint() {
  for (const b of bigOnes()) { const st = b.querySelector('.sc-stage'); b.classList.toggle('viz-wide', !!st && st.scrollWidth > st.clientWidth + 1); }
}
addEventListener('resize', wideHint);
addEventListener('popstate', e => {
  for (const b of bigOnes()) if (+b.dataset.bigAt > bigDepth()) { takeDown(b); e.vizBigDown = true; }   // (app.js's listener may come after this one)
  if (!bigOnes().length) document.documentElement.classList.remove('viz-big-on');   // (one drawn again while it was open)
});
// Esc: the top picture, when nothing covers it (a side panel opened over one in the conversation
// closes first, app.js; one inside the panel is over it)
addEventListener('keydown', e => {
  if (e.key !== 'Escape' || document.querySelector('.popover, .search-overlay, .lightbox')) return;
  const b = bigOnes().sort((x, y) => y.dataset.bigAt - x.dataset.bigAt)[0];
  if (b && (b.closest('#dock') || (!document.body.classList.contains('dock-open') && document.body.classList.contains('left-closed')))) { e.preventDefault(); e.stopPropagation(); bigView(b, false); }
}, true);

register('visual', (box, spec, ctx) => {
  spec = spec || {};
  const name = String(spec.name || ''), slug = topicSlug();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`"${name}" is not a visual's name (bin/learn visuals lists them)`);
  if (!slug) throw new Error('no topic is open');
  const { name: _n, caption, ...opts } = spec;
  opts.name = name;
  box.classList.add('viz-loading');
  window.__vizLoading = (window.__vizLoading || 0) + 1;
  Promise.all([load(`/visuals/${slug}/${name}.js`), load(`/visuals/${slug}/_kit.js`)]).then(([src, kitSrc]) => {
    if (!box.isConnected && !window.__vizStill) return;
    if (src == null) return fail(box, `there is no prepared visual "${name}" in this topic (bin/learn visuals lists them)`);
    const head = header(src);
    try {
      const vctx = Object.create(ctx);
      vctx.scene = s => makeScene(stageBox, vctx, s, opts);
      vctx.opts = opts;
      if (caption) box.append(h('div', { class: 'viz-title', html: ctx.inline(caption) }));
      const stageBox = h('div', { class: 'visual-body' });
      box.append(stageBox);
      const kit = kitSrc ? new Function('ctx', 'd3', kitSrc)(vctx, window.d3) || {} : {};
      new Function('el', 'ctx', 'd3', 'opts', 'kit', src)(stageBox, vctx, window.d3, opts, kit);
      for (const r of box.__legends || []) if (!r.parentNode) box.append(r);
      // keys to light up from the embed: ?hl=lumen,cargo
      if (opts.hl) ctx.highlight(String(opts.hl).split(',').map(s => s.trim()).filter(Boolean));
      // honest labelling: what kind of picture this is and what it leaves out, under every use
      // (the first sentence always; the rest folded, so a careful list of omissions doesn't bury the drawing)
      if (head.simplified && opts.note !== 0 && opts.note !== '0') {
        const cut = head.simplified.length > 190 ? head.simplified.search(/[.:;] (?=[A-Z])/) : -1;
        const first = cut > 20 ? head.simplified.slice(0, cut + 1) : head.simplified, rest = cut > 20 ? head.simplified.slice(cut + 2) : '';
        const body = h('div', { class: 'visual-note-body' }, ctx.md(first));
        if (rest) body.append(h('details', {}, h('summary', { text: 'What else is simplified' }), ctx.md(rest)));
        box.append(h('div', { class: 'visual-note' }, h('span', { class: 'visual-note-tag', text: head.kind || 'Schematic' }), body));
      }
      // one picture on paper: this one alone, as it stands (web/js/print.js); on a phone, the
      // picture on the whole screen instead (bigView, below)
      (box.querySelector(':scope > .visual-note') || box).append(
        h('button', { type: 'button', class: 'visual-print', title: 'Print this picture alone, as it is now: one sheet, on white, with its title, legend and caption', 'aria-label': 'Print this picture', onclick: e => { e.stopPropagation(); printFigure(box); } }, 'Print'),
        h('button', { type: 'button', class: 'btn btn-small visual-big-btn', title: 'The picture on the whole screen, at its own size', onclick: e => { e.stopPropagation(); bigView(box, true); } }, '⤢ Full screen'));
      box.prepend(h('div', { class: 'visual-big-head' }, h('b', { html: caption ? ctx.inline(caption) : '' }), h('span', { class: 'visual-big-hint', text: 'turn the phone to see it all' }),
        h('button', { type: 'button', class: 'icon-btn', title: 'Close', 'aria-label': 'Close the full screen picture', onclick: e => { e.stopPropagation(); bigView(box, false); } }, '✕')));
      box.dataset.visual = name;
      ctx.mountAll(box);
    } catch (e) { fail(box, `${name}: ${e.message}`); if (window.__vizStill) console.error(`visual ${name}: ${e.stack || e}`); }
  }).finally(() => { box.classList.remove('viz-loading'); window.__vizLoading--; });
});
