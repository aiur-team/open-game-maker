import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { AiurConfigError, AiurContractError, AiurHttpError, AiurUnavailableError } from '@ogm/aiur-client';
import { CreateJobRequest, GameId, JobPlan, MicroUsd, type JobModelSettings } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { authorize } from '@ogm/policy';
import { and, eq } from 'drizzle-orm';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { getGameAccess, listGames as listVisibleGames, listsGame, ownerFor } from '../games/games.js';
import { authorizedGameById, isCurrentGameEditor } from '../games/authorize.js';
import { isReviewAdmin } from '../games/review-admin.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { acceptedView, budgetAudience, jobView, refusalView } from '../budget/audience.js';
import { AdmissionRefused, admit } from './admission.js';
import { isEnergyProbe } from '../qa/energy-probe.js';
import { createControlsRoutes, storedDaemonFor } from './controls.js';
import { createWorkRoutes } from './work-routes.js';
import { findJob, findJobRow, listJobs } from './repo.js';
import { raiseCap } from './spend-cap.js';
import { requireStudioPlan } from './studio-plan.js';
import { isTerminal } from './state.js';
import { allowJobCreate } from './rate-limit.js';
import { prepareOwnerCaptures, reportLog } from '../reports/owner-captures.js';
import { scheduleReportCaptures } from '../reports/capture-delivery.js';
import { listSince } from '../build-chat/store.js';
import { allowsMeteredDispatch } from '../gameplay/policy.js';
import { requireUsableAssets } from '../game-conversation/attached-assets.js';
import { answerTask, getsTaskAnswer } from '../game-conversation/task-turns.js';

export const prefix = '/api/v1';

const listQuery = z.union([z.object({ gameId: GameId }).strict(), z.object({ state: z.literal('active') }).strict()]);
const patchBody = z.object({ plan: JobPlan }).strict();
const raiseBody = z.object({ amountMicroUsd: MicroUsd }).strict();

function defaults(deps: AppDeps) {
  return {
    dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
    creatorJobLimit: deps.config.creatorJobLimit,
    defaultAllowanceConfigured: deps.config.defaultDailyAllowanceConfigured,
    resetZone: deps.config.resetZoneDefault,
  };
}

// Review administrators may read any game's jobs; everyone else needs current edit rights on the game.
function requireRead(c: Context<ApiBindings>, gameId: string) {
  const principal = requirePrincipal(c, ['user']);
  if (isReviewAdmin(c.get('deps'), principal)) return;
  requireEdit(c, gameId);
}

function requireEdit(c: Context<ApiBindings>, gameId: string) {
  const game = authorizedGameById(c, 'game.edit', gameId);
  if (!isCurrentGameEditor(c.get('deps'), game, requirePrincipal(c, ['user']))) throw new HttpError(403, 'forbidden');
}

