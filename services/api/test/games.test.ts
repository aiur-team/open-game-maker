import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { sweepPlaySessions } from '../src/analytics/retention.js';
import { createGameRow } from '../src/games/games.js';
import { CommitServiceRepoProvisioner, NullRepoProvisioner } from '../src/games/repo-provisioner.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';
import { writeQaState } from '../src/qa/state.js';
import { signIn } from './auth-helpers.js';

const now = '2026-11-01T00:00:00.000Z';
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const creator: TestUser = {
  kind: 'user',
  userId: 'u-creator',
  displayName: 'Creator',
  email: 'creator@example.com',
  platformRole: 'none',
  capability: 'creator',
};
const admin: TestUser = {
  kind: 'user',
  userId: 'u-admin',
  displayName: 'Admin',
  email: 'admin@example.com',
  platformRole: 'admin',
  capability: 'creator',
};
const player: TestUser = {
  kind: 'user',
  userId: 'u-player',
  displayName: 'Player',
  email: 'player@example.com',
  platformRole: 'none',
  capability: 'player',
};

function seedUsers(deps: ReturnType<typeof makeDeps>) {
  installUsers(deps, [creator, admin, player]);
}

async function createGame(app: Awaited<ReturnType<typeof makeApp>>['app'], user = creator) {
  return app.request('/api/v1/games', {
    method: 'POST',
    headers: { ...asUser(user.userId), 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Castle Game', repoVisibility: 'private' }),
  });
}

describe('games routes', () => {
  it('keeps list access reads constant as more games are added', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    const add = (name: string) =>
      createGameRow(deps.db, { ownerId: creator.userId, title: name, repoVisibility: 'private' });
    add('First');
    const { app } = await makeApp(deps);
    const prepare = vi.spyOn(deps.sqlite, 'prepare');
    const countReads = async () => {
      prepare.mockClear();
      expect((await app.request('/api/v1/games', { headers: asUser(creator.userId) })).status).toBe(200);
      return prepare.mock.calls.filter(([sql]) => /from\s+"game_access"/iu.test(String(sql))).length;
    };
    const one = await countReads();
    for (let index = 0; index < 5; index++) add(`Game ${index}`);
    const six = await countReads();
    expect(one).toBeGreaterThan(0);
    expect(six).toBe(one);
  });

  it('keeps build art while the wizard logo generates and uses the chosen PNG once ready', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue');
    const requestId = '47500000-0000-4000-8000-000000000010';
    const first = await deps.blobStore.put(Buffer.from('first logo'), 'image/png');
    const second = await deps.blobStore.put(Buffer.from('selected logo'), 'image/png');
    deps.db
      .insert(schema.newGameLogoRequests)
      .values({
        id: requestId,
        ownerId: creator.userId,
        title: 'Lantern Bay',
        createdAt: new Date().toISOString(),
        status: 'pending',
      })
      .run();
    const game = createGameRow(deps.db, {
      ownerId: creator.userId,
      title: 'Lantern Bay',
      repoVisibility: 'private',
      newGameLogo: { requestId, index: null },
    });
    deps.db
      .insert(schema.branches)
      .values({
        id: 'branch-with-wizard-logo',
        gameId: game.id,
        name: 'main',
        gitRef: 'main',
        latestBuildId: 'build1',
        status: 'active',
        createdBy: creator.userId,
        createdAt: now,
      })
      .run();
    const directory = join(deps.config.gamesRoot, game.id, 'build1');
    mkdirSync(join(directory, 'media'), { recursive: true });
    for (const file of ['thumbnail.png', 'landscape.png', 'old-logo.png']) {
      writeFileSync(join(directory, 'media', file), 'fixture');
    }
    writeFileSync(join(directory, '.complete'), '');
    const manifest = { logo: 'media/old-logo.png', loading: { landscape: 'media/landscape.png' } };
    const writeManifest = (logoInArt: boolean) =>
      writeFileSync(join(directory, 'manifest.json'), JSON.stringify({ ...manifest, logoInArt }));
    writeManifest(true);
    const { app } = await makeApp(deps);
    const get = (path: string) => app.request(path, { headers: asUser(creator.userId) });
    const detail = `/api/v1/games/${game.id}`;
    const pendingMedia = {
      logoStatus: 'pending',
      logoInArt: true,
      logoUrl: expect.stringContaining('/media/old-logo.png'),
      coverUrl: expect.stringContaining('/media/thumbnail.png'),
      loadingUrls: { landscape: expect.stringContaining('/media/landscape.png') },
    };
    expect(await (await get(detail)).json()).toMatchObject(pendingMedia);
    expect(await (await get('/api/v1/games')).json()).toMatchObject({ games: [pendingMedia] });
    deps.db
      .update(schema.newGameLogoRequests)
      .set({ status: 'ready', generated: { hashes: [first.hash, second.hash], source: 'mock-broker/codex-cli' } })
      .where(eq(schema.newGameLogoRequests.id, requestId))
      .run();
    const chosen = await app.request(detail, {
      method: 'PATCH',
      headers: { ...asUser(creator.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ logo: { requestId, index: 1 } }),
    });
    expect(chosen.status).toBe(200);
    const baked = await (await get(detail)).json();
    expect(baked).toMatchObject({
      logoInArt: false,
      logoUrl: expect.stringContaining('/new-game-logo/'),
      logoMeta: { aiGenerated: true, source: 'mock-broker/codex-cli' },
    });
    expect(baked).not.toHaveProperty('coverUrl');
    expect(baked).not.toHaveProperty('loadingUrls');
    const { games } = await (await get('/api/v1/games')).json();
    expect(games[0]).toMatchObject({ logoUrl: baked.logoUrl, logoInArt: false });
    expect(games[0]).not.toHaveProperty('coverUrl');
    expect(await (await get(baked.logoUrl)).text()).toBe('selected logo');

    writeManifest(false);
    expect(await (await get(detail)).json()).toMatchObject({
      logoUrl: baked.logoUrl,
      coverUrl: expect.stringContaining('/media/thumbnail.png'),
      loadingUrls: { landscape: expect.stringContaining('/media/landscape.png') },
    });
  });
  it('returns an owner name and an editable creator override in the list and detail', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.db
      .insert(schema.user)
      .values({
        id: creator.userId,
        name: 'Uncle Kevin',
        email: creator.email,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    const game = createGameRow(deps.db, {
      ownerId: creator.userId,
      title: 'Game',
      repoVisibility: 'private',
    });
    const { app } = await makeApp(deps);
    const headers = asUser(creator.userId);
    const list = async () =>
      (await (await app.request('/api/v1/games', { headers })).json()) as { games: Array<{ creatorName: string }> };
    expect((await list()).games[0]?.creatorName).toBe('Uncle Kevin');
    deps.db.update(schema.user).set({ name: 'Kevin' }).where(eq(schema.user.id, creator.userId)).run();
    expect((await list()).games[0]?.creatorName).toBe('Kevin');
    const patch = await app.request(`/api/v1/games/${game.id}`, {
      method: 'PATCH',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ creatorName: 'Finn' }),
    });
    expect(patch.status).toBe(200);
    expect(await patch.json()).toMatchObject({ creatorName: 'Finn' });
    expect((await list()).games[0]?.creatorName).toBe('Finn');
    expect(await (await app.request(`/api/v1/games/${game.id}`, { headers })).json()).toMatchObject({
      creatorName: 'Finn',
    });
    const clear = await app.request(`/api/v1/games/${game.id}`, {
      method: 'PATCH',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ creatorName: null }),
    });
    expect(await clear.json()).toMatchObject({ creatorName: 'Kevin' });
  });
  it('exposes only the selected coming soon card image', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    const game = createGameRow(deps.db, {
      ownerId: creator.userId,
      title: 'Card',
      repoVisibility: 'private',
    });
    deps.db.update(schema.games).set({ releaseState: 'coming_soon' }).where(eq(schema.games.id, game.id)).run();
    deps.db
      .insert(schema.branches)
      .values({
        id: 'branch-card',
        gameId: game.id,
        name: 'main',
        gitRef: 'main',
        latestBuildId: 'build1',
        status: 'active',
        createdBy: creator.userId,
        createdAt: now,
      })
      .run();
    const directory = join(deps.config.gamesRoot, game.id, 'build1');
    deps.db
      .insert(schema.builds)
      .values({
        id: 'build1',
        gameId: game.id,
        branchId: 'branch-card',
        gitSha: 'a'.repeat(40),
        sdkVersion: '1.0.0',
        saveSchemaVersion: 1,
        achievementCatalogHash: 'b'.repeat(64),
        status: 'tested',
        artifact: 'present',
        artifactPath: directory,
        createdAt: now,
      })
      .run();
    mkdirSync(join(directory, 'media'), { recursive: true });
    writeFileSync(join(directory, 'media', 'thumbnail.png'), 'card image');
    writeFileSync(join(directory, 'media', 'secret.png'), 'secret');
    mkdirSync(join(directory, 'ui-library'));
    writeFileSync(join(directory, 'ui-library', 'index.html'), 'gallery');
    writeFileSync(
      join(directory, 'manifest.json'),
      JSON.stringify({ logoInArt: true, uiLibrary: 'ui-library/index.html' }),
    );
    writeFileSync(join(directory, '.complete'), '');
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: game.id, userId: player.userId }).run();
    const { app } = await makeApp(deps);
    const body = (await (await app.request('/api/v1/games', { headers: asUser(player.userId) })).json()) as {
      games: Array<{ coverUrl: string; logoInArt?: boolean }>;
    };
    expect(body.games[0]!.logoInArt).toBe(true);
    expect(body.games[0]).not.toHaveProperty('uiLibrary');
    const card = await app.request(body.games[0]!.coverUrl);
    expect(card.status).toBe(200);
    expect(card.headers.get('content-security-policy')).toContain('sandbox');
    expect(await card.text()).toBe('card image');
    const ownerList = (await (await app.request('/api/v1/games', { headers: asUser(creator.userId) })).json()) as {
      games: Array<{ coverUrl: string }>;
    };
    expect((await app.request(ownerList.games[0]!.coverUrl)).status).toBe(200);
    expect(ownerList.games[0]).toMatchObject({ uiLibrary: 'ui-library/index.html', uiLibraryBuildId: 'build1' });
    const detail = (await (
      await app.request(`/api/v1/games/${game.id}`, { headers: asUser(creator.userId) })
    ).json()) as {
      coverUrl: string;
    };
    expect((await app.request(detail.coverUrl)).status).toBe(200);
    expect(detail).toMatchObject({ uiLibrary: 'ui-library/index.html', uiLibraryBuildId: 'build1' });
    const playerDetail = await (
      await app.request(`/api/v1/games/${game.id}`, { headers: asUser(player.userId) })
    ).json();
    expect(playerDetail).not.toHaveProperty('uiLibrary');
    const secret = `https://games.example.test/g/${game.id}/build1/media/secret.png`;
    const token = Buffer.from(secret).toString('base64url');
    expect((await app.request(`/api/v1/games/${game.id}/card-image/${token}`)).status).toBe(404);
  }, 60_000);
  it('lists coming soon games without granting players access', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.db
      .insert(schema.allowedUsers)
      .values({ email: player.email, role: 'player', addedBy: admin.userId, addedAt: now })
      .run();
    deps.db
      .insert(schema.games)
      .values({
        id: 'g-soon',
        ownerId: creator.userId,
        title: 'Soon',
        slug: 'soon',
        visibility: 'listed',
        releaseState: 'coming_soon',
        repoVisibility: 'private',
        createdAt: now,
      })
      .run();
    const outsider: TestUser = { ...player, userId: 'u-outside', email: 'outside@example.com' };
    const outsideAdmin: TestUser = {
      ...admin,
      userId: 'u-admin-outside',
      email: 'other-admin@example.com',
    };
    installUsers(deps, [creator, admin, player, outsider, outsideAdmin]);
    const { app } = await makeApp(deps);
    expect(await (await app.request('/api/v1/games/g-soon', { headers: asUser(creator.userId) })).json()).toMatchObject(
      {
        canEdit: true,
        canManageRelease: true,
      },
    );
    expect(await (await app.request('/api/v1/games', { headers: asUser(outsideAdmin.userId) })).json()).toMatchObject({
      games: [{ id: 'g-soon', canPlay: true, canManageRelease: true }],
    });
    expect(
      (await app.request('/api/v1/admin/games/g-soon/early-access', { headers: asUser(outsideAdmin.userId) })).status,
    ).toBe(200);
    expect(await (await app.request('/api/v1/games', { headers: asUser(outsider.userId) })).json()).toMatchObject({
      games: [{ id: 'g-soon', canPlay: false, canEdit: false }],
    });
    expect((await app.request('/api/v1/games/g-soon/builds', { headers: asUser(outsider.userId) })).status).toBe(403);
    expect(
      await (await app.request('/api/v1/games/resolve/soon', { headers: asUser(outsider.userId) })).json(),
    ).toMatchObject({ error: 'coming_soon' });
    deps.db
      .insert(schema.allowedUsers)
      .values({ email: outsider.email, role: 'player', addedBy: admin.userId, addedAt: now })
      .run();
    expect(
      (
        await app.request('/api/v1/admin/games/g-soon/early-access', {
          method: 'POST',
          headers: { ...asUser(outsideAdmin.userId), 'content-type': 'application/json' },
          body: JSON.stringify({ email: outsider.email }),
        })
      ).status,
    ).toBe(204);
    const playerDetail = await app.request('/api/v1/games/g-soon', { headers: asUser(outsider.userId) });
    expect(playerDetail.status).toBe(200);
    expect(await playerDetail.json()).toMatchObject({ canEdit: false, canManageRelease: false });
    expect((await app.request('/api/v1/games/resolve/soon', { headers: asUser(outsider.userId) })).status).toBe(200);
    expect(
      (await app.request('/api/v1/games/g-soon/branches/main/design', { headers: asUser(outsider.userId) })).status,
    ).toBe(200);
    expect(
      (
        await app.request(`/api/v1/admin/games/g-soon/early-access/${outsider.userId}`, {
          method: 'DELETE',
          headers: asUser(admin.userId),
        })
      ).status,
    ).toBe(204);
    expect((await app.request('/api/v1/games/resolve/soon', { headers: asUser(outsider.userId) })).status).toBe(403);
    const list = await app.request('/api/v1/games', { headers: asUser(player.userId) });
    expect(await list.json()).toMatchObject({ games: [{ id: 'g-soon', canPlay: false, canEdit: false }] });
    const denied = await app.request('/api/v1/games/resolve/soon', { headers: asUser(player.userId) });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ error: 'coming_soon' });
    expect((await app.request('/api/v1/games/g-soon', { headers: asUser(player.userId) })).status).toBe(403);
    expect(
      (await app.request('/api/v1/games/g-soon/branches/main/design', { headers: asUser(player.userId) })).status,
    ).toBe(403);
    const anonymous = await app.request('/api/v1/games/resolve/soon');
    expect(anonymous.status).toBe(403);
    expect(await anonymous.json()).toMatchObject({ error: 'coming_soon' });
    expect((await app.request('/api/v1/games/resolve/soon', { headers: asUser(creator.userId) })).status).toBe(200);
    expect((await app.request('/api/v1/games/resolve/soon', { headers: asUser(admin.userId) })).status).toBe(200);
    const grantUrl = `/api/v1/admin/games/g-soon/early-access/${player.userId}`;
    expect((await app.request(grantUrl, { method: 'PUT', headers: asUser(player.userId) })).status).toBe(403);
    expect((await app.request(grantUrl, { method: 'PUT', headers: asUser(admin.userId) })).status).toBe(204);
    expect((await app.request('/api/v1/games/resolve/soon', { headers: asUser(player.userId) })).status).toBe(200);
    expect((await app.request(grantUrl, { method: 'DELETE', headers: asUser(admin.userId) })).status).toBe(204);
    expect((await app.request('/api/v1/games/resolve/soon', { headers: asUser(player.userId) })).status).toBe(403);
    expect(
      (
        await app.request('/api/v1/games/g-soon', {
          method: 'PATCH',
          headers: { ...asUser(player.userId), 'content-type': 'application/json' },
          body: JSON.stringify({ releaseState: 'released' }),
        })
      ).status,
    ).toBe(403);
    expect(deps.db.select().from(schema.gameHealthEvents).all()).toHaveLength(0);
    const unmark = await app.request('/api/v1/games/g-soon', {
      method: 'PATCH',
      headers: { ...asUser(creator.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ releaseState: 'released', preserveVisibility: true }),
    });
    expect(await unmark.json()).toMatchObject({ releaseState: 'released', visibility: 'listed' });
    deps.db.update(schema.games).set({ releaseState: 'coming_soon' }).where(eq(schema.games.id, 'g-soon')).run();
    const release = await app.request('/api/v1/games/g-soon', {
      method: 'PATCH',
      headers: { ...asUser(outsideAdmin.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ releaseState: 'released' }),
    });
    expect(release.status).toBe(200);
    expect(deps.db.select().from(schema.gameHealthEvents).all()).toMatchObject([
      { gameId: 'g-soon' },
      { gameId: 'g-soon' },
    ]);
    expect(await release.json()).toMatchObject({ releaseState: 'released', visibility: 'listed' });
    // Released and listed: every signed-in account plays it (core#2270).
    expect((await app.request('/api/v1/games/resolve/soon', { headers: asUser(player.userId) })).status).toBe(200);
    expect((await app.request(grantUrl, { method: 'PUT', headers: asUser(admin.userId) })).status).toBe(204);
    expect((await app.request('/api/v1/games/resolve/soon', { headers: asUser(player.userId) })).status).toBe(200);
    for (const visibility of ['private', 'listed']) {
      expect(
        (
          await app.request('/api/v1/games/g-soon', {
            method: 'PATCH',
            headers: { ...asUser(creator.userId), 'content-type': 'application/json' },
            body: JSON.stringify({ visibility }),
          })
        ).status,
      ).toBe(200);
    }
    expect(deps.db.select().from(schema.gameHealthEvents).all()).toHaveLength(3);
  }, 60_000);
  it('isolates the QA creator before provisioning and refuses an unsafe repository', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    const provisioner = new NullRepoProvisioner();
    deps.registry.repoProvisioner = provisioner;
    writeQaState(deps.db, {
      userId: creator.userId,
      email: creator.email,
      gameId: 'g-qa',
      decisions: [],
      received: [],
    });
    const { app } = await makeApp(deps);
    deps.registry.repoProvisioner = {
      async provision(game) {
        const response = await app.request(`/internal/games/${game.id}/repo`, {
          headers: { authorization: 'Bearer internal-token-for-tests-0123456789', 'x-ogm-service': 'commit' },
        });
        expect(await response.json()).toMatchObject({ owner: 'instance', name: 'qa-games' });
        return provisioner.provision(game);
      },
    };
    expect((await createGame(app)).status).toBe(503);
    deps.db
      .insert(schema.games)
      .values({
        id: 'g_legacy-qa',
        ownerId: creator.userId,
        title: 'Legacy QA',
        slug: 'legacy-qa',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: now,
      })
      .run();
    expect(
      (
        await app.request('/api/v1/games/g_legacy-qa/provision', {
          method: 'POST',
          headers: asUser(creator.userId),
        })
      ).status,
    ).toBe(503);
    deps.config.qaInstanceRepo = { owner: 'INSTANCE', name: 'GAMES' };
    expect((await createGame(app)).status).toBe(503);
    deps.config.qaInstanceRepo = { owner: 'instance', name: 'qa-games' };
    const response = await createGame(app);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ repo: { owner: 'instance', name: 'qa-games' } });
    const game = deps.db
      .select()
      .from(schema.games)
      .all()
      .find((row) => row.githubRepo === 'qa-games');
    expect(game).toMatchObject({ githubOwner: 'instance', githubRepo: 'qa-games' });
    expect(provisioner.calls[0]).toMatchObject({ repository: { owner: 'instance', name: 'qa-games' } });
  });
  it('records play per user and refuses unauthorized games', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.db
      .insert(schema.games)
      .values({
        id: 'g-play',
        ownerId: creator.userId,
        title: 'Play',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: now,
      })
      .run();
    const { app } = await makeApp(deps);
    expect(
      (await app.request('/api/v1/games/g-play/play', { method: 'POST', headers: asUser(player.userId) })).status,
    ).toBe(403);
    expect(
      (await app.request('/api/v1/games/g-play/play', { method: 'POST', headers: asUser(creator.userId) })).status,
    ).toBe(200);
    deps.db.update(schema.gamePlays).set({ lastPlayedAt: now }).run();
    expect(
      (await app.request('/api/v1/games/g-play/play', { method: 'POST', headers: asUser(creator.userId) })).status,
    ).toBe(200);
    const listed = await app.request('/api/v1/games', { headers: asUser(creator.userId) });
    const body = (await listed.json()) as { games: { id: string; lastPlayedAt: string | null }[] };
    expect(body.games[0]).toMatchObject({ id: 'g-play', lastPlayedAt: expect.any(String) });
    expect(body.games[0]!.lastPlayedAt! > now).toBe(true);
    expect(deps.db.select().from(schema.gamePlays).all()).toHaveLength(1);
    deps.db.update(schema.games).set({ visibility: 'listed' }).run();
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: 'g-play', userId: player.userId }).run();
    const otherList = await app.request('/api/v1/games', { headers: asUser(player.userId) });
    const otherBody = (await otherList.json()) as { games: { lastPlayedAt: string | null }[] };
    expect(otherBody.games[0]?.lastPlayedAt).toBeNull();
  });

  it('provisions and stores a creator game, then resolves it through the registry', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    const provisioner = new NullRepoProvisioner();
    deps.registry.repoProvisioner = provisioner;
    const { app } = await makeApp(deps);

    // No GitHub connection: the operator installed the App on the instance repository once.
    const response = await createGame(app);
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      id: string;
      slug: string;
      repo: { owner: string; name: string; url: string };
    };
    expect(body.repo).toEqual({
      owner: 'instance',
      name: 'games',
      url: 'https://github.com/instance/games',
    });
    expect(provisioner.calls).toEqual([{ id: body.id, title: 'Castle Game', slug: body.slug, visibility: 'private' }]);
    const starter = deps.db.select().from(schema.builds).get();
    expect(starter).toMatchObject({ gameId: body.id, gitSha: '0'.repeat(40), status: 'tested', artifact: 'present' });
    expect(deps.sqlite.prepare('SELECT latest_build_id FROM branches WHERE game_id = ?').get(body.id)).toEqual({
      latest_build_id: starter!.id,
    });
    expect(deps.db.select().from(schema.games).get()).toMatchObject({
      id: body.id,
      ownerId: creator.userId,
      githubOwner: 'instance',
      githubRepo: 'games',
      githubPath: `games/${body.slug}`,
      repoUrl: 'https://github.com/instance/games',
    });
    await expect(deps.registry.gameResolver?.(body.id)).resolves.toEqual({
      ownerId: creator.userId,
      visibility: 'private',
    });
  });

  it('still creates the game when its starter cannot be installed, since the first agent build replaces it', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.registry.repoProvisioner = new NullRepoProvisioner();
    deps.config.gameTemplateRef = 'game-unknown@1';
    const events: Record<string, unknown>[] = [];
    const log = deps.log;
    deps.log = (event) => {
      events.push(event);
      log(event);
    };
    const { app } = await makeApp(deps);
    const response = await createGame(app);
    expect(response.status).toBe(201);
    const { id } = (await response.json()) as { id: string };
    expect(deps.db.select().from(schema.builds).all()).toHaveLength(0);
    expect(events).toContainEqual({ event: 'starter-build-failed', gameId: id, error: 'starter_template_unknown' });
  });

  // #1668: the app plays a game's own loading track while it loads. A path that is not a shipped mp3 under media/
  // must not reach the app, which would otherwise fetch it and fall back only after a failed request.
  it("lists a game's loading track from its build manifest only when the file ships", async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.registry.repoProvisioner = new NullRepoProvisioner();
    const { app } = await makeApp(deps);
    const created = await createGame(app);
    const { id } = (await created.json()) as { id: string };
    const outbox = () =>
      deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
    const { session } = await signIn(app, outbox, 'kevin@example.com');
    const owner = deps.db.select().from(schema.user).where(eq(schema.user.email, 'kevin@example.com')).get()!;
    deps.db.update(schema.games).set({ ownerId: owner.id }).where(eq(schema.games.id, id)).run();
    installUsers(deps, [{ ...creator, userId: owner.id, email: owner.email }]);
    const ownerHeaders = { ...asUser(owner.id), cookie: session };
    deps.db.update(schema.branches).set({ latestBuildId: 'build1' }).where(eq(schema.branches.gameId, id)).run();
    const directory = join(deps.config.gamesRoot, id, 'build1');
    mkdirSync(join(directory, 'media'), { recursive: true });
    writeFileSync(join(directory, '.complete'), '');
    // A display sidecar written before loading music existed: the build's manifest still supplies the track.
    writeFileSync(join(directory, '.ogm-display.json'), JSON.stringify({ description: 'Cellar', tags: ['Cozy'] }));
    const list = async () =>
      (
        (await (await app.request('/api/v1/games', { headers: ownerHeaders })).json()) as {
          games: Array<Record<string, unknown>>;
        }
      ).games[0]!;
    writeFileSync(join(directory, 'manifest.json'), JSON.stringify({ loadingMusic: 'media/cellar.mp3' }));
    expect(await list()).not.toHaveProperty('loadingMusicUrl');
    writeFileSync(join(directory, 'media', 'cellar.mp3'), 'mp3');
    expect((await list()).loadingMusicUrl).toMatch(
      new RegExp(`^/api/v1/artifacts/media/d/${id}/build1/media/cellar\\.mp3$`),
    );
    writeFileSync(join(directory, 'media', 'landscape.png'), 'png');
    writeFileSync(
      join(directory, 'manifest.json'),
      JSON.stringify({ logoInArt: true, loading: { landscape: 'media/landscape.png' } }),
    );
    const landscapeOnly = await list();
    expect(landscapeOnly).toMatchObject({
      logoInArt: true,
      loadingUrls: {
        portrait: expect.stringContaining('/media/landscape.png'),
        landscape: expect.stringContaining('/media/landscape.png'),
      },
    });
    expect(landscapeOnly).not.toHaveProperty('loadingImages');
    writeFileSync(join(directory, 'media', 'portrait.webp'), 'webp');
    writeFileSync(join(directory, 'media', 'landscape.avif'), 'avif');
    writeFileSync(
      join(directory, 'manifest.json'),
      JSON.stringify({ loading: { portrait: 'media/portrait.webp', landscape: 'media/landscape.avif' } }),
    );
    expect((await list()).loadingUrls).toMatchObject({
      portrait: expect.stringContaining('/media/portrait.webp'),
      landscape: expect.stringContaining('/media/landscape.avif'),
    });
    writeFileSync(join(directory, 'manifest.json'), JSON.stringify({ loadingMusic: '../secret.mp3' }));
    expect(await list()).not.toHaveProperty('loadingMusicUrl');
  });

  it('lists media from the current complete main build', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.registry.repoProvisioner = new NullRepoProvisioner();
    const { app } = await makeApp(deps);
    const created = await createGame(app);
    const { id } = (await created.json()) as { id: string };
    const outbox = () =>
      deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
    const { session } = await signIn(app, outbox, 'kevin@example.com');
    const owner = deps.db.select().from(schema.user).where(eq(schema.user.email, 'kevin@example.com')).get()!;
    deps.db.update(schema.games).set({ ownerId: owner.id }).where(eq(schema.games.id, id)).run();
    installUsers(deps, [{ ...creator, userId: owner.id, email: owner.email }]);
    const ownerHeaders = { ...asUser(owner.id), cookie: session };
    deps.db.update(schema.branches).set({ latestBuildId: 'build1' }).where(eq(schema.branches.gameId, id)).run();
    const directory = join(deps.config.gamesRoot, id, 'build1');
    mkdirSync(join(directory, 'media'), { recursive: true });
    for (const file of [
      'thumbnail.png',
      'trailer-landscape.mp4',
      'trailer-portrait.mp4',
      'logo.png',
      'loading-portrait.png',
      'loading-landscape.png',
    ])
      writeFileSync(join(directory, 'media', file), file);
    const list = async () =>
      (
        (await (await app.request('/api/v1/games', { headers: ownerHeaders })).json()) as {
          games: Array<Record<string, unknown>>;
        }
      ).games[0]!;
    expect(await list()).not.toHaveProperty('coverUrl');
    writeFileSync(join(directory, 'manifest.json'), JSON.stringify({ logo: '../logo.png' }));
    writeFileSync(join(directory, '.complete'), '');
    expect(await list()).not.toHaveProperty('logoUrl');
    writeFileSync(
      join(directory, 'manifest.json'),
      JSON.stringify({ logo: 'media/logo.png', padding: 'x'.repeat(1024 * 1024) }),
    );
    expect(await list()).not.toHaveProperty('logoUrl');
    writeFileSync(
      join(directory, '.ogm-display.json'),
      JSON.stringify({
        logo: 'media/logo.png',
        genres: ['puzzle'],
        loading: { portrait: 'media/loading-portrait.png', landscape: 'media/loading-landscape.png' },
      }),
    );
    writeFileSync(
      join(directory, 'manifest.json'),
      JSON.stringify({ description: 'Published description', tags: ['Cozy'] }),
    );
    mkdirSync(join(directory, 'assets'), { recursive: true });
    const sharedFiles = [
      'media/logo.png',
      'media/thumbnail.png',
      'media/loading-portrait.png',
      'media/loading-landscape.png',
    ];
    const phases = () => ({
      boot: { bytes: 0, files: 0 },
      ready: { bytes: 0, files: 0 },
      stream: { bytes: 0, files: 0 },
    });
    writeFileSync(
      join(directory, 'assets/cache-plan.json'),
      JSON.stringify({
        version: 1,
        gameId: id,
        buildId: 'build1',
        built: now,
        sdkVersion: '1',
        tiers: ['desktop'],
        entries: sharedFiles.map((sourcePath, index) => ({
          sha256: String(index + 1).repeat(64),
          url: `/a/${String(index + 1).repeat(64)}.png`,
          sourcePath,
          bytes: 10,
          kind: 'sprite',
          phase: 'boot',
          tiers: ['*'],
        })),
        totals: { desktop: phases(), mobile: phases(), low: phases() },
      }),
    );
    writeFileSync(
      join(directory, '.ogm-display.json'),
      JSON.stringify({
        logo: 'media/logo.png',
        genres: ['puzzle'],
        loading: { portrait: 'media/loading-portrait.png', landscape: 'media/loading-landscape.png' },
        sharedUrls: Object.fromEntries(
          sharedFiles.map((sourcePath, index) => [sourcePath, `/a/${String(index + 1).repeat(64)}.png`]),
        ),
      }),
    );
    const draftPath = (path: string) =>
      expect.stringMatching(new RegExp(`^/api/v1/artifacts/media/d/${id}/build1/${path.replace('.', '\\.')}$`));
    const direct = (path: string) => expect.stringMatching(new RegExp(`/m/${id}/build1/[\\w-]+/${path}$`));
    const pendingMedia = await list();
    expect(pendingMedia.logoUrl).toEqual(direct(`a/1{64}.png`));
    expect(pendingMedia.coverUrl).toEqual(direct(`a/2{64}.png`));
    expect(pendingMedia.loadingUrls).toMatchObject({
      portrait: draftPath(`a/${'3'.repeat(64)}.png`),
      landscape: draftPath(`a/${'4'.repeat(64)}.png`),
    });
    expect(await list()).toMatchObject({
      tagline: 'Published description',
      tags: ['Cozy'],
      logoUrl: expect.any(String),
    });
    expect((await app.request(`/api/v1/games/${id}/play`, { method: 'POST', headers: ownerHeaders })).status).toBe(200);
    const loadingShapes = ['phone-portrait', 'phone-landscape', 'tablet-portrait', 'tablet-landscape', 'desktop'];
    const sources = Object.fromEntries(
      ['avif', 'webp', 'png'].map((format) => [
        format,
        [{ width: 320, path: `media/ogm-variants/${'a'.repeat(64)}.${format}` }],
      ]),
    );
    writeFileSync(
      join(directory, '.ogm-display.json'),
      JSON.stringify({
        logo: 'media/logo.png',
        genres: ['puzzle'],
        description: 'Match colour blobs and drop blocks in a forest duel.',
        tags: ['Versus', 'Cozy'],
        loading: { portrait: 'media/loading-portrait.png', landscape: 'media/loading-landscape.png' },
        slotImages: {
          tile: { mode: 'per-ratio', variants: { 'phone-portrait': 'media/tile-portrait.png' } },
          loading: {
            mode: 'per-ratio',
            variants: Object.fromEntries(loadingShapes.map((shape) => [shape, `media/loading-${shape}.png`])),
          },
        },
        sharedUrls: Object.fromEntries(
          sharedFiles.map((sourcePath, index) => [sourcePath, `/a/${String(index + 1).repeat(64)}.png`]),
        ),
        images: {
          'media/tile-portrait.png': { width: 640, height: 360, sources },
          'media/thumbnail.png': { width: 640, height: 360, sources },
          'media/logo.png': { width: 640, height: 360, sources },
          'media/loading-portrait.png': { width: 640, height: 360, sources },
          'media/loading-landscape.png': { width: 640, height: 360, sources },
          ...Object.fromEntries(
            loadingShapes.map((shape) => [`media/loading-${shape}.png`, { width: 640, height: 360, sources }]),
          ),
        },
      }),
    );
    expect(await list()).toMatchObject({
      coverImage: {
        width: 640,
        sources: {
          avif: [{ width: 320, path: direct(`media/ogm-variants/a{64}.avif`) }],
        },
      },
      logoImage: { height: 360 },
      slotImages: {
        tile: {
          'phone-portrait': {
            sources: {
              avif: [{ path: direct(`media/ogm-variants/a{64}.avif`) }],
            },
          },
        },
      },
    });
    const detail = await (await app.request(`/api/v1/games/${id}`, { headers: ownerHeaders })).json();
    expect(Object.keys(detail.slotImages.loading).sort()).toEqual([...loadingShapes].sort());
    expect(detail).toMatchObject({
      loadingUrls: { portrait: draftPath(`a/${'3'.repeat(64)}.png`) },
      loadingImages: {
        portrait: {
          sources: {
            avif: [{ path: draftPath(`media/ogm-variants/${'a'.repeat(64)}.avif`) }],
          },
        },
      },
    });
    expect(await list()).toMatchObject({
      lastPlayedAt: expect.any(String),
      choices: { genre: ['puzzle'] },
      tagline: 'Match colour blobs and drop blocks in a forest duel.',
      tags: ['Versus', 'Cozy'],
      loadingUrls: {
        portrait: draftPath(`a/${'3'.repeat(64)}.png`),
        landscape: draftPath(`a/${'4'.repeat(64)}.png`),
      },
      trailerUrl: direct(`media/trailer-landscape.mp4`),
    });
    // The web renders tile art only when logoUrl/coverUrl are set; dropping them blanked every tile (2026-11-21).
    expect(await list()).toMatchObject({
      logoUrl: direct(`a/1{64}.png`),
      coverUrl: direct(`a/2{64}.png`),
    });
    // An older build's portrait cut is never offered: every game shows its one 16:9 trailer.
    expect(await list()).not.toHaveProperty('portraitTrailerUrl');
    for (const badImage of [
      { width: 0, height: 360, sources },
      { width: 640, height: 360, sources: { ...sources, avif: [] } },
      { width: 640, height: 360, sources: { ...sources, avif: [null] } },
      { width: 640, height: 360, sources: { ...sources, avif: [{ width: 320, path: '../unsafe.avif' }] } },
    ]) {
      writeFileSync(
        join(directory, '.ogm-display.json'),
        JSON.stringify({
          logo: 'media/logo.png',
          sharedUrls: { 'media/thumbnail.png': `/a/${'2'.repeat(64)}.png` },
          images: { 'media/thumbnail.png': badImage },
        }),
      );
      const game = await list();
      expect(game).not.toHaveProperty('coverImage');
      expect(game.coverUrl).toEqual(direct(`a/2{64}.png`));
    }

    writeFileSync(
      join(directory, 'manifest.json'),
      JSON.stringify({ loading: { landscape: 'media/loading-landscape.png' } }),
    );
    writeFileSync(
      join(directory, '.ogm-display.json'),
      JSON.stringify({
        loading: { landscape: 'media/loading-landscape.png' },
        sharedUrls: { 'media/loading-landscape.png': `/a/${'4'.repeat(64)}.png` },
        images: { 'media/loading-landscape.png': { width: 640, height: 360, sources } },
      }),
    );
    const landscapeOnly = await list();
    expect(landscapeOnly.loadingUrls).toMatchObject({
      portrait: draftPath(`a/${'4'.repeat(64)}.png`),
      landscape: draftPath(`a/${'4'.repeat(64)}.png`),
    });
    const landscapeImages = landscapeOnly.loadingImages as { portrait: { sources: unknown }; landscape: unknown };
    expect(landscapeImages.portrait).toEqual(landscapeImages.landscape);

    writeFileSync(join(directory, 'media/loading-portrait.png'), 'portrait');
    writeFileSync(
      join(directory, 'manifest.json'),
      JSON.stringify({ loading: { portrait: 'media/loading-portrait.png', landscape: 'media/loading-landscape.png' } }),
    );
    writeFileSync(
      join(directory, '.ogm-display.json'),
      JSON.stringify({
        loading: { portrait: 'media/loading-portrait.png', landscape: 'media/loading-landscape.png' },
        images: { 'media/loading-landscape.png': { width: 640, height: 360, sources } },
      }),
    );
    const portraitUrlOnly = await list();
    expect(portraitUrlOnly.loadingUrls).toMatchObject({ portrait: draftPath('media/loading-portrait.png') });
    expect(portraitUrlOnly.loadingImages).toBeUndefined();
  });

  it('lists plays and the published version as detail stats', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.registry.repoProvisioner = new NullRepoProvisioner();
    const { app } = await makeApp(deps);
    const { id } = (await (await createGame(app)).json()) as { id: string };
    const stats = async () =>
      (
        (await (await app.request('/api/v1/games', { headers: asUser(creator.userId) })).json()) as {
          games: Array<Record<string, unknown>>;
        }
      ).games[0]!.stats;
    // A game nobody has played or published shows no stat cells rather than zeros.
    expect(await stats()).toEqual({});
    const branch = deps.db.select().from(schema.branches).where(eq(schema.branches.gameId, id)).get()!;
    deps.db
      .insert(schema.builds)
      .values({
        id: 'build-stats',
        gameId: id,
        branchId: branch.id,
        gitSha: 'a'.repeat(40),
        sdkVersion: '1.0.0',
        saveSchemaVersion: 1,
        achievementCatalogHash: 'b'.repeat(64),
        status: 'tested',
        artifact: 'present',
        artifactPath: '/artifacts/build-stats',
        createdAt: now,
      })
      .run();
    deps.db
      .insert(schema.overrideSnapshots)
      .values({
        id: 'snap-stats',
        gameId: id,
        branchId: branch.id,
        buildId: 'build-stats',
        headRev: 0,
        sha256: 'c'.repeat(64),
        entriesJson: '[]',
        entityOpsJson: '[]',
        foldSha: 'd'.repeat(40),
        createdAt: now,
      })
      .run();
    deps.db
      .insert(schema.releases)
      .values({
        id: 'rel-stats',
        gameId: id,
        seq: 2,
        version: '2.1.0',
        buildId: 'build-stats',
        snapshotId: 'snap-stats',
        gitTag: `gm/${id}/v2.1.0`,
        kind: 'publish',
        changelogJson: '{"summary":"Updates","items":[]}',
        publishedBy: creator.userId,
        publishedAt: now,
      })
      .run();
    deps.db.update(schema.games).set({ publishedReleaseId: 'rel-stats' }).where(eq(schema.games.id, id)).run();
    const playId = '258db497-0012-41aa-8c12-c69c3a29b503';
    const play = (id: string) =>
      app.request(`/api/v1/games/${id}/play`, {
        method: 'POST',
        headers: { ...asUser(creator.userId), 'x-ogm-play-id': playId },
      });
    expect((await play(id)).status).toBe(200);
    expect((await play(id)).status).toBe(200);
    expect(await stats()).toEqual({ plays: 1, version: '2.1.0' });
    const current = new Date().toISOString();
    deps.db
      .insert(schema.gamePlaySessions)
      .values(
        Array.from({ length: 99 }, (_, i) => ({
          gameId: id,
          id: `other-${i}`,
          userId: creator.userId,
          createdAt: current,
        })),
      )
      .run();
    expect(
      (
        await app.request(`/api/v1/games/${id}/play`, {
          method: 'POST',
          headers: { ...asUser(creator.userId), 'x-ogm-play-id': '258db497-0012-41aa-8c12-c69c3a29b504' },
        })
      ).status,
    ).toBe(200);
    expect(await stats()).toEqual({ plays: 1, version: '2.1.0' });
    deps.db.update(schema.gamePlaySessions).set({ createdAt: '2000-01-01T00:00:00.000Z' }).run();
    expect(sweepPlaySessions(deps.sqlite)).toBe(100);
    expect(await stats()).toEqual({ plays: 1, version: '2.1.0' });
    expect(
      (
        await app.request(`/api/v1/games/${id}/play`, {
          method: 'POST',
          headers: { ...asUser(creator.userId), 'x-ogm-play-id': '258db497-0012-41aa-8c12-c69c3a29b505' },
        })
      ).status,
    ).toBe(200);
    expect(await stats()).toEqual({ plays: 2, version: '2.1.0' });

    const detail = await app.request(`/api/v1/games/${id}`, { headers: asUser(creator.userId) });
    expect(((await detail.json()) as { stats: unknown }).stats).toEqual({ plays: 2, version: '2.1.0' });
  });

  it('refuses game creation by a player before provisioning', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    const provisioner = new NullRepoProvisioner();
    deps.registry.repoProvisioner = provisioner;
    const { app } = await makeApp(deps);
    const response = await createGame(app, player);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'forbidden' });
    expect(provisioner.calls).toEqual([]);
  });

  it('defaults demo off, permits editors to change it, and serves it in the games list', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.registry.repoProvisioner = new NullRepoProvisioner();
    const { app } = await makeApp(deps);
    const created = await createGame(app);
    const game = (await created.json()) as { id: string; demo: boolean };
    expect(game.demo).toBe(false);
    const patch = (userId: string, demo: boolean) =>
      app.request(`/api/v1/games/${game.id}`, {
        method: 'PATCH',
        headers: { ...asUser(userId), 'content-type': 'application/json' },
        body: JSON.stringify({ demo }),
      });
    expect((await patch(player.userId, true)).status).toBe(404);
    const updated = await patch(creator.userId, true);
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ demo: true });
    const list = await app.request('/api/v1/games', { headers: asUser(creator.userId) });
    expect(await list.json()).toMatchObject({ games: [{ id: game.id, demo: true }] });
    const disabled = await patch(creator.userId, false);
    expect(disabled.status).toBe(200);
    expect(await disabled.json()).toMatchObject({ demo: false });
    const refreshed = await app.request('/api/v1/games', { headers: asUser(creator.userId) });
    expect(await refreshed.json()).toMatchObject({ games: [{ id: game.id, demo: false }] });
  });

  it('rejects the removed AI asset preference', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.registry.repoProvisioner = new NullRepoProvisioner();
    const { app } = await makeApp(deps);
    const created = await createGame(app);
    const body = (await created.json()) as { id: string };
    expect(body).not.toHaveProperty('allowAiGeneratedAssets');
    const patched = await app.request(`/api/v1/games/${body.id}`, {
      method: 'PATCH',
      headers: { ...asUser(creator.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ allowAiGeneratedAssets: false }),
    });
    expect(patched.status).toBe(400);
  });

  it('creates a game for a creator who never connected GitHub', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.registry.repoProvisioner = new NullRepoProvisioner();
    const { app } = await makeApp(deps);
    expect(deps.db.select().from(schema.githubConnections).all()).toEqual([]);
    const response = await createGame(app);
    expect(response.status).toBe(201);
    expect(deps.db.select().from(schema.games).all()).toHaveLength(1);
  });

  it('enforces the daily game cap before provisioning, even for concurrent creates', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.config.testerNewGamesPerDay = 1;
    deps.registry.repoProvisioner = new NullRepoProvisioner();
    const { app } = await makeApp(deps);
    const results = await Promise.all([createGame(app), createGame(app)]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 402]);
    expect(deps.db.select().from(schema.games).all()).toHaveLength(1);
    expect((await createGame(app, admin)).status).toBe(201);
  });

  it('counts a game queued on a prior day before provisioning another today', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.config.testerNewGamesPerDay = 1;
    deps.registry.repoProvisioner = new NullRepoProvisioner();
    deps.db
      .insert(schema.games)
      .values({
        id: 'g_queued',
        ownerId: creator.userId,
        title: 'Queued',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: '2020-01-01T00:00:00.000Z',
      })
      .run();
    deps.db
      .insert(schema.jobs)
      .values({
        id: 'j_queued',
        gameId: 'g_queued',
        branchId: 'main',
        creatorId: creator.userId,
        kind: 'new_game',
        complexity: 1,
        state: 'queued',
        start: 'at_reset',
        startAt: new Date().toISOString(),
        slot: 'new_game',
        plan: '{}',
        reservation: '{}',
        hardCapMicroUsd: 1,
        createdAt: '2020-01-01T00:00:00.000Z',
        updatedAt: '2020-01-01T00:00:00.000Z',
      })
      .run();
    const { app } = await makeApp(deps);
    expect((await createGame(app)).status).toBe(402);
    expect(deps.db.select().from(schema.games).all()).toHaveLength(1);
  });

  it("lets an admin patch another maker's game (Kevin 2026-12-09: admin does everything)", async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.db
      .insert(schema.games)
      .values({
        id: 'g-owned',
        ownerId: creator.userId,
        title: 'Original',
        visibility: 'listed',
        repoVisibility: 'private',
        createdAt: now,
      })
      .run();
    const { app } = await makeApp(deps);
    const response = await app.request('/api/v1/games/g-owned', {
      method: 'PATCH',
      headers: { ...asUser(admin.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Taken over' }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ title: 'Taken over' });
  });

  it('returns the game ID when a slow commit service times out', async () => {
    const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => originalTimeout(10));
    try {
      const deps = makeDeps();
      seedUsers(deps);
      deps.registry.repoProvisioner = new CommitServiceRepoProvisioner({
        baseUrl: 'http://127.0.0.1:4301',
        token: 'token',
        instanceRepo: { owner: 'instance', name: 'games' },
        fetch: async (_input, init) =>
          new Promise((_resolve, reject) =>
            init?.signal?.addEventListener('abort', () => reject(new Error('timed out'))),
          ),
      });
      deps.registry.creationRetryDelaysMs = [0, 0];
      const { app } = await makeApp(deps);
      const response = await createGame(app);
      expect(timeout).toHaveBeenCalledWith(20_000);
      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({
        error: 'repo_provisioning_failed',
        details: { gameId: expect.any(String), retryable: true },
      });
      expect(deps.db.select().from(schema.games).all()).toHaveLength(1);
      const listed = await app.request('/api/v1/games', { headers: asUser(creator.userId) });
      expect((await listed.json()).games[0]).toMatchObject({ creationStatus: 'failed' });
    } finally {
      timeout.mockRestore();
    }
  });

  it('returns a recoverable message when GitHub is rate limited', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.registry.repoProvisioner = new CommitServiceRepoProvisioner({
      baseUrl: 'http://127.0.0.1:4301',
      token: 'token',
      instanceRepo: { owner: 'instance', name: 'games' },
      fetch: async () =>
        new Response(
          JSON.stringify({ ok: false, verdict: { reasons: [{ code: 'denylist', detail: 'github rate limited' }] } }),
          { status: 200 },
        ),
    });
    const { app } = await makeApp(deps);
    const response = await createGame(app);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: 'repo_provisioning_failed',
      message: 'GitHub is busy. Please try again later.',
      details: { gameId: expect.any(String), retryable: false, operator: 'quota' },
    });
    expect(deps.db.select().from(schema.games).all()).toHaveLength(1);
  });

  it('retains the game row when the commit service reports an ambiguous server error', async () => {
    const deps = makeDeps();
    deps.registry.creationRetryDelaysMs = [0, 0];
    seedUsers(deps);
    deps.registry.repoProvisioner = new CommitServiceRepoProvisioner({
      baseUrl: 'http://127.0.0.1:4301',
      token: 'token',
      instanceRepo: { owner: 'instance', name: 'games' },
      fetch: async () => new Response(JSON.stringify({ error: 'commit operation failed' }), { status: 502 }),
    });
    const { app } = await makeApp(deps);
    const response = await createGame(app);
    const body = (await response.json()) as { details: { gameId: string } };
    expect(response.status).toBe(502);
    expect(
      deps.db
        .select()
        .from(schema.games)
        .all()
        .map(({ id }) => id),
    ).toEqual([body.details.gameId]);
  });

  it('retains the game row when remote provisioning succeeds but local metadata cannot be recorded', async () => {
    const deps = makeDeps();
    deps.registry.creationRetryDelaysMs = [0, 0];
    seedUsers(deps);
    deps.registry.repoProvisioner = {
      provision: async () => ({
        owner: 'instance',
        repo: 'games',
        url: 'https://github.com/instance/games',
        path: 'games/moonlit-adventure',
        sha: 'a'.repeat(40),
      }),
    };
    deps.sqlite.exec(
      "CREATE TRIGGER fail_game_repo_record BEFORE UPDATE OF repo_url ON games BEGIN SELECT RAISE(ABORT, 'write failed'); END;",
    );
    const { app } = await makeApp(deps);

    const response = await createGame(app);
    const body = (await response.json()) as { details: { gameId: string } };

    expect(response.status).toBe(502);
    expect(body.details.gameId).toMatch(/^g_/);
    expect(deps.db.select().from(schema.games).all()).toMatchObject([
      { id: body.details.gameId, repoUrl: null, ownerId: creator.userId },
    ]);
  });

  it('keeps a failed create row so its owner can resume it (#3515)', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.registry.creationRetryDelaysMs = [0, 0];
    deps.registry.repoProvisioner = {
      provision: async () => {
        throw new Error('commit service unavailable');
      },
    };
    const { app } = await makeApp(deps);
    const failed = await createGame(app);
    expect(failed.status).toBe(502);
    const body = (await failed.json()) as { details: { gameId: string } };
    expect(body).toEqual({
      error: 'repo_provisioning_failed',
      details: { gameId: expect.any(String), retryable: true },
    });
    const listed = await app.request('/api/v1/games', { headers: asUser(creator.userId) });
    expect((await listed.json()).games).toMatchObject([{ id: body.details.gameId, creationStatus: 'failed' }]);
  });

  it('shows a creating state while a repository is being created', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    let finish!: (repo: { owner: string; repo: string; url: string; path: string; sha: string }) => void;
    deps.registry.repoProvisioner = {
      provision: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    };
    const { app } = await makeApp(deps);
    const creating = createGame(app);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    const listed = await app.request('/api/v1/games', { headers: asUser(creator.userId) });
    const body = (await listed.json()) as { games: { id: string; creationStatus: string }[] };
    expect(body.games).toHaveLength(1);
    expect(body.games[0]).toMatchObject({ creationStatus: 'creating' });
    finish({
      owner: 'instance',
      repo: 'games',
      url: 'https://github.com/instance/games',
      path: 'games/castle-game',
      sha: 'a'.repeat(40),
    });
    expect((await creating).status).toBe(201);
  });

  it('prunes only rows named by the failed-create audit', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    const failed = createGameRow(deps.db, {
      ownerId: creator.userId,
      title: 'Failed Game',
      repoVisibility: 'private',
    });
    const other = createGameRow(deps.db, {
      ownerId: creator.userId,
      title: 'Other Game',
      repoVisibility: 'private',
    });
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json({ gameIds: [failed.id] }));
    try {
      const { app } = await makeApp(deps);
      const headers = { 'x-ogm-internal': deps.config.internalToken, 'x-ogm-service': 'commit' };
      const listed = await app.request('/api/v1/internal/admin/games/prune-failed-candidates', { headers });
      expect(await listed.json()).toMatchObject({ games: [{ id: failed.id, title: 'Failed Game' }] });
      const removed = await app.request(`/api/v1/internal/admin/games/${failed.id}/prune-failed`, {
        method: 'DELETE',
        headers,
      });
      expect(await removed.json()).toEqual({ removed: true });
      expect(deps.db.select({ id: schema.games.id }).from(schema.games).all()).toEqual([{ id: other.id }]);
    } finally {
      fetcher.mockRestore();
    }
  });

  it('does not create a game when the provisioner is unavailable', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    const { app } = await makeApp(deps);
    deps.registry.repoProvisioner = undefined;
    expect((await createGame(app)).status).toBe(503);
    expect(deps.db.select().from(schema.games).all()).toHaveLength(0);
  });

  it('can update a recovered game title while retaining its provisioned folder slug', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    const { app } = await makeApp(deps);
    deps.registry.repoProvisioner = new NullRepoProvisioner();
    const created = await createGame(app);
    const game = (await created.json()) as { id: string; slug: string };
    const patched = await app.request(`/api/v1/games/${game.id}`, {
      method: 'PATCH',
      headers: { ...asUser(creator.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Epic Racing', preserveSlug: true }),
    });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ title: 'Epic Racing', slug: game.slug });
    expect(deps.db.select().from(schema.games).get()).toMatchObject({
      slug: game.slug,
      githubPath: `games/${game.slug}`,
    });
  });

  it('lists listed games plus the caller private games', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.db
      .insert(schema.games)
      .values([
        {
          id: 'g-listed',
          ownerId: admin.userId,
          title: 'Listed',
          visibility: 'listed',
          repoVisibility: 'private',
          createdAt: now,
        },
        {
          id: 'g-private-own',
          ownerId: creator.userId,
          title: 'Mine',
          visibility: 'private',
          repoVisibility: 'private',
          createdAt: now,
        },
        {
          id: 'g-private-other',
          ownerId: admin.userId,
          title: 'Hidden',
          visibility: 'private',
          repoVisibility: 'private',
          createdAt: now,
        },
      ])
      .run();
    const { app } = await makeApp(deps);
    const response = await app.request('/api/v1/games', { headers: asUser(creator.userId) });
    expect(((await response.json()) as { games: { id: string }[] }).games.map(({ id }) => id).sort()).toEqual([
      'g-listed',
      'g-private-own',
    ]);
  });

  it("lists and loads the caller's own game wherever it was created", async () => {
    const deps = makeDeps();
    seedUsers(deps);
    deps.db
      .insert(schema.games)
      .values({
        id: 'g-other',
        ownerId: creator.userId,
        title: 'Old game',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: now,
      })
      .run();
    const { app } = await makeApp(deps);
    const listed = await app.request('/api/v1/games', { headers: asUser(creator.userId) });
    expect(((await listed.json()) as { games: { id: string }[] }).games.map(({ id }) => id)).toEqual(['g-other']);
    expect((await app.request('/api/v1/games/g-other', { headers: asUser(creator.userId) })).status).toBe(200);
  });
});

