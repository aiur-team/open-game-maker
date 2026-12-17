import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import { games } from './accounts.js';

// Each row keeps the original message and its receipt, independent of the job list.
export const gameConversationTurns = sqliteTable(
  'game_conversation_turns',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    id: text('id').notNull().unique(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    scope: text('scope').notNull(),
    requestId: text('request_id').notNull(),
    message: text('message').notNull(),
    sentAt: text('sent_at').notNull(),
    reply: text('reply'),
    repliedAt: text('replied_at'),
    proposalJson: text('proposal_json'),
    jobId: text('job_id'),
    admissionError: text('admission_error'),
  },
  (table) => [
    uniqueIndex('game_conversation_request').on(table.gameId, table.userId, table.scope, table.requestId),
    index('game_conversation_history').on(table.gameId, table.userId, table.scope, table.seq),
  ],
);

export const gameConversationChanges = sqliteTable('game_conversation_changes', {
  seq: integer('seq').primaryKey({ autoIncrement: true }),
  turnId: text('turn_id')
    .notNull()
    .unique()
    .references(() => gameConversationTurns.id, { onDelete: 'cascade' }),
});
