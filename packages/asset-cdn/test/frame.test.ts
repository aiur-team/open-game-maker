import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { describe, expect, it } from 'vitest';

import { keptBuildObjects } from '../src/cli.js';
import {
  buildRefKey,
  FRAME_FILE,
  frameObjects,
  FsCdnTarget,
  publishBuildObjects,
  publishFrameObjects,
} from '../src/index.js';
import { scratch, sha, writeBuild } from './helpers.js';

describe('frame release objects (#3324)', () => {
  it('names the runtime and entry by their hashes, and the entry pins the runtime with SRI', () => {
    const { runtime, entry } = frameObjects('var OGMFrameRuntime = {};');
    expect(runtime.key).toBe(`${sha(runtime.bytes)}.js`);
    expect(entry.key).toBe(`${sha(entry.bytes)}.html`);
    const integrity = `sha256-${createHash('sha256').update(runtime.bytes).digest('base64')}`;
    expect(entry.bytes.toString()).toContain(`src="${runtime.key}" integrity="${integrity}"`);
    // The app hears that the page is there before the browser starts on the runtime (#3767).
    expect(entry.bytes.toString()).toMatch(/\{type:'ogm\.frame\.page'\}.*id="ogm-frame-runtime"/u);
    // The proof travels in the fragment, never in a request.
    expect(entry.bytes.toString()).toContain('location.hash');
    expect(frameObjects('var OGMFrameRuntime = {};').entry.key).toBe(entry.key);
    expect(frameObjects('var OGMFrameRuntime = 1;').entry.key).not.toBe(entry.key);
  });

  it('uploads runtime, entry and the build ref, records them, and GC keeps them with the build', async () => {
    const dir = await scratch();
    const build = join(dir, 'games', 'g1', 'b1');
    await writeBuild(build, { asset: ['hero'], code: { 'index.html': '<html>' } });
    const store = new FsCdnTarget(join(dir, 'cdn'));
    const { manifest } = await publishBuildObjects(store, build);

    const ref = await publishFrameObjects(store, build, {
      gameId: 'g1',
      buildId: 'b1',
      manifest,
      public: false,
      runtimeSource: 'var OGMFrameRuntime = {};',
    });

    const { runtime, entry } = frameObjects('var OGMFrameRuntime = {};');
    expect(ref.key).toBe(buildRefKey('g1', 'b1'));
    expect(JSON.parse(await readFile(join(dir, 'cdn', ref.key), 'utf8'))).toEqual({
      version: 1,
      gameId: 'g1',
      buildId: 'b1',
      manifest,
      entry: entry.key,
      runtime: runtime.key,
      public: false,
    });
    expect(await store.head(entry.key)).toEqual({ bytes: entry.bytes.length, sha256: sha(entry.bytes) });
    expect(await store.head(runtime.key)).not.toBeNull();
    const recorded = (await readFile(join(build, FRAME_FILE), 'utf8')).trim().split('\n');
    expect(recorded).toEqual([ref.key, entry.key, runtime.key]);

    const db = new DatabaseSync(join(dir, 'ogm.sqlite3'));
    db.exec('CREATE TABLE builds (id TEXT, artifact TEXT, artifact_path TEXT, status TEXT, created_at TEXT)');
    db.prepare('INSERT INTO builds VALUES (?, ?, ?, ?, ?)').run('b1', 'present', build, 'tested', '2026-12-01');
    db.close();
    const { kept } = await keptBuildObjects(join(dir, 'ogm.sqlite3'), new Date('2026-12-20T00:00:00Z'));
    expect(kept.get('b1')).toEqual(expect.arrayContaining([manifest, ...recorded]));
  });

  it('writes a ref without entry or runtime when the runtime bundle is missing', async () => {
    const dir = await scratch();
    const build = join(dir, 'b2');
    await writeBuild(build, { asset: ['x'] });
    const store = new FsCdnTarget(join(dir, 'cdn'));
    const { manifest } = await publishBuildObjects(store, build);
    const ref = await publishFrameObjects(store, build, { gameId: 'g', buildId: 'b2', manifest, public: true });
    expect(ref.entry).toBeUndefined();
    expect(JSON.parse(await readFile(join(dir, 'cdn', ref.key), 'utf8')).public).toBe(true);
  });
});
