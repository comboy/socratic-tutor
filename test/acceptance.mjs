#!/usr/bin/env node
// Acceptance tests: the whole system on a throwaway copy of test/fixture/topics.
//
//   bin/learn test [--headed] [--keep] [--real] [--only <substring>[|<another>…]] [--section <heading or file>[|<another>…]]
//                  [--parallel [n]] [--coverage]
//
// Starts the real launcher (bin/learn start) with the fake tutor in place of claude, on its own
// port and data directory, then drives the UI in headless Chrome. Never touches topics/ or a
// running tutor. Screenshots land in test/out/ (gitignored) for a quick look.
//   --real       also smoke-test rendering of every message in your real topics (read-only copy)
//   --parallel   every section in a process of its own, n at the same time (4), each on a copy of the
//                code as it was at the start (lib/parts.mjs); screenshots in test/out/<section's file>/
//   --coverage   which functions the tests never ran, at the end (lib/coverage.mjs)
//
// The tests are in test/cases/, a file per section (cases/index.mjs: their order); lib/harness.mjs is
// what they stand on, lib/run.mjs runs them.
import { opt } from './lib/options.mjs';
import { pick } from './cases/index.mjs';

try { pick(opt); } catch (e) { console.error(e.message); process.exit(1); }   // (a name that is no section)
await import(opt.parallel || opt.coverage ? './lib/parts.mjs' : './lib/run.mjs');
