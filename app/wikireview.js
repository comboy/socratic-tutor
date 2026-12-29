// `bin/learn wiki [topic]`: the wiki of a topic as a reviewer needs to see it.
//
// Tutors write the pages during the lesson (docs/protocol.md); the wiki job reviews and reshapes
// them afterwards (docs/jobs/wiki.md). With hundreds of pages that review can't be done by eye,
// so this lists, from the files and the journal, where a page probably needs a look:
//  - fog that may be out of date: a `:::fog` line names a skill or a term taught since the page
//    was written (the fog should lift, and the page say what was taught). "Taught" is narrower
//    than "tagged with the skill": see teaches() and the fog check below
//  - a link to a skill never taught, outside fog (the text around it may be ahead of the lessons)
//  - broken links (the same check as `bin/learn check`)
//  - what a lesson explained and no page tells (app/taught.js untold), on the page it is nearest to
//  - one long paragraph or table pasted on three pages or more. (Two pages on one subject are no flag:
//    each is to stand on its own, so close titles and shared skills, listed until 2026-12-29, are wanted, #318)
//  - size: long pages (split?), stubs
//  - term pages whose term was taught again since, chapter pages whose skills had lessons since
// and what isn't there: taught skills no chapter page covers, a chapter taught at length with no
// chapter page of its own, a main page without a lead.
// Every line is a pointer for a reader, not a verdict: the levels and dates say where to read,
// the lessons (`bin/learn show <id>`) say what is true. "Since the page was written" is the
// file's modification time (or its last commit, see writtenAt), or the last time an editor said
// they read it and left it as it was (`bin/learn wiki <t> --read <files>`, wiki-read.json): a page
// rightly left alone was otherwise flagged again on every run, since only an edit moved its date.
'use strict';
const fs = require('fs');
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
// Also when each term page was first written (created): the first commit that added it, else the
// file's birth time (or its modification time, where the file system has no birth time).
// (GIT_OPTIONAL_LOCKS=0: a `git status` that only looks must not take the index lock a tutor's commit may need)
function writtenAt(slug) {
  const dir = S.topicDir(slug), committed = new Map(), added = new Map(), dirty = new Set();
  if (!process.env.LEARN_NO_GIT) try {
    const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
    for (const ln of git('status', '--porcelain', '--', 'pages', 'terms').split('\n')) if (ln) dirty.add(path.basename(ln.slice(3).replace(/^"|"$/g, '')));
    let at = null;
    for (const ln of git('log', '--format=%x01%cI', '--name-only', '--relative', '--', 'pages', 'terms').split('\n')) {
      if (ln.startsWith('\x01')) at = ln.slice(1); else if (ln && at && !committed.has(ln)) committed.set(ln, new Date(at).toISOString());
    }
    // newest first: the last date seen for a file is the commit that added it
    for (const ln of git('log', '--diff-filter=A', '--format=%x01%cI', '--name-only', '--relative', '--', 'terms').split('\n')) {
      if (ln.startsWith('\x01')) at = ln.slice(1); else if (ln && at) added.set(ln, new Date(at).toISOString());
    }
  } catch {}
  const at = (file, mtime) => { const c = committed.get(file); return c && c < mtime && !dirty.has(path.basename(file)) ? c : mtime; };
  at.created = (file, mtime) => {
    if (added.has(file)) return added.get(file);
    try { const st = fs.statSync(path.join(dir, file)); return new Date(Math.min(st.birthtimeMs > 0 ? st.birthtimeMs : Infinity, st.mtimeMs)).toISOString(); } catch { return mtime; }
  };
  return at;
}
// wiki-read.json in the topic's folder: { "terms/dna.md": "2026-12-04T10:00:00.000Z", … }, when an
// editor last read the page against the lessons and left it as it was (`bin/learn wiki <t> --read`).
// For the checks of what came since, a page counts as written then, if that is later than its date.
const READ_FILE = 'wiki-read.json';
function readStamps(slug) {
  try { const j = S.readJSON(path.join(S.topicDir(slug), READ_FILE), {}); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; }
}
// -> the files as the topic names them (pages/x.md, terms/x.md), from what an editor may type: that,
// a path to the file, or a bare name when only one of the two folders has it
function pageFiles(slug, args) {
  const dir = S.topicDir(slug), out = [];
  for (const a of args) {
    let rel = String(a).trim();
    if (!rel) continue;
    // (a card's name is not a path: kept apart from what is resolved, so "TCP/IP" or "a/../b" stays the term it is)
    const hash = rel.indexOf('#'), card = hash < 0 ? null : rel.slice(hash + 1);
    if (hash >= 0) rel = rel.slice(0, hash);
    const abs = path.resolve(rel);
    if (abs.startsWith(dir + path.sep)) rel = path.relative(dir, abs);
    rel = rel.split(path.sep).join('/');
    // a glossary card or the cheat sheet, read after a correction and still true where it stands
    // (a card has no file of its own: glossary.md#<term>; glossary.md alone is every card). A bare
    // "glossary" or "cheatsheet" with a page of that name is the page, as it was before cards could be read.
    const g = rel.match(/^(glossary|cheatsheet)(\.md)?$/);
    if (g && (card !== null || g[2] || !['pages', 'terms'].some(d => fs.existsSync(path.join(dir, d, rel + '.md'))))) {
      if (!fs.existsSync(path.join(dir, g[1] + '.md'))) throw new Error(`${a}: no ${g[1]}.md in ${slug}`);
      if (card !== null && g[1] === 'cheatsheet') throw new Error(`${a}: the cheat sheet is read whole (cheatsheet.md)`);
      if (card !== null && !S.readGlossary(slug).some(t => t.term === card)) throw new Error(`${a}: no glossary card "${card}" in ${slug}`);
      const file = g[1] + '.md' + (card !== null ? '#' + card : '');
      if (!out.includes(file)) out.push(file);
      continue;
    }
    if (card !== null) throw new Error(`${a}: only a glossary card is named with # (glossary.md#<term>)`);
    const m = rel.match(/(?:^|\/)((?:pages|terms)\/[^/]+?)(?:\.md)?$/);
    let file;
    if (m) file = m[1] + '.md';
    else if (!rel.includes('/')) {
      const name = rel.replace(/\.md$/, ''), have = ['pages', 'terms'].map(d => `${d}/${name}.md`).filter(f => fs.existsSync(path.join(dir, f)));
      if (have.length > 1) throw new Error(`${a}: both ${have.join(' and ')} exist; say which`);
      file = have[0] || `terms/${name}.md`;
    } else throw new Error(`${a}: not a page of ${slug} (pages/<name>.md or terms/<name>.md)`);
    if (!fs.existsSync(path.join(dir, file))) throw new Error(`${a}: no ${file} in ${slug}`);
    if (!out.includes(file)) out.push(file);
  }
  return out;
}
function markRead(slug, args, now = new Date().toISOString()) {
  // a message id: what it explains belongs on no page (`untold` above), kept as msg:<id>
  const ids = args.map(a => String(a).trim().replace(/^msg:/, '')).filter(a => /^\d{4}-\d\d-\d\d\.\d+$/.test(a));
  if (ids.length) { const J = S.readJournal(slug); for (const id of ids) if (!J.some(e => e.id === id && e.role === 'tutor' && e.kind === 'message')) throw new Error(`${id}: no lesson message of ${slug}`); }
  const files = [...pageFiles(slug, args.filter(a => !ids.includes(String(a).trim().replace(/^msg:/, '')))), ...ids.map(id => `msg:${id}`)];
  if (!files.length) throw new Error('usage: wiki <topic> --read <file>… (pages/<name>.md, terms/<name>.md, a name, glossary.md#<term>, cheatsheet.md, or the id of a message whose untold passages belong on no page)');
  const dir = S.topicDir(slug), stamps = readStamps(slug);
  for (const f of files) stamps[f] = now;
  // (a page that is gone leaves its line, and so does a card whose term is)
  const terms = new Set(S.readGlossary(slug).map(t => t.term));
  const here = f => { if (f.startsWith('msg:')) return true; const i = f.indexOf('#'); return i < 0 ? fs.existsSync(path.join(dir, f)) : fs.existsSync(path.join(dir, f.slice(0, i))) && (!f.startsWith('glossary.md#') || terms.has(f.slice(i + 1))); };
  const kept = Object.fromEntries(Object.entries(stamps).filter(([f]) => here(f)).sort(([a], [b]) => a.localeCompare(b)));
  S.writeJSON(path.join(dir, READ_FILE), kept);
  return files;
}
// Did this message teach anything? (web/js/kept.js, shared with the Progress tab's "kept" count:
// a review question or a "right, next one" is tagged with its skill but teaches nothing.)
const { teaches } = require('../web/js/kept.js');
// The words a line and a lesson can share: four letters or more (most function words of most
// languages are shorter), no link targets, no numbers, plurals folded.
const STOP4 = new Set('about after also because been before between does each every from have here into just know later lesson like more most much only other over same skill some such than that their them then there these they this those what when where which while will with would your'.split(' '));
const keyWords = t => new Set((noCode(t).replace(/\]\([^)\s]*\)/g, ']').toLowerCase().match(/\p{L}[\p{L}'’-]{3,}/gu) || []).filter(w => !STOP4.has(w)).map(w => w.replace(/ies$/, 'y').replace(/([^s])s$/, '$1')));
// A long block (a paragraph, a table, a list) said in the same words on several pages.
const DUP_WORDS = 40, DUP_PAGES = 3;
const blocksOf = text => String(text).split(/\n\s*\n/).map(b => b.trim()).filter(b => !/^(```|~~~)/.test(b) && words(b) >= DUP_WORDS);
const CHAPTER_LESSONS = 10;   // lessons on a top-level chapter's skills from which it is owed a chapter page of its own
const BEHIND = 3;   // lessons on a chapter page's skills since it was written, from which it is said (one or two: the term pages carry it)
const skillRefs = ln => [...ln.matchAll(/\bskills?[: ]\s*(\d+(?:\.\d+)*)/gi)].map(m => m[1]);
// The skills a lesson is about: its own (post --skill, tags.json), or, for a reply posted without
// one, those of the question the learner's message answered (the question's skills, the grade's
// skill). Replies explaining a choice pick were often posted bare (physics placement, 2026-12-09:
// the fog check never saw what they taught, #236); with the question to go by, about half of the
// untagged lessons of each topic got their skill. What is left (a reply to a question with no
// skill either, to a remark) is listed by the review: `untagged` below.
function skillsOf(J, tags) {
  const byId = new Map(J.map(e => [e.id, e])), graded = new Map();
  for (const e of J) if (e.kind === 'grade' && e.target) graded.set(e.target, e);   // (the latest grade of an answer)
  const own = e => [...(e.skills || []), ...(tags[e.id] || [])].map(String);
  return e => {
    const mine = own(e);
    if (mine.length || !e.replyTo) return [...new Set(mine)];
    const a = byId.get(e.replyTo);
    if (!a || a.role !== 'user') return [];
    const g = graded.get(a.id), q = byId.get(a.replyTo) || (g?.questionId && byId.get(g.questionId));
    return [...new Set([...(q?.role === 'tutor' ? own(q) : []), ...(g?.skill ? [String(g.skill)] : [])])];
  };
}

function reviewTopic(slug) {
  const meta = S.loadTopicMeta(slug);
  const skills = new Map(); S.walkSkills(meta.skills, s => skills.set(String(s.id), s));
  const leaf = s => !s.children?.length;
  const G = S.readGlossary(slug), J = S.readJournal(slug), metaIds = S.metaIds(J);
  const tags = S.readJSON(path.join(S.topicDir(slug), 'tags.json'), {}) || {};
  const lessons = J.filter(e => e.role === 'tutor' && e.kind === 'message' && e.text && !metaIds.has(e.id));
  // per skill: the lessons tagged with it (or with the question they answer: skillsOf); per term: the lessons that mention it (the UI's matcher)
  const bySkill = new Map(), byTerm = new Map(), timesNamed = new Map(), m = termMatcher(G), sk = skillsOf(J, tags), lessonSkills = new Map();
  for (const e of lessons) {
    lessonSkills.set(e.id, sk(e));
    for (const s of lessonSkills.get(e.id)) { if (!bySkill.has(s)) bySkill.set(s, []); bySkill.get(s).push(e); }
    const named = new Map(); for (const x of m.find(noCode(e.text), { skills: lessonSkills.get(e.id) })) named.set(x.entry.term, (named.get(x.entry.term) || 0) + 1);
    for (const [t, n] of named) { if (!byTerm.has(t)) byTerm.set(t, []); byTerm.get(t).push(e); timesNamed.set(`${e.id}\0${t}`, n); }
  }
  // what a fog line is compared with: the lessons that taught something, and the words that tell one
  // lesson from another (a word in more than half of them is the topic's "the": the subject's own
  // name, or a function word of a language STOP4 doesn't know; with few lessons that says nothing)
  const taughtIn = lessons.filter(teaches), kw = new Map(taughtIn.map(e => [e.id, keyWords(e.text)]));
  const common = new Set();
  if (taughtIn.length >= 30) { const df = new Map(); for (const ws of kw.values()) for (const w of ws) df.set(w, (df.get(w) || 0) + 1); for (const [w, n] of df) if (n > taughtIn.length / 2) common.add(w); }
  const untagged = taughtIn.filter(e => !lessonSkills.get(e.id).length);
  // (a word counts for those only if few lessons use it: "back", "make", "time" matched everywhere)
  const dfw = new Map(); for (const ws of kw.values()) for (const w of ws) dfw.set(w, (dfw.get(w) || 0) + 1);
  const rare = w => (dfw.get(w) || 0) <= Math.max(3, taughtIn.length * 0.03);
  const taught = id => { const s = skills.get(String(id)); return !!s && ((s.level || 0) > 0 || (bySkill.get(String(id)) || []).length > 0); };
  const since = (list, mtime) => (list || []).filter(e => e.ts > mtime);
  const check = linkChecker(slug);
  // the messages corrected in place, with their latest correction: what pages citing them may not have caught up with
  // (only where the teaching changed: a question box replaced before it was answered changes no page)
  const body = t => noCode(String(t || '')).replace(/^:::question[\s\S]*?^:::\s*$/gm, '').replace(/\s+/g, ' ').trim();
  const corrected = new Map();
  for (const e of J) if (e.corrected && (e.versions || []).some(v => body(v.text) !== body(e.text))) corrected.set(e.id, { id: e.corrected.ids.at(-1), ts: e.corrected.ts, note: e.corrected.note });

  const allPages = S.readPages(slug);
  const termPages = S.readTermPages(slug);
  const owner = new Map(); for (const g of G) { const p = S.pageForTerm(g, termPages); if (p) owner.set(p.name, g); }
  const docs = [
    ...allPages.map(p => ({ kind: p.name === LEAD ? 'lead' : 'page', file: `pages/${p.name}.md`, name: p.name, title: p.title, text: p.text, mtime: p.mtime })),
    ...termPages.map(p => ({ kind: 'term', file: `terms/${p.name}.md`, name: p.name, title: owner.get(p.name)?.term || p.name, term: owner.get(p.name) || null, text: p.text, mtime: p.mtime })),
  ];
  const at = writtenAt(slug), stamps = readStamps(slug);
  for (const d of docs) {
    d.mtime = at(d.file, d.mtime);
    d.read = typeof stamps[d.file] === 'string' && stamps[d.file] > d.mtime ? stamps[d.file] : null;
    d.seen = d.read || d.mtime;   // what "since" counts from: written, or read and left as it was
    if (d.kind === 'term') d.created = at.created(d.file, d.mtime);
  }
  // a term -> its page and when that was first written: a term given a page after another page was
  // written was taught after it, even when the lessons had mentioned it before (the matcher's "first
  // taught" is its first mention, often in passing)
  const termPage = new Map(); for (const d of docs) if (d.kind === 'term' && d.term) termPage.set(d.term.term, d);
  // what corrected lessons said before, still on a page or a card (oldWordingOn below; question boxes
  // count here: the premise of one carried a wrong share onto a term page)
  const oldOn = new Map(), cards = [], W = wikiTexts(slug, { docs, G }), CARD_DAYS = 14;
  for (const e of J) {
    if (!e.versions?.length || !e.corrected) continue;
    const c = { id: e.corrected.ids.at(-1), ts: e.corrected.ts, note: e.corrected.note };
    for (const x of oldWordingOn(W, e)) {
      // (a card has no date of its own, glossary.md changes with every new term, and so does the
      // cheat sheet as it grows: said for two weeks)
      if (x.card || x.sheet) {
        // read after this correction and left as it was (wiki --read glossary.md#<term>, cheatsheet.md)
        const read = [x.file, x.card && `${x.file}#${x.card}`].some(k => k && typeof stamps[k] === 'string' && stamps[k] > c.ts);
        if (!read && Date.now() - Date.parse(c.ts) < CARD_DAYS * 86400e3) cards.push({ card: x.card || null, file: x.file, where: whereSaid(x), id: e.id, c, phrases: x.phrases });
        continue;
      }
      if (!oldOn.has(x.file)) oldOn.set(x.file, []);
      oldOn.get(x.file).push({ id: e.id, c, phrases: x.phrases });
    }
  }

  for (const d of docs) {
    const f = d.findings = [];
    const { fog, out, blocks } = splitFog(d.text);
    d.words = words(d.text);
    d.skills = [...new Set([...noCode(d.text).matchAll(/\]\(skill:([^)\s]+)\)/g)].map(x => x[1]))].filter(id => skills.has(id));
    // Fog that may have lifted, line by line: a fog line names a term taught since the page was
    // written (or read), or a skill with lessons since that share a word with that line. Matched
    // per line: with the words of all the lines naming a skill pooled, one generic word ("take",
    // "line") flagged every line of the page that named the skill (a wiki job, 2026-12-03: four
    // lines flagged for one skill, one of them lifted). The page's own subject (its title) is no
    // match either: every lesson near the Golgi says "Golgi". Each line is one flag (`key`),
    // however many ways it was found, so the counts are of lines.
    const when = d.read ? 'last read' : 'written';
    // terms the page uses outside its fog: known when it was written, so not what its fog is about
    const known = new Set(m.find(out.map(x => x.text).join('\n')).map(x => x.entry.term));
    for (const ln of fog) {
      const key = `${d.file}#${ln.line}`, quote = clip(ln.text.replace(/^\s*[-*]\s*/, ''));
      for (const t of new Set(m.find(ln.text).map(x => x.entry.term))) {
        if (d.term && t === d.term.term) continue;
        const first = byTerm.get(t)?.[0], tp = termPage.get(t);
        if (first && first.ts > d.seen) f.push({ type: 'fog', key, weight: 1, text: `fog, line ${ln.line}, names "${t}", first taught after this page was ${when} (${first.id}): "${quote}"` });
        else if (tp && tp !== d && tp.created > d.seen && !known.has(t)) f.push({ type: 'fog', key, weight: 1, text: `fog, line ${ln.line}, names "${t}", whose page (${tp.file}) was begun after this page was ${when} (${tp.created.slice(0, 10)}): taught since? "${quote}"` });
      }
      const ids = [...new Set(skillRefs(ln.text))].filter(id => skills.has(id));
      const subject = keyWords(d.title);
      const want = new Set([...keyWords(ln.text)].filter(w => !common.has(w) && !subject.has(w)));
      // A lesson tagged with no skill, not even through the question it answers (skillsOf), is matched
      // by its words alone: two in common, since no skill narrows it down (#236: replies explaining a
      // placement pick lifted fog no check could see). There are few: about one lesson in twenty.
      const loose = want.size >= 2 ? untagged.filter(e => e.ts > d.seen).map(e => [e, [...kw.get(e.id)].filter(w => want.has(w) && rare(w))]).filter(([, hit]) => hit.length >= 2) : [];
      if (loose.length) f.push({ type: 'fog', key, weight: loose.length, text: `fog, line ${ln.line}: ${loose.length} lesson${loose.length > 1 ? 's' : ''} with no skill tag came since this page was ${when} and share${loose.length > 1 ? '' : 's'} words with it (${loose.slice(0, 3).map(([e, hit]) => `${e.id}: ${hit.slice(0, 4).join(', ')}`).join('; ')}${loose.length > 3 ? '; …' : ''}): "${quote}" Did they teach it?` });
      if (!ids.length) continue;
      // A lesson counts for a fog line when it taught something (not a review question) and shares a
      // word with the line: fog says "how X does Y (skill 4.1)", and a lesson on another corner of 4.1
      // doesn't lift that. Counting every message tagged with the skill gave hundreds of fog lines on
      // a topic, most of them false, and the maintenance run reads the count. A line with no word of
      // its own (only the skill's number, or only words of the page's title) is compared by the skill alone.
      const all = [...new Map(ids.flatMap(id => since(bySkill.get(id), d.seen)).map(e => [e.id, e])).values()].sort((a, b) => (a.ts < b.ts ? -1 : 1));
      const real = all.filter(teaches);
      // (two words in common when the line has three or more of its own: one alone was often a generic
      // word, "coat" of sugars for the coats of vesicles, and lifted every line that had it)
      const need = want.size >= 3 ? 2 : 1, shared = new Set();
      const after = want.size ? real.filter(e => { const hit = [...kw.get(e.id)].filter(w => want.has(w)); if (hit.length < need) return false; for (const w of hit) shared.add(w); return true; }) : real;
      const left = [all.length - real.length ? `${all.length - real.length} that only asked a review question` : null, real.length - after.length ? `${real.length - after.length} that share${real.length - after.length === 1 ? 's' : ''} ${need > 1 ? 'fewer than two words' : 'no word'} with the line` : null].filter(Boolean).join(', ');
      if (after.length) f.push({ type: 'fog', key, weight: after.length, text: `fog, line ${ln.line}, names skill ${ids.join(', ')}, and ${after.length} lesson${after.length > 1 ? 's' : ''} on it came since this page was ${when} (${after[0].id}${after.length > 1 ? ' … ' + after.at(-1).id : ''}${shared.size ? `; in common with the line: ${[...shared].slice(0, 4).join(', ')}` : ''}${left ? `; not counted: ${left}` : ''}): "${quote}" If they taught it, it leaves the fog and goes into the text` });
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
    // a lesson this page cites was corrected after the page was written: the page may still give
    // what the lesson said before (a term page kept both versions side by side, 2026-12-06)
    const old = (oldOn.get(d.file) || []).filter(o => o.c.ts > d.seen);
    for (const o of old) f.push({ type: 'old', text: `still has what ${o.id} said before it was corrected (${o.c.id}, ${o.c.ts.slice(0, 10)}: ${clip(o.c.note || '', 80)}): "${o.phrases.slice(0, 3).map(p => clip(p, 70)).join('", "')}"` });
    for (const [id, c] of corrected) if (!old.some(o => o.id === id) && c.ts > d.seen && new RegExp(`msg:${id.replace(/\./g, '\\.')}(?![0-9])`).test(d.text)) f.push({ type: 'stale', n: 1, text: `cites ${id}, corrected since this page was ${d.read ? 'last read' : 'written'} (${c.id}: ${clip(c.note || '', 80)}): does the page still say what it said before?` });
    if (d.kind === 'term' && d.term) {
      // Taught again, not merely named: a lesson on the term's own skill (or one above or below it)
      // that names it twice or more. Every lesson that named it once flagged 152 of a topic's 244
      // pages, most of them a word in passing (wiki job, 2026-12-03). A term with no skill: named twice.
      const own = (d.term.skills || []).map(String), onSkill = e => !own.length || lessonSkills.get(e.id).some(s => own.some(k => s === k || s.startsWith(k + '.') || k.startsWith(s + '.')));
      const after = since(byTerm.get(d.term.term), d.seen).filter(e => teaches(e) && timesNamed.get(`${e.id}\0${d.term.term}`) >= 2 && onSkill(e));
      if (after.length) f.push({ type: 'stale', n: after.length, text: `its term was taught again in ${after.length} lesson${after.length > 1 ? 's' : ''} since this page was ${d.read ? 'last read' : 'written'} (${after[0].id}${after.length > 1 ? ' … ' + after.at(-1).id : ''}; lessons on its skill that name it twice or more)` });
      if (!blocks && d.words >= STUB) f.push({ type: 'nofog', text: 'no fog block: where does what the learner knows about it end?' });
    }
    // a chapter page the lessons have moved past: tutors write term pages while they teach, and a
    // chapter page is extended only when someone thinks of it
    if (d.kind === 'page' && d.skills.length) {
      const per = [], seen = new Set();
      for (const id of d.skills) {
        const ids = new Set(); S.walkSkills([skills.get(id)], x => ids.add(String(x.id)));
        const mine = new Set(); for (const x of ids) for (const e of since(bySkill.get(x), d.seen)) if (teaches(e)) { mine.add(e.id); seen.add(e.id); }
        if (mine.size) per.push(`${id}: ${mine.size}`);
      }
      if (seen.size >= BEHIND) f.push({ type: 'behind', n: seen.size, text: `${seen.size} lessons on the skills it links came since it was ${d.read ? 'last read' : 'written'} (${per.join(', ')}; review questions not counted): does the chapter still tell the story as far as it has gone?` });
    }
  }

  const pages = docs.filter(d => d.kind === 'page'), terms = docs.filter(d => d.kind === 'term');

  // what the lessons explained and no page tells, each passage on the page an editor would write it
  // into: a chapter page linking the lesson's skill before others, else the page that comes closest.
  // Said to belong on no page (`--read <message id>`): quiet, until that lesson is corrected.
  const byFile = new Map(docs.map(d => [d.file, d])), untoldAt = [];
  for (const u of require('./taught').untold(slug, { J, G })) {
    const stamp = stamps[`msg:${u.e.id}`];
    if (typeof stamp === 'string' && stamp > (u.e.corrected?.ts || u.e.ts)) continue;
    const on = lessonSkills.get(u.e.id) || [], all = [...u.near.values()].reduce((n, w) => n + w, 0);
    const score = d => (u.near.get(d.file) || 0) + (d.kind === 'page' && d.skills.some(id => on.includes(id)) ? all || 1 : 0);
    const d = [...byFile.values()].filter(x => x.kind !== 'lead').map(x => [x, score(x)]).filter(([, n]) => n > 0).sort((x, y) => y[1] - x[1])[0]?.[0] || null;
    const x = { id: u.e.id, skills: on, fold: u.where === 'fold', gap: Math.round(u.gap * 10) / 10, share: u.share, text: clip(u.text, 160), page: d?.file || null };
    untoldAt.push(x);
    if (d) d.findings.push({ type: 'untold', weight: x.gap, text: `no page tells this of ${x.id}${on.length ? ` (skill ${on.join(', ')})` : ''}${x.fold ? ', folded there' : ''}: "${x.text}"` });
  }

  // one long block, word for word, on three pages or more (said once on each page, with the others)
  const where = new Map();
  for (const d of docs) for (const b of new Set(blocksOf(d.text).map(b => b.replace(/\s+/g, ' ')))) { if (!where.has(b)) where.set(b, []); where.get(b).push(d); }
  let nBlock = 0;
  for (const [b, ds] of where) {
    if (ds.length < DUP_PAGES) continue;
    const key = `block ${++nBlock}`;   // one block, however many pages hold it: counted once
    for (const d of ds) {
    const others = ds.filter(x => x !== d).map(x => x.file);
    d.findings.push({ type: 'dup', key, text: `${/^\s*\|/.test(b) ? 'a table' : 'a paragraph'} of ${words(b)} words stands word for word on ${ds.length} pages (also ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` and ${others.length - 3} more` : ''}): "${clip(b, 70)}". Pasted: tell it from each page's own side (and check that they still agree)` });
    }
  }

  // what isn't there
  const linked = new Set(pages.flatMap(d => d.skills));
  const uncovered = [...skills.values()].filter(s => leaf(s) && (s.level || 0) >= 2 && !linked.has(String(s.id)))
    .map(s => ({ id: String(s.id), name: s.name, level: s.level, lessons: (bySkill.get(String(s.id)) || []).length }));
  // A whole chapter of the tree taught at length with no chapter page of its own: other chapters'
  // pages linking a few of its skills hide it from `uncovered` (#195: a top-level chapter taught over
  // some 40 lessons had none, and nothing said so). "Its own" is where the main page places a page:
  // under the chapter most of its skill links point into, the first mentioned winning a tie (the same
  // rule as web/js/wiki.js pageChapter, kept in step by hand: that one runs in the browser).
  const chapterOf = new Map();   // skill id -> its top-level skill's id
  for (const top of meta.skills || []) S.walkSkills([top], x => chapterOf.set(String(x.id), String(top.id)));
  const placed = new Set(pages.map(d => { const n = new Map(); for (const id of d.skills) { const c = chapterOf.get(String(id)); if (c) n.set(c, (n.get(c) || 0) + 1); } return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]; }).filter(Boolean));
  const lonely = (meta.skills || []).filter(top => !placed.has(String(top.id))).map(top => {
    const ids = new Set(); S.walkSkills([top], x => ids.add(String(x.id)));
    const n = new Set(); for (const id of ids) for (const e of bySkill.get(id) || []) if (teaches(e)) n.add(e.id);
    return { id: String(top.id), name: top.name, lessons: n.size };
  }).filter(c => c.lessons >= CHAPTER_LESSONS).sort((a, b) => b.lessons - a.lessons);
  const noPage = G.filter(g => !S.pageForTerm(g, termPages) && (byTerm.get(g.term) || []).length).map(g => ({ term: g.term, lessons: byTerm.get(g.term).length }))
    .sort((a, b) => b.lessons - a.lessons);
  // questions still open (the lesson's pending ones, the review queue): a page that tells what one
  // asks spoils it, and one such sentence was found on a page and taken out (wiki job, 2026-12-01).
  // Next to each, the pages an editor might write it into: chapter pages linking its skill or one
  // above it, term pages of terms tagged with the skill or named in the question or its rubric.
  const open = new Map(), tr = S.tracksState(J);
  for (const t of tr.open ? ['a', 'b'] : [null]) { const p = S.pendingQuestion(J, t); if (p) open.set(p.id, { q: p, how: t ? `pending in thread ${t}` : 'pending' }); }
  { const qs = S.queueState(J); for (const q of qs.open) open.set(q.id, { q, how: 'review queue, on screen' }); for (const q of qs.held) if (!open.has(q.id)) open.set(q.id, { q, how: 'review queue, held' }); }
  const parentOf = new Map(); S.walkSkills(meta.skills, (x, parent) => { if (parent) parentOf.set(String(x.id), String(parent.id)); });
  const openQuestions = [...open.values()].map(({ q, how }) => {
    const box = S.questionText(q.text) || '', ids = new Set((q.skills || []).map(String));
    for (const id of [...ids]) for (let p = parentOf.get(id); p; p = parentOf.get(p)) ids.add(p);
    const named = new Set(m.find(box + '\n' + (q.expect || '')).map(h => h.entry.term));
    const on = docs.filter(d => (d.kind === 'page' && d.skills.some(id => ids.has(id))) || (d.kind === 'term' && d.term && (named.has(d.term.term) || d.term.skills.some(x => (q.skills || []).map(String).includes(String(x))))));
    // (a choice question posted with --key alone: its key, with the options' words, is what it needs)
    const key = !q.expect && q.answerKey?.length ? (c => q.answerKey.map(l => `${l}) ${c?.options.find(o => o.letter === l)?.text || '?'}`).join('; '))(S.CHOICE.choiceOf(q.text)) : '';
    return { id: q.id, how, skills: q.skills || [], box, expect: q.expect || (key ? `the right option: ${key}` : ''), pages: on.map(d => d.file) };
  });
  return { slug, title: meta.title, docs, pages, terms, untold: untoldAt, lead: docs.find(d => d.kind === 'lead') || null, uncovered, lonely, noPage, openQuestions, cards, level: id => skills.get(id)?.level || 0, lastLesson: lessons.at(-1)?.ts || null };
}

