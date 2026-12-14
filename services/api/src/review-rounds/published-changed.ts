import { eq } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';
import { latestPublishedPrototypeRound, type ReviewRound } from './store.js';
import type { ReviewIssues } from './issues.js';

/** Each represented ticket must land its own change before the published review is complete. */
export async function settlePublishedChanges(
  db: Db,
  round: ReviewRound,
  repo: string,
  issues: Pick<ReviewIssues, 'integrated'>,
): Promise<void> {
  if (round.track !== 'prototype-publish' || round.verdict !== 'needs_work' || round.reReview !== false) return;
  if (latestPublishedPrototypeRound(db, round.gameId)?.id !== round.id) return;
  const tickets: unknown = JSON.parse(round.sourceTickets);
  if (!Array.isArray(tickets) || !tickets.length || !tickets.every((ticket) => typeof ticket === 'string')) return;
  let lastSha: string | undefined;
  const verified: { ticket: string; sha: string; pr: number }[] = [];
  for (const ticket of tickets as string[]) {
    const sha = db
      .select()
      .from(schema.appMeta)
      .where(eq(schema.appMeta.key, `review:changed:${round.id}:${ticket}`))
      .get()?.value;
    const pr = Number(
      db
        .select()
        .from(schema.appMeta)
        .where(eq(schema.appMeta.key, `review:changed-pr:${round.id}:${ticket}`))
        .get()?.value,
    );
    if (!sha || !Number.isSafeInteger(pr) || pr < 1) return;
    const key = `review:changed-verified:${round.id}:${ticket}`;
    const receipt = `${pr}:${sha}`;
    if (db.select().from(schema.appMeta).where(eq(schema.appMeta.key, key)).get()?.value !== receipt) {
      if (!(await issues.integrated(repo, sha, pr))) return;
      const latestSha = db
        .select()
        .from(schema.appMeta)
        .where(eq(schema.appMeta.key, `review:changed:${round.id}:${ticket}`))
        .get()?.value;
      const latestPr = db
        .select()
        .from(schema.appMeta)
        .where(eq(schema.appMeta.key, `review:changed-pr:${round.id}:${ticket}`))
        .get()?.value;
      if (latestSha !== sha || latestPr !== String(pr)) return;
      db.insert(schema.appMeta)
        .values({ key, value: receipt })
        .onConflictDoUpdate({ target: schema.appMeta.key, set: { value: receipt } })
        .run();
    }
    verified.push({ ticket, sha, pr });
    lastSha = sha;
  }
  if (!lastSha) return;
  db.transaction((tx) => {
    if (latestPublishedPrototypeRound(tx, round.gameId)?.id !== round.id) return;
    for (const item of verified) {
      const sha = tx
        .select()
        .from(schema.appMeta)
        .where(eq(schema.appMeta.key, `review:changed:${round.id}:${item.ticket}`))
        .get()?.value;
      const pr = tx
        .select()
        .from(schema.appMeta)
        .where(eq(schema.appMeta.key, `review:changed-pr:${round.id}:${item.ticket}`))
        .get()?.value;
      if (sha !== item.sha || pr !== String(item.pr)) return;
    }
    tx.update(schema.reviewRounds)
      .set({ changedPerNotesSha: lastSha })
      .where(eq(schema.reviewRounds.id, round.id))
      .run();
    tx.insert(schema.appMeta)
      .values({ key: `review:changed-advance:${round.id}`, value: lastSha })
      .onConflictDoNothing()
      .run();
  });
}
