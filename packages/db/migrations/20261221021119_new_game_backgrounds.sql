ALTER TABLE `new_game_logo_requests` ADD `kind` text DEFAULT 'logo' NOT NULL;--> statement-breakpoint
ALTER TABLE `new_game_logo_requests` ADD `attempt` integer DEFAULT 0 NOT NULL;