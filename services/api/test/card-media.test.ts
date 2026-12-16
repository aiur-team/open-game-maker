import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { blobPath } from '@ogm/games-host/layout';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { createApp as createGamesHost } from '../../games-host/src/server.js';
import { invalidateArtifactGrants, SESSION_GRANT_WINDOW_MS } from '../src/artifacts/session-grants.js';
import { setAllowedRole } from '../src/auth/allow-list.js';
import type { DisplayImage } from '../src/builds/display-images.js';
import { signIn } from './auth-helpers.js';
import { makeApp } from './helpers.js';
import { ids, insertBuild, setup } from './release-fixtures.js';

async function fixture(releaseState: 'coming_soon' | 'released') {
  const { deps, source } = setup();
  deps.config.artifactReleaseGate = true;
  const buildId = insertBuild(deps, source);
  const directory = join(deps.config.gamesRoot, ids.game, buildId);
  mkdirSync(join(directory, 'media'), { recursive: true });
  writeFileSync(join(directory, 'media/thumbnail.png'), 'card image');
  writeFileSync(join(directory, 'media/trailer-landscape.mp4'), 'trailer bytes');
  writeFileSync(join(directory, 'game.js'), 'game code');
  deps.db.update(schema.branches).set({ latestBuildId: buildId }).where(eq(schema.branches.id, ids.main)).run();
  const { app } = await makeApp(deps);
  expect(setAllowedRole(deps.db, 'kim@example.com', 'player')).toBe(true);
  const outbox = () =>
    deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
  const owner = await signIn(app, outbox, 'kevin@example.com');
  const player = await signIn(app, outbox, 'kim@example.com');
  const userId = (email: string) => deps.db.select().from(schema.user).where(eq(schema.user.email, email)).get()!.id;
  deps.db
    .update(schema.games)
    .set({ ownerId: userId('kevin@example.com'), visibility: 'listed', releaseState })
    .where(eq(schema.games.id, ids.game))
    .run();
  deps.db
    .insert(schema.gameEarlyAccess)
    .values({ gameId: ids.game, userId: userId('kim@example.com') })
    .run();
  // The production shape that closes /g/: only the API's answer opens a file.
  const host = createGamesHost({
    root: deps.config.gamesRoot,
    appOrigin: deps.config.appOrigin,
    version: 'test',
    workerScript: join(directory, 'unused'),
    releaseGate: true,
    requireGameGrants: true,
    allowLegacyFrameAssets: false,
    authorize: async (request) => {
      const response = await app.request('/api/v1/artifacts/authorize', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
      });
      return (await response.json()) as { allowed: boolean };
    },
  });
  const card = async (cookie: string, route: 'list' | 'detail' = 'list', origin = '') => {
    const path = route === 'list' ? '/api/v1/games' : `/api/v1/games/${ids.game}`;
    const response = await app.request(`${origin}${path}`, {
      headers: { cookie },
    });
    const body = (await response.json()) as { games?: Array<Record<string, unknown>> } & Record<string, unknown>;
    const found = route === 'list' ? body.games!.find((game) => game.id === ids.game)! : body;
    return found as { trailerUrl?: string; coverUrl?: string; coverImage?: DisplayImage };
  };
  const gamesOrigin = new URL(deps.config.gamesOrigin).origin;
  const read = (url: string, init?: RequestInit) => host.request(new URL(url).pathname, init);
  return { deps, app, host, buildId, owner, player, userId, card, read, gamesOrigin };
}

