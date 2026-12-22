import { describe, expect, it, vi } from 'vitest';

import { AiurContractError, createAiurClient } from '../src/index.js';

const daemon = { baseUrl: 'http://127.0.0.1:4000', token: 'client-secret' };

const snapshot = {
  observed_at: '2026-11-28T06:00:00Z',
  account_selection: 'headroom',
  routes: [
    {
      position: 1,
      backend: 'codex',
      model: 'gpt-5.5',
      effort: 'high',
      source: 'agent.priority',
      accounts: [{ name: 'private-account', freshness: 'unknown' }],
      dispatch: { available: true, reason: null },
    },
    { position: 2, backend: 'claude', model: 'sonnet', effort: null, source: 'agent.priority' },
    { position: 3, backend: 'other', model: null, effort: null, source: 'agent.routing' },
  ],
};

describe('configured model routes', () => {
  it('reads ordered routes with the client token, preserving unknown models and effort', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(snapshot));
    const signal = new AbortController().signal;

    const result = await createAiurClient(daemon, fetchImpl).configuredModelRoutes(signal);

    expect(result).toEqual({
      observed_at: snapshot.observed_at,
      routes: [
        {
          position: 1,
          backend: 'codex',
          model: 'gpt-5.5',
          effort: 'high',
          source: 'agent.priority',
          accounts: [{ name: 'private-account' }],
        },
        { position: 2, backend: 'claude', model: 'sonnet', effort: null, source: 'agent.priority' },
        { position: 3, backend: 'other', model: null, effort: null, source: 'agent.routing' },
      ],
    });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`${daemon.baseUrl}/api/v1/models`);
    expect(init?.method).toBe('GET');
    expect(init?.signal).toBe(signal);
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer client-secret');
  });

  it('rejects malformed model routes', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ ...snapshot, routes: [{ position: 1 }] }));
    await expect(createAiurClient(daemon, fetchImpl).configuredModelRoutes()).rejects.toBeInstanceOf(AiurContractError);
  });

  it('bounds a request when the caller does not provide a signal', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(snapshot));
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    try {
      await createAiurClient(daemon, fetchImpl).configuredModelRoutes();
      expect(timeout).toHaveBeenCalledWith(15_000);
      expect(fetchImpl.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    } finally {
      timeout.mockRestore();
    }
  });
});
