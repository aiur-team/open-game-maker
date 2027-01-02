import { Hono } from 'hono';
import { AiurHttpError, type AiurBuildOrderClient } from '@ogm/aiur-client';
import { GamePlan } from '@ogm/contracts';
import { authorize } from '@ogm/policy';
import { z } from 'zod';

import type { ApiBindings } from '../app/types.js';
import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { AIUR_OFF, aiurOff } from '../app/aiur-switch.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import { parseBody } from '../app/validate.js';
import { createBodyLimit } from '../game-drafts/body-limit.js';
import { accessGeneration } from '../games/access-generation.js';
import { authorizedReviewGame } from '../games/authorize.js';
import { findVisibleGame, isOwner, ownerFor } from '../games/games.js';
import { isReviewAdmin } from '../games/review-admin.js';
import { handInPlan } from './hand-in.js';
import { PLAN_FEATURE, plannedBuildOrder, plannedIssues } from './plan.js';
import { moveStep } from './plan-order.js';
import { gameBuildOrderTickets, requireGameBuildOrder, settleDiscoveryBatch, withDiscoveryLease } from './scope.js';

export const prefix = '/api/v1';
const routes = new Hono<ApiBindings>();
/** A step by its issue number, and the one it goes before; `null` puts it last. */
const Step = z.number().int().positive();
const PlanStepMove = z.object({ step: Step, before: Step.nullable() }).strict();

routes.get('/games/:gameId/build-order', async (c) => {
  const principal = requirePrincipal(c, ['user']);
  if (principal.capability !== 'creator' || principal.platformRole === 'qa') throw new HttpError(403, 'forbidden');
  const game = authorizedReviewGame(c);
  const deps = c.get('deps');
  if (!isOwner(deps.db, game, principal.userId) && !isReviewAdmin(deps, principal))
    throw new HttpError(403, 'forbidden');
  const access = { access_generation: accessGeneration(c, game) };
  if (aiurOff(deps)) {
    c.header('Cache-Control', 'no-store');
    // Kept out of `features`: a published app heads its List and Timeline with those totals, and a plan is only part of
    // a game's work.
    const planned = plannedIssues(deps.db, game).length > 0;
    return c.json({ features: [], ...(planned && { plan: PLAN_FEATURE }), ...AIUR_OFF, ...access });
  }
  if (!game.githubOwner && !game.githubRepo) {
    c.header('Cache-Control', 'no-store');
    return c.json({ features: [], ...access });
  }
  return withDiscoveryLease(principal.userId, async () => {
    const tickets = await gameBuildOrderTickets(deps, game);
    const repository = `${game.githubOwner}/${game.githubRepo}`;
    const allowed = new Set(tickets.map((ticket) => ticket.ticket));
    if (allowed.size === 0) {
      c.header('Cache-Control', 'no-store');
      return c.json({ features: [], ...access });
    }
    const client = (await deps.aiurClientForGame(game.id)) as Awaited<ReturnType<typeof deps.aiurClientForGame>> &
      Partial<AiurBuildOrderClient>;
    if (!client.buildOrderFeatures || !client.scopedBuildOrder) throw new HttpError(503, 'build_order_unavailable');
    const signal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(15_000)]);
    const candidates = await client.buildOrderFeatures(signal).catch(() => {
      throw new HttpError(503, 'build_order_unavailable');
    });
    if (candidates.length > 256) throw new HttpError(503, 'build_order_unavailable');
    const features: string[] = [];
    for (let index = 0; index < candidates.length; index += 4) {
      if (signal.aborted) throw new HttpError(503, 'build_order_unavailable');
      const matches = await settleDiscoveryBatch(
        candidates.slice(index, index + 4).map(async (feature) => {
          try {
            const document = await client.scopedBuildOrder!(
              principal.userId,
              { kind: 'feature', key: feature },
              signal,
            );
            requireGameBuildOrder(document, feature, (ticket) => allowed.has(ticket), repository);
            return feature;
          } catch (error) {
            if ((error instanceof AiurHttpError || error instanceof HttpError) && error.status === 404) return null;
            throw new HttpError(503, 'build_order_unavailable');
          }
        }),
      );
      features.push(...matches.filter((feature): feature is string => feature !== null));
    }
    features.sort();
    c.header('Cache-Control', 'no-store');
    return c.json({ features, ...access });
  });
});

