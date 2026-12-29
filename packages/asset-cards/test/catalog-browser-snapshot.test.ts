import { chmodSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { NEW_GAME_KINDS } from '@ogm/contracts';
import { afterEach, expect, it, vi } from 'vitest';

import {
  ATLAS_COLLECTION_ID,
  ATLAS_GENERATION,
  CATALOG_SNAPSHOT_PATH,
  atlasDatabasePath,
  buildAtlasDatabase,
  buildCatalog,
  loadCatalog,
  loadIndex,
  openPublishedCatalog,
  searchCatalogPage,
  searchCatalogue,
  writeCatalogSnapshot,
  type CatalogKind,
  type CatalogQuery,
} from '../src/index.js';
import { isCatalogSnapshotPublished, refreshCatalogSnapshot } from '../src/catalog-snapshot.js';
import { FIXTURE, libraryCopy } from './helpers.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it('merges live Atlas counts and samples with saved browser summaries', async () => {
  const { root, cards, catalogue } = await fixture();
  const base = cards.collections['t1:kenney-mini-dungeon@2.0']!;
  const collection = {
    ...base,
    id: ATLAS_COLLECTION_ID,
    title: 'Pixel Art Atlas',
    generation: ATLAS_GENERATION,
    collection_info: { ...base.collection_info!, vendor: 'angais', version: '1.4m', counts: { 'sprite/item': 2 } },
    resolved: { ...base.resolved, style_family: 'pixel-art', set: 'angais-pixel-art-atlas' },
  };
  cards.collections[ATLAS_COLLECTION_ID] = collection;
  cards.cards.push(collection);
  buildAtlasDatabase(atlasDatabasePath(root), {
    captions: ['red potion', 'blue sword'],
    subjects: ['potion', 'sword'],
    storageFiles: [{ path: 'tokens.npy', sha256: `sha256:${'a'.repeat(64)}`, bytes: 1024, format: 'npy' }],
  });
  const atlas = buildCatalog(cards, [{ id: 'angais-pixel-art-atlas' }]);
  catalogue.packs.push(...atlas.packs);
  catalogue.atlas = { root, cards };
  await writeCatalogSnapshot(root, catalogue, cards, Date.now());
  const fast = openPublishedCatalog(root)!.snapshot;
  const db = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH));
  expect(db.prepare("SELECT value FROM meta WHERE key = 'browserPaths'").get()).toBeDefined();
  db.prepare("DELETE FROM meta WHERE key = 'browserPaths'").run();
  db.close();
  const legacy = openPublishedCatalog(root)!.snapshot;
  for (const path of [[], ['visual']]) {
    const query: CatalogQuery = { browse: { path, mode: 'categories' } };
    const expected = await legacy.search(query, 48);
    expect(expected.facets.pack['angais-pixel-art-atlas']).toBe(2);
    expect(JSON.parse(JSON.stringify(await fast.search(query, 48)))).toEqual(JSON.parse(JSON.stringify(expected)));
  }
});

async function fixture() {
  const root = libraryCopy();
  roots.push(root);
  const packs = readdirSync(join(FIXTURE, 'packs')).map((id) => ({ id, title: id }));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs }));
  const cards = await loadIndex(root);
  const catalogue = await loadCatalog(root, cards);
  const model = catalogue.assets.find((asset) => asset.kind === 'model' && asset.cardType !== 'collection')!;
  expect(model).toBeDefined();
  return { root, cards, catalogue, model };
}

