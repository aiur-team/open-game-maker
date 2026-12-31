CREATE TABLE `cost_controls` (
	`provider` text PRIMARY KEY NOT NULL,
	`limit_micro_usd` integer,
	`auto_stop` integer DEFAULT false NOT NULL,
	`stopped_at` text,
	`stopped_by` text,
	`waived_until` text,
	`alerted_until` text,
	CONSTRAINT "cost_controls_limit" CHECK("cost_controls"."limit_micro_usd" IS NULL OR "cost_controls"."limit_micro_usd" > 0),
	CONSTRAINT "cost_controls_stop" CHECK(("cost_controls"."stopped_at" IS NULL) = ("cost_controls"."stopped_by" IS NULL))
);
--> statement-breakpoint
CREATE TABLE `cost_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`provider` text NOT NULL,
	`kind` text NOT NULL,
	`at` text NOT NULL,
	`by` text NOT NULL,
	`from_micro_usd` integer,
	`to_micro_usd` integer
);
--> statement-breakpoint
CREATE INDEX `cost_events_provider_idx` ON `cost_events` (`provider`,`id`);--> statement-breakpoint
CREATE TABLE `cost_paused_jobs` (
	`job_id` text PRIMARY KEY NOT NULL,
	`paused_at` text NOT NULL,
	`workers` text
);
