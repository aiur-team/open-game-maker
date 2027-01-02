import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { DatabaseSync } from 'node:sqlite';

import { describe, expect, it, vi } from 'vitest';

import { keptBuildObjects } from '../src/cli.js';
import {
  buildRefKey,
  FRAME_FILE,
  frameObjects,
  FsCdnTarget,
  publishBuildObjects,
  publishFrameObjects,
  updateReport,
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
  it('names the runtime and entry by their hashes, and the entry pins the runtime by its hash', () => {
    const { runtime, entry } = frameObjects(RUNTIME);
    expect(runtime.key).toBe(`${sha(runtime.bytes)}.js`);
    expect(entry.key).toBe(`${sha(entry.bytes)}.html`);
    expect(entry.bytes.toString()).toContain(`!== '${sha(runtime.bytes)}'`);
    // The proof travels in the fragment, never in a request.
    expect(entry.bytes.toString()).toContain('location.hash');
    expect(frameObjects(RUNTIME).entry.key).toBe(entry.key);
    expect(frameObjects('var OGMFrameRuntime = 1;').entry.key).not.toBe(entry.key);
  });

  it('tells the app at once that a start failed', async () => {
    const page = /<script>([\s\S]*)<\/script>/u.exec(frameObjects(RUNTIME).entry.bytes.toString())![1]!;
    const parent = { postMessage: vi.fn() };
    const listeners: Record<string, (event: unknown) => void> = {};
    const window = {
      parent,
      addEventListener: (type: string, listener: (event: unknown) => void) => (listeners[type] = listener),
      removeEventListener: vi.fn(),
    };
    const origin = 'https://app.example.test';
    const location = { hash: `#proof=${'c'.repeat(32)}&origin=${origin}`, pathname: '/g/g1/b1/index.html', search: '' };
    const document = { currentScript: { remove: vi.fn() } };
    runInNewContext(page, { window, location, document, history: { replaceState: vi.fn() }, URLSearchParams });
    const port = { postMessage: vi.fn(), close: vi.fn(), onmessage: (event: unknown) => void event };
    listeners.message!({ isTrusted: true, source: parent, origin, data: { type: 'ogm.asset.init' }, ports: [port] });
    port.onmessage({ data: { id: 'runtime', status: 503 } });
    expect(parent.postMessage.mock.calls).toEqual([[{ type: 'ogm.asset.failed' }, origin]]);
    expect(port.close).toHaveBeenCalledOnce();
  });

  it('uploads all a frame may ask for, lists it by path, and GC keeps it with the build', async () => {
    const dir = await scratch();
    const build = join(dir, 'games', 'g1', 'b1');
    const code = { 'index.html': '<html>', 'assets/café one.js': 'code', 'assets/plain.bin': 'data' };
    const [hero] = await writeBuild(build, { asset: ['hero'], code });
    const store = new FsCdnTarget(join(dir, 'cdn'));

    const ref = await publish(store, build);

    const stored = async (key: string) => (await readFile(join(dir, 'cdn', key))).toString();
    const { entry } = frameObjects(RUNTIME);
    expect(ref.key).toBe(buildRefKey('g1', 'b1'));
    expect(JSON.parse(await stored(ref.key))).toEqual({
      version: 1,
      gameId: 'g1',
      buildId: 'b1',
      manifest: ref.manifest,
      files: ref.files,
      entry: entry.key,
    });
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
      '__ogm_frame_runtime.js': RUNTIME,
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
    expect(second.entry).not.toBe(first.entry);
    expect(await recorded()).toEqual(expect.arrayContaining([...before, second.files, second.entry]));
    // The same upload again changes nothing.
    const after = await recorded();
    await publish(store, build, 'b1', 'var OGMFrameRuntime = 2;');
    expect(new Set(await recorded())).toEqual(new Set(after));
  });

  it("does not let a game's own file take the name of another build's ref", async () => {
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
    await writeBuild(attacker, { code: { 'index.html': 'x', 'x.ref': forged } });
    const { files } = await publish(store, attacker, 'b2');

    expect(await readFile(join(dir, 'cdn', ref.key), 'utf8')).toBe(before);
    const list = JSON.parse(await readFile(join(dir, 'cdn', files), 'utf8')) as FrameList;
    expect(list.files['x.ref']!.key).toBe(`${sha(Buffer.from(forged))}.bin`);
  });

  it('writes the ref last, so a failed upload leaves the build unplayable instead of half there', async () => {
    const dir = await scratch();
    const build = join(dir, 'b1');
    await writeBuild(build, { code: { 'index.html': '<html>' } });
    const store = new FsCdnTarget(join(dir, 'cdn'));
    const put = store.put.bind(store);
    store.put = (key, bytes) => (key.endsWith('.html') ? Promise.reject(new Error('down')) : put(key, bytes));
    await expect(publish(store, build)).rejects.toMatchObject({ code: 'upload_failed' });
    expect(await store.head(buildRefKey('g1', 'b1'))).toBeNull();
  });
});

describe('what an update costs a device that has the version before (#4105)', () => {
  const versions = async (served: (path: string, id: string, text: string) => string) => {
    const dir = await scratch();
    const version = async (id: string, main: string) => {
      const root = join(dir, 'games', 'g1', id);
      await writeBuild(root, { asset: ['hero'], code: { 'index.html': main, 'assets/same.js': 'same' } });
      const frameFiles = (_game: string, build: string, texts: ReadonlyMap<string, Buffer>) =>
        [...texts].map(([path, bytes]) => ({ path, bytes: Buffer.from(served(path, build, bytes.toString())) }));
      return { root, build: { gameId: 'g1', buildId: id, runtimeSource: RUNTIME, frameFiles } };
    };
    return updateReport(await version('b1', 'one'), await version('b2', 'two'));
  };

  it('counts only the files that changed', async () => {
    const report = await versions((_path, _id, text) => text);
    // The page and the version's own list of files.
    expect(report).toMatchObject({ newFiles: 2, again: [] });
    expect(report.newBytes).toBeLessThan(report.bytes);
  });

  it('names a file that did not change and still has to be downloaded', async () => {
    const report = await versions((_path, id, text) => `${id} ${text}`);
    expect(report.again).toEqual(['assets/same.js']);
  });
});
