import type { MergePlan } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';

export { promoteOffer } from './promote-offer.js';

export class ForkMergePending extends Error {
  constructor() {
    super('fork merge has not been promoted');
    this.name = 'ForkMergePending';
  }
}

export class ForkPromotionInProgress extends Error {
  constructor() {
    super('fork promotion is in progress');
    this.name = 'ForkPromotionInProgress';
  }
}

/** A completed fork build waits on disk until its design merge has landed. */
export function forkBuildPublishState(sqlite: Sqlite, jobId: string): 'ready' | 'waiting' | 'failed' {
  const gate = sqlite
    .prepare<
      [string],
      {
        status: string;
        design_state: string;
        game_id: string;
        staging_branch_id: string;
        job_game: string;
        job_branch: string;
      }
    >(
      `SELECT gate.status, gate.design_state, gate.game_id, gate.staging_branch_id,
              job.game_id AS job_game, job.branch_id AS job_branch
       FROM fork_merge_gates gate JOIN jobs job ON job.id = gate.job_id WHERE gate.job_id = ?`,
    )
    .get(jobId);
  if (!gate) return 'ready';
  if (
    gate.status === 'failed' ||
    gate.design_state === 'failed' ||
    gate.game_id !== gate.job_game ||
    gate.staging_branch_id !== gate.job_branch
  )
    return 'failed';
  return gate.status === 'working' && gate.design_state === 'succeeded' ? 'ready' : 'waiting';
}

export function assertBranchNotPromoting(sqlite: Sqlite, gameId: string, branchId: string): void {
  const found = sqlite
    .prepare<[string, string, string], { offer_id: string }>(
      `SELECT offer_id FROM fork_merge_gates
       WHERE game_id = ? AND status = 'promoting' AND (main_branch_id = ? OR staging_branch_id = ?) LIMIT 1`,
    )
    .get(gameId, branchId, branchId);
  if (found) throw new ForkPromotionInProgress();
}

export function assertBuildNotStagedForMain(sqlite: Sqlite, gameId: string, branchName: string, buildId: string): void {
  if (branchName !== 'main') return;
  const found = sqlite
    .prepare<[string, string], { offer_id: string }>(
      `SELECT gate.offer_id FROM fork_merge_gates gate JOIN builds build
         ON build.branch_id = gate.staging_branch_id OR build.job_id = gate.job_id
       WHERE gate.game_id = ? AND build.id = ? AND gate.status <> 'promoted' LIMIT 1`,
    )
    .get(gameId, buildId);
  if (found) throw new ForkMergePending();
}

type DesignGate = {
  offer_id: string;
  status: 'working' | 'failed' | 'promoting' | 'promoted';
  staging_branch_id: string;
  source_revision: number;
  source_build_id: string;
  source_git_sha: string;
  offered_revision: number;
  offered_build_id: string | null;
  offered_git_sha: string | null;
};

function designGate(sqlite: Sqlite, plan: MergePlan): DesignGate | undefined {
  return sqlite
    .prepare<[string, string], DesignGate>(
      `SELECT gate.offer_id, gate.status, gate.staging_branch_id, gate.source_revision, gate.source_build_id,
              gate.source_git_sha, offer.to_rev AS offered_revision, offer.source_build_id AS offered_build_id,
              offer.source_git_sha AS offered_git_sha
       FROM fork_merge_gates gate JOIN fork_offers offer ON offer.id = gate.offer_id
       WHERE offer.target_game_id = ? AND offer.merge_plan_id = ? AND offer.status = 'taken'`,
    )
    .get(plan.gameId, plan.id);
}

