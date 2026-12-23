import type { SceneDoc, SceneHead, SceneRevision } from '@ogm/contracts';

import { canonical } from './canonical.js';
import { fromUnits, sceneAt, sceneUnits } from './scene.js';

const withoutLock = (value: unknown) => canonical({ ...(value as object), lockedBy: null });

/**
 * The scene as it was at `rev`, for the creator to go back to. A unit that hasn't changed since keeps the lock it has
 * now, so going back never hands the agents something the creator owns.
 */
export function restoredScene(head: SceneHead, log: readonly SceneRevision[], rev: number): SceneDoc {
  const units = sceneUnits(sceneAt(head, log, rev));
  for (const [unit, now] of sceneUnits(head.doc)) {
    if (units.has(unit) && withoutLock(now) === withoutLock(units.get(unit))) units.set(unit, now);
  }
  return fromUnits(head.doc, units);
}
