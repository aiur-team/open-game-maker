ALTER TABLE `games` ADD `creator_name` text;--> statement-breakpoint
ALTER TABLE `user` ADD `name_setup_required` integer DEFAULT false NOT NULL;