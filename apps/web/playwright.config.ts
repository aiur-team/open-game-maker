import { fileURLToPath } from 'node:url';

import { defineConfig, devices } from '@playwright/test';

import { launchArgs } from './e2e/support/gpu';
import { filePatterns, readTimings, shardFiles, specFiles } from './e2e/support/shard-balance';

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
// Each shard runs whole spec files, balanced by measured duration (e2e/shard-timings.json), not Playwright's count split.
// The first shard also runs the script and system tests of `test:browser`, a minute for all three workers (#3637).
const FIRST_SHARD_SECONDS = 180;
const shard = shardMatch ? { current: Number(shardMatch[1]), total: Number(shardMatch[2]) } : null;
const shardMatches = shard
  ? filePatterns(
      shardFiles(
        specFiles(fileURLToPath(new URL('./e2e', import.meta.url)), fileURLToPath(new URL('.', import.meta.url))),
        readTimings(fileURLToPath(new URL('./e2e/shard-timings.json', import.meta.url))),
        shard,
        FIRST_SHARD_SECONDS,
      ),
    )
  : null;

// OGM_WEB_E2E_BROWSER=webkit runs specs in Safari's engine (#4311). CI does not. Specs that pass Chromium's own flags
// or use its debugging protocol can't run there.
// eslint-disable-next-line no-restricted-properties
const inWebKit = process.env.OGM_WEB_E2E_BROWSER === 'webkit';

export default defineConfig({
  testDir: './e2e',
  testMatch: shardMatches ?? '**/*.spec.ts',
  fullyParallel: true,
  // Playwright's default is half the cores. Pages leave CI's four cores mostly idle since #3637, so use one more.
  // eslint-disable-next-line no-restricted-properties
  ...(process.env.CI ? { workers: 3 } : {}),
  reporter: [['list'], ['./e2e/support/setup-reporter.ts']],
  // Context setup shares the test timeout and can be slow on CI runners; it must also leave room for slow expects.
  timeout: 120_000,
  // Covers expect(...) and expect.poll. CI runners can stall a page past Playwright's default 5 s (#3532).
  expect: { timeout: 20_000 },
  use: {
    baseURL: previewOrigin,
    ...(inWebKit ? {} : { launchOptions: { args: launchArgs() } }),
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'pnpm --filter @ogm/api exec tsx ../../apps/web/e2e/support/serve-api.ts',
      wait: { stdout: /^\[browser API\] ready http:\/\/127\.0\.0\.1:\d+$/m },
      stdout: 'pipe',
      stderr: 'pipe',
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    },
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
      use: { ...devices[inWebKit ? 'Desktop Safari' : 'Desktop Chrome'] },
    },
    {
      name: 'phone',
      use: { ...devices['iPhone 13'], defaultBrowserType: inWebKit ? 'webkit' : undefined },
    },
  ],
});
