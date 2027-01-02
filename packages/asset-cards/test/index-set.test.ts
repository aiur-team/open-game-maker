import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it, onTestFinished, vi } from 'vitest';

const gate = vi.hoisted(() => ({ beforeCatalogue: () => {} }));
vi.mock('../src/catalog-hits.js', async (original) => {
  const actual = await original<typeof import('../src/catalog-hits.js')>();
  const browserTablesMeta: typeof actual.browserTablesMeta = (...args) => {
    gate.beforeCatalogue();
    return actual.browserTablesMeta(...args);
  };
  return { ...actual, browserTablesMeta };
});

const { buildIndex, loadIndex } = await import('../src/build.js');
const { isCatalogSnapshotPublished, openPublishedCatalog, refreshCatalogSnapshot } =
  await import('../src/catalog-snapshot.js');
const { publishIndexSet } = await import('../src/index-set.js');

const PARTS = ['cards.index.json', 'cards.ids.sqlite', 'catalog-search.sqlite'];
const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';

function library(): string {
  const root = mkdtempSync(join(tmpdir(), 'index-set-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  cpSync(fileURLToPath(new URL('fixtures/library', import.meta.url)), root, { recursive: true });
  writeFileSync(
    join(root, 'catalog.json'),
    JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon', title: 'Dungeon' }] }),
  );
  return root;
}

function rename(root: string, title: string): void {
  const card = join(root, 'packs/kenney-mini-dungeon/cards/character-orc.card.json');
  writeFileSync(card, JSON.stringify({ ...JSON.parse(readFileSync(card, 'utf8')), title }));
}

const parts = (root: string) =>
  PARTS.map((name) => {
    const { ino, size, mtimeMs, ctimeMs } = statSync(join(root, 'index', name));
    return { name, ino, size, mtimeMs, ctimeMs };
  });

it('keeps the last complete set when a build stops between two parts, then switches all of them', async () => {
  const root = library();
  await publishIndexSet(root, await buildIndex(root), Date.now());
  const live = openPublishedCatalog(root)!;
  const before = parts(root);

  rename(root, 'Another orc');
  let staged: string[] = [];
  gate.beforeCatalogue = () => {
    // The new JSON and ID file are complete here and the catalogue is not.
    staged = readdirSync(join(root, 'index/sets')).flatMap((id) => readdirSync(join(root, 'index/sets', id)));
    throw new Error('stopped between two parts');
  };
  await expect(publishIndexSet(root, await buildIndex(root), Date.now())).rejects.toThrow('stopped between two parts');
  expect(staged.filter((name) => name === 'cards.ids.sqlite')).toHaveLength(2);
  expect(parts(root)).toEqual(before);
  expect(live.snapshot.isCurrent()).toBe(true);

  gate.beforeCatalogue = () => {};
  await publishIndexSet(root, await buildIndex(root), Date.now());
  expect(isCatalogSnapshotPublished(root)).toBe(true);
  expect(openPublishedCatalog(root)!.snapshot.asset(ORC)!.title).toBe('Another orc');
  expect(readdirSync(join(root, 'index/sets'))).toHaveLength(1);
});

it('reads a stale index without replacing a part of the live set; the refresh then replaces the whole set', async () => {
  const root = library();
  await publishIndexSet(root, await buildIndex(root), Date.now());
  const live = openPublishedCatalog(root)!;
  const json = readFileSync(join(root, 'index/cards.index.json'), 'utf8');
  rename(root, 'Another orc');

  const index = await loadIndex(root);
  expect(index.cards.find(({ id }) => id === ORC)!.title).toBe('Another orc');
  // The background refresh may already be done: either the old set is whole, or the new one is.
  if (readFileSync(join(root, 'index/cards.index.json'), 'utf8') === json) expect(live.snapshot.isCurrent()).toBe(true);
  await vi.waitFor(() => expect(openPublishedCatalog(root)!.snapshot.asset(ORC)!.title).toBe('Another orc'), 20_000);
  expect(isCatalogSnapshotPublished(root)).toBe(true);
});

it('replaces plain files of an older version with one switched set, and refuses an older build', async () => {
  const root = library();
  await loadIndex(root); // Without a catalogue the index is saved as plain files.
  expect(existsSync(join(root, 'index/current'))).toBe(false);
  await refreshCatalogSnapshot(root, 0);
  expect(isCatalogSnapshotPublished(root)).toBe(true);
  rename(root, 'Another orc');
  const older = await buildIndex(root);
  const olderStarted = Date.now();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await refreshCatalogSnapshot(root, Date.now());
  expect(isCatalogSnapshotPublished(root)).toBe(true);
  expect(existsSync(join(root, 'index/current/catalog-search.sqlite'))).toBe(true);
  const before = parts(root);
  await expect(publishIndexSet(root, older, olderStarted)).rejects.toThrow('newer card index build');
  expect(parts(root)).toEqual(before);
});
