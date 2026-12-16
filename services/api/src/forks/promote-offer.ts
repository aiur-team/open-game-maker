import type { Transaction } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';
import { buildSwitchFrom } from '@ogm/design-log';

import type { AppDeps } from '../app/types.js';
import { legacyAssetRightsFailure } from '../builds/build-validation.js';
import { appendBuildSwitch, appendTransaction, readTransactions, stableId } from '../design/store.js';

type Gate = {
  offer_id: string;
  game_id: string;
  staging_branch_id: string;
  main_branch_id: string;
  source_from_revision: number;
  source_revision: number;
  source_base_build_id: string | null;
  source_base_git_sha: string | null;
  source_build_id: string;
  source_git_sha: string;
  source_owner: string | null;
  source_repo: string | null;
  source_path: string | null;
  target_revision: number;
  target_build_id: string | null;
  target_git_sha: string | null;
  target_owner: string | null;
  target_repo: string | null;
  target_path: string | null;
  target_owner_id: string;
  target_repo_visibility: string;
  job_id: string | null;
  code_build_id: string | null;
  staging_git_sha: string | null;
  design_transaction_id: string | null;
  code_state: string;
  design_state: string;
  status: 'working' | 'failed' | 'promoting' | 'promoted';
  failure_reason: string | null;
  promoted_git_sha: string | null;
};

type Promotion = {
  gameId: string;
  offerId: string;
  stageRef: string;
  baseSha: string;
  stageSha: string;
  testedSha: string;
  repository: { owner: string; name: string; path: string };
};

type PromoteResult = { ok: true; sha: string } | { ok: false; reason: string };
type View = { status: 'working' | 'failed'; reason?: string } | { status: 'promoted'; sha: string };
type RepositoryGame = {
  github_owner: string | null;
  github_repo: string | null;
  github_path: string | null;
  owner_id: string;
  repo_visibility: string;
};
type SourceGame = RepositoryGame & {
  visibility: string;
  release_state: string;
  published_release_id: string | null;
  forked_from_game_id: string | null;
  delisted_at: string | null;
};

function readGate(sqlite: Sqlite, offerId: string): Gate {
  const gate = sqlite.prepare<[string], Gate>('SELECT * FROM fork_merge_gates WHERE offer_id = ?').get(offerId);
  if (!gate) throw new Error('fork_merge_not_found');
  return gate;
}

function hiddenFrom(sqlite: Sqlite, sourceGameId: string, userId: string): boolean {
  return Boolean(
    sqlite
      .prepare<[string, string], { found: number }>(
        `SELECT 1 AS found FROM game_access access JOIN "user" recipient ON lower(recipient.email) = access.email
     WHERE access.game_id = ? AND recipient.id = ? AND access.access = 'hide'`,
      )
      .get(sourceGameId, userId),
  );
}

function publishedRevision(
  sqlite: Sqlite,
  releaseId: string | null,
  offer: { source_game_id: string; source_branch_id: string; to_rev: number },
  buildId: string,
): boolean {
  return Boolean(
    releaseId &&
    sqlite
      .prepare<[string, string, string, number, string], { present: number }>(
        `SELECT 1 AS present FROM releases release JOIN override_snapshots snapshot ON snapshot.id = release.snapshot_id
       WHERE release.id = ? AND release.game_id = ? AND snapshot.game_id = release.game_id
         AND snapshot.branch_id = ? AND snapshot.head_rev = ? AND snapshot.build_id = ?`,
      )
      .get(releaseId, offer.source_game_id, offer.source_branch_id, offer.to_rev, buildId),
  );
}

