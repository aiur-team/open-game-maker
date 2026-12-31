import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

/**
 * The owner's Executor thread while aiur is off (#3431): the owner's messages, the app's answers and the Executor's
 * replies, in `pos` order. `delivered_at` is when a message was appended to the Executor's inbox.
 */
export const executorMessages = sqliteTable(
  'executor_messages',
  {
    pos: integer('pos').primaryKey({ autoIncrement: true }),
    userId: text('user_id').notNull(),
    role: text('role', { enum: ['operator', 'executor'] }).notNull(),
    text: text('text').notNull(),
    // `[{ hash, kind, mime }]`: blob-store media the owner attached.
    attachmentsJson: text('attachments_json').notNull().default('[]'),
    // The element the owner pointed at and the screen they sent from, as the send's `context`.
    contextJson: text('context_json'),
    clientRequestId: text('client_request_id'),
    // The owner's message an answer replies to.
    replyTo: integer('reply_to'),
    createdAt: text('created_at').notNull(),
    deliveredAt: text('delivered_at'),
    // Set on the owner's message when it is handed to the Executor, cleared by the Executor's answer.
    waitingSince: text('waiting_since'),
    usageMicroUsd: integer('usage_micro_usd'),
  },
  (table) => [
    uniqueIndex('executor_messages_request').on(table.userId, table.clientRequestId),
    index('executor_messages_thread').on(table.userId, table.pos),
  ],
);
