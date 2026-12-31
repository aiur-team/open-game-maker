import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { createGameRow, provisionGame } from '../src/games/games.js';
import { CommitServiceRepoProvisioner } from '../src/games/repo-provisioner.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const creator: TestUser = {
  kind: 'user',
  userId: 'u-creator',
  displayName: 'Creator',
  email: 'creator@example.com',
  platformRole: 'none',
  capability: 'creator',
};
const seedUsers = (deps: ReturnType<typeof makeDeps>) => installUsers(deps, [creator]);
async function createGame(app: Awaited<ReturnType<typeof makeApp>>['app'], user = creator) {
  return app.request('/api/v1/games', {
    method: 'POST',
    headers: { ...asUser(user.userId), 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Castle Game', repoVisibility: 'private' }),
  });
}

describe('New Game with a repository per game', () => {
  const commitService = (calls: Record<string, unknown>[]) =>
    new CommitServiceRepoProvisioner({
      baseUrl: 'http://127.0.0.1:4301',
      token: 'token',
      instanceRepo: { owner: 'instance', name: 'games' },
      fetch: async (_input, init) => {
        const op = JSON.parse(String(init?.body)) as Record<string, unknown>;
        calls.push(op);
        const repository = op.ownRepository ? { repository: { owner: 'instance', name: 'moonlit-adventure' } } : {};
        return Response.json({ ok: true, sha: 'a'.repeat(40), ...repository });
      },
    });

  it('registers the repository the commit service made, and stays off until it is turned on', async () => {
    for (const newGameOwnRepository of [undefined, true]) {
      const deps = makeDeps();
      seedUsers(deps);
      deps.config.newGameOwnRepository = newGameOwnRepository;
      const calls: Record<string, unknown>[] = [];
      deps.registry.repoProvisioner = commitService(calls);
      const { app } = await makeApp(deps);
      expect((await createGame(app)).status).toBe(201);
      const game = deps.db.select().from(schema.games).get()!;
      if (newGameOwnRepository) {
        expect(calls).toMatchObject([{ kind: 'create_game', ownRepository: true }]);
        expect(game).toMatchObject({
          githubOwner: 'instance',
          githubRepo: 'moonlit-adventure',
          githubPath: '',
          repoUrl: 'https://github.com/instance/moonlit-adventure',
          repoVisibility: 'private',
        });
      } else {
        expect(calls[0]).not.toHaveProperty('ownRepository');
        expect(game).toMatchObject({ githubRepo: 'games', githubPath: `games/${game.slug}` });
      }
    }
  });

  it('keeps a QA test game in the shared repository, where QA can remove it', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.config.newGameOwnRepository = true;
    const calls: Record<string, unknown>[] = [];
    deps.registry.repoProvisioner = commitService(calls);
    const row = createGameRow(deps.db, { ownerId: creator.userId, title: 'QA Review', repoVisibility: 'private' });
    const game = deps.db.update(schema.games).set({ test: true }).where(eq(schema.games.id, row.id)).returning().get();
    expect(await provisionGame(deps, game)).toMatchObject({ githubRepo: 'games', githubPath: `games/${row.slug}` });
    expect(calls[0]).not.toHaveProperty('ownRepository');
  });

  it('does not register a repository the commit service did not name', async () => {
    const provisioner = new CommitServiceRepoProvisioner({
      baseUrl: 'http://127.0.0.1:4301',
      token: 'token',
      instanceRepo: { owner: 'instance', name: 'games' },
      fetch: async () => Response.json({ ok: true, sha: 'a'.repeat(40) }),
    });
    const game = { id: 'g-1', title: 'Castle', slug: 'castle', visibility: 'private', ownRepository: true } as const;
    await expect(provisioner.provision(game)).rejects.toThrow('returned no game repository');
  });
});
