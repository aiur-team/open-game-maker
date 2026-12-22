import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from '@playwright/test';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../..', import.meta.url));

test('private data is delivered only after the authenticated adapter is pinned', async () => {
  test.setTimeout(45_000);
  const softwareGl = test.info().project.use.launchOptions?.args?.includes('--use-angle=swiftshader');
  await run(
    process.execPath,
    ['--import', 'tsx', 'test/owned-data-authenticated-probe.ts', ...(softwareGl ? ['--software-gl'] : [])],
    { cwd: root, timeout: 40_000, maxBuffer: 1024 * 1024 },
  );
});
