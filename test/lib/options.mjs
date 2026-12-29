// What `bin/learn test` was asked for (test/acceptance.mjs lists the flags).
const args = process.argv.slice(2), has = name => args.includes(name), after = name => (has(name) ? args[args.indexOf(name) + 1] : null);
for (const n of ['--only', '--section']) if (has(n) && !after(n)) { console.error(`${n} needs a name after it`); process.exit(1); }
export const opt = { headed: has('--headed'), keep: has('--keep'), real: has('--real'), only: after('--only'), section: after('--section'),
  coverage: has('--coverage'), parallel: has('--parallel') ? Math.max(1, Math.floor(Number(after('--parallel')) || 4)) : 0 };
