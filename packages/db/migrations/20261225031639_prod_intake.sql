CREATE TABLE `prod_intake` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`user_id` text NOT NULL,
	`game_id` text,
	`received_at` text NOT NULL,
	`body` text NOT NULL,
	`bytes` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `prod_intake_received_idx` ON `prod_intake` (`received_at`);--> statement-breakpoint
CREATE INDEX `prod_intake_user_bytes_idx` ON `prod_intake` (`user_id`,`bytes`);