import { Hono } from 'hono';
import { AiurHttpError, type AiurBuildOrderClient } from '@ogm/aiur-client';

import type { ApiBindings } from '../app/types.js';
import { AIUR_OFF, aiurOff } from '../app/aiur-switch.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import { accessGeneration } from '../games/access-generation.js';
import { authorizedReviewGame } from '../games/authorize.js';
import { isReviewAdmin } from '../games/review-admin.js';
import { PLAN_FEATURE, plannedBuildOrder, plannedIssues } from './plan.js';
import { gameBuildOrderTickets, requireGameBuildOrder, settleDiscoveryBatch, withDiscoveryLease } from './scope.js';

export const prefix = '/api/v1';
const routes = new Hono<ApiBindings>();

routes.get('/games/:gameId/build-order', async (c) => {
  const principal = requirePrincipal(c, ['user']);
  if (principal.capability !== 'creator' || principal.platformRole === 'qa') throw new HttpError(403, 'forbidden');
  const game = authorizedReviewGame(c);
  const deps = c.get('deps');
  if (game.ownerId !== principal.userId && !isReviewAdmin(deps, principal)) throw new HttpError(403, 'forbidden');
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
  if (game.ownerId !== principal.userId && !isReviewAdmin(c.get('deps'), principal))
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

export default routes;
