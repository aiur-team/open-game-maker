import { and, eq } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';
import type { ReviewIssues } from './issues.js';

/** Verify standalone preview changes before exposing their completed state. */
export async function settlePreviewChanges(db: Db, issues: Pick<ReviewIssues, 'integrated'>): Promise<void> {
  const rows = db.select().from(schema.appMeta).all();
  const values = new Map(rows.map((row) => [row.key, row.value]));
  for (const row of rows) {
    if (!row.key.startsWith('review:preview-verdict:')) continue;
    const id = row.key.slice('review:preview-verdict:'.length);
    let verdict: { gameId: string; ticket: string; at: string; reReview: boolean };
    try {
      verdict = JSON.parse(row.value) as typeof verdict;
    } catch {
      continue;
    }
    if (verdict.reReview !== false || typeof verdict.at !== 'string' || typeof verdict.ticket !== 'string') continue;
    const sha = values.get(`review:changed:${id}:${verdict.ticket}`);
    const pr = values.get(`review:changed-pr:${id}:${verdict.ticket}`);
    if (!sha || !pr || values.get(`review:changed-advance:${id}`) === sha) continue;
    const game = db.select().from(schema.games).where(eq(schema.games.id, verdict.gameId)).get();
    if (!game?.githubOwner || !game.githubRepo || !/^[1-9]\d*$/u.test(pr)) continue;
    try {
      if (!(await issues.integrated(`${game.githubOwner}/${game.githubRepo}`, sha, Number(pr)))) continue;
    } catch {
      // Retry this record on the next reconciliation without starving other previews.
      continue;
    }
    db.transaction((tx) => {
      const get = (key: string) => tx.select().from(schema.appMeta).where(eq(schema.appMeta.key, key)).get()?.value;
      if (
        get(`review:preview-verdict:${id}`) !== row.value ||
        get(`review:changed:${id}:${verdict.ticket}`) !== sha ||
        get(`review:changed-pr:${id}:${verdict.ticket}`) !== pr ||
        get(`review:latest-preview:${verdict.gameId}:${verdict.ticket}`) !== id
      )
        return;
      if (
        tx
          .select()
          .from(schema.reviewRounds)
          .where(and(eq(schema.reviewRounds.gameId, verdict.gameId), eq(schema.reviewRounds.ticket, verdict.ticket)))
          .all()
          .some((round) => round.postedAt >= verdict.at)
      )
        return;
      tx.insert(schema.appMeta)
        .values({ key: `review:changed-advance:${id}`, value: sha })
        .onConflictDoUpdate({ target: schema.appMeta.key, set: { value: sha } })
        .run();
    });
  }
}
