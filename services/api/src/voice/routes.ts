import { createHash, timingSafeEqual } from 'node:crypto';

import type { Context } from 'hono';
import { Hono } from 'hono';

import {
  InstructRequest,
  VoiceCommandAnswerRequest,
  VoiceTokenRequest,
  VoiceTranscriptRequest,
  type VoiceTokenResponse,
} from '@ogm/contracts';
import { authorize } from '@ogm/policy';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { aiurOff } from '../app/aiur-switch.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import type { AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { requireNotStopped } from '../costs/stops.js';
import { authorizedGameById } from '../games/authorize.js';
import { findJobRow } from '../jobs/repo.js';
import { registerVoiceTarget } from './briefing-push.js';
import { answerVoiceCommand } from './command-answer.js';
import { deliverInstruction } from './instruct.js';
import { mintVoiceToken, VOICE_DICTATION_TOKEN_SCOPE } from './token.js';
import { appendVoiceTranscript } from './transcript.js';
import { ticketChannel } from './ticket.js';
import { bindExecutorCall, executorClient } from './executor.js';
import { gameDrafts } from '../new-game/drafts.js';
import { voiceActor } from './access.js';
import { requireCommandOwner, requireInstanceOwner } from '../commands/owner.js';
import { authorizeConversationVoice, rejectConversationCallback } from './game-conversation.js';
import { noteVoiceFailure } from './refusals.js';

export const prefix = '/';

const DICTATION_TOKENS_PER_MINUTE = 10;
const CLIENT_ERRORS_PER_MINUTE = 20;
type Limiters = { dictation: ReturnType<typeof createRateLimiter>; clientError: ReturnType<typeof createRateLimiter> };
const limiters = new WeakMap<AppDeps, Limiters>();

export function setup(deps: AppDeps): void {
  limiters.set(deps, {
    dictation: createRateLimiter(DICTATION_TOKENS_PER_MINUTE, 60_000),
    clientError: createRateLimiter(CLIENT_ERRORS_PER_MINUTE, 60_000),
  });
}

function limiter(c: Context<ApiBindings>, name: keyof Limiters): ReturnType<typeof createRateLimiter> {
  const found = limiters.get(c.get('deps'));
  if (!found) throw new Error('voice context used before setup');
  return found[name];
}

// What the composer reports when send, upload, dictation or voice fails in the browser; never audio or tokens.
const VoiceClientErrorReport = z
  .object({
    action: z.enum(['send', 'upload', 'dictation', 'voice']),
    code: z.string().min(1).max(64),
    message: z.string().max(500),
    target_kind: z.string().max(32).optional(),
  })
  .strict();

function internalSecret(given: string | undefined, expected: string | undefined): boolean {
  if (!expected) return false;
  const actualHash = createHash('sha256')
    .update(given ?? '')
    .digest();
  const expectedHash = createHash('sha256').update(expected).digest();
  return timingSafeEqual(actualHash, expectedHash);
}

/** The New Game talk step's dictation target before a draft exists; the web app sends the same ids. */
const NEW_GAME_DICTATION_ID = 'new-draft';

function isNewGameDictation(target: VoiceTokenRequest['target']): boolean {
  return (
    target.kind === 'scope' && target.game_id === NEW_GAME_DICTATION_ID && target.session_id === NEW_GAME_DICTATION_ID
  );
}

function isBugReportDictation(c: Context<ApiBindings>, target: VoiceTokenRequest['target']): boolean {
  return target.kind === 'edit' && !target.job_id && !target.branch_id && c.req.query('briefing') === 'false';
}

