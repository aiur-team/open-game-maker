import { existsSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { INDEX_PATH, buildIndex, cardById, loadIndex } from '@ogm/asset-cards';
import { expect, it } from 'vitest';

import { loadPublishIndex } from '../src/publish-index-cache.js';
import { MAP, ORC, preparedLibrary } from './assets-fixture.js';

const ORC_CARD = 'packs/kenney-mini-dungeon/cards/character-orc.card.json';

it('checks a publish against every card that a new index would use for it, and saves none', async () => {
  const root = preparedLibrary();
  rmSync(join(root, INDEX_PATH), { force: true });
  // A second card for the same collection counts wherever it is, here among another pack's cards.
  const collection = readFileSync(join(root, 'packs/kenney-mini-dungeon/collection.card.json'), 'utf8');
  const second = join(root, 'packs/synty-polygon-goblin-war-camp/cards/second.card.json');
  writeFileSync(second, JSON.stringify({ ...JSON.parse(collection), status: 'rejected' }));

  const whole = await buildIndex(root);
  const index = await loadPublishIndex(root, [ORC, MAP], null, 'game', true);
  expect(index.collections).toEqual(whole.collections);
  expect(index.collections['t1:kenney-mini-dungeon@2.0']!.status).toBe('rejected');
  for (const id of [ORC, MAP]) expect(cardById(root, index, id)).toEqual(cardById(root, whole, id));
  expect(index.cards.length).toBeLessThan(whole.cards.length);
  expect(existsSync(join(root, INDEX_PATH))).toBe(false);
});

it('checks a publish against a card that changed but kept its date', async () => {
  const root = preparedLibrary();
  const path = join(root, ORC_CARD);
  utimesSync(path, new Date(0), new Date(0));
  await loadIndex(root);
  const { atime, mtime } = statSync(path);
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), status: 'quarantined' }));
  utimesSync(path, atime, mtime);

  const index = await loadPublishIndex(root, [ORC], null, 'game', true);
  expect(cardById(root, index, ORC)!.status).toBe('quarantined');
});
