import { existsSync, lstatSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { copyFinished } from '../src/build.js';

it('copies finished folders that are symlinks, and writes nothing into the real ones', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gm-copy-finished-'));
  for (const kind of ['test', 'published']) {
    mkdirSync(join(root, kind));
    writeFileSync(join(root, kind, 'index.html'), kind);
    symlinkSync(join(root, kind), join(root, `${kind}-link`), 'dir');
  }
  const dirs = await copyFinished(join(root, 'test-link'), join(root, 'out'), join(root, 'published-link'));
  for (const kind of ['test', 'published'] as const) {
    expect(lstatSync(dirs[kind]).isDirectory()).toBe(true);
    expect(existsSync(join(dirs[kind], 'g/conf', kind, 'index.html'))).toBe(true);
    expect(existsSync(join(root, kind, 'g'))).toBe(false);
  }
});
