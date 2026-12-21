CREATE TABLE `executor_messages` (
	`pos` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`text` text NOT NULL,
	`attachments_json` text DEFAULT '[]' NOT NULL,
	`context_json` text,
	`client_request_id` text,
	`reply_to` integer,
	`created_at` text NOT NULL,
	`delivered_at` text,
	`usage_micro_usd` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `executor_messages_request` ON `executor_messages` (`user_id`,`client_request_id`);--> statement-breakpoint
CREATE INDEX `executor_messages_thread` ON `executor_messages` (`user_id`,`pos`);