// What is drawn: the colours of recurring things, real images, visuals prepared ahead, the check of a drawing.
'use strict';
const fs = require('fs');
const S = require('../store');
const { argv, flags, die, readStdin, topicOf, legendLines } = require('./common');

const commands = {};

commands.legend = () => {
  const f = flags(argv, { topic: 'string', term: 'string' });
  const topic = topicOf(f);
  const [sub, key, color, ...label] = f._;
  if (sub === 'set') {
    if (!key || !color) die('usage: legend [t] set <key> <#color> "label" [--term name]');
    if (f.term && !S.readGlossary(topic).some(g => [g.term, ...g.aliases].some(x => x.toLowerCase() === f.term.toLowerCase()))) die(`no glossary term "${f.term}"`);
    const r = S.setLegend(topic, { key, color, label: label.join(' ').trim(), term: f.term });
    console.log(`${r.replaced ? 'updated' : 'added'} ${key} ${color} "${r.entry.label}" in ${topic}'s legend${r.clash ? `\nwarning: ${color} is also "${r.clash.label}" (${r.clash.key}); one colour should mean one thing` : ''}`);
  } else if (sub === 'rm') {
    if (!key) die('usage: legend [t] rm <key>');
    S.removeLegend(topic, key);
    console.log(`removed ${key} from ${topic}'s legend`);
  } else if (!sub) {
    const lines = legendLines(S.loadTopicMeta(topic));
    console.log(lines ? `${topic} legend (use {{text|key}} in prose, ctx.color(key) and ctx.legend([keys]) in drawings):\n${lines}` : `${topic}: no legend yet. Add one: bin/learn legend set <key> <#color> "label" [--term name]`);
  } else die('usage: legend [t] [set <key> <#color> "label" [--term name] | rm <key>]');
};

// Real images in the topic (app/media.js): download from Wikimedia Commons, or add a local file,
// into topics/<t>/media/ with author and licence; shown with ![caption](media:<file>).
commands.image = async () => {
  const f = flags(argv, { topic: 'string', name: 'string', width: 'string', author: 'string', license: 'string', source: 'string', n: 'string' });
  const M = require('../media');
  if (f._[0] === 'search') {
    const q = f._.slice(1).join(' ').trim();
    if (!q) die('usage: image search "words" [--n 8]');
    const hits = await M.search(q, Number(f.n) || 8);
    if (!hits.length) { console.log('(nothing found on Commons)'); return; }
    for (const x of hits) console.log(`${x.title}  ${x.width}×${x.height} ${String(x.mime || '').replace('image/', '')}  ${x.license || '?'} · ${x.author || '?'}${x.description ? `\n    ${x.description}` : ''}`);
    console.log('\nDownload one: bin/learn image "File:…"');
    return;
  }
  if (f._[0] === 'list') {
    f._.shift();
    const topic = topicOf(f, true);
    const idx = S.readMedia(topic);
    for (const [name, m] of Object.entries(idx)) console.log(`${name}  ${m.license} · ${m.author}  (${m.title})`);
    if (!Object.keys(idx).length) console.log('(no images yet)');
    return;
  }
  const topic = f._.length > 1 ? topicOf(f, true) : topicOf(f);
  const src = f._.join(' ').trim();
  if (!src) die('usage: image [t] <Commons file or URL | local file> [--name n] [--width 1280] · image search "words" · image list [t]');
  const local = fs.existsSync(src) && fs.statSync(src).isFile();
  if (local && (!f.author || !f.license)) die('a local file needs --author and --license (and --source if it has one)');
  const r = local ? M.addLocal(topic, src, { name: f.name, author: f.author, license: f.license, source: f.source })
    : await M.addCommons(topic, src, { name: f.name, width: Number(f.width) || 1280 });
  console.log(`saved ${topic}/media/${r.name}${r.width ? ` (${r.width}×${r.height})` : ''} · ${r.license} · ${r.author}
show it: ![caption](media:${r.name})${r.width > 600 ? `   (or media:${r.name}?w=420: drawn at most 420 px wide, so a diagram's labels come out near the text's size)` : ''}`);
};

// Prepared visuals (app/visuals.js, docs/visuals.md): drawings and animations made ahead of the
// lesson, kept in topics/<t>/visuals/, embedded with ![caption](visual:<name>?step=2).
commands.visuals = async () => {
  const f = flags(argv, { topic: 'string', skill: 'string', ref: 'string', reviewed: 'string', despite: 'string', width: 'string', narrow: 'string', with: 'list', live: 'string', mid: 'bool', all: 'bool', click: 'list', drag: 'list', 'no-earlier': 'bool' });
  await require('../visuals').cli(f, x => topicOf(x), die);
};

// Draw a message's viz blocks headless, measure what can be measured, save PNGs to look at
// (app/vizcheck.js). Made for right after `post`: in the background, then `post --corrects`.
commands['viz-check'] = async () => {
  const f = flags(argv, { topic: 'string', width: 'string', narrow: 'string', out: 'string' });
  await require('../vizcheck').cli(f, x => topicOf(x), readStdin);
};

module.exports = { commands };
