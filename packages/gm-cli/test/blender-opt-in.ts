import { spawnSync } from 'node:child_process';

// Real Blender runs are heavy on the shared host, so the broad suite never starts one.
// Run them on request: OGM_TEST_BLENDER=1 pnpm --filter @ogm/gm-cli exec vitest run <file>
// eslint-disable-next-line no-restricted-properties -- a test-only opt-in flag, read before any command runs
export const blenderOptIn = process.env.OGM_TEST_BLENDER === '1';

/** True when the caller opted in and Blender can import NumPy; never starts Blender otherwise. */
export function blenderWithNumpy(): boolean {
  if (!blenderOptIn) return false;
  const probe = spawnSync(
    'blender',
    [
      '--background',
      '--factory-startup',
      '--python-use-system-env',
      '--python-exit-code',
      '1',
      '--python-expr',
      'import numpy',
    ],
    { encoding: 'utf8', timeout: 180_000 },
  );
  const unavailable =
    (probe.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT' ||
    /No module named ['"]numpy['"]/.test(probe.stderr ?? '');
  if (probe.status !== 0 && !unavailable)
    throw new Error(`Blender probe failed: ${probe.error?.message ?? probe.stderr}`);
  return probe.status === 0;
}
