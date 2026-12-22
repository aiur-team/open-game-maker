ALTER TABLE `games` ADD `test` integer DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE `games` SET `test` = 1 WHERE `owner_id` IN (
  SELECT u.`id` FROM `user` u
  JOIN `allowed_users` a ON a.`email` = lower(u.`email`)
  LEFT JOIN `qa_users` q ON q.`email` = a.`email`
  WHERE a.`added_by` IN ('qa', 'qa-health') OR a.`added_by` LIKE '%:qa:%' OR q.`email` IS NOT NULL
) OR `owner_id` IN (SELECT json_extract(`value`, '$.userId') FROM `app_meta` WHERE `key` = 'qa:review');--> statement-breakpoint
-- Every insert path (create, fork, register) flags a QA account's game (#2950). A migration that rebuilds `games` must
-- create this trigger again.
CREATE TRIGGER `games_test_flag` AFTER INSERT ON `games`
WHEN NEW.`owner_id` IN (
  SELECT u.`id` FROM `user` u
  JOIN `allowed_users` a ON a.`email` = lower(u.`email`)
  LEFT JOIN `qa_users` q ON q.`email` = a.`email`
  WHERE a.`added_by` IN ('qa', 'qa-health') OR a.`added_by` LIKE '%:qa:%' OR q.`email` IS NOT NULL
) OR NEW.owner_id IN (SELECT json_extract(`value`, '$.userId') FROM `app_meta` WHERE `key` = 'qa:review')
BEGIN
  UPDATE `games` SET `test` = 1 WHERE `id` = NEW.`id`;
END;
