import { aroundAll, aroundEach, expect, inject } from 'vitest';

import { beginTempTest, endTempSuite, endTempTest, setTestTempRoot } from './temp-directories.js';

// Each Vitest invocation gets a private temp root; other workers' directories stay untouched.
const root = inject('testTempRoot');
setTestTempRoot(root, expect.getState().testPath);
process.env.TMPDIR = root;
process.env.TMP = root;
process.env.TEMP = root;

aroundEach(async (runTest) => {
  beginTempTest();
  try {
    await runTest();
  } finally {
    endTempTest();
  }
});

aroundAll(async (runSuite) => {
  try {
    await runSuite();
  } finally {
    endTempSuite();
  }
});
