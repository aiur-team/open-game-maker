import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { WORKSPACE_ROOT } from '../src/files.js';

/**
 * This commit, checked out and installed under `work`. Pinning a core deletes and rebuilds its `dist/`, so a test must
 * never pin the shared workspace: other tests are loading from it (#3987).
 */
export function privateCoreCheckout(work: string): string {
  const core = join(work, 'core');
  mkdirSync(core);
  const env = { ...process.env, CI: 'true' };
  const run = (command: string, args: string[]) => execFileSync(command, args, { cwd: core, env, stdio: 'pipe' });
  run('git', ['init', '-q']);
  run('git', ['fetch', '-q', '--depth=1', `file://${WORKSPACE_ROOT}`, 'HEAD']);
  run('git', ['-c', 'core.hooksPath=/dev/null', 'checkout', '-q', '--detach', 'FETCH_HEAD']);
  run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline']);
  return core;
}
