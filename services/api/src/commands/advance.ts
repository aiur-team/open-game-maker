import type { AiurClient } from '@ogm/aiur-client';
import { createHash } from 'node:crypto';
import { eq, like } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { fidelityEffort, nextRung, rungOfLabels, type CommandAdvance, type FidelityPhase } from '@ogm/contracts';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { tryRecordReview, type RecordReviewInput } from '../reviews/store.js';
import { aiurReworkDelivery } from '../review-rounds/aiur-delivery.js';
import { getRound, latestPublishedPrototypeRound, latestRoundForTicket } from '../review-rounds/store.js';
import { ticketOpenForDelivery } from '../review-rounds/task-retirement.js';

type Repo = { owner: string; name: string };
type PendingAdvance = {
  source: { kind: 'game' | 'core'; id: string };
  repo: Repo;
  ticket: string;
  phase: FidelityPhase;
  key: string;
  decisionId: string;
  createdAt: string;
  principal: string;
  option?: string;
  response?: string;
  ledgerInput?: RecordReviewInput;
  reviewRoundId?: string;
  version?: number;
  linkedRoundAttemptId?: string;
};
const pendingPrefix = 'command:advance:';
const donePrefix = 'command:advance-done:';
const advancesInFlight = new Set<string>();
const unconfirmedLogged = new Set<string>();
const advanceMarker = (key: string) => `<!-- gm-command-advance:${createHash('sha256').update(key).digest('hex')} -->`;
const completionKey = (input: PendingAdvance) =>
  `${donePrefix}${createHash('sha256')
    .update(JSON.stringify([input.source, input.key]))
    .digest('hex')}`;

export function queueAdvance(deps: AppDeps, input: PendingAdvance): string {
  const value = JSON.stringify(input);
  const id = `${pendingPrefix}${createHash('sha256').update(value).digest('hex')}`;
  const done = completionKey(input);
  if (!deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, done)).get())
    deps.db.insert(schema.appMeta).values({ key: id, value }).onConflictDoNothing().run();
  return id;
}

export function discardAdvance(deps: AppDeps, id: string): void {
  unconfirmedLogged.delete(id);
  deps.db.delete(schema.appMeta).where(eq(schema.appMeta.key, id)).run();
}

function completeAdvance(deps: AppDeps, id: string, input: PendingAdvance): void {
  unconfirmedLogged.delete(id);
  deps.db.transaction((tx) => {
    tx.insert(schema.appMeta)
      .values({
        key: completionKey(input),
        value: input.reviewRoundId
          ? JSON.stringify({
              source: input.source,
              reviewRoundId: input.reviewRoundId,
              decisionId: input.decisionId,
              version: input.version,
            })
          : 'done',
      })
      .onConflictDoNothing()
      .run();
    tx.delete(schema.appMeta).where(eq(schema.appMeta.key, id)).run();
  });
}

export async function deliverQueuedAdvance(
  deps: AppDeps,
  id: string,
  input: PendingAdvance,
  client: Pick<AiurClient, 'rework'>,
): Promise<boolean> {
  const done = completionKey(input);
  if (advancesInFlight.has(done)) return false;
  advancesInFlight.add(done);
  try {
    if (input.source.kind === 'game' && input.reviewRoundId) {
      const round = getRound(deps.db, input.source.id, input.reviewRoundId);
      const latest =
        round?.track === 'prototype-publish'
          ? latestPublishedPrototypeRound(deps.db, input.source.id)
          : latestRoundForTicket(deps.db, input.source.id, input.ticket);
      if (!round || latest?.id !== round.id) {
        discardAdvance(deps, id);
        return false;
      }
    }
    if (deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, done)).get()) {
      discardAdvance(deps, id);
      return true;
    }
    if (!deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, id)).get()) return false;
    if (!(await ticketOpenForDelivery(deps, `${input.source.kind}:${input.source.id}`, input.ticket)))
      throw new Error('review_ticket_not_open');
    const delivered = await deliverAdvance(deps, { ...input, client });
    if (delivered) completeAdvance(deps, id, input);
    return delivered;
  } finally {
    advancesInFlight.delete(done);
  }
}

export async function reconcileAdvances(deps: AppDeps): Promise<void> {
  const rows = deps.db
    .select()
    .from(schema.appMeta)
    .where(like(schema.appMeta.key, `${pendingPrefix}%`))
    .all();
  for (const row of rows) {
    try {
      const input = JSON.parse(row.value) as PendingAdvance;
      const client =
        input.source.kind === 'game'
          ? await deps.aiurClientForGame(input.source.id)
          : (deps.registry.coreAiurClients.find((entry) => entry.id === input.source.id)?.client ??
            (input.source.id === 'core' ? deps.registry.coreAiurClient : null));
      if (!client) continue;
      const decision = await client.decision(input.decisionId);
      const answer = decision.active_answer ?? decision.answer;
      if (!answer) {
        if (['expired', 'dismissed', 'moot'].includes(decision.decision_status)) discardAdvance(deps, row.key);
        continue;
      }
      const actor = answer.actor as { kind?: string; id?: string } | undefined;
      const selected = input.option
        ? (answer.option_id ?? answer.selected_option_id ?? answer.option)
        : answer.custom_response;
      if (typeof actor?.kind !== 'string' || typeof actor.id !== 'string' || typeof selected !== 'string') continue;
      const matches =
        actor.kind === 'operator' && actor.id === input.principal && selected === (input.option ?? input.response);
      if (!matches) {
        discardAdvance(deps, row.key);
        continue;
      }
      if (input.ledgerInput && !tryRecordReview(deps.db, input.ledgerInput, deps.log)) continue;
      const receipt = await aiurReworkDelivery(client, input.key, input.createdAt).findMarker(
        input.ticket,
        advanceMarker(input.key),
      );
      if (receipt?.runId) {
        completeAdvance(deps, row.key, input);
        continue;
      }
      if (receipt?.pending === false && !unconfirmedLogged.has(row.key)) {
        unconfirmedLogged.add(row.key);
        deps.log({ event: 'command_advance_unconfirmed', ticket: input.ticket });
      }
      if (receipt) continue;
      if (!deps.registry.reviewLabels) throw new Error('review_labels_unavailable');
      const labels = await deps.registry.reviewLabels(`${input.repo.owner}/${input.repo.name}`, input.ticket);
      const current = rungOfLabels(labels);
      const order: FidelityPhase[] = ['mock', 'prototype', 'build', 'polish'];
      const sourceIndex = order.indexOf(input.phase);
      const targetIndex = Math.min(sourceIndex + 1, order.length - 1);
      const currentIndex = current ? order.indexOf(current) : -1;
      if (currentIndex > targetIndex) {
        deps.log({ event: 'command_advance_superseded', ticket: input.ticket, phase: input.phase });
        completeAdvance(deps, row.key, input);
        continue;
      }
      if (currentIndex !== sourceIndex && currentIndex !== targetIndex) {
        deps.log({ event: 'command_advance_rung_unconfirmed', ticket: input.ticket });
        continue;
      }
      await deliverQueuedAdvance(deps, row.key, input, client);
    } catch (error) {
      deps.log({ event: 'command_advance_reconcile_failed', error: (error as Error).name });
    }
  }
}

