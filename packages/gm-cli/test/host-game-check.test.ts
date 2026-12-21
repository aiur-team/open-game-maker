import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { LockEntry } from '@ogm/contracts';
import { INDEX_PATH } from '@ogm/asset-cards';

import { checkedPublishInventory, hostCheckDigest, STAGED_INVENTORY_MARKER } from '../src/asset-inventory.js';
import { vendoredFailures } from '../src/commands/build/assets/vendored.js';
import { ORC, SHEET_META, SYNTY, preparedLibrary } from './assets-fixture.js';
import { tempDir } from './helpers.js';

// Games publish without a committed assets.inventory.json (core #3407): the host library is checked directly, and
// pack completeness is required only for the packs a game ships, so one stale pack count can't block every game.

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

function owned(content: string, extra: Partial<LockEntry> = {}): LockEntry {
  return {
    id: 't3:fixture/art/item',
    path: 'art/item.woff2',
    sha256: hash(content),
    source: 'vendored',
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
    credit: {
      pack: 'fixture',
      title: 'Fixture',
      licenseSource: 'Fixture',
      attribution: 'none',
      source: { label: 'generated' },
    },
    added: '2026-12-18',
    ...extra,
  };
}

function writeGame(entry: LockEntry, content: string): { cwd: string; lock: { assets: LockEntry[] } } {
  const cwd = tempDir('gm-host-check-game-');
  mkdirSync(dirname(join(cwd, entry.path)), { recursive: true });
  writeFileSync(join(cwd, entry.path), content);
  const lock = { version: 1, family: 'any', pov: 'side', assets: [entry] };
  writeFileSync(join(cwd, 'assets.lock.json'), JSON.stringify(lock));
  return { cwd, lock };
}

/** A pack whose recorded count no longer matches its extraction (no hash manifest), like the host's KayKit packs. */
function addStalePack(root: string, id: string, file = 'a.txt', content = 'unrelated'): void {
  const pack = join(root, 'packs', id);
  mkdirSync(join(pack, '1/extracted'), { recursive: true });
  writeFileSync(join(pack, '1/extracted', file), content);
  writeFileSync(
    join(pack, 'pack.json'),
    JSON.stringify({ id, current: '1', versions: { '1': { extracted_files: 2 } } }),
  );
  const path = join(root, 'catalog.json');
  const catalogue = JSON.parse(readFileSync(path, 'utf8')) as { packs: unknown[] };
  catalogue.packs.push({ id, version: '1', files: 2 });
  writeFileSync(path, JSON.stringify(catalogue));
}

/** A card that records a file's hash although the file itself is not on disk. */
function addCardOnly(root: string, name: string, content: string): void {
  const sha256 = `sha256:${hash(content)}`;
  const card = {
    schema: 'ogm.asset-card/1.1',
    vocab: '2026-10-26',
    id: `t1:kenney-mini-dungeon/${name}@2.0`,
    card_type: 'asset',
    status: 'measured',
    title: name,
    kind: 'sprite',
    subkind: 'character',
    collection: 't1:kenney-mini-dungeon@2.0',
    source: {
      files: [{ path: 'Spritesheets/character-sheet.png', sha256, bytes: 11, format: 'png', role: 'primary' }],
      content_hash: sha256,
    },
    image: { width_px: 16, height_px: 8, has_alpha: true, pixel_art: true },
    ...SHEET_META,
    provenance: { '*': { by: 'code', tool: 'gm-measure@0.1', at: '2026-11-01T12:00:00Z' } },
  };
  writeFileSync(join(root, `packs/kenney-mini-dungeon/cards/${name}.card.json`), `${JSON.stringify(card, null, 2)}\n`);
}

const check = (cwd: string, root: string | null, lock: { assets: LockEntry[] }, staged?: string) =>
  vendoredFailures(cwd, root, lock as Parameters<typeof vendoredFailures>[2], { stagedAssetsRoot: staged });

