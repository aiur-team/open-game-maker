ALTER TABLE `play_snapshots` ADD `playable_design` text;--> statement-breakpoint
ALTER TABLE `play_snapshots` ADD `playable_release_id` text;--> statement-breakpoint
ALTER TABLE `play_snapshots` ADD `playable_public` integer DEFAULT false NOT NULL;