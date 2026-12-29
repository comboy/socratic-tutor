// Glossary term matching, shared by the auto-linker (rich.js), the term pages' occurrence lists
// (panels.js) and `bin/learn terms-missing` / `post` (app/check.js, via require). No DOM.
//
// Every form (the term and each alias) matches
//  - any case if it is all lower case; if it has capitals ("DNA polymerase", "ATP"), those must
//    stay capitals, the other letters may be capitalised too ("DNA Polymerase", "DNA POLYMERASE")
//  - with any whitespace, or a hyphen, between its words ("non-polar" = "non polar")
//  - in the plural: -s, -es, and y→ies, us→i, um→a, -rion/-menon→a; a plural form also matches
//    its singular. A possessive ('s) is left outside the link.
// Where forms overlap, the longest wins ("DNA polymerase" beats "polymerase").
//
// A form may hold only in some chapters (`aliases-in: 5: type 2` in the glossary, entry.scoped):
// one short form can name a term of one chapter and another term of another ("type 2" for a kind
// of diabetes in one, an immune programme in the next), and a single owner made every mention open
// one card, the wrong one in half the lessons (#278, #283). So find(text, { skills }) takes the
// skills of the text being read (a message's), and a scoped form counts only when one of them is
// in its scope (the chapter "5" holds 5, 5.2, 5.2.1); there it wins over the same form unscoped.
// Elsewhere, and where nothing says the skills, the unscoped form (if any) is the one.
const W = '\\p{L}\\p{N}_';
const SEP = '[\\s\\u2010\\u2011-]+';
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const spaced = s => String(s).trim().replace(/[\s\u2010\u2011-]+/g, ' ');
const key = s => spaced(s).toLowerCase();

