import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { asUser, installUsers, makeApp } from './helpers.js';
import { ids, insertBuild, publish, setup } from './release-fixtures.js';

it.each(['assets.lock.json', 'loading-assets.json', 'host-media/assets.lock.json'])(
  'protects coming-soon card artwork when the selected build has restricted rights in %s',
  async (manifest) => {
    const { deps, source } = setup();
    deps.config.requireGameGrants = true;
    deps.config.instanceAudience = 'private';
    const playerId = 'u_00000000-0000-4000-8000-000000000088';
    installUsers(deps, [
      {
        kind: 'user',
        userId: playerId,
        displayName: 'Player',
        email: 'player@example.test',
        platformRole: 'none',
        capability: 'player',
      },
    ]);
    const restricted = insertBuild(deps, source);
    const writeThumbnail = (buildId: string, bytes: string) => {
      const directory = join(deps.config.gamesRoot, ids.game, buildId);
      mkdirSync(join(directory, 'media'), { recursive: true });
      writeFileSync(join(directory, 'media/thumbnail.png'), bytes);
      return directory;
    };
    const directory = writeThumbnail(restricted, 'protected art');
    const lock = join(directory, manifest);
    mkdirSync(dirname(lock), { recursive: true });
    writeFileSync(
      lock,
      JSON.stringify({
        audience: 'private',
        assets: [{ id: 'private-asset', rights: { audience: 'private', redistribution: 'none' } }],
      }),
    );
    const digest = 'c'.repeat(64);
    mkdirSync(join(deps.config.gamesRoot, '_a'), { recursive: true });
    writeFileSync(join(deps.config.gamesRoot, '_a', `${digest}.png`), 'protected variant');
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
    const chooseMain = (latestBuildId: string) =>
      deps.db.update(schema.branches).set({ latestBuildId }).where(eq(schema.branches.id, ids.main)).run();
    chooseMain(restricted);
    const { app } = await makeApp(deps);
    deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
    expect((await publish(app, restricted)).status).toBe(201);

    const clean = insertBuild(deps, source, { id: ids.build2, createdAt: '2026-11-02T00:00:00.000Z' });
    writeThumbnail(clean, 'public art');
    chooseMain(clean);
    deps.db.update(schema.games).set({ releaseState: 'coming_soon' }).where(eq(schema.games.id, ids.game)).run();

    const readCard = async () => {
      const response = await app.request('/api/v1/games', { headers: asUser(playerId) });
      expect(response.status).toBe(200);
      const { games } = (await response.json()) as {
        games: { id: string; coverUrl: string; coverImage?: { sources: { png: { path: string }[] } } }[];
      };
      return games.find((entry) => entry.id === ids.game)!;
    };
    const { coverUrl, coverImage } = await readCard();
    const variantUrl = coverImage!.sources.png[0]!.path;
    for (const [url, body] of [
      [coverUrl, 'protected art'],
      [variantUrl, 'protected variant'],
    ] as const) {
      const anonymous = await app.request(url);
      expect(anonymous.status).toBe(404);
      expect(anonymous.headers.get('cache-control')).toBe('no-store');
      const image = await app.request(url, { headers: asUser(playerId) });
      expect(image.status).toBe(200);
      expect(image.headers.get('cache-control')).toBe('no-store');
      expect(await image.text()).toBe(body);
    }

    chooseMain(restricted);
    deps.db.update(schema.games).set({ visibility: 'private' }).where(eq(schema.games.id, ids.game)).run();
    expect((await app.request(variantUrl, { headers: asUser(playerId) })).status).toBe(404);
    expect((await app.request(variantUrl, { headers: asUser(ids.user) })).status).toBe(200);

    chooseMain(clean);
    deps.db
      .update(schema.games)
      .set({ visibility: 'listed', publishedReleaseId: null })
      .where(eq(schema.games.id, ids.game))
      .run();
    const publicArt = await app.request((await readCard()).coverUrl);
    expect(publicArt.status).toBe(200);
    expect(await publicArt.text()).toBe('public art');
  },
);
