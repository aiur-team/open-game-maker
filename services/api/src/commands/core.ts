import { resourceOrigin } from '../app/browser-origins.js';
import { AiurHttpError, type AiurClient, type Decision } from '@ogm/aiur-client';
import type { GameCommand } from '@ogm/contracts';
import { Hono } from 'hono';
import { z } from 'zod';
import { CommandAnswerBody } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { isReviewAdmin } from '../games/review-admin.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { reviewMediaUrl } from '../blobs/review-url.js';
import { isForCreator } from '../job-commands/correlate.js';
import { requireCommandOwner } from './owner.js';
import { reviewDecisionFields, reviewMessage, reviewProblem } from '../reviews/review-answer.js';
import { logReviewFeedRefresh } from '../review-rounds/feed-log.js';
import { getChatRow, insertChatRow, listSince, markMirror } from '../build-chat/store.js';
import { optionMediaFromAiur } from './aiur-media.js';
import { toGameCommand } from './aiur.js';
import { coreTicketFilter } from './core-scope.js';
import { belongsToGame, ticketScope } from '../worker-progress/scope.js';
import { currentRung, deliverQueuedAdvance, discardAdvance, queueAdvance, withPhases } from './advance.js';
import { coreUndismissed, dismissInbox, inboxHidden, undoInbox } from './dismissals.js';
import { AIUR_OFF, aiurOff, refuseAiurOff } from '../app/aiur-switch.js';
import { dismissalDeadline } from '../review-rounds/dismissal-deadline.js';
import {
  queueReviewDelivery,
  discardReviewDelivery,
  deliverReview,
  coreReviewHistory,
  type ReviewDelivery,
} from './review-delivery.js';
import {
  bindReviewEpisode,
  beginReviewAnswer,
  discardReviewAnswer,
  readReviewEpisode,
  reconcileReviewEpisode,
  reconcilePendingCommands,
  retainReviewTickets,
  reviewAnswerPending,
} from '../review-rounds/answer-guard.js';
export const prefix = '/api/v1';
export const coreChatKey = (daemon: string, repo: { owner: string; name: string }, ticket: string) =>
  `ticket:core:${daemon}:${repo.owner.toLowerCase()}/${repo.name.toLowerCase()}:${ticket}`;
const Answer = CommandAnswerBody.extend({
  version: z.number().int().positive(),
  change_request: z.boolean().optional(),
});

export function owner(c: import('hono').Context<ApiBindings>): {
  client: AiurClient;
  principal: string;
  daemon: 'core' | 'pc';
  repo?: { owner: string; name: string };
} {
  const principal = instanceOwner(c);
  const deps = c.get('deps');
  refuseAiurOff(deps);
  const daemon = c.req.query('daemon') ?? 'core';
  if (daemon !== 'core' && daemon !== 'pc') throw new HttpError(400, 'invalid_daemon');
  const found = coreDaemon(deps, daemon);
  if (!found) throw new HttpError(503, 'core_daemon_unavailable');
  return { ...found, principal, daemon };
}
// The instance owner's own account, checked without reaching a daemon.
export function instanceOwner(c: import('hono').Context<ApiBindings>): string {
  requireCommandOwner(c);
  const deps = c.get('deps');
  const user = requirePrincipal(c, ['user']);
  const ownerId = deps.config.instanceOwnerId;
  if (!ownerId || user.userId !== ownerId || (!isReviewAdmin(deps, user) && user.capability !== 'creator'))
    throw new HttpError(403, 'forbidden');
  return user.userId;
}
export function coreDaemon(
  deps: AppDeps,
  daemon: 'core' | 'pc',
): { client: AiurClient; repo?: { owner: string; name: string } } | null {
  const entry = deps.registry.coreAiurClients.find((item) => item.id === daemon);
  const client = entry?.client ?? (daemon === 'core' ? deps.registry.coreAiurClient : null);
  return client
    ? { client, repo: entry?.repo ?? (daemon === 'core' ? deps.config.coreRepo : deps.config.pcCoreRepo) }
    : null;
}
async function coreCall<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof AiurHttpError && error.status === 409) throw new HttpError(409, 'core_conflict');
    throw new HttpError(502, 'core_daemon_unavailable');
  }
}
function open(decision: Decision): boolean {
  return (
    isForCreator(decision) &&
    ['open', 'pending', 'deferred'].includes(decision.decision_status) &&
    !decision.answer &&
    !decision.active_answer
  );
}
function validated(decision: Decision): GameCommand {
  const command = open(decision) ? toGameCommand(decision) : null;
  if (!command || !command.ticket) throw new HttpError(404, 'command_not_found');
  return command;
}

