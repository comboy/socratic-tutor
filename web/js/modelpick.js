// Choosing an agent, its model and how hard it thinks: three menus, one under the other (#323). Used
// for a course's tutor (tutor.js) and for the maintenance runs (system.js, Settings).
//
// The learner asked for them apart ("first select provider, then model, then effort") because one
// menu of every model of every agent was too long, and for an agent to come back as they left it:
// what was picked last per agent comes from the server (`last`), so it is the same in every browser,
// and what is turned here before saving is kept while the page is open.
//
// A pick is { agent, model, effort }; null: the agent's own default. The server's list
// (app/tutors.js offered) has per model `efforts` (none: no menu), `old`, `alias` and `now` (it follows
// the newest version, which is `now`), or `of` and `effort` (Antigravity has each level as a model
// of its own: they are shown as one model with its levels, and the pick stays the model's id).
import { h } from './util.js';
import { t } from './i18n.js';

const LEVELS = { none: t('None|effort'), minimal: t('Minimal'), low: t('Low|effort'), medium: t('Medium|effort'), high: t('High|effort'), xhigh: t('Extra high'), max: t('Max|effort') };
const ORDER = Object.keys(LEVELS);
export const effortName = e => LEVELS[e] || e[0].toUpperCase() + e.slice(1);
const agentOf = (agents, name) => agents.find(a => a.name === name);
const modelIn = (a, id) => a?.models.find(m => m.id === id);
const aliasName = (a, m) => t('Newest {model} (now {version})', { model: m.label, version: (modelIn(a, m.now)?.label || m.now).replace(m.label + ' ', '') });
const modelName = (a, id) => { const m = modelIn(a, id); return m?.alias ? aliasName(a, m) : m?.label || id; };
export const samePick = (a, b) => a.agent === b.agent && (a.model || null) === (b.model || null) && (a.effort || null) === (b.effort || null);
// a pick, or what runs, in words: "Claude Code · Opus 5.6 · High"
export const nameOf = (agents, x) => [x.label || agentOf(agents, x.agent)?.label || x.agent, x.model ? modelIn(agentOf(agents, x.agent), x.model)?.label || x.model : '', x.effort ? effortName(x.effort) : ''].filter(Boolean).join(' · ');

