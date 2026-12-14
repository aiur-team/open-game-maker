-- core#2340: a variant offers a change back to its original; the owner takes it as a merge plan or declines it.
CREATE TABLE `variant_offers` (
	`id` text PRIMARY KEY NOT NULL,
	`source_game_id` text NOT NULL,
	`source_branch_id` text NOT NULL,
	`from_rev` integer NOT NULL,
	`to_rev` integer NOT NULL,
	`target_game_id` text NOT NULL,
	`title` text NOT NULL,
	`offered_by` text NOT NULL,
	`status` text NOT NULL,
	`target_branch_id` text,
	`merge_plan_id` text,
	`created_at` text NOT NULL,
	`decided_at` text,
	FOREIGN KEY (`source_game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`merge_plan_id`) REFERENCES `merge_plans`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "variant_offers_range_check" CHECK("variant_offers"."from_rev" >= 1 AND "variant_offers"."to_rev" >= "variant_offers"."from_rev"),
	CONSTRAINT "variant_offers_status_check" CHECK("variant_offers"."status" IN ('offered', 'taken', 'declined')),
	CONSTRAINT "variant_offers_distinct_games_check" CHECK("variant_offers"."source_game_id" <> "variant_offers"."target_game_id")
);
--> statement-breakpoint
CREATE INDEX `variant_offers_target_game_index` ON `variant_offers` (`target_game_id`,`status`);--> statement-breakpoint
CREATE INDEX `variant_offers_source_game_index` ON `variant_offers` (`source_game_id`);