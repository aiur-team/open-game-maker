import type { Sqlite } from '@ogm/db';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { createRateLimiter } from '../auth/rate-limit.js';

// Size and rate limits for moments kept on prod (#3738). Nothing kept is ever removed to make room.
export const MOMENTS_PER_MINUTE = 10;
export const MOMENT_BYTES_PER_ACCOUNT = 250 * 1024 * 1024;
export const MOMENT_BYTES_TOTAL = 2 * 1024 * 1024 * 1024;
/** The three ids the access check names. */
export const MAX_ACCESS_BYTES = 4 * 1024;

const limiters = new WeakMap<AppDeps, ReturnType<typeof createRateLimiter>>();

export function countMoment(deps: AppDeps, userId: string): void {
  const limiter = limiters.get(deps) ?? createRateLimiter(MOMENTS_PER_MINUTE, 60_000);
  limiters.set(deps, limiter);
  if (!limiter(userId)) throw new HttpError(429, 'rate_limited');
}

/* octet_length reads a value's size without reading the value. */
const KEPT = `SELECT coalesce(sum(octet_length(payload) + coalesce(octet_length(playable_design), 0)
  + coalesce(octet_length(thumbnail), 0)), 0) AS bytes FROM play_snapshots`;

/** What is kept now, for one account or for all. */
export function momentBytes(sqlite: Sqlite, userId?: string): number {
  const query = userId === undefined ? KEPT : `${KEPT} WHERE author_id = ?`;
  return sqlite.prepare<string[], { bytes: number }>(query).get(...(userId === undefined ? [] : [userId]))!.bytes;
}

/** Refuses a moment of `size` bytes that the account or prod has no room for. */
export function requireMomentRoom(sqlite: Sqlite, userId: string, size: number): void {
  const own = momentBytes(sqlite, userId);
  const all = momentBytes(sqlite);
  if (own + size > MOMENT_BYTES_PER_ACCOUNT || all + size > MOMENT_BYTES_TOTAL)
    throw new HttpError(413, 'snapshot_storage_full');
}
