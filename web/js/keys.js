// Every keyboard shortcut of the app, in one list. No imports and no DOM: the app shell binds the
// global ones from it (app.js), the `?` overlay and System → Shortcuts draw it (system.js), and
// the tests read it in node.
//
// The learner, 2026-12-01: "You did some keyboard shortcuts here, worth documenting them
// somewhere". They had been added one by one over weeks, each mentioned once in a tooltip or a
// placeholder. So that the list can't drift from the code again:
//  - a global shortcut is bound FROM this list: an entry with `id` and `on`; app.js has one
//    action per id (ACTIONS) and looks the pressed key up here. Add the entry and the action
//    together; the test fails when either is missing.
//  - a shortcut bound where it is used (the answer box, the search overlay, a drawing) names its
//    handler in `at`: [file under web/, the key as the handler compares it]. The test greps every
//    `e.key === '…'` / `ev.key === '…'` under web/js and web/viz and fails on one that no entry
//    names, and on an entry that names one that is gone. So: a new keydown handler gets a line
//    here, in the words the learner would look for.
//
// keys: what is shown, one <kbd> each; "Mod" is drawn as ⌘ on a Mac and Ctrl elsewhere.
// on:   { key, mod } as the keydown event has it; `mod` ones (⌘/Ctrl held) also work while typing.
const view = (n, id, what) => ({ id: 'view:' + id, keys: [n], on: [{ key: n }], what });

export const SHORTCUTS = [
  { group: 'Anywhere', note: 'when you are not typing in a box', items: [
    { id: 'search', keys: ['/', 'Mod+K'], on: [{ key: '/' }, { key: 'k', mod: true }], what: 'Search terms, skills, the map and every message', more: 'Mod+K also works while you type' },
    view('1', 'learn', 'Learn: the conversation'),
    view('2', 'map', 'Map: how the subject works'),
    view('3', 'tree', 'Tree: what builds on what'),
    view('4', 'wiki', 'Wiki: what you know, as articles'),
    view('5', 'notebook', 'Notebook: cheat sheet, progress, sessions, your learner model'),
    view('6', 'questions', 'Questions: yours, kept and asked along the way'),
    { id: 'answer', keys: ['a'], on: [{ key: 'a' }], what: 'Write an answer (opens the box if it is hidden)' },
    { id: 'ask', keys: ['q'], on: [{ key: 'q' }], what: 'Ask a question of your own (begins a ? line in the box; with two boxes, the Ask box)' },
    { id: 'thread', keys: ['t'], on: [{ key: 't' }], what: 'The other thread: the box answers its question (with tabs, it is shown)', more: 'in the conversation, while two threads are open' },
    { id: 'dock', keys: [']', 'g'], on: [{ key: ']' }, { key: 'g' }], what: 'Show or hide the reference panel (glossary, pinned)' },
    { id: 'left', keys: ['['], on: [{ key: '[' }], what: 'Show or hide the skills sidebar' },
    { id: 'keys', keys: ['?'], on: [{ key: '?' }], what: 'This list', more: '? again or Esc closes it', at: [['js/system.js', 'Escape']] },
  ] },
  { group: 'Writing', note: 'in the box you write in', items: [
    { keys: ['Mod+Enter'], what: 'Send', at: [['js/learn.js', 'Enter']] },
    { keys: ['Esc'], what: 'Hide the box to read (a / q bring it back); closes an open popup first', at: [['js/learn.js', 'Escape']] },
    { keys: ['Tab'], what: 'Put in the glossary term that is suggested while you type', at: [['js/complete.js', 'Tab']] },
    { keys: ['↑', '↓'], what: 'Choose among several suggested terms', at: [['js/complete.js', 'ArrowDown'], ['js/complete.js', 'ArrowUp']] },
    { keys: ['Ctrl+Space'], what: 'Find term: search the glossary by what a term means', more: 'there, Enter or Tab puts the term in and Esc goes back', at: [['js/complete.js', ' '], ['js/complete.js', 'Enter'], ['js/complete.js', 'Escape']] },
  ] },
  { group: 'Search', note: 'the overlay that / opens', items: [
    { keys: ['↑', '↓'], what: 'Move through the results', at: [['js/search.js', 'ArrowDown'], ['js/search.js', 'ArrowUp']] },
    { keys: ['Enter'], what: 'Open the result; a message is shown in the conversation', at: [['js/search.js', 'Enter']] },
    { keys: ['Shift+Enter'], what: 'Open a message in the side panel instead, and stay on the page' },
    { keys: ['Tab'], what: 'What to search: everything, the messages, what you wrote', at: [['js/search.js', 'Tab']] },
    { keys: ['Esc'], what: 'Close', at: [['js/search.js', 'Escape']] },
  ] },
  { group: 'Drawings', note: 'click the drawing first', items: [
    { keys: ['→', '←'], what: 'Next step, step back', at: [['viz/core.js', 'ArrowRight'], ['viz/core.js', 'ArrowLeft'], ['viz/residual.js', 'ArrowRight'], ['viz/residual.js', 'ArrowLeft'], ['viz/scene.js', 'ArrowRight'], ['viz/scene.js', 'ArrowLeft']] },
    { keys: ['Space'], what: 'Play or go on (a prepared visual)', at: [['viz/scene.js', ' ']] },
  ] },
  { group: 'Lists and forms', items: [
    { keys: ['Enter'], what: 'In a glossary filter: open the first match', at: [['js/wiki.js', 'Enter'], ['js/panels.js', 'Enter']] },
    { keys: ['Enter'], what: 'On a map node reached with Tab: open it', at: [['js/map.js', 'Enter']] },
    { keys: ['Enter'], what: 'Questions page, "a question of your own": keep it on the list', at: [['js/questions.js', 'Enter']] },
    { keys: ['Mod+Enter'], what: 'Save or send what you wrote on the System page; start a new topic from its form', at: [['js/tell.js', 'Enter'], ['js/newtopic.js', 'Enter']] },
  ] },
  { group: 'Closing things', items: [
    { keys: ['Esc'], what: 'Close a hover card, an enlarged picture or a popup (tutor status, “I’m away”, threads, a skill in the tree)',
      at: [['js/rich.js', 'Escape'], ['js/tutor.js', 'Escape'], ['js/away.js', 'Escape'], ['js/tree.js', 'Escape']] },
    { keys: ['Esc'], what: 'In a narrow window (a phone): close the skills panel or the glossary that covers the screen', at: [['js/app.js', 'Escape']] },
  ] },
];

export const globalShortcuts = () => SHORTCUTS.flatMap(g => g.items).filter(x => x.id);
// the global shortcut a keydown means, or null. `typing`: the focus is in a text box.
export function shortcutFor(e, typing) {
  const mod = !!(e.metaKey || e.ctrlKey);
  if (e.altKey) return null;
  for (const s of globalShortcuts()) for (const b of s.on) {
    if (b.key !== e.key || !!b.mod !== mod) continue;
    if (typing && !b.mod) return null;
    return s;
  }
  return null;
}
