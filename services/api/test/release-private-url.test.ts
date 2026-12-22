import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';
import { createApp } from '../src/app/app.js';
import releaseRoutes from '../src/releases/routes.js';
import { publish } from '../src/releases/service.js';
import { signIn } from './auth-helpers.js';
import { asUser, makeApp } from './helpers.js';
import { ids, insertBuild, now, setup } from './release-fixtures.js';

it.each([
  { visibility: 'private' as const, releaseState: 'released' as const, gate: false, withoutMainBuild: 404 },
  { visibility: 'listed' as const, releaseState: 'coming_soon' as const, gate: false, withoutMainBuild: 200 },
  { visibility: 'private' as const, releaseState: 'released' as const, gate: true, withoutMainBuild: 200 },
])('returns an app play URL for a $visibility $releaseState release (gate=$gate)', async (row) => {
  const { gate, withoutMainBuild, ...settings } = row;
  const { deps, source, runtime } = setup();
  deps.config.artifactReleaseGate = gate;
  const buildId = insertBuild(deps, source);
  deps.db.update(schema.branches).set({ latestBuildId: buildId }).where(eq(schema.branches.id, ids.main)).run();
  deps.db.update(schema.games).set(settings).where(eq(schema.games.id, ids.game)).run();
  deps.registry.principalResolvers.push(async (c) =>
    c.req.header('cookie') === 'session=owner'
      ? {
          kind: 'user',
          userId: ids.user,
          displayName: 'Owner',
          platformRole: 'none',
          capability: 'creator',
        }
      : null,
  );
  const release = await publish(deps, runtime, { gameId: ids.game, buildId, actor: ids.user });
  const app = createApp(deps);
  app.route('/', releaseRoutes);
  const response = await app.request(`/api/v1/games/${ids.game}/published`, {
    headers: { cookie: 'session=owner', 'if-none-match': `"${release.id}"` },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  const { buildUrl } = (await response.json()) as { buildUrl: string };
  expect(buildUrl).toBe(new URL(`/g/${ids.game}?build=${buildId}&mode=play&slice=1`, deps.config.appOrigin).href);
  deps.db.update(schema.branches).set({ latestBuildId: null }).where(eq(schema.branches.id, ids.main)).run();
  const unavailable = await app.request(`/api/v1/games/${ids.game}/published`, {
    headers: { cookie: 'session=owner' },
  });
  expect(unavailable.status).toBe(withoutMainBuild);
});

it('checks access to a private release for an invited player', async () => {
  const { deps, source, runtime } = setup();
  const buildId = insertBuild(deps, source);
  deps.db.update(schema.branches).set({ latestBuildId: buildId }).where(eq(schema.branches.id, ids.main)).run();
  const player = 'u_00000000-0000-4000-8000-000000000088';
  deps.db
    .insert(schema.invitations)
    .values({
      id: 'invite_private',
      kind: 'play',
      email: 'player@example.test',
      tokenHash: 'hash',
      gameId: ids.game,
      inviterId: ids.user,
      expiresAt: now,
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.gameGrants)
    .values({ gameId: ids.game, userId: player, sourceInviteId: 'invite_private' })
    .run();
  deps.registry.principalResolvers.push(async (c) =>
    c.req.header('cookie') === 'session=player'
      ? {
          kind: 'user',
          userId: player,
          displayName: 'Player',
          platformRole: 'none',
          capability: 'player',
        }
      : null,
  );
  await publish(deps, runtime, { gameId: ids.game, buildId, actor: ids.user });
  const app = createApp(deps);
  app.route('/', releaseRoutes);
  const response = await app.request(`/api/v1/games/${ids.game}/published`, { headers: { cookie: 'session=player' } });
  expect(response.status).toBe(200);
  const { buildUrl } = (await response.json()) as { buildUrl: string };
  expect(buildUrl).toBe(new URL(`/g/${ids.game}?build=${buildId}&mode=play&slice=1`, deps.config.appOrigin).href);
  deps.config.allowLegacyFrameAssets = true;
  const legacy = await app.request(`/api/v1/games/${ids.game}/published`, { headers: { cookie: 'session=player' } });
  expect(legacy.status).toBe(200);
  expect(legacy.headers.get('cache-control')).toBe('private, no-store');
  const { buildUrl: legacyUrl } = (await legacy.json()) as { buildUrl: string };
  const { origin, pathname } = new URL(legacyUrl);
  expect(origin).toBe(deps.config.gamesOrigin);
  expect(pathname).toMatch(new RegExp(`^/d/${ids.game}/${buildId}/[A-Za-z0-9_-]+/$`, 'u'));
  // Dropping the player's invitation grant revokes subsequent release access.
  deps.db.delete(schema.gameGrants).where(eq(schema.gameGrants.userId, player)).run();
  expect(
    (await app.request(`/api/v1/games/${ids.game}/published`, { headers: { cookie: 'session=player' } })).status,
  ).not.toBe(200);
});

it('requires a real authenticated session for the release play URL', async () => {
  const { deps, source, runtime } = setup();
  const buildId = insertBuild(deps, source);
  deps.db.update(schema.branches).set({ latestBuildId: buildId }).where(eq(schema.branches.id, ids.main)).run();
  const { app } = await makeApp(deps);
  const outbox = () =>
    deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
  const { session } = await signIn(app, outbox, 'kevin@example.com');
  const user = deps.db.select().from(schema.user).where(eq(schema.user.email, 'kevin@example.com')).get()!;
  deps.db.update(schema.games).set({ ownerId: user.id }).where(eq(schema.games.id, ids.game)).run();
  await publish(deps, runtime, { gameId: ids.game, buildId, actor: user.id });
  const response = await app.request(`/api/v1/games/${ids.game}/published`, { headers: { cookie: session } });
  expect(response.status).toBe(200);
  const { buildUrl } = (await response.json()) as { buildUrl: string };
  expect(buildUrl).toBe(new URL(`/g/${ids.game}?build=${buildId}&mode=play&slice=1`, deps.config.appOrigin).href);
  deps.db.delete(schema.session).where(eq(schema.session.userId, user.id)).run();
  expect((await app.request(`/api/v1/games/${ids.game}/published`, { headers: { cookie: session } })).status).toBe(401);
});

it.each([true, false])('keeps a listed release pinned when main advances (legacy=%s)', async (legacy) => {
  const { deps, source, runtime } = setup();
  deps.config.allowLegacyFrameAssets = legacy;
  deps.config.requireGameGrants = true;
  deps.db
    .update(schema.games)
    .set({ visibility: 'listed', releaseState: 'released' })
    .where(eq(schema.games.id, ids.game))
    .run();
  insertBuild(deps, source, { id: ids.build });
  insertBuild(deps, source, { id: ids.build2 });
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
  const release = await publish(deps, runtime, { gameId: ids.game, buildId: ids.build, actor: ids.user });
  deps.db.update(schema.branches).set({ latestBuildId: ids.build2 }).where(eq(schema.branches.id, ids.main)).run();
  const app = createApp(deps);
  app.route('/', releaseRoutes);
  const response = await app.request(`/api/v1/games/${ids.game}/published`, { headers: asUser(ids.user) });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ releaseId: release.id, buildId: ids.build });
});
