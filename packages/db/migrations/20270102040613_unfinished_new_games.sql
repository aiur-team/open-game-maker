CREATE TABLE `unfinished_new_games` (
	`user_id` text PRIMARY KEY NOT NULL,
	`version` text NOT NULL,
	`picks` text NOT NULL,
	`saved_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
