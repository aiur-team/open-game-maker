import { randomUUID } from 'node:crypto';

import { ActivityEvent, ClientEventBatch } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq, inArray, lt, ne, not, sql } from 'drizzle-orm';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { storeActivity } from '../analytics/store.js';
import { deleteUserEvents, ingestPlayEvents } from '../creator-analytics/ingest.js';
import { recordEvents } from '../telemetry/store.js';
import { INTAKE_BYTES_PER_ACCOUNT, INTAKE_BYTES_TOTAL, INTAKE_ROW_BYTES } from './limits.js';

// Prod stores none of these itself: the studio holds the creator's numbers and hears the crashes, so prod keeps each
// accepted request here until the studio has fetched it (#3738).
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
export const PAGE = 100;

export const IntakeItem = z.object({
  id: z.string().min(1),
  kind: z.enum(['play', 'activity', 'client', 'erase']),
  userId: z.string().min(1),
  gameId: z.string().nullable(),
  receivedAt: z.iso.datetime(),
  body: z.string(),
});
export type IntakeItem = z.infer<typeof IntakeItem>;

function prune(db: Db, now: Date): void {
  const cutoff = new Date(now.getTime() - KEEP_MS).toISOString();
  const { prodIntake } = schema;
  // An erase waits until the studio takes it, however long; the studio's empty marker of it ages out like any other.
  const waitingErase = and(eq(prodIntake.kind, 'erase'), ne(prodIntake.body, ''));
  db.delete(prodIntake)
    .where(and(lt(prodIntake.receivedAt, cutoff), not(waitingErase!)))
    .run();
}

function waitingBytes(db: Db, userId?: string): number {
  const table = schema.prodIntake;
  const found = db
    .select({ bytes: sql<number>`coalesce(sum(${table.bytes}), 0)` })
    .from(table)
    .where(userId === undefined ? undefined : eq(table.userId, userId))
    .get();
  return found?.bytes ?? 0;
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
  const body = JSON.stringify(events);
  const bytes = Buffer.byteLength(body) + INTAKE_ROW_BYTES;
  if (waitingBytes(db, userId) + bytes > INTAKE_BYTES_PER_ACCOUNT || waitingBytes(db) + bytes > INTAKE_BYTES_TOTAL)
    throw new HttpError(429, 'intake_full');
  const row = { id: randomUUID(), kind, userId, gameId, receivedAt: now.toISOString(), body, bytes };
  db.transaction((tx) => {
    // A request already past its sign-in check when the account was deleted keeps nothing behind the erase.
    if (!tx.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.id, userId)).get()) return;
    tx.insert(schema.prodIntake).values(row).run();
  });
}

/** Prod: the oldest requests the studio has not taken. */
export function waitingForStudio(db: Db): IntakeItem[] {
  prune(db, new Date());
  const { id, kind, userId, gameId, receivedAt, body } = schema.prodIntake;
  const columns = { id, kind, userId, gameId, receivedAt, body };
  return db
    .select(columns)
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
  if (item.kind === 'erase') {
    // The account was deleted on prod: its play statistics and frame stats go, and so do the ids of its requests.
    deleteUserEvents(deps.db, item.userId);
    const { prodIntake } = schema;
    deps.db
      .delete(prodIntake)
      .where(and(eq(prodIntake.userId, item.userId), ne(prodIntake.id, item.id)))
      .run();
  } else if (item.kind === 'play') ingestPlayEvents(deps.db, item.userId, item.gameId!, events);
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
    const marker = { ...item, body: '', bytes: 0 };
    const mark = () => deps.db.insert(schema.prodIntake).values(marker).onConflictDoNothing().run().changes > 0;
    try {
      deps.sqlite.transaction(() => {
        if (!mark()) return;
        apply(deps, item);
        added += 1;
      })();
    } catch (error) {
      // A deletion is never given up: the pull fails, loudly, until it is done.
      if (retryable(error) || item.kind === 'erase') throw error;
      deps.log({ event: 'prod_intake_not_stored', intakeId: item.id, reason: (error as Error).message });
      mark();
    }
  }
  return added;
}