function sourceFailure(sqlite: Sqlite, gate: Gate): string | undefined {
  const offer = sqlite
    .prepare<
      [string],
      {
        status: string;
        target_branch_id: string | null;
        merge_plan_id: string | null;
        from_rev: number;
        to_rev: number;
        source_base_build_id: string | null;
        source_base_git_sha: string | null;
        source_build_id: string | null;
        source_git_sha: string | null;
        source_game_id: string;
        source_branch_id: string;
        offered_by: string;
        source_owner: string | null;
        source_repo: string | null;
        source_path: string | null;
      }
    >('SELECT * FROM fork_offers WHERE id = ?')
    .get(gate.offer_id);
  const target = sqlite.prepare<[string], RepositoryGame>('SELECT * FROM games WHERE id = ?').get(gate.game_id);
  const source =
    offer && sqlite.prepare<[string], SourceGame>('SELECT * FROM games WHERE id = ?').get(offer.source_game_id);
  if (
    !offer ||
    offer.status !== 'taken' ||
    offer.target_branch_id !== gate.staging_branch_id ||
    offer.from_rev !== gate.source_from_revision ||
    offer.to_rev !== gate.source_revision ||
    offer.source_base_build_id !== gate.source_base_build_id ||
    offer.source_base_git_sha !== gate.source_base_git_sha ||
    offer.source_build_id !== gate.source_build_id ||
    offer.source_git_sha !== gate.source_git_sha ||
    !source ||
    source.owner_id !== offer.offered_by ||
    source.forked_from_game_id !== gate.game_id ||
    source.delisted_at !== null ||
    offer.source_owner !== gate.source_owner ||
    offer.source_repo !== gate.source_repo ||
    offer.source_path !== gate.source_path ||
    source.github_owner !== gate.source_owner ||
    source.github_repo !== gate.source_repo ||
    source.github_path !== gate.source_path
  )
    return 'source_changed';
  if (!gate.source_base_build_id || !gate.source_base_git_sha || !/^[0-9a-f]{40}$/u.test(gate.source_base_git_sha))
    return 'source_baseline_unavailable';
  if (
    !target ||
    target.github_owner !== gate.target_owner ||
    target.github_repo !== gate.target_repo ||
    target.github_path !== gate.target_path ||
    target.owner_id !== gate.target_owner_id ||
    target.repo_visibility !== gate.target_repo_visibility
  )
    return 'target_changed';
  if (
    target.repo_visibility === 'public' &&
    (source.repo_visibility !== 'public' ||
      source.visibility !== 'listed' ||
      source.release_state !== 'released' ||
      !publishedRevision(sqlite, source.published_release_id, offer, gate.source_build_id))
  )
    return 'private_source_public_target';
  if (
    !gate.target_owner ||
    !gate.target_repo ||
    gate.target_path === null ||
    !gate.source_owner ||
    !gate.source_repo ||
    gate.source_path === null
  )
    return 'repository_unavailable';
  return undefined;
}

function designFailure(sqlite: Sqlite, gate: Gate, offer: { merge_plan_id: string | null }): string | undefined {
  const plan =
    offer.merge_plan_id &&
    sqlite
      .prepare<
        [string],
        { status: string; landed_tx_id: string | null; rolled_back_tx_id: string | null; plan_json: string }
      >('SELECT * FROM merge_plans WHERE id = ?')
      .get(offer.merge_plan_id);
  if (
    !plan ||
    plan.status !== 'landed' ||
    plan.rolled_back_tx_id !== null ||
    plan.landed_tx_id !== gate.design_transaction_id
  )
    return 'design_changed';
  let parsed: { sourceHeadRev?: unknown; sourceBuildId?: unknown };
  try {
    parsed = JSON.parse(plan.plan_json) as typeof parsed;
  } catch {
    return 'design_changed';
  }
  if (parsed.sourceHeadRev !== gate.source_revision || parsed.sourceBuildId !== gate.source_build_id)
    return 'design_changed';
  return undefined;
}

function buildFailure(sqlite: Sqlite, gate: Gate): string | undefined {
  const job =
    gate.job_id &&
    sqlite
      .prepare<[string], { state: string; game_id: string; branch_id: string }>('SELECT * FROM jobs WHERE id = ?')
      .get(gate.job_id);
  const build =
    gate.code_build_id &&
    sqlite
      .prepare<
        [string],
        { game_id: string; branch_id: string; job_id: string | null; git_sha: string; status: string; artifact: string }
      >('SELECT * FROM builds WHERE id = ?')
      .get(gate.code_build_id);
  if (
    !job ||
    job.state !== 'done' ||
    job.game_id !== gate.game_id ||
    job.branch_id !== gate.staging_branch_id ||
    !build ||
    build.job_id !== gate.job_id ||
    build.game_id !== gate.game_id ||
    build.branch_id !== gate.staging_branch_id ||
    build.status !== 'tested' ||
    build.artifact !== 'present' ||
    !/^[0-9a-f]{40}$/u.test(build.git_sha)
  )
    return 'build_changed';
  if (
    !gate.target_git_sha ||
    !/^[0-9a-f]{40}$/u.test(gate.target_git_sha) ||
    !gate.staging_git_sha ||
    !/^[0-9a-f]{40}$/u.test(gate.staging_git_sha)
  )
    return 'revision_unavailable';
  return undefined;
}

