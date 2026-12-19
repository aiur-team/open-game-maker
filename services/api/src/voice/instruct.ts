import { createHash } from 'node:crypto';

import type { InstructRequest, InstructResponse, VoiceTarget } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { getChatRuntime } from '../build-chat/routes.js';
import { getChatRow, insertChatRow, markMirror } from '../build-chat/store.js';
import { AdmissionRefused, admit } from '../jobs/admission.js';
import { allowJobCreate } from '../jobs/rate-limit.js';
import { workTarget } from '../jobs/work-target.js';
import {
  clearVoiceWaitingOn,
  editAdmissionKey,
  jobFor,
  localTime,
  setVoiceWaitingOn,
  targetKey,
} from './briefing-push.js';
import { gameDrafts } from '../new-game/drafts.js';
import { legacyDrafts } from '../game-drafts/cleanup.js';
import { voiceActor } from './access.js';
import { deliverTicketInstruction } from './ticket.js';

type Delivery = { promise: Promise<InstructResponse>; expiresAt: number };

const DELIVERY_TTL_MS = 10 * 60_000;
const deliveries = new WeakMap<AppDeps, Map<string, Delivery>>();

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function stableUuid(value: string): string {
  const digest = hash(value);
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

function receiptFor(target: VoiceTarget, idempotencyKey: string): string {
  return `voice_${hash(`${targetKey(target)}:${idempotencyKey}`).slice(0, 32)}`;
}

function admissionKey(idempotencyKey: string): string {
  const key = `voice:${idempotencyKey}`;
  return key.length <= 200 ? key : `voice:${hash(idempotencyKey)}`;
}

function scopeText(text: string): { text: string; later: boolean } {
  const later = /^\s*\[later\]\s*/i.test(text);
  return { text: text.replace(/^\s*\[later\]\s*/i, '').trim(), later };
}

async function deliverBuild(deps: AppDeps, request: InstructRequest): Promise<'delivered'> {
  const target = request.target;
  if (target.kind !== 'build') throw new Error('not a build target');
  const row = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, target.job_id)).get();
  if (
    !row ||
    row.gameId !== target.game_id ||
    row.aiurRepo === null ||
    row.aiurIssueNumber === null ||
    String(row.aiurIssueNumber) !== target.ticket
  ) {
    throw new Error('voice build target does not match a filed job');
  }

  const chatId = `m_${stableUuid(`${targetKey(target)}:${request.idempotency_key}`)}`;
  if (getChatRow(deps.sqlite, chatId)) return 'delivered';

  if (!voiceActor(deps.db, target)) throw new Error('voice access revoked');
  const work = workTarget(deps, row.aiurRepo, row.aiurIssueNumber);
  if (work) await work.runner.message(work.ref, request.text, chatId);
  else {
    const receipt = await (
      await deps.aiurClientForGame(row.gameId)
    ).message(target.ticket, request.text, request.idempotency_key);
    // An unknown outcome is not a delivery: the instruction fails and is retried, never shown as sent (#3432).
    if (receipt.warning) throw new Error('voice build instruction unconfirmed');
  }
  const { inserted } = insertChatRow(deps.sqlite, {
    id: chatId,
    jobId: row.id,
    actor: 'creator',
    kind: 'text',
    text: request.text,
    aiur: { ticket: target.ticket },
    mirrorState: 'sent',
  });
  if (inserted) getChatRuntime(deps).hub.publish(row.id);
  clearVoiceWaitingOn(target);
  return 'delivered';
}

