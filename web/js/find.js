// Finding a half-remembered message: the matching behind the search overlay (search.js) and the
// filter of the Questions page (questions.js). No DOM (the tests import it in node).
//
// The case it is for (2026-12-01): the learner remembered asking "whether <X> still works after
// <Y> stops" two hours earlier, could not find it, and asked the tutor to. What one remembers of
// an exchange is its subject, in one's own words of today: some of those words were in the
// question, some only in the reply, some in another form ("stops" for "stopped"), some never
// (the "whether" and "still" of retelling it). So a text is ranked in tiers:
//   3  every word as typed is in it (what the search always did; these come first)
//   2  every content word is, in some form: as typed, by its stem, or one typo away
//   1  most content words are (three of four, two of three)
//   0  no match
// Fast enough to run on every keystroke over a journal of thousands of messages: the texts are
// lowercased once by the caller, a tier is a few substring searches, and the vocabulary for
// typos is only built when a word occurs nowhere at all.

// words that carry no subject: not required beyond tier 3 ("whether it still works after…")
const STOP = new Set(('a an the of to in on at by for with from as into is are was were be been being it its this that these those and or but if then than so '
  + 'do does did done can could would should will may might must i you me my we our your what which who how why when where whether about still also just not no yes '
  + 'there here have has had after before while once again some any all very really thing things something asked ask asking question remember').split(' '));
const LETTER = /[\p{L}\p{N}]/u;
export const wordsOf = s => String(s).toLowerCase().match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || [];

// A crude English stem: enough for "stops / stopped / stopping", "translate / translation",
// "normalized / normalization". It only ever widens a match in the lower tiers, and it is looked
// for at the start of a word, so a wrong stem costs a stray result further down, never a miss.
export function stem(w) {
  if (w.length < 5) return w;
  let s = w.replace(/(?:ations?|ments?|ings?|ions?|ed|es|ly|s|e)$/u, '');
  if (s.length < 4) s = w;
  if (/([^aeiou])\1$/.test(s)) s = s.slice(0, -1);            // stopp(ed) -> stop
  if (s.length >= 5 && /[iy]$/.test(s)) s = s.slice(0, -1);   // appli(es), apply -> appl
  return s;
}
// where `form` begins a word of `text` (both lowercase), or -1
export function wordStart(text, form) {
  for (let i = text.indexOf(form); i >= 0; i = text.indexOf(form, i + 1)) if (i === 0 || !LETTER.test(text[i - 1])) return i;
  return -1;
}
// edit distance, given up above `max`
function within(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (cur[j] < best) best = cur[j]; }
    if (best > max) return false;
    prev = cur;
  }
  return prev[b.length] <= max;
}
// every word of the texts (5 letters and more), by first letter: built once per corpus
const vocabs = new WeakMap();
function vocabOf(texts) {
  if (!vocabs.has(texts)) {
    const by = new Map();
    for (const t of texts) for (const w of t.match(/[\p{L}\p{N}]{5,}/gu) || []) (by.get(w[0]) || by.set(w[0], new Set()).get(w[0])).add(w);
    vocabs.set(texts, by);
  }
  return vocabs.get(texts);
}
// the words of the corpus a mistyped word probably meant: same first letter, one edit away (two for a long word)
function near(w, texts) {
  const max = w.length >= 8 ? 2 : 1, out = [];
  for (const v of vocabOf(texts).get(w[0]) || []) { if (v !== w && within(w, v, max)) { out.push(v); if (out.length >= 6) break; } }
  return out;
}

// finder(query, texts) -> { empty, rank(text) -> 0..3, needles(text) -> the forms found in it (for marking) }
// texts: the corpus as lowercase strings (the same array every time, so the vocabulary is reused);
// rank and needles take a lowercase text.
export function finder(query, texts = []) {
  const raw = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const toks = [...new Set(wordsOf(query))];
  let content = toks.filter(w => !STOP.has(w) && w.length > 1);
  if (!content.length) content = toks;
  const forms = content.map(w => {
    const st = stem(w), f = st !== w ? [w, st] : [w];
    // nowhere in the corpus in either form: probably a typo
    if (w.length >= 5 && !texts.some(t => t.includes(st))) for (const v of near(w, texts)) { f.push(v); const s = stem(v); if (!f.includes(s)) f.push(s); }
    return f;
  });
  const need = forms.length <= 2 ? forms.length : Math.ceil(forms.length * 0.6);
  const hits = text => forms.reduce((n, f) => n + (f.some(x => wordStart(text, x) >= 0) ? 1 : 0), 0);
  return {
    empty: !raw.length, raw,
    rank(text) {
      if (!raw.length) return 0;
      if (raw.every(w => text.includes(w))) return 3;
      if (!forms.length) return 0;
      const n = hits(text);
      return n === forms.length ? 2 : n >= need ? 1 : 0;
    },
    needles(text) {
      const out = new Set(raw.filter(w => text.includes(w)));
      for (const f of forms) { const x = f.find(y => wordStart(text, y) >= 0); if (x) out.add(x); }
      return [...out].sort((a, b) => b.length - a.length);
    },
  };
}

// A piece of `text` around the first thing found, and where the found forms are in it:
// -> { text, marks: [[from, to]…] } for the caller to draw (bold, <mark>).
export function excerpt(text, needles, n = 170) {
  const low = text.toLowerCase();
  let at = -1;
  for (const x of needles) { const i = wordStart(low, x); if (i >= 0 && (at < 0 || i < at)) at = i; }
  if (at < 0) for (const x of needles) { const i = low.indexOf(x); if (i >= 0 && (at < 0 || i < at)) at = i; }
  let s = at < 0 ? 0 : Math.max(0, at - Math.round(n / 3));
  if (s > 0) { const sp = text.indexOf(' ', s); if (sp >= 0 && sp < at) s = sp + 1; }   // begin at a word
  const cut = text.slice(s, s + n), out = (s > 0 ? '…' : '') + cut + (s + n < text.length ? '…' : '');
  const lowOut = out.toLowerCase(), marks = [];
  for (const x of needles) for (let i = lowOut.indexOf(x); i >= 0; i = lowOut.indexOf(x, i + x.length)) {
    let e = i + x.length;
    while (e < out.length && LETTER.test(out[e]) && e - i < x.length + 8) e++;   // the whole word a stem begins
    if (!marks.some(m => i < m[1] && e > m[0])) marks.push([i, e]);
  }
  return { text: out, marks: marks.sort((a, b) => a[0] - b[0]) };
}
