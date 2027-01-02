import { createHash } from 'node:crypto';

import { schema } from '@ogm/db';
import { and, eq, like } from 'drizzle-orm';
import type { Context } from 'hono';

import { aiurOff } from '../app/aiur-switch.js';
import { resourceOrigin } from '../app/browser-origins.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { accessGeneration } from '../games/access-generation.js';
import { isOwner, type GameRow } from '../games/games.js';
import { isReviewAdmin } from '../games/review-admin.js';
import { roundDecisions } from '../review-rounds/answer-guard.js';
import { listTicketReviews } from '../reviews/store.js';
import { pageConversation, type ConversationEntry } from './conversation-page.js';
import { sentMessages } from './creator-messages.js';
import type { gameTicketChat } from './routes.js';
import { creatorDecision, pickNotes, ticketReplies } from './ticket-replies.js';
import { workReader, workRef } from './work-view.js';

type Chat = Awaited<ReturnType<typeof gameTicketChat>>;
type Deps = ApiBindings['Variables']['deps'];

// A stable id for a line that has none of its own, so repeated reads merge instead of repeating it.
const hashId = (prefix: string, ...parts: (string | undefined)[]) =>
  `${prefix}:${createHash('sha256')
    .update(parts.map((part) => part ?? '').join('\n'))
    .digest('hex')
    .slice(0, 16)}`;

// The run history is the owner's (and a review admin's): other editors and QA readers see the chat without it.
function seesRunHistory(c: Context<ApiBindings>, game: GameRow): boolean {
  const principal = requirePrincipal(c, ['user']);
  return (
    principal.capability === 'creator' &&
    (isOwner(c.get('deps').db, game, principal.userId) || isReviewAdmin(c.get('deps'), principal))
  );
}

// The creator's review answers on this ticket: card reviews, round verdicts, and preview verdicts.
function creatorReviews(deps: Deps, gameId: string, ticket: string): ConversationEntry[] {
  const ledger = listTicketReviews(deps.db, gameId, ticket);
  const reviews = ledger
    .map((review) => ({
      id: hashId('review', review.decision_id, review.at),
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
    .where(and(eq(schema.reviewRounds.gameId, gameId), eq(schema.reviewRounds.ticket, ticket)))
    .all()
    .filter(
      (round) =>
        round.verdict &&
        round.verdictAt &&
        !ledger.some((review) => {
          try {
            return Object.values(roundDecisions(deps.db, round)).flat().includes(review.decision_id);
          } catch {
            return false;
          }
        }),
    )
    .map((round) => ({
      id: `round:${round.id}`,
      text: [
        round.verdict === 'approved' ? 'Looks right' : round.verdict === 'needs_work' ? 'Needs changes' : 'Stop',
        round.notes,
      ]
        .filter(Boolean)
        .join('\n'),
      at: round.verdictAt!,
      ...creatorDecision(round.id, round.notes ?? ''),
    }));
  const previews = deps.db
    .select()
    .from(schema.appMeta)
    .where(like(schema.appMeta.key, 'review:preview-verdict:%'))
    .all()
    .flatMap((row) => {
      try {
        const value = JSON.parse(row.value) as { gameId?: string; ticket?: string; message?: string; at?: string };
        return value.gameId === gameId && value.ticket === ticket && value.message
          ? [{ id: `preview:${row.key}`, text: value.message, at: value.at, actor: 'creator' as const }]
          : [];
      } catch {
        return [];
      }
    });
  return [...reviews, ...rounds, ...previews];
}

/**
 * One page of a ticket's conversation and the access it was read under (#4799). That is taken first, so rights that
 * change meanwhile never count for the page.
 */
export async function readTicketConversation(c: Context<ApiBindings>, game: GameRow, chat: Chat) {
  const access = { access_generation: accessGeneration(c, game) };
  return { ...(await conversationPage(c, game, chat)), ...access };
}

/**
 * One page of a ticket's conversation, newest page by default and older pages by `?before=`: the creator's messages and
 * reviews, the ticket's shared comments, and the worker's own history (its run logs through the work runner while
 * aiur is off, aiur's progress and replies while it is on).
 */
async function conversationPage(c: Context<ApiBindings>, game: GameRow, chat: Chat) {
  const deps = c.get('deps');
  const { ticket, key, repo: real } = chat;
  const page = { before: c.req.query('before'), limit: c.req.query('limit') };
  const sent = await sentMessages(deps, key, game.id, resourceOrigin(deps.config, c.req.raw));
  const own = [...sent, ...creatorReviews(deps, game.id, ticket)];
  if (!real) return { ...pageConversation(own, page), workerUnavailable: false };
  const { scope, read, ...repo } = real;
  const comments = (await read(repo, ticket, [...scope.slugs], scope.owned.has(ticket))).map((comment) => ({
    ...comment,
    id: comment.id ?? hashId('comment', comment.at, comment.text),
  }));
  const known = [...comments, ...own];
  const runner = workReader(deps);
  // With aiur off the worker's story is its run logs; the ticket's own discussion and the creator's lines frame it.
  if (aiurOff(deps)) {
    if (!runner?.history || !seesRunHistory(c, game))
      return { ...pageConversation(known, page), workerUnavailable: false };
    const history = await runner.history(workRef(repo, ticket)).then(
      (entries) =>
        entries.map(({ id, at, kind, text }) => ({ id: `log:${id}`, at, text, ...(kind === 'step' ? { kind } : {}) })),
      () => undefined,
    );
    return { ...pageConversation([...known, ...(history ?? [])], page), workerUnavailable: history === undefined };
  }
  try {
    const client = await deps.aiurClientForGame(game.id);
    const [progress, transcript, issue] = await Promise.allSettled([
      client.progress(ticket, 20, AbortSignal.timeout(10000)),
      client.ticketTranscript(ticket),
      Promise.resolve().then(() => client.issue(ticket)),
    ]);
    const updates = (progress.status === 'fulfilled' ? progress.value.events : []).flatMap((event) => {
      const text = [event.label, event.summary].find(
        (value): value is string => typeof value === 'string' && !!value.trim(),
      );
      const at = typeof event.at === 'string' ? event.at : undefined;
      return text ? [{ id: hashId('progress', at, text), text, ...(at ? { at } : {}) }] : [];
    });
    const replies = ticketReplies(transcript.status === 'fulfilled' ? transcript.value.events : []).map((reply) => ({
      ...reply,
      id: hashId('reply', reply.at, reply.text),
    }));
    return {
      ...pageConversation([...known, ...updates, ...replies], page),
      workerUnavailable: progress.status === 'rejected' || transcript.status === 'rejected',
      ...(issue.status === 'fulfilled' ? { workerState: issue.value.status } : {}),
    };
  } catch {
    return { ...pageConversation(known, page), workerUnavailable: true };
  }
}