const routes = new Hono<ApiBindings>()
  .post('/jobs', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const expectedUserId = c.req.header('x-ogm-expected-user-id');
    if (expectedUserId !== undefined && expectedUserId !== principal.userId)
      throw new HttpError(409, 'account_changed');
    if (principal.capability !== 'creator') throw new HttpError(403, 'forbidden');
    if (!allowJobCreate(c.get('deps'), principal.userId)) throw new HttpError(429, 'rate_limited');
    const body = await parseBody(c, CreateJobRequest);
    if (body.kind === 'scope') throw new HttpError(403, 'scope_job_not_allowed');
    const deps = c.get('deps');
    requireUsableAssets(deps.db, body.plan.summary, { gameId: body.gameId, userId: principal.userId });
    if (body.idempotencyKey?.startsWith('chat:')) {
      const turn = deps.config.gameConversationEnabled
        ? true
        : deps.db
            .select({ id: schema.gameConversationTurns.id })
            .from(schema.gameConversationTurns)
            .where(eq(schema.gameConversationTurns.id, body.idempotencyKey.slice('chat:'.length)))
            .get();
      if (turn) throw new HttpError(403, 'reserved_idempotency_key');
    }
    try {
      const bindReportCaptures =
        body.kind === 'feature' && body.branchId === 'main'
          ? await prepareOwnerCaptures(deps, body.gameId, principal.userId, body.idempotencyKey, reportLog(body.plan))
          : undefined;
      const accepted = await admit(
        {
          db: deps.db,
          sqlite: deps.sqlite,
          events: deps.events,
          defaults: defaults(deps),
          newGameDailyLimit: deps.config.testerNewGamesPerDay,
          qaEnergyProbe: isEnergyProbe(c, principal.userId),
          recordTypedOpening: true,
          ...(bindReportCaptures ? { bindReportCaptures: bindReportCaptures.bind } : {}),
        },
        body,
        actorFromPrincipal(principal),
      );
      if (bindReportCaptures) scheduleReportCaptures(deps, bindReportCaptures.reportId);
      if (
        !accepted.reused &&
        body.idempotencyKey?.startsWith('edit:bug-') &&
        allowsMeteredDispatch(c) &&
        getsTaskAnswer(deps, principal.userId, accepted.jobId)
      ) {
        const opening = listSince(deps.sqlite, accepted.jobId, 0, 1)[0];
        if (opening) answerTask(deps, principal.userId, opening, { bugReport: true });
      }
      return c.json(acceptedView(budgetAudience(c), accepted), 202);
    } catch (error) {
      if (error instanceof AdmissionRefused) return c.json(refusalView(budgetAudience(c), error.body), 402);
      throw error;
    }
  })
  .get('/jobs', (c) => {
    const principal = requirePrincipal(c, ['user']);
    const query = parseQuery(c, listQuery);
    const deps = c.get('deps');
    if ('gameId' in query) {
      requireRead(c, query.gameId);
      const audience = budgetAudience(c);
      return c.json({ jobs: listJobs(deps.db, query.gameId).map((job) => jobView(audience, job)) });
    }

    const admin = isReviewAdmin(deps, principal);
    const games = admin
      ? deps.db.select().from(schema.games).all()
      : listVisibleGames(deps.db, actorFromPrincipal(principal));
    const visibleGameIds = games
      .filter(listsGame(deps.db, actorFromPrincipal(principal)))
      .filter(
        (game) =>
          admin ||
          (authorize(actorFromPrincipal(principal), 'game.edit', {
            ownerId: ownerFor(deps.db, game, principal.userId),
            visibility: game.visibility,
            releaseState: game.releaseState,
            gameAccess: getGameAccess(deps.db, game.id, principal.userId),
          }).ok &&
            isCurrentGameEditor(deps, game, principal)),
      )
      .map((game) => game.id);
    const audience = budgetAudience(c);
    const jobs = listJobs(deps.db, visibleGameIds)
      .filter((job) => !isTerminal(job.state))
      .map((job) => jobView(audience, job));
    return c.json({ jobs });
  })
  .get('/jobs/:id', (c) => {
    requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const row = findJobRow(deps.db, c.req.param('id'));
    requireRead(c, row.gameId);
    return c.json(jobView(budgetAudience(c), findJob(deps.db, row.id)));
  })
  .get('/jobs/:id/model-settings', async (c) => {
    requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const row = findJobRow(deps.db, c.req.param('id'));
    requireRead(c, row.gameId);
    c.header('Cache-Control', 'private, no-store');
    try {
      const client = await storedDaemonFor(deps, row.gameId);
      const configured = await client?.configuredModelRoutes(AbortSignal.timeout(5000));
      return c.json<JobModelSettings>({
        configuredRoutes:
          configured?.routes.map(({ position, backend, model, effort }) => ({ position, backend, model, effort })) ??
          null,
      });
    } catch (error) {
      if (error instanceof AiurHttpError && (error.status === 404 || error.status === 405)) {
        return c.json<JobModelSettings>({ configuredRoutes: null });
      }
      if (
        error instanceof AiurHttpError ||
        error instanceof AiurUnavailableError ||
        error instanceof AiurContractError ||
        error instanceof AiurConfigError
      ) {
        throw new HttpError(503, 'model_routes_unavailable');
      }
      throw error;
    }
  })
  .patch('/jobs/:id', async (c) => {
    requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const row = findJobRow(deps.db, c.req.param('id'));
    requireEdit(c, row.gameId);
    if (row.state !== 'queued' || (row.idempotencyKey ?? '').startsWith('planner:'))
      throw new HttpError(409, 'job_not_queued');
    const { plan } = await parseBody(c, patchBody);
    requireStudioPlan(row.kind, plan);
    const updated = deps.db
      .update(schema.jobs)
      .set({ plan: JSON.stringify(plan), updatedAt: new Date().toISOString() })
      .where(and(eq(schema.jobs.id, row.id), eq(schema.jobs.state, 'queued')))
      .run();
    if (updated.changes !== 1) throw new HttpError(409, 'job_not_queued');
    return c.json(jobView(budgetAudience(c), findJob(deps.db, row.id)));
  })
  .post('/jobs/:id/raise-cap', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const row = findJobRow(deps.db, c.req.param('id'));
    requireAuthorization(authorize(actorFromPrincipal(principal), 'admin.budget.set', {}));
    if (row.aiurRepo === null) throw new HttpError(409, 'job_not_filed');
    const { amountMicroUsd } = await parseBody(c, raiseBody);
    const aiur = await deps.aiurClientForGame(row.gameId);
    return c.json(
      await raiseCap(
        { db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults: defaults(deps) },
        row.id,
        amountMicroUsd,
        aiur,
      ),
    );
  });

routes.route('/jobs', createWorkRoutes());
routes.route(
  '/jobs',
  createControlsRoutes({ daemonFor: storedDaemonFor, issues: (deps) => deps.registry.issueStateWriter }),
);

export default routes;