// The rung each review card shows comes from the ticket's labels when the inbox is listed. A tracker that cannot be
// read leaves the strip off rather than failing the inbox.
export async function withPhases<T extends { ticket: string | null }>(
  deps: AppDeps,
  repo: Repo | undefined,
  commands: T[],
): Promise<(T & { phase?: FidelityPhase })[]> {
  if (!repo || !deps.registry.trackerTickets || !commands.some((command) => command.ticket)) return commands;
  const snapshot = await deps.registry.trackerTickets(repo, 'open').catch(() => null);
  if (!snapshot) return commands;
  const labels = new Map(snapshot.tickets.map((ticket) => [ticket.ticket, ticket.labels]));
  return commands.map((command) => {
    const phase = command.ticket ? rungOfLabels(labels.get(command.ticket) ?? []) : undefined;
    return phase ? { ...command, phase } : command;
  });
}

// The server reads the rung itself: an advance from a card shown before the ticket moved is refused, never applied
// to the wrong rung.
export async function currentRung(
  deps: AppDeps,
  repo: Repo | undefined,
  ticket: string,
  advance: CommandAdvance,
): Promise<FidelityPhase> {
  if (!repo || !deps.registry.trackerTicket || !deps.registry.fidelityWriter || !deps.registry.reviewHold)
    throw new HttpError(503, 'advance_unavailable');
  const held = await deps.registry.reviewHold(`${repo.owner}/${repo.name}`, ticket).catch(() => {
    throw new HttpError(503, 'advance_unavailable');
  });
  if (held) throw new HttpError(409, 'review_ticket_held');
  const issue = await deps.registry.trackerTicket(repo, ticket).catch(() => {
    throw new HttpError(503, 'advance_unavailable');
  });
  const phase = rungOfLabels(issue?.labels ?? []);
  if (!phase || nextRung(phase) !== advance) throw new HttpError(409, 'advance_stale');
  return phase;
}

// What the ticket moves to and what the worker is told; each step's rules live in its gm-design-* skill.
const STEPS: Record<FidelityPhase, { to?: FidelityPhase; reason: string }> = {
  mock: {
    to: 'prototype',
    reason:
      'The creator approved the mock round; you are now at phase:prototype (effort medium): follow gm-design-prototype (Claude Design variations of the approved mock, exported source).',
  },
  prototype: {
    to: 'build',
    reason:
      'The creator approved the prototype round; you are now at phase:build (effort xhigh): follow gm-design-implement (build from the exported source at every screen size).',
  },
  build: {
    to: 'polish',
    reason: 'The creator approved the build round; you are now at phase:polish (effort high): ship the approved build.',
  },
  polish: { reason: 'The creator approved the polish round, the last rung: verify the work and open the final PR.' },
};

export function advanceReason(phase: FidelityPhase): string {
  return STEPS[phase].reason;
}

// Runs after the answer reached the worker. The labels change before the rework, so the worker's next turn reads the
// new rung. Both steps are idempotent, so a retried delivery never moves the ticket twice. Returns false when either
// step failed, after logging it: the answer itself is already saved.
export async function deliverAdvance(
  deps: AppDeps,
  input: { client: Pick<AiurClient, 'rework'>; repo: Repo; ticket: string; phase: FidelityPhase; key: string },
): Promise<boolean> {
  const { to, reason } = STEPS[input.phase];
  try {
    if (!deps.registry.reviewHold) throw new Error('review_hold_unavailable');
    if (await deps.registry.reviewHold(`${input.repo.owner}/${input.repo.name}`, input.ticket))
      throw new Error('review_ticket_held');
    if (to)
      await deps.registry.fidelityWriter!.setFidelity(
        `${input.repo.owner}/${input.repo.name}`,
        input.ticket,
        to,
        fidelityEffort[to],
      );
    if (await deps.registry.reviewHold(`${input.repo.owner}/${input.repo.name}`, input.ticket))
      throw new Error('review_ticket_held');
    await input.client.rework(input.ticket, `${advanceMarker(input.key)}\n${reason}`, `advance:${input.key}`);
    return true;
  } catch (error) {
    deps.log({
      event: 'command_advance_failed',
      ticket: input.ticket,
      phase: input.phase,
      error: (error as Error).name,
    });
    return false;
  }
}
