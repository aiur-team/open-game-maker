import { resourceOrigin } from '../app/browser-origins.js';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { MAX_CHAT_ATTACHMENTS, MAX_IMAGE_ATTACHMENT_BYTES } from '@ogm/contracts';
import { and, eq, inArray, isNull, like } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { listGameCommands } from '../commands/list.js';
import { toGameCommand } from '../commands/aiur.js';
import { isForCreator } from '../job-commands/correlate.js';
import {
  readReviewEpisode,
  reconcileReviewEpisode,
  reconcilePendingCommands,
  reconcilePendingPreviews,
  retainReviewTickets,
  reviewAnswerPending,
} from '../review-rounds/answer-guard.js';
import { listEditorPreviews, listPreviewHistory, listPreviews } from '../previews/store.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { HttpError } from '../app/errors.js';
import { authorizedActivityGame, authorizedCreatorReviewGame, authorizedReviewGame } from '../games/authorize.js';
import { requirePrincipal } from '../app/principal.js';
import { daemonWorkers } from './daemon-workers.js';
import { AIUR_OFF, aiurOff } from '../app/aiur-switch.js';
import { logIncomplete, sourceError } from './incomplete-log.js';
import { recentCompletions } from './completions.js';
import { belongsToGame, ticketScope } from './scope.js';
import { isQaGame, qaTicketChatKey } from '../qa/state.js';
import type { GameRow } from '../games/games.js';
import { qaCompleted, qaWorkers } from '../qa/tickets.js';
import { AiurHttpError } from '@ogm/aiur-client';
import type { BlobHash } from '@ogm/blob-store';
import { reviewMediaUrl } from '../blobs/review-url.js';
import { ownsTicket, ticketDetailView } from './detail.js';
import { getChatRow, insertChatRow, markMirror } from '../build-chat/store.js';
import {
  attachmentType,
  claimAttachments,
  displayName,
  getAttachment,
  messageAttachments,
  readBlob,
  storeAttachment,
  toChatAttachment,
} from '../build-chat/attachments.js';
import { readBoundedBody } from '../app/read-body.js';
import { listTicketReviews } from '../reviews/store.js';
import { creatorDecision, pickNotes, ticketReplies } from './ticket-replies.js';
import { orderConversation, sentMessages } from './creator-messages.js';
import { completedOutcomes, reviewTickets, workDetail, workReader, workRef, workRows } from './work-view.js';
const AIUR_BODY_BUDGET = 7_500_000;
const MessageBody = z.object({
  text: z.string().max(10000),
  id: z.string().regex(/^[a-zA-Z0-9-]{1,100}$/),
  attachments: z.array(z.string().min(1).max(100)).max(MAX_CHAT_ATTACHMENTS).optional(),
});
const ticketChatKey = (gameId: string, repo: { owner: string; name: string }, ticket: string) =>
  `ticket:${gameId}:${repo.owner.toLowerCase()}/${repo.name.toLowerCase()}:${ticket}`;

