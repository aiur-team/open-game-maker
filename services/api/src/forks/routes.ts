import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { actorFromPrincipal } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { CommitUnavailable } from '../releases/commit-client.js';
import { gameCheckout } from '../game-source/game-checkout.js';
import { findGame } from '../games/games.js';
import { releaseRuntimeFor } from '../releases/routes.js';
import { RightsCheckUnavailable } from '../releases/rights.js';
import { BranchNotFound } from '../design/store.js';
import { CapActive } from '../branches/service.js';
import { MergeBuildMissing } from '../branches/merge.js';
import { readOffer } from './offer-commit.js';
import { offerableVersions } from './offer-range.js';
import { declineOffer, offerChange, pendingOffers, takeOffer } from './offers.js';
import { publicResourceRoot } from '../app/browser-origins.js';
import { copyCheck } from './copy-check.js';
import { forkableCards } from './forkable-cards.js';
import { forkTree } from './fork-tree.js';
import { ForkError, forkGame, listForks } from './service.js';
import { readTakeover, takeOver } from './takeover.js';

export const prefix = '/api/v1';

const forkBody = z
  .object({
    releaseId: z.string().min(1),
    visibility: z.enum(['public', 'private']),
    name: z.string().trim().min(1).max(60).optional(),
  })
  .strict();

const offerBody = z
  .object({
    branchId: z.string().min(1).default('main'),
    fromRev: z.number().int().positive().optional(),
    toRev: z.number().int().positive().optional(),
    title: z.string().trim().min(1).max(60).optional(),
  })
  .strict();

const takeoverBody = z.object({ releaseId: z.string().min(1) }).strict();

function errorResponse(c: Context<ApiBindings>, error: unknown): Response {
  if (error instanceof BranchNotFound) return c.json({ error: 'branch_not_found' }, 404);
  if (error instanceof CapActive) return c.json({ error: 'cap_active' }, 409);
  if (error instanceof MergeBuildMissing) return c.json({ error: 'merge_build_missing' }, 409);
  if (error instanceof CommitUnavailable) return c.json({ error: 'commit_unavailable' }, 502);
  if (error instanceof RightsCheckUnavailable) return c.json({ error: 'rights_check_unavailable' }, 502);
  if (!(error instanceof ForkError)) throw error;
  if (error.payload) return c.json(error.payload, error.status);
  return c.json({ error: error.code }, error.status);
}

const routes = new Hono<ApiBindings>()
  .get('/forkable-games', async (c) => {
    c.header('Cache-Control', 'no-store');
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    return c.json({ games: await forkableCards(deps, principal, publicResourceRoot(deps.config, c.req.raw)) });
  })
  .get('/games/:gameId/forks', (c) => {
    c.header('Cache-Control', 'no-store');
    const principal = requirePrincipal(c, ['user']);
    const actor = actorFromPrincipal(principal);
    const gameId = c.req.param('gameId');
    const deps = c.get('deps');
    const result = listForks(deps, gameId, actor);
    const offers = pendingOffers(deps, gameId, actor);
    return c.json({ ...result, ...forkTree(deps, gameId, actor, result.forks, offers), offers });
  })
  .get('/games/:gameId/fork-check', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
    const deps = c.get('deps');
    return c.json(await copyCheck(deps, releaseRuntimeFor(deps), c.req.param('gameId'), actor));
  })
  .get('/games/:gameId/offerable', async (c) => {
    c.header('Cache-Control', 'no-store');
    const principal = requirePrincipal(c, ['user']);
    try {
      return c.json(await offerableVersions(c.get('deps'), c.req.param('gameId'), actorFromPrincipal(principal)));
    } catch (error) {
      return errorResponse(c, error);
    }
  })
  .get('/games/:gameId/offerable/:branchId', async (c) => {
    c.header('Cache-Control', 'no-store');
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    try {
      const contents = await readOffer(deps, releaseRuntimeFor(deps), {
        gameId: c.req.param('gameId'),
        branchId: c.req.param('branchId'),
        actor: actorFromPrincipal(principal),
      });
      return c.json({ contents });
    } catch (error) {
      return errorResponse(c, error);
    }
  })
  .post('/games/:gameId/offers', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const body = await parseBody(c, offerBody);
    try {
      const offer = await offerChange(c.get('deps'), releaseRuntimeFor(c.get('deps')), {
        gameId: c.req.param('gameId'),
        branchId: body.branchId,
        ...(body.fromRev === undefined ? {} : { fromRev: body.fromRev }),
        ...(body.toRev === undefined ? {} : { toRev: body.toRev }),
        ...(body.title === undefined ? {} : { title: body.title }),
        actor: actorFromPrincipal(principal),
      });
      return c.json(offer, 201);
    } catch (error) {
      return errorResponse(c, error);
    }
  })
  .post('/games/:gameId/offers/:offerId/take', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    try {
      return c.json(
        await takeOffer(c.get('deps'), releaseRuntimeFor(c.get('deps')), {
          gameId: c.req.param('gameId'),
          offerId: c.req.param('offerId'),
          actor: actorFromPrincipal(principal),
        }),
        201,
      );
    } catch (error) {
      return errorResponse(c, error);
    }
  })
  .post('/games/:gameId/offers/:offerId/decline', (c) => {
    const principal = requirePrincipal(c, ['user']);
    try {
      return c.json(
        declineOffer(c.get('deps'), releaseRuntimeFor(c.get('deps')), {
          gameId: c.req.param('gameId'),
          offerId: c.req.param('offerId'),
          actor: actorFromPrincipal(principal),
        }),
      );
    } catch (error) {
      return errorResponse(c, error);
    }
  })
  .get('/games/:gameId/takeover', async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
    const deps = c.get('deps');
    try {
      return c.json(await readTakeover(deps, releaseRuntimeFor(deps), { gameId: c.req.param('gameId'), actor }));
    } catch (error) {
      return errorResponse(c, error);
    }
  })
  .post('/games/:gameId/takeover', async (c) => {
    const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
    const { releaseId } = await parseBody(c, takeoverBody);
    const deps = c.get('deps');
    try {
      const asked = { gameId: c.req.param('gameId'), releaseId, actor };
      return c.json(await takeOver(deps, releaseRuntimeFor(deps), asked), 201);
    } catch (error) {
      return errorResponse(c, error);
    }
  })
  .post('/games/:gameId/fork', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const body = await parseBody(c, forkBody).catch((error: unknown) => {
      if (error instanceof HttpError && error.code === 'invalid_request') {
        throw new HttpError(422, error.code, undefined, error.details);
      }
      throw error;
    });
    try {
      const deps = c.get('deps');
      const fork = await forkGame(deps, releaseRuntimeFor(deps), {
        sourceGameId: c.req.param('gameId'),
        releaseId: body.releaseId,
        visibility: body.visibility,
        ...(body.name === undefined ? {} : { name: body.name }),
        actor: actorFromPrincipal(principal),
      });
      /* The first checkout can take a while, and the maker opens the editor next. */
      void gameCheckout(deps, findGame(deps.db, fork.game.id));
      return c.json(fork, 201);
    } catch (error) {
      return errorResponse(c, error);
    }
  });

export default routes;
