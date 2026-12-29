// Was this said in the lessons? `bin/learn taught [topic] "fact" ["fact" …]`: for each statement the
// sentences of the lessons that come closest, whether the learner has shown it since, and the wiki
// page that has it; "nothing close" when nothing is.
//
// Why: a topic of 1900 journal entries can't be held in mind, and the ways to look things up asked
// for the right word (`grep`) or the right skill (`msgs`, `shown`). A learner insisted for six
// messages that a fact was never given; it had been, twice, days before, in other words (2026-12-29),
// and their suggestion was a tool that checks "whether facts needed to reason out given question were
// provided" (#319). They thought of statements tagged with keywords. A list like that is kept by hand
// by every tutor in the middle of a lesson, and is wrong from the first one forgotten, or the first
// lesson corrected; the journal already is the record, so this reads it, as it stands now.
//
// How: every sentence of the lessons, the pages and the cards is reduced to its words (endings
// folded) and to the glossary terms it names by any of their names. A statement is compared with a
// sentence by how much of what it says is there: each of its words weighs as much as it is rare in
// the topic, and counts in full in the sentence, less in the ones around it (a lesson's "it" is named
// a line earlier). So the score is a share, 0 to 1, that means the same in every topic, which a search
// engine's ranking (BM25) doesn't give: it always has a first result.
// What it can't see: that a sentence says the opposite, or the same in quite other words. So it prints
// the sentence, to be read, and the words of the statement that are missing from it.
//
// `untold` (for `bin/learn wiki`) runs it the other way: which passages of the lessons no page tells.
'use strict';
const S = require('./store');
const path = require('path');
const { plainNames } = require('../web/js/markup.js');

// words that say nothing about the subject
const STOP = new Set(('a an and are as at be been being but by can could did do does doing done each else for from get gets got had has have having he her here his how i if in into is it its itself just let like may me might more most much my no nor not of off on one only onto or other our out over own per she should so some such than that the their them then there these they thing things this those through to too under up upon us very via was we were what when where which while who whom whose why will with within would yes yet you your '
  + 'also about after again because before between both during every many same still thus till until called means mean meaning say says said exactly really simply actually usually mostly mainly don doesn didn isn aren wasn weren hasn haven hadn couldn wouldn shouldn can won t s re ve ll d m').split(' '));
