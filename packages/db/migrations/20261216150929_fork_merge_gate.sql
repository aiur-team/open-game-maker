CREATE TABLE `fork_merge_gates` (
	`offer_id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`staging_branch_id` text NOT NULL,
	`main_branch_id` text NOT NULL,
	`source_from_revision` integer NOT NULL,
	`source_revision` integer NOT NULL,
	`source_base_build_id` text,
	`source_base_git_sha` text,
	`source_build_id` text NOT NULL,
	`source_git_sha` text NOT NULL,
	`source_owner` text,
	`source_repo` text,
	`source_path` text,
	`target_revision` integer NOT NULL,
	`target_build_id` text,
	`target_git_sha` text,
	`target_owner` text,
	`target_repo` text,
	`target_path` text,
	`target_owner_id` text NOT NULL,
	`target_repo_visibility` text NOT NULL,
	`job_id` text,
	`code_build_id` text,
	`staging_git_sha` text,
	`design_transaction_id` text,
	`code_state` text DEFAULT 'pending' NOT NULL,
	`design_state` text DEFAULT 'pending' NOT NULL,
	`status` text DEFAULT 'working' NOT NULL,
	`failure_reason` text,
	`promoted_git_sha` text,
	`promoted_transaction_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`offer_id`) REFERENCES `fork_offers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`staging_branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`main_branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "fork_merge_gates_source_revision" CHECK("fork_merge_gates"."source_revision" > 0),
	CONSTRAINT "fork_merge_gates_target_revision" CHECK("fork_merge_gates"."target_revision" >= 0),
	CONSTRAINT "fork_merge_gates_code_state" CHECK("fork_merge_gates"."code_state" IN ('pending', 'succeeded', 'failed')),
	CONSTRAINT "fork_merge_gates_design_state" CHECK("fork_merge_gates"."design_state" IN ('pending', 'succeeded', 'failed')),
	CONSTRAINT "fork_merge_gates_status" CHECK("fork_merge_gates"."status" IN ('working', 'failed', 'promoting', 'promoted')),
	CONSTRAINT "fork_merge_gates_distinct_branches" CHECK("fork_merge_gates"."staging_branch_id" <> "fork_merge_gates"."main_branch_id")
);
--> statement-breakpoint
CREATE INDEX `fork_merge_gates_game_status` ON `fork_merge_gates` (`game_id`,`status`);
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_game_update
BEFORE UPDATE OF github_owner, github_repo, github_path, repo_visibility, visibility, release_state, published_release_id, owner_id, forked_from_game_id, delisted_at ON games
WHEN EXISTS (
  SELECT 1 FROM fork_merge_gates gate JOIN fork_offers offer ON offer.id = gate.offer_id
  WHERE gate.status = 'promoting' AND (gate.game_id = OLD.id OR offer.source_game_id = OLD.id)
)
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_game_delete BEFORE DELETE ON games
WHEN EXISTS (
  SELECT 1 FROM fork_merge_gates gate JOIN fork_offers offer ON offer.id = gate.offer_id
  WHERE gate.status = 'promoting' AND (gate.game_id = OLD.id OR offer.source_game_id = OLD.id)
)
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_access_insert BEFORE INSERT ON game_access
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate JOIN fork_offers offer ON offer.id = gate.offer_id
  WHERE gate.status = 'promoting' AND offer.source_game_id = NEW.game_id)
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_access_update BEFORE UPDATE ON game_access
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate JOIN fork_offers offer ON offer.id = gate.offer_id
  WHERE gate.status = 'promoting' AND offer.source_game_id IN (OLD.game_id, NEW.game_id))
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_access_delete BEFORE DELETE ON game_access
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate JOIN fork_offers offer ON offer.id = gate.offer_id
  WHERE gate.status = 'promoting' AND offer.source_game_id = OLD.game_id)
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_recipient_email BEFORE UPDATE OF email ON "user"
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate JOIN branches stage ON stage.id = gate.staging_branch_id
  WHERE gate.status = 'promoting' AND OLD.id IN (gate.target_owner_id, stage.created_by))
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_recipient_delete BEFORE DELETE ON "user"
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate JOIN branches stage ON stage.id = gate.staging_branch_id
  WHERE gate.status = 'promoting' AND OLD.id IN (gate.target_owner_id, stage.created_by))
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_release_update BEFORE UPDATE ON releases
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate JOIN fork_offers offer ON offer.id = gate.offer_id
  WHERE gate.status = 'promoting' AND offer.source_game_id IN (OLD.game_id, NEW.game_id))
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_release_delete BEFORE DELETE ON releases
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate JOIN fork_offers offer ON offer.id = gate.offer_id
  WHERE gate.status = 'promoting' AND offer.source_game_id = OLD.game_id)
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_snapshot_update BEFORE UPDATE ON override_snapshots
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate JOIN fork_offers offer ON offer.id = gate.offer_id
  WHERE gate.status = 'promoting' AND offer.source_game_id IN (OLD.game_id, NEW.game_id))
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_snapshot_delete BEFORE DELETE ON override_snapshots
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate JOIN fork_offers offer ON offer.id = gate.offer_id
  WHERE gate.status = 'promoting' AND offer.source_game_id = OLD.game_id)
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_branch_update
BEFORE UPDATE OF git_ref, head_rev, latest_build_id, status, fork_parent_branch_id, fork_parent_rev, fork_git_sha ON branches
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate WHERE gate.status = 'promoting'
  AND (gate.main_branch_id = OLD.id OR gate.staging_branch_id = OLD.id))
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_branch_delete BEFORE DELETE ON branches
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate WHERE gate.status = 'promoting'
  AND (gate.main_branch_id = OLD.id OR gate.staging_branch_id = OLD.id))
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_offer_update BEFORE UPDATE ON fork_offers
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate WHERE gate.status = 'promoting' AND gate.offer_id = OLD.id)
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_offer_delete BEFORE DELETE ON fork_offers
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate WHERE gate.status = 'promoting' AND gate.offer_id = OLD.id)
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_plan_update BEFORE UPDATE ON merge_plans
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate JOIN fork_offers offer ON offer.id = gate.offer_id
  WHERE gate.status = 'promoting' AND offer.merge_plan_id = OLD.id)
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_plan_delete BEFORE DELETE ON merge_plans
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate JOIN fork_offers offer ON offer.id = gate.offer_id
  WHERE gate.status = 'promoting' AND offer.merge_plan_id = OLD.id)
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_build_update BEFORE UPDATE ON builds
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate WHERE gate.status = 'promoting'
  AND OLD.id IN (gate.source_base_build_id, gate.source_build_id, gate.target_build_id, gate.code_build_id))
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
--> statement-breakpoint
CREATE TRIGGER fork_merge_fence_build_delete BEFORE DELETE ON builds
WHEN EXISTS (SELECT 1 FROM fork_merge_gates gate WHERE gate.status = 'promoting'
  AND OLD.id IN (gate.source_base_build_id, gate.source_build_id, gate.target_build_id, gate.code_build_id))
BEGIN SELECT RAISE(ABORT, 'fork_promotion_in_progress'); END;
