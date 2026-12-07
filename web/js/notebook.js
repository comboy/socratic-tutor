// Notebook: everything about the learning that is not the wiki, as tabs: the cheat sheet, progress
// (where you stand, what's next, the statistics), skills, sessions, the tutor's picture of you, the
// tutor's notes.
//
// Why a view of its own: the wiki is the learner's Wikipedia of what they know ("wiki should be like
// personal wikipedia based on my own knowledge (already stated many times), separate everything that
// is not wiki outside that Wiki top bar menu item", 2026-12-04). These tabs were wiki tabs, so the
// wiki read as a dashboard with articles in it. The top bar holds six views (docs/design.md), so
// this one took Stats' place (key 5) and Stats became a part of its Progress tab.
import { h, store, flatSkills, levelOf, lvChip, meter, fmtLevel, fmtDate, skillById, overall, LEVEL_NAMES, lvClass, relDays, navLink } from './util.js';
import { rich, legendEntries } from './rich.js';
import { plain } from './md.js';
import { roundState } from './rounds.js';
import { icon } from './icons.js';
import { app, go, hrefTo, learner, getJSON } from './app.js';
import { group, noteRow, NOTE_KIND, openDock, termEntry } from './panels.js';
import * as learnView from './learn.js';
import { messageNode } from './learn.js';
import { printPage, printButton } from './print.js';
import { statsBody } from './stats.js';
import { RO } from './readonly.js';

export const routeAlways = true;
export const TABS = [['cheatsheet', 'Cheat sheet', 'sheet'], ['progress', 'Progress', 'progress'], ['skills', 'Skills', 'skills'], ['sessions', 'Sessions', 'sessions'], ['you', 'You', 'hole'], ['notes', 'Tutor notes', 'compose']];
const PARENT = { session: 'sessions' };
// the pages that were wiki tabs: wiki/<one of these> leads here (app.js route)
export const MOVED = new Set(['cheatsheet', 'you', 'sessions', 'session', 'notes', 'skills']);
// a read-only copy leaves out the tutor's picture of the learner and its notes, unless it was made
// with them (bin/learn readonly --learner): those tabs aren't in it
const LEFT_OUT = new Set(RO && !RO.learner ? ['you', 'notes'] : []);

export function render(center, _app, args) {
  let [page, arg] = args;
  if (!page || !(P[page]) || LEFT_OUT.has(page)) page = store.get('notebookTab', 'cheatsheet');
  if (!P[page] || LEFT_OUT.has(page)) page = 'cheatsheet';
  const cur = PARENT[page] || page;
  store.set('notebookTab', cur);
  const body = h('div', { class: 'view-body' });
  center.replaceChildren(h('div', { class: 'view notebook' },
    h('div', { class: 'view-bar tabbed' }, h('div', { class: 'tabs' }, ...TABS.filter(([id]) => !LEFT_OUT.has(id)).map(([id, label, ic]) =>
      h('button', { class: 'tab' + (cur === id ? ' on' : ''), 'data-tab': id, onclick: () => go('notebook', id) }, icon(ic), label)))),
    body));
  P[page](body, arg);
}
export function onTopic() { render(document.getElementById('center'), app, app.args); }
export function onLearner() { if (['you', 'progress'].includes(app.args[0] || store.get('notebookTab', 'cheatsheet'))) onTopic(); }
const sheet = (...kids) => { const o = kids[0] && !kids[0].nodeType && typeof kids[0] === 'object' && !Array.isArray(kids[0]) ? kids.shift() : null; return h('div', { class: 'sheet' + (o?.class ? ' ' + o.class : '') }, ...kids); };
const printBtn = what => printButton('Print', `Print this ${what}: on white whatever the theme, the page alone at full width, folded parts open, drawings at the step they show now`, printPage, 'print-btn');
const more = (n, sep = '') => n > 0 ? `${sep}+${n} more` : '';

