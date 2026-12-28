CREATE TABLE `published_designs` (
	`game_id` text PRIMARY KEY NOT NULL,
	`release_id` text NOT NULL,
	`build_id` text NOT NULL,
	`design_json` text NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON UPDATE no action ON DELETE cascade
);
