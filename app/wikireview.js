// `bin/learn wiki [topic]`: the wiki of a topic as a reviewer needs to see it.
//
// Tutors write the pages during the lesson (docs/protocol.md); the wiki job reviews and reshapes
// them afterwards (docs/jobs/wiki.md). With hundreds of pages that review can't be done by eye,
// so this lists, from the files and the journal, where a page probably needs a look:
//  - fog that may be out of date: a `:::fog` line names a skill or a term taught since the page
//    was written (the fog should lift, and the page say what was taught)
//  - a link to a skill never taught, outside fog (the text around it may be ahead of the lessons)
//  - broken links (the same check as `bin/learn check`)
//  - pages that may be one page: close titles, a chapter page and a term page of one name, two
//    chapter pages over the same skills
//  - size: long pages (split?), stubs
//  - term pages whose term was taught again since
// and what isn't there: taught skills no chapter page covers, a main page without a lead.
// Every line is a pointer for a reader, not a verdict: the levels and dates say where to read,
// the lessons (`bin/learn show <id>`) say what is true. "Since the page was written" is the
// file's modification time, so in a fresh clone (every file dated at the checkout) those lines
// are empty rather than wrong.
'use strict';
const path = require('path');
const { execFileSync } = require('child_process');
const S = require('./store');
const { linkChecker } = require('./check');
const { termMatcher } = require('../web/js/terms.js');

const LEAD = 'index';                  // pages/index.md: the hand-written lead of the wiki's main page
const LONG_PAGE = 5000, LONG_TERM = 1200, STUB = 40;   // words; where a look is worth it, from a topic of 18 pages and 340 term pages
const STOP = new Set('a an and are as at by for from how in into is it its of on one or that the their this to two what when where which who why with your'.split(' '));

