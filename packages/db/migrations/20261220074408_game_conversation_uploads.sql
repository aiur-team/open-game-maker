CREATE TABLE `game_conversation_uploads` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`user_id` text NOT NULL,
	`scope` text NOT NULL,
	`turn_id` text,
	`name` text NOT NULL,
	`mime` text NOT NULL,
	`blob_hash` text NOT NULL,
	`bytes` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`turn_id`) REFERENCES `game_conversation_turns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `game_conversation_upload_turn` ON `game_conversation_uploads` (`turn_id`);--> statement-breakpoint
ALTER TABLE `game_conversation_turns` ADD `stop_job_id` text;