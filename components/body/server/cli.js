// `bin/learn anatomy …`: the body model, fetched once into the data home's cache, and per topic the
// organs its lessons have covered. Kept by the maintenance run, not the tutor (docs/jobs/maintain.md).
// cli: what bin/learn lends its commands (components/README.md): { flags, noStrayFlags, topicOf, die }.
'use strict';
const fs = require('fs');
const path = require('path');
const H = require('../../../app/host');
const A = require('./anatomy');

const USAGE = 'anatomy fetch [--from dir|url] [--body male|female] [--force] · anatomy status [t] [--mark] [--json] · anatomy init [t] · anatomy organs · anatomy views [t]';

async function anatomy(argv, { flags, noStrayFlags, topicOf, die }) {
  const C = require('../web/anatomy.js');
  const spec = { topic: 'string', from: 'string', mark: 'bool', json: 'bool', force: 'bool', body: 'string' };
  const f = noStrayFlags(flags(argv, spec), spec, USAGE);
  const sub = f._.shift() || 'status';
  // the catalogue's organs a built model lacks: a source that failed in its fetch (Z-Anatomy's
  // download, say), or organs added to the catalogue since. Said by fetch and status, so it is not
  // left at one line in a long log; a fetch tries every source again.
  // (each body against what its sources give: the male has no uterus, the female's stomach is fitted)
  const lacking = (m, body) => (m ? A.expected(body).filter(id => !(m.organs || []).some(x => x.id === id)) : []);
  const lacks = (m, body) => { const l = lacking(m, body); return l.length ? `the ${body} body lacks ${l.length} of the organs its sources give (${l.join(', ')}): bin/learn anatomy fetch builds them in (its output says why a source failed)` : ''; };
  if (sub === 'fetch') {
    H.ensureHome(); H.ignoreLine('cache/');
    if (f.body && !A.BODIES[f.body]) die(`anatomy fetch: --body ${f.body}? (male or female; without it, both)`);
    const r = await A.build({ from: f.from ? (/^https?:/.test(f.from) ? f.from.replace(/\/?$/, '/') : path.resolve(f.from)) : A.SOURCE, log: m => console.log(m), force: f.force, bodies: f.body ? [f.body] : ['male', 'female'] });
    for (const body of f.body ? [f.body] : ['male', 'female']) {
      const m = A.model(body);
      if (!m) { console.log(`No ${body} body${body === 'female' ? ' (its source could not be read: the output above says why)' : ''}.`); continue; }
      console.log(`The ${body} body: ${m.organs.length} organs. Credit: ${(m.credits || [A.CREDIT]).map(c => c.text).join('; ')}.`);
      if (lacks(m, body)) console.log(`Not complete: ${lacks(m, body)}.`);
    }
    console.log('The Body tab of the Notebook shows them now (topics with an anatomy.json).');
    return r;
  }
  if (sub === 'organs') {
    // (in which body, from what: the built models say, else what the catalogue expects)
    const ms = { male: A.model('male'), female: A.model('female') };
    const where = o => ['male', 'female'].map(b => { const e = ms[b]?.organs.find(x => x.id === o.id); return e ? `${b}: ${(e.src || []).join('+')}${e.approx ? ' ≈' : ''}` : null; }).filter(Boolean).join(' · ') || (o.sex ? `${o.sex} only` : '');
    for (const sys of C.SYSTEMS) console.log(`${sys.name} (${sys.id}):\n${C.ORGANS.filter(o => o.system === sys.id).map(o => `  ${o.id.padEnd(20)} ${o.name.padEnd(34)} ${where(o)}`).join('\n')}`);
    console.log('\n(≈ approximate: drawn here, or moved in from another model; the organ\'s card in the Body tab says how)');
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
    const anims = C.animsOf(links);
    if (anims.length) console.log(`${topic}'s animations (anatomy.json "animations"; in a lesson: ![…](body:<id>?step=n)):\n${anims.map(a => {
      const A = C.resolveView(a.id, links).view.anim;
      return `  ${a.id.padEnd(16)} ${a.name || ''}${a.skills?.length ? `  [skill ${[].concat(a.skills).join(', ')}]` : ''}  (${A.steps.length} steps${A.schematic ? ', schematic' : ''}: ${A.steps.map((s, i) => `${i + 1} ${s.title}`).join(' · ')})`;
    }).join('\n')}\n`);
    console.log(`ready-made:\n${C.VIEWS.map(line).join('\n')}\n\none system alone:\n${C.systemViews().map(line).join('\n')}`);
    console.log(`\nIn a lesson, on its own line: ![what to look at](body:heart-inside). An organ's id works too (body:liver: it in colour, its system pale),
and any view takes changes for once: body:heart-inside?hl=mitral-valve,aortic-valve&from=left · body:gut?hide=small-intestine,large-intestine · body:?show=kidneys,spine&faint=rib-cage&from=back
(show, faint, hl, hide, frame, from: ${C.ANGLES.join('|')}|<yaw>,<pitch>, cut: ${C.CUTS.join('|')}, body: male|female; a view of
the uterus or the prostate opens on the body that has it). Organ ids: bin/learn anatomy organs.`);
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
  const m = A.model(), fm = A.model('female');
  const topics = f.topic || f._.length ? [topicOf(f, true)] : H.listTopics().filter(t => fs.existsSync(path.join(H.topicDir(t), 'anatomy.json')));
  const states = topics.map(t => A.topicState(t));
  if (f.mark) for (const st of states) A.mark(st.slug);
  const brief = (x, body) => (x ? { built: x.built, organs: x.organs.length, bytes: x.bytes, lacking: lacking(x, body) } : null);
  if (f.json) { console.log(JSON.stringify({ model: brief(m, 'male'), female: brief(fm, 'female'), topics: states.map(st => ({ topic: st.slug, has: st.has, covered: st.covered, fresh: st.fresh, unplaced: st.unplaced, problems: st.problems })) }, null, 1)); return; }
  console.log(m ? `model: ${m.organs.length} organs, ${(m.bytes / 1e6).toFixed(1)} MB, built ${m.built.slice(0, 10)} (${A.cacheDir()})` : `model: not fetched yet (bin/learn anatomy fetch: about 200 MB downloaded once, ${A.cacheDir()})`);
  if (lacks(m, 'male')) console.log(`  ${lacks(m, 'male')}`);
  if (m) console.log(fm ? `female body: ${fm.organs.length} organs (${fm.organs.filter(o => o.approx).length} fitted from the male), ${(fm.bytes / 1e6).toFixed(1)} MB, built ${fm.built.slice(0, 10)}` : 'female body: not built yet (bin/learn anatomy fetch builds both)');
  if (fm && lacks(fm, 'female')) console.log(`  ${lacks(fm, 'female')}`);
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
