import { describe, expect, it, vi } from 'vitest';

import type { AiurClient } from '@ogm/aiur-client';

import { asUser, makeApp } from '../helpers.js';
import { ids, worked } from '../budget/fixture.js';

// The daemon's agent.priority, as aiur's /api/v1/models reports it.
const routes = [
  { position: 2, backend: 'codex', model: 'gpt-6.1-mini', effort: null, source: 'agent.priority' },
  { position: 1, backend: 'claude', model: 'opus-5-5', effort: 'high', source: 'agent.priority' },
  { position: 3, backend: 'codex', model: 'gpt-6.1-terra', effort: null, source: 'agent.priority' },
  { position: 4, backend: 'claude', model: null, effort: null, source: 'agent.routing' },
];

async function app(configured: AiurClient['configuredModelRoutes'] | null) {
  const deps = worked();
  deps.registry.coreAiurClient = configured ? ({ configuredModelRoutes: configured } as unknown as AiurClient) : null;
  return (await makeApp(deps)).app;
}

const put = (as: string, body: unknown) => ({
  method: 'PUT',
  headers: { ...asUser(as), 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('account-wide agent defaults (#2158)', () => {
  it("offers what aiur's config lists per backend, in priority order", async () => {
    const api = await app(vi.fn(async () => ({ observed_at: '2026-12-17T00:00:00Z', routes })));
    const view = await (await api.request('/api/v1/energy/agent-defaults', { headers: asUser(ids.creator) })).json();
    const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
    expect(view).toEqual({
      value: null,
      options: [
        { backend: 'claude', models: ['opus-5-5'], efforts },
        { backend: 'codex', models: ['gpt-6.1-mini', 'gpt-6.1-terra'], efforts },
      ],
    });
  });

  it('keeps each creator their own default and refuses one aiur does not list', async () => {
    const api = await app(vi.fn(async () => ({ observed_at: '2026-12-17T00:00:00Z', routes })));
    const value = { backend: 'codex', model: 'gpt-6.1-terra', effort: 'medium' };
    const saved = await api.request('/api/v1/energy/agent-defaults', put(ids.creator, value));
    expect(saved.status).toBe(200);
    const mine = await (await api.request('/api/v1/energy/agent-defaults', { headers: asUser(ids.creator) })).json();
    const theirs = await (await api.request('/api/v1/energy/agent-defaults', { headers: asUser(ids.other) })).json();
    expect([mine.value, theirs.value]).toEqual([value, null]);

    const unlisted = await api.request(
      '/api/v1/energy/agent-defaults',
      put(ids.creator, { backend: 'codex', model: 'opus-5-5', effort: null }),
    );
    expect(unlisted.status).toBe(422);
    const badEffort = await api.request(
      '/api/v1/energy/agent-defaults',
      put(ids.creator, { backend: 'claude', model: null, effort: 'turbo' }),
    );
    expect(badEffort.status).toBe(400);
    const kept = await (await api.request('/api/v1/energy/agent-defaults', { headers: asUser(ids.creator) })).json();
    expect(kept.value).toEqual(value);

    // Changing it later replaces the stored row, including back to aiur's own choice of class and effort.
    const later = { backend: 'claude', model: null, effort: null };
    expect((await api.request('/api/v1/energy/agent-defaults', put(ids.creator, later))).status).toBe(200);
    const changed = await (await api.request('/api/v1/energy/agent-defaults', { headers: asUser(ids.creator) })).json();
    expect(changed.value).toEqual(later);
  });

  it('offers nothing and saves nothing while aiur cannot answer', async () => {
    const down = await app(
      vi.fn(async () => {
        throw new Error('unreachable');
      }),
    );
    const view = await (await down.request('/api/v1/energy/agent-defaults', { headers: asUser(ids.creator) })).json();
    expect(view).toEqual({ value: null, options: null });
    const refused = await down.request(
      '/api/v1/energy/agent-defaults',
      put(ids.creator, { backend: 'claude', model: null, effort: 'low' }),
    );
    expect(refused.status).toBe(503);
    expect(
      (await (await app(null)).request('/api/v1/energy/agent-defaults', { headers: asUser(ids.creator) })).status,
    ).toBe(200);
  });
});
