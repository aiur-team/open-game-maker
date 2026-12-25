import { randomUUID } from 'node:crypto';

import { ActivityEvent, ClientEventBatch } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { lt, sql, inArray } from 'drizzle-orm';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';
import { storeActivity } from '../analytics/store.js';
import { ingestPlayEvents } from '../creator-analytics/ingest.js';
import { recordEvents } from '../telemetry/store.js';

// Prod stores none of these itself: the studio holds the creator's numbers and hears the crashes, so prod keeps each
// accepted request here until the studio has fetched it (#3738).
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
export const PAGE = 100;

export const IntakeItem = z.object({
  id: z.string().min(1),
  kind: z.enum(['play', 'activity', 'client']),
  userId: z.string().min(1),
  gameId: z.string().nullable(),
  receivedAt: z.iso.datetime(),
  body: z.string(),
});
export type IntakeItem = z.infer<typeof IntakeItem>;

function prune(db: Db, now: Date): void {
  const cutoff = new Date(now.getTime() - KEEP_MS).toISOString();
  db.delete(schema.prodIntake).where(lt(schema.prodIntake.receivedAt, cutoff)).run();
}

/** Prod: keeps what one request was accepted with, after its sign-in, access, size and rate checks. */
export function keepForStudio(
  db: Db,
  kind: IntakeItem['kind'],
  userId: string,
  gameId: string | null,
  events: readonly unknown[],
  now = new Date(),
): void {
  prune(db, now);
  if (events.length === 0) return;
  const row = { id: randomUUID(), kind, userId, gameId, receivedAt: now.toISOString(), body: JSON.stringify(events) };
  db.insert(schema.prodIntake).values(row).run();
}

/** Prod: the oldest requests the studio has not taken. */
export function waitingForStudio(db: Db): IntakeItem[] {
  prune(db, new Date());
  return db
    .select()
    .from(schema.prodIntake)
    .orderBy(sql`rowid`)
    .limit(PAGE)
    .all();
}

export function takenByStudio(db: Db, ids: readonly string[]): void {
  db.delete(schema.prodIntake)
    .where(inArray(schema.prodIntake.id, [...ids]))
    .run();
}

function apply(deps: AppDeps, item: IntakeItem): void {
  const events: unknown[] = JSON.parse(item.body);
  const now = new Date(item.receivedAt);
  if (item.kind === 'play') ingestPlayEvents(deps.db, item.userId, item.gameId!, events);
  else if (item.kind === 'client') {
    recordEvents(deps.sqlite, { userId: item.userId, events: ClientEventBatch.parse({ events }).events, now });
  } else storeActivity(deps.db, z.array(ActivityEvent).parse(events), { kind: 'user', userId: item.userId }, now);
}

// A database that is busy or full works again later; only an item that can never be stored is given up.
const retryable = (error: unknown) => {
  const code = String((error as { code?: unknown }).code ?? '');
  return code.startsWith('SQLITE_') && !code.startsWith('SQLITE_CONSTRAINT');
};

/** Studio: stores each request as if it had come in directly, once, however often prod sends it. */
export function storeFromProd(deps: AppDeps, items: readonly IntakeItem[]): number {
  prune(deps.db, new Date());
  let added = 0;
  for (const item of items) {
    const marker = { ...item, body: '' };
    const mark = () => deps.db.insert(schema.prodIntake).values(marker).onConflictDoNothing().run().changes > 0;
    try {
      deps.sqlite.transaction(() => {
        if (!mark()) return;
        apply(deps, item);
        added += 1;
      })();
    } catch (error) {
      if (retryable(error)) throw error;
      deps.log({ event: 'prod_intake_not_stored', intakeId: item.id, reason: (error as Error).message });
      mark();
    }
  }
  return added;
}
