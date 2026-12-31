// Notebook → Body: the human body in 3D, the organs the lessons have covered in colour.
//
// The learner asked for it (feedback #248): "anatomy 3d body model for the browser, ability to show
// specific systems only, placement for specific organs … the important thing is to be able to filter
// and be able to see only things already covered". So it opens on what the lessons covered (the rest
// is not drawn; the skin stays as a faint outline to find one's way), each system can be switched
// off, "Everything" shows the rest in pale grey, and an organ, clicked in the picture or the list,
// says its name as the glossary has it, with its page and the skills it belongs to.
//
// Views (#256: "I currently need to e.g. deselect all everything else to view heart and vessels,
// could be nice to have some lesson associated presets"): a named picture (which organs, which in
// front, from where, a half cut away) picked in one click from the list's Views, or "only" on a
// system; the topic's own views, made for its lessons by the maintenance run (anatomy.json), come
// first. A view is a picture to look at, not a filter: while one is on, the list shows its organs,
// and leaving it gives back the learner's own choice (covered or everything, the systems on).
// Its address is the tab's with the view (#/<topic>/notebook/body/<view>), which is where a
// lesson's ![…](body:<view>) leads (embed.js).
//
// One organ (#317: "it's very hard to view liver since it's only displayed with intestines which cover
// it"): every row of the list has an eye that hides that organ, and "only", like a system's: the
// view of where it is (body:<organ id>), in full colour, what is around it see-through. The card of
// an organ picked in the picture has both. What is hidden is named over the picture, one press
// brings it back. The learner's own choice is kept as the systems are (bodyHidden, the same for both
// bodies); in a view it is the view's hide= in the address, so it is gone when the view is left.
//
// Finding a part (#305: "a search box to quickly be able to find and show something, e.g. I've been
// just pondering where diaphragm exactly is"): the box at the top of the tab (find.js: the
// catalogue's names, the glossary's with its native names, what is inside an organ), and the "Show
// on the body" links of the glossary and the wiki (index.js), both open the view of where that part
// is (body:<organ id>): it in full colour, the bones and the rest of its system see-through around
// it, whatever systems were switched off, on the other body when only that one has it.
//
// Several parts together (#324: "I miss something to be able to display more than one thing like this
// since I often want some context"): the picture is a list of what was picked, and that list is on
// the bar over it, a chip each, its × taking it out. The search box adds to it ("Keep what is shown", on
// its results, unticked: it alone, as before), "kidneys, aorta" finds both, and a see-through organ pressed in
// the picture has "Keep it in the picture". It is the view body:<ids with commas> all along (anatomy.js
// picksOf), so the address, a lesson's link and "only" (which makes it a list of one) are the same
// thing. A picture someone composed (a named view, a lesson's with its own hl=) has no chips, and a search leaves it.
//
// Animations (#261, decision 13 on #256: "doing some animations showing that mechanics on it
// should also be pretty doable"): a view in steps (anatomy.js, "animations"), played here with the
// prepared visuals' controls (Back, Next, Play all, a numbered dot per step, the step's title and
// caption), so stepping through one works the same in a lesson's drawing and on the body. Between
// steps the camera glides and the organs scale (a heart filling and squeezing, marked schematic);
// what a step brings forward glows as it arrives. The step is in the address (<anim>?step=2).
//
// Two bodies (#268, decision 14: "you can try to build it"): a man (BodyParts3D, CC BY 4.0, with
// Z-Anatomy's lymph nodes and nerves) and a woman (HuBMAP's reference organs, CC BY 4.0, with what it
// lacks fitted from the man), one at a time, switched at the top; both built by `bin/learn anatomy
// fetch` into the data home's cache (components/body/server/anatomy.js). Each organ's card says where
// it comes from and under what licence, and how, when it was drawn here or moved in from another
// model (the learner: "keep reference for each model, like whether it was created by you or is it
// from some online source"). Which organs are covered comes from the glossary and the topic's
// anatomy.json (components/body/web/anatomy.js), kept by the maintenance run, never the tutor.
import { h, store, navLink, levelOf, skillById, lvChip, app, go, hrefTo, icon, t, tn, rich, nativeName } from '../../../js/host.js';   // the app, as a component sees it (components/README.md)
import { SYSTEMS, ORGANS, APPROX, APPROX_KIND, coverage, organById, resolveView, viewsOf, animsOf, parseRef, refWith, expand, groupsOf, picksOf, addPicks, dropPicks, VIEWS } from './anatomy.js';
import { loadModel, retry, patience } from './load.js';
import { places, searchAll } from './find.js';
import { createViewer, VIEWS as ANGLES } from './body3d.js';

let viewer = null, watch = 0, live = null;
let loading = null;   // the load under way: { box }
let chosen = false;   // the learner switched bodies on this visit: a view about the other body does not switch back
// an organ's name, in the interface's language (the card under it gives the glossary's words, linked)
const label = o => t(o.name);
const colorOf = o => o.color || SYSTEMS.find(s => s.id === o.system)?.color || '#999999';
const systemsOf = o => o.systems || [o.system];

// The topic changed on disk (a message, a term, a level): the covered organs are worked out again
// in place, the view and the organ picked kept; nothing is redrawn for a message.
export function bodyRefresh(part) {
  if (loading?.box.isConnected) return true;   // (it draws what the topic is by then; drawn again now, it would start over)
  if (!live?.alive()) return false;
  if (!part || ['glossary.md', 'anatomy.json', 'topic.json'].includes(part)) live.refresh();
  return true;
}
export function bodyTab(el, view = null) {
  chosen = false;
  const box = h('div', { class: 'body-page' });
  el.append(box);
  open(box, view);
}
// (again for the other body: the view on, if any, kept)
// which: a body for this once (a view that is about the other one), else the learner's own choice
function open(box, view, which = null) {
  if (viewer) { viewer.destroy(); viewer = null; }
  live = null;
  clearInterval(watch);
  const me = loading = { box }, mine = () => loading === me && box.isConnected;
  const again = () => h('button', { class: 'btn btn-small', 'data-act': 'load-again', onclick: () => { retry(); open(box, view, which); } }, t('Try again'));
  const { p, state } = loadModel(which || store.get('bodyWhich', 'male'));
  // how much has come, and when nothing has for a while, that, with a way to ask again (load.js: it is not given up)
  const text = h('span', {}), stuck = h('div', { class: 'body-stuck', hidden: true }, h('p', { text: t('Nothing has come from the server for a while. It may still come; or ask for it again.') }), again());
  box.replaceChildren(h('div', { class: 'sheet body-sheet' }, h('div', { class: 'empty-row body-loading' }, text, stuck)));
  const say = () => {
    const { got, of, quiet } = state(), mb = n => (n / 1e6).toFixed(1);
    text.textContent = t('Loading the body…') + (got && of ? ' ' + t('{got} of {of} MB', { got: mb(got), of: mb(of) }) : '');
    stuck.hidden = quiet < patience.ms;
  };
  const timer = setInterval(() => { if (mine()) say(); else clearInterval(timer); }, 500);
  say();
  // (an error in drawing as well as in loading is said, not left as "Loading" for ever; a load overtaken by another says nothing)
  p.then(m => { if (mine()) { loading = null; draw(box, m, view); } }).catch(e => {
    if (!box.isConnected || (loading && loading !== me)) return;
    loading = null;
    box.replaceChildren(h('div', { class: 'sheet body-sheet' }, h('div', { class: 'empty-row' }, h('p', { class: 'error', text: t('Could not load the body model: ') + e.message }), again())));
  }).finally(() => clearInterval(timer));
}

