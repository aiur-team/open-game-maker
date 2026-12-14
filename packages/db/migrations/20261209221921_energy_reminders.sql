CREATE TABLE `energy_reminders` (
	`user_id` text NOT NULL,
	`due_at` text NOT NULL,
	`request` text,
	`url` text,
	`created_at` text NOT NULL,
	`sent_at` text,
	PRIMARY KEY(`user_id`, `due_at`)
);
--> statement-breakpoint
CREATE INDEX `energy_reminders_due` ON `energy_reminders` (`due_at`);