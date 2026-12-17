import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { actorFromPrincipal } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { authorizedGame, isCurrentGameEditor } from '../games/authorize.js';
import { requireMeteredDispatch } from '../gameplay/policy.js';
import { AdmissionRefused, admit } from '../jobs/admission.js';
import { allowJobCreate } from '../jobs/rate-limit.js';
import { isEnergyProbe } from '../qa/energy-probe.js';
import { ConversationAnswer, WorkProposal, type GameConversationScope } from './adapter.js';
import {
  beginTurn,
  history,
  presentTurn,
  readTurn,
  saveAdmissionError,
  saveAnswer,
  saveJob,
  threadKey,
} from './store.js';

export const prefix = '/api/v1';

const path = '/games/:gameId/conversation/messages';
const scopeQuery = { branch: z.string().min(1).max(128).optional() };
const readQuery = z.object({ ...scopeQuery, after: z.coerce.number().int().nonnegative().default(0) }).strict();
const sendQuery = z.object(scopeQuery).strict();
const messageBody = z
  .object({
    requestId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/u),
    message: z
      .string()
      .max(16_000)
      .refine((message) => message.trim().length > 0),
  })
  .strict();
const rateByApp = new WeakMap<AppDeps, ReturnType<typeof createRateLimiter>>();

function allowTurn(deps: AppDeps, userId: string) {
  let limiter = rateByApp.get(deps);
  if (!limiter) {
    limiter = createRateLimiter(60);
    rateByApp.set(deps, limiter);
  }
  return limiter(userId);
}

function threadFor(c: Context<ApiBindings>, branch: string | undefined) {
  const deps = c.get('deps');
  c.header('Cache-Control', 'private, no-store');
  const principal = requirePrincipal(c, ['user']);
  const expectedUserId = c.req.header('x-ogm-expected-user-id');
  if (expectedUserId !== undefined && expectedUserId !== principal.userId)
    throw new HttpError(409, 'conversation_account_changed');
  const game = authorizedGame(c, branch === undefined ? 'game.play' : 'game.edit');
  // Never fall back to a transport that creates a backing issue.
  const adapter = deps.gameConversation;
  if (!deps.config.gameConversationEnabled || !adapter) throw new HttpError(503, 'conversation_unavailable');
  let scope: GameConversationScope;
  if (branch === undefined) {
    if (!game.publishedReleaseId) throw new HttpError(404, 'conversation_release_not_found');
    scope = { kind: 'play', releaseId: game.publishedReleaseId };
  } else {
    if (!isCurrentGameEditor(deps, game, principal)) throw new HttpError(403, 'forbidden');
    let canonical = branch;
    if (branch !== 'main') {
      const row = deps.db
        .select({ name: schema.branches.name })
        .from(schema.branches)
        .where(and(eq(schema.branches.gameId, game.id), eq(schema.branches.id, branch)))
        .get();
      if (!row) throw new HttpError(404, 'branch_not_found');
      if (row.name === 'main') canonical = 'main';
    }
    scope = { kind: 'edit', branch: canonical };
  }
  const thread = {
    gameId: game.id,
    userId: principal.userId,
    scope: scope.kind === 'edit' ? `edit:${scope.branch}` : `play:${scope.releaseId}`,
  };
  return { deps, principal, scope, thread, adapter };
}

async function refreshPrincipal(c: Context<ApiBindings>, userId: string): Promise<void> {
  const sessionId = c.get('sessionId');
  c.set('sessionId', undefined);
  c.set('agentAuthenticated', false);
  for (const resolve of c.get('deps').registry.principalResolvers) {
    const principal = await resolve(c);
    if (!principal) continue;
    if (
      principal.kind !== 'user' ||
      principal.userId !== userId ||
      principal.platformRole === 'qa' ||
      (sessionId && c.get('sessionId') !== sessionId)
    )
      throw new HttpError(403, 'forbidden');
    c.set('principal', principal);
    return;
  }
  throw new HttpError(403, 'forbidden');
}

