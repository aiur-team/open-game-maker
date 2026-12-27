CREATE TABLE `editor_saved` (
	`game_id` text NOT NULL,
	`kind` text NOT NULL,
	`id` text NOT NULL,
	`list` text,
	`label` text NOT NULL,
	`body` text NOT NULL,
	`created_by` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	PRIMARY KEY(`game_id`, `kind`, `id`),
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "editor_saved_kind_check" CHECK("editor_saved"."kind" in ('preset', 'fight'))
);
