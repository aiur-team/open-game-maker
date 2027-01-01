ALTER TABLE `jobs` ADD `backend` text;--> statement-breakpoint
-- core#3444: jobs filed before the column get the rule used until now. The work runner recorded queueing the ticket, or
-- aiur ran it. A job with no ticket was never dispatched and stays null.
UPDATE `jobs` SET `backend` = CASE WHEN EXISTS (
	SELECT 1 FROM `work_events`
	WHERE `work_events`.`repo` = lower(`jobs`.`aiur_repo`) AND `work_events`.`issue` = `jobs`.`aiur_issue_number`
		AND `work_events`.`kind` IN ('ticket.filed', 'ticket.queued')
) THEN 'github' ELSE 'aiur' END
WHERE `aiur_repo` IS NOT NULL AND `aiur_issue_number` IS NOT NULL;--> statement-breakpoint
-- An ended job aiur did not run has no usage report coming, and nothing revisits it: release what it still holds, once,
-- by the rule in `releaseReservation` (the reservation, less that day's usage, less what was released before).
-- An ended aiur job keeps its reservation: its cost is unknown until the usage reconciler reads it.
INSERT INTO `budget_ledger` (`id`, `user_id`, `job_id`, `kind`, `amount_micro_usd`, `at`, `day_key`)
SELECT 'l_' || lower(hex(randomblob(16))), `user_id`, `job_id`, 'release', `unused`, `ended_at`, `day_key` FROM (
	SELECT `held`.`user_id`, `held`.`job_id`, `held`.`day_key`,
		coalesce(`jobs`.`terminal_at`, `jobs`.`updated_at`) AS `ended_at`,
		`held`.`amount_micro_usd` - min(`held`.`amount_micro_usd`, coalesce((
			SELECT sum(CASE WHEN `spent`.`day_key` = `held`.`day_key` THEN `spent`.`amount_micro_usd` ELSE 0 END)
			FROM `budget_ledger` AS `spent` WHERE `spent`.`job_id` = `held`.`job_id` AND `spent`.`kind` = 'usage'
		), `jobs`.`usage_micro_usd`)) - coalesce((
			SELECT sum(`earlier`.`amount_micro_usd`)
			FROM `budget_ledger` AS `earlier` WHERE `earlier`.`job_id` = `held`.`job_id` AND `earlier`.`kind` = 'release'
		), 0) AS `unused`
	FROM `jobs` JOIN `budget_ledger` AS `held` ON `held`.`job_id` = `jobs`.`id` AND `held`.`kind` = 'reservation'
	WHERE `jobs`.`state` IN ('done', 'failed', 'cancelled') AND `jobs`.`released_at` IS NULL
		AND `jobs`.`backend` IS NOT 'aiur'
) WHERE `unused` > 0;--> statement-breakpoint
UPDATE `jobs` SET `released_at` = coalesce(`terminal_at`, `updated_at`)
WHERE `state` IN ('done', 'failed', 'cancelled') AND `released_at` IS NULL AND `backend` IS NOT 'aiur';
