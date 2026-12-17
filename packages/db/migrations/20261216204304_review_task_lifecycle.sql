CREATE TABLE `review_task_links` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`kind` text NOT NULL,
	`item_id` text NOT NULL,
	`repo` text NOT NULL,
	`ticket` text NOT NULL,
	`daemon` text NOT NULL,
	`command_id` text NOT NULL,
	`command_version` integer NOT NULL,
	`linked_at` text NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_task_links_identity` ON `review_task_links` (`game_id`,`kind`,`item_id`,`repo`,`ticket`,`daemon`,`command_id`);--> statement-breakpoint
CREATE INDEX `review_task_links_ticket` ON `review_task_links` (`repo`,`ticket`);--> statement-breakpoint
CREATE TABLE `review_task_retirements` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`kind` text NOT NULL,
	`item_id` text NOT NULL,
	`repo` text NOT NULL,
	`ticket` text NOT NULL,
	`reason` text NOT NULL,
	`retired_at` text NOT NULL,
	`restored_at` text,
	`batch_id` text,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_task_retirements_active` ON `review_task_retirements` (`game_id`,`kind`,`item_id`) WHERE "review_task_retirements"."restored_at" IS NULL;--> statement-breakpoint
CREATE INDEX `review_task_retirements_ticket` ON `review_task_retirements` (`repo`,`ticket`);