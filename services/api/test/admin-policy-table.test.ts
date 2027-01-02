import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { seededApp, X, Y } from './admin-fixture.js';
import type { TestUser } from './helpers.js';

// Every admin route against the four actors. Admin sees and does everything (core#2272), so Y's admin reaches X's rows.
type Actor = 'owner' | 'admin' | 'member' | 'otherAdmin';
const ACTORS: Record<Actor, TestUser> = { owner: X.owner, admin: X.admin, member: X.player, otherAdmin: Y.admin };
type Row = {
  method: string;
  path: string;
  body?: unknown;
  seed?: (deps: Awaited<ReturnType<typeof seededApp>>['deps']) => void;
  expect: Record<Actor, number>;
};

function allowTester(deps: Awaited<ReturnType<typeof seededApp>>['deps']) {
  deps.db
    .insert(schema.allowedUsers)
    .values({ email: X.player.email, role: 'player', addedBy: X.owner.userId, addedAt: '2026-01-01T00:00:00.000Z' })
    .onConflictDoNothing()
    .run();
}

const ok = (status: number, other = 200) => ({ owner: status, admin: status, member: 403, otherAdmin: other });
const missingImport = 'imp_60df2d99-605f-486f-911f-26e467739511';
const ROUTES: Row[] = [
  { method: 'GET', path: '/invites', expect: ok(200) },
  { method: 'DELETE', path: `/invites/${X.invite}`, expect: ok(204, 204) },
  { method: 'GET', path: '/settings', expect: ok(200) },
  { method: 'PATCH', path: '/settings', body: { unitLabel: 'stars' }, expect: ok(200) },
  { method: 'GET', path: '/allowances', expect: ok(200) },
  { method: 'PUT', path: `/allowances/${X.player.userId}`, body: { dailyMicroUsd: 1_000 }, expect: ok(200) },
  { method: 'GET', path: '/budget', expect: ok(200) },
  { method: 'GET', path: '/games?includeDelisted=1', expect: ok(200) },
  {
    method: 'POST',
    path: '/games/import',
    body: {
      title: 'Registered Game',
      repo: { owner: 'open-games', name: 'games', path: 'games/registered-game' },
      daemon: {
        port: 4021,
        checkoutPath: '/srv/open-games',
        unit: 'ogm-aiur@open-games.service',
        envFile: '/srv/config/ogm-aiur@open-games.env',
      },
      repoVisibility: 'public',
    },
    expect: ok(201, 201),
  },
  { method: 'GET', path: '/games/import/search?q=x', expect: ok(422, 422) },
  { method: 'POST', path: '/games/import/repository', body: { repository: 'x' }, expect: ok(400, 400) },
  { method: 'POST', path: '/game-imports', expect: ok(422, 422) },
  { method: 'GET', path: `/game-imports/${missingImport}`, expect: ok(404, 404) },
  { method: 'POST', path: `/game-imports/${missingImport}/cancel`, expect: ok(404, 404) },
  // Admin > Games lists every game to a platform admin, so its row actions reach X's game too.
  { method: 'POST', path: `/games/${X.game}/delist`, expect: ok(200, 200) },
  { method: 'POST', path: `/games/${X.game}/relist`, expect: ok(200, 200) },
  {
    method: 'POST',
    path: `/games/${X.game}/flag-abuse`,
    body: { reason: 'spam' },
    expect: ok(201, 201),
  },
  // Platform admins grant early access to any game, so another admin reaches X's game here.
  { method: 'GET', path: `/games/${X.game}/early-access`, expect: ok(200, 200) },
  {
    method: 'POST',
    path: `/games/${X.game}/early-access`,
    body: { email: X.player.email },
    seed: allowTester,
    expect: ok(204, 204),
  },
  {
    method: 'PUT',
    path: `/games/${X.game}/early-access/${X.player.userId}`,
    seed: allowTester,
    expect: ok(204, 204),
  },
  { method: 'DELETE', path: `/games/${X.game}/early-access/${X.player.userId}`, expect: ok(204, 204) },
  { method: 'GET', path: '/builds', expect: ok(200) },
  { method: 'GET', path: '/gameplay', expect: ok(200) },
  { method: 'GET', path: '/costs', expect: ok(200) },
  { method: 'PATCH', path: '/costs/netlify', body: { limitUsd: 5, autoStop: false }, expect: ok(200) },
  { method: 'POST', path: '/costs/netlify/stop', body: {}, expect: ok(200) },
  { method: 'POST', path: '/costs/netlify/resume', body: {}, expect: ok(200) },
  { method: 'PATCH', path: '/gameplay', body: { paidApisDuringGameplay: false }, expect: ok(200) },
  { method: 'GET', path: '/assets', expect: ok(200) },
  { method: 'PATCH', path: '/assets', body: { originals: 'licence' }, expect: ok(200) },
  { method: 'GET', path: '/intake', expect: ok(200) },
  { method: 'GET', path: '/mail?unopened=1', expect: ok(200) },
  { method: 'GET', path: `/mail/${X.mail}`, expect: ok(200) },
  { method: 'POST', path: `/mail/${X.mail}/opened`, expect: ok(204, 204) },
  { method: 'GET', path: '/users', expect: ok(200) },
  {
    method: 'POST',
    path: '/users',
    body: { email: 'guest@example.com', role: 'player' },
    expect: ok(201, 201),
  },
  {
    method: 'PATCH',
    path: '/users/guest@example.com',
    body: { role: 'maker' },
    expect: ok(404, 404),
  },
  { method: 'DELETE', path: '/users/guest@example.com', expect: ok(404, 404) },
  {
    method: 'PUT',
    path: '/users/guest@example.com/weekly-budget',
    body: { newGames: 2 },
    expect: ok(404, 404),
  },
  {
    method: 'POST',
    path: '/users/guest@example.com/invite',
    body: {},
    expect: ok(404, 404),
  },
];

