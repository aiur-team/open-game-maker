import { randomUUID } from 'node:crypto';
import { resourceOrigin } from '../app/browser-origins.js';
import { AiurHttpError } from '@ogm/aiur-client';
import { Hono } from 'hono';
import { z } from 'zod';
import { CommandAnswerBody, decisionKeyFromMarker } from '@ogm/contracts';
import { actorFromPrincipal } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { reviewGames } from '../games/games.js';
import { requirePrincipal } from '../app/principal.js';
import { parseBody } from '../app/validate.js';
import type { ApiBindings } from '../app/types.js';
import { authorizedCreatorReviewGame, authorizedReviewGame } from '../games/authorize.js';
import { isReviewAdmin } from '../games/review-admin.js';
import { reviewDecisionFields, reviewMessage, reviewProblem } from '../reviews/review-answer.js';
import { tryRecordReview } from '../reviews/store.js';
import { answerAppOwned } from './app-answer.js';
import { isAppDecision } from '../job-commands/app-owned.js';
import { answerKept, dismissKept } from './kept.js';
import { toGameCommand } from './aiur.js';
import { currentRung, deliverQueuedAdvance, queueAdvance } from './advance.js';
import { queueReviewDelivery, deliverReview, deliverVerifiedReview, type ReviewDelivery } from './review-delivery.js';
import coreRoutes from './core.js';
import missingMediaRoutes from './missing-media.js';
import { isForCreator } from '../job-commands/correlate.js';
import { findGameCommand, listCreatorCommands, listGameCommandPage, listProductQuestions } from './list.js';
import { aiurOff, gameTicketFilter } from './scope.js';
import {
  beginReviewAnswer,
  bindReviewEpisode,
  discardReviewAnswer,
  readReviewEpisode,
} from '../review-rounds/answer-guard.js';
import { getRound, latestPublishedPrototypeRound, latestRoundForTicket } from '../review-rounds/store.js';
import { latestTaskRound } from '../review-rounds/task-links.js';
import { assignCommandAnswer, releaseCommandAttempt, roundAlreadyHandled } from './round-answer.js';
import { logReviewFeedRefresh } from '../review-rounds/feed-log.js';
import { requireCommandOwner, requireReviewOwner } from './owner.js';
import {
  dismissInbox,
  gameInboxSource,
  inboxHidden,
  questionSnapshot,
  undoInbox,
  validInboxSource,
} from './dismissals.js';
import { dismissalDeadline } from '../review-rounds/dismissal-deadline.js';
export const prefix = '/api/v1';
// The Commands inbox (M3): one game's open aiur Commands across its tickets, in the shape the embeddable
// `<aiur-commands>` component consumes (aiur#7487). A job's Commands answer through the job's Command route; a
// registered game's Commands have no job and answer through this route, which calls aiur's Decision API directly.
const AnswerCommandBody = CommandAnswerBody.extend({
  // The version the player saw. Aiur refuses an answer to a newer version, so a stale inbox shows its conflict.
  version: z.number().int().positive(),
  change_request: z.boolean().optional(),
});
export default new Hono<ApiBindings>()
  .route('/', coreRoutes)
  .route('/', missingMediaRoutes)
  .post('/games/:gameId/commands/:decisionId/dismiss', async (c) => {
    requireCommandOwner(c);
    const game = authorizedCreatorReviewGame(c);
    const deps = c.get('deps');
    const origin = gameInboxSource(deps.db, game.id);
    const { version } = await parseBody(c, z.object({ version: z.number().int().positive() }));
    const kept = dismissKept(c, game, c.req.param('decisionId'), version);
    if (kept) return kept;
    const command = await findGameCommand(deps, game, c.req.param('decisionId'));
    if (!command) throw new HttpError(404, 'command_not_found');
    if (command.version !== version) throw new HttpError(409, 'command_changed');
    const remote = command.ticket
      ? undefined
      : await (await deps.aiurClientForGame(game.id)).decision(command.decision_id);
    const resolved = remote && isForCreator(remote) ? toGameCommand(remote) : undefined;
    const ticket = command.ticket ?? (resolved?.version === command.version ? resolved.ticket : null);
    if (!ticket || !(await gameTicketFilter(deps, game, true))(ticket))
      throw new HttpError(409, 'command_worker_unavailable');
    if (!validInboxSource(deps.db, game.id, origin, [ticket])) throw new HttpError(409, 'command_worker_unavailable');
    const record = dismissInbox(
      deps.db,
      `game:${game.id}`,
      [{ id: command.decision_id, version: command.version, ticket }],
      origin,
    );
    if (!record) throw new HttpError(409, 'command_dismissed');
    return c.json({ id: record.id, remainingMs: Math.max(0, dismissalDeadline(record.dismissedAt) - Date.now()) });
  })
  .post('/games/:gameId/question-session/dismiss', async (c) => {
    requireCommandOwner(c);
    const game = authorizedCreatorReviewGame(c);
    const deps = c.get('deps');
    const origin = gameInboxSource(deps.db, game.id);
    const { snapshot } = await parseBody(c, z.object({ snapshot: z.string().regex(/^[a-f0-9]{64}$/) }));
    const questions = await listProductQuestions(deps, game, resourceOrigin(deps.config, c.req.raw));
    if (questionSnapshot(questions) !== snapshot) throw new HttpError(409, 'question_session_changed');
    const allowedTicket = await gameTicketFilter(deps, game, true);
    const commands = await Promise.all(
      questions.map(async (command) => {
        const remote = command.ticket
          ? undefined
          : await (await deps.aiurClientForGame(game.id)).decision(command.decision_id);
        const resolved = remote && isForCreator(remote) ? toGameCommand(remote) : undefined;
        const ticket = command.ticket ?? (resolved?.version === command.version ? resolved.ticket : null);
        if (!ticket || !allowedTicket(ticket)) throw new HttpError(409, 'question_worker_unavailable');
        return { id: command.decision_id, version: command.version, ticket };
      }),
    );
    if (
      !validInboxSource(
        deps.db,
        game.id,
        origin,
        commands.map((command) => command.ticket),
      )
    )
      throw new HttpError(409, 'question_worker_unavailable');
    const record = dismissInbox(deps.db, `game:${game.id}`, commands, origin);
    if (!record) throw new HttpError(409, 'question_session_empty');
    return c.json({ id: record.id, remainingMs: Math.max(0, dismissalDeadline(record.dismissedAt) - Date.now()) });
  })
  .delete('/games/:gameId/inbox-dismissals/:id', (c) => {
    requireCommandOwner(c);
    const game = authorizedCreatorReviewGame(c);
    if (!undoInbox(c.get('deps').db, `game:${game.id}`, c.req.param('id')))
      throw new HttpError(409, 'dismissal_expired');
    return c.json({ status: 'restored' });
  })
  .get('/me/review-games', (c) => {
    const principal = requirePrincipal(c, ['user']);
    if (!isReviewAdmin(c.get('deps'), principal)) throw new HttpError(403, 'forbidden');
    const games = reviewGames(c.get('deps').db, actorFromPrincipal(principal));
    return c.json({ games });
  })
  .get('/games/:gameId/commands', async (c) => {
    const principal = requireCommandOwner(c);
    const game = authorizedReviewGame(c);
    // A product question waits for a voice session (#612); the game's inbox shows the decisions only.
    const page = await listGameCommandPage(
      c.get('deps'),
      game,
      principal,
      resourceOrigin(c.get('deps').config, c.req.raw),
    );
    await logReviewFeedRefresh(
      'game_commands',
      game.id,
      page.commands.flatMap((command) =>
        command.ticket ? [{ ticket: command.ticket, id: command.decision_id, postedAt: command.opened_at }] : [],
      ),
      c.get('deps').log,
      c.get('deps').reviewLogPath,
    );
    return c.json(aiurOff(c.get('deps')) ? { ...page, source: 'off' as const } : page);
  })
  .get('/me/commands', async (c) => {
    requireCommandOwner(c);
    const principal = requirePrincipal(c, ['user']);
    const page = await listCreatorCommands(
      c.get('deps'),
      principal,
      c.req.query('includeQuestions') === '1',
      c.req.query('owned') === '1',
      resourceOrigin(c.get('deps').config, c.req.raw),
    );
    await logReviewFeedRefresh(
      'creator_commands',
      'creator',
      page.commands.flatMap((command) =>
        command.ticket ? [{ ticket: command.ticket, id: command.decision_id, postedAt: command.opened_at }] : [],
      ),
      c.get('deps').log,
      c.get('deps').reviewLogPath,
    );
    return c.json(page);
  })
  // A Command with no job: the player answered one the game's own aiur instance holds. Aiur's canonical Decision API
  // validates the option and the version, so an answer from here lands exactly as one from the aiur dashboard would.
  .post('/games/:gameId/commands/:decisionId/answer', async (c) => {
    const decisionId = c.req.param('decisionId');
    // A question the app keeps itself takes #4914's rule: the game's owner, an administrator, or an agent of either.
    // Aiur's keep the instance owner until #4915 moves them too.
    if (isAppDecision(decisionId)) {
      const game = requireReviewOwner(c);
      return answerAppOwned(c, game, decisionId, await parseBody(c, AnswerCommandBody));
    }
    requireCommandOwner(c);
    const game = authorizedCreatorReviewGame(c);
    const deps = c.get('deps');
    const body = await parseBody(c, AnswerCommandBody);
    const kept = await answerKept(c, game, decisionId, body);
    if (kept) return kept;
    // A game with no daemon row has no aiur instance to answer to; that is a conflict, not a server error.
    const client = await deps.aiurClientForGame(game.id).catch((error: unknown) => {
      if (error instanceof HttpError) throw new HttpError(409, aiurOff(deps) ? 'aiur_off' : 'daemon_not_found');
      throw error;
    });
    // The Command aiur holds is read first: a review answer is checked against its cards, so a client cannot name a
    // card the Command does not have, and its ticket scopes the creator's answer grant. A registered game's Command has
    // no job, so its review is recorded with no job id.
    const review = body.review;
    const decision = await client.decision(decisionId);
    const canonical = isForCreator(decision) ? toGameCommand(decision) : null;
    if (canonical === null || canonical.ticket === null) throw new HttpError(404, 'command_not_found');
    if (inboxHidden(deps.db, `game:${game.id}`, decisionId, canonical.version))
      throw new HttpError(409, 'command_dismissed');
    if (!(await gameTicketFilter(deps, game, true))(canonical.ticket)) throw new HttpError(404, 'command_not_found');
    if (!canonical.options.some((option) => option.id === body.option_id))
      throw new HttpError(400, 'command_option_invalid');
    // Retain the owning job in the ledger; aiur's decision remains authoritative for the options.
    const ownedCandidate = review ? await findGameCommand(deps, game, decisionId) : undefined;
    const owned = ownedCandidate?.ticket === canonical.ticket ? ownedCandidate : undefined;
    const command = owned?.job_id
      ? { ...canonical, job_id: owned.job_id, command_id: owned.command_id, title: owned.title }
      : canonical;
    if (review !== undefined) {
      const problem = reviewProblem(command.options, review);
      if (problem !== null) throw new HttpError(400, 'command_review_invalid', problem);
    }
    const key = decisionKeyFromMarker(decision.context?.long_context_markdown);
    const round = key ? getRound(deps.db, game.id, key) : null;
    if (round && round.ticket === canonical.ticket && roundAlreadyHandled(deps.db, round.id))
      throw new HttpError(409, 'review_round_answered');
    const older = Boolean(
      round && round.ticket === canonical.ticket && latestTaskRound(deps.db, round)?.id !== round.id,
    );
    const advance = older ? undefined : body.advance;
    if (
      advance &&
      (review?.reReview === true ||
        review?.notes?.trim() ||
        review?.liked_notes?.length ||
        review?.dislikes.length ||
        body.change_request ||
        body.option_id === 'needs_work')
    )
      throw new HttpError(400, 'command_advance_with_changes');
    const repo = game.githubOwner && game.githubRepo ? { owner: game.githubOwner, name: game.githubRepo } : undefined;
    const phase = advance ? await currentRung(deps, repo, canonical.ticket, advance) : undefined;
    const keyedChange =
      !advance &&
      body.change_request &&
      review &&
      review.likes.length === 0 &&
      review.dislikes.some(({ option_id }) => !['needs_work', 'kill'].includes(option_id)) &&
      round &&
      round.ticket === canonical.ticket &&
      !round.verdict &&
      canonical.options.some((option) => option.id === 'needs_work');
    const decisionReview = keyedChange
      ? {
          likes: ['needs_work'],
          dislikes: [],
          notes:
            [
              review.notes,
              ...review.dislikes.flatMap(({ option_id, reason }) =>
                reason?.trim() && !['needs_work', 'kill'].includes(option_id)
                  ? [
                      `${command.options.find((option) => option.id === option_id)?.label ?? option_id}: ${reason.trim()}`,
                    ]
                  : [],
              ),
            ]
              .filter(Boolean)
              .join('\n') || undefined,
          reReview: review.reReview,
        }
      : review;
    // An advance with no other answer is the answer itself: an empty map that carries it.
    const fields =
      decisionReview === undefined && !advance
        ? undefined
        : reviewDecisionFields(command.options, decisionReview ?? { likes: [], dislikes: [] }, body.option_id, advance);
    const singlePick =
      advance === undefined &&
      review !== undefined &&
      review.likes.length === 1 &&
      review.likes[0] === body.option_id &&
      review.dislikes.length === 0 &&
      review.liked_notes === undefined &&
      review.notes === undefined &&
      review.reReview === undefined;
    const selectedOption = keyedChange ? 'needs_work' : body.option_id;
    const ledgerInput =
      review === undefined || older
        ? undefined
        : { gameId: game.id, command, optionId: selectedOption, review: decisionReview! };
    const answerOption = fields === undefined || singlePick ? body.option_id : undefined;
    const guard =
      review === undefined || older
        ? undefined
        : beginReviewAnswer(deps.db, game.id, canonical.ticket, `command:${decisionId}:${body.version}`, {
            input: ledgerInput!,
            principal: requirePrincipal(c, ['user']).userId,
            ...(answerOption ? { option: answerOption } : { response: fields!.response }),
          });
    const pendingAdvance = phase
      ? {
          source: { kind: 'game' as const, id: game.id },
          repo: repo!,
          ticket: canonical.ticket,
          phase,
          key: `${decisionId}:${body.version}`,
          decisionId,
          createdAt: new Date().toISOString(),
          principal: requirePrincipal(c, ['user']).userId,
          ...(round?.ticket === canonical.ticket
            ? { reviewRoundId: round.id, version: body.version, linkedRoundAttemptId: randomUUID() }
            : {}),
          ...(answerOption ? { option: answerOption } : { response: fields!.response }),
          ...(ledgerInput ? { ledgerInput } : {}),
        }
      : undefined;
    const pendingAdvanceId = pendingAdvance ? queueAdvance(deps, pendingAdvance) : undefined;
    const { userId } = requirePrincipal(c, ['user']);
    const { assignment, delivery, deliveryId } = deps.db.transaction((tx) => {
      const assignment = assignCommandAnswer(tx, round, decision, game, userId, answerOption, fields?.response);
      const delivery: ReviewDelivery | undefined =
        !advance && repo && (review || assignment)
          ? {
              source: { kind: 'game', id: game.id },
              repo,
              ticket: canonical.ticket!,
              ...(round?.ticket === canonical.ticket
                ? { reviewRoundId: round.id, linkedRoundAnswer: true, linkedRoundAttemptId: randomUUID() }
                : {}),
              ...(assignment ? { forceMessage: true } : {}),
              ...(assignment === 'round' ? { roundOwnerFallback: true } : {}),
              decisionId,
              version: body.version,
              principal: requirePrincipal(c, ['user']).userId,
              ...(answerOption ? { option: answerOption } : { response: fields!.response }),
              text: `Creator review:\n${review ? reviewMessage(command.options, review) : `Selected ${command.options.find((option) => option.id === body.option_id)?.label ?? body.option_id}`}`,
            }
          : undefined;
      const deliveryId = delivery ? queueReviewDelivery({ ...deps, db: tx }, delivery) : undefined;
      return { assignment, delivery, deliveryId };
    });
    const release = () =>
      releaseCommandAttempt(
        deps,
        game.id,
        assignment && round ? round.id : undefined,
        decisionId,
        body.version,
        deliveryId,
        pendingAdvanceId,
      );
    try {
      // A review's answer is its like/dislike map; aiur takes one of an option or a response, never both.
      await client.answerAsCreator(decisionId, {
        ticket: canonical.ticket,
        principal: requirePrincipal(c, ['user']).userId,
        expected_version: body.version,
        idempotency_key: `${decisionId}:${body.version}`,
        rationale:
          fields === undefined
            ? 'Creator answered the Command in the game inbox'
            : `Creator answered the Command in the game inbox. ${fields.rationale}`,
        ...(fields === undefined || singlePick ? { option: body.option_id } : { response: fields.response }),
      });
    } catch (error) {
      if (error instanceof AiurHttpError && [400, 403, 404, 422].includes(error.status)) release();
      if (guard && error instanceof AiurHttpError && [400, 403, 404, 422].includes(error.status))
        discardReviewAnswer(deps.db, game.id, canonical.ticket, guard);
      // Another writer answered first: aiur's status is final and the inbox refetches.
      if (error instanceof AiurHttpError && error.status === 409) {
        if (guard || assignment) {
          const latest = await client.decision(decisionId).catch(() => null);
          if (
            latest &&
            !latest.answer &&
            !latest.active_answer &&
            ['open', 'deferred', 'pending'].includes(latest.decision_status)
          ) {
            if (guard) discardReviewAnswer(deps.db, game.id, canonical.ticket, guard);
            release();
          }
        }
        return c.json({ status: 'conflict' as const, by: 'other' as const }, 409);
      }
      deps.log({
        event: 'game_command_answer_failed',
        gameId: game.id,
        decisionId,
        error: (error as Error).name,
        ...(error instanceof AiurHttpError ? { status: error.status } : {}),
      });
      throw new HttpError(502, 'aiur_answer_failed');
    }
    if (ledgerInput && !tryRecordReview(deps.db, ledgerInput, deps.log))
      throw new HttpError(503, 'review_ledger_pending');
    if (delivery && deliveryId)
      await (assignment || (round && round.ticket === canonical.ticket) ? deliverVerifiedReview : deliverReview)(
        deps,
        deliveryId,
        delivery,
        client,
      ).catch((error: unknown) => deps.log({ event: 'command_review_delivery_failed', error: (error as Error).name }));
    if (review !== undefined && !older) {
      const episode = await readReviewEpisode(
        deps.registry.reviewEpisode,
        game.githubOwner && game.githubRepo ? { owner: game.githubOwner, name: game.githubRepo } : undefined,
        canonical.ticket,
        ['agent:human-review', ...(game.slug ? [`${game.slug}:human-review`] : [])],
      );
      if (guard) {
        const latest =
          round?.track === 'prototype-publish'
            ? latestPublishedPrototypeRound(deps.db, game.id)
            : latestRoundForTicket(deps.db, game.id, canonical.ticket);
        if (round && latest?.id !== round.id) discardReviewAnswer(deps.db, game.id, canonical.ticket, guard);
        else bindReviewEpisode(deps.db, game.id, canonical.ticket, guard, episode);
      }
    }
    const advanced =
      pendingAdvance && pendingAdvanceId
        ? await deliverQueuedAdvance(deps, pendingAdvanceId, pendingAdvance, client)
        : undefined;
    return c.json(
      {
        status: 'answered' as const,
        decision_id: decisionId,
        option_id: keyedChange ? 'needs_work' : body.option_id,
        ...(advanced === undefined ? {} : { advanced }),
      },
      200,
    );
  });
