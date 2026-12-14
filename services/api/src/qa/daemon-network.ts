import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

// iproute2 is installed in /usr/sbin on Debian and /usr/bin on other supported Linux systems.
export function enableLoopback(
  exists: (path: string) => boolean = existsSync,
  run: (
    path: string,
    args: string[],
    opts: { encoding: 'utf8' },
  ) => { status: number | null; stdout?: string } = spawnSync,
): void {
  const ip = ['/usr/bin/ip', '/usr/sbin/ip'].find(exists);
  if (!ip) throw new Error('qa_daemon_loopback_failed');
  const status = run(ip, ['-o', 'link', 'show', 'lo'], { encoding: 'utf8' });
  if (status.status === 0 && /<[^>]*\bUP\b/u.test(status.stdout ?? '')) return;
  if (run(ip, ['link', 'set', 'lo', 'up'], { encoding: 'utf8' }).status !== 0)
    throw new Error('qa_daemon_loopback_failed');
}
