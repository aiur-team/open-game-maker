import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CapacityViewSchema } from '@ogm/aiur-client';
import { EnergyAdminView, ResourceAdminContexts, ResourceContexts } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { recordUsage } from '../../src/budget/ledger.js';
import { aiurReadings, falReading, providerReadings, type ProviderReading } from '../../src/energy/providers.js';
import { resourceAssets } from '../../src/energy/resource-assets.js';
import { ids, insertJob, NOW, plan, worked, ZONE } from '../budget/fixture.js';
import { asUser, installUsers, makeApp, seedAccounts, type TestUser } from '../helpers.js';

const ROOT = '/api/v1/energy/resources';
const SHIPPED = 'j_18000000-0000-4000-8000-000000000002';
const PRIVATE = 'g_18000000-0000-4000-8000-000000000002';
const OTHER = 'j_18000000-0000-4000-8000-000000000003';
const OLD = 'j_18000000-0000-4000-8000-000000000004';
const STILL = `sha256:${'a'.repeat(64)}`;
const RESET = '2026-11-02T05:00:00.000Z';
let scratch: string;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  scratch = mkdtempSync(join(tmpdir(), 'ogm-resource-contexts-'));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(scratch, { recursive: true, force: true });
});

function fixture() {
  const deps = worked();
  deps.db
    .insert(schema.games)
    .values({
      id: PRIVATE,
      ownerId: ids.other,
      title: 'Secret work',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: NOW.toISOString(),
    })
    .run();
  insertJob(deps, {
    id: SHIPPED,
    state: 'done',
    terminalAt: NOW.toISOString(),
    aiurIssueNumber: 42,
    plan: JSON.stringify({ ...plan, title: 'Shipped camp' }),
  });
  insertJob(deps, { id: OTHER, gameId: PRIVATE, creatorId: ids.other });
  insertJob(deps, { id: OLD, state: 'done', terminalAt: '2026-10-25T04:59:59.000Z' });
  deps.db
    .insert(schema.jobTickets)
    .values({ jobId: SHIPPED, key: 'T2', issueNumber: 43, repo: 'owner/games', sig: 'sig', terminalState: 'done' })
    .run();
  for (const [jobId, microUsd, at] of [
    [ids.running, 500_000, NOW],
    [SHIPPED, 1_000_000, NOW],
    [OTHER, 500_000, NOW],
    [OLD, 9_000_000, new Date('2026-10-25T04:59:59.000Z')],
  ] as const) {
    recordUsage({ db: deps.db, jobId, microUsd, runId: jobId, at, zone: ZONE, note: 'estimate: aiur api_equivalent' });
  }
  deps.db
    .insert(schema.reviewRounds)
    .values({
      id: 'round',
      gameId: ids.game,
      track: 'test',
      phase: 'build',
      category: 'art',
      round: 1,
      ticket: '42',
      sha: 'sha',
      postedAt: NOW.toISOString(),
      media: JSON.stringify([{ kind: 'still', ref: STILL }]),
    })
    .run();
  const gas = join(scratch, 'gas.json');
  writeFileSync(
    gas,
    JSON.stringify({
      stop_usd: 8,
      calls: [
        { endpoint: 'fal-ai/trellis-2', usd: 1, job_id: SHIPPED, when: '2026-10-26T08:00:00' },
        { endpoint: 'fal-ai/meshy/v6/image-to-3d', usd: 0.5 },
        { endpoint: 'fal-ai/meshy/rigging', usd: 0.5, job_id: OTHER },
        { endpoint: 'fal-ai/trellis-2', usd: 0.5, job_id: OLD, when: '2026-10-25T08:00:00' },
      ],
    }),
  );
  deps.registry.energyReadings = {
    async read(now) {
      return [
        ...aiurReadings('claude', 'Claude', {
          contract: 'aiur.usage',
          provider: {
            freshness: 'fresh',
            fields: {
              windows: {
                seven_day: { kind: 'rate_limit', used_percent: 60, resets_at: RESET },
              },
            },
          },
        }),
        falReading(gas, 9, now),
      ];
    },
  };
  return deps;
}