export const prefix = '/api/v1';
const routes = new Hono<ApiBindings>().get('/games/:gameId/workers', async (c) => {
  const activity = c.req.query('activity') === '1';
  const game = activity ? authorizedActivityGame(c) : authorizedReviewGame(c);
  const deps = c.get('deps');
  const history = game.slug ? recentCompletions(deps.db, game.slug) : { cursor: 0, completed: [] };
  // The QA game (#859) has no repository and no workers.
  if (isQaGame(deps.db, game.id))
    return c.json({ workers: qaWorkers(deps), daemonUnavailable: false, trackerStale: false, ...history });
  const repo = game.githubOwner && game.githubRepo ? { owner: game.githubOwner, name: game.githubRepo } : undefined;
  const activeJob = deps.db
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(and(eq(schema.jobs.gameId, game.id), inArray(schema.jobs.state, ['admitted', 'filed', 'running'])))
    .get();
  // A game without a linked repository has no daemon or tracker tickets yet.
  if (!game.githubOwner && !game.githubRepo) {
    logIncomplete(deps.log, game.id, activeJob ? { repo: 'unlinked' } : {});
    return c.json({ workers: [], daemonUnavailable: Boolean(activeJob), trackerStale: false, ...history });
  }
  if (!repo || !game.slug || !deps.registry.trackerTickets) {
    logIncomplete(deps.log, game.id, { repo: 'ticket_scope_unavailable' });
    throw new HttpError(503, 'ticket_scope_unavailable');
  }
  const scope = ticketScope(deps.db, game.id, game.slug, `${repo.owner}/${repo.name}`);
  // Fail closed if the tracker is unavailable: a shared daemon may contain another game's tickets.
  const snapshot = await deps.registry.trackerTickets(repo, 'open').catch((error: unknown) => {
    logIncomplete(deps.log, game.id, { tracker: sourceError(error) });
    return null;
  });
  // No tracker read lists no worker (still fail closed), and answers stale rather than failing the whole page.
  if (!snapshot) return c.json({ workers: [], daemonUnavailable: false, trackerStale: true, ...history });
  const tickets = snapshot.tickets.filter((ticket) => belongsToGame(ticket, scope));
  if (!snapshot.stale) retainReviewTickets(deps.db, game.id, new Set(reviewTickets(tickets, scope.slugs)));
  const runner = workReader(deps);
  if (runner) {
    const { workers, failed } = await workRows(runner, repo, tickets, scope, { activity, stale: snapshot.stale });
    logIncomplete(deps.log, game.id, {
      ...(failed ? { work: failed } : {}),
      ...(snapshot.stale ? { tracker: 'stale' } : {}),
    });
    const daemonUnavailable = failed > 0;
    return c.json({ workers, daemonUnavailable, trackerStale: snapshot.stale, ...history, aiur: AIUR_OFF.source });
  }
  const allowed = new Map((snapshot.stale ? [] : tickets).map((ticket) => [ticket.ticket, ticket]));
  const observed = new Set(snapshot.tickets.map((ticket) => ticket.ticket));
  const { workers, daemonUnavailable, daemonError } = await daemonWorkers(
    deps,
    game.id,
    repo,
    !snapshot.stale && tickets.length === 0 && !activeJob,
  );
  const lookupIds = new Set([
    ...(snapshot.stale ? tickets.map((ticket) => ticket.ticket) : []),
    ...workers.filter((worker) => !observed.has(worker.ticket)).map((worker) => worker.ticket),
  ]);
  let lookupUnavailable = false;
  if (deps.registry.trackerTicket) {
    const results = await Promise.allSettled(
      [...lookupIds].map((ticket) => deps.registry.trackerTicket!(repo, ticket)),
    );
    for (const result of results) {
      if (result.status === 'rejected') {
        lookupUnavailable = true;
        continue;
      }
      if (result.value && belongsToGame(result.value, scope)) allowed.set(result.value.ticket, result.value);
    }
  } else if (lookupIds.size) lookupUnavailable = true;
  // The creator only sees fewer builds; the log names the source that failed.
  logIncomplete(deps.log, game.id, {
    ...(daemonUnavailable ? { daemon: daemonError } : {}),
    ...(lookupUnavailable ? { lookup: lookupIds.size } : {}),
    ...(snapshot.stale ? { tracker: 'stale' } : {}),
  });
  const byTicket = new Map(
    workers
      .filter((worker) => allowed.has(worker.ticket))
      .map((worker) => [worker.ticket, { ...worker, title: allowed.get(worker.ticket)?.title ?? worker.title }]),
  );
  for (const item of allowed.values()) {
    const states = item.labels
      .filter((label) => label.startsWith('agent:') || [...scope.slugs].some((slug) => label.startsWith(`${slug}:`)))
      .map((label) => label.replace(/^[^:]+:/, ''))
      .filter((state) =>
        [
          'human-review',
          'ci-wait',
          'merging',
          ...(activity ? ['todo', 'in-progress', 'rework', 'error', 'parked'] : []),
        ].includes(state),
      );
    if (states.length !== 1) continue;
    const prior = byTicket.get(item.ticket);
    if (prior?.running && prior.percent !== 100) {
      byTicket.set(item.ticket, { ...prior, state: 'in-progress' });
      continue;
    }
    if (prior?.startedAt && item.updatedAt && Date.parse(prior.startedAt) > Date.parse(item.updatedAt)) continue;
    byTicket.set(item.ticket, {
      ...prior,
      ticket: item.ticket,
      title: item.title,
      state: states[0],
      percent: null,
      etaSeconds: null,
      source: 'unknown',
    });
  }
  return c.json({
    workers: [...byTicket.values()],
    daemonUnavailable: daemonUnavailable || lookupUnavailable,
    trackerStale: snapshot.stale,
    ...history,
    ...(aiurOff(deps) ? { aiur: AIUR_OFF.source } : {}),
  });
});

