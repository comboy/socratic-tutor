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