// ---------- what the wiki owes the lessons, while they go on
// Tutors write the pages during the lesson, and stop when it gets fast: in one session pages were
// written up to message .75 and none for the 40 after it (8 terms and 2 chapters' worth, left for
// the wiki job; 2026-12-01). The debt is cheap to see and costly to pay later, when the context is
// gone. Per skill: the lessons that taught it (not review questions) since the newest edit of a
// page about it (a chapter page linking it or a skill above it, a term page of a term tagged with
// it), and the terms those lessons used that have no page. File times, so in a fresh clone (every
// file dated now) it says nothing rather than something false. Not measurable on the past (only
// today's file times are known): on 2026-12-04, after the wiki job had caught up, no skill of the
// two active topics was 8 lessons behind; an idle one had a skill 11 lessons in with no page.
// -> [{ id, name, n, first, newest: { file, mtime } | null, terms: [names] }]
function debt(slug, ids, { J = null } = {}) {
  const meta = S.loadTopicMeta(slug);
  J ||= S.readJournal(slug);
  const mi = S.metaIds(J), tags = S.readJSON(path.join(S.topicDir(slug), 'tags.json'), {}) || {}, sko = skillsOf(J, tags);
  const lessons = J.filter(e => e.role === 'tutor' && e.kind === 'message' && e.text && !mi.has(e.id) && !e.meta);
  const pages = S.readPages(slug).filter(p => p.name !== LEAD), termPages = S.readTermPages(slug), G = S.readGlossary(slug), m = termMatcher(G);
  const out = [];
  for (const id of [...new Set((ids || []).map(String))]) {
    const sk = S.findSkill(meta, id);
    if (!sk) continue;
    const below = new Set(); S.walkSkills([sk], x => below.add(String(x.id)));
    const above = new Set([id]);
    for (let grew = true; grew;) { grew = false; S.walkSkills(meta.skills, (x, parent) => { if (parent && above.has(String(x.id)) && !above.has(String(parent.id))) { above.add(String(parent.id)); grew = true; } }); }
    const about = [
      ...pages.filter(p => [...above].some(a => p.text.includes(`](skill:${a})`))).map(p => ({ file: `pages/${p.name}.md`, mtime: p.mtime })),
      ...G.filter(g => g.skills.some(s => below.has(String(s)))).map(g => S.pageForTerm(g, termPages)).filter(Boolean).map(p => ({ file: `terms/${p.name}.md`, mtime: p.mtime })),
    ].sort((a, b) => (a.mtime < b.mtime ? 1 : -1));
    const newest = about[0] || null;
    const since = lessons.filter(e => (!newest || e.ts > newest.mtime) && sko(e).some(s => below.has(s)) && teaches(e));
    if (!since.length) { out.push({ id, name: sk.name, n: 0, first: null, newest, terms: [] }); continue; }
    const used = new Map();
    for (const e of since) for (const h of m.find(noCode(e.text), { skills: e.skills })) if (!S.pageForTerm(h.entry, termPages)) used.set(h.entry.term, (used.get(h.entry.term) || 0) + 1);
    out.push({ id, name: sk.name, n: since.length, first: since[0].id, newest, terms: [...used].sort((a, b) => b[1] - a[1]).map(([t]) => t) });
  }
  return out;
}

