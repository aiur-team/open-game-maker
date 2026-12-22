import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { CdnPublishError, FsCdnTarget, MANIFEST_FILE, publishBuildObjects, type CdnTarget } from '../src/index.js';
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
    expect((await readdir(join(dir, 'cdn'))).filter((name) => !name.startsWith('.')).length).toBe(5);
    // The manifest promotion fetches: content-addressed, one {path, sha256, size} per plan entry, key in the build.
    expect(result.manifest).toBe((await readFile(join(build, MANIFEST_FILE), 'utf8')).trim());
    const bytes = await readFile(join(dir, 'cdn', result.manifest));
    expect(`${sha(bytes)}.json`).toBe(result.manifest);
    expect(JSON.parse(bytes.toString()).entries).toContainEqual({
      path: 'js/main.js',
      sha256: sha(Buffer.from('run()')),
      size: 5,
      key: `${sha(Buffer.from('run()'))}.js`,
    });
  });

  it('refuses a plan entry whose file is missing even when the store already holds that hash (#3324)', async () => {
    const dir = await scratch();
    const build = join(dir, 'build');
    const entries = await writeBuild(build, { asset: ['own'] });
    const store = new FsCdnTarget(join(dir, 'cdn'));
    const foreign = Buffer.from('another game private art');
    await store.put(`${sha(foreign)}.png`, foreign);
    entries.push({ sha256: sha(foreign), url: 'x.png', bytes: foreign.length });
    await writeFile(join(build, 'assets', 'cache-plan.json'), JSON.stringify({ version: 1, entries }));
    await expect(publishBuildObjects(store, build)).rejects.toMatchObject({ code: 'object_file_missing' });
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
});

describe('publish refusals', () => {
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

  it('overwrites a stored copy with the wrong bytes instead of counting it present', async () => {
    const dir = await scratch();
    const build = join(dir, 'build');
    await writeBuild(build, { asset: ['hero'] });
    const store = new FsCdnTarget(join(dir, 'cdn'));
    const key = `${sha(Buffer.from('hero'))}.png`;
    await store.put(key, Buffer.from('torn'));

    expect(await publishBuildObjects(store, build)).toMatchObject({ uploaded: [key], present: [] });
    expect(await store.head(key)).toEqual({ bytes: 4, sha256: sha(Buffer.from('hero')) });
  });

  it.each([
    ['plan_path_invalid', { sha256: 'a'.repeat(64), url: 'x', bytes: 1, sourcePath: '../escape.js' }],
    ['plan_hash_invalid', { sha256: 'nope', url: 'x.js', bytes: 1 }],
  ])('refuses a plan entry that fails %s', async (code, entry) => {
    const dir = await scratch();
    await mkdir(join(dir, 'build', 'assets'), { recursive: true });
    await writeFile(join(dir, 'build', 'assets', 'cache-plan.json'), JSON.stringify({ entries: [entry] }));
    await expect(publishBuildObjects(new FsCdnTarget(join(dir, 'cdn')), join(dir, 'build'))).rejects.toMatchObject({
      code,
    });
  });

  it('refuses when HEAD finds nothing after the upload', async () => {
    const dir = await scratch();
    const build = join(dir, 'build');
    await writeBuild(build, { asset: ['hero'] });
    const store = new FsCdnTarget(join(dir, 'cdn'));
    store.put = () => Promise.resolve();

    await expect(publishBuildObjects(store, build)).rejects.toMatchObject({ code: 'head_missing' });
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

describe('publish request concurrency', () => {
  it('talks to the store a few requests at a time, since publish holds the artifact lock meanwhile', async () => {
    const dir = await scratch();
    const build = join(dir, 'build');
    await writeBuild(build, { asset: Array.from({ length: 20 }, (_, index) => `asset ${index}`) });
    const inner = new FsCdnTarget(join(dir, 'cdn'));
    let inFlight = 0;
    let peak = 0;
    const timed = async <T>(call: () => Promise<T>) => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      try {
        return await call();
      } finally {
        inFlight -= 1;
      }
    };
    const store: CdnTarget = {
      head: (key) => timed(() => inner.head(key)),
      put: (key, bytes) => timed(() => inner.put(key, bytes)),
      delete: (key) => inner.delete(key),
      list: () => inner.list(),
    };

    expect((await publishBuildObjects(store, build)).uploaded).toHaveLength(20);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(8);
  });
});
