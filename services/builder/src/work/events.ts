import type { WorkEventKind, WorkRef } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';

export interface WorkEventLog {
  /** Appends one event and returns the time it was stored under. */
  record(ref: WorkRef, kind: WorkEventKind, detail?: Record<string, unknown>): string;
  /** The newest of `kinds` recorded for `ref`, if any. */
  latest(ref: WorkRef, kinds: readonly WorkEventKind[]): WorkEventKind | undefined;
  /** The `kind` event recorded with this `key` for `ref`: the receipt a keyed write left behind. */
  find(ref: WorkRef, kind: WorkEventKind, key: string): WorkEvent | undefined;
  /** Every `kind` event for `ref`, oldest first. */
  list(ref: WorkRef, kind: WorkEventKind): WorkEvent[];
}

export type WorkEvent = { kind: WorkEventKind; at: string; detail: Record<string, unknown> };

/** The append-only `work_events` table; rows are only ever inserted. */
export function createWorkEventLog(db: Db, now: () => Date = () => new Date()): WorkEventLog {
  const repoKey = (ref: WorkRef) => ref.repo.toLowerCase();
  return {
    record(ref, kind, detail = {}) {
      const at = now().toISOString();
      db.insert(schema.workEvents)
        .values({ repo: repoKey(ref), issue: ref.issue, kind, at, detail: JSON.stringify(detail) })
        .run();
      return at;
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
    find(ref, kind, key) {
      return this.list(ref, kind).find((event) => event.detail.key === key);
    },
    list(ref, kind) {
      return db
        .select()
        .from(schema.workEvents)
        .where(
          and(
            eq(schema.workEvents.repo, repoKey(ref)),
            eq(schema.workEvents.issue, ref.issue),
            eq(schema.workEvents.kind, kind),
          ),
        )
        .orderBy(asc(schema.workEvents.id))
        .all()
        .map((row) => ({
          kind: row.kind as WorkEventKind,
          at: row.at,
          detail: JSON.parse(row.detail) as Record<string, unknown>,
        }));
    },
  };
}