routes.post('/games/:gameId/tickets/:ticket/missing-review', async (c) => {
  const game = authorizedCreatorReviewGame(c);
  const deps = c.get('deps');
  const repo = game.githubOwner && game.githubRepo ? { owner: game.githubOwner, name: game.githubRepo } : undefined;
  if (!repo || !game.slug || !deps.registry.trackerTickets) throw new HttpError(503, 'ticket_scope_unavailable');
  const scope = ticketScope(deps.db, game.id, game.slug, `${repo.owner}/${repo.name}`);
  const snapshot = await deps.registry.trackerTickets(repo, 'open');
  if (snapshot.stale) throw new HttpError(503, 'ticket_scope_unavailable');
  const ticket = snapshot.tickets.find((item) => item.ticket === c.req.param('ticket') && belongsToGame(item, scope));
  if (
    !ticket ||
    !ticket.labels.some(
      (label) => label === 'agent:human-review' || [...scope.slugs].some((slug) => label === `${slug}:human-review`),
    )
  )
    throw new HttpError(404, 'review_ticket_not_found');
  const episode = await readReviewEpisode(deps.registry.reviewEpisode, repo, ticket.ticket, [
    'agent:human-review',
    ...[...scope.slugs].map((slug) => `${slug}:human-review`),
  ]);
  if (episode === undefined) throw new HttpError(503, 'review_episode_unavailable');
  if (episode === null) throw new HttpError(404, 'review_ticket_not_found');
  const client = await deps.aiurClientForGame(game.id);
  await reconcilePendingCommands(deps.db, game.id, ticket.ticket, episode, client, deps.log);
  const previews = [...(await listEditorPreviews(deps, game.id)), ...(await listPreviewHistory(deps, game.id))];
  reconcilePendingPreviews(
    deps.db,
    game.id,
    ticket.ticket,
    episode,
    new Set(
      previews
        .filter((preview) => preview.ticket === ticket.ticket && preview.answered)
        .map((preview) => preview.buildId),
    ),
  );
  await reconcileReviewEpisode(deps.db, game.id, ticket.ticket, episode);
  if (reviewAnswerPending(deps.db, game.id, ticket.ticket)) throw new HttpError(409, 'review_answer_pending');
  const round = deps.db
    .select({ id: schema.reviewRounds.id })
    .from(schema.reviewRounds)
    .where(
      and(
        eq(schema.reviewRounds.gameId, game.id),
        eq(schema.reviewRounds.ticket, ticket.ticket),
        isNull(schema.reviewRounds.verdict),
      ),
    )
    .get();
  // Do not report a missing review when the daemon cannot confirm its decision feed.
  const decisions = await client.decisions({}, AbortSignal.timeout(5000));
  if (
    round ||
    decisions.some(
      (decision) =>
        decision.ticket.identifier === ticket.ticket &&
        isForCreator(decision) &&
        toGameCommand(decision) !== null &&
        ['open', 'deferred', 'pending'].includes(decision.decision_status) &&
        !decision.answer &&
        !decision.active_answer,
    ) ||
    (await listGameCommands(deps, game)).some((command) => command.ticket === ticket.ticket) ||
    (await listPreviews(deps, game.id)).some((preview) => preview.ticket === ticket.ticket)
  )
    throw new HttpError(409, 'review_present');
  const receipt = await client.message(
    ticket.ticket,
    'This ticket needs a creator review, but no review media was posted. Please post a review with media.',
    `review-target:${ticket.ticket}:${episode.split('@')[0]}`,
    AbortSignal.timeout(15000),
  );
  if (receipt.warning) throw new HttpError(502, 'message_unconfirmed');
  return c.json({ status: 'asked' });
});

