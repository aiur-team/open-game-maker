#!/usr/bin/env node
import { endSoon, outliveReader } from './process-end.js';
import { run } from './run.js';

const argv = process.argv.slice(2);
/* Other work waits until no publish runs (#4794). Commands that serve or watch end only when they are told to. */
const publishes = argv[0] === 'publish';
if (publishes) outliveReader();
process.exitCode = await run(argv, {
  onTestTimeout: (exitCode = 1) => {
    // Exit even if a wedged Playwright transport keeps the executable alive.
    setTimeout(() => process.exit(exitCode), 5_000).unref();
  },
});
if (publishes) endSoon('publish', process.exitCode);