describe('game asset check without a committed snapshot', () => {
  it('ignores a stale count in a pack the game does not ship', async () => {
    const root = preparedLibrary();
    addStalePack(root, 'unrelated-pack');
    mkdirSync(join(root, 'packs/.partial-import'), { recursive: true });
    const { cwd, lock } = writeGame(owned('fixture', { derived_from: [ORC] }), 'fixture');
    expect(await check(cwd, root, lock)).toEqual([]);
    expect(await checkedPublishInventory(cwd, root, lock.assets)).toBe(hostCheckDigest(lock.assets));
  });

  it('still refuses vendored bytes copied from any pack, stale or not', async () => {
    const root = preparedLibrary();
    addStalePack(root, 'unrelated-pack', 'item.woff2', 'copied');
    const { cwd, lock } = writeGame(owned('copied'), 'copied');
    expect((await check(cwd, root, lock)).map((failure) => failure.message)).toContain(
      'art/item.woff2 matches a library asset; reference it instead',
    );
    await expect(checkedPublishInventory(cwd, root, lock.assets)).rejects.toThrow('matches a library asset');
  });

  it('refuses bytes recorded only in a card, through the reused card index', async () => {
    const root = preparedLibrary();
    addCardOnly(root, 'carded-only', 'carded');
    const { cwd, lock } = writeGame(owned('carded'), 'carded');
    await expect(checkedPublishInventory(cwd, root, lock.assets)).rejects.toThrow('matches a library asset');
    // Core #3417: the check keeps the card index warm instead of re-reading every card on each publish.
    const indexed = statSync(join(root, INDEX_PATH)).mtimeMs;
    await expect(checkedPublishInventory(cwd, root, lock.assets)).rejects.toThrow('matches a library asset');
    expect(statSync(join(root, INDEX_PATH)).mtimeMs).toBe(indexed);

    // A card added after the index was written is still read.
    addCardOnly(root, 'carded-later', 'later');
    const later = writeGame(owned('later'), 'later');
    await expect(checkedPublishInventory(later.cwd, root, later.lock.assets)).rejects.toThrow(
      'matches a library asset',
    );
  });

  it('requires a complete extraction for a pack the game ships', async () => {
    const root = preparedLibrary();
    addStalePack(root, 'shipped-pack');
    const { cwd, lock } = writeGame(owned('fixture', { derived_from: ['t1:shipped-pack/thing@1'] }), 'fixture');
    expect(await check(cwd, root, lock)).toEqual([
      { id: 'assets.lock.json', message: 'library extraction is incomplete' },
    ]);
    await expect(checkedPublishInventory(cwd, root, lock.assets)).rejects.toThrow('library extraction is incomplete');
  });

  it('does not count the Atlas search database and its SQLite sidecars as pack files', async () => {
    const root = preparedLibrary();
    const atlas = join(root, 'packs/angais-pixel-art-atlas');
    mkdirSync(join(atlas, '1.4m/extracted/rendered'), { recursive: true });
    for (const name of [
      'tokens.npy',
      'atlas.sqlite',
      'atlas.sqlite-wal',
      'atlas.sqlite-shm',
      'atlas.sqlite.counts.json',
    ])
      writeFileSync(join(atlas, '1.4m/extracted', name), name);
    writeFileSync(join(atlas, '1.4m/extracted/rendered/5.png'), 'row');
    writeFileSync(
      join(atlas, 'pack.json'),
      JSON.stringify({ id: 'angais-pixel-art-atlas', current: '1.4m', versions: { '1.4m': { extracted_files: 1 } } }),
    );
    const path = join(root, 'catalog.json');
    const catalogue = JSON.parse(readFileSync(path, 'utf8')) as { packs: unknown[] };
    catalogue.packs.push({ id: 'angais-pixel-art-atlas', version: '1.4m', files: 1 });
    writeFileSync(path, JSON.stringify(catalogue));
    const { cwd, lock } = writeGame(owned('fixture'), 'fixture');
    lock.assets.push({ ...owned('row'), id: 't1:angais-pixel-art-atlas/sprites/5@1.4m', source: 'blob' });
    expect(await check(cwd, root, lock)).toEqual([]);

    writeFileSync(join(atlas, '1.4m/extracted/extra.npy'), 'extra');
    expect(await check(cwd, root, lock)).toEqual([
      { id: 'assets.lock.json', message: 'library extraction is incomplete' },
    ]);
  });

  it('keeps refusing a derivative of a restricted source', async () => {
    const root = preparedLibrary();
    const restricted = owned('fixture', { license: 'LicenseRef-synty-personal', derived_from: [SYNTY] });
    const { cwd, lock } = writeGame(restricted, 'fixture');
    expect((await check(cwd, root, lock)).map((failure) => failure.message).join('\n')).toContain('source rights');
    await expect(checkedPublishInventory(cwd, root, lock.assets)).rejects.toThrow('source rights');
  });

  it('trusts a publish-staged library only for the exact assets publish checked', async () => {
    const { cwd, lock } = writeGame(owned('fixture'), 'fixture');
    const staged = tempDir('gm-host-check-staged-');
    writeFileSync(join(staged, STAGED_INVENTORY_MARKER), `${hostCheckDigest(lock.assets)}\n`);
    expect(await check(cwd, staged, lock, staged)).toEqual([]);

    const changed = { assets: [owned('other')] };
    expect((await check(cwd, staged, changed, staged)).map((failure) => failure.id)).toEqual(['assets.lock.json']);
    expect((await check(cwd, null, lock)).map((failure) => failure.message).join('\n')).toContain(
      'assets.inventory.json',
    );
  });
});
