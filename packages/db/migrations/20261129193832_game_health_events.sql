CREATE TABLE `game_health_cursors` (
	`name` text PRIMARY KEY NOT NULL,
	`value` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `game_health_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`game_id` text NOT NULL,
	`game_slug` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `game_health_release_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`game_id` text NOT NULL,
	`game_slug` text,
	`release_id` text NOT NULL,
	`build_id` text NOT NULL,
	`created_at` text NOT NULL
);
