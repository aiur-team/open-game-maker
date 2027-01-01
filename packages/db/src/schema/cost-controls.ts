import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * What an admin set per provider, and for `total` (#3721). No row, or no limit in it: nothing alerts and nothing stops
 * by itself. A stop lives here, so it survives a restart.
 */
export const costControls = sqliteTable(
  'cost_controls',
  {
    provider: text('provider').primaryKey(),
    limitMicroUsd: integer('limit_micro_usd'),
    autoStop: integer('auto_stop', { mode: 'boolean' }).notNull().default(false),
    stoppedAt: text('stopped_at'),
    /** A user's id, or `limit` when the limit did it. */
    stoppedBy: text('stopped_by'),
    /** Turned back on for the rest of the period: the limit stops nothing before this time. */
    waivedUntil: text('waived_until'),
    /** The admins got this period's alert. */
    alertedUntil: text('alerted_until'),
  },
  (table) => [
    check('cost_controls_limit', sql`${table.limitMicroUsd} IS NULL OR ${table.limitMicroUsd} > 0`),
    check('cost_controls_stop', sql`(${table.stoppedAt} IS NULL) = (${table.stoppedBy} IS NULL)`),
  ],
);

/** Every limit change, stop and restart, with who and when. Rows are only ever added. */
export const costEvents = sqliteTable(
  'cost_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    provider: text('provider').notNull(),
    kind: text('kind', { enum: ['limit', 'auto_stop_on', 'auto_stop_off', 'stopped', 'resumed'] }).notNull(),
    at: text('at').notNull(),
    by: text('by').notNull(),
    fromMicroUsd: integer('from_micro_usd'),
    toMicroUsd: integer('to_micro_usd'),
  },
  (table) => [index('cost_events_provider_idx').on(table.provider, table.id)],
);

/** Jobs that "Stop agents" paused, until their work goes on. `workers`: the tickets whose worker was stopped, as JSON. */
export const costPausedJobs = sqliteTable('cost_paused_jobs', {
  jobId: text('job_id').primaryKey(),
  pausedAt: text('paused_at').notNull(),
  workers: text('workers'),
});
