import { createHash, randomUUID } from 'node:crypto';
import { eq, like } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';
import { dismissalDeadline } from '../review-rounds/dismissal-deadline.js';

export type InboxDismissal = {
  id: string;
  source: string;
  dismissedAt: string;
  deliveredAt?: string;
  commands: { id: string; version: number; ticket: string }[];
};
const prefix = 'review:inbox-dismissal:';
const key = (id: string) => prefix + id;

export function questionSnapshot(
  commands: readonly { decision_id: string; version: number; ticket: string | null }[],
): string {
  return createHash('sha256')
    .update(
      JSON.stringify(
        commands
          .map(({ decision_id, version, ticket }) => [decision_id, version, ticket])
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      ),
    )
    .digest('hex');
}

export function inboxDismissals(db: Db): InboxDismissal[] {
  return db
    .select()
    .from(schema.appMeta)
    .where(like(schema.appMeta.key, `${prefix}%`))
    .all()
    .map((row) => JSON.parse(row.value) as InboxDismissal);
}

export function inboxHidden(db: Db, source: string, id: string, version: number): boolean {
  return inboxDismissals(db).some(
    (item) =>
      item.source === source && item.commands.some((command) => command.id === id && command.version === version),
  );
}

export function dismissInbox(db: Db, source: string, commands: InboxDismissal['commands']): InboxDismissal | null {
  if (!commands.length || commands.some((item) => inboxHidden(db, source, item.id, item.version))) return null;
  const record: InboxDismissal = { id: randomUUID(), source, dismissedAt: new Date().toISOString(), commands };
  db.insert(schema.appMeta)
    .values({ key: key(record.id), value: JSON.stringify(record) })
    .run();
  return record;
}

export function undoInbox(db: Db, source: string, id: string, now = Date.now()): boolean {
  const row = db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, key(id)))
    .get();
  if (!row) return false;
  const record = JSON.parse(row.value) as InboxDismissal;
  if (record.source !== source || record.deliveredAt || now >= dismissalDeadline(record.dismissedAt)) return false;
  return db.delete(schema.appMeta).where(eq(schema.appMeta.key, row.key)).run().changes === 1;
}

export function settleInbox(db: Db, record: InboxDismissal, deliveredAt: string): void {
  db.update(schema.appMeta)
    .set({ value: JSON.stringify({ ...record, deliveredAt }) })
    .where(eq(schema.appMeta.key, key(record.id)))
    .run();
}

export function inboxMessageKey(record: InboxDismissal, command: InboxDismissal['commands'][number]): string {
  return `review-inbox-dismissed:${createHash('sha256')
    .update(JSON.stringify([record.source, command.id, command.version]))
    .digest('hex')}`;
}

// A core daemon's Commands without the ones the owner dismissed at their current version.
export function coreUndismissed<T extends { daemon: string; decision_id: string; version: number }>(
  db: Db,
  commands: T[],
): T[] {
  const hidden = new Set(
    inboxDismissals(db).flatMap((item) =>
      item.commands.map((command) => JSON.stringify([item.source, command.id, command.version])),
    ),
  );
  return commands.filter(
    (command) => !hidden.has(JSON.stringify([`core:${command.daemon}`, command.decision_id, command.version])),
  );
}
