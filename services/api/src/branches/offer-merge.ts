import type { MergeConflict, MergePlan } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';
import { planMerge } from '@ogm/design-log';

import type { BaseDocSource } from '../design/base-doc.js';
import { snapshotAt } from '../design/snapshot.js';
import { resolveBranch, stableId } from '../design/store.js';
import { InvalidBranchPair, manifestFor } from './merge.js';
import { assertOfferTargetSafe, finalizeOfferPlan, offerSideDelta, offerTargetDelta } from './offer-delta.js';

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
    baseBuildId: input.sourceBaseBuildId,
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
