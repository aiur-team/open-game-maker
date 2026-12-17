import { createHash } from 'node:crypto';
import { eq, like } from 'drizzle-orm';
import { schema } from '@ogm/db';
import type { AiurClient } from '@ogm/aiur-client';
import { ReviewAnswerPayload } from '@ogm/contracts';
import type { AppDeps } from '../app/types.js';
import { aiurReworkDelivery } from '../review-rounds/aiur-delivery.js';
import { getRound, latestPublishedPrototypeRound, latestRoundForTicket } from '../review-rounds/store.js';

export type ReviewDelivery = {
  source: { kind: 'game' | 'core'; id: string };
  repo: { owner: string; name: string };
  ticket: string;
  decisionId: string;
  version: number;
  principal: string;
  option?: string;
  response?: string;
  text: string;
  idempotencyKey?: string;
  reviewRoundId?: string;
};
const prefix = 'command:review-delivery:';
const historyPrefix = 'command:review-history:';
const donePrefix = 'command:review-delivered:';
const modePrefix = 'command:review-mode:';
const inFlight = new Set<string>();
let retryOffset = 0;
const historyScope = (daemon: string, repo: { owner: string; name: string }, ticket: string) =>
  `${historyPrefix}${daemon}:${repo.owner.toLowerCase()}/${repo.name.toLowerCase()}:${ticket}:`;
const digest = (input: ReviewDelivery) => createHash('sha256').update(JSON.stringify(input)).digest('hex');

export function queueReviewDelivery(deps: AppDeps, input: ReviewDelivery): string {
  const id = `${prefix}${digest(input)}`;
  if (
    !deps.db
      .select()
      .from(schema.appMeta)
      .where(eq(schema.appMeta.key, `${donePrefix}${digest(input)}`))
      .get()
  )
    deps.db
      .insert(schema.appMeta)
      .values({ key: id, value: JSON.stringify(input) })
      .onConflictDoNothing()
      .run();
  return id;
}

export function discardReviewDelivery(deps: AppDeps, id: string): void {
  deps.db.transaction((tx) => {
    tx.delete(schema.appMeta).where(eq(schema.appMeta.key, id)).run();
    if (id.startsWith(prefix))
      tx.delete(schema.appMeta)
        .where(eq(schema.appMeta.key, `${modePrefix}${id.slice(prefix.length)}`))
        .run();
  });
}

export async function deliverReview(
  deps: AppDeps,
  id: string,
  input: ReviewDelivery,
  client: AiurClient,
): Promise<void> {
  if (inFlight.has(id)) return;
  inFlight.add(id);
  try {
    if (!deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, id)).get()) return;
    if (input.source.kind === 'core')
      deps.db
        .insert(schema.appMeta)
        .values({
          key: `${historyScope(input.source.id, input.repo, input.ticket)}${digest(input)}`,
          value: JSON.stringify({ ...input, at: new Date().toISOString() }),
        })
        .onConflictDoNothing()
        .run();
    if (!deps.registry.reviewLabels || !deps.registry.reviewHold) throw new Error('review_state_unavailable');
    const repo = `${input.repo.owner}/${input.repo.name}`;
    if (await deps.registry.reviewHold(repo, input.ticket)) throw new Error('review_ticket_held');
    const key = input.idempotencyKey ?? `review-${digest(input)}`;
    const marker = `<!-- gm-command-review:${digest(input)} -->`;
    const modeKey = `${modePrefix}${digest(input)}`;
    const storedMode = deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, modeKey)).get()?.value;
    const retry = Boolean(storedMode);
    let dispatch: { mode: 'rework' | 'message'; at: string } | undefined = storedMode
      ? JSON.parse(storedMode)
      : undefined;
    if (!dispatch) {
      const labels = await deps.registry.reviewLabels(repo, input.ticket);
      dispatch = {
        mode: labels.some((label) => /:(?:human-review|ci-wait)$/.test(label)) ? 'rework' : 'message',
        at: new Date().toISOString(),
      };
      deps.db
        .insert(schema.appMeta)
        .values({ key: modeKey, value: JSON.stringify(dispatch) })
        .onConflictDoNothing()
        .run();
    }
    // Recheck after every awaited lookup: a newer round may arrive while delivery is pending.
    const isOlderRound = () => {
      if (!input.reviewRoundId || input.source.kind !== 'game') return false;
      const round = getRound(deps.db, input.source.id, input.reviewRoundId);
      const latest =
        round?.track === 'prototype-publish'
          ? latestPublishedPrototypeRound(deps.db, input.source.id)
          : latestRoundForTicket(deps.db, input.source.id, input.ticket);
      return !round || round.ticket !== input.ticket || latest?.id !== round.id;
    };
    const found =
      dispatch.mode === 'rework' && retry
        ? await aiurReworkDelivery(client, key, dispatch.at).findMarker(input.ticket, marker)
        : null;
    if (found?.pending) throw new Error('review_rework_pending');
    if (isOlderRound()) dispatch.mode = 'message';
    if (found?.runId) {
      // The previous rework already delivered this feedback.
    } else if (dispatch.mode === 'rework') {
      await client.rework(input.ticket, `${marker}\n${input.text}`, key);
    } else {
      const receipt = await client.message(input.ticket, input.text, key, AbortSignal.timeout(30000));
      if (receipt.warning) throw new Error('review_message_unconfirmed');
    }
    deps.db.transaction((tx) => {
      tx.insert(schema.appMeta)
        .values({ key: `${donePrefix}${digest(input)}`, value: 'done' })
        .onConflictDoNothing()
        .run();
      tx.delete(schema.appMeta).where(eq(schema.appMeta.key, id)).run();
      tx.delete(schema.appMeta).where(eq(schema.appMeta.key, modeKey)).run();
    });
  } finally {
    inFlight.delete(id);
  }
}

