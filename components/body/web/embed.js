// ![caption](body:<view>) in a lesson: the tutor shows the learner a view of the body (docs/formats.md,
// "The body in 3D"). Drawn in the message as a small card (the view's name, what it brings forward,
// in their colours) with a link that opens the Body tab at that view, not as the 3D picture itself:
// the model is ~18 MB and a million triangles, and each picture holds its own copy on the GPU (a
// browser allows about sixteen 3D pictures on a page, a phone fewer, and gives the memory back when
// it likes), so a conversation with a view every few messages would carry dozens. The Body tab
// loads it once, keeps it while the learner moves between views, and coming back to the
// conversation lands on the paragraph they left (learn.js, "keeping the reader's place"). The card
// has a fixed shape, so nothing moves when it is drawn.
import { registerEmbed, registerViz, h, icon, t, app, hrefTo, go, navLink, RO } from '../../../js/host.js';
import { resolveView, organById, SYSTEMS } from './anatomy.js';

registerEmbed('body');
registerViz('body', (el, spec) => {
  const ref = String(spec?.ref || ''), caption = String(spec?.caption || '');
  const links = app.topic?.anatomy, { view, problems } = resolveView(ref, links);
  el.classList.add('body-embed');
  el.dataset.view = ref;
  if (!view) { el.append(h('div', { class: 'body-embed-card muted' }, icon('body'), h('span', { text: t('A view of the body that is not here: ') + (problems[0]?.why || ref) }))); return; }
  // what it is about: what it brings forward, else what it shows (the skin, an outline, aside), as their swatches and names
  const ids = (view.hl.length ? view.hl : view.show).filter(id => !organById(id)?.context);
  const MAX = 6, color = id => { const o = organById(id); return o?.color || SYSTEMS.find(s => s.id === o?.system)?.color || '#999999'; };
  const chips = ids.slice(0, MAX).map(id => h('span', { class: 'body-embed-organ' }, h('span', { class: 'body-sw small', style: { background: color(id) } }), h('span', { text: t(organById(id)?.name || id) })));   // (the name in its own span: a flex item's spaces are trimmed)
  if (ids.length > MAX) chips.push(h('span', { class: 'muted small', text: t('+{n} more', { n: ids.length - MAX }) }));
  const name = caption || (view.own || !view.name ? view.name : t(view.name)) || t('A view of the body');
  const note = view.note ? (view.own ? view.note : t(view.note)) : '';
  // the Body tab is there for a topic with an anatomy.json, on the server (not in a read-only copy)
  const can = !RO && !!links;
  el.append(h('div', { class: 'body-embed-card' },
    h('span', { class: 'body-embed-ico' }, icon('body')),
    h('div', { class: 'body-embed-text' },
      h('div', { class: 'body-embed-name', title: name, text: name }),
      note && caption ? h('div', { class: 'body-embed-note muted small', title: note, text: note }) : null,
      h('div', { class: 'body-embed-organs' }, ...chips)),
    can ? navLink(hrefTo('notebook', 'body', ref), { class: 'btn btn-small body-embed-open', 'data-act': 'open-view', title: t('Opens the Body tab at this view; Back, or the Learn tab, brings you back here'), onclick: () => go('notebook', 'body', ref) }, icon('eye'), t('Look at it in 3D'))
      : h('span', { class: 'muted small body-embed-none', text: RO ? t('(the 3D body is not in this copy)') : t('(no 3D body for this topic yet)') })));
});
