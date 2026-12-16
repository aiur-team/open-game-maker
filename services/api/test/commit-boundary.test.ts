import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { INTERNAL_TOKEN, makeApp, makeDeps } from './helpers.js';

const now = new Date('2026-11-01T00:00:00.000Z');
const headers = {
  authorization: `Bearer ${INTERNAL_TOKEN}`,
  'x-ogm-service': 'commit',
};

function seed(deps: ReturnType<typeof makeDeps>): void {
  deps.db
    .insert(schema.user)
    .values([
      {
        id: 'u-owner',
        name: 'Alice Example',
        email: 'alice@example.com',
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'u-member',
        name: 'Bob Example',
        email: 'bob@example.com',
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();
  deps.db
    .insert(schema.games)
    .values({
      id: 'game-1',
      ownerId: 'u-owner',
      title: 'Castle Game',
      slug: 'castle-game',
      visibility: 'private',
      githubOwner: 'instance',
      githubRepo: 'games',
      githubPath: 'games/castle-game',
      repoVisibility: 'private',
      repoUrl: 'https://github.com/instance/games',
      createdAt: now.toISOString(),
    })
    .run();
}

describe('commit boundary internal routes', () => {
  it('lists active game repositories and returns in-memory PII terms for a game family', async () => {
    const deps = makeDeps();
    seed(deps);
    const { app } = await makeApp(deps);

    const repositories = await app.request('/internal/games/active-repos', { headers });
    expect(repositories.status).toBe(200);
    expect(await repositories.json()).toEqual({
      repositories: [
        {
          gameId: 'game-1',
          owner: 'instance',
          name: 'games',
          visibility: 'private',
          path: 'games/castle-game',
          slug: 'castle-game',
        },
      ],
    });

    const terms = await app.request('/internal/games/game-1/pii-terms', { headers });
    expect(terms.status).toBe(200);
    expect(await terms.json()).toEqual({
      terms: ['Alice Example', 'alice@example.com', 'Bob Example', 'bob@example.com'],
    });
  });

  it('resolves one game to its folder in the instance repository', async () => {
    const deps = makeDeps();
    seed(deps);
    // A row written before the instance monorepo has no recorded folder: it falls back to the slug and the instance repo.
    deps.db
      .insert(schema.games)
      .values({
        id: 'game-legacy',
        ownerId: 'u-owner',
        title: 'Legacy',
        slug: 'legacy-game',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: now.toISOString(),
      })
      .run();
    const { app } = await makeApp(deps);

    const registered = await app.request('/internal/games/game-1/repo', { headers });
    expect(registered.status).toBe(200);
    expect(await registered.json()).toEqual({
      gameId: 'game-1',
      owner: 'instance',
      name: 'games',
      visibility: 'private',
      path: 'games/castle-game',
      slug: 'castle-game',
    });

    expect(await (await app.request('/internal/games/game-legacy/repo', { headers })).json()).toMatchObject({
      gameId: 'game-legacy',
      owner: 'instance',
      name: 'games',
      path: 'games/legacy-game',
      slug: 'legacy-game',
    });
    expect((await app.request('/internal/games/missing/repo', { headers })).status).toBe(404);
  });

  it('allows only the commit service and does not expose unknown games', async () => {
    const deps = makeDeps();
    seed(deps);
    const { app } = await makeApp(deps);

    expect((await app.request('/internal/games/active-repos')).status).toBe(401);
    expect(
      (
        await app.request('/internal/games/active-repos', {
          headers: { authorization: `Bearer ${INTERNAL_TOKEN}`, 'x-ogm-service': 'builder' },
        })
      ).status,
    ).toBe(403);
    expect((await app.request('/internal/games/missing/pii-terms', { headers })).status).toBe(404);
  });
});
describe('commit boundary profile terms', () => {
  it('omits only role labels for known QA accounts from the protected terms', async () => {
    const deps = makeDeps();
    seed(deps);
    const accounts = [
      { name: 'QA Player', email: 'qa-player@example.invalid', role: 'player', addedBy: 'u-admin:qa:old-run' },
      { name: 'QA Maker', email: 'qa-maker@example.invalid', role: 'maker', addedBy: 'qa-health' },
      { name: 'QA Admin', email: 'qa-admin@example.invalid', role: 'admin', addedBy: 'u-admin' },
      { name: 'QA Player', email: 'human-player@example.invalid', role: 'player', addedBy: 'u-admin' },
      { name: 'Casey Example', email: 'renamed-qa@example.invalid', role: 'player', addedBy: 'qa' },
    ] as const;
    for (const { name, email, role, addedBy } of accounts) {
      deps.db.insert(schema.allowedUsers).values({ email, role, addedBy, addedAt: now.toISOString() }).run();
      deps.db
        .insert(schema.user)
        .values({ id: email, name, email, emailVerified: true, createdAt: now, updatedAt: now })
        .run();
    }
    deps.db.insert(schema.qaUsers).values({ email: accounts[2].email }).run();
    const { app } = await makeApp(deps);

    const response = await app.request('/internal/games/game-1/pii-terms', { headers });
    expect(response.status).toBe(200);
    const { terms } = await response.json<{ terms: string[] }>();
    expect(terms.toSorted()).toEqual(
      [
        'Alice Example',
        'alice@example.com',
        'Bob Example',
        'bob@example.com',
        'QA Player',
        'Casey Example',
        ...accounts.map(({ email }) => email),
      ].sort(),
    );
  });
});
