CREATE TABLE `draft_turn_charges` (
	`id` text PRIMARY KEY NOT NULL,
	`draft_id` text NOT NULL,
	`started_at` text NOT NULL,
	`cost_micro_usd` integer NOT NULL,
	FOREIGN KEY (`draft_id`) REFERENCES `draft_budget`(`draft_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "draft_turn_charges_cost" CHECK("draft_turn_charges"."cost_micro_usd" >= 0)
);
--> statement-breakpoint
CREATE INDEX `draft_turn_charges_draft` ON `draft_turn_charges` (`draft_id`);--> statement-breakpoint
CREATE INDEX `draft_turn_charges_started` ON `draft_turn_charges` (`started_at`);--> statement-breakpoint
ALTER TABLE `draft_budget` ADD `legacy_accounting` integer DEFAULT true NOT NULL;