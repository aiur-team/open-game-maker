ALTER TABLE `jobs` ADD `worker` text DEFAULT 'studio' NOT NULL;--> statement-breakpoint
ALTER TABLE `game_drafts` ADD `worker` text DEFAULT 'studio' NOT NULL;