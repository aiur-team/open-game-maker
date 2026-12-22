import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function readGitVersion(): string {
  try {
    const version = execFileSync(
      'git',
      ['-C', fileURLToPath(new URL('../../../..', import.meta.url)), 'rev-parse', 'HEAD'],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 2_000,
      },
    ).trim();
    return /^[0-9a-f]{40}$/.test(version) ? version : 'dev';
  } catch {
    return 'dev';
  }
}
