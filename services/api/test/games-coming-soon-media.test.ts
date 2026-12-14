import { mkdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

import { createApp as createGamesHost } from '../../games-host/src/server.js';
import { setAllowedRole } from '../src/auth/allow-list.js';
import { testedTrailerBuilds } from '../src/games/public-card.js';
import { signIn } from './auth-helpers.js';
import { INTERNAL_TOKEN, makeApp } from './helpers.js';
import { ids, insertBuild, now, setup } from './release-fixtures.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('checks trailer candidate builds in one batch and excludes failed builds', () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2, status: 'failed' });
  const prepare = vi.spyOn(deps.sqlite, 'prepare');
  const candidates = [ids.build, ids.build2].map((id) => ({
    trailerUrl: `/api/v1/artifacts/media/d/${ids.game}/${id}/media/trailer-landscape.mp4`,
  }));
  expect([...testedTrailerBuilds(deps, candidates)]).toEqual([[ids.build, ids.game]]);
  const reads = prepare.mock.calls.filter(([sql]) => /from\s+"builds"/iu.test(String(sql)));
  expect(reads).toHaveLength(1);
});

it.each([
  { route: 'list', legacy: false },
  { route: 'detail', legacy: false },
  { route: 'list', legacy: true },
] as const)(
  'serves private coming-soon trailers through the $route (legacy transport: $legacy)',
  async ({ route, legacy }) => {
    const { deps, source } = setup();
    deps.config.artifactReleaseGate = true;
    if (legacy) {
      deps.config.allowLegacyFrameAssets = true;
      delete deps.config.artifactProofSecret;
    }
    const buildId = insertBuild(deps, source);
    const directory = join(deps.config.gamesRoot, ids.game, buildId);
    mkdirSync(join(directory, 'media'), { recursive: true });
    writeFileSync(join(directory, 'media/thumbnail.png'), 'card image');
    const trailer = join(directory, 'media/trailer-landscape.mp4');
    writeFileSync(trailer, 'trailer bytes');
    deps.db.update(schema.branches).set({ latestBuildId: buildId }).where(eq(schema.branches.id, ids.main)).run();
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
        id: 'release_soon',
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
    const { app } = await makeApp(deps);
    expect(setAllowedRole(deps.db, 'kim@example.com', 'player')).toBe(true);
    expect(setAllowedRole(deps.db, 'sam@example.com', 'player')).toBe(true);
    const outbox = () =>
      deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
    const owner = await signIn(app, outbox, 'kevin@example.com');
    const player = await signIn(app, outbox, 'kim@example.com');
    const stranger = await signIn(app, outbox, 'sam@example.com');
    const ownerId = deps.db.select().from(schema.user).where(eq(schema.user.email, 'kevin@example.com')).get()!.id;
    const playerId = deps.db.select().from(schema.user).where(eq(schema.user.email, 'kim@example.com')).get()!.id;
    const qaResponse = await app.request('/internal/qa/health-session', {
      method: 'POST',
      headers: { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'qa@example.test', role: 'qa' }),
    });
    expect(qaResponse.status).toBe(200);
    const { cookie } = (await qaResponse.json()) as { cookie: { name: string; value: string } };
    const qa = `${cookie.name}=${cookie.value}`;
    deps.db
      .update(schema.games)
      .set({ ownerId, visibility: 'listed', releaseState: 'coming_soon', publishedReleaseId: 'release_soon' })
      .where(eq(schema.games.id, ids.game))
      .run();
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: ids.game, userId: playerId }).run();

    const host = createGamesHost({
      root: deps.config.gamesRoot,
      appOrigin: deps.config.appOrigin,
      version: 'test',
      workerScript: join(directory, 'unused'),
      releaseGate: true,
      requireGameGrants: true,
      allowLegacyFrameAssets: legacy,
      authorizationReuseMs: 0,
      artifactProofSecret: deps.config.artifactProofSecret,
      authorize: async (request) => {
        const response = await app.request('/api/v1/artifacts/authorize', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(request),
        });
        return ((await response.json()) as { allowed: boolean }).allowed;
      },
    });
    const fetchFromHost = vi.fn((url: URL, init: RequestInit) => host.request(url.href, init));
    vi.stubGlobal('fetch', fetchFromHost);
    const expectedUrl = `/api/v1/artifacts/media/d/${ids.game}/${buildId}/media/trailer-landscape.mp4`;
    const read = async (session: string) => {
      const path = route === 'list' ? '/api/v1/games' : `/api/v1/games/${ids.game}`;
      const response = await app.request(path, { headers: { cookie: session } });
      expect(response.status).toBe(200);
      const body = (await response.json()) as { games?: Array<Record<string, unknown>> } & Record<string, unknown>;
      return route === 'list' ? body.games!.find((game) => game.id === ids.game)! : body;
    };

    for (const session of [owner.session, qa, player.session]) {
      const card = await read(session);
      expect(card.releaseState).toBe('coming_soon');
      expect(card.trailerUrl).toBe(expectedUrl);
      expect(card.coverUrl).toMatch(/^\/api\/v1\/games\/.*\/card-image\//u);
      const media = await app.request(expectedUrl, { headers: { cookie: session } });
      expect(media.status).toBe(200);
      expect(media.headers.get('content-type')).toBe('video/mp4');
      expect(await media.text()).toBe('trailer bytes');
    }
    const strangerList = await app.request('/api/v1/games', { headers: { cookie: stranger.session } });
    const { games } = (await strangerList.json()) as { games: Array<Record<string, unknown>> };
    const publicCard = games.find((game) => game.id === ids.game)!;
    expect(publicCard.canPlay).toBe(false);
    expect(publicCard).not.toHaveProperty('trailerUrl');
    expect(await (await app.request(publicCard.coverUrl as string)).text()).toBe('card image');
    expect((await app.request(`/api/v1/games/${ids.game}`, { headers: { cookie: stranger.session } })).status).toBe(
      403,
    );
    expect((await app.request(expectedUrl, { headers: { cookie: stranger.session }, method: 'HEAD' })).status).toBe(
      404,
    );
    expect((await app.request(expectedUrl, { method: 'HEAD' })).status).toBe(404);
    expect((await host.request(`/g/${ids.game}/${buildId}/media/trailer-landscape.mp4`)).status).toBe(404);

    // The catalogue stays on its published build when a newer draft has no trailer.
    const draftId = insertBuild(deps, source, { id: ids.build2, createdAt: '2026-11-02T00:00:00.000Z' });
    deps.db.update(schema.branches).set({ latestBuildId: draftId }).where(eq(schema.branches.id, ids.main)).run();
    for (const session of [owner.session, qa, player.session]) {
      expect((await read(session)).trailerUrl).toBe(expectedUrl);
      expect((await app.request(expectedUrl, { headers: { cookie: session } })).status).toBe(200);
    }

    // Owners and QA can see a tested draft trailer that the older card build does not yet contain.
    const draftMedia = join(deps.config.gamesRoot, ids.game, draftId, 'media');
    mkdirSync(draftMedia, { recursive: true });
    writeFileSync(join(draftMedia, 'trailer-landscape.mp4'), 'draft trailer');
    const draftUrl = expectedUrl.replace(buildId, draftId);
    expect((await read(owner.session)).trailerUrl).toBe(expectedUrl);
    expect((await read(qa)).trailerUrl).toBe(expectedUrl);
    unlinkSync(trailer);
    mkdirSync(trailer);
    expect((await read(owner.session)).trailerUrl).toBe(draftUrl);
    expect((await read(qa)).trailerUrl).toBe(draftUrl);
    rmdirSync(trailer);
    writeFileSync(trailer, 'trailer bytes');
    const marker = join(directory, '.complete');
    unlinkSync(marker);
    mkdirSync(marker);
    expect((await read(owner.session)).trailerUrl).toBe(draftUrl);
    expect((await read(qa)).trailerUrl).toBe(draftUrl);
    rmdirSync(marker);
    writeFileSync(marker, 'complete');
    unlinkSync(trailer);
    for (const session of [owner.session, qa]) {
      expect((await read(session)).trailerUrl).toBe(draftUrl);
      expect((await app.request(draftUrl, { headers: { cookie: session } })).status).toBe(200);
    }
    expect(await read(player.session)).not.toHaveProperty('trailerUrl');
    expect((await app.request(draftUrl, { headers: { cookie: player.session } })).status).toBe(404);

    // A failed draft's trailer cannot replace the playable card trailer.
    writeFileSync(join(draftMedia, 'trailer-landscape.mp4'), 'failed draft');
    deps.db.update(schema.builds).set({ status: 'failed' }).where(eq(schema.builds.id, draftId)).run();
    expect(await read(owner.session)).not.toHaveProperty('trailerUrl');
    expect(await read(qa)).not.toHaveProperty('trailerUrl');
    writeFileSync(trailer, 'trailer bytes');
    expect((await read(owner.session)).trailerUrl).toBe(expectedUrl);
    expect((await read(qa)).trailerUrl).toBe(expectedUrl);

    // Early-access players may see the tested card trailer even before a first release, but no other build files.
    deps.db.update(schema.games).set({ publishedReleaseId: null }).where(eq(schema.games.id, ids.game)).run();
    expect((await read(player.session)).trailerUrl).toBe(expectedUrl);
    fetchFromHost.mockClear();
    const partial = await app.request(expectedUrl, { headers: { cookie: player.session, range: 'bytes=0-6' } });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe('bytes 0-6/13');
    expect(partial.headers.get('cache-control')).toBe('no-store');
    expect(await partial.text()).toBe('trailer');
    expect(fetchFromHost).toHaveBeenCalledTimes(legacy ? 0 : 1);
    if (!legacy)
      expect(fetchFromHost.mock.calls[0]![0].pathname).toBe(`/h/${ids.game}/${buildId}/media/trailer-landscape.mp4`);
    const head = await app.request(expectedUrl, { headers: { cookie: player.session }, method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe('13');
    expect(await head.text()).toBe('');
    const invalidRange = await app.request(expectedUrl, {
      headers: { cookie: player.session, range: 'bytes=999-1000' },
    });
    expect(invalidRange.status).toBe(416);
    expect(invalidRange.headers.get('content-range')).toBe('bytes */13');
    expect((await app.request(expectedUrl, { headers: { cookie: stranger.session } })).status).toBe(404);
    const otherMedia = expectedUrl.replace('trailer-landscape.mp4', 'thumbnail.png');
    expect((await app.request(otherMedia, { headers: { cookie: player.session } })).status).toBe(404);
    expect(
      (await app.request(expectedUrl.replace(buildId, draftId), { headers: { cookie: player.session } })).status,
    ).toBe(404);
    const grant = await app.request('/api/v1/artifacts/grant', {
      method: 'POST',
      headers: { cookie: player.session, 'content-type': 'application/json' },
      body: JSON.stringify({ gameId: ids.game, buildId }),
    });
    expect(grant.status).toBe(404);
    expect((await host.request(`/g/${ids.game}/${buildId}/index.html`)).status).toBe(404);

    // A checked first build may not be eligible for public card media until it has a release.
    deps.db.update(schema.branches).set({ latestBuildId: buildId }).where(eq(schema.branches.id, ids.main)).run();
    deps.db
      .insert(schema.publishChecks)
      .values({
        id: 'checked_soon',
        gameId: ids.game,
        buildId,
        gitSha: 'a'.repeat(40),
        surface: 'game',
        sizesJson: '[]',
        checksJson: '[]',
        result: 'passed',
        createdAt: now,
      })
      .run();
    expect((await read(player.session)).trailerUrl).toBe(expectedUrl);
    expect((await app.request(expectedUrl, { headers: { cookie: player.session } })).status).toBe(200);
    expect((await app.request(expectedUrl, { headers: { cookie: stranger.session } })).status).toBe(404);
    expect((await app.request(otherMedia, { headers: { cookie: player.session } })).status).toBe(404);
    unlinkSync(join(draftMedia, 'trailer-landscape.mp4'));
    deps.db.update(schema.builds).set({ status: 'tested' }).where(eq(schema.builds.id, draftId)).run();
    deps.db.update(schema.branches).set({ latestBuildId: draftId }).where(eq(schema.branches.id, ids.main)).run();
    expect(await read(player.session)).not.toHaveProperty('trailerUrl');
    expect((await app.request(expectedUrl, { headers: { cookie: player.session } })).status).toBe(404);
    deps.db.update(schema.branches).set({ latestBuildId: buildId }).where(eq(schema.branches.id, ids.main)).run();

    deps.db.delete(schema.gameEarlyAccess).where(eq(schema.gameEarlyAccess.userId, playerId)).run();
    expect((await app.request(expectedUrl, { headers: { cookie: player.session } })).status).toBe(404);
    expect((await app.request(`/api/v1/games/${ids.game}`, { headers: { cookie: player.session } })).status).toBe(403);

    unlinkSync(trailer);
    expect(await read(owner.session)).not.toHaveProperty('trailerUrl');
    expect(await read(qa)).not.toHaveProperty('trailerUrl');
    writeFileSync(trailer, 'trailer bytes');
    deps.db
      .update(schema.games)
      .set({ releaseState: 'released', publishedReleaseId: 'release_soon' })
      .where(eq(schema.games.id, ids.game))
      .run();
    expect((await read(stranger.session)).trailerUrl).toBe(expectedUrl);
    expect((await app.request(expectedUrl, { headers: { cookie: stranger.session } })).status).toBe(200);
  },
  60_000,
);
