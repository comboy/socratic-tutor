// What the app offers a component on the server (components/README.md; decision 13 on feedback #256):
// the data home and a topic's files, read and written the app's way. A component requires the app
// through this file only, so this list is all it depends on, and a component moved to a repo of its
// own needs this one file (or one like it) from whatever app hosts it. Add to it sparingly: every
// name here is a promise to every component.
'use strict';
const path = require('path');
const S = require('./store');

module.exports = {
  // the data home (LEARN_HOME), and a component's own folder for downloads in it (gitignored: cache/)
  dataHome: () => S.ROOT,
  cacheDir: name => path.join(S.ROOT, 'cache', name),
  ensureHome: () => S.ensureHome(),
  ignoreLine: line => S.ignoreLine(line),
  // topics and their files
  listTopics: () => S.listTopics(),
  topicDir: slug => S.topicDir(slug),
  topicMeta: slug => S.loadTopicMeta(slug),
  findSkill: (meta, id) => S.findSkill(meta, id),
  glossary: slug => S.readGlossary(slug),
  readJSON: (file, dflt) => S.readJSON(file, dflt),
  writeJSON: (file, data) => S.writeJSON(file, data),
  // a component's ![caption](<scheme>:<ref>) lines in a text: [{ ref, caption, image, alone } | { broken }]
  embedsOf: (text, scheme) => require('../web/js/markup.js').embedsOf(text, scheme),
};
