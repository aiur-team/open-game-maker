import { beforeAll, describe, expect, it } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const user = (name: string, capability: 'creator' | 'player', platformRole: TestUser['platformRole'] = 'none') =>
  ({
    kind: 'user',
    userId: `u_${name}`,
    email: `${name}@example.test`,
    displayName: name,
    capability,
    platformRole,
  }) as const;
// An invited editor is a maker too: an account that becomes a player loses its edit access (auth/allow-list.ts).
const makers = [
  user('maker', 'creator'),
  user('maintainer', 'creator', 'maintainer'),
  user('admin', 'creator', 'admin'),
];
const player = user('player', 'player');

const deps = makeDeps();
installUsers(deps, [...makers, player]);
let app: Awaited<ReturnType<typeof makeApp>>['app'];
let routes: { method: string; path: string }[];

beforeAll(async () => {
  ({ app } = await makeApp(deps));
  // The routes that are really mounted, so a new one is checked here without being named.
  const seen = new Map(
    app.routes
      .filter(({ method, path }) => method !== 'ALL' && path.startsWith('/api/catalog'))
      .map(({ method, path }) => [`${method} ${path}`, { method, path: path.replace(/:[^/]+/gu, 'x') }]),
  );
  routes = [...seen.values()];
}, 60_000);

const ask = ({ method, path }: { method: string; path: string }, userId?: string) =>
  app.request(path, {
    method,
    headers: { ...(userId ? asUser(userId) : {}), 'content-type': 'application/json' },
    ...(method === 'POST' ? { body: '{}' } : {}),
  });

describe('the asset catalogue follows the maker role', { timeout: 60_000 }, () => {
  it('covers the routes that are mounted', () => {
    expect(routes.length).toBeGreaterThanOrEqual(14);
    expect(routes).toContainEqual({ method: 'GET', path: '/api/catalog/style-families' });
    expect(routes).toContainEqual({ method: 'GET', path: '/api/catalog/assets/x/media/x' });
  });

  it('answers no route signed out or to a player', async () => {
    for (const route of routes) {
      expect([route, (await ask(route)).status]).toEqual([route, 401]);
      const refused = await ask(route, player.userId);
      expect([route, refused.status, await refused.json()]).toEqual([route, 403, { error: 'forbidden' }]);
    }
  });

  it('lets makers, maintainers and admins through to every route', async () => {
    for (const { userId } of makers)
      for (const route of routes)
        expect([route, [401, 403].includes((await ask(route, userId)).status)]).toEqual([route, false]);
  });

  it('refuses a route that nobody gave a rule', async () => {
    app = (await makeApp(deps)).app;
    app.get('/api/catalog/new-route', (c) => c.text('open'));
    const added = { method: 'GET', path: '/api/catalog/new-route' };
    expect((await ask(added)).status).toBe(401);
    expect((await ask(added, player.userId)).status).toBe(403);
    expect((await ask(added, makers[0]!.userId)).status).toBe(200);
    // Spelled another way, the address reaches either the same rule or no route.
    for (const path of [
      '/api/%63atalog/new-route',
      '/api//catalog/new-route',
      '/api/catalog//new-route',
      '/api/catalog/./new-route',
    ])
      expect([path, (await ask({ method: 'GET', path }, player.userId)).status]).not.toEqual([path, 200]);
  });
});
