import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.browser.test.ts'],
    setupFiles: ['../../scripts/test/browser-half.ts'],
    testTimeout: 120_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    /* For the tests of a file that ask to run together. They mostly wait: six leave a CI runner's four cores some room,
       eight keep them busy (#3637). */
    maxConcurrency: 6,
  },
});
