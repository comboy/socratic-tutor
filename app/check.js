// `bin/learn check [topic]`: validate a topic's files after editing them by hand.
// Catches what the UI would silently show wrong: bad JSON, unknown skill ids, broken
// msg:/term:/skill:/map:/wiki: links, media: images, map edges to missing nodes, glossary metadata typos,
// term pages (terms/<name>.md) that no term owns.
// linkChecker() is also used by `bin/learn post` to refuse broken links before they're posted.
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('./store');
const { passageOf, hasPassage, mathSpans, keyedCe, trustTex } = require('../web/js/markup.js');

const LINK = /\]\((msg|term|skill|map|wiki):([^)\n]+)\)/g;
const WIKI_PAGES = /^(home|cheatsheet|glossary|skills|tree|sessions|notes|you|questions|pages|page\/[a-z0-9-]+|session\/\d{4}-\d{2}-\d{2}|term\/.+|skill\/.+)$/;
const TEXT_KINDS = new Set(['message', 'answer', 'ask', 'action', 'start', 'meta']);

// -> fn(text) returning [{ type, id, error: bool, why }]. Reads the topic once.
function linkChecker(slug) {
  const meta = S.loadTopicMeta(slug);
  const skills = new Set(); S.walkSkills(meta.skills, s => skills.add(String(s.id)));
  for (const f of meta.foundations || []) if (f.id) skills.add(String(f.id));   // skill:linalg links to a foundation (the UI opens it in the tree)
  const forms = new Set(); for (const g of S.readGlossary(slug)) for (const f of [g.term, ...g.aliases]) forms.add(f.toLowerCase());
  let map = null; try { map = S.readJSON(path.join(S.topicDir(slug), 'map.json'), null); } catch {}
  const nodes = new Set((map?.nodes || []).map(n => n.id));
  const pageNames = new Set(S.readPages(slug).map(p => p.name));
  const J = S.readJournal(slug), byId = new Map(J.map(e => [e.id, e]));
  const days = new Set(J.map(e => e.id.split('.')[0]));
  const media = new Set(Object.keys(S.readMedia(slug)));
  const visuals = new Map(require('./visuals').list(slug).map(v => [v.name, v]));
  const components = require('./components').markup(slug);   // a component's own markup (the body's ![…](body:…))
  // (notes: also what a component says it will draw, for post to print)
  return (text, { notes = false } = {}) => {
    const out = [];
    // a `viz figure` draws a media file: it must be downloaded like a ![…](media:…) image
    for (const m of String(text || '').matchAll(/^ {0,3}(`{3,}|~{3,})[ \t]*viz[ \t]+figure\b[^\n]*\n([\s\S]*?)^ {0,3}\1[ \t]*$/gm)) {
      const f = (m[2].match(/\bsrc\s*:\s*(["'`])(.+?)\1/) || [])[2];
      if (f && !/^https?:/.test(f) && !media.has(f.replace(/^media:/, ''))) out.push({ type: 'media', id: f.replace(/^media:/, ''), why: 'viz figure src not in media/ (download it first: bin/learn image)', error: true });
    }
    // a link written as code (an example in the notes) is not a link
    text = String(text || '').replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`/g, ' ');
    out.push(...components(text).filter(p => notes || !p.note));
    for (const m of text.matchAll(/!\[[^\]\n]*\]\(media:([^)\s?#]+)[^)\s]*\)/g))
      if (!media.has(m[1])) out.push({ type: 'media', id: m[1], why: 'not in media/ (download it first: bin/learn image)', error: true });
    // a prepared visual: it must exist; one that isn't reviewed yet is said so, not refused
    for (const m of text.matchAll(/!\[[^\]\n]*\]\(visual:([^)\s?]*)[^)\s]*\)/g)) {
      const v = visuals.get(m[1]);
      if (!v) out.push({ type: 'visual', id: m[1], why: `no such prepared visual (have: ${[...visuals.keys()].join(', ') || 'none'}; bin/learn visuals)`, error: true });
      else if (v.status !== 'ready') out.push({ type: 'visual', id: m[1], why: `it is ${v.status}: ${v.status === 'draft' ? 'not rendered and reviewed yet' : 'no longer to be used'} (bin/learn visuals show ${m[1]})`, error: false });
    }
    for (const m of text.matchAll(LINK)) {
      const [, type, raw] = m;
      let id = raw.trim(); try { id = decodeURIComponent(id); } catch {}
      let why = null;
      const written = id;
      if (type === 'msg') {
        // msg:ID#table2-row3 names a block of the message; msg:#table one of the text the link stands in
        // (at the first #: a passage's words, msg:ID#"…", may hold another)
        let block = null;
        if (id.includes('#')) { block = id.slice(id.indexOf('#') + 1).trim(); id = id.slice(0, id.indexOf('#')).trim(); }
        const words = passageOf(block);
        // msg:<topic>/<id> is a message of another topic (the UI shows it with its topic's name and
        // opens that topic at it); a bare id is this topic's only: the UI looks for it nowhere else
        const xt = id.match(/^([a-z0-9][a-z0-9-]*)\/(.+)$/), other = xt && xt[1] !== slug ? xt[1] : null;
        if (xt) id = xt[2];
        if (other && !S.listTopics().includes(other)) { out.push({ type, id: written, why: `no topic "${other}" (topics: ${S.listTopics().join(', ')})`, error: true }); continue; }
        const e = !id ? null : other ? S.findEntry(`${other}/${id}`) : byId.get(id) || S.findEntry(`${slug}/${id}`), bm = block != null ? block.match(/^(table|fig)(\d*)(?:-row(\d+))?$/) : null;
        const tables = t => (String(t || '').replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ' ').match(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*$/gm) || []).filter(l => l.includes('|')).length;
        if (block != null && !bm && words == null) why = `"#${block}" names no block (use #table, #table2, #table-row3, #fig, #fig2, or #"words copied from it" for a passage)`;
        else if (!id && block == null) why = 'no such message';
        else if (id && !e && other) why = `no such message in ${other}`;
        else if (id && !e) { const t = S.listTopics().find(t => t !== slug && S.findEntry(`${t}/${id}`)); why = t ? `no such message in this topic; ${t} has one: if that is the one, write msg:${t}/${id}` : 'no such message'; }
        // a passage: its words must stand in one paragraph, list item or table cell, as the UI looks for them
        else if (words != null && !hasPassage(id ? e.text : text, words)) why = `the passage "${words}" is not in ${id || 'this text'} as written: copy the words from one paragraph, list item or table cell of it (\`bin/learn show ${id || '<id>'}\`); case, punctuation and **marks** don't count`;
        else if (bm && bm[1] === 'table' && tables(id ? e.text : text) < (+bm[2] || 1)) why = `${id || 'this text'} has ${tables(id ? e.text : text) || 'no'} table${tables(id ? e.text : text) === 1 ? '' : 's'}, the link wants table ${+bm[2] || 1}`;
        else if (!id) why = null;
        else if (!TEXT_KINDS.has(e.kind)) why = `${id} is a ${e.kind} entry, not a message${e.kind === 'grade' ? ` (it grades ${e.target})` : ''}`;
      } else if (type === 'term') { if (!forms.has(id.toLowerCase())) why = 'not in the glossary'; }
      else if (type === 'skill') { if (!skills.has(id)) why = 'no such skill'; }
      else if (type === 'map') { if (!nodes.has(id)) why = 'no such map node'; }
      else if (!WIKI_PAGES.test(id) || (id.startsWith('session/') && !days.has(id.slice(8))) || (id.startsWith('page/') && !pageNames.has(id.slice(5)))) why = 'no such wiki page';
      if (why) out.push({ type, id: type === 'msg' ? written : id, why, error: type === 'msg' || type === 'skill' });
    }
    return out;
  };
}

// Formulas KaTeX can't read: the learner would get their source in red. -> [{ tex, why }]
// Read by the UI's own KaTeX with its chemistry (web/vendor/katex, md.js KATEX_OPTS), run in a context of its own.
let KATEX = null;
function mathProblems(text) {
  const spans = mathSpans(text);
  if (!spans.length) return [];
  if (!KATEX) {
    const vm = require('vm'), box = vm.createContext({});
    box.self = box;
    for (const f of ['katex.min.js', 'mhchem.min.js']) vm.runInContext(fs.readFileSync(path.join(S.CODE, 'web', 'vendor', 'katex', f), 'utf8'), box, { filename: f });
    KATEX = box.katex;
  }
  const out = [];
  for (const { tex, display } of spans) {
    let refused = null;   // (a command the page doesn't let through: no error, but drawn as its source in red)
    try { KATEX.renderToString(keyedCe(tex), { displayMode: display, throwOnError: true, strict: false, trust: ctx => trustTex(ctx) || (refused = ctx.command, false), macros: { '\\k': '\\htmlData{k=#1}{#2}' } }); }
    catch (e) { out.push({ tex, why: String(e.message || e).replace(/^KaTeX parse error: /, '').normalize('NFD').replace(/\u0332/g, '') }); continue; }
    if (refused) out.push({ tex, why: `${refused} is not drawn here (a link is written in the text: [words](https://…))` });
  }
  return out;
}