function reapplyFailure(sqlite: Sqlite, gate: Gate, stageHead: number): string | undefined {
  const transactions = readTransactions(sqlite, gate.staging_branch_id, 0, Number.MAX_SAFE_INTEGER);
  const switched = transactions[1] && buildSwitchFrom(transactions[1]);
  if (
    transactions.length !== 2 ||
    stageHead !== 2 ||
    transactions[0]?.id !== gate.design_transaction_id ||
    switched?.from !== gate.target_build_id ||
    switched.to !== gate.code_build_id
  )
    return 'staging_changed';
  const report = sqlite
    .prepare<[string, string], { report_json: string }>(
      'SELECT report_json FROM reapply_reports WHERE branch_id = ? AND to_build_id = ?',
    )
    .get(gate.staging_branch_id, gate.code_build_id!);
  try {
    const data = JSON.parse(report?.report_json ?? 'null') as {
      conflicts?: unknown;
      needsChoice?: unknown;
      dropped?: unknown;
    } | null;
    if (
      !data ||
      !Array.isArray(data.conflicts) ||
      !Array.isArray(data.needsChoice) ||
      data.conflicts.length ||
      data.needsChoice.length ||
      (Array.isArray(data.dropped) && data.dropped.length)
    )
      return 'design_conflicts';
  } catch {
    return 'design_conflicts';
  }
  return undefined;
}

function failure(sqlite: Sqlite, gate: Gate): string | undefined {
  const sourceProblem = sourceFailure(sqlite, gate);
  if (sourceProblem) return sourceProblem;
  const offer = sqlite
    .prepare<[string], { source_game_id: string; merge_plan_id: string | null }>(
      'SELECT source_game_id, merge_plan_id FROM fork_offers WHERE id = ?',
    )
    .get(gate.offer_id);
  if (!offer) return 'source_changed';
  const main = sqlite
    .prepare<
      [string],
      { game_id: string; name: string; head_rev: number; latest_build_id: string | null; status: string }
    >('SELECT * FROM branches WHERE id = ?')
    .get(gate.main_branch_id);
  const stage = sqlite
    .prepare<
      [string],
      {
        game_id: string;
        git_ref: string;
        head_rev: number;
        latest_build_id: string | null;
        status: string;
        created_by: string;
        fork_parent_branch_id: string | null;
        fork_parent_rev: number | null;
      }
    >('SELECT * FROM branches WHERE id = ?')
    .get(gate.staging_branch_id);
  if (
    !main ||
    main.game_id !== gate.game_id ||
    main.name !== 'main' ||
    main.status !== 'active' ||
    main.head_rev !== gate.target_revision ||
    main.latest_build_id !== gate.target_build_id
  )
    return 'target_changed';
  if (
    !stage ||
    stage.game_id !== gate.game_id ||
    stage.status !== 'active' ||
    stage.git_ref !== `branch/${gate.staging_branch_id}` ||
    stage.fork_parent_branch_id !== gate.main_branch_id ||
    stage.fork_parent_rev !== gate.target_revision ||
    stage.latest_build_id !== gate.code_build_id
  )
    return 'staging_changed';
  if (
    hiddenFrom(sqlite, offer.source_game_id, gate.target_owner_id) ||
    hiddenFrom(sqlite, offer.source_game_id, stage.created_by)
  )
    return 'source_access_revoked';
  return (
    designFailure(sqlite, gate, offer) ?? buildFailure(sqlite, gate) ?? reapplyFailure(sqlite, gate, stage.head_rev)
  );
}

function claim(deps: AppDeps, offerId: string): Gate {
  const { sqlite } = deps;
  return sqlite
    .transaction(() => {
      const gate = readGate(sqlite, offerId);
      if (gate.status !== 'working' || gate.code_state !== 'succeeded' || gate.design_state !== 'succeeded')
        return gate;
      const other = sqlite
        .prepare<[string, string | null, string | null, string], { offer_id: string }>(
          `SELECT offer_id FROM fork_merge_gates WHERE status = 'promoting' AND offer_id <> ?
       AND ((lower(target_owner) = lower(?) AND lower(target_repo) = lower(?)) OR main_branch_id = ?) LIMIT 1`,
        )
        .get(offerId, gate.target_owner, gate.target_repo, gate.main_branch_id);
      if (other) return gate;
      const build =
        gate.code_build_id &&
        sqlite
          .prepare<[string], { artifact_path: string }>('SELECT artifact_path FROM builds WHERE id = ?')
          .get(gate.code_build_id);
      const reason =
        failure(sqlite, gate) ??
        (build ? legacyAssetRightsFailure(deps, gate.game_id, 'main', build.artifact_path)?.message : 'build_missing');
      if (reason) {
        sqlite
          .prepare(
            "UPDATE fork_merge_gates SET status = 'failed', failure_reason = ?, updated_at = ? WHERE offer_id = ? AND status = 'working'",
          )
          .run(reason, new Date().toISOString(), offerId);
      } else {
        sqlite
          .prepare(
            "UPDATE fork_merge_gates SET status = 'promoting', updated_at = ? WHERE offer_id = ? AND status = 'working'",
          )
          .run(new Date().toISOString(), offerId);
      }
      return readGate(sqlite, offerId);
    })
    .immediate();
}