it('serves a gated trailer from the games origin under a stable private cache key', async () => {
  const { deps, buildId, player, card, read, gamesOrigin, host } = await fixture('coming_soon');
  const apiOrigin = 'https://api.example.test';
  deps.config.publicApiOrigin = apiOrigin;
  const listed = await card(player.session, 'list', apiOrigin);
  const url = listed.trailerUrl!;
  const coverUrl = listed.coverUrl!;
  expect(url.startsWith(`${gamesOrigin}/m/${ids.game}/${buildId}/`)).toBe(true);
  expect(url.endsWith('/media/trailer-landscape.mp4')).toBe(true);
  expect((await card(player.session)).trailerUrl).toBe(url);
  const detail = await card(player.session, 'detail', apiOrigin);
  expect(detail.trailerUrl).toBe(url);
  expect(detail.coverUrl).toBe(coverUrl);
  expect(coverUrl.startsWith(`${gamesOrigin}/m/${ids.game}/${buildId}/`)).toBe(true);
  expect(await (await read(coverUrl)).text()).toBe('card image');

  const full = await read(url);
  expect(full.status).toBe(200);
  expect(await full.text()).toBe('trailer bytes');
  expect(full.headers.get('content-type')).toBe('video/mp4');
  expect(full.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
  expect(full.headers.get('access-control-allow-origin')).toBe('*');
  expect(full.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
  const partial = await read(url, { headers: { range: 'bytes=0-6' } });
  expect(partial.status).toBe(206);
  expect(partial.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
  expect(await partial.text()).toBe('trailer');

  // The early-access credential opens the card trailer only, and nothing but media is ever served.
  for (const other of [
    url.replace('trailer-landscape.mp4', 'thumbnail.png'),
    url.replace('media/trailer-landscape.mp4', 'game.js'),
    url.replace('media/trailer-landscape.mp4', 'media/..%2Fgame.js'),
    url.replace(buildId, 'other-build'),
    url.replace(/\/[^/]{43,}\//u, `/${'x'.repeat(64)}/`),
  ]) {
    const response = await read(other);
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
  }
  expect((await host.request(`/g/${ids.game}/${buildId}/media/trailer-landscape.mp4`)).status).toBe(404);
});

it('revokes a card URL when access changes or a session ends', async () => {
  const { deps, player, userId, card, read } = await fixture('coming_soon');
  const url = (await card(player.session)).trailerUrl!;
  expect((await read(url)).status).toBe(200);
  const access = deps.db.select().from(schema.gameEarlyAccess).all();
  deps.db.delete(schema.gameEarlyAccess).run();
  invalidateArtifactGrants(deps.db, 'game', ids.game);
  expect((await read(url)).status).toBe(404);
  deps.db.insert(schema.gameEarlyAccess).values(access).run();
  expect((await read(url)).status).toBe(404);
  const next = (await card(player.session)).trailerUrl!;
  expect(next).not.toBe(url);
  expect((await read(next)).status).toBe(200);
  deps.db
    .delete(schema.session)
    .where(eq(schema.session.userId, userId('kim@example.com')))
    .run();
  expect((await read(next)).status).toBe(404);
});

it('expires a media URL even when the sign-in session is still active', async () => {
  const { player, card, read } = await fixture('coming_soon');
  const url = (await card(player.session)).trailerUrl!;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * SESSION_GRANT_WINDOW_MS);
  try {
    expect((await read(url)).status).toBe(404);
    const next = (await card(player.session)).trailerUrl!;
    expect(next).not.toBe(url);
    expect((await read(next)).status).toBe(200);
  } finally {
    clock.mockRestore();
  }
});

it('serves a cover held in the shared blob store, only when the build names it', async () => {
  const { deps, buildId, owner, card, read } = await fixture('released');
  const bytes = 'shared cover';
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const directory = join(deps.config.gamesRoot, ids.game, buildId);
  mkdirSync(join(deps.config.gamesRoot, '_a'), { recursive: true });
  writeFileSync(blobPath(deps.config.gamesRoot, `${sha256}.png`), bytes);
  const phases = () => ({
    boot: { bytes: 0, files: 0 },
    ready: { bytes: 0, files: 0 },
    stream: { bytes: 0, files: 0 },
  });
  mkdirSync(join(directory, 'assets'), { recursive: true });
  writeFileSync(
    join(directory, 'assets/cache-plan.json'),
    JSON.stringify({
      version: 1,
      gameId: ids.game,
      buildId,
      built: '2026-11-01T00:00:00.000Z',
      sdkVersion: '1',
      tiers: ['desktop'],
      entries: [
        {
          sha256,
          url: `/a/${sha256}.png`,
          sourcePath: 'media/thumbnail.png',
          bytes: bytes.length,
          kind: 'sprite',
          phase: 'boot',
          tiers: ['*'],
        },
      ],
      totals: { desktop: phases(), mobile: phases(), low: phases() },
    }),
  );
  writeFileSync(
    join(directory, '.ogm-display.json'),
    JSON.stringify({ sharedUrls: { 'media/thumbnail.png': `/a/${sha256}.png` } }),
  );
  const coverUrl = (await card(owner.session)).coverUrl!;
  expect(coverUrl.endsWith(`/a/${sha256}.png`)).toBe(true);
  expect(await (await read(coverUrl)).text()).toBe(bytes);
  expect((await read(coverUrl.replace(sha256, 'f'.repeat(64)))).status).toBe(404);
});

it('never renews the session it rides on, and ends with its expiry', async () => {
  const { deps, player, userId, card, read } = await fixture('coming_soon');
  const url = (await card(player.session)).trailerUrl!;
  const mine = eq(schema.session.userId, userId('kim@example.com'));
  const expiresAt = () => deps.db.select().from(schema.session).where(mine).get()!.expiresAt.getTime();
  // Old enough that an ordinary request would slide it another week.
  const aged = new Date(Date.now() + 2 * 24 * 60 * 60_000);
  deps.db.update(schema.session).set({ expiresAt: aged }).where(mine).run();
  const before = expiresAt();
  expect((await read(url)).status).toBe(200);
  expect(expiresAt()).toBe(before);
  deps.db
    .update(schema.session)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(mine)
    .run();
  expect((await read(url)).status).toBe(404);
});

it('fails closed, uncached, when the API cannot answer', async () => {
  const { deps, player, card, buildId } = await fixture('coming_soon');
  const url = (await card(player.session)).trailerUrl!;
  const host = createGamesHost({
    root: deps.config.gamesRoot,
    appOrigin: deps.config.appOrigin,
    version: 'test',
    workerScript: join(deps.config.gamesRoot, ids.game, buildId, 'unused'),
    authorize: async () => {
      throw new Error('api down');
    },
  });
  const response = await host.request(new URL(url).pathname);
  expect(response.status).toBe(503);
  expect(response.headers.get('retry-after')).toBe('1');
  expect(response.headers.get('cache-control')).toBe('no-store');
});

it('serves only selected coming soon artwork on the games origin', async () => {
  const { deps, buildId, owner, player, card, read, gamesOrigin } = await fixture('coming_soon');
  const directory = join(deps.config.gamesRoot, ids.game, buildId);
  writeFileSync(
    join(directory, 'assets.lock.json'),
    JSON.stringify({
      audience: 'private',
      assets: [{ id: 'restricted-card', rights: { redistribution: 'none', audience: 'private' } }],
    }),
  );
  const variant = 'legacy shared art';
  const digest = createHash('sha256').update(variant).digest('hex');
  mkdirSync(join(deps.config.gamesRoot, '_a'), { recursive: true });
  writeFileSync(blobPath(deps.config.gamesRoot, `${digest}.png`), variant);
  mkdirSync(join(directory, 'a'), { recursive: true });
  writeFileSync(join(directory, 'a', `${digest}.png`), 'build-local file');
  writeFileSync(
    join(directory, '.ogm-display.json'),
    JSON.stringify({
      images: {
        'media/thumbnail.png': {
          width: 1,
          height: 1,
          sources: Object.fromEntries(
            ['avif', 'webp', 'png'].map((format) => [format, [{ width: 1, path: `/a/${digest}.${format}` }]]),
          ),
        },
      },
    }),
  );
  const playerCard = await card(player.session);
  const url = playerCard.coverUrl!;
  const variantUrl = playerCard.coverImage!.sources.png[0]!.path;
  expect(url.startsWith(`${gamesOrigin}/m/`)).toBe(true);
  const image = await read(url);
  expect(image.status).toBe(200);
  expect(image.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
  expect((await read(url.replace('thumbnail.png', 'trailer-landscape.mp4'))).status).toBe(404);
  expect(await (await read(variantUrl)).text()).toBe(variant);
  expect((await read(variantUrl.replace(digest, 'f'.repeat(64)))).status).toBe(404);
  const ownerUrl = (await card(owner.session)).coverUrl!;
  deps.db.update(schema.games).set({ visibility: 'private' }).where(eq(schema.games.id, ids.game)).run();
  expect((await read(url)).status).toBe(200);
  deps.db.delete(schema.gameEarlyAccess).where(eq(schema.gameEarlyAccess.gameId, ids.game)).run();
  expect((await read(url)).status).toBe(404);
  expect((await read(variantUrl)).status).toBe(404);
  expect((await read(ownerUrl)).status).toBe(200);
  deps.db.update(schema.games).set({ delistedAt: new Date().toISOString() }).where(eq(schema.games.id, ids.game)).run();
  expect((await read(ownerUrl)).status).toBe(404);
});

it('moves a card cover off the proxy too', async () => {
  const { buildId, owner, card, read, gamesOrigin } = await fixture('released');
  const { coverUrl } = await card(owner.session);
  expect(coverUrl!.startsWith(`${gamesOrigin}/m/${ids.game}/${buildId}/`)).toBe(true);
  const response = await read(coverUrl!);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/png');
  expect(await response.text()).toBe('card image');
  expect((await read(coverUrl!.replace('thumbnail.png', 'trailer-landscape.mp4'))).status).toBe(404);
});
