import { expect, it } from 'vitest';

import { createGameRow } from '../src/games/games.js';
import { asUser, installUsers, makeApp, makeDeps, seedAccounts, type TestUser } from './helpers.js';

const admin: TestUser = {
  kind: 'user',
  userId: 'u-admin',
  displayName: 'Ari',
  email: 'ari@example.test',
  platformRole: 'admin',
  capability: 'creator',
};
const maker: TestUser = { ...admin, userId: 'u-maker', email: 'kit@example.test', platformRole: 'none' };

/* Compiling a query costs more than running it, and the server answers nobody else meanwhile (#5091). */
it('compiles no query again for each game in the list', async () => {
  const deps = makeDeps();
  installUsers(deps, [admin, maker]);
  seedAccounts(deps, [admin, maker]);
  const { app } = await makeApp(deps);
  const prepare = deps.sqlite.prepare.bind(deps.sqlite);
  let compiled = 0;
  deps.sqlite.prepare = ((source: string) => {
    compiled += 1;
    return prepare(source);
  }) as typeof deps.sqlite.prepare;

  const addGames = (count: number) => {
    for (let n = 0; n < count; n += 1) {
      const game = createGameRow(deps.db, { ownerId: maker.userId, title: `Game ${n}`, repoVisibility: 'private' });
      const repository = `UPDATE games SET github_owner = 'kit', github_repo = id, repo_url = 'https://example.test/' || id WHERE id = ?`;
      deps.sqlite.prepare(repository).run(game.id);
    }
  };
  const list = async () => {
    compiled = 0;
    const answer = await app.request('/api/v1/games', { headers: asUser(admin.userId) });
    const { games } = (await answer.json()) as { games: unknown[] };
    return { games: games.length, compiled };
  };

  addGames(2);
  await list();
  const few = await list();
  addGames(10);
  const many = await list();
  expect([few.games, many.games]).toEqual([2, 12]);
  expect(many.compiled).toBe(few.compiled);
});
