// Concept map view: map.json drawn on a grid. Regions are tinted by area, nodes carry the
// learner's level colour; uncovered territory is drawn as dashed "fog".
import { h, store, phoneLayout, skillById, levelOf, lvChip, meter, levelScale, fmtLevel, LEVEL_NAMES, descendants, lvClass, navLink, forBrowser } from './util.js';
import { rich } from './rich.js';
import { icon } from './icons.js';
import { openDock, msgLine, termEntry, occurrences, group } from './panels.js';
import * as learn from './learn.js';
import { t, ts } from './i18n.js';
/* global d3 */

let selected = null, appRef = null, mapSize = null, zoomNow = 1, atFit = false;
// The zoom is kept on the desktop. A phone (or a window as narrow) opens the map at Fit each
// time: at 100% a map of eight columns is three screens wide there, and the learner saw a
// corner of it. Zooming there is a closer look for now, not kept (the desktop's zoom stays the
// desktop's). Fit may go below the usual 40% so the whole map does fit.
// A map drawn again while it is on the screen (map.json changed, or the address changed under it:
// a node's card closed by Back on a phone) keeps the zoom and the place the learner had: at Fit,
// Fit of the map as it is now; zoomed in, that zoom. On a phone it went back to Fit each time (#190).
const padX = el => { const c = getComputedStyle(el); return parseFloat(c.paddingLeft) + parseFloat(c.paddingRight); };
const fitZoom = () => { const { box } = mapSize, p = box.parentElement; return (p.clientWidth - padX(p) - padX(box) - 4) / mapSize.W; };
function setZoom(z, fit = false) {
  if (!mapSize) return;
  z = Math.max(Math.min(0.4, fitZoom()), Math.min(2.5, z));
  zoomNow = z; atFit = fit;
  if (!phoneLayout()) store.set('mapZoom', z);
  mapSize.svg.attr('width', mapSize.W * z).attr('height', mapSize.H * z);
  const l = document.getElementById('zoomLvl'); if (l) l.textContent = Math.round(z * 100) + '%';
}
const zoomBy = f => setZoom(zoomNow * f);
function zoomFit() { if (mapSize) setZoom(fitZoom(), true); }
export const routeAlways = true;

export function render(center, app, args) {
  // (the map already on the screen: drawn again, the learner's zoom and place kept)
  const was = center.querySelector(`:scope > .view > .view-body > .map-canvas[data-topic="${CSS.escape(app.topic.slug)}"]`)?.parentElement;
  const again = was ? { zoom: atFit ? null : zoomNow, left: was.scrollLeft, top: was.scrollTop } : null;
  appRef = app;
  const before = selected;
  selected = args[0] || null;
  const map = app.topic.map;
  const body = h('div', { class: 'view-body' });
  center.replaceChildren(h('div', { class: 'view' },
    h('div', { class: 'view-bar' }, h('h1', { text: map?.title || t('Concept map') }),
      h('span', { class: 'zoom' },
        h('button', { class: 'icon-btn', title: t('Zoom out'), text: '−', onclick: () => zoomBy(1 / 1.15) }),
        h('span', { class: 'lvl', id: 'zoomLvl' }),
        h('button', { class: 'icon-btn', title: t('Zoom in'), text: '+', onclick: () => zoomBy(1.15) }),
        h('button', { class: 'btn btn-tiny', text: t('Fit'), title: t('Fit the whole map in the window'), onclick: () => zoomFit() }),
        h('button', { class: 'btn btn-tiny', text: '100%', onclick: () => setZoom(1) })),
      h('span', { class: 'spacer' }),
      h('span', { class: 'muted small', text: t('Box colour = your level:') }), levelScale()),
    body));
  if (!map || map.error) {
    body.append(h('div', { class: 'empty' }, map?.error ? t('map.json has an error: ') + ts(map.error) : t('No concept map for this topic yet. The tutor creates topics/<slug>/map.json.')));
    return;
  }
  const canvas = h('div', { class: 'map-canvas', 'data-topic': app.topic.slug });
  body.append(canvas);
  draw(canvas, map, app, again);
  if (again) { body.scrollLeft = again.left; body.scrollTop = again.top; }
  // (a phone: the node is shown on the map, which its card would cover; a tap on it opens the card)
  if (selected && !phoneLayout()) openDock('node', selected);
  // led to a node (a search result, a link): it is on the screen, also where the map is wider than the window
  // (after the card's panel opened, which narrows the map)
  if (selected && (!again || selected !== before)) {
    const n = canvas.querySelector(`.map-node[data-node="${CSS.escape(selected)}"]`), r = n?.getBoundingClientRect(), v = body.getBoundingClientRect();
    if (r && (r.left < v.left || r.right > v.right || r.top < v.top || r.bottom > v.bottom)) { body.scrollLeft += r.left + r.width / 2 - v.left - v.width / 2; body.scrollTop += r.top + r.height / 2 - v.top - v.height / 2; }
  }
}
export function onTopic(part) { if (part === 'map.json' || part === 'topic.json') render(document.getElementById('center'), appRef, selected ? [selected] : []); }

