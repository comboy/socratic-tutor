// Skill tree view of the topic's leaf skills, in two layouts. "Tiers": a Civilization-style tech
// tree, columns are tiers (rank = 1 + max rank of a skill's `needs`), foundations (knowledge from
// outside the topic) in their own lane on the left. "Branches": compact, one panel per top-level
// branch packed to fit the window, links across branches as chips and on hover. Until the learner
// picks one, the layout that shows the whole tree bigger wins. Prerequisites are soft: the tree
// shows readiness, it never locks. Without any `needs` in topic.json it is always "Branches".
import { h, store, phoneLayout, flatSkills, levelOf, lvChip, lvClass, levelScale, fmtLevel, LEVEL_NAMES, navLink } from './util.js';
import { openDock, noteRow } from './panels.js';
import { t, tn } from './i18n.js';
/* global d3 */

const NWT = 176, NWB = 200, NH = 56, CG = 68, RG = 12, RH = NH + RG, HH = 40, PAD = 18, LANE = 10;
const READY = 2, MASTERED = 4;
let NW = NWT;   // card width: set by the layout last run (wider cards in Branches, there is room)
const SHORT = [t('not covered'), t('heard of it'), t('can follow'), t('with help'), t('independent|short'), t('can teach')];
const ZKEYS = { tiers: 'treeZoom', branches: 'treeZoomBranches' }, MKEY = 'treeLayout';
const zkey = () => ZKEYS[ui?.mode] || ZKEYS.tiers;

let appRef = null, selected = null, branchHl = '', branchSlug = null;
let ui = null;   // { mode, k, stage, sizer, body, W, H, nodes, edges, popover }

export const routeAlways = true;

export function render(center, app, args) {
  appRef = app;
  selected = args?.[0] || null;
  draw(center, app);
}
export function onTopic(part) {
  if (part && part !== 'topic.json') return;
  const center = document.getElementById('center');
  const body = ui?.body, sl = body?.scrollLeft, st = body?.scrollTop;
  draw(center, appRef, true);
  if (ui?.body && sl != null) { ui.body.scrollLeft = sl; ui.body.scrollTop = st; }
}

// ---------------------------------------------------------------- graph model
const cmpId = (a, b) => {
  const pa = String(a).split('.'), pb = String(b).split('.');
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] == null) return -1; if (pb[i] == null) return 1;
    const na = Number(pa[i]), nb = Number(pb[i]);
    const c = Number.isFinite(na) && Number.isFinite(nb) ? na - nb : pa[i].localeCompare(pb[i]);
    if (c) return c;
  }
  return 0;
};

export function buildGraph(meta) {
  const flat = flatSkills(meta.skills);
  const byId = new Map(flat.map(s => [s.id, s]));
  const tops = meta.skills || [];
  const branchOf = new Map();
  tops.forEach((t, i) => (function walk(n) { branchOf.set(n.id, i); (n.children || []).forEach(walk); })(t));
  const leavesOf = id => flat.filter(s => !s.children?.length && (s.id === id || ancestors(s).includes(id))).map(s => s.id);
  function ancestors(s) { const out = []; let p = s.parent; while (p) { out.push(p); p = byId.get(p)?.parent; } return out; }

  const nodes = new Map(), missing = new Set();
  for (const f of meta.foundations || []) {
    if (!f?.id || nodes.has(f.id)) continue;
    nodes.set(String(f.id), { id: String(f.id), kind: 'f', name: f.name || f.id, level: f.level == null ? null : Number(f.level), f, bi: -1, needs: [], deps: [] });
  }
  const leaves = flat.filter(s => !s.children?.length);
  for (const s of leaves) nodes.set(s.id, { id: s.id, kind: 's', name: s.name || s.id, level: levelOf(s.node), s, bi: branchOf.get(s.id) ?? 0, needs: [], deps: [] });
  for (const s of leaves) {
    const n = nodes.get(s.id);
    const raw = [...(s.needs || []), ...ancestors(s).flatMap(a => byId.get(a)?.needs || [])].map(String);
    const out = new Set();
    for (const id of raw) {
      if (nodes.get(id)?.kind === 'f' || (nodes.get(id)?.kind === 's')) out.add(id);
      else if (byId.has(id)) leavesOf(id).forEach(x => out.add(x));
      else missing.add(id);
    }
    out.delete(s.id);
    n.needs = [...out];
  }
  for (const n of nodes.values()) for (const m of n.needs) nodes.get(m).deps.push(n.id);
  const hasNeeds = [...nodes.values()].some(n => n.needs.length);

  // rank: foundations -1, skills without (skill) needs 0, else 1 + max rank of needs
  const rank = new Map(), visiting = new Set();
  const rk = id => {
    if (rank.has(id)) return rank.get(id);
    const n = nodes.get(id);
    if (n.kind === 'f') { rank.set(id, -1); return -1; }
    if (visiting.has(id)) return 0;   // cycle guard
    visiting.add(id);
    const r = n.needs.length ? 1 + Math.max(...n.needs.map(rk)) : 0;
    visiting.delete(id);
    rank.set(id, Math.max(0, r));
    return rank.get(id);
  };
  for (const id of nodes.keys()) rk(id);

  // readiness
  const lvOfNeed = m => nodes.get(m).level;
  for (const n of nodes.values()) {
    n.rank = rank.get(n.id);
    n.weak = n.needs.filter(m => (lvOfNeed(m) ?? 0) < READY);
    n.state = n.kind === 'f' ? 'fnd' : n.level >= MASTERED ? 'mastered' : n.weak.length ? 'early' : 'ready';
  }
  return { nodes, tops, hasNeeds, missing: [...missing], focus: meta.focus ? String(meta.focus) : null };
}

