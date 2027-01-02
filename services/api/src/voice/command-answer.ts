import { AiurHttpError } from '@ogm/aiur-client';
import type { VoiceCommandAnswerRequest, VoiceCommandAnswerResponse } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { findCommand } from '../build-chat/store.js';
import { userOwnsCommands } from '../commands/owner.js';
import { answerCommand } from '../job-commands/answer.js';
import { parseCommandOptions } from '../job-commands/options.js';
import { jobFor } from './briefing-push.js';
import { selectedOption } from './select-option.js';
import { answerProductQuestion } from './question-session.js';
import { voiceActor } from './access.js';
import { answerVoiceRoundChoice } from './round-choice.js';

export async function answerVoiceCommand(
  deps: AppDeps,
  request: VoiceCommandAnswerRequest,
): Promise<VoiceCommandAnswerResponse> {
  const target = request.target;
  if (!userOwnsCommands(deps.db, target.creator_id, deps.config.instanceOwnerId)) return { status: 'failed' };
  if (!voiceActor(deps.db, target)) return { status: 'failed' };
  if (target.kind === 'questions') return answerProductQuestion(deps, { ...request, target });
  const job = jobFor(deps.db, target);
  if (!job || job.gameId !== target.game_id || job.aiurRepo === null || job.aiurIssueNumber === null) {
    return { status: 'failed' };
  }
  if (target.kind === 'build' && (job.id !== target.job_id || String(job.aiurIssueNumber) !== target.ticket)) {
    return { status: 'failed' };
  }
  if (target.kind === 'scope') {
    const session = deps.db
      .select()
      .from(schema.scopeSessions)
      .where(eq(schema.scopeSessions.id, target.session_id))
      .get();
    if (!session || session.gameId !== target.game_id || session.creatorId !== target.creator_id) {
      return { status: 'failed' };
    }
  }

  const command = deps.db
    .select()
    .from(schema.commands)
    .where(and(eq(schema.commands.decisionId, request.command_id), eq(schema.commands.jobId, job.id)))
    .get();
  if (!command || command.status !== 'open') return { status: 'stale' };
  const available = parseCommandOptions(command.options);
  if (available === null) return { status: 'failed' };
  const option = available.length === 0 ? null : selectedOption(available, request.choice);
  if (available.length > 0 && option === null) return { status: 'failed' };

  // A Command the build chat holds is answered through the same path a click takes, so a spoken answer and a clicked
  // one leave one record: the chat row the inbox reads, the job's inbox, the design decision history and aiur.
  const chatJob = option === null ? null : await deps.registry.chatJobs?.get(job.id);
  const row = chatJob ? findCommand(deps.sqlite, job.id, command.decisionId) : null;
  if (!voiceActor(deps.db, target)) return { status: 'failed' };
  if (chatJob && row && option) {
    let outcome;
    try {
      outcome = await answerCommand({
        deps,
        job: chatJob,
        row,
        optionId: option.id,
        source: 'player',
        channel: 'voice',
        roundPrincipalId: target.creator_id,
      });
    } catch (error) {
      deps.log({ event: 'voice-command-answer-failed', jobId: job.id, error: (error as Error).name });
      return { status: 'failed' };
    }
    if (outcome.kind === 'conflict') return { status: 'stale' };
    if (outcome.kind !== 'answered' && outcome.kind !== 'superseded') return { status: 'failed' };
    closeCommand(deps, command.decisionId);
    return { status: 'answered' };
  }

  try {
    const client = await deps.aiurClientForGame(job.gameId);
    if (!voiceActor(deps.db, target)) return { status: 'failed' };
    const linked =
      option &&
      (await answerVoiceRoundChoice(deps, client, {
        gameId: job.gameId,
        ticket: String(job.aiurIssueNumber),
        decisionId: command.decisionId,
        version: command.version,
        option: option.id,
        principal: target.creator_id,
        key: request.idempotency_key,
      }));
    if (!linked)
      await client.decide(command.decisionId, {
        ...(option === null ? { response: request.choice } : { option: option.id }),
        expected_version: command.version,
        idempotency_key: request.idempotency_key,
        rationale: 'Creator answered the Command in two-way voice',
        confidence: 100,
        alternatives_considered: [],
        reversibility_belief: 'reversible',
      });
  } catch (error) {
    if (error instanceof AiurHttpError && error.status === 409) return { status: 'stale' };
    deps.log({ event: 'voice-command-answer-failed', jobId: job.id, error: (error as Error).name });
    return { status: 'failed' };
  }

  closeCommand(deps, command.decisionId);
  return { status: 'answered' };
}

function closeCommand(deps: AppDeps, decisionId: string): void {
  deps.db
    .update(schema.commands)
    .set({ status: 'answered', answeredAt: new Date().toISOString() })
    .where(and(eq(schema.commands.decisionId, decisionId), eq(schema.commands.status, 'open')))
    .run();
}
