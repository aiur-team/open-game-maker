import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.browser.test.ts'],
    globalSetup: ['../../scripts/test/temp-session.ts'],
    setupFiles: ['../../scripts/test/temp-hooks.ts', 'test/browser-half-setup.ts'],
    testTimeout: 120_000,
    fileParallelism: false,
  },
});
