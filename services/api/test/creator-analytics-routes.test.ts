import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { rollup } from '../src/creator-analytics/rollup.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const now = '2026-11-01T12:00:00.000Z';
const branchId = 'branch_01ARZ3NDEKTSV4RRFFQ69G5FAV';
const releaseId = 'release_01ARZ3NDEKTSV4RRFFQ69G5FAV';
const creator: TestUser = {
  kind: 'user',
  userId: 'u-creator',
  displayName: 'Creator',
  email: 'creator@example.test',
  platformRole: 'none',
  capability: 'creator',
};
const player: TestUser = {
  kind: 'user',
  userId: 'u-player',
  displayName: 'Player',
  email: 'player@example.test',
  platformRole: 'none',
  capability: 'player',
};
const admin: TestUser = {
  kind: 'user',
  userId: 'u-admin',
  displayName: 'Admin',
  email: 'admin@example.test',
  platformRole: 'admin',
  capability: 'player',
};

function seed(deps: ReturnType<typeof makeDeps>) {
  installUsers(deps, [creator, player, admin]);
  deps.db
    .insert(schema.games)
    .values({
      id: 'g-analytics',
      ownerId: creator.userId,
      title: 'Analytics',
      visibility: 'listed',
      repoVisibility: 'private',
      createdAt: now,
    })
    .run();
}

function playEvent(sessionId: string, env: 'draft' | 'published' = 'published') {
  return { ts: now, branchId, releaseId, env, sessionId, name: 'session_start' };
}

describe('creator analytics routes', () => {
  it('caps batches, stores valid events, and limits creator queries to the owner', async () => {
    const deps = makeDeps();
    seed(deps);
    const { app } = await makeApp(deps);

    const oversized = await app.request('/api/v1/games/g-analytics/play-events', {
      method: 'POST',
      headers: { ...asUser(player.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ events: Array.from({ length: 201 }, (_, index) => playEvent(`s-${index}`)) }),
    });
    expect(oversized.status).toBe(413);

    const accepted = await app.request('/api/v1/games/g-analytics/play-events', {
      method: 'POST',
      headers: { ...asUser(player.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ events: [playEvent('published'), playEvent('draft', 'draft')] }),
    });
    expect(accepted.status).toBe(202);
    expect(await accepted.json()).toEqual({ accepted: 2, rejected: 0, reasons: [] });
    rollup(deps.db, '2026-11-01', { now: '2026-11-02T01:00:00.000Z' });

    const overview = await app.request('/api/v1/games/g-analytics/analytics/overview?from=2026-11-01&to=2026-11-01', {
      headers: asUser(creator.userId),
    });
    expect(overview.status).toBe(200);
    expect(await overview.json()).toMatchObject({ plays: 1, players: 1, testRuns: 1 });

    const adminOverview = await app.request(
      '/api/v1/games/g-analytics/analytics/overview?from=2026-11-01&to=2026-11-01',
      { headers: asUser(admin.userId) },
    );
    expect(adminOverview.status).toBe(200);

    const forbidden = await app.request('/api/v1/games/g-analytics/analytics/overview?from=2026-11-01&to=2026-11-01', {
      headers: asUser(player.userId),
    });
    expect(forbidden.status).toBe(403);
  });
});

describe('creator analytics frame timing', () => {
  it('stores frame timing summaries of the exact shape and sums them per build and device kind', async () => {
    const deps = makeDeps();
    seed(deps);
    const { app } = await makeApp(deps);
    const buildId = 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV';
    const props = {
      buckets: [100, 5, 2, 1, 0, 1],
      worstMs: 180,
      width: 1024,
      height: 768,
      dpr: 2,
      deviceKind: 'ipad',
      buildId,
    };
    const frames = (sessionId: string, extra: Record<string, unknown> = {}, eventExtra = {}) => ({
      ...playEvent(sessionId),
      name: 'frame_stats',
      props: { ...props, ...extra },
      ...eventExtra,
    });
    const post = (events: unknown[]) =>
      app.request('/api/v1/games/g-analytics/play-events', {
        method: 'POST',
        headers: { ...asUser(player.userId), 'content-type': 'application/json' },
        body: JSON.stringify({ events }),
      });

    const response = await post([
      frames('s-1', { reloadedMidMatch: 1, loadRestarts: 1 }),
      frames('s-2', { worstMs: 40, buckets: [10, 0, 0, 0, 0, 0] }),
      frames('s-3', { email: 'player@example.test' }),
      frames('s-4', { deviceKind: 'Kevin’s iPad' }),
      frames('s-5', { buckets: [1, 2, 3] }),
      frames('s-6', {}, { scope: 'free text' }),
      { ...playEvent('s-7'), name: 'frame_stats' },
      frames('s-8', { reloadedMidMatch: 'yes' }),
      frames('s-9', { loadRestarts: 0 }),
    ]);
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      accepted: 2,
      rejected: 7,
      reasons: [2, 3, 4, 5, 6, 7, 8].map((index) => ({ index, reason: 'frame_stats' })),
    });
    const stored = deps.db.select().from(schema.creatorFrameStats).all();
    expect(stored.map(({ propsJson }) => Object.keys(JSON.parse(propsJson)).sort())).toEqual([
      ['buckets', 'buildId', 'deviceKind', 'dpr', 'height', 'loadRestarts', 'reloadedMidMatch', 'width', 'worstMs'],
      ['buckets', 'buildId', 'deviceKind', 'dpr', 'height', 'width', 'worstMs'],
    ]);

    const view = await app.request('/api/v1/games/g-analytics/analytics/frames?from=2026-11-01&to=2026-11-01', {
      headers: asUser(creator.userId),
    });
    expect(view.status).toBe(200);
    expect(await view.json()).toEqual({
      frames: [
        {
          buildId,
          releaseId,
          env: 'published',
          deviceKind: 'ipad',
          reports: 2,
          sessions: 2,
          buckets: [110, 5, 2, 1, 0, 1],
          reloads: 1,
          loadRestarts: 1,
          worstMs: 180,
        },
      ],
    });
    const forbidden = await app.request('/api/v1/games/g-analytics/analytics/frames', {
      headers: asUser(player.userId),
    });
    expect(forbidden.status).toBe(403);
  });
});
