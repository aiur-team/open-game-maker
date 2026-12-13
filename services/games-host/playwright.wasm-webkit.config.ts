import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './test/browser',
  testMatch: '**/wasm-runtime.spec.ts',
  workers: 1,
  use: { ...devices['Desktop Safari'], browserName: 'webkit', headless: true },
});
