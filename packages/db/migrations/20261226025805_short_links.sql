CREATE TABLE `short_links` (
	`code` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`game_id` text,
	`target_id` text NOT NULL,
	`path` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `short_links_path_unique` ON `short_links` (`path`);