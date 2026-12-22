import { defineConfig, devices } from '@playwright/test';
import config from './playwright.config';

// The staging tunnel proof (#3315) and the previews on separate sites (#3724), in both engines. Each spec starts its own
// stack, so no shared web servers.
const testMatch = ['**/tunnel-preview.spec.ts', '**/live-preview-origins.spec.ts', '**/zz-webkit.spec.ts'];

export default defineConfig({
  ...config,
  webServer: undefined,
  projects: [
    {
      name: 'desktop-chromium',
      testMatch,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'desktop-webkit',
      testMatch,
      use: { ...devices['Desktop Safari'], browserName: 'webkit', launchOptions: { args: [] } },
    },
  ],
});
