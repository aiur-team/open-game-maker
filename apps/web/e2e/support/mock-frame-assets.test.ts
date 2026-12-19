// @vitest-environment node
import type { Page } from '@playwright/test';
import { expect, it, vi } from 'vitest';
import { installFrameAssetApi } from './mock-game-api';

it('models frame registration and serves scoped fixture bytes without bearer URLs', async () => {
  let handler!: (route: unknown) => Promise<unknown>;
  const page = {
    route: vi.fn(async (_pattern: string, callback: typeof handler) => {
      handler = callback;
    }),
  };
  await installFrameAssetApi(page as unknown as Page);
  const call = async (url: string, method = 'GET') => {
    const fulfill = vi.fn();
    const fallback = vi.fn();
    const fetch = vi.fn(async () => ({
      status: () => 200,
      headers: () => ({ 'content-type': 'text/html' }),
      body: async () => Buffer.from('const origin = new URL(document.referrer).origin;'),
    }));
    await handler({ request: () => ({ url: () => url, method: () => method }), fulfill, fallback, fetch });
    return { fulfill, fallback, fetch };
  };
  const binding = await call('https://app.example.test/api/v1/artifacts/frame-bindings', 'POST');
  expect(JSON.parse(binding.fulfill.mock.calls[0]![0].body)).toMatchObject({ binding: `fixture.${'a'.repeat(43)}` });
  for (const path of ['bytes/game/build', 'preview-bytes/game/42/preview-build', 'live-bytes/game/42/generation']) {
    const file = await call(`https://app.example.test/api/v1/artifacts/${path}/index.html?frameObserver=2`);
    expect(file.fetch).toHaveBeenCalledOnce();
    expect(file.fetch.mock.calls[0]![0].url).not.toContain('grant');
    expect(file.fulfill.mock.calls[0]![0]).toMatchObject({
      status: 200,
      headers: { 'x-ogm-asset-content-type': 'text/html', 'x-ogm-transformed-integrity': 'identity' },
      body: 'const origin = "https://app.example.test";',
    });
  }
  const other = await call('https://app.example.test/api/v1/artifacts/unrelated');
  expect(other.fallback).toHaveBeenCalledOnce();
});

it.each(['Response has been disposed', 'Test ended.'])(
  'drops an asset request whose test ended mid-fetch: %s',
  async (message) => {
    let handler!: (route: unknown) => Promise<unknown>;
    const page = { route: async (_pattern: string, callback: typeof handler) => void (handler = callback) };
    await installFrameAssetApi(page as unknown as Page);
    const serve = (error: Error) => {
      const abort = vi.fn(async () => undefined);
      const request = () => ({
        url: () => 'https://app.example.test/api/v1/artifacts/bytes/g/b/a.js',
        method: () => 'GET',
      });
      const fetch = async () => ({ body: () => Promise.reject(error) });
      return { abort, done: handler({ request, fetch, abort }) };
    };
    const ended = serve(new Error(message));
    await ended.done;
    expect(ended.abort).toHaveBeenCalledOnce();
    await expect(serve(new Error('bridge failed')).done).rejects.toThrow('bridge failed');
  },
);
