import { describe, expect, it, vi } from 'vitest';
import { schema } from '@ogm/db';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const provisioning = vi.hoisted(() => ({ value: false }));
vi.mock('../src/games/games.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/games/games.js')>()),
  isGameProvisioning: () => provisioning.value,
}));

const creator = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X7';
const user: TestUser = {
  kind: 'user',
  userId: creator,
  email: 'creator@example.test',
  displayName: 'Creator',
  platformRole: 'none',
  capability: 'creator',
};

async function appWithGame(repoUrl: string | null) {
  const deps = makeDeps();
  installUsers(deps, [user]);
  deps.db
    .insert(schema.games)
    .values({
      id: 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9',
      ownerId: creator,
      slug: 'fixture',
      githubPath: 'games/fixture',
      repoUrl,
      title: 'Fixture',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: '2026-11-01T00:00:00.000Z',
    })
    .run();
  const { app } = await makeApp(deps);
  return (await app.request('/api/v1/games/g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9/scenery/source', {
    headers: asUser(creator),
  })) as Response;
}

/* #3499: the editor opens a New Game whose creation failed on an empty scene, so it must tell that game apart from a
   created game whose checkout is offline, which stays an error the editor retries. */
describe('scenery source without a checkout', () => {
  it('reports a game whose creation failed as not created', async () => {
    const response = await appWithGame(null);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: 'game_not_created' });
  });
  it('keeps a game still being created unavailable, so the editor keeps waiting for its scenery', async () => {
    provisioning.value = true;
    try {
      const response = await appWithGame(null);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ error: 'scenery_source_unavailable' });
    } finally {
      provisioning.value = false;
    }
  });
  it('keeps a created game with no checkout unavailable', async () => {
    const response = await appWithGame('https://github.com/example/repo');
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: 'scenery_source_unavailable' });
  });
});