async function authorizedTarget(c: Context<ApiBindings>, coreDictation = false) {
  const principal = requirePrincipal(c, ['user']);
  requireNotStopped(c.get('deps').db, 'elevenlabs');
  const { target, executor_point, executor_resume } = await parseBody(c, VoiceTokenRequest);
  if (
    ((executor_point || executor_resume) && (coreDictation || target.kind !== 'executor' || !target.session_id)) ||
    (executor_resume && executor_point)
  ) {
    throw new HttpError(400, 'invalid_request');
  }
  if (target.kind === 'questions') requireCommandOwner(c);
  if (target.kind === 'game_conversation') {
    authorizeConversationVoice(c, principal, target);
    return { principal, target };
  }
  const { db } = c.get('deps');
  if (target.creator_id !== principal.userId) throw new HttpError(403, 'not_target_creator');
  // A ticket's Conversation (#2275): a core ticket is for who answers its Commands, a game's needs the right to edit the game;
  // either way the ticket must be one its Conversation can reach.
  if (target.kind === 'ticket') {
    if (target.game_id === 'core') requireCommandOwner(c);
    else authorizedGameById(c, 'game.edit', target.game_id);
    await ticketChannel(c.get('deps'), target).catch((error: unknown) => {
      throw error instanceof HttpError ? error : new HttpError(404, 'ticket_not_found');
    });
    return { principal, target };
  }
  // Dictation just transcribes the owner's words. Live calls use the same thread backend as typed sends.
  if (target.kind === 'executor') {
    requireInstanceOwner(c);
    if (!coreDictation && !aiurOff(c.get('deps'))) executorClient(c.get('deps'));
    return { principal, target, executor_point, executor_resume };
  }
  // Core reviews have no game. This reserved edit target is accepted only for dictation and only for who answers Commands.
  if (coreDictation && target.kind === 'edit' && target.game_id === 'core' && !target.job_id) {
    requireCommandOwner(c);
    return { principal, target };
  }
  // New Game's talk step dictates before its draft exists (the draft waits on aiur), so the mic works from the first
  // moment (#2284). This reserved target is dictation-only and needs only the right to start a game.
  if (coreDictation && isNewGameDictation(target)) {
    requireAuthorization(authorize(actorFromPrincipal(principal), 'game.create', {}));
    return { principal, target };
  }
  // A bug report is voice-first for every player (#3038). Without a briefing, a dictation token only returns the
  // caller's own words to the caller, so the right to play the game is enough.
  if (coreDictation && isBugReportDictation(c, target)) {
    authorizedGameById(c, 'game.play', target.game_id);
    return { principal, target };
  }
  if (target.kind === 'scope') {
    const draft = gameDrafts.get(db, target.session_id);
    if (draft && draft.id === target.game_id) {
      requireAuthorization(
        authorize(actorFromPrincipal(principal), 'game.edit', {
          ownerId: draft.creatorId,
        }),
      );
      if (draft.gameId !== null || !['open', 'agreed'].includes(draft.status))
        throw new HttpError(404, 'scope_not_in_game');
      return { principal, target };
    }
  }
  const game = authorizedGameById(c, 'game.edit', target.game_id);

  if (target.kind === 'build') {
    const job = findJobRow(db, target.job_id);
    if (job.gameId !== game.id || job.aiurIssueNumber === null || String(job.aiurIssueNumber) !== target.ticket) {
      throw new HttpError(403, 'job_not_in_game');
    }
  } else if (target.kind === 'scope') {
    const session = db.select().from(schema.scopeSessions).where(eq(schema.scopeSessions.id, target.session_id)).get();
    if (!session || session.gameId !== game.id || session.creatorId !== principal.userId) {
      throw new HttpError(403, 'scope_not_in_game');
    }
  } else if (target.kind === 'edit' && target.job_id) {
    const job = findJobRow(db, target.job_id);
    if (job.gameId !== game.id) throw new HttpError(403, 'job_not_in_game');
  }

  return { principal, target };
}

function tokenResponse(
  deps: AppDeps,
  sub: string,
  target: VoiceTokenRequest['target'],
  scope?: string,
  register = true,
) {
  const { config } = deps;
  if (!config.voiceTokenSecret || !config.voiceWsUrl) throw new HttpError(503, 'voice_unavailable');

  const { token, exp } = mintVoiceToken({ secret: config.voiceTokenSecret, sub, target, scope });
  if (register) registerVoiceTarget(target);
  return {
    token,
    expires_at: new Date(exp * 1000).toISOString(),
    url: config.voiceWsUrl,
  } satisfies VoiceTokenResponse;
}

