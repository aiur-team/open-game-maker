import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AssetsLock } from '@ogm/contracts';

import { vendorPath } from '../src/commands/assets/vendor.js';
import { ORC, SYNTY, WALL, commitInventory, emptyLibrary } from './assets-fixture.js';
import { preparedLibrary, seedGameBlob, useOrc } from './assets-fixture.js';
import { gm, tempDir } from './helpers.js';

const copyFailure = vi.hoisted(() => ({ sourceSuffix: null as string | null }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    async copyFile(...args: Parameters<typeof actual.copyFile>) {
      if (copyFailure.sourceSuffix !== null && String(args[0]).endsWith(copyFailure.sourceSuffix)) {
        copyFailure.sourceSuffix = null;
        throw Object.assign(new Error('injected copy failure'), { code: 'EIO' });
      }
      return actual.copyFile(...args);
    },
  };
});

function lock(cwd: string): AssetsLock {
  return JSON.parse(readFileSync(join(cwd, 'assets.lock.json'), 'utf8')) as AssetsLock;
}

const vendor = async (cwd: string, blobs: string, id: string, root = emptyLibrary()) => {
  if (!existsSync(join(cwd, 'assets.inventory.json'))) await commitInventory(cwd, root);
  return gm(['assets', 'vendor', id], { cwd, env: { OGM_BLOB_ROOT: blobs, OGM_ASSETS_ROOT: root } });
};

describe('gm assets vendor', () => {
  afterEach(() => {
    copyFailure.sourceSuffix = null;
  });

  it('copies a game-owned blob and its companions into the repo and updates the lock', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    const blobs = tempDir('gm-vendor-blobs-');
    await gm(['assets', 'use', WALL, '--family', 'chunky-low-poly', '--pov', 'iso'], {
      cwd,
      env: { OGM_ASSETS_ROOT: root },
    });
    const id = seedGameBlob(cwd, root, blobs, WALL);

    const result = await vendor(cwd, blobs, id);

    expect(result).toEqual({ code: 0, out: [], err: [] });
    expect(readFileSync(join(cwd, 'assets/fixture/Models/GLB format/wall.glb'), 'utf8')).toBe('wall-bytes');
    expect(readFileSync(join(cwd, 'assets/fixture/Models/GLB format/Textures/colormap.png'), 'utf8')).toBe('map-bytes');
    expect(lock(cwd).assets[0]).toMatchObject({
      id,
      source: 'vendored',
      path: 'assets/fixture/Models/GLB format/wall.glb',
      files: [{ path: 'assets/fixture/Models/GLB format/Textures/colormap.png' }],
    });
  });

  it('leaves a mixed batch untouched when it contains a library asset', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    const blobs = tempDir('gm-vendor-blobs-');
    await useOrc(cwd, root);
    const id = seedGameBlob(cwd, root, blobs, ORC);
    await gm(['assets', 'use', SYNTY, '--exception', 'intentional contrast'], {
      cwd,
      env: { OGM_ASSETS_ROOT: root },
    });

    const result = await gm(['assets', 'vendor', id, SYNTY], { cwd, env: { OGM_BLOB_ROOT: blobs } });

    expect(result.code).toBe(2);
    expect(result.err).toEqual([expect.stringContaining('library assets must be referenced')]);
    expect(lock(cwd).assets).toEqual([
      expect.objectContaining({ id: SYNTY, source: 'library' }),
      expect.objectContaining({ id, source: 'blob' }),
    ]);
    expect(existsSync(join(cwd, 'assets'))).toBe(false);
  });

  it('names a mismatched locked asset and leaves its lock as a reference', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    const blobs = tempDir('gm-vendor-blobs-');
    await useOrc(cwd, root);
    const id = seedGameBlob(cwd, root, blobs, ORC);
    writeFileSync(join(blobs, 'blobs/sha256', lock(cwd).assets[0]!.sha256), 'changed');

    const result = await vendor(cwd, blobs, id);

    expect(result.code).toBe(2);
    expect(result.err).toEqual([expect.stringMatching(new RegExp(`^${id}  sha-mismatch  `, 'u'))]);
    expect(existsSync(join(cwd, 'assets'))).toBe(false);
    expect(lock(cwd).assets[0]).toMatchObject({ id, source: 'blob' });
  });

  it('refuses an assets symlink without creating directories through it', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    const blobs = tempDir('gm-vendor-blobs-');
    const outside = tempDir();
    await useOrc(cwd, root);
    const id = seedGameBlob(cwd, root, blobs, ORC);
    symlinkSync(outside, join(cwd, 'assets'));

    const result = await vendor(cwd, blobs, id);

    expect(result.code).toBe(2);
    expect(result.err).toEqual([expect.stringContaining(`${id}  unsafe-destination`)]);
    expect(existsSync(join(outside, 'fixture'))).toBe(false);
    expect(lock(cwd).assets[0]).toMatchObject({ id, source: 'blob' });
  });

  it('rejects a blob companion path that escapes its collection before creating a destination', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    await useOrc(cwd, root);
    const malicious = lock(cwd);
    const entry = malicious.assets[0]!;
    entry.source = 'blob';
    entry.files = [{ path: '../../outside.png', sha256: 'a'.repeat(64) }];
    expect(vendorPath(entry, entry.files[0]!.path)).toBeNull();
    writeFileSync(join(cwd, 'assets.lock.json'), `${JSON.stringify(malicious, null, 2)}\n`);

    await expect(gm(['assets', 'vendor', ORC], { cwd })).rejects.toThrow('assets.lock.json is invalid');

    expect(existsSync(join(cwd, 'outside.png'))).toBe(false);
    expect(existsSync(join(cwd, 'assets'))).toBe(false);
  });

  it('leaves final paths untouched when staging fails and remains retryable', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    const blobs = tempDir('gm-vendor-blobs-');
    await gm(['assets', 'use', WALL, '--family', 'chunky-low-poly', '--pov', 'iso'], {
      cwd,
      env: { OGM_ASSETS_ROOT: root },
    });
    const id = seedGameBlob(cwd, root, blobs, WALL);
    copyFailure.sourceSuffix = lock(cwd).assets[0]!.files![0]!.sha256;

    const inventory = emptyLibrary();
    await expect(vendor(cwd, blobs, id, inventory)).rejects.toThrow('injected copy failure');

    expect(existsSync(join(cwd, 'assets/fixture/Models/GLB format/wall.glb'))).toBe(false);
    expect(existsSync(join(cwd, 'assets/fixture/Models/GLB format/Textures/colormap.png'))).toBe(false);
    expect(lock(cwd).assets[0]).toMatchObject({ id, source: 'blob' });

    const retried = await vendor(cwd, blobs, id, inventory);
    expect(retried).toEqual({ code: 0, out: [], err: [] });
    expect(lock(cwd).assets[0]).toMatchObject({ id, source: 'vendored' });
  });
});
