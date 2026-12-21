import { randomUUID } from 'node:crypto';

import { schema, type Db } from '@ogm/db';
import { desc, eq } from 'drizzle-orm';

type PromotionRow = typeof schema.gamePromotions.$inferSelect;
// Every column but the manifest, which can be megabytes: only the manifest route reads it.
const summary = {
  seq: schema.gamePromotions.seq,
  version: schema.gamePromotions.version,
  manifestSha: schema.gamePromotions.manifestSha,
  manifestUrl: schema.gamePromotions.manifestUrl,
  notes: schema.gamePromotions.notes,
  idempotencyKey: schema.gamePromotions.idempotencyKey,
  promotedAt: schema.gamePromotions.promotedAt,
};
type PromotionSummary = Omit<PromotionRow, 'id' | 'gameId' | 'manifestJson'>;

/** A promotion as the studio and the games list see it; the manifest itself is served by the manifest route. */
export function promotionResponse(row: PromotionSummary) {
  return {
    version: row.version,
    manifestSha: row.manifestSha,
    manifestUrl: row.manifestUrl,
    notes: row.notes,
    promotedAt: row.promotedAt,
  };
}

export function livePromotion(db: Db, gameId: string): PromotionSummary | undefined {
  return db
    .select(summary)
    .from(schema.gamePromotions)
    .where(eq(schema.gamePromotions.gameId, gameId))
    .orderBy(desc(schema.gamePromotions.seq))
    .limit(1)
    .get();
}

/** Newest first. */
export function promotionHistory(db: Db, gameId: string): PromotionSummary[] {
  return db
    .select(summary)
    .from(schema.gamePromotions)
    .where(eq(schema.gamePromotions.gameId, gameId))
    .orderBy(desc(schema.gamePromotions.seq))
    .all();
}

export type PromotionInput = {
  gameId: string;
  version: string;
  manifestSha: string;
  manifestUrl: string;
  manifestJson: string;
  notes: string;
  idempotencyKey: string;
};

/** The live manifest, for the device manifest route. */
export function liveManifest(db: Db, gameId: string) {
  return db
    .select({
      version: schema.gamePromotions.version,
      manifestSha: schema.gamePromotions.manifestSha,
      manifestJson: schema.gamePromotions.manifestJson,
    })
    .from(schema.gamePromotions)
    .where(eq(schema.gamePromotions.gameId, gameId))
    .orderBy(desc(schema.gamePromotions.seq))
    .limit(1)
    .get();
}

/**
 * Makes `input` the live version. The same key as the live row is a retry and changes nothing; any other key, including
 * one an older row used (a rollback to that version), appends a row. Null when the live row is no longer `seenSeq`:
 * another promotion landed while this one was verified.
 */
export function recordPromotion(
  db: Db,
  input: PromotionInput,
  seenSeq: number,
  now: Date,
): { row: PromotionSummary; created: boolean } | null {
  return db.transaction((tx) => {
    const live = livePromotion(tx as unknown as Db, input.gameId);
    if (live?.idempotencyKey === input.idempotencyKey) return { row: live, created: false };
    if ((live?.seq ?? 0) !== seenSeq) return null;
    const row = { id: `pr_${randomUUID()}`, seq: (live?.seq ?? 0) + 1, promotedAt: now.toISOString(), ...input };
    tx.insert(schema.gamePromotions).values(row).run();
    return { row, created: true };
  });
}
