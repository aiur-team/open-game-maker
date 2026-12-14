import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError, api } from './client';

describe('API client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('returns a creator to strong sign-in when their agent proof expires', async () => {
    const assign = vi.fn();
    vi.stubGlobal('window', {
      location: { pathname: '/games', search: '?tab=build', hash: '#chat', assign },
      dispatchEvent: vi.fn(),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'fresh_sign_in_required' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    await expect(api('/me/commands', { reauthenticate: true })).rejects.toMatchObject({ status: 401 });
    expect(assign).toHaveBeenCalledWith('/signin?next=%2Fgames%3Ftab%3Dbuild%23chat&reauth=1');
  });

  it('sends the deployed build sha with API requests', async () => {
    const sha = 'a'.repeat(40);
    vi.stubEnv('VITE_WEB_BUILD_SHA', sha);
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetcher);
    await api('/session');
    expect(new Headers(fetcher.mock.calls[0]![1].headers).get('x-ogm-web-build')).toBe(sha);
    vi.stubEnv('VITE_WEB_BUILD_SHA', 'dev');
    await api('/session');
    expect(new Headers(fetcher.mock.calls[1]![1].headers).has('x-ogm-web-build')).toBe(false);
  });

  it('preserves structured error bodies', async () => {
    const body = { offers: [{ id: 'small' }] };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(body), {
          status: 402,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    await expect(api('/offers')).rejects.toMatchObject({
      status: 402,
      body,
    } satisfies Partial<ApiError>);
  });

  it('preserves the sign-in error when a shell rejects navigation', async () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', {
      dispatchEvent,
      location: {
        pathname: '/admin/users',
        search: '',
        hash: '',
        assign: () => {
          throw new Error('blocked');
        },
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'fresh_sign_in_required' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    await expect(api('/admin/users', { reauthenticate: true })).rejects.toMatchObject({
      status: 401,
      body: { error: 'fresh_sign_in_required' },
    });
    expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'ogm:fresh-sign-in-required' }));
  });

  it('does not navigate or dispatch sign-in events for background requests', async () => {
    const assign = vi.fn();
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { location: { pathname: '/all', search: '', hash: '', assign }, dispatchEvent });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'fresh_sign_in_required' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    await expect(api('/jobs?state=active')).rejects.toMatchObject({ status: 401 });
    expect(assign).not.toHaveBeenCalled();
    expect(dispatchEvent).not.toHaveBeenCalled();
  });

  it('returns undefined for an empty success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));

    await expect(api('/session', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('cancels an oversized response before buffering the remaining body', async () => {
    const cancel = vi.fn();
    let chunksRead = 0;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          chunksRead++;
          controller.enqueue(new TextEncoder().encode('0123456789'));
          if (chunksRead === 10) controller.close();
        },
        cancel,
      },
      { highWaterMark: 0 },
    );
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream)));
    await expect(api('/scene', { maxResponseBytes: 15 })).rejects.toThrow('response too large');
    expect(cancel).toHaveBeenCalledOnce();
    expect(chunksRead).toBe(2);
  });

  it('posts JSON with first-party credentials', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await api('/games', { method: 'POST', json: { name: 'Frog Run' } });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/games',
      expect.objectContaining({
        body: JSON.stringify({ name: 'Frog Run' }),
        credentials: 'include',
        headers: expect.any(Headers),
      }),
    );
    const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect((request.headers as Headers).get('content-type')).toBe('application/json');
  });

  it('rejects paths without a leading slash', async () => {
    await expect(api('games')).rejects.toThrow('start with /');
  });
});
