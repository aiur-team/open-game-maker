import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { classifyGameRequest, retireCaches } from './game-cache.js';

const hash = 'a'.repeat(64);

describe('classifyGameRequest', () => {
  const origin = 'https://games.test';
  const standalone = `${origin}/g/a/b/index.html?standalone=1`;

  it('routes only versioned assets of the standalone client and shared blobs', () => {
    for (const path of ['/g/a/b/main.js', `/a/${hash}.glb`]) {
      expect(classifyGameRequest(new Request(`${origin}${path}`), origin, standalone).strategy).toBe('cache-first');
    }
    for (const path of ['/g/a/other/main.js', '/d/a/b/token/main.js', '/g/a/b/main.js?grant=fixture']) {
      expect(classifyGameRequest(new Request(`${origin}${path}`), origin, standalone).strategy).toBe('pass');
    }
  });

  it('uses the offline entry only for top-level navigations', () => {
    const request = new Request(standalone);
    vi.spyOn(request, 'mode', 'get').mockReturnValue('navigate');
    const destination = vi.spyOn(request, 'destination', 'get').mockReturnValue('iframe');

    expect(classifyGameRequest(request, origin).strategy).toBe('pass');
    destination.mockReturnValue('document');
    expect(classifyGameRequest(request, origin).strategy).toBe('network-first');
  });

  it.each([
    `/a/${hash}.glb`,
    '/g/a/b/index.html',
    '/g/a/b/main.js',
    '/g/a/b/assets/manifest.json',
    '/d/a/b/token/main.js',
  ] as const)('passes revocable artifact %s to the host', (path) => {
    expect(classifyGameRequest(new Request(`https://games.test${path}`), 'https://games.test')).toEqual({
      strategy: 'pass',
    });
  });

  it('never caches a revocable preview URL', () => {
    expect(classifyGameRequest(new Request('https://games.test/g/a/pv-123/index.html'), 'https://games.test')).toEqual({
      strategy: 'pass',
    });
    expect(classifyGameRequest(new Request('https://games.test/p/a/pv-123/index.html'), 'https://games.test')).toEqual({
      strategy: 'pass',
    });
  });

  it('passes unrelated, malformed, non-GET, and cross-origin requests through', () => {
    expect(classifyGameRequest(new Request('https://other.test/g/a/b/index.html'), 'https://games.test')).toEqual({
      strategy: 'pass',
    });
    expect(
      classifyGameRequest(new Request('https://games.test/g/a/b/index.html', { method: 'POST' }), 'https://games.test'),
    ).toEqual({ strategy: 'pass' });
    expect(classifyGameRequest(new Request('https://games.test/game-cache.js'), 'https://games.test')).toEqual({
      strategy: 'pass',
    });
    expect(
      classifyGameRequest(new Request(`https://games.test/a/${'a'.repeat(63)}.glb`), 'https://games.test'),
    ).toEqual({
      strategy: 'pass',
    });
  });
});

describe('offline pin messages', () => {
  let events: EventTarget;
  const remove = vi.fn().mockResolvedValue(true);
  const fetchEntry = vi.fn<typeof fetch>();

  beforeEach(async () => {
    events = new EventTarget();
    vi.stubGlobal('clients', {});
    vi.stubGlobal('addEventListener', events.addEventListener.bind(events));
    vi.stubGlobal('caches', {
      match: vi.fn().mockResolvedValue(undefined),
      delete: remove,
      open: vi.fn().mockResolvedValue({ put: vi.fn().mockResolvedValue(undefined) }),
    });
    vi.stubGlobal('fetch', fetchEntry);
    fetchEntry.mockResolvedValue(new Response('entry', { headers: { 'cache-control': 'public' } }));
    vi.resetModules();
    await import('./game-cache.js');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  async function sendCommand(type: 'gm:pin-game' | 'gm:unpin-game', frameType: 'top-level' | 'nested') {
    const postMessage = vi.fn();
    const waitUntil = vi.fn<(pending: Promise<unknown>) => void>();
    events.dispatchEvent(
      Object.assign(new Event('message'), {
        data: { type, assets: [] },
        source: { type: 'window', frameType, url: `${location.origin}/g/a/b/index.html?standalone=1` },
        ports: [{ postMessage }],
        waitUntil,
      }),
    );
    expect(waitUntil).toHaveBeenCalledOnce();
    await waitUntil.mock.calls[0]?.[0];
    return postMessage;
  }

  it.each(['gm:pin-game', 'gm:unpin-game'] as const)('rejects %s from an embedded export', async (type) => {
    const reply = await sendCommand(type, 'nested');

    expect(reply).toHaveBeenCalledExactlyOnceWith({ ok: false });
    expect(fetchEntry).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('allows a public response with commas in a quoted Cache-Control value', async () => {
    fetchEntry.mockResolvedValue(
      new Response('entry', { headers: { 'cache-control': 'public, example="sample, private, value"' } }),
    );

    const reply = await sendCommand('gm:pin-game', 'top-level');

    expect(reply).toHaveBeenCalledExactlyOnceWith({ ok: true });
  });
});

describe('cache lifecycle', () => {
  it('deletes only explicitly retired cache names and ignores storage failures', async () => {
    const deleted: string[] = [];
    const cacheStorage = {
      delete: vi.fn(async (name: string) => {
        deleted.push(name);
        if (name === 'gm-assets') throw new Error('storage unavailable');
        return true;
      }),
    } as unknown as CacheStorage;

    await retireCaches(cacheStorage);

    expect(deleted).toEqual(['gm-assets', 'gm-pages', 'gm-blobs-v1', 'gm-builds-v1']);
  });
});
