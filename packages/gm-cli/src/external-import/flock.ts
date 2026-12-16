import { spawnSync } from 'node:child_process';

const BUSY_EXIT_CODE = 75;

/** Lock the caller's open file description via descriptor 3. Only the caller keeps it open. */
export function tryImportFlock(fd: number): boolean {
  const lock = spawnSync('flock', ['-n', '-E', String(BUSY_EXIT_CODE), '3'], {
    env: { PATH: '/usr/bin:/bin' },
    stdio: ['ignore', 'ignore', 'ignore', fd],
    timeout: 5_000,
  });
  if (lock.status === BUSY_EXIT_CODE) return false;
  if (lock.error || lock.status !== 0) throw new Error('cannot acquire private import lock');
  return true;
}
