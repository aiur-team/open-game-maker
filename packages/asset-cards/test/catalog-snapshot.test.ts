import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { refreshCatalogSnapshot } from '../src/catalog-snapshot.js';
import {
  CATALOG_SNAPSHOT_PATH,
  loadCatalog,
  loadIndex,
  openPublishedCatalog,
  searchCatalogPage,
  searchCatalogue,
  writeCatalogSnapshot,
  type CatalogQuery,
} from '../src/index.js';
import { catalogCursorScope, encodeCatalogCursor } from '../src/catalog-cursor.js';
import { isCatalogSnapshotPublished } from '../src/catalog-snapshot.js';
import { buildIndex, INDEX_PATH, writeIndex } from '../src/build.js';
import { FIXTURE, libraryCopy } from './helpers.js';

// Searches rebuild the snapshot in a detached process that runs the built package (#2448).
beforeAll(() => {
  const entry = new URL('../dist/catalog-refresh.js', import.meta.url);
  expect(existsSync(entry), 'run `tsc -b` in packages/asset-cards first').toBe(true);
});

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    chmodSync(join(root, 'packs', 'loose-music', 'v1', 'extracted'), 0o755);
    if (existsSync(join(root, 'index'))) chmodSync(join(root, 'index'), 0o755);
    rmSync(root, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

/** The fixture library with a catalogue of its packs plus one uncarded pack whose files are walked. */
function library(): string {
  const root = libraryCopy();
  roots.push(root);
  const extracted = join(root, 'packs', 'loose-music', 'v1', 'extracted', 'Music');
  mkdirSync(extracted, { recursive: true });
  writeFileSync(join(extracted, 'zanzibar theme.ogg'), 'audio');
  writeFileSync(join(extracted, 'forest walk.ogg'), 'audio');
  writeFileSync(
    join(root, 'packs', 'loose-music', 'pack.json'),
    JSON.stringify({
      versions: { v1: { usage_rights: { uses: ['in-game'], audience: 'public', redistribution: 'in-build' } } },
    }),
  );
  const packs = readdirSync(join(FIXTURE, 'packs')).map((id) => ({ id, title: id }));
  packs.push({ id: 'loose-music', title: 'Loose Music', version: 'v1', card: null } as never);
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs }));
  // Filesystem mtimes can have finer precision than Date.now(). Keep every input
  // safely before the build start, including directories used as dependencies.
  const fixtureTime = new Date('2020-01-01T00:00:00Z');
  function backdate(path: string): void {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const child = join(path, entry.name);
      if (entry.isDirectory()) backdate(child);
      else utimesSync(child, fixtureTime, fixtureTime);
    }
    utimesSync(path, fixtureTime, fixtureTime);
  }
  backdate(root);
  return root;
}

const QUERIES: CatalogQuery[] = [
  { words: 'orc' },
  {
    words: 'orc',
    allowedIds: ['t1:kenney-mini-dungeon/character-orc@2.0'],
    allowedPacks: ['loose-music'],
  },
  {
    words: 'orc',
    allowedPacks: ['kenney-mini-dungeon'],
    excludedIds: ['t1:kenney-mini-dungeon/character-orc@2.0'],
  },
  { words: 'orc', allowedIds: [], allowedPacks: [] },
  { words: 'wall', use: 'in-game' },
  { words: 'zanzibar theme' },
  { kind: 'music' },
  { kind: 'music', editorKind: 'music' },
  { kind: 'sprite', use: 'in-game' },
  {},
  { use: 'in-game' },
  { use: 'vision-input' },
  { gameFamily: 'chunky-low-poly' },
  { words: 'no such thing' },
];

/** Warning codes `searchCatalogue` emitted for one call. */
async function searchWarnings(root: string, query: CatalogQuery, limit: number) {
  const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
  try {
    const hits = await searchCatalogue(root, query, limit);
    return { hits, codes: warn.mock.calls.map(([, options]) => (options as { code?: string })?.code) };
  } finally {
    warn.mockRestore();
  }
}

/** Search until the background refresh has replaced the stale snapshot (#2448). */
async function searchFresh(root: string, query: CatalogQuery, limit: number) {
  return vi.waitFor(
    async () => {
      const { hits, codes } = await searchWarnings(root, query, limit);
      if (codes.includes('OGM_CATALOG_SNAPSHOT_STALE')) throw new Error('snapshot still stale');
      return hits;
    },
    { timeout: 30_000, interval: 100 },
  );
}

async function inMemory(root: string): Promise<(query: CatalogQuery, limit: number) => string[]> {
  const catalogue = await loadCatalog(root, await loadIndex(root)); // Loading per query was most of the test (#3249).
  return (query, limit) =>
    searchCatalogPage(catalogue, query, limit, undefined, false).assets.map((asset) => JSON.stringify(asset));
}

