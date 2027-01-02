import { randomUUID } from 'node:crypto';

import { schema, type Db } from '@ogm/db';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';

import { prepared } from '../app/prepared.js';
import { filesHash } from '../input-checks/record.js';
import type { PromotionBundle } from './bundle.js';

type PromotionRow = typeof schema.gamePromotions.$inferSelect;
// Every column but the bundle, which can be megabytes.
const summary = {
  seq: schema.gamePromotions.seq,
  version: schema.gamePromotions.version,
  manifestSha: schema.gamePromotions.manifestSha,
  notes: schema.gamePromotions.notes,
  idempotencyKey: schema.gamePromotions.idempotencyKey,
  promotedAt: schema.gamePromotions.promotedAt,
};
type PromotionSummary = Omit<PromotionRow, 'id' | 'gameId' | 'manifestJson' | 'manifestUrl'>;

/** A promotion as the studio and the games list see it. */
export function promotionResponse(row: PromotionSummary) {
  return {
    version: row.version,
    manifestSha: row.manifestSha,
    notes: row.notes,
    promotedAt: row.promotedAt,
  };
}

const liveQuery = prepared((db: Db) =>
  db
    .select(summary)
    .from(schema.gamePromotions)
    .where(eq(schema.gamePromotions.gameId, sql.placeholder('gameId')))
    .orderBy(desc(schema.gamePromotions.seq))
    .limit(1)
    .prepare(),
);

export function livePromotion(db: Db, gameId: string): PromotionSummary | undefined {
  return liveQuery(db).get({ gameId });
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
  notes: string;
  idempotencyKey: string;
  bundle: PromotionBundle;
};

const bundleOf = (row: { manifestJson: string } | undefined) =>
  row && (JSON.parse(row.manifestJson) as PromotionBundle);

/** What came with a version that prod served before, so that going back needs nothing from the studio. */
export function earlierPromotion(
  db: Db,
  { gameId, version, manifestSha }: { gameId: string; version: string; manifestSha: string },
): PromotionBundle | undefined {
  const { gamePromotions: table } = schema;
  return bundleOf(
    db
      .select({ manifestJson: table.manifestJson })
      .from(table)
      .where(and(eq(table.gameId, gameId), eq(table.version, version), eq(table.manifestSha, manifestSha)))
      .orderBy(desc(table.seq))
      .limit(1)
      .get(),
  );
}

/** Whether prod served this very build before, in whatever version. */
export function servedBuild(db: Db, { game, build, manifest }: PromotionBundle): boolean {
  const { gamePromotions: table } = schema;
  const same = sql`json_extract(${table.manifestJson}, '$.build.id') = ${build.id}`;
  const rows = db
    .select({ manifestJson: table.manifestJson })
    .from(table)
    .where(and(eq(table.gameId, game.id), same))
    .all();
  return rows.some((row) => filesHash(bundleOf(row)!.manifest) === filesHash(manifest));
}

/** The promotions that brought this build, newest first: none when prod never served it. */
export function promotionsOfBuild(db: Db, gameId: string, buildId: string, limit: number): string[] {
  const { gamePromotions: table, releases } = schema;
  const versions = db
    .select({ version: releases.version })
    .from(releases)
    .where(and(eq(releases.gameId, gameId), eq(releases.buildId, buildId)));
  return db
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.gameId, gameId), inArray(table.version, versions)))
    .orderBy(desc(table.seq))
    .limit(limit)
    .all()
    .map(({ id }) => id);
}

/** The scene pool that came with a promotion, as text. */
export function promotedScenes(db: Db, id: string): string | undefined {
  const { gamePromotions: table } = schema;
  const scenes = sql<string | null>`json_extract(${table.manifestJson}, '$.scenes')`;
  return db.select({ scenes }).from(table).where(eq(table.id, id)).get()?.scenes ?? undefined;
}

/** The live manifest, for the device manifest route. */
export function liveManifest(db: Db, gameId: string) {
  const { gamePromotions: table } = schema;
  const row = db
    .select({ version: table.version, manifestSha: table.manifestSha, manifestJson: table.manifestJson })
    .from(table)
    .where(eq(table.gameId, gameId))
    .orderBy(desc(table.seq))
    .limit(1)
    .get();
  return row && { version: row.version, manifestSha: row.manifestSha, manifest: bundleOf(row)!.manifest };
}

/**
 * Makes `input` the live version: `apply` and the new row, or neither. The same key as the live row is a retry and
 * changes nothing; any other key, including one an older row used (a rollback to that version), appends a row. Null when
 * the live row is no longer `seenSeq`: another promotion landed while this one was verified.
 */
export function recordPromotion(
  db: Db,
  { bundle, ...input }: PromotionInput,
  seenSeq: number,
  now: Date,
  apply: (tx: Db) => void,
): { row: PromotionSummary; created: boolean } | null {
  return db.transaction((transaction) => {
    const tx = transaction as unknown as Db;
    const live = livePromotion(tx, input.gameId);
    if (live?.idempotencyKey === input.idempotencyKey) return { row: live, created: false };
    if ((live?.seq ?? 0) !== seenSeq) return null;
    // First the game, which a new one brings along: the row below refers to it.
    apply(tx);
    const row = { ...input, id: `pr_${randomUUID()}`, seq: (live?.seq ?? 0) + 1, promotedAt: now.toISOString() };
    // `manifest_json` holds the whole bundle; the files are on the games Worker, so there is no `manifest_url`.
    tx.insert(schema.gamePromotions)
      .values({ ...row, manifestUrl: '', manifestJson: JSON.stringify(bundle) })
      .run();
    return { row, created: true };
  });
}
