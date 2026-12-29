import { PlaySnapshotIdSchema } from '@ogm/contracts';

import type { AppDeps } from '../app/types.js';
import { requirePlayableRelease } from '../design/published-snapshot.js';
import type { GameRow } from '../games/games.js';
import { publishedDesign } from '../published-design/store.js';
import { capturedSnapshotDesign, isPlayableSnapshotBuild } from '../snapshots/playable-build.js';

/** The live release and its stored design, or undefined when `buildId` is not what players get now. */
export function liveDesign(deps: AppDeps, game: GameRow, buildId: string) {
  const releaseId = game.publishedReleaseId;
  if (!releaseId) return undefined;
  try {
    requirePlayableRelease(deps, game, buildId, releaseId);
  } catch {
    return undefined;
  }
  const stored = publishedDesign(deps, game.id, releaseId, buildId);
  if (!stored) return undefined;
  const design = JSON.parse(stored) as { rev: number; buildId: string; doc: unknown; wasmRuntime?: unknown };
  return { releaseId, design };
}

/**
 * The design a kept moment plays with, for a moment of the live version that players could see. Prod opens no other: not
 * an editor's private one, and not one of a version that is no longer live, checked or listed. The caller has already
 * checked that the person may play the game.
 */
export function momentDesign(deps: AppDeps, game: GameRow, snapshotId: string, buildId: string) {
  if (!PlaySnapshotIdSchema.safeParse(snapshotId).success) return undefined;
  const live = liveDesign(deps, game, buildId);
  const captured = capturedSnapshotDesign(deps, game.id, buildId, snapshotId);
  if (!live || !captured?.design || captured.design.private || captured.releaseId !== live.releaseId) return undefined;
  if (!isPlayableSnapshotBuild(deps, game.id, buildId, snapshotId)) return undefined;
  const { rev, doc } = captured.design;
  const { wasmRuntime } = live.design;
  /* The app then fetches the build's files as for any published version; prod has no frame pass to give. */
  return { rev, buildId, doc, wasmRuntime, snapshotPublic: true, loadsAsPublished: true };
}
