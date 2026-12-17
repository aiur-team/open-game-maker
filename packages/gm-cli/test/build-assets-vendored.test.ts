import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { LockEntry } from '@ogm/contracts';

import { vendoredFailures } from '../src/commands/build/assets/vendored.js';
import { command as checkAssets } from '../src/commands/check/assets.js';
import { ORC, SYNTY, commitInventory, emptyLibrary, preparedLibrary } from './assets-fixture.js';
import { gm, tempDir } from './helpers.js';

const MIB = 1024 * 1024;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

function owned(path: string, sha256: string): LockEntry {
  return {
    id: 't3:fixture/art/item',
    path,
    sha256,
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
    added: '2026-12-15',
  };
}

function writeGame(entry: LockEntry, size = 0): string {
  const cwd = tempDir('gm-vendored-policy-');
  const file = join(cwd, entry.path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, 'fixture');
  if (size) truncateSync(file, size);
  writeFileSync(
    join(cwd, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'side', assets: [entry] }),
  );
  return cwd;
}

async function build(cwd: string, root?: string) {
  if (root) {
    try {
      await commitInventory(cwd, root);
    } catch {
      // An invalid host cannot generate a snapshot; use a complete empty one to exercise mismatch detection.
      await commitInventory(cwd, emptyLibrary());
    }
  }
  return gm(['build', 'assets', '--strict', '--no-cache'], {
    cwd,
    env: root === undefined ? {} : { OGM_ASSETS_ROOT: root },
  });
}

function addPack(root: string, id: string, version: string, filename: string, content: string): void {
  const pack = join(root, 'packs', id);
  const extracted = join(pack, version, 'extracted');
  mkdirSync(dirname(join(extracted, filename)), { recursive: true });
  writeFileSync(join(extracted, filename), content);
  writeFileSync(
    join(pack, version, 'hash-manifest.txt'),
    `${hash(content)}  ${Buffer.byteLength(content)}  ${filename}\n`,
  );
  writeFileSync(
    join(pack, 'pack.json'),
    JSON.stringify({ id, current: version, versions: { [version]: { extracted_files: 1 } } }),
  );
  const path = join(root, 'catalog.json');
  const catalogue = JSON.parse(readFileSync(path, 'utf8')) as { packs: unknown[]; inspiration: unknown[] };
  catalogue.packs.push({ id, version, files: 1 });
  writeFileSync(path, JSON.stringify(catalogue));
}

