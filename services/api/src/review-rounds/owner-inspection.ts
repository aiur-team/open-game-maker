import { inspectReviewOwners } from './monitor.js';

const OWNER_INSPECTION_INTERVAL_MS = 30_000;

/** Inspecting owners runs Git for every track, so the reconcile loop does it at most every 30 seconds. */
export function periodicOwnerInspection(now: () => number) {
  let last: number | undefined;
  return async (deps: Parameters<typeof inspectReviewOwners>[0]): Promise<void> => {
    const at = now();
    if (last !== undefined && at >= last && at - last < OWNER_INSPECTION_INTERVAL_MS) return;
    last = at;
    await inspectReviewOwners(deps);
  };
}
