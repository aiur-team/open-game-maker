import type { DesignDoc, MergeConflict, MergePlan, SavedClash } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';
import { apply, applyResolutions, docDelta, externalSideDelta, planMerge } from '@ogm/design-log';

import type { BaseDocSource } from '../design/base-doc.js';
import { snapshotAt } from '../design/snapshot.js';
import { resolveBranch, stableId } from '../design/store.js';
import { InvalidBranchPair, manifestFor } from './merge.js';
import {
  UnsafeOfferDelta,
  assertOfferTargetSafe,
  finalizeOfferPlan,
  offerSideDelta,
  offerTargetDelta,
} from './offer-delta.js';

/** Prepare against the captured target without creating a branch or persisting a plan. */
export async function prepareOfferMergePlan(
  sqlite: Sqlite,
  source: BaseDocSource,
  input: {
    gameId: string;
    targetBranchId: string;
    sourceGameId: string;
    sourceBranchId: string;
    fromRev: number;
    toRev: number;
    sourceBuildId: string;
    sourceBaseBuildId: string | null;
  },
  options: { id?: string; now?: Date } = {},
): Promise<MergePlan> {
  const sourceBranch = resolveBranch(sqlite, input.sourceGameId, input.sourceBranchId);
  const targetBranch = resolveBranch(sqlite, input.gameId, input.targetBranchId);
  const baseRev = input.fromRev - 1;
  const [base, end, { doc: targetDoc }, targetManifest] = await Promise.all([
    snapshotAt(sqlite, source, sourceBranch.id, baseRev),
    snapshotAt(sqlite, source, sourceBranch.id, input.toRev),
    snapshotAt(sqlite, source, targetBranch.id),
    manifestFor(source, targetBranch),
  ]);
  if (base.buildId !== input.sourceBaseBuildId || end.buildId !== input.sourceBuildId) throw new InvalidBranchPair();
  const ours = offerSideDelta(sqlite, base.doc, end.doc, {
    branchId: sourceBranch.id,
    fromRev: input.fromRev,
    toRev: input.toRev,
    buildId: input.sourceBuildId,
  });
  assertOfferTargetSafe(targetDoc, ours);
  const now = options.now ?? new Date();
  const deletions: MergeConflict[] = [];
  for (const [path, change] of Object.entries(ours)) {
    const parts = path.slice(1).split('/');
    if (change !== 'deleted' || parts.length !== 2 || parts[0] !== 'entities') continue;
    const entityId = parts[1]!.replaceAll('~1', '/').replaceAll('~0', '~');
    const entity = Object.hasOwn(targetDoc.entities, entityId) ? targetDoc.entities[entityId] : undefined;
    if (entity) {
      deletions.push({
        id: stableId('conflict', now),
        path,
        entityId,
        kind: 'delete_vs_edit',
        ours: 'deleted',
        theirs: { path, before: null, after: entity, txId: 'tx_00000000000000000000000000' },
      });
    }
    delete ours[path];
  }
  const theirs = offerTargetDelta(targetDoc, ours);
  const merge = planMerge({
    baseDoc: base.doc,
    ours,
    theirs,
    oursManifest: targetManifest,
    theirsManifest: targetManifest,
  });
  merge.conflicts.push(...deletions);
  merge.conflicts.sort((left, right) => left.path.localeCompare(right.path));
  finalizeOfferPlan(merge);
  return {
    id: options.id ?? stableId('merge', now),
    gameId: input.gameId,
    sourceBranchId: sourceBranch.id,
    sourceGameId: input.sourceGameId,
    sourceHeadRev: input.toRev,
    sourceBuildId: input.sourceBuildId,
    targetBranchId: targetBranch.id,
    baseRev,
    auto: merge.auto,
    conflicts: merge.conflicts,
    code: 'clean',
    status: merge.conflicts.length > 0 ? 'resolving' : 'planned',
  };
}

const SCENERY = /^scenery\.(?:settings|lighting|terrain|backdrop)$/u;

/** A repository holds scenery as the studio wrote it, not as values: those are compared with how the copy started. */
function withScenery(base: DesignDoc, start: DesignDoc): DesignDoc {
  const globals = Object.entries(start.globals).filter(([key]) => SCENERY.test(key));
  const entities = Object.entries(start.entities).filter(([, { prefab }]) => prefab.startsWith('scenery:'));
  return {
    ...base,
    globals: { ...Object.fromEntries(globals), ...base.globals },
    entities: { ...Object.fromEntries(entities), ...base.entities },
  };
}

const SIDE = { changed: 'Changed', deleted: 'Deleted' } as const;

export function savedConflict(saved: SavedClash, now: Date): MergeConflict {
  const path = `/saved/${saved.kind}/${saved.id}`;
  const side = (change: keyof typeof SIDE) => {
    return { path, before: null, after: SIDE[change], txId: 'tx_00000000000000000000000000' };
  };
  const sides = { ours: side(saved.offered), theirs: side(saved.here) };
  return { id: stableId('conflict', now), path, kind: 'both_changed', saved, ...sides };
}

/**
 * Plans an offer that is a commit: compared by the last design that both games have, so that only what both changed
 * since then is asked, and nothing that the original's owner decided about an earlier offer.
 */
export async function prepareTakenPlan(
  sqlite: Sqlite,
  source: BaseDocSource,
  input: {
    gameId: string;
    targetBranchId: string;
    sourceGameId: string;
    sourceBranchId: string;
    toRev: number;
    sourceBuildId: string;
    offeredCommit: string;
    /** The design of the last commit that both have. */
    base: DesignDoc;
    saved: SavedClash[];
    /** The copy: its first design holds the scenery that both started with. */
    startGameId: string;
    /** What is offered, when it isn't the source version's design at `toRev`. */
    end?: DesignDoc;
  },
  now: Date,
): Promise<MergePlan> {
  const sourceBranch = resolveBranch(sqlite, input.sourceGameId, input.sourceBranchId);
  const targetBranch = resolveBranch(sqlite, input.gameId, input.targetBranchId);
  const [start, end, { doc: target }, manifest] = await Promise.all([
    snapshotAt(sqlite, source, resolveBranch(sqlite, input.startGameId, 'main').id, 0),
    input.end ? { doc: input.end } : snapshotAt(sqlite, source, sourceBranch.id, input.toRev),
    snapshotAt(sqlite, source, targetBranch.id),
    manifestFor(source, targetBranch),
  ]);
  const baseDoc = withScenery(input.base, start.doc);
  const ours = docDelta(baseDoc, end.doc);
  const theirs = externalSideDelta(baseDoc, target, ours);
  const merge = planMerge({ baseDoc, ours, theirs, oursManifest: manifest, theirsManifest: manifest });
  finalizeOfferPlan(merge);
  try {
    const all = merge.conflicts.map((conflict) => ({ ...conflict, resolution: 'ours' as const }));
    apply(target, applyResolutions({ auto: merge.auto, conflicts: all }, []));
  } catch {
    throw new UnsafeOfferDelta();
  }
  const conflicts = [...merge.conflicts, ...input.saved.map((saved) => savedConflict(saved, now))];
  return {
    id: stableId('merge', now),
    ...{ gameId: input.gameId, sourceBranchId: sourceBranch.id, sourceGameId: input.sourceGameId },
    ...{ sourceHeadRev: input.toRev, sourceBuildId: input.sourceBuildId, offeredCommit: input.offeredCommit },
    ...{ targetBranchId: targetBranch.id, baseRev: 0, auto: merge.auto, conflicts, code: 'clean' as const },
    status: conflicts.length > 0 ? 'resolving' : 'planned',
  };
}
