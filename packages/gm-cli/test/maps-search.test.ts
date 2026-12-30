import { createHash } from 'node:crypto';
import { readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { validateCard, type MapLayoutSpec } from '@ogm/contracts';
import type { LayoutRow } from '@ogm/asset-cards';

import { parseQuery } from '../src/maps/specs.js';
import { layoutLine, matchRow, parseRowQuery } from '../src/maps/rows.js';
import { gm } from './helpers.js';
import { EXAMPLE_SPEC, mapsLibrary } from './library-rights.js';

const EXAMPLE_MAP = 't1:profantasy-cartographers-annual/example-dungeon-01@illustrative';
const DRIFTED = 'inspiration/profantasy-cartographers-annual/layouts/drifted.layout.json';
const CC0_MAP = 't1:cc0-dungeon-maps/roads-of-the-old-crypt@v1';
const TILESET = 't1:kenney-mini-dungeon/tiles/dungeon-tilesheet@2.0';

async function index(root = mapsLibrary()) {
  return gm(['maps', 'index'], { env: { OGM_ASSETS_ROOT: root } });
}

async function search(argv: string[], root?: string) {
  const library = root ?? mapsLibrary();
  const built = await gm(['maps', 'index'], { env: { OGM_ASSETS_ROOT: library } });
  expect(built.code).toBe(0);
  return gm(['maps', 'search', ...argv], { env: { OGM_ASSETS_ROOT: library } });
}

const ids = (result: { out: string[] }) => result.out.map((line) => line.split('  ')[0]);

function layoutCachePath(root: string, cardId = CC0_MAP): string {
  const key = createHash('sha256').update(cardId).digest('hex');
  return join(root, 'index', 'map-layouts', `${key}.json`);
}

function editCachedLayout(root: string, edit: (layout: MapLayoutSpec) => void): void {
  const path = layoutCachePath(root);
  const layout = JSON.parse(readFileSync(path, 'utf8')) as MapLayoutSpec;
  edit(layout);
  writeFileSync(path, JSON.stringify(layout));
}

async function expectCacheFailure(root: string): Promise<void> {
  const result = await gm(['maps', 'info', CC0_MAP, '--json'], { env: { OGM_ASSETS_ROOT: root } });
  expect(result.code).toBe(1);
  expect(result.err).toContainEqual(expect.stringContaining('rebuild with gm maps index'));
}

describe('parseQuery', () => {
  it('reads the C3 §10 example query', () => {
    expect(parseQuery(['small crypt 3-5 rooms one loop secret door'])).toEqual({
      sizeWord: 'small',
      types: ['crypt'],
      rooms: [3, 5],
      loops: { min: 1, exact: false },
      secrets: 1,
      words: [],
    });
  });

  it('lets flags override words and keeps unknown words for ranking', () => {
    expect(parseQuery(['two loops pillared'], { rooms: '4', loops: 1, size: 'small', type: 'cave' })).toEqual({
      rooms: [4, 4],
      loops: { min: 1, exact: true },
      size: 'small',
      types: ['cave'],
      words: ['pillared'],
    });
  });
});

describe('gm maps index', () => {
  it('writes one layout row per map and tileset resource an agent may build from, and hides the rest', async () => {
    const result = await index();
    expect(result.code).toBe(0);
    expect(result.out).toContainEqual(expect.stringContaining('3 maps, 1 tilesets (2 with a layout spec)'));
    expect(result.err).toContainEqual(expect.stringContaining(`invalid: ${DRIFTED}: tags.computed.loop_count is 4`));
  });

  it.each(['different', 'missing', 'different primary'] as const)(
    'does not index a layout when its card hash is %s',
    async (hashState) => {
      const library = mapsLibrary();
      await index(library);
      const before = await gm(['maps', 'info', CC0_MAP, '--json'], { env: { OGM_ASSETS_ROOT: library } });
      expect(before.code).toBe(0);
      const path = join(library, 'inspiration/cc0-dungeon-maps/cards/roads-of-the-old-crypt.card.json');
      const card = JSON.parse(readFileSync(path, 'utf8'));
      if (hashState === 'different') card.source.content_hash = `sha256:${'f'.repeat(64)}`;
      if (hashState === 'missing') delete card.source.content_hash;
      if (hashState === 'different primary') card.source.files[0].sha256 = `sha256:${'f'.repeat(64)}`;
      writeFileSync(path, JSON.stringify(card));

      const result = await index(library);
      expect(result.err).toContainEqual(expect.stringContaining('source content hash does not match the source card'));
      const info = await gm(['maps', 'info', CC0_MAP, '--json'], { env: { OGM_ASSETS_ROOT: library } });
      expect(info.code).toBe(1);
      expect(info.err).toContainEqual(expect.stringContaining('has no validated layout graph'));
      const valid = await gm(['maps', 'info', EXAMPLE_MAP, '--json'], { env: { OGM_ASSETS_ROOT: library } });
      expect(valid.code).toBe(0);
    },
  );

  it.each(['missing', 'different'] as const)('reports a layout when its card link is %s', async (linkState) => {
    const library = mapsLibrary();
    const cardPath = join(library, 'inspiration/cc0-dungeon-maps/cards/roads-of-the-old-crypt.card.json');
    const card = JSON.parse(readFileSync(cardPath, 'utf8'));
    if (linkState === 'missing') delete card.map.layout_spec.id;
    else card.map.layout_spec.id = 'layout:cc0-dungeon-maps/small-crypt@v1#2';
    writeFileSync(cardPath, JSON.stringify(card));

    for (const command of ['maps', 'packs']) {
      const result = await gm([command, 'index', '--json'], { env: { OGM_ASSETS_ROOT: library } });
      expect(result.code).toBe(0);
      expect(result.err).toContainEqual(
        expect.stringContaining(
          'invalid: inspiration/cc0-dungeon-maps/layouts/small-crypt.layout.json: source card does not link this layout',
        ),
      );
    }
    const info = await gm(['maps', 'info', CC0_MAP, '--json'], { env: { OGM_ASSETS_ROOT: library } });
    expect(info.code).toBe(1);
    expect(info.err).toContainEqual(expect.stringContaining('has no validated layout graph'));
  });

  it.each(['room area', 'total area', 'missing total area', 'image-only'] as const)(
    'does not index a layout that info cannot serve: %s',
    async (problem) => {
      const library = mapsLibrary();
      const relative = 'inspiration/cc0-dungeon-maps/layouts/small-crypt.layout.json';
      const path = join(library, relative);
      const layout = JSON.parse(readFileSync(path, 'utf8')) as MapLayoutSpec;
      if (problem === 'room area') layout.rooms[0]!.area_cells = 17;
      if (problem === 'total area') layout.tags.computed.total_area_cells = 65;
      if (problem === 'missing total area') delete layout.tags.computed.total_area_cells;
      if (problem === 'image-only') {
        layout.extraction.status = 'image-only';
        layout.rooms = [];
        layout.connections = [];
        layout.features = [];
        Object.assign(layout.tags.computed, {
          room_count: 0,
          connection_count: 0,
          loop_count: 0,
          entrance_count: 0,
          dead_end_count: 0,
          secret_count: 0,
          total_area_cells: 0,
        });
      }
      writeFileSync(path, JSON.stringify(layout));

      const result = await index(library);
      expect(result.err).toContainEqual(expect.stringContaining(`invalid: ${relative}:`));
      const info = await gm(['maps', 'info', CC0_MAP, '--json'], { env: { OGM_ASSETS_ROOT: library } });
      expect(info.code).toBe(1);
      expect(info.err).toContainEqual(expect.stringContaining('has no validated layout graph'));
    },
  );

  it('carries layout columns and vision-authorized preview paths without descriptions', async () => {
    const library = mapsLibrary();
    await gm(['maps', 'index'], { env: { OGM_ASSETS_ROOT: library } });
    const result = await gm(['maps', 'search', '--json', '--biome', 'crypt', '--limit', '100'], {
      env: { OGM_ASSETS_ROOT: library },
    });
    const rows = result.out.map((line) => JSON.parse(line) as Record<string, unknown>);
    const card = rows.find((row) => row.id === CC0_MAP);
    expect(card).toMatchObject({ resource: 'map', biome: 'crypt', scale: 'battlemap', levels: 2, grid: 'square' });
    expect(card?.cell_px).toBe(32);
    expect(card?.features).toEqual(['road', 'stairs', 'tomb', 'water']);
    expect(card?.thumbnail).toBe('private/previews/11/1111111111111111-thumb.webp');
    expect(result.out.join('\n')).not.toContain('A crypt under a crossroads');
  });
});

describe('gm maps info', () => {
  it('returns the validated graph for a searchable inspiration map without exposing a file or preview path', async () => {
    const library = mapsLibrary();
    await gm(['maps', 'index'], { env: { OGM_ASSETS_ROOT: library } });

    const result = await gm(['maps', 'info', CC0_MAP, '--json'], { env: { OGM_ASSETS_ROOT: library } });

    expect(result.code).toBe(0);
    const spec = JSON.parse(result.out[0]!) as Record<string, unknown>;
    expect(spec).toMatchObject({
      id: 'layout:cc0-dungeon-maps/small-crypt@v1#1',
      source: { card_id: CC0_MAP, required_use: 'derive-layout' },
      tags: { computed: { room_count: 4, connection_count: 5, loop_count: 1, secret_count: 1 } },
    });
    expect(result.out.join('\n')).not.toMatch(/(?:preview|\.png|\/layouts\/)/);
  });

  it('reads only the derived graph after indexing, without rescanning source cards or layouts', async () => {
    const library = mapsLibrary();
    await gm(['maps', 'index'], { env: { OGM_ASSETS_ROOT: library } });
    renameSync(join(library, 'inspiration'), join(library, 'source-offline'));

    const result = await gm(['maps', 'info', CC0_MAP, '--json'], { env: { OGM_ASSETS_ROOT: library } });

    expect(result.code).toBe(0);
    expect(JSON.parse(result.out[0]!)).toMatchObject({
      id: 'layout:cc0-dungeon-maps/small-crypt@v1#1',
      source: { card_id: CC0_MAP, required_use: 'derive-layout' },
    });
  });

  it('refuses a tileset, a vision-only graph, and an unknown id', async () => {
    const library = mapsLibrary();
    await gm(['maps', 'index'], { env: { OGM_ASSETS_ROOT: library } });

    for (const id of [TILESET, 't1:missing/map@v1']) {
      const result = await gm(['maps', 'info', id], { env: { OGM_ASSETS_ROOT: library } });
      expect(result.code).toBe(2);
      expect(result.err).toContainEqual(expect.stringContaining('is not in the searchable inspiration index'));
    }
    const vision = await gm(['maps', 'info', 't1:vision-only-maps/example-dungeon-01@illustrative'], {
      env: { OGM_ASSETS_ROOT: library },
    });
    expect(vision.code).toBe(1);
    expect(vision.err).toContainEqual(expect.stringContaining('has no validated layout graph'));
  });

  it('rejects a stale layout revision and a graph whose computed metrics drifted', async () => {
    const cases: Array<(layout: MapLayoutSpec) => void> = [
      (layout) => {
        layout.id = 'layout:cc0-dungeon-maps/small-crypt@v1#2';
      },
      (layout) => {
        layout.tags.computed.loop_count += 1;
      },
    ];
    for (const edit of cases) {
      const library = mapsLibrary();
      await gm(['maps', 'index'], { env: { OGM_ASSETS_ROOT: library } });
      editCachedLayout(library, edit);
      await expectCacheFailure(library);
    }
  });

  it('rejects image-only, wrong-card, malformed, and missing cached layouts', async () => {
    const cases: Array<(root: string) => void> = [
      (root) =>
        editCachedLayout(root, (layout) => {
          layout.extraction.status = 'image-only';
          layout.rooms = [];
          layout.connections = [];
          layout.features = [];
          Object.assign(layout.tags.computed, {
            room_count: 0,
            connection_count: 0,
            loop_count: 0,
            entrance_count: 0,
            dead_end_count: 0,
            secret_count: 0,
            level_change_count: 0,
            longest_path_rooms: 0,
            total_area_cells: 0,
          });
        }),
      (root) => editCachedLayout(root, (layout) => (layout.source.card_id = 't1:somewhere/else@v1')),
      (root) => writeFileSync(layoutCachePath(root), '{not json'),
      (root) => unlinkSync(layoutCachePath(root)),
    ];
    for (const corrupt of cases) {
      const library = mapsLibrary();
      await gm(['maps', 'index'], { env: { OGM_ASSETS_ROOT: library } });
      corrupt(library);
      await expectCacheFailure(library);
    }
  });
});

describe('gm maps search', () => {
  it('ranks source terms and displays vision-authorized map metadata', () => {
    const row = {
      id: 'map',
      resource: 'map',
      type: null,
      biome: null,
      themes: [],
      scale: null,
      grid: null,
      cell_px: null,
      rooms: null,
      loops: null,
      secrets: null,
      size: null,
      flow: null,
      features: [],
      title: 'Ancient retreat',
      source_file: 'maps/Forest/Camp.png',
      thumbnail: 'private/previews/camp.webp',
    } as LayoutRow;
    expect(matchRow(row, parseRowQuery(['retreat'])).score).toBeGreaterThan(0);
    expect(matchRow(row, parseRowQuery(['retreat'])).score).toBeGreaterThan(
      matchRow({ ...row, title: 'Other', themes: ['retreat'] }, parseRowQuery(['retreat'])).score,
    );
    expect(layoutLine(row)).toContain('private/previews/camp.webp  -  maps/Forest/Camp.png');
    expect(layoutLine({ ...row, thumbnail: undefined, source_folder: 'inspiration/sample' })).toContain(
      ' -  inspiration/sample  maps/Forest/Camp.png',
    );
    const cave = { ...row, title: 'Keep', source_file: 'maps/Castles/Keep.png', flow: 'hub-and-spoke' };
    expect(matchRow(cave, parseRowQuery(['castle'], { maps: true })).score).toBeGreaterThan(0);
    expect(matchRow(cave, parseRowQuery(['hub-and-spoke'], { maps: true })).score).toBeGreaterThan(0);
    expect(matchRow(cave, parseRowQuery(['cave water'], { maps: true })).hard).toBe(true);
    expect(matchRow(cave, parseRowQuery(['cave'], { maps: true, feature: 'water' })).hard).toBe(false);
  });

  it('escapes terminal controls in a schema-valid map source path', () => {
    const library = mapsLibrary();
    const file = join(library, 'inspiration/profantasy-cartographers-annual/cards/example-dungeon-01.card.json');
    const card = JSON.parse(readFileSync(file, 'utf8'));
    card.source.files[0].path = 'maps/evil\u001b]0;title\u0007.png';
    expect(validateCard(card).ok).toBe(true);
    const row = {
      id: 'test',
      resource: 'map',
      type: null,
      biome: null,
      scale: null,
      grid: null,
      cell_px: null,
      rooms: null,
      loops: null,
      secrets: null,
      size: null,
      flow: null,
      features: [],
      thumbnail: 'thumb',
      source_file: card.source.files[0].path,
    } as LayoutRow;
    expect(layoutLine(row)).toContain('evil\\u001b]0;title\\u0007.png');
    expect(layoutLine(row)).not.toContain('\u001b');
  });

  it('answers the C3 §10 example: small crypt 3-5 rooms one loop secret door', async () => {
    const result = await search(['small crypt 3-5 rooms one loop secret door']);
    expect(result.code).toBe(0);
    expect(result.out).toEqual([
      `${CC0_MAP}  crypt  crypt  battlemap  square:40x30@32  4/1/1  small  loop  road,stairs,tomb,water  private/previews/11/1111111111111111-thumb.webp  inspiration/cc0-dungeon-maps  maps/roads-of-the-old-crypt.png`,
    ]);
    expect(result.err.join('\n')).not.toContain('vision-only-maps');
  });

  it('answers a biome and feature question across maps and tilesets', async () => {
    const tilesets = await search(['--feature', 'water', '--tilesets']);
    expect(ids(tilesets)).toEqual([TILESET]);
    expect(tilesets.out[0]).toContain('square:16x16@16');
    const crypt = await search(['--biome', 'crypt', '--feature', 'road']);
    expect(ids(crypt)).toEqual([CC0_MAP]);
  });

  it('finds vision-only maps and ranks place words against source names', async () => {
    const result = await search(['--maps', 'example', '--limit', '100']);
    expect(ids(result)).toContain('t1:vision-only-maps/example-dungeon-01@illustrative');
    const query = parseRowQuery(['cave'], { maps: true });
    expect(query.places).toEqual([]);
    expect(query.words).toContain('cave');
  });

  it('filters by scale and grid, and prints a facet line so an agent narrows instead of paging', async () => {
    const result = await search(['--scale', 'battlemap', '--grid', 'square', '--limit', '100']);
    expect(ids(result)).toEqual([CC0_MAP, TILESET]);
    expect(result.err).toContainEqual(expect.stringMatching(/^\d+ of \d+ \(map \d+, tileset \d+\)/));
  });

  it('joins a layout spec onto its card, and excludes its 7 rooms from --rooms 3-5', async () => {
    expect(ids(await search(['--rooms', '3-5', '--limit', '100']))).toEqual([CC0_MAP]);
    const seven = await search(['--rooms', '6-15', '--limit', '100']);
    expect(ids(seven)).toEqual([EXAMPLE_MAP]);
    expect(seven.out[0]).toContain('dungeon  dungeon  -  square:48x36@50  7/1/1  medium  hub-and-spoke');
  });

  it('applies --loops exactly and --size as a hard filter', async () => {
    expect((await search(['--loops', '2'])).out).toEqual([]);
    expect(ids(await search(['--size', 'small']))).toEqual([CC0_MAP]);
  });

  it('prints no matches and exits 0 for a place nothing has', async () => {
    const result = await search(['--biome', 'space-station']);
    expect(result.code).toBe(0);
    expect(result.out).toEqual([]);
    expect(result.err).toContain('no matches');
  });

  it('refuses an unknown size, scale, grid and flow, and a malformed room range', async () => {
    expect((await search(['--size', 'enormous'])).code).toBe(2);
    expect((await search(['--scale', 'galactic'])).code).toBe(2);
    expect((await search(['--grid', 'triangular'])).code).toBe(2);
    expect((await search(['--flow', 'spiral'])).code).toBe(2);
    expect((await search(['--rooms', 'many'])).code).toBe(2);
  });

  it('fails a graph query on an index with no layout graphs instead of answering "no matches" (#1798)', async () => {
    const library = mapsLibrary();
    for (const collection of ['profantasy-cartographers-annual', 'vision-only-maps', 'cc0-dungeon-maps'])
      rmSync(join(library, 'inspiration', collection, 'layouts'), { recursive: true });
    const result = await search(['--rooms', '3'], library);
    expect(result.code).toBe(1);
    expect(result.err).toContainEqual(expect.stringContaining('has a layout graph'));
    expect((await search(['--biome', 'crypt'], library)).code).toBe(0);
  });

  it('asks for the index instead of scanning the library when none is built', async () => {
    const library = mapsLibrary();
    const result = await gm(['maps', 'search', 'crypt'], { env: { OGM_ASSETS_ROOT: library } });
    expect(result.code).toBe(1);
    expect(result.err).toContainEqual(expect.stringContaining('run `gm maps index`'));
  });
});

describe('layoutLine grid', () => {
  const row = { id: 'map', resource: 'map', features: [], grid: 'square', cell_px: 50 } as unknown as LayoutRow;
  it('shows columns and rows only when both are known', () => {
    expect(layoutLine({ ...row, cols: 36, rows: 48, cell_px: 140 })).toContain('  square:36x48@140  ');
    expect(layoutLine({ ...row, cols: null, rows: null })).toContain('  square@50  ');
  });
});
