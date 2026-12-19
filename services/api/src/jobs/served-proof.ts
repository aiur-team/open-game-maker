import type { WorkRef } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq, or } from 'drizzle-orm';

/**
 * Whether the game serves a build that contains the job's merged work (#3432): its published release came out after
 * the newest merge of the job's PRs (a rollback serves older source, so it never counts). A merge alone closes the ticket but is not playable until og-publish serves it,
 * so a merged job with a failed or pending publish stays live. A job whose tickets merged nothing has nothing to serve.
 */
export function servedAfterMerge(db: Db, gameId: string, refs: WorkRef[], mergedNow: string[]): boolean {
  const closed = refs.length
    ? db
        .select({ detail: schema.workEvents.detail })
        .from(schema.workEvents)
        .where(
          and(
            eq(schema.workEvents.kind, 'ticket.closed'),
            or(
              ...refs.map((ref) =>
                and(eq(schema.workEvents.repo, ref.repo.toLowerCase()), eq(schema.workEvents.issue, ref.issue)),
              ),
            ),
          ),
        )
        .all()
    : [];
  const merges = [
    ...mergedNow,
    ...closed.flatMap(({ detail }) => {
      const mergedAt = (JSON.parse(detail) as { mergedAt?: unknown }).mergedAt;
      return typeof mergedAt === 'string' ? [mergedAt] : [];
    }),
  ]
    .map((at) => Date.parse(at))
    .filter(Number.isFinite);
  if (!merges.length) return true;
  const served = db
    .select({ publishedAt: schema.releases.publishedAt })
    .from(schema.games)
    .innerJoin(schema.releases, eq(schema.releases.id, schema.games.publishedReleaseId))
    .where(and(eq(schema.games.id, gameId), eq(schema.releases.kind, 'publish')))
    .get();
  return served !== undefined && Date.parse(served.publishedAt) >= Math.max(...merges);
}
