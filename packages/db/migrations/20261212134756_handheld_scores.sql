CREATE TABLE `device_profiles` (
	`device_id` text NOT NULL,
	`profile_id` text NOT NULL,
	`name` text NOT NULL,
	`color` text,
	`user_id` text,
	`created_at` text NOT NULL,
	PRIMARY KEY(`device_id`, `profile_id`),
	FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `device_sync_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`device_id` text NOT NULL,
	`account_user_id` text NOT NULL,
	`source` text NOT NULL,
	`received_at` text NOT NULL,
	`record_count` integer DEFAULT 0 NOT NULL,
	`accepted` integer DEFAULT 0 NOT NULL,
	`duplicates` integer DEFAULT 0 NOT NULL,
	`flagged` integer DEFAULT 0 NOT NULL,
	`rejected` integer DEFAULT 0 NOT NULL,
	`unsupported` integer DEFAULT 0 NOT NULL,
	`save_conflicts` integer DEFAULT 0 NOT NULL,
	`max_seq` integer,
	CONSTRAINT "device_sync_batches_source_check" CHECK("device_sync_batches"."source" IN ('wifi', 'file', 'qr'))
);
--> statement-breakpoint
CREATE INDEX `device_sync_batches_device_received_index` ON `device_sync_batches` (`device_id`,`received_at`);--> statement-breakpoint
CREATE TABLE `device_unsupported_records` (
	`id` text PRIMARY KEY NOT NULL,
	`device_id` text NOT NULL,
	`client_seq` integer,
	`v` integer NOT NULL,
	`raw_json` text NOT NULL,
	`received_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `game_scores` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`board_key` text NOT NULL,
	`account_user_id` text NOT NULL,
	`profile_id` text,
	`player_name` text NOT NULL,
	`value` integer NOT NULL,
	`release_id` text,
	`build_id` text NOT NULL,
	`device_id` text,
	`client_seq` integer,
	`content_sha256` text NOT NULL,
	`record_json` text,
	`source` text NOT NULL,
	`signature` text NOT NULL,
	`flags` text DEFAULT '' NOT NULL,
	`review` text DEFAULT 'auto' NOT NULL,
	`achieved_at` text NOT NULL,
	`clock_trusted` integer NOT NULL,
	`received_at` text NOT NULL,
	`run_json` text,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "game_scores_source_check" CHECK("game_scores"."source" IN ('web', 'wifi', 'file', 'qr')),
	CONSTRAINT "game_scores_signature_check" CHECK("game_scores"."signature" IN ('valid', 'none', 'invalid', 'session')),
	CONSTRAINT "game_scores_review_check" CHECK("game_scores"."review" IN ('auto', 'approved', 'hidden')),
	CONSTRAINT "game_scores_clock_trusted_check" CHECK("game_scores"."clock_trusted" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `game_scores_device_seq_unique` ON `game_scores` (`device_id`,`client_seq`);--> statement-breakpoint
CREATE INDEX `game_scores_board_value_index` ON `game_scores` (`game_id`,`board_key`,`value`);--> statement-breakpoint
CREATE INDEX `game_scores_account_index` ON `game_scores` (`account_user_id`,`game_id`);--> statement-breakpoint
CREATE TABLE `save_imports` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`game_id` text NOT NULL,
	`slot_id` text NOT NULL,
	`profile_id` text,
	`device_id` text NOT NULL,
	`client_seq` integer NOT NULL,
	`base_revision` integer NOT NULL,
	`head_revision_at_import` integer NOT NULL,
	`save_schema_version` integer NOT NULL,
	`build_id` text NOT NULL,
	`release_id` text,
	`payload` blob NOT NULL,
	`sha256` text NOT NULL,
	`reason` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` text NOT NULL,
	`resolved_at` text,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "save_imports_slot_check" CHECK("save_imports"."slot_id" IN ('auto', '1', '2', '3')),
	CONSTRAINT "save_imports_reason_check" CHECK("save_imports"."reason" IN ('stale_base', 'lease_held', 'unmapped_profile')),
	CONSTRAINT "save_imports_status_check" CHECK("save_imports"."status" IN ('pending', 'applied', 'dismissed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `save_imports_device_seq_unique` ON `save_imports` (`device_id`,`client_seq`);--> statement-breakpoint
CREATE INDEX `save_imports_user_game_status_index` ON `save_imports` (`user_id`,`game_id`,`status`);--> statement-breakpoint
CREATE TABLE `scoreboard_defs` (
	`game_id` text NOT NULL,
	`build_id` text NOT NULL,
	`defs_json` text NOT NULL,
	`registered_at` text NOT NULL,
	PRIMARY KEY(`game_id`, `build_id`),
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade
);
