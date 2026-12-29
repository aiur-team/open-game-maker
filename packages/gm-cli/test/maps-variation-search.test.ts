import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { validateCard, type AssetCard } from '@ogm/contracts';
import type { LayoutRow } from '@ogm/asset-cards';

import { gm } from './helpers.js';
import { mapsLibrary, put } from './library-rights.js';

const VISION = 'inspiration/vision-only-maps';
const cardId = (variation: string) => `t1:vision-only-maps/factory/${variation}@illustrative`;

function addVariation(root: string, id: string, description: NonNullable<AssetCard['describe']>, fallback = false) {
  const card = JSON.parse(readFileSync(join(root, VISION, 'cards/example-dungeon-01.card.json'), 'utf8')) as AssetCard;
  card.id = cardId(id);
  card.title = `Factory ${id}`;
  card.describe = description;
  card.map = { map_type: 'building', is_map: true, scale: 'battlemap', layout_spec: { status: 'pending' } };
  card.provenance.describe = {
    by: 'model',
    at: '2026-12-20T00:00:00Z',
    tool: `vtt_tag_batch@0.2:${fallback ? 'clip-fallback' : 'qwen'}`,
    model: fallback ? 'CLIP' : 'Qwen3-VL-2B',
    confidence: 0.5,
  };
  expect(validateCard(card).ok).toBe(true);
  put(root, `${VISION}/cards/factory/${id}.card.json`, JSON.stringify(card));
}

it('indexes every image variation and ranks model judgments in ordinary map searches', async () => {
  const root = mapsLibrary();
  const night: NonNullable<AssetCard['describe']> = {
    description: 'Machinery by moonlight in a gloomy workshop.',
    objects: ['barrel'],
    roles: ['layout-reference'],
    environments: ['industrial'],
    moods: ['eerie'],
    hints: ['fog', 'furnace', 'heist'],
  };
  const day = { ...night, description: 'An airy workshop in daylight.', moods: [], hints: ['sunlight'] };
  addVariation(root, 'day-gridless', day, true);
  addVariation(root, 'night-gridless', night);
  addVariation(root, 'night-gridded', night);

  const env = { OGM_ASSETS_ROOT: root };
  expect((await gm(['maps', 'index'], { env })).code).toBe(0);
  const indexed = JSON.parse(readFileSync(join(root, 'index/maps.index.json'), 'utf8')) as { rows: LayoutRow[] };
  expect(indexed.rows.find((row) => row.id === cardId('night-gridded'))?.search_text).toEqual(
    expect.arrayContaining(['furnace', 'eerie']),
  );
  const result = await gm(['maps', 'search', '--maps', 'moonlight fog furnace eerie heist', '--json'], { env });
  expect(result.code).toBe(0);
  const rows: LayoutRow[] = result.out.map((line) => JSON.parse(line) as LayoutRow);
  expect(rows.slice(0, 2).map((row) => row.id)).toEqual([cardId('night-gridded'), cardId('night-gridless')]);
  expect(rows.find((row) => row.id === cardId('day-gridless'))?.tagger).toBe('clip-fallback');
  expect(rows[0]).toMatchObject({
    from: 'card',
    layout_id: null,
    rooms: null,
    tagger: 'qwen',
  });
  expect(rows[0]?.search_text).toBeUndefined();
});

it('answers with one row per VTT layout and keeps every variation reachable', async () => {
  const root = mapsLibrary();
  const row = (id: string, word: string) => ({
    id: `t1:vtt-maps/${id}@v1`,
    resource: 'map',
    type: 'tavern',
    themes: [],
    features: [],
    biome: null,
    grid: null,
    search_text: ['taproom', word],
    from: 'card',
    layout_id: null,
  });
  const rows = [
    row('inn-cellar/original-day', 'day'),
    row('inn/dusk', 'dusk'),
    row('inn/original-day', 'day'),
    row('inn/winter', 'winter'),
  ];
  put(root, 'index/maps.index.json', JSON.stringify({ version: 1, built: '2026-12-29T00:00:00Z', vocab: 'x', rows }));
  const search = async (...words: string[]) => {
    const result = await gm(['maps', 'search', '--maps', ...words, '--json'], { env: { OGM_ASSETS_ROOT: root } });
    return result.out
      .map((line) => JSON.parse(line) as LayoutRow & { other_variations?: number })
      .map((found) => [found.id, found.other_variations ?? 0]);
  };
  expect(await search('taproom')).toEqual([
    ['t1:vtt-maps/inn-cellar/original-day@v1', 0],
    ['t1:vtt-maps/inn/original-day@v1', 2],
  ]);
  expect((await search('taproom', 'winter'))[0]).toEqual(['t1:vtt-maps/inn/winter@v1', 2]);
  expect(await search('taproom', '--variations')).toHaveLength(4);
});
