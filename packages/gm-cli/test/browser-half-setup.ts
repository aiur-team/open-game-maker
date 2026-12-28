import { beforeEach } from 'vitest';

// CI runs one ten-minute file on two runners, every other test of a suite on each (.github/browser-shards.json).
const half = Number(process.env.BROWSER_TEST_HALF);
if (half)
  beforeEach(({ task, skip }) => {
    const siblings = task.suite?.tasks ?? task.file.tasks;
    if (siblings.indexOf(task) % 2 !== half - 1) skip();
  });
