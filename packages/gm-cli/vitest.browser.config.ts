import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.browser.test.ts'],
    globalSetup: ['../../scripts/test/temp-session.ts'],
    setupFiles: ['../../scripts/test/temp-hooks.ts', '../../scripts/test/browser-half.ts'],
    testTimeout: 120_000,
    fileParallelism: false,
  },
});
