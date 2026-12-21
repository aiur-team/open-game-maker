import type { WorkRef, WorkRunner } from '@ogm/contracts';

import type { AppDeps } from '../app/types.js';
import { isWorkBacked } from './repo.js';

/**
 * Where a change request for this ticket goes when the work runner owns it (#3432): the runner and the ticket, or
 * null for a ticket aiur dispatched (or with no runner configured), which keeps its aiur path.
 */
export function workTarget(
  deps: Pick<AppDeps, 'db' | 'registry'>,
  repo: string | null | undefined,
  issue: number | string | null | undefined,
): { runner: WorkRunner; ref: WorkRef } | null {
  const runner = deps.registry.workRunner;
  const number = Number(issue);
  if (!runner || !repo || !Number.isSafeInteger(number) || number <= 0) return null;
  return isWorkBacked(deps.db, { aiurRepo: repo, aiurIssueNumber: number })
    ? { runner, ref: { repo, issue: number } }
    : null;
}
