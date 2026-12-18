CREATE TABLE `agent_defaults` (
	`user_id` text PRIMARY KEY NOT NULL,
	`backend` text NOT NULL,
	`model` text,
	`effort` text,
	`updated_at` text NOT NULL,
	CONSTRAINT "agent_defaults_effort" CHECK("agent_defaults"."effort" IS NULL OR "agent_defaults"."effort" IN ('low', 'medium', 'high', 'xhigh', 'max'))
);
