#!/usr/bin/env node
import { run } from './run.js';

process.exitCode = await run(process.argv.slice(2), {
  onTestTimeout: (exitCode = 1) => {
    // Exit even if a wedged Playwright transport keeps the executable alive.
    setTimeout(() => process.exit(exitCode), 5_000).unref();
  },
});
