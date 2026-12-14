import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { createGameRow, type GameRow } from '../src/games/games.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

describe('player access to an owned game', () => {
  it('refuses editing and release changes after the owner becomes a player', async () => {
    const deps = makeDeps();
    const player: TestUser = {
      kind: 'user',
      userId: 'player',
      displayName: 'Player',
      email: 'player@example.test',
      platformRole: 'none',
      capability: 'player',
    };
    installUsers(deps, [player]);
    const game = createGameRow(deps.db, {
      ownerId: player.userId,
      title: 'Owned game',
      repoVisibility: 'private',
    });
    const { app } = await makeApp(deps);
    for (const body of [{ title: 'Changed' }, { releaseState: 'coming_soon' }]) {
      const response = await app.request(`/api/v1/games/${game.id}`, {
        method: 'PATCH',
        headers: { ...asUser(player.userId), 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(403);
    }
    const list = (await (await app.request('/api/v1/games', { headers: asUser(player.userId) })).json()) as {
      games: { canManageAccess: boolean; canManageRelease: boolean; canEdit: boolean }[];
    };
    expect(list.games[0]).toMatchObject({ canManageAccess: false, canManageRelease: false, canEdit: false });
  });

  // Kevin 2026-12-09 (core#2270): no families. Blobs was hidden from his maker account because it sat in a family he
  // was in but was only reachable through the player catalogue (core#2269).
  it('lists every listed game to every account, private games only to owner, admin and access holders', async () => {
    const deps = makeDeps();
    const player: TestUser = {
      kind: 'user',
      userId: 'player',
      displayName: 'Player',
      email: 'player@example.test',
      platformRole: 'none',
      capability: 'player',
    };
    const maker: TestUser = { ...player, userId: 'maker', email: 'maker@example.test', capability: 'creator' };
    const admin: TestUser = { ...maker, userId: 'admin', email: 'admin@example.test', platformRole: 'admin' };
    installUsers(deps, [player, maker, admin]);
    const [listed, secret, invited, soon, privateSoon] = ['Listed', 'Secret', 'Invited', 'Soon', 'Private soon'].map(
      (title) => createGameRow(deps.db, { ownerId: 'creator', title, repoVisibility: 'private' }),
    ) as [GameRow, GameRow, GameRow, GameRow, GameRow];
    // A private game before release (Dusk Helm) must not even show as a coming soon card to other accounts.
    deps.db.update(schema.games).set({ releaseState: 'coming_soon' }).where(eq(schema.games.id, privateSoon.id)).run();
    deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, listed.id)).run();
    deps.db
      .update(schema.games)
      .set({ visibility: 'listed', releaseState: 'coming_soon' })
      .where(eq(schema.games.id, soon.id))
      .run();
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: invited.id, userId: player.userId }).run();
    const { app } = await makeApp(deps);
    const ids = async (userId: string) =>
      ((await (await app.request('/api/v1/games', { headers: asUser(userId) })).json()) as { games: GameRow[] }).games
        .map((game) => game.id)
        .sort();

    expect(await ids(player.userId)).toEqual([listed.id, invited.id, soon.id].sort());
    expect(await ids(maker.userId)).toEqual([listed.id, soon.id].sort());
    expect(await ids(admin.userId)).toEqual([listed.id, secret.id, invited.id, soon.id, privateSoon.id].sort());

    const status = async (userId: string, gameId: string) =>
      (await app.request(`/api/v1/games/${gameId}`, { headers: asUser(userId) })).status;
    expect(await status(player.userId, listed.id)).toBe(200);
    expect(await status(maker.userId, listed.id)).toBe(200);
    expect(await status(player.userId, invited.id)).toBe(200);
    expect(await status(player.userId, secret.id)).toBe(404);
    expect(await status(maker.userId, secret.id)).toBe(404);
    expect(await status(admin.userId, secret.id)).toBe(200);
    expect(await status(player.userId, soon.id)).toBe(403);
    expect(await status(player.userId, privateSoon.id)).toBe(404);
    expect(await status(maker.userId, privateSoon.id)).toBe(404);
    // Resolving a share link names the refusal reason rather than hiding it (game-slugs.test.ts).
    expect((await app.request(`/api/v1/games/resolve/${secret.slug}`, { headers: asUser(player.userId) })).status).toBe(
      403,
    );

    // An admin's delisting hides the game from everyone but its owner and admins.
    deps.db
      .update(schema.games)
      .set({ delistedAt: '2026-12-09T00:00:00.000Z' })
      .where(eq(schema.games.id, listed.id))
      .run();
    expect(await status(player.userId, listed.id)).toBe(404);
    expect(await status(admin.userId, listed.id)).toBe(200);
    deps.db.update(schema.games).set({ delistedAt: null }).where(eq(schema.games.id, listed.id)).run();

    deps.db
      .insert(schema.user)
      .values({
        id: player.userId,
        email: player.email,
        name: 'Player',
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    deps.db
      .insert(schema.gameAccess)
      .values({
        gameId: listed.id,
        email: player.email,
        access: 'hide',
        updatedBy: 'creator',
        updatedAt: new Date().toISOString(),
      })
      .run();
    expect(await ids(player.userId)).not.toContain(listed.id);
    expect(await status(player.userId, listed.id)).toBe(403);

    expect((await app.request(`/api/v1/jobs?gameId=${listed.id}`, { headers: asUser(player.userId) })).status).toBe(
      403,
    );
    expect((await app.request('/api/v1/jobs?state=active', { headers: asUser(player.userId) })).status).toBe(403);
    expect(
      (
        await app.request(`/api/v1/games/${listed.id}`, {
          method: 'PATCH',
          headers: { ...asUser(maker.userId), 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Taken' }),
        })
      ).status,
    ).toBe(403);

    // Admin sees everything: a hide row (for example a default from before sign-in) never hides a game from admin.
    deps.db
      .insert(schema.user)
      .values({
        id: admin.userId,
        email: admin.email,
        name: 'Admin',
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    deps.db
      .insert(schema.gameAccess)
      .values({ gameId: listed.id, email: admin.email, access: 'hide', updatedBy: 'system', updatedAt: '2026-12-09' })
      .run();
    expect(await ids(admin.userId)).toContain(listed.id);
    expect(await status(admin.userId, listed.id)).toBe(200);
  });
});
