import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { buildIndex, loadCatalog, loadPackCatalog } from '../src/index.js';
import { libraryCopy } from './helpers.js';

it('projects one pack from current cards or source files without building the library index', async () => {
  const root = libraryCopy();
  try {
    const carded = 'kenney-mini-dungeon';
    const uncarded = 'sample-models';
    const packRoot = join(root, 'packs', uncarded);
    const extracted = join(packRoot, 'v1', 'extracted');
    mkdirSync(extracted, { recursive: true });
    writeFileSync(join(extracted, 'goblin.fbx'), 'fixture');
    writeFileSync(
      join(packRoot, 'pack.json'),
      JSON.stringify({
        versions: { v1: { usage_rights: { uses: ['in-game'], audience: 'private', redistribution: 'none' } } },
      }),
    );
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({
        packs: [
          { id: carded, version: '2.0' },
          { id: uncarded, version: 'v1' },
        ],
      }),
    );
    const all = await loadCatalog(root, await buildIndex(root));
    for (const pack of [carded, uncarded]) {
      const scoped = await loadPackCatalog(root, pack);
      expect(scoped.assets.length).toBeGreaterThan(0);
      expect(scoped.packs.map(({ id }) => id)).toEqual([pack]);
      expect(scoped.assets).toEqual(all.assets.filter((asset) => asset.pack.id === pack));
      expect(scoped.uncardedRoots).toEqual(all.uncardedRoots.filter((path) => path.startsWith(`packs/${pack}/`)));
      expect([...scoped.recovered.keys()]).toEqual(
        [...all.recovered.keys()].filter((id) => scoped.assets.some((asset) => asset.id === id)),
      );
    }
    expect(existsSync(join(root, 'index', 'cards.index.json'))).toBe(false);
    await expect(loadPackCatalog(root, 'misspelled-pack')).rejects.toThrow('Unknown pack');
    await expect(loadPackCatalog(root, '../outside')).rejects.toThrow('Invalid pack id');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
