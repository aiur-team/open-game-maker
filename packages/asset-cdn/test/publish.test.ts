import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { CdnPublishError, FsCdnTarget, publishBuildObjects, type CdnTarget } from '../src/index.js';
import { scratch, sha, writeBuild } from './helpers.js';

describe('publish upload and HEAD verification', () => {
  it('uploads only the hashes the store lacks, keyed <sha256>.<ext>, and verifies every referenced one', async () => {
    const dir = await scratch();
    const build = join(dir, 'build');
    await writeBuild(build, { asset: ['hero', 'tree'], code: { 'index.html': '<html>', 'js/main.js': 'run()' } });
    const store = new FsCdnTarget(join(dir, 'cdn'));
    await store.put(`${sha(Buffer.from('tree'))}.png`, Buffer.from('tree'));

    const result = await publishBuildObjects(store, build);

    expect(result.present).toEqual([`${sha(Buffer.from('tree'))}.png`]);
    expect(result.uploaded.sort()).toEqual(
      [
        `${sha(Buffer.from('hero'))}.png`,
        `${sha(Buffer.from('<html>'))}.html`,
        `${sha(Buffer.from('run()'))}.js`,
      ].sort(),
    );
    expect((await readdir(join(dir, 'cdn'))).length).toBe(4);
  });

  it('reads public-build assets from the shared _a folder and relative plan URLs from the build', async () => {
    const dir = await scratch();
    const build = join(dir, 'g', 'b');
    const shared = join(dir, '_a');
    await mkdir(shared, { recursive: true });
    await mkdir(join(build, 'assets'), { recursive: true });
    const asset = Buffer.from('shared sprite');
    const data = Buffer.from('{"level":1}');
    await writeFile(join(shared, `${sha(asset)}.webp`), asset);
    await writeFile(join(build, 'assets', 'level.json'), data);
    const entries = [
      { sha256: sha(asset), url: `/a/${sha(asset)}.webp`, bytes: asset.length },
      { sha256: sha(data), url: 'assets/level.json', bytes: data.length },
    ];
    await writeFile(join(build, 'assets', 'cache-plan.json'), JSON.stringify({ entries }));

    const result = await publishBuildObjects(new FsCdnTarget(join(dir, 'cdn')), build, shared);

    expect(result.uploaded.sort()).toEqual([`${sha(asset)}.webp`, `${sha(data)}.json`].sort());
  });

  it('refuses when an upload fails, before anything could go live', async () => {
    const dir = await scratch();
    const build = join(dir, 'build');
    await writeBuild(build, { asset: ['hero'] });
    const store = new FsCdnTarget(join(dir, 'cdn'));
    store.put = () => Promise.reject(new Error('network'));

    await expect(publishBuildObjects(store, build)).rejects.toMatchObject({ code: 'upload_failed' });
  });

  it('refuses when HEAD reports a different size or hash than the plan', async () => {
    const dir = await scratch();
    const build = join(dir, 'build');
    await writeBuild(build, { asset: ['hero'] });
    const inner = new FsCdnTarget(join(dir, 'cdn'));
    const corrupt: CdnTarget = {
      head: async (key) => {
        const head = await inner.head(key);
        return head && { ...head, sha256: '0'.repeat(64) };
      },
      put: (key, bytes) => inner.put(key, bytes),
      delete: (key) => inner.delete(key),
      list: () => inner.list(),
    };

    await expect(publishBuildObjects(corrupt, build)).rejects.toMatchObject({ code: 'head_mismatch' });
  });

  it('refuses a plan whose file no longer matches its hash', async () => {
    const dir = await scratch();
    const build = join(dir, 'build');
    const [entry] = await writeBuild(build, { code: { 'index.html': '<html>' } });
    await writeFile(join(build, entry!.sourcePath!), 'changed');

    const error = await publishBuildObjects(new FsCdnTarget(join(dir, 'cdn')), build).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CdnPublishError);
    expect((error as CdnPublishError).code).toBe('object_file_mismatch');
  });
});
