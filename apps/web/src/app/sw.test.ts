import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';

import { describe, expect, it, vi } from 'vitest';

const worker = readFileSync(resolve(process.cwd(), 'public/sw.js'), 'utf8');

describe('service worker shell', () => {
  it('keeps separate deploy and durable asset caches', () => {
    expect(worker).toContain("const BUILD = '__BUILD__'");
    expect(worker).toContain("CACHE = 'ogm-' + BUILD");
    expect(worker).toContain("ASSETS = 'ogm-assets'");
  });

  it('preserves prototype caches while removing stale app caches', () => {
    expect(worker).toContain("key.startsWith('ogm-')");
    expect(worker).toContain("!key.startsWith('ogm-proto-')");
  });

  it('never handles API, auth, blob, or service-worker requests', () => {
    expect(worker).toContain("pathname.startsWith('/api/')");
    expect(worker).toContain("pathname.startsWith('/auth/')");
    expect(worker).toContain("pathname.startsWith('/blobs/')");
    expect(worker).toContain("pathname.endsWith('/sw.js')");
  });

  it('leaves an isolated play navigation to the network document loader', () => {
    const origin = 'https://app.example.test';
    const handlers = new Map<string, (event: unknown) => void>();
    runInNewContext(worker, {
      self: { addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler) },
      location: { origin },
      URL,
      fetch: vi.fn().mockResolvedValue(new Response('normal shell')),
    });
    const respondWith = vi.fn();
    const navigate = (path: string) =>
      handlers.get('fetch')!({ request: { method: 'GET', mode: 'navigate', url: origin + path }, respondWith });

    navigate('/g/game?wasmThreads=1');
    navigate('/_threaded/#target=%2Fg%2Fgame%3FwasmThreads%3D1');
    expect(respondWith).not.toHaveBeenCalled();
    navigate('/g/game/versions?wasmThreads=1');
    expect(respondWith).toHaveBeenCalledOnce();
  });

  it('keeps background asset refreshes alive until caching finishes', () => {
    expect(worker).toContain('event.waitUntil(network.catch');
  });

  it('leaves build marker requests on the network', () => {
    const handlers = new Map<string, (event: unknown) => void>();
    runInNewContext(worker, {
      URL,
      location: { origin: 'https://preview.example.test:8444' },
      self: { addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler) },
    });
    const respondWith = vi.fn();
    handlers.get('fetch')!({
      request: { method: 'GET', url: 'https://preview.example.test:8444/ogm-build.json' },
      respondWith,
    });
    expect(respondWith).not.toHaveBeenCalled();
  });

  it('uses a stable notification tag for retries of the same push', () => {
    const handlers = new Map<string, (event: unknown) => void>();
    const showNotification = vi.fn().mockResolvedValue(undefined);
    runInNewContext(worker, {
      self: {
        addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
        registration: { showNotification },
      },
    });
    handlers.get('push')!({
      data: { json: () => ({ id: 'n-1', title: 'Reviews are ready', url: '/all' }) },
      waitUntil: () => {},
    });
    expect(showNotification).toHaveBeenCalledWith(
      'Reviews are ready',
      expect.objectContaining({ tag: 'n-1', data: { url: '/all' } }),
    );
  });
});