it('keeps an old browser projection readable but marks it for a host rebuild', async () => {
  const { root } = await fixture();
  await searchCatalogue(root, { words: 'orc' }, 1);
  expect(isCatalogSnapshotPublished(root)).toBe(true);
  // A summary written before second-level paths were saved (#3437) must be rebuilt as well.
  const shallow = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH));
  shallow.prepare("UPDATE meta SET value = '2' WHERE key = 'browserPathDepth'").run();
  shallow.close();
  expect(openPublishedCatalog(root)).toBeDefined();
  expect(isCatalogSnapshotPublished(root)).toBe(false);
  await refreshCatalogSnapshot(root, 0);
  expect(isCatalogSnapshotPublished(root)).toBe(true);
  const older = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH));
  older.prepare("DELETE FROM meta WHERE key = 'browserPathDepth'").run();
  older.close();
  expect(isCatalogSnapshotPublished(root)).toBe(false);
  await refreshCatalogSnapshot(root, 0);
  expect(isCatalogSnapshotPublished(root)).toBe(true);
  const oldSamples = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH));
  oldSamples.prepare("DELETE FROM meta WHERE key = 'browserSampleVersion'").run();
  oldSamples.close();
  expect(openPublishedCatalog(root)).toBeDefined();
  expect(isCatalogSnapshotPublished(root)).toBe(false);
  await refreshCatalogSnapshot(root, 0);
  expect(isCatalogSnapshotPublished(root)).toBe(true);
  const db = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH));
  db.prepare("DELETE FROM meta WHERE key = 'browserPaths'").run();
  db.close();
  expect(openPublishedCatalog(root)).toBeDefined();
  expect(isCatalogSnapshotPublished(root)).toBe(false);
  const warning = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
  chmodSync(join(root, 'index'), 0o555);
  try {
    const hits = await searchCatalogue(root, { words: 'orc' }, 1);
    expect(hits[0]?.asset.title).toBe('Orc');
    expect(warning).not.toHaveBeenCalled();
  } finally {
    chmodSync(join(root, 'index'), 0o755);
    warning.mockRestore();
  }
  await refreshCatalogSnapshot(root, 0);
  expect(isCatalogSnapshotPublished(root)).toBe(true);
});

it('selects source-only raster samples in live, saved and scanned browser categories', async () => {
  const { root, cards, catalogue, model } = await fixture();
  const pack = { ...model.pack, id: 'source-only-pack', title: 'Source-only pack' };
  catalogue.assets.push(
    { ...model, id: 'source-model', pack, style: 'pixel-art', previews: { source: '/model/source' } },
    {
      ...model,
      id: 'source-sprite',
      pack,
      style: 'pixel-art',
      kind: 'sprite',
      type: 'character',
      previews: { source: '/sprite/source' },
    },
    {
      ...model,
      id: 'source-recovered-tile',
      pack,
      style: 'pixel-art',
      kind: 'tile',
      type: 'terrain',
      unindexed: true,
      previews: { source: '/recovered/source' },
    },
  );
  const query: CatalogQuery = { browse: { path: ['visual', 'pixel'], mode: 'categories' } };
  const sampleIds = (page: ReturnType<typeof searchCatalogPage>) =>
    page.browser?.categories
      .find(({ id }) => id === pack.id)
      ?.samples.map(({ id }) => id)
      .sort();
  const expected = ['source-recovered-tile', 'source-sprite'];
  expect(sampleIds(searchCatalogPage(catalogue, query, 48))).toEqual(expected);
  await writeCatalogSnapshot(root, catalogue, cards, Date.now());
  expect(sampleIds(await openPublishedCatalog(root)!.snapshot.search(query, 48))).toEqual(expected);
  const db = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH));
  db.prepare("DELETE FROM meta WHERE key = 'browserPaths'").run();
  db.close();
  expect(sampleIds(await openPublishedCatalog(root)!.snapshot.search(query, 48))).toEqual(expected);
});