function draw(box, model, initialView = null) {
  // the page was drawn again while the model loaded (a message arrived, the learner moved on): this
  // box is gone, and a viewer made for it would hold a WebGL context no one sees
  if (!box.isConnected) return;
  if (!model) {
    box.replaceChildren(h('div', { class: 'sheet body-sheet' }, h('div', { class: 'sheet-pad' },
      h('p', { text: t('The 3D bodies are not on this computer yet. The next maintenance run fetches them, or run this once (about 230 MB is downloaded, 40 MB kept):') }),
      h('pre', { class: 'body-cmd', text: 'bin/learn anatomy fetch' }),
      h('p', { class: 'muted small', text: t('The male body is BodyParts3D, made by the Database Center for Life Science (Japan) from real anatomy, under CC BY 4.0, with lymph nodes and nerves from Z-Anatomy, under CC BY-SA 4.0; the female body is HuBMAP’s Human Reference Atlas, from the Visible Human female, under CC BY 4.0.') }))));
    return;
  }
  const { meta } = model;
  let cov = coverage(app.topic.glossary, id => { const s = skillById(app.topic.meta, id); return s ? levelOf(s.node) : null; }, app.topic.anatomy);
  // (an organ as this model has it: where it comes from (src: its sources' ids in credits), and how, when approximate)
  const inModel = new Map(meta.organs.map(o => [o.id, o]));
  const organs = ORGANS.filter(o => inModel.has(o.id));
  const approxOf = o => inModel.get(o.id)?.approx || null;
  const credits = meta.credits || [meta.credit || {}];
  const kind = a => APPROX_KIND[a] || 'drawn';
  const approxLabel = a => ({ moved: t('from another model, approximate'), fitted: t('from the male body, fitted to hers, approximate') })[kind(a)] || t('drawn here, approximate');
  const approxSummary = a => ({ moved: t('Approximate: from another model, moved into this one'), fitted: t('Approximate: the male body’s, fitted to hers') })[kind(a)] || t('Approximate: drawn here, not from the model');
  // where an organ comes from: its sources with their licences (a model built before #268 does not say)
  const sourceLine = id => {
    const src = inModel.get(id)?.src;
    if (!Array.isArray(src) || !src.length) return null;
    const cs = src.map(k => credits.find(c => c.id === k)).filter(Boolean);
    if (!cs.length) return null;
    return h('div', { class: 'muted small body-source', 'data-src': src.join(' ') }, t('From: '), ...cs.flatMap((c, i) => [i ? ' + ' : '', c.url ? h('a', { href: c.url, target: '_blank', rel: 'noopener', text: t(c.name) }) : h('span', { text: t(c.name) }), ` (${c.license})`]));
  };
  let mode = store.get('bodyMode', 'covered');
  const off = new Set(store.get('bodyOff', []));
  const gone = new Set(store.get('bodyHidden', []));   // the organs hidden one by one (a view has its own: V.hide)
  let before = null;   // "only this" on an organ: { ref, cam, before } the view it was pressed in (null: none), with the camera it had, where "Show the rest" goes; before: the same for that view
  let selected = null;
  let V = null;   // the view on (resolveView, with Sets), or null: the learner's own choice

  // ---- the picture
  const canvas = h('canvas', { class: 'body-canvas', 'aria-label': t('The human body in 3D: drag to turn, scroll or pinch to zoom') });
  const tip = h('div', { class: 'body-tip', hidden: true });
  const card = h('div', { class: 'body-card', hidden: true });
  const goneBar = h('div', { class: 'body-gone', hidden: true });   // what is hidden, and the way back: over the picture, so it moves nothing
  const stage = h('div', { class: 'body-stage' }, canvas, goneBar, tip);
  const side = h('div', { class: 'body-side' });
  const modeSeg = h('div', { class: 'seg seg-small body-mode', role: 'group' });
  const VIEW_BTNS = [['front', t('Front'), t('Look from the front')], ['back', t('Back'), t('Look from the back')], ['left', t('Left side'), t('Look at the body’s left side')], ['right', t('Right side'), t('Look at the body’s right side')],
    ['home', t('Reset'), t('Back to the view it opened on')], ['whole', t('Whole body'), t('The whole body, head to toe')]];
  const views = h('div', { class: 'body-views' }, ...VIEW_BTNS.map(([id, text, title]) =>
    h('button', { class: 'btn btn-small', 'data-view': id, title, onclick: () => (id === 'whole' ? viewer?.whole() : viewer?.look(id)) }, text)));
  // (every source the model was made from, each with its licence: BodyParts3D, and Z-Anatomy for what it lacks)
  const link = (url, text) => (url ? h('a', { href: url, target: '_blank', rel: 'noopener', text }) : h('span', { text }));
  const creditLine = h('div', { class: 'body-credit muted small' }, t('Model: '), ...credits.flatMap(credit => [
    link(credit.url, t(credit.name || 'BodyParts3D')), ` © ${credit.by || ''}, `,
    link(credit.licenseUrl, credit.license || 'CC BY 4.0'), '. ', t(credit.changes || ''), ' ']));
  // which body: the switch shows when both are built
  const which = model.have?.male && model.have?.female ? h('div', { class: 'seg seg-small body-which', role: 'group', 'aria-label': t('Which body') },
    ...[['male', t('Male')], ['female', t('Female')]].map(([b, label]) => h('button', { class: model.body === b ? 'on' : '', 'data-body': b, 'aria-pressed': String(model.body === b),
      title: b === 'female' ? t('A woman’s body (HuBMAP); what its source lacks is fitted from the male body and marked ≈') : t('A man’s body (BodyParts3D, with Z-Anatomy’s lymph nodes and nerves)'),
      onclick: () => { if (model.body === b) return; store.set('bodyWhich', b); chosen = true; open(box, V?.ref || null); } }, label))) : null;
  const viewBar = h('div', { class: 'body-viewbar', hidden: true });
  const animBox = h('div', { class: 'body-anim', hidden: true });   // an animation's steps and caption, under the bar
  const finder = findBox();
  box.replaceChildren(h('div', { class: 'sheet body-sheet' },
    h('div', { class: 'actions body-bar' }, finder, which, modeSeg, views,
      h('span', { class: 'chip body-exp', title: t('An experiment (you asked for it, #248): it may change or go. What you think of it is the evidence: System → Change the app.') }, t('experiment')),
      h('span', { class: 'muted small body-hint', text: matchMedia('(pointer: coarse)').matches ? t('drag to turn · pinch to zoom · two fingers to move') : t('drag to turn · scroll to zoom · right-drag to move · click an organ') })),
    viewBar, animBox, h('div', { class: 'body-main' }, stage, card, side), creditLine));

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
  }, () => { if (canvas.isConnected) draw(box, model, V?.ref || null); });

  // what each organ looks like now
  const shown = o => systemsOf(o).some(s => !off.has(s));
  // a view: its organs in colour (those it brings forward, when it does), the rest of it pale, the skin an outline
  const inView = o => V.show.has(o.id) || V.faint.has(o.id);
  // (where a part is: everything around it see-through, or a deep one would be behind it; another organ picked shows too)
  const placeLook = o => V.hl.has(o.id) || o.id === selected ? 'full' : inView(o) || o.context ? 'ghost' : 'hidden';
  const viewLook = o => V.organ ? placeLook(o) : o.context ? 'ghost' : (V.hl.size ? V.hl.has(o.id) : V.show.has(o.id)) ? 'full' : inView(o) ? 'fog' : 'hidden';
  const plainLook = o => V ? viewLook(o) : !shown(o) ? 'hidden' : o.context ? 'ghost' : cov[o.id]?.covered ? 'full' : mode === 'all' ? 'fog' : 'hidden';
  const isGone = o => (V ? V.hide : gone).has(o.id);
  const look = o => isGone(o) ? 'hidden' : plainLook(o);
  function apply() {
    drawGone();
    if (!v) return;
    for (const o of organs) v.set(o.id, { mode: look(o), color: colorOf(o), over: !!V?.organ && look(o) === 'full' });
    if (selected && look(organById(selected)) === 'hidden') select(null);
  }

  // ---- organs hidden one by one
  // these hidden, or shown again; the camera, the organ picked and the list's place stay
  function setGone(ids, hide) {
    const now = new Set(V ? V.hide : gone), keep = selected;
    for (const id of ids) if (hide) now.add(id); else now.delete(id);
    tip.hidden = true;
    if (V) {
      // (none left: the parameter goes, unless the view itself hides some, which an empty one undoes)
      const plain = refWith(V.ref, { hide: null });
      setView(now.size ? refWith(V.ref, { hide: [...now].join(',') }) : resolveView(plain, app.topic.anatomy).view?.hide.length ? refWith(V.ref, { hide: '' }) : plain, { camera: false, glide: !!play });
      if (keep && look(organById(keep)) !== 'hidden') select(keep);
    } else {
      gone.clear(); for (const id of now) gone.add(id);
      store.set('bodyHidden', [...gone]);
      list(); apply();
    }
  }
  // (only what would be in the picture: not one of a system switched off, nor one this body lacks)
  function drawGone() {
    const mine = organs.filter(o => isGone(o) && plainLook(o) !== 'hidden'), MAX = 3;
    goneBar.hidden = !mine.length;
    goneBar.replaceChildren(...(!mine.length ? [] : [h('span', { class: 'muted small', text: t('Hidden:') }),
      ...mine.slice(0, MAX).map(o => h('button', { class: 'chip chip-btn', 'data-back': o.id, title: t('Show {name} again', { name: label(o) }), onclick: () => setGone([o.id], false) }, icon('eyeoff'), h('span', { text: label(o) }))),
      mine.length > MAX ? h('span', { class: 'muted small', title: mine.slice(MAX).map(label).join(', '), text: t('+{n} more', { n: mine.length - MAX }) }) : null,
      h('button', { class: 'btn btn-small', 'data-act': 'show-all', title: t('Show every organ you hid'), onclick: () => setGone(mine.map(o => o.id), false) }, icon('eye'), t('Show all'))].filter(Boolean)));
  }
  const onlyOn = id => !!V?.organ && V.hl.size === 1 && V.hl.has(id);
  // one organ alone, what is around it see-through, close up. turned: seen from where the learner had
  // turned to (it was picked in the picture), not from the front
  function onlyThis(id, turned) {
    const cam = v ? camOf(v.camera) : null, from = V?.organ && V.hl.size === 1 && before ? before : { ref: V?.ref || null, cam, before };   // (from one organ to another: the picture before both)
    setView(id);
    before = from;
    if (turned) v?.angle(cam.yaw, cam.pitch);
    selectPlace(id);
  }
  // the very picture they had before it; opened by a link or the search box there was none: the whole body
  function showRest() {
    const id = selected, was = before;
    setView(was?.ref || null, { camera: false });
    before = was?.before || null;
    if (v && was?.cam) { Object.assign(v.camera, was.cam); v.render(); } else v?.whole();
    v?.home();
    if (id && look(organById(id)) !== 'hidden') select(id);
  }

  // (one organ's close-up left: out of it too, not everything drawn over the place where it was)
  function leaveView() {
    let first = before; while (first?.before) first = first.before;
    const close = V?.organ, cam = first && !first.ref ? first.cam : null;
    setView(null);
    if (!close || !v) return;
    if (cam) { Object.assign(v.camera, cam); v.render(); } else v.whole();
    v.home();
  }

  // ---- the list: systems, each with its organs
  function list() {
    const n = organs.filter(o => !o.context && cov[o.id]?.covered).length;
    modeSeg.replaceChildren(...[['covered', t('Covered in lessons')], ['all', t('Everything')]].map(([m, label]) =>
      h('button', { class: !V && mode === m ? 'on' : '', 'data-mode': m, 'aria-pressed': String(!V && mode === m), title: m === 'covered' ? t('Only the organs your lessons have covered') : t('Every organ in the model; those not covered yet in pale grey'),
        onclick: () => { mode = m; store.set('bodyMode', m); if (V) setView(null); else { list(); apply(); } } }, label)));
    // what the other body has and this one lacks (the female's source has no nerves or lymph nodes): said, not hidden
    const absent = ORGANS.filter(o => !inModel.has(o.id) && !o.context && (!o.sex || o.sex === model.body));
    const top = side.scrollTop, parts = [viewsBox(), h('div', { class: 'body-sum muted small', text: tn(n, '{n} organ covered in your lessons', '{n} organs covered in your lessons') + ' · ' + t('{n} in the model', { n: organs.filter(o => !o.context).length }) }),
      ...(absent.length ? [h('details', { class: 'body-absent muted small' }, h('summary', { text: t('Not in this body: {n}', { n: absent.length }) }),
        h('p', { text: absent.map(o => label(o)).join(', ') + '. ' + (model.body === 'female' ? t('Her source has none of these, and they are not fitted from the male body: switch to it to see them.') : t('Its sources have none of these; the other body may.')) }))] : [])];
    for (const sys of SYSTEMS) {
      const mine = organs.filter(o => o.system === sys.id || (o.systems || []).includes(sys.id));
      if (!mine.length) continue;
      const covered = mine.filter(o => cov[o.id]?.covered), isOff = !V && off.has(sys.id), ctx = mine.every(o => o.context);
      const rows = mine.filter(o => V ? inView(o) || o.context : o.context || mode === 'all' || cov[o.id]?.covered);
      if (V && !rows.length) continue;
      // (in a view the list is the view's organs: the systems' switches are the learner's own choice, back when the view is left)
      // (some of its organs hidden: half on, and a press shows them all)
      const hid = V || isOff ? 0 : rows.filter(o => gone.has(o.id)).length;
      const toggle = V ? null : h('input', { type: 'checkbox', checked: !isOff && !hid, 'aria-label': t('Show {name}', { name: t(sys.name) }), title: hid ? t('Some of its organs are hidden: press to show them all') : null,
        onchange: () => { if (toggle.checked) { off.delete(sys.id); for (const o of mine) gone.delete(o.id); store.set('bodyHidden', [...gone]); } else off.add(sys.id); store.set('bodyOff', [...off]); list(); apply(); } });
      if (toggle) toggle.indeterminate = hid > 0 && hid < rows.length;
      const only = ctx ? null : navLink(hrefTo('notebook', 'body', sys.id), { class: 'body-only' + (isView(sys.id) ? ' on' : ''), 'data-only': sys.id, title: t('Show {name} only, nothing else', { name: t(sys.name) }), onclick: e => { e.stopPropagation(); setView(isView(sys.id) ? null : sys.id); } }, t('only'));
      parts.push(h('div', { class: 'body-sys' + (isOff ? ' off' : ''), 'data-system': sys.id },
        h('label', { class: 'body-sys-h' }, toggle, h('span', { class: 'body-sw', style: { background: sys.color } }), h('span', { class: 'body-sys-name', text: t(sys.name), title: t(sys.name) }),
          ctx ? h('span', { class: 'muted small', text: t('outline') }) : h('span', { class: 'count' + (covered.length ? '' : ' none'), title: t('covered in your lessons, of the organs in the model'), text: `${covered.length}/${mine.length}` }), only),
        isOff || !rows.length ? null : h('div', { class: 'body-organs' }, ...rows.map(o => {
          const c = cov[o.id], name = label(o), hidden = isGone(o), one = onlyOn(o.id);
          const row = h('button', { class: 'body-organ' + ((V ? !['fog', 'ghost'].includes(look(o)) : c?.covered) || o.context ? '' : ' fog') + (hidden ? ' gone' : '') + (selected === o.id ? ' on' : ''), 'data-organ': o.id, title: hidden ? t('Show {name} again', { name }) : c?.covered ? name : t('{name}: not in your lessons yet', { name }),
            onclick: () => { if (isGone(o)) setGone([o.id], false); select(selected === o.id ? null : o.id, { frame: true }); } },
          h('span', { class: 'body-sw small', style: { background: colorOf(o) } }), h('span', { class: 'body-organ-name', text: name }), approxOf(o) ? h('span', { class: 'body-approx', title: approxLabel(approxOf(o)), text: '≈' }) : null);
          if (o.context) return row;   // (the outline: its system's switch is the same thing)
          return h('div', { class: 'body-row' }, row,
            navLink(hrefTo('notebook', 'body', o.id), { class: 'body-only' + (one ? ' on' : ''), 'data-only': o.id, title: one ? t('Show the rest again') : t('Only {name}: what is around it see-through', { name }), onclick: () => (one ? showRest() : onlyThis(o.id, false)) }, t('only')),
            h('button', { class: 'body-eye' + (hidden ? ' off' : ''), 'data-eye': o.id, 'aria-pressed': String(!hidden), 'aria-label': t('Show {name}', { name }), title: hidden ? t('Show {name} again', { name }) : t('Hide {name}', { name }),
              onclick: () => { setGone([o.id], !hidden); side.querySelector(`[data-system="${sys.id}"] [data-eye="${o.id}"]`)?.focus({ preventScroll: true }); } }, icon(hidden ? 'eyeoff' : 'eye')));
        }))));
    }
    side.replaceChildren(...parts);   // (at once, and where it was: an eye pressed far down the list must not send it to the top)
    side.scrollTop = top;
  }

  // ---- views: the topic's own (for its lessons), then the ready-made ones; "only" on a system is the rest
  const isView = id => !!V && parseRef(V.ref).id === id;   // (with something hidden in it, still that view)
  function viewsBox() {
    const links = app.topic.anatomy, own = [...animsOf(links).map(a => ({ ...a, own: true, anim: true })), ...viewsOf(links).filter(x => x.own)];
    const isOn = x => (x.anim ? V?.anim?.id === x.id : isView(x.id));
    const row = x => {
      const sk = (Array.isArray(x.skills) ? x.skills : []).map(id => skillById(app.topic.meta, id)).find(Boolean);
      const name = x.own ? String(x.name || x.id) : t(x.name);
      return navLink(hrefTo('notebook', 'body', x.id), { class: 'body-view' + (x.anim ? ' body-view-anim' : '') + (isOn(x) ? ' on' : ''), 'data-view': x.id, title: [name, x.anim ? tn(x.steps.length, 'an animation in {n} step', 'an animation in {n} steps') : '', x.note ? (x.own ? x.note : t(x.note)) : ''].filter(Boolean).join(': '),
        onclick: () => setView(isOn(x) ? null : x.id) },
      icon(x.anim ? 'pulse' : 'eye'), h('span', { class: 'body-view-name', text: name }), sk ? h('span', { class: 'body-view-skill', title: sk.name }, lvChip(levelOf(sk.node)), sk.id) : null);
    };
    return h('div', { class: 'body-views-box' },
      h('div', { class: 'body-sys-h body-views-h' }, h('span', { class: 'body-sys-name', text: t('Views') }), h('span', { class: 'muted small', text: t('one click: just what it shows') })),
      own.length ? h('div', { class: 'body-views-sub muted small', text: t('Made for your lessons') }) : null,
      ...own.map(row),
      own.length ? h('div', { class: 'body-views-sub muted small', text: t('Ready-made') }) : null,
      ...VIEWS.map(row));
  }
  // the body these organs are in, when it is only one of the two
  function onlyIn(ids) {
    const has = b => ids.some(id => model.organs?.[b]?.has(id));
    return has('male') === has('female') ? null : has('male') ? 'male' : 'female';
  }
  const PAD = 110;   // (millimetres of what is around a part, shown with it)
  const touch = (a, b) => !!a && [0, 1, 2].every(k => a[k] < b[k + 3] && b[k] < a[k + 3]);   // (their boxes: millimetres, near enough)
  const viewName = x => (x.own ? x.name : x.names ? x.names.map(n => t(n)).join(', ') : t(x.name));
  // a view on (its ref: an id, maybe with ?parameters, as a lesson's body: link has it), or off (null)
  // turned: seen from there ({ yaw, pitch }), not from where the view is
  function setView(ref, { camera = true, glide = false, force = false, turned = null } = {}) {
    const r = ref ? resolveView(ref, app.topic.anatomy) : null;
    if (!glide) stopPlay();
    // a view about the other body (body=female, or the uterus) opens on it, when it is built
    // (or a part only the other one has, the nerves: this body would show nothing)
    const want = r?.view?.body || r?.view?.sex || (r?.view?.organ ? onlyIn(r.view.hl) : null);
    if (want && want !== model.body && model.have?.[want] && (!chosen || force)) { open(box, ref, want); return; }
    const was = V;
    if (!was || !ref || parseRef(was.ref).id !== parseRef(ref).id) before = null;
    V = r?.view ? { ...r.view, ref, hide: new Set(r.view.hide), show: new Set(r.view.show), faint: new Set(r.view.faint), hl: new Set(r.view.hl) } : null;
    if (V) { V.picks = picksOf(ref, app.topic.anatomy); V.picked = new Set(expand(V.picks).ids); }
    finder.querySelector('.body-find-q').placeholder = V?.picks ? t('Find another part…') : t('Find parts: liver, aorta…');
    // the address says the view, so a reload, a new tab or a copied link shows it too
    const at = hrefTo('notebook', 'body', ...(V ? [ref] : []));
    if (location.hash !== at && box.isConnected) { history.replaceState(history.state, '', at); if (app.args) app.args = ['body', ...(V ? [ref] : [])]; }
    // where a part is, is also what lies against it (the heart on the diaphragm, the liver under it): see-through too
    if (V?.organ) for (const o of organs) if (!inView(o) && !o.context && !o.wide && [...V.hl].some(id => touch(inModel.get(id)?.box, inModel.get(o.id).box))) V.faint.add(o.id);
    viewBar.hidden = !ref;
    viewBar.classList.toggle('picks', !!V?.picks);
    // (the other sex's organs a view shows, the prostate in a female body, are not missing from it)
    // (where a part is: the part itself; what this body lacks of its pale surroundings is no loss to it)
    const missing = V ? (V.organ ? [...V.hl] : [...V.show, ...V.faint]).filter(id => !V.hide.has(id) && !organs.some(o => o.id === id) && !(organById(id)?.sex && organById(id).sex !== model.body)) : [];
    // (picked, and not in this body at all, the ovaries beside the prostate: said in words, a struck-out chip does not say why)
    const lacks = V?.picks && !(want && want !== model.body) ? groupsOf(V.picks).map(g => ({ name: t(g.name), ids: expand(g.ids).ids })).filter(g => !g.ids.some(id => inModel.has(id))) : [];
    const lackOf = g => { const b = onlyIn(g.ids) || organById(g.ids[0])?.sex; return !b || b === model.body ? t('{name}: not in this model', g) : b === 'female' ? t('{name}: only the female body has it', g) : t('{name}: only the male body has it', g); };
    const unsaid = missing.filter(id => !lacks.some(g => g.ids.includes(id)));
    viewBar.replaceChildren(...(!ref ? [] : [
      ...(!V ? [h('span', { class: 'muted', text: t('This topic has no view “{name}”.', { name: ref }) })] : [
        icon(V.anim ? 'pulse' : 'eye'), ...(V.picks ? groupsOf(V.picks).map(pickChip) : [h('b', { class: 'body-viewbar-name', text: V.name ? viewName(V) : t('A view from the lesson') })]),
        V.anim?.schematic ? h('span', { class: 'chip body-schematic', title: t('The organs are real anatomy; their change of size here is a sketch of what happens, not a measurement') }, t('schematic')) : null,
        V.note ? h('span', { class: 'muted small body-viewbar-note', text: V.own ? V.note : t(V.note) }) : null,
        ...lacks.map(g => h('span', { class: 'muted small body-viewbar-lack', text: lackOf(g) })),
        unsaid.length ? h('span', { class: 'muted small', title: unsaid.join(', '), text: t('(some of its organs are not in this model)') }) : null,
        // a view about the other body shown on this one (the learner's switch, or the other not built):
        // its organs are left out, so the bar says why rather than showing an empty view
        want && want !== model.body ? h('span', { class: 'muted small body-viewbar-other', 'data-body': want, text: model.have?.[want]
          ? (want === 'female' ? t('(about the female body: Female, above, shows it)') : t('(about the male body: Male, above, shows it)'))
          : (want === 'female' ? t('(about the female body, which is not on this computer: bin/learn anatomy fetch builds it)') : t('(about the male body, which is not on this computer: bin/learn anatomy fetch builds it)')) }) : null]),
      V?.picks ? h('button', { class: 'btn btn-small', 'data-act': 'add-part', title: t('Find another part to show with these'), onclick: () => { store.set('bodyKeep', true); finder.querySelector('.body-find-q').focus(); } }, icon('plus'), t('Add')) : null,
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn-small', 'data-act': 'leave-view', title: t('Back to your own choice: covered or everything, the systems you switched on'), onclick: leaveView }, icon('close'), t('Leave this view'))].filter(Boolean)));
    if (selected) select(null);
    animPanel();
    list(); apply();
    if (!v) return;
    const size = V?.anim ? V.anim.steps[V.anim.step].scale : {};
    if (!V) { v.cut(null); scaleTo({}, 0); return; }
    if (!camera) { v.cut(V.cut, V.cutAt.length ? V.cutAt : frameOf(V)); scaleTo(size, 0); return; }
    // (the next step of the same animation glides there; anything else is there at once)
    const steps = glide && was?.anim && V.anim && was.anim.id === V.anim.id, ms = steps && !REDUCED() ? V.anim.steps[V.anim.step].dur * 1000 : 0;
    const from = ms ? camOf(v.camera) : null;
    const a = V.from || 'front', deg = /^(-?[\d.]+),(-?[\d.]+)$/.exec(a);
    const [yaw, pitch] = deg ? [deg[1] * Math.PI / 180, deg[2] * Math.PI / 180] : ANGLES[a] || ANGLES.front;
    if (turned) v.angle(turned.yaw, turned.pitch); else v.angle(yaw, pitch);
    if (V.organ) v.fitTo(frameOf(V), { pad: PAD }); else v.fitTo(frameOf(V));   // (where it is: with what is around it, however small it is)
    v.cut(V.cut, V.cutAt.length ? V.cutAt : frameOf(V));
    v.home();
    glideCam(from, ms);
    scaleTo(size, ms);
    // what this step brings forward that the one before did not: it glows as it arrives
    if (steps) v.glow([...V.hl].filter(id => !was.hl.has(id)));
    if (V.organ) v.glow([...V.hl].filter(id => !was?.picked?.has(id)));
    return ms;
  }

  // ---- an animation's motion: the camera from where it was to the step's, the organs to their sizes
  const REDUCED = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const camOf = c => ({ yaw: c.yaw, pitch: c.pitch, dist: c.dist, target: [...c.target] });
  const ease = x => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);
  let camRaf = 0, sizeRaf = 0;
  const sizes = {};   // organ id -> { f, at }: the size it is drawn at now, and the side it is fixed at (not in here: as it is)
  function glideCam(from, ms) {
    cancelAnimationFrame(camRaf);
    if (!from || !ms) return;
    const c = v.camera, to = camOf(c), t0 = performance.now();
    const dYaw = ((to.yaw - from.yaw) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;   // the short way round
    const at = now => {
      const k = ease(Math.min(1, (now - t0) / ms)), mix = (a, b) => a + (b - a) * k;
      c.yaw = from.yaw + dYaw * k; c.pitch = mix(from.pitch, to.pitch); c.dist = mix(from.dist, to.dist);
      c.target = from.target.map((x, i) => mix(x, to.target[i]));
      v.render();
      if (k < 1 && canvas.isConnected) camRaf = requestAnimationFrame(at);
    };
    at(t0);
  }
  function scaleTo(want, ms) {
    cancelAnimationFrame(sizeRaf);
    const ids = [...new Set([...Object.keys(sizes), ...Object.keys(want)])], from = Object.fromEntries(ids.map(id => [id, sizes[id]?.f ?? 1])), t0 = performance.now();
    // (the side it stays fixed at: the step's, or, going back to its size, the one it had)
    const side = Object.fromEntries(ids.map(id => [id, want[id] ? want[id].at : sizes[id]?.at ?? null]));
    const at = now => {
      const k = ms ? ease(Math.min(1, (now - t0) / ms)) : 1;
      for (const id of ids) { const f = from[id] + ((want[id]?.f ?? 1) - from[id]) * k; v.scale(id, f, side[id]); if (Math.abs(f - 1) < 1e-6) delete sizes[id]; else sizes[id] = { f, at: side[id] }; }
      if (k < 1 && canvas.isConnected) sizeRaf = requestAnimationFrame(at);
    };
    at(t0);
  }

  // ---- an animation's steps: the prepared visuals' controls (web/viz/scene.js), for the body
  let play = null;   // Play all: { timer }
  function stopPlay() { if (play) { clearTimeout(play.timer); play = null; } }
  // the address of this animation at step k (0-based), the ref's other parameters kept
  const stepRef = k => refWith(V.ref, { step: String(k + 1) });
  function toStep(k, { auto = false } = {}) {
    if (!V?.anim) return;
    if (!auto) stopPlay();
    const ms = setView(stepRef(k), { glide: true }) || 0;
    if (play && V?.anim) {
      const n = V.anim.steps.length, s = V.anim.steps[k];
      if (k >= n - 1) { stopPlay(); animPanel(); return; }
      // (time to read the caption once the glide is over, as Play all does in a prepared visual)
      const read = Math.max(1600, Math.min(6000, 900 + 260 * `${s.title} ${s.text}`.split(/\s+/).length));
      play.timer = setTimeout(() => { if (canvas.isConnected && play) toStep(k + 1, { auto: true }); else stopPlay(); }, ms + read);
    }
  }
  function animPanel() {
    const A = V?.anim;
    animBox.hidden = !A;
    if (!A) { animBox.replaceChildren(); return; }
    const n = A.steps.length, k = A.step, s = A.steps[k], end = k >= n - 1;
    const B = (cls, label, title, fn, act) => h('button', { type: 'button', class: 'btn btn-small ' + cls, title, 'data-act': act, onclick: e => { e.stopPropagation(); fn(); } }, label);
    const back = B('', t('◀ Back'), t('Back one step'), () => toStep(k - 1), 'anim-back');
    back.disabled = k <= 0;
    const main = B('btn-primary', play ? t('❚❚ Pause') : end ? t('↻ Replay') : t('Next ▶'), play ? t('Stop at this step') : end ? t('From the first step again') : t('The next step'),
      () => { if (play) { stopPlay(); animPanel(); } else toStep(end ? 0 : k + 1); }, 'anim-next');
    const all = n > 2 ? B('btn-quiet', t('▶▶ Play all'), t('Every step in a row, pausing on each to read it'), () => { stopPlay(); play = { timer: 0 }; toStep(end ? 0 : k + 1, { auto: true }); }, 'anim-all') : null;
    const dots = h('div', { class: 'steps-dots sc-dots' }, A.steps.map((x, i) => {
      const title = t('Step {n}: {title}', { n: i + 1, title: x.title });
      return h('button', { type: 'button', class: 'steps-dot' + (i === k ? ' on' : i < k ? ' done' : ''), title, 'aria-label': title, 'data-step': i + 1, onclick: e => { e.stopPropagation(); toStep(i); } }, String(i + 1));
    }));
    animBox.replaceChildren(
      h('div', { class: 'sc-bar body-anim-bar' }, back, main, all, dots),
      // (every step's caption stacked in one cell, the current one shown, as a prepared visual has
      // them: the box keeps its height from step to step, so the picture under it doesn't jump)
      h('div', { class: 'sc-text body-anim-text' },
        h('div', { class: 'sc-where' }, h('span', { class: 'sc-count', text: `${k + 1} / ${n}` }), h('span', { class: 'sc-title', text: s.title })),
        ...A.steps.map((x, i) => h('div', { class: 'sc-cap' + (i === k ? ' on' : ''), 'aria-hidden': String(i !== k) }, x.text ? rich(x.text, 'body-anim-cap hl-scope') : null))));
    animBox.dataset.step = String(k + 1);
  }
  // ---- the search box: a part by its name, shown where it is
  function findBox() {
    const listId = 'body-find-list';
    let rows = [], on = -1;
    const q = h('input', { class: 'input body-find-q', type: 'search', placeholder: t('Find parts: liver, aorta…'), 'aria-label': t('Find a part of the body'), autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
      role: 'combobox', 'aria-expanded': 'false', 'aria-autocomplete': 'list', 'aria-controls': listId });
    const pop = h('div', { class: 'body-find-pop', id: listId, role: 'listbox', 'aria-label': t('Parts found'), hidden: true });
    // it closes when something else is pressed or focused, not when the field merely loses focus: a phone's
    // keyboard put away to see the results does that, as does pressing the list's own scrollbar
    const outside = e => { if (!root.contains(e.target)) close(); };
    const close = () => { document.removeEventListener('pointerdown', outside, true); pop.hidden = true; on = -1; q.setAttribute('aria-expanded', 'false'); q.removeAttribute('aria-activedescendant'); };
    const mark = i => {
      on = rows.length ? (i + rows.length) % rows.length : -1;
      rows.forEach((r, k) => { r.el.classList.toggle('on', k === on); r.el.setAttribute('aria-selected', String(k === on)); });
      if (on >= 0) { q.setAttribute('aria-activedescendant', rows[on].el.id); rows[on].el.scrollIntoView({ block: 'nearest' }); }
      else q.removeAttribute('aria-activedescendant');
    };
    let together = [];   // the places named before the last comma: shown with the one picked
    const pick = r => {
      const ids = [...together, r.p].flatMap(p => p.ref.split(','));
      q.value = ''; close(); q.blur();   // (a phone puts its keyboard away, off the picture)
      showFound([...new Set(ids)]);
    };
    // what is shown stays, with what is picked now; unticked, it makes room (as they left it, the next time too)
    const keepBox = () => h('label', { class: 'body-find-keep' }, h('input', { type: 'checkbox', checked: store.get('bodyKeep', true), onchange: e => store.set('bodyKeep', e.target.checked),
      onkeydown: e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); q.focus(); close(); } } }), h('span', { text: t('Keep what is shown: {names}', { names: pickedNames() }) }));
    const row = ({ place: p, via, inside }) => {
      const there = p.ids.some(id => inModel.has(id)), other = there ? null : onlyIn(p.ids), c = p.ids.some(id => cov[id]?.covered);
      const note = !there && !other ? t('not in the built model') : other === 'female' ? t('on the female body') : other === 'male' ? t('on the male body') : p.system ? t('the whole system') : c ? '' : t('not in your lessons yet');
      const r = { p, el: h('div', { class: 'body-find-row', role: 'option', id: `${listId}-${rows.length}`, 'data-place': p.ref, 'aria-selected': 'false', onclick: () => pick(r) },
      h('span', { class: 'body-sw small', style: { background: colorOf(organById(p.ids[0])) } }), h('span', { class: 'body-find-name', text: p.name }),
      via ? h('span', { class: 'body-find-via', text: inside ? t('{name}: found here', { name: via }) : via }) : null, h('span', { class: 'spacer' }), note ? h('span', { class: 'body-find-note', text: note }) : null) };
      rows.push(r);
      return r.el;
    };
    const draw = () => {
      rows = [];
      if (!q.value.trim()) { pop.replaceChildren(); close(); return; }
      const r = searchAll(places(app.topic.glossary, app.topic.anatomy, t), q.value, app.topic.glossary), say = text => h('div', { class: 'body-find-say', role: 'presentation', text });
      if (!r.last.trim() && !r.together.length && !r.lost.length) { pop.replaceChildren(); close(); return; }   // (a comma, and nothing yet)
      const none = !r.near.length && !r.hits.length, names = r.together.map(p => p.name).join(', ');
      together = none ? [] : r.together;
      pop.replaceChildren(...[
        V?.picks ? keepBox() : null,
        ...r.lost.map(name => say(t('“{name}” is not in this model: left out.', { name }))),
        together.length ? say(t('Together with: {names}', { names })) : null,
        r.miss ? say(t('“{name}” is not a part of this model.', { name: r.miss.word }) + (r.near.length ? ' ' + (r.miss.how === 'text' ? t('Its definition names:') : t('The nearest that is:')) : '')) : null,
        ...r.near.map(row),
        r.miss && r.hits.length ? say(t('Also found:')) : null,
        ...r.hits.map(row),
        !r.miss && !r.hits.length && r.last.trim() ? say(t('Nothing called “{name}” in this model. “Everything”, beside this box, lists all it has.', { name: r.last.trim() })) : null,
        // (nothing after the comma, yet or at all: those before it)
        none && r.together.length ? row({ place: { ids: r.together.flatMap(p => p.ids), ref: r.together.map(p => p.ref).join(','), name: names } }) : null].filter(Boolean));
      document.addEventListener('pointerdown', outside, true);
      pop.hidden = false; q.setAttribute('aria-expanded', 'true');
      mark(0);
    };
    q.addEventListener('input', draw);
    q.addEventListener('focus', () => { if (q.value.trim()) draw(); });
    pop.addEventListener('mousedown', e => e.preventDefault());   // (the field keeps the focus)
    q.addEventListener('keydown', e => {
      if (e.isComposing) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (pop.hidden) draw(); else mark(on + (e.key === 'ArrowDown' ? 1 : -1)); e.preventDefault(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (!pop.hidden && rows[on]) pick(rows[on]); }
      // (first the list, then what was typed, then out of the box)
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!pop.hidden) close(); else if (q.value) q.value = ''; else q.blur(); }
    });
    const root = h('div', { class: 'body-find' }, icon('search'), q, pop);
    root.addEventListener('focusout', e => { if (e.relatedTarget && !root.contains(e.relatedTarget)) close(); });
    return root;
  }
  // ---- the parts picked: the search adds to them, the bar's chips take them out
  const keeps = () => !!V?.picks && store.get('bodyKeep', true);
  const pickedNames = () => groupsOf(V.picks).map(g => t(g.name)).join(', ');
  // the list changed, a part in or out: "Show the rest" still goes to the picture before it
  function setPicks(ref, how) { const was = before; setView(ref, how); before = was; }
  // found by the search (organ and system ids): with what is shown, seen from where the learner had turned to, or alone
  function showFound(ids) {
    const add = keeps();
    if (add) setPicks(addPicks(V.ref, ids, app.topic.anatomy), { force: true, turned: v ? camOf(v.camera) : null });
    else setView(addPicks('', ids, app.topic.anatomy), { force: true });
    toPicture();
    if (ids.length === 1 && organById(ids[0]) && V?.picked.has(ids[0]) && inModel.has(ids[0])) selectPlace(ids[0]);   // (else: opening the other body, which does this itself)
  }
  // the camera stays: only what was taken out changes
  function dropPick(ids) {
    const ref = dropPicks(V.ref, ids, app.topic.anatomy), keep = selected;
    if (!ref) return leaveView();
    setPicks(ref, { camera: false });
    if (keep && !expand(ids).ids.includes(keep) && look(organById(keep)) !== 'hidden') select(keep);
    viewBar.querySelector('.body-pick-x')?.focus({ preventScroll: true });
  }
  function keepPick(id) { setPicks(addPicks(V.ref, [id], app.topic.anatomy), { camera: false }); select(id); }
  function pickChip(g) {
    const here = expand(g.ids).ids.filter(id => inModel.has(id)), hidden = here.length && here.every(id => V.hide.has(id)), name = t(g.name), sys = SYSTEMS.find(s => s.id === g.ids[0]);
    const press = () => { if (hidden) setGone(here, false); else if (here.length === 1) select(here[0], { frame: true }); else v?.fitTo(here); };
    return h('span', { class: 'body-pick' + (hidden || !here.length ? ' gone' : ''), 'data-pick': g.ids.join(',') },
      h('button', { class: 'body-pick-go', disabled: !here.length, title: !here.length ? t('Not in this body') : hidden ? t('Show {name} again', { name }) : t('Zoom to it'), onclick: press },
        h('span', { class: 'body-sw small', style: { background: sys ? sys.color : colorOf(organById(g.ids[0])) } }), h('span', { class: 'body-viewbar-name', text: name })),
      h('button', { class: 'body-pick-x', title: t('Take {name} out of the picture', { name }), 'aria-label': t('Take {name} out of the picture', { name }), onclick: () => dropPick(g.ids) }, icon('close')));
  }
  // (a phone: the picture is under the box and the bars, some of it off the screen)
  const toPicture = () => { if (document.documentElement.classList.contains('phone') && viewBar.isConnected) viewBar.scrollIntoView({ block: 'start' }); };
  // its card lies over the foot of the picture (not on a phone, nor beside it in a wide window): the part goes above it
  function selectPlace(id) {
    select(id);
    const a = stage.getBoundingClientRect(), c = card.getBoundingClientRect();
    if (!v || c.top >= a.bottom - 4 || c.right < a.left + a.width * 0.4) return;
    v.clear(a.bottom - c.top);
    v.home();
  }
  // what the camera fits: the view's frame, else what it brings forward, else what it shows, without the vessels and bones that run head to toe
  function frameOf(view) {
    if (view.frame.length) {
      // (picked with others, the aorta runs through their picture and does not widen it; but with the brain it would be out of it)
      const box = id => inModel.get(id)?.box, on = view.frame.map(box).filter(Boolean);
      const around = on.length ? [0, 1, 2].map(k => Math.min(...on.map(b => b[k])) - PAD).concat([3, 4, 5].map(k => Math.max(...on.map(b => b[k])) + PAD)) : null;
      return view.picks ? [...view.frame, ...[...view.hl].filter(id => box(id) && !view.frame.includes(id) && !touch(around, box(id)))] : view.frame;
    }
    const hl = [...view.hl].filter(id => !view.hide.has(id));
    if (hl.length) return hl;
    const all = [...view.show].filter(id => !view.hide.has(id) && organs.some(o => o.id === id)), core = all.filter(id => !organById(id)?.wide && organById(id)?.system !== 'skeleton');
    return core.length ? core : all;
  }

  // ---- one organ: its name, what the glossary says, where to read more
  function select(id, { frame = false } = {}) {
    selected = id;
    v?.select(id);
    if (V?.organ) for (const x of organs) v?.set(x.id, { mode: look(x), over: look(x) === 'full' });
    for (const b of side.querySelectorAll('.body-organ')) b.classList.toggle('on', b.dataset.organ === id);
    if (!id) { card.hidden = true; return; }
    if (frame && look(organById(id)) !== 'hidden') v?.look(id);
    const o = organById(id), c = cov[id], term = c?.terms[0] || null;
    const lk = (e, cls = 'chip chip-btn') => navLink(hrefTo('wiki', 'term', e.term), { class: cls, onclick: () => go('wiki', 'term', e.term) }, icon('book'), e.term);
    const skills = (c?.skills || []).map(s => { const sk = skillById(app.topic.meta, s.id); return sk ? navLink(hrefTo('wiki', 'skill', s.id), { class: 'chip chip-btn', title: sk.name, onclick: () => go('wiki', 'skill', s.id) }, lvChip(s.level || 0), s.id + ' ' + sk.name) : null; }).filter(Boolean);
    card.replaceChildren(...[
      h('div', { class: 'body-card-h' }, h('span', { class: 'body-sw', style: { background: colorOf(o) } }), h('b', { class: 'body-card-name', text: label(o) }),
        term?.native ? nativeName(term.native) : null, h('span', { class: 'spacer' }),
        h('button', { class: 'icon-btn', title: t('Close'), 'aria-label': t('Close'), onclick: () => select(null) }, icon('close'))),
      term ? h('div', { class: 'body-def' }, lk(term, 'chip chip-btn body-term'), rich(term.short, 'hl-scope')) : h('p', { class: 'muted small body-def', text: c?.covered ? t('Covered in your lessons through the terms below.') : t('Not in your lessons yet.') }),
      c?.terms.length > 1 || c?.related.length ? h('div', { class: 'chips body-terms' }, h('span', { class: 'muted small', text: term ? t('Also in your glossary:') : t('In your glossary:') }), ...c.terms.slice(1).concat(c.related).map(e => lk(e))) : null,
      skills.length ? h('div', { class: 'chips body-skills' }, ...skills) : null,
      sourceLine(id),
      approxOf(o) ? h('details', { class: 'muted small body-approx-note' }, h('summary', { text: approxSummary(approxOf(o)) }), h('p', { text: t(APPROX[approxOf(o)] || '') })) : null,
      h('div', { class: 'body-card-acts' }, V?.organ && V.picks && !V.picked.has(id) && !o.context ? h('button', { class: 'btn btn-small', 'data-act': 'keep', title: t('Shown in full with the others; its × over the picture takes it out'), onclick: () => keepPick(id) }, icon('plus'), t('Keep it in the picture')) : null,
        term ? navLink(hrefTo('wiki', 'term', term.term), { class: 'btn btn-small', 'data-act': 'page', onclick: () => go('wiki', 'term', term.term) }, icon('book'), t('Open its page')) : null,
        h('button', { class: 'btn btn-small', 'data-act': 'only', title: onlyOn(id) ? t('Back to the picture before') : t('This organ in full, what is around it see-through'), onclick: () => (onlyOn(id) ? showRest() : onlyThis(id, true)) }, icon('eye'), onlyOn(id) ? t('Show the rest') : t('Only this')),
        o.context ? null : h('button', { class: 'btn btn-small', 'data-act': 'hide', title: t('Take it out of the picture, to see what is behind it'), onclick: () => setGone([id], true) }, icon('eyeoff'), t('Hide this')),
        h('button', { class: 'btn btn-small', 'data-act': 'frame', title: t('Turn and zoom to it'), onclick: () => v?.look(id) }, icon('search'), t('Zoom to it')))].filter(Boolean));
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
  // or on the view its address names (a lesson's body: link, a reload)
  if (initialView) {
    setView(initialView);
    // (one part, from a link to it or the search box of the other body: its card too)
    if (viewer === v && V?.organ && V.hl.size === 1 && inModel.has([...V.hl][0])) selectPlace([...V.hl][0]);
  }
  live = { alive: () => canvas.isConnected, refresh() {
    cov = coverage(app.topic.glossary, id => { const s = skillById(app.topic.meta, id); return s ? levelOf(s.node) : null; }, app.topic.anatomy);
    const keep = selected;
    // (the topic's views may have changed: the view is worked out again, the camera left where the learner put it)
    if (V) setView(V.ref, { camera: false, glide: !!play }); else { list(); apply(); }   // (Play all goes on)
    if (keep && look(organById(keep)) !== 'hidden') select(keep);
  } };
}
