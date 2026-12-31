import type { AiurClient } from '@ogm/aiur-client';
import { schema, type Db } from '@ogm/db';
import { and, eq, isNull } from 'drizzle-orm';
import { CARD_INBOX, inboxDismissals, inboxMessageKey, settleInbox } from '../commands/dismissals.js';
import { findRaised } from '../agent-work/raised.js';
import { markReviewAnswered } from './answer-guard.js';
import { dismissalDeadline } from './dismissal-deadline.js';
import { latestRoundForTicket, type ReviewRound } from './store.js';
import { isQaGame, isQaReviewTicket } from '../qa/state.js';
import { inboxSource, itemSource, type DeliverySource } from './pending-source.js';
import { logSourceUnverified } from './source-unverified.js';

type Dependencies = {
  db: Db;
  clientForGame: (gameId: string) => Promise<AiurClient>;
  clientForInboxSource?: (source: string) => Promise<AiurClient>;
  settlePreviewDismissal?: (gameId: string, ticket: string, buildId: string, at: string) => Promise<void>;
  mayDeliver?: (source: string, ticket: string) => Promise<boolean>;
  sourceMatches?: (source: string, repo: string, daemon: string) => boolean | Promise<boolean>;
  backgroundDeliveries?: boolean;
  log: (line: Record<string, unknown>) => void;
};
type Context = {
  deps: Dependencies;
  now: () => number;
  attempt: (group: string, key: string) => boolean;
  order: <T>(group: string, rows: T[], key: (row: T) => string) => T[];
};

async function hasSource(
  ctx: Context,
  source: string,
  ticket: string,
  origin: DeliverySource | null,
  kind: string,
  id: string,
): Promise<boolean> {
  if (source.startsWith('game:') && isQaReviewTicket(ticket) && isQaGame(ctx.deps.db, source.slice(5))) return true;
  const verified = Boolean(
    origin && ctx.deps.sourceMatches && (await ctx.deps.sourceMatches(source, origin.repo, origin.daemon)),
  );
  if (!verified) logSourceUnverified(ctx.deps.log, kind, id);
  return verified;
}

async function sendToRound(ctx: Context, round: ReviewRound, message: string, key: string): Promise<boolean> {
  const client = await ctx.deps.clientForGame(round.gameId);
  const tickets: string[] = round.track === 'prototype-publish' ? JSON.parse(round.sourceTickets) : [round.ticket];
  if (!tickets.length) tickets.push(round.ticket);
  const source = `game:${round.gameId}`;
  const origin = itemSource(ctx.deps.db, round.gameId, 'round', round.id, round.ticket);
  let allSent = true;
  for (const ticket of tickets) {
    if (
      !(await hasSource(ctx, source, ticket, origin, 'round', round.id)) ||
      (ctx.deps.mayDeliver && !(await ctx.deps.mayDeliver(source, ticket))) ||
      !(await hasSource(ctx, source, ticket, origin, 'round', round.id))
    ) {
      allSent = false;
      continue;
    }
    const receipt = await client.message(ticket, message, `${key}:${ticket}`, AbortSignal.timeout(15000));
    if (receipt.warning) throw new Error('message_unconfirmed');
  }
  return allSent;
}

