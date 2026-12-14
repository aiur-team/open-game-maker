import { describe, expect, it, vi } from 'vitest';
import { serve } from '@hono/node-server';
import type { AddressInfo } from 'node:net';

import { publicFetch } from '../src/app/public-fetch.js';

describe('public API listener', () => {
  it('never forwards internal paths, including encoded variants, even with internal credentials', async () => {
    const upstream = vi.fn(() => new Response('private', { status: 200 }));
    const fetch = publicFetch(upstream);
    for (const path of [
      '/internal',
      '/internal/voice/instruct',
      '/%69nternal/voice',
      '/%2569nternal/voice',
      '//internal/voice',
      '/internal%2fvoice',
      '/api/v1/reports/triage/claim',
      '/api/v1/reports/%74riage/claim',
      '/blobs/daemon/sha256/anything',
    ]) {
      const response = await fetch(new Request(`http://localhost${path}`, { headers: { 'x-ogm-internal': 'secret' } }));
      expect(response.status, path).toBe(404);
    }
    expect(upstream).not.toHaveBeenCalled();
    expect((await fetch(new Request('http://localhost/api/v1/games'))).status).toBe(200);
    expect(upstream).toHaveBeenCalledOnce();
    expect((await fetch(new Request('http://localhost/api/v1/games/100%25'))).status).toBe(200);
  });

  it('rejects service and job credentials on the public listener', async () => {
    const upstream = vi.fn(() => new Response('ok'));
    const fetch = publicFetch(upstream, 'service-secret');
    for (const authorization of ['Bearer service-secret', 'Bearer gmj1.signed-token', 'Bearer ngc1.signed-token']) {
      expect((await fetch(new Request('http://localhost/api/v1/design', { headers: { authorization } }))).status).toBe(
        403,
      );
    }
    expect(
      (await fetch(new Request('http://localhost/api/v1/design', { headers: { 'x-ogm-internal': 'service-secret' } })))
        .status,
    ).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('exposes the public listener while preserving private loopback routes', async () => {
    const app = (request: Request) => new Response(new URL(request.url).pathname);
    const privateServer = serve({ fetch: app, hostname: '127.0.0.1', port: 0 });
    const publicServer = serve({ fetch: publicFetch(app), hostname: '127.0.0.1', port: 0 });
    try {
      await Promise.all([
        new Promise<void>((resolve) => privateServer.once('listening', resolve)),
        new Promise<void>((resolve) => publicServer.once('listening', resolve)),
      ]);
      const privateOrigin = `http://127.0.0.1:${(privateServer.address() as AddressInfo).port}`;
      const publicOrigin = `http://127.0.0.1:${(publicServer.address() as AddressInfo).port}`;
      const headers = { 'x-ogm-internal': 'secret' };
      expect((await fetch(`${privateOrigin}/internal/test`, { headers })).status).toBe(200);
      expect((await fetch(`${publicOrigin}/internal/test`, { headers })).status).toBe(404);
      expect((await fetch(`${publicOrigin}/api/v1/games`)).status).toBe(200);
    } finally {
      privateServer.close();
      publicServer.close();
    }
  });
});