function nodeLevel(n, app) {
  if (n.status === 'unknown') return 0;
  const s = n.skill ? skillById(app.topic.meta, n.skill) : null;
  return s ? levelOf(s.node) : (n.level ?? 0);
}

function draw(box, map, app, again) {
  const cols = map.cols || 8;
  const CW = 150, RH = map.rowHeight || 100, PAD = 10, GH = 22;
  const nodes = map.nodes || [], groups = map.groups || [];
  const rows = Math.max(1, ...nodes.map(n => (n.row || 0) + (n.h || 1)), ...groups.map(g => (g.row || 0) + (g.h || 1)));
  const W = cols * CW, H = rows * RH + 10;
  const svg = d3.select(box).append('svg').attr('class', 'map-svg').attr('viewBox', `0 0 ${W} ${H}`);
  mapSize = { W, H, svg, box };
  if (again) { if (again.zoom == null) zoomFit(); else setZoom(again.zoom); }
  else if (phoneLayout()) zoomFit(); else setZoom(store.get('mapZoom', 1));
  const defs = svg.append('defs');
  defs.append('marker').attr('id', 'arrow').attr('viewBox', '0 0 10 10').attr('refX', 9).attr('refY', 5).attr('markerWidth', 7).attr('markerHeight', 7).attr('orient', 'auto-start-reverse')
    .append('path').attr('d', 'M0,0 L10,5 L0,10 z').attr('class', 'map-arrowhead');
  const pat = defs.append('pattern').attr('id', 'fog').attr('patternUnits', 'userSpaceOnUse').attr('width', 8).attr('height', 8).attr('patternTransform', 'rotate(45)');
  pat.append('rect').attr('width', 8).attr('height', 8).attr('class', 'fog-bg');
  pat.append('line').attr('x1', 0).attr('y1', 0).attr('x2', 0).attr('y2', 8).attr('class', 'fog-line');

  const rect = n => ({ x: (n.col || 0) * CW + PAD, y: (n.row || 0) * RH + PAD + GH, w: (n.w || 1) * CW - PAD * 2, h: (n.h || 1) * RH - PAD * 2 - GH / 2 });
  const inside = (n, g) => (n.col || 0) >= (g.col || 0) && (n.col || 0) < (g.col || 0) + (g.w || 1) && (n.row || 0) >= (g.row || 0) && (n.row || 0) < (g.row || 0) + (g.h || 1);
  const tops = groups.filter(g => !groups.some(o => o !== g && inside(g, o)));
  const regionOf = n => tops.find(g => inside(n, g)) || null;
  const regionColor = g => `var(--r${Math.max(0, tops.indexOf(g)) % 6})`;

  for (const g of groups) {
    const top = tops.includes(g), c = regionColor(top ? g : regionOf(g));
    const x = (g.col || 0) * CW + 2, y = (g.row || 0) * RH + 2, w = (g.w || 1) * CW - 4, hh = (g.h || 1) * RH - 4;
    const gg = svg.append('g').attr('class', 'map-group');
    gg.append('rect').attr('x', x).attr('y', y).attr('width', w).attr('height', hh).attr('rx', 10)
      .style('fill', `color-mix(in srgb, ${c} ${top ? 9 : 7}%, transparent)`).style('stroke', `color-mix(in srgb, ${c} 45%, transparent)`).style('stroke-dasharray', top ? null : '4 3');
    if (top) gg.append('rect').attr('x', x).attr('y', y).attr('width', w).attr('height', 22).attr('rx', 10).style('fill', `color-mix(in srgb, ${c} 18%, transparent)`);
    gg.append('text').attr('x', x + 11).attr('y', y + 15).style('fill', c).text(g.label);
  }
  const byId = new Map(nodes.map(n => [n.id, n]));
  const edgesG = svg.append('g');
  const edgeEls = [];
  for (const e of map.edges || []) {
    const a = byId.get(e.from), b = byId.get(e.to);
    if (!a || !b) continue;
    const ra = rect(a), rb = rect(b);
    const ca = { x: ra.x + ra.w / 2, y: ra.y + ra.h / 2 }, cb = { x: rb.x + rb.w / 2, y: rb.y + rb.h / 2 };
    const pa = edgePoint(ra, cb), pb = edgePoint(rb, ca);
    const horiz = Math.abs(cb.x - ca.x) > Math.abs(cb.y - ca.y);
    const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
    const d = horiz ? `M${pa.x},${pa.y} C${mx},${pa.y} ${mx},${pb.y} ${pb.x},${pb.y}` : `M${pa.x},${pa.y} C${pa.x},${my} ${pb.x},${my} ${pb.x},${pb.y}`;
    const fogged = nodeLevel(a, app) === 0 || nodeLevel(b, app) === 0;
    const cross = regionOf(a) !== regionOf(b);
    const tight = Math.hypot(pb.x - pa.x, pb.y - pa.y) < 14 + (e.label || '').length * 6;
    const p = edgesG.append('path').attr('d', d).attr('class', 'map-edge' + (fogged ? ' fog' : '') + (e.dashed ? ' dashed' : '') + (cross ? ' cross' : '')).attr('marker-end', 'url(#arrow)');
    let t = null;
    if (e.label) t = edgesG.append('text').attr('class', 'map-elabel' + (cross || tight ? ' cross' : '')).attr('x', mx).attr('y', my - 4).attr('text-anchor', 'middle').text(e.label);
    edgeEls.push({ e, p, t });
  }
  const nodesG = svg.append('g');
  for (const n of nodes) {
    const r = rect(n), lv = nodeLevel(n, app), fog = lv === 0;
    // a node is a link to the map at it (Ctrl/⌘ or the middle button: a new tab, #206); a plain click or Enter selects it here
    const g = nodesG.append('a').attr('href', nodeHref(n.id)).attr('class', `map-node ${lvClass(lv)}` + (fog ? ' fog' : '') + (n.id === selected ? ' sel' : '')).attr('data-node', n.id)
      .on('click', ev => { if (forBrowser(ev)) return; ev.preventDefault(); select(n.id); })
      .on('mouseenter', () => hot(n.id))
      .on('mouseleave', () => hot(selected));
    g.append('rect').attr('x', r.x).attr('y', r.y).attr('width', r.w).attr('height', r.h).attr('rx', 6).attr('class', 'map-box');
    if (fog) g.append('rect').attr('x', r.x).attr('y', r.y).attr('width', r.w).attr('height', r.h).attr('rx', 6).attr('fill', 'url(#fog)');
    else g.append('path').attr('class', 'map-strip').attr('d', `M${r.x} ${r.y + 5} V${r.y + 6} Q${r.x} ${r.y} ${r.x + 6} ${r.y} H${r.x + r.w - 6} Q${r.x + r.w} ${r.y} ${r.x + r.w} ${r.y + 6} V${r.y + 5} Z`);
    const fo = g.append('foreignObject').attr('x', r.x).attr('y', r.y).attr('width', r.w).attr('height', r.h);
    const div = fo.append('xhtml:div').attr('class', 'map-node-html');
    div.append('div').attr('class', 'mn-label').text(n.label);
    if (n.sub) div.append('div').attr('class', 'mn-sub').text(n.sub);
    if (fog) div.append('div').attr('class', 'mn-fog').text(t('not covered yet'));
    g.append('title').text(`${n.label}${n.skill ? ` · ${t('skill {id}', { id: n.skill })}` : ''} · ${t('level {l}/5', { l: fmtLevel(lv) })} · ${LEVEL_NAMES[Math.round(lv)]}`);
  }
  function hot(id) { edgeEls.forEach(x => { const on = !!id && (x.e.from === id || x.e.to === id); x.p.classed('hot', on); x.t?.classed('hot', on); }); }
  hot(selected);
  function select(id) {
    selected = id;
    hot(id);
    nodesG.selectAll('.map-node').classed('sel', function () { return this.dataset.node === id; });
    history.replaceState(history.state, '', nodeHref(id));   // (its state kept: a phone's panel entry)
    openDock('node', id);
  }
}
const nodeHref = id => `#/${appRef.topic.slug}/map/${encodeURIComponent(id)}`;
function edgePoint(r, toward) {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  const dx = toward.x - cx, dy = toward.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const s = Math.min((r.w / 2) / Math.abs(dx || 1e-9), (r.h / 2) / Math.abs(dy || 1e-9));
  return { x: cx + dx * s, y: cy + dy * s };
}

