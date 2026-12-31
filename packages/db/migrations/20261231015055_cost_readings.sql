CREATE TABLE `cost_readings` (
	`provider` text PRIMARY KEY NOT NULL,
	`basis` text,
	`spent_micro_usd` integer,
	`fixed_micro_usd` integer DEFAULT 0 NOT NULL,
	`period_start` text,
	`period_end` text,
	`read_at` text,
	`failed_at` text,
	`failures` integer DEFAULT 0 NOT NULL,
	`next_try_at` text NOT NULL,
	CONSTRAINT "cost_readings_amounts" CHECK(coalesce("cost_readings"."spent_micro_usd", 0) >= 0 AND "cost_readings"."fixed_micro_usd" >= 0),
	CONSTRAINT "cost_readings_figure" CHECK("cost_readings"."spent_micro_usd" IS NULL OR ("cost_readings"."basis" IS NOT NULL AND "cost_readings"."period_start" IS NOT NULL AND "cost_readings"."period_end" IS NOT NULL AND "cost_readings"."read_at" IS NOT NULL))
);
