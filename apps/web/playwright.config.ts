import { defineConfig, devices } from '@playwright/test';

import { launchArgs } from './e2e/support/gpu';

// Keep CI's stable default while allowing concurrent local agent runs to choose an unused port.
// eslint-disable-next-line no-restricted-properties
const previewPort = process.env.OGM_WEB_E2E_PORT ?? '23170';
const previewOrigin = `http://127.0.0.1:${previewPort}`;
// eslint-disable-next-line no-restricted-properties
const bridgePort = process.env.OGM_WEB_BRIDGE_PORT ?? '10001';
const bridgeOrigin = `http://127.0.0.1:${bridgePort}`;
// CI splits this suite across runners with OGM_WEB_E2E_SHARD=<current>/<total> (#1697).
// eslint-disable-next-line no-restricted-properties
const shardMatch = /^(\d+)\/(\d+)$/.exec(process.env.OGM_WEB_E2E_SHARD ?? '');

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  shard: shardMatch ? { current: Number(shardMatch[1]), total: Number(shardMatch[2]) } : null,
  reporter: [['list'], ['./e2e/support/setup-reporter.ts']],
  // Context setup shares the test timeout and can be slow on CI runners.
  timeout: 60_000,
  use: {
    baseURL: previewOrigin,
    launchOptions: { args: launchArgs() },
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: `pnpm exec vite preview --host 127.0.0.1 --port ${previewPort} --strictPort`,
      url: previewOrigin,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: 'pipe',
    },
    {
      command: `OGM_WEB_BRIDGE_PORT=${bridgePort} node e2e/support/serve-bridge-game.ts`,
      url: `${bridgeOrigin}/health`,
      reuseExistingServer: false,
    },
  ],
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'phone',
      use: { ...devices['iPhone 13'], defaultBrowserType: undefined },
    },
  ],
});
