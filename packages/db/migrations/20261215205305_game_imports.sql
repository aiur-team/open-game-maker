CREATE TABLE `game_imports` (
	`id` text PRIMARY KEY NOT NULL,
	`requested_by` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`request` text NOT NULL,
	`view` text NOT NULL,
	`revision` integer NOT NULL,
	`lease_token_digest` text,
	`lease_expires_at` text,
	CONSTRAINT "game_imports_revision_check" CHECK("game_imports"."revision" >= 0),
	CONSTRAINT "game_imports_lease_check" CHECK(("game_imports"."lease_token_digest" IS NULL) = ("game_imports"."lease_expires_at" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `game_imports_request_key` ON `game_imports` (`requested_by`,`idempotency_key`);