// other spellings of a form: irregular plurals, and the singular of a plural form
function variants(form) {
  if (!/[a-z]$/.test(form)) return [];   // acronyms and symbols: only the -s plural (below)
  const out = [];
  if (/[^aeiou]y$/.test(form)) out.push(form.slice(0, -1) + 'ies');
  if (/.{3}us$/.test(form)) out.push(form.slice(0, -2) + 'i');
  if (/.{3}um$/.test(form)) out.push(form.slice(0, -2) + 'a');
  if (/(rion|menon)$/.test(form)) out.push(form.slice(0, -2) + 'a');
  if (/.{2}ies$/.test(form)) out.push(form.slice(0, -3) + 'y');
  else if (/.{3}[^sui']s$/.test(form)) out.push(form.slice(0, -1));
  return out;
}

// capitals in the form must be capitals in the text; lower-case letters may be either
function caseOK(form, text) {
  if (form === form.toLowerCase()) return true;
  const f = spaced(form), t = spaced(text);
  if (f.length !== t.length) return false;
  for (let i = 0; i < f.length; i++) if (f[i] !== f[i].toLowerCase() && t[i] !== f[i]) return false;
  return true;
}

// The learner's own messages are typed fast, mostly in lower case ("the golgi", "dna polymerase"),
// and the terms in them should still open their cards. So `loose` drops the capitals rule where
// that is safe, measured on real messages (2026-11-26): names with only word-initial capitals
// ("Golgi apparatus") and plain acronyms of 3+ letters ("DNA", and only without a plural ending:
// "TIM" + "es" is the word "times"). Not mixed-case names ("ZeRO" is not "zero"), nor forms
// beginning with a single letter ("A site" is not "a site").
function looseOK(form, plural) {
  const words = spaced(form).split(' ');
  if (words[0].length < 2 || spaced(form).length < 3) return false;
  const acronym = w => /^\p{Lu}{3,}$/u.test(w);
  if (plural && acronym(words.at(-1))) return false;
  return words.every(w => acronym(w) || !/[\p{Lu}_]/u.test(w.slice(1)));
}

// The names in `native:` (the term in the learner's own language) as separate forms:
// "Herzkammer (Ventrikel)" -> Herzkammer, Ventrikel. They are found where the learner
// types (their messages, the filter, the suggestions, a lookup by name), not in the tutor's text:
// a word of another language can spell an everyday English one, and would be underlined there.
export function nativeForms(entry) {
  return String(entry?.native || '').split(/[(),;/]+/).map(s => s.trim()).filter(s => s.length > 1);
}
// Does a scope ("5", "5.2") hold any of these skills ("5.2.1")? A chapter holds its sub-skills.
export function inScope(scope, skills) {
  return (scope || []).some(c => (skills || []).some(k => { k = String(k); return k === c || k.startsWith(c + '.'); }));
}
// The scoped forms of an entry as [{ form, in: [scope] }] (store.js parseGlossary: entry.scoped).
const scopedOf = entry => (entry?.scoped || []).filter(x => x && x.form && x.in?.length);
// Every name of an entry: the term, its aliases, its scoped forms (for a lookup by name, a filter).
export const allForms = entry => [entry.term, ...(entry.aliases || []), ...scopedOf(entry).map(x => x.form)];

// What the parts of a name mean (`roots:`): "angio = vessel (Greek angeion); tensin = tension"
// -> [{ part, meaning, origin }]. Pairs are parted by ";", or by a comma when another "x =" follows
// it, neither inside brackets; a piece without "=" is a remark: { part: '', meaning: the text }.
export function parseRoots(text) {
  // (what is in brackets is set aside while the pairs are parted)
  const inside = [], flat = String(text || '').replace(/\([^()]*\)/g, b => `\u0001${inside.push(b) - 1}\u0002`);
  const back = s => s.replace(/\u0001(\d+)\u0002/g, (_, i) => inside[i]);
  return flat.split(/;|,(?=[^,;=]*=)/).map(back).map(s => s.trim()).filter(Boolean).map(s => {
    const i = s.indexOf('=');
    if (i < 1) return { part: '', meaning: s, origin: '' };
    const v = s.slice(i + 1).trim(), m = v.match(/^(.*\S)\s*\(([^()]*)\)$/);
    return { part: s.slice(0, i).trim(), meaning: m ? m[1] : v, origin: m ? m[2].trim() : '' };
  });
}
// One root in its spellings is one key: "-emia" and "-aemia", "angio-" and "angi"
export const rootKey = part => { const k = String(part || '').toLowerCase().normalize('NFD').replace(/[^\p{L}]/gu, '').replace(/[ao]e/g, 'e'); return k.length > 3 ? k.replace(/o$/, '') : k; };
// The one-line fields about a term's name (roots, a memory hook, its use where the learner lives)
export const NAME_FIELDS = ['roots', 'hook', 'local'];
export const nameNotes = t => NAME_FIELDS.map(k => t?.[k]).filter(Boolean).join(' ');
// The entries that have any, by the roots they share, for the glossary's "Names" view: first the
// roots of two terms or more (a term under each of its own), the most shared first, then the
// terms whose roots stand alone, then those with only a hook or a local note.
// -> [{ kind: 'root', part, meaning, terms } | { kind: 'once' | 'hook' | 'local', terms }]
export function byRoots(entries) {
  const roots = new Map(), G = (entries || []).filter(nameNotes);
  for (const t of G) for (const r of parseRoots(t.roots)) {
    const k = r.part && rootKey(r.part);
    if (!k) continue;
    const x = roots.get(k) || { kind: 'root', part: r.part, meanings: [], terms: [] };
    if (r.meaning && !x.meanings.some(m => m.toLowerCase() === r.meaning.toLowerCase())) x.meanings.push(r.meaning);
    if (!x.terms.includes(t)) x.terms.push(t);
    roots.set(k, x);
  }
  const shared = [...roots.values()].filter(x => x.terms.length > 1).sort((a, b) => b.terms.length - a.terms.length || a.part.localeCompare(b.part));
  const seen = new Set(shared.flatMap(x => x.terms)), rest = G.filter(t => !seen.has(t));
  return [...shared.map(({ meanings, ...x }) => ({ ...x, meaning: meanings.join(' / ') })),
    { kind: 'once', terms: rest.filter(t => t.roots) }, { kind: 'hook', terms: rest.filter(t => !t.roots && t.hook) },
    { kind: 'local', terms: rest.filter(t => !t.roots && !t.hook) }].filter(x => x.terms.length);
}
// The entry a name means: the term, an alias, or (only when neither has it) a native name. The
// term spelled exactly so comes first: "Token" and "token" may be two entries, and a lookup by one
// (a star, a role) must not land on the other.
export function findTerm(entries, name) {
  const raw = String(name || '').trim(), n = raw.toLowerCase();
  if (!n) return null;
  return (entries || []).find(t => t.term === raw) || (entries || []).find(t => t.term.toLowerCase() === n || (t.aliases || []).some(a => a.toLowerCase() === n))
    || (entries || []).find(t => nativeForms(t).some(a => a.toLowerCase() === n)) || null;
}

// The forms (longest first) as one alternation, branched on their first letters. As a flat list the
// engine tried every form at every word: with 640 terms and 240,000 words of wiki that was 41 of the
// 43 seconds `bin/learn wiki` took (2026-12-29), and more with each new term. All the forms that can
// match at a place begin with the same letters, so the longest still wins.
const byStart = (keys, at = 0) => {
  const groups = new Map(), char = k => [...k][at];
  for (const k of keys) { const c = char(k) ?? ''; if (!groups.has(c)) groups.set(c, []); groups.get(c).push(k); }
  const rest = k => [...k].slice(at + 1).join('').split(' ').map(reEsc).join(SEP);
  // (a form that ends here is shorter than those that go on: last)
  return [...groups].sort(([a], [b]) => (a === '') - (b === '')).map(([c, ks]) => (c === '' ? '' : (c === ' ' ? SEP : reEsc(c)) + `(?:${at < 3 && ks.length > 1 ? byStart(ks, at + 1) : ks.map(rest).join('|')})`)).join('|');
};

const cache = new WeakMap(), looseCache = new WeakMap();
// -> { find(text) -> [{ index, end, text, entry, form }], lookup(phrase) -> entry | null }
// entries: [{ term, aliases }]. Cached per array, so pass the same glossary array to reuse it.
export function termMatcher(entries, { loose = false } = {}) {
  const cache_ = loose ? looseCache : cache;
  if (entries && cache_.has(entries)) return cache_.get(entries);
  const byKey = new Map();
  const add = (form, entry, native = false, scope = null) => { const k = key(form); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push({ form, entry, native, scope }); };
  const forms = [];
  for (const entry of entries || []) {
    for (const raw of [entry.term, ...(entry.aliases || [])]) {
      const form = String(raw || '').trim();
      if (form.length > 1) { forms.push([form, entry, null]); add(form, entry); }
    }
    for (const x of scopedOf(entry)) { const form = String(x.form).trim(); if (form.length > 1) { forms.push([form, entry, x.in]); add(form, entry, false, x.in); } }
  }
  // derived spellings only where no real form already has that spelling
  const real = new Set(byKey.keys());
  for (const [form, entry, scope] of forms) for (const v of variants(form)) if (!real.has(key(v))) add(v, entry, false, scope);
  // native names: in the learner's own text only, in any case, and never over a real form
  if (loose) for (const entry of entries || []) for (const form of nativeForms(entry)) if (!byKey.has(key(form))) add(form, entry, true);
  const keys = [...byKey.keys()].sort((a, b) => b.length - a.length);
  const re = keys.length ? new RegExp(`(?<![${W}\\-])(${byStart(keys)})(?:e?s)?(?![${W}])`, 'giu') : null;
  // the forms this text could be, in this context: a scoped form only in its scope, and first there
  const usable = (text, skills) => {
    const fs = byKey.get(key(text)) || [];
    if (!fs.some(f => f.scope)) return fs;
    return [...fs.filter(f => f.scope && inScope(f.scope, skills)), ...fs.filter(f => !f.scope)];
  };
  const pick = (text, plural, skills) => { const fs = usable(text, skills); return fs.find(f => f.native ? !plural : caseOK(f.form, text)) || (loose && fs.find(f => !f.native && looseOK(f.form, plural))) || null; };
  // ctx: { skills } of the text (a message's skill ids), for the forms that hold only in some chapters
  function find(text, { skills = null } = {}) {
    const out = [];
    if (!re || !text) return out;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      const f = pick(m[1], m[0].length > m[1].length, skills);
      // a form with capitals didn't match this text's case: try shorter forms further on
      if (!f) { re.lastIndex = m.index + (text.codePointAt(m.index) > 0xffff ? 2 : 1); continue; }
      out.push({ index: m.index, end: m.index + m[0].length, text: m[0], entry: f.entry, form: f.form });
    }
    return out;
  }
  // the glossary entry a whole phrase names (e.g. a bold phrase), or null
  function lookup(phrase, ctx) {
    const t = String(phrase || '').trim();
    const hits = find(t, ctx);
    return hits.length === 1 && hits[0].index === 0 && hits[0].end === t.length ? hits[0].entry : null;
  }
  const api = { find, lookup };
  if (entries) cache_.set(entries, api);
  return api;
}

// The hover notes tutors wrote on words ([capillaries](tip:the smallest vessels…)), gathered over a
// topic so the same words carry the same note wherever they come up again, in any message. A note
// was written for one message, and the learner found a word with a card in one place and none in
// the next (2026-12-02: "tutor should not be distracted with making sure that's right"). The newest
// note for a phrase wins; a phrase the glossary knows is left to the glossary (its card is the fuller
// one); very short or very long phrases are not taken (a note on "it" would mark every "it").
// J: journal entries (corrections applied); isTerm(phrase): the glossary knows it.
// -> [{ term, aliases: [], tip, from }] (the shape termMatcher takes)
const TIP_LINK = /\[([^\]\n]{3,60})\]\(tip:((?:[^()\n]|\([^()\n]*\))+)\)/g;
export function topicTips(J, isTerm = () => false) {
  const by = new Map();
  for (const e of J || []) {
    if (e.role !== 'tutor' || e.kind !== 'message' || e._meta || e.meta || !e.text || !e.text.includes('](tip:')) continue;
    for (const m of e.text.matchAll(TIP_LINK)) {
      const phrase = m[1].replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
      if (phrase.length < 4 || /[$\\{}[\]<>]/.test(phrase) || isTerm(phrase)) continue;
      let tip = m[2].trim();
      try { tip = decodeURIComponent(tip); } catch {}
      by.set(key(phrase), { term: phrase, aliases: [], tip, from: e.id });
    }
  }
  return [...by.values()];
}

