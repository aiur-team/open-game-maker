ALTER TABLE `fork_offers` ADD `source_base_build_id` text REFERENCES builds(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `fork_offers` ADD `source_base_git_sha` text;--> statement-breakpoint
ALTER TABLE `fork_offers` ADD `source_build_id` text REFERENCES builds(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `fork_offers` ADD `source_git_sha` text;
