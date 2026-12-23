import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';
import { putGame, rowOf } from './bundle.js';

export const ListingBody = z.object({ games: z.array(rowOf(schema.games)) }).strict();
type GameInsert = typeof schema.games.$inferInsert;

/**
 * Prod: list the games the way the studio does now (#3723): title, who sees them, coming soon. Versions come only with a
 * promotion, so a game that is out in the studio and has no version here yet must not look as if it could be played.
 */
export function applyListing(db: Db, rows: GameInsert[]): void {
  for (const row of rows) {
    const here = db
      .select({ releaseId: schema.games.publishedReleaseId })
      .from(schema.games)
      .where(eq(schema.games.id, row.id))
      .get();
    const soon = row.releaseState === 'coming_soon';
    if (here?.releaseId || (here && soon)) putGame(db, row);
    // No version to play yet: take its name, and take it out of sight, but never put it in sight.
    else if (here)
      putGame(
        db,
        row,
        row.visibility === 'listed' ? { visibility: undefined, releaseState: undefined } : { releaseState: undefined },
      );
    else if (soon && row.visibility === 'listed' && !row.delistedAt) putGame(db, row);
  }
}

const RESEND_MS = 10 * 60_000;

/** Studio: send prod the list now and every minute, when it changed. Off until prod is the source of the accounts. */
export function startGameListing(deps: AppDeps, intervalMs = 60_000): { stop: () => void } {
  let sent = { body: '', at: 0 };
  let running = false;
  const run = async () => {
    const { identitySource, prodApiUrl, promotionToken } = deps.config;
    if (running || identitySource !== 'prod' || !prodApiUrl || !promotionToken) return;
    const games = deps.db.select().from(schema.games).where(eq(schema.games.test, false)).all();
    const body = JSON.stringify({ games });
    // Now and then again: prod may have gone back to an older copy of its database.
    if (body === sent.body && Date.now() - sent.at < RESEND_MS) return;
    running = true;
    try {
      const response = await fetch(new URL('/internal/sync/games', prodApiUrl), {
        method: 'PUT',
        headers: { authorization: `Bearer ${promotionToken}`, 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(`prod answered ${response.status}`);
      sent = { body, at: Date.now() };
    } catch (error) {
      deps.log({ event: 'game_listing_not_sent', reason: (error as Error).message });
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(() => void run(), intervalMs);
  return { stop: () => clearInterval(timer) };
}
