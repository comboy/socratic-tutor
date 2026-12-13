// The body component in the browser: what it adds to the app (components/README.md), read by
// web/js/components.js. Its words and styles, its markup in messages (embed.js), and the Notebook's Body
// tab for a topic with an anatomy.json.
import { addWords } from '../../../js/host.js';
import { bodyTab, bodyRefresh } from './body.js';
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