it('serves root, first- and second-level categories without rereading every snapshot row', async () => {
  const { root, cards, catalogue, model } = await fixture();
  for (let i = 0; i < 64; i++) {
    catalogue.assets.push({ ...model, id: `scan-only-${i}`, title: `Extra ${i}`, previews: {} });
  }
  await writeCatalogSnapshot(root, catalogue, cards, Date.now());
  const snapshot = openPublishedCatalog(root)!.snapshot;
  // The phone catalogue's style page (Visual / Low poly) timed out at 60 s while it scanned every row (#3437).
  const style = (await snapshot.search({ browse: { path: ['visual'], mode: 'categories' } }, 48)).browser!.categories;
  expect(style.length).toBeGreaterThan(0);
  const queries: CatalogQuery[] = [
    { browse: { path: [], mode: 'categories' } },
    { browse: { path: ['visual'], mode: 'categories' }, use: 'in-game' },
    ...style.map(({ id }): CatalogQuery => ({ browse: { path: ['visual', id], mode: 'categories' } })),
    { browse: { path: [], mode: 'categories' }, allowedIds: [], allowedPacks: [] },
    { browse: { path: [], mode: 'categories' }, allowedIds: [model.id], allowedPacks: [] },
  ];
  const expected = await Promise.all(queries.map((query) => snapshot.search(query, 48)));
  const db = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH));
  db.prepare("UPDATE rows SET lean = 'invalid' WHERE id LIKE 'scan-only-%'").run();
  db.close();
  const actual = await Promise.all(queries.map((query) => snapshot.search(query, 48)));
  expect(JSON.parse(JSON.stringify(actual))).toEqual(JSON.parse(JSON.stringify(expected)));
});

it('opens a pack by reading that pack, not the whole library', async () => {
  // Opening a pack on the phone took 60-140 s because every row was parsed to find its few hundred (#3496).
  const { root, cards, catalogue, model } = await fixture();
  for (let i = 0; i < 64; i++) {
    const pack = { ...model.pack, id: 'elsewhere', title: 'elsewhere' };
    catalogue.assets.push({ ...model, id: `elsewhere-${i}`, pack, previews: {} });
  }
  // Pages saved before the move to VFX still open: a pack that moved whole, and the effects of a set that did not (#3931).
  const moved = ['visual', 'flat2d', 'kenney-explosion-effects', 'effects'];
  const spells = ['visual', 'pixel', 'smallscaleint', 'effects'];
  for (const [packId, id, kind, style] of [
    ['kenney-explosion-pack', 'boom', 'effect', 'flat-cartoon'],
    ['smallscaleint-2d-projectiles-character-pack-1', 'fire-bolt', 'effect', 'pixel-art'],
    ['smallscaleint-2d-character-knight', 'knight', 'sprite', 'pixel-art'],
  ] as const) {
    const pack = { ...model.pack, id: packId, title: packId };
    catalogue.packs.push({ ...catalogue.packs.find(({ id }) => id === model.pack.id)!, ...pack });
    catalogue.assets.push({ ...model, id, title: id, kind, style, pack, previews: {} });
  }
  await writeCatalogSnapshot(root, catalogue, cards, Date.now());
  const published = openPublishedCatalog(root)!.snapshot;
  const queries: CatalogQuery[] = [moved, spells].map((path) => ({ browse: { path, mode: 'results' } }));
  expect((await published.search(queries[0]!, 48)).assets.map(({ id }) => id)).toEqual(['boom']);
  expect((await published.search(queries[1]!, 48)).assets.map(({ id }) => id)).toEqual(['fire-bolt']);
  for (const branch of ['visual', 'audio', 'animation', 'vfx', 'tools']) {
    const looks = await published.search({ browse: { path: [branch], mode: 'categories' } }, 48);
    for (const look of looks.browser?.categories ?? []) {
      const groups = await published.search({ browse: { path: [branch, look.id], mode: 'categories' } }, 48);
      for (const group of groups.browser?.categories ?? []) {
        if (group.id === 'elsewhere') continue;
        const path = [branch, look.id, group.id];
        const opened = await published.search({ browse: { path, mode: 'categories' } }, 48);
        queries.push({ browse: { path, mode: 'categories' } }, { browse: { path, mode: 'results' }, use: 'in-game' });
        for (const { id } of opened.browser?.categories ?? [])
          queries.push({ browse: { path: [...path, id], mode: 'categories' } });
      }
      // The pack filter's list is the same counts the page was saved with.
      queries.push({ browse: { path: [branch, look.id], mode: 'facets' } });
    }
  }
  expect(queries.length).toBeGreaterThan(8);
  const db = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH));
  const saved = db.prepare("SELECT value FROM meta WHERE key = 'browserPaths'").get() as { value: string };
  db.prepare("DELETE FROM meta WHERE key = 'browserPaths'").run();
  const scanned = openPublishedCatalog(root)!.snapshot;
  const expected = [];
  for (const query of queries) expected.push(await scanned.search(query, 48));
  db.prepare("INSERT INTO meta (key, value) VALUES ('browserPaths', ?)").run(saved.value);
  db.prepare("UPDATE rows SET lean = 'invalid' WHERE pack = 'elsewhere'").run();
  db.close();
  const opened = openPublishedCatalog(root)!.snapshot;
  for (const [i, query] of queries.entries())
    expect(JSON.parse(JSON.stringify(await opened.search(query, 48))), JSON.stringify(query)).toEqual(
      JSON.parse(JSON.stringify(expected[i])),
    );
});