async function deliverScope(
  deps: AppDeps,
  request: InstructRequest,
): Promise<'delivered' | 'queued_at_reset' | 'needs_choice'> {
  const target = request.target;
  if (target.kind !== 'scope' && target.kind !== 'edit') throw new Error('not a scope or edit target');
  const draft = scopeText(request.text);
  if (!draft.text) throw new Error('empty voice draft');
  if (target.kind === 'scope') {
    const draftSession = gameDrafts.get(deps.db, target.session_id);
    if (draftSession?.id === target.game_id) {
      if (
        draftSession.creatorId !== target.creator_id ||
        !['open', 'agreed'].includes(draftSession.status) ||
        draftSession.ticketNumber === null
      ) {
        throw new Error('voice scope target is unavailable');
      }
      const id = `m_${stableUuid(`${targetKey(target)}:${request.idempotency_key}`)}`;
      const existing = getChatRow(deps.sqlite, id);
      if (existing?.mirrorState === 'sent') return 'delivered';
      if (existing?.mirrorState === 'failed') markMirror(deps.sqlite, id, 'pending');
      const { inserted } =
        existing === null
          ? insertChatRow(deps.sqlite, {
              id,
              jobId: `draft:${draftSession.id}`,
              actor: 'creator',
              kind: 'text',
              text: draft.text,
              aiur: { ticket: String(draftSession.ticketNumber) },
              mirrorState: 'pending',
            })
          : { inserted: false };
      const runtime = getChatRuntime(deps);
      if (inserted) runtime.hub.publish(`draft:${draftSession.id}`);
      await runtime.mirror.mirror(id);
      if (getChatRow(deps.sqlite, id)?.mirrorState !== 'sent') throw new Error('draft voice instruction not delivered');
      clearVoiceWaitingOn(target);
      return 'delivered';
    }
  }
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, target.game_id)).get();
  const actor = voiceActor(deps.db, target);
  if (!game || !actor) throw new Error('voice scope target is unavailable');
  const idempotencyKey = target.kind === 'edit' ? editAdmissionKey(target) : admissionKey(request.idempotency_key);
  const existing = deps.db
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(and(eq(schema.jobs.creatorId, actor.userId), eq(schema.jobs.idempotencyKey, idempotencyKey)))
    .get();
  if (!existing && !allowJobCreate(deps, actor.userId)) {
    setVoiceWaitingOn(target, 'Too many build requests. Try again later.');
    return 'needs_choice';
  }
  const title =
    draft.text
      .split(/\r?\n/)
      .find((line) => line.trim())
      ?.trim()
      .slice(0, 120) ?? 'Voice request';

  try {
    const admitted = await admit(
      {
        db: deps.db,
        sqlite: deps.sqlite,
        events: deps.events,
        defaults: {
          dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
          creatorJobLimit: deps.config.creatorJobLimit,
          defaultAllowanceConfigured: deps.config.defaultDailyAllowanceConfigured,
          resetZone: deps.config.resetZoneDefault,
        },
      },
      {
        gameId: game.id,
        branchId: 'main',
        kind: 'feature',
        complexity: 2,
        plan: {
          title,
          summary: draft.text,
          scope: { included: [], excluded: [] },
          tickets: [
            {
              key: 'voice',
              skills: [],
              dependsOn: [],
              acceptanceCriteria: [draft.text],
            },
          ],
        },
        start: draft.later ? 'at_reset' : 'now',
        idempotencyKey,
      },
      actor,
    );
    clearVoiceWaitingOn(target);
    return draft.later && admitted.state === 'queued' ? 'queued_at_reset' : 'delivered';
  } catch (error) {
    if (!(error instanceof AdmissionRefused)) throw error;
    const time = localTime(error.body.resetsAt, deps.config.resetZoneDefault);
    const reset =
      error.body.window === 'week'
        ? `${localDate(error.body.resetsAt, deps.config.resetZoneDefault)} at ${time}`
        : time;
    setVoiceWaitingOn(target, refusalText(error.body, reset));
    return 'needs_choice';
  }
}

