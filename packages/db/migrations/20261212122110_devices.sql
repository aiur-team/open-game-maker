CREATE TABLE `device_pairings` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`user_id` text NOT NULL,
	`game_ids_json` text DEFAULT '[]' NOT NULL,
	`export_id` text,
	`device_id` text,
	`public_key` text,
	`expires_at` text NOT NULL,
	`consumed_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "device_pairings_kind_check" CHECK("device_pairings"."kind" IN ('bundle', 'device_code')),
	CONSTRAINT "device_pairings_binding_check" CHECK(("device_pairings"."device_id" IS NULL) = ("device_pairings"."public_key" IS NULL)),
	CONSTRAINT "device_pairings_consumed_check" CHECK("device_pairings"."consumed_at" IS NULL OR "device_pairings"."device_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX `device_pairings_user_index` ON `device_pairings` (`user_id`);--> statement-breakpoint
CREATE TABLE `devices` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`public_key` text NOT NULL,
	`token_hash` text,
	`pairing_id` text,
	`runtime` text,
	`paired_via` text NOT NULL,
	`created_at` text NOT NULL,
	`last_seen_at` text,
	`revoked_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`pairing_id`) REFERENCES `device_pairings`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "devices_kind_check" CHECK("devices"."kind" IN ('miyoo', 'steamdeck', 'other')),
	CONSTRAINT "devices_paired_via_check" CHECK("devices"."paired_via" IN ('bundle', 'device_code', 'file')),
	CONSTRAINT "devices_revoked_token_check" CHECK("devices"."revoked_at" IS NULL OR "devices"."token_hash" IS NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `devices_public_key_unique` ON `devices` (`public_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `devices_token_hash_unique` ON `devices` (`token_hash`);--> statement-breakpoint
CREATE INDEX `devices_user_index` ON `devices` (`user_id`);