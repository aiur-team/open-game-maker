import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { seededApp, X, Y } from './admin-fixture.js';

afterEach(() => vi.unstubAllGlobals());

/* Admin > Games lists every game, so an admin's row actions must work on a game another account owns. */
describe("admin actions on another account's game", () => {
  it('delists, relists and flags it, recording who flagged it', async () => {
    const { call, deps } = await seededApp();

    const listed = (await (await call(X.admin, 'GET', '/games')).json()) as { games: { id: string }[] };
    expect(listed.games.map((game) => game.id)).toContain(Y.game);

    const delisted = await call(X.admin, 'POST', `/games/${Y.game}/delist`);
    expect(delisted.status).toBe(200);
    expect(((await delisted.json()) as { delistedAt: string | null }).delistedAt).not.toBeNull();

    const relisted = await call(X.admin, 'POST', `/games/${Y.game}/relist`);
    expect(relisted.status).toBe(200);
    expect(((await relisted.json()) as { delistedAt: string | null }).delistedAt).toBeNull();
    expect(
      deps.db.select().from(schema.gameHealthEvents).where(eq(schema.gameHealthEvents.gameId, Y.game)).all(),
    ).toHaveLength(1);

    const flagged = await call(X.admin, 'POST', `/games/${Y.game}/flag-abuse`, { reason: 'spam' });
    expect(flagged.status).toBe(201);
    const flag = deps.db.select().from(schema.gameAbuseFlags).where(eq(schema.gameAbuseFlags.gameId, Y.game)).get();
    expect(flag?.flaggedBy).toBe(X.admin.userId);
  });
});

describe("a deleted game's own repository", () => {
  async function withRepository(enabled: boolean, githubPath: string) {
    const seeded = await seededApp();
    seeded.deps.config.newGameOwnRepository = enabled;
    seeded.deps.config.commitInternalUrl = 'http://127.0.0.1:4301';
    seeded.deps.config.commitServiceToken = 'token';
    const repository = { githubPath, repoUrl: 'https://github.com/instance/lantern' };
    seeded.deps.db.update(schema.games).set(repository).where(eq(schema.games.id, Y.game)).run();
    const ops: unknown[] = [];
    let status = 200;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      ops.push(JSON.parse(String(init.body)));
      return Response.json(status === 200 ? { ok: true, sha: 'archived' } : {}, { status });
    });
    return { ...seeded, ops, fail: () => (status = 502) };
  }

  it('is archived with the game and reopened with it', async () => {
    const { call, ops } = await withRepository(true, '');
    await call(X.admin, 'POST', `/games/${Y.game}/delist`);
    await call(X.admin, 'POST', `/games/${Y.game}/relist`);
    expect(ops).toEqual([
      { kind: 'archive_game_repository', gameId: Y.game, archived: true },
      { kind: 'archive_game_repository', gameId: Y.game, archived: false },
    ]);
  });

  it('still hides the game when GitHub does not answer', async () => {
    const { call, fail } = await withRepository(true, '');
    fail();
    const response = await call(X.admin, 'POST', `/games/${Y.game}/delist`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ delistedAt: expect.any(String) });
  });

  it.each([
    [false, ''],
    [true, 'games/lantern'],
  ])('is left alone with the setting %s and the path "%s"', async (enabled, path) => {
    const { call, ops } = await withRepository(enabled, path);
    expect((await call(X.admin, 'POST', `/games/${Y.game}/delist`)).status).toBe(200);
    expect(ops).toEqual([]);
  });
});
