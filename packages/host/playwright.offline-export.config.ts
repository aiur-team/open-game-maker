import { defineConfig } from '@playwright/test';

import browserConfig from './playwright.config.js';

export default defineConfig({
  testDir: './test/offline-export',
  testMatch: '**/*.spec.ts',
  workers: 1,
  use: {
    browserName: 'chromium',
    hasTouch: true,
    isMobile: true,
    viewport: { width: 700, height: 430 },
    launchOptions: browserConfig.use?.launchOptions,
  },
});