const turned = { tutor: {}, job: {} };   // agent -> { model, effort }, turned to here and not saved
// side: 'tutor' | 'job'. now: what is in force, value: what to show (both picks). custom: the name of a command
// of config.json's, offered as the agent null. onchange(pick): at every turn of a menu.
// -> { el, keepEffort(model): the level in force, if that model has it }
export function modelPick({ id, side, agents, now, value, last = {}, custom = null, onchange }) {
  let v = { ...value };
  const el = h('div', { class: 'model-pick', id: id + 'Pick' });
  const ready = agents.filter(a => (side === 'job' ? a.job.ready : a.ready));
  const def = a => (side === 'job' ? a.jobDefault : a.default);
  const efforts = (a, model) => (model ? modelIn(a, model)?.efforts : def(a)?.efforts) || [];
  const fits = (a, p) => { const m = p?.model && modelIn(a, p.model) ? p.model : null; return { agent: a.name, model: m, effort: p?.effort && efforts(a, m).includes(p.effort) ? p.effort : null }; };
  const set = x => { v = x; if (v.agent) turned[side][v.agent] = { model: v.model, effort: v.effort }; draw(); onchange(v); };
  const opt = (val, text, cur) => h('option', { value: val, text, selected: val === cur });
  const row = (key, label, sel) => h('label', { class: 'mp-row' }, h('span', { text: label }), Object.assign(sel, { id: id + key }));
  // (the menu that was turned keeps the keyboard: the others are drawn anew around it)
  function draw() {
    const held = el.contains(document.activeElement) ? document.activeElement.id : null;
    const a = agentOf(agents, v.agent), rows = [];
    rows.push(row('Agent', t('Agent'), h('select', { onchange: e => {
      const name = e.target.value, b = agentOf(agents, name);
      set(!b ? { agent: null, model: null, effort: null } : name === now.agent && !turned[side][name] ? { ...now } : fits(b, turned[side][name] || last[name]));
    } },
      // (what is in force but not on offer: an agent that lost its login)
      v.agent && !ready.includes(a) ? opt(v.agent, a?.label || v.agent, v.agent) : null,
      custom ? opt('', t('{who} (config.json)', { who: custom }), v.agent || '') : null,
      ...ready.map(x => opt(x.name, x.label, v.agent)))));
    if (a) {
      const m = modelIn(a, v.model), d = def(a), groups = new Map();
      for (const x of a.models) if (x.of) groups.set(x.of, [...(groups.get(x.of) || []), x]);
      for (const g of groups.values()) g.sort((x, y) => ORDER.indexOf(x.effort) - ORDER.indexOf(y.effort));
      const cur = m?.of ? 'of:' + m.of : v.model || '';
      const plain = a.models.filter(x => !x.alias && !x.of), of = [...groups.keys()].map(g => opt('of:' + g, g, cur));
      const list = xs => xs.map(x => opt(x.id, x.label, cur)), aliases = a.models.filter(x => x.alias);
      const old = plain.filter(x => x.old);
      rows.push(row('Model', t('Model'), h('select', { onchange: e => {
        const x = e.target.value;
        if (!x.startsWith('of:')) return set(fits(a, { model: x || null, effort: v.effort }));
        const g = groups.get(x.slice(3)), level = m?.effort || 'medium';
        set({ agent: a.name, model: (g.find(y => y.effort === level) || g.find(y => y.effort === 'medium') || g[0]).id, effort: null });
      } },
        opt('', d?.model ? t('Default: {model}', { model: modelName(a, d.model) }) : t('Its default'), cur),
        v.model && !m ? opt(v.model, v.model, cur) : null,
        ...(aliases.length || old.length
          ? [h('optgroup', { label: t('Versions: stay as they are') }, ...list(plain.filter(x => !x.old))),
            aliases.length ? h('optgroup', { label: t('Always the newest: changes by itself') }, ...aliases.map(x => opt(x.id, aliasName(a, x), cur))) : null,
            old.length ? h('optgroup', { label: t('Older versions') }, ...list(old)) : null]
          : [...of, ...list(plain)]))));
      const levels = efforts(a, v.model);
      if (m?.of) rows.push(row('Effort', t('Effort'), h('select', { onchange: e => set({ agent: a.name, model: e.target.value, effort: null }) }, ...groups.get(m.of).map(x => opt(x.id, effortName(x.effort), v.model)))));
      else if (levels.length || v.effort) rows.push(row('Effort', t('Effort'), h('select', { title: t('How long it thinks before it answers: more is more thorough, slower, and uses your quota faster'), onchange: e => set({ ...v, effort: e.target.value || null }) },
        opt('', d?.effort ? t('Default: {model}', { model: effortName(d.effort) }) : t('Its default'), v.effort || ''),
        v.effort && !levels.includes(v.effort) ? opt(v.effort, effortName(v.effort), v.effort) : null,
        ...levels.map(x => opt(x, effortName(x), v.effort)))));
    }
    el.replaceChildren(...rows);
    if (held) document.getElementById(held)?.focus();
  }
  draw();
  return { el, keepEffort: model => fits(agentOf(agents, now.agent), { model, effort: now.effort }).effort };
}

// What is new about the model in use (app/models.js news), with what can be done about it. Nothing
// happens by itself: `use(model)` is the button, `seen()` says no more about this version.
export function newsLine(n, whom, { id, use, seen }) {
  const go = (cls, bid, text, fn) => h('button', { class: 'btn btn-small ' + cls, id: bid, onclick: e => { e.currentTarget.closest('.model-news').querySelectorAll('button').forEach(b => { b.disabled = true; }); fn(); } }, text);
  const moved = n.kind === 'moved';
  return h('div', { class: 'model-news', id },
    h('div', { text: moved ? t('{whom}: “{model}” always means the newest version. That is {to} now; it was {from}.', { whom, model: n.label, to: n.toLabel, from: n.fromLabel })
      : t('{whom}: {to} is out. {from} stays until you change it.', { whom, to: n.toLabel, from: n.fromLabel }) }),
    h('div', { class: 'who-row' }, moved
      ? [n.back ? go('', id + 'Use', t('Stay with {model}', { model: n.fromLabel }), () => use(n.from)) : null, go('', id + 'Seen', t('{model} is fine', { model: n.toLabel }), seen)]
      : [go('btn-quiet', id + 'Seen', t('Not now'), seen), go('', id + 'Use', t('Use {model}', { model: n.toLabel }), () => use(n.to))]));
}
