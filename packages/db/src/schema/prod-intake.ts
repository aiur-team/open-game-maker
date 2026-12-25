import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Play statistics, load times and app errors that prod accepted and the studio has not fetched yet (#3738). Prod deletes
 * a row when the studio says it stored it; the studio keeps its id, with an empty body, so it never stores one twice.
 */
export const prodIntake = sqliteTable(
  'prod_intake',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: ['play', 'activity', 'client'] }).notNull(),
    userId: text('user_id').notNull(),
    gameId: text('game_id'),
    receivedAt: text('received_at').notNull(),
    body: text('body').notNull(),
  },
  (table) => [index('prod_intake_received_idx').on(table.receivedAt)],
);
