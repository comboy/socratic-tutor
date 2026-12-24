// A read-only copy of the learning, to show someone (bin/learn readonly; feedback #204): a folder
// of plain files that any static web server serves (or `python3 -m http.server`), on a machine
// with no agent and no Node. There is no server code in it at all, so there is nothing to write
// to and nothing to break in: what is safe to expose is what isn't there.
//
// The folder is the app's own web/ and, under api/, the answers the server would give for the
// chosen topics, as files (api/topic/<slug>.json …): web/js/readonly.js answers the UI's requests
// from them and leaves out every way to write. All its paths are relative, so it works at any
// sub-path of a site (https://host/learn-demo/).
//
// The copy leaves the machine, so it holds what shows the learning and no more (docs/how-it-works.md,
// "A read-only copy"): the chosen topics' conversations, wiki, map, cheat sheet, glossary, visuals,
// pictures and the attached images and PDFs their messages show. Never in it: what is marked
// private (the learner's health, docs/formats.md ":::private", and their messages tagged with
// `bin/learn private`), app talk (`meta`), the feedback queue, reports, decisions, state/,
// config.json, the access token, other attached files. Only with --learner: the learner model
// (profile.md, knowledge.md, the pills), the tutor's notes about them (notes.json beyond their own
// questions, the skills' misconceptions and notes in topic.json, progress.md, log.md) and their asides to the tutor ("> …" lines).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('./store');
const P = require('./payloads');
const F = require('./uploads');
const { withoutPrivate } = require('../web/js/markup.js');

const WEB = path.join(S.CODE, 'web');
const FLAG = 'window.LEARN_READONLY';   // in the copy's index.html: what tells a copy from any other folder
const VISUAL = /^(_kit|[a-z0-9][a-z0-9-]*)\.js$/;
// an SVG opened by itself is a page of the site the copy is on: one that could run anything there
// stays out (a picture from Wikimedia Commons never has any; app/server.js serves them with
// script-src 'none', which a static server doesn't)
const ACTIVE_SVG = /<script|<foreignObject|\son[a-z]+\s*=|javascript:/i;
const SHOWN = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']);   // attached files a message shows itself (attach.js)

const inside = (p, root) => { const r = path.relative(root, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
const real = p => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

// Where the copy may go: an empty or missing folder, or an earlier copy (replaced whole). Never
// inside the data home (it would be committed with the data) or the code checkout (which is meant
// to be shared: personal learning would end up in it).
function target(dir) {
  const d = path.resolve(dir);
  for (const [root, what] of [[S.ROOT, 'the data home'], [S.CODE, 'the code checkout (it is meant to be shared)']]) {
    if (inside(real(d), real(root)) || inside(d, path.resolve(root))) throw new Error(`${d} is inside ${what}: put the copy somewhere else (e.g. ${path.join(os.homedir(), 'learn-readonly')})`);
  }
  if (fs.existsSync(d)) {
    if (!fs.statSync(d).isDirectory()) throw new Error(`${d} is a file`);
    const names = fs.readdirSync(d);
    if (names.length) {
      let idx = '';
      try { idx = fs.readFileSync(path.join(d, 'index.html'), 'utf8'); } catch {}
      if (!idx.includes(FLAG)) throw new Error(`${d} is not empty and isn't an earlier read-only copy: pick an empty or new folder`);
      for (const n of names) fs.rmSync(path.join(d, n), { recursive: true, force: true });
    }
  }
  fs.mkdirSync(d, { recursive: true });
  return d;
}

// every string in a payload without its :::private blocks (markup.js withoutPrivate)
function scrub(v) {
  if (typeof v === 'string') return v.includes(':::') ? withoutPrivate(v) : v;
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x)]));
  return v;
}

// A topic's journal for others' eyes. -> { journal, dropped: { private, meta }, files: [{ name, type }], filesOut }
function journalFor(J, { learner }) {
  const priv = S.privateIds(J), meta = S.metaIds(J);
  const drop = new Set(priv);
  // app talk (and bookkeeping that names it): out of the learning record, so out of the copy;
  // tag entries themselves stay (the UI reads them), but not the ones that name private messages
  for (const e of J) if (meta.has(e.id) && e.kind !== 'tag') drop.add(e.id);
  const out = [], files = [];
  let filesOut = 0, privN = 0, metaN = 0;
  for (const e0 of J) {
    if (drop.has(e0.id)) { if (priv.has(e0.id)) privN++; else metaN++; continue; }
    if (e0.kind === 'tag' && e0.tag === 'private') continue;
    if (e0.target && drop.has(e0.target)) continue;   // the grade of a message left out, a correction of one
    const e = { ...e0 };
    delete e.cid;
    for (const k of ['replyTo', 'quote']) if (e[k] && drop.has(e[k])) delete e[k];
    if (!learner) delete e.toTutor;
    if (e.files) {
      const keep = e.files.filter(f => SHOWN.has(F.typeOf(f.name)));
      filesOut += e.files.length - keep.length;
      files.push(...keep);
      if (keep.length) e.files = keep; else delete e.files;
    }
    out.push(e);
  }
  return { journal: out, dropped: { private: privN, meta: metaN }, files, filesOut };
}

