import type { SceneConflict, SceneRevision } from '@ogm/contracts';

import { canonical } from './canonical.js';

export type Units = Map<string, unknown>;

export function isAgent(author: string): boolean {
  return author.startsWith('agent:');
}

export function unlocked(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || !('lockedBy' in value)) return value;
  const rest = { ...(value as Record<string, unknown>) };
  delete rest.lockedBy;
  return rest;
}

export function locked(value: unknown, lock: boolean): unknown {
  if (value === undefined || typeof value !== 'object' || value === null) return value;
  return lock ? { ...(value as object), lockedBy: 'creator' } : unlocked(value);
}

export function same(left: unknown, right: unknown): boolean {
  return canonical(left ?? null) === canonical(right ?? null);
}

export function isLocked(value: unknown): boolean {
  return typeof value === 'object' && value !== null && (value as { lockedBy?: unknown }).lockedBy === 'creator';
}

/**
 * Whether a creator's `value` for a unit undoes what another creator, or another tab, saved there after `replaces`. Each
 * one that does becomes a conflict.
 */
export function undoesCreatorIn(scene: {
  log: readonly SceneRevision[];
  /** The newest revision the writer knows they replace; undefined lets everything through. */
  replaces?: number;
  baseRev: number;
  base: Units;
  current: Units;
  conflicts: SceneConflict[];
}): (unit: string, value: unknown) => boolean {
  const { log, replaces, baseRev, base, current, conflicts } = scene;
  const later = new Map<string, SceneRevision>();
  for (const revision of replaces === undefined ? [] : log) {
    if (revision.rev <= Math.max(replaces!, baseRev) || isAgent(revision.author)) continue;
    for (const { unit } of revision.changes) later.set(unit, revision);
  }
  return (unit, value) => {
    const by = later.get(unit);
    if (!by) return false;
    const theirs = unlocked(current.get(unit));
    if (same(theirs, unlocked(value)) || same(theirs, unlocked(base.get(unit)))) return false;
    conflicts.push({
      unit,
      reason: 'changed_since_base',
      ...(theirs === undefined ? {} : { theirs }),
      ...(value === undefined ? {} : { mine: value }),
      by: by.author,
    });
    return true;
  };
}
