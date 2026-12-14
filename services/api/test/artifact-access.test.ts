import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app/app.js';
import { createApp as createGamesHost } from '../../games-host/src/server.js';
import routes from '../src/artifacts/routes.js';
import { bindPreview, issueGrant, validGrant, validPreview } from '../src/artifacts/grants.js';
import { issueSessionGrant } from '../src/artifacts/session-grants.js';
import { setAllowedRole } from '../src/auth/allow-list.js';
import { signIn } from './auth-helpers.js';
import { createArtifactProofVerifier } from '@ogm/games-host/artifact-proof';
import { INTERNAL_TOKEN, makeApp } from './helpers.js';
import { registerExistingGame } from '../src/games/register.js';
import { gameMedia } from '../src/games/media.js';
import { ensureMainBranch } from '../src/design/store.js';
import { publish } from '../src/releases/service.js';
import { classifiedBuild, designDoc, hash, ids, insertBuild, now, setup, sha } from './release-fixtures.js';

const buildId = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const blob = `${'a'.repeat(64)}.png`;

describe('artifact access', () => {
  it('lets QA use another family’s private media and revokes it on delisting', async () => {
    const { deps, source } = setup();
    insertBuild(deps, source, { id: buildId });
    const { app } = await makeApp(deps);
    const response = await app.request('/internal/qa/health-session', {
      method: 'POST',
      headers: { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'health-draft@example.test', role: 'qa' }),
    });
    expect(response.status).toBe(200);
    const { cookie } = (await response.json()) as { cookie: { name: string; value: string } };
    const headers = { cookie: `${cookie.name}=${cookie.value}`, 'content-type': 'application/json' };
    const grantResponse = await app.request('/api/v1/artifacts/access', {
      method: 'POST',
      headers,
      body: JSON.stringify({ gameId: ids.game, buildId }),
    });
    expect(grantResponse.status).toBe(200);
    expect(await grantResponse.json()).toEqual({ allowed: true });
    const verify = createArtifactProofVerifier(deps.config.artifactProofSecret!);
    const fetch = vi.fn(async (url: URL, init: RequestInit) => {
      return verify(new Headers(init.headers).get('x-ogm-artifact-proof') ?? '', 'GET', url.pathname)
        ? new Response('image', { headers: { 'content-type': 'image/png' } })
        : new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', fetch);
    const mediaUrl = `/api/v1/artifacts/media/d/${ids.game}/${buildId}/media/thumbnail.png`;
    try {
      expect((await app.request(mediaUrl, { headers })).status).toBe(200);
      deps.db
        .update(schema.games)
        .set({ delistedAt: new Date().toISOString() })
        .where(eq(schema.games.id, ids.game))
        .run();
      expect((await app.request(mediaUrl, { headers })).status).toBe(404);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  }, 60_000);
  it('checks current roles for a real authenticated session without issuing a bearer URL', async () => {
    const { deps, source } = setup();
    insertBuild(deps, source, { id: buildId });
    const { app } = await makeApp(deps);
    const outbox = () =>
      deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
    const { session } = await signIn(app, outbox, 'kevin@example.com');
    const user = deps.db.select().from(schema.user).where(eq(schema.user.email, 'kevin@example.com')).get()!;
    deps.db.update(schema.games).set({ ownerId: user.id }).where(eq(schema.games.id, ids.game)).run();
    const response = await app.request('/api/v1/artifacts/access', {
      method: 'POST',
      headers: { cookie: session, 'content-type': 'application/json' },
      body: JSON.stringify({ gameId: ids.game, buildId }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ allowed: true });
    setAllowedRole(deps.db, 'kevin@example.com', 'maker');
    const unchanged = await app.request('/api/v1/artifacts/access', {
      method: 'POST',
      headers: { cookie: session, 'content-type': 'application/json' },
      body: JSON.stringify({ gameId: ids.game, buildId }),
    });
    expect(await unchanged.json()).toEqual({ allowed: true });
    setAllowedRole(deps.db, 'kevin@example.com', 'player');
    const denied = await app.request('/api/v1/artifacts/access', {
      method: 'POST',
      headers: { cookie: session, 'content-type': 'application/json' },
      body: JSON.stringify({ gameId: ids.game, buildId }),
    });
    expect(denied.status).toBe(404);
    setAllowedRole(deps.db, 'kevin@example.com', 'maker');
    const legacyGrant = () =>
      app.request('/api/v1/artifacts/grant', {
        method: 'POST',
        headers: { cookie: session, 'content-type': 'application/json' },
        body: JSON.stringify({ gameId: ids.game, buildId }),
      });
    expect((await legacyGrant()).status).toBe(404);
    deps.config.allowLegacyFrameAssets = true;
    const legacy = await legacyGrant();
    expect(legacy.status).toBe(200);
    expect(legacy.headers.get('cache-control')).toBe('no-store');
    const { grant, url } = (await legacy.json()) as { grant: string; url: string };
    expect(url).toBe(`${deps.config.gamesOrigin}/d/${ids.game}/${buildId}/${grant}/`);
    const authorize = () =>
      app.request('/api/v1/artifacts/authorize', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ gameId: ids.game, buildId, grant }),
      });
    expect(await (await authorize()).json()).toMatchObject({ allowed: true });
    deps.config.allowLegacyFrameAssets = false;
    expect(await (await authorize()).json()).toEqual({ allowed: false });
    deps.config.allowLegacyFrameAssets = true;
    deps.db.delete(schema.session).where(eq(schema.session.userId, user.id)).run();
    expect(await (await authorize()).json()).toEqual({ allowed: false });
    expect((await legacyGrant()).status).toBe(404);
  });
  it('retains an authorized draft grant across an API restart', async () => {
    const { deps, source } = setup();
    deps.config.allowLegacyFrameAssets = true;
    insertBuild(deps, source, { id: buildId });
    deps.db
      .insert(schema.user)
      .values({
        id: ids.user,
        email: 'owner@example.test',
        name: 'Owner',
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    deps.db
      .insert(schema.session)
      .values({
        id: 'session-one',
        userId: ids.user,
        token: 'session-token',
        expiresAt: new Date(Date.now() + 3_600_000),
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    deps.registry.principalResolvers = [
      async (c) =>
        ['Bearer session-token', 'Bearer rotated-token'].includes(c.req.header('authorization') ?? '')
          ? {
              kind: 'user',
              userId: ids.user,
              displayName: 'Owner',
              platformRole: 'none',
              capability: 'creator',
            }
          : null,
    ];
    const grant = issueSessionGrant(deps, 'session-one', ids.user, ids.game, buildId, 'owner');
    expect(await validGrant({ ...deps }, grant, ids.game, buildId)).toBe(true);
    const app = createApp(deps);
    app.route('/api/v1/artifacts', routes);
    const authorize = () =>
      app.request('/api/v1/artifacts/authorize', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ gameId: ids.game, buildId, grant }),
      });
    expect(await (await authorize()).json()).toEqual({ allowed: true, cacheable: true });
    deps.db.update(schema.session).set({ token: 'rotated-token' }).where(eq(schema.session.id, 'session-one')).run();
    expect(await validGrant({ ...deps }, grant, ids.game, buildId)).toBe(true);
    // An account type change ends grants issued under the old one, even when it changes back.
    deps.db
      .insert(schema.allowedUsers)
      .values({ email: 'owner@example.test', role: 'maker', addedBy: 'test', addedAt: new Date().toISOString() })
      .run();
    setAllowedRole(deps.db, 'owner@example.test', 'player');
    setAllowedRole(deps.db, 'owner@example.test', 'maker');
    expect(await validGrant({ ...deps }, grant, ids.game, buildId)).toBe(false);
    expect(await (await authorize()).json()).toEqual({ allowed: false });
  });
  it('renews the same draft URL after a suspended session resumes', async () => {
    vi.useFakeTimers();
    try {
      const { deps, source } = setup();
      deps.config.allowLegacyFrameAssets = true;
      insertBuild(deps, source, { id: buildId });
      deps.registry.principalResolvers = [
        async (c) =>
          c.req.header('cookie') === 'session=owner'
            ? {
                kind: 'user',
                userId: ids.user,
                displayName: 'Owner',
                platformRole: 'none',
                capability: 'creator',
              }
            : null,
      ];
      const headers = new Headers({ cookie: 'session=owner' });
      const grant = await issueGrant(deps, ids.game, buildId, ids.user, headers);
      const app = createApp(deps);
      app.route('/api/v1/artifacts', routes);
      const response = await app.request('/api/v1/artifacts/authorize', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ gameId: ids.game, buildId, grant }),
      });
      expect(await response.json()).toEqual({ allowed: true });
      await vi.advanceTimersByTimeAsync(31 * 60_000);
      expect(await issueGrant(deps, ids.game, buildId, ids.user, headers)).toBe(grant);
      expect(await validGrant(deps, grant, ids.game, buildId)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  it('never reactivates an old preview alias after ownership transfers', async () => {
    const { deps } = setup();
    const newOwner = 'u_00000000-0000-4000-8000-000000000099';
    deps.registry.principalResolvers = [
      async (c) => {
        const cookie = c.req.header('cookie');
        if (cookie !== 'session=old' && cookie !== 'session=new') return null;
        return {
          kind: 'user',
          userId: cookie === 'session=old' ? ids.user : newOwner,
          displayName: 'Owner',
          platformRole: 'none',
          capability: 'creator',
        };
      },
    ];
    const source = 'pv-00000000-0000-4000-8000-000000000001';
    const old = bindPreview(deps, ids.game, source, ids.user, new Headers({ cookie: 'session=old' }));
    expect(await validPreview(deps, ids.game, old)).toBe(source);
    deps.db.update(schema.games).set({ ownerId: newOwner }).where(eq(schema.games.id, ids.game)).run();
    const fresh = bindPreview(deps, ids.game, source, newOwner, new Headers({ cookie: 'session=new' }));
    expect(fresh).not.toBe(old);
    expect(await validPreview(deps, ids.game, old)).toBeNull();
    expect(await validPreview(deps, ids.game, fresh)).toBe(source);
    deps.db.update(schema.games).set({ ownerId: ids.user }).where(eq(schema.games.id, ids.game)).run();
    expect(await validPreview(deps, ids.game, old)).toBeNull();
    expect(bindPreview(deps, ids.game, source, ids.user, new Headers({ cookie: 'session=old' }))).not.toBe(old);
  });
  it('requires an explicit tested build and snapshot for a registered listed game', async () => {
    const { deps, source, runtime } = setup();
    const game = registerExistingGame(deps.db, {
      ownerId: ids.user,
      title: 'Imported',
      repo: { owner: 'example', name: 'games', path: 'games/imported' },
      visibility: 'listed',
      repoVisibility: 'public',
      daemon: { port: 43210, checkoutPath: '/srv/game', unit: 'example', envFile: '/srv/env' },
    });
    const app = createApp(deps);
    app.route('/api/v1/artifacts', routes);
    const authorize = async () =>
      (
        (await (
          await app.request('/api/v1/artifacts/authorize', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ gameId: game.id, buildId }),
          })
        ).json()) as { allowed: boolean }
      ).allowed;
    expect(await authorize()).toBe(false);
    const branchId = 'b_01H7KMW81X8QF3B2N5D6V9C0AZ';
    ensureMainBranch(deps.sqlite, game.id, { id: branchId, now: new Date(now) });
    const directory = join(deps.config.gamesRoot, game.id, buildId);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, '.complete'), 'complete');
    writeFileSync(join(directory, 'index.html'), '<h1>imported</h1>');
    deps.db
      .insert(schema.builds)
      .values({
        id: buildId,
        gameId: game.id,
        branchId,
        ...classifiedBuild(sha),
        sdkVersion: '1.0.0',
        saveSchemaVersion: 1,
        achievementCatalogHash: hash,
        status: 'tested',
        artifact: 'present',
        artifactPath: directory,
        createdAt: now,
      })
      .run();
    source.set(game.id, buildId, designDoc());
    expect(await authorize()).toBe(false);
    const release = await publish(deps, runtime, { gameId: game.id, buildId, actor: ids.user });
    expect(release.buildId).toBe(buildId);
    expect(deps.db.select().from(schema.overrideSnapshots).all()).toHaveLength(1);
    expect(await authorize()).toBe(true);
  });
  it('requires a release or a live creator session and limits shared blobs to release references', async () => {
    const { deps, source } = setup();
    deps.config.artifactReleaseGate = true;
    insertBuild(deps, source, { id: buildId });
    const dir = join(deps.config.gamesRoot, ids.game, buildId);
    mkdirSync(join(dir, 'assets'), { recursive: true });
    mkdirSync(join(deps.config.gamesRoot, '_a'), { recursive: true });
    writeFileSync(join(deps.config.gamesRoot, '_a', blob), 'legacy');
    writeFileSync(join(dir, '.complete'), 'complete');
    const phase = () => ({
      boot: { bytes: 0, files: 0 },
      ready: { bytes: 0, files: 0 },
      stream: { bytes: 0, files: 0 },
    });
    writeFileSync(
      join(dir, 'assets/cache-plan.json'),
      JSON.stringify({
        version: 1,
        gameId: ids.game,
        buildId,
        built: now,
        sdkVersion: '1.0.0',
        tiers: ['desktop'],
        totals: { desktop: phase(), mobile: phase(), low: phase() },
        entries: [
          { sha256: 'a'.repeat(64), url: `/a/${blob}`, bytes: 1, kind: 'sprite', phase: 'ready', tiers: ['*'] },
        ],
      }),
    );
    deps.config.allowLegacyFrameAssets = true;
    let creator = true;
    deps.registry.principalResolvers = [
      async (c) =>
        c.req.header('cookie') === 'session=owner'
          ? {
              kind: 'user',
              userId: ids.user,
              displayName: 'Owner',
              platformRole: 'none',
              capability: creator ? 'creator' : 'player',
            }
          : null,
    ];
    const app = createApp(deps);
    app.route('/api/v1/artifacts', routes);
    const post = (path: string, body: object, cookie?: string) =>
      app.request(`/api/v1/artifacts/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
        body: JSON.stringify(body),
      });
    const allowed = async (body: object) =>
      ((await (await post('authorize', body)).json()) as { allowed: boolean }).allowed;
    writeFileSync(
      join(dir, 'index.html'),
      `<img src="/a/${blob}"><script src="/g/${ids.game}/${buildId}/module.js"></script>`,
    );
    const host = createGamesHost({
      root: deps.config.gamesRoot,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript: join(dir, 'unused'),
      releaseGate: true,
      authorizationReuseMs: 0 /* revocation within the games host's 10 s reuse window: games-host server.test.ts */,
      authorize: allowed,
      resolvePreview: async (gameId, preview) => {
        const response = await post('authorize', { gameId, preview });
        const result = (await response.json()) as { previewAccessId?: string };
        return result.previewAccessId ?? null;
      },
    });
    expect((await host.request(`/g/${ids.game}/${buildId}/`)).status).toBe(404);
    expect(await allowed({ gameId: ids.game, buildId })).toBe(false);
    expect(await allowed({ blob })).toBe(false);
    expect((await host.request(`/a/${blob}`)).status).toBe(404);
    const grantResponse = await post('access', { gameId: ids.game, buildId }, 'session=owner');
    expect(grantResponse.status).toBe(200);
    expect(await grantResponse.json()).toEqual({ allowed: true });
    // Existing persisted grants remain testable internally for the legacy development host.
    const grant = await issueGrant(deps, ids.game, buildId, ids.user, new Headers({ cookie: 'session=owner' }));
    expect(await allowed({ gameId: ids.game, buildId, grant })).toBe(true);
    const draft = await host.request(`/d/${ids.game}/${buildId}/${grant}/`);
    expect(draft.status).toBe(200);
    const draftHtml = await draft.text();
    expect(draftHtml).toContain(`./a/${blob}`);
    expect(draftHtml).toContain('./module.js');
    expect((await host.request(`/d/${ids.game}/${buildId}/${grant}/a/${blob}`)).status).toBe(200);
    expect((await host.request(`/d/${ids.game}/${buildId}/${grant}/a/${'c'.repeat(64)}.png`)).status).toBe(404);
    const accessId = 'pv-00000000-0000-4000-8000-000000000001';
    const previewId = 'preview-00000000-0000-4000-8000-000000000001';
    const previewRoot = join(deps.config.gamesRoot, '.previews', ids.game);
    const previewDir = join(previewRoot, '.builds', previewId);
    mkdirSync(previewDir, { recursive: true });
    writeFileSync(join(previewDir, '.complete'), 'complete');
    writeFileSync(join(previewDir, 'index.html'), '<h1>preview</h1>');
    writeFileSync(
      join(previewRoot, '1.json'),
      JSON.stringify({
        gameId: ids.game,
        accessId,
        buildId: previewId,
        answered: false,
        accessExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      }),
    );
    const alias = bindPreview(deps, ids.game, accessId, ids.user, new Headers({ cookie: 'session=owner' }));
    expect((await host.request(`/p/${ids.game}/${accessId}/`)).status).toBe(404);
    expect((await host.request(`/p/${ids.game}/${alias}/`)).status).toBe(200);
    creator = false;
    expect(await allowed({ gameId: ids.game, buildId, grant })).toBe(false);
    expect((await host.request(`/d/${ids.game}/${buildId}/${grant}/`)).status).toBe(404);
    expect((await host.request(`/p/${ids.game}/${alias}/`)).status).toBe(404);
    deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
    expect(await allowed({ gameId: ids.game, buildId })).toBe(false);
    deps.db
      .insert(schema.overrideSnapshots)
      .values({
        id: 'snap_1',
        gameId: ids.game,
        branchId: ids.main,
        buildId,
        headRev: 0,
        sha256: 'b'.repeat(64),
        entriesJson: '[]',
        entityOpsJson: '[]',
        createdAt: now,
      })
      .run();
    deps.db
      .insert(schema.releases)
      .values({
        id: 'rel_1',
        gameId: ids.game,
        seq: 1,
        version: '1.0.0',
        buildId,
        snapshotId: 'snap_1',
        gitTag: 'castle-game/v1.0.0',
        kind: 'publish',
        changelogJson: '{}',
        publishedBy: ids.user,
        publishedAt: now,
      })
      .run();
    deps.db.update(schema.games).set({ publishedReleaseId: 'rel_1' }).where(eq(schema.games.id, ids.game)).run();
    expect(await allowed({ gameId: ids.game, buildId })).toBe(true);
    expect((await host.request(`/g/${ids.game}/${buildId}/`)).status).toBe(200);
    expect(await allowed({ blob })).toBe(true);
    expect((await host.request(`/a/${blob}`)).status).toBe(200);
    const planPath = join(dir, 'assets/cache-plan.json');
    const originalPlan = readFileSync(planPath, 'utf8');
    const changedPlan = JSON.parse(originalPlan) as { entries: unknown[] };
    changedPlan.entries = [
      { sha256: 'd'.repeat(64), url: `/a/${'d'.repeat(64)}.js`, bytes: 1, kind: 'code', phase: 'boot', tiers: ['*'] },
    ];
    writeFileSync(planPath, JSON.stringify(changedPlan));
    expect(await allowed({ blob })).toBe(false);
    creator = true;
    expect((await host.request(`/d/${ids.game}/${buildId}/${grant}/a/${'d'.repeat(64)}.js`)).status).toBe(404);
    creator = false;
    writeFileSync(planPath, originalPlan);
    expect(await allowed({ blob })).toBe(true);
    expect(await allowed({ blob: `${'c'.repeat(64)}.png` })).toBe(false);
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ description: 'Released' }));
    insertBuild(deps, source, { id: ids.build2 });
    writeFileSync(
      join(deps.config.gamesRoot, ids.game, ids.build2, 'manifest.json'),
      JSON.stringify({ description: 'Draft' }),
    );
    deps.db.update(schema.branches).set({ latestBuildId: ids.build2 }).where(eq(schema.branches.id, ids.main)).run();
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: ids.game, userId: ids.user }).run();
    const viewer = {
      principal: {
        kind: 'user' as const,
        userId: ids.user,
        displayName: 'Owner',
        platformRole: 'none' as const,
        capability: 'player' as const,
      },
      headers: new Headers({ cookie: 'session=owner' }),
    };
    expect((await gameMedia(deps, [ids.game], viewer)).get(ids.game)).toMatchObject({ tagline: 'Released' });
    mkdirSync(join(dir, 'media'), { recursive: true });
    writeFileSync(join(dir, 'media/thumbnail.png'), 'cover');
    deps.config.requireGameGrants = true;
    expect((await gameMedia(deps, [ids.game], viewer)).get(ids.game)?.coverUrl).toContain(`/d/${ids.game}/${buildId}/`);
    deps.config.requireGameGrants = false;
    deps.db.update(schema.builds).set({ status: 'failed' }).where(eq(schema.builds.id, buildId)).run();
    expect((await gameMedia(deps, [ids.game], viewer)).get(ids.game)).toEqual({});
    deps.db.update(schema.builds).set({ status: 'tested' }).where(eq(schema.builds.id, buildId)).run();
    deps.db
      .update(schema.overrideSnapshots)
      .set({ buildId: ids.build2 })
      .where(eq(schema.overrideSnapshots.id, 'snap_1'))
      .run();
    expect((await gameMedia(deps, [ids.game], viewer)).get(ids.game)).toEqual({});
    deps.db.update(schema.overrideSnapshots).set({ buildId }).where(eq(schema.overrideSnapshots.id, 'snap_1')).run();
    expect(
      (await gameMedia(deps, [ids.game], { ...viewer, principal: { ...viewer.principal, capability: 'creator' } })).get(
        ids.game,
      ),
    ).toMatchObject({ tagline: 'Draft' });
    deps.db.update(schema.games).set({ visibility: 'private' }).where(eq(schema.games.id, ids.game)).run();
    expect(await allowed({ gameId: ids.game, buildId })).toBe(false);
    const otherUser = 'u_00000000-0000-4000-8000-000000000088';
    deps.registry.principalResolvers.push(async (c) =>
      c.req.header('cookie') === 'session=player'
        ? {
            kind: 'user',
            userId: otherUser,
            displayName: 'Player',
            platformRole: 'none',
            capability: 'player',
          }
        : null,
    );
    // A private game stays closed to a Player without an invitation grant (no catalogue, no family: core#2270).
    expect((await post('access', { gameId: ids.game, buildId }, 'session=player')).status).toBe(404);
    deps.db
      .insert(schema.invitations)
      .values({
        id: 'invite_1',
        kind: 'play',
        email: 'player@example.test',
        tokenHash: 'hash',
        gameId: ids.game,
        inviterId: ids.user,
        expiresAt: now,
        createdAt: now,
      })
      .run();
    deps.db.insert(schema.gameGrants).values({ gameId: ids.game, userId: otherUser, sourceInviteId: 'invite_1' }).run();
    expect((await post('access', { gameId: ids.game, buildId }, 'session=player')).status).toBe(200);
    const privateHost = createGamesHost({
      root: deps.config.gamesRoot,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript: join(dir, 'unused'),
      requireGameGrants: true,
      authorizationReuseMs: 0 /* revocation within the games host's 10 s reuse window: games-host server.test.ts */,
      authorize: allowed,
    });
    expect((await privateHost.request(`/g/${ids.game}/${buildId}/`)).status).toBe(404);
    expect((await privateHost.request(`/d/${ids.game}/${buildId}/${'a'.repeat(43)}/`)).status).toBe(404);
    // Dropping the invitation grant denies subsequent access.
    deps.db.delete(schema.gameGrants).where(eq(schema.gameGrants.userId, otherUser)).run();
    expect((await post('access', { gameId: ids.game, buildId }, 'session=player')).status).toBe(404);
    const playerGrantResponse = await post('access', { gameId: ids.game, buildId }, 'session=owner');
    expect(playerGrantResponse.status).toBe(200);
    deps.db.update(schema.games).set({ publishedReleaseId: null }).where(eq(schema.games.id, ids.game)).run();
    expect((await post('access', { gameId: ids.game, buildId }, 'session=owner')).status).toBe(404);
  });
  it('keeps a coming soon build off the public path and serves it only to an early-access tester', async () => {
    const { deps, source } = setup();
    deps.config.artifactReleaseGate = true;
    insertBuild(deps, source, { id: buildId });
    deps.db
      .insert(schema.overrideSnapshots)
      .values({
        id: 'snap_soon',
        gameId: ids.game,
        branchId: ids.main,
        buildId,
        headRev: 0,
        sha256: 'b'.repeat(64),
        entriesJson: '[]',
        entityOpsJson: '[]',
        createdAt: now,
      })
      .run();
    deps.db
      .insert(schema.releases)
      .values({
        id: 'rel_soon',
        gameId: ids.game,
        seq: 1,
        version: '1.0.0',
        buildId,
        snapshotId: 'snap_soon',
        gitTag: 'castle-game/v1.0.0',
        kind: 'publish',
        changelogJson: '{}',
        publishedBy: ids.user,
        publishedAt: now,
      })
      .run();
    const releaseState = (state: 'released' | 'coming_soon') =>
      deps.db.update(schema.games).set({ releaseState: state }).where(eq(schema.games.id, ids.game)).run();
    deps.db
      .update(schema.games)
      .set({ visibility: 'listed', publishedReleaseId: 'rel_soon' })
      .where(eq(schema.games.id, ids.game))
      .run();
    // A Player opens a coming soon game only with early access.
    const tester = 'u_00000000-0000-4000-8000-000000000077';
    deps.registry.principalResolvers = [
      async (c) =>
        c.req.header('cookie') === 'session=tester'
          ? {
              kind: 'user',
              userId: tester,
              displayName: 'Tester',
              platformRole: 'none',
              capability: 'player',
            }
          : null,
    ];
    const app = createApp(deps);
    app.route('/api/v1/artifacts', routes);
    const post = (path: string, body: object, cookie?: string) =>
      app.request(`/api/v1/artifacts/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
        body: JSON.stringify(body),
      });
    const allowed = async (body: object) =>
      ((await (await post('authorize', body)).json()) as { allowed: boolean }).allowed;
    const host = createGamesHost({
      root: deps.config.gamesRoot,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript: join(deps.config.gamesRoot, 'unused'),
      releaseGate: true,
      authorizationReuseMs: 0 /* revocation within the games host's 10 s reuse window: games-host server.test.ts */,
      authorize: allowed,
    });

    expect((await host.request(`/g/${ids.game}/${buildId}/`)).status).toBe(200);
    releaseState('coming_soon');
    // The public path is how a listed game reaches anyone: a coming soon game must not be on it.
    expect(await allowed({ gameId: ids.game, buildId })).toBe(false);
    expect((await host.request(`/g/${ids.game}/${buildId}/`)).status).toBe(404);
    expect((await post('access', { gameId: ids.game, buildId }, 'session=tester')).status).toBe(404);

    deps.db.insert(schema.gameEarlyAccess).values({ gameId: ids.game, userId: tester }).run();
    const grantResponse = await post('access', { gameId: ids.game, buildId }, 'session=tester');
    expect(grantResponse.status).toBe(200);
    expect(await grantResponse.json()).toEqual({ allowed: true });

    // Removing the tester's early access denies the next access check.
    deps.db.delete(schema.gameEarlyAccess).where(eq(schema.gameEarlyAccess.userId, tester)).run();
    expect((await post('access', { gameId: ids.game, buildId }, 'session=tester')).status).toBe(404);

    releaseState('released');
    expect((await host.request(`/g/${ids.game}/${buildId}/`)).status).toBe(200);
  });
});
