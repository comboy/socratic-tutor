// Notebook → Body: the human body in 3D, the organs the lessons have covered in colour.
//
// The learner asked for it (feedback #248): "anatomy 3d body model for the browser, ability to show
// specific systems only, placement for specific organs … the important thing is to be able to filter
// and be able to see only things already covered". So it opens on what the lessons covered (the rest
// is not drawn; the skin stays as a faint outline to find one's way), each system can be switched
// off, "Everything" shows the rest in pale grey, and an organ, clicked in the picture or the list,
// says its name as the glossary has it, with its page and the skills it belongs to.
//
// The model is real anatomy (BodyParts3D, CC BY 4.0, built by `bin/learn anatomy fetch` into the data
// home's cache: app/anatomy.js); which organs are covered comes from the glossary and the topic's
// anatomy.json (web/js/anatomy.js), kept by the maintenance run, never the tutor.
import { h, store, navLink, levelOf, skillById, lvChip } from './util.js';
import { app, go, hrefTo } from './app.js';
import { icon } from './icons.js';
import { t, tn } from './i18n.js';
import { rich } from './rich.js';
import { nativeName } from './panels.js';
import { SYSTEMS, ORGANS, APPROX, coverage, organById } from './anatomy.js';
import { createViewer } from './body3d.js';

let viewer = null, watch = 0, live = null;
let modelP = null, modelAt = null;
// body.json each time (small, and says when the model was built), body.bin once per build
async function loadModel() {
  const r = await fetch('/anatomy/body.json', { cache: 'no-store' });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`body.json: HTTP ${r.status}`);
  const meta = await r.json();
  if (!modelP || modelAt !== meta.built) {
    modelAt = meta.built;
    modelP = fetch('/anatomy/body.bin?v=' + encodeURIComponent(meta.built)).then(b => { if (!b.ok) throw new Error(`body.bin: HTTP ${b.status}`); return b.arrayBuffer(); });
    modelP.catch(() => { modelP = null; });
  }
  const buf = await modelP;
  if (buf.byteLength < meta.bytes) throw new Error('the model file is shorter than its description says: fetch it again (bin/learn anatomy fetch)');
  return { meta, buf };
}

// an organ's name, in the interface's language (the card under it gives the glossary's words, linked)
const label = o => t(o.name);
const colorOf = o => o.color || SYSTEMS.find(s => s.id === o.system)?.color || '#999999';
const systemsOf = o => o.systems || [o.system];

// The topic changed on disk (a message, a term, a level): the covered organs are worked out again
// in place, the view and the organ picked kept; nothing is redrawn for a message.
export function bodyRefresh(part) {
  if (!live?.alive()) return false;
  if (!part || ['glossary.md', 'anatomy.json', 'topic.json'].includes(part)) live.refresh();
  return true;
}
export function bodyTab(el) {
  if (viewer) { viewer.destroy(); viewer = null; }
  live = null;
  clearInterval(watch);
  const box = h('div', { class: 'body-page' });
  el.append(box);
  box.append(h('div', { class: 'sheet body-sheet' }, h('div', { class: 'empty-row', text: t('Loading the body…') })));
  // (an error in drawing as well as in loading is said, not left as "Loading" for ever)
  loadModel().then(m => draw(box, m)).catch(e => { if (box.isConnected) box.replaceChildren(h('div', { class: 'sheet body-sheet' }, h('div', { class: 'error', text: t('Could not load the body model: ') + e.message }))); });
}

