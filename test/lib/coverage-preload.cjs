// Loaded into every node process of a run that measures coverage (coverage.mjs): Node writes what ran
// when a process exits, not when a signal ends it, and a server is always ended by one.
'use strict';
// (only the long-lived ones: a test sends a signal to a check, and looks at how it ended)
if (process.argv.includes('serve') || process.argv.includes('start')) for (const [sig, code] of [['SIGTERM', 143], ['SIGHUP', 129]])
  process.on(sig, function end() { if (process.listenerCount(sig) === 1) process.exit(code); });
