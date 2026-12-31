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
// t: marks a text the learner reads, so test/i18n.mjs holds the dictionaries to it; it returns the
// English, and system.js translates where it draws the list (ts(x.what); entries in web/i18n/pl/system.js). No import: node reads this file.
const t = s => s;
const view = (n, id, what) => ({ id: 'view:' + id, keys: [n], on: [{ key: n }], what });

export const SHORTCUTS = [
  { group: t('Anywhere'), note: t('when you are not typing in a box'), items: [
    { id: 'search', keys: ['/', 'Mod+K'], on: [{ key: '/' }, { key: 'k', mod: true }], what: t('Search terms, skills, the map and every message'), more: t('Mod+K also works while you type') },
    view('1', 'learn', t('Learn: the conversation')),
    view('2', 'map', t('Map: how the subject works')),
    view('3', 'tree', t('Tree: what builds on what')),
    view('4', 'wiki', t('Wiki: what you know, as articles')),
    view('5', 'notebook', t('Notebook: cheat sheet, progress, sessions, your learner model')),
    view('6', 'questions', t('Questions: yours, kept and asked along the way')),
    { id: 'answer', keys: ['a'], on: [{ key: 'a' }], what: t('Write an answer (opens the box if it is hidden)') },
    { id: 'ask', keys: ['q'], on: [{ key: 'q' }], what: t('Ask a question of your own (begins a ? line in the box; with two boxes, the Ask box)') },
    { id: 'thread', keys: ['t'], on: [{ key: 't' }], what: t('The other thread: the box answers its question (with tabs, it is shown)'), more: t('in the conversation, while two threads are open') },
    { id: 'dock', keys: [']', 'g'], on: [{ key: ']' }, { key: 'g' }], what: t('Show or hide the reference panel (glossary, pinned)') },
    { id: 'left', keys: ['['], on: [{ key: '[' }], what: t('Show or hide the skills sidebar') },
    { id: 'keys', keys: ['?'], on: [{ key: '?' }], what: t('This list'), more: t('? again or Esc closes it'), at: [['js/system.js', 'Escape']] },
  ] },
  { group: t('Writing'), note: t('in the box you write in'), items: [
    { keys: ['Mod+Enter'], what: t('Send'), more: t('for a child (config.json "audience"), only the button sends, unless config.json "childSendKey" allows the shortcut'), at: [['js/util.js', 'Enter']] },
    { keys: ['Esc'], what: t('Hide the box to read (a / q bring it back); closes an open popup first'), at: [['js/learn-asks.js', 'Escape'], ['js/learn-bar.js', 'Escape'], ['js/learn-composer.js', 'Escape']] },
    { keys: ['Tab'], what: t('Put in the glossary term that is suggested while you type'), at: [['js/complete.js', 'Tab']] },
    { keys: ['↑', '↓'], what: t('Choose among several suggested terms'), at: [['js/complete.js', 'ArrowDown'], ['js/complete.js', 'ArrowUp']] },
    { keys: ['Ctrl+Space'], what: t('Find term: search the glossary by what a term means'), more: t('there, Enter or Tab puts the term in and Esc goes back'), at: [['js/complete.js', ' '], ['js/complete.js', 'Enter'], ['js/complete.js', 'Escape']] },
  ] },
  { group: t('Search'), note: t('the overlay that / opens'), items: [
    { keys: ['↑', '↓'], what: t('Move through the results'), at: [['js/search.js', 'ArrowDown'], ['js/search.js', 'ArrowUp']] },
    { keys: ['Enter'], what: t('Open the result: its page, the map, or the message in the conversation; Back returns to where you were'), at: [['js/search.js', 'Enter']] },
    { keys: ['Shift+Enter'], what: t('Open the result in the side panel instead, and stay on the page') },
    { keys: ['Tab'], what: t('What to search: everything, the messages, what you wrote'), at: [['js/search.js', 'Tab']] },
    { keys: ['Esc'], what: t('Close'), at: [['js/search.js', 'Escape']] },
  ] },
  { group: t('Answers given on a picture or as an equation'), items: [
    { keys: ['→', '←', '↑', '↓'], what: t('Move your mark on the picture (Enter puts one; Shift: small steps)') },
    { keys: ['Mod+Enter'], what: t('Send the equation you are typing') },
  ] },
  { group: t('Drawings'), note: t('click the drawing first'), items: [
    { keys: ['→', '←'], what: t('Next step, step back'), at: [['viz/core.js', 'ArrowRight'], ['viz/core.js', 'ArrowLeft'], ['viz/residual.js', 'ArrowRight'], ['viz/residual.js', 'ArrowLeft'], ['viz/scene.js', 'ArrowRight'], ['viz/scene.js', 'ArrowLeft']] },
    { keys: ['Space'], what: t('Play or go on (a prepared visual)'), at: [['viz/scene.js', ' ']] },
  ] },
  { group: t('Lists and forms'), items: [
    { keys: ['Enter'], what: t('In a glossary filter: open the first match'), at: [['js/wiki.js', 'Enter'], ['js/panels.js', 'Enter']] },
    { keys: ['Enter'], what: t('On a map node reached with Tab: open it') },   // (a node is a link: Enter is the link's own, map.js)
    { keys: ['Enter'], what: t('Questions page, "a question of your own": keep it on the list'), at: [['js/questions.js', 'Enter']] },
    { keys: ['Mod+Enter'], what: t('Save or send what you wrote on the System page or on “Waiting on you”; start a new topic from its form'), at: [['js/util.js', 'Enter']] },
  ] },
  { group: t('Closing things'), items: [
    { keys: ['Esc'], what: t('Close a hover card, an enlarged picture or a popup (tutor status, “I’m away”, threads, a skill in the tree)'),
      at: [['js/rich.js', 'Escape'], ['js/tutor.js', 'Escape'], ['js/away.js', 'Escape'], ['js/tree.js', 'Escape']] },
    { keys: ['Esc'], what: t('In a narrow window (a phone): close the skills panel or the glossary that covers the screen'), at: [['js/app.js', 'Escape']] },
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
