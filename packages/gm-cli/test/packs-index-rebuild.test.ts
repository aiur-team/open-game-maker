import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';
import { SOURCE_CARD, rightsLibrary } from './library-rights.js';

const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';
const sha = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`;

function entry(root: string, id: string) {
  const index = JSON.parse(readFileSync(join(root, 'index', 'cards.index.json'), 'utf8')) as {
    cards: { id: string }[];
  };
  return index.cards.find((card) => card.id === id);
}

/* A plain rebuild dropped every imported thumbnail, and New Game's Look lost all its pack pictures (#3653). */
it('gm packs index keeps the imported previews when it does not import', async () => {
  const root = rightsLibrary();
  const env = { OGM_ASSETS_ROOT: root, OGM_BLOB_ROOT: tempDir('gm-blobs-') };
  expect((await gm(['packs', 'index', '--import-previews', '--json'], { env })).code).toBe(0);
  expect((await gm(['packs', 'index', '--json'], { env })).code).toBe(0);

  expect(entry(root, ORC)).toMatchObject({
    previews: { blob: { thumb: sha('cc0 orc thumb bytes') } },
    visibility: 'library',
  });
  expect(entry(root, SOURCE_CARD)).toMatchObject({
    previews: { blob: { thumb: sha('private thumb bytes') } },
    visibility: 'private',
  });
});
