import { Hono, type Context } from 'hono';

import { JobCommandAnswerBody } from '@ogm/contracts';

import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { authorizedChatJob } from '../build-chat/authorization.js';
import { findCommand, parseCommand } from '../build-chat/store.js';
import { requirePrincipal } from '../app/principal.js';
import { HttpError } from '../app/errors.js';
import { aiurOff, refuseAiurOff } from '../app/aiur-switch.js';
import { answerCommand, type AnswerOutcome } from './answer.js';
import { commandBudget } from './budget.js';
import { createCommandPoller } from './poller.js';
import { recordSupervisorTokenStatus } from './health.js';
import { getChatRuntime } from '../build-chat/routes.js';
import { allowAnswer, commandRuntime, setupCommandRuntime } from './runtime.js';
import { requireCommandOwner } from '../commands/owner.js';

export const prefix = '/api/v1/jobs';
// A plain answer is `{ option_id }`; a review deck's answer also carries the whole like/dislike map (A3).
const AnswerBody = JobCommandAnswerBody;

export function setup(deps: AppDeps): void {
  const runtime = setupCommandRuntime(deps);
  if (deps.config.commandPollMs === undefined || aiurOff(deps)) return;
  createCommandPoller({
    db: deps.db,
    sqlite: deps.sqlite,
    jobs: () => deps.registry.chatJobs,
    clientFor: () => deps.registry.aiurClientFor,
    inbox: runtime.inbox,
    publish: (jobId) => getChatRuntime(deps).hub.publish(jobId),
    log: deps.log,
    supervisorTokenStatus: (daemon, missing) => recordSupervisorTokenStatus(deps, daemon, missing),
  }).start(deps.config.commandPollMs);
}

// A single answer outcome in the shape the Command surfaces already read: a plain answer, a design decision's later
// answer, or the winner's state when another writer answered first.
export function answerResponse(c: Context<ApiBindings>, outcome: AnswerOutcome) {
  switch (outcome.kind) {
    case 'not_linked':
      return c.json({ status: 'not_linked' as const }, 425);
    case 'invalid_option':
      throw new HttpError(400, 'command_option_invalid');
    case 'review_invalid':
      throw new HttpError(400, 'command_review_invalid', outcome.reason);
    case 'client_unavailable':
      // With aiur off a stored Command can still be listed, but no answer can reach its worker.
      refuseAiurOff(c.get('deps'));
      throw new HttpError(503, 'daemon_credentials_unavailable');
    case 'answered':
      return c.json({ status: 'answered' as const, decision_id: outcome.decisionId, option_id: outcome.optionId }, 200);
    case 'superseded':
      return c.json(
        {
          status: 'superseded' as const,
          decision_id: outcome.decisionId,
          option_id: outcome.optionId,
          supersedes: outcome.supersedes,
        },
        200,
      );
    case 'conflict':
      return c.json(
        {
          status: outcome.status,
          by: 'other' as const,
          ...(outcome.optionId === undefined ? {} : { option_id: outcome.optionId }),
        },
        409,
      );
  }
}

export default new Hono<ApiBindings>()
  .get('/:jobId/commands/budget', async (c) => {
    requireCommandOwner(c);
    const job = await authorizedChatJob(c);
    return c.json(commandBudget(c.get('deps').sqlite, job.jobId, job.kind));
  })
  .post('/:jobId/commands/:commandId/answer', async (c) => {
    requireCommandOwner(c);
    const job = await authorizedChatJob(c);
    const deps = c.get('deps');
    if (!allowAnswer(commandRuntime(deps), job.jobId)) throw new HttpError(429, 'rate_limited');
    const { option_id, expected_version, review } = await parseBody(c, AnswerBody);
    const draftChoice = job.kind === 'scope' && job.jobId.startsWith('draft:');
    const creatorId = draftChoice || review?.reReview !== undefined ? requirePrincipal(c, ['user']).userId : undefined;
    const row = findCommand(deps.sqlite, job.jobId, c.req.param('commandId'));
    if (!row) throw new HttpError(404, 'command_not_found');
    return answerResponse(
      c,
      await answerCommand({
        deps,
        job,
        row,
        optionId: option_id,
        ...(draftChoice && expected_version !== undefined ? { expectedVersion: expected_version } : {}),
        source: 'player',
        creatorId,
        roundPrincipalId: requirePrincipal(c, ['user']).userId,
        ...(review ? { review } : {}),
      }),
    );
  })
  // Skipping a question takes the recommendation, which is an answer like any other: dependent tickets unblock and the
  // decision history records that the player delegated rather than chose.
  .post('/:jobId/commands/:commandId/skip', async (c) => {
    const principal = requireCommandOwner(c);
    const job = await authorizedChatJob(c);
    const deps = c.get('deps');
    if (!allowAnswer(commandRuntime(deps), job.jobId)) throw new HttpError(429, 'rate_limited');
    const row = findCommand(deps.sqlite, job.jobId, c.req.param('commandId'));
    if (!row) throw new HttpError(404, 'command_not_found');
    const command = parseCommand(row);
    if (command === null) return c.json({ status: 'not_linked' as const }, 425);
    if (command.recommend === undefined) throw new HttpError(409, 'command_recommendation_missing');
    return answerResponse(
      c,
      await answerCommand({
        deps,
        job,
        row,
        optionId: command.recommend,
        source: 'skip',
        roundPrincipalId: principal.userId,
      }),
    );
  });
