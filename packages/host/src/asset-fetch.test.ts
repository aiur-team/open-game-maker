// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createHash, webcrypto } from 'node:crypto';
import { MessageChannel } from 'node:worker_threads';
import { cachePlanSchema, type CachePlan } from '@ogm/contracts/assets';
import { createAssetFetch } from './asset-fetch.js';
import { createAssetClient, type AssetRequestOptions, type AssetResult } from './asset-client.js';
import { serveAssetPort } from './asset-broker.js';

const root = 'https://games.example.test/r/game/build/';
const bytes = (text: string) => new TextEncoder().encode(text).buffer;
const result = (body: string, headers: Record<string, string> = {}): AssetResult => ({
  status: 200,
  headers,
  body: bytes(body),
});

const planPath = 'assets/cache-plan.json';
const planTotals = { boot: { bytes: 4, files: 1 }, ready: { bytes: 2, files: 1 }, stream: { bytes: 3, files: 1 } };
const cachePlan = {
  version: 1,
  gameId: 'game',
  buildId: 'build',
  built: '2026-12-14T00:00:00.000Z',
  sdkVersion: '0.0.0-core.482c34d902a8',
  tiers: ['desktop', 'mobile', 'low', 'mini'],
  entries: [
    { sha256: 'a'.repeat(64), url: 'boot.js', bytes: 4, kind: 'code', phase: 'boot', tiers: ['*'] },
    {
      sha256: 'b'.repeat(64),
      url: 'ready.bin',
      bytes: 2,
      kind: 'data',
      phase: 'ready',
      tiers: ['*'],
      ids: ['asset:ready'],
      assetPhasesByTier: { mobile: ['boot', 'lazy:title'] },
      extraEntryData: { keep: true },
    },
    { sha256: 'c'.repeat(64), url: 'stream.bin', bytes: 3, kind: 'data', phase: 'stream', tiers: ['*'] },
  ],
  totals: { desktop: planTotals, mobile: planTotals, low: planTotals, mini: planTotals },
  extraPlanData: { keep: true },
} satisfies CachePlan;
const planBody = JSON.stringify(cachePlan);
const planHeaders = { 'x-ogm-asset-content-type': 'application/json; charset=utf-8' };

it('skips old SDK warm-up reads and keeps cache plan lazy-group data usable', async () => {
  const request = vi.fn(async (path: string) => {
    if (path === planPath)
      return result(planBody, { ...planHeaders, 'content-length': String(bytes(planBody).byteLength) });
    if (path === 'assets/ready.bin') return result('go');
    if (path === 'assets/stream.bin') return result('end');
    throw new Error(`Unexpected read: ${path}`);
  });
  const fetch = createAssetFetch(root, 'game', 'build', { request });
  const response = await fetch(planPath);
  const raw = await response.clone().text();
  const plan = cachePlanSchema.parse(JSON.parse(raw));
  expect(response.url).toBe(`${root}${planPath}`);
  expect(response.clone().url).toBe(response.url);
  expect(response.headers.get('content-type')).toBe(planHeaders['x-ogm-asset-content-type']);
  const declaredLength = response.headers.get('content-length');
  if (declaredLength !== null) expect(Number(declaredLength)).toBe(bytes(raw).byteLength);

  // Old prepare() warms ready and stream entries. Boot entries remain available to loadGroup().
  const warmup = plan.entries.filter(({ phase }) => phase === 'ready' || phase === 'stream');
  await Promise.all(warmup.map(({ url }) => fetch(new URL(url, response.url))));
  expect(request).toHaveBeenCalledTimes(1);
  const totals = { boot: { bytes: 9, files: 3 }, ready: { bytes: 0, files: 0 }, stream: { bytes: 0, files: 0 } };
  expect(plan).toEqual({
    ...cachePlan,
    entries: cachePlan.entries.map((entry) => ({ ...entry, phase: 'boot' })),
    totals: { desktop: totals, mobile: totals, low: totals, mini: totals },
  });

  const group = plan.entries.filter((entry) => entry.assetPhasesByTier?.mobile?.includes('lazy:title'));
  expect(group.map((entry) => entry.ids)).toEqual([['asset:ready']]);
  const onDemand = await fetch(new URL(group[0]!.url, response.url));
  expect(await onDemand.text()).toBe('go');
  expect(request.mock.calls.map(([path]) => path)).toEqual([planPath, 'assets/ready.bin']);
});

