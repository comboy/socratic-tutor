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
