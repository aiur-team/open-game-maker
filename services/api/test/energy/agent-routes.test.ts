import type { AiurClient } from '@ogm/aiur-client';
import { loadEnv } from '@ogm/config';
import { AgentPriorityView } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { aiurEnvSpec } from '../../src/app/aiur-env.js';
import { parseAgentRoutes } from '../../src/energy/agent-routes.js';
import type { ProviderReading } from '../../src/energy/providers.js';
import { asUser, makeApp } from '../helpers.js';
import { ids, NOW, worked } from '../budget/fixture.js';

// Which model work runs on came only from aiur, so with aiur off nobody could choose one and an admin saw no order
// (#2158). A host whose launcher follows ticket labels lists its routes in OGM_AGENT_ROUTES.
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
afterEach(() => vi.useRealTimers());

const HOST = 'claude@login-a:opus-5-6,claude@login-b:opus-5-6,codex,openrouter:glm-5';

const reading = (account: string, usedPercent: number | null): ProviderReading => ({
  id: `claude:${account}`,
  label: `Claude ${account}`,
  provider: 'claude',
  kind: 'subscription_window',
  usedPercent,
  resetsAt: null,
  observedAt: NOW.toISOString(),
  stale: usedPercent === null,
  basis: usedPercent === null ? 'unknown' : 'reported',
  spentMicroUsd: null,
  capMicroUsd: null,
  account,
});

async function app(config: { aiurEnabled?: boolean; agentRoutes?: string }, client: Partial<AiurClient> | null = null) {
  const deps = worked();
  deps.config.aiurEnabled = config.aiurEnabled ?? false;
  deps.config.agentRoutes = parseAgentRoutes(config.agentRoutes);
  deps.registry.coreAiurClient = client as AiurClient | null;
  const readings = [reading('login-a', 31), reading('login-b', 90)];
  deps.registry.energyReadings = {
    read: async () => [...readings, { ...reading('codex', null), id: 'codex:codex', provider: 'codex' }],
  };
  const { app: api } = await makeApp(deps);
  const get = (path: string, as: string) => api.request(`/api/v1/energy/${path}`, { headers: asUser(as) });
  return { deps, api, get };
}