const P = {
  cheatsheet(el) {
    // the page worth having on paper: it prints as it is (web/print.css), so there is one copy of the knowledge.
    // When it last changed is said, since a sheet behind the lessons is worth knowing about (the
    // tutor and the wiki job keep it current: docs/protocol.md, "The cheat sheet").
    const at = app.topic.cheatsheetAt;
    el.append(sheet(h('div', { class: 'actions' }, h('span', { class: 'muted small actions-note', text: 'The short reference for this topic: its key pictures, tables and formulas.' }),
      at ? h('span', { class: 'muted small cs-at', title: new Date(at).toLocaleString(), text: `updated ${relDays(at)}` }) : null, printBtn('cheat sheet')),
    h('div', { class: 'sheet-pad' }, rich(app.topic.cheatsheet || '*No cheat sheet yet.*', 'wiki-md hl-scope'))));
    const L = legendEntries();
    if (L.length) el.append(sheet(group([icon('palette'), 'Colours in diagrams', h('span', { class: 'count', text: String(L.length) }), h('span', { class: 'spacer' }), h('span', { class: 'group-note', text: 'one colour per thing, the same in every diagram and highlight' })]),
      h('div', { class: 'vlg-list hl-scope' }, ...L.map(x => { const t = x.term ? termEntry(x.term) : null; return h('div', { class: 'vlg-row', 'data-k': x.key },
        h('span', { class: 'vl-sw', style: { background: x.color } }), h('span', { text: x.label || x.key }),
        t ? navLink(hrefTo('wiki', 'term', t.term), { class: 'chip chip-btn', onclick: () => go('wiki', 'term', t.term) }, icon('book'), t.term) : h('span'),
        h('span', { class: 'vlg-key', title: 'key: {{text|key}} in messages, ctx.color(key) in drawings', text: x.key })); }))));
  },
  progress(el) { progress(el); },
  you(el) { you(el); },
  notes(el) {
    el.append(sheet(group('Tutor’s hand-over notes (progress.md)'),
      h('div', { class: 'sheet-pad' }, rich(app.topic.progress || '', 'wiki-md notes-md hl-scope', { terms: false }))));
    if (app.topic.log) el.append(sheet(group('Session log (log.md)'),
      h('div', { class: 'sheet-pad' }, rich(app.topic.log.replace(/^# .*\n/, ''), 'wiki-md notes-md log-md hl-scope', { terms: false }))));
  },
  skills(el) {
    const s0 = sheet(group('All skills, with what you covered'));
    for (const s of flatSkills(app.topic.meta.skills)) {
      const lv = levelOf(s.node);
      s0.append(h('div', { class: `wsk depth-${s.depth}` + (lv === 0 ? ' fog' : '') },
        h('div', { class: 'wsk-head' }, lvChip(lv),
          h('button', { class: 'gl-name', onclick: () => go('wiki', 'skill', s.id) }, h('span', { class: 'sid', text: s.id }), s.name),
          meter(lv)),
        s.summary && s.depth > 0 ? rich(s.summary, 'wsk-sum hl-scope') : null));
    }
    el.append(s0);
  },
  sessions(el) {
    const days = new Map();
    for (const e of app.topic.journal) { if (e._meta || e._held) continue; const d = e.ts.slice(0, 10); if (!days.has(d)) days.set(d, []); days.get(d).push(e); }
    const list = h('div', { class: 'sess-list' });
    for (const [d, es] of [...days].reverse()) {
      const tutor = es.filter(e => e.role === 'tutor' && e.kind === 'message');
      const user = es.filter(e => e.role === 'user');
      const grades = [...app.d.grades.values()].filter(g => g.ts.slice(0, 10) === d && !g._meta);   // as they stand: a changed grade counts once
      const lv = es.filter(e => e.kind === 'level');
      const heads = [...new Set(tutor.flatMap(e => (e.text.match(/^#{1,3} +(.+)$/gm) || []).map(x => x.replace(/^#+ +/, '').replace(/[*_`]/g, ''))))];
      const skills = [...new Set(es.flatMap(e => e._skills || []))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      list.append(h('button', { class: 'sess', onclick: () => go('notebook', 'session', d) },
        h('div', { class: 'sess-date' }, h('b', { text: fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' }) }), es.some(e => e.imported) ? h('span', { class: 'imported-tag', text: 'terminal' }) : null),
        h('div', { class: 'sess-heads', text: heads.length ? heads.slice(0, 6).join(' · ') + more(heads.length - 6, ' · ') : plain(tutor[0]?.text || '', 160) }),
        h('div', { class: 'sess-stats', text: `${tutor.length} tutor messages · ${user.length} yours${grades.length ? ` · ${grades.filter(g => g.verdict === 'correct').length}/${grades.length} checks correct` : ''}${lv.length ? ` · ${lv.length} level change${lv.length > 1 ? 's' : ''}` : ''}` }),
        skills.length ? h('div', { class: 'chips' }, ...skills.slice(0, 14).map(s => { const sk = skillById(app.topic.meta, s); return h('span', { class: 'chip chip-skill l' + Math.round(sk ? levelOf(sk.node) : 0), text: s, title: sk?.name || '' }); }),
          skills.length > 14 ? h('span', { class: 'muted small', text: more(skills.length - 14) }) : null) : null));
    }
    el.append(sheet(group(['Sessions', h('span', { class: 'count', text: String(days.size) }), h('span', { class: 'spacer' }), h('span', { class: 'group-note', text: 'open one to re-read it in full' })]), list));
  },
  session(el, d) {
    const all = app.topic.journal.filter(e => e.ts.slice(0, 10) === d && (e.text || e.kind === 'level') && !e._held);   // (not a review question still held back: journal.js queueState)
    const es = all.filter(e => !e._meta), appTalk = all.length - es.length;   // app talk: not part of the lesson
    const days = [...new Set(app.topic.journal.filter(e => !e._meta).map(e => e.ts.slice(0, 10)))];
    const i = days.indexOf(d);
    const th = h('div', { class: 'thread reader' });
    for (const e of es) {
      if (e.kind === 'session') th.append(h('div', { class: 'divider session' }, h('span', { text: e.text })));
      else if (e.kind === 'level') th.append(h('div', { class: 'sysline', text: `${e.skill}: ${e.from} → ${e.to} · ${e.reason || ''}` }));
      else th.append(messageNode(e, { compact: true }));
    }
    if (appTalk) th.append(h('div', { class: 'empty-row', text: `${appTalk} message${appTalk > 1 ? 's' : ''} about the app not shown here (they’re in the conversation, dimmed).` }));
    el.append(sheet(
      h('div', { class: 'actions' },
        h('button', { class: 'btn btn-small', onclick: () => go('notebook', 'sessions') }, icon('back'), 'All sessions'),
        h('b', { class: 'reader-title', text: fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) }),
        i > 0 ? h('button', { class: 'btn btn-small', onclick: () => go('notebook', 'session', days[i - 1]) }, '‹ Earlier day') : null,
        i < days.length - 1 ? h('button', { class: 'btn btn-small', onclick: () => go('notebook', 'session', days[i + 1]) }, 'Later day ›') : null),
      th));
  },
};

// ---------------------------------------------------------------- Progress: where you stand, what's next, the numbers
const leaves = () => flatSkills(app.topic.meta.skills).filter(s => !s.children?.length);
// next up: unfinished skills whose needs are at level 2+, focus branch first; in a round (rounds.js),
// unfinished means below the round's level
function nextUp(n = 5) {
  const m = app.topic.meta, r = roundState(m), target = r && !r.done ? r.level : m.target || 4;
  const focusBranch = m.focus ? String(m.focus).split('.')[0] : null;
  const ready = s => (s.needs || []).every(id => { const f = (m.foundations || []).find(x => x.id === id); const k = f ? null : skillById(m, id); return f ? (f.level ?? 0) >= 2 : k ? levelOf(k.node) >= 2 : true; });
  return leaves().filter(s => (s.level || 0) < Math.min(target, 3) && s.id !== m.focus && ready(s))
    .sort((a, b) => (String(b.id).split('.')[0] === focusBranch) - (String(a.id).split('.')[0] === focusBranch) || (b.level || 0) - (a.level || 0) || a.id.localeCompare(b.id, undefined, { numeric: true }))
    .slice(0, n);
}
function skillLine(s, extra) {
  const lv = levelOf(s.node || s);
  return h('button', { class: 'ov-row', onclick: () => openDock('skill', s.id) }, lvChip(lv), h('span', { class: 'sid', text: s.id }), h('span', { class: 'ov-name', text: s.name, title: s.name }), extra || null);
}
// a list that shows only its first few says so, and its last row leads to all of them
const allRow = (label, to, ic) => h('button', { class: 'ov-row ov-all', onclick: () => go(...to) }, icon(ic), h('span', { class: 'ov-name', text: label }), h('span', { class: 'muted', text: '›' }));

function progress(el) {
  const m = app.topic.meta, ov = overall(m), J = app.topic.journal.filter(e => !e._meta), rnd = roundState(m);
  const focus = m.focus ? skillById(m, m.focus) : null;
  const notes = (app.topic.notes?.items || []).filter(n => n.status === 'open');
  const today = new Date().toISOString().slice(0, 10);
  const due = notes.filter(n => n.kind === 'review' && (!n.due || n.due <= today));
  el.append(sheet(h('div', { class: 'group' }, h('div', { class: 'group-h' }, icon('progress'), m.title),
    h('div', { class: 'group-b ov-head' },
      h('div', { class: 'ov-big ' + lvClass(ov) }, h('b', { text: fmtLevel(Math.round(ov * 10) / 10) }), h('small', { text: ' / 5' }), h('div', { class: 'muted small', text: LEVEL_NAMES[Math.round(ov)] })),
      h('div', { class: 'ov-goal' },
        meter(ov, m.target, 'big', rnd?.level),
        m.goal ? h('p', {}, h('span', { class: 'muted', text: 'Your goal: ' }), m.goal) : null,
        h('p', { class: 'muted small', text: `${leaves().length} skills · ${leaves().filter(s => (s.level || 0) >= (m.target || 4)).length} at target${rnd && !rnd.final ? ` · ${rnd.there} at ${rnd.level} (round ${rnd.n})` : ''} · ${app.topic.glossary.length} terms · ${new Set(J.map(e => e.ts.slice(0, 10))).size} days of sessions` }))))));
  const grid = h('div', { class: 'ov-grid' });
  el.append(sheet(grid));
  const nx = nextUp();
  // the round (rounds.js): how far, and once it is done, the next one offered
  const roundRow = !rnd ? null : rnd.done && !rnd.final
    ? h('div', { class: 'group-b round-done' }, h('b', { text: `Round ${rnd.n} is done: ` }), h('span', { text: `every skill is at ${rnd.level} or above. ` }),
      h('button', { class: 'btn btn-small writes', title: `Ask the tutor to start round ${rnd.n + 1}: every skill to level ${rnd.level + 1} (${LEVEL_NAMES[rnd.level + 1]})`,
        onclick: () => learnView.quickAction(`next round: start round ${rnd.n + 1}, every skill to level ${rnd.level + 1}`) }, icon('down'), `Go deeper: round ${rnd.n + 1}`))
    : h('div', { class: 'group-b muted small', text: rnd.done ? `The last round is done: every skill is at the target, ${rnd.level}.`
      : `Round ${rnd.n}${rnd.final ? ', the last' : ''}: every skill to ${rnd.level} (${LEVEL_NAMES[rnd.level]}) before any goes deeper · ${rnd.there} of ${rnd.total} there` });
  grid.append(group([icon('learn'), 'Now and next'], h('div', { class: 'ov-list' }, roundRow,
    focus ? skillLine(focus, h('span', { class: 'focus-tag', text: 'now' })) : h('div', { class: 'empty-row', text: 'No focus set yet.' }),
    ...nx.map(s => skillLine(s, h('span', { class: 'muted small', text: 'ready' }))),
    h('div', { class: 'group-b' }, h('button', { class: 'btn btn-small', onclick: () => go('tree') }, icon('tree'), 'Skill tree')))));
  const counts = Object.keys(NOTE_KIND).map(k => [k, notes.filter(n => n.kind === k).length]).filter(([, c]) => c);
  if (!LEFT_OUT.has('you')) grid.append(group([icon('hole'), 'The tutor’s picture of you'], h('div', { class: 'ov-list' },
    due.length ? h('div', { class: 'group-b' }, h('b', { text: `${due.length} review${due.length > 1 ? 's' : ''} due. ` }), h('span', { class: 'muted', text: 'The tutor slips these in; you can also ask: ' }),
      h('button', { class: 'btn btn-small writes', onclick: () => learnView.quickAction('give me a spaced-review question from the due list') }, icon('quiz'), 'Quiz me')) : null,
    counts.length ? h('div', { class: 'group-b chips' }, ...counts.map(([k, c]) => h('span', { class: `chip note-chip note-${k}`, text: `${c} ${NOTE_KIND[k][0].toLowerCase()}${c > 1 ? 's' : ''}` }))) : h('div', { class: 'empty-row', text: 'No open notes.' }),
    h('div', { class: 'group-b' }, h('button', { class: 'btn btn-small', onclick: () => go('notebook', 'you') }, icon('hole'), 'Open “You”')))));
  const allDays = [...new Set(J.map(e => e.ts.slice(0, 10)))].reverse(), days = allDays.slice(0, 4);
  grid.append(group([icon('sessions'), 'Recent sessions'], h('div', { class: 'ov-list' }, ...days.map(d => {
    const es = J.filter(e => e.ts.slice(0, 10) === d);
    const heads = [...new Set(es.filter(e => e.role === 'tutor' && e.kind === 'message').flatMap(e => (e.text.match(/^#{1,3} +(.+)$/gm) || []).map(x => x.replace(/^#+ +/, '').replace(/[*_`]/g, ''))))].slice(0, 3);
    const sk = [...new Set(es.flatMap(e => e._skills || []))].slice(0, 6);
    return h('button', { class: 'ov-row', onclick: () => go('notebook', 'session', d) }, h('b', { class: 'ov-date', text: fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' }) }),
      h('span', { class: 'ov-name', text: heads.join(' · ') || sk.join(', ') || `${es.length} entries` }));
  }), !days.length ? h('div', { class: 'empty-row', text: 'No sessions yet.' }) : null,
    allDays.length > days.length ? allRow(`All ${allDays.length} days of sessions`, ['notebook', 'sessions'], 'sessions') : null)));
  if (m.foundations?.length) grid.append(group([icon('tree'), 'Foundations this topic builds on'], h('div', { class: 'ov-list' }, ...m.foundations.map(f =>
    h('button', { class: 'ov-row', title: f.why || '', onclick: () => go('tree', f.id) }, lvChip(f.level ?? 0), h('span', { class: 'ov-name', text: f.name }), (f.level ?? 0) < 2 ? h('span', { class: 'chip chip-weak', text: 'shaky' }) : null)))));
  const st = sheet(group([icon('stats'), 'Statistics']));
  statsBody(st);
  el.append(st);
}

// ---------------------------------------------------------------- "You": the learner model
async function you(el) {
  const L0 = h('div');
  const notes = (app.topic.notes?.items || []).filter(n => n.kind !== 'question');   // the learner's questions have their own page (Questions)
  const open = notes.filter(n => n.status === 'open'), done = notes.filter(n => n.status !== 'open').reverse();
  const s0 = sheet(group(['What the tutor has noticed', h('span', { class: 'count', text: String(open.length) }), h('span', { class: 'spacer' }),
    h('span', { class: 'group-note', text: 'kept so nothing gets lost, without derailing the lesson' })]));
  for (const k of Object.keys(NOTE_KIND)) {
    const items = open.filter(n => n.kind === k);
    if (!items.length) continue;
    s0.append(h('div', { class: 'notes-sec' }, h('div', { class: 'gl-letter', text: { review: 'To re-test (spaced review)', hole: 'Possible gaps (probed when relevant)', parked: 'Put off for later', misconception: 'Misconceptions being worked on' }[k] }),
      h('div', { class: 'notes-list' }, ...items.map(noteRow))));
  }
  if (!open.length) s0.append(h('div', { class: 'empty-row', text: 'No open notes for this topic.' }));
  if (done.length) s0.append(h('details', { class: 'notes-done' }, h('summary', { text: `Settled (${done.length})` }), h('div', { class: 'notes-list' }, ...done.map(noteRow))));
  el.append(s0);
  const L = h('div');
  el.prepend(L0);
  el.append(L);
  try {
    const l = await learner();
    L0.replaceChildren(instructionsSheet(l.instructions || ''));
    // the profile without its title and without "In my own words" (shown above, editable)
    const strip = t => String(t || '').replace(/^# [^\n]*\n[\s\S]*?(?=^## )/m, '').replace(/^## In my own words[^\n]*\n[\s\S]*?(?=^## |(?![\s\S]))/m, '');
    L.append(sheet(group(['Across all your topics', h('span', { class: 'spacer' }), h('span', { class: 'group-note', text: 'learner/knowledge.md: kept by the tutors and the reviewer' })]),
      h('div', { class: 'sheet-pad' }, rich(strip(l.knowledge) || '*Nothing yet.*', 'wiki-md hl-scope', { terms: false }))));
    L.append(sheet(group(['How you like to learn', h('span', { class: 'spacer' }), h('span', { class: 'group-note', text: 'learner/profile.md: every tutor reads this; edit it freely' })]),
      h('div', { class: 'sheet-pad' }, rich(strip(l.profile) || '*Empty.*', 'wiki-md hl-scope', { terms: false }))));
  } catch (e) { L.append(h('div', { class: 'error', text: 'Could not load the learner files: ' + e.message })); }
  el.append(pillSheet(app.topic.slug));
}

// Your instructions to every tutor (learner/profile.md, "In my own words"): shown here with the
// rest of the learner model; edited on the Tell page (toolbar), so there's one editor.
function instructionsSheet(text) {
  return sheet(group(['Your instructions to every tutor', h('span', { class: 'spacer' }),
    h('button', { class: 'btn btn-small writes', id: 'instrEdit', onclick: () => go('system', 'instructions') }, icon('compose'), 'Edit')]),
  h('div', { class: 'sheet-pad instr' }, text ? rich(text, 'wiki-md', { terms: false })
    : h('p', { class: 'muted', text: RO ? 'None.' : 'None yet: tell the tutors how to work with you (Edit).' })));
}

// The knowledge pill: what you know in this topic as one portable file (app/pill.js), for seeding
// another tutor or system. Generated on demand from the levels, summaries and notes, so it's current.
function pillSheet(slug) {
  const body = h('div', { class: 'sheet-pad pill-body' });
  const note = h('span', { class: 'group-note pill-note' });
  let text = null;
  const load = async () => { if (text == null) text = (await getJSON('/api/pill/' + slug)).text; return text; };
  const copy = h('button', { class: 'btn btn-small', id: 'pillCopy', onclick: async () => {
    try { await navigator.clipboard.writeText(await load()); note.textContent = 'Copied'; } catch (e) { note.textContent = 'Could not copy: ' + e.message; }
    setTimeout(() => { note.textContent = ''; }, 2500);
  } }, icon('page'), 'Copy');
  const show = h('button', { class: 'btn btn-small', id: 'pillShow', onclick: async () => {
    if (body.childElementCount) { body.replaceChildren(); show.lastChild.textContent = 'Show'; return; }
    try { body.append(h('div', { class: 'pill-text' }, rich(await load(), 'wiki-md', { terms: false }))); show.lastChild.textContent = 'Hide'; } catch (e) { body.append(h('div', { class: 'error', text: e.message })); }
  } }, icon('book'), h('span', { text: 'Show' }));
  return sheet(group(['Your knowledge pill', h('span', { class: 'spacer' }), note, copy, show]),
    h('div', { class: 'sheet-pad pill-desc' }, h('p', { class: 'muted' }, 'Where you stand in this topic, as one short markdown file: skills by level, foundations, what was corrected recently, your background and how you learn. Attach it to any chat or agent so it talks to you at the right level. Made fresh from your data each time; ',
      h('code', { text: 'bin/learn pill --all' }), ' saves every topic’s to ', h('code', { text: 'learner/pills/' }), '.')),
    body);
}