it('stops reading a page that needs no counts once the page is full', async () => {
  const { root, cards, catalogue, model } = await fixture();
  const pack = { ...model.pack, id: 'large-pack', title: 'Large pack' };
  catalogue.packs.push({ ...catalogue.packs.find((item) => item.id === model.pack.id)!, ...pack });
  const ids = Array.from({ length: 200 }, (_, i) => `large-${String(i).padStart(3, '0')}`);
  for (const id of ids) catalogue.assets.push({ ...model, pack, id });
  await writeCatalogSnapshot(root, catalogue, cards, Date.now());
  const { snapshot } = openPublishedCatalog(root)!;
  // Two pages and the match that shows there is a third stay readable; reading any further will throw.
  const db = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH));
  db.prepare("UPDATE rows SET lean = 'invalid' WHERE id >= 'large-097' AND id LIKE 'large-%'").run();
  db.close();
  const query: CatalogQuery = { browse: { path: ['visual'], mode: 'results' }, packs: [pack.id] };
  const first = await snapshot.search(query, 48, undefined, false);
  expect(first.assets.map(({ id }) => id)).toEqual(ids.slice(0, 48));
  const second = await snapshot.search(query, 48, first.nextCursor!, false);
  expect(second.assets.map(({ id }) => id)).toEqual(ids.slice(48, 96));
  expect(second.nextCursor).toBeTruthy();
});

