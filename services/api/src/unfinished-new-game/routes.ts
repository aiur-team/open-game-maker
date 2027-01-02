import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import { schema } from '@ogm/db';
import { authorize } from '@ogm/policy';
import { and, eq, gt, inArray, lte } from 'drizzle-orm';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';

const { unfinishedNewGames } = schema;

/** As long as a device keeps its own copy. */
const KEPT_FOR_MS = 7 * 24 * 60 * 60 * 1000;

const Version = z.string().min(1).max(64);
const Save = z.strictObject({
  /** The version this one goes on from; left out for a game the server has not seen. */
  base: Version.optional(),
  version: Version,
  picks: z.record(z.string(), z.unknown()),
});

export const prefix = '/api/v1/new-game/unfinished';

function maker(c: Context<ApiBindings>): string {
  const principal = requirePrincipal(c, ['user']);
  requireAuthorization(authorize(actorFromPrincipal(principal), 'game.create', {}));
  // A page that was open when another account signed in here must not save its picks for that account.
  const expected = c.req.header('x-ogm-expected-user-id');
  if (expected !== undefined && expected !== principal.userId) throw new HttpError(409, 'account_changed');
  c.header('Cache-Control', 'private, no-store');
  return principal.userId;
}

const keptSince = () => new Date(Date.now() - KEPT_FOR_MS).toISOString();

/** A maker's one unfinished New Game, so that another of their devices can go on with it (#5135). */
export default new Hono<ApiBindings>()
  .get('/', (c) => {
    const userId = maker(c);
    const row = c
      .get('deps')
      .db.select()
      .from(unfinishedNewGames)
      .where(and(eq(unfinishedNewGames.userId, userId), gt(unfinishedNewGames.savedAt, keptSince())))
      .get();
    return c.json({
      unfinished: row
        ? { version: row.version, savedAt: row.savedAt, picks: JSON.parse(row.picks) as Record<string, unknown> }
        : null,
    });
  })
  .put('/', bodyLimit({ maxSize: 2 * 1024 * 1024 }), async (c) => {
    const userId = maker(c);
    const { base, version, picks } = await parseBody(c, Save);
    const saved = { version, picks: JSON.stringify(picks), savedAt: new Date().toISOString() };
    const { changes } = c.get('deps').db.transaction(
      (tx) => {
        tx.delete(unfinishedNewGames).where(lte(unfinishedNewGames.savedAt, keptSince())).run();
        // Without a base only a maker with none saves one, or the device whose first answer was lost. With one, a game ended or moved on elsewhere stays as it is.
        return base === undefined
          ? tx
              .insert(unfinishedNewGames)
              .values({ userId, ...saved })
              .onConflictDoUpdate({
                target: unfinishedNewGames.userId,
                set: saved,
                setWhere: eq(unfinishedNewGames.version, version),
              })
              .run()
          : tx
              .update(unfinishedNewGames)
              .set(saved)
              .where(and(eq(unfinishedNewGames.userId, userId), inArray(unfinishedNewGames.version, [base, version])))
              .run();
      },
      { behavior: 'immediate' },
    );
    if (changes === 0) throw new HttpError(409, 'unfinished_game_moved');
    return c.body(null, 204);
  })
  .delete('/', (c) => {
    const userId = maker(c);
    c.get('deps').db.delete(unfinishedNewGames).where(eq(unfinishedNewGames.userId, userId)).run();
    return c.body(null, 204);
  });