routes.get('/games/:gameId/tickets/completed', async (c) => {
  const game = authorizedReviewGame(c);
  const deps = c.get('deps');
  if (isQaGame(deps.db, game.id)) return c.json({ tickets: qaCompleted(deps), stale: false });
  const repo = game.githubOwner && game.githubRepo ? { owner: game.githubOwner, name: game.githubRepo } : undefined;
  if (!repo) return c.json({ tickets: [], stale: false });
  if (!game.slug || !deps.registry.trackerTickets) throw new HttpError(503, 'ticket_history_unavailable');
  const scope = ticketScope(deps.db, game.id, game.slug, `${repo.owner}/${repo.name}`);
  const snapshot = await deps.registry.trackerTickets(repo, 'closed').catch((error: unknown) => {
    logIncomplete(deps.log, game.id, { tracker: sourceError(error) });
    return null;
  });
  if (!snapshot) return c.json({ tickets: [], stale: true });
  const closed = snapshot.tickets.filter(
    (ticket) => ticket.closedAt && (!snapshot.stale || scope.owned.has(ticket.ticket)) && belongsToGame(ticket, scope),
  );
  const runner = workReader(deps);
  const outcomes = runner ? await completedOutcomes(runner, repo, closed) : null;
  const tickets = closed
    .map((ticket) => ({
      ticket: ticket.ticket,
      title: ticket.title,
      closedAt: ticket.closedAt,
      outcome: outcomes?.get(ticket.ticket) ?? ticket.outcome,
      url: ticket.url,
      jobId: scope.owned.get(ticket.ticket) ?? null,
    }))
    .sort((a, b) => b.closedAt!.localeCompare(a.closedAt!));
  return c.json({ tickets, stale: snapshot.stale });
});
// The ticket a creator may chat with, and the key its sent messages and uploads are stored under. A real game's ticket
// must be one of its own; the QA game's (#1417) must be a running ticket its QA aiur boundary serves.
async function chatTicket(c: Context<ApiBindings>, game: GameRow) {
  return gameTicketChat(c.get('deps'), game, c.req.param('ticket') ?? '');
}
export async function gameTicketChat(deps: AppDeps, game: GameRow, ticket: string) {
  if (isQaGame(deps.db, game.id)) {
    if (!qaWorkers(deps).some((worker) => worker.ticket === ticket)) throw new HttpError(404, 'ticket_not_found');
    return { ticket, key: qaTicketChatKey(game.id, ticket), repo: null };
  }
  const repo = game.githubOwner && game.githubRepo ? { owner: game.githubOwner, name: game.githubRepo } : undefined;
  if (!repo || !game.slug || !deps.registry.trackerTickets || !deps.registry.ticketConversation)
    throw new HttpError(503, 'ticket_scope_unavailable');
  const read = deps.registry.ticketConversation;
  const scope = ticketScope(deps.db, game.id, game.slug, `${repo.owner}/${repo.name}`);
  const owned = await ownsTicket(deps, repo, scope, ticket).catch(() => {
    throw new HttpError(503, 'ticket_scope_unavailable');
  });
  if (!owned) throw new HttpError(404, 'ticket_not_found');
  return { ticket, key: ticketChatKey(game.id, repo, ticket), repo: { ...repo, scope, read } };
}