// Columns + coordinates. Barycentre sweeps reorder each column; positions are the isotonic (PAV)
// fit of "mean neighbour y" under the no-overlap constraint, so cards sit near what they connect to.
function layout(G) {
  NW = NWT;
  const all = [...G.nodes.values()];
  const fnd = all.filter(n => n.kind === 'f');
  const skills = all.filter(n => n.kind === 's');
  const cols = [];   // { key, label, sub, nodes, kind, bi }
  if (fnd.length) cols.push({ key: 'f', label: t('Foundations'), sub: t('external'), nodes: fnd, kind: 'f' });
  if (G.hasNeeds) {
    const maxR = Math.max(0, ...skills.map(n => n.rank));
    for (let r = 0; r <= maxR; r++) {
      const ns = skills.filter(n => n.rank === r).sort((a, b) => a.bi - b.bi || cmpId(a.id, b.id));
      cols.push({ key: 't' + r, label: t('Tier {n}', { n: r + 1 }), sub: r === 0 ? t('starting points') : tn(ns.length, '{n} skill', '{n} skills'), nodes: ns, kind: 't' });
    }
  } else {
    G.tops.forEach((top, i) => {
      const ns = skills.filter(n => n.bi === i).sort((a, b) => cmpId(a.id, b.id));
      if (ns.length) cols.push({ key: 'b' + i, label: `${top.id} ${top.name || ''}`.trim(), sub: tn(ns.length, '{n} skill', '{n} skills'), nodes: ns, kind: 'b', bi: i });
    });
  }
  const y = new Map();
  cols.forEach(c => c.nodes.forEach((n, i) => y.set(n.id, i * RH)));
  if (G.hasNeeds) {
    const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
    const sweep = (dir, order) => {
      for (const ci of order) {
        const col = cols[ci].nodes;
        const d = new Map(col.map(n => {
          const ns = dir === 'f' ? n.needs : dir === 'b' ? n.deps : [...n.needs, ...n.deps];
          return [n.id, ns.length ? mean(ns.map(m => y.get(m))) : y.get(n.id)];
        }));
        col.sort((a, b) => d.get(a.id) - d.get(b.id) || a.bi - b.bi || cmpId(a.id, b.id));
        pav(col.map(n => d.get(n.id)), RH).forEach((v, i) => y.set(col[i].id, v));
      }
    };
    const fwd = cols.map((_, i) => i), bwd = [...fwd].reverse();
    for (let it = 0; it < 6; it++) sweep(it % 2 ? 'b' : 'f', it % 2 ? bwd : fwd);
    for (let it = 0; it < 3; it++) sweep('both', it % 2 ? bwd : fwd);
    const minY = Math.min(...y.values());
    for (const [k, v] of y) y.set(k, v - minY);
  }
  let maxY = 0;
  cols.forEach((c, ci) => {
    c.x = PAD + ci * (NW + CG);
    for (const n of c.nodes) { n.x = c.x; n.y = PAD + HH + 10 + Math.round(y.get(n.id)); maxY = Math.max(maxY, n.y + NH); }
  });
  return { cols, W: PAD * 2 + cols.length * (NW + CG) - CG, H: maxY + PAD + 8 };
}
// Compact layout: one panel per branch (foundations first), cards stacked in id order, panels
// packed into as many newspaper-style columns as fit the window best. Arcs in the left gutter link
// skills inside a branch; links across branches show as chips on the card and as edges on hover.
const GUT = 22, PG = 34, PVG = 16, PHEAD = 40, PBOT = 10;
export function layoutBranches(G, bw, bh) {
  NW = NWB;
  const PW = GUT + NW + 10;
  const all = [...G.nodes.values()];
  const panels = [];
  const fnd = all.filter(n => n.kind === 'f');
  if (fnd.length) panels.push({ key: 'f', label: t('Foundations'), sub: t('external'), nodes: fnd, kind: 'f' });
  G.tops.forEach((top, i) => {
    const ns = all.filter(n => n.kind === 's' && n.bi === i).sort((a, b) => cmpId(a.id, b.id));
    const done = ns.filter(n => n.state === 'mastered').length;
    if (ns.length) panels.push({ key: 'b' + i, label: `${top.id} ${top.name || ''}`.trim(), sub: done ? t('{done}/{n} mastered', { done, n: ns.length }) : tn(ns.length, '{n} skill', '{n} skills'), nodes: ns, kind: 'b', bi: i });
  });
  for (const p of panels) p.h = PHEAD + p.nodes.length * RH - RG + PBOT;
  let best = null;
  for (let k = 1; k <= panels.length; k++) {
    const cols = partition(panels.map(p => p.h), k, PVG);
    const W = PAD * 2 + cols.length * PW + (cols.length - 1) * PG;
    const H = PAD * 2 + Math.max(...cols.map(c => c.h));
    const z = Math.min(bw / W, bh / H);
    if (!best || z > best.z + 1e-6) best = { k, cols, W, H, z };
  }
  best.cols.forEach((c, ci) => {
    let y = PAD;
    for (let i = c.from; i < c.to; i++) {
      const p = panels[i];
      p.x = PAD + ci * (PW + PG); p.y = y;
      p.nodes.forEach((n, j) => { n.x = p.x + GUT; n.y = p.y + PHEAD + j * RH; });
      y += p.h + PVG;
    }
  });
  return { panels, W: best.W, H: best.H, k: best.k, fit: best.z, PW };
}
// split heights (in order) into k contiguous columns minimising the tallest one
function partition(hs, k, gap) {
  const n = hs.length, pre = [0];
  hs.forEach(v => pre.push(pre.at(-1) + v));
  const span = (i, j) => pre[j] - pre[i] + (j - i - 1) * gap;
  const cost = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(Infinity)), cut = cost.map(r => r.map(() => 0));
  cost[0][0] = 0;
  for (let c = 1; c <= k; c++) for (let j = 1; j <= n; j++) for (let i = c - 1; i < j; i++) {
    const v = Math.max(cost[c - 1][i], span(i, j));
    if (v < cost[c][j]) { cost[c][j] = v; cut[c][j] = i; }
  }
  const cols = [];
  for (let c = k, j = n; c > 0; c--) { const i = cut[c][j]; if (j > i) cols.unshift({ from: i, to: j, h: span(i, j) }); j = i; }
  return cols;
}
export function tiersFit(G, bw, bh) { const L = layout(G); return Math.min(bw / L.W, bh / L.H); }

