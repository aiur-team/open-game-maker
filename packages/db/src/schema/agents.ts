import { index, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import { session, user } from './auth.js';

/** A sign-in that an agent started and its person has not finished (#4691). */
export const agentSignIns = sqliteTable(
  'agent_sign_ins',
  {
    id: text('id').primaryKey(),
    deviceCodeHash: text('device_code_hash').notNull(),
    userCode: text('user_code').notNull(),
    clientName: text('client_name').notNull(),
    machineName: text('machine_name').notNull(),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    approvedAt: text('approved_at'),
    refusedAt: text('refused_at'),
    consumedAt: text('consumed_at'),
    lastPolledAt: text('last_polled_at'),
    expiresAt: text('expires_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('agent_sign_ins_device_code_unique').on(table.deviceCodeHash),
    uniqueIndex('agent_sign_ins_user_code_unique').on(table.userCode),
  ],
);

/**
 * An agent acts through a session of its own, so whatever ends that session (its owner, the account's removal) also ends
 * the agent and everything bound to the session. The agent never holds the session's token, only the hashed one here.
 */
export const agents = sqliteTable(
  'agents',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    clientName: text('client_name').notNull(),
    machineName: text('machine_name').notNull(),
    /** How it came to be: approved through a link, or an access key that its person made. Never what it calls itself. */
    kind: text('kind', { enum: ['sign-in', 'key'] })
      .notNull()
      .default('sign-in'),
    tokenHash: text('token_hash').notNull(),
    sessionId: text('session_id').references(() => session.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull(),
    lastSeenAt: text('last_seen_at').notNull(),
  },
  (table) => [
    uniqueIndex('agents_token_hash_unique').on(table.tokenHash),
    uniqueIndex('agents_session_unique').on(table.sessionId),
    index('agents_user_index').on(table.userId),
  ],
);
