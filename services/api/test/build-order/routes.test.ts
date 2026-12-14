import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

const user = 'u_60000000-0000-4000-8000-000000000001';
const player = 'u_60000000-0000-4000-8000-000000000002';
const admin = 'u_60000000-0000-4000-8000-000000000003';
const game = 'g_60000000-0000-4000-8000-000000000001';
const at = '2026-11-01T00:00:00.000Z';

describe('build order route', () => {
  it('serves only a feature wholly belonging to the authorized creator game', async () => {
    const deps = makeDeps();
    deps.db
      .insert(schema.games)
      .values({
        id: game,
        ownerId: user,
        title: 'Game',
        slug: 'forest',
        githubOwner: 'owner',
        githubRepo: 'repo',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: at,
      })
      .run();
    installUsers(deps, [
      {
        kind: 'user',
        userId: user,
        platformRole: 'none',
        capability: 'creator',
        email: 'owner@example.test',
      },
      {
        kind: 'user',
        userId: player,
        platformRole: 'none',
        capability: 'player',
        email: 'player@example.test',
      },
      {
        kind: 'user',
        userId: admin,
        platformRole: 'admin',
        capability: 'creator',
        email: 'admin@example.test',
      },
    ]);
    deps.registry.trackerTickets = async (_repo, state) => ({
      stale: false,
      tickets:
        state === 'open'
          ? [
              {
                ticket: '10',
                title: 'Road',
                labels: ['game:forest'],
                closedAt: null,
                updatedAt: at,
                outcome: '',
                url: '',
              },
            ]
          : [],
    });
    const read = vi.fn(async (_principal: string, scope: { key: string }) => ({
      repository: 'owner/repo',
      tickets: [{ number: scope.key === 'roads' ? 10 : 11, feature: scope.key }],
    }));
    deps.aiurClientForGame = async () =>
      ({ buildOrderFeatures: async () => ['roads', 'other'], scopedBuildOrder: read }) as never;
    const { app } = await makeApp(deps);
    const url = `/api/v1/games/${game}/build-order`;
    expect(await (await app.request(url, { headers: asUser(user) })).json()).toEqual({ features: ['roads'] });
    expect((await app.request(`${url}/roads`, { headers: asUser(user) })).status).toBe(200);
    expect((await app.request(`${url}/roads`, { headers: asUser(admin) })).status).toBe(200);
    read.mockResolvedValueOnce({
      repository: 'owner/repo',
      tickets: [
        { number: 10, feature: 'roads' },
        { number: 11, feature: 'roads' },
      ],
    });
    expect((await app.request(`${url}/roads`, { headers: asUser(user) })).status).toBe(404);
    read.mockResolvedValueOnce({ repository: 'other/repo', tickets: [{ number: 10, feature: 'roads' }] });
    expect((await app.request(`${url}/roads`, { headers: asUser(user) })).status).toBe(404);
    expect((await app.request(url)).status).toBe(401);
    expect((await app.request(url, { headers: asUser(player) })).status).toBe(403);
    deps.registry.trackerTickets = async () => ({ stale: true, tickets: [] });
    expect((await app.request(`${url}/roads`, { headers: asUser(user) })).status).toBe(503);

    deps.db.update(schema.games).set({ githubOwner: null, githubRepo: null }).where(eq(schema.games.id, game)).run();
    const unlinked = await app.request(url, { headers: asUser(user) });
    expect(unlinked.status).toBe(200);
    expect(await unlinked.json()).toEqual({ features: [] });
  });
});
