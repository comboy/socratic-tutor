// viz skillmap: the topic's skill tree as it stands, one row per chapter, one square per skill,
// coloured by level (0, not started: dashed), the chapter's average at the end of its row (#282).
// It reads the live tree (ctx.skills()), so a page that shows "what you know" stays true as levels
// change: a hand-written drawing with the levels typed in went stale without anyone noticing.
// A map already drawn in the conversation is redrawn in place when topic.json changes
// (refreshSkillmaps, from learn.js: the conversation is not redrawn for a level, a wiki page is).
// Every square and chapter name is a skill: link (its card on hover, its wiki page on a click), so
// the map is also the way into the skill it shows.
//
//   ```viz skillmap
//   { chapters: ["2", "5"], caption: "…" }   // both optional: {} draws every chapter
//   ```
import { register, h } from './core.js';
import { refHref } from '../js/md.js';
import { lvClass, fmtLevel, LEVEL_NAMES } from '../js/util.js';
import { t } from '../js/i18n.js';

const leaves = s => (s.children?.length ? s.children.flatMap(leaves) : [s]);
const link = (s, cls, kids) => h('a', { class: `ref ref-skill ${cls}`, href: refHref('skill', s.id), 'data-ref': 'skill', 'data-id': s.id,
  'aria-label': `${s.id} ${s.name}: ${t('level {l}/5', { l: fmtLevel(s.level) })}` }, kids);

register('skillmap', (el, spec, ctx) => {
  const want = Array.isArray(spec?.chapters) ? new Set(spec.chapters.map(String)) : null;
  // (the labels are skill names in links: the glossary's words inside them would be links in links)
  const box = h('div', { class: 'skm no-terms' });
  const draw = () => {
    const tree = ctx.skills().filter(s => !want || want.has(s.id)), rows = [];
    if (!tree.length) rows.push(h('div', { class: 'skm-empty', text: t('No skills yet: the tutor maps the topic after your first answers.') }));
    for (const ch of tree) {
      const cells = leaves(ch).map(s => link(s, 'skm-sq ' + lvClass(s.level)));
      rows.push(h('div', { class: 'skm-row' + (ch.level ? '' : ' skm-none') },
        link(ch, 'skm-ch', [h('span', { class: 'skm-id', text: ch.id }), ' ', h('span', { class: 'skm-name', text: ch.short })]),
        h('div', { class: 'skm-cells' }, cells),
        h('span', { class: 'skm-avg', text: ch.children?.length ? fmtLevel(ch.level) : '' })));
    }
    const target = ctx.target();
    rows.push(h('div', { class: 'skm-key' }, ...[0, 1, 2, 3, 4, 5].map(l => h('span', { class: 'skm-k', title: LEVEL_NAMES[l] },
      h('i', { class: 'skm-sq ' + lvClass(l) }), String(l))),
      target ? h('span', { class: 'skm-target', text: t('target {n}', { n: target }) }) : null));
    box.replaceChildren(...rows);
  };
  draw();
  box.__redraw = draw;
  el.append(box);
  if (spec?.caption) el.append(ctx.md(spec.caption, 'viz-caption'));
});

// the skill maps drawn under root, again from the tree as it is now (after the app configured a new one)
export function refreshSkillmaps(root) {
  for (const b of root?.querySelectorAll?.('.skm') || []) b.__redraw?.();
}
