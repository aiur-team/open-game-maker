CREATE TABLE `game_promotions` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`seq` integer NOT NULL,
	`version` text NOT NULL,
	`manifest_sha` text NOT NULL,
	`manifest_url` text NOT NULL,
	`manifest_json` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`idempotency_key` text NOT NULL,
	`promoted_at` text NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `game_promotions_game_seq_unique` ON `game_promotions` (`game_id`,`seq`);