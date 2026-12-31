import { randomUUID } from 'node:crypto';
import { AiurHttpError, type AiurClient } from '@ogm/aiur-client';
import { decisionKeyFromMarker } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { parseCommand } from '../build-chat/store.js';
import { assignCommandAnswer, releaseCommandAttempt } from '../commands/round-answer.js';
import { deliverVerifiedReview, queueReviewDelivery, type ReviewDelivery } from '../commands/review-delivery.js';
import { userHasOwnerRights } from '../games/review-admin.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { getRound } from '../review-rounds/store.js';
import { readTaskSource } from '../review-rounds/task-provenance.js';
import { ticketOpenForDelivery } from '../review-rounds/task-retirement.js';
import {
  likedNothing,
  nothingPickedText,
  reviewDecisionFields,
  reviewMessage,
  reviewProblem,
} from '../reviews/review-answer.js';
import type { AnswerInput, AnswerOutcome } from './answer.js';

// Preserve the job answer's chat and ledger path while assigning the shared round before aiur is called.
export async function withJobRoundDelivery(
  input: AnswerInput,
  run: (input: AnswerInput) => Promise<AnswerOutcome>,
): Promise<AnswerOutcome> {
  const { deps, job, row, review, roundPrincipalId } = input;
  const command = parseCommand(row);
  if (
    !roundPrincipalId ||
    !job.aiur ||
    !command ||
    command.status !== 'open' ||
    !command.version ||
    !command.decision_id ||
    (!likedNothing(review) && !command.options.some((option) => option.id === input.optionId)) ||
    (review && reviewProblem(command.options, review))
  )
    return run(input);
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, job.gameId)).get();
  const storedJob = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, job.jobId)).get();
  const daemon = daemonRowForGame(deps.db, job.gameId);
  if (
    !game?.githubOwner ||
    !game.githubRepo ||
    !storedJob ||
    !userHasOwnerRights(deps.db, game, roundPrincipalId) ||
    !daemon ||
    daemon.slug !== job.aiur.daemonSlug ||
    storedJob.aiurIssueNumber?.toString() !== job.aiur.ticket ||
    storedJob.aiurRepo?.toLowerCase() !== `${game.githubOwner}/${game.githubRepo}`.toLowerCase()
  )
    return run(input);
  const client = await deps.aiurClientForGame(job.gameId).catch(() => null);
  if (!client) return { kind: 'client_unavailable' };
  const decision = await client.decision(command.decision_id).catch(() => null);
  if (!decision) return { kind: 'client_unavailable' };
  const key = decisionKeyFromMarker(decision.context?.long_context_markdown);
  if (!key) return run(input);
  const round = key ? getRound(deps.db, game.id, key) : undefined;
  const source = round ? readTaskSource(deps.db, game.id, 'round', round.id) : null;
  const repo = `${game.githubOwner}/${game.githubRepo}`.toLowerCase();
  if (
    !round ||
    round.ticket !== job.aiur.ticket ||
    decision.ticket.identifier !== job.aiur.ticket ||
    decision.decision_id !== command.decision_id ||
    decision.version !== command.version ||
    (source &&
      (source.repo !== repo || source.ticket !== round.ticket || (source.daemon && source.daemon !== daemon.slug)))
  )
    return { kind: 'conflict', status: 'open' };
  if (!(await ticketOpenForDelivery(deps, `game:${game.id}`, round.ticket)))
    return { kind: 'conflict', status: 'open' };
  const fields = review ? reviewDecisionFields(command.options, review, input.optionId) : undefined;
  const { delivery, deliveryId } = deps.db.transaction((tx) => {
    const assignment =
      assignCommandAnswer(
        tx,
        round,
        decision,
        game,
        roundPrincipalId,
        fields ? undefined : input.optionId,
        fields?.response,
      ) ?? 'direct';
    const delivery: ReviewDelivery = {
      source: { kind: 'game', id: game.id },
      repo: { owner: game.githubOwner!, name: game.githubRepo! },
      ticket: round.ticket,
      reviewRoundId: round.id,
      linkedRoundAnswer: true,
      linkedRoundAttemptId: randomUUID(),
      decisionId: command.decision_id,
      version: command.version!,
      principal: roundPrincipalId,
      ...(fields ? { response: fields.response } : { option: input.optionId! }),
      text: `Creator review:\n${likedNothing(review) ? nothingPickedText(command.options, review) : review ? reviewMessage(command.options, review) : `Selected ${command.options.find((option) => option.id === input.optionId)?.label ?? input.optionId}`}`,
      forceMessage: true,
      ...(assignment === 'round' ? { roundOwnerFallback: true } : {}),
    };
    const deliveryId = queueReviewDelivery({ ...deps, db: tx }, delivery);
    return { delivery, deliveryId };
  });
  const release = () =>
    releaseCommandAttempt(deps, game.id, round.id, command.decision_id, command.version!, deliveryId);
  try {
    const result = await run({ ...input, creatorId: roundPrincipalId });
    if (result.kind === 'answered') {
      await deliverVerifiedReview(deps, deliveryId, delivery, client as AiurClient).catch((error: unknown) =>
        deps.log({ event: 'command_review_delivery_failed', error: (error as Error).name }),
      );
    } else if (result.kind !== 'conflict' || result.status === 'open') release();
    return result;
  } catch (error) {
    if (error instanceof AiurHttpError && [400, 403, 404, 422].includes(error.status)) release();
    throw error;
  }
}
