import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toCatalogAsset, type CatalogAsset, type CatalogIndex, type ResolvedCard } from '@ogm/asset-cards';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app/app.js';
import { catalogAssetRoutes } from '../src/catalog/assets.js';
import { generateWaveform, waveformCache, WAVEFORM_BUCKETS } from '../src/catalog/waveforms.js';
import { readIntakeWaveform } from '../src/catalog/intake-waveforms.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

const fixture = fileURLToPath(new URL('./fixtures/waveform-sample.wav', import.meta.url));
const available = ['ffmpeg', 'ffprobe'].every((name) => {
  try {
    execFileSync(name, ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
});

it.skipIf(!available)('generates bounded peaks from the known WAV (requires ffmpeg and ffprobe)', async () => {
  const peaks = await generateWaveform(fixture);
  expect(peaks).toHaveLength(WAVEFORM_BUCKETS);
  expect(peaks.every((value) => value >= 0 && value <= 1)).toBe(true);
  expect(peaks[25]).toBeGreaterThan(0.1);
  expect(peaks[175]!).toBeGreaterThan(peaks[25]! * 3);
});

async function library() {
  const root = await mkdtemp(join(tmpdir(), 'catalog-waveform-'));
  const path = join(root, 'packs', 'sample', '1', 'extracted', 'sound.wav');
  await mkdir(join(root, 'packs', 'sample', '1', 'extracted'), { recursive: true });
  await copyFile(fixture, path);
  const asset = {
    id: 't1:sample/sound@1',
    title: 'Sound',
    kind: 'sfx',
    pack: { id: 'sample', title: 'Sample', vendor: 'Sample' },
    rights: { uses: ['in-game'] },
    tags: [],
    usedIn: [],
    license: 'CC0',
    aiGenerated: false,
    style: null,
    clips: [],
    previews: { source: '/api/catalog/assets/t1%3Asample%2Fsound%401/media/source' },
  } as CatalogAsset;
  const catalog = {
    assets: [asset],
    packs: [],
    generation: 'test',
    recovered: new Map([
      [
        asset.id,
        {
          rights: { uses: ['in-game'] },
          sourcePath: 'packs/sample/1/extracted/sound.wav',
          previews: {},
        },
      ],
    ]),
  } as unknown as CatalogIndex;
  return { root, path, asset, catalog };
}

it.skipIf(!available)(
  'generates catalogue peaks for M4A audio with a trailing index',
  async () => {
    const { root, asset, catalog } = await library();
    try {
      const source = 'packs/sample/1/extracted/sound.m4a';
      const path = join(root, source);
      execFileSync(
        'ffmpeg',
        [
          '-nostdin',
          '-v',
          'error',
          '-filter_threads',
          '1',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:sample_rate=44100:duration=6',
          '-threads',
          '1',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          path,
        ],
        { timeout: 10_000 },
      );
      const bytes = await readFile(path);
      expect(bytes.indexOf('moov')).toBeGreaterThan(bytes.indexOf('mdat'));
      catalog.recovered.get(asset.id)!.sourcePath = source;
      const resolved = await realpath(path);
      const { size, mtimeMs, ctimeMs } = await stat(resolved);
      const legacyKey = createHash('sha256')
        .update(JSON.stringify([resolved, size, mtimeMs, ctimeMs, 1]))
        .digest('hex');
      const cacheDir = join(root, 'index/waveform-peaks-v1');
      await mkdir(cacheDir, { recursive: true });
      await writeFile(join(cacheDir, `${legacyKey}.json`), '[]');

      const sourceHash = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
      const card = {
        id: asset.id,
        title: asset.title,
        kind: 'audio',
        card_type: 'asset',
        source: { files: [{ path: 'sound.m4a', role: 'primary', sha256: sourceHash }] },
        resolved: { license: 'CC0', rights: { uses: ['in-game'], audience: 'public', redistribution: 'free' } },
      } as unknown as ResolvedCard;
      const audio = toCatalogAsset(card, 'sfx', asset.pack, undefined);
      catalog.assets = [audio];
      const intakeDir = join(root, 'packs/sample/derived/waveforms');
      await mkdir(intakeDir, { recursive: true });
      await writeFile(
        join(intakeDir, `${createHash('sha256').update(asset.id).digest('hex')}.json`),
        JSON.stringify({ sourceHash, size, mtimeMs, ctimeMs, peaks: [] }),
      );

      const cache = waveformCache(root);
      expect((await cache.describe(audio, catalog))?.peaks).toBeUndefined();
      const peaks = await cache.get(audio, catalog);
      expect(peaks).toHaveLength(WAVEFORM_BUCKETS);
      expect(peaks?.some((peak) => peak > 0.05)).toBe(true);
      expect((await waveformCache(root).describe(audio, catalog))?.peaks).toEqual(peaks);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  60_000,
);

it('shares decoding, persists it across cache instances, and invalidates changed files', async () => {
  const { root, path, asset, catalog } = await library();
  try {
    const generate = vi.fn(async () => Array(WAVEFORM_BUCKETS).fill(0.4) as number[]);
    const cache = waveformCache(root, generate);
    const [first, second] = await Promise.all([cache.get(asset, catalog), cache.get(asset, catalog)]);
    expect(first).toEqual(second);
    expect(generate).toHaveBeenCalledTimes(1);
    expect((await waveformCache(root, generate).describe(asset, catalog))?.peaks).toEqual(first);
    const before = await cache.describe(asset, catalog);
    await writeFile(path, 'replacement');
    expect((await cache.describe(asset, catalog))?.peaks).toBeUndefined();
    expect((await cache.describe(asset, catalog))?.revision).not.toBe(before?.revision);
    await cache.get(asset, catalog);
    expect(generate).toHaveBeenCalledTimes(2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('uses intake peaks only while the source identity and file facts match', async () => {
  const { root, path, asset: original, catalog } = await library();
  try {
    const sha = `sha256:${'a'.repeat(64)}`;
    const card = {
      id: original.id,
      title: original.title,
      kind: 'audio',
      subkind: 'sfx/other',
      card_type: 'asset',
      status: 'tagged',
      source: { files: [{ path: 'sound.wav', role: 'primary', sha256: sha }] },
      resolved: {
        license: 'CC0',
        rights: { uses: ['in-game'], audience: 'public', redistribution: 'free' },
        provenance: {},
      },
    } as unknown as ResolvedCard;
    const asset = toCatalogAsset(card, 'sfx', original.pack, undefined);
    catalog.assets = [asset];
    const info = await stat(path);
    const name = createHash('sha256').update(asset.id).digest('hex');
    const directory = join(root, 'packs/sample/derived/waveforms');
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, `${name}.json`),
      JSON.stringify({
        sourceHash: sha,
        size: info.size,
        mtimeMs: info.mtimeMs,
        ctimeMs: info.ctimeMs,
        peaks: Array(WAVEFORM_BUCKETS).fill(0.25),
      }),
    );
    const generate = vi.fn(async () => Array<number>(WAVEFORM_BUCKETS).fill(0.7));
    const cache = waveformCache(root, generate);
    expect((await cache.describe(asset, catalog))?.peaks?.[0]).toBe(0.25);
    expect(generate).not.toHaveBeenCalled();
    await writeFile(path, 'changed source');
    expect((await cache.get(asset, catalog))?.[0]).toBe(0.7);
    expect(generate).toHaveBeenCalledOnce();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('reads intake peaks for audio in the inspiration library', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inspiration-waveform-'));
  try {
    const source = join(root, 'inspiration/sample/1/extracted/sound.wav');
    await mkdir(join(source, '..'), { recursive: true });
    await copyFile(fixture, source);
    const sha = `sha256:${'a'.repeat(64)}`;
    const card = {
      id: 't1:sample/sound@1',
      title: 'Sound',
      kind: 'audio',
      card_type: 'asset',
      source: { files: [{ path: 'sound.wav', role: 'primary', sha256: sha }] },
      resolved: {
        license: 'CC0',
        rights: { uses: ['in-game'], audience: 'public', redistribution: 'free' },
        provenance: {},
      },
    } as unknown as ResolvedCard;
    const asset = toCatalogAsset(
      card,
      'sfx',
      { id: 'sample', title: 'Sample', vendor: 'Sample', storeUrl: null },
      undefined,
    );
    const info = await stat(source);
    const name = createHash('sha256').update(asset.id).digest('hex');
    const directory = join(root, 'inspiration/sample/derived/waveforms');
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, `${name}.json`),
      JSON.stringify({
        sourceHash: sha,
        size: info.size,
        mtimeMs: info.mtimeMs,
        ctimeMs: info.ctimeMs,
        peaks: Array(WAVEFORM_BUCKETS).fill(0.3),
      }),
    );
    expect((await readIntakeWaveform(root, asset, info, source))?.[0]).toBe(0.3);
    const catalog = {
      assets: [asset],
      packs: [],
      generation: 'inspiration',
      recovered: new Map([
        [
          asset.id,
          { rights: { uses: ['in-game'] }, sourcePath: 'inspiration/sample/1/extracted/sound.wav', previews: {} },
        ],
      ]),
    } as unknown as CatalogIndex;
    const generate = vi.fn(async () => Array<number>(WAVEFORM_BUCKETS).fill(0.9));
    expect((await waveformCache(root, generate).get(asset, catalog))?.[0]).toBe(0.3);
    expect(generate).not.toHaveBeenCalled();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

it.skipIf(!available)(
  'does not follow nested files when generating an inspiration waveform on demand (requires ffmpeg)',
  async () => {
    const { root, asset, catalog } = await library();
    try {
      const directory = join(root, 'inspiration/sample/1/extracted');
      await mkdir(directory, { recursive: true });
      await copyFile(fixture, join(directory, 'nested.wav'));
      await writeFile(join(directory, 'sound.wav'), "ffconcat version 1.0\nfile 'nested.wav'\nduration 1.0\n");
      catalog.recovered.get(asset.id)!.sourcePath = 'inspiration/sample/1/extracted/sound.wav';
      expect(await waveformCache(root).get(asset, catalog)).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  60_000,
);

it('retries transient decoder failures and refuses inaccessible source media', async () => {
  const { root, asset, catalog } = await library();
  const now = vi.spyOn(Date, 'now').mockReturnValue(0);
  try {
    const generate = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error('decoder unavailable'), { code: 1, stderr: 'Decoder (codec xyz) not found' }),
      )
      .mockResolvedValue(Array(WAVEFORM_BUCKETS).fill(0.7));
    const cache = waveformCache(root, generate);
    expect(await cache.get(asset, catalog)).toBeUndefined();
    expect(await cache.get(asset, catalog)).toBeUndefined();
    expect((await waveformCache(root, generate).describe(asset, catalog))?.peaks).toBeUndefined();
    expect(generate).toHaveBeenCalledTimes(1);
    now.mockReturnValue(60_001);
    expect(await cache.get(asset, catalog)).toEqual(Array(WAVEFORM_BUCKETS).fill(0.7));
    expect(generate).toHaveBeenCalledTimes(2);
    catalog.recovered.get(asset.id)!.rights.uses = [];
    expect(await cache.get(asset, catalog)).toEqual([]);
    expect((await cache.describe(asset, catalog))?.peaks).toBeUndefined();
  } finally {
    now.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
});

it('requires a user and serves cached peaks on the catalogue item', async () => {
  const { root, asset, catalog } = await library();
  try {
    const deps = makeDeps();
    installUsers(deps, [
      {
        kind: 'user',
        userId: 'wave',
        email: 'wave@example.test',
        displayName: 'Wave',
        platformRole: 'none',
        capability: 'creator',
      },
    ]);
    const cache = waveformCache(root, async () => Array(WAVEFORM_BUCKETS).fill(0.5));
    const app = createApp(deps);
    app.route(
      '/api/catalog',
      catalogAssetRoutes(async () => catalog, cache),
    );
    const item = `/api/catalog/assets/${encodeURIComponent(asset.id)}`;
    expect((await app.request(`${item}/waveform`)).status).toBe(401);
    const request = { headers: asUser('wave') };
    const initial = (await (await app.request(item, request)).json()) as { waveform: { url: string } };
    expect(initial.waveform.url).toMatch(new RegExp(`^${item}/waveform\\?v=[a-f0-9]{64}$`));
    expect(await (await app.request(`${item}/waveform`, request)).json()).toEqual({
      peaks: Array(WAVEFORM_BUCKETS).fill(0.5),
    });
    expect(await (await app.request(item, request)).json()).toMatchObject({
      waveform: { peaks: Array(WAVEFORM_BUCKETS).fill(0.5) },
    });
    expect(await (await app.request('/api/catalog/assets?kind=sfx', request)).json()).toMatchObject({
      assets: [{ id: asset.id, waveform: { peaks: Array(WAVEFORM_BUCKETS).fill(0.5) } }],
    });
    const describe = vi.spyOn(cache, 'describe');
    const bulk = await app.request('/api/catalog/browser', {
      method: 'POST',
      headers: { ...request.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ path: ['audio', 'sfx'], packs: ['sample'], results: true, includeWaveforms: false }),
    });
    expect(bulk.status).toBe(200);
    const selection = await bulk.json();
    expect(selection).toMatchObject({ generation: catalog.generation, assets: [{ id: asset.id }] });
    expect(selection.assets[0]).not.toHaveProperty('waveform');
    expect(describe).not.toHaveBeenCalled();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('returns a flat fallback for files over the decoding size limit', async () => {
  const { root, path } = await library();
  try {
    await truncate(path, 129 * 1024 * 1024);
    expect(await generateWaveform(path)).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('returns promptly while a slow waveform is generated and serves the completed result', async () => {
  const { root, asset, catalog } = await library();
  try {
    const decoded = Promise.withResolvers<number[]>();
    const cache = waveformCache(root, () => decoded.promise);
    const work = vi.spyOn(cache, 'get');
    const deps = makeDeps();
    installUsers(deps, [
      {
        kind: 'user',
        userId: 'wave',
        email: 'wave@example.test',
        displayName: 'Wave',
        platformRole: 'none',
        capability: 'creator',
      },
    ]);
    const app = createApp(deps);
    app.route(
      '/api/catalog',
      catalogAssetRoutes(async () => catalog, cache),
    );
    const url = `/api/catalog/assets/${encodeURIComponent(asset.id)}/waveform`;
    const pending = await app.request(url, { headers: asUser('wave') });
    expect(pending.status).toBe(202);
    expect(await pending.json()).toEqual({ pending: true });
    decoded.resolve(Array(WAVEFORM_BUCKETS).fill(0.6));
    const complete = await app.request(url, { headers: asUser('wave') });
    expect(await complete.json()).toEqual({ peaks: Array(WAVEFORM_BUCKETS).fill(0.6) });
    // That came from memory. The first request still writes its file, which must not meet the deleting of the folder.
    await work.mock.results[0]!.value;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('keeps an overloaded decoder retryable rather than caching a flat waveform', async () => {
  const { root, asset, catalog } = await library();
  try {
    const releases = new Map<string, (peaks: number[]) => void>();
    const cache = waveformCache(root, (path) => new Promise((resolve) => releases.set(basename(path), resolve)), 0);
    const assets: CatalogAsset[] = [];
    for (let index = 0; index < 3; index++) {
      const id = `sound-${index}`;
      const path = `packs/sample/1/extracted/${id}.wav`;
      await copyFile(fixture, join(root, path));
      const item = { ...asset, id };
      catalog.recovered.set(id, { ...catalog.recovered.get(asset.id)!, sourcePath: path });
      assets.push(item);
    }
    const first = cache.get(assets[0]!, catalog);
    const second = cache.get(assets[1]!, catalog);
    await vi.waitFor(() => expect(releases.size).toBe(2));
    expect(await cache.get(assets[2]!, catalog)).toBeUndefined();
    releases.get('sound-0.wav')!(Array(WAVEFORM_BUCKETS).fill(0.2));
    await first;
    const third = cache.get(assets[2]!, catalog);
    await vi.waitFor(() => expect(releases.size).toBe(3));
    releases.get('sound-1.wav')!(Array(WAVEFORM_BUCKETS).fill(0.3));
    releases.get('sound-2.wav')!(Array(WAVEFORM_BUCKETS).fill(0.4));
    await second;
    expect(await third).toEqual(Array(WAVEFORM_BUCKETS).fill(0.4));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.skipIf(!available)('caches a flat result for malformed audio (requires ffmpeg and ffprobe)', async () => {
  const { root, path, asset, catalog } = await library();
  try {
    await writeFile(path, 'this is not audio');
    const cache = waveformCache(root);
    expect(await cache.get(asset, catalog)).toEqual([]);
    expect(await cache.get(asset, catalog)).toEqual([]);
    expect((await waveformCache(root).describe(asset, catalog))?.peaks).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('backfill reports transient failures and unwritable cache results as deferred', async () => {
  const { backfillWaveforms } = await import('../src/catalog/waveform-backfill-core.js');
  const { root, catalog } = await library();
  try {
    const verifier = waveformCache(root);
    const failed = waveformCache(root, async () => {
      throw new Error('decoder unavailable');
    });
    expect(await backfillWaveforms(catalog, failed, verifier)).toEqual({
      completed: 0,
      flat: 0,
      skipped: 0,
      deferred: 1,
    });
    const generated = waveformCache(root, async () => Array(WAVEFORM_BUCKETS).fill(0.6));
    const cannotRead = {
      ...verifier,
      describe: vi.fn().mockResolvedValueOnce({ revision: 'available' }).mockResolvedValue(undefined),
    };
    expect(await backfillWaveforms(catalog, generated, cannotRead)).toEqual({
      completed: 0,
      flat: 0,
      skipped: 0,
      deferred: 1,
    });
    expect(await backfillWaveforms(catalog, generated, verifier)).toEqual({
      completed: 1,
      flat: 0,
      skipped: 0,
      deferred: 0,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('does not advertise an image clip as playable audio', async () => {
  const { root, asset, catalog } = await library();
  try {
    const image = 'previews/sample/clip.webp';
    await mkdir(join(root, 'previews/sample'), { recursive: true });
    await writeFile(join(root, image), 'preview image');
    asset.previews = { clip: '/api/catalog/assets/sound/media/clip' };
    catalog.recovered.set(asset.id, {
      ...catalog.recovered.get(asset.id)!,
      sourcePath: undefined,
      previews: { clip: image },
    });
    const deps = makeDeps();
    installUsers(deps, [
      {
        kind: 'user',
        userId: 'wave',
        email: 'wave@example.test',
        displayName: 'Wave',
        platformRole: 'none',
        capability: 'creator',
      },
    ]);
    const app = createApp(deps);
    app.route(
      '/api/catalog',
      catalogAssetRoutes(async () => catalog, waveformCache(root)),
    );
    const response = await app.request(`/api/catalog/assets/${encodeURIComponent(asset.id)}`, {
      headers: asUser('wave'),
    });
    const body = (await response.json()) as { waveform: { source?: string } };
    expect(body.waveform.source).toBeUndefined();
    const { backfillWaveforms } = await import('../src/catalog/waveform-backfill-core.js');
    expect(await backfillWaveforms(catalog, waveformCache(root), waveformCache(root))).toEqual({
      completed: 0,
      flat: 0,
      skipped: 1,
      deferred: 0,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
