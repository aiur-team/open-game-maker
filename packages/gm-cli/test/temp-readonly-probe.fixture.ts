import { chmodSync, existsSync, mkdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, inject, it } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';

let fixture: string;
let readonlyDir: string;
const other = join(inject('testTempControlRoot'), 'unrelated-readonly');

it('times out with a populated read-only directory and an external symlink', async () => {
  fixture = testTempDir('publish-readonly-');
  readonlyDir = join(fixture, 'readonly');
  mkdirSync(readonlyDir);
  writeFileSync(join(readonlyDir, 'data'), 'fixture');
  chmodSync(readonlyDir, 0o500);
  mkdirSync(other);
  writeFileSync(join(other, 'data'), 'other worker');
  chmodSync(other, 0o500);
  symlinkSync(other, join(fixture, 'external'), 'dir');
  await new Promise(() => {});
}, 25);

it('removes the fixture without changing the external directory', () => {
  try {
    expect(existsSync(fixture)).toBe(false);
    expect(statSync(other).mode & 0o777).toBe(0o500);
    expect(existsSync(join(other, 'data'))).toBe(true);
  } finally {
    // Restore permissions even in the red test so the parent runner can clean up.
    if (existsSync(readonlyDir)) chmodSync(readonlyDir, 0o700);
    chmodSync(other, 0o700);
    rmSync(other, { recursive: true, force: true });
  }
});