describe('game-owned vendored build policy', () => {
  it('refuses an unindexed library copy and an unavailable inventory', async () => {
    const entry = owned('art/item.woff2', hash('fixture'));
    const root = tempDir('gm-policy-library-');
    const extracted = join(root, 'packs/legacy/1/extracted');
    mkdirSync(extracted, { recursive: true });
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'legacy', version: '1' }] }));
    writeFileSync(join(extracted, 'uncarded.woff2'), 'fixture');
    const copy = await build(writeGame(entry), root);
    expect(copy.code).toBe(1);
    expect(copy.err.join('\n')).toContain('inventory mismatch');

    const unavailable = await build(writeGame(entry));
    expect(unavailable.code).toBe(1);
    expect(unavailable.err.join('\n')).toContain('assets.inventory.json');
  });

  it('refuses a missing pack or malformed manifest rather than treating the inventory as complete', async () => {
    const entry = owned('art/item.woff2', hash('fixture'));
    const root = tempDir('gm-policy-library-');
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'missing', version: '1' }] }));
    const missing = await build(writeGame(entry), root);
    expect(missing.code).toBe(1);
    expect(missing.err.join('\n')).toContain('inventory mismatch');

    const directory = join(root, 'packs/missing/1/extracted');
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(root, 'packs/missing/1/hash-manifest.txt'), 'invalid manifest line\n');
    const malformed = await build(writeGame(entry), root);
    expect(malformed.code).toBe(1);
    expect(malformed.err.join('\n')).toContain('inventory mismatch');
  });

  it('refuses partial extractions and collections omitted from the catalogue', async () => {
    const entry = owned('art/item.woff2', hash('fixture'));
    const root = tempDir('gm-policy-library-');
    const pack = join(root, 'packs/partial');
    mkdirSync(join(pack, '1/extracted'), { recursive: true });
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: 'partial', version: '1', files: 2 }], inspiration: [] }),
    );
    writeFileSync(
      join(pack, 'pack.json'),
      JSON.stringify({ id: 'partial', current: '1', versions: { '1': { extracted_files: 2 } } }),
    );
    writeFileSync(join(pack, '1/extracted/a.txt'), 'a');
    writeFileSync(join(pack, '1/hash-manifest.txt'), `${hash('a')}  1  a.txt\n${hash('b')}  1  missing.txt\n`);
    const partial = await build(writeGame(entry), root);
    expect(partial.code).toBe(1);
    expect(partial.err.join('\n')).toContain('inventory mismatch');

    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
    const omitted = await build(writeGame(entry), root);
    expect(omitted.code).toBe(1);
    expect(omitted.err.join('\n')).toContain('inventory mismatch');

    const lost = tempDir('gm-policy-library-');
    writeFileSync(join(lost, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [{ id: 'missing' }] }));
    const inspiration = await build(writeGame(entry), lost);
    expect(inspiration.code).toBe(1);
    expect(inspiration.err.join('\n')).toContain('inventory mismatch');
  });

  it('checks a complete legacy extraction without an import hash manifest', async () => {
    const root = tempDir('gm-legacy-library-');
    const pack = join(root, 'packs/legacy');
    mkdirSync(join(pack, '1/extracted'), { recursive: true });
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: 'legacy', version: '1', files: 1 }], inspiration: [] }),
    );
    writeFileSync(
      join(pack, 'pack.json'),
      JSON.stringify({ id: 'legacy', current: '1', versions: { '1': { extracted_files: 1 } } }),
    );
    writeFileSync(join(pack, '1/extracted/other.txt'), 'another library asset');
    expect((await build(writeGame(owned('art/item.woff2', hash('fixture'))), root)).code).toBe(0);
  });

  it('checks off-lock derivative rights against the current library cards', async () => {
    const root = preparedLibrary();
    const free = { ...owned('art/item.woff2', hash('fixture')), derived_from: [ORC] };
    expect((await build(writeGame(free), root)).code).toBe(0);

    const restricted = { ...free, license: 'LicenseRef-synty-personal', derived_from: [SYNTY] };
    const rejected = await build(writeGame(restricted), root);
    expect(rejected.code).toBe(1);
    expect(rejected.err.join('\n')).toContain('source rights');

    const unknown = { ...free, derived_from: ['t1:kenney-mini-dungeon/missing@2.0'] };
    const unverified = await build(writeGame(unknown), root);
    expect(unverified.code).toBe(1);
    expect(unverified.err.join('\n')).toContain('source rights');
  });
});

