import { spawn } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Detached refreshes can outlive a library. Create its index directory only while its root exists. */
export function ensureIndexDirectory(root: string): string {
  const directory = join(root, 'index');
  try {
    mkdirSync(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !statSync(directory).isDirectory()) throw error;
  }
  return directory;
}

/** Hold an OS-managed lock until released; process exit also releases it. */
export async function lockIndex(root: string): Promise<(() => Promise<void>) | null> {
  try {
    return await lockFile(join(ensureIndexDirectory(root), '.cards.index.lock'));
  } catch {
    return null;
  }
}

export async function lockFile(path: string): Promise<(() => Promise<void>) | null> {
  try {
    const child = spawn('flock', ['-w', '600', path, 'sh', '-c', 'printf locked; cat >/dev/null'], {
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const acquired = await new Promise<boolean>((resolve) => {
      child.stdout.once('data', () => resolve(true));
      child.once('error', () => resolve(false));
      child.once('close', () => resolve(false));
    });
    if (!acquired) return null;
    return async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
      child.stdin.end();
      await closed;
    };
  } catch {
    return null;
  }
}
