// `bin/learn anatomy …`: the body model, fetched once into the data home's cache, and per topic the
// organs its lessons have covered. Kept by the maintenance run, not the tutor (docs/jobs/maintain.md).
// cli: what bin/learn lends its commands (components/README.md): { flags, noStrayFlags, topicOf, die }.
'use strict';
const fs = require('fs');
const path = require('path');
const H = require('../../../app/host');
const A = require('./anatomy');

const USAGE = 'anatomy fetch [--from dir|url] [--force] · anatomy status [t] [--mark] [--json] · anatomy init [t] · anatomy organs';

async function anatomy(argv, { flags, noStrayFlags, topicOf, die }) {
  const C = require('../web/anatomy.js');
  const spec = { topic: 'string', from: 'string', mark: 'bool', json: 'bool', force: 'bool' };
  const f = noStrayFlags(flags(argv, spec), spec, USAGE);
  const sub = f._.shift() || 'status';
  if (sub === 'fetch') {
    H.ensureHome(); H.ignoreLine('cache/');
    const r = await A.build({ from: f.from ? (/^https?:/.test(f.from) ? f.from.replace(/\/?$/, '/') : path.resolve(f.from)) : A.SOURCE, log: m => console.log(m), force: f.force });
    console.log(`The Body tab of the Notebook shows it now (topics with an anatomy.json). Credit: ${A.CREDIT.text}.`);
    return r;
  }
  if (sub === 'organs') {
    for (const sys of C.SYSTEMS) console.log(`${sys.name} (${sys.id}):\n${C.ORGANS.filter(o => o.system === sys.id).map(o => `  ${o.id.padEnd(20)} ${o.name}${o.approx ? '  (drawn here: approximate)' : ''}`).join('\n')}`);
    return;
  }
  if (sub === 'init') {
    const topic = topicOf(f, true);
    const links = A.init(topic);
    const n = Object.keys(links.skills).length;
    console.log(`wrote ${topic}/anatomy.json${n ? `, linking skills from the map: ${Object.entries(links.skills).map(([o, s]) => `${o} ${s.join(',')}`).join(' · ')}` : ''}\nThe Body tab shows for this topic now. Next: bin/learn anatomy status ${topic}`);
    return;
  }
  if (sub !== 'status') die(`anatomy: unknown ${sub} (fetch, status, init, organs)`);
  const m = A.model();
  const topics = f.topic || f._.length ? [topicOf(f, true)] : H.listTopics().filter(t => fs.existsSync(path.join(H.topicDir(t), 'anatomy.json')));
  const states = topics.map(t => A.topicState(t));
  if (f.mark) for (const st of states) A.mark(st.slug);
  if (f.json) { console.log(JSON.stringify({ model: m ? { built: m.built, organs: m.organs.length, bytes: m.bytes } : null, topics: states.map(st => ({ topic: st.slug, has: st.has, covered: st.covered, fresh: st.fresh, unplaced: st.unplaced, problems: st.problems })) }, null, 1)); return; }
  console.log(m ? `model: ${m.organs.length} organs, ${(m.bytes / 1e6).toFixed(1)} MB, built ${m.built.slice(0, 10)} (${A.cacheDir()})` : `model: not fetched yet (bin/learn anatomy fetch: about 65 MB downloaded once, ${A.cacheDir()})`);
  if (!states.length) console.log('no topic has an anatomy.json yet (bin/learn anatomy init <topic>: its Body tab appears)');
  for (const st of states) {
    const name = id => C.organById(id)?.name || id;
    const why = id => { const c = st.cov[id]; return c.why === 'term' ? c.terms.map(e => e.term).join(', ') : c.why === 'related' ? 'via ' + c.related.map(e => e.term).join(', ') : 'skill ' + c.skills.filter(s => s.level >= 1).map(s => s.id).join(', '); };
    console.log(`\n${st.slug}${st.has ? '' : ' (no anatomy.json: no Body tab; bin/learn anatomy init ' + st.slug + ')'}: ${st.covered.length} of ${C.ORGANS.filter(o => !o.context).length} organs covered`);
    if (st.fresh.length) console.log(`  newly covered${f.mark ? ' (now marked seen)' : ' (mark them seen with --mark once checked)'}: ${st.fresh.map(id => `${name(id)} [${why(id)}]`).join(' · ')}`);
    console.log(`  covered: ${st.covered.map(id => `${id} [${why(id)}]`).join(' · ') || '(none)'}`);
    const not = C.ORGANS.filter(o => !o.context && !st.cov[o.id].covered).map(o => o.id);
    if (not.length) console.log(`  not yet: ${not.join(', ')}`);
    if (st.unplaced.length) console.log(`  terms that name a body part no organ links to (add to anatomy.json "terms" when one is the organ, or leave): ${st.unplaced.join(', ')}`);
    for (const p of st.problems) console.log(`  ✗ ${p}`);
  }
}

module.exports = { anatomy, USAGE };
