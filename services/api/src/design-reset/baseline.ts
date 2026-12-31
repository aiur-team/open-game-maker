import type { DesignDoc, WorkingSet } from '@ogm/contracts';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import type { BaseDocSource } from '../design/base-doc.js';
import { publishedSnapshotWithRelease } from '../design/published-snapshot.js';
import type { resolveBranch } from '../design/store.js';
import type { GameRow } from '../games/games.js';

/** A build's design with the things the creator placed on it: what a value goes back to on Reset. */
export function withPlaced(base: DesignDoc, { entityOps }: WorkingSet): DesignDoc {
  const doc = structuredClone(base);
  for (const operation of Object.values(entityOps)) {
    if (operation.kind !== 'create' || base.entities[operation.entityId]) continue;
    doc.entities[operation.entityId] = {
      id: operation.entityId,
      prefab: operation.prefab,
      level: operation.parent,
      origin: 'creator',
      props: structuredClone(operation.props),
    };
  }
  return doc;
}

/**
 * The version players have. Its design is given only when it is of the build that is open in the editor: a later build
 * already has the values of an earlier version as its own.
 */
export async function liveVersion(
  deps: AppDeps,
  source: BaseDocSource,
  game: GameRow,
  { name, latestBuildId }: ReturnType<typeof resolveBranch>,
) {
  if (name !== 'main' || !game.publishedReleaseId || !latestBuildId) return { released: false, live: null };
  try {
    const { releaseId, version, design, keys } = await publishedSnapshotWithRelease(
      deps,
      source,
      game.id,
      latestBuildId,
      game.publishedReleaseId,
    );
    return { released: true, live: { releaseId, version, doc: design.doc, keys } };
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    return { released: true, live: null };
  }
}