export default new Hono<ApiBindings>()
  .get('/me/core-commands', async (c) => {
    requireCommandOwner(c);
    const user = requirePrincipal(c, ['user']);
    const principal = user.userId;
    const deps = c.get('deps');
    if (
      !deps.config.instanceOwnerId ||
      principal !== deps.config.instanceOwnerId ||
      (!isReviewAdmin(deps, user) && user.capability !== 'creator')
    )
      throw new HttpError(403, 'forbidden');
    if (aiurOff(deps)) return c.json({ commands: [], targets: [], targetsUnavailable: false, ...AIUR_OFF });
    const entries = deps.registry.coreAiurClients.length
      ? deps.registry.coreAiurClients
      : deps.registry.coreAiurClient
        ? [{ id: 'core' as const, client: deps.registry.coreAiurClient, repo: deps.config.coreRepo }]
        : [];
    if (!entries.length || !entries.some(({ id }) => id === 'core'))
      throw new HttpError(503, 'core_daemon_unavailable');
    let daemonUnavailable = false;
    const commands = (
      await Promise.all(
        entries.map(async ({ id, client, repo }) => {
          let decisions: Decision[];
          let isCoreTicket: (ticket: string) => boolean;
          try {
            isCoreTicket = await coreTicketFilter(deps, repo);
          } catch {
            daemonUnavailable = true;
            return [];
          }
          try {
            decisions = await client.decisions({}, AbortSignal.timeout(5000));
          } catch {
            if (id === 'core') throw new HttpError(502, 'core_daemon_unavailable');
            daemonUnavailable = true;
            return [];
          }
          const listed = await Promise.all(
            decisions
              .filter(
                (decision) => open(decision) && decision.ticket?.identifier && isCoreTicket(decision.ticket.identifier),
              )
              .map(async (decision) => {
                const command = toGameCommand(
                  decision,
                  await optionMediaFromAiur(
                    deps,
                    client,
                    decision,
                    (hash) => reviewMediaUrl(deps, 'core', hash, resourceOrigin(deps.config, c.req.raw)),
                    repo ? { ...repo, ticket: decision.ticket.identifier } : undefined,
                  ),
                );
                return command ? { ...command, source: 'core' as const, daemon: id } : null;
              }),
          );
          return withPhases(
            deps,
            repo,
            listed.filter((command) => command !== null),
          );
        }),
      )
    )
      .flat()
      .filter((command) => command !== null);
    const visible = coreUndismissed(deps.db, commands);
    await logReviewFeedRefresh(
      'core_commands',
      'core',
      visible.map((command) => ({ ticket: command.ticket!, id: command.decision_id, postedAt: command.opened_at })),
      deps.log,
      deps.reviewLogPath,
    );
    const workerResults = await Promise.all(
      entries.map(async ({ id, repo }) => ({
        id,
        workers: await reviewWorkers(deps, repo ?? null, id).catch(() => null),
      })),
    );
    const targets = workerResults.flatMap(({ id, workers }) =>
      (workers ?? [])
        .filter(
          (worker) =>
            worker.state === 'human-review' &&
            !commands.some((command) => command.daemon === id && command.ticket === worker.ticket),
        )
        .map((worker) => ({ source: 'core' as const, daemon: id, ticket: worker.ticket, title: worker.title })),
    );
    return c.json({
      commands: visible,
      targets,
      targetsUnavailable: workerResults.some(({ workers }) => workers === null) || daemonUnavailable,
    });
  })
  .post('/core/commands/:id/dismiss', async (c) => {
    const { client, daemon, repo } = owner(c);
    const deps = c.get('deps');
    const { version } = await parseBody(c, z.object({ version: z.number().int().positive() }));
    const command = validated(await coreCall(() => client.decision(c.req.param('id'))));
    if (command.version !== version) throw new HttpError(409, 'command_changed');
    if (!command.ticket || !(await coreTicketFilter(deps, repo, true))(command.ticket))
      throw new HttpError(404, 'command_not_found');
    const record = dismissInbox(deps.db, `core:${daemon}`, [
      { id: command.decision_id, version: command.version, ticket: command.ticket },
    ]);
    if (!record) throw new HttpError(409, 'command_dismissed');
    return c.json({ id: record.id, remainingMs: Math.max(0, dismissalDeadline(record.dismissedAt) - Date.now()) });
  })
  .delete('/core/inbox-dismissals/:id', (c) => {
    const { daemon } = owner(c);
    if (!undoInbox(c.get('deps').db, `core:${daemon}`, c.req.param('id')))
      throw new HttpError(409, 'dismissal_expired');
    return c.json({ status: 'restored' });
  })
  .get('/core/tickets/:ticket/state', async (c) => {
    const { client, repo } = owner(c);
    const ticket = c.req.param('ticket');
    if (!/^[1-9]\d{0,18}$/u.test(ticket)) throw new HttpError(400, 'invalid_ticket');
    if (!(await coreTicketFilter(c.get('deps'), repo, true))(ticket))
      throw new HttpError(404, 'review_ticket_not_found');
    const issue = await coreCall(() => client.issue(ticket));
    return c.json({ state: issue.status });
  })
  .get('/core/tickets/:ticket/conversation', async (c) => {
    const { client, repo, daemon } = owner(c);
    const ticket = c.req.param('ticket');
    if (!/^[1-9]\d{0,18}$/u.test(ticket) || !(await coreTicketFilter(c.get('deps'), repo, true))(ticket))
      throw new HttpError(404, 'review_ticket_not_found');
    const [progress, transcript, issue] = await Promise.allSettled([
      client.progress(ticket, 20, AbortSignal.timeout(10000)),
      client.ticketTranscript(ticket),
      Promise.resolve().then(() => client.issue(ticket)),
    ]);
    const updates = (progress.status === 'fulfilled' ? progress.value.events : []).flatMap((event) => {
      const text = [event.label, event.summary].find(
        (value): value is string => typeof value === 'string' && !!value.trim(),
      );
      return text ? [{ text, ...(typeof event.at === 'string' ? { at: event.at } : {}) }] : [];
    });
    const messages = (transcript.status === 'fulfilled' ? [...transcript.value.events].reverse() : [])
      .filter((event) => event.body.trim() && event.role === 'assistant')
      .map((event) => ({ text: event.body, ...(event.timestamp ? { at: event.timestamp } : {}) }));
    const sent = listSince(c.get('deps').sqlite, coreChatKey(daemon, repo!, ticket), 0, 10000).map((row) => ({
      text: row.text ?? '',
      at: row.at,
      actor: 'creator' as const,
      ...(row.mirrorState === 'pending' ? { pending: true, id: row.id } : {}),
    }));
    return c.json({
      messages: [...coreReviewHistory(c.get('deps'), daemon, repo!, ticket), ...sent, ...messages, ...updates]
        .sort((a, b) => (Date.parse(a.at ?? '') || 0) - (Date.parse(b.at ?? '') || 0))
        .map(({ at, ...message }) => {
          void at;
          return message;
        }),
      workerUnavailable: progress.status === 'rejected' || transcript.status === 'rejected',
      ...(issue.status === 'fulfilled' ? { workerState: issue.value.status } : {}),
    });
  })
  .post('/core/tickets/:ticket/conversation', async (c) => {
    const { client, repo, daemon } = owner(c);
    const ticket = c.req.param('ticket');
    if (!/^[1-9]\d{0,18}$/u.test(ticket) || !(await coreTicketFilter(c.get('deps'), repo, true))(ticket))
      throw new HttpError(404, 'review_ticket_not_found');
    const body = await parseBody(
      c,
      z.object({ text: z.string().trim().min(1).max(10000), id: z.string().regex(/^[a-zA-Z0-9-]{1,100}$/) }),
    );
    const deps = c.get('deps');
    const key = coreChatKey(daemon, repo!, ticket);
    const existing = getChatRow(deps.sqlite, body.id);
    if (existing && (existing.jobId !== key || existing.text !== body.text))
      throw new HttpError(409, 'message_id_conflict');
    if (existing?.mirrorState === 'sent') return c.json({ status: 'sent' });
    if (!existing)
      insertChatRow(deps.sqlite, {
        id: body.id,
        jobId: key,
        actor: 'creator',
        kind: 'text',
        text: body.text,
        mirrorState: 'pending',
      });
    const receipt = await client.message(ticket, body.text, body.id, AbortSignal.timeout(30000));
    if (receipt.warning) throw new HttpError(502, 'message_unconfirmed');
    markMirror(deps.sqlite, body.id, 'sent');
    return c.json({ status: 'sent' });
  })
  .post('/core/commands/:id/answer', async (c) => {
    const { client, principal, daemon, repo } = owner(c);
    const body = await parseBody(c, Answer);
    const id = c.req.param('id');
    const decision = await coreCall(() => client.decision(id));
    const command = isForCreator(decision) ? toGameCommand(decision) : null;
    if (!command || !command.ticket) throw new HttpError(404, 'command_not_found');
    if (inboxHidden(c.get('deps').db, `core:${daemon}`, command.decision_id, command.version))
      throw new HttpError(409, 'command_dismissed');
    if (!(await coreTicketFilter(c.get('deps'), repo, true))(command.ticket))
      throw new HttpError(404, 'command_not_found');
    if (!command.options.some((option) => option.id === body.option_id))
      throw new HttpError(400, 'command_option_invalid');
    if (body.review) {
      const problem = reviewProblem(command.options, body.review);
      if (problem) throw new HttpError(400, 'command_review_invalid', problem);
    }
    const deps = c.get('deps');
    if (
      body.advance &&
      (body.review?.reReview === true ||
        body.review?.notes?.trim() ||
        body.review?.liked_notes?.length ||
        body.review?.dislikes.length ||
        body.change_request ||
        body.option_id === 'needs_work')
    )
      throw new HttpError(400, 'command_advance_with_changes');
    const phase = body.advance ? await currentRung(deps, repo, command.ticket, body.advance) : undefined;
    // An advance with no other answer is the answer itself: an empty map that carries it.
    const fields =
      body.review || body.advance
        ? reviewDecisionFields(
            command.options,
            body.review ?? { likes: [], dislikes: [] },
            body.option_id,
            body.advance,
          )
        : undefined;
    const singlePick =
      body.advance === undefined &&
      body.review !== undefined &&
      body.review.likes.length === 1 &&
      body.review.likes[0] === body.option_id &&
      body.review.dislikes.length === 0 &&
      body.review.liked_notes === undefined &&
      body.review.notes === undefined &&
      body.review.reReview === undefined;
    const guard = body.review
      ? beginReviewAnswer(deps.db, daemon, command.ticket, `command:${id}:${body.version}`)
      : undefined;
    const pendingAdvance = phase
      ? {
          source: { kind: 'core' as const, id: daemon },
          repo: repo!,
          ticket: command.ticket,
          phase,
          key: `${id}:${body.version}`,
          decisionId: id,
          createdAt: new Date().toISOString(),
          principal,
          ...(fields && !singlePick ? { response: fields.response } : { option: body.option_id }),
        }
      : undefined;
    const pendingAdvanceId = pendingAdvance ? queueAdvance(deps, pendingAdvance) : undefined;
    const delivery: ReviewDelivery | undefined =
      body.review && !body.advance && repo
        ? {
            source: { kind: 'core', id: daemon },
            repo,
            ticket: command.ticket,
            decisionId: id,
            version: body.version,
            principal,
            ...(fields && !singlePick ? { response: fields.response } : { option: body.option_id }),
            text: `Creator review:\n${reviewMessage(command.options, body.review)}`,
          }
        : undefined;
    const deliveryId = delivery ? queueReviewDelivery(deps, delivery) : undefined;
    try {
      await client.answerAsCreator(id, {
        ticket: command.ticket!,
        principal,
        expected_version: body.version,
        idempotency_key: `${id}:${body.version}`,
        rationale: fields?.rationale ?? 'Creator answered the core review',
        ...(fields && !singlePick ? { response: fields.response } : { option: body.option_id }),
      });
    } catch (error) {
      if (pendingAdvanceId && error instanceof AiurHttpError && [400, 403, 404, 422].includes(error.status))
        discardAdvance(deps, pendingAdvanceId);
      if (guard && error instanceof AiurHttpError && [400, 403, 404, 422].includes(error.status))
        discardReviewAnswer(deps.db, daemon, command.ticket, guard);
      if (deliveryId && error instanceof AiurHttpError && [400, 403, 404, 422].includes(error.status))
        discardReviewDelivery(deps, deliveryId);
      if (error instanceof AiurHttpError && error.status === 409) {
        if (guard) {
          const latest = await client.decision(id).catch(() => null);
          if (
            latest &&
            !latest.answer &&
            !latest.active_answer &&
            ['open', 'deferred', 'pending'].includes(latest.decision_status)
          )
            discardReviewAnswer(deps.db, daemon, command.ticket, guard);
        }
        throw new HttpError(409, 'command_answer_conflict');
      }
      throw new HttpError(502, 'core_daemon_unavailable');
    }
    if (delivery && deliveryId)
      await deliverReview(deps, deliveryId, delivery, client).catch((error: unknown) =>
        deps.log({ event: 'command_review_delivery_failed', error: (error as Error).name }),
      );
    if (body.review) {
      const episode = await readReviewEpisode(deps.registry.reviewEpisode, repo, command.ticket, [
        'agent:human-review',
      ]);
      if (guard) bindReviewEpisode(deps.db, daemon, command.ticket, guard, episode);
    }
    const advanced =
      pendingAdvance && pendingAdvanceId
        ? await deliverQueuedAdvance(deps, pendingAdvanceId, pendingAdvance, client)
        : undefined;
    return c.json({ status: 'answered', ...(advanced === undefined ? {} : { advanced }) });
  })
  .post('/core/tickets/:ticket/missing-review', async (c) => {
    const { client, daemon, repo } = owner(c);
    const ticket = c.req.param('ticket');
    if (!/^[1-9]\d{0,18}$/u.test(ticket)) throw new HttpError(400, 'invalid_ticket');
    const workers = await reviewWorkers(c.get('deps'), repo, daemon);
    const deps = c.get('deps');
    const episode = await readReviewEpisode(deps.registry.reviewEpisode, repo, ticket, ['agent:human-review']);
    if (episode === undefined) throw new HttpError(503, 'review_episode_unavailable');
    if (episode === null) throw new HttpError(404, 'review_ticket_not_found');
    await reconcilePendingCommands(deps.db, daemon, ticket, episode, client);
    await reconcileReviewEpisode(deps.db, daemon, ticket, episode);
    if (reviewAnswerPending(deps.db, daemon, ticket)) throw new HttpError(409, 'review_answer_pending');
    if (!workers.some((worker) => worker.ticket === ticket && worker.state === 'human-review'))
      throw new HttpError(404, 'review_ticket_not_found');
    const decisions = await coreCall(() => client.decisions({ ticket }, AbortSignal.timeout(5000)));
    if (
      decisions.some((decision) => decision.ticket.identifier === ticket && open(decision) && toGameCommand(decision))
    )
      throw new HttpError(409, 'review_present');
    const receipt = await coreCall(() =>
      client.message(
        ticket,
        'This ticket needs a creator review, but no review media was posted. Please post a review with media.',
        `core-review-target:${ticket}:${episode.split('@')[0]}`,
        AbortSignal.timeout(15000),
      ),
    );
    if (receipt.warning) throw new HttpError(502, 'message_unconfirmed');
    return c.json({ status: 'asked' });
  })
  .post('/core/commands/:id/missing-media', async (c) => {
    const { client, repo } = owner(c);
    const decision = await coreCall(() => client.decision(c.req.param('id')));
    const command = validated(decision);
    if (!(await coreTicketFilter(c.get('deps'), repo, true))(command.ticket!))
      throw new HttpError(404, 'command_not_found');
    if (!hasMissingDeclaredMedia(decision, command)) throw new HttpError(409, 'media_present');
    const receipt = await coreCall(() =>
      client.message(
        command.ticket!,
        'This creator review is missing media. Please add media for every option and resend it.',
        `review-media:${command.decision_id}:${command.version}`,
        AbortSignal.timeout(15000),
      ),
    );
    if (receipt.warning) throw new HttpError(502, 'message_unconfirmed');
    return c.json({ status: 'asked' });
  });