export default new Hono<ApiBindings>()
  .get(path, (c) => {
    const { branch, after } = parseQuery(c, readQuery);
    const { deps, thread } = threadFor(c, branch);
    const changes = history(deps.db, thread, after);
    // Upsert by turn id; its original seq remains the display order.
    const messages = changes.map(({ turn }) => presentTurn(turn));
    return c.json({ messages, nextAfter: changes.at(-1)?.cursor ?? after });
  })
  .post(path, async (c) => {
    const { branch } = parseQuery(c, sendQuery);
    const { deps, principal, scope, thread, adapter } = threadFor(c, branch);
    const { requestId, message } = await parseBody(c, messageBody);
    if (!allowTurn(deps, principal.userId)) throw new HttpError(429, 'rate_limited');
    requireMeteredDispatch(c);
    const turn = beginTurn(deps.db, thread, requestId, message);
    if (turn.message !== message) throw new HttpError(409, 'conversation_request_conflict');
    if (turn.reply) return c.json(presentTurn(turn));
    let answer: z.output<typeof ConversationAnswer>;
    try {
      answer = ConversationAnswer.parse(
        await adapter.answer({
          threadKey: threadKey(thread),
          turnId: turn.id,
          gameId: thread.gameId,
          scope,
          message: turn.message,
          sentAt: turn.sentAt,
          signal: AbortSignal.timeout(30_000),
        }),
      );
      if (answer.proposal && JSON.stringify(answer.proposal).length > 32_000)
        throw new Error('conversation_proposal_too_large');
    } catch {
      throw new HttpError(502, 'conversation_reply_unavailable');
    }
    // The provider may take time. Check that the caller still has access to this exact thread.
    await refreshPrincipal(c, principal.userId);
    if (threadFor(c, branch).thread.scope !== thread.scope) throw new HttpError(409, 'conversation_scope_changed');
    return c.json(presentTurn(saveAnswer(deps.db, thread, turn.id, answer)));
  })
  .post(`${path}/:turnId/confirm`, async (c) => {
    const { branch } = parseQuery(c, sendQuery);
    if (!branch) throw new HttpError(403, 'conversation_work_forbidden');
    const { deps, principal, scope, thread } = threadFor(c, branch);
    if (scope.kind !== 'edit' || scope.branch !== 'main') throw new HttpError(403, 'conversation_work_forbidden');
    const turn = readTurn(deps.db, thread, c.req.param('turnId'));
    if (!turn?.proposalJson) throw new HttpError(404, 'conversation_proposal_not_found');
    if (turn.jobId) return c.json(presentTurn(turn));
    if (!allowJobCreate(deps, principal.userId)) throw new HttpError(429, 'rate_limited');

    const proposal = WorkProposal.parse(JSON.parse(turn.proposalJson));
    try {
      const accepted = await admit(
        {
          db: deps.db,
          sqlite: deps.sqlite,
          events: deps.events,
          qaEnergyProbe: isEnergyProbe(c, principal.userId),
          defaults: {
            dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
            creatorJobLimit: deps.config.creatorJobLimit,
            defaultAllowanceConfigured: deps.config.defaultDailyAllowanceConfigured,
            resetZone: deps.config.resetZoneDefault,
          },
        },
        {
          ...proposal,
          gameId: thread.gameId,
          branchId: scope.branch,
          start: 'now',
          idempotencyKey: `chat:${turn.id}`,
        },
        actorFromPrincipal(principal),
      );
      return c.json(presentTurn(saveJob(deps.db, thread, turn.id, accepted.jobId)), 202);
    } catch (error) {
      if (error instanceof AdmissionRefused) {
        saveAdmissionError(deps.db, thread, turn.id, error.body.error);
        throw new HttpError(402, error.body.error);
      }
      throw error;
    }
  });
