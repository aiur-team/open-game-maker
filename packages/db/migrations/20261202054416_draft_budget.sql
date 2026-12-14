CREATE TABLE `draft_budget` (
	`draft_id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`user_id` text NOT NULL,
	`cap_micro_usd` integer NOT NULL,
	`started_at` text NOT NULL,
	`settled_at` text,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "draft_budget_cap" CHECK("draft_budget"."cap_micro_usd" > 0)
);
--> statement-breakpoint
CREATE INDEX `draft_budget_owner` ON `draft_budget` (`family_id`,`user_id`);