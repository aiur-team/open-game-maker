import { describe, expect, it, vi } from 'vitest';

import { fetchBuildJson, loadFactor } from '../src/qa-play-fetch.js';

describe('published build fetch', () => {
  it('retries a publish race until the build is served', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ title: 'Game' }), { status: 200 }));
    const sleep = vi.fn(async () => {});
    expect(
      await fetchBuildJson(new URL('https://games.example/g/game/build/manifest.json'), { fetcher, sleep }),
    ).toEqual({ value: { title: 'Game' } });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(1000);
  });

  it('reports the actual final HTTP status when retries fail', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
    const result = await fetchBuildJson(new URL('https://games.example/manifest.json'), {
      fetcher,
      sleep: async () => {},
    });
    expect(result.error).toContain('HTTP 503');
    expect(result.failure).toBe('host');
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it('reports a response body timeout as a timeout, not invalid JSON', async () => {
    const response = {
      ok: true,
      json: async () => {
        throw new DOMException('body timed out', 'TimeoutError');
      },
    } as Response;
    const result = await fetchBuildJson(new URL('https://games.example/manifest.json'), {
      fetcher: vi.fn<typeof fetch>().mockResolvedValue(response),
      sleep: async () => {},
    });
    expect(result.error).toContain('TimeoutError: body timed out');
    expect(result.error).not.toContain('invalid JSON');
    expect(result.failure).toBe('host');
  });

  it.each([
    { status: 408, failure: 'host' },
    { status: 425, failure: 'host' },
    { status: 429, failure: 'host' },
    { status: 500, failure: 'host' },
    { status: 404, failure: 'host' },
    { status: 401, failure: 'host' },
    { status: 403, failure: 'host' },
  ])('classifies HTTP $status as $failure after retries', async ({ status, failure }) => {
    const result = await fetchBuildJson(new URL('https://games.example/manifest.json'), {
      fetcher: vi.fn<typeof fetch>().mockImplementation(async () => new Response(null, { status })),
      sleep: async () => {},
    });
    expect(result.failure).toBe(failure);
    expect(result.error).toContain(`HTTP ${status}`);
  });

  it.each([
    { evidence: 'missing', failure: 'artifact' },
    { evidence: null, failure: 'host' },
  ])('requires proof of a missing scoped manifest ($evidence)', async ({ evidence, failure }) => {
    const url = new URL(`https://games.example/d/game/build/${'a'.repeat(43)}/manifest.json`);
    const headers = evidence ? { 'x-ogm-artifact-status': evidence } : undefined;
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 404, headers }));

    const result = await fetchBuildJson(url, { fetcher, sleep: async () => {}, scopedRelease: true });

    expect(result).toMatchObject({ failure, error: expect.stringContaining('HTTP 404') });
    expect(fetcher).toHaveBeenCalledWith(url, expect.objectContaining({ redirect: 'error' }));
  });

  it('classifies transport errors as host failures and invalid JSON as an artifact failure', async () => {
    const url = new URL('https://games.example/manifest.json');
    const network = await fetchBuildJson(url, {
      fetcher: vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed')),
      sleep: async () => {},
    });
    expect(network).toMatchObject({ failure: 'host', error: expect.stringContaining('fetch failed') });
    const invalid = await fetchBuildJson(url, {
      fetcher: vi.fn<typeof fetch>().mockImplementation(async () => new Response('{', { status: 200 })),
      sleep: async () => {},
    });
    expect(invalid).toMatchObject({ failure: 'artifact', error: expect.stringContaining('invalid JSON') });
  });

  it('scales busy-host time within a hard cap', () => {
    expect(loadFactor(2, 8)).toBe(1);
    expect(loadFactor(12, 8)).toBe(1.5);
    expect(loadFactor(80, 8)).toBe(2);
  });
});
