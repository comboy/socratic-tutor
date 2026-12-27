// The body component in the browser: what it adds to the app (components/README.md), read by
// web/js/components.js. Its words and styles, its markup in messages (embed.js), and the Notebook's Body
// tab for a topic with an anatomy.json.
import { addWords, t } from '../../../js/host.js';
import { bodyTab, bodyRefresh } from './body.js';
import { places, placeOfTerm, placeOfTitle } from './find.js';
import './embed.js';   // ![caption](body:<view>) in messages
import pl from './i18n/pl.js';

addWords({ pl });
// its styles, next to it (import.meta.url: right at any address, a read-only copy's sub-path included)
document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: new URL('./body.css', import.meta.url).href }));

// a Notebook tab: id (its address: #/<topic>/notebook/<id>[/<arg>]), label and icon (icons.js), the tab
// it comes after, whether this topic has it, render(el, arg), and refresh(part) -> true when it
// updated itself in place for a change to the topic's file `part` (else the tab is drawn again)
export const notebookTabs = [{
  id: 'body', label: 'Body', icon: 'body', after: 'recaps',
  // the topics with an anatomy.json (bin/learn anatomy init: the maintenance run makes it for a topic
  // about the body), and not in a read-only copy (the model is not in it)
  shown: (topic, RO) => !RO && !!topic?.anatomy,
  render: bodyTab, refresh: bodyRefresh,
}];

// "Show on the body" where the app shows a glossary term or a wiki page (#305): the part it is about,
// worked out from the names and links that say which organs are covered (find.js), so a new term gets
// its link by itself. inside: a thing in that organ or made by it (a nephron, insulin): the link then
// names the organ. Nothing for a topic with no anatomy.json, or in a read-only copy (no Body tab there).
export function placeLink(kind, x, topic, RO) {
  if (RO || !topic?.anatomy || topic.anatomy.error) return null;
  const at = kind === 'term' ? placeOfTerm(x, topic.glossary, topic.anatomy, t)
    : kind === 'page' ? placeOfTitle(x.title, places(topic.glossary, topic.anatomy, t)) : null;
  return at && { args: ['notebook', 'body', at.ref], icon: 'body', inside: !!at.inside,
    label: at.inside ? t('On the body: {name}', { name: at.name }) : t('Show on the body'),
    title: t('Opens the 3D body at: {name}', { name: at.name }) };
}
