import { randomUUID } from 'node:crypto';
import { AiurHttpError, type AiurClient } from '@ogm/aiur-client';
import { decisionKeyFromMarker } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import type { AppDeps } from '../app/types.js';
import { assignCommandAnswer, releaseCommandAttempt } from '../commands/round-answer.js';
import { deliverVerifiedReview, queueReviewDelivery, type ReviewDelivery } from '../commands/review-delivery.js';
import { userHasOwnerRights } from '../games/review-admin.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { getRound } from '../review-rounds/store.js';
import { readTaskSource } from '../review-rounds/task-provenance.js';
import { ticketOpenForDelivery } from '../review-rounds/task-retirement.js';

// Returns false for an ordinary choice, which retains its existing voice answer path.
export async function answerVoiceRoundChoice(
  deps: AppDeps,
  client: AiurClient,
  input: {
    gameId: string;
    ticket: string;
    decisionId: string;
    version: number;
    option: string;
    principal: string;
    key: string;
  },
): Promise<boolean> {
  if (typeof client.decision !== 'function') return false;
  const decision = await client.decision(input.decisionId);
  const roundId = decisionKeyFromMarker(decision.context?.long_context_markdown);
  if (!roundId) return false;
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, input.gameId)).get();
  const round = getRound(deps.db, input.gameId, roundId);
  const daemon = daemonRowForGame(deps.db, input.gameId);
  const source = readTaskSource(deps.db, input.gameId, 'round', roundId);
  const repo = game?.githubOwner && game.githubRepo ? `${game.githubOwner}/${game.githubRepo}`.toLowerCase() : '';
  if (
    !game?.githubOwner ||
    !game.githubRepo ||
    !userHasOwnerRights(deps.db, game, input.principal) ||
    !daemon ||
    !round ||
    round.ticket !== input.ticket ||
    decision.decision_id !== input.decisionId ||
    decision.ticket.identifier !== input.ticket ||
    decision.version !== input.version ||
    !decision.options.some((option) => option.id === input.option) ||
    (source &&
      (source.repo !== repo || source.ticket !== input.ticket || (source.daemon && source.daemon !== daemon.slug)))
  )
    throw new Error('voice_round_scope_changed');
  if (!(await ticketOpenForDelivery(deps, `game:${game.id}`, input.ticket))) throw new Error('review_ticket_not_open');
  const { delivery, deliveryId } = deps.db.transaction((tx) => {
    const assignment =
      assignCommandAnswer(tx, round, decision, game, input.principal, input.option, undefined) ?? 'direct';
    const delivery: ReviewDelivery = {
      source: { kind: 'game', id: game.id },
      repo: { owner: game.githubOwner!, name: game.githubRepo! },
      ticket: input.ticket,
      reviewRoundId: round.id,
      linkedRoundAnswer: true,
      linkedRoundAttemptId: randomUUID(),
      decisionId: input.decisionId,
      version: input.version,
      principal: input.principal,
      option: input.option,
      text: `Creator review:\nSelected ${decision.options.find((option) => option.id === input.option)?.label ?? input.option}`,
      forceMessage: true,
      ...(assignment === 'round' ? { roundOwnerFallback: true } : {}),
    };
    const deliveryId = queueReviewDelivery({ ...deps, db: tx }, delivery);
    return { delivery, deliveryId };
  });
  try {
    await client.answerAsCreator(input.decisionId, {
      ticket: input.ticket,
      principal: input.principal,
      expected_version: input.version,
      idempotency_key: input.key,
      rationale: 'Creator answered the Command in two-way voice',
      option: input.option,
    });
  } catch (error) {
    const latest =
      error instanceof AiurHttpError && error.status === 409
        ? await client.decision(input.decisionId).catch(() => null)
        : null;
    if (
      error instanceof AiurHttpError &&
      ([400, 403, 404, 422].includes(error.status) ||
        (error.status === 409 &&
          latest &&
          !latest.answer &&
          !latest.active_answer &&
          ['open', 'pending', 'deferred'].includes(latest.decision_status)))
    ) {
      releaseCommandAttempt(deps, game.id, round.id, input.decisionId, input.version, deliveryId);
    }
    throw error;
  }
  await deliverVerifiedReview(deps, deliveryId, delivery, client).catch((error: unknown) =>
    deps.log({ event: 'command_review_delivery_failed', error: (error as Error).name }),
  );
  return true;
}
