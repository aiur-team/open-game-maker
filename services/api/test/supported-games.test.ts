import { describe, expect, it } from 'vitest';
import { SupportedGamesCatalog } from '@ogm/contracts';

import { coreVersion } from '../../../packages/core-release/src/version.js';
import { createApp } from '../src/app/app.js';
import { createGameRow } from '../src/games/games.js';
import { createSupportedGamesRoutes } from '../src/supported-games/routes.js';
import { asUser, installUsers, INTERNAL_TOKEN, makeApp, makeDeps, type TestUser } from './helpers.js';

const user: TestUser = {
  kind: 'user',
  userId: 'creator',
  displayName: 'Creator',
  email: 'creator@example.test',
  platformRole: 'none',
  capability: 'creator',
};
const commit = 'a'.repeat(40);
const fixture = {
  schemaVersion: 1,
  games: [
    {
      id: 'fixture-game',
      title: 'Fixture game',
      description: 'An original test fixture.',
      media: [{ kind: 'image', url: 'https://example.test/image.png', alt: 'Game view', credit: 'Author' }],
      releases: [
        {
          version: '1.0.0',
          upstream: { repository: 'https://example.test/game', revision: commit, version: 'v1' },
          licenses: [{ name: 'MIT', scope: 'Source and assets' }],
          recipe: {
            repository: 'https://example.test/recipe',
            revision: commit,
            path: 'recipe.json',
            sha256: 'c'.repeat(64),
            patches: [],
          },
          shims: [
            {
              package: '@gm/sdk',
              entry: '@gm/sdk/shim-mgba',
              version: '0.0.0-core.aaaaaaaaaaaa',
              coreRevision: commit,
            },
          ],
          compatibility: {
            devices: ['Desktop browser'],
            controls: ['Keyboard'],
            editor: 'Chat editing',
            saves: 'Battery saves',
            limitations: [],
          },
          verification: { date: '2026-12-10', evidence: 'https://example.test/proof' },
        },
      ],
    },
  ],
};

describe('supported games routes', () => {
  it.each(['0.0.0', '0.0.0-alpha.1'])('accepts the core release version generated for %s', (manifestVersion) => {
    const entry = structuredClone(fixture);
    entry.games[0]!.releases[0]!.shims[0]!.version = coreVersion(manifestVersion, commit);
    expect(SupportedGamesCatalog.safeParse(entry).success).toBe(true);
  });

  it('serves only authenticated, complete catalog entries and returns 404 for unknown ids', async () => {
    const deps = makeDeps();
    installUsers(deps, [user]);
    const app = createApp(deps);
    app.route('/api/v1/supported-games', createSupportedGamesRoutes(fixture));
    const path = '/api/v1/supported-games';
    expect((await app.request(path)).status).toBe(401);
    expect((await app.request(`${path}/fixture-game`)).status).toBe(401);
    const serviceHeaders = { authorization: `Bearer ${INTERNAL_TOKEN}`, 'x-ogm-service': 'builder' };
    expect((await app.request(path, { headers: serviceHeaders })).status).toBe(403);
    expect((await app.request(`${path}/fixture-game`, { headers: serviceHeaders })).status).toBe(403);
    const headers = asUser(user.userId);
    const list = await app.request(path, { headers });
    expect(list.status).toBe(200);
    expect(list.headers.get('cache-control')).toBe('no-store');
    expect(await list.json()).toEqual(fixture);
    expect(await (await app.request(`${path}/fixture-game`, { headers })).json()).toEqual({ game: fixture.games[0] });
    expect((await app.request(`${path}/missing`, { headers })).status).toBe(404);
    expect((await app.request(path, { method: 'POST', headers })).status).toBe(404);
  });

  it('mounts the curated catalog independently from the installed Games list', async () => {
    const deps = makeDeps();
    installUsers(deps, [user]);
    createGameRow(deps.db, { ownerId: user.userId, title: 'Installed game', repoVisibility: 'private' });
    const { app } = await makeApp(deps);
    const headers = asUser(user.userId);
    const supported = await app.request('/api/v1/supported-games', { headers });
    expect(supported.status).toBe(200);
    expect(await supported.json()).toEqual({ schemaVersion: 1, games: [] });
    const installed = await (await app.request('/api/v1/games', { headers })).json();
    expect(installed).toMatchObject({ games: [{ title: 'Installed game' }] });
  });

  it('refuses invalid curated data when the routes are created', () => {
    expect(() => createSupportedGamesRoutes({ ...fixture, games: [fixture.games[0], fixture.games[0]] })).toThrow();
  });
});
