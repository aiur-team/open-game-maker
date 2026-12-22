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
  type FrameList,
} from '../src/index.js';
import { scratch, sha, writeBuild } from './helpers.js';

const RUNTIME = 'var OGMFrameRuntime = {};';

/** Publishes a build the way the API does; `frameFiles` stands in for the games host's rewrites. */
async function publish(store: FsCdnTarget, build: string, buildId = 'b1', runtimeSource = RUNTIME) {
  const { manifest } = await publishBuildObjects(store, build);
  return publishFrameObjects(store, build, {
    gameId: 'g1',
    buildId,
    manifest,
    runtimeSource,
    frameFiles: (gameId, id, texts) => [
      { path: '__host.js', bytes: Buffer.from('host') },
      {
        path: 'index.html?frameObserver=2',
        bytes: Buffer.from(`${gameId}/${id} ${texts.get('index.html')!.toString()}`),
        integrity: 'proof',
      },
    ],
  });
}

describe('frame release objects (#3324)', () => {
  it('names the runtime and entry by their hashes, and the entry pins the runtime with SRI', () => {
    const { runtime, entry } = frameObjects(RUNTIME);
    expect(runtime.key).toBe(`${sha(runtime.bytes)}.runtime`);
    expect(entry.key).toBe(`${sha(entry.bytes)}.html`);
    const integrity = `sha256-${createHash('sha256').update(runtime.bytes).digest('base64')}`;
    expect(entry.bytes.toString()).toContain(`src="/frame-runtime/${sha(runtime.bytes)}.js" integrity="${integrity}"`);
    // The proof travels in the fragment, never in a request.
    expect(entry.bytes.toString()).toContain('location.hash');
    expect(frameObjects(RUNTIME).entry.key).toBe(entry.key);
    expect(frameObjects('var OGMFrameRuntime = 1;').entry.key).not.toBe(entry.key);
  });

  it('uploads all a frame may ask for, lists it by path, and GC keeps it with the build', async () => {
    const dir = await scratch();
    const build = join(dir, 'games', 'g1', 'b1');
    const code = { 'index.html': '<html>', 'assets/café one.js': 'code', 'assets/plain.bin': 'data' };
    const [hero] = await writeBuild(build, { asset: ['hero'], code });
    const store = new FsCdnTarget(join(dir, 'cdn'));

    const ref = await publish(store, build);

    const stored = async (key: string) => (await readFile(join(dir, 'cdn', key))).toString();
    const { runtime, entry } = frameObjects(RUNTIME);
    expect(ref.key).toBe(buildRefKey('g1', 'b1'));
    expect(JSON.parse(await stored(ref.key))).toEqual({
      version: 1,
      gameId: 'g1',
      buildId: 'b1',
      manifest: ref.manifest,
      files: ref.files,
      entry: entry.key,
      runtime: runtime.key,
    });
    expect(await store.head(runtime.key)).not.toBeNull();
    expect(await store.head(entry.key)).toEqual({ bytes: entry.bytes.length, sha256: sha(entry.bytes) });

    const { files } = JSON.parse(await stored(ref.files)) as FrameList;
    const answers = Object.fromEntries(
      await Promise.all(Object.entries(files).map(async ([path, file]) => [path, await stored(file.key)] as const)),
    );
    expect(answers).toEqual({
      'index.html': '<html>',
      'index.html?frameObserver=2': 'g1/b1 <html>',
      'assets/caf%C3%A9%20one.js': 'code',
      'assets/plain.bin': 'data',
      'assets/cache-plan.json': await readFile(join(build, 'assets/cache-plan.json'), 'utf8'),
      [`a/${hero!.sha256}.png`]: 'hero',
      '__host.js': 'host',
    });
    for (const [path, { key, bytes, integrity }] of Object.entries(files)) {
      expect([path, key.slice(0, 64), bytes]).toEqual([
        path,
        sha(Buffer.from(answers[path]!)),
        Buffer.byteLength(answers[path]!),
      ]);
      expect([path, integrity]).toEqual([path, path.includes('?') ? 'proof' : undefined]);
    }

    const db = new DatabaseSync(join(dir, 'ogm.sqlite3'));
    db.exec('CREATE TABLE builds (id TEXT, artifact TEXT, artifact_path TEXT, status TEXT, created_at TEXT)');
    db.prepare('INSERT INTO builds VALUES (?, ?, ?, ?, ?)').run('b1', 'present', build, 'tested', '2026-12-01');
    db.close();
    const { kept } = await keptBuildObjects(join(dir, 'ogm.sqlite3'), new Date('2026-12-20T00:00:00Z'));
    const stock = [];
    for await (const { key } of store.list()) stock.push(key);
    expect(new Set(kept.get('b1'))).toEqual(new Set(stock));
  });
});

