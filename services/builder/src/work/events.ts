import type { WorkEventKind, WorkRef } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, desc, eq, inArray } from 'drizzle-orm';

export interface WorkEventLog {
  record(ref: WorkRef, kind: WorkEventKind, detail?: Record<string, unknown>): void;
  /** The newest of `kinds` recorded for `ref`, if any. */
  latest(ref: WorkRef, kinds: readonly WorkEventKind[]): WorkEventKind | undefined;
}

/** The append-only `work_events` table; rows are only ever inserted. */
export function createWorkEventLog(db: Db, now: () => Date = () => new Date()): WorkEventLog {
  const repoKey = (ref: WorkRef) => ref.repo.toLowerCase();
  return {
    record(ref, kind, detail = {}) {
      db.insert(schema.workEvents)
        .values({ repo: repoKey(ref), issue: ref.issue, kind, at: now().toISOString(), detail: JSON.stringify(detail) })
        .run();
    },
    latest(ref, kinds) {
      const row = db
        .select({ kind: schema.workEvents.kind })
        .from(schema.workEvents)
        .where(
          and(
            eq(schema.workEvents.repo, repoKey(ref)),
            eq(schema.workEvents.issue, ref.issue),
            inArray(schema.workEvents.kind, [...kinds]),
          ),
        )
        .orderBy(desc(schema.workEvents.id))
        .get();
      return row?.kind as WorkEventKind | undefined;
    },
  };
}
