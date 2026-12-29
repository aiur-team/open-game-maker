CREATE TABLE `agent_sign_ins` (
	`id` text PRIMARY KEY NOT NULL,
	`device_code_hash` text NOT NULL,
	`user_code` text NOT NULL,
	`client_name` text NOT NULL,
	`machine_name` text NOT NULL,
	`scopes_json` text NOT NULL,
	`user_id` text,
	`approved_at` text,
	`refused_at` text,
	`consumed_at` text,
	`last_polled_at` text,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_sign_ins_device_code_unique` ON `agent_sign_ins` (`device_code_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `agent_sign_ins_user_code_unique` ON `agent_sign_ins` (`user_code`);--> statement-breakpoint
CREATE TABLE `agents` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`client_name` text NOT NULL,
	`machine_name` text NOT NULL,
	`scopes_json` text NOT NULL,
	`token_hash` text NOT NULL,
	`session_id` text,
	`created_at` text NOT NULL,
	`last_seen_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agents_token_hash_unique` ON `agents` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `agents_session_unique` ON `agents` (`session_id`);--> statement-breakpoint
CREATE INDEX `agents_user_index` ON `agents` (`user_id`);