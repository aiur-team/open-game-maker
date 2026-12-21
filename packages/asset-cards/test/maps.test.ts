import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { MapLayoutSpec } from '@ogm/contracts';

import { buildIndex, type CardIndex, type LayoutSpecRow, type ResolvedCard } from '../src/index.js';
import {
  buildMapIndex,
  featuresOf,
  layoutRow,
  loadMapIndex,
  writeMapIndex,
  writeMapLayouts,
  writeMapProjection,
  loadMapLayout,
} from '../src/maps.js';
import { FIXTURE, libraryCopy } from './helpers.js';

const ANNUAL = 'inspiration/profantasy-cartographers-annual';

function card(name: string): ResolvedCard {
  return JSON.parse(readFileSync(join(FIXTURE, ANNUAL, 'cards', `${name}.card.json`), 'utf8')) as ResolvedCard;
}

const EXAMPLE_CARD = 't1:profantasy-cartographers-annual/example-dungeon-01@illustrative';

/** C3 §12 columns for the example image, as a validated spec would carry them. */
const SPEC: LayoutSpecRow = {
  id: 'layout:profantasy-cartographers-annual/example-dungeon-01@illustrative#1',
  source: { card_id: EXAMPLE_CARD, content_hash: `sha256:${'0'.repeat(64)}`, required_use: 'derive-layout' },
  grid: { type: 'square', cols: 48, rows: 36, cell_px: 50, confidence: 0.9 },
  rooms: [],
  connections: [],
  features: [],
  tags: {
    computed: {
      room_count: 7,
      connection_count: 9,
      loop_count: 1,
      entrance_count: 1,
      dead_end_count: 1,
      secret_count: 1,
      size_class: 'medium',
    },
    judged: { map_type: 'dungeon', themes: ['dungeon', 'crypt'], flow: 'hub-and-spoke', confidence: 0.7 },
  },
};

function resolved(cardDoc: ResolvedCard, uses: string[], environments?: string[]): ResolvedCard {
  return {
    ...cardDoc,
    resolved: {
      license: 'CC0-1.0',
      rights: { uses: uses as never, audience: 'public', redistribution: 'free' },
      environments: environments ?? cardDoc.describe?.environments,
      provenance: {},
    },
  };
}

describe('layoutRow', () => {
  it('exposes map source and thumbnail only with vision-input rights', () => {
    const document = card('example-dungeon-01');
    document.library_root = 'inspiration/example';
    expect(layoutRow(resolved(document, ['derive-layout', 'vision-input']))).toMatchObject({
      title: 'Example dungeon 01',
      source_file: 'example-dungeon-01.png',
      thumbnail: 'private/previews/00/0000000000000000-thumb.webp',
      content_hash: `sha256:${'0'.repeat(64)}`,
    });
    const restricted = layoutRow(resolved(document, ['derive-layout']));
    for (const field of ['title', 'collection', 'source_file', 'source_folder', 'content_hash', 'thumbnail']) {
      expect(restricted).not.toHaveProperty(field);
    }
  });

  it('joins the layout spec graph counts and keeps the card own columns first', () => {
    const document = card('example-dungeon-01');
    document.map = { ...document.map!, layout_spec: { id: SPEC.id, status: 'extracted' }, layout: { levels: 2 } };
    const row = layoutRow(resolved(document, ['derive-layout']), SPEC);
    expect(row).toMatchObject({
      resource: 'map',
      type: 'dungeon',
      biome: 'dungeon',
      scale: null,
      grid: 'square',
      cell_px: 50,
      rooms: 7,
      connections: 9,
      loops: 1,
      secrets: 1,
      dead_ends: 1,
      levels: 2,
      size: 'medium',
      flow: 'hub-and-spoke',
      from: 'spec',
    });
  });

  it('takes card layout columns when no spec exists, and marks the row as card-derived', () => {
    const document = card('example-dungeon-01');
    document.map = {
      ...document.map!,
      layout_spec: { status: 'pending' },
      layout: { biome: 'crypt', features: ['water', 'road'], levels: 3 },
    };
    const row = layoutRow(resolved(document, ['derive-layout']), undefined);
    expect(row).toMatchObject({ rooms: null, loops: null, levels: 3, size: null, flow: null, from: 'card' });
    expect(row?.biome).toBe('crypt');
    expect(row?.features).toContain('water');
    expect(row?.features).toContain('road');
    expect(row?.features).toContain('stairs');
  });

  it('refuses a standee, an unusable map and anything that is not a map or a tile', () => {
    const standee = card('example-dungeon-01');
    standee.map = { ...standee.map!, is_map: false };
    expect(layoutRow(resolved(standee, ['derive-layout']), undefined)).toBeNull();
    const unusable = card('example-dungeon-01');
    unusable.map = { ...unusable.map!, usable: 'no' };
    expect(layoutRow(resolved(unusable, ['derive-layout']), undefined)).toBeNull();
    const sprite = card('example-dungeon-01');
    sprite.kind = 'sprite';
    sprite.subkind = 'character';
    expect(layoutRow(resolved(sprite, ['derive-layout']), undefined)).toBeNull();
  });

  it('gives a tileset a grid from its tile size and its set as the type', () => {
    const document = card('example-dungeon-01');
    document.kind = 'sprite';
    document.subkind = 'tile';
    document.sprite = { drawn_view: 'topdown', tile_px: 16, sheet: { frame_w: 16, frame_h: 16, cols: 16, rows: 16 } };
    document.describe = { ...document.describe!, objects: ['wall', 'water'] };
    const row = layoutRow(resolved(document, ['in-game'], ['crypt']));
    expect(row).toMatchObject({ resource: 'tileset', type: null, biome: 'crypt', grid: 'square', cell_px: 16 });
    expect(row?.features).toEqual(['water']);
  });
});

