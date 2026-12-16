import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { games } from './accounts.js';
import { branches } from './design.js';
import { forkOffers } from './fork-offers.js';
import { jobs } from './jobs.js';

export const forkMergeGates = sqliteTable(
  'fork_merge_gates',
  {
    offerId: text('offer_id')
      .primaryKey()
      .references(() => forkOffers.id, { onDelete: 'cascade' }),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    stagingBranchId: text('staging_branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    mainBranchId: text('main_branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    sourceFromRevision: integer('source_from_revision').notNull(),
    sourceRevision: integer('source_revision').notNull(),
    sourceBaseBuildId: text('source_base_build_id'),
    sourceBaseGitSha: text('source_base_git_sha'),
    sourceBuildId: text('source_build_id').notNull(),
    sourceGitSha: text('source_git_sha').notNull(),
    sourceOwner: text('source_owner'),
    sourceRepo: text('source_repo'),
    sourcePath: text('source_path'),
    targetRevision: integer('target_revision').notNull(),
    targetBuildId: text('target_build_id'),
    targetGitSha: text('target_git_sha'),
    targetOwner: text('target_owner'),
    targetRepo: text('target_repo'),
    targetPath: text('target_path'),
    targetOwnerId: text('target_owner_id').notNull(),
    targetRepoVisibility: text('target_repo_visibility', { enum: ['private', 'public'] }).notNull(),
    jobId: text('job_id').references(() => jobs.id, { onDelete: 'set null' }),
    codeBuildId: text('code_build_id'),
    stagingGitSha: text('staging_git_sha'),
    designTransactionId: text('design_transaction_id'),
    codeState: text('code_state', { enum: ['pending', 'succeeded', 'failed'] })
      .notNull()
      .default('pending'),
    designState: text('design_state', { enum: ['pending', 'succeeded', 'failed'] })
      .notNull()
      .default('pending'),
    status: text('status', { enum: ['working', 'failed', 'promoting', 'promoted'] })
      .notNull()
      .default('working'),
    failureReason: text('failure_reason'),
    promotedGitSha: text('promoted_git_sha'),
    promotedTransactionId: text('promoted_transaction_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('fork_merge_gates_game_status').on(table.gameId, table.status),
    check('fork_merge_gates_source_revision', sql`${table.sourceRevision} > 0`),
    check('fork_merge_gates_target_revision', sql`${table.targetRevision} >= 0`),
    check('fork_merge_gates_code_state', sql`${table.codeState} IN ('pending', 'succeeded', 'failed')`),
    check('fork_merge_gates_design_state', sql`${table.designState} IN ('pending', 'succeeded', 'failed')`),
    check('fork_merge_gates_status', sql`${table.status} IN ('working', 'failed', 'promoting', 'promoted')`),
    check('fork_merge_gates_distinct_branches', sql`${table.stagingBranchId} <> ${table.mainBranchId}`),
  ],
);
