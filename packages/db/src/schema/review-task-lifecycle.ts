import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { games } from './accounts.js';

// Only actual daemon decisions may be linked; preview files and review rounds remain untouched.
export const reviewTaskLinks = sqliteTable(
  'review_task_links',
  {
    id: text('id').primaryKey(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['round', 'preview'] }).notNull(),
    itemId: text('item_id').notNull(),
    repo: text('repo').notNull(),
    ticket: text('ticket').notNull(),
    daemon: text('daemon').notNull(),
    commandId: text('command_id').notNull(),
    commandVersion: integer('command_version').notNull(),
    linkedAt: text('linked_at').notNull(),
  },
  (table) => [
    uniqueIndex('review_task_links_identity').on(
      table.gameId,
      table.kind,
      table.itemId,
      table.repo,
      table.ticket,
      table.daemon,
      table.commandId,
    ),
    index('review_task_links_ticket').on(table.repo, table.ticket),
  ],
);

// A separate event records retirement and restoration without fabricating feedback or deleting history.
export const reviewTaskRetirements = sqliteTable(
  'review_task_retirements',
  {
    id: text('id').primaryKey(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['round', 'preview'] }).notNull(),
    itemId: text('item_id').notNull(),
    repo: text('repo').notNull(),
    ticket: text('ticket').notNull(),
    reason: text('reason', { enum: ['ticket_closed', 'command_finished', 'superseded'] }).notNull(),
    retiredAt: text('retired_at').notNull(),
    restoredAt: text('restored_at'),
    batchId: text('batch_id'),
  },
  (table) => [
    uniqueIndex('review_task_retirements_active')
      .on(table.gameId, table.kind, table.itemId)
      .where(sql`${table.restoredAt} IS NULL`),
    index('review_task_retirements_ticket').on(table.repo, table.ticket),
  ],
);