// Inspector content for a node
export function nodePanel(body, id, app) {
  const n = (app.topic.map?.nodes || []).find(x => x.id === id);
  if (!n) { body.append(h('div', { class: 'empty-row', text: t('No map node {id}', { id }) })); return; }
  const lv = nodeLevel(n, app);
  const s = n.skill ? skillById(app.topic.meta, n.skill) : null;
  body.append(h('div', { class: 'title-block' },
    h('h2', { text: n.label }),
    h('div', { class: 'title-meta' }, lvChip(lv), meter(lv, app.topic.meta.target), h('span', { text: lv === 0 ? t('not covered yet') : `${fmtLevel(lv)} / 5 · ${LEVEL_NAMES[Math.round(lv)]}` })),
    n.sub ? h('div', { class: 'muted small node-sub', text: n.sub }) : null));
  body.append(h('div', { class: 'actions' },
    h('button', { class: 'btn btn-primary writes', onclick: () => learn.prefillAsk(lv === 0 ? t("I'd like to learn about “{name}” next. How does it fit into the picture?", { name: n.label }) : t("Can you re-explain “{name}”: what goes in, what comes out, why it's there?", { name: n.label })) }, icon('ask'), lv === 0 ? t('Teach me this') : t('Explain again')),
    lv > 0 ? learn.tutorButton({ class: 'btn', icon: 'quiz', label: t('Quiz me'), title: t('Ask the tutor for a review question on “{name}”', { name: n.label }), text: `review map node “${n.label}”${s ? ` (skill ${s.id})` : ''}: give me a review question` }) : null,
    s ? navLink(`#/${app.topic.slug}/wiki/skill/${encodeURIComponent(s.id)}`, { class: 'btn', onclick: () => openDock('skill', s.id) }, icon('skills'), t('Skill {id}', { id: s.id })) : null));
  if (n.desc) body.append(group(t('How it works'), h('div', { class: 'group-b' }, rich(n.desc, 'hl-scope'))));
  if (n.terms?.length) body.append(group(t('Terms'), h('div', { class: 'group-b chips' }, ...n.terms.map(t => navLink(`#/${app.topic.slug}/wiki/term/${encodeURIComponent(termEntry(t)?.term || t)}`, { class: 'chip chip-btn' + (termEntry(t) ? '' : ' missing'), text: t, onclick: () => openDock('term', t) })))));
  const ids = n.skill ? descendants(app.topic.meta, n.skill) : new Set();
  const tagged = app.topic.journal.filter(e => e.role === 'tutor' && e.kind === 'message' && !e._meta && !e._held && e._skills.some(x => ids.has(x)));
  const seen = new Set(tagged.map(e => e.id)), mentioned = [];
  for (const t of n.terms || []) { const te = termEntry(t); if (te) for (const o of occurrences(te)) if (!seen.has(o.e.id)) { seen.add(o.e.id); mentioned.push(o.e); } }
  mentioned.sort((a, b) => a.ts.localeCompare(b.ts));
  body.append(group([t('Explained in'), h('span', { class: 'count', text: String(tagged.length) })], h('div', { class: 'occ' }, ...tagged.map(e => msgLine(e, n.terms?.[0])),
    !tagged.length ? h('div', { class: 'empty-row', text: t('No messages tagged with this skill yet.') }) : null)));
  if (mentioned.length) body.append(group([t('Also mentioned in'), h('span', { class: 'count', text: String(mentioned.length) })], h('div', { class: 'occ' }, ...mentioned.slice(0, 30).map(e => msgLine(e, n.terms?.[0])),
    mentioned.length > 30 ? h('div', { class: 'empty-row', text: t('The first 30 of {n}. Each term above lists every message that mentions it.', { n: mentioned.length }) }) : null)));
}