function pav(d, gap) {   // min Σ(y_i - d_i)² s.t. y_{i+1} - y_i ≥ gap
  const blocks = [];
  d.forEach((v, i) => {
    blocks.push({ s: v - i * gap, n: 1 });
    while (blocks.length > 1 && blocks.at(-2).s / blocks.at(-2).n > blocks.at(-1).s / blocks.at(-1).n) {
      const b = blocks.pop(); blocks.at(-1).s += b.s; blocks.at(-1).n += b.n;
    }
  });
  const out = [];
  for (const b of blocks) for (let k = 0; k < b.n; k++) out.push(b.s / b.n + out.length * gap);
  return out;
}

// ---------------------------------------------------------------- zoom
function setZoom(z, keep = true) {
  if (!ui) return;
  z = Math.max(0.3, Math.min(2.5, z));
  if (keep) store.set(zkey(), z);
  ui.z = z;
  ui.sizer.style.width = ui.W * z + 'px';
  ui.sizer.style.height = ui.H * z + 'px';
  ui.stage.style.transform = `scale(${z})`;
  if (ui.zl) ui.zl.textContent = Math.round(z * 100) + '%';
  closePop();
}
const zoomBy = f => setZoom((ui?.z ?? 1) * f);
function zoomFit() {
  if (!ui) return;
  const [bw, bh] = avail(ui.body);
  setZoom(Math.min(bw / ui.W, bh / ui.H, 1.5));
}
// room for the tree inside the view (fallback before the view has a size)
function avail(body) {
  const w = body.clientWidth - 2 * 16, hh = body.clientHeight - 2 * 16;
  return w > 200 && hh > 150 ? [w, hh] : [1100, 700];
}
// Branches layout packs panels for the window size: re-pack when a resize changes the column count
let resizeT = 0;
addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => {
    if (ui?.mode !== 'branches' || !ui.body.isConnected) return;
    const [bw, bh] = avail(ui.body);
    if (layoutBranches(ui.G, bw, bh).k !== ui.k) onTopic();
  }, 200);
});
function scrollToNode(id, smooth = false) {
  const n = ui?.nodes.get(id);
  if (!n) return;
  const z = ui.z ?? 1, b = ui.body, s = ui.sizer;
  const left = s.offsetLeft + (n.x + NW / 2) * z - b.clientWidth / 2, top = s.offsetTop + (n.y + NH / 2) * z - b.clientHeight / 2;
  b.scrollTo({ left: Math.max(0, left), top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' });
}

// ---------------------------------------------------------------- drawing
function draw(center, app, keep = false) {
  if (!center || !app?.topic) return;
  const meta = app.topic.meta || {};
  if (branchSlug !== app.topic.slug) { branchSlug = app.topic.slug; branchHl = ''; }
  const G = buildGraph(meta);
  const body = h('div', { class: 'view-body tree-body' });
  const counts = { ready: 0, early: 0, mastered: 0 };
  for (const n of G.nodes.values()) if (n.kind === 's') {
    if (n.state === 'ready' && n.level <= 1 && n.needs.length) counts.ready++;
    else if (n.state !== 'ready') counts[n.state]++;
  }
  const zl = h('span', { class: 'lvl', id: 'treeZoomLvl' });
  const brSel = h('select', { class: 'tree-select', title: t('Highlight one branch'), onchange: e => { branchHl = e.target.value; applyBranch(); } },
    h('option', { value: '', text: t('All branches') }),
    ...G.tops.map((t, i) => h('option', { value: String(i), text: `${t.id} ${t.name || ''}`, selected: branchHl === String(i) })));
  const modeSeg = h('div', { class: 'seg seg-small tree-mode', title: t('Layout of the tree') });
  for (const [id, label, title] of [['tiers', t('Tiers'), t('Tech-tree columns: each tier needs the ones to its left')], ['branches', t('Branches'), t('Compact: one panel per branch, links across branches on hover')]])
    modeSeg.append(h('button', { 'data-mode': id, title, text: label, onclick: () => { store.set(MKEY, id); closePop(); draw(center, appRef); } }));
  const bar = h('div', { class: 'view-bar tree-bar' },
    h('h1', { text: t('Skill tree') }),
    h('span', { class: 'zoom' },
      h('button', { class: 'icon-btn', title: t('Zoom out'), text: '−', onclick: () => zoomBy(1 / 1.15) }),
      zl,
      h('button', { class: 'icon-btn', title: t('Zoom in'), text: '+', onclick: () => zoomBy(1.15) }),
      h('button', { class: 'btn btn-tiny', text: t('Fit'), title: t('Fit the whole tree in the window'), onclick: zoomFit }),
      h('button', { class: 'btn btn-tiny', text: '100%', onclick: () => setZoom(1) })),
    G.hasNeeds ? modeSeg : null,
    G.focus && G.nodes.has(G.focus) ? h('button', { class: 'btn btn-tiny', text: t('Now'), title: t('Scroll to the current skill ({id})', { id: G.focus }), onclick: () => scrollToNode(G.focus, true) }) : null,
    G.tops.length > 1 ? brSel : null,
    h('span', { class: 'spacer' }),
    h('span', { class: 'tree-legend' },
      !G.hasNeeds ? null : h('span', { class: 'tree-key', title: t('Not learned yet, and every prerequisite is at level 2+: a good next step') }, h('span', { class: 'tree-mark ready', text: t('ready') }), String(counts.ready)),
      !G.hasNeeds ? null : h('span', { class: 'tree-key', title: t('Some prerequisite is still below level 2 (you can still study it: prerequisites are soft)') }, h('span', { class: 'tree-mark early' }, warnIcon()), t('early {n}', { n: counts.early })),
      h('span', { class: 'tree-key mastered', title: t('Level 4+ (independent)') }, h('i'), t('mastered {n}', { n: counts.mastered })),
      !(meta.foundations || []).length ? null : h('span', { class: 'tree-key fnd', title: t('Knowledge from outside this topic') }, h('i'), t('foundation')),
      !G.hasNeeds ? null : h('span', { class: 'tree-key edges', title: t('Hover or select a skill: blue = what it needs, purple = what it unlocks. In the Branches layout, links across branches show only then (and as chips on the card).') }, h('b', { class: 'up' }), t('needs'), h('b', { class: 'down' }), t('unlocks'))),
    levelScale());
  const hints = [];
  if (!G.hasNeeds) hints.push(h('div', { class: 'tree-hint' }, t('No prerequisites recorded yet: the tutor adds '), h('code', { text: 'needs' }), t(' to topic.json. Showing one panel per branch.')));
  if (G.missing.length) hints.push(h('div', { class: 'tree-hint warn' }, tn(G.missing.length, 'Unknown prerequisite id in needs (not a skill or foundation): ', 'Unknown prerequisite ids in needs (not a skill or foundation): '), h('code', { text: G.missing.join(', ') })));
  center.replaceChildren(h('div', { class: 'view tree-view' }, bar, hints.length ? h('div', { class: 'tree-hints' }, ...hints) : null, body));
  if (!G.nodes.size || ![...G.nodes.values()].some(n => n.kind === 's')) {
    ui = null;
    body.append(h('div', { class: 'empty', text: t('No skills in topic.json yet. The tutor builds the skill tree as the topic takes shape.') }));
    return;
  }

  const [bw, bh] = avail(body);
  let mode = G.hasNeeds ? store.get(MKEY, null) : 'branches', L;
  if (mode !== 'tiers' && mode !== 'branches') {   // not chosen yet: whichever shows the whole tree bigger
    const tf = tiersFit(G, bw, bh);
    L = layoutBranches(G, bw, bh);
    mode = tf > L.fit ? 'tiers' : 'branches';
  }
  if (mode === 'tiers') L = layout(G);
  else if (!L) L = layoutBranches(G, bw, bh);
  for (const b of modeSeg.children) b.classList.toggle('on', b.dataset.mode === mode);
  const stage = h('div', { class: `tree-stage mode-${mode}`, style: { width: L.W + 'px', height: L.H + 'px' } });
  const sizer = h('div', { class: 'tree-sizer' }, stage);
  body.append(h('div', { class: 'tree-canvas' }, sizer));
  ui = { mode, k: L.k, center, stage, sizer, body, W: L.W, H: L.H, nodes: G.nodes, zl, edges: [], G, popover: null };

  // lanes (column backgrounds or branch panels) with headers
  const lane = (c, ci, x, y, w, hh) => {
    const br = c.kind === 'b' ? `var(--r${c.bi % 6})` : null;
    stage.append(h('div', { class: `tree-lane ${c.kind === 'f' ? 'fnd' : ''} ${ci % 2 ? 'odd' : ''}`, 'data-lane': c.key, style: { left: x + 'px', top: y + 'px', width: w + 'px', height: hh + 'px', ...(br ? { '--br': br } : {}) } },
      h('div', { class: 'tree-lane-h' + (br ? ' br' : ''), title: c.label + ' · ' + c.sub },
        h('span', { class: 'tree-lane-t', text: c.label }), h('span', { class: 'tree-lane-s', text: c.sub }))));
  };
  if (mode === 'tiers') L.cols.forEach((c, ci) => lane(c, ci, c.x - LANE, PAD - 8, NW + 2 * LANE, L.H - PAD));
  else L.panels.forEach(p => lane(p, 0, p.x, p.y, L.PW, p.h));

  // edges
  const svg = d3.select(stage).append('svg').attr('class', 'tree-edges').attr('width', L.W).attr('height', L.H).attr('viewBox', `0 0 ${L.W} ${L.H}`);
  const defs = svg.append('defs');
  for (const k of ['base', 'up', 'down']) defs.append('marker').attr('id', 'tree-arr-' + k).attr('viewBox', '0 0 10 10').attr('refX', 9).attr('refY', 5)
    .attr('markerWidth', 6).attr('markerHeight', 6).attr('orient', 'auto').append('path').attr('d', 'M0,1 L10,5 L0,9 z').attr('class', 'tree-ah ' + k);
  // spread ports: outgoing sorted by target y on the right side, incoming by source y on the left
  const outPort = new Map(), inPort = new Map();
  const port = (list, i) => list.length < 2 ? NH / 2 : NH * 0.22 + (NH * 0.56) * i / (list.length - 1);
  for (const n of G.nodes.values()) {
    const outs = [...n.deps].sort((a, b) => G.nodes.get(a).y - G.nodes.get(b).y);
    outs.forEach((d, i) => outPort.set(n.id + '>' + d, port(outs, i)));
    const ins = [...n.needs].sort((a, b) => G.nodes.get(a).y - G.nodes.get(b).y);
    ins.forEach((m, i) => inPort.set(m + '>' + n.id, port(ins, i)));
  }
  const eg = svg.append('g');
  const inBranch = (a, n) => mode === 'branches' && a.kind === 's' && a.bi === n.bi;
  for (const n of G.nodes.values()) for (const m of n.needs) {
    const a = G.nodes.get(m), k = m + '>' + n.id;
    let d, cross = false;
    if (inBranch(a, n)) {   // arc in the panel's left gutter
      const y1 = a.y + NH * (a.y < n.y ? 0.66 : 0.34), y2 = n.y + NH * (a.y < n.y ? 0.34 : 0.66);
      const cx = n.x - Math.min(GUT - 4, 6 + 4 * Math.round(Math.abs(n.y - a.y) / RH));
      d = `M${a.x},${y1} C${cx},${y1} ${cx},${y2} ${n.x - 2},${y2}`;
    } else if (mode === 'branches') {   // across branches: only drawn while highlighted
      cross = true;
      const y1 = a.y + NH / 2, y2 = n.y + NH / 2;
      if (Math.abs(a.x - n.x) < 1) {
        const x = a.x + NW, c = 26 + Math.min(40, Math.abs(y2 - y1) / 8);
        d = `M${x},${y1} C${x + c},${y1} ${x + c},${y2} ${x + 2},${y2}`;
      } else {
        const fwd = a.x < n.x, x1 = fwd ? a.x + NW : a.x, x2 = fwd ? n.x - 2 : n.x + NW + 2;
        const c = Math.max(30, Math.min(110, Math.abs(x2 - x1) / 2)) * (fwd ? 1 : -1);
        d = `M${x1},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2},${y2}`;
      }
    } else {
      const x1 = a.x + NW, y1 = a.y + outPort.get(k), x2 = n.x - 2, y2 = n.y + inPort.get(k);
      const c = Math.max(30, Math.min(110, (x2 - x1) / 2));
      d = `M${x1},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2},${y2}`;
    }
    const weak = (a.level ?? 0) < READY;
    const p = eg.append('path').attr('d', d)
      .attr('class', 'tree-edge' + (a.kind === 'f' ? ' fnd' : '') + (weak ? ' weak' : '') + (cross ? ' x' : ''));
    ui.edges.push({ from: m, to: n.id, el: p.node() });
  }

  // nodes
  const nameOf = id => { const x = G.nodes.get(id); return x ? (x.kind === 'f' ? x.name : `${x.id} ${x.name}`) : id; };
  const lvTxt = id => { const x = G.nodes.get(id); return x.level == null ? t('not estimated') : t('level {l}', { l: fmtLevel(x.level) }); };
  for (const n of G.nodes.values()) {
    const isF = n.kind === 'f', lv = n.level ?? 0, fog = !isF && lv === 0;
    const cls = ['tree-node', isF ? 'fnd' : '', lvClass(lv), fog ? 'fog' : '', 'st-' + n.state, n.id === G.focus ? 'now' : '', isF && n.level == null ? 'unest' : ''].filter(Boolean).join(' ');
    const weakTip = n.weak.length ? t('Prerequisites below level 2:') + '\n' + n.weak.map(m => `• ${nameOf(m)} (${lvTxt(m)})`).join('\n') : '';
    const needTip = n.needs.length ? '\n' + t('Needs: {ids}', { ids: n.needs.join(', ') }) : '';
    const title = isF
      ? `${n.name}\n${t('Foundation (outside this topic)')} · ${n.level == null ? t('level not estimated') : `${t('level {l}/5', { l: fmtLevel(lv) })} · ${LEVEL_NAMES[Math.round(lv)]}`}\n${t('Needed by: {ids}', { ids: n.deps.join(', ') || t('nothing yet') })}`
      : `${n.id} ${n.name}\n${t('level {l}/5', { l: fmtLevel(lv) })} · ${LEVEL_NAMES[Math.round(lv)]}${needTip}\n${n.state === 'early' ? weakTip : n.state === 'ready' && n.needs.length ? t('Ready: every prerequisite is at level 2+') : ''}`.trim();
    const marks = [];
    if (n.id === G.focus) marks.push(h('span', { class: 'tree-mark now', text: t('now'), title: t('Current focus skill') }));
    if (!isF && n.state === 'early') marks.push(h('span', { class: 'tree-mark early', title: weakTip }, warnIcon(), String(n.weak.length)));
    else if (!isF && n.state === 'ready' && lv <= 1 && n.needs.length) marks.push(h('span', { class: 'tree-mark ready', text: t('ready'), title: t('Every prerequisite is at level 2+: a good next step') }));
    if (isF && n.f.topic) marks.push(h('span', { class: 'tree-mark topic', text: t('topic'), title: t('Has its own topic: {topic}', { topic: n.f.topic }) }));
    const el = navLink(nodeHref(n.id), {
      class: cls, 'data-id': n.id, title,
      style: { left: n.x + 'px', top: n.y + 'px', width: NW + 'px', height: NH + 'px', ...(isF ? {} : { '--br': `var(--r${n.bi % 6})` }) },
      onclick: ev => { ev.stopPropagation(); isF ? openFoundation(n.id) : selectSkill(n.id); },
      onmouseenter: () => hot(n.id), onmouseleave: () => hot(selected),
      onfocus: () => hot(n.id), onblur: () => hot(selected),
    },
      h('span', { class: 'tree-stripe' }),
      h('span', { class: 'tree-n-top' },
        h('span', { class: 'tree-id', text: isF ? t('FND') : n.id }),
        h('span', { class: 'tree-name', text: n.name })),
      h('span', { class: 'tree-n-bot' },
        isF && n.level == null ? h('span', { class: 'lv l0', text: '?', title: t('level not estimated') }) : lvChip(lv),
        h('span', { class: 'tree-lvname', text: isF && n.level == null ? t('not estimated') : SHORT[Math.round(lv)] }),
        ...marks, ...(mode === 'branches' && !isF ? xChips(n) : [])));
    n.el = el;
    stage.append(el);
  }
  stage.addEventListener('click', () => closePop());
  ui.onKey = ev => { if (ev.key === 'Escape') closePop(); };
  body.addEventListener('keydown', ui.onKey);

  const z0 = store.get(zkey(), null);
  setZoom(z0 ?? (mode === 'branches' ? Math.min(1, L.fit) : 1), z0 != null);
  applyBranch();
  hot(selected);
  if (selected && G.nodes.get(selected)?.kind === 's') markSel(selected);
  if (!keep) requestAnimationFrame(() => {
    const target = selected && G.nodes.has(selected) ? selected : G.focus;
    if (target && G.nodes.has(target)) scrollToNode(target);
    if (selected && G.nodes.get(selected)?.kind === 'f') openFoundation(selected);
    else if (selected && G.nodes.has(selected) && !phoneLayout()) openDock('skill', selected);   // (a phone: shown in the tree, which its card would cover)
  });
}

// chips for prerequisites in other branches (their edges only show on hover in this layout)
function xChips(n) {
  const G = ui.G, xs = n.needs.map(m => G.nodes.get(m)).filter(a => a.kind === 'f' || a.bi !== n.bi)
    .sort((a, b) => (a.kind === 'f') - (b.kind === 'f') || cmpId(a.id, b.id));
  if (!xs.length) return [];
  const show = xs.length > 3 ? xs.slice(0, 2) : xs;
  const tip = t('From other branches:') + '\n' + xs.map(a => `• ${a.kind === 'f' ? a.name + ' ' + t('(foundation)') : a.id + ' ' + a.name} · ${t('level {l}', { l: a.level == null ? '?' : fmtLevel(a.level) })}`).join('\n');
  return [h('span', { class: 'tree-xs', title: tip },
    ...show.map(a => h('span', { class: 'tree-x ' + (a.kind === 'f' ? 'fnd ' : '') + lvClass(a.level ?? 0), style: a.kind === 'f' ? {} : { '--br': `var(--r${a.bi % 6})` }, text: a.id })),
    xs.length > show.length ? h('span', { class: 'tree-x more', text: '+' + (xs.length - show.length) }) : null)];
}

function warnIcon() {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('class', 'tree-warn'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = '<path d="M8 1.8 15 14H1z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 6.2v3.6M8 11.6v.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>';
  return s;
}

// highlight the full prerequisite chain (upstream) and everything it unlocks (downstream)
function hot(id) {
  if (!ui) return;
  const G = ui.G, on = !!id && G.nodes.has(id) && G.hasNeeds;
  ui.stage.classList.toggle('hl', on);
  const up = new Set(), down = new Set();
  if (on) {
    const walk = (x, key, set) => { for (const y of G.nodes.get(x)[key]) if (!set.has(y)) { set.add(y); walk(y, key, set); } };
    walk(id, 'needs', up); walk(id, 'deps', down);
  }
  for (const n of G.nodes.values()) {
    n.el.classList.toggle('self', on && n.id === id);
    n.el.classList.toggle('up', up.has(n.id));
    n.el.classList.toggle('down', down.has(n.id));
  }
  for (const e of ui.edges) {
    const u = on && (up.has(e.from) && (e.to === id || up.has(e.to)));
    const d = on && ((e.from === id || down.has(e.from)) && down.has(e.to));
    e.el.classList.toggle('up', u); e.el.classList.toggle('down', d);
    e.el.setAttribute('marker-end', `url(#tree-arr-${u ? 'up' : d ? 'down' : 'base'})`);
  }
}
function applyBranch() {
  if (!ui) return;
  const on = branchHl !== '';
  ui.stage.classList.toggle('brf', on);
  for (const n of ui.G.nodes.values()) n.el.classList.toggle('inb', on && String(n.bi) === branchHl);
  for (const e of ui.edges) e.el.classList.toggle('inb', on && [e.from, e.to].some(x => String(ui.G.nodes.get(x).bi) === branchHl));
}
function markSel(id) { for (const n of ui.G.nodes.values()) n.el.classList.toggle('sel', n.id === id); }

// the tree at a node, the address a node and a chip leading to one are links to (a new tab: #206)
const nodeHref = id => `#/${appRef.topic.slug}/tree/${encodeURIComponent(id)}`;
function selectSkill(id) {
  closePop();
  selected = id;
  markSel(id);
  hot(id);
  const slug = appRef?.topic?.slug;
  if (slug && location.hash.startsWith(`#/${slug}/tree`)) history.replaceState(history.state, '', `#/${slug}/tree/${encodeURIComponent(id)}`);
  openDock('skill', id);
}

// ---------------------------------------------------------------- foundation popover
function closePop() { if (ui?.popover) { ui.popover.remove(); ui.popover = null; } }
function openFoundation(id) {
  if (!ui) return;
  closePop();
  const n = ui.G.nodes.get(id);
  if (!n) return;
  selected = id; markSel(id); hot(id);
  const f = n.f, z = ui.z ?? 1;
  const lv = n.level;
  const fNotes = (appRef?.topic?.notes?.items || []).filter(x => x.skill === f.id && x.status === 'open');
  const go = f.topic
    ? navLink('#/' + encodeURIComponent(f.topic), { class: 'btn btn-primary', text: t('Open topic'), title: t('Go to the “{topic}” topic', { topic: f.topic }), onclick: () => { location.hash = '#/' + f.topic; } })
    : h('button', { class: 'btn btn-primary writes', text: t('Learn this as a topic'), title: t('Start a new topic for this foundation'), onclick: () => { location.hash = '#/new?goal=' + encodeURIComponent(f.name || f.id); } });
  const pop = h('div', { class: 'tree-pop', style: { left: (n.x + NW + 12) * z + 'px', top: Math.max(0, n.y * z - 6) + 'px' }, onclick: ev => ev.stopPropagation() },
    h('div', { class: 'tree-pop-h' },
      h('span', { class: 'tree-pop-k', text: t('Foundation · outside this topic') }),
      h('span', { class: 'spacer' }),
      h('button', { class: 'icon-btn', title: t('Close  Esc'), text: '×', onclick: () => { closePop(); selected = null; markSel(null); hot(null); } })),
    h('div', { class: 'tree-pop-b' },
      h('div', { class: 'tree-pop-name', text: f.name || f.id }),
      h('div', { class: 'tree-pop-lv' },
        lv == null ? h('span', { class: 'lv l0', text: '?' }) : lvChip(lv),
        h('span', { text: lv == null ? t('level not estimated yet') : `${t('estimated {l} / 5', { l: fmtLevel(lv) })} · ${LEVEL_NAMES[Math.round(lv)]}` })),
      f.why ? h('p', { class: 'tree-pop-why', text: f.why }) : h('p', { class: 'tree-pop-why muted', text: t('No note yet on why this topic builds on it.') }),
      n.deps.length ? h('div', { class: 'tree-pop-deps' }, h('span', { class: 'muted small', text: t('Needed by') }),
        ...n.deps.slice().sort(cmpId).map(d => { const s = ui.G.nodes.get(d); return navLink(nodeHref(d), { class: 'chip chip-btn ' + lvClass(s.level), title: s.name, onclick: () => selectSkill(d) }, h('b', { text: d }), ' ', s.name.length > 26 ? s.name.slice(0, 25) + '…' : s.name); })) : null,
      fNotes.length ? h('div', { class: 'notes-list tree-pop-notes' }, ...fNotes.map(noteRow)) : null,
      h('div', { class: 'tree-pop-act' }, go)));
  ui.sizer.append(pop);
  ui.popover = pop;
}
