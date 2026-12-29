// Which functions the tests never ran: what to cover before moving code about.
//
//   d=$(mktemp -d); NODE_V8_COVERAGE=$d TEST_COVERAGE=$d NODE_OPTIONS="--require $PWD/test/lib/coverage-preload.cjs" \
//     node test/acceptance.mjs [--section …]          (several parts at once may share the folder)
//   node test/lib/coverage.mjs $d [part of a path]    a line per file, and the names of what never ran
//
// Server side and commands: Node's own coverage. The page: Chrome's, kept by chrome.mjs before a
// document goes. A process killed outright (SIGKILL) leaves nothing, so "never ran" can be wrong
// for what only runs in one; "ran" is always true.
import fs from 'node:fs';
import path from 'node:path';

const [dir, only = ''] = process.argv.slice(2);
if (!dir) { console.error('usage: node test/lib/coverage.mjs <coverage folder> [part of a path]'); process.exit(1); }
// where the code is in the repo, whatever copy of it ran and however the page asked for it
function fileOf(url) {
  const p = decodeURIComponent(url.replace(/[?#].*$/, ''));
  if (/\/vendor\//.test(p)) return null;
  if (p.startsWith('http')) { const q = p.replace(/^https?:\/\/[^/]+\//, ''); return q.startsWith('components/') ? q : 'web/' + q; }
  const m = p.match(/^file:\/\/.*?\/((?:bin\/learn|app\/|web\/|components\/).*)$/);
  return m && !/\/(learn-test|node_modules)/.test(p) ? m[1] : null;
}
const files = new Map();   // file -> Map("name@start" -> { name, start, size, ran })
for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.json'))) {
  let j; try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }   // (cut off by a kill)
  for (const s of j.result || []) {
    const file = fileOf(s.url); if (!file || !file.includes(only)) continue;
    const seen = files.get(file) || files.set(file, new Map()).get(file);
    for (const fn of s.functions) {
      const r = fn.ranges[0], key = `${fn.functionName}@${r.startOffset}`;
      const was = seen.get(key) || seen.set(key, { name: fn.functionName, start: r.startOffset, size: r.endOffset - r.startOffset, ran: false }).get(key);
      if (r.count > 0) was.ran = true;
    }
  }
}
let all = 0, ran = 0;
for (const [file, seen] of [...files].sort((a, b) => a[0].localeCompare(b[0]))) {
  const named = [...seen.values()].filter(f => f.name), n = named.filter(f => f.ran).length;
  all += named.length; ran += n;
  const never = named.filter(f => !f.ran).sort((a, b) => b.size - a.size);
  console.log(`${file}: ${n} of ${named.length} named functions ran${never.length ? `; never: ${never.map(f => `${f.name} (${f.size})`).join(', ')}` : ''}`);
}
console.log(`\n${ran} of ${all} named functions ran, in ${files.size} files (in brackets: characters of code)`);
