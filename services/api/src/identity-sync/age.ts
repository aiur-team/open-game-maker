import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';

/** What prod answered with the last copy: it sends nothing while it still has the same. */
export const CURSOR_KEY = 'identity_sync:cursor';
const KEY = 'identity_sync:pulled_at';
const MAX_AGE_MS = 15 * 60_000;

/** The copy of prod's accounts was as prod has them just now, whether or not the pull changed anything. */
export function notePull(db: AppDeps['db'], nowMs = Date.now()): void {
  const value = String(nowMs);
  db.insert(schema.appMeta)
    .values({ key: KEY, value })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
    .run();
}

/**
 * The next pull copies everything, also when prod is back at what the last copy held. For a change that was made here and
 * on prod: a copy that says "unchanged" would leave this side with it after prod took it back (#5063).
 */
export function forgetCursor(db: AppDeps['db']): void {
  db.delete(schema.appMeta).where(eq(schema.appMeta.key, CURSOR_KEY)).run();
}

/** Whether that copy is recent enough to say what somebody may do (#4734): three of the timer's runs may fail. */
export function copyIsFresh(db: AppDeps['db'], nowMs = Date.now()): boolean {
  const row = db.select().from(schema.appMeta).where(eq(schema.appMeta.key, KEY)).get();
  return row !== undefined && nowMs - Number(row.value) <= MAX_AGE_MS;
}
