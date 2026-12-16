ALTER TABLE `builds` ADD `release_notes_json` text;--> statement-breakpoint
ALTER TABLE `change_notes` ADD `impact` text;--> statement-breakpoint
ALTER TABLE `release_tag_reservations` ADD `version` text;--> statement-breakpoint
CREATE UNIQUE INDEX `release_tag_reservations_game_version_unique` ON `release_tag_reservations` (`game_id`,`version`);--> statement-breakpoint
UPDATE `release_tag_reservations` SET `version` = CAST(`number` AS TEXT) || '.0.0';