describe('game-owned library matching', () => {
  it('allows the matching cached Atlas row but not identical bytes from a different pack', async () => {
    const root = tempDir('gm-atlas-inventory-');
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
    addPack(root, 'angais-pixel-art-atlas', '1.4m', 'rendered/0.png', 'fixture');
    const entry = { ...owned('art/0.png', hash('fixture')), id: 't1:angais-pixel-art-atlas/sprites/0@1.4m' };
    const cwd = writeGame(entry);
    const lock = { version: 1 as const, family: 'any' as const, pov: 'side' as const, assets: [entry] };
    await commitInventory(cwd, root);
    expect(await vendoredFailures(cwd, root, lock)).toEqual([]);
    const errors: string[] = [];
    const offlineContext = {
      cwd,
      assetsRoot: null,
      blobRoot: null,
      blocklistFile: null,
      skillsDir: null,
      config: { verifySoftwareGl: false, verifyQueue: false },
      json: false,
      limit: 20,
      fields: null,
      out: () => undefined,
      err: (line) => errors.push(line),
      emit: () => undefined,
    };
    const offlineCheck = await checkAssets.run(offlineContext, [], { publish: false, skipFiles: true });
    expect(offlineCheck, errors.join('\n')).toBe(0);
    errors.length = 0;
    const missingRoot = await checkAssets.run({ ...offlineContext, assetsRoot: join(cwd, 'unmounted-library') }, [], {
      publish: false,
      skipFiles: true,
    });
    expect(missingRoot, errors.join('\n')).toBe(0);

    addPack(root, 'other', '1', 'copy.png', 'fixture');
    await commitInventory(cwd, root);
    expect(await vendoredFailures(cwd, root, lock)).toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('library asset') }),
    );
  });

  it('refuses a hash in a collection-declared manifest outside the default folders', async () => {
    const entry = owned('art/item.woff2', hash('fixture'));
    const root = preparedLibrary();
    const cardPath = join(root, 'packs/kenney-mini-dungeon/collection.card.json');
    const card = JSON.parse(readFileSync(cardPath, 'utf8'));
    card.collection_info.hash_manifest = 'manifests/custom.txt';
    writeFileSync(cardPath, JSON.stringify(card));
    mkdirSync(join(root, 'manifests'), { recursive: true });
    writeFileSync(join(root, 'manifests/custom.txt'), `${entry.sha256}  7  item.woff2\n`);
    const result = await build(writeGame(entry), root);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('matches a library asset');
  });

  it('refuses repo bytes also pinned by a restricted blob', async () => {
    const game = owned('art/item.woff2', hash('fixture'));
    const blob = {
      ...game,
      id: 't3:fixture/a',
      source: 'blob' as const,
      rights: { ...game.rights, redistribution: 'in-build' as const },
    };
    const cwd = writeGame(game);
    writeFileSync(
      join(cwd, 'assets.lock.json'),
      JSON.stringify({ version: 1, family: 'any', pov: 'side', assets: [blob, game] }),
    );
    const result = await build(cwd);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('restricted');
  });

  it('refuses a library hash recorded only in an asset card', async () => {
    const entry = owned('art/item.woff2', hash('fixture'));
    const root = preparedLibrary();
    const path = join(root, 'packs/kenney-mini-dungeon/cards/character-sheet.card.json');
    const card = JSON.parse(readFileSync(path, 'utf8'));
    card.source.files[0].sha256 = `sha256:${entry.sha256}`;
    card.source.content_hash = `sha256:${entry.sha256}`;
    writeFileSync(path, JSON.stringify(card));
    const result = await build(writeGame(entry), root);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('matches a library asset');
  });
});

describe('game-owned vendored restrictions', () => {
  it('refuses repo files whose rights allow redistribution only inside a build', async () => {
    const entry = owned('art/item.woff2', hash('fixture'));
    entry.rights.redistribution = 'in-build';
    const result = await build(writeGame(entry));
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('redistribution');
  });

  it('refuses a hash listed in a private library manifest', async () => {
    const entry = owned('art/item.woff2', hash('fixture'));
    const cwd = writeGame(entry);
    const root = tempDir('gm-policy-library-');
    const directory = join(root, 'private/hash-manifests');
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
    writeFileSync(join(directory, 'collection.txt'), `${entry.sha256}  7  item.woff2\n`);
    const result = await build(cwd, root);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('matches a library asset');
  });

  it.each(['primary', 'companion'])('refuses the %s hash of a library asset under a tier-3 id', async (part) => {
    const duplicate = hash('library-file');
    const entry = owned('art/item.txt', part === 'primary' ? duplicate : hash('fixture'));
    if (part === 'companion') entry.files = [{ path: 'art/companion.txt', sha256: duplicate }];
    const cwd = writeGame(entry);
    if (part === 'primary') writeFileSync(join(cwd, entry.path), 'library-file');
    if (entry.files) writeFileSync(join(cwd, entry.files[0]!.path), 'library-file');
    const root = tempDir('gm-policy-library-');
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
    addPack(root, 'pack', '1', 'item.txt', 'library-file');
    const result = await build(cwd, root);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('library asset');
  });

  it('refuses a library-tier vendored entry without needing the library', async () => {
    const entry = { ...owned('art/item.txt', hash('fixture')), id: 't1:pack/item@1' };
    const result = await build(writeGame(entry));
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('library asset');

    const duplicate = hash('shared');
    const libraryEntry = {
      ...owned('library/item.txt', hash('library')),
      id: 't1:pack/item@1',
      source: 'library' as const,
      files: [{ path: 'library/companion.txt', sha256: duplicate }],
    };
    const gameEntry = owned('art/item.txt', hash('fixture'));
    gameEntry.files = [{ path: 'art/companion.txt', sha256: duplicate }];
    const cwd = writeGame(gameEntry);
    writeFileSync(
      join(cwd, 'assets.lock.json'),
      JSON.stringify({ version: 1, family: 'any', pov: 'side', assets: [libraryEntry, gameEntry] }),
    );
    const sameAsLibrary = await build(cwd);
    expect(sameAsLibrary.code).toBe(1);
    expect(sameAsLibrary.err.join('\n')).toContain('matches a library asset');
  });
});

