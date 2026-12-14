CREATE TABLE `review_dismissals` (
	`round_id` text PRIMARY KEY NOT NULL,
	`dismissed_at` text NOT NULL,
	`delivered_at` text,
	FOREIGN KEY (`round_id`) REFERENCES `review_rounds`(`id`) ON UPDATE no action ON DELETE cascade
);
