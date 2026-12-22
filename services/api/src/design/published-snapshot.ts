import { EntityOverrideSchema, OverrideEntrySchema, type WorkingSet } from '@ogm/contracts';
import { fold } from '@ogm/design-log';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { currentPublishedBuild, publishedBuilds } from '../artifacts/published.js';
import type { GameRow } from '../games/games.js';
import { releaseFailed } from '../releases/release-check-store.js';
import type { BaseDocSource } from './base-doc.js';

export async function publishedSnapshotWithRelease(
  deps: AppDeps,
  source: BaseDocSource,
  gameId: string,
  buildId: string,
  /** The live release when left out. */
  releaseId?: string,
) {
  const row = deps.sqlite
    .prepare(
      `SELECT r.id AS release_id, s.branch_id, s.head_rev, s.build_id, s.entries_json, s.entity_ops_json, s.sha256 FROM games g JOIN releases r ON r.id = coalesce(?, g.published_release_id) AND r.game_id = g.id JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = g.id AND s.build_id = r.build_id WHERE g.id = ?`,
    )
    .get(releaseId ?? null, gameId) as
    | {
        branch_id: string;
        head_rev: number;
        build_id: string;
        entries_json: string;
        entity_ops_json: string;
        sha256: string;
        release_id: string;
      }
    | undefined;
  if (!row || row.build_id !== buildId) throw new HttpError(404, 'build_not_found');
  try {
    const entries = z.array(OverrideEntrySchema).parse(JSON.parse(row.entries_json));
    const operations = z.array(EntityOverrideSchema).parse(JSON.parse(row.entity_ops_json));
    const workingSet: WorkingSet = {
      gameId,
      branchId: row.branch_id,
      buildId,
      headRev: row.head_rev,
      entries: Object.fromEntries(entries.map((entry) => [entry.key, entry])),
      entityOps: Object.fromEntries(operations.map((entry) => [entry.entityId, entry])),
    };
    const result = fold(await source.load(gameId, buildId), workingSet);
    if (result.sha256 !== row.sha256) throw new Error('snapshot_hash_mismatch');
    return {
      design: { rev: row.head_rev, buildId, doc: result.doc },
      branchId: row.branch_id,
      releaseId: row.release_id,
    };
  } catch {
    throw new HttpError(404, 'build_not_found');
  }
}

/** Only the live version may be opened by its release: an older, failed or unknown one is a 404. */
export function requirePlayableRelease(deps: AppDeps, game: GameRow, buildId: string, releaseId: string): void {
  if (game.publishedReleaseId !== releaseId || releaseFailed(deps, releaseId))
    throw new HttpError(404, 'build_not_found');
  const canFollowRelease =
    deps.config.artifactReleaseGate || (game.visibility === 'listed' && game.releaseState === 'released');
  if (
    currentPublishedBuild(deps, game.id) !== buildId &&
    (!canFollowRelease ||
      !publishedBuilds(deps).some((build) => build.game_id === game.id && build.build_id === buildId))
  )
    throw new HttpError(404, 'build_not_found');
}

export async function publishedSnapshotForPlay(
  deps: AppDeps,
  source: BaseDocSource,
  game: GameRow,
  buildId: string,
  releaseId: string,
) {
  requirePlayableRelease(deps, game, buildId, releaseId);
  const snapshot = await publishedSnapshotWithRelease(deps, source, game.id, buildId);
  if (snapshot.releaseId !== releaseId) throw new HttpError(404, 'build_not_found');
  return snapshot;
}

export async function publishedSnapshot(deps: AppDeps, source: BaseDocSource, gameId: string, buildId: string) {
  return (await publishedSnapshotWithRelease(deps, source, gameId, buildId)).design;
}
