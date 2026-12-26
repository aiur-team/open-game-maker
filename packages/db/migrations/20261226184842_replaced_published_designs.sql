CREATE TABLE `replaced_published_designs` (
	`release_id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`build_id` text NOT NULL,
	`design_json` text NOT NULL,
	`replaced_at` text NOT NULL,
	FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `replaced_published_designs_build_index` ON `replaced_published_designs` (`game_id`,`build_id`);--> statement-breakpoint
CREATE INDEX `replaced_published_designs_replaced_at_index` ON `replaced_published_designs` (`replaced_at`);