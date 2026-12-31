import { randomUUID } from 'node:crypto';

import { schema } from '@ogm/db';
import { asc, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { allowanceRemaining, platformRemaining } from '../budget/allowance.js';
import { listSince } from '../build-chat/store.js';
import { energySource } from '../energy/source.js';
import { energyBlock } from '../energy/view.js';
import { AdmissionRefused } from '../jobs/admission.js';

// A turn is at most two capped CLI calls (an answer and one parse retry), $0.05 each.
export const DRAFT_TURN_MAX_MICRO_USD = 100_000;
export const DRAFT_LIMIT_TEXT = "That's as far as this chat can go. Start a new game to keep talking.";
export const DRAFT_PAUSED_TEXT = 'Paused by an admin. Your words are kept: write again once the agents are back on.';
export const DRAFT_ALLOWANCE_TEXT =
  "You've reached your spending limit for now. This conversation is saved. Try again after your allowance resets.";

// Call inside the same immediate transaction that records the reservation below.
export function requireDraftTurnAllowance(deps: AppDeps, userId: string, now: Date, cap: number): void {
  const defaults = {
    dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
    resetZone: deps.config.resetZoneDefault,
  };
  const allowance = allowanceRemaining({ db: deps.db, userId, now, defaults });
  const remaining = Math.min(allowance.remainingMicroUsd, platformRemaining(deps.db, now, defaults));
  if (!Number.isSafeInteger(cap) || cap < DRAFT_TURN_MAX_MICRO_USD || remaining < DRAFT_TURN_MAX_MICRO_USD) {
    throw new AdmissionRefused({
      error: 'allowance_exceeded',
      remainingMicroUsd: remaining,
      resetsAt: allowance.resetsAt,
      offers: ['ask_admin'],
    });
  }
  const block = energyBlock(
    energySource({ db: deps.db, zone: defaults.resetZone }).snapshot(now),
    DRAFT_TURN_MAX_MICRO_USD,
  );
  if (block) {
    throw new AdmissionRefused({
      error: 'energy_limit_reached',
      remainingMicroUsd: 0,
      resetsAt: block.resetsAt,
      offers: ['ask_admin'],
      window: block.window,
    });
  }
}

// Store the maximum before invoking the model. If the process dies before settling it, the
// charge remains at the conservative unknown-turn cost on the day the turn began.
export function recordDraftTurn(deps: AppDeps, draftId: string, now: Date): string {
  const id = randomUUID();
  deps.db
    .insert(schema.draftTurnCharges)
    .values({
      id,
      draftId,
      startedAt: now.toISOString(),
      costMicroUsd: DRAFT_TURN_MAX_MICRO_USD,
    })
    .run();
  return id;
}

export function releaseUnstartedDraftTurn(deps: AppDeps, id: string): void {
  deps.db.delete(schema.draftTurnCharges).where(eq(schema.draftTurnCharges.id, id)).run();
}

export function settleDraftTurn(deps: AppDeps, id: string, costMicroUsd: number): void {
  deps.db.update(schema.draftTurnCharges).set({ costMicroUsd }).where(eq(schema.draftTurnCharges.id, id)).run();
}

type TurnAdmission =
  { kind: 'reserved'; id: string } | { kind: 'closed' } | { kind: 'draft_limit' } | { kind: 'allowance' };

export function reserveNextDraftTurn(deps: AppDeps, draftId: string): TurnAdmission {
  return deps.sqlite
    .transaction((): TurnAdmission => {
      const budget = deps.db.select().from(schema.draftBudget).where(eq(schema.draftBudget.draftId, draftId)).get();
      if (!budget || budget.settledAt !== null) return { kind: 'closed' };
      const turns = deps.db
        .select({ startedAt: schema.draftTurnCharges.startedAt, costMicroUsd: schema.draftTurnCharges.costMicroUsd })
        .from(schema.draftTurnCharges)
        .where(eq(schema.draftTurnCharges.draftId, draftId))
        .orderBy(asc(schema.draftTurnCharges.startedAt))
        .all();
      // The old reply count still fences pre-migration turns whose costs could not be reconstructed.
      const earliest = turns[0]?.startedAt;
      const prior = budget.legacyAccounting
        ? listSince(deps.sqlite, `draft:${draftId}`, 0).filter(
            (row) =>
              row.actor === 'agent' &&
              row.text !== DRAFT_LIMIT_TEXT &&
              row.text !== DRAFT_PAUSED_TEXT &&
              row.text !== DRAFT_ALLOWANCE_TEXT &&
              (!earliest || row.at < earliest),
          ).length
        : 0;
      // Keep the existing per-draft worst-case turn-count fence, including attempts lost to a crash.
      const reserved = (prior + turns.length) * DRAFT_TURN_MAX_MICRO_USD;
      const measured = prior * DRAFT_TURN_MAX_MICRO_USD + turns.reduce((sum, turn) => sum + turn.costMicroUsd, 0);
      if (Math.max(reserved, measured) + DRAFT_TURN_MAX_MICRO_USD > budget.capMicroUsd) return { kind: 'draft_limit' };
      const now = new Date();
      try {
        requireDraftTurnAllowance(deps, budget.userId, now, budget.capMicroUsd);
      } catch (error) {
        if (error instanceof AdmissionRefused) return { kind: 'allowance' };
        throw error;
      }
      return { kind: 'reserved', id: recordDraftTurn(deps, draftId, now) };
    })
    .immediate();
}
