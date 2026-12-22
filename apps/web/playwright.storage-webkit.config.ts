import { defineConfig, devices } from '@playwright/test';
import config from './playwright.config';

/* A game with a storage that never answers, in Safari's engine. The spec starts its own stack, so no shared servers. */
const webkit = { browserName: 'webkit' as const, launchOptions: { args: [] } };
export default defineConfig({
  ...config,
  webServer: undefined,
  testMatch: '**/silent-storage.spec.ts',
  projects: [
    { name: 'desktop-webkit', use: { ...devices['Desktop Safari'], ...webkit } },
    { name: 'phone-webkit', use: { ...devices['iPhone 13'], ...webkit } },
  ],
});
