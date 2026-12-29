import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';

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

/** Whether that copy is recent enough to say what somebody may do (#4734): three of the timer's runs may fail. */
export function copyIsFresh(db: AppDeps['db'], nowMs = Date.now()): boolean {
  const row = db.select().from(schema.appMeta).where(eq(schema.appMeta.key, KEY)).get();
  return row !== undefined && nowMs - Number(row.value) <= MAX_AGE_MS;
}
