#!/usr/bin/env node
// The UI's dictionaries against the code (web/js/i18n.js): every literal key the code looks up with
// t('…') or tn(n, '…', '…') has an entry in each dictionary (web/i18n/<code>.js), and a plural entry
// has the forms its language needs. A key without an entry still works (it shows in English), so
// nothing else would notice a string added without its translation; this does. Also lists entries
// no code uses any more (a warning: ts() keys, which come from the server, can't be told apart).
//
//   node test/i18n.mjs [--unused] [files…]   exit 1 when an entry is missing
// Run by the acceptance tests (test/acceptance.mjs) before the browser starts.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CODE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2), showUnused = args.includes('--unused');
const only = args.filter(a => !a.startsWith('--')).map(f => path.resolve(f));

function walk(d, out = []) {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { if (!['vendor', 'i18n'].includes(f.name)) walk(p, out); }
    else if (/\.(m?js)$/.test(f.name) && f.name !== 'i18n.js') out.push(p);
  }
  return out;
}
// the app's UI and the components' browser files (components/<name>/web/, their dictionaries in its i18n/)
const COMP = path.join(CODE, 'components');
const compWeb = fs.existsSync(COMP) ? fs.readdirSync(COMP).map(c => path.join(COMP, c, 'web')).filter(d => fs.existsSync(d)) : [];
const files = only.length ? only : [path.join(CODE, 'web'), ...compWeb].flatMap(d => walk(d));

// a JS string literal starting at s[i] ('…', "…" or `…` without ${}) -> [value, end] or null
function literal(s, i) {
  const q = s[i];
  if (!`'"\``.includes(q)) return null;
  let v = '';
  for (let j = i + 1; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') {
      const n = s[++j];
      if (n === 'u') { v += String.fromCharCode(parseInt(s.slice(j + 1, j + 5), 16)); j += 4; }
      else v += n === 'n' ? '\n' : n === 't' ? '\t' : n;
      continue;
    }
    if (q === '`' && c === '$' && s[j + 1] === '{') return null;
    if (c === q) return [v, j + 1];
    v += c;
  }
  return null;
}
const skipWs = (s, i) => { while (/\s/.test(s[i])) i++; return i; };

const uses = [];   // { key, plural: bool, one, file, line }
let dynamic = 0;
for (const f of files) {
  const s = fs.readFileSync(f, 'utf8');
  // the names t and tn have in this file (a module with a local `t` imports it as, e.g., `t as tr`)
  const names = { t: 't', tn: 'tn' };
  for (const im of s.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"][./]*(?:js\/)?i18n\.js['"]/g))
    for (const [, a, b] of im[1].matchAll(/\b(tn?)\s+as\s+([\w$]+)/g)) names[a] = b;
  const kind = Object.fromEntries(Object.entries(names).map(([k, v]) => [v, k]));
  const re = new RegExp(`(?<![\\w$.])(${Object.values(names).join('|')})\\(`, 'g');
  for (let m; (m = re.exec(s));) {
    const line = s.slice(0, m.index).split('\n').length, rel = path.relative(CODE, f);
    let i = skipWs(s, m.index + m[0].length);
    if (kind[m[1]] === 't') {
      const l = literal(s, i);
      if (!l) { dynamic++; continue; }
      uses.push({ key: l[0], plural: false, file: rel, line });
    } else {
      // tn(n, one, other): skip the first argument (up to a comma at depth 0)
      let depth = 0;
      for (; i < s.length; i++) { const c = s[i]; if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--; else if (c === ',' && depth === 0) break; }
      i = skipWs(s, i + 1);
      const one = literal(s, i);
      if (!one) { dynamic++; continue; }
      i = skipWs(s, one[1]); if (s[i] !== ',') { dynamic++; continue; }
      const other = literal(s, skipWs(s, i + 1));
      if (!other) { dynamic++; continue; }
      uses.push({ key: other[0], one: one[0], plural: true, file: rel, line });
    }
  }
}

