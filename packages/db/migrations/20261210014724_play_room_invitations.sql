-- core#2272: member invitations go with families; play and room invitations keep every row.
CREATE TABLE `__new_invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`email` text NOT NULL,
	`token_hash` text NOT NULL,
	`game_id` text NOT NULL,
	`room_id` text,
	`inviter_id` text NOT NULL,
	`expires_at` text NOT NULL,
	`accepted_at` text,
	`accepted_by` text,
	`revoked_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "invitations_kind_check" CHECK("__new_invitations"."kind" IN ('play', 'room')),
	CONSTRAINT "invitations_target_check" CHECK(("__new_invitations"."kind" = 'play' AND "__new_invitations"."room_id" IS NULL) OR ("__new_invitations"."kind" = 'room' AND "__new_invitations"."room_id" IS NOT NULL))
);
--> statement-breakpoint
INSERT INTO `__new_invitations`("id", "kind", "email", "token_hash", "game_id", "room_id", "inviter_id", "expires_at", "accepted_at", "accepted_by", "revoked_at", "created_at") SELECT "id", "kind", "email", "token_hash", "game_id", "room_id", "inviter_id", "expires_at", "accepted_at", "accepted_by", "revoked_at", "created_at" FROM `invitations` WHERE "kind" IN ('play', 'room');--> statement-breakpoint
DROP TABLE `invitations`;--> statement-breakpoint
ALTER TABLE `__new_invitations` RENAME TO `invitations`;--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_token_hash_unique` ON `invitations` (`token_hash`);--> statement-breakpoint
CREATE INDEX `invitations_email_index` ON `invitations` (`email`);--> statement-breakpoint
CREATE INDEX `invitations_inviter_created_index` ON `invitations` (`inviter_id`,`created_at`);