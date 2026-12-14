CREATE TABLE `older_review_feedback` (
	`round_id` text PRIMARY KEY NOT NULL,
	`verdict` text NOT NULL,
	`notes` text,
	`re_review` integer,
	`answered_at` text NOT NULL,
	`delivered_at` text,
	FOREIGN KEY (`round_id`) REFERENCES `review_rounds`(`id`) ON UPDATE no action ON DELETE cascade
);