describe("the host's own routes (OGM_AGENT_ROUTES)", () => {
  it('reads backends, logins and classes in order, and refuses to start on one it cannot read', () => {
    expect(parseAgentRoutes(undefined)).toBeNull();
    expect(parseAgentRoutes(' claude@login-a:opus-5-6 , codex,openrouter:anthropic/claude-sonnet-5')).toEqual([
      { backend: 'claude', account: 'login-a', model: 'opus-5-6', ranked: true },
      { backend: 'codex', account: null, model: null, ranked: true },
      { backend: 'openrouter', account: null, model: 'anthropic/claude-sonnet-5', ranked: true },
    ]);
    for (const bad of ['', 'claude,', 'claude:', '@login-a', 'claude opus'])
      expect(() => parseAgentRoutes(bad), bad).toThrow(/OGM_AGENT_ROUTES/u);
    // `ogm-env-init` writes a setting nobody filled in as `NAME=`: that still starts, and offers no choice.
    expect(parseAgentRoutes(loadEnv('api', aiurEnvSpec, { OGM_AGENT_ROUTES: '' }).OGM_AGENT_ROUTES)).toBeNull();
  });

  it('lets a creator pick from them while aiur is off, and never names a login', async () => {
    const { api, get } = await app({ agentRoutes: HOST });
    const response = await get('agent-defaults', ids.creator);
    const text = await response.text();
    expect(text).not.toContain('login-');
    const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
    expect(JSON.parse(text)).toEqual({
      value: null,
      source: 'host',
      options: [
        { backend: 'claude', models: ['opus-5-6'], efforts },
        { backend: 'codex', models: [], efforts },
        { backend: 'openrouter', models: ['glm-5'], efforts },
      ],
    });
    const put = (body: unknown) =>
      api.request('/api/v1/energy/agent-defaults', {
        method: 'PUT',
        headers: { ...asUser(ids.creator), 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const value = { backend: 'claude', model: 'opus-5-6', effort: 'high' };
    expect(await (await put(value)).json()).toMatchObject({ value, source: 'host' });
    expect(await (await get('agent-defaults', ids.creator)).json()).toMatchObject({ value });
    expect((await put({ ...value, model: 'fable-5-2' })).status).toBe(422);
  });

  it('is ignored while aiur is on: aiur owns the order then', async () => {
    const configuredModelRoutes = vi.fn(async () => ({
      observed_at: NOW.toISOString(),
      routes: [{ position: 1, backend: 'codex', model: 'gpt-6.1-terra', effort: null, source: 'agent.priority' }],
    }));
    const { get } = await app({ aiurEnabled: true, agentRoutes: HOST }, { configuredModelRoutes });
    expect(await (await get('agent-defaults', ids.creator)).json()).toMatchObject({
      options: [{ backend: 'codex', models: ['gpt-6.1-terra'] }],
    });
  });
});

describe('the priority order an admin sees', () => {
  const rows = async (get: Awaited<ReturnType<typeof app>>['get']) =>
    AgentPriorityView.parse(await (await get('agent-priority', ids.admin)).json());

  it("lists the host's routes in order with what is left of each login, and the plan the admin entered", async () => {
    const { deps, get } = await app({ agentRoutes: HOST });
    deps.db.insert(schema.energyCaps).values({ id: 'claude/plan', limit: 200, updatedAt: NOW.toISOString() }).run();
    expect(await rows(get)).toEqual({
      source: 'host',
      routes: [
        { backend: 'claude', account: 'login-a', model: 'opus-5-6', leftPercent: 69, planUsdPerMonth: 200 },
        { backend: 'claude', account: 'login-b', model: 'opus-5-6', leftPercent: 10, planUsdPerMonth: 200 },
        // Codex's reading is stale: unknown, never 0 or 100.
        { backend: 'codex', account: null, model: null, leftPercent: null, planUsdPerMonth: null },
        { backend: 'openrouter', account: null, model: 'glm-5', leftPercent: null, planUsdPerMonth: null },
      ],
    });
  });

  it("follows aiur's fallback order while aiur is on, one row per login, without its per-complexity routes", async () => {
    const route = { effort: null, source: 'agent.priority' };
    const configuredModelRoutes = vi.fn(async () => ({
      observed_at: NOW.toISOString(),
      routes: [
        { ...route, position: 2, backend: 'claude', model: 'sonnet-5-6' },
        {
          ...route,
          position: 1,
          backend: 'claude',
          model: 'opus-5-6',
          accounts: [{ name: 'login-b' }, { name: 'login-a' }],
        },
        { ...route, position: 3, backend: 'codex', model: null, source: 'agent.routing' },
      ],
    }));
    const { get } = await app({ aiurEnabled: true }, { configuredModelRoutes });
    const view = await rows(get);
    expect(view.source).toBe('aiur');
    expect(view.routes?.map(({ account, model, leftPercent }) => [account, model, leftPercent])).toEqual([
      ['login-b', 'opus-5-6', 10],
      ['login-a', 'opus-5-6', 69],
      // On any login, the route can use no more than its tightest one has left.
      [null, 'sonnet-5-6', 10],
    ]);
  });

  it('says off with no list to follow, and unavailable rather than empty when aiur cannot answer', async () => {
    expect(await rows((await app({})).get)).toEqual({ routes: null, source: 'off' });
    const configuredModelRoutes = vi.fn(async () => {
      throw new Error('unreachable');
    });
    const down = await app({ aiurEnabled: true }, { configuredModelRoutes });
    expect(await rows(down.get)).toEqual({ routes: null, source: 'aiur' });
  });

  it('is refused to a player: it names the host logins and what the plans cost', async () => {
    const { get } = await app({ agentRoutes: HOST });
    const refused = await get('agent-priority', ids.creator);
    expect(refused.status).toBe(403);
    expect(await refused.text()).not.toContain('login-');
  });
});