describe('featuresOf', () => {
  it('keeps only the closed vocabulary and adds road for a road environment', () => {
    const document = card('example-dungeon-01');
    document.describe = { ...document.describe!, objects: ['pillar', 'banana', 'WATER'], keywords: ['well'] };
    expect(featuresOf(resolved(document, ['derive-layout'], ['road']))).toEqual(['pillar', 'road', 'water', 'well']);
  });
});

function indexOf(cards: ResolvedCard[]): CardIndex {
  return { version: 4, built: '', vocab: '2026-10-26', cards, collections: {}, soundSets: [], errors: [] };
}

describe('buildMapIndex', () => {
  it('finds vision-only maps without publishing their layout graph', () => {
    const allowed = resolved(card('example-dungeon-01'), ['derive-layout']);
    const vision = resolved(card('example-dungeon-01'), ['vision-input']);
    vision.id = 'vision-map';
    vision.map = { ...vision.map!, layout: { rooms: 4, connections: 5, loops: 1, secrets: 1, flow: 'loop' } };
    const spec = { ...SPEC, source: { ...SPEC.source, card_id: vision.id } };
    const hidden = resolved(card('example-dungeon-01'), []);
    const built = buildMapIndex(indexOf([allowed, vision, hidden]), [spec]);
    expect(built.maps.rows.map((row) => row.id)).toEqual([EXAMPLE_CARD, 'vision-map']);
    expect(built.maps.rows[1]).toMatchObject({
      from: 'card',
      layout_id: null,
      rooms: null,
      connections: null,
      loops: null,
      secrets: null,
      flow: null,
    });
    expect(built.maps.rows[1]?.search_text).toContain(vision.describe!.description);
    expect(built.maps.rows[0]?.search_text).toBeUndefined();
    expect(built.hidden).toBe(1);
  });

  it('prefers the spec the card points at when a card has more than one', () => {
    const document = resolved(card('example-dungeon-01'), ['derive-layout']);
    document.map = { ...document.map!, layout_spec: { id: SPEC.id, status: 'extracted' } };
    const other: LayoutSpecRow = {
      ...SPEC,
      id: 'layout:profantasy-cartographers-annual/example-dungeon-01@illustrative#9',
      tags: { ...SPEC.tags, computed: { ...SPEC.tags.computed, room_count: 2, size_class: 'small' } },
    };
    const built = buildMapIndex(indexOf([document]), [other, SPEC]);
    expect(built.maps.rows[0]?.rooms).toBe(7);
    expect(built.maps.rows[0]?.size).toBe('medium');
  });

  it('does not substitute another revision for the layout linked by the card', () => {
    const document = resolved(card('example-dungeon-01'), ['derive-layout']);
    document.map = { ...document.map!, layout_spec: { id: SPEC.id, status: 'extracted' } };
    const other = { ...SPEC, id: 'layout:profantasy-cartographers-annual/example-dungeon-01@illustrative#9' };
    const built = buildMapIndex(indexOf([document]), [other]);
    expect(built.maps.rows[0]).toMatchObject({ from: 'card', layout_id: null, rooms: null });
  });

  it('does not attach a layout that the card has not linked', () => {
    const document = resolved(card('example-dungeon-01'), ['derive-layout']);
    document.map = { ...document.map!, layout_spec: { status: 'pending' } };
    const built = buildMapIndex(indexOf([document]), [SPEC]);
    expect(built.maps.rows[0]).toMatchObject({ from: 'card', layout_id: null, rooms: null });
  });
});

