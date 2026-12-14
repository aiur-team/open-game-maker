import type { DesignDoc, MergeConflict, MergePlan, Patch } from '@ogm/contracts/browser';
import { apply } from '@ogm/design-log/browser';

export type ConflictResolution = NonNullable<MergeConflict['resolution']>;
export type ResolutionMap = Record<string, ConflictResolution>;
export type ResolutionAction =
  { type: 'set'; conflictId: string; resolution: ConflictResolution } | { type: 'replace'; resolutions: ResolutionMap };

export function reduceResolutions(state: ResolutionMap, action: ResolutionAction): ResolutionMap {
  if (action.type === 'replace') return action.resolutions;
  return { ...state, [action.conflictId]: action.resolution };
}

export function initialResolutions(conflicts: readonly MergeConflict[]): ResolutionMap {
  return Object.fromEntries(
    conflicts.flatMap(({ id, resolution }) => (resolution === undefined ? [] : [[id, resolution]])),
  );
}

export function allMine(conflicts: readonly MergeConflict[]): ResolutionMap {
  return Object.fromEntries(conflicts.map(({ id }) => [id, 'ours' as const]));
}

export function canPreview(plan: MergePlan, resolutions: ResolutionMap): boolean {
  return (
    (plan.status === 'planned' || plan.status === 'resolving') &&
    plan.conflicts.every(({ id, resolution }) => resolutions[id] !== undefined || resolution !== undefined)
  );
}

export function canLand(plan: MergePlan): boolean {
  return plan.status === 'previewing' && plan.previewBuildId !== undefined;
}

export function allowsBoth(conflict: MergeConflict): boolean {
  return conflict.kind === 'delete_vs_edit';
}

/** Whether the plan's source version is another game's: a change a variant offered back to this one. */
export function isOffer(plan: MergePlan, gameId: string): boolean {
  return plan.sourceGameId !== undefined && plan.sourceGameId !== gameId;
}

function pointerPath(pointer: string): Patch['path'] {
  return pointer
    .slice(1)
    .split('/')
    .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
}

/**
 * This game's doc with an offered change on it: the offer's side of the conflict cards, since the variant's own
 * build cannot play inside this game. A write that no longer fits the doc is left out.
 */
export function withOffer(doc: DesignDoc, plan: Pick<MergePlan, 'auto' | 'conflicts'>): DesignDoc {
  const patches: Patch[] = [
    ...plan.auto,
    ...plan.conflicts.flatMap((conflict): Patch[] => {
      const path = pointerPath(conflict.path);
      if (conflict.ours === 'deleted' || conflict.ours === 'removed_by_build') return [{ op: 'remove', path }];
      return conflict.ours.after === undefined
        ? [{ op: 'remove', path }]
        : [{ op: 'add', path, value: structuredClone(conflict.ours.after) }];
    }),
  ];
  return patches.reduce((current, patch) => {
    try {
      return apply(current, [patch]);
    } catch {
      return current;
    }
  }, doc);
}
