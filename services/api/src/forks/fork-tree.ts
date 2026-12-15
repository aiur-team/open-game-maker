import { schema } from '@ogm/db';
import { authorize, type Actor } from '@ogm/policy';
import { and, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { getGameAccess, hasGameGrant, type GameRow } from '../games/games.js';
import { listReleases, releaseResponse } from '../releases/release-response.js';
import { releaseCheck, releaseFailed } from '../releases/release-check-store.js';
import type { ForkOffer } from './offers.js';
import { canManageForks } from './permissions.js';
import type { ForksResult } from './service.js';

type Fork = ForksResult['forks'][number];

export function canPlayGame(deps: AppDeps, game: GameRow, actor: Actor) {
  return authorize(actor, 'game.play', {
    ownerId: game.ownerId,
    visibility: game.visibility,
    releaseState: game.releaseState,
    granted: hasGameGrant(deps.db, game.id, actor.userId),
    gameAccess: getGameAccess(deps.db, game.id, actor.userId),
  }).ok;
}

export function publishedFork(deps: AppDeps, game: GameRow) {
  if (!game.publishedReleaseId) return undefined;
  const row = deps.db
    .select()
    .from(schema.releases)
    .where(and(eq(schema.releases.id, game.publishedReleaseId), eq(schema.releases.gameId, game.id)))
    .get();
  if (!row || releaseCheck(deps, row.buildId) === 'failed' || releaseFailed(deps, row.id)) return undefined;
  const backfill = deps.db
    .select()
    .from(schema.releaseChangelogBackfills)
    .where(eq(schema.releaseChangelogBackfills.releaseId, row.id))
    .get();
  try {
    return releaseResponse(row, backfill?.changelogJson, game);
  } catch {
    return undefined;
  }
}

/** A taken offer is only merged once its review version has actually landed on main. */
function mergedRelease(deps: AppDeps, gameId: string, forkId: string): { releaseId: string | null } | undefined {
  return deps.sqlite
    .prepare<[string, string], { releaseId: string | null }>(
      `
    SELECT (SELECT r.id FROM override_snapshots snapshot
      JOIN releases r ON r.game_id = main.game_id AND r.snapshot_id = snapshot.id
      WHERE snapshot.game_id = main.game_id AND snapshot.branch_id = main.id AND snapshot.head_rev = landed.rev
      ORDER BY r.seq ASC LIMIT 1) AS releaseId
    FROM fork_offers o
    JOIN merge_plans offered ON offered.id = o.merge_plan_id
      AND offered.status = 'landed' AND offered.rolled_back_tx_id IS NULL
    JOIN design_transactions offered_tx ON offered_tx.id = offered.landed_tx_id
    JOIN merge_plans merged ON merged.game_id = o.target_game_id
      AND merged.source_branch_id = o.target_branch_id
      AND merged.status = 'landed' AND merged.rolled_back_tx_id IS NULL
      AND json_extract(merged.plan_json, '$.sourceHeadRev') = offered_tx.rev
    JOIN branches main ON main.id = merged.target_branch_id AND main.game_id = o.target_game_id AND main.name = 'main'
    JOIN design_transactions landed ON landed.id = merged.landed_tx_id
    JOIN games fork ON fork.id = o.source_game_id
    JOIN releases fork_release ON fork_release.id = fork.published_release_id AND fork_release.game_id = fork.id
    JOIN override_snapshots fork_snapshot ON fork_snapshot.id = fork_release.snapshot_id
      AND fork_snapshot.branch_id = o.source_branch_id
    WHERE o.target_game_id = ? AND o.source_game_id = ? AND o.status = 'taken'
      AND o.from_rev = 1 AND o.to_rev = fork_snapshot.head_rev
      AND json_type(offered.plan_json, '$.conflicts') = 'array'
      AND json_type(merged.plan_json, '$.conflicts') = 'array'
      AND NOT EXISTS (SELECT 1 FROM json_each(offered.plan_json, '$.conflicts') c WHERE COALESCE(json_extract(c.value, '$.resolution'), '') <> 'ours')
      AND NOT EXISTS (SELECT 1 FROM json_each(merged.plan_json, '$.conflicts') c WHERE COALESCE(json_extract(c.value, '$.resolution'), '') <> 'ours')
      AND (main.head_rev = landed.rev OR EXISTS (SELECT 1 FROM override_snapshots s JOIN releases r ON r.snapshot_id = s.id AND r.game_id = main.game_id WHERE s.branch_id = main.id AND s.head_rev = landed.rev))
      AND NOT EXISTS (SELECT 1 FROM games target JOIN releases current ON current.id = target.published_release_id JOIN override_snapshots current_snapshot ON current_snapshot.id = current.snapshot_id WHERE target.id = o.target_game_id AND current_snapshot.head_rev < landed.rev AND EXISTS (SELECT 1 FROM override_snapshots s JOIN releases r ON r.snapshot_id = s.id AND r.game_id = main.game_id WHERE s.branch_id = main.id AND s.head_rev = landed.rev))
      AND NOT EXISTS (SELECT 1 FROM games target JOIN releases current ON current.id = target.published_release_id JOIN override_snapshots current_snapshot ON current_snapshot.id = current.snapshot_id WHERE target.id = o.target_game_id AND current.kind = 'rollback' AND current_snapshot.head_rev < landed.rev)
    LIMIT 1
  `,
    )
    .get(gameId, forkId);
}

function forkDetails(
  deps: AppDeps,
  gameId: string,
  fork: Fork,
  offered: Set<string>,
  actor: Actor,
  canViewLineage: boolean,
  canManage: boolean,
  liveReleaseId: string | null,
) {
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, fork.id)).get()!;
  const canPlay = canPlayGame(deps, game, actor);
  const base =
    canViewLineage && canPlay && game.forkedFromReleaseId
      ? deps.db
          .select()
          .from(schema.releases)
          .where(and(eq(schema.releases.id, game.forkedFromReleaseId), eq(schema.releases.gameId, gameId)))
          .get()
      : undefined;
  const safeBase =
    base && (canManage || (releaseCheck(deps, base.buildId) !== 'failed' && !releaseFailed(deps, base.id)))
      ? base
      : undefined;
  const release = canPlay ? publishedFork(deps, game) : undefined;
  const playable = canPlay && (Boolean(release) || game.ownerId === actor.userId || actor.platformRole === 'admin');
  const notes = release?.kind === 'rollback' ? [] : (release?.changelog.items ?? []);
  const initialOnly = notes.length > 0 && notes.every((note) => note.text === 'Initial game release');
  const features = notes
    .filter((note) => note.text !== 'Initial game release')
    .map((note) => ({ text: note.text, version: release!.version }));
  if (
    !features.length &&
    release &&
    release.kind !== 'rollback' &&
    !initialOnly &&
    !['Updates', 'Initial game release'].includes(release.changelog.summary)
  )
    features.push({ text: release.changelog.summary, version: release.version });
  const merged =
    canViewLineage && playable && release && !offered.has(fork.id) ? mergedRelease(deps, gameId, fork.id) : undefined;
  const mergedRow = merged?.releaseId
    ? deps.db.select().from(schema.releases).where(eq(schema.releases.id, merged.releaseId)).get()
    : undefined;
  const visibleMergedRelease =
    mergedRow &&
    (canManage || (releaseCheck(deps, mergedRow.buildId) !== 'failed' && !releaseFailed(deps, mergedRow.id)))
      ? mergedRow.id
      : null;
  const confirmedMerged = Boolean(
    merged && (canManage || (visibleMergedRelease && visibleMergedRelease === liveReleaseId)),
  );
  const mergedIntoReleaseId = confirmedMerged ? visibleMergedRelease : null;
  return {
    ...fork,
    canPlay: playable,
    publiclyVisible:
      game.visibility === 'listed' && game.releaseState === 'released' && game.delistedAt === null && Boolean(release),
    baseReleaseId: safeBase?.id ?? null,
    baseVersion: safeBase?.version ?? null,
    versionsAhead: release?.seq === 1 && (initialOnly || features.length > 0) ? (initialOnly ? 0 : 1) : null,
    features,
    featuresComplete: release?.seq === 1 && release.kind !== 'rollback',
    status: offered.has(fork.id) ? 'offered' : confirmedMerged ? 'merged' : 'open',
    mergedIntoReleaseId,
  };
}