describe('game-owned vendored size and source checks', () => {
  it('refuses an individual vendored file over 25 MiB before processing it', async () => {
    const result = await build(writeGame(owned('art/item.txt', hash('fixture')), 25 * MIB + 1));
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('25 MiB');
    const boundary = await build(writeGame(owned('art/item.txt', hash('fixture')), 25 * MIB));
    expect(boundary.err.join('\n')).not.toContain('25 MiB');
  });

  it('counts companion files in the 64 MiB game snapshot limit', async () => {
    const entry = owned('art/item.txt', hash('fixture'));
    entry.files = [
      { path: 'art/a.txt', sha256: hash('a') },
      { path: 'art/b.txt', sha256: hash('b') },
    ];
    const cwd = writeGame(entry, 22 * MIB);
    for (const file of entry.files) {
      const path = join(cwd, file.path);
      writeFileSync(path, 'fixture');
      truncateSync(path, 22 * MIB);
    }
    const result = await build(cwd);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('64 MiB');
    for (const file of entry.files) truncateSync(join(cwd, file.path), 21 * MIB);
    const boundary = await build(cwd);
    expect(boundary.err.join('\n')).not.toContain('64 MiB');
  });

  it('refuses symlinked companion files before reading them', async () => {
    const entry = owned('art/item.txt', hash('fixture'));
    entry.files = [{ path: 'art/companion.txt', sha256: hash('fixture') }];
    const cwd = writeGame(entry);
    symlinkSync('item.txt', join(cwd, 'art/companion.txt'));
    const result = await build(cwd);
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('symbolic link');
  });

  it('uses a committed snapshot when the configured library is unavailable', async () => {
    const cwd = writeGame(owned('art/item.woff2', hash('fixture')));
    const result = await build(cwd, join(tempDir('gm-policy-library-'), 'missing'));
    expect(result.code, result.err.join('\n')).toBe(0);
  });

  it('builds game-owned bytes from the repo and refuses a matching library file', async () => {
    const entry = owned('art/item.woff2', hash('fixture'));
    const cwd = writeGame(entry);
    const root = tempDir('gm-policy-library-');
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
    addPack(root, 'pack', '1', 'item.woff2', 'fixture');
    const manifest = join(root, 'packs/pack/1/hash-manifest.txt');
    const duplicate = await build(cwd, root);
    expect(duplicate.code).toBe(1);
    expect(duplicate.err.join('\n')).toContain('matches a library asset');

    entry.files = [{ path: 'art/companion.woff2', sha256: entry.sha256 }];
    writeFileSync(join(cwd, entry.files[0]!.path), 'fixture');
    writeFileSync(
      join(cwd, 'assets.lock.json'),
      JSON.stringify({ version: 1, family: 'any', pov: 'side', assets: [entry] }),
    );
    expect((await build(cwd, root)).err).toHaveLength(1);

    writeFileSync(manifest, `${hash('other')}  5  item.woff2\n`);
    writeFileSync(join(root, 'packs/pack/1/extracted/item.woff2'), 'other');
    const built = await build(cwd, root);
    expect(built.code).toBe(0);
    expect(readFileSync(join(cwd, 'public/a', `${entry.sha256}.woff2`), 'utf8')).toBe('fixture');
  });
});