const writeJSON = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, P.forBrowser(body)); };
function copyFiles(from, to, ok) {
  let names = [];
  try { names = fs.readdirSync(from); } catch { return 0; }
  let n = 0;
  for (const f of names) {
    const src = path.join(from, f);
    if (!fs.statSync(src).isFile() || !ok(f)) continue;
    fs.mkdirSync(to, { recursive: true });
    fs.copyFileSync(src, path.join(to, f));
    n++;
  }
  return n;
}

// The app's page, made relative and marked: the flag the UI reads (web/js/readonly.js), the
// readonly class before the first paint, and a request to search engines not to index it.
function indexPage(info) {
  let html = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
  html = html.replace(/(\s(?:href|src))="\/(?!\/)/g, '$1="');
  html = html.replace(/<html([^>]*)>/, '<html$1 class="readonly">');
  html = html.replace(/<title>[^<]*<\/title>/, '<title>learn · read-only copy</title>');
  const flag = `<meta name="robots" content="noindex, nofollow">\n<script>${FLAG} = ${JSON.stringify(info).replace(/</g, '\\u003c')};</script>\n`;
  return html.replace(/(<meta charset[^>]*>\n?)/, `$1${flag}`);
}

// a term without its `local:` line (its name or use where the learner lives)
const noLocal = ({ local, ...g }) => g;
// -> { dir, topics: [{ slug, title, messages, pages, terms, media, visuals, files, left: {…} }], left: [what was left out], learner }
function make({ dir, topics = null, learner = false, now = new Date() } = {}) {
  const all = S.listTopics();
  const chosen = topics && topics.length ? topics : all;
  const unknown = chosen.filter(t => !all.includes(t));
  if (unknown.length) throw new Error(`no topic ${unknown.join(', ')} (topics: ${all.join(', ') || 'none'})`);
  if (!chosen.length) throw new Error('there are no topics to copy yet');
  const d = target(dir || path.join(os.homedir(), 'learn-readonly'));

  fs.cpSync(WEB, d, { recursive: true });
  // the components' browser files, where the app's pages import them from (app/components.js)
  for (const c of require('./components').webDirs()) fs.cpSync(c.dir, path.join(d, 'components', c.name, 'web'), { recursive: true });
  // the UI's language as the server gives it (nothing to choose in a copy)
  fs.writeFileSync(path.join(d, 'js', 'settings.js'), P.settingsJs());
  const info = { made: now.toISOString(), topics: chosen, learner: !!learner };
  fs.writeFileSync(path.join(d, 'index.html'), indexPage(info));

  const report = { dir: d, topics: [], learner: !!learner, left: [] };
  const sum = { private: 0, meta: 0, filesOut: 0, svgOut: [] };
  for (const slug of chosen) {
    const t = P.topic(slug, { among: chosen });
    const j = journalFor(t.journal, { learner });
    t.journal = j.journal;
    if (!learner) {
      t.notes = { ...(t.notes && !t.notes.error ? t.notes : {}), items: (t.notes?.items || []).filter(n => n.kind === 'question') };
      t.progress = '';
      t.log = '';
      // the skills' `misconceptions` (the confusions seen in this learner, docs/formats.md) and the
      // tutor's `notes` on a skill are the learner model too: the same as notes.json's misconception items
      const bare = s => { const o = { ...s }; delete o.misconceptions; delete o.notes; if (Array.isArray(o.children)) o.children = o.children.map(bare); return o; };
      t.meta = { ...t.meta, skills: (t.meta.skills || []).map(bare) };
      t.glossary = t.glossary.map(noLocal);
    }
    writeJSON(path.join(d, 'api', 'topic', `${slug}.json`), scrub(t));
    const media = copyFiles(S.mediaDir(slug), path.join(d, 'media', slug), f => {
      if (!S.MEDIA_NAME.test(f)) return false;
      if (f.endsWith('.svg') && ACTIVE_SVG.test(fs.readFileSync(path.join(S.mediaDir(slug), f), 'utf8'))) { sum.svgOut.push(`${slug}/${f}`); return false; }
      return true;
    });
    const visuals = copyFiles(path.join(S.topicDir(slug), 'visuals'), path.join(d, 'visuals', slug), f => VISUAL.test(f));
    let files = 0;
    for (const f of j.files) {
      const src = F.file(slug, f.name);
      if (!src) continue;
      fs.mkdirSync(path.join(d, 'uploads', slug), { recursive: true });
      fs.copyFileSync(src, path.join(d, 'uploads', slug, f.name));
      files++;
    }
    if (learner) writeJSON(path.join(d, 'api', 'pill', `${slug}.json`), scrub({ topic: slug, text: require('./pill').pill(slug) }));
    sum.private += j.dropped.private; sum.meta += j.dropped.meta; sum.filesOut += j.filesOut;
    report.topics.push({ slug, title: t.meta.title, messages: j.journal.filter(e => ['message', 'answer', 'ask', 'action', 'start'].includes(e.kind)).length,
      pages: t.pages.length, terms: t.termPages.length, media, visuals, files });
  }
  writeJSON(path.join(d, 'api', 'topics.json'), P.topics(chosen));
  writeJSON(path.join(d, 'api', 'glossaries.json'), scrub(P.glossaries(chosen).map(g => (learner ? g : { ...g, terms: g.terms.map(noLocal) }))));
  const l = P.learner();
  writeJSON(path.join(d, 'api', 'learner.json'), scrub({
    profile: learner ? l.profile : '', instructions: learner ? l.instructions : '', knowledge: learner ? l.knowledge : '', feedback: '',
    reading: learner ? l.reading : '', readingAt: learner ? l.readingAt : null, readingArchive: learner ? l.readingArchive : '',
    topics: l.topics.filter(x => chosen.includes(x.slug)),
  }));
  fs.writeFileSync(path.join(d, 'README.txt'), [
    `A read-only copy of a learning record, made ${info.made.slice(0, 10)} with bin/learn readonly.`,
    'Plain files: serve this folder with any static web server, at any path (it has no server code',
    'and nothing in it can be changed from the browser). To look at it here:',
    '  python3 -m http.server 8000 --bind 127.0.0.1    (then open http://localhost:8000/)',
    'Making it again in the same folder replaces it.', ''].join('\n'));

  const others = all.filter(x => !chosen.includes(x));
  if (others.length) report.left.push(`the other topics: ${others.join(', ')}`);
  if (sum.private) report.left.push(`${sum.private} message${sum.private > 1 ? 's' : ''} marked private (bin/learn private), and every :::private block`);
  else report.left.push('every :::private block (none of the messages is tagged private)');
  if (sum.meta) report.left.push(`${sum.meta} app-talk entr${sum.meta > 1 ? 'ies' : 'y'} (about the app, not the lesson)`);
  if (sum.svgOut.length) report.left.push(`${sum.svgOut.length} SVG picture${sum.svgOut.length > 1 ? 's' : ''} with script in ${sum.svgOut.length > 1 ? 'them' : 'it'}, which a web server would run on its site: ${sum.svgOut.join(', ')}`);
  if (sum.filesOut) report.left.push(`${sum.filesOut} attached file${sum.filesOut > 1 ? 's' : ''} that aren't images or PDFs`);
  if (!learner) report.left.push('the learner model (learner/profile.md, knowledge.md, reading.md, pills), the tutor\'s notes about the learner (notes.json beyond their own questions, the skills\' misconceptions and notes, progress.md, log.md), their asides to the tutor ("> …" lines), the glossary\'s notes on where they live (`local:`): --learner puts them in');
  report.left.push('feedback.md, decisions, needs-you, reports, state/, config.json, the access token, attached files no message shows, rubrics and answer keys');
  return report;
}

// bin/learn readonly [dir] [--topic a,b] [--learner]
function cli(argv) {
  const f = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--learner') f.learner = true;
    else if (a === '--topic' || a === '--topics') f.topic = argv[++i];
    else if (/^--topics?=/.test(a)) f.topic = a.slice(a.indexOf('=') + 1);
    else if (a === '-h' || a === '--help') f.help = true;
    else if (a.startsWith('-')) throw new Error(`unknown option ${a}\nusage: readonly [dir] [--topic a,b] [--learner]`);
    else f._.push(a);
  }
  if (f.help) { console.log('usage: readonly [dir] [--topic a,b] [--learner]   a read-only copy of your learning as plain files, to put on any web server (default dir: ~/learn-readonly)'); return; }
  if (f._.length > 1) throw new Error(`one folder, got ${f._.length}: ${f._.join(' ')}`);
  const topics = f.topic ? String(f.topic).split(',').map(s => s.trim()).filter(Boolean) : null;
  const r = make({ dir: f._[0], topics, learner: !!f.learner });
  const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
  console.log(`A read-only copy in ${r.dir}\n\nIn it:`);
  for (const t of r.topics) console.log(`  ${t.slug} (${t.title}): ${n(t.messages, 'message')}, ${n(t.pages, 'wiki page')}, ${n(t.terms, 'term page')}, ${n(t.media, 'picture')}, ${n(t.visuals, 'visual file')}, ${n(t.files, 'attached file')}`);
  if (r.learner) console.log('  the learner model and the tutor\'s notes (--learner)');
  console.log('\nLeft out:');
  for (const x of r.left) console.log('  ' + x);
  console.log(`\nIt is plain files: copy the folder to any web server, at any path (no Node, no agent; nothing in it can change anything).\nLook at it here first:\n  python3 -m http.server 8000 --bind 127.0.0.1 --directory ${JSON.stringify(r.dir)}    then open http://localhost:8000/`);
}

module.exports = { make, cli, FLAG };
