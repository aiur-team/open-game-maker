ALTER TABLE `invitations` ADD `room_code` text;--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_room_code_unique` ON `invitations` (`room_code`);--> statement-breakpoint
ALTER TABLE `rooms` ADD `initial_phase` text DEFAULT 'editing' NOT NULL;