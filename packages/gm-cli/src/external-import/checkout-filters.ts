import { execFileSync, type ExecFileSyncOptionsWithBufferEncoding } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { CommandError } from '../command.js';

/** Check attributes in a separate index so checkout never invokes a host-side filter. */
export function rejectCheckoutFilters(
  checkout: string,
  revision: string,
  env: Record<string, string | undefined>,
): void {
  const index = join(checkout, '.git', `ogm-import-index-${randomUUID()}`);
  const options: ExecFileSyncOptionsWithBufferEncoding = {
    env: { ...env, GIT_INDEX_FILE: index },
    stdio: ['pipe', 'pipe', 'ignore'],
    maxBuffer: 10 * 1024 * 1024,
  };
  try {
    const run = (args: string[], input?: Buffer) =>
      execFileSync('git', ['-C', checkout, '-c', 'core.hooksPath=/dev/null', ...args], { ...options, input });
    run(['read-tree', revision]);
    const paths = run(['ls-files', '-z']);
    if (!paths.length) return;
    const fields = run(['check-attr', '--cached', '--all', '-z', '--stdin'], paths).toString('utf8').split('\0');
    for (let index = 1; index < fields.length; index += 3) {
      if (fields[index] === 'filter')
        throw new CommandError('checkout filters are not supported; use a self-contained source tree');
    }
  } finally {
    if (existsSync(index)) unlinkSync(index);
  }
}
