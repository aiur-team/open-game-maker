import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { emptyLibrary } from './assets-fixture.js';
import { gm, tempDir } from './helpers.js';

it.each([
  { bytes: 25 * 1024 * 1024 + 1, count: 1, limit: '25 MiB' },
  { bytes: 22 * 1024 * 1024, count: 3, limit: '64 MiB' },
])('refuses $limit before copying blobs or changing the lock', async ({ bytes, count, limit }) => {
  const cwd = tempDir('gm-vendor-size-');
  const blobs = tempDir('gm-vendor-size-blobs-');
  const content = Buffer.alloc(bytes, 3);
  const sha256 = createHash('sha256').update(content).digest('hex');
  mkdirSync(join(blobs, 'blobs/sha256'), { recursive: true });
  writeFileSync(join(blobs, 'blobs/sha256', sha256), content);
  const assets = Array.from({ length: count }, (_, index) => ({
    id: `t3:game/art/${index}`,
    path: `art/${index}.bin`,
    sha256,
    source: 'blob',
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
    added: '2026-12-15',
  }));
  const lock = JSON.stringify({ version: 1, family: 'any', pov: 'side', assets });
  const lockPath = join(cwd, 'assets.lock.json');
  writeFileSync(lockPath, lock);
  const result = await gm(['assets', 'vendor', ...assets.map((asset) => asset.id)], {
    cwd,
    env: { OGM_BLOB_ROOT: blobs, OGM_ASSETS_ROOT: emptyLibrary() },
  });
  expect(result.code).toBe(2);
  expect(result.err.join('\n')).toContain(limit);
  expect(readFileSync(lockPath, 'utf8')).toBe(lock);
  expect(existsSync(join(cwd, 'assets'))).toBe(false);
});