it('projects only full eligible cache plan reads', async () => {
  const unsupportedPlan = JSON.stringify({ ...cachePlan, version: 2 });
  const request = vi
    .fn()
    .mockResolvedValueOnce(result(planBody, planHeaders))
    .mockResolvedValueOnce(result(planBody, planHeaders))
    .mockResolvedValueOnce(result('', { ...planHeaders, 'content-length': String(bytes(planBody).byteLength) }))
    .mockResolvedValueOnce(result(planBody, planHeaders))
    .mockResolvedValueOnce(result(planBody, planHeaders))
    .mockResolvedValueOnce(result(unsupportedPlan, planHeaders))
    .mockResolvedValueOnce({ ...result(planBody, planHeaders), status: 503 });
  const fetch = createAssetFetch(root, 'game', 'build', { request });
  vi.stubGlobal('crypto', webcrypto);
  try {
    expect(await (await fetch(planPath)).text()).not.toBe(planBody);
    expect(await (await fetch(planPath, { headers: { range: 'bytes=0-' } })).text()).toBe(planBody);
    const head = await fetch(planPath, { method: 'HEAD' });
    expect(head.headers.get('content-length')).toBe(String(bytes(planBody).byteLength));
    expect(await head.text()).toBe('');
    const integrity = `sha256-${createHash('sha256').update(planBody).digest('base64')}`;
    expect(await (await fetch(planPath, { integrity })).text()).toBe(planBody);
    expect(await (await fetch(`custom/${planPath}`)).text()).toBe(planBody);
    expect(await (await fetch(planPath)).text()).toBe(unsupportedPlan);
    expect((await fetch(planPath)).status).toBe(503);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('reads build and shared assets through the selected game channel', async () => {
  const request = vi.fn(async (path: string, options: AssetRequestOptions) => {
    expect(path).toBeTypeOf('string');
    expect(options.method).toBe('GET');
    return result('{"answer":42}', { 'x-ogm-asset-content-type': 'application/json; charset=utf-8' });
  });
  const fetch = createAssetFetch(root, 'game', 'build', { request });
  const response = await fetch('./data.json?version=1');
  expect(response.url).toBe(`${root}data.json?version=1`);
  expect(response.clone().url).toBe(`${root}data.json?version=1`);
  expect(response.clone().clone().url).toBe(`${root}data.json?version=1`);
  expect(await response.json()).toEqual({ answer: 42 });
  expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
  await fetch('https://games.example.test/g/game/build/assets/main.js');
  await fetch('https://games.example.test/a/hash.webp');
  expect(request.mock.calls.map(([path]) => path)).toEqual(['data.json', 'assets/main.js', 'a/hash.webp']);
});

it('forwards trusted transfer progress for a registered XHR signal', async () => {
  const progress = vi.fn();
  const controller = new AbortController();
  const callbacks = new WeakMap<AbortSignal, () => void>([[controller.signal, progress]]);
  const request = vi.fn(async (_path: string, options: AssetRequestOptions) => {
    options.onProgress?.();
    return result('ok');
  });
  const fetch = createAssetFetch(root, 'game', 'build', { request }, globalThis.fetch, callbacks);
  await fetch('file.bin', { signal: controller.signal });
  expect(progress).toHaveBeenCalledOnce();
});

it('ignores unsupported multipart ranges as the games host does', async () => {
  const request = vi.fn(async () => result('whole file'));
  const fetch = createAssetFetch(root, 'game', 'build', { request });
  const response = await fetch('./movie.mp4', { headers: { range: 'bytes=0-1,4-5' } });
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('whole file');
  expect(request).toHaveBeenCalledWith('movie.mp4', expect.not.objectContaining({ range: expect.anything() }));
});

it('refuses other same-origin builds and unsupported writes', async () => {
  const request = vi.fn(async () => result('secret'));
  const fetch = createAssetFetch(root, 'game', 'build', { request });
  expect((await fetch('https://games.example.test/g/other/build/secret')).status).toBe(404);
  expect((await fetch('./data.json', { method: 'POST' })).status).toBe(404);
  expect(request).not.toHaveBeenCalled();
});

it('preserves HEAD length even when the file is larger than the byte transfer limit', async () => {
  const request = vi.fn(async () =>
    result('', {
      'content-length': '1073741824',
      'x-ogm-asset-content-type': 'video/mp4',
      'accept-ranges': 'bytes',
    }),
  );
  const fetch = createAssetFetch(root, 'game', 'build', { request });
  const response = await fetch('./movie.mp4', { method: 'HEAD' });
  expect(response.status).toBe(200);
  expect(response.headers.get('content-length')).toBe('1073741824');
  expect(response.headers.get('content-type')).toBe('video/mp4');
  expect(response.headers.get('accept-ranges')).toBe('bytes');
  expect((await response.arrayBuffer()).byteLength).toBe(0);
  expect(request).toHaveBeenCalledWith('movie.mp4', expect.objectContaining({ method: 'HEAD' }));
});

it('forwards a video range and preserves 206 and 416 metadata', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({
      status: 206,
      headers: {
        'content-range': 'bytes 1-3/8',
        'content-length': '3',
        'accept-ranges': 'bytes',
        'x-ogm-asset-content-type': 'video/mp4',
      },
      body: bytes('art'),
    })
    .mockResolvedValueOnce({ status: 416, headers: { 'content-range': 'bytes */8' }, body: new ArrayBuffer(0) });
  const fetch = createAssetFetch(root, 'game', 'build', { request });
  const partial = await fetch('./movie.mp4', { headers: { Range: 'bytes=1-3' } });
  expect(partial.status).toBe(206);
  expect(partial.headers.get('content-range')).toBe('bytes 1-3/8');
  expect(partial.headers.get('content-type')).toBe('video/mp4');
  expect(await partial.text()).toBe('art');
  expect(request).toHaveBeenNthCalledWith(
    1,
    'movie.mp4',
    expect.objectContaining({ method: 'GET', range: 'bytes=1-3' }),
  );
  const invalid = await fetch('./movie.mp4', { headers: { Range: 'bytes=99-100' } });
  expect(invalid.status).toBe(416);
  expect(invalid.headers.get('content-range')).toBe('bytes */8');
});

it('preserves HTTP failures and rejects transport errors', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({ status: 404, headers: {}, body: new ArrayBuffer(0) })
    .mockResolvedValueOnce({ status: 503, headers: { 'retry-after': '2' }, body: new ArrayBuffer(0) })
    .mockRejectedValueOnce(new Error('Channel closed'));
  const fetch = createAssetFetch(root, 'game', 'build', { request });
  const missing = await fetch('./missing.json');
  expect(missing.status).toBe(404);
  expect(missing.clone().url).toBe(`${root}missing.json`);
  const temporary = await fetch('./temporary.json');
  expect(temporary.status).toBe(503);
  expect(temporary.headers.get('retry-after')).toBe('2');
  await expect(fetch('./network.json')).rejects.toThrow('Channel closed');
});

it('enforces request integrity on returned bytes', async () => {
  vi.stubGlobal('crypto', webcrypto);
  try {
    const fetch = createAssetFetch(root, 'game', 'build', { request: async () => result('expected') });
    const integrity = `sha256-${createHash('sha256').update('expected').digest('base64')}`;
    expect(await (await fetch('./file.wasm', { integrity })).text()).toBe('expected');
    await expect(
      fetch('./file.wasm', { integrity: 'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' }),
    ).rejects.toThrow('integrity mismatch');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('passes blob and data URLs to the browser even when a blob has the games origin', async () => {
  const other = vi.fn(async () => new Response('local')) as unknown as typeof fetch;
  const request = vi.fn(async () => result('unexpected'));
  const fetch = createAssetFetch(root, 'game', 'build', { request }, other);
  expect(await (await fetch('blob:https://games.example.test/123')).text()).toBe('local');
  expect(await (await fetch('data:text/plain,hello')).text()).toBe('local');
  expect(other).toHaveBeenCalledTimes(2);
  expect(request).not.toHaveBeenCalled();
});

it('passes the request signal to the asset channel', async () => {
  let channelSignal: AbortSignal | undefined;
  const request = vi.fn((_path: string, options: AssetRequestOptions) => {
    channelSignal = options.signal;
    return new Promise<AssetResult>(() => undefined);
  });
  const fetch = createAssetFetch(root, 'game', 'build', { request });
  const controller = new AbortController();
  const pending = fetch('./large.glb', { signal: controller.signal });
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(channelSignal?.aborted).toBe(true);
});

it('carries HEAD and range results through the actual broker and client', async () => {
  const upstream = vi.fn(async (_url: RequestInfo | URL, init: RequestInit) => {
    const headers = new Headers({
      'x-ogm-asset-content-type': 'video/mp4',
      'accept-ranges': 'bytes',
    });
    if (init.method === 'HEAD') {
      headers.set('content-length', '1073741824');
      return new Response(null, { headers });
    }
    const range = new Headers(init.headers).get('range');
    if (!range) return new Response('whole', { headers });
    if (range === 'bytes=99-100') {
      headers.set('content-range', 'bytes */8');
      return new Response(null, { status: 416, headers });
    }
    headers.set('content-range', 'bytes 1-3/8');
    headers.set('content-length', '3');
    return new Response('art', { status: 206, headers });
  });
  vi.stubGlobal('fetch', upstream);
  const channel = new MessageChannel();
  const stop = serveAssetPort(channel.port1 as unknown as MessagePort, 'game', 'build');
  const client = createAssetClient(channel.port2 as unknown as MessagePort);
  try {
    const fetch = createAssetFetch(root, 'game', 'build', client);
    const head = await fetch('./movie.mp4', { method: 'HEAD' });
    expect(head.headers.get('content-length')).toBe('1073741824');
    expect((await head.arrayBuffer()).byteLength).toBe(0);
    const partial = await fetch('./movie.mp4', { headers: { range: 'bytes=1-3' } });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-type')).toBe('video/mp4');
    expect(await partial.text()).toBe('art');
    const invalid = await fetch('./movie.mp4', { headers: { range: 'bytes=99-100' } });
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get('content-range')).toBe('bytes */8');
    const multipart = await fetch('./movie.mp4', { headers: { range: 'bytes=0-1,4-5' } });
    expect(multipart.status).toBe(200);
    expect(await multipart.text()).toBe('whole');
  } finally {
    client.close();
    stop();
    vi.unstubAllGlobals();
  }
});
