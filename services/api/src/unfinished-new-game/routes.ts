import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import { schema } from '@ogm/db';
import { authorize } from '@ogm/policy';
import { and, eq, gt, lte } from 'drizzle-orm';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';

const { unfinishedNewGames } = schema;

/** As long as a device keeps its own copy. */
const KEPT_FOR_MS = 7 * 24 * 60 * 60 * 1000;

/** An ended game leaves its version, so that a device whose save was never answered learns that it ended. */
const ENDED = 'null';

const Version = z.string().min(1).max(64);
const Save = z.strictObject({
  /** The version this one goes on from; left out for a game the server has not seen. */
  base: Version.optional(),
  /** Versions this device sent without getting an answer: each may have arrived. */
  sent: z.array(Version).max(20).default([]),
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
    if (row?.picks === ENDED) return c.json({ unfinished: null, ended: row.version });
    return c.json({
      unfinished: row
        ? { version: row.version, savedAt: row.savedAt, picks: JSON.parse(row.picks) as Record<string, unknown> }
        : null,
    });
  })
  .put('/', bodyLimit({ maxSize: 2 * 1024 * 1024 }), async (c) => {
    const userId = maker(c);
    const { base, sent, version, picks } = await parseBody(c, Save);
    const saved = { version, picks: JSON.stringify(picks), savedAt: new Date().toISOString() };
    const known = [...(base === undefined ? [] : [base]), ...sent, version];
    const moved = c.get('deps').db.transaction(
      (tx) => {
        tx.delete(unfinishedNewGames).where(lte(unfinishedNewGames.savedAt, keptSince())).run();
        const row = tx.select().from(unfinishedNewGames).where(eq(unfinishedNewGames.userId, userId)).get();
        // A game goes on only from the copy the device knows. One it began itself may follow another that has ended.
        const own = row !== undefined && known.includes(row.version);
        if (row && row.picks !== ENDED ? !own : base !== undefined || own) return true;
        tx.insert(unfinishedNewGames)
          .values({ userId, ...saved })
          .onConflictDoUpdate({ target: unfinishedNewGames.userId, set: saved })
          .run();
        return false;
      },
      { behavior: 'immediate' },
    );
    if (moved) throw new HttpError(409, 'unfinished_game_moved');
    return c.body(null, 204);
  })
  .delete('/', (c) => {
    const userId = maker(c);
    const ended = { picks: ENDED, savedAt: new Date().toISOString() };
    c.get('deps').db.update(unfinishedNewGames).set(ended).where(eq(unfinishedNewGames.userId, userId)).run();
    return c.body(null, 204);
  });