it('opens a large visual set from saved counts and samples without reading its other assets', async () => {
  const { root, cards, catalogue, model } = await fixture();
  const packIds = ['smallscaleint-2d-character-pack-1', 'smallscaleint-2d-character-pack-2'];
  for (const [index, id] of packIds.entries()) {
    const pack = { ...model.pack, id, title: `Pack ${index + 1}` };
    catalogue.packs.push({ ...catalogue.packs.find((item) => item.id === model.pack.id)!, ...pack });
    const seed = {
      ...model,
      pack,
      kind: 'sprite' as const,
      style: 'isometric-2d',
      type: 'character',
      rights: { ...model.rights, uses: ['in-game'] },
    };
    catalogue.assets.push({ ...seed, id: `set-preview-${index}`, previews: { thumb: `preview-${index}` } });
    for (let i = 0; i < 64; i++) {
      catalogue.assets.push({ ...seed, id: `set-scan-only-${index}-${i}`, previews: {} });
    }
    catalogue.assets.push({
      ...seed,
      id: `set-reference-${index}`,
      type: 'environment',
      previews: { thumb: `reference-${index}` },
      rights: { ...seed.rights, uses: ['style-reference'] },
    });
  }
  // A mixed-look pack also has a legacy HD link for its low-poly models. A canonical HD summary
  // must include those models when the same pack contains genuinely HD cards.
  const mixedPack = { ...model.pack, id: 'mixed-look-pack', title: 'Mixed look' };
  catalogue.packs.push({ ...catalogue.packs.find((item) => item.id === model.pack.id)!, ...mixedPack });
  catalogue.assets.push(
    { ...model, pack: mixedPack, id: 'mixed-hd', style: 'photoreal', type: 'item' },
    { ...model, pack: mixedPack, id: 'mixed-lowpoly', style: 'chunky-low-poly', type: 'character' },
  );
  await writeCatalogSnapshot(root, catalogue, cards, Date.now());
  const fast = openPublishedCatalog(root)!.snapshot;
  const db = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH));
  db.prepare("DELETE FROM meta WHERE key = 'browserPaths'").run();
  const legacy = openPublishedCatalog(root)!.snapshot;
  const path = ['visual', 'pixel', 'smallscaleint'];
  const queries: CatalogQuery[] = [
    { browse: { path, mode: 'categories' } },
    { browse: { path, mode: 'categories' }, use: 'in-game' },
    { browse: { path, mode: 'categories', sort: 'az' } },
    { browse: { path, mode: 'facets' }, use: 'in-game' },
    // New Game hides kinds this set does not hold, so its first page must stay as fast as the unfiltered one.
    { browse: { path, mode: 'categories' }, use: 'in-game', kinds: ['sprite', 'tile', 'model'] },
  ];
  const expected = await Promise.all(queries.map((query) => legacy.search(query, 48)));
  expect(expected[0]!.facets.pack).toEqual({ [packIds[0]!]: 66, [packIds[1]!]: 66 });
  expect(expected[1]!.facets.pack).toEqual({ [packIds[0]!]: 65, [packIds[1]!]: 65 });
  expect(
    expected[0]!.browser!.categories.map(({ id, count, packs, samples }) => ({
      id,
      count,
      packs,
      samples: samples.length,
    })),
  ).toEqual([
    { id: 'characters', count: 130, packs: 2, samples: 2 },
    { id: 'environment', count: 2, packs: 2, samples: 2 },
  ]);
  expect(expected[0]!.browser!.views).toContain('iso');

  // Compare result pages, narrower filters and legacy pack links against the full scan too.
  const fallbackQueries: CatalogQuery[] = [
    { browse: { path } },
    { browse: { path, mode: 'results', sort: 'za' } },
    { browse: { path: [...path, 'characters'], mode: 'categories' } },
    { browse: { path, mode: 'categories' }, packs: [packIds[0]!] },
    { browse: { path, mode: 'categories', view: 'iso' } },
    { browse: { path, mode: 'categories' }, use: 'style-reference' },
    { browse: { path: ['visual', 'pixel', packIds[0]!], mode: 'categories' } },
    { browse: { path: ['visual', 'hd', mixedPack.id], mode: 'categories' } },
    { browse: { path: ['visual', 'hd'], mode: 'categories' } },
  ];
  for (const query of fallbackQueries) {
    expect(JSON.parse(JSON.stringify(await fast.search(query, 48))), JSON.stringify(query)).toEqual(
      JSON.parse(JSON.stringify(await legacy.search(query, 48))),
    );
  }

  // Only saved preview positions may be hydrated now; an eager scan of this set will throw.
  db.prepare("UPDATE rows SET lean = 'invalid' WHERE id LIKE 'set-scan-only-%'").run();
  db.close();
  for (const [i, query] of queries.entries()) {
    expect(JSON.parse(JSON.stringify(await fast.search(query, 48))), JSON.stringify(query)).toEqual(
      JSON.parse(JSON.stringify(expected[i])),
    );
  }
});

