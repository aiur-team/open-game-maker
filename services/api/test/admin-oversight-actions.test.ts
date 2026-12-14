import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { seededApp, X, Y } from './admin-fixture.js';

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
