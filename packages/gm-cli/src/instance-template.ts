import { chmodSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { renderInstanceTemplate } from '@ogm/game-repo-template';

/** Writes the template to a new or empty directory, which appears complete, after `finish`, or not at all. */
export function writeInstance(destination: string, finish?: (directory: string) => void): void {
  mkdirSync(dirname(destination), { recursive: true });
  const staging = mkdtempSync(join(dirname(destination), '.gm-instance-stage-'));
  try {
    for (const file of renderInstanceTemplate().files) {
      const target = join(staging, file.path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, file.content);
      if (file.mode === '100755') chmodSync(target, 0o755);
    }
    finish?.(staging);
    if (existsSync(destination)) rmdirSync(destination);
    renameSync(staging, destination);
  } finally {
    if (existsSync(staging)) rmSync(staging, { recursive: true, force: true });
  }
}
