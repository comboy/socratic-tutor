// What the app offers a component in the browser (components/README.md; decision 13 on feedback
// #256): the building blocks of the UI, the topic on screen and the ways to go somewhere. A
// component's browser files import the app through this file only, so this list is all they
// depend on, and a component moved to a repo of its own needs this one file (or one like it) from
// whatever app hosts it. Add to it sparingly: every name here is a promise to every component.
export { h, store, navLink, levelOf, skillById, lvChip } from './util.js';
export { app, go, hrefTo } from './app.js';   // app.topic: the topic on screen (its glossary, skills, and its component files: app.topic.anatomy)
export { icon } from './icons.js';
export { t, tn, addWords } from './i18n.js';
export { rich } from './rich.js';
export { nativeName } from './panels.js';
export { RO } from './readonly.js';           // a read-only copy (bin/learn readonly): no server behind the page
// a component's own markup in messages: ![caption](<scheme>:<ref>), claimed with registerEmbed(<scheme>) and
// drawn by registerViz(<scheme>, (el, { ref, caption }, ctx) => …) wherever messages and pages are drawn
export { registerEmbed } from './md.js';
export { register as registerViz } from '../viz/index.js';
// a way of its own to answer a question, [answer: <type>] in its block (answer.js; its other half: `answerForms` in component.js)
export { registerAnswerForm } from './answer.js';