export function coreReviewHistory(
  deps: AppDeps,
  daemon: string,
  repo: { owner: string; name: string },
  ticket: string,
): {
  text: string;
  actor: 'creator';
  at?: string;
  review: { decisionId: string; version: number; selectedLabel?: string };
}[] {
  return deps.db
    .select()
    .from(schema.appMeta)
    .where(like(schema.appMeta.key, `${historyScope(daemon, repo, ticket)}%`))
    .all()
    .flatMap((row) => {
      try {
        const input = JSON.parse(row.value) as ReviewDelivery & { at?: string };
        const selectedLabel = singleCoreChoice(input);
        return input.source.kind === 'core' &&
          input.source.id === daemon &&
          input.ticket === ticket &&
          input.repo.owner.toLowerCase() === repo.owner.toLowerCase() &&
          input.repo.name.toLowerCase() === repo.name.toLowerCase()
          ? [
              {
                text: input.text,
                actor: 'creator' as const,
                at: input.at,
                review: {
                  decisionId: input.decisionId,
                  version: input.version,
                  ...(selectedLabel ? { selectedLabel } : {}),
                },
              },
            ]
          : [];
      } catch {
        return [];
      }
    });
}

function singleCoreChoice(input: ReviewDelivery): string | undefined {
  const prefix = 'Creator review:\nLiked ';
  let suffix = '';
  if (!input.option) {
    if (!input.response) return undefined;
    try {
      const payload = ReviewAnswerPayload.safeParse(JSON.parse(input.response));
      if (!payload.success) return undefined;
      const review = payload.data;
      const answer = review.answers[0];
      if (review.answers.length !== 1 || answer?.verdict !== 'like' || answer.reason || review.advance)
        return undefined;
      suffix = [
        answer.note ? `: ${answer.note}` : '',
        review.notes ? `\n${review.notes}` : '',
        review.reReview ? '\nRe-review requested.' : '',
      ].join('');
    } catch {
      return undefined;
    }
  }
  if (!input.text.startsWith(prefix) || !input.text.endsWith(suffix)) return undefined;
  const label = input.text.slice(prefix.length, input.text.length - suffix.length);
  return label || undefined;
}

export async function reconcileReviewDeliveries(deps: AppDeps): Promise<void> {
  const rows = deps.db
    .select()
    .from(schema.appMeta)
    .where(like(schema.appMeta.key, `${prefix}%`))
    .limit(10)
    .offset(retryOffset)
    .all();
  retryOffset = rows.length < 10 ? 0 : retryOffset + rows.length;
  for (const row of rows) {
    try {
      const input = JSON.parse(row.value) as ReviewDelivery;
      const client =
        input.source.kind === 'game'
          ? await deps.aiurClientForGame(input.source.id)
          : (deps.registry.coreAiurClients.find((entry) => entry.id === input.source.id)?.client ??
            (input.source.id === 'core' ? deps.registry.coreAiurClient : null));
      if (!client) continue;
      if (!input.decisionId) {
        await deliverReview(deps, row.key, input, client);
        continue;
      }
      const decision = await client.decision(input.decisionId);
      const answer = decision.active_answer ?? decision.answer;
      if (!answer) {
        if (['expired', 'dismissed', 'moot'].includes(decision.decision_status)) discardReviewDelivery(deps, row.key);
        continue;
      }
      const actor = answer.actor as { kind?: string; id?: string } | undefined;
      const selected = input.option
        ? (answer.option_id ?? answer.selected_option_id ?? answer.option)
        : answer.custom_response;
      if (typeof actor?.kind !== 'string' || typeof actor.id !== 'string' || typeof selected !== 'string') continue;
      if (actor?.kind !== 'operator' || actor.id !== input.principal || selected !== (input.option ?? input.response)) {
        discardReviewDelivery(deps, row.key);
        continue;
      }
      await deliverReview(deps, row.key, input, client);
    } catch (error) {
      deps.log({ event: 'command_review_delivery_failed', error: (error as Error).name });
    }
  }
}
