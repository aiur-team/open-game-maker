CREATE TABLE `save_kept_revisions` (
	`user_id` text NOT NULL,
	`game_id` text NOT NULL,
	`slot_id` text NOT NULL,
	`revision` integer NOT NULL,
	PRIMARY KEY(`user_id`, `game_id`, `slot_id`, `revision`),
	FOREIGN KEY (`user_id`,`game_id`,`slot_id`,`revision`) REFERENCES `save_revisions`(`user_id`,`game_id`,`slot_id`,`revision`) ON UPDATE no action ON DELETE cascade
);