routes.get('/games/:gameId/build-order/:feature', async (c) => {
  const principal = requirePrincipal(c, ['user']);
  if (principal.capability !== 'creator' || principal.platformRole === 'qa') throw new HttpError(403, 'forbidden');
  const game = authorizedReviewGame(c);
  if (!isOwner(c.get('deps').db, game, principal.userId) && !isReviewAdmin(c.get('deps'), principal))
    throw new HttpError(403, 'forbidden');
  /* Taken before the plan is read, so rights that change meanwhile never count for it. */
  const access = { access_generation: accessGeneration(c, game) };
  const feature = c.req.param('feature');
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/u.test(feature)) throw new HttpError(404, 'build_order_not_found');
  const deps = c.get('deps');
  if (aiurOff(deps)) {
    if (feature !== PLAN_FEATURE) throw new HttpError(404, 'build_order_not_found');
    c.header('Cache-Control', 'no-store');
    return c.json({ ...(await plannedBuildOrder(deps, game)), ...access });
  }
  const tickets = await gameBuildOrderTickets(deps, game);
  const repository = `${game.githubOwner}/${game.githubRepo}`;
  const allowed = new Set(tickets.map((ticket) => ticket.ticket));
  const client = await deps.aiurClientForGame(game.id);
  const scoped = client as typeof client & Partial<AiurBuildOrderClient>;
  if (!scoped.scopedBuildOrder) throw new HttpError(503, 'build_order_unavailable');
  const document = await scoped
    .scopedBuildOrder(
      principal.userId,
      { kind: 'feature', key: feature },
      AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(15_000)]),
    )
    .catch((error: unknown) => {
      if (error instanceof AiurHttpError && error.status === 404) throw new HttpError(404, 'build_order_not_found');
      throw new HttpError(503, 'build_order_unavailable');
    });
  requireGameBuildOrder(document, feature, (ticket) => allowed.has(ticket), repository);
  c.header('Cache-Control', 'no-store');
  return c.json({ ...(document as object), ...access });
});

// Whoever may read the plan may order it: the game's owner, or an administrator of its reviews.
routes.post('/games/:gameId/build-order/plan/move', createBodyLimit, async (c) => {
  const principal = requirePrincipal(c, ['user']);
  if (principal.capability !== 'creator' || principal.platformRole === 'qa') throw new HttpError(403, 'forbidden');
  const game = authorizedReviewGame(c);
  const deps = c.get('deps');
  if (!isOwner(deps.db, game, principal.userId) && !isReviewAdmin(deps, principal))
    throw new HttpError(403, 'forbidden');
  const move = await parseBody(c, PlanStepMove);
  // While Aiur runs the build order is its own, and OGM has no plan whose steps it could order.
  if (!aiurOff(deps)) throw new HttpError(404, 'build_order_not_found');
  return c.json({ steps: moveStep(deps.db, game, plannedIssues, move) });
});

// Whoever may start a game's work may plan it: its owner, an administrator, or an agent of either.
routes.post('/games/:gameId/plan', createBodyLimit, async (c) => {
  const principal = requirePrincipal(c, ['user']);
  const actor = actorFromPrincipal(principal);
  const deps = c.get('deps');
  const game = findVisibleGame(deps.db, c.req.param('gameId'), actor);
  requireAuthorization(
    authorize(actor, 'job.create', { gameId: game.id, ownerId: ownerFor(deps.db, game, actor.userId) }),
  );
  const held = await handInPlan(deps, game, principal.userId, await parseBody(c, GamePlan));
  return c.json(held, held.created ? 201 : 200);
});

export default routes;