function finish(sqlite: Sqlite, offerId: string, sha: string): View {
  return sqlite
    .transaction((): View => {
      const gate = readGate(sqlite, offerId);
      if (gate.status === 'promoted') return { status: 'promoted', sha: gate.promoted_git_sha! };
      if (gate.status !== 'promoting' || sha !== gate.staging_git_sha) throw new Error('fork_promotion_changed');
      const problem = failure(sqlite, gate);
      if (problem) throw new Error(`fork_promotion_${problem}`);
      const transactions = readTransactions(sqlite, gate.staging_branch_id, 0, Number.MAX_SAFE_INTEGER);
      const now = new Date();
      sqlite
        .prepare(
          "UPDATE fork_merge_gates SET status = 'promoted', promoted_git_sha = ?, updated_at = ? WHERE offer_id = ? AND status = 'promoting'",
        )
        .run(sha, now.toISOString(), offerId);
      let revision = gate.target_revision;
      let lastId = '';
      for (const source of transactions) {
        const input = {
          gameId: gate.game_id,
          branchId: gate.main_branch_id,
          baseRev: revision,
          leaseToken: 0,
          actor: 'system:fork-merge',
          kind: source.kind,
          label: source.label,
          baseBuildId: source.baseBuildId,
          commands: source.commands,
          patches: source.patches,
          inverse: source.inverse,
        };
        const id = stableId('tx', now);
        const copied: Transaction = buildSwitchFrom(source)
          ? appendBuildSwitch(sqlite, input, gate.code_build_id!, { id, now })
          : appendTransaction(sqlite, input, { id, now });
        revision = copied.rev;
        lastId = copied.id;
      }
      sqlite
        .prepare('UPDATE builds SET branch_id = ? WHERE id = ? AND branch_id = ?')
        .run(gate.main_branch_id, gate.code_build_id, gate.staging_branch_id);
      sqlite
        .prepare("UPDATE branches SET status = 'merged' WHERE id = ? AND status = 'active'")
        .run(gate.staging_branch_id);
      sqlite.prepare('UPDATE fork_merge_gates SET promoted_transaction_id = ? WHERE offer_id = ?').run(lastId, offerId);
      return { status: 'promoted', sha };
    })
    .immediate();
}

export async function promoteOffer(
  deps: AppDeps,
  offerId: string,
  promote: (input: Promotion) => Promise<PromoteResult>,
): Promise<View> {
  const { sqlite } = deps;
  const gate = claim(deps, offerId);
  if (gate.status === 'promoted') return { status: 'promoted', sha: gate.promoted_git_sha! };
  if (gate.status === 'failed') return { status: 'failed', reason: gate.failure_reason ?? 'promotion_failed' };
  if (gate.status !== 'promoting') return { status: 'working' };
  const build = sqlite
    .prepare<[string], { git_sha: string }>('SELECT git_sha FROM builds WHERE id = ?')
    .get(gate.code_build_id!);
  if (!build) throw new Error('fork_promotion_build_changed');
  const result = await promote({
    gameId: gate.game_id,
    offerId,
    stageRef: `branch/${gate.staging_branch_id}`,
    baseSha: gate.target_git_sha!,
    stageSha: gate.staging_git_sha!,
    testedSha: build.git_sha,
    repository: { owner: gate.target_owner!, name: gate.target_repo!, path: gate.target_path! },
  });
  if (!result.ok) {
    sqlite
      .prepare(
        "UPDATE fork_merge_gates SET failure_reason = ?, updated_at = ? WHERE offer_id = ? AND status = 'promoting'",
      )
      .run(result.reason, new Date().toISOString(), offerId);
    const current = readGate(sqlite, offerId);
    if (current.status === 'promoted') return { status: 'promoted', sha: current.promoted_git_sha! };
    return { status: 'working', reason: result.reason };
  }
  return finish(sqlite, offerId, result.sha);
}
