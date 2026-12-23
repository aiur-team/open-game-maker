import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';
import type { GameCommand } from '@ogm/contracts';
import { getRound, latestPublishedPrototypeRound, latestRoundForTicket, type ReviewRound } from './store.js';

export const latestTaskRound = (db: Db, round: ReviewRound) =>
  round.track === 'prototype-publish'
    ? latestPublishedPrototypeRound(db, round.gameId)
    : latestRoundForTicket(db, round.gameId, round.ticket);

export function isTaskRetired(db: Db, gameId: string, kind: 'round' | 'preview', itemId: string): boolean {
  return Boolean(
    db
      .select()
      .from(schema.reviewTaskRetirements)
      .where(
        and(
          eq(schema.reviewTaskRetirements.gameId, gameId),
          eq(schema.reviewTaskRetirements.kind, kind),
          eq(schema.reviewTaskRetirements.itemId, itemId),
          isNull(schema.reviewTaskRetirements.restoredAt),
        ),
      )
      .get(),
  );
}

/** The design decisions a round names, and the Commands that asked for it: its answer is saved under a Command's id. */
export const roundDecisions = (db: Db, round: ReviewRound) => ({
  decisionIds: JSON.parse(round.decisionIds) as string[],
  commandIds: db
    .select({ id: schema.reviewTaskLinks.commandId })
    .from(schema.reviewTaskLinks)
    .where(
      and(
        eq(schema.reviewTaskLinks.gameId, round.gameId),
        eq(schema.reviewTaskLinks.kind, 'round'),
        eq(schema.reviewTaskLinks.itemId, round.id),
      ),
    )
    .all()
    .map(({ id }) => id),
});

// This seam accepts only an observed, ticket-matched daemon Command; creation belongs to aiur when its API exists.
export function linkObservedReviewCommand(
  db: Db,
  gameId: string,
  repo: string,
  daemon: string,
  command: Pick<GameCommand, 'ticket' | 'review_round_id' | 'decision_id' | 'version'>,
) {
  if (!command.ticket || !command.review_round_id || !/^dec_[a-f0-9]{16}$/u.test(command.decision_id)) return;
  const round = getRound(db, gameId, command.review_round_id);
  if (!round || round.ticket !== command.ticket) return;
  const refs: { kind: 'round' | 'preview'; itemId: string }[] = [{ kind: 'round', itemId: round.id }];
  try {
    const media = JSON.parse(round.media) as { kind?: string; ref?: string }[];
    for (const item of media)
      if (item.kind === 'build' && item.ref && /^preview-[0-9a-f-]{36}$/u.test(item.ref))
        refs.push({ kind: 'preview', itemId: item.ref });
  } catch {
    return;
  }
  for (const ref of refs) {
    db.insert(schema.reviewTaskLinks)
      .values({
        id: randomUUID(),
        gameId,
        ...ref,
        repo,
        ticket: command.ticket,
        daemon,
        commandId: command.decision_id,
        commandVersion: command.version,
        linkedAt: new Date().toISOString(),
      })
      .onConflictDoUpdate({
        target: [
          schema.reviewTaskLinks.gameId,
          schema.reviewTaskLinks.kind,
          schema.reviewTaskLinks.itemId,
          schema.reviewTaskLinks.repo,
          schema.reviewTaskLinks.ticket,
          schema.reviewTaskLinks.daemon,
          schema.reviewTaskLinks.commandId,
        ],
        set: { commandVersion: command.version },
      })
      .run();
  }
}
