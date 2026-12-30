CREATE TABLE `uncommitted_saves` (
	`game_id` text NOT NULL,
	`kind` text NOT NULL,
	`id` text NOT NULL,
	`save` text NOT NULL,
	`since` text NOT NULL,
	`saved_at` text NOT NULL,
	`told_at` text,
	PRIMARY KEY(`game_id`, `kind`, `id`),
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "uncommitted_saves_kind_check" CHECK("uncommitted_saves"."kind" in ('scene', 'preset', 'fight'))
);
--> statement-breakpoint
ALTER TABLE `scene_settings` ADD `inherited` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `games` ADD `unreleased_in_git` integer DEFAULT false NOT NULL;