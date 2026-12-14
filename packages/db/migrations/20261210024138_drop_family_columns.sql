-- core#2272: no families. Every row stays; only the family_id columns and their indexes go.
CREATE TABLE `__new_games` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`title` text NOT NULL,
	`creator_name` text,
	`slug` text,
	`visibility` text NOT NULL,
	`release_state` text DEFAULT 'released' NOT NULL,
	`github_owner` text,
	`github_repo` text,
	`github_path` text,
	`repo_visibility` text NOT NULL,
	`repo_url` text,
	`published_release_id` text,
	`forked_from_game_id` text,
	`forked_from_release_id` text,
	`forkable` integer DEFAULT true NOT NULL,
	`demo` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`delisted_at` text,
	CONSTRAINT "games_visibility_check" CHECK("__new_games"."visibility" IN ('listed', 'private')),
	CONSTRAINT "games_repo_visibility_check" CHECK("__new_games"."repo_visibility" IN ('public', 'private')),
	CONSTRAINT "games_fork_provenance_check" CHECK(("__new_games"."forked_from_game_id" IS NULL AND "__new_games"."forked_from_release_id" IS NULL) OR ("__new_games"."forked_from_game_id" IS NOT NULL AND "__new_games"."forked_from_release_id" IS NOT NULL)),
	CONSTRAINT "games_forkable_check" CHECK("__new_games"."forkable" IN (0, 1))
);
--> statement-breakpoint
INSERT INTO `__new_games`("id", "owner_id", "title", "creator_name", "slug", "visibility", "release_state", "github_owner", "github_repo", "github_path", "repo_visibility", "repo_url", "published_release_id", "forked_from_game_id", "forked_from_release_id", "forkable", "demo", "created_at", "delisted_at") SELECT "id", "owner_id", "title", "creator_name", "slug", "visibility", "release_state", "github_owner", "github_repo", "github_path", "repo_visibility", "repo_url", "published_release_id", "forked_from_game_id", "forked_from_release_id", "forkable", "demo", "created_at", "delisted_at" FROM `games`;--> statement-breakpoint
DROP TABLE `games`;--> statement-breakpoint
ALTER TABLE `__new_games` RENAME TO `games`;--> statement-breakpoint
-- Dropping games drops its triggers: restore fork provenance's (from 20261103023559_games_forked_from.sql).
CREATE TRIGGER `games_fork_provenance_insert`
BEFORE INSERT ON `games`
WHEN (`NEW`.`forked_from_game_id` IS NULL) <> (`NEW`.`forked_from_release_id` IS NULL)
BEGIN
	SELECT RAISE(ABORT, 'fork provenance must be complete');
END;--> statement-breakpoint
CREATE TRIGGER `games_fork_provenance_no_update`
BEFORE UPDATE OF `forked_from_game_id`, `forked_from_release_id` ON `games`
WHEN OLD.`forked_from_game_id` IS NOT NEW.`forked_from_game_id`
  OR OLD.`forked_from_release_id` IS NOT NEW.`forked_from_release_id`
BEGIN
	SELECT RAISE(ABORT, 'fork provenance is immutable');
