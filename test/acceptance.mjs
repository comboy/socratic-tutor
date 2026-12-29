#!/usr/bin/env node
// Acceptance tests: the whole system on a throwaway copy of test/fixture/topics.
//
//   bin/learn test [--headed] [--keep] [--real] [--only <substring>[|<another>…]] [--section <heading or file>[|<another>…]]
//
// Starts the real launcher (bin/learn start) with the fake tutor in place of claude, on its own
// port and data directory, then drives the UI in headless Chrome. Never touches topics/ or a
// running tutor. Screenshots land in test/out/ (gitignored) for a quick look.
//   --real       also smoke-test rendering of every message in your real topics (read-only copy)
//
// The tests are in test/cases/, a file per section (cases/index.mjs: their order); lib/harness.mjs is
// what they stand on, lib/run.mjs runs them.
import { opt } from './lib/options.mjs';
import { pick } from './cases/index.mjs';

try { pick(opt); } catch (e) { console.error(e.message); process.exit(1); }   // (a name that is no section)
await import('./lib/run.mjs');
