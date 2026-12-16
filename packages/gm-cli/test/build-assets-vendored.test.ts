import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { LockEntry } from '@ogm/contracts';

import { preparedLibrary } from './assets-fixture.js';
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
  return gm(['build', 'assets', '--strict', '--no-cache'], {
    cwd,
    env: root === undefined ? {} : { OGM_ASSETS_ROOT: root },
  });
}

describe('game-owned vendored build policy', () => {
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
    mkdirSync(join(root, 'packs/pack/1'), { recursive: true });
    writeFileSync(join(root, 'packs/pack/1/hash-manifest.txt'), `unreadable line\n${duplicate}  12  item.txt\n`);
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

  it('refuses a vendored build when the configured library cannot be read', async () => {
    const cwd = writeGame(owned('art/item.txt', hash('fixture')));
    const result = await build(cwd, join(tempDir('gm-policy-library-'), 'missing'));
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('asset library');
  });

  it('builds game-owned bytes from the repo and refuses a matching library file', async () => {
    const entry = owned('art/item.woff2', hash('fixture'));
    const cwd = writeGame(entry);
    const root = tempDir('gm-policy-library-');
    const directory = join(root, 'packs/pack/1');
    mkdirSync(directory, { recursive: true });
    const manifest = join(directory, 'hash-manifest.txt');
    writeFileSync(manifest, `${entry.sha256}  7  item.woff2\n`);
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

    writeFileSync(manifest, `${hash('other')}  5  other.woff2\n`);
    const built = await build(cwd, root);
    expect(built.code).toBe(0);
    expect(readFileSync(join(cwd, 'public/a', `${entry.sha256}.woff2`), 'utf8')).toBe('fixture');
  });
});