describe('CommitServiceRepoProvisioner', () => {
  it('posts create_game with the service token and derives the game folder', async () => {
    const requests: { input: string; init?: RequestInit }[] = [];
    const provisioner = new CommitServiceRepoProvisioner({
      baseUrl: 'http://127.0.0.1:4301',
      token: 'secret-token',
      instanceRepo: { owner: 'instance', name: 'games' },
      templateRef: 'templates/custom@v2',
      fetch: async (input, init) => {
        requests.push({ input: String(input), init });
        return new Response(JSON.stringify({ ok: true, sha: 'a'.repeat(40) }), { status: 200 });
      },
    });
    await expect(
      provisioner.provision({ id: 'g-1', title: 'Castle', slug: 'castle', visibility: 'public' }),
    ).resolves.toEqual({
      owner: 'instance',
      repo: 'games',
      url: 'https://github.com/instance/games',
      path: 'games/castle',
      sha: 'a'.repeat(40),
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.input).toBe('http://127.0.0.1:4301/internal/commit');
    expect(requests[0]?.init?.headers).toMatchObject({ authorization: 'Bearer secret-token' });
    expect(JSON.parse(String(requests[0]?.init?.body))).toEqual({
      kind: 'create_game',
      gameId: 'g-1',
      slug: 'castle',
      visibility: 'public',
      templateRef: 'templates/custom@v2',
    });
    await expect(
      provisioner.provision({
        id: 'g-qa',
        title: 'QA',
        slug: 'qa',
        visibility: 'private',
        repository: { owner: 'instance', name: 'qa-games' },
      }),
    ).resolves.toEqual({
      owner: 'instance',
      repo: 'qa-games',
      url: 'https://github.com/instance/qa-games',
      path: 'games/qa',
      sha: 'a'.repeat(40),
    });
  });
});

describe('listing a private game', () => {
  /*
   * Kevin 2026-10-30: Blobs is private to the people it is shared with; its packs may forbid redistribution. Such
   * entries stay listable only inside a private-audience lock (#2217); a public lock or public-audience entry is refused.
   */
  it('refuses to list a game while a public lock holds assets whose pack forbids redistribution, naming them', async () => {
    const deps = makeDeps();
    seedUsers(deps);
    const game = createGameRow(deps.db, {
      ownerId: creator.userId,
      title: 'Blobs',
      repoVisibility: 'private',
    });
    const checkout = mkdtempSync(join(tmpdir(), 'ogm-listing-'));
    mkdirSync(join(checkout, game.githubPath!), { recursive: true });
    deps.db
      .insert(schema.gameDaemons)
      .values({
        slug: game.slug!,
        repo: 'its-everdred/open-games',
        checkoutPath: checkout,
        unit: 'ogm-aiur@open-games',
        envFile: '/dev/null',
        port: 4999,
        status: 'running',
        createdAt: now,
      })
      .run();
    const rights = (redistribution: string, audience = 'private') => ({
      uses: ['in-game'],
      audience,
      redistribution,
      attribution: null,
    });
    const writeLock = (assets: Array<{ id: string; rights: ReturnType<typeof rights> }>) =>
      writeFileSync(
        join(checkout, game.githubPath!, 'assets.lock.json'),
        JSON.stringify({ version: 1, family: 'any', pov: 'side', audience: 'public', assets }),
      );
    writeLock([
      { id: 't1:kenney-casino-audio/audio/card-shove-1@1.1', rights: rights('free') },
      { id: 't1:pixel-frog-enemy-pack/snivel@1.0', rights: rights('none') },
    ]);
    const { app } = await makeApp(deps);
    const list = () =>
      app.request(`/api/v1/games/${game.id}`, {
        method: 'PATCH',
        headers: { ...asUser(creator.userId), 'content-type': 'application/json' },
        body: JSON.stringify({ visibility: 'listed' }),
      });
    const refused = await list();
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      error: 'private_assets_locked',
      details: { assets: ['t1:pixel-frog-enemy-pack/snivel@1.0'] },
    });
    expect(deps.db.select().from(schema.games).where(eq(schema.games.id, game.id)).get()?.visibility).toBe('private');

    /* Releasing a coming-soon game lists it too, so the same refusal applies. */
    deps.db.update(schema.games).set({ releaseState: 'coming_soon' }).where(eq(schema.games.id, game.id)).run();
    const release = await app.request(`/api/v1/games/${game.id}`, {
      method: 'PATCH',
      headers: { ...asUser(creator.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ releaseState: 'released' }),
    });
    expect(release.status).toBe(409);

    writeLock([{ id: 't1:kenney-casino-audio/audio/card-shove-1@1.1', rights: rights('free') }]);
    /* Host media ships with the game from its own manifest, so it blocks listing too (#2193). */
    const hostMedia = join(checkout, game.githubPath!, 'host-media');
    mkdirSync(hostMedia);
    writeFileSync(
      join(hostMedia, 'assets.lock.json'),
      JSON.stringify({ assets: [{ id: 't1:pixel-frog-enemy-pack/snivel@1.0', rights: rights('none', 'public') }] }),
    );
    expect((await list()).status).toBe(409);
    rmSync(hostMedia, { recursive: true });
    expect((await list()).status).toBe(200);
  });
});