routes.get('/games/:gameId/tickets/:ticket/conversation', async (c) => {
  const game = authorizedReviewGame(c);
  const deps = c.get('deps');
  const { ticket: ticketId, key, repo: real } = await chatTicket(c, game);
  const ledger = listTicketReviews(deps.db, game.id, ticketId);
  const reviews = ledger
    .map((review) => ({
      text: [
        ...review.likes.map(({ label, note }) => `Liked ${label}${note ? `: ${note}` : ''}`),
        ...review.dislikes.map(({ label, reason }) => `Disliked ${label}${reason ? `: ${reason}` : ''}`),
        review.notes,
      ]
        .filter(Boolean)
        .join('\n'),
      at: review.at,
      ...creatorDecision(review.id, pickNotes(review)),
    }))
    .filter((review) => review.text);
  const rounds = deps.db
    .select()
    .from(schema.reviewRounds)
    .where(and(eq(schema.reviewRounds.gameId, game.id), eq(schema.reviewRounds.ticket, ticketId)))
    .all()
    .filter(
      (round) =>
        round.verdict &&
        round.verdictAt &&
        !ledger.some((review) => {
          try {
            return (JSON.parse(round.decisionIds) as string[]).includes(review.decision_id);
          } catch {
            return false;
          }
        }),
    )
    .map((round) => ({
      text: [
        round.verdict === 'approved' ? 'Looks right' : round.verdict === 'needs_work' ? 'Needs work' : 'Stop',
        round.notes,
      ]
        .filter(Boolean)
        .join('\n'),
      at: round.verdictAt!,
      ...creatorDecision(round.id, round.notes ?? ''),
    }));
  const sent = await sentMessages(deps, key, game.id, resourceOrigin(deps.config, c.req.raw));
  const previews = deps.db
    .select()
    .from(schema.appMeta)
    .where(like(schema.appMeta.key, 'review:preview-verdict:%'))
    .all()
    .flatMap((row) => {
      try {
        const value = JSON.parse(row.value) as { gameId?: string; ticket?: string; message?: string; at?: string };
        return value.gameId === game.id && value.ticket === ticketId && value.message
          ? [{ text: value.message, at: value.at, actor: 'creator' as const }]
          : [];
      } catch {
        return [];
      }
    });
  if (!real)
    return c.json({
      messages: orderConversation([...sent, ...reviews, ...rounds, ...previews]),
      workerUnavailable: false,
    });
  const { scope, read, ...repo } = real;
  const comments = await read(repo, ticketId, [...scope.slugs], scope.owned.has(ticketId));
  const known = [...comments, ...sent, ...reviews, ...rounds, ...previews];
  // With aiur off there is no worker feed to read: the ticket's own discussion is the whole conversation.
  if (aiurOff(deps)) return c.json({ messages: orderConversation(known), workerUnavailable: false });
  try {
    const client = await deps.aiurClientForGame(game.id);
    const [progress, transcript, issue] = await Promise.allSettled([
      client.progress(ticketId, 20, AbortSignal.timeout(10000)),
      client.ticketTranscript(ticketId),
      Promise.resolve().then(() => client.issue(ticketId)),
    ]);
    const updates = (progress.status === 'fulfilled' ? progress.value.events : []).flatMap((event) => {
      const text = [event.label, event.summary].find(
        (value): value is string => typeof value === 'string' && !!value.trim(),
      );
      return text ? [{ text, ...(typeof event.at === 'string' ? { at: event.at } : {}) }] : [];
    });
    const replies = ticketReplies(transcript.status === 'fulfilled' ? transcript.value.events : []);
    return c.json({
      messages: orderConversation([...known, ...updates, ...replies]),
      workerUnavailable: progress.status === 'rejected' || transcript.status === 'rejected',
      ...(issue.status === 'fulfilled' ? { workerState: issue.value.status } : {}),
    });
  } catch {
    return c.json({ messages: orderConversation(known), workerUnavailable: true });
  }
});
// An image the creator attaches to a ticket message (#1417): re-encoded and stored like a build chat upload, then
// claimed by the message that sends it.
routes.post('/games/:gameId/tickets/:ticket/conversation/uploads', async (c) => {
  const game = authorizedCreatorReviewGame(c);
  const deps = c.get('deps');
  const { key } = await chatTicket(c, game);
  if (attachmentType(c.req.header('content-type')) !== 'image') throw new HttpError(415, 'unsupported_attachment_type');
  const length = c.req.header('content-length');
  if (length !== undefined && (!/^[0-9]+$/.test(length) || Number(length) > MAX_IMAGE_ATTACHMENT_BYTES))
    throw new HttpError(413, 'attachment_too_large');
  const bytes = await readBoundedBody(c.req.raw, MAX_IMAGE_ATTACHMENT_BYTES, 'attachment_too_large');
  if (bytes.byteLength === 0) throw new HttpError(400, 'empty_attachment');
  const row = await storeAttachment(deps.sqlite, deps.blobStore, {
    jobId: key,
    creatorId: requirePrincipal(c, ['user']).userId,
    type: 'image',
    name: displayName(c.req.header('x-file-name'), 'image'),
    bytes,
  });
  return c.json(toChatAttachment(row), 201);
});
routes.post('/games/:gameId/tickets/:ticket/conversation', async (c) => {
  const game = authorizedCreatorReviewGame(c);
  const deps = c.get('deps');
  const { ticket, key, repo } = await chatTicket(c, game);
  if (repo)
    await repo.read(
      { owner: repo.owner, name: repo.name },
      ticket,
      [...repo.scope.slugs],
      repo.scope.owned.has(ticket),
    );
  const body: unknown = await c.req.json().catch(() => null);
  const parsed = MessageBody.safeParse(body);
  if (!parsed.success || (!parsed.data.text.trim() && !parsed.data.attachments?.length))
    throw new HttpError(400, 'invalid_message');
  const message = parsed.data;
  const runner = repo ? workReader(deps) : null;
  // The work runner carries text only: refuse files rather than tell the creator they were sent.
  if (runner && message.attachments?.length) throw new HttpError(409, 'attachments_unsupported');
  const existing = getChatRow(deps.sqlite, message.id);
  if (existing && (existing.jobId !== key || existing.text !== message.text))
    throw new HttpError(409, 'message_id_conflict');
  if (existing?.mirrorState === 'sent') return c.json({ status: 'sent' });
  // aiur reads a request body of at most 8,000,000 bytes (Phoenix's default) and the files travel inline as base64, so
  // a message too big to deliver is refused before it is stored.
  const inline = (message.attachments ?? []).reduce(
    (total, id) => total + Math.ceil((getAttachment(deps.sqlite, id)?.bytes ?? 0) / 3) * 4,
    message.text.length,
  );
  if (!existing && inline > AIUR_BODY_BUDGET) throw new HttpError(413, 'attachments_too_large');
  // A retry keeps the files its first attempt claimed; a new message claims its uploads in the insert's transaction.
  const files = existing
    ? messageAttachments(deps.sqlite, message.id)
    : deps.sqlite.transaction(() => {
        const claimed = message.attachments?.length
          ? claimAttachments(deps.sqlite, {
              ids: message.attachments,
              jobId: key,
              creatorId: requirePrincipal(c, ['user']).userId,
              messageId: message.id,
            })
          : [];
        insertChatRow(deps.sqlite, {
          id: message.id,
          jobId: key,
          actor: 'creator',
          kind: 'text',
          text: message.text,
          mirrorState: 'pending',
        });
        return claimed;
      })();
  // aiur writes each file into the worker's workspace under `.aiur/inbox/` and names it in the message (aiur #8082).
  const attachments = await Promise.all(
    files.map(async (file) => {
      const bytes = await readBlob(deps.blobStore, file.blobHash);
      if (!bytes) throw new HttpError(500, 'attachment_missing');
      return {
        name: file.name.replace(/\.[^.]*$/u, '') + '.webp',
        mime_type: file.mime,
        data: bytes.toString('base64'),
      };
    }),
  );
  // The work runner leaves only an opaque pointer on GitHub; the text stays in OGM under the message's key.
  if (runner && repo) {
    await runner.message(workRef(repo, ticket), message.text.trim() || 'See attached.', message.id);
    markMirror(deps.sqlite, message.id, 'sent');
    return c.json({ status: 'sent' });
  }
  const client = await deps.aiurClientForGame(game.id);
  const receipt = await client.message(
    ticket,
    message.text.trim() || 'See attached.',
    message.id,
    AbortSignal.timeout(30000),
    attachments,
  );
  if (receipt.warning) throw new HttpError(502, 'message_unconfirmed');
  markMirror(deps.sqlite, message.id, 'sent');
  return c.json({ status: 'sent' });
});
routes.get('/games/:gameId/tickets/:ticket/detail', async (c) => {
  const game = c.req.query('activity') === '1' ? authorizedActivityGame(c) : authorizedReviewGame(c);
  const deps = c.get('deps');
  const ticket = c.req.param('ticket');
  if (!/^[\w-]{1,64}$/u.test(ticket)) throw new HttpError(404, 'ticket_not_found');
  if (!isQaGame(deps.db, game.id)) {
    const repo = game.githubOwner && game.githubRepo ? { owner: game.githubOwner, name: game.githubRepo } : undefined;
    if (!repo || !game.slug || !deps.registry.trackerTickets) throw new HttpError(503, 'ticket_scope_unavailable');
    const scope = ticketScope(deps.db, game.id, game.slug, `${repo.owner}/${repo.name}`);
    const owned = await ownsTicket(deps, repo, scope, ticket).catch(() => {
      throw new HttpError(503, 'ticket_scope_unavailable');
    });
    if (!owned) throw new HttpError(404, 'ticket_not_found');
    const runner = workReader(deps);
    if (runner)
      return c.json(
        await workDetail(deps, runner, repo, scope, ticket).catch(() => {
          throw new HttpError(503, 'ticket_detail_unavailable');
        }),
      );
  }
  const client = await deps.aiurClientForGame(game.id);
  const read = await client.ticketDetail(ticket, AbortSignal.timeout(10_000)).catch((error: unknown) => {
    if (error instanceof AiurHttpError && error.status === 404) throw new HttpError(404, 'ticket_not_found');
    throw new HttpError(503, 'ticket_detail_unavailable');
  });
  const sign = (hash: BlobHash) =>
    reviewMediaUrl(deps, `game:${game.id}`, hash, resourceOrigin(deps.config, c.req.raw));
  return c.json(await ticketDetailView(deps, client, ticket, sign, read, c.req.query('taskThumbnail') === '1'));
});
export default routes;
