// Polish. One file per part of the UI (web/i18n/pl/), keyed by the English string in the code, so
// a string and its translation are found with one search. Later files win on a shared key.
// Wording: the reader may be an adult or a child. Plain everyday Polish, informal "ty" (as Polish
// apps speak), short sentences, and no form that assumes the reader's gender ("Nie rozumiem", not
// "Zgubiłem się"). A new string in the code gets its entry here with it: test/i18n.mjs checks.
import shell from './pl/shell.js';
import app from './pl/app.js';
import learn from './pl/learn.js';
import answer from './pl/answer.js';
import panels from './pl/panels.js';
import wiki from './pl/wiki.js';
import system from './pl/system.js';

// (a component's words are in its own folder, components/<name>/web/i18n/, added by it: i18n.js addWords)
const parts = [shell, app, learn, answer, panels, wiki, system];
export default { ...Object.assign({}, ...parts), __patterns: parts.flatMap(p => p.__patterns || []) };
