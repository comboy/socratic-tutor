// Small readers of the workspace's own markup, shared by the UI (web/viz/scene.js, visual.js,
// web/js/panels.js) and the CLI/server (app/visuals.js, check.js, pill.js, bin/learn, via require). No DOM.

// {{name|key}} (a name wearing its legend colour, docs/formats.md) -> name, for where markup
// can't be drawn: a tooltip, a terminal, index.json, a portable summary.
export const plainNames = s => String(s || '').replace(/\{\{([^{}|\n]+?)(?:\|[^{}\n]+?)?\}\}/g, '$1');

// "real name | detail" of a more: note ([plain words](more:real name | detail)) -> [name, detail];
// without a bar the whole note is the detail.
export function splitMore(s) {
  const t = String(s || ''), i = t.indexOf('|');
  return i < 0 ? ['', t.trim()] : [t.slice(0, i).trim(), t.slice(i + 1).trim()];
}

// The header comment of a prepared visual (docs/visuals.md): /* visual \n key: value … */ -> { key: value }.
// A line that isn't "key: value" continues the value above it.
export function visualHeader(src) {
  const m = String(src).match(/^\s*\/\*+\s*visual\b[^\n]*\n([\s\S]*?)\*\//), out = {};
  let k = null;
  for (const line of (m ? m[1] : '').split('\n')) {
    const kv = line.match(/^\s*([a-z][a-z-]*)\s*:\s*(.*)$/);
    if (kv) { k = kv[1]; out[k] = kv[2].trim(); } else if (k && line.trim()) out[k] += ' ' + line.trim();
  }
  return out;
}

// A text without its `:::private` blocks (personal health content, docs/formats.md), for a view of
// the learner's learning that others may see. Fenced code is left as it is; a block nested inside
// goes with it. `mark`: what stands in a removed block's place ('' leaves nothing).
export function withoutPrivate(src, mark = '') {
  const out = [];
  let fence = null, depth = 0;
  for (const line of String(src || '').split('\n')) {
    const f = !depth && line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (f) { if (!fence) fence = f[1]; else if (line.trim().startsWith(fence)) fence = null; out.push(line); continue; }
    if (fence) { out.push(line); continue; }
    const open = line.match(/^:::\s*([a-z]+)/);
    if (open && (depth || open[1] === 'private')) { if (!depth && mark) out.push(mark); depth++; continue; }
    if (depth) { if (/^:::\s*$/.test(line)) depth--; continue; }
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

// ---------------------------------------------------------------- passages
// A passage of a message, named in a msg: link by words copied from it:
// [the goat antibody](msg:2026-12-17.12#"a goat antibody made against the stem"). Its card shows
// that paragraph (list item, table row) with the words marked, and a click opens the message
// there, instead of a whole long reply to hunt through for one fact (#277: "anything you can,
// bring me on a plate"). The words are compared as passageKey: case, punctuation and markdown
// marks don't count, so "**IgE** binds" names "IgE binds".
// -> the words inside the quotes of a link's #"…", or null (not a passage: #table, #fig…)
export function passageOf(block) {
  const m = String(block ?? '').trim().match(/^["“”„](.*?)["“”]?$/s);
  return m && passageKey(m[1]) ? m[1].trim() : null;
}
export const passageKey = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// The places in a markdown text a passage can stand in, as the UI draws them (a paragraph, a list
// item, a heading, a table cell), each as a passageKey: what `post` checks a passage link against.
// Code, drawings and maths are left out (the UI looks for the words in the text around them).
export function sourcePlaces(src) {
  const text = String(src || '')
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, '\n\n')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ').replace(/\$[^$\n]*\$/g, ' ')
    .replace(/!\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)/g, ' ')
    .replace(/\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, '$1');
  const out = [];
  let cur = [];
  const end = () => { if (cur.length) out.push(passageKey(plainNames(cur.join(' ')))); cur = []; };
  for (const line of text.split('\n')) {
    if (!line.trim() || /^\s*:::/.test(line) || /^\s*\|?\s*:?-{3,}/.test(line)) { end(); continue; }
    if (/^\s*\|/.test(line)) { end(); for (const c of line.split('|')) if (c.trim()) out.push(passageKey(plainNames(c))); continue; }
    if (/^\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s|>)/.test(line)) end();
    cur.push(line.replace(/^\s*(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+|>\s?)/, ''));
  }
  end();
  return out.filter(Boolean);
}
export function hasPassage(src, words) {
  const k = passageKey(words);
  return !!k && sourcePlaces(src).some(p => p.includes(k));
}

// ---------------------------------------------------------------- embeds
// What follows `](<scheme>:` in ![caption](<scheme>:<ref>), up to the bracket that closes it: a ref
// may hold brackets of its own, in pairs (a molecule's: mol:CC(=O)O), but no space. Eight deep.
let nest = '[^()\\s]*';
for (let i = 0; i < 8; i++) nest = `(?:[^()\\s]|\\(${nest}\\))*`;
export const EMBED_REF = nest;
// its caption: anything up to the ] that closes it, brackets in pairs inside it (![Ammonium, [NH4+]](mol:[NH4+]))
export const EMBED_CAPTION = '(?:[^\\[\\]\\n]|\\[[^\\[\\]\\n]*\\])*|[^\\]\\n]*';

