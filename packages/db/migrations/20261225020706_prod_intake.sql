CREATE TABLE `prod_intake` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`user_id` text NOT NULL,
	`game_id` text,
	`received_at` text NOT NULL,
	`body` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `prod_intake_received_idx` ON `prod_intake` (`received_at`);