async function deliverRoundDismissals(ctx: Context) {
  const { deps, now } = ctx;
  const rows = deps.db
    .select({ dismissal: schema.reviewDismissals, round: schema.reviewRounds })
    .from(schema.reviewDismissals)
    .innerJoin(schema.reviewRounds, eq(schema.reviewDismissals.roundId, schema.reviewRounds.id))
    .where(isNull(schema.reviewDismissals.deliveredAt))
    .all();
  for (const { dismissal, round } of ctx.order('round', rows, ({ round }) => `round:${round.id}`)) {
    if (
      !Number.isFinite(Date.parse(dismissal.dismissedAt)) ||
      now() < dismissalDeadline(dismissal.dismissedAt) ||
      !ctx.attempt('round', `round:${round.id}`)
    )
      continue;
    try {
      if (
        !(await sendToRound(
          ctx,
          round,
          `Review round ${round.id} was dismissed by the creator. Verdict: dismissed.`,
          `review-dismissed:${round.id}`,
        ))
      )
        continue;
      deps.db.transaction((tx) => {
        const updated = tx
          .update(schema.reviewDismissals)
          .set({ deliveredAt: new Date(now()).toISOString() })
          .where(
            and(eq(schema.reviewDismissals.roundId, dismissal.roundId), isNull(schema.reviewDismissals.deliveredAt)),
          )
          .run();
        if (
          updated.changes &&
          round.track !== 'prototype-publish' &&
          latestRoundForTicket(tx, round.gameId, round.ticket)?.id === round.id
        )
          markReviewAnswered(tx, round.gameId, round.ticket);
      });
    } catch (error) {
      deps.log({ event: 'review_dismissal_delivery_error', roundId: round.id, error: (error as Error).name });
    }
  }
}

async function deliverPreviewDismissals(ctx: Context) {
  const { deps, now } = ctx;
  const rows = deps.db
    .select()
    .from(schema.previewDismissals)
    .where(isNull(schema.previewDismissals.deliveredAt))
    .all();
  for (const item of ctx.order('preview', rows, (row) => `preview:${row.buildId}`)) {
    if (
      !Number.isFinite(Date.parse(item.dismissedAt)) ||
      now() < dismissalDeadline(item.dismissedAt) ||
      !ctx.attempt('preview', `preview:${item.buildId}`)
    )
      continue;
    try {
      const source = `game:${item.gameId}`;
      const origin = itemSource(deps.db, item.gameId, 'preview', item.buildId, item.ticket);
      if (!(await hasSource(ctx, source, item.ticket, origin, 'preview', item.buildId))) continue;
      if (deps.mayDeliver && !(await deps.mayDeliver(source, item.ticket))) continue;
      const client = await deps.clientForGame(item.gameId);
      if (!(await hasSource(ctx, source, item.ticket, origin, 'preview', item.buildId))) continue;
      const receipt = await client.message(
        item.ticket,
        `Preview ${item.buildId} was dismissed by the creator. Verdict: dismissed.`,
        `preview-dismissed:${item.buildId}`,
        AbortSignal.timeout(15000),
      );
      if (receipt.warning) throw new Error('message_unconfirmed');
      const at = new Date(now()).toISOString();
      if (deps.settlePreviewDismissal) await deps.settlePreviewDismissal(item.gameId, item.ticket, item.buildId, at);
      else
        deps.db
          .update(schema.previewDismissals)
          .set({ deliveredAt: at })
          .where(eq(schema.previewDismissals.buildId, item.buildId))
          .run();
    } catch (error) {
      deps.log({ event: 'preview_dismissal_delivery_error', buildId: item.buildId, error: (error as Error).name });
    }
  }
}

async function deliverOlderFeedback(ctx: Context) {
  const { deps, now } = ctx;
  const rows = deps.db
    .select({ feedback: schema.olderReviewFeedback, round: schema.reviewRounds })
    .from(schema.olderReviewFeedback)
    .innerJoin(schema.reviewRounds, eq(schema.olderReviewFeedback.roundId, schema.reviewRounds.id))
    .where(isNull(schema.olderReviewFeedback.deliveredAt))
    .all();
  for (const { feedback, round } of ctx.order('feedback', rows, ({ round }) => `feedback:${round.id}`)) {
    if (!ctx.attempt('feedback', `feedback:${round.id}`)) continue;
    try {
      const message = `Feedback on older review round ${round.id}: ${feedback.verdict}.${feedback.notes ? `\n${feedback.notes}` : ''}${feedback.reReview === null ? '' : `\nRe-review: ${feedback.reReview ? 'requested' : 'not requested'}.`}\nThe newer round remains in control of the workflow.`;
      if (!(await sendToRound(ctx, round, message, `older-review-feedback:${round.id}`))) continue;
      deps.db
        .update(schema.olderReviewFeedback)
        .set({ deliveredAt: new Date(now()).toISOString() })
        .where(and(eq(schema.olderReviewFeedback.roundId, round.id), isNull(schema.olderReviewFeedback.deliveredAt)))
        .run();
    } catch (error) {
      deps.log({ event: 'older_review_feedback_delivery_error', roundId: round.id, error: (error as Error).name });
    }
  }
}