// The file name of a term's wiki page (topics/<t>/terms/<name>.md): lower case, words joined by
// "-" ("KV cache" -> "kv-cache", "5′ cap" -> "5-cap"). A page may also be named after an alias.
export function termSlug(form) {
  return String(form || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
}
export const TERM_PAGE = /^[\p{Ll}\p{Lo}\p{N}][\p{Ll}\p{Lo}\p{N}-]*$/u;
// The page for a glossary entry from [{ name, text, … }], by its term's name, else an alias's.
export function pageForTerm(entry, pages) {
  if (!entry || !pages?.length) return null;
  for (const f of [entry.term, ...(entry.aliases || [])]) { const n = termSlug(f), p = pages.find(x => x.name === n); if (p) return p; }
  return null;
}

// ---------------------------------------------------------------- explained, or only mentioned
// A glossary entry says what a word means; it doesn't say the learner was ever taught it. Words
// went into the glossary in passing and lessons leaned on them for days ("pituitary, thyroid etc
// … so that you know if something sitting in glossary is already explained or only mentioned",
// the learner, 2026-12-04). So each term's status, derived from what is there, nothing for a tutor
// to remember:
//   explained  a lesson message gave it in bold (method.md: "define each new term on first use, in
//              bold"; the same test as `post`'s "term pages" reminder, app/check.js taughtTerms),
//              or it has its own page (terms/<name>.md is written from the lessons that taught it)
//   mentioned  lessons use it (n messages), and none explained it
//   unused     in the glossary, in no lesson yet
// Not counted as explaining: a hover note or a more: note (link targets are not prose, "a hover
// note isn't teaching"), and a skill's level (a term tagged with a skill taught to level 3 stood
// only in a hover note of that skill's lessons). Where a term is used is the prose a learner
// reads: no code, maths or link targets.
const proseOf = t => String(t || '').replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, ' ')
  .replace(/`[^`\n]*`|\$\$[\s\S]*?\$\$|\$[^$\n]*\$/g, ' ').replace(/\]\((?:[^()\n]|\([^()\n]*\))*\)/g, ']')
  .replace(/\{\{([^{}|\n]+?)(?:\|[^{}\n]+?)?\}\}/g, '$1');
const BOX = /^:::question[^\n]*\n([\s\S]*?)^:::\s*$/m;
const boxOf = t => { const m = String(t || '').match(BOX); return m ? m[1] : ''; };
// What one message does with the glossary, as sets of entries: used (anywhere in its prose), bold
// (given in bold: what explains it), box (in its question box), outside (used outside the box).
// m: termMatcher.
// ctx: { skills } of the message (find above).
export function termUse(text, m, ctx) {
  const p = proseOf(text), used = new Set(m.find(p, ctx).map(h => h.entry)), bold = new Set();
  for (const b of p.matchAll(/\*\*([^*\n]+?)\*\*|(?<![\w])__([^_\n]+?)__(?![\w])/g)) {
    const s = (b[1] || b[2]).replace(/[[\]{}|]/g, ' ').trim().replace(/^["'“‘(]+|["'”’)]+$/g, '').replace(/[:,;.!?]+$/, '').trim().replace(/^(the|a|an)\s+/i, '');
    const g = m.lookup(s, ctx) || m.lookup(s.replace(/\s*\([^()]*\)$/, ''), ctx);
    if (g) bold.add(g);
  }
  const q = boxOf(text), rest = q ? proseOf(String(text).replace(BOX, ' ')) : p;
  return { used, bold, box: new Set(q ? m.find(proseOf(q), ctx).map(h => h.entry) : []), outside: new Set(m.find(rest, ctx).map(h => h.entry)) };
}
// entries: the glossary; lessons: [{ id, text, skills }] the lesson messages, oldest first (no app talk);
// pages: the term pages ([{ name }]). -> Map(term -> { status, by, page, n, first, boxes }):
// by the message that explained it; n the lesson messages that use it; first the first of them;
// boxes the question boxes it stood in before it was explained.
// elsewhere: Map of lower-case name -> the title of another course where the word has its own
// page (app/store.js explainedElsewhere): a word the learner was taught in one course isn't
// "never explained" in the next (ATP, protein, the mitochondrion: the cell course taught them).
// (each message's use is kept per matcher, by its text: the UI asks again at every new entry, and
// reading every lesson again took ~0.2 s at 400 lessons, growing with the journal; a corrected
// message has a new text, so it is read again)
const usesBy = new WeakMap();   // matcher -> Map(text (+ skills, where a form is scoped) -> termUse)
export function termStatus(entries, lessons, { pages = [], elsewhere = null } = {}) {
  const m = termMatcher(entries), out = new Map();
  let uses = usesBy.get(m);
  if (!uses) usesBy.set(m, uses = new Map());
  for (const g of entries || []) out.set(g.term, { status: 'unused', by: null, page: !!pageForTerm(g, pages), n: 0, first: null, boxes: 0 });
  const scoped = (entries || []).some(g => scopedOf(g).length);
  for (const e of lessons || []) {
    const skills = scoped ? (e._skills || e.skills || []) : null, k = skills?.length ? skills.join(' ') + '\n' + e.text : e.text;
    let u = uses.get(k);
    if (!u) uses.set(k, u = termUse(e.text, m, { skills }));
    for (const g of new Set([...u.used, ...u.bold])) {
      const s = out.get(g.term);
      s.n++; s.first ??= e.id;
      if (u.bold.has(g)) s.by ??= e.id;
      else if (!s.by && u.box.has(g)) s.boxes++;
    }
  }
  for (const g of entries || []) {
    const s = out.get(g.term);
    if (!s.by && !s.page && elsewhere?.size) s.elsewhere = [g.term, ...(g.aliases || [])].map(x => elsewhere.get(String(x).toLowerCase())).find(Boolean) || null;
    s.status = s.by || s.page || s.elsewhere ? 'explained' : s.n ? 'mentioned' : 'unused';
  }
  return out;
}

// ---------------------------------------------------------------- glossary filter
// Ranks glossary entries for what the learner typed in a filter box. What they expect (their
// words, 2026-11-26): the name from its beginning first, then inside the name, then the
// description; a typo should still find the term. So four tiers, in this order:
//   0 a name (the term or an alias) starts with the query        "RNA" -> RNA, RNA polymerase
//     or the query is its letters (abbreviates, below)           "ICF" -> intracellular fluid
//   1 the query is inside a name or the expansion                "RNA" -> mRNA, tRNA
//   2 every word of the query is somewhere in the description
//   3 similar spelling of a name ("ribsome" -> ribosome), only when no name matched at all:
//     next to real hits it would be noise
// Inside a tier: the term's own name before an alias, a word's beginning before its middle, and
// otherwise the order the entries came in (so the list's A–Z / Newest choice still holds).
// -> [{ t, tier }]; with an empty query, every entry with tier -1. desc(t): the text of tier 2.
export const TERM_TIERS = ['Name starts with it', 'In the name', 'In the description', 'Similar spelling'];
const fold = s => String(s || '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
// edit distance with swaps of neighbours counted as one (optimal string alignment)
export function editDistance(a, b) {
  let prev2 = null, prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
    }
    prev2 = prev; prev = cur;
  }
  return prev[b.length];
}
// is q a misspelling of s, or of the beginning of s (the learner may still be typing)?
function near(q, s, lim) {
  for (let n = q.length - lim; n <= q.length + lim; n++) {
    if (n < 2 || n > s.length) continue;
    if (editDistance(q, s.slice(0, n)) <= lim) return true;
  }
  return false;
}
// Is q (one word, "icf") an abbreviation of a name of two words or more ("intracellular fluid")?
// The learner checks an abbreviation by typing it (2026-12-04: "if I'm typing something like ICF
// basically I want to ensure I remembered the correct letters"), and a glossary has the name, not
// always the letters. Every word of the name gives its first letter, in order, and may give one
// more from inside it (intra-C-ellular: ICF, inter-S-titial: ISF, ribo-N-ucleic acid: RNA);
// small words ("loop of Henle") may give none. So "if" is plain initials, a one-word name never
// matches, and a word typed without its hyphen ("sofmax" for soft-max) is a typo, not letters.
const MINOR = new Set(['of', 'the', 'and', 'a', 'an', 'in', 'to', 'for', 'on', 'by', 'with', 'de', 'la']);
export function abbreviates(q, name) {
  q = fold(q).replace(/[^\p{L}\p{N}]/gu, '');
  const words = fold(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.length < 2 || q.length < 2 || q.length > 6 || q.length < words.filter(w => !MINOR.has(w)).length) return false;
  const go = (i, j) => {
    if (j === words.length) return i === q.length;
    const w = words[j];
    if (MINOR.has(w) && go(i, j + 1)) return true;
    if (q[i] !== w[0]) return false;
    if (go(i + 1, j + 1)) return true;
    // one more letter of this word, from inside it
    return i + 1 < q.length && w.indexOf(q[i + 1], 1) > 0 && go(i + 2, j + 1);
  };
  return go(0, 0);
}
export function rankTerms(entries, query, desc = t => t.short || '') {
  const q = fold(query);
  if (!q) return (entries || []).map(t => ({ t, tier: -1 }));
  const words = q.split(' ');
  const wordStart = (s, i) => i === 0 || !/[\p{L}\p{N}]/u.test(s[i - 1]);
  const scored = [];
  (entries || []).forEach((t, order) => {
    const forms = [...allForms(t), ...nativeForms(t)].map(fold).filter(Boolean);
    let tier = 9, sub = 9;
    const take = (T, S) => { if (T < tier || (T === tier && S < sub)) { tier = T; sub = S; } };
    forms.forEach((f, i) => {
      const at = f.indexOf(q), alias = i ? 1 : 0;
      if (f === q) take(0, alias);
      else if (at === 0) take(0, 2 + alias);
      else if (at > 0) take(1, (wordStart(f, at) ? 0 : 2) + alias);
    });
    const full = fold(t.full).replace(/[*_`]/g, '');
    // the letters of a name ("icf" -> intracellular fluid): with the names that start with it
    if (tier > 0 && words.length === 1 && (forms.some(f => abbreviates(q, f)) || abbreviates(q, full))) take(0, 4);
    if (tier > 1 && (full.includes(q) || (words.length > 1 && words.every(w => forms.some(f => f.includes(w)) || full.includes(w))))) take(1, 4);
    if (tier > 2) { const d = fold(desc(t)) + ' ' + full + ' ' + forms.join(' '); if (words.every(w => d.includes(w))) take(2, 0); }
    if (tier < 9) scored.push({ t, tier, sub, order });
  });
  if (!scored.some(x => x.tier < 2) && q.length >= 4) {
    const lim = q.length >= 8 ? 2 : 1, have = new Set(scored.map(x => x.t));
    (entries || []).forEach((t, order) => {
      if (have.has(t)) return;
      const forms = [...allForms(t), ...nativeForms(t)].map(fold).filter(Boolean);
      if (forms.some(f => near(q, f, lim) || f.split(/[^\p{L}\p{N}]+/u).some(w => near(q, w, lim)))) scored.push({ t, tier: 3, sub: 0, order });
    });
  }
  return scored.sort((a, b) => a.tier - b.tier || a.sub - b.sub || a.order - b.order).map(({ t, tier }) => ({ t, tier }));
}
