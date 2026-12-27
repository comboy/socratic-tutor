// The components the UI loads (components/README.md; decision 13 on feedback #256): each one's
// web/index.js, which adds its words and its markup when it loads and says what it puts in the app
// (notebookTabs). One name per component; app/components.js is the server side's list.
//
// Each is loaded on its own (import()), and the app waits for them before it draws anything (app.js
// boot awaits `loaded`). One that fails to load (a file missing, an error in its code, a file a
// builder is halfway through while the UI reloads itself) is left out and said in the console, and
// the rest of the app runs: a static import took the whole UI down with it, the lesson included.
// The server side does the same (app/components.js).
const NAMES = ['body', 'molecules'];

export const COMPONENTS = [];
export const notebookTabs = [];
// where a component shows what a glossary term ('term', its entry) or a wiki page ('page', { name,
// title }) is about: [{ args (for go / hrefTo), icon, label, title, inside }], none for most
// (inside: it shows what the term is in or comes from, not the term's own thing)
export const placeLinks = (kind, x, topic, RO) => COMPONENTS.map(c => {
  try { return c.placeLink?.(kind, x, topic, RO); } catch (e) { console.error('a component’s placeLink:', e); return null; }
}).filter(Boolean);
export const loaded = Promise.all(NAMES.map(name => import(`../components/${name}/web/index.js`)
  .catch(e => { console.error(`the component ${name} did not load, left out: ${e?.message || e}`); return null; })))
  .then(mods => { for (const m of mods) if (m) { COMPONENTS.push(m); notebookTabs.push(...(m.notebookTabs || [])); } });