describe('the map index file', () => {
  it('keeps the newer map scan and its graph when an earlier scan finishes late', async () => {
    const root = libraryCopy();
    const spec = JSON.parse(
      readFileSync(
        new URL('../../contracts/fixtures/cards/layout-profantasy-example-dungeon.json', import.meta.url),
        'utf8',
      ),
    ) as MapLayoutSpec;
    const document = resolved(card('example-dungeon-01'), ['derive-layout']);
    const newer = { ...spec, notes: 'Newer map graph' };
    const later = buildMapIndex(indexOf([document]), [newer], 2_000).maps;
    const earlier = buildMapIndex(indexOf([document]), [spec], 1_000).maps;
    await writeMapProjection(root, later, [newer]);
    await writeMapProjection(root, earlier, [spec]);
    expect(await loadMapIndex(root)).toEqual(later);
    expect(await loadMapLayout(root, document.id, spec.id)).toEqual(newer);
  });

  it('caches the graph of the indexed source when another source shares its layout id', async () => {
    const root = libraryCopy();
    const file = new URL('../../contracts/fixtures/cards/layout-profantasy-example-dungeon.json', import.meta.url);
    const spec = JSON.parse(readFileSync(file, 'utf8')) as MapLayoutSpec;
    const document = resolved(card('example-dungeon-01'), ['derive-layout']);
    const other = { ...spec, source: { ...spec.source, card_id: 't1:example/other-map@v1' } };
    const { maps } = buildMapIndex(indexOf([document]), [spec, other]);

    expect(await writeMapLayouts(root, maps, [spec, other])).toBe(1);
    expect(await loadMapLayout(root, document.id, spec.id)).toEqual(spec);
  });

  it('caches the same graph the index selected when a layout binding is duplicated', async () => {
    const root = libraryCopy();
    const file = new URL('../../contracts/fixtures/cards/layout-profantasy-example-dungeon.json', import.meta.url);
    const spec = JSON.parse(readFileSync(file, 'utf8')) as MapLayoutSpec;
    const document = resolved(card('example-dungeon-01'), ['derive-layout']);
    const duplicate = { ...spec, notes: 'A different graph at the same binding' };
    const { maps } = buildMapIndex(indexOf([document]), [spec, duplicate]);

    expect(await writeMapLayouts(root, maps, [spec, duplicate])).toBe(1);
    expect(await loadMapLayout(root, document.id, spec.id)).toEqual(spec);
  });

  it('round-trips through disk and reads as empty when it has never been built', async () => {
    const root = libraryCopy();
    expect((await loadMapIndex(root)).rows).toEqual([]);
    const index = await buildIndex(root);
    const built = buildMapIndex(index, []);
    await writeMapIndex(root, built.maps);
    const loaded = await loadMapIndex(root);
    expect(loaded.vocab).toBe(index.vocab);
    expect(loaded.rows).toEqual(built.maps.rows);
  });
});