async function deliverEdit(
  deps: AppDeps,
  request: InstructRequest,
): Promise<'delivered' | 'queued_at_reset' | 'needs_choice'> {
  if (request.target.kind !== 'edit') throw new Error('not an edit target');
  const job = jobFor(deps.db, request.target);
  if (!job) return deliverScope(deps, request);
  const id = `m_${stableUuid(`${targetKey(request.target)}:${request.idempotency_key}`)}`;
  const { inserted } = insertChatRow(deps.sqlite, {
    id,
    jobId: job.id,
    actor: 'creator',
    kind: 'text',
    text: request.text,
    mirrorState: 'pending',
  });
  if (inserted) {
    const runtime = getChatRuntime(deps);
    runtime.hub.publish(job.id);
  }
  if (!inserted && getChatRow(deps.sqlite, id)?.mirrorState === 'failed') markMirror(deps.sqlite, id, 'pending');
  await getChatRuntime(deps).mirror.mirror(id);
  const state = getChatRow(deps.sqlite, id)?.mirrorState;
  /* A job still waiting for its ticket keeps the row pending; the mirror forwards it when the job is filed (#2096). */
  if (state === 'sent' || (state === 'pending' && job.aiurIssueNumber === null)) return 'delivered';
  throw new Error('edit instruction not delivered');
}

function localDate(at: string, zone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric' }).format(new Date(at));
  } catch {
    return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(at));
  }
}

const ENERGY_WINDOWS = { day: 'today', week: 'this week', month: 'this month' } as const;

// An Energy block names its window and only the offers admission made (#598); the member allowance keeps its wording.
function refusalText(body: AdmissionRefused['body'], reset: string): string {
  if (body.reason === 'weekly_user')
    return `The interim weekly job limit is exhausted: resets ${reset}, or ask an admin`;
  if (body.error !== 'energy_limit_reached')
    return `Doesn't fit today: trim, split, queue for ${reset}, or ask an admin`;
  const left = `Exceeds the overall build budget ${ENERGY_WINDOWS[body.window ?? 'day']}`;
  return body.offers.includes('queue')
    ? `${left}: queue for ${reset}, or ask an admin`
    : `${left}: resets ${reset}, or ask an admin`;
}

async function attempt(deps: AppDeps, request: InstructRequest): Promise<InstructResponse> {
  const delivery_id = receiptFor(request.target, request.idempotency_key);
  try {
    const status =
      request.target.kind === 'build'
        ? await deliverBuild(deps, request)
        : request.target.kind === 'edit'
          ? await deliverEdit(deps, request)
          : request.target.kind === 'ticket'
            ? await deliverTicketInstruction(deps, request.target, request.text, request.idempotency_key)
            : await deliverScope(deps, request);
    return { delivery_id, status };
  } catch (error) {
    deps.log({
      event: 'voice-instruct-failed',
      target_key: targetKey(request.target),
      error: error instanceof Error ? error.name : 'unknown',
    });
    return { delivery_id, status: 'failed' };
  }
}

export async function deliverInstruction(deps: AppDeps, request: InstructRequest): Promise<InstructResponse> {
  if (legacyDrafts(deps).length > 0) {
    return { delivery_id: receiptFor(request.target, request.idempotency_key), status: 'failed' };
  }
  if (!voiceActor(deps.db, request.target, deps.config.instanceOwnerId)) {
    return { delivery_id: receiptFor(request.target, request.idempotency_key), status: 'failed' };
  }
  let cache = deliveries.get(deps);
  if (!cache) {
    cache = new Map();
    deliveries.set(deps, cache);
  }
  const now = Date.now();
  for (const [cachedKey, cached] of cache) {
    if (cached.expiresAt <= now) cache.delete(cachedKey);
  }
  const key = `${targetKey(request.target)}:${request.idempotency_key}`;
  const existing = cache.get(key);
  if (existing) return existing.promise;

  const delivery = { promise: attempt(deps, request), expiresAt: now + DELIVERY_TTL_MS };
  cache.set(key, delivery);
  const result = await delivery.promise;
  if (result.status === 'failed' && cache.get(key) === delivery) cache.delete(key);
  return result;
}
