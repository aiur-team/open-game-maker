CREATE TABLE `qa_users` (
	`email` text PRIMARY KEY NOT NULL,
	FOREIGN KEY (`email`) REFERENCES `allowed_users`(`email`) ON UPDATE no action ON DELETE cascade
);