export function forkTree(deps: AppDeps, gameId: string, actor: Actor, forks: Fork[], offers: ForkOffer[]) {
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get()!;
  const canManage = canManageForks(game, actor);
  const canPlay = canPlayGame(deps, game, actor);
  const offered = new Set(offers.map((offer) => offer.from.id));
  const detailed = forks.map((fork) =>
    forkDetails(deps, gameId, fork, offered, actor, canPlay, canManage, game.publishedReleaseId),
  );
  const visibleReleases = new Set(detailed.flatMap((fork) => [fork.baseReleaseId, fork.mergedIntoReleaseId]));
  const current = canPlay ? publishedFork(deps, game) : undefined;
  const history = listReleases(deps, gameId)
    .reverse()
    .filter((release) => canManage || (canPlay && (release.id === current?.id || visibleReleases.has(release.id))))
    .map((release) => ({
      id: release.id,
      version: release.version,
      live: release.id === game.publishedReleaseId,
      ...(canManage || release.id === current?.id ? { summary: release.changelog.summary } : {}),
    }));
  const publicLiveReleaseId =
    game.visibility === 'listed' && game.releaseState === 'released' && game.delistedAt === null
      ? (current?.id ?? null)
      : null;
  return { gameTitle: game.title, canManageForks: canManage, publicLiveReleaseId, history, forks: detailed };
}
