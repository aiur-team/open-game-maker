import { schema, type Db } from '@ogm/db';
import { eq, like } from 'drizzle-orm';

const prefix = 'draft-dispatch:';

export function markPendingDispatch(db: Db, draftId: string, repo: string, ticket?: string, dispatching = false): void {
  db.insert(schema.appMeta)
    .values({ key: `${prefix}${draftId}`, value: JSON.stringify({ repo, ticket, dispatching }) })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value: JSON.stringify({ repo, ticket, dispatching }) } })
    .run();
}

export function clearPendingDispatch(db: Db, draftId: string): void {
  db.delete(schema.appMeta)
    .where(eq(schema.appMeta.key, `${prefix}${draftId}`))
    .run();
}

export function pendingDispatches(db: Db): { draftId: string; repo: string; ticket?: string; dispatching?: boolean }[] {
  return db
    .select()
    .from(schema.appMeta)
    .where(like(schema.appMeta.key, `${prefix}%`))
    .all()
    .map((row) => {
      const value = JSON.parse(row.value) as { repo: string; ticket?: string; dispatching?: boolean };
      return { draftId: row.key.slice(prefix.length), ...value };
    });
}
