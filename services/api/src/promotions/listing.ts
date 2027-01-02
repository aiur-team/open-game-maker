import { schema, type Db } from '@ogm/db';
import { eq, getTableColumns } from 'drizzle-orm';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';
import { PublishedCard, storeCard, storedCards } from '../games/published-card.js';
import { putGame, rowOf } from './bundle.js';

export const ListingBody = z.object({
  games: z.array(rowOf(schema.games)),
  /** Absent from a studio that does not know further owners yet (#5063). */
  furtherOwners: z.array(rowOf(schema.gameOwners)).default([]),
  cards: z.record(z.string(), PublishedCard),
});

/**
 * Prod: list the games the way the studio does now (#3723): title, who sees them, coming soon. Versions come only with a
 * promotion, so a game that is out in the studio and has no version here yet must not look as if it could be played.
 */
export function applyListing(db: Db, { games, furtherOwners, cards }: z.infer<typeof ListingBody>): void {
  for (const row of games) {
    const here = db
      .select({ releaseId: schema.games.publishedReleaseId, buildId: schema.releases.buildId })
      .from(schema.games)
      .leftJoin(schema.releases, eq(schema.releases.id, schema.games.publishedReleaseId))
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
    else if (soon && row.visibility === 'listed' && !row.delistedAt) putGame(db, row, {}, furtherOwners);
    // The card of a version that is not live here yet comes with its promotion.
    const card = cards[row.id];
    if (card && (soon || card.buildId === here?.buildId)) storeCard(db, row.id, card);
  }
}

const RESEND_MS = 10 * 60_000;

/** The list as it is now, as the body of a request. */
function listingBody(deps: AppDeps): string {
  const games = deps.db.select().from(schema.games).where(eq(schema.games.test, false)).all();
  const cards = storedCards(
    deps.db,
    games.map(({ id }) => id),
  );
  const furtherOwners = deps.db
    .select(getTableColumns(schema.gameOwners))
    .from(schema.gameOwners)
    .innerJoin(schema.games, eq(schema.games.id, schema.gameOwners.gameId))
    .where(eq(schema.games.test, false))
    .all();
  return JSON.stringify({ games, furtherOwners, cards: Object.fromEntries(cards) });
}

/** Studio: sends prod the list as it is now. */
export async function sendGameListing(deps: AppDeps, body = listingBody(deps)): Promise<void> {
  const { prodApiUrl, promotionToken } = deps.config;
  const response = await fetch(new URL('/internal/sync/games', prodApiUrl), {
    method: 'PUT',
    headers: { authorization: `Bearer ${promotionToken}`, 'content-type': 'application/json' },
    body,
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`prod answered ${response.status}`);
}

/** The list that prod has, per studio. */
const sentLists = new WeakMap<AppDeps, { body: string; at: number }>();

/** Prod may have something older now: the next minute sends the list again. */
export const forgetSentListing = (deps: AppDeps): void => void sentLists.delete(deps);

/** Studio: send prod the list now and every minute, when it changed. Off until prod is the source of the accounts. */
export function startGameListing(deps: AppDeps, intervalMs = 60_000): { stop: () => void } {
  let running = false;
  const run = async () => {
    const { identitySource, prodApiUrl, promotionToken } = deps.config;
    if (running || identitySource !== 'prod' || !prodApiUrl || !promotionToken) return;
    const body = listingBody(deps);
    // Now and then again: prod may have gone back to an older copy of its database.
    const sent = sentLists.get(deps);
    if (body === sent?.body && Date.now() - sent.at < RESEND_MS) return;
    running = true;
    try {
      // First, so that a promotion which ends meanwhile makes the next minute send it again.
      sentLists.set(deps, { body, at: Date.now() });
      await sendGameListing(deps, body);
    } catch (error) {
      sentLists.delete(deps);
      deps.log({ event: 'game_listing_not_sent', reason: (error as Error).message });
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(() => void run(), intervalMs);
  return { stop: () => clearInterval(timer) };
}
