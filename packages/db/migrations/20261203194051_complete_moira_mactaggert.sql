CREATE TABLE `preview_dismissals` (
	`build_id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`ticket` text NOT NULL,
	`dismissed_at` text NOT NULL,
	`delivered_at` text,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade
);
