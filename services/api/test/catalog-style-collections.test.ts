import { cp, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIndex, writeIndex } from '@ogm/asset-cards';
import { expect, it } from 'vitest';

import { readStyleCollections } from '../src/catalog/style-collections.js';

it('reads only matching published collections when the JSON is being replaced', async () => {
  const root = await mkdtemp(join(tmpdir(), 'style-collections-'));
  try {
    await cp(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
      recursive: true,
    });
    const index = await buildIndex(root);
    await writeIndex(root, index);
    await writeFile(join(root, 'index/cards.index.json'), 'not readable');
    await rm(join(root, 'packs'), { recursive: true });
    const collection = index.collections['t1:kenney-mini-dungeon@2.0'];
    expect(collection).toBeDefined();
    expect(await readStyleCollections(root, ['kenney-mini-dungeon'])).toEqual({
      't1:kenney-mini-dungeon@2.0': collection,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('leaves a library with no published index untouched', async () => {
  const root = await mkdtemp(join(tmpdir(), 'style-unpublished-index-'));
  try {
    expect(await readStyleCollections(root, ['example'])).toEqual({});
    expect(await readdir(root)).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
