import type { ReapplyReport } from '@ogm/contracts/browser';

import { api, optionalApi, type OptionalCapability } from '../../lib/api/client';
import { branchPath, segment } from './api';

/** What the new build does to the maker's changes. */
export function getOptionalReapply(
  gameId: string,
  branch: string,
  buildId: string,
): Promise<OptionalCapability<ReapplyReport>> {
  return optionalApi(branchPath(gameId, branch, `/reapply/${segment(buildId)}`));
}

export type ReapplyAnswer = {
  key: string;
  /** `discard` lets go of a value the new build does not allow: the builder's stays. */
  choice: 'use_allowed' | 'discard' | 'keep_mine' | 'use_builder';
};

export function submitReapply(
  gameId: string,
  branch: string,
  buildId: string,
  lease: { sessionId: string; token: number },
  answers: readonly ReapplyAnswer[],
): Promise<{ rev: number }> {
  return api(branchPath(gameId, branch, `/reapply/${segment(buildId)}/answers`), {
    method: 'POST',
    json: { ...lease, answers },
  });
}
