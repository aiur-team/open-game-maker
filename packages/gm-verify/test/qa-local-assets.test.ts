import { afterEach, expect, it, vi } from 'vitest';
import type { BrowserContext, Route } from 'playwright';
import { routeGameToLocal } from '../src/browser.js';

afterEach(() => vi.unstubAllGlobals());

it.each(['https://app.example', 'https://api.example'])(
  'routes authenticated byte requests on %s to the local build and preserves MIME and ranges',
  async (origin) => {
    const routes: { match: (url: URL) => boolean; handle: (route: Route) => Promise<void> }[] = [];
    const context = {
      route: vi.fn(async (match, handle) => routes.push({ match, handle })),
    } as unknown as BrowserContext;
    const fetchMock = vi.fn(
      async () =>
        new Response('bc', {
          status: 206,
          headers: { 'content-type': 'text/javascript', 'content-range': 'bytes 1-2/3', 'accept-ranges': 'bytes' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await routeGameToLocal(context, { url: 'https://app.example/g/game', localUrl: 'http://127.0.0.1:3000/dist/' });
    const url = new URL('/api/v1/artifacts/bytes/game/build/js/game.js', origin);
    const handler = routes.find((route) => route.match(url));
    expect(handler).toBeDefined();
    const fulfill = vi.fn();
    const fallback = vi.fn();
    const headers = { origin: 'https://app.example', 'x-ogm-artifact-request': '1' };
    const request = {
      method: () => 'GET',
      url: () => url.href,
      headers: () => ({ range: 'bytes=1-2' }),
      headerValue: async (name: keyof typeof headers) => headers[name],
    };
    await handler!.handle({
      request: () => request,
      fulfill,
      fallback,
    } as unknown as Route);
    expect(fetchMock).toHaveBeenCalledWith(
      new URL('http://127.0.0.1:3000/dist/js/game.js'),
      expect.objectContaining({ method: 'GET', headers: { range: 'bytes=1-2' }, redirect: 'manual' }),
    );
    expect(fulfill).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 206,
        headers: expect.objectContaining({
          'x-ogm-asset-content-type': 'text/javascript',
          'x-ogm-transformed-integrity': 'identity',
          'content-range': 'bytes 1-2/3',
        }),
        body: Buffer.from('bc'),
      }),
    );
    if (origin !== 'https://app.example') {
      expect(fulfill.mock.calls[0]?.[0].headers).toMatchObject({
        'access-control-allow-origin': 'https://app.example',
        'access-control-allow-credentials': 'true',
      });
      headers.origin = 'https://other.example';
      await handler!.handle({ request: () => request, fulfill, fallback } as unknown as Route);
      expect(fallback).toHaveBeenCalledOnce();
      expect(fulfill).toHaveBeenCalledOnce();
    }
  },
);
