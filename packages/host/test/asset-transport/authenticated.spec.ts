import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test, webkit } from '@playwright/test';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../..', import.meta.url));
const hasWebkit = existsSync(webkit.executablePath());

for (const engine of ['chromium', 'webkit'] as const) {
  test.describe(`authenticated opaque frame in ${engine}`, () => {
    test.skip(engine === 'webkit' && !hasWebkit, 'WebKit browser binary is not installed');
    const browser = engine === 'webkit' ? ['--webkit'] : ['--chromium'];
    for (const kind of ['build', 'preview', 'live'] as const) {
      test(`${kind} boot, worker and revocation`, async () => {
        test.setTimeout(90_000);
        await run(
          process.execPath,
          [
            '--import',
            'tsx',
            'test/opaque-post-probe.ts',
            '--frame',
            ...browser,
            ...(kind === 'build' ? [] : [`--${kind}`]),
          ],
          { cwd: root, timeout: 80_000, maxBuffer: 1024 * 1024 },
        );
      });
    }
    test('native module graph and authenticated fetch', async () => {
      test.setTimeout(90_000);
      await run(process.execPath, ['--import', 'tsx', 'test/module-transport-smoke.ts', '--native', ...browser], {
        cwd: root,
        timeout: 80_000,
        maxBuffer: 1024 * 1024,
      });
    });
  });
}
