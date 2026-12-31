import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { safeMicro, usdToMicro } from '../budget/micro.js';
import type { ReadResult } from './reading.js';

/** The providers with a reader. Agent plans are a fixed price an admin entered, and Netlify has no readable bill. */
export const READ_PROVIDERS = ['openrouter', 'elevenlabs', 'railway', 'images', 'cloudflare', 'actions'] as const;
export type ReadProvider = (typeof READ_PROVIDERS)[number];
export type CostRow = typeof schema.costReadings.$inferSelect;

const HOUR_MS = 3_600_000;
/** Without its setting nobody was asked, so a key that is added is used soon. */
const UNSET_WAIT_MS = 5 * 60_000;
const LONGEST_WAIT_MS = 24 * HOUR_MS;

const later = (now: Date, ms: number) => new Date(now.getTime() + ms).toISOString();
const micro = (usd: number) => safeMicro(usdToMicro(usd.toFixed(6)));

export const costRows = (db: Db): CostRow[] => db.select().from(schema.costReadings).all();

/**
 * Takes a provider's turn when it is due, before the read starts: a restart in the middle, or a second reader, still
 * asks at most once an hour.
 */
export function takeTurn(db: Db, provider: ReadProvider, now: Date): boolean {
  return db.transaction((tx) => {
    const row = tx.select().from(schema.costReadings).where(eq(schema.costReadings.provider, provider)).get();
    if (row && Date.parse(row.nextTryAt) > now.getTime()) return false;
    const nextTryAt = later(now, HOUR_MS);
    tx.insert(schema.costReadings)
      .values({ provider, nextTryAt })
      .onConflictDoUpdate({ target: schema.costReadings.provider, set: { nextTryAt } })
      .run();
    return true;
  });
}

export function saveResult(db: Db, provider: ReadProvider, result: ReadResult, now: Date): void {
  const none = { basis: null, spentMicroUsd: null, fixedMicroUsd: 0, periodStart: null, periodEnd: null, readAt: null };
  const figure =
    typeof result === 'string'
      ? none
      : {
          basis: result.basis,
          spentMicroUsd: micro(result.spentUsd),
          fixedMicroUsd: micro(result.fixedUsd ?? 0),
          periodStart: result.periodStart.toISOString(),
          periodEnd: result.periodEnd.toISOString(),
          readAt: (result.at ?? now).toISOString(),
        };
  db.update(schema.costReadings)
    .set({
      ...figure,
      failedAt: null,
      failures: 0,
      ...(result === 'unset' ? { nextTryAt: later(now, UNSET_WAIT_MS) } : {}),
    })
    .where(eq(schema.costReadings.provider, provider))
    .run();
}

/** Keeps the last figure and waits 1, 2, 4 … hours, a day at most. Returns how many reads in a row have failed. */
export function saveFailure(db: Db, provider: ReadProvider, now: Date): number {
  return db.transaction((tx) => {
    const mine = eq(schema.costReadings.provider, provider);
    const failures = (tx.select().from(schema.costReadings).where(mine).get()?.failures ?? 0) + 1;
    const wait = Math.min(LONGEST_WAIT_MS, HOUR_MS * 2 ** Math.min(failures - 1, 5));
    tx.update(schema.costReadings)
      .set({ failedAt: now.toISOString(), failures, nextTryAt: later(now, wait) })
      .where(mine)
      .run();
    return failures;
  });
}
