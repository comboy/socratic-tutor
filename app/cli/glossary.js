// The glossary: terms and their pages, bold phrases that are no term yet, real names behind plain words.
'use strict';
const path = require('path');
const S = require('../store');
const { argv, flags, die, readStdin, list, topicOf, rel } = require('./common');

const commands = {};

commands.term = () => {
  const f = flags(argv, { topic: 'string', skill: 'string', short: 'string', full: 'string', aliases: 'string', parts: 'string', see: 'string', refs: 'string', size: 'string', body: 'string', n: 'string', native: 'string', roots: 'string', hook: 'string', local: 'string', context: 'bool', core: 'bool' });
  const sub = f._.shift();
  const topic = topicOf(f);
  const name = f._.join(' ');
  const lineFields = S.LINE_FIELDS.filter(k => f[k] != null);
  // the lines about its name on a term that exists: native, roots, hook, local (#291)
  const setLines = () => {
    const extra = ['short', 'body', 'full', 'skill', 'aliases', 'parts', 'see', 'refs', 'size'].filter(k => f[k] != null);
    if (extra.length) die(`"${name}": on a term that exists, only ${S.LINE_FIELDS.map(k => '--' + k).join(', ')}, --context and --core can be set; change ${extra.join(', ')} in ${topic}/glossary.md. Nothing was changed.`);
    let r; try { r = S.setTermFields(topic, name, f); } catch (e) { die(e.message); }
    console.log(`"${r.term}": ${[r.set.length && `set ${r.set.join(', ')}`, r.removed.length && `took out ${r.removed.join(', ')}`].filter(Boolean).join('; ') || 'nothing to change'}`);
    const C = require('../check'); for (const w of C.cardGivesAway(topic, { terms: [r.term] })) if (r.set.includes(w.field)) console.error('warning: ' + C.cardWarning(w));
  };
  if (sub === 'show') {
    const g = S.findTerm(S.readGlossary(topic), name);
    if (!g) die(`no term "${name}"`);
    console.log([`## ${g.term}`, g.full && `full: ${g.full}`, g.native && `native: ${g.native}`, g.roots && `roots: ${g.roots}`, g.hook && `hook: ${g.hook}`, g.local && `local: ${g.local}`, g.aliases.length && `aliases: ${g.aliases.join(', ')}`, g.skills.length && `skill: ${g.skills.join(', ')}`, g.role && `role: ${g.role}`,
      g.parts.length && `parts: ${g.parts.join(', ')}`, g.see.length && `see: ${g.see.join(', ')}`, g.refs.length && `refs: ${g.refs.join(', ')}`, g.short, g.body && '\n' + g.body].filter(Boolean).join('\n'));
    const pg = S.pageForTerm(g, S.readTermPages(topic));
    const st = require('../check').termStatuses(topic).find(x => x.term === g.term);
    if (st) console.log(`\nstatus: ${st.status === 'explained' ? (st.by ? `explained in ${st.by} (in bold)${st.n > 1 ? `, used in ${st.n} lesson messages` : ''}` : st.elsewhere && !st.page ? `taught in the course ${st.elsewhere} (it has its page there)${st.n ? `, used in ${st.n} lesson messages here` : ''}` : `explained on its page only, never in a lesson${st.n ? ` (used in ${st.n} lesson messages)` : ''}`)
      : st.status === 'mentioned' ? `mentioned, not explained: used in ${st.n} lesson message${st.n === 1 ? '' : 's'} since ${st.first}, none gave it in bold, no page${st.everyday ? ' (an everyday word)' : ''}`
      : 'not used in a lesson yet'}`);
    const star = S.starredTerms(topic).find(x => x.entry.term === g.term);
    if (star) console.log(`starred by the learner on ${star.at.slice(0, 10)}: a word they want to come back to (#259)`);
    console.log(pg ? `\npage: ${rel(path.join(S.termPagesDir(topic), pg.name + '.md'))} (updated ${pg.mtime.slice(0, 10)}, ${pg.text.length} chars)\n\n${pg.text}`
      : `\npage: none yet (write it as ${rel(S.termPagePath(topic, g.term))}; docs/formats.md, "terms/")`);
  } else if (sub === 'pages') {
    // which terms have a page, and the most-mentioned ones that don't (candidates for one)
    const G = S.readGlossary(topic), P = S.readTermPages(topic);
    const { termMatcher } = require('../../web/js/terms.js');
    const m = termMatcher(G), count = new Map(), last = new Map();
    const J = S.readJournal(topic), meta = S.metaIds(J);
    for (const e of J) if (e.role === 'tutor' && e.kind === 'message' && e.text && !meta.has(e.id))
      for (const term of new Set(m.find(e.text.replace(/```[\s\S]*?```|`[^`\n]*`/g, ' ')).map(x => x.entry.term))) { count.set(term, (count.get(term) || 0) + 1); last.set(term, e.ts); }
    const withP = G.map(g => ({ g, p: S.pageForTerm(g, P) })).filter(x => x.p);
    console.log(`${topic}: ${withP.length} term page(s) in ${rel(S.termPagesDir(topic))}/`);
    for (const { g, p } of withP) {
      const stale = last.get(g.term) && last.get(g.term) > p.mtime;
      console.log(`  ${g.term.padEnd(28)} ${p.name}.md  updated ${p.mtime.slice(0, 10)}${stale ? `  (mentioned since: last ${last.get(g.term).slice(0, 10)})` : ''}`);
    }
    const cand = G.filter(g => !S.pageForTerm(g, P) && count.get(g.term)).sort((a, b) => count.get(b.term) - count.get(a.term)).slice(0, Number(f.n) || 15);
    if (cand.length) console.log(`Most-mentioned terms without a page (messages): ${cand.map(g => `${g.term} (${count.get(g.term)})`).join(', ')}`);
  } else if (sub === 'add' && !f.short && lineFields.length && !f.context && !f.core && S.findTerm(S.readGlossary(topic), name)) {
    setLines();   // (a line for a term that is there already: no need to retype its definition)
  } else if (sub === 'add') {
    if (f.skill) for (const s of list(f.skill)) if (!S.findSkill(S.loadTopicMeta(topic), s)) die(`no skill ${s} in ${topic}`);
    const body = f.body === '-' ? readStdin() : f.body || '';
    // the body goes into glossary.md under the term's own "## name" heading: a heading in it starts a new
    // term there and breaks the file (a wiki pass piped a whole term page in, 2026-12-07)
    if (/^##\s/m.test(body)) die(`not added: the body has a heading line, and it goes into ${topic}/glossary.md, where "## …" starts another term. A term's own page is a file: write it as ${rel(S.termPagePath(topic, name))} (docs/protocol.md, Term pages), and keep --body to a few lines without headings.`);
    // every form is linked wherever it stands in a message, so an alias has to mean this term in any sentence
    for (const al of list(f.aliases)) if (require('../check').articleAlias(al)) die(`not added: the alias "${al}" begins with an article, and the UI would link every "${al}" to this term, whatever it means there (it happened: a protein's chain read as the respiratory chain). Give the fuller name as the alias, or leave it out.`);
    if (f.context && f.core) die('not added: --context or --core, not both');
    S.addTerm(topic, { term: name, short: f.short, body, full: f.full, native: f.native, roots: f.roots, hook: f.hook, local: f.local, skill: f.skill, role: f.context ? 'context' : null, aliases: list(f.aliases), parts: list(f.parts), see: list(f.see), refs: list(f.refs), size: f.size });
    const missing = list(f.parts).filter(p => !S.readGlossary(topic).some(g => [g.term, ...g.aliases].some(x => x.toLowerCase() === p.toLowerCase())));
    console.log(`added "${name}" to ${topic}/glossary.md${f.context ? ' as context (named for orientation, not to learn)' : ''}${missing.length ? ` (parts not in the glossary yet: ${missing.join(', ')})` : ''}`);
    // its card shows on hover inside an open question box that names it: one that says that box's rubric gives the answer away (#260)
    { const C = require('../check'); for (const w of C.cardGivesAway(topic, { terms: [name] })) console.error('warning: ' + C.cardWarning(w)); }
  } else if (sub === 'set') {
    if (name && lineFields.length && !(f.context && f.core)) { setLines(); if (!f.context && !f.core) return; }
    // core (to learn) or context (named so they can follow, not to learn): the learner's distinction (#245)
    if (!name || !!f.context === !!f.core) die('usage: term set [t] "name" --context | --core | --roots "…" --hook "…" --local "…" --native "…"');
    let r; try { r = S.setTermRole(topic, name, f.context ? 'context' : 'core'); } catch (e) { die(e.message); }
    console.log(r.was === r.role ? `"${r.term}" is already ${r.role}` : `"${r.term}" is now ${r.role === 'context' ? 'context: named for orientation, not to learn (the learner sees it marked so, without a level)' : 'core: to learn'}`);
  } else die('usage: term add|set|show|pages …');
};

// The real names a tutor hung on simplified wording ([the sensors](more:baroreceptors | …)), newest
// first: for the wiki job (a chapter's "proper names", a name used often enough to be a glossary
// term) and for a tutor who wants to use the same plain words for the same thing again.
commands.names = () => {
  const f = flags(argv, { topic: 'string', skill: 'string', last: 'string', json: 'bool' });
  const topic = topicOf(f, true);
  const forms = new Set(); for (const g of S.readGlossary(topic)) for (const x of [g.term, ...g.aliases]) forms.add(x.toLowerCase());
  const out = [];
  for (const e of S.readJournal(topic)) {
    if (e.role !== 'tutor' || !e.text || (f.skill && !(e.skills || [e.skill]).filter(Boolean).some(s => String(s) === f.skill || String(s).startsWith(f.skill + '.')))) continue;
    const text = e.text.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`/g, ' ');
    for (const m of text.matchAll(/\[([^\]\n]+)\]\(more:((?:[^()\n]|\([^()\n]*\))+)\)/g)) {
      const [name, detail] = require('../../web/js/markup.js').splitMore(m[2]);
      out.push({ id: e.id, skills: (e.skills || [e.skill]).filter(Boolean), said: m[1], name, detail, term: !!name && forms.has(name.replace(/[*_]/g, '').toLowerCase()) });
    }
  }
  out.reverse();
  const shown = f.last ? out.slice(0, Number(f.last) || 20) : out;
  if (f.json) { console.log(JSON.stringify(shown, null, 1)); return; }
  if (!out.length) { console.log(`${topic}: no [plain words](more:real name | detail) notes${f.skill ? ` in messages on ${f.skill}` : ''} yet (docs/formats.md, "More").`); return; }
  console.log(`${topic}: ${out.length} real name${out.length === 1 ? '' : 's'} and detail${out.length === 1 ? '' : 's'} behind simplified wording${shown.length < out.length ? ` (the newest ${shown.length})` : ''}, newest first. "(term)": the name is in the glossary.`);
  for (const n of shown) console.log(`  ${n.id}${n.skills.length ? ` [${n.skills.join(',')}]` : ''}  "${n.said}" = ${n.name ? n.name + (n.term ? ' (term)' : '') : '(no name given)'}${n.detail ? ': ' + n.detail : ''}`);
  const count = new Map(); for (const n of out) if (n.name && !n.term) { const k = n.name.replace(/[*_]/g, '').toLowerCase(); count.set(k, (count.get(k) || 0) + 1); }
  const often = [...count].filter(([, c]) => c >= 3).map(([k, c]) => `${k} (${c}×)`);
  if (often.length) console.log(`Named three times or more and not in the glossary (if the learner now meets it by name, it may be a term): ${often.join(' · ')}`);
};

// Bold phrases in recent tutor messages that name no glossary term or alias: terms the tutor
// introduced but forgot to add (app/check.js missingTerms). Read-only.
commands['terms-missing'] = () => {
  const f = flags(argv, { topic: 'string', last: 'string', all: 'bool' });
  const topic = topicOf(f, true);
  const last = f.all ? Infinity : Number(f.last) || 20;
  const r = require('../check').missingTerms(topic, { last });
  const span = f.all ? 'all tutor messages' : r.scanned === 1 ? 'the last tutor message' : `the last ${r.scanned} tutor messages`;
  if (!r.missing.length && !r.partial.length) { console.log(`${topic}: every bold phrase in ${span} is a glossary term or alias.`); return; }
  console.log(`${topic}: bold phrases in ${span} that are no glossary term or alias (newest first).
Add the real terms (\`bin/learn term add "name" --short "…"\`, \`--context\` for one named for orientation, not to learn; or --aliases on an existing one); ignore emphasis.`);
  const w = Math.min(32, Math.max(...r.missing.map(g => g.phrase.length), 8));
  for (const g of r.missing) console.log(`  ${g.phrase.padEnd(w)}  ${g.ids.slice(-3).join(', ')}${g.ids.length > 3 ? ` (+${g.ids.length - 3})` : ''}`);
  if (r.partial.length) console.log(`Contain a known term (add only if it's a term of its own): ${r.partial.map(g => `${g.phrase} (${g.has.join(', ')})`).join(' · ')}`);
};
commands.terms = () => { const f = flags(argv, { topic: 'string' }); console.log(S.readGlossary(topicOf(f, true)).map(g => g.term).join(', ')); };

module.exports = { commands };
