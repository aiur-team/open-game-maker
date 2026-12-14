import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { INDEX_PATH, buildIndex, carryPreviewBlobs, writeIndex, type CardIndex } from '../src/index.js';
import { libraryCopy } from './helpers.js';

const COLLECTION = 't1:kenney-mini-dungeon@2.0';
const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';
const WALL = 't1:kenney-mini-dungeon/wall@2.0';
const hash = (c: string) => `sha256:${c.repeat(64)}`;

type Entry = {
  id: string;
  previews?: Record<string, unknown> & { blob?: Record<string, string> };
  visibility?: string;
};
const entry = (index: { cards: unknown[] }, id: string) => (index.cards as Entry[]).find((card) => card.id === id);

/* A full rebuild (ogm-index-freshness -> index:build) never runs the preview import, so it used to drop every
 * previews.blob and prod's style families fell back to icons (#2327). Unchanged preview keys keep their hashes. */
it('keeps imported preview blobs across a full index:build for unchanged preview keys', async () => {
  const root = libraryCopy();
  const before = await buildIndex(root);
  const collection = entry(before, COLLECTION)!;
  collection.previews!.blob = { thumb: hash('a'), sheet: hash('b') };
  collection.visibility = 'library';
  entry(before, ORC)!.previews!.blob = { thumb: hash('c') };
  const wall = entry(before, WALL)!;
  // The wall's thumbnail moved since the import, so its old hash no longer describes it.
  wall.previews = { ...wall.previews, thumb: 'previews/old/wall-thumb.webp', blob: { thumb: hash('d') } };
  await writeIndex(root, before);

  const script = fileURLToPath(new URL('../scripts/build-index.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
  expect(result.stdout).toContain('2 preview blob mappings kept');

  const after = JSON.parse(readFileSync(join(root, INDEX_PATH), 'utf8')) as CardIndex & { cards: Entry[] };
  expect(entry(after, COLLECTION)).toMatchObject({
    previews: { blob: { thumb: hash('a'), sheet: hash('b') } },
    visibility: 'library',
  });
  // The API's thumbnail allow-list and the style families read the collections section, not the cards.
  expect((after.collections[COLLECTION] as unknown as Entry).previews?.blob).toEqual({
    thumb: hash('a'),
    sheet: hash('b'),
  });
  expect(entry(after, ORC)).toMatchObject({ previews: { blob: { thumb: hash('c') } }, visibility: 'library' });
  expect(entry(after, WALL)?.previews?.blob).toBeUndefined();
  expect(entry(after, WALL)?.visibility).toBeUndefined();
}, 30_000);

it('marks a carried mapping private when any kept preview lives under private/', () => {
  const index = {
    cards: [{ id: 'x', previews: { thumb: 'previews/x.webp', sheet: 'private/previews/x-sheet.webp' } }],
  } as unknown as CardIndex;
  const previous = new Map([
    [
      'x',
      {
        thumb: 'previews/x.webp',
        sheet: 'private/previews/x-sheet.webp',
        blob: { thumb: hash('e'), sheet: hash('f') },
      },
    ],
  ]);
  expect(carryPreviewBlobs(previous, index)).toBe(1);
  expect(index.cards[0]).toMatchObject({
    visibility: 'private',
    previews: { blob: { thumb: hash('e'), sheet: hash('f') } },
  });
});
