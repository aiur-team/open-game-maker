import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';
import { SOURCE_CARD, rightsLibrary } from './library-rights.js';

const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';

type Entry = { id: string; previews?: { blob?: Record<string, string> }; visibility?: string };

/** The import's own fields of the public orc and the private source card, as saved in the index. */
function imported(root: string) {
  const index = JSON.parse(readFileSync(join(root, 'index', 'cards.index.json'), 'utf8')) as { cards: Entry[] };
  return [ORC, SOURCE_CARD].map((id) => {
    const card = index.cards.find((entry) => entry.id === id)!;
    return { blob: card.previews?.blob, visibility: card.visibility };
  });
}

it('keeps the imported thumbnails when a later rebuild imports nothing', async () => {
  const root = rightsLibrary();
  const env = { OGM_ASSETS_ROOT: root, OGM_BLOB_ROOT: tempDir('gm-blobs-') };
  expect((await gm(['packs', 'index', '--import-previews'], { env })).code).toBe(0);
  const before = imported(root);
  const blob = { thumb: expect.stringMatching(/^sha256:/) };
  expect(before).toEqual([
    { blob, visibility: 'library' },
    { blob, visibility: 'private' },
  ]);

  expect((await gm(['packs', 'index'], { env })).code).toBe(0);
  expect(imported(root)).toEqual(before);
});
