ALTER TABLE `branches` ADD `git_sha` text;--> statement-breakpoint
ALTER TABLE `branches` ADD `git_rev` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `branches` ADD `changed_outside_at` text;--> statement-breakpoint
ALTER TABLE `branches` ADD `git_told_at` text;