// ---------- a corrected lesson's old wording, still on the wiki
// A correction (`post --corrects`) puts the lesson right where it stands, and nothing pointed at the
// pages that had copied what it said: on 2026-12-11 the wiki job found a fact-check's corrections
// of the day before (cortisol levels, hypoglycaemia thresholds, inhaler droplet sizes, the airway
// mucus's speed) still on four pages, a term page and a glossary card (#253). What a correction took
// out is told by its three-word runs: those of the earlier versions the text no longer has. A text
// holding three of the rarer of them (found on 5 of the wiki's texts at most: "a third of", "at
// the same" are everywhere), five words of it in a row, probably still says the old thing.
// Replayed on the human-body wiki as it stood before that pass, with the 8 corrections of 12-09 to
// 12-11 (37 pages and cards cite those lessons): it named every text the pass mended (levels,
// hormones, cortisol, hypoglycaemia, immune, the mucus card), one it hadn't (a term page with the
// inhaler's old share: "on the airway lining, and part of each puff is swallowed"), and one that
// was right (a card sharing words with a hint taken out of a question). Two runs, or runs not in a
// row, also named a page saying a puff is mostly swallowed, three naming "COX within hours"
// rightly (for aspirin) and one with "third of the". On the whole wiki today (4 topics, every
// correction ever): 1 page and 2 cards, each a phrase still true where it stands.
// Question boxes count: the inhaler's wrong share was in one, as the premise of the question.
const GRAM_STOP = new Set('a an and are as at be by for from how in into is it its no not of on one or so that the their this to two was what when where which who why with'.split(' '));
const RARE_RUN = 5;
const runWords = t => noCode(String(t || '')).toLowerCase().replace(/\]\([^)\s]*\)/g, ']').replace(/[–—−]/g, '-')
  .match(/[\p{L}\p{N}](?:[\p{L}\p{N}.,'’%-]*[\p{L}\p{N}%])?/gu) || [];
const runAt = (w, i) => (w.slice(i, i + 3).some(x => !GRAM_STOP.has(x)) ? w.slice(i, i + 3).join(' ') : null);
function gramsOf(t) {
  const w = runWords(t), out = new Set();
  for (let i = 0; i + 3 <= w.length; i++) { const g = runAt(w, i); if (g) out.add(g); }
  return out;
}
// the runs found, joined back into the phrases of the text they stand in, longest first
function phrasesIn(text, hits) {
  const w = runWords(text), want = new Set(hits), spans = [];
  for (let i = 0; i + 3 <= w.length; i++) {
    if (!want.has(runAt(w, i))) continue;
    const last = spans.at(-1);
    if (last && i <= last[1]) last[1] = i + 3; else spans.push([i, i + 3]);
  }
  return [...new Set(spans.map(([a, b]) => w.slice(a, b).join(' ')))].sort((a, b) => b.split(' ').length - a.split(' ').length);
}
// -> the runs a message's corrections took out (none for a message never corrected)
function removedWording(e) {
  if (!e?.versions?.length) return [];
  const now = gramsOf(e.text), out = new Set();
  for (const v of e.versions) for (const g of gramsOf(v.text)) if (!now.has(g)) out.add(g);
  return [...out];
}
// The wiki's texts with their runs, and on how many texts each run stands: chapter pages, term
// pages, each glossary card and the cheat sheet. -> { texts: [{ file, card?, sheet?, text, grams }], df }
function wikiTexts(slug, { docs = null, G = null } = {}) {
  docs ||= [...S.readPages(slug).map(p => ({ file: `pages/${p.name}.md`, text: p.text })), ...S.readTermPages(slug).map(p => ({ file: `terms/${p.name}.md`, text: p.text }))];
  G ||= S.readGlossary(slug);
  const texts = [...docs.map(d => ({ file: d.file, text: d.text })), ...G.map(g => ({ file: 'glossary.md', card: g.term, text: [g.short, g.body, g.roots, g.hook, g.local].filter(Boolean).join('\n\n') }))];
  const sheet = S.readText(path.join(S.topicDir(slug), 'cheatsheet.md'), '');
  if (sheet.trim()) texts.push({ file: 'cheatsheet.md', sheet: true, text: sheet });
  const df = new Map();
  for (const x of texts) { x.grams = gramsOf(x.text); for (const g of x.grams) df.set(g, (df.get(g) || 0) + 1); }
  return { texts, df };
}
// -> [{ file, card?, cites, hits: [runs], phrases }], most runs first: where a corrected message's old wording may still stand
function oldWordingOn(W, e, removed = removedWording(e)) {
  const rare = removed.filter(g => (W.df.get(g) || 0) > 0 && W.df.get(g) <= RARE_RUN);
  if (!rare.length) return [];
  const cite = new RegExp(`msg:(?:[a-z0-9-]+/)?${e.id.replace(/\./g, '\\.')}(?![0-9])`), out = [];
  for (const x of W.texts) {
    const hits = rare.filter(g => x.grams.has(g));
    if (hits.length < 3) continue;
    const phrases = phrasesIn(x.text, hits);
    if (phrases[0]?.split(' ').length >= 5) out.push({ file: x.file, ...(x.card ? { card: x.card } : {}), ...(x.sheet ? { sheet: true } : {}), cites: cite.test(x.text), hits, phrases });
  }
  return out.sort((a, b) => b.hits.length - a.hits.length);
}
// For `post --corrects`: the texts that may still say what message `id` said before. -> as oldWordingOn
function oldWording(slug, id, { J = null } = {}) {
  const e = (J || S.readJournal(slug)).find(x => x.id === id);
  const removed = removedWording(e);
  return removed.length ? oldWordingOn(wikiTexts(slug), e, removed) : [];
}
const whereSaid = x => (x.card ? `the glossary card "${x.card}"` : x.sheet ? 'the cheat sheet (cheatsheet.md)' : x.file);

const weight = d => d.findings.reduce((n, f) => n + (f.weight || f.n || 0), 0);
// How many of each kind, as a reader would count them: findings that share a key are one (a fog line
// found two ways is one line; a block pasted on five pages is one block, listed on each of them).
// 56 duplicate flags were 17 blocks on one topic, and the maintenance run plans from these numbers.
function counts(docs) {
  const n = {}, seen = new Set();
  let i = 0;
  for (const d of docs) for (const f of d.findings) {
    const k = `${f.type}\0${f.key || '#' + i++}`;
    if (seen.has(k)) continue;
    seen.add(k); n[f.type] = (n[f.type] || 0) + 1;
  }
  return n;
}   // lessons since: the more, the more the page has to catch up with
// How far the cheat sheet (cheatsheet.md) is behind the lessons. The learner finds it "very nice
// but not up to date … these are useful as I'm learning about the topic" (2026-12-04): no step of
// the process wrote it after the first lessons, so it stopped where they were then. The sheet is
// the few facts and pictures a learner reaches for while learning (docs/formats.md), so what makes
// it stale is a skill that rose a level since it last changed: something new is known well enough
// to be worth a glance. -> { exists, at (ISO, or null), words, rose: [{ id, name, from, to, msg }],
// terms: [names first taught since], days }
function cheatsheetState(slug) {
  const file = path.join(S.topicDir(slug), 'cheatsheet.md');
  const text = S.readText(file, '');
  let at = null;
  try { at = require('fs').statSync(file).mtime.toISOString(); } catch {}
  // (a fresh clone dates every file "now": a file unchanged since its last commit is as old as that commit)
  if (at && !process.env.LEARN_NO_GIT) try {
    const git = (...a) => execFileSync('git', a, { cwd: S.topicDir(slug), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }).trim();   // (no index lock: a commit may be on its way)
    const c = git('log', '-1', '--format=%cI', '--', 'cheatsheet.md'), dirty = git('status', '--porcelain', '--', 'cheatsheet.md');
    if (c && !dirty && new Date(c).toISOString() < at) at = new Date(c).toISOString();
  } catch {}
  const body = text.replace(/^#[^\n]*\n/, '').trim();
  const J = S.readJournal(slug), meta = S.loadTopicMeta(slug), metaIds = S.metaIds(J);
  const best = new Map();   // skill -> its rise since then (from the first level to the last)
  for (const e of J) {
    if (e.kind !== 'level' || metaIds.has(e.id) || (at && e.ts <= at) || !(Number(e.to) > Number(e.from))) continue;
    const k = String(e.skill), b = best.get(k);
    best.set(k, { id: k, name: S.findSkill(meta, k)?.name || '', from: b ? b.from : e.from, to: e.to, msg: e.id });
  }
  const rose = [...best.values()].filter(x => Number(x.to) > Number(x.from)).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  let terms = [];
  try {
    const G = S.readGlossary(slug), m = termMatcher(G), first = new Map();
    for (const e of J) if (e.role === 'tutor' && e.kind === 'message' && e.text && !metaIds.has(e.id)) for (const x of m.find(noCode(e.text), { skills: e.skills })) if (!first.has(x.entry.term)) first.set(x.entry.term, e.ts);
    terms = at ? [...first].filter(([, ts]) => ts > at).map(([t]) => t) : [];
  } catch {}
  return { exists: !!body, at, words: words(body), rose, terms, days: at ? Math.floor((Date.now() - Date.parse(at)) / 86400e3) : null };
}
// Behind: a skill rose a level since it changed, or many terms were first taught (levels move
// slowly at the start of a chapter, while its words arrive by the dozen).
const CS_TERMS = 8;
const behind = c => c.exists && (c.rose.length > 0 || c.terms.length >= CS_TERMS);
// One line on it, for `bin/learn resume` and `bin/learn wiki`.
function cheatsheetLine(c) {
  if (!c.exists) return 'Cheat sheet: empty. Start it once a few things are worth a glance (docs/protocol.md, "The cheat sheet").';
  const when = `last changed ${c.at.slice(0, 10)}${c.days ? ` (${c.days} day${c.days > 1 ? 's' : ''} ago)` : ''}`;
  const terms = c.terms.length ? `${c.terms.length} term${c.terms.length > 1 ? 's' : ''} first taught since (${c.terms.slice(0, 8).join(', ')}${c.terms.length > 8 ? ', …' : ''})` : '';
  if (!behind(c)) return `Cheat sheet: ${when}, ${c.words} words; no skill rose a level since${terms ? `, ${terms}` : ''}: current.`;
  const list = c.rose.slice(0, 8).map(x => `${x.id}${x.name ? ' ' + x.name : ''} ${x.from}→${x.to}`).join('; ');
  return `Cheat sheet: ${when}, BEHIND: ${[c.rose.length ? `${c.rose.length} skill${c.rose.length > 1 ? 's' : ''} rose a level since (${list}${c.rose.length > 8 ? `; … ${c.rose.length - 8} more` : ''})` : '', terms].filter(Boolean).join(', ')}.`
    + ' Add what they made worth a glance (docs/protocol.md, "The cheat sheet").';
}

const ORDER = ['link', 'old', 'untold', 'orphan', 'fog', 'ahead', 'dup', 'size', 'behind', 'stale', 'nofog'];
const UNTOLD_LINES = 3;   // per page, in the full report
function report(r, { all = false, limit = 40 } = {}) {
  const L = [];
  const total = r.docs.reduce((n, d) => n + d.words, 0);
  L.push(`${r.slug}: ${r.pages.length} chapter page(s), ${r.terms.length} term page(s), ${total} words${r.lastLesson ? ` · last lesson ${r.lastLesson.slice(0, 10)}` : ''}`);
  L.push(cheatsheetLine(cheatsheetState(r.slug)));
  L.push(r.lead ? `Main page lead: pages/${LEAD}.md, ${r.lead.words} words, written ${r.lead.mtime.slice(0, 10)}`
    : `Main page lead: none (pages/${LEAD}.md; the main page is generated either way, the lead is its opening prose: docs/formats.md)`);
  if (r.pages.length) {
    L.push('', 'Chapter pages (skills they link, with the level now):');
    const w = Math.max(...r.pages.map(d => d.name.length));
    for (const d of r.pages) L.push(`  ${d.name.padEnd(w)}  ${String(d.words).padStart(5)} w  ${d.mtime.slice(0, 10)}  ${d.skills.map(id => `${id}:${r.level(id)}`).join(' ') || '(links no skill: it is listed under no chapter of the main page)'}`);
  }
  if (r.uncovered.length) L.push('', `Skills at level 2+ that no chapter page links (${r.uncovered.length}): ${r.uncovered.map(s => `${s.id} ${s.name} (level ${s.level}, ${s.lessons} lessons)`).join('; ')}`);
  for (const c of r.lonely || []) L.push('', `Chapter ${c.id} ${c.name} taught over ${c.lessons} lessons has no chapter page of its own (no page sits under it on the main page: a page goes under the chapter most of its skill links point into)`);
  if (r.noPage.length) L.push('', `Terms from the lessons without a page (${r.noPage.length}): ${r.noPage.slice(0, all ? Infinity : 30).map(t => `${t.term} (${t.lessons})`).join(', ')}${!all && r.noPage.length > 30 ? `, … ${r.noPage.length - 30} more with --all` : ''}`);
  if (r.cards?.length) {
    L.push('', `Glossary cards (and the cheat sheet) that may still say what a lesson said before its correction (${r.cards.length}; corrections of the last two weeks, while the text has the old words):`);
    for (const x of r.cards) L.push(`  ${x.where}: ${x.id} (${x.c.id}, ${x.c.ts.slice(0, 10)}: ${clip(x.c.note || '', 80)}): "${x.phrases.slice(0, 2).map(p => clip(p, 70)).join('", "')}"`);
  }
  if (r.openQuestions?.length) {
    L.push('', `Open questions (${r.openQuestions.length}): what they ask is not to be written on a page yet, not even as a hint, or the page answers them for the learner. Each with its rubric and the pages near it:`);
    for (const q of r.openQuestions) {
      L.push(`  ${q.id} (${q.how}${q.skills.length ? `, skill ${q.skills.join(',')}` : ''}): ${clip(q.box, 160)}`);
      L.push(`      answer needs: ${q.expect ? clip(q.expect, 200) : '(no rubric stored)'}`);
      if (q.pages.length) L.push(`      pages near it: ${q.pages.slice(0, 10).join(', ')}${q.pages.length > 10 ? ` (+${q.pages.length - 10})` : ''}`);
    }
  }
  const nowhere = (r.untold || []).filter(x => !x.page);
  if (nowhere.length) L.push('', `Explained in the lessons, on no page, and no page near it (${nowhere.length}):`, ...nowhere.slice(0, all ? Infinity : 5).map(x => `  ${x.id}${x.skills.length ? ` (skill ${x.skills.join(', ')})` : ''}${x.fold ? ', folded there' : ''}: "${x.text}"`));
  const flagged = r.docs.filter(d => d.findings.length).map(d => ({ d, rank: Math.min(...d.findings.map(f => ORDER.indexOf(f.type))) }))
    .sort((a, b) => a.rank - b.rank || weight(b.d) - weight(a.d) || b.d.findings.length - a.d.findings.length || a.d.file.localeCompare(b.d.file));
  const n = counts(r.docs);
  const NAMES = { link: 'broken links', old: 'what a corrected lesson said before', orphan: 'pages no term owns', fog: 'fog lines that may have lifted', ahead: 'links to untaught skills outside fog', untold: 'passages of lessons no page tells', dup: 'blocks pasted on three pages or more', size: 'long or stub', behind: 'chapter pages behind the lessons', stale: 'terms taught again since', nofog: 'term pages without fog' };
  L.push('', flagged.length ? `To look at: ${flagged.length} of ${r.docs.length} pages (${ORDER.filter(t => n[t]).map(t => `${n[t]} ${NAMES[t]}`).join(', ')})` : `Nothing flagged in ${r.docs.length} pages.`);
  const shown = all ? flagged : flagged.slice(0, limit);
  for (const { d } of shown) {
    L.push(`  ${d.file}${d.kind === 'term' && d.term ? ` ("${d.term.term}")` : ''} · ${d.words} w · ${d.mtime.slice(0, 10)}${d.read ? ` (read ${d.read.slice(0, 10)})` : ''}`);
    let n = 0;
    const left = d.findings.filter(f => f.type === 'untold').length - UNTOLD_LINES;
    for (const f of d.findings.slice().sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type) || (a.type === 'untold' ? b.weight - a.weight : 0))) {
      if (f.type === 'untold' && !all && ++n > UNTOLD_LINES) { if (n === UNTOLD_LINES + 1) L.push(`    · … ${left} more passages no page tells (--only untold)`); continue; }
      L.push(`    · ${f.text}`);
    }
  }
  if (shown.length < flagged.length) L.push(`  … ${flagged.length - shown.length} more pages (the least pressing kinds last): --all lists every one, --only old|untold|fog|ahead|link|dup|size|behind|stale|nofog one kind`);
  return L.join('\n');
}

function cli(argv, { flags, topicOf }) {
  const f = flags(argv, { topic: 'string', all: 'bool', only: 'string', json: 'bool', read: 'bool' });
  // --read <file>…: these pages were read against the lessons and rightly left as they were
  if (f.read) {
    const slug = topicOf(f, true);
    let files;
    try { files = markRead(slug, f._); } catch (e) { console.error('learn: ' + e.message); process.exit(1); }
    console.log(`read: ${files.join(', ')} (${S.shown(path.join(S.topicDir(slug), READ_FILE))}): what came before now no longer flags them; an edit or a later lesson does. Commit it with your other changes.`);
    return;
  }
  const topics = f.topic || f._[0] ? [topicOf(f, true)] : S.listTopics();
  const out = [];
  for (const slug of topics) {
    const r = reviewTopic(slug);
    if (f.only) { const want = new Set(f.only.split(',')); for (const d of r.docs) d.findings = d.findings.filter(x => want.has(x.type)); if (!want.has('old')) r.cards = []; if (!want.has('untold')) r.untold = []; }
    if (f.json) out.push({ topic: slug, lead: !!r.lead, cheatsheet: cheatsheetState(slug), uncovered: r.uncovered, lonely: r.lonely, noPage: r.noPage, openQuestions: r.openQuestions, untold: r.untold, cards: r.cards.map(x => ({ card: x.card, file: x.file, id: x.id, correction: x.c.id, ts: x.c.ts, note: x.c.note, phrases: x.phrases })), pages: r.docs.map(d => ({ file: d.file, kind: d.kind, title: d.title, words: d.words, mtime: d.mtime, skills: d.skills.map(id => ({ id, level: r.level(id) })), findings: d.findings })) });
    else out.push(report(r, { all: f.all || !!f.only }));
  }
  console.log(f.json ? JSON.stringify(out, null, 1) : out.join('\n\n'));
}

module.exports = { reviewTopic, report, counts, cli, markRead, splitFog, teaches, debt, oldWording, oldWordingOn, wikiTexts, whereSaid, LEAD, READ_FILE, cheatsheetState, cheatsheetLine, cheatsheetBehind: behind };
