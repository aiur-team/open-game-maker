import { describe, expect, it } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

describe('Command access', () => {
  it('checks ownership before requiring a fresh agent proof', async () => {
    const deps = makeDeps();
    deps.config.instanceOwnerId = 'owner';
    deps.registry.principalResolvers.push(async (c) => ({
      kind: 'user',
      userId: c.req.header('x-test-user') ?? '',
      platformRole: 'admin',
      capability: 'creator',
    }));
    const { app } = await makeApp(deps);
    const nonOwner = await app.request('/api/v1/me/commands', { headers: asUser('family') });
    expect(nonOwner.status).toBe(403);
    expect(await nonOwner.json()).toEqual({ error: 'forbidden' });
    const owner = await app.request('/api/v1/me/commands', { headers: asUser('owner') });
    expect(owner.status).toBe(401);
    expect(await owner.json()).toEqual({ error: 'fresh_sign_in_required' });
  }, 120_000);

  it('rejects anonymous users, players, and non-owner creators on every Command entry point', async () => {
    const deps = makeDeps();
    deps.config.instanceOwnerId = 'owner';
    installUsers(deps, [
      {
        kind: 'user',
        userId: 'player',
        platformRole: 'none',
        capability: 'player',
        email: 'player@example.test',
      },
      {
        kind: 'user',
        userId: 'creator',
        platformRole: 'none',
        capability: 'creator',
        email: 'creator@example.test',
      },
    ]);
    const { app } = await makeApp(deps);
    const routes = [
      ['GET', '/api/v1/games/g/commands'],
      ['GET', '/api/v1/me/commands'],
      ['GET', '/api/v1/games/g/reviews'],
      ['GET', '/api/v1/games/g/review-drafts'],
      ['PUT', '/api/v1/games/g/review-drafts/key'],
      ['POST', '/api/v1/games/g/commands/c/missing-media'],
      ['POST', '/api/v1/games/g/commands/c/answer'],
      ['GET', '/api/v1/jobs/j/commands/budget'],
      ['POST', '/api/v1/jobs/j/commands/c/answer'],
      ['POST', '/api/v1/jobs/j/commands/c/skip'],
      ['POST', '/api/v1/jobs/j/decide'],
      ['POST', '/api/v1/games/g/review-rounds/r/missing-media'],
      ['POST', '/api/v1/games/g/review-rounds/r/answer'],
      ['POST', '/api/v1/games/g/previews/1/answer'],
    ] as const;
    for (const [method, path] of routes) {
      expect((await app.request(path, { method })).status, path).toBe(401);
      for (const user of ['player', 'creator']) {
        expect((await app.request(path, { method, headers: asUser(user) })).status, `${user}: ${path}`).toBe(403);
      }
    }
  }, 120_000);
});
