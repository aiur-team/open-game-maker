import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const gameImports = sqliteTable(
  'game_imports',
  {
    id: text('id').primaryKey(),
    requestedBy: text('requested_by').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    request: text('request', { mode: 'json' }).$type<{ upstreamUrl: string; slug: string; title: string }>().notNull(),
    view: text('view', { mode: 'json' }).$type<unknown>().notNull(),
    revision: integer('revision').notNull(),
    leaseTokenDigest: text('lease_token_digest'),
    leaseExpiresAt: text('lease_expires_at'),
  },
  (table) => [
    uniqueIndex('game_imports_request_key').on(table.requestedBy, table.idempotencyKey),
    check('game_imports_revision_check', sql`${table.revision} >= 0`),
    check('game_imports_lease_check', sql`(${table.leaseTokenDigest} IS NULL) = (${table.leaseExpiresAt} IS NULL)`),
  ],
);
