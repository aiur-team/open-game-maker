import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useCreateGame } from './useCreateGame';

beforeEach(() => {
  localStorage.setItem('ogm.repoVisibility', 'public');
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('useCreateGame', () => {
  it('uses the stored repository visibility', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'g_1' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useCreateGame());

    await act(async () => {
      await result.current({ genre: { picks: ['adventure'] }, vibe: { picks: ['cozy'] } });
    });

    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).not.toHaveProperty('allowAiGeneratedAssets');
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).toMatchObject({
      repoVisibility: 'public',
    });
  });

  it('creates only once when the talk step renders again', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'g_1' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useCreateGame());

    await act(async () => {
      await Promise.all([result.current({}), result.current({})]);
    });

    expect(fetch).toHaveBeenCalledOnce();
  });

  it('retries after a failed creation request', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'unavailable' }), { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'g_2' }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useCreateGame());

    await act(async () => {
      await expect(result.current({})).rejects.toThrow('api 503');
    });
    await act(async () => {
      await expect(result.current({})).resolves.toBe('g_2');
    });

    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('retries provisioning the existing game after a 502', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'repo_provisioning_failed', details: { gameId: 'g_1' } }), {
          status: 502,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'g_1' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useCreateGame());
    await act(async () => {
      await expect(result.current({})).rejects.toThrow('api 502');
    });
    await act(async () => {
      await expect(result.current({})).resolves.toBe('g_1');
    });
    expect(fetch.mock.calls[1]?.[0]).toBe('/api/v1/games/g_1/provision');
    expect(fetch.mock.calls[1]?.[1]?.method).toBe('POST');
  });

  it('updates the retained game title if choices change before a provisioning retry', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'repo_provisioning_failed', details: { gameId: 'g_1' } }), {
          status: 502,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockImplementation(
        async () =>
          new Response(JSON.stringify({ id: 'g_1' }), { status: 200, headers: { 'content-type': 'application/json' } }),
      );
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useCreateGame());
    await act(async () => {
      await expect(result.current({ vibe: { picks: ['cozy'] }, genre: { picks: ['adventure'] } })).rejects.toThrow();
    });
    await act(async () => {
      await result.current({ vibe: { picks: ['epic'] }, genre: { picks: ['racing'] } });
    });
    expect(fetch.mock.calls[2]?.[0]).toBe('/api/v1/games/g_1');
    expect(JSON.parse(fetch.mock.calls[2]![1]!.body as string)).toEqual({ title: 'Epic Racing', preserveSlug: true });
    await act(async () => {
      await result.current({ vibe: { picks: ['epic'] }, genre: { picks: ['puzzle'] } });
    });
    expect(JSON.parse(fetch.mock.calls[3]![1]!.body as string)).toEqual({ title: 'Epic Puzzle', preserveSlug: true });
  });

  it('updates the logo on the retained game if the creator changes their pick before retrying Finish', async () => {
    const fetch = vi.fn().mockImplementation(async () => Response.json({ id: 'g_1' }));
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useCreateGame());

    await act(async () => {
      await result.current({}, { title: 'Cozy Adventure', logo: { requestId: 'logos', index: 4 } });
      await result.current({}, { title: 'Cozy Adventure', logo: { requestId: 'logos', index: 4 } });
      await result.current({}, { title: 'Lantern Hollow', logo: { requestId: 'edited', index: 5 } });
    });

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenLastCalledWith('/api/v1/games/g_1', expect.objectContaining({ method: 'PATCH' }));
    expect(JSON.parse(fetch.mock.calls[1]![1]!.body as string)).toEqual({
      title: 'Lantern Hollow',
      preserveSlug: true,
      logo: { requestId: 'edited', index: 5 },
    });
  });

  it('updates the default logo with a new title even if the look is unchanged', async () => {
    const fetch = vi.fn().mockImplementation(async () => Response.json({ id: 'g_1' }));
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useCreateGame());
    const logo = { lookId: 'kenney-colormap' };

    await act(async () => {
      await result.current({}, { title: 'Cozy Adventure', logo });
      await result.current({}, { title: 'Lantern Hollow', logo });
    });

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenLastCalledWith('/api/v1/games/g_1', expect.objectContaining({ method: 'PATCH' }));
    expect(JSON.parse(fetch.mock.calls[1]![1]!.body as string)).toEqual({
      title: 'Lantern Hollow',
      preserveSlug: true,
      logo,
    });
  });
});