// POST /api/v1/voice/token: a short-lived token for the voice host, only for a target the caller may edit.
const routes = new Hono<ApiBindings>().post('/api/v1/voice/token', async (c) => {
  const { principal, target, executor_point, executor_resume } = await authorizedTarget(c);
  const deps = c.get('deps');
  const body = tokenResponse(deps, principal.userId, target, undefined, target.kind !== 'executor');
  if (target.kind === 'executor' && target.session_id) {
    bindExecutorCall(deps, target, executor_point, executor_resume);
    registerVoiceTarget(target);
  }
  return c.json(body);
});

routes.post('/api/v1/voice/dictation-token', async (c) => {
  const { principal, target } = await authorizedTarget(c, true);
  if (!limiter(c, 'dictation')(principal.userId)) throw new HttpError(429, 'rate_limited');
  const body = tokenResponse(
    c.get('deps'),
    principal.userId,
    target,
    VOICE_DICTATION_TOKEN_SCOPE,
    c.req.query('briefing') !== 'false' && target.game_id !== 'core' && !isNewGameDictation(target),
  );
  const url = new URL(body.url);
  url.searchParams.set('mode', 'dictate');
  return c.json({ ...body, url: url.toString() });
});

// POST /api/v1/voice/client-error: one structured log line per composer failure, so a phone failure is readable.
routes.post('/api/v1/voice/client-error', async (c) => {
  const principal = requirePrincipal(c, ['user']);
  const report = await parseBody(c, VoiceClientErrorReport);
  if (!limiter(c, 'clientError')(principal.userId)) throw new HttpError(429, 'rate_limited');
  // A voice call that cannot start sends product questions back to cards until voice works again (#4919).
  if (report.action === 'voice') noteVoiceFailure(c.get('deps'), report.code);
  c.get('deps').log({
    event: 'voice_client_error',
    user_id: principal.userId,
    ...report,
    user_agent: (c.req.header('user-agent') ?? '').slice(0, 512),
  });
  return c.body(null, 204);
});

routes.post('/internal/voice/instruct', async (c) => {
  const deps = c.get('deps');
  if (!internalSecret(c.req.header('x-ogm-internal'), deps.config.voiceInternalSecret)) {
    throw new HttpError(401, 'unauthorized');
  }
  const request = await parseBody(c, InstructRequest);
  rejectConversationCallback(request.target);
  if (!voiceActor(deps.db, request.target, deps.config.instanceOwnerId))
    throw new HttpError(403, 'voice_access_revoked');
  if (request.target.kind === 'executor') throw new HttpError(409, 'voice_target_uses_transcript');
  const response = await deliverInstruction(deps, request);
  return response.status === 'failed' ? c.json(response, 500) : c.json(response);
});

routes.post('/internal/voice/transcript', async (c) => {
  const deps = c.get('deps');
  if (!internalSecret(c.req.header('x-ogm-internal'), deps.config.voiceInternalSecret)) {
    throw new HttpError(401, 'unauthorized');
  }
  const request = await parseBody(c, VoiceTranscriptRequest);
  rejectConversationCallback(request.target);
  if (!voiceActor(deps.db, request.target, deps.config.instanceOwnerId))
    throw new HttpError(403, 'voice_access_revoked');
  const response = await appendVoiceTranscript(deps, request);
  if (response === null) throw new HttpError(404, 'voice_target_not_found');
  return c.json(response);
});

routes.post('/internal/voice/command-answer', async (c) => {
  const deps = c.get('deps');
  if (!internalSecret(c.req.header('x-ogm-internal'), deps.config.voiceInternalSecret)) {
    throw new HttpError(401, 'unauthorized');
  }
  const request = await parseBody(c, VoiceCommandAnswerRequest);
  rejectConversationCallback(request.target);
  if (!voiceActor(deps.db, request.target, deps.config.instanceOwnerId))
    throw new HttpError(403, 'voice_access_revoked');
  const response = await answerVoiceCommand(deps, request);
  if (response.status === 'stale') return c.json(response, 409);
  if (response.status === 'failed') return c.json(response, 500);
  return c.json(response);
});

export default routes;
