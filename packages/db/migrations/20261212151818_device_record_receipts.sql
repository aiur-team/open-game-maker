CREATE TABLE `device_record_receipts` (
	`device_id` text NOT NULL,
	`client_seq` integer NOT NULL,
	`content_sha256` text NOT NULL,
	PRIMARY KEY(`device_id`, `client_seq`),
	FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "device_record_receipts_seq_check" CHECK("device_record_receipts"."client_seq" >= 0)
);