let bad = 0;
const dicts = fs.readdirSync(path.join(CODE, 'web', 'i18n')).filter(f => /^[a-z]{2,3}\.js$/.test(f));
for (const d of dicts) {
  const lang = d.replace('.js', '');
  const dict = { ...(await import(pathToFileURL(path.join(CODE, 'web', 'i18n', d)))).default };
  // and the components' own words for this language (added by them at load: web/js/i18n.js addWords)
  for (const c of compWeb.map(w => path.join(w, 'i18n', d)).filter(f => fs.existsSync(f))) Object.assign(dict, (await import(pathToFileURL(c))).default);
  const cats = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
  const plain = k => { const i = k.lastIndexOf('|'); return i > 0 && !/\s/.test(k.slice(i + 1)) ? k.slice(0, i) : k; };
  const missing = new Map(), wrong = [];
  for (const u of uses) {
    const v = dict[u.key];
    if (v == null) { if (!missing.has(u.key)) missing.set(u.key, u); continue; }
    if (u.plural) {
      if (typeof v !== 'object' || cats.some(c => !(c in v))) wrong.push(`${u.file}:${u.line} "${u.key}": a plural needs the forms ${cats.join(', ')} (has ${typeof v === 'object' ? Object.keys(v).join(', ') : 'a string'})`);
    } else if (typeof v !== 'string') wrong.push(`${u.file}:${u.line} "${u.key}": t() needs a string entry`);
    else {
      // a {placeholder} in the key must survive into the translation
      const ph = k => [...k.matchAll(/\{(\w+)\}/g)].map(x => x[1]).sort().join();
      if (ph(plain(u.key)) !== ph(v) && !/^\s*$/.test(v)) wrong.push(`${u.file}:${u.line} "${u.key}": placeholders differ: ${ph(plain(u.key))} vs ${ph(v)}`);
    }
  }
  // a key in two part files (web/i18n/<code>/*.js) with two different translations: the later file
  // wins without a word, and one of the two places reads wrong (a '|context' key separates them)
  const partsDir = path.join(CODE, 'web', 'i18n', lang), seen = new Map();
  const partFiles = [...(fs.existsSync(partsDir) ? fs.readdirSync(partsDir).filter(f => f.endsWith('.js')).sort().map(f => path.join(partsDir, f)) : []),
    ...compWeb.map(d => path.join(d, 'i18n', lang + '.js')).filter(f => fs.existsSync(f))];
  for (const file of partFiles) {
    const f = path.relative(CODE, file);
    const part = (await import(pathToFileURL(file))).default || {};
    for (const [k, v] of Object.entries(part)) {
      if (k === '__patterns') continue;
      const prev = seen.get(k);
      if (prev && JSON.stringify(prev.v) !== JSON.stringify(v)) wrong.push(`"${k}": ${prev.f} and ${f} translate it differently (${JSON.stringify(prev.v)} / ${JSON.stringify(v)}); make them agree or give one a '|context' key`);
      seen.set(k, { v, f });
    }
  }
  bad += missing.size + wrong.length;
  if (missing.size) console.log(`${lang}: ${missing.size} key(s) without an entry:\n` + [...missing.values()].map(u => `  ${u.file}:${u.line}  ${JSON.stringify(u.key)}`).join('\n'));
  if (wrong.length) console.log(`${lang}: ${wrong.length} entr${wrong.length > 1 ? 'ies' : 'y'} of the wrong shape:\n  ` + wrong.join('\n  '));
  if (showUnused) {
    const used = new Set(uses.map(u => u.key));
    const unused = Object.keys(dict).filter(k => k !== '__patterns' && !used.has(k));
    console.log(`${lang}: ${unused.length} entries no t()/tn() literal uses (some are ts() keys, for text from the server):\n  ` + unused.map(k => JSON.stringify(k)).join('\n  '));
  }
  if (!missing.size && !wrong.length) console.log(`${lang}: all ${new Set(uses.map(u => u.key)).size} keys have an entry (${dynamic} lookups with a computed key not checked)`);
}
process.exit(bad ? 1 : 0);
