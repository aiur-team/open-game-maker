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
    // When a request refused for minerals can start again.
    admissionResetsAt: text('admission_resets_at'),
    // The answer's model cost, an estimate in micro-dollars (#3429); null for turns answered before it was recorded.
    usageMicroUsd: integer('usage_micro_usd'),
    // `<process generation> <ISO time>` of the API process answering this turn, so a restart never answers it twice.
    answerClaim: text('answer_claim'),
    // The chat-started job this turn asked to stop ("stop", "never mind"); the client stops it through the job controls.
    stopJobId: text('stop_job_id'),
    // What the editor had open, selected and changed when the message was sent (EditorContext); null outside the editor.
    contextJson: text('context_json'),
    // The settings the answer changes (OfferedStep[]); `[]` when it named none that exist. Null when it asked for none.
    changeJson: text('change_json'),
    // What the page that sent the message made of them (ChangedValue[]); null until something did change.
    changedJson: text('changed_json'),
    // What the answer points at in the editor (OfferedShow[]), as buttons under it; null for none.
    showJson: text('show_json'),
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

// Images the owner attached in the private chat: unbound until a turn claims them, then shown with that turn, given to
// the agent and copied into the work the turn starts.
export const gameConversationUploads = sqliteTable(
  'game_conversation_uploads',
  {
    id: text('id').primaryKey(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    scope: text('scope').notNull(),
    turnId: text('turn_id').references(() => gameConversationTurns.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    blobHash: text('blob_hash').notNull(),
    bytes: integer('bytes').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('game_conversation_upload_turn').on(table.turnId)],
);
