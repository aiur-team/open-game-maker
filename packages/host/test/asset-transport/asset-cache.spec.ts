import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test, webkit } from '@playwright/test';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../..', import.meta.url));

// #3009 gate: a reload moves at most 5% of the first load's bytes; a version bump moves only the changed file.
for (const engine of ['webkit', 'chromium'] as const) {
  test(`${engine}: game files download once per device`, async () => {
    // CI installs WebKit for this suite, so a missing browser there is a failure, not a skip.
    const ci = Boolean(
      // eslint-disable-next-line no-restricted-properties
      process.env.CI,
    );
    test.skip(engine === 'webkit' && !ci && !existsSync(webkit.executablePath()), 'WebKit is not installed');
    test.setTimeout(120_000);
    const { stdout } = await run(process.execPath, ['--import', 'tsx', 'test/asset-cache-probe.ts', `--${engine}`], {
      cwd: root,
      timeout: 110_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    console.log(stdout.trim());
  });
}
