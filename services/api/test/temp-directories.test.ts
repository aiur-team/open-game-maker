import { existsSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { expect, it } from 'vitest';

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
