CREATE TABLE `creator_frame_stats` (
	`id` text PRIMARY KEY NOT NULL,
	`ts` text NOT NULL,
	`game_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`release_id` text,
	`env` text NOT NULL,
	`pseudo_user_id` text NOT NULL,
	`session_id` text NOT NULL,
	`props_json` text NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "creator_frame_stats_env_check" CHECK("creator_frame_stats"."env" IN ('draft', 'published')),
	CONSTRAINT "creator_frame_stats_props_check" CHECK(json_valid("creator_frame_stats"."props_json") AND length(CAST("creator_frame_stats"."props_json" AS BLOB)) <= 1024)
);
--> statement-breakpoint
CREATE INDEX `creator_frame_stats_game_ts_idx` ON `creator_frame_stats` (`game_id`,`ts`);--> statement-breakpoint
CREATE INDEX `creator_frame_stats_game_pseudo_idx` ON `creator_frame_stats` (`game_id`,`pseudo_user_id`);--> statement-breakpoint
CREATE INDEX `creator_frame_stats_ts_idx` ON `creator_frame_stats` (`ts`);