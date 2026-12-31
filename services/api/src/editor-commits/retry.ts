import type { CommitResult } from '@ogm/contracts';

import type { CommitClient } from '../releases/commit-client.js';

/** After this the operator hears of a save that still waits for its commit. */
export const TOO_LONG_MS = 60 * 60_000;
const FIRST_MS = 10_000;
const LONGEST_MS = 5 * 60_000;

export type CommitOptions = { commit: CommitClient; now?: () => number; tell?: (text: string) => Promise<boolean> };

/** Why the commit service refused; undefined when it didn't. */
export const reasonOf = (result: CommitResult): string | undefined =>
  result.ok
    ? undefined
    : result.verdict.reasons.map(({ path, detail }) => (path ? `${path}: ${detail}` : detail)).join('; ');

/** After each failure in a row the next try waits longer. */
export function pauses(now: () => number) {
  const kept = new Map<string, { until: number; ms: number }>();
  return {
    holds: (key: string) => (kept.get(key)?.until ?? 0) > now(),
    failed(key: string) {
      const ms = Math.min((kept.get(key)?.ms ?? FIRST_MS / 2) * 2, LONGEST_MS);
      kept.set(key, { until: now() + ms, ms });
    },
    worked: (key: string) => void kept.delete(key),
  };
}
