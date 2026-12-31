import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { gm } from './helpers.js';
import { SIDETRAX, put, rightsLibrary } from './library-rights.js';

const EMPTY = createHash('sha256').update('').digest('hex');

it('leaves out files of 0 bytes, which would block every empty placeholder in a game', async () => {
  const root = rightsLibrary();
  const feed = async () => {
    const result = await gm(['packs', 'blocklist'], { env: { OGM_ASSETS_ROOT: root } });
    expect(result.code).toBe(0);
    return readFileSync(join(root, 'private/blocklist/redistribution-none.txt'), 'utf8');
  };
  const before = await feed();
  put(root, `${SIDETRAX}/extracted/.gitkeep`, '');
  const after = await feed();
  expect(after).toBe(before);
  expect(after).not.toContain(EMPTY);
});
