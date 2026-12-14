CREATE TABLE `play_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`build_id` text NOT NULL,
	`save_schema_version` integer NOT NULL,
	`payload` text NOT NULL,
	`name` text NOT NULL,
	`author_id` text NOT NULL,
	`thumbnail` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "play_snapshots_schema_check" CHECK("play_snapshots"."save_schema_version" >= 0),
	CONSTRAINT "play_snapshots_name_check" CHECK(length("play_snapshots"."name") BETWEEN 1 AND 80)
);
--> statement-breakpoint
CREATE INDEX `play_snapshots_game_created_index` ON `play_snapshots` (`game_id`,`created_at`);