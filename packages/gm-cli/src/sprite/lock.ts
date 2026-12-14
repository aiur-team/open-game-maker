import { spawn } from 'node:child_process';
import { lstat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { rejectSymlinkDirectories } from '../commands/capture/shell.js';

/** Hold one OS lock across rights inspection, invalidation and publication for a game. */
export async function withSpriteLock<T>(gameDir: string, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const directory = join(gameDir, '.gm');
  rejectSymlinkDirectories(directory);
  await mkdir(directory, { recursive: true });
  const lock = join(directory, 'sprite-from-model.lock');
  try {
    if ((await lstat(lock)).isSymbolicLink()) throw new Error('sprite lock cannot be a symlink');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const child = spawn('flock', ['-x', lock, 'sh', '-c', 'printf ready; cat >/dev/null'], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
  });
  let releasing = false;
  const controller = new AbortController();
  const closed = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => {
      if (!releasing) controller.abort();
      resolve(code);
    });
  });
  try {
    await Promise.race([
      new Promise<void>((resolve) => child.stdout.once('data', () => resolve())),
      closed.then(() => {
        throw new Error(`sprite lock failed: ${stderr.trim()}`);
      }),
    ]);
    return await operation(controller.signal);
  } finally {
    releasing = true;
    child.stdin.end();
    await closed;
  }
}