function draw(box, model) {
  // the page was drawn again while the model loaded (a message arrived, the learner moved on): this
  // box is gone, and a viewer made for it would hold a WebGL context no one sees
  if (!box.isConnected) return;
  if (!model) {
    box.replaceChildren(h('div', { class: 'sheet body-sheet' }, h('div', { class: 'sheet-pad' },
      h('p', { text: t('The 3D body is not on this computer yet. The next maintenance run fetches it, or run this once (about 150 MB is downloaded, 20 MB kept):') }),
      h('pre', { class: 'body-cmd', text: 'bin/learn anatomy fetch' }),
      h('p', { class: 'muted small', text: t('The model is BodyParts3D, made by the Database Center for Life Science (Japan) from real anatomy, under CC BY 4.0; the lymph nodes and nerves are from Z-Anatomy, under CC BY-SA 4.0.') }))));
    return;
  }
  const { meta } = model;
  let cov = coverage(app.topic.glossary, id => { const s = skillById(app.topic.meta, id); return s ? levelOf(s.node) : null; }, app.topic.anatomy);
  const inModel = new Set(meta.organs.map(o => o.id));
  const organs = ORGANS.filter(o => inModel.has(o.id));
  let mode = store.get('bodyMode', 'covered');
  const off = new Set(store.get('bodyOff', []));
  let selected = null;

  // ---- the picture
  const canvas = h('canvas', { class: 'body-canvas', 'aria-label': t('The human body in 3D: drag to turn, scroll or pinch to zoom') });
  const tip = h('div', { class: 'body-tip', hidden: true });
  const card = h('div', { class: 'body-card', hidden: true });
  const stage = h('div', { class: 'body-stage' }, canvas, tip);
  const side = h('div', { class: 'body-side' });
  const modeSeg = h('div', { class: 'seg seg-small body-mode', role: 'group' });
  const VIEW_BTNS = [['front', t('Front'), t('Look from the front')], ['back', t('Back'), t('Look from the back')], ['left', t('Left side'), t('Look at the body’s left side')], ['right', t('Right side'), t('Look at the body’s right side')],
    ['home', t('Reset'), t('Back to the view it opened on')], ['whole', t('Whole body'), t('The whole body, head to toe')]];
  const views = h('div', { class: 'body-views' }, ...VIEW_BTNS.map(([id, text, title]) =>
    h('button', { class: 'btn btn-small', 'data-view': id, title, onclick: () => (id === 'whole' ? viewer?.whole() : viewer?.look(id)) }, text)));
  // (every source the model was made from, each with its licence: BodyParts3D, and Z-Anatomy for what it lacks)
  const credits = h('div', { class: 'body-credit muted small' }, t('Model: '), ...(meta.credits || [meta.credit || {}]).flatMap(credit => [
    h('a', { href: credit.url, target: '_blank', rel: 'noopener', text: credit.name || 'BodyParts3D' }), ` © ${credit.by || ''}, `,
    h('a', { href: credit.licenseUrl, target: '_blank', rel: 'noopener', text: credit.license || 'CC BY 4.0' }), '. ', t(credit.changes || ''), ' ']));
  box.replaceChildren(h('div', { class: 'sheet body-sheet' },
    h('div', { class: 'actions body-bar' }, modeSeg, views,
      h('span', { class: 'chip body-exp', title: t('An experiment (you asked for it, #248): it may change or go. What you think of it is the evidence: System → Change the app.') }, t('experiment')),
      h('span', { class: 'muted small body-hint', text: matchMedia('(pointer: coarse)').matches ? t('drag to turn · pinch to zoom · two fingers to move') : t('drag to turn · scroll to zoom · right-drag to move · click an organ') })),
    h('div', { class: 'body-main' }, stage, card, side), credits));

  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  let failed = null;
  try { viewer = createViewer(canvas, meta, model.buf, { background: () => css('--well') || '#f3f1ed' }); } catch (e) { viewer = null; failed = e; console.warn('body viewer:', e); }
  if (!viewer) stage.replaceChildren(h('div', { class: 'empty-row', text: failed ? t('Could not draw the body: ') + failed.message : t('This browser cannot draw 3D (WebGL is off or missing).') }));
  const v = viewer;
  // (this timer's own viewer, whichever is the current one: one left behind would keep its GPU memory)
  const timer = setInterval(() => { if (!canvas.isConnected) { clearInterval(timer); v?.destroy(); if (viewer === v) viewer = null; } }, 2000);
  watch = timer;
  // a phone may take the GPU back (memory, the app in the background): the picture goes blank, so
  // it says so, and draws itself again when the browser gives the GPU back
  v?.onLost(() => {
    tip.hidden = true;
    stage.append(h('div', { class: 'empty-row body-lost', text: t('The 3D picture was put away by the browser (it needed the memory). It comes back by itself; or open the tab again.') }));
  }, () => { if (canvas.isConnected) draw(box, model); });

  // what each organ looks like now
  const shown = o => systemsOf(o).some(s => !off.has(s));
  const look = o => !shown(o) ? 'hidden' : o.context ? 'ghost' : cov[o.id]?.covered ? 'full' : mode === 'all' ? 'fog' : 'hidden';
  function apply() {
    if (!v) return;
    for (const o of organs) v.set(o.id, { mode: look(o), color: colorOf(o) });
    if (selected && look(organById(selected)) === 'hidden') select(null);
  }

  // ---- the list: systems, each with its organs
  function list() {
    const n = organs.filter(o => !o.context && cov[o.id]?.covered).length;
    modeSeg.replaceChildren(...[['covered', t('Covered in lessons')], ['all', t('Everything')]].map(([m, label]) =>
      h('button', { class: mode === m ? 'on' : '', 'data-mode': m, 'aria-pressed': String(mode === m), title: m === 'covered' ? t('Only the organs your lessons have covered') : t('Every organ in the model; those not covered yet in pale grey'),
        onclick: () => { mode = m; store.set('bodyMode', m); list(); apply(); } }, label)));
    side.replaceChildren(h('div', { class: 'body-sum muted small', text: tn(n, '{n} organ covered in your lessons', '{n} organs covered in your lessons') + ' · ' + t('{n} in the model', { n: organs.filter(o => !o.context).length }) }));
    for (const sys of SYSTEMS) {
      const mine = organs.filter(o => o.system === sys.id || (o.systems || []).includes(sys.id));
      if (!mine.length) continue;
      const covered = mine.filter(o => cov[o.id]?.covered), isOff = off.has(sys.id), ctx = mine.every(o => o.context);
      const rows = mine.filter(o => o.context || mode === 'all' || cov[o.id]?.covered);
      const toggle = h('input', { type: 'checkbox', checked: !isOff, 'aria-label': t('Show {name}', { name: t(sys.name) }),
        onchange: () => { if (toggle.checked) off.delete(sys.id); else off.add(sys.id); store.set('bodyOff', [...off]); list(); apply(); } });
      side.append(h('div', { class: 'body-sys' + (isOff ? ' off' : ''), 'data-system': sys.id },
        h('label', { class: 'body-sys-h' }, toggle, h('span', { class: 'body-sw', style: { background: sys.color } }), h('span', { class: 'body-sys-name', text: t(sys.name), title: t(sys.name) }),
          ctx ? h('span', { class: 'muted small', text: t('outline') }) : h('span', { class: 'count' + (covered.length ? '' : ' none'), title: t('covered in your lessons, of the organs in the model'), text: `${covered.length}/${mine.length}` })),
        isOff || !rows.length ? null : h('div', { class: 'body-organs' }, ...rows.map(o => {
          const c = cov[o.id], name = label(o);
          return h('button', { class: 'body-organ' + (c?.covered || o.context ? '' : ' fog') + (selected === o.id ? ' on' : ''), 'data-organ': o.id, title: c?.covered ? name : t('{name}: not in your lessons yet', { name }),
            onclick: () => select(selected === o.id ? null : o.id, { frame: true }) },
          h('span', { class: 'body-sw small', style: { background: colorOf(o) } }), h('span', { class: 'body-organ-name', text: name }), o.approx ? h('span', { class: 'body-approx', title: o.approx === 'z-anatomy' ? t('from another model, approximate') : t('drawn here, approximate'), text: '≈' }) : null);
        }))));
    }
  }

  // ---- one organ: its name, what the glossary says, where to read more
  function select(id, { frame = false } = {}) {
    selected = id;
    for (const o of organs) v?.set(o.id, { solo: false });
    v?.select(id);
    for (const b of side.querySelectorAll('.body-organ')) b.classList.toggle('on', b.dataset.organ === id);
    if (!id) { card.hidden = true; return; }
    if (frame && look(organById(id)) !== 'hidden') v?.look(id);
    const o = organById(id), c = cov[id], term = c?.terms[0] || null;
    const lk = (e, cls = 'chip chip-btn') => navLink(hrefTo('wiki', 'term', e.term), { class: cls, onclick: () => go('wiki', 'term', e.term) }, icon('book'), e.term);
    const skills = (c?.skills || []).map(s => { const sk = skillById(app.topic.meta, s.id); return sk ? navLink(hrefTo('wiki', 'skill', s.id), { class: 'chip chip-btn', title: sk.name, onclick: () => go('wiki', 'skill', s.id) }, lvChip(s.level || 0), s.id + ' ' + sk.name) : null; }).filter(Boolean);
    let solo = false;
    const soloBtn = h('button', { class: 'btn btn-small', 'data-act': 'solo', title: t('Show this organ alone, the rest faint (again: everything)'), onclick: () => { solo = !solo; v?.set(id, { solo }); soloBtn.lastChild.textContent = solo ? t('Show the rest') : t('Show it alone'); if (solo) v?.look(id); } }, icon('eye'), h('span', { text: t('Show it alone') }));
    card.replaceChildren(...[
      h('div', { class: 'body-card-h' }, h('span', { class: 'body-sw', style: { background: colorOf(o) } }), h('b', { class: 'body-card-name', text: label(o) }),
        term?.native ? nativeName(term.native) : null, h('span', { class: 'spacer' }),
        h('button', { class: 'icon-btn', title: t('Close'), 'aria-label': t('Close'), onclick: () => select(null) }, icon('close'))),
      term ? h('div', { class: 'body-def' }, lk(term, 'chip chip-btn body-term'), rich(term.short, 'hl-scope')) : h('p', { class: 'muted small body-def', text: c?.covered ? t('Covered in your lessons through the terms below.') : t('Not in your lessons yet.') }),
      c?.terms.length > 1 || c?.related.length ? h('div', { class: 'chips body-terms' }, h('span', { class: 'muted small', text: term ? t('Also in your glossary:') : t('In your glossary:') }), ...c.terms.slice(1).concat(c.related).map(e => lk(e))) : null,
      skills.length ? h('div', { class: 'chips body-skills' }, ...skills) : null,
      o.approx ? h('details', { class: 'muted small body-approx-note' }, h('summary', { text: o.approx === 'z-anatomy' ? t('Approximate: from another model, moved into this one') : t('Approximate: drawn here, not from the model') }), h('p', { text: t(APPROX[o.approx] || '') })) : null,
      h('div', { class: 'body-card-acts' }, term ? navLink(hrefTo('wiki', 'term', term.term), { class: 'btn btn-small', 'data-act': 'page', onclick: () => go('wiki', 'term', term.term) }, icon('book'), t('Open its page')) : null,
        soloBtn, h('button', { class: 'btn btn-small', 'data-act': 'frame', title: t('Turn and zoom to it'), onclick: () => v?.look(id) }, icon('search'), t('Zoom to it')))].filter(Boolean));
    card.hidden = false;
  }

  if (v) {
    v.onPick(id => select(id === selected ? null : id));
    v.onHover((id, x, y) => {
      if (!id) { tip.hidden = true; return; }
      const o = organById(id), r = stage.getBoundingClientRect();
      tip.textContent = o ? label(o) : id;
      tip.hidden = false; tip.style.left = (x - r.left + 14) + 'px'; tip.style.top = (y - r.top + 10) + 'px';
    });
  }
  list(); apply();
  // it opens framed on what is drawn in full, the vessels and bones that run head to toe aside
  const full = organs.filter(o => look(o) === 'full' && !o.wide && o.system !== 'skeleton').map(o => o.id);
  if (v && full.length) { v.fitTo(full); v.home(); }
  live = { alive: () => canvas.isConnected, refresh() {
    cov = coverage(app.topic.glossary, id => { const s = skillById(app.topic.meta, id); return s ? levelOf(s.node) : null; }, app.topic.anatomy);
    list(); apply(); if (selected) select(selected);
  } };
}
