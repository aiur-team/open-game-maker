import { createHash } from 'node:crypto';

import { AiurHttpError, type AiurClient } from '@ogm/aiur-client';
import type { VoiceExecutorPoint, VoiceTarget, VoiceTranscriptRequest, VoiceTranscriptResponse } from '@ogm/contracts';

import { aiurOff } from '../app/aiur-switch.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { coreDaemon } from '../commands/core.js';
import { elementContext } from '../executor-thread/element-context.js';
import { storedMedia } from '../executor-thread/media.js';
import { sendMessage } from '../executor-thread/ogm-thread.js';
import { VOICE_TOKEN_TTL_SEC } from './token.js';

type ExecutorTarget = Extract<VoiceTarget, { kind: 'executor' }>;
type Receipt = NonNullable<VoiceTranscriptResponse['executor_delivery']>;
type Session = {
  ownerId: string;
  expiresAt: number;
  point: VoiceExecutorPoint | undefined;
  pointTurn?: string;
  pointAcknowledged?: boolean;
  turns: Map<string, Promise<Receipt>>;
  last: Promise<unknown>;
};

// The host ends a call after two idle minutes. Keep its point and receipts through the token refresh/retry window.
const IDLE_MS = VOICE_TOKEN_TTL_SEC * 1000;
const MAX_SESSIONS = 256;
const MAX_TURNS = 1024;
const sessions = new WeakMap<AppDeps, Map<string, Session>>();

export function executorClient(deps: AppDeps): AiurClient {
  const found = coreDaemon(deps, 'core');
  if (!found) throw new HttpError(503, 'core_daemon_unavailable');
  return found.client;
}

// The owner sets the element once at call start. Token refreshes use the same session and cannot replace its point.
export function bindExecutorCall(
  deps: AppDeps,
  target: ExecutorTarget,
  point?: VoiceExecutorPoint,
  resume = false,
): void {
  if (!target.session_id) return;
  const now = Date.now();
  const calls = sessions.get(deps) ?? new Map<string, Session>();
  for (const [id, session] of calls) if (session.expiresAt <= now) calls.delete(id);
  sessions.set(deps, calls);
  const existing = calls.get(target.session_id);
  if (existing) {
    if (existing.ownerId !== target.creator_id || (point && JSON.stringify(point) !== JSON.stringify(existing.point)))
      throw new HttpError(409, 'executor_voice_session_conflict');
    existing.expiresAt = now + IDLE_MS;
    return;
  }
  // An expired or restarted API cannot reconstruct the original attachment binding. Leave the point with the caller.
  if (resume) throw new HttpError(409, 'executor_voice_session_expired');
  if (calls.size >= MAX_SESSIONS) throw new HttpError(429, 'rate_limited');
  calls.set(target.session_id, {
    ownerId: target.creator_id,
    expiresAt: now + IDLE_MS,
    point,
    turns: new Map(),
    last: Promise.resolve(),
  });
}

export async function deliverExecutorTurn(
  deps: AppDeps,
  target: ExecutorTarget,
  request: VoiceTranscriptRequest,
): Promise<{ receipt: Receipt; inserted: boolean }> {
  const session = target.session_id && sessions.get(deps)?.get(target.session_id);
  if (!session || session.ownerId !== target.creator_id || session.expiresAt <= Date.now())
    throw new HttpError(404, 'voice_target_not_found');
  session.expiresAt = Date.now() + IDLE_MS;

  const turn = JSON.stringify([request.conversation_id, request.turn_id]);
  const existing = session.turns.get(turn);
  if (existing) return { receipt: await existing, inserted: false };
  if (session.turns.size >= MAX_TURNS) throw new HttpError(429, 'rate_limited');

  // Reserve the point before delivery and keep the same payload on retries, even if an earlier result was lost.
  if (session.point) session.pointTurn ??= turn;
  const point = session.pointTurn === turn ? session.point : undefined;
  const requestId = createHash('sha256')
    .update(JSON.stringify([target.creator_id, target.session_id, turn]))
    .digest('hex')
    .slice(0, 40);
  const delivery = session.last.then(async () => {
    if (session.point && !point && !session.pointAcknowledged)
      throw new HttpError(503, 'executor_voice_delivery_pending');
    const receipt = await sendExecutorTurn(deps, target.creator_id, request.text, requestId, point);
    if (point) session.pointAcknowledged = true;
    return receipt;
  });
  session.turns.set(turn, delivery);
  session.last = delivery.catch(() => undefined);
  try {
    return { receipt: await delivery, inserted: true };
  } catch (error) {
    session.turns.delete(turn);
    throw error;
  }
}

async function sendExecutorTurn(
  deps: AppDeps,
  ownerId: string,
  text: string,
  requestId: string,
  point: VoiceExecutorPoint | undefined,
): Promise<Receipt> {
  // Daemon journal entries may omit the request ID. The context note identifies the matching operator turn either way.
  const turnMarker = requestId.slice(0, 16);
  const context = ['two-way voice', `turn ${turnMarker}`];
  if (point) context.push(`screen ${point.context.screen}`, ...elementContext(point.context.element));
  const contextLine = `[Sent from Open Game Maker: ${context.join(', ')}]`;
  if (aiurOff(deps)) {
    const message = await sendMessage(
      deps,
      ownerId,
      {
        text,
        clientRequestId: `ogm:voice:${requestId}`,
        context: point?.context,
        contextLine,
        pointed: point !== undefined,
        attachments: await storedMedia(deps, point?.attachment ? [point.attachment] : []),
      },
      // The voice host has a 12-second callback deadline. Acknowledge the durable row now; the journal supplies the
      // model's reply as soon as it finishes, using the same ordered answer queue as typed chat.
      0,
    );
    return {
      status: message.delivery,
      message_id: message.id,
      message_pos: message.pos,
      request_id: message.pos,
      turn_marker: turnMarker,
      pointed: point !== undefined,
    };
  }
  const message = await executorClient(deps)
    .sendExecutorThreadMessage(
      {
        text: `${text}\n\n${contextLine}`,
        client_request_id: `ogm:voice:${requestId}`,
        ...(point?.attachment ? { attachments: [point.attachment] } : {}),
      },
      AbortSignal.timeout(10_000),
    )
    .catch((error: unknown) => {
      if (error instanceof AiurHttpError && error.status === 409 && error.code === 'executor_unavailable')
        throw new HttpError(409, 'executor_unavailable');
      throw new HttpError(502, 'core_daemon_unavailable');
    });
  if (message.delivery === 'outcome_unknown' || (message.pos == null && message.request_id == null))
    throw new HttpError(503, 'executor_voice_delivery_pending');
  return {
    status: message.delivery === 'queued' ? 'queued' : 'delivered',
    message_id: message.id,
    ...(message.pos == null ? {} : { message_pos: message.pos }),
    ...(message.request_id == null ? {} : { request_id: message.request_id }),
    turn_marker: turnMarker,
    pointed: point !== undefined,
  };
}
