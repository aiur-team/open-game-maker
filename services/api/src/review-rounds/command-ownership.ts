import { and, eq, like, or, sql } from 'drizzle-orm';
import type { Decision } from '@ogm/aiur-client';
import { decisionKeyFromMarker } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { getRound, type ReviewRound } from './store.js';
import { latestTaskRound } from './task-links.js';

const scope = (gameId: string, roundId: string) => Buffer.from(JSON.stringify([gameId, roundId])).toString('base64url');
const ownerKey = (gameId: string, roundId: string) => `review:command-owner:${scope(gameId, roundId)}`;
const directKey = (gameId: string, roundId: string, commandId: string) =>
  `review:command-direct:${scope(gameId, roundId)}:${commandId}`;

// Reserve the shared verdict before the external answer; concurrent siblings receive their own delivery.
export function assignRoundCommand(db: Db, gameId: string, roundId: string, commandId: string): boolean {
  return db.transaction((tx) => {
    const direct = directKey(gameId, roundId, commandId);
    if (tx.select().from(schema.appMeta).where(eq(schema.appMeta.key, direct)).get()) return false;
    const round = getRound(tx, gameId, roundId);
    if (round && !round.verdict && latestTaskRound(tx, round)?.id === round.id) {
      const key = ownerKey(gameId, roundId);
      tx.insert(schema.appMeta).values({ key, value: commandId }).onConflictDoNothing().run();
      if (tx.select().from(schema.appMeta).where(eq(schema.appMeta.key, key)).get()?.value === commandId) return true;
    }
    tx.insert(schema.appMeta).values({ key: direct, value: 'direct' }).onConflictDoNothing().run();
    return false;
  });
}

// A definitive failure can be retried or replaced. Ambiguous transport failures retain their reservation.
export function releaseRoundCommand(
  db: Db,
  gameId: string,
  roundId: string,
  commandId: string,
  attempt?: { exclude: string[]; version: number },
): void {
  db.transaction((tx) => {
    if (attempt) {
      const rows = tx
        .select({ key: schema.appMeta.key })
        .from(schema.appMeta)
        .where(
          and(
            or(
              ...[
                'command:review-delivery:',
                'command:review-delivered:',
                'command:advance:',
                'command:advance-done:',
              ].map((prefix) => like(schema.appMeta.key, `${prefix}%`)),
            ),
            sql`CASE WHEN json_valid(${schema.appMeta.value}) THEN
          json_extract(${schema.appMeta.value}, '$.source.kind') = 'game' AND
          json_extract(${schema.appMeta.value}, '$.source.id') = ${gameId} AND
          json_extract(${schema.appMeta.value}, '$.reviewRoundId') = ${roundId} AND
          json_extract(${schema.appMeta.value}, '$.decisionId') = ${commandId} AND
          (json_extract(${schema.appMeta.value}, '$.version') IS NULL OR
           json_extract(${schema.appMeta.value}, '$.version') = ${attempt.version})
          ELSE 0 END`,
          ),
        )
        .all();
      if (rows.some(({ key }) => !attempt.exclude.includes(key))) return;
    }
    const key = ownerKey(gameId, roundId);
    const owner = tx.select().from(schema.appMeta).where(eq(schema.appMeta.key, key)).get();
    if (owner?.value === commandId) tx.delete(schema.appMeta).where(eq(schema.appMeta.key, key)).run();
    tx.delete(schema.appMeta)
      .where(eq(schema.appMeta.key, directKey(gameId, roundId, commandId)))
      .run();
  });
}

export function mayResolveRound(db: Db, gameId: string, roundId: string, commandId: string): boolean {
  const owner = db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, ownerKey(gameId, roundId)))
    .get();
  if (owner && owner.value !== commandId) return false;
  return !db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, directKey(gameId, roundId, commandId)))
    .get();
}

export function releaseFinishedRoundOwner(
  db: Db,
  round: ReviewRound,
  decisions: Decision[],
  isVerdict: (decision: Decision) => boolean,
): void {
  const reserved = db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, ownerKey(round.gameId, round.id)))
    .get()?.value;
  const owner = decisions.find(
    (decision) =>
      decision.decision_id === reserved &&
      decision.ticket.identifier === round.ticket &&
      decisionKeyFromMarker(decision.context?.long_context_markdown) === round.id,
  );
  if (
    owner &&
    ['answered', 'decided', 'acknowledged', 'resolved', 'moot', 'expired', 'dismissed', 'cancelled'].includes(
      owner.decision_status,
    ) &&
    !isVerdict(owner)
  )
    releaseRoundCommand(db, round.gameId, round.id, owner.decision_id);
}