async function reviewWorkers(
  deps: import('../app/types.js').AppDeps,
  repo: { owner: string; name: string } | null = deps.config.coreRepo ?? null,
  source = 'core',
): Promise<{ ticket: string; title: string; state: string }[]> {
  if (!repo || !deps.registry.trackerTickets) throw new HttpError(503, 'core_tracker_unavailable');
  let snapshot: Awaited<ReturnType<NonNullable<typeof deps.registry.trackerTickets>>>;
  try {
    snapshot = await deps.registry.trackerTickets(repo, 'open');
  } catch {
    throw new HttpError(503, 'core_tracker_unavailable');
  }
  if (snapshot.stale) throw new HttpError(503, 'core_tracker_unavailable');
  const repoName = `${repo.owner}/${repo.name}`.toLowerCase();
  const scopes = deps.db
    .select()
    .from(schema.games)
    .all()
    .filter(
      (game) =>
        game.githubOwner && game.githubRepo && `${game.githubOwner}/${game.githubRepo}`.toLowerCase() === repoName,
    )
    .map((game) => ticketScope(deps.db, game.id, game.slug ?? '', repoName));
  const coreTickets = snapshot.tickets.filter(
    (ticket) =>
      !ticket.labels.some((label) => label.startsWith('game:')) &&
      !scopes.some((scope) => belongsToGame(ticket, scope)),
  );
  retainReviewTickets(
    deps.db,
    source,
    new Set(
      coreTickets.filter((ticket) => ticket.labels.includes('agent:human-review')).map((ticket) => ticket.ticket),
    ),
  );
  return coreTickets
    .filter((ticket) => ticket.labels.includes('agent:human-review'))
    .map((ticket) => ({ ticket: ticket.ticket, title: ticket.title, state: 'human-review' }));
}

// Declared media may still be copying: never tell the worker it is missing until a card has no source at all.
export function hasMissingDeclaredMedia(decision: Decision, command: GameCommand): boolean {
  return command.options.some((option) => {
    if (option.playable) return false;
    const raw = decision.options.find((item) => item.id === option.id);
    return !(raw?.media ?? []).some(
      (media) =>
        ['image', 'animated_image', 'video', 'audio'].includes(media.kind ?? '') &&
        Boolean(media.locator?.value || media.locator?.attachment_id),
    );
  });
}
