import { createHash, randomUUID } from 'node:crypto';
import { eq, like } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';
import { dismissalDeadline } from '../review-rounds/dismissal-deadline.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { isQaGame, isQaReviewTicket } from '../qa/state.js';

type InboxSource = { repo: string; daemon: string };

export type InboxDismissal = {
  id: string;
  source: string;
  dismissedAt: string;
  deliveredAt?: string;
  origin?: InboxSource;
  commands: { id: string; version: number; ticket: string }[];
};
/** The source of a dismissed review card (#3441): the work runner tells its worker, never aiur's delivery. */
export const CARD_INBOX = 'cards';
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

export function gameInboxSource(db: Db, gameId: string): InboxSource | undefined {
  const game = db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (!game?.githubOwner || !game.githubRepo) return undefined;
  const repo = `${game.githubOwner}/${game.githubRepo}`.toLowerCase();
  const daemon = daemonRowForGame(db, gameId);
  return daemon?.repo.toLowerCase() === repo ? { repo, daemon: daemon.slug } : undefined;
}

export function validInboxSource(db: Db, gameId: string, origin: InboxSource | undefined, tickets: string[]): boolean {
  return Boolean(
    (origin && JSON.stringify(origin) === JSON.stringify(gameInboxSource(db, gameId))) ||
    (isQaGame(db, gameId) && tickets.every(isQaReviewTicket)),
  );
}

export function dismissInbox(
  db: Db,
  source: string,
  commands: InboxDismissal['commands'],
  origin?: InboxSource,
): InboxDismissal | null {
  if (!commands.length || commands.some((item) => inboxHidden(db, source, item.id, item.version))) return null;
  const record: InboxDismissal = {
    id: randomUUID(),
    source,
    dismissedAt: new Date().toISOString(),
    commands,
    ...(origin ? { origin } : {}),
  };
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
