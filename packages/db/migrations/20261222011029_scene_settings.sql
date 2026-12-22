CREATE TABLE `scene_settings` (
	`game_id` text NOT NULL,
	`scene` text NOT NULL,
	`name` text,
	`fields` text DEFAULT '{}' NOT NULL,
	`in_pool` integer NOT NULL,
	`checked_rev` integer,
	`refused` text,
	`deleted_at` text,
	PRIMARY KEY(`game_id`, `scene`),
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade
);
