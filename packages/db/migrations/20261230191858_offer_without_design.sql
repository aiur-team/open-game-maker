PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_fork_offers` (
	`id` text PRIMARY KEY NOT NULL,
	`source_game_id` text NOT NULL,
	`source_branch_id` text NOT NULL,
	`from_rev` integer NOT NULL,
	`to_rev` integer NOT NULL,
	`source_base_build_id` text,
	`source_base_git_sha` text,
	`source_build_id` text,
	`source_git_sha` text,
	`target_game_id` text NOT NULL,
	`title` text NOT NULL,
	`offered_by` text NOT NULL,
	`status` text NOT NULL,
	`target_branch_id` text,
	`merge_plan_id` text,
	`created_at` text NOT NULL,
	`decided_at` text,
	`left_out` text,
	`offered_commit` text,
	`brought_at` text,
	`contents` text,
	FOREIGN KEY (`source_game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_base_build_id`) REFERENCES `builds`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`source_build_id`) REFERENCES `builds`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`target_game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`merge_plan_id`) REFERENCES `merge_plans`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "fork_offers_range_check" CHECK("__new_fork_offers"."from_rev" >= 1 AND "__new_fork_offers"."to_rev" >= "__new_fork_offers"."from_rev" - 1),
	CONSTRAINT "fork_offers_status_check" CHECK("__new_fork_offers"."status" IN ('offered', 'taken', 'declined')),
	CONSTRAINT "fork_offers_distinct_games_check" CHECK("__new_fork_offers"."source_game_id" <> "__new_fork_offers"."target_game_id")
);
--> statement-breakpoint
INSERT INTO `__new_fork_offers`("id", "source_game_id", "source_branch_id", "from_rev", "to_rev", "source_base_build_id", "source_base_git_sha", "source_build_id", "source_git_sha", "target_game_id", "title", "offered_by", "status", "target_branch_id", "merge_plan_id", "created_at", "decided_at", "left_out", "offered_commit", "brought_at", "contents") SELECT "id", "source_game_id", "source_branch_id", "from_rev", "to_rev", "source_base_build_id", "source_base_git_sha", "source_build_id", "source_git_sha", "target_game_id", "title", "offered_by", "status", "target_branch_id", "merge_plan_id", "created_at", "decided_at", "left_out", "offered_commit", "brought_at", "contents" FROM `fork_offers`;--> statement-breakpoint
DROP TABLE `fork_offers`;--> statement-breakpoint
ALTER TABLE `__new_fork_offers` RENAME TO `fork_offers`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `fork_offers_target_game_index` ON `fork_offers` (`target_game_id`,`status`);--> statement-breakpoint
CREATE INDEX `fork_offers_source_game_index` ON `fork_offers` (`source_game_id`);