it('answers the lists of New Game from saved counts, though they leave out voices, fonts and maps', async () => {
  // Every other row was read to leave those out, so after a restart the first list took minutes (#3794).
  const { root, cards, catalogue, model } = await fixture();
  const kinds = ['sprite', 'font', 'map', 'music', 'sfx', 'voice'] as const;
  const usable = { ...model, rights: { ...model.rights, uses: ['in-game'] } };
  for (const kind of kinds) {
    catalogue.assets.push({ ...usable, id: `shown-${kind}`, kind, style: 'pixel-art' });
    for (let i = 0; i < 8; i++)
      catalogue.assets.push({ ...usable, id: `unread-${kind}-${i}`, kind, style: 'pixel-art', previews: {} });
  }
  /* A sound is a sample without a picture of its own, so the ones that are not shown come after enough that are. */
  for (let i = 0; i < 4; i++) catalogue.assets.push({ ...usable, id: `a-sound-${i}`, kind: 'sfx' });
  catalogue.assets.push({ ...model, id: 'not-for-games', rights: { ...model.rights, uses: ['style-reference'] } });
  catalogue.assets.sort((a, b) => (a.id < b.id ? -1 : 1));
  await writeCatalogSnapshot(root, catalogue, cards, Date.now());
  const list = (path: string[], wanted: readonly CatalogKind[], mode: 'categories' | 'facets' = 'categories') =>
    ({ browse: { path, mode }, use: 'in-game', kinds: [...wanted] }) satisfies CatalogQuery;
  const queries: CatalogQuery[] = [
    list(['audio'], NEW_GAME_KINDS.sound),
    list(['audio'], [...NEW_GAME_KINDS.sound].reverse()),
    list(['audio', 'sfx'], NEW_GAME_KINDS.sound),
    list(['visual'], NEW_GAME_KINDS.visual),
    list(['visual'], NEW_GAME_KINDS.visual, 'facets'),
    list(['visual', 'pixel'], NEW_GAME_KINDS.visual),
  ];
  const db = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH));
  const saved = db.prepare("SELECT value FROM meta WHERE key = 'browserPaths'").get() as { value: string };
  db.prepare("DELETE FROM meta WHERE key = 'browserPaths'").run();
  const scanned = openPublishedCatalog(root)!.snapshot;
  const expected = [];
  for (const query of queries) expected.push(await scanned.search(query, 48));
  expect(expected[0]!.facets.kind).toMatchObject({ music: 10, voice: 0 });
  expect(expected[3]!.facets.kind).toMatchObject({ font: 0, map: 0 });
  db.prepare("INSERT INTO meta (key, value) VALUES ('browserPaths', ?)").run(saved.value);
  db.prepare("UPDATE rows SET lean = 'invalid' WHERE id LIKE 'unread-%'").run();
  db.close();
  const { snapshot } = openPublishedCatalog(root)!;
  for (const [i, query] of queries.entries())
    expect(JSON.parse(JSON.stringify(await snapshot.search(query, 48))), JSON.stringify(query)).toEqual(
      JSON.parse(JSON.stringify(expected[i])),
    );
});

it('matches legacy browser scans for both rights scopes and preserves their fallback', async () => {
  const { root, cards, catalogue, model } = await fixture();
  catalogue.assets.push({ ...model, id: 'extra-tool', kind: 'tool', pack: { ...model.pack, title: 'Old name' } });
  catalogue.assets.push({ ...model, id: 'reference-only', rights: { ...model.rights, uses: ['style-reference'] } });
  await writeCatalogSnapshot(root, catalogue, cards, Date.now());
  const fast = openPublishedCatalog(root)!.snapshot;
  const db = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH));
  expect(db.prepare("SELECT value FROM meta WHERE key = 'browserPaths'").get()).toBeDefined();
  db.prepare("DELETE FROM meta WHERE key = 'browserPaths'").run();
  db.close();
  const legacy = openPublishedCatalog(root)!.snapshot;
  let secondLevel = 0;
  for (const use of [undefined, 'in-game'] as const) {
    for (const path of [[], ['visual'], ['audio'], ['animation'], ['vfx'], ['tools'], ['constructor']]) {
      const query: CatalogQuery = { browse: { path, mode: 'categories' }, use };
      const expected = await legacy.search(query, 48);
      expect(JSON.parse(JSON.stringify(await fast.search(query, 48)))).toEqual(JSON.parse(JSON.stringify(expected)));
      if (path.length !== 1) continue;
      for (const { id } of expected.browser?.categories ?? []) {
        const child: CatalogQuery = { browse: { path: [...path, id], mode: 'categories' }, use };
        secondLevel++;
        expect(JSON.parse(JSON.stringify(await fast.search(child, 48)))).toEqual(
          JSON.parse(JSON.stringify(await legacy.search(child, 48))),
        );
      }
    }
  }
  expect(secondLevel).toBeGreaterThan(4);
  const audio: CatalogQuery = {
    browse: { path: ['audio'], mode: 'categories', sort: 'az' },
    use: 'in-game',
    kinds: ['music', 'sfx', 'voice'],
  };
  expect(JSON.parse(JSON.stringify(await fast.search(audio, 48)))).toEqual(
    JSON.parse(JSON.stringify(await legacy.search(audio, 48))),
  );
  const filtered: CatalogQuery = { browse: { path: [], mode: 'categories' }, packs: [model.pack.id] };
  expect(JSON.parse(JSON.stringify(await fast.search(filtered, 48)))).toEqual(
    JSON.parse(JSON.stringify(await legacy.search(filtered, 48))),
  );
});

