import { randomUUID } from 'node:crypto';

import type {
  AllowanceExceeded,
  CreateJobAccepted,
  CreateJobRequest,
  JobKind,
  Reservation,
  SizeClass,
} from '@ogm/contracts';
import { schema, type Db, type Sqlite } from '@ogm/db';
import { authorize, type Actor } from '@ogm/policy';
import { and, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';

import { requireAuthorization } from '../accounts/actor.js';
import { allowanceRemaining, platformDayTotal, platformRemaining } from '../budget/allowance.js';
import { reserve } from '../budget/ledger.js';
import { weeklyJobs } from '../budget/weekly-jobs.js';
import { dayKey, nextReset } from '../budget/reset.js';
import {
  getBudgetSettings,
  hasExplicitAllowance,
  hasExplicitPlatformCap,
  type BudgetDefaults,
} from '../budget/settings.js';
import { HttpError } from '../app/errors.js';
import { insertChatRow } from '../build-chat/store.js';
import { findGame, getGameAccess, requireGameVisibility } from '../games/games.js';
import { energySource } from '../energy/source.js';
import { energyBlock } from '../energy/view.js';
import { guardExternalIntegration } from '../external-games/admission.js';
import type { AppEvents } from '../app/events.js';
import { acceptedFor } from './repo.js';
import { creatorHoldsSlot, runnableQueue } from './creator-slot.js';
import { SLOT_STATES } from './state.js';
import { gameDrafts } from '../new-game/drafts.js';
import { newGameDailyUsage } from './new-game-daily-limit.js';
import { requireStudioPlan } from './studio-plan.js';

export class AdmissionRefused extends Error {
  constructor(readonly body: AllowanceExceeded) {
    super(body.error);
    this.name = 'AdmissionRefused';
  }
}

export type AdmissionDeps = {
  db: Db;
  sqlite: Sqlite;
  events: AppEvents;
  defaults: BudgetDefaults;
  now?: () => Date;
  qaEnergyProbe?: boolean;
  // The HTTP job route admits typed editor messages; voice admission stores its own transcript.
  recordTypedOpening?: boolean;
  newGameDailyLimit?: number;
  plannerChild?: { parentJobId: string; limit: number };
  bindReportCaptures?: (jobId: string, created: boolean, samePlan: boolean) => void;
};

const SIZE_BY_COMPLEXITY: Record<number, SizeClass> = { 1: 'small', 2: 'medium', 3: 'large', 4: 'huge', 5: 'huge' };
export function sizeFor(kind: JobKind, complexity: number): SizeClass {
  if (kind === 'scope') return 'small';
  const size = SIZE_BY_COMPLEXITY[complexity] ?? 'huge';
  if (kind === 'new_game' && (size === 'small' || size === 'medium')) return 'large';
  return size;
}

function plannerContent(plan: unknown): string {
  const copy = { ...(plan as Record<string, unknown>) };
  delete copy._plannerBase;
  return JSON.stringify(copy);
}

function reservationFor(db: Db, kind: JobKind, complexity: number): Reservation {
  const sizeClass = sizeFor(kind, complexity);
  const lookupKind = kind === 'scope' ? 'feature' : kind;
  const row = db
    .select()
    .from(schema.sizeClasses)
    .where(and(eq(schema.sizeClasses.kind, lookupKind), eq(schema.sizeClasses.sizeClass, sizeClass)))
    .get();
  if (!row) throw new Error(`missing size class ${lookupKind}/${sizeClass}`);
  return {
    amountMicroUsd: row.p80MicroUsd,
    sizeClass,
    confidence: row.samples >= 20 ? 'high' : row.samples >= 5 ? 'medium' : 'low',
  };
}

function refusal(
  error: AllowanceExceeded['error'],
  remainingMicroUsd: number,
  resetsAt: string,
  offers: AllowanceExceeded['offers'] = ['trim', 'split', 'queue', 'ask_admin'],
  window?: AllowanceExceeded['window'],
  reason?: AllowanceExceeded['reason'],
): never {
  throw new AdmissionRefused({
    error,
    remainingMicroUsd,
    resetsAt,
    offers,
    ...(window ? { window } : {}),
    ...(reason ? { reason } : {}),
  });
}

export function requireJobAdmissionGame(db: Db, request: Pick<CreateJobRequest, 'gameId' | 'kind'>, actor: Actor) {
  const game = findGame(db, request.gameId);
  requireGameVisibility(game, actor);
  const ownJob = authorize(actor, 'job.create', { gameId: game.id, ownerId: game.ownerId });
  if (!ownJob.ok) {
    if (request.kind !== 'feature' && request.kind !== 'repair') requireAuthorization(ownJob);
    requireAuthorization(
      authorize(actor, 'game.edit', {
        gameId: game.id,
        ownerId: game.ownerId,
        gameAccess: getGameAccess(db, game.id, actor.userId),
      }),
    );
  }
  return game;
}

export async function admit(deps: AdmissionDeps, request: CreateJobRequest, actor: Actor): Promise<CreateJobAccepted> {
  const now = (deps.now ?? (() => new Date()))();
  const game = requireJobAdmissionGame(deps.db, request, actor);
  if (request.branchId !== 'main') throw new HttpError(409, 'branch_not_main');
  requireStudioPlan(request.kind, request.plan);
  const outcome = deps.sqlite
    .transaction(() => {
      if (request.idempotencyKey?.startsWith('planner:')) {
        const child = deps.plannerChild;
        const prefix = child ? `planner:${child.parentJobId}:` : '';
        if (
          !child ||
          request.kind !== 'feature' ||
          !request.idempotencyKey.startsWith(prefix) ||
          !/^[a-zA-Z0-9_-]{1,60}$/.test(request.idempotencyKey.slice(prefix.length)) ||
          !Number.isSafeInteger(child.limit) ||
          child.limit < 1
        )
          throw new HttpError(403, 'invalid_planner_child');
        const parent = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, child.parentJobId)).get();
        if (
          !parent ||
          parent.kind !== 'new_game' ||
          parent.gameId !== request.gameId ||
          parent.creatorId !== actor.userId ||
          !['filed', 'running'].includes(parent.state)
        )
          throw new HttpError(403, 'invalid_planner_child');
      } else if (deps.plannerChild) throw new HttpError(403, 'invalid_planner_child');

      if (request.idempotencyKey) {
        const existing = deps.db
          .select()
          .from(schema.jobs)
          .where(and(eq(schema.jobs.creatorId, actor.userId), eq(schema.jobs.idempotencyKey, request.idempotencyKey)))
          .get();
        if (
          existing &&
          deps.plannerChild &&
          (existing.complexity !== request.complexity ||
            plannerContent(JSON.parse(existing.plan)) !== plannerContent(request.plan))
        )
          throw new HttpError(409, 'planner_child_conflict');
        if (existing) {
          if (
            existing.gameId !== request.gameId ||
            existing.branchId !== request.branchId ||
            existing.kind !== request.kind
          )
            throw new HttpError(409, 'idempotency_key_conflict');
          const previous = JSON.parse(existing.plan) as CreateJobRequest['plan'];
          const typedVoiceEdit = deps.recordTypedOpening && request.idempotencyKey.startsWith('voice-edit:');
          const sameOpening =
            previous.scope?.included?.length === 1 &&
            request.plan.scope.included.length === 1 &&
            previous.scope.included[0] === request.plan.scope.included[0];
          const samePlan = previous.summary === request.plan.summary && (!typedVoiceEdit || sameOpening);
          deps.bindReportCaptures?.(existing.id, false, samePlan);
          return {
            created: false,
            response: acceptedFor(deps.db, existing, now),
            samePlan,
          };
        }
      }
      guardExternalIntegration(deps.db, request);
      if (deps.plannerChild) {
        const child = deps.plannerChild;
        const existing = deps.db
          .select({ id: schema.jobs.id, plan: schema.jobs.plan })
          .from(schema.jobs)
          .where(
            and(eq(schema.jobs.gameId, request.gameId), sql`substr(${schema.jobs.idempotencyKey}, 1, 8) = 'planner:'`),
          )
          .all();
        if (existing.length >= child.limit) throw new HttpError(409, 'planner_ticket_limit');
        // The creator's playable notification waits on this child, so it must take a slot before any other.
        if (existing.length === 0 && !(request.plan as { _firstPlayable?: boolean })._firstPlayable)
          throw new HttpError(409, 'planner_first_playable_required');
        const requested = request.plan.tickets.flatMap((ticket) =>
          ticket.skills.filter((skill) => skill.startsWith('decision:')),
        );
        if (new Set(requested).size !== requested.length) throw new HttpError(409, 'planner_decision_conflict');
        for (const previous of existing) {
          const plan = JSON.parse(previous.plan) as { _firstPlayable?: boolean; tickets?: { skills?: string[] }[] };
          if (plan._firstPlayable && (request.plan as { _firstPlayable?: boolean })._firstPlayable)
            throw new HttpError(409, 'planner_first_playable_conflict');
          if (plan.tickets?.some((ticket) => ticket.skills?.some((skill) => requested.includes(skill))))
            throw new HttpError(409, 'planner_decision_conflict');
        }
      }

      const settings = getBudgetSettings(deps.db, deps.defaults);
      const reservation = reservationFor(deps.db, request.kind, request.complexity);
      const resetAt = nextReset(now, settings.resetZone);
      const resetsAt = resetAt.toISOString();
      const targetAt = request.start === 'at_reset' ? resetAt : now;
      if (request.kind === 'new_game' && actor.platformRole === 'none' && deps.newGameDailyLimit !== undefined) {
        const daily = newGameDailyUsage(deps.db, actor.userId, targetAt, settings.resetZone);
        if (!game.test && !daily.gameIds.includes(request.gameId) && daily.count >= deps.newGameDailyLimit)
          refusal('energy_limit_reached', 0, daily.resetsAt, ['ask_admin'], 'day');
      }
      if (!deps.plannerChild && (request.kind === 'new_game' || request.kind === 'scope')) {
        for (const at of [now, targetAt]) {
          const weekly = weeklyJobs(deps.db, actor.userId, at, deps.defaults.resetZone);
          if (weekly.remaining.newGames === 0)
            refusal('energy_limit_reached', 0, weekly.resetsAt, ['ask_admin'], 'week', 'weekly_user');
        }
      }
      const allowance = allowanceRemaining({
        db: deps.db,
        userId: actor.userId,
        now: targetAt,
        defaults: deps.defaults,
      });
      if (
        (deps.defaults.defaultAllowanceConfigured || hasExplicitAllowance(deps.db, actor.userId)) &&
        reservation.amountMicroUsd > allowance.remainingMicroUsd
      ) {
        refusal(
          'allowance_exceeded',
          allowance.remainingMicroUsd,
          resetsAt,
          request.start === 'at_reset' ? ['trim', 'split'] : undefined,
        );
      }
      const platformLeft = platformRemaining(deps.db, targetAt, deps.defaults);
      if (
        (deps.defaults.defaultAllowanceConfigured || hasExplicitPlatformCap(deps.db)) &&
        platformDayTotal(deps.db, targetAt, deps.defaults) + reservation.amountMicroUsd > settings.platformCapMicroUsd
      ) {
        refusal('platform_cap_reached', platformLeft, resetsAt);
      }
      // The instance's Energy ceilings overlap: the build must fit every window an admin set (#598).
      const energy = energySource({ db: deps.db, zone: deps.defaults.resetZone });
      const block = energyBlock(energy.snapshot(targetAt), reservation.amountMicroUsd);
      if (block) {
        // Queue only when the build would fit at the next reset, the moment a queued build starts.
        const fitsAtReset =
          request.start !== 'at_reset' && energyBlock(energy.snapshot(resetAt), reservation.amountMicroUsd) === null;
        // The 402 reaches players, who never see dollars: the window and its reset say what they need.
        refusal(
          'energy_limit_reached',
          0,
          block.resetsAt,
          fitsAtReset ? ['queue', 'ask_admin'] : ['ask_admin'],
          block.window,
        );
      }

      if (deps.qaEnergyProbe) throw new HttpError(409, 'qa_energy_probe_fenced');

      // An outside agent builds it, so it takes no slot and reserves nothing; every limit above still counts.
      const external = request.kind === 'new_game' && gameDrafts.isExternal(deps.db, game.id);
      const slot = request.kind === 'new_game' ? 'new_game' : 'edit';
      const held = deps.db
        .select({ id: schema.jobs.id })
        .from(schema.jobs)
        .where(and(eq(schema.jobs.slot, slot), inArray(schema.jobs.state, SLOT_STATES), isNull(schema.jobs.releasedAt)))
        .all().length;
      // A just-freed slot belongs to the creator's older ready request in this same slot.
      const earlierReady = deps.db
        .select({ id: schema.jobs.id })
        .from(schema.jobs)
        .where(
          and(
            eq(schema.jobs.creatorId, actor.userId),
            eq(schema.jobs.slot, slot),
            runnableQueue(deps.db),
            or(eq(schema.jobs.start, 'now'), lte(schema.jobs.startAt, now.toISOString())),
          ),
        )
        .get();
      const state =
        deps.plannerChild ||
        request.start === 'at_reset' ||
        (!external &&
          (held >= settings.slots[slot] ||
            Boolean(earlierReady) ||
            creatorHoldsSlot(deps.db, actor.userId, deps.defaults.creatorJobLimit ?? 1)))
          ? 'queued'
          : 'admitted';
      const at = now.toISOString();
      const id = `j_${randomUUID()}`;
      deps.db
        .insert(schema.jobs)
        .values({
          id,
          gameId: game.id,
          branchId: request.branchId,
          creatorId: actor.userId,
          kind: request.kind,
          complexity: request.complexity,
          state,
          start: request.start,
          startAt: request.start === 'at_reset' ? resetsAt : null,
          slot,
          ...(external ? { worker: 'external', releasedAt: at } : {}),
          plan: JSON.stringify(request.plan),
          reservation: JSON.stringify(reservation),
          hardCapMicroUsd: Math.round(reservation.amountMicroUsd * settings.hardCapMultiplier),
          idempotencyKey: request.idempotencyKey ?? null,
          createdAt: at,
          updatedAt: at,
        })
        .run();
      // The typed edit chat's first message becomes the job (its plan and its ticket body), so it is also the
      // conversation's first message: stored with the job, already delivered by the ticket (#1270). A voice edit's
      // opening turn is stored in full by the voice transcript, so it gets no row here.
      if (
        request.idempotencyKey?.startsWith('edit:') ||
        (deps.recordTypedOpening && request.idempotencyKey?.startsWith('voice-edit:'))
      ) {
        const included = request.plan.scope.included;
        const original =
          included.length === 1 && included[0]?.slice(0, 4000) === request.plan.summary
            ? included[0]
            : request.plan.summary;
        insertChatRow(deps.sqlite, {
          jobId: id,
          at,
          actor: 'creator',
          kind: 'text',
          text: original,
          mirrorState: 'sent',
        });
      }
      const zone = settings.resetZone;
      if (!external) reserve({ db: deps.db, jobId: id, at: now, zone, forDay: dayKey(targetAt, zone) });
      deps.bindReportCaptures?.(id, true, true);
      return {
        created: true,
        response: acceptedFor(deps.db, deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).get()!, now),
      };
    })
    .immediate();

  if (outcome.created) {
    deps.events.emit('job.changed', {
      jobId: outcome.response.jobId,
      gameId: game.id,
      state: outcome.response.state,
    });
  }
  return { ...outcome.response, ...(outcome.created ? {} : { reused: true, samePlan: outcome.samePlan }) };
}
