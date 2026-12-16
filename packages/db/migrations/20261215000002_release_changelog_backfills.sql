CREATE TABLE `release_changelog_backfills` (
	`release_id` text PRIMARY KEY NOT NULL,
	`changelog_json` text NOT NULL,
	FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `change_notes` ADD `source` text;--> statement-breakpoint
ALTER TABLE `change_notes` ADD `url` text;--> statement-breakpoint
ALTER TABLE `releases` ADD `source_sha` text;