export function finishOfferDesign(
  sqlite: Sqlite,
  plan: MergePlan,
  transactionId: string,
  now: Date,
  supported: boolean,
): void {
  const gate = designGate(sqlite, plan);
  if (!gate || gate.status !== 'working') return;
  const pinned =
    supported &&
    gate.staging_branch_id === plan.targetBranchId &&
    gate.source_revision === plan.sourceHeadRev &&
    gate.source_revision === gate.offered_revision &&
    gate.source_build_id === plan.sourceBuildId &&
    gate.source_build_id === gate.offered_build_id &&
    gate.source_git_sha === gate.offered_git_sha;
  sqlite
    .prepare(
      `UPDATE fork_merge_gates
       SET design_state = ?, design_transaction_id = ?, status = ?, failure_reason = ?, updated_at = ?
       WHERE offer_id = ? AND status = 'working'`,
    )
    .run(
      pinned ? 'succeeded' : 'failed',
      pinned ? transactionId : null,
      pinned ? 'working' : 'failed',
      pinned ? null : supported ? 'design_revision_changed' : 'design_reapply_unsupported',
      now.toISOString(),
      gate.offer_id,
    );
}

export function failOfferDesign(sqlite: Sqlite, plan: MergePlan, reason: string, now = new Date()): void {
  const gate = designGate(sqlite, plan);
  if (!gate || gate.status !== 'working') return;
  sqlite
    .prepare(
      `UPDATE fork_merge_gates
       SET design_state = 'failed', status = 'failed', failure_reason = ?, updated_at = ?
       WHERE offer_id = ? AND status = 'working'`,
    )
    .run(reason, now.toISOString(), gate.offer_id);
}

export function finishOfferCode(
  sqlite: Sqlite,
  jobId: string,
  terminal: 'done' | 'failed' | 'cancelled',
  now: Date,
): void {
  const gate = sqlite
    .prepare<
      [string],
      {
        offer_id: string;
        game_id: string;
        staging_branch_id: string;
        source_revision: number;
        source_build_id: string;
        source_git_sha: string;
        to_rev: number;
        offered_build_id: string | null;
        offered_git_sha: string | null;
        job_game_id: string;
        job_branch_id: string;
        latest_build_id: string | null;
      }
    >(
      `SELECT gate.offer_id, gate.game_id, gate.staging_branch_id, gate.source_revision, gate.source_build_id,
              gate.source_git_sha, offer.to_rev, offer.source_build_id AS offered_build_id,
              offer.source_git_sha AS offered_git_sha, job.game_id AS job_game_id, job.branch_id AS job_branch_id,
              branch.latest_build_id
       FROM fork_merge_gates gate
       JOIN fork_offers offer ON offer.id = gate.offer_id
       JOIN jobs job ON job.id = gate.job_id
       JOIN branches branch ON branch.id = gate.staging_branch_id AND branch.game_id = gate.game_id
       WHERE gate.job_id = ? AND gate.status = 'working' AND gate.code_state = 'pending'`,
    )
    .get(jobId);
  if (!gate) return;
  const pinned =
    gate.source_revision === gate.to_rev &&
    gate.source_build_id === gate.offered_build_id &&
    gate.source_git_sha === gate.offered_git_sha &&
    gate.job_game_id === gate.game_id &&
    gate.job_branch_id === gate.staging_branch_id;
  const build = gate.latest_build_id
    ? sqlite
        .prepare<[string, string, string, string], { id: string; git_sha: string }>(
          `SELECT id, git_sha FROM builds
           WHERE id = ? AND job_id = ? AND game_id = ? AND branch_id = ?
             AND status = 'tested' AND artifact = 'present'`,
        )
        .get(gate.latest_build_id, jobId, gate.game_id, gate.staging_branch_id)
    : undefined;
  const succeeded = terminal === 'done' && pinned && build && /^[0-9a-f]{40}$/u.test(build.git_sha);
  const reason = !pinned
    ? 'build_revision_changed'
    : terminal === 'cancelled'
      ? 'build_cancelled'
      : terminal === 'failed'
        ? 'build_failed'
        : 'build_missing';
  sqlite
    .prepare(
      `UPDATE fork_merge_gates
       SET code_state = ?, code_build_id = ?, staging_git_sha = ?, status = ?, failure_reason = ?, updated_at = ?
       WHERE offer_id = ? AND status = 'working' AND code_state = 'pending'`,
    )
    .run(
      succeeded ? 'succeeded' : 'failed',
      succeeded ? build.id : null,
      succeeded ? build.git_sha : null,
      succeeded ? 'working' : 'failed',
      succeeded ? null : reason,
      now.toISOString(),
      gate.offer_id,
    );
}