const words = t => (String(t).replace(/```[\s\S]*?```/g, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
const noCode = t => String(t).replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`/g, m => m.replace(/[^\n]/g, ' '));
const titleWords = t => new Set(String(t).toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter(w => !STOP.has(w) && w.length > 2).map(w => w.replace(/(ies|es|s)$/, '')) || []);
const jaccard = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n++; return n ? n / (a.size + b.size - n) : 0; };
const clip = (s, n = 90) => { s = String(s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

// the text split into what is inside `:::fog` blocks and what is outside (same line numbers)
function splitFog(text) {
  const fog = [], out = [];
  let inFog = false, depth = 0;
  noCode(text).split('\n').forEach((ln, i) => {
    const open = /^\s*:::\s*([a-z]+)/.exec(ln), close = /^\s*:::\s*$/.test(ln);
    if (!inFog && open && open[1] === 'fog') { inFog = true; depth = 0; return; }
    if (inFog && open) depth++;
    else if (inFog && close) { if (depth) depth--; else inFog = false; return; }
    (inFog ? fog : out).push({ line: i + 1, text: ln });
  });
  return { fog, out, blocks: (noCode(text).match(/^\s*:::\s*fog\b/gm) || []).length };
}
// When each page was last written: -> fn(file relative to the topic, mtime) -> ISO time.
// The modification time, except that a file unchanged since its last commit can't be newer than
// that commit: after a clone or a checkout every file is dated "now", and every "taught since"
// below would silently come out empty.
function writtenAt(slug) {
  const dir = S.topicDir(slug), committed = new Map(), dirty = new Set();
  if (!process.env.LEARN_NO_GIT) try {
    const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000 });
    for (const ln of git('status', '--porcelain', '--', 'pages', 'terms').split('\n')) if (ln) dirty.add(path.basename(ln.slice(3).replace(/^"|"$/g, '')));
    let at = null;
    for (const ln of git('log', '--format=%x01%cI', '--name-only', '--relative', '--', 'pages', 'terms').split('\n')) {
      if (ln.startsWith('\x01')) at = ln.slice(1); else if (ln && at && !committed.has(ln)) committed.set(ln, new Date(at).toISOString());
    }
  } catch {}
  return (file, mtime) => { const c = committed.get(file); return c && c < mtime && !dirty.has(path.basename(file)) ? c : mtime; };
}
const skillRefs = ln => [...ln.matchAll(/\bskills?[: ]\s*(\d+(?:\.\d+)*)/gi)].map(m => m[1]);

function reviewTopic(slug) {
  const meta = S.loadTopicMeta(slug);
  const skills = new Map(); S.walkSkills(meta.skills, s => skills.set(String(s.id), s));
  const leaf = s => !s.children?.length;
  const G = S.readGlossary(slug), J = S.readJournal(slug), metaIds = S.metaIds(J);
  const tags = S.readJSON(path.join(S.topicDir(slug), 'tags.json'), {}) || {};
  const lessons = J.filter(e => e.role === 'tutor' && e.kind === 'message' && e.text && !metaIds.has(e.id));
  // per skill: the lessons tagged with it; per term: the lessons that mention it (the UI's matcher)
  const bySkill = new Map(), byTerm = new Map(), m = termMatcher(G);
  for (const e of lessons) {
    for (const s of new Set([...(e.skills || []), ...(tags[e.id] || [])].map(String))) { if (!bySkill.has(s)) bySkill.set(s, []); bySkill.get(s).push(e); }
    for (const t of new Set(m.find(noCode(e.text)).map(x => x.entry.term))) { if (!byTerm.has(t)) byTerm.set(t, []); byTerm.get(t).push(e); }
  }
  const taught = id => { const s = skills.get(String(id)); return !!s && ((s.level || 0) > 0 || (bySkill.get(String(id)) || []).length > 0); };
  const since = (list, mtime) => (list || []).filter(e => e.ts > mtime);
  const check = linkChecker(slug);

  const allPages = S.readPages(slug);
  const termPages = S.readTermPages(slug);
  const owner = new Map(); for (const g of G) { const p = S.pageForTerm(g, termPages); if (p) owner.set(p.name, g); }
  const docs = [
    ...allPages.map(p => ({ kind: p.name === LEAD ? 'lead' : 'page', file: `pages/${p.name}.md`, name: p.name, title: p.title, text: p.text, mtime: p.mtime })),
    ...termPages.map(p => ({ kind: 'term', file: `terms/${p.name}.md`, name: p.name, title: owner.get(p.name)?.term || p.name, term: owner.get(p.name) || null, text: p.text, mtime: p.mtime })),
  ];
  const at = writtenAt(slug);
  for (const d of docs) d.mtime = at(d.file, d.mtime);

  for (const d of docs) {
    const f = d.findings = [];
    const { fog, out, blocks } = splitFog(d.text);
    d.words = words(d.text);
    d.skills = [...new Set([...noCode(d.text).matchAll(/\]\(skill:([^)\s]+)\)/g)].map(x => x[1]))].filter(id => skills.has(id));
    // fog that may have lifted: a fog line names a skill taught since, or a term first taught since
    // (one line per skill, not per fog line: a page's fog often names one skill five times)
    const fogSkills = new Map();
    for (const ln of fog) {
      for (const id of new Set(skillRefs(ln.text))) { if (!fogSkills.has(id)) fogSkills.set(id, []); fogSkills.get(id).push(ln.line); }
      for (const t of new Set(m.find(ln.text).map(x => x.entry.term))) {
        if (d.term && t === d.term.term) continue;
        const first = byTerm.get(t)?.[0];
        if (first && first.ts > d.mtime) f.push({ type: 'fog', weight: 1, text: `fog, line ${ln.line}, names "${t}", first taught after this page was written (${first.id}): "${clip(ln.text.replace(/^\s*[-*]\s*/, ''))}"` });
      }
    }
    for (const [id, lines] of fogSkills) {
      const after = since(bySkill.get(id), d.mtime);
      if (after.length) f.push({ type: 'fog', weight: after.length, text: `fog names skill ${id} (line${lines.length > 1 ? 's' : ''} ${lines.join(', ')}), and ${after.length} lesson${after.length > 1 ? 's' : ''} on it came since this page was written (${after[0].id}${after.length > 1 ? ' … ' + after.at(-1).id : ''}): if they taught it, it leaves the fog and goes into the text` });
    }
    // ahead of the lessons: a link, outside fog, to a skill never taught
    const ahead = new Map();
    for (const ln of out) for (const x of ln.text.matchAll(/\]\(skill:([^)\s]+)\)/g)) if (skills.has(x[1]) && leaf(skills.get(x[1])) && !taught(x[1]) && !ahead.has(x[1])) ahead.set(x[1], ln.line);
    for (const [id, line] of ahead) f.push({ type: 'ahead', line, text: `links skill ${id} (${skills.get(id).name}: level 0, no lesson tagged) outside fog, line ${line}: is the text around it something that was taught?` });
    for (const p of check(d.text)) f.push({ type: 'link', text: `broken link ${p.type}:${p.id} (${p.why})` });
    if (d.kind === 'page' && d.words > LONG_PAGE) f.push({ type: 'size', text: `long: ${d.words} words (would two pages read better?)` });
    if (d.kind === 'term' && d.words > LONG_TERM) f.push({ type: 'size', text: `long for a term page: ${d.words} words (has it become a chapter, or does it repeat one?)` });
    if (d.kind !== 'lead' && d.words < STUB) f.push({ type: 'size', text: `a stub: ${d.words} words` });
    if (d.kind === 'term' && !d.term) f.push({ type: 'orphan', text: 'no glossary term or alias has this name, so it is not shown' });
    if (d.kind === 'term' && d.term) {
      const after = since(byTerm.get(d.term.term), d.mtime);
      if (after.length) f.push({ type: 'stale', n: after.length, text: `its term came up in ${after.length} lesson${after.length > 1 ? 's' : ''} since it was written (${after[0].id}${after.length > 1 ? ' … ' + after.at(-1).id : ''})` });
      if (!blocks && d.words >= STUB) f.push({ type: 'nofog', text: 'no fog block: where does what the learner knows about it end?' });
    }
  }

  // pages that may be one page
  const pages = docs.filter(d => d.kind === 'page'), terms = docs.filter(d => d.kind === 'term');
  const tw = new Map(pages.map(d => [d, titleWords(d.title)]));
  for (let i = 0; i < pages.length; i++) for (let j = i + 1; j < pages.length; j++) {
    const a = pages[i], b = pages[j];
    const t = jaccard(tw.get(a), tw.get(b));
    const sa = new Set(a.skills), sb = new Set(b.skills), shared = a.skills.filter(x => sb.has(x));
    let why = null;
    if (t >= 0.5) why = `its title is close to ${b.file} ("${clip(b.title, 60)}")`;
    else if (shared.length >= 2 && jaccard(sa, sb) >= 0.6) why = `links much the same skills as ${b.file} (${shared.join(', ')})`;
    if (why) a.findings.push({ type: 'dup', text: `${why}: one page, or a clearer split?` });
  }
  const termBySlug = new Map(terms.map(d => [d.name, d]));
  for (const p of pages) {
    const t = termBySlug.get(p.name) || terms.find(d => d.term && S.termSlug(d.term.term) === S.termSlug(p.title.split(/[:(]/)[0]));
    if (t) p.findings.push({ type: 'dup', text: `a term page has the same subject (${t.file}): does one repeat the other? (a chapter tells the story, the term page says what the thing is)` });
  }

  // what isn't there
  const linked = new Set(pages.flatMap(d => d.skills));
  const uncovered = [...skills.values()].filter(s => leaf(s) && (s.level || 0) >= 2 && !linked.has(String(s.id)))
    .map(s => ({ id: String(s.id), name: s.name, level: s.level, lessons: (bySkill.get(String(s.id)) || []).length }));
  const noPage = G.filter(g => !S.pageForTerm(g, termPages) && (byTerm.get(g.term) || []).length).map(g => ({ term: g.term, lessons: byTerm.get(g.term).length }))
    .sort((a, b) => b.lessons - a.lessons);
  return { slug, title: meta.title, docs, pages, terms, lead: docs.find(d => d.kind === 'lead') || null, uncovered, noPage, level: id => skills.get(id)?.level || 0, lastLesson: lessons.at(-1)?.ts || null };
}

const weight = d => d.findings.reduce((n, f) => n + (f.weight || f.n || 0), 0);   // lessons since: the more, the more the page has to catch up with
const ORDER = ['link', 'orphan', 'fog', 'ahead', 'dup', 'size', 'stale', 'nofog'];
function report(r, { all = false, limit = 40 } = {}) {
  const L = [];
  const total = r.docs.reduce((n, d) => n + d.words, 0);
  L.push(`${r.slug}: ${r.pages.length} chapter page(s), ${r.terms.length} term page(s), ${total} words${r.lastLesson ? ` · last lesson ${r.lastLesson.slice(0, 10)}` : ''}`);
  L.push(r.lead ? `Main page lead: pages/${LEAD}.md, ${r.lead.words} words, written ${r.lead.mtime.slice(0, 10)}`
    : `Main page lead: none (pages/${LEAD}.md; the main page is generated either way, the lead is its opening prose: docs/formats.md)`);
  if (r.pages.length) {
    L.push('', 'Chapter pages (skills they link, with the level now):');
    const w = Math.max(...r.pages.map(d => d.name.length));
    for (const d of r.pages) L.push(`  ${d.name.padEnd(w)}  ${String(d.words).padStart(5)} w  ${d.mtime.slice(0, 10)}  ${d.skills.map(id => `${id}:${r.level(id)}`).join(' ') || '(links no skill: it is listed under no chapter of the main page)'}`);
  }
  if (r.uncovered.length) L.push('', `Skills at level 2+ that no chapter page links (${r.uncovered.length}): ${r.uncovered.map(s => `${s.id} ${s.name} (level ${s.level}, ${s.lessons} lessons)`).join('; ')}`);
  if (r.noPage.length) L.push('', `Terms from the lessons without a page (${r.noPage.length}): ${r.noPage.slice(0, all ? Infinity : 30).map(t => `${t.term} (${t.lessons})`).join(', ')}${!all && r.noPage.length > 30 ? `, … ${r.noPage.length - 30} more with --all` : ''}`);
  const flagged = r.docs.filter(d => d.findings.length).map(d => ({ d, rank: Math.min(...d.findings.map(f => ORDER.indexOf(f.type))) }))
    .sort((a, b) => a.rank - b.rank || weight(b.d) - weight(a.d) || b.d.findings.length - a.d.findings.length || a.d.file.localeCompare(b.d.file));
  const counts = {}; for (const { d } of flagged) for (const f of d.findings) counts[f.type] = (counts[f.type] || 0) + 1;
  const NAMES = { link: 'broken links', orphan: 'pages no term owns', fog: 'fog that may have lifted', ahead: 'links to untaught skills outside fog', dup: 'possible duplicates', size: 'long or stub', stale: 'term taught again since', nofog: 'term pages without fog' };
  L.push('', flagged.length ? `To look at: ${flagged.length} of ${r.docs.length} pages (${ORDER.filter(t => counts[t]).map(t => `${counts[t]} ${NAMES[t]}`).join(', ')})` : `Nothing flagged in ${r.docs.length} pages.`);
  const shown = all ? flagged : flagged.slice(0, limit);
  for (const { d } of shown) {
    L.push(`  ${d.file}${d.kind === 'term' && d.term ? ` ("${d.term.term}")` : ''} · ${d.words} w · ${d.mtime.slice(0, 10)}`);
    for (const f of d.findings.slice().sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type))) L.push(`    · ${f.text}`);
  }
  if (shown.length < flagged.length) L.push(`  … ${flagged.length - shown.length} more pages (the least pressing kinds last): --all lists every one, --only fog|ahead|link|dup|size|stale|nofog one kind`);
  return L.join('\n');
}

function cli(argv, { flags, topicOf }) {
  const f = flags(argv, { topic: 'string', all: 'bool', only: 'string', json: 'bool' });
  const topics = f.topic || f._[0] ? [topicOf(f, true)] : S.listTopics();
  const out = [];
  for (const slug of topics) {
    const r = reviewTopic(slug);
    if (f.only) { const want = new Set(f.only.split(',')); for (const d of r.docs) d.findings = d.findings.filter(x => want.has(x.type)); }
    if (f.json) out.push({ topic: slug, lead: !!r.lead, uncovered: r.uncovered, noPage: r.noPage, pages: r.docs.map(d => ({ file: d.file, kind: d.kind, title: d.title, words: d.words, mtime: d.mtime, skills: d.skills.map(id => ({ id, level: r.level(id) })), findings: d.findings })) });
    else out.push(report(r, { all: f.all || !!f.only }));
  }
  console.log(f.json ? JSON.stringify(out, null, 1) : out.join('\n\n'));
}

module.exports = { reviewTopic, report, cli, splitFog, LEAD };
