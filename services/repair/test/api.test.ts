import { describe, expect, it, vi } from 'vitest';

import { createRepairApi } from '../src/api.js';

describe('repair API client', () => {
  it('ignores a legacy claim URL and fetches by report ID from the configured API', async () => {
    const request = vi.fn<typeof fetch>();
    request.mockResolvedValueOnce(
      Response.json({
        reportId: 'r_10000000-0000-4000-8000-000000000001',
        gameId: 'g_10000000-0000-4000-8000-000000000001',
        buildHash: 'a'.repeat(64),
        route: 'game_repair',
        bundleUrl: 'https://untrusted.example/secret',
      }),
    );
    request.mockResolvedValueOnce(new Response('bundle'));
    const api = createRepairApi({
      baseUrl: 'http://127.0.0.1:4300',
      token: 'private-token',
      wallClockMinutes: 10,
      fetch: request,
    });
    const claim = await api.claim();
    expect(claim).not.toHaveProperty('bundleUrl');
    await api.fetchBundle(claim!.reportId, AbortSignal.timeout(1000));
    expect(String(request.mock.calls[1]![0])).toBe(
      `http://127.0.0.1:4300/api/v1/reports/triage/${claim!.reportId}/bundle`,
    );
  });
  it('puts a wall-clock deadline on every request', async () => {
    const request = vi.fn(async () => Response.json({ report: null }));
    const api = createRepairApi({
      baseUrl: 'http://127.0.0.1:4300',
      token: 'private-token',
      wallClockMinutes: 10,
      fetch: request,
      now: () => new Date('2026-11-01T18:00:00.000Z'),
    });

    await expect(api.claim()).resolves.toBeNull();
    expect(request).toHaveBeenCalledWith(
      'http://127.0.0.1:4300/api/v1/reports/triage/claim',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    const signal = AbortSignal.timeout(1000);
    await api.fetchBundle('r_test', signal);
    expect(request).toHaveBeenCalledWith('http://127.0.0.1:4300/api/v1/reports/triage/r_test/bundle', {
      headers: { authorization: 'Bearer private-token', 'x-ogm-service': 'repair' },
      signal,
    });
  });
});