const DIGIT = /^\d/;
// a light stemmer (English endings; another language's words mostly pass through whole)
const stems = new Map();
function stem(w) {
  let r = stems.get(w);
  if (r !== undefined) return r;
  r = w;
  if (!DIGIT.test(r) && r.length > 3) {
    if (/ies$/.test(r) && r.length > 4) r = r.slice(0, -3) + 'y';
    else if (/(ss|sh|ch|x|z)es$/.test(r)) r = r.slice(0, -2);
    else if (/[^sui]s$/.test(r)) r = r.slice(0, -1);
    if (/(at|is|iz)ion$/.test(r) && r.length > 7) r = r.slice(0, -3);
    else if (/ing$/.test(r) && r.length > 5 && /[aeiouy]/.test(r.slice(0, -3))) r = r.slice(0, -3);
    else if (/ed$/.test(r) && r.length > 4 && /[aeiouy]/.test(r.slice(0, -2))) r = r.slice(0, -2);
    else if (/ly$/.test(r) && r.length > 5) r = r.slice(0, -2);
    if (/([bdgklmnprt])\1$/.test(r) && r.length > 4) r = r.slice(0, -1);
    if (r.length > 3) r = r.replace(/e$/, '').replace(/y$/, 'i');
  }
  stems.set(w, r);
  return r;
}
const WORD = /\d+(?:[.,]\d+)*|\p{L}[\p{L}\p{N}]*(?:['’]\p{L}+)?/gu;
const rawWords = t => String(t).normalize('NFKC').match(WORD) || [];
// one idea in the words lessons, rubrics and pages swap freely, and the past forms the stemmer can't fold
const SAME = new Map(`rise: rises rising rose risen raise raises raised raising increase increases increased increasing higher grow grows climb climbs climbed
fall: falls falling fell fallen drop drops dropped dropping decrease decreases decreased decreasing lower lowers lowered lowering reduce reduces reduced reducing sink sinks
lack: lacks lacking deficiency deficient shortage short shortfall missing without
big: large larger bigger huge enlarged
small: smaller tiny
block: blocks blocked blocking inhibit inhibits inhibited inhibiting disable disables disabled
make: makes made making produce produces produced producing
begin: begins began start starts started starting
fast: faster fastest quick quickly rapid rapidly
break: breaks broke broken
send: sent
bind: bound binds
take: took taken takes
give: gave given gives
keep: kept
hold: held
lose: lost loses loss
leave: left leaves
carry: carries carried`.split('\n').flatMap(l => { const [to, from] = l.split(': '); return [[to, to], ...from.split(' ').map(w => [w, to])]; }));
const bare = w => w.toLowerCase().replace(/['’]\p{L}+$/u, '');   // "doesn't", "it's": the word before the apostrophe
const norm = w => SAME.get(w.toLowerCase()) || stem(w.toLowerCase().replace(/['’]\p{L}+$/u, '').replace(/^(\d+),(?=\d{3}\b)/, '$1'));

// The names of the glossary, by their first word -> [{ words: [stems], id, caps }], longest first.
// A term's token is "#<n>": a sentence that says "TG" and one that says "triglycerides" share it.
function namesOf(G) {
  const by = new Map();
  G.forEach((g, i) => {
    for (const f of new Set([g.term, ...(g.aliases || []), ...(g.scoped || []).map(x => x.form), g.full].filter(Boolean))) {
      const raw = rawWords(f), words = raw.map(norm);
      if (!words.length || (words.length === 1 && words[0].length < 2)) continue;
      // a short name in capitals ("TG", "CO") is that name only in capitals, where a tutor writes it
      const caps = raw.length === 1 && raw[0].length <= 4 && raw[0] === raw[0].toUpperCase() && /\p{Lu}/u.test(raw[0]);
      if (!by.has(words[0])) by.set(words[0], []);
      by.get(words[0]).push({ words, id: '#' + i, caps: caps ? raw[0] : null });
    }
  });
  for (const l of by.values()) l.sort((a, b) => b.words.length - a.words.length);
  return by;
}
// -> [{ word, at: [stems it stands for], id }]: the statement's or sentence's parts in order, a term as one
function parts(text, names) {
  const raw = rawWords(text), w = raw.map(norm), out = [];
  for (let i = 0; i < w.length;) {
    const hit = (names.get(w[i]) || []).find(n => n.words.every((x, k) => w[i + k] === x) && (!n.caps || raw[i].startsWith(n.caps)));
    const n = hit ? hit.words.length : 1;
    const words = [];
    for (let k = i; k < i + n; k++) if (!STOP.has(bare(raw[k])) && (w[k].length > 1 || DIGIT.test(w[k]))) words.push(w[k]);
    if (hit || words.length) out.push({ word: raw.slice(i, i + n).join(' '), words, id: hit?.id || null });
    i += n;
  }
  return out;
}
function tokens(text, names) {
  const out = new Set();
  for (const p of parts(text, names)) { if (p.id) out.add(p.id); for (const w of p.words) out.add(w); }
  return out;
}

// A text as sentences, in blocks (a paragraph, a list with the line that introduces it, a table row):
// -> [{ text, where: 'open' | 'fold' | 'question', block, line }]. Drawings and code are left out, and
// a question's options (three of four are false). `fog: false` leaves out what a page keeps in :::fog,
// `private: false` what a lesson keeps in :::private.
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const plain = s => plainNames(s).replace(/\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, '$1').replace(/\\k\{[^{}]*\}/g, '').replace(/\\(?:[a-zA-Z]+|[,;!])/g, ' ').replace(/[*_`$]|[{}]/g, '').replace(/\s+/g, ' ').trim();
function sentences(text, { privates = true } = {}) {
  const src = String(text || '');
  const out = [], stack = [];
  // the real names and details hung on plain words ([the sensors](more:baroreceptors | …), tip:): seen on hover only
  let block = 0, fence = null, head = '', gap = true, list = false;
  let row = false;   // (a table's rows are about different things: a row is read with its header, not with its neighbours)
  const push = (t, where, line) => { t = plain(t); if (/\p{L}{2}/u.test(t)) out.push({ text: t, where, block, line, row }); };
  const all = src.split('\n'), isRow = l => /^\s*\|/.test(l || '');
  all.forEach((raw, i) => {
    const f = raw.match(FENCE);
    if (f) { if (!fence) fence = f[1]; else if (raw.trim().startsWith(fence)) fence = null; gap = true; return; }
    if (fence) return;
    const open = raw.match(/^\s*:::\s*([a-z]+)[ \t]*(.*)/);
    if (open) { stack.push(open[1]); block++; gap = false; list = false; raw = ['question', 'fog'].includes(open[1]) ? '' : open[2]; }
    else if (/^\s*:::\s*$/.test(raw)) { stack.pop(); block++; gap = false; return; }
    if (stack.includes('fog') || (!privates && stack.includes('private'))) return;
    if (!raw.trim()) { gap = true; return; }
    const item = /^\s*(?:[-+*]|\d+[.)])\s+/.test(raw), h = raw.match(/^\s*#{1,6}\s+(.*)/), tr = isRow(raw);
    row = tr && (isRow(all[i - 1]) ? 'row' : 'head');
    if (tr && /^[\s|:-]+$/.test(raw)) return;
    // a list stays with the line above it; anything else after an empty line begins a new block
    if (gap && !(item && (list || /[:：]\W*$/.test(out.at(-1)?.text || ''))) || h) block++;
    gap = false; list = item;
    const where = stack.includes('question') ? 'question' : stack.some(k => k === 'nitty' || k === 'details') ? 'fold' : 'open';
    if (where === 'question' && /^\s*[-*]\s*\[[ x]\]/i.test(raw)) return;
    for (const m of raw.matchAll(/\[([^\]\n]+)\]\((?:more|tip):((?:[^()\n]|\([^()\n]*\))+)\)/g)) if (where !== 'question') { let d = m[2]; try { d = decodeURIComponent(d); } catch {} push(`${m[1]}: ${d.replace(/\|/, ': ')}`, 'hover', i + 1); }
    const body = raw.replace(/^\s*(?:>\s*)+/, '').replace(/^\s*(?:#{1,6}|[-+*]|\d+[.)])\s+/, '').replace(/!\[[^\]\n]*\]\([^)\s]*\)/g, ' ');
    if (tr) { push(body.replace(/\\\|/g, '/').split('|').map(c => c.trim()).filter(Boolean).join(' · '), where, i + 1); return; }
    // (not after "e.g." or an initial, nor inside "3.5")
    for (const s of plain(body).split(/(?<=[.!?…]["”')\]]*)(?<!\b(?:e\.g|i\.e|vs|approx|ca|Dr|St|\p{Lu})\.)\s+(?=[\p{Lu}\p{N}"“(])/u)) push(s, where, i + 1);
  });
  return out;
}

const squash = s => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// The lessons of a topic: what the tutor said, as it stands after corrections, without app talk and
// without the learner's own words quoted back to them.
function lessonsOf(J, { privates = true } = {}) {
  const meta = S.metaIds(J), priv = privates ? null : S.privateIds(J), out = [];
  let said = [];   // the learner's last messages: a reply quotes the one it answers, or an earlier one
  for (const e of J) {
    if (e.role === 'user' && e.text) said = [...said.slice(-11), squash(e.text)];
    if (e.role !== 'tutor' || e.kind !== 'message' || !e.text || e.meta || meta.has(e.id) || priv?.has(e.id)) continue;
    const theirs = l => /^\s*>/.test(l) && (k => k && said.some(t => t.includes(k)))(squash(plain(l)).slice(0, 40).replace(/ \S*$/, ''));
    const text = S.hideRubrics(e.text), own = /^\s*>/m.test(text) ? text.split('\n').filter(l => !theirs(l)).join('\n') : text;
    out.push({ e, sents: sentences(own, { privates }) });
  }
  return out;
}

// docs: [{ key, sents }] -> an index of their sentences that answers "how much of this statement is here"
function indexOf(docs, names) {
  const U = [], post = new Map(), df = new Map();
  docs.forEach((d, di) => {
    const first = U.length;
    d.all = new Set(); d.open = new Set();
    for (const s of d.sents) { const t = tokens(s.text, names); U.push({ d: di, s, t }); if (s.where !== 'question') for (const w of t) { d.all.add(w); if (s.where === 'open') d.open.add(w); } }
    for (let i = first; i < U.length; i++) for (const w of U[i].t) { let l = post.get(w); if (!l) post.set(w, l = []); l.push(i); }
  });
  for (const [w, l] of post) df.set(w, l.length);
  return { docs, U, post, df, names };
}
// how near a word must stand: in the sentence, in the one before or after, elsewhere in its block, elsewhere in the message
const NEAR = 0.8, BLOCK = 0.6, DOC = 0.4;

const isCommon = w => require('./check').isCommon(w);
const weigh = (ix, w) => { const n = ix.df.get(w) || 0; return Math.log(1 + (ix.U.length + 1) / (n + 1)); };
// The statement's parts with what each weighs: as much as it is rare here. A word the topic never used
// is the strongest sign that a thing wasn't said, unless it is everyday English (a paraphrase). plain: as it
// weighs by its rarity alone (untold: there a word no page has is what is being looked for)
function statement(ix, text, { plain = false } = {}) {
  const out = [], seen = new Set();
  for (const p of parts(text, ix.names)) {
    const k = p.id || p.words.join(' ');
    if (seen.has(k)) continue;
    seen.add(k);
    // (a name whose words say nothing by themselves, "NO", weighs as the name)
    const known = p.id && (ix.df.has(p.id) || !p.words.length) ? weigh(ix, p.id) : Math.max(...p.words.map(w => weigh(ix, w)), 0);
    if (!known) continue;
    const never = !(p.id && ix.df.has(p.id)) && !p.words.some(w => ix.df.has(w));
    const everyday = !p.id && p.words.every(w => !DIGIT.test(w)) && (p.word.length < 5 || isCommon(bare(p.word)));
    out.push({ ...p, never, w: known * (everyday ? (never && !plain ? 0.25 : 0.5) : never && !plain ? 2 : 1) });
  }
  return out;
}
const covers = (p, t) => { if (p.id && t.has(p.id)) return 1; if (!p.words.length) return 0; let n = 0; for (const w of p.words) if (t.has(w)) n++; return n === p.words.length ? 1 : (n / p.words.length) * 0.6; };
// -> [{ doc, s (the sentence), score 0..1, missing: [words nowhere near], near: [words only around it] }],
// best first, one per doc. where(sentence, doc): which count; tries: how many sentences are weighed with
// what is around them; enough: a score from which to stop looking; apart: a sentence in the open is not
// helped by what stands only in a fold or on hover near it (or it would read as told in the open)
function search(ix, text, { limit = 5, where = null, tries = 150, enough = 2, apart = false } = {}) {
  const st = Array.isArray(text) ? text : statement(ix, text), total = st.reduce((n, p) => n + p.w, 0);
  if (!total) return [];
  const direct = ix.sum ||= new Float64Array(ix.U.length), mark = ix.mark ||= new Int32Array(ix.U.length), cand = [];
  // the rarest words choose the sentences; the common half only adds to those (a sentence with none of
  // the rare half is no match), which keeps thousands of statements in a row to seconds (untold)
  // (of those it has: a word nothing uses can choose none, and used to take the whole share)
  const known = st.filter(p => (p.id && ix.post.has(p.id)) || p.words.some(w => ix.post.has(w))), most = 0.6 * known.reduce((n, p) => n + p.w, 0);
  let had = 0;
  for (const p of known.sort((a, b) => b.w - a.w)) {
    const late = had > most;
    had += p.w;
    if (late) { for (const u of cand) direct[u] += p.w * covers(p, ix.U[u].t); continue; }
    const turn = ix.turn = (ix.turn || 0) + 1, one = p.words.length === 1;
    for (const w of [p.id, ...p.words]) for (const u of (w && ix.post.get(w)) || []) {
      if (mark[u] === turn) continue;
      mark[u] = turn;
      if (!direct[u]) cand.push(u);
      direct[u] += p.w * (one || w === p.id ? 1 : covers(p, ix.U[u].t));
    }
  }
  // the best `tries` of them, in order (kept as a short sorted list: there can be thousands)
  const list = [];
  for (const u of cand) {
    const d = direct[u];
    direct[u] = 0;
    if ((list.length >= tries && d <= list.at(-1)[1]) || (where && !where(ix.U[u].s, ix.docs[ix.U[u].d]))) continue;
    let k = list.length;
    while (k && list[k - 1][1] < d) k--;
    list.splice(k, 0, [u, d]);
    if (list.length > tries) list.pop();
  }
  const best = new Map();
  for (const [u] of list) {
    const x = ix.U[u], got = st.map(p => covers(p, x.t)), here = [...got];
    for (const step of [-1, 1]) for (let k = u + step, far = 1; far <= 8 && ix.U[k]?.d === x.d && (far === 1 || ix.U[k].s.block === x.s.block); k += step, far++) {
      const y = ix.U[k].s;
      if (y.where === 'question' && x.s.where !== 'question') continue;
      if (apart && x.s.where === 'open' && y.where !== 'open') { if (y.where === 'hover') far--; continue; }
      if (x.s.row && y.row === 'row' && y.line !== x.s.line) continue;
      const f = far === 1 && ix.U[k].s.block === x.s.block ? NEAR : BLOCK;
      for (let i = 0; i < st.length; i++) if (got[i] < f) got[i] = Math.max(got[i], f * covers(st[i], ix.U[k].t));
    }
    for (let i = 0; i < st.length; i++) if (got[i] < DOC) got[i] = Math.max(got[i], DOC * covers(st[i], ix.docs[x.d][apart && x.s.where === 'open' ? 'open' : 'all']));
    const score = st.reduce((n, p, i) => n + p.w * got[i], 0) / total;
    // (of two as close: the shorter sentence, and the one that stands in the open)
    const rank = score - Math.min(x.t.size, 60) * 0.001 - (x.s.where === 'open' ? 0 : 0.03);
    if (!(best.get(x.d)?.rank >= rank)) best.set(x.d, { doc: ix.docs[x.d], s: x.s, score, rank, missing: st.filter((p, i) => got[i] < 0.5).map(p => p.word), near: st.filter((p, i) => got[i] >= 0.5 && here[i] < 0.5).map(p => p.word) });
    if (score >= enough) break;
  }
  return [...best.values()].sort((a, b) => b.rank - a.rank).slice(0, limit);
}

function wikiDocs(slug, G) {
  const d = [...S.readPages(slug).map(p => ({ file: `pages/${p.name}.md`, text: p.text })), ...S.readTermPages(slug).map(p => ({ file: `terms/${p.name}.md`, text: p.text })),
    ...G.map(g => ({ file: `glossary card "${g.term}"`, card: true, text: `${g.term}: ${g.short}\n\n${[g.body, g.roots, g.hook, g.local].filter(Boolean).join('\n\n')}` }))];
  const sheet = S.readText(path.join(S.topicDir(slug), 'cheatsheet.md'), '');
  if (sheet.trim()) d.push({ file: 'cheatsheet.md', text: sheet });
  return d.map(x => ({ ...x, sents: sentences(x.text) }));
}
// The questions that were graded, each as one doc: the box, its rubric and what the learner wrote
function gradedDocs(J) {
  const byId = new Map(J.map(e => [e.id, e])), out = [];
  for (const g of S.finalGrades(J)) {
    const q = byId.get(g.questionId), a = byId.get(g.target);
    if (!q || q.kind !== 'message') continue;
    const text = [S.questionText(q.text), q.expect, a?.kind === 'answer' ? a.text : ''].filter(Boolean).join('\n');
    out.push({ g, q, sents: [{ text, where: 'open', block: 0, line: 1 }] });
  }
  return out;
}
function load(slug, { J = null } = {}) {
  J ||= S.readJournal(slug);
  const G = S.readGlossary(slug), names = namesOf(G);
  return { slug, J, G, names, lessons: indexOf(lessonsOf(J), names), wiki: indexOf(wikiDocs(slug, G), names), graded: indexOf(gradedDocs(J), names) };
}

// From SAID on, a sentence says it as far as words can tell; from MAYBE on, it is worth a look; below, nothing
// close. Measured on four real topics (2026-12-29), 111 statements written
// in other words than the lessons', 66 of them taught: 57 at SAID or above, 7 in between, 2 below; of the 45 never
// taught 4 at SAID or above (its things stand side by side there, unrelated: a vitamin and a protein in one table of
// supplements), 8 in between, 33 below. In the case of #319 the first line is the lesson the tutor had to dig for.
// Not said by `post` about a rubric: a rubric holds the conclusion the learner is to draw, which no lesson
// says. Replayed on 664 graded or closed boxes, a warning at a sentence "nothing close" was due on 558 of them (84%),
// and as often on those graded right as on those closed without a grade.
const SAID = 0.6, MAYBE = 0.45;
const taughtWhere = s => s.where !== 'question';
function look(x, text, { limit = 3 } = {}) {
  const st = statement(x.lessons, text);
  // (search ranks the open and the short first: one that clears the bar still goes before one that doesn't)
  const said = h => (h.score >= SAID ? 0 : 1);
  const hits = search(x.lessons, st, { limit: limit + 5, where: taughtWhere, apart: true }).sort((a, b) => said(a) - said(b)).slice(0, limit);
  return {
    text, parts: st, hits: hits.filter((h, i) => !i || h.score >= Math.max(MAYBE, hits[0].score - 0.2)),
    verdict: !hits.length || hits[0].score < MAYBE ? 'none' : hits[0].score < SAID ? 'maybe' : 'said',
    never: st.filter(p => p.never).map(p => p.word),
    asked: search(x.graded, text, { limit: 20 }).filter(h => h.score >= SAID).sort((a, b) => b.score - a.score || (a.doc.g.ts < b.doc.g.ts ? 1 : -1)).slice(0, 2),
    wiki: search(x.wiki, text, { limit: 6 }).filter(h => h.score >= SAID)[0] || null,
  };
}

const clip = (s, n) => { s = String(s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s; };
const WHERE = { open: '', fold: ' (only in a fold: never test it from there)', hover: ' (only on hover: never test it from there)' };
const VERDICT = { correct: 'right', partial: 'partly right', wrong: 'wrong', skipped: "didn't know" };
function lines(r, { prefix = '' } = {}) {
  const L = [], days = ts => { const n = Math.floor((Date.now() - Date.parse(ts)) / 86400e3); return n < 1 ? 'today' : `${n} day${n > 1 ? 's' : ''} ago`; };
  if (!r.parts.length) return ['  no word in it to look for'];
  const never = r.never.length ? `; no lesson uses ${r.never.map(w => `"${w}"`).join(', ')}` : '';
  if (r.verdict === 'none') L.push(`  nothing close${r.hits[0] ? ` (nearest: ${prefix}${r.hits[0].doc.e.id}, without ${r.hits[0].missing.join(', ') || 'most of it'})` : ''}${never}`);
  else r.hits.forEach((h, i) => {
    const e = h.doc.e, gaps = [h.missing.length && `not there: ${h.missing.join(', ')}`, h.near.length && `only near it: ${h.near.join(', ')}`].filter(Boolean).join('; ');
    L.push(`  ${i ? '     ' : r.verdict === 'said' ? 'said ' : 'near '} ${prefix}${e.id}${e.skills?.length ? ` [${e.skills.join(',')}]` : ''} ${days(e.ts)}${WHERE[h.s.where] || ''}: "${clip(h.s.text, 200)}"${gaps ? ` [${gaps}]` : ''}`);
  });
  if (r.verdict === 'maybe') L.push(`       (part of it only, or in other words: read it${never})`);
  const C = require('./check');
  for (const h of r.asked) L.push(`  asked ${prefix}${h.doc.q.id}: ${VERDICT[h.doc.g.verdict] || h.doc.g.verdict}, ${days(h.doc.g.ts)}: ${clip(C.questionGist(h.doc.q, 110), 110)}`);
  if (r.wiki) L.push(`  on    ${prefix}${r.wiki.doc.file}`);
  else if (r.verdict === 'said') L.push('  on    no page');
  return L;
}
// `bin/learn taught [t] "fact" ["fact" …] [--all]`
function cli(argv, { flags, topicOf, die, noStrayFlags }) {
  const spec = { topic: 'string', all: 'bool' }, usage = 'taught [t] "a fact" ["another" …] [--all]   (a fact per argument, in a short sentence; --all: every topic)';
  const f = noStrayFlags(flags(argv, spec), spec, usage);
  const topics = f.all ? S.listTopics() : [topicOf(f)];
  if (f.all && S.listTopics().includes(f._[0])) f._.shift();
  const facts = [...f._, ...(f['--'] || [])].map(t => t.trim()).filter(Boolean);
  if (!facts.length) die('usage: ' + usage);
  const X = topics.map(t => load(t));
  for (const fact of facts) {
    console.log(`"${fact}"${X.length === 1 ? ` · ${X[0].slug}` : ''}`);
    const R = X.map(x => ({ x, r: look(x, fact) })), found = R.filter(o => o.r.verdict !== 'none').sort((a, b) => b.r.hits[0].score - a.r.hits[0].score);
    if (X.length > 1 && !found.length) console.log(`  nothing close in ${X.length} topics`);
    else for (const { x, r } of X.length > 1 ? found.slice(0, 3) : R) console.log(lines(r, { prefix: X.length > 1 ? x.slug + '/' : '' }).join('\n'));
  }
}

// ---------- the other way: what the lessons explained and no page tells
// "anything that you explained in messages should find its place in wiki" (the learner, #316). A passage is a
// block of a lesson (a paragraph, a list, a table, the folded ones too), told as far as each of its sentences
// stands on some page, card or the cheat sheet; one told less than half, with enough in it to be missed
// (MISSED: its untold words weigh as much as six of the subject's own that no page has), is untold.
// Left out: app talk, the question boxes, the learner's words quoted back, what is about their own health.
// -> [{ e, where, text, share (told, 0..1), gap (what the untold words weigh, in such words), near: Map file -> weight }], the largest gap first
const UNTOLD = 0.5, MISSED = 6;
function untold(slug, { J = null, G = null } = {}) {
  J ||= S.readJournal(slug); G ||= S.readGlossary(slug);
  const ix = indexOf(wikiDocs(slug, G), namesOf(G)), out = [];
  if (!ix.U.length) return out;
  const one = Math.log(2 + ix.U.length);   // what a word no page has weighs (statement, weigh)
  for (const { e, sents } of lessonsOf(J, { privates: false })) {
    const blocks = new Map();
    for (const s of sents) {
      if (s.where === 'question' || s.where === 'hover') continue;
      const st = statement(ix, s.text, { plain: true }), w = st.reduce((n, p) => n + p.w, 0);
      if (st.length < 3) continue;
      if (!blocks.has(s.block)) blocks.set(s.block, { e, where: s.where, text: [], sts: [], w: 0, told: 0 });
      const b = blocks.get(s.block);
      b.text.push(s.text); b.sts.push(st); b.w += w;
      b.told += w * (search(ix, st, { limit: 1, tries: 20, enough: 0.75 })[0]?.score || 0);
    }
    for (const b of blocks.values()) {
      const share = b.told / b.w, gap = (b.w - b.told) / one;
      if (share >= UNTOLD || gap < MISSED) continue;
      const near = new Map();
      for (const st of b.sts) for (const h of search(ix, st, { limit: 6, tries: 40 })) if (/^(pages|terms)\//.test(h.doc.file)) near.set(h.doc.file, (near.get(h.doc.file) || 0) + h.score * st.reduce((n, p) => n + p.w, 0));
      out.push({ e, where: b.where, text: b.text.join(' '), share, gap, near });
    }
  }
  return out.sort((a, b) => b.gap - a.gap);
}

module.exports = { cli, look, lines, load, search, statement, sentences, lessonsOf, untold, SAID, MAYBE };
