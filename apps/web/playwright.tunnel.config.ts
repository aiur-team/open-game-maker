import { defineConfig, devices } from '@playwright/test';
import config from './playwright.config';

// The staging tunnel proof (#3315) in both engines. The spec starts its own stack, so no shared web servers.
export default defineConfig({
  ...config,
  webServer: undefined,
  projects: [
    {
      name: 'desktop-chromium',
      testMatch: '**/tunnel-preview.spec.ts',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'desktop-webkit',
      testMatch: '**/tunnel-preview.spec.ts',
      use: { ...devices['Desktop Safari'], browserName: 'webkit', launchOptions: { args: [] } },
    },
  ],
});
