import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { it } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';

it('deliberately leaves each guarded temporary directory prefix behind', () => {
  for (const prefix of ['publish-', 'gm-cli-', 'gm-lib-', 'ogm-api-blobs-', 'ogm-api-games-', 'ogm-api-private-']) {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    if (prefix === 'publish-' && process.platform !== 'win32' && process.getuid?.() !== 0) {
      const readonlyDir = join(dir, 'readonly');
      mkdirSync(readonlyDir);
      writeFileSync(join(readonlyDir, 'data'), 'fixture');
      chmodSync(readonlyDir, 0o500);
    }
  }
});

let cleaned: string;
it('allocates a directory that is cleaned up', () => {
  cleaned = testTempDir('ogm-api-games-');
});
it('brings that directory back after its cleanup, as late work does', () => {
  mkdirSync(join(cleaned, 'late-game'), { recursive: true });
});
