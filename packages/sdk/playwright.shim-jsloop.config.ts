import { defineConfig } from '@playwright/test';
import { env } from 'node:process';

const port = Number(env.SDK_JSLOOP_TEST_PORT ?? 4194);
const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
  testDir: './src',
  testMatch: ['**/shim-jsloop/fixture/{jsloop,host-sound}.spec.ts', '**/shim-core/fixture/standalone.spec.ts'],
  workers: 1,
  outputDir: env.SDK_JSLOOP_ARTIFACTS ?? 'test-results/shim-jsloop',
  use: {
    baseURL,
    browserName: 'chromium',
    serviceWorkers: 'block',
    launchOptions: {
      executablePath: env.SDK_JSLOOP_CHROMIUM,
      args: [
        '--autoplay-policy=user-gesture-required',
        `--use-angle=${env.GM_VERIFY_SOFTWARE_GL === '1' ? 'swiftshader' : 'gl-egl'}`,
        '--enable-gpu',
        '--ignore-gpu-blocklist',
        '--disable-background-networking',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      ],
    },
  },
  webServer: { command: 'tsx src/shim-jsloop/fixture/server.ts', url: baseURL, reuseExistingServer: false },
});
