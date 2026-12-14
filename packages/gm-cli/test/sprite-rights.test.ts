import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPackIndex, cardById } from '@ogm/asset-cards';
import { expect, it } from 'vitest';

import { rightsForCard } from '@ogm/asset-cards/lock-entry';
import { checkRights } from '../src/sprite/check-rights.js';
import { library, tempDir } from './helpers.js';

it('rechecks the current card rights before publishing', async () => {
  const root = library();
  const id = 't1:kenney-mini-dungeon/wall@2.0';
  const index = await buildPackIndex(root, ['kenney-mini-dungeon']);
  const card = cardById(root, index, id)!;
  const snapshot = {
    assets_root: root,
    game_dir: tempDir(),
    source_rights: { [id]: rightsForCard(card, index.collections) },
    source_generation: { [id]: card.generation?.method ?? null },
  };
  await expect(checkRights(snapshot)).resolves.toBeUndefined();
  const path = join(root, 'packs/kenney-mini-dungeon/collection.card.json');
  const collection = JSON.parse(readFileSync(path, 'utf8'));
  collection.rights.uses = collection.rights.uses.filter((use: string) => use !== 'style-reference');
  collection.rights.basis[0].uses = collection.rights.basis[0].uses.filter((use: string) => use !== 'style-reference');
  writeFileSync(path, JSON.stringify(collection));
  await expect(checkRights(snapshot)).rejects.toThrow('rights changed');
}, 60000);
