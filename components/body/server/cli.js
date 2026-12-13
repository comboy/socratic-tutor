// `bin/learn anatomy …`: the body model, fetched once into the data home's cache, and per topic the
// organs its lessons have covered. Kept by the maintenance run, not the tutor (docs/jobs/maintain.md).
// cli: what bin/learn lends its commands (components/README.md): { flags, noStrayFlags, topicOf, die }.
'use strict';
const fs = require('fs');
const path = require('path');
const H = require('../../../app/host');
const A = require('./anatomy');

const USAGE = 'anatomy fetch [--from dir|url] [--force] · anatomy status [t] [--mark] [--json] · anatomy init [t] · anatomy organs · anatomy views [t]';

async function anatomy(argv, { flags, noStrayFlags, topicOf, die }) {
  const C = require('../web/anatomy.js');
  const spec = { topic: 'string', from: 'string', mark: 'bool', json: 'bool', force: 'bool' };
  const f = noStrayFlags(flags(argv, spec), spec, USAGE);
  const sub = f._.shift() || 'status';
  // the catalogue's organs a built model lacks: a source that failed in its fetch (Z-Anatomy's
  // download, say), or organs added to the catalogue since. Said by fetch and status, so it is not
  // left at one line in a long log; a fetch tries every source again.
  const lacking = m => (m ? C.ORGANS.filter(o => !(m.organs || []).some(x => x.id === o.id)).map(o => o.id) : []);
  const lacks = m => { const l = lacking(m); return l.length ? `the model lacks ${l.length} of the catalogue's organs (${l.join(', ')}): bin/learn anatomy fetch builds them in (its output says why a source failed)` : ''; };
  if (sub === 'fetch') {
    H.ensureHome(); H.ignoreLine('cache/');
    const r = await A.build({ from: f.from ? (/^https?:/.test(f.from) ? f.from.replace(/\/?$/, '/') : path.resolve(f.from)) : A.SOURCE, log: m => console.log(m), force: f.force });
    const m = A.model();
    console.log(`The Body tab of the Notebook shows it now (topics with an anatomy.json). Credit: ${(m?.credits || [A.CREDIT]).map(c => c.text).join('; ')}.`);
    if (lacks(m)) console.log(`Not complete: ${lacks(m)}.`);
    return r;
  }
  if (sub === 'organs') {
    for (const sys of C.SYSTEMS) console.log(`${sys.name} (${sys.id}):\n${C.ORGANS.filter(o => o.system === sys.id).map(o => `  ${o.id.padEnd(20)} ${o.name}${o.approx === 'z-anatomy' ? '  (from Z-Anatomy: approximate)' : o.approx ? '  (drawn here: approximate)' : ''}`).join('\n')}`);
    return;
  }
  // the views a lesson can show (![caption](body:<id>)): the topic's own, the ready-made ones, the systems
  if (sub === 'views') {
    const topic = topicOf(f);
    let links = null; try { links = H.readJSON(path.join(H.topicDir(topic), 'anatomy.json'), null); } catch (e) { die(`${topic}/anatomy.json: ${e.message}`); }
    const all = C.viewsOf(links), line = v => {
      const r = C.resolveView(v.id, links).view, bits = [];
      if (r.hl.length) bits.push('forward: ' + r.hl.join(', '));
      if (v.system) bits.push('everything of that system');
      else bits.push(`${r.show.length} organs${r.faint.length ? ` + ${r.faint.length} faint` : ''}`);
      if (r.from && r.from !== 'front') bits.push('from ' + r.from);
      if (r.cut) bits.push(r.cut + ' half cut away');
      return `  ${v.id.padEnd(16)} ${v.name}${v.skills?.length ? `  [skill ${[].concat(v.skills).join(', ')}]` : ''}  (${bits.join('; ')})`;
    };
    const own = all.filter(v => v.own);
    console.log(own.length ? `${topic}'s own (anatomy.json "views", kept by the maintenance run):\n${own.map(line).join('\n')}\n` : `${topic} has no views of its own${links ? '' : ' (and no anatomy.json: no Body tab, so no body: in its lessons; bin/learn anatomy init ' + topic + ')'}\n`);
    console.log(`ready-made:\n${C.VIEWS.map(line).join('\n')}\n\none system alone:\n${C.systemViews().map(line).join('\n')}`);
    console.log(`\nIn a lesson, on its own line: ![what to look at](body:heart-inside). An organ's id works too (body:liver: it in colour, its system pale),
and any view takes changes for once: body:heart-inside?hl=mitral-valve,aortic-valve&from=left · body:?show=kidneys,spine&faint=rib-cage&from=back
(show, faint, hl, frame, from: ${C.ANGLES.join('|')}|<yaw>,<pitch>, cut: ${C.CUTS.join('|')}). Organ ids: bin/learn anatomy organs.`);
    return;
  }
  if (sub === 'init') {
    const topic = topicOf(f, true);
    const links = A.init(topic);
    const n = Object.keys(links.skills).length;
    console.log(`wrote ${topic}/anatomy.json${n ? `, linking skills from the map: ${Object.entries(links.skills).map(([o, s]) => `${o} ${s.join(',')}`).join(' · ')}` : ''}\nThe Body tab shows for this topic now. Next: bin/learn anatomy status ${topic}`);
    return;
  }
  if (sub !== 'status') die(`anatomy: unknown ${sub} (fetch, status, init, organs, views)`);
  const m = A.model();
  const topics = f.topic || f._.length ? [topicOf(f, true)] : H.listTopics().filter(t => fs.existsSync(path.join(H.topicDir(t), 'anatomy.json')));
  const states = topics.map(t => A.topicState(t));
  if (f.mark) for (const st of states) A.mark(st.slug);
  if (f.json) { console.log(JSON.stringify({ model: m ? { built: m.built, organs: m.organs.length, bytes: m.bytes, lacking: lacking(m) } : null, topics: states.map(st => ({ topic: st.slug, has: st.has, covered: st.covered, fresh: st.fresh, unplaced: st.unplaced, problems: st.problems })) }, null, 1)); return; }
  console.log(m ? `model: ${m.organs.length} organs, ${(m.bytes / 1e6).toFixed(1)} MB, built ${m.built.slice(0, 10)} (${A.cacheDir()})` : `model: not fetched yet (bin/learn anatomy fetch: about 150 MB downloaded once, ${A.cacheDir()})`);
  if (lacks(m)) console.log(`  ${lacks(m)}`);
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
