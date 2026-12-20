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
import { resourceOrigin } from '../app/browser-origins.js';
import { ConversationAnswer, WorkProposal, type GameConversationScope } from './adapter.js';
import { configureGameConversation } from './config.js';
import { EditorView, creatorEditStatus, fileCreatorEdit, readRecord } from './creator-edit.js';
import {
  beginTurn,
  claimAnswer,
  claimedSince,
  history,
  presentTurn,
  readTurn,
  recentTurns,
  saveAdmissionError,
  saveAnswer,
  saveJob,
  threadKey,
  type Turn,
} from './store.js';

export const prefix = '/api/v1';
// The API's route scan calls this once at boot: `OGM_GAME_CONVERSATION=on` installs the headless answer path.
export const setup = (deps: AppDeps) => configureGameConversation(deps);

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
    view: EditorView.optional(),
  })
  .strict();
// Per-turn deadline (#3429): the backends' fallback and the parse retry all fit inside it.
const TURN_TIMEOUT_MS = 60_000;
const RECENT_TURNS = 10;
const DAY_MS = 24 * 60 * 60_000;
// Turns this process is answering, held from the model call until the reply is saved: a repeat of the same request
// waits for that reply instead of asking the model again.
const answeringByApp = new WeakMap<AppDeps, Map<string, Promise<void>>>();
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
  return { deps, principal, game, scope, thread, adapter };
}

// Only the game's owner gets an agent reply in its editor or play chat (Kevin 12-18 MVP decision): admins and members
// with an edit or play grant can still read their own thread, but never start a model call.
function requireOwner({ game, principal }: ReturnType<typeof threadFor>) {
  if (game.ownerId !== principal.userId) throw new HttpError(403, 'conversation_owner_only');
}

const present = (deps: AppDeps, turn: Turn) => presentTurn(turn, creatorEditStatus(deps.db, turn.id));

// An owner's change request on their own game's main branch files its ticket at once (no confirm step), only where
// the host turns chat filing on: a chat answer alone never creates work (#3429); the work seam (#3432) owns filing.
async function fileOwnerEdit(
  c: Context<ApiBindings>,
  ctx: ReturnType<typeof threadFor>,
  turn: Turn,
  view?: EditorView,
) {
  const { deps, principal, game, scope } = ctx;
  if (
    !deps.config.chatFilesEdits ||
    !turn.proposalJson ||
    turn.jobId ||
    scope.kind !== 'edit' ||
    scope.branch !== 'main' ||
    game.ownerId !== principal.userId
  )
    return turn;
  const proposal = WorkProposal.parse(JSON.parse(turn.proposalJson));
  await fileCreatorEdit(deps, game, turn, proposal.plan.title, view, resourceOrigin(deps.config, c.req.raw));
  return turn;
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
    const messages = changes.map(({ turn }) => present(deps, turn));
    return c.json({ messages, nextAfter: changes.at(-1)?.cursor ?? after });
  })
  .post(path, async (c) => {
    const { branch } = parseQuery(c, sendQuery);
    const ctx = threadFor(c, branch);
    requireOwner(ctx);
    const { deps, principal, scope, thread, adapter } = ctx;
    const { requestId, message, view } = await parseBody(c, messageBody);
    if (!allowTurn(deps, principal.userId)) throw new HttpError(429, 'rate_limited');
    requireMeteredDispatch(c);
    const turn = beginTurn(deps.db, thread, requestId, message);
    if (turn.message !== message) throw new HttpError(409, 'conversation_request_conflict');
    if (turn.reply) return c.json(present(deps, await fileOwnerEdit(c, ctx, turn, view)));
    let answering = answeringByApp.get(deps);
    if (!answering) answeringByApp.set(deps, (answering = new Map()));
    const earlier = answering.get(turn.id);
    if (earlier) {
      await earlier;
      const done = readTurn(deps.db, thread, turn.id);
      if (!done?.reply) throw new HttpError(502, 'conversation_reply_unavailable');
      return c.json(present(deps, await fileOwnerEdit(c, ctx, done, view)));
    }
    const cap = deps.config.gameConversationDailyTurns;
    const since = new Date(Date.now() - DAY_MS).toISOString();
    if (cap && claimedSince(deps.db, principal.userId, since, turn.id) >= cap)
      throw new HttpError(429, 'conversation_daily_limit');
    // Reserved before any model call: an answer another API process started may still be spending.
    if (!claimAnswer(deps.db, thread, turn.id, TURN_TIMEOUT_MS + 15_000))
      throw new HttpError(409, 'conversation_turn_in_progress');
    let release!: () => void;
    answering.set(turn.id, new Promise<void>((resolve) => (release = resolve)));
    try {
      return await answerTurn();
    } finally {
      answering.delete(turn.id);
      release();
    }

    async function answerTurn() {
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
            recent: recentTurns(deps.db, thread, turn.seq, RECENT_TURNS),
            ...(view ? { view } : {}),
            signal: AbortSignal.timeout(TURN_TIMEOUT_MS),
          }),
        );
        if (answer.proposal && JSON.stringify(answer.proposal).length > 32_000)
          throw new Error('conversation_proposal_too_large');
      } catch {
        throw new HttpError(502, 'conversation_reply_unavailable');
      }
      // The provider may take time. Check that the caller still has access to this exact thread.
      await refreshPrincipal(c, principal.userId);
      const current = threadFor(c, branch);
      requireOwner(current);
      if (current.thread.scope !== thread.scope) throw new HttpError(409, 'conversation_scope_changed');
      const saved = saveAnswer(deps.db, thread, turn.id, answer);
      return c.json(present(deps, await fileOwnerEdit(c, current, saved, view)));
    }
  })
  .post(`${path}/:turnId/confirm`, async (c) => {
    const { branch } = parseQuery(c, sendQuery);
    if (!branch) throw new HttpError(403, 'conversation_work_forbidden');
    const { deps, principal, scope, thread } = threadFor(c, branch);
    if (scope.kind !== 'edit' || scope.branch !== 'main') throw new HttpError(403, 'conversation_work_forbidden');
    const turn = readTurn(deps.db, thread, c.req.param('turnId'));
    if (!turn?.proposalJson) throw new HttpError(404, 'conversation_proposal_not_found');
    if (turn.jobId || readRecord(deps.db, turn.id)) return c.json(present(deps, turn));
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
      return c.json(present(deps, saveJob(deps.db, thread, turn.id, accepted.jobId)), 202);
    } catch (error) {
      if (error instanceof AdmissionRefused) {
        saveAdmissionError(deps.db, thread, turn.id, error.body.error);
        throw new HttpError(402, error.body.error);
      }
      throw error;
    }
  });