async function deliverInboxDismissals(ctx: Context) {
  const { deps, now } = ctx;
  for (const record of ctx.order('inbox', inboxDismissals(deps.db), (row) => `inbox:${row.id}`)) {
    if (
      record.deliveredAt ||
      record.source === CARD_INBOX ||
      // The agent that raised it reads the dismissal itself; no worker waits for a message.
      record.commands.every(({ id }) => findRaised(deps.db, record.source.slice('game:'.length), id)) ||
      now() < dismissalDeadline(record.dismissedAt) ||
      !ctx.attempt('inbox', `inbox:${record.id}`)
    )
      continue;
    try {
      const client = record.source.startsWith('game:')
        ? await deps.clientForGame(record.source.slice(5))
        : await deps.clientForInboxSource?.(record.source);
      if (!client) throw new Error('inbox_daemon_unavailable');
      const origin = inboxSource(deps.db, record);
      let allSent = record.commands.length > 0;
      for (const command of record.commands) {
        if (
          !(await hasSource(ctx, record.source, command.ticket, origin, 'inbox_dismissal', record.id)) ||
          (deps.mayDeliver && !(await deps.mayDeliver(record.source, command.ticket))) ||
          !(await hasSource(ctx, record.source, command.ticket, origin, 'inbox_dismissal', record.id))
        ) {
          allSent = false;
          continue;
        }
        const receipt = await client.message(
          command.ticket,
          `The creator dismissed review question ${command.id}. Verdict: dismissed.`,
          inboxMessageKey(record, command),
          AbortSignal.timeout(15000),
        );
        if (receipt.warning) throw new Error('message_unconfirmed');
      }
      if (allSent) settleInbox(deps.db, record, new Date(now()).toISOString());
    } catch (error) {
      deps.log({ event: 'inbox_dismissal_delivery_error', id: record.id, error: (error as Error).name });
    }
  }
}

export function createPendingDeliveries(deps: Dependencies, now: () => number) {
  const lastAttempt = new Map<string, number>();
  const cursor = new Map<string, string>();
  let nextGroup = 0;
  return async () => {
    for (const [key, at] of lastAttempt) if (now() - at >= 60_000) lastAttempt.delete(key);
    let attempted = 0;
    const attempt = (group: string, key: string) => {
      if (deps.backgroundDeliveries && (attempted >= 10 || lastAttempt.has(key))) return false;
      if (deps.backgroundDeliveries) {
        lastAttempt.set(key, now());
        cursor.set(group, key);
      }
      attempted++;
      return true;
    };
    const order = <T>(group: string, rows: T[], key: (row: T) => string): T[] => {
      const last = cursor.get(group);
      const index = last === undefined ? -1 : rows.findIndex((row) => key(row) === last);
      return index < 0 ? rows : [...rows.slice(index + 1), ...rows.slice(0, index + 1)];
    };
    const ctx = { deps, now, attempt, order };
    const deliveries = [deliverRoundDismissals, deliverPreviewDismissals, deliverOlderFeedback, deliverInboxDismissals];
    const start = deps.backgroundDeliveries ? nextGroup++ % deliveries.length : 0;
    for (const deliver of [...deliveries.slice(start), ...deliveries.slice(0, start)]) await deliver(ctx);
  };
}
