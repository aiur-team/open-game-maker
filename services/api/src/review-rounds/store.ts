import { and, desc, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import type { ReviewSubmission } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';

export type ReviewRound = typeof schema.reviewRounds.$inferSelect;
export type NewReviewRound = typeof schema.reviewRounds.$inferInsert;
export type Verdict = NonNullable<ReviewRound['verdict']>;
export type VerdictSource = NonNullable<ReviewRound['verdictSource']>;

// Insertion is append-only: a phase/round identity cannot silently replace an earlier submission.
export function postRound(db: Db, round: NewReviewRound): void {
  db.insert(schema.reviewRounds).values(round).run();
}

export function getRound(db: Db, gameId: string, id: string): ReviewRound | undefined {
  return db
    .select()
    .from(schema.reviewRounds)
    .where(and(eq(schema.reviewRounds.gameId, gameId), eq(schema.reviewRounds.id, id)))
    .get();
}

export function latestRoundForTicket(db: Db, gameId: string, ticket: string): ReviewRound | undefined {
  return db
    .select()
    .from(schema.reviewRounds)
    .where(
      and(
        eq(schema.reviewRounds.gameId, gameId),
        eq(schema.reviewRounds.ticket, ticket),
        ne(schema.reviewRounds.track, 'prototype-publish'),
      ),
    )
    .orderBy(desc(sql`julianday(${schema.reviewRounds.postedAt})`), desc(sql`rowid`))
    .get();
}

export function latestPublishedPrototypeRound(db: Db, gameId: string): ReviewRound | undefined {
  return db
    .select()
    .from(schema.reviewRounds)
    .where(and(eq(schema.reviewRounds.gameId, gameId), eq(schema.reviewRounds.track, 'prototype-publish')))
    .orderBy(desc(sql`julianday(${schema.reviewRounds.postedAt})`), desc(sql`rowid`))
    .get();
}

export function normalizedVerdict(
  current: ReviewRound | undefined,
  answer: { verdict: Verdict; notes: string | null; reReview?: boolean },
): Verdict {
  // A note on an approval is a change request on a fidelity rung, or whenever the answer carries the Re-review flag.
  return answer.verdict === 'approved' &&
    (answer.reReview === true ||
      (answer.notes?.trim() &&
        (answer.reReview !== undefined ||
          (current && ['mock', 'prototype', 'build', 'polish'].includes(current.phase)))))
    ? 'needs_work'
    : answer.verdict;
}

// A retry of the same answer is harmless; a different answer cannot overwrite history.
export function answerRound(
  db: Db,
  gameId: string,
  id: string,
  answer: { verdict: Verdict; notes: string | null; source: VerdictSource; at: string; reReview?: boolean },
): boolean {
  const current = getRound(db, gameId, id);
  const verdict = normalizedVerdict(current, answer);
  const changed = db
    .update(schema.reviewRounds)
    .set({
      verdict,
      notes: answer.notes,
      reReview: verdict === 'needs_work' ? (answer.reReview ?? null) : null,
      verdictSource: answer.source,
      verdictAt: answer.at,
    })
    .where(
      and(
        eq(schema.reviewRounds.gameId, gameId),
        eq(schema.reviewRounds.id, id),
        isNull(schema.reviewRounds.verdict),
        sql`NOT EXISTS (SELECT 1 FROM review_dismissals WHERE round_id = ${schema.reviewRounds.id})`,
        sql`NOT EXISTS (SELECT 1 FROM older_review_feedback WHERE round_id = ${schema.reviewRounds.id})`,
      ),
    )
    .run();
  if (changed.changes === 1) return true;
  const existing = getRound(db, gameId, id);
  return (
    existing !== undefined &&
    (existing.verdict === verdict || existing.verdict === answer.verdict) &&
    existing.notes === answer.notes &&
    existing.reReview === (verdict === 'needs_work' ? (answer.reReview ?? null) : null) &&
    existing.verdictSource === answer.source
  );
}

export function consumeRound(db: Db, gameId: string, id: string, run: string, at: string): boolean {
  const changed = db
    .update(schema.reviewRounds)
    .set({ consumedByRun: run, consumedAt: at })
    .where(
      and(
        eq(schema.reviewRounds.gameId, gameId),
        eq(schema.reviewRounds.id, id),
        isNull(schema.reviewRounds.consumedByRun),
        isNotNull(schema.reviewRounds.verdict),
      ),
    )
    .run();
  return changed.changes === 1;
}

// Allocate the sequence and insert under one SQLite transaction.
export function submitRound(
  db: Db,
  gameId: string,
  submission: ReviewSubmission,
  effort?: NewReviewRound['effort'],
  audioVerified = false,
): ReviewRound {
  return db.transaction((tx) => {
    const existing = tx.select().from(schema.reviewRounds).where(eq(schema.reviewRounds.id, submission.id)).get();
    if (existing) {
      const matches =
        existing.gameId === gameId &&
        existing.track === submission.track &&
        existing.phase === submission.phase &&
        (effort === undefined || existing.effort === null || existing.effort === effort) &&
        existing.category === submission.category &&
        existing.ticket === submission.ticket &&
        existing.sha === submission.sha &&
        existing.prNumber === (submission.prNumber ?? null) &&
        existing.question === (submission.question ?? null) &&
        existing.media === JSON.stringify(submission.media) &&
        existing.works === JSON.stringify(submission.works ?? []) &&
        existing.limitations === JSON.stringify(submission.limitations ?? []) &&
        existing.decisionIds === JSON.stringify(submission.decisionIds ?? []) &&
        existing.sourceTickets === JSON.stringify(submission.sourceTickets ?? []) &&
        existing.clipStatus === (submission.clipStatus ?? null);
      if (!matches) throw new Error('review_submission_conflict');
      if ((existing.effort === null && effort) || (audioVerified && !existing.audioVerified)) {
        const updated = {
          effort: existing.effort ?? effort ?? null,
          audioVerified: existing.audioVerified || audioVerified,
        };
        tx.update(schema.reviewRounds).set(updated).where(eq(schema.reviewRounds.id, existing.id)).run();
        return { ...existing, ...updated };
      }
      return existing;
    }
    for (const media of submission.media) {
      if (media.kind !== 'build') continue;
      const used = tx
        .select({ id: schema.reviewRounds.id })
        .from(schema.reviewRounds)
        .where(
          and(
            eq(schema.reviewRounds.gameId, gameId),
            sql`EXISTS (SELECT 1 FROM json_each(${schema.reviewRounds.media}) WHERE json_extract(value, '$.kind') = 'build' AND json_extract(value, '$.ref') = ${media.ref})`,
          ),
        )
        .get();
      if (used) throw new Error('review_build_already_used');
    }
    const latest = tx
      .select({
        id: schema.reviewRounds.id,
        round: schema.reviewRounds.round,
        verdict: schema.reviewRounds.verdict,
        consumedByRun: schema.reviewRounds.consumedByRun,
      })
      .from(schema.reviewRounds)
      .where(
        and(
          eq(schema.reviewRounds.gameId, gameId),
          eq(schema.reviewRounds.track, submission.track),
          eq(schema.reviewRounds.phase, submission.phase),
        ),
      )
      .orderBy(desc(schema.reviewRounds.round))
      .get();
    if (
      submission.track !== 'prototype-publish' &&
      latest &&
      (latest.verdict !== 'needs_work' ||
        !latest.consumedByRun ||
        tx
          .select()
          .from(schema.appMeta)
          .where(eq(schema.appMeta.key, `review:changed-transition:${latest.id}`))
          .get())
    )
      throw new Error('review_phase_not_ready');
    const row: NewReviewRound = {
      id: submission.id,
      gameId,
      track: submission.track,
      phase: submission.phase,
      effort: effort ?? null,
      audioVerified,
      category: submission.category,
      round: (latest?.round ?? 0) + 1,
      ticket: submission.ticket,
      sha: submission.sha,
      prNumber: submission.prNumber ?? null,
      media: JSON.stringify(submission.media),
      question: submission.question ?? null,
      works: JSON.stringify(submission.works ?? []),
      limitations: JSON.stringify(submission.limitations ?? []),
      decisionIds: JSON.stringify(submission.decisionIds ?? []),
      sourceTickets: JSON.stringify(submission.sourceTickets ?? []),
      clipStatus: submission.clipStatus ?? null,
      postedAt: new Date().toISOString(),
    };
    tx.insert(schema.reviewRounds).values(row).run();
    return tx.select().from(schema.reviewRounds).where(eq(schema.reviewRounds.id, row.id)).get()!;
  });
}

// Locate the specific posted build, never a newer round for the same ticket.
export function roundForBuild(db: Db, gameId: string, ticket: string, buildId: string): ReviewRound | undefined {
  return db
    .select()
    .from(schema.reviewRounds)
    .where(
      and(
        eq(schema.reviewRounds.gameId, gameId),
        eq(schema.reviewRounds.ticket, ticket),
        sql`EXISTS (SELECT 1 FROM json_each(${schema.reviewRounds.media}) WHERE json_extract(value, '$.kind') = 'build' AND json_extract(value, '$.ref') = ${buildId})`,
      ),
    )
    .get();
}

// A digest acknowledges delivery once; acknowledgement never invents a verdict.
export function markReminded(db: Db, id: string, at: string): boolean {
  const result = db
    .update(schema.reviewRounds)
    .set({ remindedAt: at })
    .where(
      and(
        eq(schema.reviewRounds.id, id),
        isNull(schema.reviewRounds.verdict),
        isNull(schema.reviewRounds.remindedAt),
        sql`julianday(${schema.reviewRounds.postedAt}) <= julianday(${at}) - 1`,
      ),
    )
    .run();
  return result.changes === 1;
}