describe('persisted catalogue search snapshot', () => {
  it('rebuilds older snapshots that do not mark unindexed assets', async () => {
    const root = library();
    await searchCatalogue(root, { words: 'zanzibar theme' }, 10);
    const path = join(root, CATALOG_SNAPSHOT_PATH);
    const db = new DatabaseSync(path);
    const rows = db.prepare('SELECT position, lean FROM rows').all() as { position: number; lean: string }[];
    let changed = 0;
    for (const row of rows) {
      const lean = JSON.parse(row.lean) as { asset: Record<string, unknown> };
      if (!lean.asset.unindexed) continue;
      changed++;
      delete lean.asset.unindexed;
      db.prepare('UPDATE rows SET lean = ? WHERE position = ?').run(JSON.stringify(lean), row.position);
      const saved = db.prepare('SELECT rest FROM assets WHERE position = ?').get(row.position) as { rest: string };
      const [keys, rest] = JSON.parse(saved.rest) as [string[], Record<string, unknown>];
      db.prepare('UPDATE assets SET rest = ? WHERE position = ?').run(
        JSON.stringify([keys.filter((key) => key !== 'unindexed'), rest]),
        row.position,
      );
    }
    expect(changed).toBeGreaterThan(0);
    db.prepare("UPDATE meta SET value = '6' WHERE key = 'version'").run();
    db.close();
    const hits = await searchCatalogue(root, { words: 'zanzibar theme' }, 10);
    expect(hits[0]?.asset).toMatchObject({ unindexed: true });
  });

  it('returns exactly the in-memory catalogue results, with full assets and cards', async () => {
    const root = library();
    const expected = await inMemory(root);
    for (const query of QUERIES) {
      for (const limit of [2, 10]) {
        const hits = await searchCatalogue(root, query, limit);
        expect(
          hits.map((hit) => JSON.stringify(hit.asset)),
          JSON.stringify({ query, limit }),
        ).toEqual(expected(query, limit));
      }
    }
    expect(existsSync(join(root, CATALOG_SNAPSHOT_PATH))).toBe(true);
    const [orc] = await searchCatalogue(root, { words: 'orc' }, 1);
    expect(orc!.card).toEqual((await loadIndex(root)).cards.find((card) => card.id === orc!.asset.id));
  });

  it('serves audio lists from the snapshot with a playable preview source (#2031)', async () => {
    const root = library();
    await searchCatalogue(root, { kind: 'music' }, 10);
    const hits = await searchCatalogue(root, { kind: 'music' }, 10);
    expect(hits.length).toBeGreaterThan(0);
    for (const { asset } of hits)
      expect(asset.previews.source ?? asset.previews.loop ?? asset.previews.clip).toBeTruthy();
  });

  it('answers from the snapshot without walking pack files again', async () => {
    const root = library();
    await searchCatalogue(root, { words: 'zanzibar' }, 10);
    expect(existsSync(join(root, CATALOG_SNAPSHOT_PATH))).toBe(true);
    // Only the versioned extracted root is tracked, so removing a nested file
    // makes a fresh walk differ without invalidating the snapshot.
    rmSync(join(root, 'packs', 'loose-music', 'v1', 'extracted', 'Music', 'zanzibar theme.ogg'));
    const hits = await searchCatalogue(root, { words: 'zanzibar' }, 10);
    expect(hits.map((hit) => hit.asset.title)).toEqual(['zanzibar theme']);
  });

  it('rebuilds when a card file changes in place', async () => {
    const root = library();
    expect((await searchCatalogue(root, { words: 'orc' }, 1))[0]!.asset.title).toBe('Orc');
    const file = join(root, 'packs', 'kenney-mini-dungeon', 'cards', 'character-orc.card.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('"title": "Orc"', '"title": "Orc Chief"'));
    const later = new Date(Date.now() + 5_000);
    utimesSync(file, later, later);
    expect((await searchFresh(root, { words: 'orc' }, 1))[0]!.asset.title).toBe('Orc Chief');
  }, 30_000);

  it('rebuilds when catalog.json changes', async () => {
    const root = library();
    expect(await searchCatalogue(root, { words: 'zanzibar' }, 10)).toHaveLength(1);
    const catalog = JSON.parse(readFileSync(join(root, 'catalog.json'), 'utf8')) as { packs: { id: string }[] };
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: catalog.packs.filter((pack) => pack.id !== 'loose-music') }),
    );
    expect(await searchFresh(root, { words: 'zanzibar' }, 10)).toHaveLength(0);
  });

  it.skipIf(process.getuid?.() === 0)('searches in memory with a warning when the library is read-only', async () => {
    const root = library();
    await loadIndex(root);
    chmodSync(join(root, 'index'), 0o555);
    const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    const hits = await searchCatalogue(root, { words: 'orc' }, 10);
    expect(hits.map((hit) => JSON.stringify(hit.asset))).toEqual((await inMemory(root))({ words: 'orc' }, 10));
    expect(
      warn.mock.calls.some(
        ([, options]) => (options as { code?: string })?.code === 'OGM_CATALOG_SNAPSHOT_NOT_WRITTEN',
      ),
    ).toBe(true);
    expect(existsSync(join(root, CATALOG_SNAPSHOT_PATH))).toBe(false);
  });

  it('refuses to stamp a snapshot fresh when an input changed while it was being built', async () => {
    const root = library();
    const started = Date.now();
    const index = await loadIndex(root);
    const catalogue = await loadCatalog(root, index);
    const later = new Date(started + 5_000);
    utimesSync(join(root, 'packs', 'loose-music', 'pack.json'), later, later);
    await expect(writeCatalogSnapshot(root, catalogue, index, started)).rejects.toThrow(/pack\.json changed/);
    expect(existsSync(join(root, CATALOG_SNAPSHOT_PATH))).toBe(false);
  });

  it('keeps the newer complete snapshot when an older build finishes late', async () => {
    const root = library();
    const started = Date.now();
    const index = await loadIndex(root);
    const older = await loadCatalog(root, index);
    const newer = await loadCatalog(root, index);
    await writeCatalogSnapshot(root, newer, index, started + 1);
    await writeCatalogSnapshot(root, older, index, started);
    expect(openPublishedCatalog(root)?.generation).toBe(newer.generation);
    await writeCatalogSnapshot(root, older, { ...index }, started);
    expect(openPublishedCatalog(root)?.generation).toBe(newer.generation);
  });

  it('detects a catalogue for an earlier JSON generation even if the new JSON is backdated', async () => {
    const root = library();
    const started = Date.now();
    const index = await loadIndex(root);
    const catalogue = await loadCatalog(root, index);
    await writeCatalogSnapshot(root, catalogue, index, started);
    expect(isCatalogSnapshotPublished(root)).toBe(true);

    await writeIndex(root, await buildIndex(root), Date.now(), started - 1_000);
    expect(statSync(join(root, INDEX_PATH)).mtimeMs).toBeLessThan(statSync(join(root, CATALOG_SNAPSHOT_PATH)).mtimeMs);
    expect(isCatalogSnapshotPublished(root)).toBe(false);
    expect(openPublishedCatalog(root)?.generation).toBe(catalogue.generation);
  });

  it('rejects and repairs a current-format catalogue missing its word index', async () => {
    const root = library();
    const started = Date.now();
    const index = await loadIndex(root);
    const catalogue = await loadCatalog(root, index);
    const path = await writeCatalogSnapshot(root, catalogue, index, started);
    const incomplete = join(root, 'index/incomplete.sqlite');
    copyFileSync(path, incomplete);
    const db = new DatabaseSync(incomplete);
    db.exec("DROP TABLE words; UPDATE meta SET value = '9999999999999' WHERE key = 'built'");
    db.close();
    renameSync(incomplete, path);

    expect(openPublishedCatalog(root)).toBeUndefined();
    expect(isCatalogSnapshotPublished(root)).toBe(false);
    await writeCatalogSnapshot(root, catalogue, index, started);
    expect(isCatalogSnapshotPublished(root)).toBe(true);
    expect((await openPublishedCatalog(root)?.snapshot.search({ words: 'orc' }, 1))?.assets).toHaveLength(1);
  });

  it('streams complete facets and restores the same ranked pages as the in-memory catalogue', async () => {
    const root = library();
    const started = Date.now();
    const index = await loadIndex(root);
    const catalogue = await loadCatalog(root, index);
    await writeCatalogSnapshot(root, catalogue, index, started);
    const published = openPublishedCatalog(root);
    expect(published).toBeDefined();
    for (const query of QUERIES) {
      let cursor: string | undefined;
      for (let page = 0; page < 3; page++) {
        const expected = searchCatalogPage(catalogue, query, 2, cursor);
        expect(JSON.parse(JSON.stringify(await published!.snapshot.search(query, 2, cursor)))).toEqual(
          JSON.parse(JSON.stringify(expected)),
        );
        if (!expected.nextCursor) break;
        cursor = expected.nextCursor;
      }
    }
  });

  it('returns complete facets for a ranked cursor far past the available rows', async () => {
    const root = library();
    const started = Date.now();
    const index = await loadIndex(root);
    const catalogue = await loadCatalog(root, index);
    await writeCatalogSnapshot(root, catalogue, index, started);
    const published = openPublishedCatalog(root)!;
    const query = { words: 'orc' };
    const cursor = encodeCatalogCursor(
      { ordinary: 50_000_000, atlas: -1 },
      catalogCursorScope(query, catalogue.generation),
    );
    const first = await published.snapshot.search(query, 1);
    expect(first.assets).toHaveLength(1);
    await expect(published.snapshot.search(query, 1, cursor)).resolves.toEqual({
      ...first,
      assets: [],
      nextCursor: null,
    });
  });

  it('pages browser title order and keeps concurrent catalogue row scans independent', async () => {
    const root = library();
    const started = Date.now();
    const cards = await loadIndex(root);
    await writeCatalogSnapshot(root, await loadCatalog(root, cards), cards, started);
    const { snapshot } = openPublishedCatalog(root)!;
    const query: CatalogQuery = { browse: { path: ['audio'], sort: 'za', mode: 'results' }, pack: 'loose-music' };
    const first = await snapshot.search(query, 1);
    expect(first.assets.map(({ title }) => title)).toEqual(['zanzibar theme']);
    expect(first.nextCursor).toBeTruthy();
    const second = await snapshot.search(query, 1, first.nextCursor!, false);
    expect(second.assets.map(({ title }) => title)).toEqual(['forest walk']);
    expect(second.nextCursor).toBeNull();

    const left = snapshot.rows('loose-music')[Symbol.iterator]();
    const right = snapshot.rows('loose-music')[Symbol.iterator]();
    try {
      expect(left.next().value?.asset.title).toBe('forest walk');
      expect(right.next().value?.asset.title).toBe('forest walk');
      expect(left.next().value?.asset.title).toBe('zanzibar theme');
      expect(right.next().value?.asset.title).toBe('zanzibar theme');
    } finally {
      left.return?.();
      right.return?.();
    }
  });

  // Date.now() drops the fraction an mtime keeps: an input written in the same millisecond is not a change (#2378).
  it('stamps a snapshot whose input was written in the millisecond the build started', async () => {
    const root = library();
    const started = Date.now();
    const sameMillisecond = (started + 0.75) / 1000;
    utimesSync(join(root, 'catalog.json'), sameMillisecond, sameMillisecond);
    const index = await loadIndex(root);
    const catalogue = await loadCatalog(root, index);
    await expect(writeCatalogSnapshot(root, catalogue, index, started)).resolves.toBe(
      join(root, CATALOG_SNAPSHOT_PATH),
    );
    const nextMillisecond = (started + 1.25) / 1000;
    utimesSync(join(root, 'catalog.json'), nextMillisecond, nextMillisecond);
    await expect(writeCatalogSnapshot(root, catalogue, index, started)).rejects.toThrow(/catalog\.json changed/);
  });

  it('rebuilds a damaged snapshot and finds a newly added card', async () => {
    const root = library();
    await searchCatalogue(root, { words: 'orc' }, 1);
    writeFileSync(join(root, CATALOG_SNAPSHOT_PATH), 'not a database');
    expect((await searchCatalogue(root, { words: 'orc' }, 1))[0]!.asset.title).toBe('Orc');
    const cards = join(root, 'packs', 'kenney-mini-dungeon', 'cards');
    writeFileSync(
      join(cards, 'character-ogre.card.json'),
      readFileSync(join(cards, 'character-orc.card.json'), 'utf8')
        .replace('"title": "Orc"', '"title": "Ogre"')
        .replaceAll('character-orc@', 'character-ogre@'),
    );
    expect((await searchFresh(root, { words: 'ogre' }, 1))[0]?.asset.title).toBe('Ogre');
  });

  // Each search rebuilt a stale snapshot in-process, so callers that timed out never saved it (#2448).
  it('answers a stale snapshot at once and refreshes it in the background', async () => {
    const root = library();
    await searchCatalogue(root, { words: 'zanzibar' }, 10);
    const snapshot = join(root, CATALOG_SNAPSHOT_PATH);
    const before = statSync(snapshot).mtimeMs;
    const catalog = JSON.parse(readFileSync(join(root, 'catalog.json'), 'utf8')) as { packs: { id: string }[] };
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: catalog.packs.filter((pack) => pack.id !== 'loose-music') }),
    );
    const stale = await searchWarnings(root, { words: 'zanzibar' }, 10);
    expect(stale.codes).toContain('OGM_CATALOG_SNAPSHOT_STALE');
    expect(stale.hits.map((hit) => hit.asset.title)).toEqual(['zanzibar theme']);
    expect(statSync(snapshot).mtimeMs).toBe(before);
    expect(await searchFresh(root, { words: 'zanzibar' }, 10)).toHaveLength(0);
    expect(statSync(snapshot).mtimeMs).toBeGreaterThan(before);
  });

  it('leaves a removed library absent when a queued refresh starts', async () => {
    const root = libraryCopy();
    vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    try {
      rmSync(root, { recursive: true, force: true });
      await expect(refreshCatalogSnapshot(root, Date.now())).rejects.toMatchObject({ code: 'ENOENT' });
      expect(existsSync(root)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
