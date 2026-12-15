CREATE TABLE `game_conversation_turns` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`game_id` text NOT NULL,
	`user_id` text NOT NULL,
	`scope` text NOT NULL,
	`request_id` text NOT NULL,
	`message` text NOT NULL,
	`sent_at` text NOT NULL,
	`reply` text,
	`replied_at` text,
	`proposal_json` text,
	`job_id` text,
	`admission_error` text,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `game_conversation_turns_id_unique` ON `game_conversation_turns` (`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `game_conversation_request` ON `game_conversation_turns` (`game_id`,`user_id`,`scope`,`request_id`);--> statement-breakpoint
CREATE INDEX `game_conversation_history` ON `game_conversation_turns` (`game_id`,`user_id`,`scope`,`seq`);