const PARAM: Record<string, string> = { u: ':userId', g: ':id', i: ':id', m: ':id' };

const X_IDS = [
  X.game,
  X.invite,
  X.mail,
  'friend@example.com',
  ...[X.owner, X.admin, X.admin2, X.creator, X.player].map((u) => u.userId),
];

const rows = ROUTES.flatMap((route) =>
  (Object.keys(ACTORS) as Actor[]).map((actor) => ({ ...route, actor, status: route.expect[actor] })),
);

describe('admin policy table', () => {
  it('covers every mounted admin route', async () => {
    const { app } = await seededApp();
    const mounted = app.routes
      .filter((route) => route.path.startsWith('/api/v1/admin/'))
      .map((route) => `${route.method} ${route.path.replace('/api/v1/admin', '')}`);
    const template = (path: string) =>
      path
        .split('?')[0]
        .replace('/costs/netlify', '/costs/:id')
        .replace(/\/users\/[^/]+/, '/users/:email')
        .replace(`/game-imports/${missingImport}`, '/game-imports/:id')
        .replace(/\/(u|g|i|m)-[a-z0-9]+/g, (_, kind: string) => `/${PARAM[kind]}`);
    expect(new Set(ROUTES.map((row) => `${row.method} ${template(row.path)}`))).toEqual(new Set(mounted));
  });

  it.each(rows)('$method $path as $actor -> $status', async ({ method, path, body, seed, actor, status }) => {
    const { call, deps } = await seededApp();
    seed?.(deps);
    const response = await call(ACTORS[actor], method, path, body);
    expect(response.status).toBe(status);
    if (method === 'GET' && path === `/mail/${X.mail}`) {
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    }
    // A 404 must come from an admin route refusing X's id, not from a missing route.
    if (status === 404)
      expect(((await response.clone().json()) as { error: string }).error).toMatch(/^[a-z]+_not_found$/);
    if (actor === 'otherAdmin' && status < 300) {
      const text = await response.text();
      if (path === '/games?includeDelisted=1' || /\/(delist|relist|flag-abuse)$/.test(path))
        expect(text).toContain(X.game);
      // Budgets and the allow list are instance-wide (core#2272): every admin sees every account.
      else if (
        (method === 'GET' && /^\/(allowances|budget|users)$/.test(path)) ||
        path === `/allowances/${X.player.userId}`
      )
        expect(text).toContain(X.player.userId);
      // Invitations and the mail of non-admin accounts and pending invitees are the instance's too.
      else if (method === 'GET' && path === '/invites') expect(text).toContain(X.invite);
      else if (method === 'GET' && path.startsWith('/mail')) expect(text).toContain(X.mail);
      else for (const id of X_IDS) expect(text).not.toContain(id);
    }
  });
});
