import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Append-only history of app-filed work (#3428): one row per transition of one tracker ticket, so the board, the
 * chat and aiur V1's replay read the same record. `kind` uses the V1 event names in `@ogm/contracts` work.ts.
 */
export const workEvents = sqliteTable(
  'work_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    repo: text('repo').notNull(),
    issue: integer('issue').notNull(),
    kind: text('kind').notNull(),
    at: text('at').notNull(),
    detail: text('detail').notNull().default('{}'),
  },
  (table) => [index('work_events_ref').on(table.repo, table.issue, table.id)],
);