// ---------------------------------------------------------------- maths
// KaTeX's `trust`: the commands that may reach the page's HTML (the \k keys are made of them). \href, \url,
// \includegraphics, \htmlStyle are drawn as their source, in red. One list for the page (md.js) and `post` (app/check.js).
export const trustTex = ctx => ctx.command === '\\htmlData' || ctx.command === '\\htmlClass';
// The formulas in a text, in the ways the UI reads them (md.js): [{ tex, display, at }]. Code and drawings are left out.
export function mathSpans(src) {
  const out = [];
  for (const m of String(src || '').matchAll(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|(?<!\\)\$([^\s$](?:[^$\n]*?[^\s$\\])?)\$(?!\d)|\\\((.+?)\\\)/g)) {
    const tex = m[1] ?? m[2] ?? m[3] ?? m[4];
    if (tex != null) out.push({ tex: tex.trim(), display: m[1] != null || m[2] != null, at: m.index });
  }
  return out;
}
// the end of the {…} group that opens at s[i], or -1
function groupEnd(s, i) {
  if (s[i] !== '{') return -1;
  for (let d = 0, j = i; j < s.length; j++) {
    if (s[j] === '\\') j++;
    else if (s[j] === '{') d++;
    else if (s[j] === '}' && --d === 0) return j;
  }
  return -1;
}
// fn over every \name{…}{…} (n groups) of a formula, outermost first: its return value stands in its place
function eachCommand(tex, name, n, fn) {
  let out = '', i = 0;
  for (;;) {
    const at = tex.indexOf('\\' + name + '{', i);
    if (at < 0) return out + tex.slice(i);
    const args = []; let j = at + name.length + 1;
    while (args.length < n) { const e = groupEnd(tex, j); if (e < 0) return out + tex.slice(i); args.push(tex.slice(j + 1, e)); j = e + 1; }
    out += tex.slice(i, at) + fn(...args); i = j;
  }
}
// A key inside a chemical formula: \ce{\k{acid}{NH4+} + H2O}. mhchem hands \k's text on as plain maths
// ("NH4+" with the 4 on the line), so what is keyed is given a \ce of its own.
export const keyedCe = tex => (/\\ce\{/.test(tex) && /\\k\{/.test(tex)
  ? eachCommand(tex, 'ce', 1, body => `\\ce{${eachCommand(body, 'k', 2, (k, x) => `\\k{${k}}{${/^\s*\\ce\{/.test(x) ? x : `\\ce{${x}}`}}`)}}`) : tex);
// the keyed parts of a formula: [{ key, tex }], nested ones too
export function keyedParts(tex) {
  const out = [];
  eachCommand(tex, 'k', 2, (key, x) => { out.push({ key: key.trim(), tex: x.trim() }, ...keyedParts(x)); return ''; });
  return out;
}
// The letter a symbol is written with, or null when the tex is more than one symbol (a product, a
// number, a word, a chemical formula). Its state doesn't count: subscripts, a hat, a unit (E_{pot}, \vec{E}, E' are E).
export function symbolOf(tex) {
  let s = String(tex).replace(/\\(?:mathbf|mathrm|mathit|mathcal|mathbb|boldsymbol|bm|vec|hat|bar|tilde|dot|ddot|overline|underline)\b/g, '')
    .replace(/\\(?:text|unit|pu)\{[^{}]*\}/g, '')
    .replace(/\\(?:left|right|[,;:!> ])/g, '');
  for (;;) { const m = /[_^]\s*/.exec(s); if (!m) break; const i = m.index + m[0].length, e = s[i] === '{' ? groupEnd(s, i) : s[i] === '\\' ? i + /^\\[a-zA-Z]*/.exec(s.slice(i))[0].length - 1 : i; if (e < 0) break; s = s.slice(0, m.index) + s.slice(e + 1); }
  s = s.replace(/[{}\s'~]|\|/g, '');
  return /^(?:\\Delta)?(?:[A-Za-z]|\\[A-Za-z]+)$/.test(s) && !/^\\(?:cdot|times|frac|sqrt|sum|int|to|approx|infty|ce|k|text|pm)$/.test(s) ? s.replace(/^\\Delta(?=.)/, '') : null;
}
// Keys that two different symbols share: hovering one lights the other, which says they are the same
// thing (B and E_{pot} on one key, in an equation that says they differ). -> [{ key, a, b }]
export function keyClashes(src) {
  const by = new Map(), out = [];
  for (const m of mathSpans(src)) for (const { key, tex } of keyedParts(m.tex)) for (const k of key.split(/\s+/).filter(Boolean)) {
    const s = symbolOf(tex); if (!s) continue;
    if (!by.has(k)) by.set(k, new Map());
    if (!by.get(k).has(s)) by.get(k).set(s, tex);
  }
  for (const [key, m] of by) if (m.size > 1) { const [a, b] = [...m.values()]; out.push({ key, a, b }); }
  return out;
}
// Display equations of two or more symbols with not one of them keyed: [tex]. (No \ce: reactions.)
export function unkeyedEquations(src) {
  return mathSpans(src).filter(m => m.display && /=/.test(m.tex) && !/\\(?:k|ce)\{/.test(m.tex)
    && new Set(m.tex.replace(/\\(?:text|mathrm|operatorname|pu)\{[^{}]*\}|\\[A-Za-z]+/g, ' ').match(/[A-Za-z]/g) || []).size >= 2).map(m => m.tex);
}
// The embeds of one component in a text: [{ ref, caption, image, alone }] (image: written with the !;
// alone: on a line of its own), and { broken: the line } for one whose brackets don't pair up or that holds a space.
export function embedsOf(src, scheme) {
  const out = [];
  for (const line of String(src || '').split('\n')) {
    const found = [...line.matchAll(new RegExp(`(!?)\\[(${EMBED_CAPTION})\\]\\(${scheme}:(${EMBED_REF})\\)`, 'g'))];
    for (const m of found) out.push({ ref: m[3], caption: m[2], image: !!m[1], alone: !line.replace(m[0], '').trim() });
    if (line.split(`](${scheme}:`).length - 1 > found.length) out.push({ broken: line.trim() });
  }
  return out;
}