describe('frame release objects of more than one upload (#3324)', () => {
  it('keeps what an earlier upload of the build stored, because frames may still be reading it', async () => {
    const dir = await scratch();
    const build = join(dir, 'b1');
    await writeBuild(build, { code: { 'index.html': '<html>' } });
    const store = new FsCdnTarget(join(dir, 'cdn'));
    const recorded = async () => (await readFile(join(build, FRAME_FILE), 'utf8')).trim().split('\n');
    const first = await publish(store, build);
    const before = await recorded();
    const second = await publish(store, build, 'b1', 'var OGMFrameRuntime = 2;');
    expect(second.key).toBe(first.key);
    expect(second.runtime).not.toBe(first.runtime);
    expect(await recorded()).toEqual(expect.arrayContaining([...before, second.runtime, second.entry]));
    // The same upload again changes nothing.
    const after = await recorded();
    await publish(store, build, 'b1', 'var OGMFrameRuntime = 2;');
    expect(new Set(await recorded())).toEqual(new Set(after));
  });

  it("does not let a game's own file take the name of another build's ref, or pass for the runtime", async () => {
    const dir = await scratch();
    const store = new FsCdnTarget(join(dir, 'cdn'));
    const victim = join(dir, 'victim');
    await writeBuild(victim, { code: { 'index.html': 'victim' } });
    const ref = await publish(store, victim);
    const before = await readFile(join(dir, 'cdn', ref.key), 'utf8');

    // A ref's name is the hash of this text, so a file with this content has the same hash.
    const attacker = join(dir, 'attacker');
    const forged = 'ogm-build-ref\ng1\nb1';
    expect(`${sha(Buffer.from(forged))}.ref`).toBe(ref.key);
    await writeBuild(attacker, { code: { 'index.html': 'x', 'x.ref': forged, 'x.runtime': 'mine' } });
    const { files } = await publish(store, attacker, 'b2');

    expect(await readFile(join(dir, 'cdn', ref.key), 'utf8')).toBe(before);
    expect(await store.head(`${sha(Buffer.from('mine'))}.runtime`)).toBeNull();
    const list = JSON.parse(await readFile(join(dir, 'cdn', files), 'utf8')) as FrameList;
    expect(list.files['x.ref']!.key).toBe(`${sha(Buffer.from(forged))}.bin`);
  });

  it('writes the ref last, so a failed upload leaves the build unplayable instead of half there', async () => {
    const dir = await scratch();
    const build = join(dir, 'b1');
    await writeBuild(build, { code: { 'index.html': '<html>' } });
    const store = new FsCdnTarget(join(dir, 'cdn'));
    const put = store.put.bind(store);
    store.put = (key, bytes) => (key.endsWith('.runtime') ? Promise.reject(new Error('down')) : put(key, bytes));
    await expect(publish(store, build)).rejects.toMatchObject({ code: 'upload_failed' });
    expect(await store.head(buildRefKey('g1', 'b1'))).toBeNull();
  });
});