it('never answers a filter the saved summary does not represent from that summary', async () => {
  // A saved summary counts every in-game asset per path; any narrower filter must fall back to the row scan.
  const { root, cards, catalogue, model } = await fixture();
  await writeCatalogSnapshot(root, catalogue, cards, Date.now());
  const fast = openPublishedCatalog(root)!.snapshot;
  const db = new DatabaseSync(join(root, CATALOG_SNAPSHOT_PATH));
  db.prepare("DELETE FROM meta WHERE key = 'browserPaths'").run();
  db.close();
  const legacy = openPublishedCatalog(root)!.snapshot;
  const visual = await legacy.search({ browse: { path: ['visual'], mode: 'categories' } }, 48);
  const second = visual.browser?.categories[0]?.id;
  expect(second).toBeDefined();
  const third = (await legacy.search({ browse: { path: ['visual', second!], mode: 'categories' } }, 48)).browser
    ?.categories[0]?.id;
  expect(third).toBeDefined();
  const queries: CatalogQuery[] = [
    { browse: { path: ['audio'], mode: 'categories' }, kinds: ['music'] },
    { browse: { path: ['visual'], mode: 'categories' }, kinds: ['model'] },
    { browse: { path: [], mode: 'categories' }, use: 'style-reference' },
    { browse: { path: ['visual', second!, third!], mode: 'categories' } },
    { browse: { path: ['visual', second!], mode: 'categories' }, kinds: ['model'] },
    { browse: { path: ['visual'], mode: 'categories', view: 'top-down' } },
    { browse: { path: [], mode: 'categories' }, packs: [model.pack.id], use: 'in-game' },
  ];
  for (const query of queries) {
    expect(JSON.parse(JSON.stringify(await fast.search(query, 48)))).toEqual(
      JSON.parse(JSON.stringify(await legacy.search(query, 48))),
    );
  }
});

it('narrows allowlists in SQLite exactly as the shared filter does', async () => {
  // Allowlists above 30,000 entries skip the SQLite narrowing, so padding with unknown ids gives the unnarrowed result.
  const { root, cards, catalogue, model } = await fixture();
  const other = catalogue.assets.find((asset) => asset.pack.id !== model.pack.id && asset.cardType !== 'collection')!;
  expect(other).toBeDefined();
  await writeCatalogSnapshot(root, catalogue, cards, Date.now());
  const snapshot = openPublishedCatalog(root)!.snapshot;
  const padding = Array.from({ length: 30_001 }, (_, i) => `missing-${i}`);
  const allowlists: CatalogQuery[] = [
    { allowedPacks: [model.pack.id] },
    { allowedIds: [other.id], allowedPacks: [model.pack.id] },
    { allowedPacks: [model.pack.id], excludedIds: [model.id] },
    { allowedIds: [model.id, other.id], excludedIds: [other.id] },
  ];
  for (const allowlist of allowlists) {
    for (const browse of [
      { path: [], mode: 'categories' },
      { path: ['visual'], mode: 'results' },
    ] as const) {
      const query: CatalogQuery = { ...allowlist, browse: { ...browse, path: [...browse.path] } };
      const unnarrowed: CatalogQuery = { ...query, allowedIds: [...(query.allowedIds ?? []), ...padding] };
      expect(JSON.parse(JSON.stringify(await snapshot.search(query, 48)))).toEqual(
        JSON.parse(JSON.stringify(await snapshot.search(unnarrowed, 48))),
      );
    }
  }
});
