CREATE TABLE `budget_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`reset_zone` text NOT NULL,
	`unit_label` text NOT NULL,
	`micro_usd_per_unit` integer NOT NULL,
	`platform_cap_micro_usd` integer,
	`slots_new_game` integer NOT NULL,
	`slots_edit` integer NOT NULL,
	`hard_cap_multiplier` real NOT NULL,
	CONSTRAINT "budget_settings_singleton" CHECK("budget_settings"."id" = 'instance'),
	CONSTRAINT "budget_settings_values" CHECK("budget_settings"."micro_usd_per_unit" > 0 AND ("budget_settings"."platform_cap_micro_usd" IS NULL OR "budget_settings"."platform_cap_micro_usd" >= 0)),
	CONSTRAINT "budget_settings_slots" CHECK("budget_settings"."slots_new_game" >= 0 AND "budget_settings"."slots_edit" >= 0 AND "budget_settings"."hard_cap_multiplier" > 0)
);--> statement-breakpoint
-- core#2272: budgets stop being per family. Carry over the settings of the family that holds the most games.
INSERT INTO `budget_settings` (`id`, `reset_zone`, `unit_label`, `micro_usd_per_unit`, `platform_cap_micro_usd`, `slots_new_game`, `slots_edit`, `hard_cap_multiplier`)
SELECT 'instance', s.`reset_zone`, s.`unit_label`, s.`micro_usd_per_unit`, s.`platform_cap_micro_usd`, s.`slots_new_game`, s.`slots_edit`, s.`hard_cap_multiplier`
FROM `family_budget_settings` s
ORDER BY (SELECT count(*) FROM `games` g WHERE g.`family_id` = s.`family_id`) DESC, s.`family_id`
LIMIT 1;