// A coloured name whose braces the page can't pair: {{$\vec{r}$|arm}}. md.js reads the marks in one
// pass, leftmost first, and {{…|key}} holds no brace and no second bar: with a formula of one brace in
// it, the learner sees "{{" and "|arm}}" around it (#301). A link or a hover note inside comes out as
// its source or goes nowhere. (Bold, italics, code and a formula with no brace, $x_1$, are fine inside.)
// The same pass here, over what the page takes for code too (an example in `` `` round single backticks is
// drawn broken there, so refusing it is right): -> [{ text, why, fix }]
const MARKS = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)|(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|(?<!\\)\$[^\s$](?:[^$\n]*?[^\s$\\])?\$(?!\d)|\\\(.+?\\\))|\{\{([^{}|\n]+?)(?:\|([^{}\n]+?))?\}\}/g;
function brokenNames(text) {
  const out = [], kept = [];
  const left = String(text || '').replace(MARKS, (all, code, math, words, key) => {
    if (code) return ' ';
    if (words != null) {
      // (code in it is read as code, and a lone $ is money: both come out as text)
      const plain = words.replace(/`[^`]+`/g, ' '), link = /\[([^\]]*)\]\((?:term|msg|skill|map|wiki|tip|more):/.exec(plain);
      if (link) out.push({ text: all, why: 'a link or hover note inside a coloured name does not work', fix: `put the colour inside the link: [{{${link[1]}|${/^[\w.-]+$/.test(key || '') ? key : 'key'}}}](…)` });
      else if (/\\\(|\$\$/.test(plain) || (/\|/.test(key || '') && /\$/.test(key))) out.push({ text: all, why: /\\\(/.test(plain) ? 'a \\(…\\) formula in it comes out as plain text' : 'the formula in it is cut in two', fix: `colour the symbol in the formula: $\\k{${/([\w.-]+)$/.exec(key || '')?.[1] || 'key'}}{…}$` });
      else if (/\|/.test(key || '')) out.push({ text: all, why: `the page ends the words at the first bar: only "${words.trim()}" would show`, fix: 'a coloured name is {{words|key}}, with one bar' });
      return ' ';
    }
    return `\u0001${kept.push(math) - 1}\u0002`;
  });
  const whole = s => s.replace(/\u0001(\d+)\u0002/g, (_, i) => kept[i]);
  for (const [all, body] of left.matchAll(/\{\{((?:(?!\n\s*\n|\{\{)[\s\S])*?)\}\}/g)) {
    const [, words, key] = /^([\s\S]*)\|([^|]*)$/.exec(body) || [null, body, 'key'], only = /^\s*\u0001(\d+)\u0002\s*$/.exec(words), k = key.trim() || 'key';
    const tex = only && kept[only[1]].replace(/^(?:\$\$?|\\[[(])|(?:\$\$?|\\[\])])$/g, '');
    out.push({ text: whole(all), why: 'the learner would see its braces', fix: only ? /\\k\{/.test(tex) ? `the formula has its own keys, so without the braces around it: $${tex}$` : `the key goes inside the formula: $\\k{${k}}{${tex}}$`
      : /\u0001/.test(words) ? `colour the words and the symbol apart, on one key: {{the word|${k}}} $\\k{${k}}{symbol}$` : 'a coloured name is {{words|key}} on one line, with no brace or second bar in it' });
  }
  return out;
}

function checkTopic(slug) {
  const problems = [], warnings = [];
  const bad = (where, msg) => problems.push(`${where}: ${msg}`);
  const warn = (where, msg) => warnings.push(`${where}: ${msg}`);
  const dir = S.topicDir(slug), file = f => path.join(dir, f);

  let meta;
  try { meta = S.loadTopicMeta(slug); } catch (e) { bad('topic.json', e.message); return { problems, warnings }; }
  const skills = new Map();
  S.walkSkills(meta.skills, s => {
    if (skills.has(String(s.id))) bad('topic.json', `duplicate skill id ${s.id}`);
    skills.set(String(s.id), s);
    if (!s.children?.length && s.level != null && !(s.level >= 0 && s.level <= 5)) bad('topic.json', `skill ${s.id}: level ${s.level} not in 0..5`);
  });
  if (meta.focus && !skills.has(String(meta.focus))) bad('topic.json', `focus ${meta.focus} is not a skill`);
  const found = new Set();
  for (const f of meta.foundations || []) {
    if (!f.id || /^\d/.test(f.id)) bad('topic.json', `foundation id "${f.id}" must be a word (skill ids are numbers)`);
    if (skills.has(f.id) || found.has(f.id)) bad('topic.json', `foundation id ${f.id} is used twice`);
    found.add(f.id);
  }
  for (const s of skills.values()) for (const n of s.needs || []) {
    if (!skills.has(String(n)) && !found.has(n)) bad('topic.json', `skill ${s.id} needs "${n}": not a skill or foundation`);
    if (String(n) === String(s.id)) bad('topic.json', `skill ${s.id} needs itself`);
  }

  if (meta.round != null) {
    const r = meta.round, t = Number(meta.target) || 4;
    if (!Number.isInteger(Number(r?.level)) || r.level < 1 || r.level > t) bad('topic.json', `round: level must be a whole level from 1 to the target (${t}), is ${JSON.stringify(r?.level)} (bin/learn round)`);
    else if (r.n != null && !(Number.isInteger(r.n) && r.n >= 1)) bad('topic.json', `round: n must be the round's number (1, 2, …), is ${JSON.stringify(r.n)}`);
  }
  const glossary = S.readGlossary(slug);
  if (meta.legend != null && !Array.isArray(meta.legend)) bad('topic.json', 'legend must be a list of { key, color, label, term }');
  const lkeys = new Set(), lcolors = new Map();
  for (const x of Array.isArray(meta.legend) ? meta.legend : []) {
    if (!S.LEGEND_KEY.test(x?.key || '')) { bad('topic.json', `legend entry ${JSON.stringify(x)}: key must be a word (no spaces)`); continue; }
    if (lkeys.has(x.key)) bad('topic.json', `legend key ${x.key} is used twice`);
    lkeys.add(x.key);
    if (!S.COLOR.test(x.color || '')) bad('topic.json', `legend ${x.key}: bad colour "${x.color}" (a #hex colour, rgb(…), hsl(…) or var(--name); a bare word isn't taken since it let a key stand in for a colour: \`bin/learn legend set ${x.key} <#color> "label"\`)`);
    const c = String(x.color).toLowerCase();
    if (lcolors.has(c)) warn('topic.json', `legend: ${x.key} and ${lcolors.get(c)} share the colour ${x.color}; one colour should mean one thing`);
    lcolors.set(c, x.key);
  }
  const forms = new Map();   // lowercased form -> term
  for (const g of glossary) for (const f of [g.term, ...g.aliases]) {
    if (forms.has(f.toLowerCase()) && forms.get(f.toLowerCase()) !== g.term) warn('glossary.md', `"${f}" is used by both "${forms.get(f.toLowerCase())}" and "${g.term}"`);
    forms.set(f.toLowerCase(), g.term);
  }
  for (const x of Array.isArray(meta.legend) ? meta.legend : []) if (x?.term && !forms.has(String(x.term).toLowerCase())) warn('topic.json', `legend ${x.key}: term "${x.term}" is not in the glossary`);
  const lang = S.nativeLanguage(slug), nativeTail = lang ? new RegExp(`\\b${lang.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: [^.]+\\.?$`, 'i') : null;
  for (const g of glossary) {
    for (const al of g.aliases) if (articleAlias(al)) warn(`glossary "${g.term}"`, `alias "${al}" begins with an article: it links every "${al}" in any sense (drop it, or give the fuller name)`);
    // a short form of two terms' names (#278): every mention opens this one's card, whichever is meant
    // (an entry that has the form for its own chapters (aliases-in) is answered: there it opens that one)
    for (const al of g.aliases) if (isShortForm(al, g.term)) { const both = shortForBoth(glossary, al, g).filter(o => !scopesForm(o, al)); if (both.length) warn(`glossary "${g.term}"`, `alias "${al}" is short for ${both.map(o => `"${o.term}"`).join(', ')} too: every "${al}" opens "${g.term}"'s card, whichever is meant (drop it, keep it if the other sense never comes up alone, or give the other term the form for its own chapter: "aliases-in: <chapter>: ${al}")`); }
    for (const v of g.badScoped || []) warn(`glossary "${g.term}"`, `aliases-in: "${v}" is not "<chapter or skill …>: <form>, <form>", so it does nothing`);
    for (const x of g.scoped || []) {
      for (const c of x.in) if (!skills.has(c) && ![...skills.keys()].some(k => String(k).startsWith(c + '.'))) warn(`glossary "${g.term}"`, `aliases-in: "${c}" is no chapter or skill of this topic, so "${x.form}" links nowhere`);
      if ([g.term, ...g.aliases].some(f => f.toLowerCase() === x.form.toLowerCase())) warn(`glossary "${g.term}"`, `aliases-in: "${x.form}" is already a name of this term everywhere (term or aliases)`);
    }
    if (!g.short) bad(`glossary "${g.term}"`, 'no definition paragraph');
    if (nativeTail && !g.native && nativeTail.test(g.short)) warn(`glossary "${g.term}"`, `the definition ends with the name in ${lang}: move it to a "native:" line, so it is shown in its own style and found when typed`);
    if (g.roots && !parseRoots(g.roots).some(r => r.part)) warn(`glossary "${g.term}"`, `roots: "${g.roots}" has no "part = meaning" (angio = vessel; tensin = tension), so it groups with no other name`);
    for (const s of g.skills) if (!skills.has(s)) bad(`glossary "${g.term}"`, `unknown skill ${s}`);
    if (g.role && !S.TERM_ROLES.includes(g.role)) warn(`glossary "${g.term}"`, `role: "${g.role}" is neither core nor context, so it counts as core (\`bin/learn term set "${g.term}" --context|--core\`)`);
    for (const s of g.see) if (!forms.has(s.toLowerCase())) warn(`glossary "${g.term}"`, `see: "${s}" is not a term`);
    for (const s of g.parts) if (!forms.has(s.toLowerCase())) warn(`glossary "${g.term}"`, `parts: "${s}" is not a term`);
    // an unknown key ends the metadata block, so it silently becomes the definition
    const k = g.short.match(/^([a-z]+):\s/);
    if (k && !S.META_KEYS.has(k[1])) warn(`glossary "${g.term}"`, `"${k[1]}:" is not a metadata key (known: ${[...S.META_KEYS].join(', ')}), so it became the definition`);
  }

  let map = null;
  try { map = S.readJSON(file('map.json'), null); } catch (e) { bad('map.json', e.message); }
  const nodes = new Set((map?.nodes || []).map(n => n.id));
  if (map) {
    for (const n of map.nodes || []) {
      if (n.skill && !skills.has(String(n.skill))) bad(`map node ${n.id}`, `unknown skill ${n.skill}`);
      for (const t of n.terms || []) if (!forms.has(t.toLowerCase())) warn(`map node ${n.id}`, `term "${t}" is not in the glossary`);
    }
    for (const e of map.edges || []) for (const end of [e.from, e.to]) if (!nodes.has(end)) bad('map.json', `edge ${e.from} → ${e.to}: no node ${end}`);
  }
  // the components' files of the topic (app/components.js; the body's anatomy.json: a link that leads
  // nowhere is a warning, as the page still draws; JSON that doesn't parse is a problem)
  require('./components').check(slug, { bad, warn });
  try { S.readJSON(file('tags.json'), null); } catch (e) { bad('tags.json', e.message); }
  try { S.readJSON(file('wiki-read.json'), null); } catch (e) { bad('wiki-read.json', e.message); }   // (bin/learn wiki would read it as empty)
  try { S.readJSON(file('starred.json'), null); } catch (e) { bad('starred.json', e.message); }   // (the learner's stars would show nowhere)
  let notes = null;
  try { notes = S.readJSON(file('notes.json'), null); } catch (e) { bad('notes.json', e.message); }
  for (const n of notes?.items || []) {
    if (!S.NOTE_KINDS.includes(n.kind)) bad(`note ${n.id}`, `unknown kind ${n.kind}`);
    if (n.skill && !skills.has(String(n.skill)) && !found.has(String(n.skill))) warn(`note ${n.id}`, `unknown skill or foundation ${n.skill}`);
    // a question's building blocks: one that left the tree counts as missing for ever on the Questions page
    for (const id of n.needs || []) if (!skills.has(String(id)) && !found.has(String(id))) warn(`note ${n.id}`, `needs ${id}, which is not a skill or foundation (bin/learn note update ${n.id} --needs …)`);
    // a put-right note (store.js isPutRight): a message it names that isn't the tutor's can never be put right, so it would never close
    if (n.status === 'open') for (const id of n.corrects || []) { const e = S.findEntry(`${slug}/${id}`); if (!e || e.role !== 'tutor' || e.kind !== 'message') warn(`note ${n.id}`, `corrects ${id}, which is no message of the tutor's in this topic, so post --corrects can't close it (bin/learn note update ${n.id} --corrects =<ids>)`); }
  }

  try { for (const f of fs.readdirSync(file('pages'))) if (!(f.endsWith('.md') && S.PAGE_NAME.test(f.slice(0, -3)))) warn('pages/', `${f}: not shown (pages are <name>.md, name a-z 0-9 -)`); } catch {}
  const check = linkChecker(slug);
  const links = (where, text) => { for (const p of check(text)) (p.error ? bad : warn)(where, `broken link ${p.type}:${p.id} (${p.why})`); };
  for (const s of skills.values()) { links(`skill ${s.id} summary`, s.summary); links(`skill ${s.id} notes`, s.notes); }
  for (const g of glossary) links(`glossary "${g.term}"`, [g.short, g.body, ...NAME_FIELDS.map(k => g[k])].filter(Boolean).join('\n'));
  links('cheatsheet.md', S.readText(file('cheatsheet.md'), ''));
  links('cheatsheet-archive.md', S.readText(file('cheatsheet-archive.md'), ''));
  links('progress.md', S.readText(file('progress.md'), ''));
  for (const r of staleNoteRefs(slug)) warn('progress.md', `line ${r.line} mentions ${r.id}, closed ${r.closed || ''}${r.outcome ? ': ' + r.outcome.slice(0, 100) : ''} (update "Resume here" so a fresh tutor doesn't read it as still to do)`);
  for (const n of map?.nodes || []) links(`map node ${n.id}`, n.desc);
  for (const p of S.readPages(slug)) links(`pages/${p.name}.md`, p.text);
  // terms/<name>.md: one page per glossary term, named after the term or an alias (termSlug)
  try {
    for (const f of fs.readdirSync(file('terms'))) {
      const n = f.normalize('NFC');
      if (!(n.endsWith('.md') && S.TERM_PAGE.test(n.slice(0, -3)))) warn('terms/', `${f}: not shown (term pages are <name>.md, lower case, words joined by "-")`);
    }
  } catch {}
  const slugs = new Map(); for (const g of glossary) for (const f of [g.term, ...g.aliases]) if (!slugs.has(S.termSlug(f))) slugs.set(S.termSlug(f), g.term);
  const termPages = S.readTermPages(slug);
  const shown = new Map(glossary.map(g => [g.term, S.pageForTerm(g, termPages)]));   // the term's own name wins over an alias
  for (const p of termPages) {
    const owner = slugs.get(p.name);
    if (!owner) warn(`terms/${p.name}.md`, `no glossary term or alias is called that (expected terms/<termSlug(term)>.md, e.g. "KV cache" -> kv-cache.md), so it is not shown`);
    else if (shown.get(owner) !== p) warn(`terms/${p.name}.md`, `"${owner}" already has terms/${shown.get(owner).name}.md; only that one is shown`);
    links(`terms/${p.name}.md`, p.text);
    // the fog closes a term page (docs/formats.md); text appended after it during a lesson reads as
    // still unexplained, or contradicts what the fog says is coming (seven physics pages, 2026-12-06)
    // (splitFog nests blocks and skips code the way the renderer does; required here, not at the top: wikireview requires check)
    const { fog, out } = require('./wikireview').splitFog(p.text), lastFog = fog.length ? fog.at(-1).line : 0;
    if (lastFog && out.some(l => l.line > lastFog && /^(?!\s*:::)\s*\S/.test(l.text))) warn(`terms/${p.name}.md`, 'text after the :::fog block: the fog closes the page, so put what a lesson taught above it (and lift from the fog what it answered)');
  }
  // old messages can't be fixed any more, so broken links in them are only warnings
  for (const e of S.readJournal(slug)) if (e.role === 'tutor' && e.text) {
    for (const p of check(e.text)) warn(`message ${e.id}`, `broken link ${p.type}:${p.id} (${p.why})`);
    for (const p of vizProblems(e.text)) warn(`message ${e.id}`, `viz ${p.type} shows an error box (line ${p.line}): ${p.why}`);
  }
  return { problems, warnings };
}

// ---------------------------------------------------------------- progress.md vs notes.json
// progress.md is free text a tutor rewrites now and then; notes.json changes every lesson. A note id
// in progress.md that's already closed usually means "Resume here" went stale ("link not yet made
// (n8)" hours after it was made), and `resume` prints it first, so a fresh tutor would act on it.
// A mention that says so itself ("n9 closed", "n12 done") is fine, and so is another topic's note
// named with its slug. -> [{ id, line, text, closed, outcome }]
function staleNoteRefs(slug) {
  const prog = S.readText(path.join(S.topicDir(slug), 'progress.md'), '');
  if (!prog) return [];
  const byId = new Map(S.readNotes(slug).items.map(n => [n.id, n]));
  const refs = [], said = new Set();
  // another topic's note named by its slug ("human-body n68", "cells' n4", "cells:n4") isn't one of ours
  const others = S.listTopics().filter(t => t !== slug).map(t => t.replace(/-/g, '\\-'));
  const theirs = others.length ? new RegExp(`\\b(?:${others.join('|')})(?:'s?)?(?:\\s+notes?)?[\\s:]*$`, 'i') : null;
  // What follows the id says it is closed: in English or, since the bookkeeping is written in the
  // learner's language, in Polish ("n15 zamknięta", not "do zamknięcia"); and a wrapped line may put the word on the next one.
  // Not after a word that says it isn't yet ("n4 to be closed", "not done", "nie zamknięta", "ma być
  // zamknięta"): that is the stale mention itself. A mention that says closed hides every mention of
  // that id, so a wrong "closed" here silences the warning altogether.
  const saysClosed = /^[\s,;:)]*(?:(?!(?:not|never|be|nie|by\u0107|b\u0119dzie|zostanie)\s)[\p{L}\d]+\s+){0,2}(closed|done|resolved|fixed|zamkni\u0119t[aeyo]|zrobion[aeyo]|rozwi\u0105zan[aeyo])(?![\p{L}\d])/iu;
  // The next line continues this one only if it isn't an item, a heading or a label of its own:
  // in "Otwarte: n4, n7" over "Zamknięte: n1–n3", "Zamknięte" is about n1–n3, not n4 and n7.
  const continues = ln => !/^\s*(?:$|[-*+>#|]|\d+[.)]\s)/.test(ln) && !/^\s*[\p{L}\d]+(?:\s+[\p{L}\d]+)?\s*:/u.test(ln);
  const lines = prog.split('\n');
  lines.forEach((ln, i) => {
    const next = continues(lines[i + 1] || '') ? ' ' + lines[i + 1] : '';
    for (const m of ln.matchAll(/(?<![\w.\/-])(n\d+)(?![\w-])/g)) {
      if (theirs && theirs.test(ln.slice(0, m.index))) continue;
      if (saysClosed.test(ln.slice(m.index + m[1].length) + next)) said.add(m[1]);
      else refs.push({ id: m[1], line: i + 1, text: ln.trim() });
    }
  });
  const out = [];
  for (const r of refs) {
    const n = byId.get(r.id);
    if (!n || n.status !== 'done' || said.has(r.id) || out.some(o => o.id === r.id)) continue;
    out.push({ ...r, closed: n.closed || null, outcome: n.outcome || '' });
  }
  return out;
}

// ---------------------------------------------------------------- the hand-over files vs the lesson
// Two files go stale without a sound while a session runs for a day or more (#298): "Resume here"
// called a question open that had been answered hours before, and a topic's log.md stayed at its
// title through 94 entries. File times say how old progress.md is (`resume`, "Last written"), but not
// after a clone, nor once another agent has touched the file, and not what in it is wrong.
// Only a question it names AS open counts ("Open question `2026-01-08.12`", "OPEN a = 12-03.7",
// "**Open questions:** a: 26.21 (…). b: 26.27"): most ids in it are history ("taught in 12-01.11").
// -> [{ id, answer }] in the order named
function answeredCalledOpen(slug, { J } = {}) {
  const prog = S.readText(path.join(S.topicDir(slug), 'progress.md'), '');
  if (!/\b(?:open|pending)\b/i.test(prog)) return [];
  J = J || S.readJournal(slug);
  const Q = new Map(J.filter(e => e.role === 'tutor' && e.kind === 'message' && e.question).map(e => [e.id, null]));
  // what closed it: a grade naming it wins over the question the UI attached the answer to
  const graded = new Map(J.filter(e => e.kind === 'grade' && e.questionId && e.target).map(e => [e.target, e.questionId]));
  for (const e of J) if (e.role === 'user' && e.kind === 'answer') { const q = graded.get(e.id) || e.replyTo; if (Q.has(q)) Q.set(q, e.id); }
  const reopened = new Set(['a', 'b'].map(t => S.pendingQuestion(J, t)?.id));
  const ids = [...Q.keys()].reverse(), skills = new Set();
  S.walkSkills(S.loadTopicMeta(slug).skills, s => { skills.add(String(s.id)); });
  const ID = String.raw`[\x60*(]*((?:\d{4}-)?(?:\d\d-)?\d\d\.\d+)(?![\d.]*\d)`, out = [];
  const add = (short, para) => {
    if (skills.has(short)) return;   // "open: 10.3" is a skill
    const id = ids.find(x => x === short || x.endsWith('-' + short));   // the latest of that name
    // (the same paragraph may go on to say it was answered)
    if (!id || !Q.get(id) || reopened.has(id) || out.some(o => o.id === id) || new RegExp(`(?<![\\d.])${Q.get(id).slice(8).replace('.', '\\.')}(?!\\d)`).test(para)) return;
    out.push({ id, answer: Q.get(id) });
  };
  for (const para of prog.split(/\n\s*\n|\n(?=\s*[-*+] )/)) {
    const first = new RegExp(String.raw`\b(?:open|pending)\b(?:\s+(?:lesson\s+)?questions?)?(?:\s+in)?[\s:=*]*(?:(?:thread\s+)?[ab]\b[\s:=*]*)?${ID}`, 'gi');
    for (const m of para.matchAll(first)) add(m[1], para);
    if (/\bopen questions?\b/i.test(para)) for (const m of para.matchAll(new RegExp(String.raw`(?<![\w-])(?:thread\s+)?[ab]\s*[:=][\s*]*${ID}`, 'gi'))) add(m[1], para);
  }
  return out;
}
// The learner's messages on the days after log.md's last entry, when there are enough of them to be
// history nobody wrote down -> { since (its last date, or null: no entry at all), n } or null.
// (20: about an evening. The days are the entries' own ids: the log is dated the same way.)
const LOG_BEHIND = 20;
function logBehind(slug, { J } = {}) {
  const since = [...S.readText(path.join(S.topicDir(slug), 'log.md'), '').matchAll(/^#+ .*?(\d{4}-\d\d-\d\d)/gm)].map(m => m[1]).sort().pop() || null;
  J = J || S.readJournal(slug);
  const meta = S.metaIds(J), n = J.filter(e => e.role === 'user' && ['answer', 'ask'].includes(e.kind) && !e.imported && !meta.has(e.id) && (!since || e.id.slice(0, 10) > since)).length;
  return n >= LOG_BEHIND ? { since, n } : null;
}
// Both in a line, for `resume` and the hand-over steps; null when neither is behind.
function handoverBehind(slug, { J } = {}) {
  J = J || S.readJournal(slug);
  const open = answeredCalledOpen(slug, { J }), log = logBehind(slug, { J }), out = [];
  if (open.length) out.push(`"Resume here" calls ${open.slice(0, 3).map(o => `${o.id} open, answered in ${o.answer}`).join('; ')}${open.length > 3 ? ` (+${open.length - 3} more)` : ''}`);
  if (log) out.push(`log.md has no entry ${log.since ? `since ${log.since}` : 'yet'}, with ${log.n} learner messages ${log.since ? 'after it' : 'in the topic'} (\`bin/learn log "…"\`)`);
  return out.length ? out.join('. ') + '.' : null;
}

// ---------------------------------------------------------------- glossary coverage
// Bold phrases are how a tutor marks a new term, so a bold phrase that names no glossary term or
// alias is probably a term that was never added. Heuristic: 1–4 words, not a sentence or a label
// like "**Correct:**". Matching is the UI's own (web/js/terms.js), plurals and case included.
const { termMatcher, termStatus, termUse, parseRoots, NAME_FIELDS } = require('../web/js/terms.js');
const { plainNames } = require('../web/js/markup.js');
// first words of emphasis rather than of a term; words that make a phrase a clause; last words of
// a label ("**The error-rate answer:**")
const words = s => new Set(s.split(/\s+/));
const NOT_FIRST = words(`correct partial wrong right left yes no not nothing none everything something anything always never
  why how what when where which who whose without with careful note tip example recap question answer step steps numbers
  focus important key remember both each every all only also then so but and or if because first second third next last
  now here there this that these those it its they we you he she i your my our their one two three four five more less most
  least much many same different given known inside outside red blue green orange grey gray yellow purple black white`);
const CLAUSE = words(`the a an and or in into from across to on by with at as is are was were be been it they them we you can cannot
  does do did has have had will would should could gets get got makes make made goes go`);
const NOT_LAST = words(`answer answers question questions part point idea rule version picture case reason catch problem trick
  takeaway summary check test chart diagram`);
function boldPhrases(text) {
  // no code, maths or link targets (a tip's note is not where terms are introduced)
  const src = plainNames(String(text || '').replace(/```[\s\S]*?```|`[^`\n]*`|\$\$[\s\S]*?\$\$|\$[^$\n]*\$/g, ' ').replace(/\]\((?:[^()\n]|\([^()\n]*\))*\)/g, ']'));
  const out = [];
  for (const m of src.matchAll(/\*\*([^*\n]+?)\*\*|(?<![\w])__([^_\n]+?)__(?![\w])/g)) {
    const p = (m[1] || m[2]).replace(/[[\]{}|]/g, ' ').trim()
      .replace(/^["'“‘(]+|["'”’)]+$/g, '').replace(/[:,;.!?]+$/, '').trim().replace(/^(the|a|an)\s+/i, '');
    if (p.length < 2 || /[.,!?;:=<>$\\]/.test(p) || /^\d/.test(p) || !/\p{L}/u.test(p)) continue;
    const w = p.toLowerCase().split(/\s+/);
    if (w.length > 4 || NOT_FIRST.has(w[0]) || NOT_LAST.has(w.at(-1)) || w.slice(1).some(x => CLAUSE.has(x))) continue;
    if (w.length === 1 && /^[a-z]+(ed|ly)$/.test(p)) continue;   // "charged", "quickly": emphasis
    out.push(p);
  }
  return out;
}
// -> { missing: [{ phrase, ids, n }], partial: [{ phrase, ids, n, has: [terms] }], scanned }, most
// recent first. missing: names no term; partial: contains one ("whole nucleotide": "nucleotide").
// texts: [{ id, text }] to check instead of the last tutor messages (`post` checks the new one).
function missingTerms(slug, { last = 20, texts = null } = {}) {
  const m = termMatcher(S.readGlossary(slug));
  const J = texts ? null : S.readJournal(slug), meta = J && S.metaIds(J);
  const msgs = texts || J.filter(e => e.role === 'tutor' && e.kind === 'message' && e.text && !meta.has(e.id)).slice(-last);
  const groups = new Map();
  msgs.forEach((e, i) => {
    for (const p of boldPhrases(e.text)) {
      if (m.lookup(p)) continue;
      const k = p.toLowerCase().replace(/(?<=.{3})(e?s)$/, '');
      const g = groups.get(k) || groups.set(k, { phrase: p, ids: [], n: 0, at: 0, has: [...new Set(m.find(p).map(h => h.entry.term))] }).get(k);
      g.n++; g.at = i;
      if (e.id && !g.ids.includes(e.id)) g.ids.push(e.id);
    }
  });
  const all = [...groups.values()].sort((a, b) => b.at - a.at || a.phrase.localeCompare(b.phrase)).map(({ at, ...g }) => g);
  return { missing: all.filter(g => !g.has.length), partial: all.filter(g => g.has.length), scanned: msgs.length };
}

// Glossary terms a message presents in bold (being taught or recapped), with their page if they
// have one: `post` reminds the tutor to write or extend those pages right after replying.
function taughtTerms(slug, text) {
  const G = S.readGlossary(slug), m = termMatcher(G), pages = S.readTermPages(slug), seen = new Set(), out = [];
  for (const p of boldPhrases(text)) {
    const g = m.lookup(p);
    if (!g || seen.has(g.term)) continue;
    seen.add(g.term);
    const pg = S.pageForTerm(g, pages);
    out.push({ term: g.term, page: pg ? pg.name : null, path: pg ? path.join(S.termPagesDir(slug), pg.name + '.md') : S.termPagePath(slug, g.term) });
  }
  return out;
}

// ---------------------------------------------------------------- a question that points outside its box
// The learner answers with the question box above the answer box, read on its own, often after the
// message around it has scrolled away or another thread came between. A box that leans on
// something outside it gets "which one?" back instead of an answer: in one session six did ("which
// table?", "which rule in bold?", "this kind of … - which one?", "which two what two?",
// "repeat the question with the full context"; reviewer, 2026-12-01). Phrases that point at
// something, flagged only when the message doesn't hold that something: "the table" in a message
// with no table, "the rule" in one that never says "rule" outside the box. Measured on the 360
// question boxes of three real topics (2026-12-04): 10 flagged (2.8%), at least 5 of them answered
// with "which one?" or "I'm missing some info"; it catches three of that session's six and one more.
// Left out because they fired mostly on boxes that were clear: "above"/"below" (as often "above
// 145"), "as before",
// "earlier", and "the meal"-like references to the previous message (no way to tell from the words).
// -> [{ phrase, why }]
const TABLE_ROW = /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*\|/m;
const DRAWN = /^ {0,3}(`{3,}|~{3,})[ \t]*viz\b|!\[[^\]\n]*\]\((?:visual|media):/m;
function questionPointers(text) {
  const q = S.questionText(text);
  if (!q) return [];
  const src = String(text), at = src.search(/^:::question\b/m);
  const outside = (src.slice(0, at) + '\n' + src.slice(at).replace(/^:::question[^\n]*\n[\s\S]*?^:::\s*$/m, '')).toLowerCase();
  const box = plainNames(q.replace(/\]\((?:[^()\n]|\([^()\n]*\))*\)/g, ']'));
  const said = w => new RegExp(`\\b${w.replace(/(?<=.{3})(e?s)$/, '')}`, 'i').test(outside);
  const out = [], seen = new Set(), add = (phrase, why) => { const k = phrase.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push({ phrase, why }); } };
  for (const m of box.matchAll(/\b(?:the|this|that|these|those|your|my|our)\s+(tables?|maps?|charts?|graphs?|pictures?|drawings?|diagrams?|figures?|animations?|rules?|laws?|lists?|story|stories|examples?|analog(?:y|ies)|tricks?|experiments?|scenarios?)\b/gi)) {
    const n = m[1].toLowerCase();
    // "The rule: …" says it right here; "the rule you're using" is the learner's own
    const after = box.slice(m.index + m[0].length);
    if ((/^\s*:/.test(after) && /(^|[.!?:]\s+|\n)$/.test(box.slice(0, m.index))) || /^\s+(?:you|you're|you'd|you've)\b/i.test(after)) continue;
    if (/^table/.test(n)) { if (!TABLE_ROW.test(src)) add(m[0], 'this message has no table'); }
    else if (/^(map|chart|graph|picture|drawing|diagram|figure|animation)/.test(n)) { if (!DRAWN.test(src)) add(m[0], 'this message has no drawing or picture'); }
    else if (!said(n)) add(m[0], `"${n}" is not in this message outside the box`);
  }
  // "this kind of failure": the kind has to be named where the box can be read
  for (const m of box.matchAll(/\b(?:this|that|these|those|the same)\s+(?:kind|kinds|type|types|sort|sorts)\s+of\s+([\p{L}-]+)(?:\s+[\p{L}-]+)?/giu))
    if (!said(m[1]) && !new RegExp(`\\b${m[1].replace(/(?<=.{3})(e?s)$/, '')}`, 'i').test(box.slice(0, m.index))) add(m[0], `"${m[1]}" is not in this message outside the box`);
  for (const m of box.matchAll(/\b(as marked|as shown|as starred|as drawn|in bold)\b/gi)) add(m[0], 'what it marks is outside the box');
  // "Of the two, A and B": two of what? "each of the two helices" says
  const FN = words('of and or is are was were in on at to has have does do did which that goes go gets get will would could should can');
  for (const m of box.matchAll(/\b(?:of|between)\s+the\s+(two|three|four)\b(?:\s+([\p{L}][\p{L}-]*))?/giu)) {
    if (m[2] && !FN.has(m[2].toLowerCase())) continue;
    if (!new RegExp(`\\b(${m[1]}|both|pair)\\s+[\\p{L}]`, 'iu').test(box.slice(0, m.index))) add(m[0].replace(/\s+\S+$/, m[2] ? '' : '$&'), `${m[1]} of what: the box doesn't name them before this`);
  }
  // A box that opens by pointing back ("The same person, in the hours after…", "Keep the same
  // models", "That's why…", "With those two numbers:") was written as the next line of the message
  // and leans on it, or on the question before: "please provide full context in question… I still
  // don't know who's that person" (human-body, 2026-12-07; the person was in the previous
  // question). Only the opening words: "the same" further in mostly names its thing ("two people
  // eat the same lunch"). On the 575 boxes of four real topics (2026-12-07): 10 flagged, 9 of them
  // leaning on an earlier message (one was "Take the same amount of oil", clear on its own).
  const opening = box.replace(/^[\s*_>]*/, '').split(/(?<=[.?!:;])\s/)[0].split(/\s+/).slice(0, 6).join(' ');
  const back = opening.match(/^(?:(?:now|and|so|still|again|then)\b[\s,]+)?(?:(?:keep|take|for|in|with|back to|at)\s+)?(?:the same|same|this|that|these|those|he|she|they|it|his|her|their|its)\b(?!\s+(?:is|are|was|were)\b)(?:\s+[\p{L}'’-]+)?/iu);
  if (back) add(back[0], 'the box opens by pointing at something before it: say who or what again inside the box');
  return out;
}

// Auto-links a reader may take the wrong way: a short form of a term's name ("chain" for "electron
// transport chain", "polymerase" for "DNA polymerase") linked in a message that never gives a
// fuller name of that term. An everyday word in another sense gets the term's underline and card
// all the same, and the learner reads it as the term (a question about a protein's chain was read
// as one about the respiratory chain). Only lower-case forms: "Golgi" for "Golgi apparatus" has
// one sense. `post` lists the ones in a question, so the tutor sees what the learner will see.
// -> [{ text, term }]
const stemWord = w => w.toLowerCase().replace(/ies$/, 'y').replace(/s$/, '').replace(/e$/, '');
const formWords = f => String(f).trim().toLowerCase().replace(/^(the|an?)\s+/, '').split(/[\s\u2010\u2011-]+/).filter(Boolean).map(stemWord);
function isShortForm(form, term) {
  if (form !== form.toLowerCase()) return false;
  const a = formWords(form), t = new Set(formWords(term));
  return a.length > 0 && a.length < t.size && a.every(w => t.has(w));
}
// what the UI doesn't link: code, drawings, maths, link texts (web/js/rich.js SKIP)
const prose = t => String(t || '').replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, ' ').replace(/`[^`\n]*`|\$\$[\s\S]*?\$\$|\$[^$\n]*\$/g, ' ')
  .replace(/!?\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)/g, ' ');
function shortFormLinks(slug, text, skills = null) {
  const m = termMatcher(S.readGlossary(slug));
  // Only inside the question: that is where every word is weighed, and a wrong link there makes
  // the learner answer another question. In running prose short forms are everywhere and the
  // sentence around them carries the sense (measured on 150 real messages: 4 in 10 would be
  // listed, against 1 in 12 questions).
  const q = S.hasQuestion(text) ? S.questionText(text) : '';
  if (!q) return [];
  const ctx = { skills }, full = new Set(m.find(prose(text), ctx).filter(h => !isShortForm(h.form, h.entry.term)).map(h => h.entry.term));
  const out = [], seen = new Set();
  for (const h of m.find(prose(q), ctx)) {
    const k = h.entry.term + '|' + h.text.toLowerCase();
    if (full.has(h.entry.term) || seen.has(k)) continue;
    seen.add(k); out.push({ text: h.text, term: h.entry.term });
  }
  return out;
}
// A short form linked, in running prose, to a term of another chapter (#278): "type 2" is short
// for one term of a chapter on blood sugar, and in a chapter on the immune system it named an
// immune programme; the learner's card opened the other chapter's term there, twice in a day, and
// they then mixed the two up. Short forms in prose are everywhere (above), so only the ones that
// lean on the chapter for their sense: the term belongs to none of the message's chapters (--skill),
// the message never gives its full name, and this form never linked to that term in a message of
// this chapter before (once kept, it was seen; reworded, it is said again), or it is short for a
// term of this chapter as well (shortForBoth: "type 2" for two terms, the other one this chapter's),
// said every time, since the card is then the wrong one for sure. Measured on four real
// topics (1155 messages with skills, 2026-12-18): said on 1 message in 13, fewer as a chapter goes
// on; it caught that "type 2", and the "kick", "barrier", "origin", "fork" that took an everyday
// word to a term of another chapter. Against every alias linked across chapters: 1 message in 3.
// -> [{ text, term, skill }]
const chapterOf = s => String(s ?? '').split('.')[0];
function otherChapterLinks(slug, text, skills, { self = null } = {}) {
  const mine = new Set((skills || []).map(chapterOf).filter(Boolean));
  if (!mine.size || !text) return [];
  // (a form scoped to this chapter (aliases-in) already opens this chapter's term: terms.js)
  const G = S.readGlossary(slug), m = termMatcher(G), hits = m.find(prose(text), { skills });
  const full = new Set(hits.filter(h => !isShortForm(h.form, h.entry.term)).map(h => h.entry.term));
  const key = h => h.entry.term + '|' + h.form.toLowerCase();
  const cand = new Map(), out = [];
  for (const h of hits) if (isShortForm(h.form, h.entry.term) && !full.has(h.entry.term) && h.entry.skills?.length && !h.entry.skills.some(s => mine.has(chapterOf(s))) && !cand.has(key(h))) cand.set(key(h), h);
  // short for a term of this chapter too: said whatever came before
  for (const [k, h] of cand) {
    const here = shortForBoth(G, h.form, h.entry).find(o => o.skills?.some(s => mine.has(chapterOf(s))));
    if (here) { out.push({ text: h.text, term: h.entry.term, skill: h.entry.skills[0], also: here.term }); cand.delete(k); }
  }
  if (!cand.size) return out;
  // linked so before from this chapter: a message with one of its skills, the same form to the same term
  const first = [...new Set([...cand.values()].map(h => h.form.toLowerCase().split(/[\s\u2010\u2011-]+/)[0]))];
  for (const e of S.readJournal(slug)) {
    if (e.role !== 'tutor' || e.kind !== 'message' || !e.text || e.id === self || !(e.skills || []).some(s => mine.has(chapterOf(s)))) continue;
    const low = e.text.toLowerCase();
    if (!first.some(w => low.includes(w))) continue;
    for (const h of m.find(prose(e.text), { skills: e.skills })) cand.delete(key(h));
    if (!cand.size) return out;
  }
  return [...out, ...[...cand.values()].map(h => ({ text: h.text, term: h.entry.term, skill: h.entry.skills[0] }))];
}
// The other glossary entries a short form is short for as well ("type 2": two terms' names begin
// with it): linked, it opens one of them whatever is meant. -> [entry]
// (a word inside a hyphenated compound of the other name doesn't count: "head" is not short for
// "multi-head attention", where it only qualifies; "type 2" is short for "type 2 immunity")
const wholeWords = f => String(f).trim().toLowerCase().replace(/^(the|an?)\s+/, '').split(/\s+/).filter(Boolean).map(stemWord);
// does this entry have the form for some chapters of its own (aliases-in)?
const scopesForm = (entry, form) => (entry.scoped || []).some(x => x.form.toLowerCase() === String(form).toLowerCase());
function shortForBoth(G, form, entry) {
  const a = wholeWords(form);
  return G.filter(o => o !== entry && o.term !== entry.term && [o.term, ...(o.aliases || [])].some(f => f.toLowerCase() !== String(form).toLowerCase() && isShortForm(form, f)
    && (t => a.every(w => t.has(w)))(new Set(wholeWords(f)))));
}
// ---------------------------------------------------------------- words the lessons lean on, unnamed
// A word the tutor keeps using that is no glossary term: missingTerms only sees bold phrases, and
// a word used in passing is never bold. One substance's name stood in five messages and a question
// box of one session with no term, no card and no page, until the learner said so (2026-12-04).
// A word is listed when it is in `min` or more of the last `window` lesson messages, was in at most
// `before` messages before them (new to the topic: a word the topic has always used is either a
// term already or an everyday word of the subject), looks technical (not in common-words.txt, a
// list of everyday English), and stands outside every glossary term's name ("transport" in
// "electron transport chain" is that term's). Lower case only: a capital is a name, an acronym or a
// sentence start, and a word seen only so is skipped. Measured on two real topics (2026-12-04, 551
// posts): said by `post` (once a word, by the message that makes it three) on 37 posts (6.7%), 35 of
// its 39 words technical, with today's glossaries; counting every term as missing (the most it
// could have said before those terms were added) 18%. It would have named the substance above 18
// messages before the learner asked. Without common-words.txt it said something on most posts.
let common = null;
function commonWords() {
  if (common) return common;
  common = new Set();
  for (const ln of S.readText(path.join(__dirname, 'common-words.txt'), '').split('\n')) if (!/^\s*#/.test(ln)) for (const w of ln.trim().split(/\s+/)) if (w) common.add(w.toLowerCase());
  return common;
}
// an inflected form of a listed word: plurals, -ed, -ing, -er, -est, -ly, with the usual spellings
function isCommon(w) {
  const C = commonWords();
  if (C.has(w)) return true;
  // American spellings of the list's British ones: optimize, color, center
  const uk = w.replace(/iz(e|ed|es|ing|ation|ations)$/, 'is$1').replace(/or(s?)$/, 'our$1').replace(/ter(s?)$/, 'tre$1');
  if (uk !== w && isCommon(uk)) return true;
  const cand = [];
  for (const [re, subs] of [[/ies$/, ['y']], [/ied$/, ['y']], [/ier$/, ['y']], [/iest$/, ['y']], [/ily$/, ['y']], [/es$/, ['', 'e']], [/s$/, ['']], [/ed$/, ['', 'e']], [/ing$/, ['', 'e']], [/er$/, ['', 'e']], [/est$/, ['', 'e']], [/ly$/, ['', 'le']], [/ness$/, ['']], [/ment$/, ['']]]) {
    if (!re.test(w)) continue;
    const base = w.replace(re, '');
    for (const s of subs) { cand.push(base + s); if (/([b-df-hj-np-tv-z])\1$/.test(base)) cand.push(base.slice(0, -1) + s); }
  }
  return cand.some(c => c.length >= 3 && C.has(c));
}
const wordKey = w => w.replace(/(?<=.{3})ies$/, 'y').replace(/(?<=.{3}[^s])es$/, 'e').replace(/(?<=.{3}[^su'])s$/, '');
// prose a learner reads, without code, drawings, maths, link targets and glossary terms' names
function wordsOf(text, m) {
  let t = String(text || '').replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, ' ').replace(/`[^`\n]*`|\$\$[\s\S]*?\$\$|\$[^$\n]*\$/g, ' ')
    .replace(/\]\((?:[^()\n]|\([^()\n]*\))*\)/g, ']');
  t = plainNames(t);
  // a term's name, aliases and plurals are blanked (longest match wins, as in the UI)
  for (const h of m.find(t).sort((a, b) => b.index - a.index)) t = t.slice(0, h.index) + ' '.repeat(h.end - h.index) + t.slice(h.end);
  const out = new Map();   // key -> { word, lower: seen in lower case }
  for (const x of t.matchAll(/(?<![\p{L}\p{N}_'’-])(\p{L}[\p{Ll}]{4,})(?![\p{L}\p{N}_-])/gu)) {
    const raw = x[1], w = raw.toLowerCase(), k = wordKey(w);
    if (isCommon(w)) continue;
    const o = out.get(k) || out.set(k, { word: w, lower: false }).get(k);
    if (raw === w) o.lower = true;
  }
  return out;
}
const english = L => {
  let all = 0, everyday = 0;
  for (const e of L) for (const w of String(e.text).toLowerCase().match(/\p{L}{5,}/gu) || []) { all++; if (isCommon(w)) everyday++; }
  return !all || everyday / all >= 0.4;
};
// -> [{ word, n, ids }] most used first. J: the journal (without `text` when that is given: the
// message being posted, counted as the newest).
function recurringWords(slug, { J, text = null, window = 30, min = 3, before = 1 } = {}) {
  J ||= S.readJournal(slug);
  const m = termMatcher(S.readGlossary(slug)), meta = S.metaIds(J);
  const lessons = J.filter(e => e.role === 'tutor' && e.kind === 'message' && e.text && !meta.has(e.id) && !e.meta).map(e => ({ id: e.id, text: e.text }));
  if (text != null) lessons.push({ id: null, text });
  // (what "new to the topic" is measured against: the 400 lesson messages before the window, so a post stays fast as the topic grows)
  const win = lessons.slice(-window), old = lessons.slice(Math.max(0, lessons.length - window - 400), -window);
  if (old.length < window) return [];   // a young topic: every word is new to it, and its first lessons make the glossary anyway
  // the list is English: in lessons taught in another language every word would look technical.
  // Of the longer words of real English lessons 76-89% are on it; of a Polish or German text, none.
  if (!english(win)) return [];
  const seen = new Map();
  for (const e of win) for (const [k, o] of wordsOf(e.text, m)) {
    const s = seen.get(k) || seen.set(k, { word: o.word, n: 0, ids: [], lower: false }).get(k);
    s.n++; s.lower ||= o.lower; if (e.id) s.ids.push(e.id);
  }
  const cand = [...seen].filter(([, s]) => s.n >= min && s.lower);
  if (!cand.length) return [];
  const earlier = new Map(cand.map(([k]) => [k, 0]));
  for (const e of old) for (const k of wordsOf(e.text, m).keys()) if (earlier.has(k)) earlier.set(k, earlier.get(k) + 1);
  return cand.filter(([k]) => earlier.get(k) <= before).map(([, s]) => ({ word: s.word, n: s.n, ids: s.ids })).sort((a, b) => b.n - a.n || a.word.localeCompare(b.word));
}

// ---------------------------------------------------------------- terms used, never explained
// Each glossary term's status (web/js/terms.js termStatus: explained / mentioned / unused), for
// `resume`, `term show` and `post`. A term whose name is everyday English ("blood pressure",
// "stomach": every word of five letters or more on common-words.txt) is marked `everyday`: it is
// in the glossary for its card, and no one needs to be told it was never explained.
const lessonsOf = J => { const meta = S.metaIds(J); return J.filter(e => e.role === 'tutor' && e.kind === 'message' && e.text && !meta.has(e.id) && !e.meta); };
function everyday(g) {
  const w = String(g.term).split(/[\s\u2010\u2011-]+/);
  return g.term === g.term.toLowerCase() && w.some(x => x.length >= 5) && w.every(x => x.length < 5 || isCommon(x.toLowerCase()));
}
// -> [{ entry, term, status, by, page, n, first, boxes, everyday }] in glossary order
function termStatuses(slug, { J, G } = {}) {
  J ||= S.readJournal(slug); G ||= S.readGlossary(slug);
  const st = termStatus(G, lessonsOf(J), { pages: S.readTermPages(slug), elsewhere: S.explainedElsewhere(slug) });
  return G.map(g => ({ entry: g, term: g.term, ...st.get(g.term), everyday: everyday(g) }));
}
// The terms the question box of a message just posted leans on that no lesson ever explained: the
// box is read alone, and a word there that was never taught is a question the learner can't
// answer (method.md's checklist, point 1; human-body 2026-12-04: a box built on a gland the
// lessons had only named, and the learner asked for a mark on what was explained). Said once a
// term, by the first box it stands in; not when this message gives it in bold or uses it outside
// the box too (where it may be explaining it), nor for everyday words. Measured on three real
// topics (2026-12-04, 708 lesson messages), replayed message by message: said on 0-2% of posts
// with today's term pages, 3-9% if every page had been written only when it was last changed (an
// upper bound); it named the gland of that box, and three more terms the same session leaned on
// untaught. Counting a term's third message as well (as "words" does) said it on a fifth
// of posts: used-but-never-explained terms are listed by `resume` instead.
// msg: the posted message (in J). -> [{ term, n }] (n: the lesson messages that use it, this one included)
function unexplainedUse(slug, msg, { J } = {}) {
  J ||= S.readJournal(slug);
  const G = S.readGlossary(slug), lessons = lessonsOf(J), i = lessons.findIndex(e => e.id === msg.id);
  if (i < 0) return [];
  const before = termStatus(G, lessons.slice(0, i), { pages: S.readTermPages(slug), elsewhere: S.explainedElsewhere(slug) });
  const u = termUse(lessons[i].text, termMatcher(G), { skills: lessons[i].skills }), out = [];
  for (const g of u.box) {
    const s = before.get(g.term);
    if (s.status === 'explained' || s.boxes || u.bold.has(g) || u.outside.has(g) || everyday(g)) continue;
    out.push({ term: g.term, n: s.n + 1 });
  }
  return out;
}

// What a question's --expect rubric leans on that its own message only mentions: a term (in the
// glossary, or given in bold here and not yet in it) no earlier lesson explained, which this
// message has outside its box only in a table cell that is about something else (the term isn't
// the cell's opening words), or only in a folded part (method.md: never test what is only inside
// a fold). The bold there makes it look taught to unexplainedUse and to the tutor: in human-body
// (2026-12-10) fever's mechanism was a clause at the end of the macrophage row's cell, "**fever**"
// in bold, the question turned on it, and the learner answered "you didn't explain mechanics of
// fever properly, it was just mentioned" (no grade). A term that opens its cell (the row is about
// it, "| **baroreceptors**: nerve endings in… |") is taught by that row, and is not said. Replayed
// on the real journals (2026-12-11, 454 boxes with a rubric over two weeks, each with its glossary
// as committed before it): said once, on that box. Counting every table cell said it on 4 (the
// other three were rows about the term, answered or missed for other reasons), so the opening
// words are what separate a row's subject from a passing mention. Folded-only: never seen.
// -> [{ term, where: 'table' | 'fold' }]
const BOX_RE = /^:::question[^\n]*\n[\s\S]*?^:::\s*$/m;
const proseText = t => String(t || '').replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, ' ').replace(/`[^`\n]*`|\$\$[\s\S]*?\$\$|\$[^$\n]*\$/g, ' ')
  .replace(/\]\((?:[^()\n]|\([^()\n]*\))*\)/g, ']').replace(/\{\{([^{}|\n]+?)(?:\|[^{}\n]+?)?\}\}/g, '$1');
function mentionedOnly(slug, msg, { J } = {}) {
  if (!msg?.question || !msg.expect || msg.meta) return [];
  J ||= S.readJournal(slug);
  const lessons = lessonsOf(J), i = lessons.findIndex(e => e.id === msg.id);
  if (i < 0) return [];
  const G0 = S.readGlossary(slug), m0 = termMatcher(G0);
  // bold here and no term yet: post's glossary reminder asks for it, and the tutor counts it as taught
  const G = [...G0, ...[...new Set(boldPhrases(msg.text))].filter(p => !m0.lookup(p)).map(p => ({ term: p, aliases: [] }))], m = termMatcher(G);
  const prose = [], table = [], fold = [];
  let folded = 0;
  for (const ln of String(msg.text).replace(BOX_RE, ' ').split('\n')) {
    if (/^:::(?:nitty|details)\b/.test(ln)) { folded++; continue; }
    if (folded && /^:::\s*$/.test(ln)) { folded--; continue; }
    (folded ? fold : /^\s*\|/.test(ln) ? table : prose).push(ln);
  }
  const ctx = { skills: msg.skills }, has = t => new Set(m.find(proseText(t.join('\n')), ctx).map(h => h.entry));
  const inProse = has(prose), inTable = has(table), inFold = has(fold), bold = termUse(msg.text, m, ctx).bold;
  // the terms a table cell opens with: what its row is about
  const opens = new Set();
  for (const ln of table) {
    if (/^\s*\|?\s*:?-{3,}/.test(ln)) continue;
    for (const c of ln.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|')) for (const h of m.find(proseText(c).trim())) if (h.index <= 3) opens.add(h.entry);
  }
  const cand = [];
  for (const g of new Set(m.find(proseText(msg.expect)).map(h => h.entry))) {
    if (inProse.has(g) || (everyday(g) && !bold.has(g))) continue;
    if (inTable.has(g) && !opens.has(g)) cand.push({ g, where: 'table' });
    else if (!inTable.has(g) && inFold.has(g)) cand.push({ g, where: 'fold' });
  }
  if (!cand.length) return [];
  // (read only now: the lessons before, the slow part, for the few boxes that get this far)
  const before = termStatus(G, lessons.slice(0, i), { pages: S.readTermPages(slug), elsewhere: S.explainedElsewhere(slug) });
  return cand.filter(c => before.get(c.g.term)?.status !== 'explained').map(c => ({ term: c.g.term, where: c.where }));
}

// ---------------------------------------------------------------- names new to the topic, no card
// A name a lesson uses in passing, not in bold, gets no glossary reminder (missingTerms reads bold
// phrases only), so it has no card, no translation and nothing to look up: "lymphocyte, thymus,
// neutropenic fever and many other mentioned things should all be in glossary as soon as they're
// mentioned" (the learner, human-body 2026-12-10, having asked several times; #245), and "I have
// no clue what morphine is" under a box that named it for the first time (2026-12-11). `post`
// lists them with the bold ones. What counts: a word of the message's prose that no earlier lesson
// of the topic used, no glossary term's name holds, the learner never wrote, no other course has a
// page for, not everyday English (common-words.txt), seen in lower case (a capital is a name or a
// sentence start), and shaped like a technical name (the endings below: -itis, -cyte, -ase, -ine,
// -ogen, -us…). The shape is what makes it quiet enough: replayed on three real topics
// (2026-12-11, 887 lesson messages over two weeks, each with its glossary as committed before it),
// every new non-everyday word would have been listed on 58% of posts, a third of them "puddle",
// "frisbee", "seatbelt"; with the shape, 11% of posts (100), 136 words, most of them names a
// reader looks up (pancreatitis, amlodipine, testosterone, lymphocyte, thymus, morphine), 48 of
// them made terms later by hand, some everyday (famine, formula, stimulus). The glossary line
// was already said on 35% of posts for bold phrases; this adds it to 4% more.
// -> [word] in the order they stand
const NAME_SHAPE = /(?:itis|osis|ases?|cytes?|a?emia|ectomy|ology|plasm|blasts?|phages?|phils?|kines?|toxins?|statins?|sterone|olol|pril|sartan|azole|mycin|cillin|amines?|ines?|ones|oids?|ogens?|ides|iums?|ysis|ytes?|omas?|osomes?|ins|thalamus|cortex|ula|uli|ulus|ae|um|us)$/;
function newNames(slug, text, { J, msg = null } = {}) {
  J ||= S.readJournal(slug);
  const lessons = lessonsOf(J).filter(e => !msg || e.id !== msg.id);
  if (!english([...lessons.slice(-29), { text }])) return [];
  const m = termMatcher(S.readGlossary(slug)), cand = [...wordsOf(text, m)].filter(([, o]) => o.lower && NAME_SHAPE.test(o.word));
  if (!cand.length) return [];
  const bold = new Set(boldPhrases(text).flatMap(p => p.toLowerCase().match(/\p{L}{5,}/gu) || []).map(wordKey));
  const seen = new Set();
  for (const e of lessons) for (const w of String(e.text).toLowerCase().match(/\p{L}{5,}/gu) || []) seen.add(wordKey(w));
  for (const e of J) if (e.role === 'user' && e.text) for (const w of String(e.text).toLowerCase().match(/\p{L}{5,}/gu) || []) seen.add(wordKey(w));
  let elsewhere = new Map(); try { elsewhere = S.explainedElsewhere(slug); } catch {}
  return cand.filter(([k, o]) => !seen.has(k) && !bold.has(k) && !elsewhere.has(o.word)).map(([, o]) => o.word);
}

// ---------------------------------------------------------------- words a question box leans on
// A question box is read alone, and a word in it the learner doesn't have is a question they can't
// answer: "carbohydrate", an everyday science word, stood in a box with no glossary entry and was
// never given in bold, and the learner said it was never explained (#200). Neither list above
// caught it: it is no glossary term (termStatuses) and it was in fewer than three lessons
// (recurringWords). This one lists, for `resume`, the words of the last question boxes that are no
// glossary term, not everyday English (common-words.txt, and a common word with a prefix, a suffix
// or another common word joined to it: "overactive", "workable", "freshwater"), never given in bold
// in a lesson, never written by the learner, and not taught on a page of another of their courses.
// What it can't know is this learner's vocabulary: half of what it lists is everyday to most
// readers (a needle, an acorn), half is a subject's word the lessons took for granted (a proton,
// albumin). So it is a short list for the tutor to judge, not a note at each post: replayed on four
// real topics (2026-12-07, 568 boxes), a note at each post would have spoken under 27-50% of the
// boxes; the last 10 boxes of each gave 0-4 words (one topic none).
const PREFIX = /^(over|under|re|un|in|im|dis|mis|non|out|pre|post|self|multi|semi|sub|super|inter|counter)(?=.{4})/;
function everydayForm(w) {
  if (isCommon(w)) return true;
  const p = w.match(PREFIX); if (p && isCommon(w.slice(p[0].length))) return true;
  for (const [re, subs] of [[/(able|ible)$/, ['', 'e']], [/ists?$/, ['', 'e', 'y']], [/ness$/, ['']], [/less$/, ['']], [/ful$/, ['']]]) {
    if (!re.test(w)) continue;
    const b = w.replace(re, '');
    if (b.length >= 4 && subs.some(s => isCommon(b + s))) return true;
  }
  const tail = t => t.length >= 4 && (isCommon(t) || isCommon(t.replace(/ists?$/, 'e')));
  for (let i = 4; i <= w.length - 4; i++) if (isCommon(w.slice(0, i)) && tail(w.slice(i))) return true;
  return false;
}
const words5 = t => (String(t || '').toLowerCase().match(/\p{L}{5,}/gu) || []).map(wordKey);
// -> [{ word, id }] newest box first
function boxWords(slug, { J, boxes = 10 } = {}) {
  J ||= S.readJournal(slug);
  const lessons = lessonsOf(J);
  if (!english(lessons.slice(-30))) return [];
  const last = lessons.filter(e => S.hasQuestion(e.text)).slice(-boxes).reverse();
  if (!last.length) return [];
  const m = termMatcher(S.readGlossary(slug)), bold = new Set(), mine = new Set();
  for (const e of lessons) for (const b of String(e.text).matchAll(/\*\*([^*\n]+)\*\*/g)) for (const k of words5(b[1])) bold.add(k);
  for (const e of J) if (e.role === 'user' && e.text) for (const k of words5(e.text)) mine.add(k);
  let elsewhere = new Map(); try { elsewhere = S.explainedElsewhere(slug); } catch {}
  const out = new Map();
  for (const e of last) for (const [k, o] of wordsOf(S.questionText(e.text), m)) {
    if (out.has(k) || !o.lower || bold.has(k) || mine.has(k) || elsewhere.has(o.word) || everydayForm(o.word)) continue;
    out.set(k, { word: o.word, id: e.id });
  }
  return [...out.values()];
}

// An alias that begins with an article ("the chain") links that phrase wherever it stands, in any
// sense: the article makes it look specific and it is not.
// Lower case only: "A site", "A band" and "The Golgi" are names, and a capital in a form must be
// a capital in the text (terms.js), so they don't catch "a site".
const articleAlias = a => /^(the|an?)\s+\S/.test(String(a).trim());

// ```viz <type>``` blocks that would show an error box instead of a drawing: an unknown type, a
// spec that isn't a JS expression, a `viz js` body that doesn't parse (an unterminated string,
// `const d3 = …` when d3 is already a parameter). Parse only, nothing runs. -> [{ type, line, why }]
const vm = require('vm');
let vizTypes = null;
function knownVizTypes() {
  if (vizTypes) return vizTypes;
  vizTypes = new Set();
  const dir = path.join(S.CODE, 'web', 'viz');
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.js')))
    for (const m of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/^register\('([a-z0-9_-]+)'/gm)) vizTypes.add(m[1]);
  return vizTypes;
}
function vizProblems(text) {
  const out = [], src = String(text || '');
  for (const m of src.matchAll(/^ {0,3}(`{3,}|~{3,})[ \t]*viz[ \t]+([A-Za-z0-9_-]+)[^\n]*\n([\s\S]*?)^ {0,3}\1[ \t]*$/gm)) {
    const type = m[2].toLowerCase(), body = m[3].replace(/\n$/, ""), at = src.slice(0, m.index).split('\n').length;   // line of the fence
    if (!knownVizTypes().has(type)) { out.push({ type, line: at, why: `unknown viz type "${type}" (known: ${[...knownVizTypes()].join(', ')})` }); continue; }
    // the same wrappers the browser uses (web/js/rich.js, web/viz/core.js), so the same errors
    const code = type === 'js' ? `(function (el, ctx, d3) {\n${body}\n})` : `(function () { return (\n${body}\n) })`;
    try { new vm.Script(code, { filename: 'viz' }); } catch (e) {
      const ln = Number(((e.stack || '').match(/^viz:(\d+)/m) || [])[1]);
      let why = `${e.name}: ${e.message}`;
      if (/'(d3|el|ctx)' has already been declared/.test(e.message)) why += ' (el, ctx and d3 are already in scope in viz js: use them, don\'t declare them)';
      out.push({ type, line: ln ? at + ln - 1 : at, why });
    }
  }
  return out;
}

// ---------------------------------------------------------------- a question asked again
// A question box on an idea the learner already answered right, hours or days before: the tutor no
// longer had it in context (a new session, a handoff, a batch of reviews written from the skill
// tree), and the learner reads the repeat as being tested on what they showed ("move around a bit
// instead of repeating … N-th time"; "if … answered some question correctly, understanding the
// subject, don't ask him the same question 5 more times", #228). Reviews (`post --queue`) and
// choice questions (`--key`) are read too: in physics on 2026-12-09 a queued batch of tapped
// choices re-asked one idea after another (the space station a fourth time, the steam scald, the
// sunburn photon), and this check had left queued posts out as deliberate reviews. A review is
// for an idea not yet shown (docs/method.md "Once shown, it's known"). Left out: anything within 3
// hours of its answer (a re-ask after a miss is the method), and a box they got wrong or only
// partly right, or skipped (coming back to it is spaced review).
// Two ways to be the same question, each strict on its own:
// - the scene: the box's own words (a choice's options left out: they are mostly decoys) found in
//   an earlier box's words and its right option: 0.55 of their weight, 0.7 when the two are on
//   different skills, 3 words at least;
// - the idea: what the right answer turns on (the right option of a choice, else the --expect
//   rubric) found in an earlier box with its right option and rubric, on the same skill: 0.5, 3
//   words at least. This is what catches a new scene for an old idea (the sunburn photon asked
//   with a lamp, then with a fire; sound round a corner asked with a car, then with a doorway).
// - the old answer inside the new one: the earlier box's right option or rubric found in the new
//   box (all of it): 0.6 of its weight, 4 words at least, same skill, and the scene at least a
//   quarter the same. The idea score is measured against the new rubric, so a rubric written twice
//   as long hid a re-ask: human-body 2026-12-10.76 re-asked 12-07.88 (the transplanted heart that
//   still speeds up) at scene 0.30 and idea 0.20, with 0.67 of the old rubric in the new box (#254).
//   The scene quarter is what keeps out a new question that builds on the old answer as a step
//   (fasting glucose with no insulin, after "which hormone is high after dinner": 0.71 contained,
//   scene 0.20), which the method wants. Replayed on the real journals (2026-12-11, two weeks, 585
//   boxes): this way adds that one box and nothing else; without the scene quarter, at 0.5, it
//   added 8, of which 1 a re-ask.
// Weight: a word counts by how few of the topic's question boxes use it. On the real journals,
// each box as of its own time (2026-12-10): physics fires on 13 of 237 boxes (10 re-asks, 1 close
// call, 2 not: the same mechanism in another domain), human-body 27 of 233 (about 19, 5, 3),
// cell-biology 2 of 228, llms 0 of 26; never on the first box of a skill (57 such). Of 16 re-asks
// picked by hand it catches 14 (all five the learner's #228 points at), of 16 near misses (same
// subject, another idea) 1. In a sample of 20 queued boxes it let through, 1 or 2 re-asked an idea
// in another form (a mountain colder than the valley, after warm wind coming down one): words
// can't see every new dress for an old idea, so resume's "shown" lines are the other half.
const Q_STOP = new Set(`what which does when where would could should their there these those this that with from into than
  then they them have will about your more less most much many some each only just also very same other another both before
  after between because while doesnt isnt dont answer question explain think give make made take sure tell know first second
  three thing things like whats keep keeps still even happen happens instead without every correct partial wrong`.split(/\s+/));
const Q_ALIAS = { uv: 'ultraviolet', iss: 'station' };
const qWordsOf = t => new Set((String(t || '').replace(/\]\([^)]*\)/g, ' ').toLowerCase().match(/\p{L}{2,}/gu) || [])
  .map(w => Q_ALIAS[w] || w).filter(w => w.length >= 4 && !Q_STOP.has(w)).map(w => w.replace(/(ies|es|s)$/, '')).filter(w => w.length > 3 && !Q_STOP.has(w)));
// a question box in parts: its words without the options; with the right options; what the answer
// turns on (the right options, else the rubric); all of it
const OPTION = /^ {0,3}[-*+] \[[ xX]\][ \t]+\S/;
function boxParts(e) {
  const q = S.questionText(e.text) || '';
  const stem = q.split('\n').filter(l => !OPTION.test(l)).join('\n');
  const opts = e.answerKey?.length ? (S.CHOICE.choiceOf(e.text)?.options || []) : [];
  const key = (e.answerKey || []).map(l => opts.find(o => o.letter === l)?.text || '').join('\n');
  return { stem: qWordsOf(stem), scene: qWordsOf(`${stem}\n${key}`), idea: qWordsOf(e.answerKey?.length ? key : e.expect || ''), full: qWordsOf(`${stem}\n${key}\n${e.expect || ''}`) };
}
// -> { id, ts, answer, verdict, score, shared, how, text, others: [{ id, ts, verdict }] }: the
//    closest earlier box the learner answered (others: the rest that match, in journal order), or null
function repeatedQuestion(slug, msg, { J } = {}) {
  if (!msg?.question) return null;
  J = J || S.readJournal(slug);
  // answered: a written answer or a tapped choice (a button such as skip or "just tell me" isn't
  // one), and not missed: coming back days later to a question they got wrong is the spaced review
  const answered = new Map(), grade = new Map();
  for (const e of J) if (e.role === 'user' && e.kind === 'answer' && e.replyTo && !answered.has(e.replyTo)) answered.set(e.replyTo, e);
  for (const g of S.finalGrades(J)) if (g.questionId) grade.set(g.questionId, g);
  const boxes = J.filter(e => e.role === 'tutor' && e.kind === 'message' && e.question && e.id !== msg.id).map(e => ({ e, p: boxParts(e) }));
  const mine = boxParts(msg), df = new Map();
  for (const ws of [...boxes.map(b => b.p.scene), mine.stem]) for (const w of ws) df.set(w, (df.get(w) || 0) + 1);
  const n = boxes.length + 1, idf = w => Math.log((n + 1) / ((df.get(w) || 0) + 1)), mass = ws => ws.reduce((a, w) => a + idf(w), 0);
  const stemMass = mass([...mine.stem]) || 1, ideaMass = mass([...mine.idea]) || 1, skills = (msg.skills || []).map(String);
  const at = Date.parse(msg.ts || new Date().toISOString());
  let hits = [];
  for (const { e, p } of boxes) {
    // 3 hours from their answer, not from the box: a late answer's follow-up is the method (a re-ask after a miss)
    // ("I don't know", the app's button or the question's own option, showed nothing: with no --key
    // it waits ungraded for the tutor, and until then it read as answered, #224)
    // A miss (wrong, partial, I don't know) is kept as evidence: once shown, it's known only until a
    // later check misses it (a same-day pass, then a cold miss days later: asking it again is the
    // review, feedback #262). A pass counts from 3 hours after it.
    const a = answered.get(e.id), g = grade.get(e.id);
    if (!a || msg.replyTo === a.id) continue;
    const miss = a.idk === true || (Array.isArray(a.choice) && a.choice.includes(S.CHOICE.choiceOf(e.text)?.idk)) || (g && g.verdict !== 'correct');
    if (!miss && !(at - Date.parse(a.ts) >= 3 * 3600e3)) continue;
    const theirs = new Set([...(e.skills || []), ...(g?.skill ? [g.skill] : [])].map(String));
    const same = !theirs.size || !skills.length || skills.some(s => theirs.has(s));
    // a neighbouring skill of the same chapter: one idea is often filed under either (one scene,
    // passed under one skill, asked again two days later under its neighbour; the learner: "the
    // repeated question that was 20 times over", feedback #284). Its idea is matched too, with a
    // higher bar, since a chapter's skills share more words than one skill's questions. On the four
    // real topics (2026-12-23) this added 3 matches, all true repeats.
    const near = !same && skills.some(s => [...theirs].some(t => s.split('.')[0] === t.split('.')[0]));
    const scene = [...mine.stem].filter(w => p.scene.has(w)), idea = same || near ? [...mine.idea].filter(w => p.full.has(w)) : [];
    const back = same || near ? [...p.idea].filter(w => mine.full.has(w)) : [];
    const sScene = mass(scene) / stemMass, sIdea = mass(idea) / ideaMass, sBack = mass(back) / (mass([...p.idea]) || 1);
    const over = [scene.length >= 3 ? sScene - (same ? 0.55 : 0.7) : -1, idea.length >= 3 ? sIdea - (same ? 0.5 : 0.6) : -1, back.length >= 4 && sScene >= 0.25 ? sBack - (same ? 0.6 : 0.7) : -1];
    if (Math.max(...over) < 0) continue;
    const k = over.indexOf(Math.max(...over)), how = ['scene', 'idea', 'idea'][k];
    hits.push({ id: e.id, ts: e.ts || '', answer: a.id, answeredAt: a.ts || '', miss: !!miss, verdict: g?.verdict || null, score: [sScene, sIdea, sBack][k], over: Math.max(...over), by: ['scene', 'idea', 'contain'][k],
      shared: [scene, idea, back][k], how, text: S.questionText(e.text) });
  }
  // only the passes after the newest miss of the same idea: the latest evidence decides
  const lastMiss = hits.filter(h => h.miss).reduce((t, h) => (h.answeredAt > t ? h.answeredAt : t), '');
  hits = hits.filter(h => !h.miss && h.answeredAt > lastMiss).map(({ miss, answeredAt, ...h }) => h);
  if (!hits.length) return null;
  const best = hits.reduce((x, y) => (y.over > x.over ? y : x));
  return { ...best, others: hits.filter(h => h !== best).map(h => ({ id: h.id, ts: h.ts, verdict: h.verdict })) };
}

// ---------------------------------------------------------------- a reply that answers another open box
// With two threads, a reply in one can answer the question box open in the other: the learner
// asks in b for stories of each antibody at work, and the stories give away the IgA question
// waiting in a; asks in b about why self-fitting T cells don't attack, and the answer is a's
// CTLA-4 question (human-body 2026-12-21.5 and .26; both boxes then withdrawn, the check of what
// they kept lost for the day; feedback #286). The rubric (--expect) says what the answer turns
// on: its "Core:" part when it has one, else all of it, less the sentences on what a partial or a
// wrong answer looks like, and less the words of the box itself (any message on the same subject
// shares those). Those words found in the reply, each weighted by how few of the topic's lesson
// messages use it: 0.45 of their weight, 3 words at least. The boxes read: the other thread's open
// question and its review on screen or held, and a review held in this thread (not on screen yet:
// nobody sees it as the question this reply answers). The question open in this thread itself
// is left out: a reply under it, a hint or a follow-up, is the tutor's own call.
// Replayed on the real journals (2026-12-23; every lesson message posted with two threads open,
// 1144 in three topics, against the boxes open at that moment; a withdrawal posted in the 5
// minutes before the reply counted as not yet made): 4 flagged, all in human-body: the two
// above (0.55, 0.60), 12-21.24 (0.50: the same CTLA-4 box, partly given away one message
// earlier, which nobody noticed then), and 12-08.26 (0.48: a recap table in a that says a high
// cord cut leaves only adrenaline lost, the answer of a review held in b). The next below were
// 0.44 (the same recap's box again, 12-08.50) and 0.40 (no giveaway: four everyday words of
// another box, "time, through, look, cold"). -> [{ id, track, unseen, score, shared, text }], the strongest first
function rubricCore(expect) {
  let r = String(expect || '');
  const m = r.match(/\bcore:\s*([\s\S]*)/i);
  if (m) r = m[1];
  return r.split(/(?<=[.!?])\s+/).filter(x => !/\b(partial|wrong)\b/i.test(x)).join(' ');
}
const FENCE = /^ {0,3}(`{3,}|~{3,})[\s\S]*?^ {0,3}\1[ \t]*$/gm;
function givesAwayOpen(slug, msg, { J } = {}) {
  if (!msg?.text || msg.meta) return [];
  J = J || S.readJournal(slug);
  // the journal as it was before this post (its grade, if any, went in just before it)
  const at = J.findIndex(e => e.id === msg.id);
  if (at >= 0) J = J.slice(0, at);
  if (!S.tracksState(J).open) return [];
  const qs = S.queueState(J), mine = S.trackOf(msg), seen = new Set(), open = [];
  for (const q of [S.pendingQuestion(J, 'a'), S.pendingQuestion(J, 'b'), ...qs.open, ...qs.held]) {
    if (!q?.expect || seen.has(q.id)) continue;
    seen.add(q.id);
    const unseen = qs.held.some(h => h.id === q.id);
    if (S.trackOf(q) !== mine || unseen) open.push({ q, unseen });
  }
  if (!open.length) return [];
  const lessons = J.filter(e => e.role === 'tutor' && e.kind === 'message' && e.text), df = new Map();
  for (const e of lessons) for (const w of qWordsOf(e.text)) df.set(w, (df.get(w) || 0) + 1);
  const n = lessons.length + 1, idf = w => Math.log((n + 1) / ((df.get(w) || 0) + 1)), mass = ws => ws.reduce((a, w) => a + idf(w), 0);
  // what the learner reads as the answer: the prose, not a drawing's code nor this message's own box
  const body = qWordsOf(String(msg.text).replace(FENCE, ' ').replace(/^:::question\b[\s\S]*?^:::[ \t]*$/gm, ' '));
  const out = [];
  for (const { q, unseen } of open) {
    const stem = qWordsOf(S.questionText(q.text) || '');
    const idea = [...qWordsOf(rubricCore(q.expect))].filter(w => !stem.has(w));
    const shared = idea.filter(w => body.has(w));
    if (idea.length < 3 || shared.length < 3) continue;
    const score = mass(shared) / (mass(idea) || 1);
    if (score >= 0.45) out.push({ id: q.id, track: S.trackOf(q), unseen, score, shared, text: S.questionText(q.text) || '' });
  }
  return out.sort((x, y) => y.score - x.score);
}

// ---------------------------------------------------------------- places never shown on a picture
// A part of the body (or of anything with a layout) explained only in words isn't placed: the
// brainstem was a bold glossary term with a gloss ("the controller at the base of the brain"),
// used in some 20 lessons over a week, and the learner had "absolute zero clue where the brainstem
// is" until a picture (human-body 2026-12-07.134-.136; feedback #205). The word lists `resume`
// prints count a bold term as given, so they can't see this. Here: glossary terms whose card says
// they are a place ("A small region…", "A gland in the neck…"), used in at least `min` lesson
// messages, none of which carries a picture, a prepared visual or a drawing. On the four real
// topics (2026-12-07): 42 such terms, 3 never shown (hypothalamus 5 lessons, pituitary gland 8,
// thyroid gland 13), all real places a reader can't locate from the words. -> [{ term, n }]
const PLACE_KIND = /^(?:an?|the)\s+(?:(?:small|tiny|thin|large|big|long|short|hollow|thick|muscular|narrow|wide|main|lowest|lower|upper|outer|inner|central|deep|bony|soft|paired|pea-sized|walnut-sized)[\s,-]+){0,3}(?:region|area|part|gland|organ|lobe|nerve|stalk|bone|muscle|artery|vein|vessel|chamber|valve|tube|duct|cavity|sac|layer|membrane|fold|sheet|canal|space|cord|ring|node|band|bundle|tract|patch|pouch|bag|pit|groove|knot|sinus|plexus|ganglion|structure|compartment)\b/i;
const PICTURED = /!\[[^\]\n]*\]\((?:visual|media):|^ {0,3}(`{3,}|~{3,})[ \t]*viz\b/m;
function unplacedTerms(slug, { J, G, min = 4 } = {}) {
  G = G || S.readGlossary(slug);
  const lessons = (J || S.readJournal(slug)).filter(e => e.role === 'tutor' && e.text);
  const out = [];
  for (const g of G) {
    if (!PLACE_KIND.test(g.short || '')) continue;
    const names = [g.term, ...(g.aliases || [])].filter(Boolean).map(n => String(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const re = new RegExp(`\\b(?:${names.join('|')})\\b`, 'i');
    const used = lessons.filter(e => re.test(e.text));
    if (used.length >= min && !used.some(e => PICTURED.test(e.text))) out.push({ term: g.term, n: used.length });
  }
  return out.sort((a, b) => b.n - a.n);
}

// ---------------------------------------------------------------- what the learner has shown, per skill
// The skill tree says how far, not what: nothing a tutor read at the start said which ideas had
// been asked and passed, so a review batch written from the tree re-asked them (#228; docs/method.md
// "Once shown, it's known"). From the grades: per skill, the questions answered right, when, and
// whether written or tapped (a tapped choice is graded by its key: `by: "key"`).
// The gist of a question for a one-line list: what its answer turns on (the right option of a
// choice, else the first sentence of the rubric), else the box's first line.
function questionGist(e, max = 60) {
  const cut = (s, n = max) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s; };
  const q = S.questionText(e.text) || '', stem = q.split('\n').filter(l => !OPTION.test(l)).join(' ');
  let idea = '';
  if (e.answerKey?.length) {
    const opts = S.CHOICE.choiceOf(e.text)?.options || [];
    idea = e.answerKey.map(l => opts.find(o => o.letter === l)?.text).filter(Boolean).join(' / ');
  }
  if (!idea && e.expect) idea = String(e.expect).split(/(?<=[.!?])\s+(?=[A-Z])/)[0];
  if (!idea) return cut(q.split('\n').find(l => l.trim()) || '');
  // a bare result ("About 8x.", "The steel ball lands first.") says nothing without what was asked
  if (idea.trim().length >= 40) return cut(idea);
  const flat = stem.replace(/\s+/g, ' ').trim();
  const asks = flat.match(/[^.!?:]*\?/g) || [];
  // ("…, or stand on the floor? Why?": the one before a bare "Why?" is the question)
  const ask = (asks.length > 1 && asks.at(-1).trim().length < 20 ? asks.slice(-2).join('') : asks.at(-1)) || flat.split(/(?<=[.!?])\s+/).pop() || '';
  return ask ? `${cut(ask.trim(), 50)} → ${cut(idea, 40)}` : cut(idea);
}
// -> Map(skill id -> { grades: [{ qid, ts, day, verdict, written }] (journal order), right: the
//    correct ones, rightDays: Set of their days, written: how many of them were written, lastLevel: ts
//    of the latest `level` entry on the skill })
function skillEvidence(J) {
  const out = new Map(), get = id => out.get(id) || out.set(id, { grades: [], right: [], rightDays: new Set(), written: 0, lastLevel: null }).get(id);
  for (const g of S.finalGrades(J)) {
    if (!g.skill) continue;
    const day = S.localDate(new Date(g.ts)), x = { qid: g.questionId || null, ts: g.ts, day, verdict: g.verdict, written: g.by !== 'key' };
    const s = get(String(g.skill));
    s.grades.push(x);
    if (g.verdict === 'correct') { s.right.push(x); s.rightDays.add(day); if (x.written) s.written++; }
  }
  for (const e of J) if (e.kind === 'level' && e.skill != null) get(String(e.skill)).lastLevel = e.ts;
  return out;
}
// The level the grades support, when it is above the one set (docs/method.md "Levels: earned, not
// given": written answers plus a right one on a later day is a 3; two right answers a 2). Not when
// the latest grade on the skill was a miss, nor when a level was set after the latest right answer
// (whoever set it saw this evidence). -> { to, right, days, written } or null
function levelBehind(ev, level) {
  if (!ev?.right.length) return null;
  const last = ev.grades.at(-1), lastRight = ev.right.at(-1);
  if (last.verdict !== 'correct' || (ev.lastLevel && ev.lastLevel > lastRight.ts)) return null;
  const to = ev.written >= 2 && ev.rightDays.size >= 2 ? 3 : ev.right.length >= 2 ? 2 : 0;
  return to > (Number(level) || 0) ? { to, right: ev.right.length, days: ev.rightDays.size, written: ev.written } : null;
}
// One line of what a skill's right answers showed: the newest `max`, each `<id> gist` (ids short:
// "12-05.79" for 2026-12-05.79); all: every graded question, a miss marked with its verdict.
// J: to find the question boxes.
function shownLine(ev, J, { max = 8, byId, all = false } = {}) {
  const list = all ? ev?.grades : ev?.right;
  if (!list?.length) return '';
  byId = byId || new Map(J.map(e => [e.id, e]));
  const seen = new Set(), items = [];
  for (const x of [...list].reverse()) {
    if (!x.qid || seen.has(x.qid) || !byId.get(x.qid)) continue;
    seen.add(x.qid);
    const tag = [x.verdict !== 'correct' ? x.verdict : '', x.written ? '' : 'tap'].filter(Boolean).join(', ');
    items.push(`${x.qid.replace(/^\d{4}-/, '')}${tag ? ` (${tag})` : ''} ${questionGist(byId.get(x.qid))}`);
  }
  const shown = items.slice(0, max).reverse();
  return shown.join(' · ') + (items.length > max ? ` (+${items.length - max} earlier)` : '');
}

// A glossary card that gives away the answer to an open question box (#260): the learner sees the
// card of every term linked in the box on hover, right where they answer, and `post` checks the box's
// text against its rubric (store.js rubricIn), not the cards of the terms it links. A card that
// takes up the rubric's own words, beyond those the box itself says, is said back to the tutor (a
// warning: some words in common are ordinary, so it takes four, and a fair share of the card).
// The rubric's "Wrong: …" part lists the answers that are wrong, which a card may well name.
//   boxes: [{ id, text, expect }] (default: the open questions with a rubric); terms: only these terms' cards
// -> [{ term, id, words: [rubric words the card repeats] }]
const GIVE_STOP = words(`that this with from have been they them their there which what when where into more most only than then also
does each some such very will would could should about other these those your just like over being itself because while after before
until through without within between under against again still even much many make makes made used uses using same different`);
// (four words not in the box, and a third of the card's, or seven: on the 581 question boxes with a
// rubric of three topics (2026-12-13), it marks 22 cards, nearly all of them saying the answer; three
// words and a quarter marked 97, half of them for words like "blood" and "cells")
const GIVE_MIN = 4, GIVE_MANY = 7, GIVE_SHARE = 0.35;
// The lines about the name (roots:, hook:, local:) are on the same card, a few words each, where four
// words in common would never be reached: each is weighed on its own, two words of what the roots
// mean ("high; potassium; blood" answers "what does the name say?") or three of a hook or local note,
// and the same share.
const GIVE_LINE = { roots: 2, hook: 3, local: 3 };
const giveKeys = s => {
  const out = new Map();
  for (const w of String(s || '').toLowerCase().replace(/\$[^$]*\$/g, ' ').match(/\p{L}[\p{L}'-]*/gu) || []) {
    if (w.length < 4 || GIVE_STOP.has(w)) continue;
    const k = (w.length > 4 ? w.replace(/s$/, '') : w).slice(0, 5);   // (acids and acid, cells and cell: one word)
    if (!out.has(k)) out.set(k, w);
  }
  return out;
};
function cardGivesAway(slug, { boxes = null, terms = null, J = null, G = null } = {}) {
  G ||= S.readGlossary(slug);
  if (!boxes) {
    J ||= S.readJournal(slug);
    const qs = S.queueState(J), seen = new Set();
    boxes = [S.pendingQuestion(J, 'a'), S.pendingQuestion(J, 'b'), S.pendingQuestion(J), ...qs.open, ...qs.held, ...qs.holding.filter(e => e.question)]
      .filter(e => e && e.expect && !seen.has(e.id) && seen.add(e.id)).map(e => ({ id: e.id, text: S.questionText(e.text) || e.text, expect: e.expect }));
  }
  const want = terms ? new Set(terms.map(t => String(t).toLowerCase())) : null, m = termMatcher(G), out = [];
  for (const b of boxes) {
    if (!b?.expect || !b.text) continue;
    const rubric = giveKeys(String(b.expect).split(/\bwrong\b\s*:/i)[0]), inBox = giveKeys(b.text);
    const linked = [...new Map(m.find(String(b.text).replace(/```[\s\S]*?```|`[^`\n]*`/g, ' ')).map(x => [x.entry.term, x.entry])).values()];
    for (const g of linked) {
      if (want && ![g.term, ...(g.aliases || [])].some(f => want.has(String(f).toLowerCase()))) continue;
      const card = giveKeys(`${g.short || ''}\n${g.body || ''}`);
      const shared = [...card.keys()].filter(k => rubric.has(k) && !inBox.has(k));
      if (shared.length >= GIVE_MIN && (shared.length >= GIVE_MANY || shared.length / Math.max(1, card.size) >= GIVE_SHARE)) out.push({ term: g.term, id: b.id || null, words: shared.map(k => card.get(k)) });
      for (const k of NAME_FIELDS) {
        const line = giveKeys(k === 'roots' ? parseRoots(g.roots).map(r => r.meaning).join(' ') : g[k]);
        const hit = [...line.keys()].filter(w => rubric.has(w) && !inBox.has(w));
        if (hit.length >= GIVE_LINE[k] && hit.length / line.size >= GIVE_SHARE) out.push({ term: g.term, id: b.id || null, field: k, words: hit.map(w => line.get(w)) });
      }
    }
  }
  return out;
}
const cardWarning = (w, box = `the open question box of ${w.id}`) => `the ${w.field ? `${w.field}: line on the ` : ''}card of "${w.term}", linked from ${box}, repeats its rubric's words (${w.words.join(', ')}): the learner sees that card on hover inside the box, so it may give the answer away. ${w.field ? `Hold that line back until they have answered (\`bin/learn term set "${w.term}" --${w.field} ""\` takes it out)` : 'Word the card without them (its definition line in glossary.md)'}, or unlink it there.`;

module.exports = { cardGivesAway, cardWarning, checkTopic, staleNoteRefs, answeredCalledOpen, logBehind, handoverBehind, linkChecker, mathProblems, brokenNames, boldPhrases, missingTerms, vizProblems, taughtTerms, shortFormLinks, otherChapterLinks, articleAlias, recurringWords, isCommon, questionPointers, termStatuses, unexplainedUse, mentionedOnly, newNames, boxWords, repeatedQuestion, givesAwayOpen, unplacedTerms, questionGist, skillEvidence, levelBehind, shownLine };
