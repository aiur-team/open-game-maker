import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ResourceAdminContexts, ResourceContexts } from '@ogm/contracts';
import { schema } from '@ogm/db';

import { recordUsage } from '../../src/budget/ledger.js';
import { falReading } from '../../src/energy/providers.js';
import { resourceAssets } from '../../src/energy/resource-assets.js';
import { ids, insertJob, NOW, plan, worked, ZONE } from '../budget/fixture.js';
import { asUser, installUsers, makeApp, seedAccounts, type TestUser } from '../helpers.js';

const ROOT = '/api/v1/energy/resources';
const SHIPPED = 'j_18000000-0000-4000-8000-000000000002';
const PRIVATE = 'g_18000000-0000-4000-8000-000000000002';
const OTHER = 'j_18000000-0000-4000-8000-000000000003';
const OLD = 'j_18000000-0000-4000-8000-000000000004';
const FAILED = 'j_18000000-0000-4000-8000-000000000005';
const STILL = `sha256:${'a'.repeat(64)}`;
const BEFORE_PERIOD = '2026-10-25T04:59:59.000Z';
let scratch: string;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  scratch = mkdtempSync(join(tmpdir(), 'ogm-resource-contexts-'));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(scratch, { recursive: true, force: true });
});

// The creator's game has a running job, a job shipped this week (with a review still) and one shipped last week; another
// player's private game has a running job. Minerals come from the usage ledger, Gas from fal's booked calls.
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
  insertJob(deps, { id: OLD, state: 'done', terminalAt: BEFORE_PERIOD });
  for (const [jobId, microUsd, at] of [
    [ids.running, 500_000, NOW],
    [SHIPPED, 1_000_000, NOW],
    [OTHER, 500_000, NOW],
    [OLD, 9_000_000, new Date(BEFORE_PERIOD)],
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
    read: async (now) => [falReading(gas, 9, now)],
  } as NonNullable<typeof deps.registry.energyReadings>;
  return deps;
}

describe('Resources in game select (#3050)', () => {
  it('lists only the games the viewer edits, with each game split into working now and previous work', async () => {
    const { app } = await makeApp(fixture());
    const response = await app.request(ROOT, { headers: asUser(ids.creator) });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const body = ResourceContexts.parse(await response.json());
    expect(body.period).toMatchObject({ minerals: 'estimate', gas: 'estimate' });
    // Minerals: 1.5 of the 2.0 recorded this week; Gas: 1.5 of the $8 allowance (the old job's call still counts).
    expect(body.games).toMatchObject([
      {
        id: ids.game,
        mineralsPercent: 75,
        gasPercent: 18.75,
        active: [{ id: ids.running, mineralsPercent: 25, gasPercent: null }],
        previous: [
          {
            id: SHIPPED,
            title: 'Shipped camp',
            mineralsPercent: 50,
            gasPercent: 12.5,
            imageUrl: `https://app.example.test/blobs/sha256/${STILL.slice(7)}`,
          },
          { id: OLD, mineralsPercent: null, gasPercent: 6.25 },
        ],
      },
    ]);
    // Another player's private game, dollar amounts and generator names never reach a member.
    expect(JSON.stringify(body)).not.toMatch(/MicroUsd|Secret work|fal-ai/u);
  });

  it('keeps a failed build that used Minerals in previous work, marked as stopped', async () => {
    const deps = fixture();
    insertJob(deps, { id: FAILED, state: 'failed', terminalAt: NOW.toISOString() });
    recordUsage({
      db: deps.db,
      jobId: FAILED,
      microUsd: 500_000,
      runId: FAILED,
      at: NOW,
      zone: ZONE,
      note: 'estimate',
    });
    const { app } = await makeApp(deps);
    const body = ResourceContexts.parse(await (await app.request(ROOT, { headers: asUser(ids.creator) })).json());
    // Its use counts toward the game, so the task that used it must be on the list to explain the share.
    const previous = body.games[0]?.previous ?? [];
    expect(previous.find(({ id }) => id === FAILED)).toMatchObject({ stopped: true, mineralsPercent: 20 });
    expect(previous.find(({ id }) => id === SHIPPED)).not.toHaveProperty('stopped');
  });

  it('shows Gas as unknown, not zero, when the fal ledger is unreadable', async () => {
    const deps = fixture();
    // A torn ledger write: a share of an unread ledger would be a guess, so games show no Gas and admin no asset uses.
    writeFileSync(join(scratch, 'torn.json'), '{"calls": [');
    deps.registry.energyReadings = {
      read: async (now) => [falReading(join(scratch, 'torn.json'), 9, now)],
    } as NonNullable<typeof deps.registry.energyReadings>;
    const { app } = await makeApp(deps);
    const body = ResourceContexts.parse(await (await app.request(ROOT, { headers: asUser(ids.creator) })).json());
    expect(body.games[0]).toMatchObject({ mineralsPercent: 75, gasPercent: null });
    const admin = await app.request(`${ROOT}/admin`, { headers: asUser(ids.admin) });
    expect(ResourceAdminContexts.parse(await admin.json()).assets).toEqual([]);
  });
});

describe('Resources in admin (#3050)', () => {
  it('groups 3D generators as models and keeps rigging separate', () => {
    const endpoints = ['fal-ai/sam-3/3d-objects', 'tripo3d/h3.1/multiview-to-3d', 'fal-ai/meshy/rigging'];
    const calls = endpoints.map((endpoint) => ({ endpoint, usd: 1, jobId: null, bookedDate: null }));
    expect(resourceAssets(calls, 10, new Map())).toMatchObject([
      { kind: 'models', provider: 'fal', count: 2, gasPercent: 20 },
      { kind: 'rigging', count: 1, gasPercent: 10 },
    ]);
  });

  it('gives the admin context per-player and per-asset-use drill-down, and refuses everyone else', async () => {
    const { app } = await makeApp(fixture());
    const url = `${ROOT}/admin`;
    expect((await app.request(url, { headers: asUser(ids.creator) })).status).toBe(403);
    const response = await app.request(url, { headers: asUser(ids.admin) });
    expect(response.status).toBe(200);
    const body = ResourceAdminContexts.parse(await response.json());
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

  it('shows a maintainer usage totals but hides task titles and stills in games they cannot edit', async () => {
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
    const response = await app.request(`${ROOT}/admin`, { headers: asUser(maintainer.userId) });
    expect(response.status).toBe(200);
    const body = ResourceAdminContexts.parse(await response.json());
    const player = body.players.find(({ id }) => id === ids.creator);
    expect(player).toMatchObject({ mineralsPercent: 75, gasPercent: 18.75 });
    expect(player?.games[0]?.previous[0]).toMatchObject({ id: SHIPPED, title: 'Build job', imageUrl: null });
    expect(body.assets[0]?.items[0]).toMatchObject({ label: 'Build job', gasPercent: 12.5 });
    expect(JSON.stringify(body)).not.toContain('Shipped camp');
  });
});