END;--> statement-breakpoint
CREATE INDEX `games_owner_id_index` ON `games` (`owner_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `games_slug_unique` ON `games` (`slug`);--> statement-breakpoint
CREATE TABLE `__new_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`creator_id` text NOT NULL,
	`kind` text NOT NULL,
	`complexity` integer NOT NULL,
	`state` text NOT NULL,
	`paused_reason` text,
	`start` text NOT NULL,
	`start_at` text,
	`slot` text NOT NULL,
	`plan` text NOT NULL,
	`reservation` text NOT NULL,
	`hard_cap_micro_usd` integer NOT NULL,
	`usage_micro_usd` integer DEFAULT 0 NOT NULL,
	`usage_coverage` text,
	`aiur_run_id` text,
	`aiur_repo` text,
	`aiur_issue_number` integer,
	`aiur_spend_cap_micro_usd` integer,
	`idempotency_key` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`terminal_at` text,
	`released_at` text,
	`failure_reasons` text,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "jobs_kind" CHECK("__new_jobs"."kind" IN ('new_game', 'feature', 'repair', 'scope')),
	CONSTRAINT "jobs_complexity" CHECK("__new_jobs"."complexity" BETWEEN 1 AND 5),
	CONSTRAINT "jobs_state" CHECK("__new_jobs"."state" IN ('queued', 'admitted', 'filed', 'running', 'paused_budget', 'done', 'failed', 'cancelled')),
	CONSTRAINT "jobs_paused_reason" CHECK("__new_jobs"."paused_reason" IS NULL OR "__new_jobs"."paused_reason" IN ('over_reservation', 'budget_exhausted', 'admin')),
	CONSTRAINT "jobs_start" CHECK("__new_jobs"."start" IN ('now', 'at_reset')),
	CONSTRAINT "jobs_slot" CHECK("__new_jobs"."slot" IN ('new_game', 'edit')),
	CONSTRAINT "jobs_amounts" CHECK("__new_jobs"."hard_cap_micro_usd" >= 0 AND "__new_jobs"."usage_micro_usd" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_jobs`("id", "game_id", "branch_id", "creator_id", "kind", "complexity", "state", "paused_reason", "start", "start_at", "slot", "plan", "reservation", "hard_cap_micro_usd", "usage_micro_usd", "usage_coverage", "aiur_run_id", "aiur_repo", "aiur_issue_number", "aiur_spend_cap_micro_usd", "idempotency_key", "created_at", "updated_at", "terminal_at", "released_at", "failure_reasons") SELECT "id", "game_id", "branch_id", "creator_id", "kind", "complexity", "state", "paused_reason", "start", "start_at", "slot", "plan", "reservation", "hard_cap_micro_usd", "usage_micro_usd", "usage_coverage", "aiur_run_id", "aiur_repo", "aiur_issue_number", "aiur_spend_cap_micro_usd", "idempotency_key", "created_at", "updated_at", "terminal_at", "released_at", "failure_reasons" FROM `jobs`;--> statement-breakpoint
DROP TABLE `jobs`;--> statement-breakpoint
ALTER TABLE `__new_jobs` RENAME TO `jobs`;--> statement-breakpoint
CREATE INDEX `jobs_state` ON `jobs` (`state`);--> statement-breakpoint
CREATE INDEX `jobs_game_created` ON `jobs` (`game_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_aiur_ticket` ON `jobs` (`aiur_repo`,`aiur_issue_number`);--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_creator_idempotency` ON `jobs` (`creator_id`,`idempotency_key`);--> statement-breakpoint
CREATE TABLE `__new_game_abuse_flags` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`flagged_by` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "game_abuse_flags_reason_check" CHECK("__new_game_abuse_flags"."reason" IN ('spam', 'harmful', 'other'))
);
--> statement-breakpoint
INSERT INTO `__new_game_abuse_flags`("id", "game_id", "flagged_by", "reason", "created_at") SELECT "id", "game_id", "flagged_by", "reason", "created_at" FROM `game_abuse_flags`;--> statement-breakpoint
DROP TABLE `game_abuse_flags`;--> statement-breakpoint
ALTER TABLE `__new_game_abuse_flags` RENAME TO `game_abuse_flags`;--> statement-breakpoint
CREATE INDEX `game_abuse_flags_created` ON `game_abuse_flags` (`created_at`);--> statement-breakpoint
CREATE INDEX `game_abuse_flags_game_created` ON `game_abuse_flags` (`game_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `__new_game_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`creator_id` text NOT NULL,
	`choices` text NOT NULL,
	`ticket_repo` text,
	`ticket_number` integer,
	`status` text NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`scope` text,
	`scope_hash` text,
	`game_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`expires_at` text NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "game_drafts_status" CHECK("__new_game_drafts"."status" IN ('open', 'agreed', 'abandoned', 'promoted')),
	CONSTRAINT "game_drafts_revision" CHECK("__new_game_drafts"."revision" >= 0),
	CONSTRAINT "game_drafts_scope_payload" CHECK(("__new_game_drafts"."scope" IS NULL AND "__new_game_drafts"."scope_hash" IS NULL) OR ("__new_game_drafts"."scope" IS NOT NULL AND "__new_game_drafts"."scope_hash" IS NOT NULL AND "__new_game_drafts"."status" IN ('agreed', 'promoted'))),
	CONSTRAINT "game_drafts_ticket_pair" CHECK("__new_game_drafts"."ticket_number" IS NULL OR "__new_game_drafts"."ticket_repo" IS NOT NULL)
);
--> statement-breakpoint
INSERT INTO `__new_game_drafts`("id", "creator_id", "choices", "ticket_repo", "ticket_number", "status", "revision", "scope", "scope_hash", "game_id", "created_at", "updated_at", "expires_at") SELECT "id", "creator_id", "choices", "ticket_repo", "ticket_number", "status", "revision", "scope", "scope_hash", "game_id", "created_at", "updated_at", "expires_at" FROM `game_drafts`;--> statement-breakpoint
DROP TABLE `game_drafts`;--> statement-breakpoint
ALTER TABLE `__new_game_drafts` RENAME TO `game_drafts`;--> statement-breakpoint
CREATE INDEX `game_drafts_expiry` ON `game_drafts` (`expires_at`);--> statement-breakpoint
CREATE INDEX `game_drafts_owner` ON `game_drafts` (`creator_id`,`status`);--> statement-breakpoint
DROP INDEX `activity_events_family_ts_idx`;--> statement-breakpoint
CREATE INDEX `activity_events_ts_idx` ON `activity_events` (`ts`);--> statement-breakpoint
ALTER TABLE `activity_events` DROP COLUMN `family_id`;