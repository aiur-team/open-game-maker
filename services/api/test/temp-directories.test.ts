import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import { pbkdf2, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { expect, it } from 'vitest';

import { removeTestTempDir, testTempDir } from '../../../scripts/test/temp-directories.js';
import { makeDeps } from './helpers.js';

let roots: string[] = [];

it('creates private, game and blob directories for an API test', async () => {
  const deps = makeDeps();
  const blob = await deps.blobStore.put(Buffer.from(randomUUID()), 'text/plain');
  const blobDir = readdirSync(tmpdir()).find(
    (name) =>
      name.startsWith('ogm-api-blobs-') && existsSync(join(tmpdir(), name, 'blobs', 'sha256', blob.hash.slice(7))),
  );
  expect(blobDir).toBeDefined();
  roots = [dirname(deps.config.vapidKeyFile), deps.config.gamesRoot, join(tmpdir(), blobDir!)];
  expect(roots.every(existsSync)).toBe(true);
  deps.sqlite.close();
});

it('removes the preceding API test directories', () => {
  expect(roots).toHaveLength(3);
  expect(roots.every((root) => !existsSync(root))).toBe(true);
});

// A publish answers before its display images and Brotli files are written, so its test can end, and its games root be
// removed, while that file work still waits behind the encoders on Node's thread pool (core#3622). A removal misses the
// race now and then, hence the rounds.
it.each([
  ['renames', (file: string) => rename(file, `${file}.done`)],
  ['adds', (file: string) => writeFile(`${file}.new`, '')],
])('removes a games root while the API still %s files in it', async (_, change) => {
  for (let round = 0; round < 5; round += 1) {
    const root = testTempDir('ogm-api-games-');
    const files = Array.from({ length: 1_300 }, (_, n) => join(root, String(n)));
    for (const file of files) writeFileSync(file, '');
    const queued = files
      .filter((_, n) => n % 33 === 0)
      .map((file) => {
        for (let thread = 0; thread < 4; thread += 1) pbkdf2('', '', 3_000, 32, 'sha256', () => undefined);
        return change(file).catch(() => undefined);
      });
    removeTestTempDir(root);
    await Promise.all(queued);
    expect(existsSync(root)).toBe(false);
  }
});
