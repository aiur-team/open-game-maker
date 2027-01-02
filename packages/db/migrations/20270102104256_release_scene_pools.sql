CREATE TABLE `release_scene_pools` (
	`release_id` text PRIMARY KEY NOT NULL,
	`pool_json` text NOT NULL,
	`sha256` text NOT NULL,
	FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON UPDATE no action ON DELETE cascade
);