describe('contextual Resources API', () => {
  it('groups the Sprite Forge 3D generators as models and keeps rigging separate', () => {
    const endpoints = [
      'fal-ai/sam-3/3d-objects',
      'fal-ai/sam-3/3d-body',
      'fal-ai/hunyuan3d/v2/multi-view',
      'tripo3d/h3.1/multiview-to-3d',
      'fal-ai/hyper3d/rodin/v2.5/fast',
      'speridlabs/idol/max/turbo',
      'fal-ai/meshy/rigging',
    ];
    const calls = endpoints.map((endpoint) => ({ endpoint, usd: 1, jobId: null, bookedDate: null }));

    expect(resourceAssets(calls, 10, new Map())).toMatchObject([
      { kind: 'models', count: 6, gasPercent: 60 },
      { kind: 'rigging', count: 1, gasPercent: 10 },
    ]);
  });

  it('keeps common meters, separates shipped work, and protects private game work', async () => {
    const deps = fixture();
    const { app } = await makeApp(deps);
    const response = await app.request(ROOT, { headers: asUser(ids.creator) });
    expect(response.status).toBe(200);
    const body = ResourceContexts.parse(await response.json());
    expect(body.meters).toEqual({
      minerals: { usedPercent: 60, period: 'Weekly', resetsAt: RESET, basis: 'reported' },
      gas: { usedPercent: 31, period: 'No scheduled reset', resetsAt: null, basis: 'estimate' },
    });
    expect(body.attribution).toMatchObject({
      minerals: { basis: 'estimate', startsAt: '2026-10-26T05:00:00.000Z', resetsAt: RESET },
      unassigned: { gasPercent: 6.25 },
    });
    expect(body.games).toMatchObject([
      {
        id: ids.game,
        canReadActivity: true,
        mineralsPercent: 75,
        gasPercent: 18.75,
        active: [{ id: ids.running, mineralsPercent: 25, gasPercent: null }],
        previous: [
          {
            id: SHIPPED,
            ticketIds: ['42', '43'],
            title: 'Shipped camp',
            mineralsPercent: 50,
            gasPercent: 12.5,
            imageUrl: `https://app.example.test/blobs/sha256/${STILL.slice(7)}`,
          },
          { id: OLD, mineralsPercent: null, gasPercent: 6.25 },
        ],
      },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/MicroUsd|Secret work|cookie|fal-ai/u);
    const editor = await app.request(`${ROOT}/games/${ids.game}`, { headers: asUser(ids.creator) });
    expect(ResourceContexts.parse(await editor.json())).toEqual(body);
    const forbidden = await app.request(`${ROOT}/games/${PRIVATE}`, { headers: asUser(ids.creator) });
    expect(forbidden.status).toBe(404);
    seedAccounts(deps, [
      { kind: 'user', userId: ids.other, email: 'o@example.test', platformRole: 'none', capability: 'creator' },
    ]);
    deps.db
      .insert(schema.gameAccess)
      .values({
        gameId: ids.game,
        email: 'o@example.test',
        access: 'edit',
        updatedBy: ids.creator,
        updatedAt: NOW.toISOString(),
      })
      .run();
    const shared = await app.request(`${ROOT}/games/${ids.game}`, { headers: asUser(ids.other) });
    expect(shared.status).toBe(200);
    expect(ResourceContexts.parse(await shared.json()).games[0]?.canReadActivity).toBe(false);
  });

  it('shows an earlier shipped job when its Minerals usage was recorded in this period', async () => {
    const deps = fixture();
    const jobId = 'j_18000000-0000-4000-8000-000000000005';
    insertJob(deps, { id: jobId, state: 'done', terminalAt: '2026-10-26T04:59:59.000Z' });
    recordUsage({
      db: deps.db,
      jobId,
      microUsd: 500_000,
      runId: jobId,
      at: NOW,
      zone: ZONE,
      note: 'estimate: aiur api_equivalent',
    });

    const { app } = await makeApp(deps);
    const response = await app.request(`${ROOT}/games/${ids.game}`, { headers: asUser(ids.creator) });
    const body = ResourceContexts.parse(await response.json());

    expect(body.games[0]?.previous).toContainEqual(expect.objectContaining({ id: jobId, mineralsPercent: 20 }));
  });

  it('keeps cancelled work and its usage visible until the worker ticket stops', async () => {
    const deps = fixture();
    deps.db
      .update(schema.jobs)
      .set({ state: 'cancelled', releasedAt: NOW.toISOString(), terminalAt: NOW.toISOString() })
      .where(eq(schema.jobs.id, ids.running))
      .run();
    deps.db
      .insert(schema.jobTickets)
      .values({ jobId: ids.running, key: 'T1', issueNumber: 44, repo: 'owner/games', sig: 'sig' })
      .run();

    const { app } = await makeApp(deps);
    const read = async () => {
      const response = await app.request(`${ROOT}/games/${ids.game}`, { headers: asUser(ids.creator) });
      return ResourceContexts.parse(await response.json()).games[0];
    };
    expect((await read())?.active).toMatchObject([{ id: ids.running, ticketIds: ['44'], mineralsPercent: 25 }]);

    deps.db
      .update(schema.jobTickets)
      .set({ terminalState: 'cancelled' })
      .where(eq(schema.jobTickets.jobId, ids.running))
      .run();
    const stopped = await read();
    expect(stopped?.active).toEqual([]);
    expect(stopped?.mineralsPercent).toBe(75);
  });

  it('keeps jobs waiting for the reset out of active work until they are admitted', async () => {
    const deps = fixture();
    const jobId = 'j_18000000-0000-4000-8000-000000000006';
    insertJob(deps, { id: jobId, state: 'queued', start: 'at_reset', startAt: RESET });
    const { app } = await makeApp(deps);
    const readActive = async () => {
      const response = await app.request(`${ROOT}/games/${ids.game}`, { headers: asUser(ids.creator) });
      return ResourceContexts.parse(await response.json()).games[0]?.active.map(({ id }) => id);
    };

    expect(await readActive()).toEqual([ids.running]);
    deps.db.update(schema.jobs).set({ state: 'admitted' }).where(eq(schema.jobs.id, jobId)).run();
    expect(await readActive()).toEqual([ids.running, jobId]);
  });

  it('provides admin-only player and generated asset drill-down using the same resource denominators', async () => {
    const { app } = await makeApp(fixture());
    const url = `${ROOT}/admin`;
    expect((await app.request(url, { headers: asUser(ids.creator) })).status).toBe(403);
    const response = await app.request(url, { headers: asUser(ids.admin) });
    expect(response.status).toBe(200);
    const body = ResourceAdminContexts.parse(await response.json());
    expect(body.gasSpend).toEqual({ usedMicroUsd: 2_500_000, limitMicroUsd: 8_000_000 });
    expect(body.players).toMatchObject([
      { id: ids.creator, mineralsPercent: 75, gasPercent: 18.75, games: [{ id: ids.game }] },
      { id: ids.other, mineralsPercent: 25, gasPercent: 6.25, games: [{ id: PRIVATE }] },
    ]);
    expect(body.assets).toMatchObject([
      {
        kind: 'models',
        count: 3,
        gasPercent: 25,
        items: [
          { label: 'Shipped camp', detail: expect.stringContaining('2026-10-26'), gasPercent: 12.5 },
          { label: 'Goblin camp', detail: expect.stringContaining('2026-10-25'), gasPercent: 6.25 },
          { label: 'fal-ai/meshy/v6/image-to-3d', gasPercent: 6.25 },
        ],
      },
      { kind: 'rigging', count: 1, gasPercent: 6.25 },
    ]);
  });

  it('keeps Admin usage available to maintainers and restricts task details to games they can edit', async () => {
    const deps = fixture();
    const maintainer: TestUser = {
      kind: 'user',
      userId: 'u_18000000-0000-4000-8000-000000000004',
      email: 'maintainer@example.test',
      platformRole: 'maintainer',
      capability: 'creator',
    };
    installUsers(deps, [maintainer]);
    seedAccounts(deps, [maintainer]);
    const { app } = await makeApp(deps);
    const read = async () => {
      const response = await app.request(`${ROOT}/admin`, { headers: asUser(maintainer.userId) });
      expect(response.status).toBe(200);
      return ResourceAdminContexts.parse(await response.json());
    };

    const restricted = await read();
    const player = restricted.players.find(({ id }) => id === ids.creator);
    expect(player).toMatchObject({ mineralsPercent: 75, gasPercent: 18.75 });
    expect(player?.games[0]?.previous[0]).toMatchObject({
      id: SHIPPED,
      title: 'Build job',
      ticketIds: [],
      imageUrl: null,
      mineralsPercent: 50,
      gasPercent: 12.5,
    });
    const booking = (body: ResourceAdminContexts) => body.assets.find(({ kind }) => kind === 'models')?.items[0];
    expect(booking(restricted)).toMatchObject({ label: 'Build job', gasPercent: 12.5 });

    deps.db
      .insert(schema.gameAccess)
      .values({
        gameId: ids.game,
        email: maintainer.email,
        access: 'edit',
        updatedBy: ids.creator,
        updatedAt: NOW.toISOString(),
      })
      .run();

    const editable = await read();
    const shipped = editable.players.find(({ id }) => id === ids.creator)?.games[0]?.previous[0];
    expect(shipped).toMatchObject({
      id: SHIPPED,
      title: 'Shipped camp',
      ticketIds: ['42', '43'],
      imageUrl: `https://app.example.test/blobs/sha256/${STILL.slice(7)}`,
    });
    expect(booking(editable)).toMatchObject({ label: 'Shipped camp', gasPercent: 12.5 });
  });

  it('preserves unknown attribution when readings are unavailable', async () => {
    const { app } = await makeApp(worked());
    const response = await app.request(ROOT, { headers: asUser(ids.creator) });
    const body = ResourceContexts.parse(await response.json());
    expect(body.meters.minerals.usedPercent).toBeNull();
    expect(body.meters.gas.usedPercent).toBeNull();
    expect(body.games[0]?.active[0]).toMatchObject({ mineralsPercent: null, gasPercent: null });
  });

  it('returns observed account windows and reset periods only to Admin Sources', async () => {
    const deps = worked();
    deps.registry.energyReadings = providerReadings({
      aiur: { baseUrl: 'http://127.0.0.1:4000', token: 'test' },
      elevenLabsKey: () => null,
      falLedger: join(scratch, 'missing.json'),
      falCapUsd: 9,
      fetcher: async (url) =>
        String(url).endsWith('/usage/accounts')
          ? Response.json({
              contract: 'aiur.usage.accounts',
              contract_version: 1,
              observed_at: NOW.toISOString(),
              accounts: [
                {
                  name: 'private account',
                  email: 'tester@example.com',
                  harness: 'codex',
                  freshness: 'fresh',
                  weekly_percent: 32,
                  weekly_resets_at: RESET,
                  five_hour_percent: 23,
                  five_hour_resets_at: '2026-10-31T22:00:00.000Z',
                },
              ],
            })
          : new Response(null, { status: 404 }),
    });
    const { app } = await makeApp(deps);
    const response = await app.request(ROOT, { headers: asUser(ids.creator) });
    const body = ResourceContexts.parse(await response.json());
    expect(body.meters.minerals).toEqual({ usedPercent: 32, resetsAt: RESET, period: 'Weekly', basis: 'reported' });
    expect(body.games[0]?.active[0]?.gasPercent).toBe(0);
    expect(JSON.stringify(body)).not.toMatch(/private account|tester@example.com/u);

    const adminResponse = await app.request(`${ROOT}/admin`, { headers: asUser(ids.admin) });
    const admin = ResourceAdminContexts.parse(await adminResponse.json());
    expect(admin).toMatchObject({
      codingSources: [
        {
          id: 'codex/private account',
          label: 'Codex',
          usedPercent: 32,
          resetsAt: RESET,
          period: 'Weekly',
          basis: 'reported',
        },
      ],
    });
    expect(JSON.stringify(admin)).not.toContain('tester@example.com');
  });

  it('prefers an equivalent named window and retains tighter capacity readings', async () => {
    const deps = worked();
    let capacityAccount = 'codex:default';
    let namedUsedPercent = 67;
    const capacity: ProviderReading = {
      id: 'codex:codex:default',
      label: 'codex',
      provider: 'codex',
      account: capacityAccount,
      kind: 'subscription_window',
      usedPercent: 73,
      reportedUsedPercent: 67.4,
      reportedResetsAt: null,
      resetsAt: RESET,
      observedAt: NOW.toISOString(),
      stale: false,
      basis: 'reported',
      spentMicroUsd: null,
      capMicroUsd: null,
    };
    deps.registry.energyReadings = {
      async read() {
        return [{ ...capacity, id: `codex:${capacityAccount}`, account: capacityAccount }];
      },
      async accountWindows() {
        return [
          {
            ...capacity,
            id: 'codex:default:five_hour',
            label: 'five_hour',
            account: 'default',
            durationMinutes: 300,
            usedPercent: namedUsedPercent,
            reportedUsedPercent: undefined,
            reportedResetsAt: undefined,
            resetsAt: '2026-10-31T22:00:00.000Z',
          },
        ];
      },
    };

    const { app } = await makeApp(deps);
    const read = async () => {
      const response = await app.request(ROOT, { headers: asUser(ids.creator) });
      return ResourceContexts.parse(await response.json());
    };
    const body = await read();
    expect(body.meters.minerals).toEqual({
      usedPercent: 67,
      resetsAt: '2026-10-31T22:00:00.000Z',
      period: '5-hour',
      basis: 'reported',
    });
    expect(body.attribution.minerals.startsAt).toBe('2026-10-31T17:00:00.000Z');

    capacity.reportedUsedPercent = 67.8;
    namedUsedPercent = 67.7;
    expect((await read()).meters.minerals).toEqual({ ...body.meters.minerals, usedPercent: 67.7 });

    capacity.reportedUsedPercent = 67.4;
    namedUsedPercent = 67;
    capacityAccount = 'backup';
    const separateAccount = await read();
    expect(separateAccount.meters.minerals).toEqual({
      usedPercent: 67.4,
      resetsAt: null,
      period: null,
      basis: 'reported',
    });

    capacityAccount = 'codex:default';
    capacity.reportedUsedPercent = 85;
    expect((await read()).meters.minerals).toMatchObject({ usedPercent: 85, resetsAt: null, period: null });

    const adminResponse = await app.request(`${ROOT}/admin`, { headers: asUser(ids.admin) });
    const admin = ResourceAdminContexts.parse(await adminResponse.json());
    expect(admin.codingSources).toMatchObject([{ id: 'codex/default', ...body.meters.minerals }]);
  });

  it.each([
    {
      kind: 'legacy',
      planning: false,
      named: false,
      usedPercent: 67,
      resetsAt: '2026-11-09T15:00:00.000Z',
      period: 'Provider window',
    },
    {
      kind: 'legacy with an undated named window',
      planning: false,
      named: true,
      usedPercent: 67,
      resetsAt: '2026-11-09T15:00:00.000Z',
      period: 'Provider window',
    },
    { kind: 'planning', planning: true, named: false, usedPercent: 67, resetsAt: null, period: null },
    {
      kind: 'planning with an undated named window',
      planning: true,
      named: true,
      usedPercent: 67.4,
      resetsAt: null,
      period: '5-hour',
    },
  ])('uses observed quota for $kind capacity', async ({ planning, named, usedPercent, resetsAt, period }) => {
    vi.setSystemTime(new Date('2026-11-09T12:00:00Z'));
    const capacity = CapacityViewSchema.parse(
      JSON.parse(
        readFileSync(new URL('../../../../packages/aiur-client/test/fixtures/capacity.json', import.meta.url), 'utf8'),
      ),
    );
    if (planning) {
      for (const { accounts } of capacity.sources) {
        for (const account of accounts) account.hours_to_reset = 3;
      }
    }
    const deps = worked();
    deps.registry.energyReadings = providerReadings({
      aiur: { baseUrl: 'http://127.0.0.1:4000', token: 'test' },
      elevenLabsKey: () => null,
      falLedger: join(scratch, 'missing.json'),
      falCapUsd: 9,
      fetcher: async (url) => {
        if (String(url).endsWith('/capacity')) return Response.json(capacity);
        if (named && String(url).endsWith('/usage/accounts')) {
          return Response.json({
            contract: 'aiur.usage.accounts',
            contract_version: 1,
            observed_at: capacity.observed_at,
            accounts: [{ harness: 'claude', name: 'default', freshness: 'fresh', five_hour_percent: 67.4 }],
          });
        }
        return new Response(null, { status: 404 });
      },
    });

    const { app } = await makeApp(deps);
    const meter = { usedPercent, resetsAt, period, basis: 'reported' };
    const response = await app.request(`${ROOT}/admin`, { headers: asUser(ids.admin) });
    expect(response.status).toBe(200);
    const admin = ResourceAdminContexts.parse(await response.json());
    expect(admin.codingSources).toContainEqual({ id: 'claude/default', label: 'Claude', ...meter });
    expect(admin.meters.minerals).toEqual(meter);
    expect(admin.attribution.minerals.resetsAt).toBe('2026-11-16T08:00:00.000Z');
  });

  it.each([
    { timing: 'already aged at fetch', ageMs: 120_001, cachedMs: 0 },
    { timing: 'aged while cached', ageMs: 90_001, cachedMs: 30_000 },
  ])('keeps partial readings that $timing stale in Admin Sources', async ({ ageMs, cachedMs }) => {
    vi.setSystemTime(new Date('2026-11-09T12:00:00Z'));
    const capacity = CapacityViewSchema.parse(
      JSON.parse(
        readFileSync(new URL('../../../../packages/aiur-client/test/fixtures/capacity.json', import.meta.url), 'utf8'),
      ),
    );
    const codex = capacity.sources.find(({ backend }) => backend === 'codex')!.accounts[0]!;
    codex.freshness = 'partial';
    codex.age_ms = ageMs;
    codex.observed_at = new Date(Date.now() - ageMs).toISOString();
    capacity.sources.find(({ backend }) => backend === 'claude')!.accounts[0]!.freshness = 'partial';

    const deps = worked();
    deps.registry.energyReadings = providerReadings({
      aiur: { baseUrl: 'http://127.0.0.1:4000', token: 'test' },
      elevenLabsKey: () => null,
      falLedger: join(scratch, 'missing.json'),
      falCapUsd: 9,
      fetcher: async (url) =>
        String(url).endsWith('/capacity') ? Response.json(capacity) : new Response(null, { status: 404 }),
    });
    const { app } = await makeApp(deps);
    const headers = asUser(ids.admin);
    await app.request(`${ROOT}/admin`, { headers });
    vi.setSystemTime(new Date(Date.now() + cachedMs));
    const contextual = ResourceAdminContexts.parse(await (await app.request(`${ROOT}/admin`, { headers })).json());
    expect(contextual.codingSources?.map(({ id }) => id)).toEqual(['claude/default']);

    const supplemental = EnergyAdminView.parse(await (await app.request('/api/v1/energy/admin', { headers })).json());
    expect(supplemental.resources.find(({ id }) => id === 'codex/default')?.freshness).toBe('stale');
    expect(supplemental.resources.find(({ id }) => id === 'claude/default')?.freshness).toBe('fresh');
  });
});
