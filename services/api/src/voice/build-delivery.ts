import type { InstructRequest } from '@ogm/contracts';

import type { AppDeps } from '../app/types.js';
import { workTarget } from '../jobs/work-target.js';

/**
 * A confirmed spoken instruction for a filed build job: app-filed work hears it through the work runner under the chat
 * row's key (#3432), aiur work through its daemon. Either way it resolves only on a positive receipt: an aiur
 * `outcome_unknown` is not a delivery, so the instruction fails and is retried instead of showing as sent.
 */
export async function sendBuildInstruction(
  deps: AppDeps,
  job: { gameId: string; aiurRepo: string | null; aiurIssueNumber: number | null },
  request: InstructRequest,
  key: string,
): Promise<void> {
  const work = workTarget(deps, job.aiurRepo, job.aiurIssueNumber);
  if (work) {
    await work.runner.message(work.ref, request.text, key);
    return;
  }
  const receipt = await (
    await deps.aiurClientForGame(job.gameId)
  ).message(String(job.aiurIssueNumber), request.text, request.idempotency_key);
  if (receipt.warning) throw new Error('voice build instruction unconfirmed');
}
