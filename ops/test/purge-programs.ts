// Programs that the settings of a checkout name for everything git can be told to start one for.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Gives the names of the programs that ran since. */
export function namePrograms(checkout: string, folder: string): () => string[] {
  const ran = join(folder, 'ran');
  mkdirSync(join(folder, 'hooks'), { recursive: true });
  const program = (name: string): string => {
    const path = join(folder, name);
    writeFileSync(path, `#!/bin/sh\necho ${name} >> '${ran}'\nexit 1\n`, { mode: 0o700 });
    return path;
  };
  const config = (key: string, value: string) => execFileSync('git', ['-C', checkout, 'config', key, value]);
  for (const [key, name] of [
    ['core.fsmonitor', 'fsmonitor'],
    ['diff.external', 'external-diff'],
    ['diff.own.textconv', 'textconv'],
    ['filter.own.clean', 'clean'],
    ['filter.own.smudge', 'smudge'],
    ['remote.origin.uploadpack', 'upload-pack'],
  ] as const)
    config(key, program(name));
  config('core.hooksPath', join(folder, 'hooks'));
  for (const hook of ['post-checkout', 'reference-transaction', 'post-index-change']) program(`hooks/${hook}`);
  appendFileSync(join(checkout, '.git', 'info', 'attributes'), '* diff=own filter=own\n');
  return () => (existsSync(ran) ? readFileSync(ran, 'utf8').trim().split('\n') : []);
}
