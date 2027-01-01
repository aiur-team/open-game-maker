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

/**
 * The choices of a merge for the same merge started again. A side counts only while both still have what was chosen
 * from; a value that somebody typed stays theirs.
 */
export function keptResolutions(
  before: readonly MergeConflict[],
  chosen: ResolutionMap,
  now: readonly MergeConflict[],
): ResolutionMap {
  const sides = ({ ours, theirs, saved }: MergeConflict) =>
    JSON.stringify([sideValue(ours), sideValue(theirs), saved?.seen]);
  return Object.fromEntries(
    now.flatMap((conflict) => {
      const was = before.find(({ path }) => path === conflict.path);
      const resolution = was && chosen[was.id];
      const stays = resolution && (typeof resolution === 'object' || sides(was) === sides(conflict));
      return stays ? [[conflict.id, resolution]] : [];
    }),
  );
}

export function allMine(conflicts: readonly MergeConflict[]): ResolutionMap {
  return Object.fromEntries(conflicts.map(({ id }) => [id, 'theirs' as const]));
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

/** The value that a side has, as the choice shows it. */
export function sideValue(side: MergeConflict['ours']): unknown {
  return typeof side === 'object' ? side.after : side;
}

export function displayValue(value: unknown): string {
  if (typeof value === 'string') return value;
  const encoded = JSON.stringify(value);
  return encoded === undefined ? String(value) : encoded;
}

export function scalarValue(value: unknown): string | number | boolean | null | undefined {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value)
    ? (value as string | number | boolean | null)
    : undefined;
}

/** What was typed, as the kind of value that `example` is. */
export function parseScalar(value: string, example: string | number | boolean | null | undefined): unknown {
  if (typeof example === 'string') return value;
  if (typeof example === 'number') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : value;
  }
  if (typeof example === 'boolean') return value.trim().toLocaleLowerCase() === 'true';
  if (example === null) {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return value;
    }
  }
  return value;
}

/** `/entities/door/props/firstArena` reads "First arena". */
export function conflictName({ controlId, path, saved }: Pick<MergeConflict, 'controlId' | 'path' | 'saved'>): string {
  if (saved) return `${saved.kind[0]!.toUpperCase()}${saved.kind.slice(1)} ${saved.name}`;
  const words = (controlId ?? pointerPath(path).at(-1) ?? path)
    .toString()
    .replace(/[-_.]+/gu, ' ')
    .replace(/([a-z\d])([A-Z])/gu, (_, before: string, after: string) => `${before} ${after.toLowerCase()}`)
    .trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : path;
}

export function allowsBoth(conflict: MergeConflict): boolean {
  return conflict.kind === 'delete_vs_edit';
}

/** Whether the plan's source version is another game's: a change a fork offered back to this one. */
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
 * This game's doc with an offered change on it: the offer's side of the conflict cards, since the fork's own
 * build cannot play inside this game. A write that no longer fits the doc is left out.
 */
export function withOffer(doc: DesignDoc, plan: Pick<MergePlan, 'auto' | 'conflicts'>): DesignDoc {
  const patches: Patch[] = [
    ...plan.auto,
    ...plan.conflicts.flatMap((conflict): Patch[] => {
      if (conflict.saved) return [];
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
