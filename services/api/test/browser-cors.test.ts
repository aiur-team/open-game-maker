import { expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { resourceOrigin } from '../src/app/browser-origins.js';
import type { AppDeps } from '../src/app/types.js';

const apiOrigin = 'https://api.example.test';
const appOrigin = 'https://app.example.test';
const previewOrigin = 'https://preview.example.invalid';
const path = '/api/v1/cors-fixture';

function corsDeps() {
  return {
    config: { appOrigin, publicApiOrigin: apiOrigin, previewOrigins: [previewOrigin] },
    registry: { principalResolvers: [] },
    log: vi.fn(),
  } as unknown as AppDeps;
}

it('answers the app preflight before session lookup and exposes credentialed response headers', async () => {
  const deps = corsDeps();
  const principal = vi.fn(async () => null);
  deps.registry.principalResolvers.push(principal);
  const app = createApp(deps).get(path, (c) => c.json({ ok: true }, 200, { 'X-OGM-User-Id': 'player' }));
  const headers = { origin: appOrigin, 'sec-fetch-site': 'same-site' };
  const preflight = await app.request(apiOrigin + path, {
    method: 'OPTIONS',
    headers: {
      ...headers,
      'access-control-request-method': 'PUT',
      'access-control-request-headers': 'content-encoding,idempotency-key,x-ogm-web-build,x-save-branch',
    },
  });
  expect(preflight.status).toBe(204);
  expect(principal).not.toHaveBeenCalled();
  expect(preflight.headers.get('access-control-allow-origin')).toBe(appOrigin);
  expect(preflight.headers.get('access-control-allow-credentials')).toBe('true');
  expect(preflight.headers.get('access-control-allow-headers')).toContain('content-encoding');
  expect(preflight.headers.get('access-control-allow-headers')).toContain('x-ogm-web-build');
  expect(preflight.headers.get('access-control-allow-headers')).toContain('x-save-branch');
  expect(preflight.headers.get('access-control-allow-headers')).toContain('idempotency-key');
  expect(preflight.headers.get('vary')).toContain('Origin');

  const response = await app.request(apiOrigin + path, { headers: { ...headers, cookie: 'session=owner' } });
  expect(response.headers.get('access-control-allow-origin')).toBe(appOrigin);
  expect(response.headers.get('access-control-allow-credentials')).toBe('true');
  expect(response.headers.get('access-control-expose-headers')).toContain('x-ogm-user-id');
  expect(response.headers.get('access-control-expose-headers')).toContain('x-save-revision');
  expect(response.headers.get('vary')).toContain('Origin');
  expect(principal).toHaveBeenCalledTimes(1);
  expect(await response.json()).toEqual({ ok: true });
});

it('refuses credentialed browser writes from an opaque frame or unlisted sibling', async () => {
  const deps = corsDeps();
  const write = vi.fn(() => new Response(null, { status: 204 }));
  const app = createApp(deps).post(path, write);
  for (const origin of ['null', 'https://unlisted.example.test', 'https://app.example.test.other.test']) {
    const headers = { origin, 'sec-fetch-site': 'same-site' };
    const preflight = await app.request(apiOrigin + path, {
      method: 'OPTIONS',
      headers: { ...headers, 'access-control-request-method': 'POST' },
    });
    const response = await app.request(apiOrigin + path, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded', cookie: 'session=owner' },
      body: 'name=changed',
    });
    for (const result of [preflight, response]) {
      expect(result.status).toBe(404);
      expect(result.headers.get('access-control-allow-origin')).toBeNull();
      expect(result.headers.get('access-control-allow-credentials')).toBeNull();
    }
  }
  expect(write).not.toHaveBeenCalled();
  expect((await app.request(apiOrigin + path, { method: 'POST', headers: { origin: appOrigin } })).status).toBe(204);
});

it('uses the direct origin for published byte links and the same-origin preview for proxied links', () => {
  const { config } = corsDeps();
  expect(resourceOrigin(config, new Request(`${apiOrigin}/api/v1/games`))).toBe(apiOrigin);
  expect(
    resourceOrigin(
      config,
      new Request('http://127.0.0.1/api/v1/games', {
        headers: { 'x-forwarded-host': new URL(previewOrigin).host },
      }),
    ),
  ).toBe(previewOrigin);
  expect(
    resourceOrigin(
      config,
      new Request('http://127.0.0.1/api/v1/games', {
        headers: { 'x-forwarded-host': 'unlisted.example.test' },
      }),
    ),
  ).toBe(appOrigin);
});
