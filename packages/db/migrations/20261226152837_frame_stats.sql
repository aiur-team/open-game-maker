PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_creator_analytics_events` (
	`id` text PRIMARY KEY NOT NULL,
	`ts` text NOT NULL,
	`game_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`release_id` text,
	`env` text NOT NULL,
	`pseudo_user_id` text NOT NULL,
	`session_id` text NOT NULL,
	`name` text NOT NULL,
	`scope` text,
	`marker` text,
	`outcome` text,
	`props_json` text DEFAULT '{}' NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "creator_analytics_events_env_check" CHECK("__new_creator_analytics_events"."env" IN ('draft', 'published')),
	CONSTRAINT "creator_analytics_events_name_check" CHECK("__new_creator_analytics_events"."name" IN ('session_start', 'session_end', 'active_heartbeat', 'game_load_failed', 'error', 'bug_report', 'update_offered', 'update_accepted', 'save', 'load', 'attempt_start', 'attempt_end', 'marker', 'complete', 'frame_stats')),
	CONSTRAINT "creator_analytics_events_outcome_check" CHECK("__new_creator_analytics_events"."outcome" IS NULL OR "__new_creator_analytics_events"."outcome" IN ('complete', 'fail', 'quit')),
	CONSTRAINT "creator_analytics_events_props_check" CHECK(json_valid("__new_creator_analytics_events"."props_json") AND length(CAST("__new_creator_analytics_events"."props_json" AS BLOB)) <= 1024)
);
--> statement-breakpoint
INSERT INTO `__new_creator_analytics_events`("id", "ts", "game_id", "branch_id", "release_id", "env", "pseudo_user_id", "session_id", "name", "scope", "marker", "outcome", "props_json") SELECT "id", "ts", "game_id", "branch_id", "release_id", "env", "pseudo_user_id", "session_id", "name", "scope", "marker", "outcome", "props_json" FROM `creator_analytics_events`;--> statement-breakpoint
DROP TABLE `creator_analytics_events`;--> statement-breakpoint
ALTER TABLE `__new_creator_analytics_events` RENAME TO `creator_analytics_events`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `creator_analytics_events_game_ts_idx` ON `creator_analytics_events` (`game_id`,`ts`);--> statement-breakpoint
CREATE INDEX `creator_analytics_events_game_env_release_idx` ON `creator_analytics_events` (`game_id`,`env`,`release_id`);--> statement-breakpoint
CREATE INDEX `creator_analytics_events_game_pseudo_idx` ON `creator_analytics_events` (`game_id`,`pseudo_user_id`);--> statement-breakpoint
CREATE INDEX `creator_analytics_events_game_name_ts_idx` ON `creator_analytics_events` (`game_id`,`name`,`ts`);