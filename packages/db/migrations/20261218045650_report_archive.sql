-- Owners archive a bug report instead of declining it or asking the player for details (#3386).
UPDATE `reports` SET `approval` = 'archived' WHERE `approval` IN ('declined', 'needs_info');--> statement-breakpoint
DELETE FROM `notifications` WHERE `kind` = 'report.needs_info';
