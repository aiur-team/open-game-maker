import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

/** Hold an OS-managed lock until released; process exit also releases it. */
export async function lockIndex(root: string): Promise<(() => void) | null> {
  try {
    const directory = join(root, 'index');
    await mkdir(directory, { recursive: true });
    return await lockFile(join(directory, '.cards.index.lock'));
  } catch {
    return null;
  }
}

export async function lockFile(path: string): Promise<(() => void) | null> {
  try {
    const child = spawn('flock', ['-w', '600', path, 'sh', '-c', 'printf locked; cat >/dev/null'], {
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const acquired = await new Promise<boolean>((resolve) => {
      child.stdout.once('data', () => resolve(true));
      child.once('error', () => resolve(false));
      child.once('close', () => resolve(false));
    });
    return acquired ? () => child.stdin.end() : null;
  } catch {
    return null;
  }
}
