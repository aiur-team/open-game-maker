CREATE TABLE `new_game_logo_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`title` text NOT NULL,
	`look_id` text,
	`vibe` text,
	`created_at` text NOT NULL,
	`status` text NOT NULL,
	`generated` text
);
--> statement-breakpoint
CREATE INDEX `new_game_logo_requests_owner_created` ON `new_game_logo_requests` (`owner_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `games` ADD `new_game_logo` text;