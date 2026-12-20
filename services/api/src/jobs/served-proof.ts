import type { WorkRef } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq, or } from 'drizzle-orm';

import { gameMediaBuilds } from '../games/media.js';

/**
 * Whether the game serves a build that contains the job's merged work (#3432): the build Play serves (a listed game's
 * published release, otherwise the main branch's latest build, as `gameMediaBuilds` resolves it) was built after the
 * newest merge of the job's PRs. A merge alone closes the ticket but is not playable until a build from after it is
 * served, so a merged job with a failed or pending publish stays live; a build made before the merge never counts, even
 * when it is published later. A job whose tickets merged nothing has nothing to serve.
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
  const buildId = gameMediaBuilds({ db }, [gameId])[0]?.buildId;
  const build = buildId
    ? db
        .select({ createdAt: schema.builds.createdAt, status: schema.builds.status })
        .from(schema.builds)
        .where(eq(schema.builds.id, buildId))
        .get()
    : undefined;
  return build?.status === 'tested' && Date.parse(build.createdAt) >= Math.max(...merges);
}
