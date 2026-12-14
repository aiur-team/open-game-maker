DROP TABLE `family_budget_settings`;--> statement-breakpoint
CREATE TABLE `__new_allowances` (
	`user_id` text PRIMARY KEY NOT NULL,
	`daily_micro_usd` integer NOT NULL,
	CONSTRAINT "allowances_daily" CHECK("__new_allowances"."daily_micro_usd" >= 0)
);
--> statement-breakpoint
-- core#2272: one allowance per account; a user listed in two families keeps the larger one.
INSERT INTO `__new_allowances`("user_id", "daily_micro_usd") SELECT "user_id", max("daily_micro_usd") FROM `allowances` GROUP BY "user_id";--> statement-breakpoint
DROP TABLE `allowances`;--> statement-breakpoint
ALTER TABLE `__new_allowances` RENAME TO `allowances`;--> statement-breakpoint
CREATE TABLE `__new_budget_ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`job_id` text NOT NULL,
	`kind` text NOT NULL,
	`amount_micro_usd` integer NOT NULL,
	`aiur_run_id` text,
	`note` text,
	`at` text NOT NULL,
	`day_key` text NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "budget_ledger_kind" CHECK("__new_budget_ledger"."kind" IN ('reservation', 'release', 'usage', 'adjustment')),
	CONSTRAINT "budget_ledger_amount" CHECK("__new_budget_ledger"."amount_micro_usd" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_budget_ledger`("id", "user_id", "job_id", "kind", "amount_micro_usd", "aiur_run_id", "note", "at", "day_key") SELECT "id", "user_id", "job_id", "kind", "amount_micro_usd", "aiur_run_id", "note", "at", "day_key" FROM `budget_ledger`;--> statement-breakpoint
DROP TABLE `budget_ledger`;--> statement-breakpoint
ALTER TABLE `__new_budget_ledger` RENAME TO `budget_ledger`;--> statement-breakpoint
CREATE INDEX `budget_ledger_day` ON `budget_ledger` (`day_key`);--> statement-breakpoint
CREATE INDEX `budget_ledger_user_day` ON `budget_ledger` (`user_id`,`day_key`);--> statement-breakpoint
CREATE INDEX `budget_ledger_job` ON `budget_ledger` (`job_id`);--> statement-breakpoint
CREATE TABLE `__new_draft_budget` (
	`draft_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`cap_micro_usd` integer NOT NULL,
	`started_at` text NOT NULL,
	`settled_at` text,
	CONSTRAINT "draft_budget_cap" CHECK("__new_draft_budget"."cap_micro_usd" > 0)
);
--> statement-breakpoint
INSERT INTO `__new_draft_budget`("draft_id", "user_id", "cap_micro_usd", "started_at", "settled_at") SELECT "draft_id", "user_id", "cap_micro_usd", "started_at", "settled_at" FROM `draft_budget`;--> statement-breakpoint
DROP TABLE `draft_budget`;--> statement-breakpoint
ALTER TABLE `__new_draft_budget` RENAME TO `draft_budget`;--> statement-breakpoint
CREATE INDEX `draft_budget_owner` ON `draft_budget` (`user_id`);