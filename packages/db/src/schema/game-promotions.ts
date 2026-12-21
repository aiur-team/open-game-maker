import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import { games } from './accounts.js';

/**
 * Which approved version prod serves (#3321): one row per promotion, and the highest `seq` of a game is live. A
 * rollback is a new row that names an older version, so the history stays append-only. `manifest_json` is the CDN
 * manifest prod fetched and checked; the manifest route serves it to devices.
 */
export const gamePromotions = sqliteTable(
  'game_promotions',
  {
    id: text('id').primaryKey(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    version: text('version').notNull(),
    manifestSha: text('manifest_sha').notNull(),
    manifestUrl: text('manifest_url').notNull(),
    manifestJson: text('manifest_json').notNull(),
    notes: text('notes').notNull().default(''),
    idempotencyKey: text('idempotency_key').notNull(),
    promotedAt: text('promoted_at').notNull(),
  },
  (table) => [uniqueIndex('game_promotions_game_seq_unique').on(table.gameId, table.seq)],
);
