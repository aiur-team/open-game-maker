import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app/app.js';
import routes from '../src/artifacts/routes.js';
import { issueGrant, validGrant } from '../src/artifacts/grants.js';
import { invalidateArtifactGrants, issueSessionGrant, readOperatorGrant } from '../src/artifacts/session-grants.js';
import { INTERNAL_TOKEN } from './helpers.js';
import { hash, ids, insertBuild, setup } from './release-fixtures.js';

// #2090: open games 404ed the files they had not loaded yet whenever their game was republished or the API restarted.
const player = 'u_00000000-0000-4000-8000-000000000088';
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

function playerApp(deps: ReturnType<typeof setup>['deps']) {
  deps.config.allowLegacyFrameAssets = true;
  // The game is private; the player opens it through an early-access grant.
  deps.db.insert(schema.gameEarlyAccess).values({ gameId: ids.game, userId: player }).run();
  deps.registry.principalResolvers = [
    async (c) =>
      c.req.header('cookie') === 'session=player' || c.req.header('authorization') === 'Bearer player-token'
        ? {
            kind: 'user',
            userId: player,
            displayName: 'Player',
            platformRole: 'none',
            capability: 'player',
          }
        : null,
  ];
  const app = createApp(deps);
  app.route('/api/v1/artifacts', routes);
  const post = (path: string, body: object) =>
    app.request(`/api/v1/artifacts/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'session=player' },
      body: JSON.stringify(body),
    });
  const allowed = async (buildId: string, grant: string) =>
    ((await (await post('authorize', { gameId: ids.game, buildId, grant })).json()) as { allowed: boolean }).allowed;
  return { post, allowed };
}

function release(
  deps: ReturnType<typeof setup>['deps'],
  seq: number,
  buildId: string,
  publishedAt: string,
  kind: 'publish' | 'rollback' = 'publish',
) {
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: `snap_${seq}`,
      gameId: ids.game,
      branchId: ids.main,
      buildId,
      headRev: seq,
      sha256: hash,
      entriesJson: '[]',
      entityOpsJson: '[]',
      createdAt: publishedAt,
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: `rel_${seq}`,
      gameId: ids.game,
      seq,
      version: `1.0.${seq}`,
      buildId,
      snapshotId: `snap_${seq}`,
      gitTag: `castle-game/v1.0.${seq}`,
      kind,
      predecessorReleaseId: seq > 1 ? `rel_${seq - 1}` : null,
      changelogJson: '{}',
      publishedBy: ids.user,
      publishedAt,
    })
    .run();
  deps.db
    .update(schema.games)
    .set({ publishedReleaseId: `rel_${seq}` })
    .where(eq(schema.games.id, ids.game))
    .run();
}

function playerSession(deps: ReturnType<typeof setup>['deps']) {
  deps.db
    .insert(schema.user)
    .values({
      id: player,
      email: 'player@example.test',
      name: 'Player',
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .run();
  deps.db
    .insert(schema.session)
    .values({
      id: 'player-session',
      userId: player,
      token: 'player-token',
      expiresAt: new Date(Date.now() + 24 * 3_600_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .run();
}

describe('artifact grant continuity', () => {
  it('keeps only already-bound player frames through a bounded republish grace', async () => {
    const { deps, source } = setup();
    deps.config.artifactReleaseGate = true;
    deps.db.update(schema.games).set({ releaseState: 'released' }).where(eq(schema.games.id, ids.game)).run();
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: ids.game, userId: player }).run();
    insertBuild(deps, source, { id: ids.build, createdAt: hoursAgo(5) });
    insertBuild(deps, source, { id: ids.build2, createdAt: hoursAgo(4) });
    release(deps, 1, ids.build, hoursAgo(3));
    deps.registry.principalResolvers = [
      async (c) => {
        c.set('sessionId', 'player-session');
        return { kind: 'user', userId: player, displayName: 'Player', platformRole: 'none', capability: 'player' };
      },
    ];
    const app = createApp(deps);
    app.route('/api/v1/artifacts', routes);
    const hostFetch = vi.fn(
      async () => new Response('asset', { headers: { 'x-ogm-transformed-integrity': 'identity' } }),
    );
    vi.stubGlobal('fetch', hostFetch);
    const headers = { 'x-ogm-artifact-request': '1', 'sec-fetch-site': 'same-origin' };
    const registration = (id: string) =>
      app.request('/api/v1/artifacts/frame-bindings', {
        method: 'POST',
        headers,
        body: JSON.stringify({ id, kind: 'build', game: ids.game, build: ids.build }),
      });
    const path = `/api/v1/artifacts/bytes/${ids.game}/${ids.build}/index.html`;
    const renew = (token: string) =>
      app.request('/api/v1/artifacts/frame-bindings/renew', {
        method: 'POST',
        headers: { ...headers, 'x-ogm-frame-binding': token },
      });
    const read = (token: string) => app.request(path, { headers: { ...headers, 'x-ogm-frame-binding': token } });
    try {
      const registered = await registration('a'.repeat(32));
      expect(registered.status).toBe(200);
      const { binding } = (await registered.json()) as { binding: string };
      release(deps, 2, ids.build2, new Date().toISOString());
      expect((await registration('b'.repeat(32))).status).toBe(404);
      expect((await read(binding)).status).toBe(200);
      const refreshed = await renew(binding);
      expect(refreshed.status).toBe(200);
      const { binding: renewed } = (await refreshed.json()) as { binding: string };
      expect((await read(renewed)).status).toBe(200);
      deps.db.update(schema.games).set({ publishedReleaseId: null }).where(eq(schema.games.id, ids.game)).run();
      expect((await read(renewed)).status).toBe(404);
      expect((await renew(renewed)).status).toBe(404);
      deps.db.update(schema.games).set({ publishedReleaseId: 'rel_2' }).where(eq(schema.games.id, ids.game)).run();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3 * 3_600_000);
      try {
        expect((await read(renewed)).status).toBe(404);
        expect((await renew(renewed)).status).toBe(404);
      } finally {
        clock.mockRestore();
      }
      expect((await read(renewed)).status).toBe(200);
      deps.db
        .update(schema.games)
        .set({ delistedAt: new Date().toISOString() })
        .where(eq(schema.games.id, ids.game))
        .run();
      expect((await read(renewed)).status).toBe(404);
      expect((await renew(renewed)).status).toBe(404);
      deps.db.update(schema.games).set({ delistedAt: null }).where(eq(schema.games.id, ids.game)).run();
      deps.db.delete(schema.gameEarlyAccess).where(eq(schema.gameEarlyAccess.userId, player)).run();
      expect((await read(renewed)).status).toBe(404);
      expect((await renew(renewed)).status).toBe(404);
      deps.db.insert(schema.gameEarlyAccess).values({ gameId: ids.game, userId: player }).run();
      invalidateArtifactGrants(deps.db, 'user', player);
      expect((await read(renewed)).status).toBe(404);
      expect((await renew(renewed)).status).toBe(404);
      const currentFrame = await app.request('/api/v1/artifacts/frame-bindings', {
        method: 'POST',
        headers,
        body: JSON.stringify({ id: 'c'.repeat(32), kind: 'build', game: ids.game, build: ids.build2 }),
      });
      expect(currentFrame.status).toBe(200);
      const current = (await currentFrame.json()) as { binding: string };
      release(deps, 3, ids.build, new Date().toISOString(), 'rollback');
      expect(
        (
          await app.request(path.replace(ids.build, ids.build2), {
            headers: { ...headers, 'x-ogm-frame-binding': current.binding },
          })
        ).status,
      ).toBe(404);
      expect((await renew(current.binding)).status).toBe(404);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('keeps a player’s open build playable for a while after a newer build replaces it', async () => {
    const { deps, source } = setup();
    insertBuild(deps, source, { id: ids.build, createdAt: hoursAgo(5) });
    deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
    const { post, allowed } = playerApp(deps);
    const response = await post('access', { gameId: ids.game, buildId: ids.build });
    expect(response.status).toBe(200);
    const grant = await issueGrant(
      deps,
      ids.game,
      ids.build,
      player,
      new Headers({ cookie: 'session=player' }),
      'player',
    );
    expect(await allowed(ids.build, grant)).toBe(true);

    insertBuild(deps, source, { id: ids.build2, createdAt: new Date().toISOString() });
    deps.db.update(schema.branches).set({ latestBuildId: ids.build2 }).where(eq(schema.branches.id, ids.main)).run();
    // The game already loading this build keeps the files it has not fetched yet.
    expect(await allowed(ids.build, grant)).toBe(true);
    // Nobody gets a new grant for the replaced build: a reload moves to the new one.
    expect((await post('access', { gameId: ids.game, buildId: ids.build })).status).toBe(404);

    // The grace is bounded.
    deps.db
      .update(schema.builds)
      .set({ createdAt: hoursAgo(3) })
      .where(eq(schema.builds.id, ids.build2))
      .run();
    expect(await allowed(ids.build, grant)).toBe(false);

    // A delist still revokes at once.
    deps.db
      .update(schema.builds)
      .set({ createdAt: new Date().toISOString() })
      .where(eq(schema.builds.id, ids.build2))
      .run();
    expect(await allowed(ids.build, grant)).toBe(true);
    deps.db
      .update(schema.games)
      .set({ delistedAt: new Date().toISOString() })
      .where(eq(schema.games.id, ids.game))
      .run();
    expect(await allowed(ids.build, grant)).toBe(false);
  });

  it('keeps a session grant for a released build through the next release but not through an unpublish', async () => {
    const { deps, source } = setup();
    deps.config.artifactReleaseGate = true;
    insertBuild(deps, source, { id: ids.build, createdAt: hoursAgo(5) });
    insertBuild(deps, source, { id: ids.build2, createdAt: hoursAgo(4) });
    release(deps, 1, ids.build, hoursAgo(4));
    const { allowed } = playerApp(deps);
    playerSession(deps);
    const grant = issueSessionGrant(deps, 'player-session', player, ids.game, ids.build, 'player');
    expect(await allowed(ids.build, grant)).toBe(true);

    release(deps, 2, ids.build2, new Date().toISOString());
    expect(await allowed(ids.build, grant)).toBe(true);
    deps.db.update(schema.games).set({ publishedReleaseId: null }).where(eq(schema.games.id, ids.game)).run();
    expect(await allowed(ids.build, grant)).toBe(false);
    deps.db.update(schema.games).set({ publishedReleaseId: 'rel_2' }).where(eq(schema.games.id, ids.game)).run();
    expect(await allowed(ids.build, grant)).toBe(true);

    // The grace is bounded.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 3 * 3_600_000);
      expect(await allowed(ids.build, grant)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('measures the grace from a build’s latest release and revokes at once on a rollback away from it', async () => {
    const { deps, source } = setup();
    deps.config.artifactReleaseGate = true;
    const build3 = 'build_01H7KMW81X8QF3B2N5D6V9C0AZ';
    for (const [id, age] of [
      [ids.build, 6],
      [ids.build2, 5],
      [build3, 4],
    ] as const)
      insertBuild(deps, source, { id, createdAt: hoursAgo(age) });
    release(deps, 1, ids.build, hoursAgo(5));
    release(deps, 2, ids.build2, hoursAgo(4));
    release(deps, 3, ids.build, hoursAgo(3.5), 'rollback');
    const { allowed } = playerApp(deps);
    playerSession(deps);
    const rolledBack = issueSessionGrant(deps, 'player-session', player, ids.game, ids.build2, 'player');
    const restored = issueSessionGrant(deps, 'player-session', player, ids.game, ids.build, 'player');
    expect(await allowed(ids.build, restored)).toBe(true);
    // A rollback is a take-down of the build it replaces: no grace.
    expect(await allowed(ids.build2, rolledBack)).toBe(false);

    // The restored build was replaced just now, not when its first release was replaced hours ago.
    release(deps, 4, build3, new Date().toISOString());
    expect(await allowed(ids.build, restored)).toBe(true);
  });

  it('keeps a post-publish check’s operator grant valid across an API restart', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { deps, source } = setup();
      insertBuild(deps, source, { id: ids.build });
      insertBuild(deps, source, { id: ids.build2 });
      const internal = new Headers({ 'x-ogm-internal': INTERNAL_TOKEN });
      const grant = await issueGrant(deps, ids.game, ids.build, 'operator', internal, 'operator');
      expect(await validGrant(deps, grant, ids.game, ids.build)).toBe(true);
      // A restarted API starts with empty grant maps, which a fresh deps object models.
      expect(await validGrant({ ...deps }, grant, ids.game, ids.build)).toBe(true);
      expect(await validGrant({ ...deps }, grant, ids.game, ids.build2)).toBe(false);
      const rotated = { ...deps, config: { ...deps.config, internalToken: 'rotated-internal-token' } };
      expect(await validGrant(rotated, grant, ids.game, ids.build)).toBe(false);
      const unauthenticated = await issueGrant(deps, ids.game, ids.build, 'operator', new Headers(), 'operator');
      expect(await validGrant(deps, unauthenticated, ids.game, ids.build)).toBe(false);
      const session = issueSessionGrant(deps, 'any-session', ids.user, ids.game, ids.build, 'owner');
      expect(readOperatorGrant(deps, session, ids.game, ids.build)).toBe(false);
      vi.setSystemTime(Date.now() + 31 * 60_000);
      expect(await validGrant({ ...deps }, grant, ids.game, ids.build)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
