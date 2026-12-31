import { schema, type Db } from '@ogm/db';
import { and, desc, eq, lt, ne } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { ROOM_BUILD_HOLD_MS, roomHoldsBuild } from '../rooms/room-build.js';

const kept = schema.replacedPublishedDesigns;

/** Deletes every kept design past the room hold. Prod runs no worker, so a release and a request for one both call it. */
function dropExpired(db: Db, now: number): void {
  db.delete(kept)
    .where(lt(kept.replacedAt, new Date(now - ROOM_BUILD_HOLD_MS).toISOString()))
    .run();
}

/**
 * Prod, as a release goes live: keep the design it replaces, so a room still open on that version can load it again
 * (#4303). A design of the build that goes live is no longer kept: the live one replaces it.
 */
export function keepReplacedDesign(db: Db, gameId: string, next: { releaseId: string; buildId: string }, now: Date) {
  const live = schema.publishedDesigns;
  const replaced = db
    .select()
    .from(live)
    .where(and(eq(live.gameId, gameId), ne(live.releaseId, next.releaseId)))
    .get();
  db.delete(kept)
    .where(and(eq(kept.gameId, gameId), eq(kept.buildId, next.buildId)))
    .run();
  if (replaced && replaced.buildId !== next.buildId) {
    const row = { ...replaced, replacedAt: now.toISOString() };
    db.insert(kept).values(row).onConflictDoUpdate({ target: kept.releaseId, set: row }).run();
  }
  dropExpired(db, now.getTime());
}

/**
 * The kept design of a replaced build for a player its room still holds it for, under exactly the build's own rule
 * (`roomHoldsBuild`), and never past the hold. Only the build's newest kept design, the version players last had.
 * Undefined for everybody else.
 */
export function keptRoomDesign(
  deps: AppDeps,
  gameId: string,
  buildId: string,
  userId: string,
  releaseId: string | undefined,
  now = Date.now(),
): string | undefined {
  dropExpired(deps.db, now);
  if (!roomHoldsBuild(deps, gameId, buildId, userId, now)) return undefined;
  const row = deps.db
    .select({ releaseId: kept.releaseId, designJson: kept.designJson })
    .from(kept)
    .where(and(eq(kept.gameId, gameId), eq(kept.buildId, buildId)))
    .orderBy(desc(kept.replacedAt))
    .get();
  return row && (releaseId === undefined || releaseId === row.releaseId) ? row.designJson : undefined;
}
