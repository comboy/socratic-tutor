// The reading view of a message: what was said, without what only the browser needs.
//
// A tutor reading history (`bin/learn show`, `recent`, the entries `resume` prints) spends its
// attention on every byte it is given. A reply's source is often mostly drawing code (measured
// 2026-12-02: one reply of 11 KB, 9 KB of it a `viz js` block with 1080 numbers, 1.5 KB prose),
// and the hover notes and colour marks around the words are for the learner's eyes. So by default
// those commands print this view, and `--raw` prints the source (what `post --corrects` needs).
//
// What stays: prose, tables, `:::` blocks, formulas, `msg:` / `wiki:` / `skill:` links (addresses a
// tutor uses), ordinary code blocks, and a small declarative drawing (a few bars, a short matrix:
// its numbers are what the learner was looking at when they answered).
const { plainNames, plainLine } = require('../web/js/markup.js');
const { questionText } = require('../web/js/journal.js');

const FENCE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm;
const VIZ = /^ {0,3}(?:`{3,}|~{3,})[ \t]*viz[ \t]+([A-Za-z0-9_-]+)[^\n]*\n([\s\S]*?)\n? {0,3}(?:`{3,}|~{3,})[ \t]*$/;
// a declarative drawing this small is kept as it is (shorten() folds it first when space is short)
const SMALL_VIZ = 320;
const kb = n => n < 1000 ? `${n} chars` : `${(n / 1024).toFixed(1)} KB`;
const oneLine = (s, n) => { s = plainNames(String(s)).replace(/\*+|`/g, '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

// the words a drawing carries about itself: its caption or title, else the first comment line of a `viz js`
function vizLabel(type, body) {
  const m = body.match(/\b(?:caption|title)["']?\s*:\s*(["'`])((?:\\.|(?!\1).)+)\1/);
  if (m) return oneLine(m[2].replace(/\\(.)/g, '$1').replace(/"/g, "'"), 90);
  const c = type === 'js' && body.match(/^\s*\/\/\s*(\S.*)$/m);
  return c ? oneLine(c[1], 90) : '';
}
const vizLine = (type, body, hint) => { const l = vizLabel(type, body); return `[drawing: viz ${type}${l ? ` "${l}"` : ''}, ${kb(body.length)}${hint ? '; ' + hint : ''}]`; };
const DRAWING = /^\[drawing: viz [^\n]*\]$/;

// markup of the prose: never applied inside a code block, and not in a code span or a formula
// either, which web/js/md.js sets aside the same way before it reads the marks (`{{ user|upper }}`
// in a lesson on templates and $\frac{{a}}{{b}}$ are what the learner saw, as written). One pass,
// leftmost first, as there: a hover note may hold a formula, and goes with it.
const MARKUP = new RegExp([
  /(`[^`\n]+`|\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\$[^\s$](?:[^$\n]*?[^\s$\\])?\$(?!\d)|\\\(.+?\\\))/,   // 1: as it is
  /!\[([^\]\n]*)\]\(((?:visual|media):[^)\s]+)\)/,                                                       // 2, 3: a picture
  /\[((?:[^\[\]\n]|\[[^\[\]\n]*\])+)\]\((?:tip|more|term):(?:[^()\n]|\([^()\n]*\))*\)/,                  // 4: words with a hover note
  /\{\{([^{}|\n]+?)(?:\|[^{}\n]+?)?\}\}/,                                                                // 5: a name in its colour
].map(r => r.source).join('|'), 'g');
const inline = s => s.replace(MARKUP, (all, asIs, cap, to, words, name) => asIs ?? (to != null ? `[picture: ${plainNames(cap).trim() ? plainNames(cap).trim() + ' ' : ''}(${to})]` : words != null ? inline(words) : name));

// text: a message's markdown. opts.hint: how to get the code of a folded drawing (`--raw to see
// the code`); opts.fold: fold every drawing, the small ones too.
function readingView(text, opts = {}) {
  const src = String(text || ''), hint = opts.hint ?? '--raw to see the code';
  let out = '', at = 0;
  for (const m of src.matchAll(FENCE)) {
    out += inline(src.slice(at, m.index));
    const v = m[0].match(VIZ);
    out += !v ? m[0] : (opts.fold || v[1].toLowerCase() === 'js' || v[2].length > SMALL_VIZ) ? vizLine(v[1].toLowerCase(), v[2], hint) : m[0];
    at = m.index + m[0].length;
  }
  return out + inline(src.slice(at));
}

// What a message shows unfolded and what it keeps folded: `:::nitty` (the optional nitty-gritty)
// and `:::details` open only on a click, so a reply's length as the learner meets it leaves them
// out (app/signals.js counts them apart). Fences are skipped; a block nested in a folded one is
// folded with it. -> { open, folded } (text; the folded blocks' markers dropped)
const FOLDED = new Set(['nitty', 'details']);
function foldedSplit(text) {
  const open = [], folded = [];
  let fence = null, depth = 0;   // depth: ::: blocks open inside the folded one (0: not in one)
  for (const line of String(text || '').split('\n')) {
    const f = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (f) { if (!fence) fence = f[1]; else if (line.trim().startsWith(fence)) fence = null; }
    else if (!fence) {
      const o = line.match(/^:::\s*([a-z]+)/);
      if (o && (depth || FOLDED.has(o[1]))) { depth++; continue; }
      if (depth && /^:::\s*$/.test(line)) { depth--; continue; }
    }
    (depth ? folded : open).push(line);
  }
  return { open: open.join('\n'), folded: folded.join('\n') };
}

// ---- shortening by block
// The old way cut the middle out of a long message, which is where its table or its question
// usually stood, and the next message refers to exactly those. Here the message is taken apart
// into blocks and the cheapest go first: drawings, then the middle of long paragraphs, then the
// later rows of long tables, then whole paragraphs from the middle. The budget is a target: what
// is left after that (the question, table heads, one-line drawings) is printed. A `:::question` block is
// never touched, and every cut says how much it left out.
function blocks(text) {
  const out = []; let cur = [], inside = null;   // inside: the fence or the ::: block we are in
  const push = () => { if (cur.length) out.push(cur.join('\n')); cur = []; };
  for (const line of String(text).split('\n')) {
    if (inside) {
      cur.push(line);
      if (inside === ':::' ? /^:::\s*$/.test(line) : new RegExp(`^ {0,3}${inside}[ \\t]*$`).test(line)) { inside = null; push(); }
      continue;
    }
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) { push(); cur.push(line); inside = fence[1]; continue; }
    if (/^:::[a-z]/.test(line)) { push(); cur.push(line); inside = ':::'; continue; }
    if (!line.trim()) { push(); continue; }
    cur.push(line);
  }
  push();
  return out;
}
const kindOf = b => /^:::question/.test(b) ? 'question' : /^:::\s*(nitty|details)\b/.test(b) ? 'folded' : DRAWING.test(b) ? 'drawing' : /^ {0,3}(`{3,}|~{3,})[ \t]*viz\b/.test(b) ? 'viz'
  : b.split('\n').length > 2 && b.split('\n').every(l => /^\s*\|/.test(l)) ? 'table' : 'prose';

// the middle out of a paragraph, at word ends, saying how much
function cutMiddle(b, keep) {
  if (b.length <= keep + 120) return b;   // a cut that saves less than a line costs more than it gives
  let head = b.slice(0, Math.round(keep * 0.6)), tail = b.slice(b.length - Math.round(keep * 0.4));
  head = head.replace(/\s+\S*$/, '') || head; tail = tail.replace(/^\S*\s+/, '') || tail;
  return `${head} … ${b.length - head.length - tail.length} chars … ${tail}`;
}
function cutTable(b, rows) {
  const lines = b.split('\n'), head = /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[1] || '') ? 2 : 1;
  if (lines.length <= head + rows + 1) return b;
  return [...lines.slice(0, head + rows), `… ${lines.length - head - rows} more rows`].join('\n');
}

function shorten(text, budget) {
  if (text.length <= budget) return text;
  let B = blocks(text).map(b => ({ text: b, kind: kindOf(b) }));
  const size = () => B.reduce((n, b) => n + b.text.length + 2, -2);
  // 1. drawings: a kept small one folds to its line, and a line loses its hint
  for (const b of B) {
    if (b.kind === 'viz') { b.text = readingView(b.text, { fold: true, hint: '' }); b.kind = 'drawing'; }
    else if (b.kind === 'drawing') b.text = b.text.replace(/; [^;"\]]*\]$/, ']');
    // a folded part (the nitty-gritty, a deeper dive) is what the learner may never have opened: its line only
    else if (b.kind === 'folded') { const [, k, t] = b.text.match(/^:::\s*([a-z]+)\s*(.*)/); b.text = `[folded :::${k}${t.trim() ? ` "${oneLine(plainLine(t), 80)}"` : ''}, ${kb(b.text.length)} left out]`; }
  }
  // 2. the middle of long paragraphs: the longest give the most, down to a floor that still reads
  // (each pass cuts from the original, so a paragraph is never cut twice into "… … …")
  const prose = B.filter(b => b.kind === 'prose').sort((a, b) => b.text.length - a.text.length);
  for (const b of prose) b.was = b.text;
  for (const keep of [600, 400, 280, 200]) for (const b of prose) if (size() > budget) b.text = cutMiddle(b.was, keep);
  // 3. long tables: the header and the first rows
  for (const b of B) if (size() > budget && b.kind === 'table') b.text = cutTable(b.text, 4);
  // 4. whole blocks from the middle; the first and the last block, tables and the question stay
  if (size() > budget) {
    const mid = B.map((b, i) => i).filter(i => i > 0 && i < B.length - 1 && B[i].kind === 'prose' && B[i].text.length >= 100);   // (a short line is often what introduces the table after it; a drawing is one line already)
    const order = [...mid].sort((a, b) => Math.abs(b - (B.length - 1) / 2) - Math.abs(a - (B.length - 1) / 2));   // nearest the middle last
    const gone = new Set();
    while (order.length && size() - [...gone].reduce((n, i) => n + B[i].text.length + 2, 0) + 40 > budget) gone.add(order.pop());
    if (gone.size) {
      const out = []; let run = null;
      B.forEach((b, i) => {
        if (!gone.has(i)) { run = null; out.push(b); return; }
        if (!run) { run = { kind: 'gap', n: 0, chars: 0, text: '' }; out.push(run); }
        run.n++; run.chars += (b.was || b.text).length; run.text = `… ${run.n} paragraph${run.n > 1 ? 's' : ''}, ${run.chars} chars`;
      });
      B = out;
    }
  }
  return B.map(b => b.text).join('\n\n');
}

// One line of what a learner's message replied to: the tutor's question if that message asked
// one, else how it began.
function gist(text, n = 160) {
  const q = questionText(text);
  const body = q ?? String(text || '').replace(FENCE, ' ').replace(/^#{1,6} +[^\n]*$/gm, ' ').replace(/^:::[^\n]*$/gm, ' ');
  let t = oneLine(inline(body).replace(/\[([^\]\n]+)\]\([a-z]+:[^)\n]*\)/g, '$1').replace(/\$\$?/g, ''), 4000);
  if (q == null) { const s = t.match(/^.{20,}?[.?!:](?=\s|$)/); if (s) t = s[0]; }
  return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : t;
}

// The lines of a message's reading view that its source doesn't have (a drawing's line, a sentence
// that lost its hover note) and that `text` has: `text` was copied from the reading view, and as a
// correction it would take those away from the learner without saying so.
function fromReadingView(source, text) {
  const src = new Set(String(source).split('\n')), got = new Set(String(text).split('\n'));
  return readingView(source).split('\n').filter(l => l.trim() && !src.has(l) && got.has(l));
}

module.exports = { readingView, shorten, gist, blocks, fromReadingView, foldedSplit };
