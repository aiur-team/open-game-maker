import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { AssetsLock } from '@ogm/contracts';

import { resolveEntry } from '../src/resolve.js';
import { ORC, WALL, preparedLibrary, useOrc } from './assets-fixture.js';
import { gm, tempDir } from './helpers.js';

describe('library asset vendor policy', () => {
  it('refuses to vendor a locked library asset without changing the repo', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    expect((await useOrc(cwd, root)).code).toBe(0);
    const before = readFileSync(join(cwd, 'assets.lock.json'), 'utf8');
    const credits = readFileSync(join(cwd, 'CREDITS.md'), 'utf8');

    const result = await gm(['assets', 'vendor', ORC], { cwd, env: { OGM_ASSETS_ROOT: root } });

    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('library assets must be referenced');
    expect(readFileSync(join(cwd, 'assets.lock.json'), 'utf8')).toBe(before);
    expect(readFileSync(join(cwd, 'CREDITS.md'), 'utf8')).toBe(credits);
    expect(existsSync(join(cwd, 'assets'))).toBe(false);
  });

  it('refuses --vendor on use without changing an existing lock or credits', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    expect((await useOrc(cwd, root)).code).toBe(0);
    const before = readFileSync(join(cwd, 'assets.lock.json'), 'utf8');
    const credits = readFileSync(join(cwd, 'CREDITS.md'), 'utf8');

    const result = await gm(['assets', 'use', WALL, '--vendor'], { cwd, env: { OGM_ASSETS_ROOT: root } });

    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('library assets must be referenced');
    expect(readFileSync(join(cwd, 'assets.lock.json'), 'utf8')).toBe(before);
    expect(readFileSync(join(cwd, 'CREDITS.md'), 'utf8')).toBe(credits);
    expect(existsSync(join(cwd, 'assets'))).toBe(false);
  });

  it('refuses a mixed library and game-owned batch before writing either asset', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    const blobs = tempDir('gm-vendor-blobs-');
    expect((await useOrc(cwd, root)).code).toBe(0);
    const lockPath = join(cwd, 'assets.lock.json');
    const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as AssetsLock;
    const sha256 = createHash('sha256').update('owned').digest('hex');
    const id = 't3:fixture/art/owned';
    lock.assets.push({
      id,
      path: 'art/owned.bin',
      sha256,
      source: 'blob',
      license: 'CC0-1.0',
      rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
      credit: {
        pack: 'fixture',
        title: 'Fixture',
        licenseSource: 'Fixture',
        attribution: 'none required',
        source: { label: 'generated' },
      },
      added: '2026-12-15',
    });
    writeFileSync(lockPath, JSON.stringify(lock));
    const before = readFileSync(lockPath, 'utf8');
    mkdirSync(join(blobs, 'blobs/sha256'), { recursive: true });
    writeFileSync(join(blobs, 'blobs/sha256', sha256), 'owned');

    const result = await gm(['assets', 'vendor', id, ORC], {
      cwd,
      env: { OGM_ASSETS_ROOT: root, OGM_BLOB_ROOT: blobs },
    });

    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('library assets must be referenced');
    expect(readFileSync(lockPath, 'utf8')).toBe(before);
    expect(existsSync(join(cwd, 'assets'))).toBe(false);
  });
});

describe('known library copies', () => {
  it('refuses a game-owned id that matches library bytes before writing the copy', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    const blobs = tempDir('gm-vendor-blobs-');
    expect((await useOrc(cwd, root)).code).toBe(0);
    const lockPath = join(cwd, 'assets.lock.json');
    const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as AssetsLock;
    const library = lock.assets[0]!;
    const id = 't3:fixture/art/copied';
    lock.assets.push({ ...library, id, path: 'art/copied.glb', source: 'blob', files: [] });
    writeFileSync(lockPath, JSON.stringify(lock));
    mkdirSync(join(blobs, 'blobs/sha256'), { recursive: true });
    writeFileSync(join(blobs, 'blobs/sha256', library.sha256), 'orc-bytes');
    const before = readFileSync(lockPath, 'utf8');
    const result = await gm(['assets', 'vendor', id], { cwd, env: { OGM_BLOB_ROOT: blobs } });
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('library asset');
    expect(readFileSync(lockPath, 'utf8')).toBe(before);
    expect(existsSync(join(cwd, 'assets'))).toBe(false);
  });

  it('suggests references for missing library copies without recommending Atlas copies', async () => {
    const cwd = tempDir();
    expect((await useOrc(cwd, preparedLibrary())).code).toBe(0);
    const lock = JSON.parse(readFileSync(join(cwd, 'assets.lock.json'), 'utf8')) as AssetsLock;
    const entry = { ...lock.assets[0]!, path: 'assets/missing.glb', source: 'vendored' as const };
    const where = { cwd, assetsRoot: null, blobRoot: null };
    expect(await resolveEntry(entry, where)).toMatchObject({
      ok: false,
      fix: expect.stringContaining(`host reference (gm assets use ${ORC})`),
    });

    const id = 't1:angais-pixel-art-atlas/sprites/0@1.4m';
    expect(await resolveEntry({ ...entry, id }, where)).toMatchObject({
      ok: false,
      fix: expect.stringContaining('do not use Pixel Art Atlas rows'),
    });
    expect(await resolveEntry({ ...entry, id: 't3:fixture/art/item' }, where)).toMatchObject({
      ok: false,
      fix: 'restore game-owned file assets/missing.glb or update its sha256 in assets.lock.json',
    });
  });
});
