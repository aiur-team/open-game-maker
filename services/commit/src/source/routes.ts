import { ROOT_GAME_PATH, SourceOriginals } from '@ogm/contracts';
import type { Hono } from 'hono';

import type { RefuseCaller } from '../internal-routes.js';
import type { OperationContext } from '../ops/context.js';
import { sourceArchive } from './archive.js';
import { changeState } from './change-state.js';
import { commitPlace } from './commit-place.js';
import { gameSource, SourceTooLargeError } from './game-source.js';

/** Each holds a whole game in memory. */
const MAX_AT_ONCE = 2;

/** The reads behind opening a game's source, following a change (#4695) and releasing an upload (#4698). The API has checked who asks. */
export function registerSourceRoutes(
  app: Hono,
  refuseCaller: RefuseCaller,
  { app: github, repos, checkouts }: Pick<OperationContext, 'app' | 'repos' | 'checkouts'>,
): void {
  let running = 0;
  const targetOf = async (gameId: string) => {
    const repository = await repos.resolve(gameId);
    return { repository, request: (await github.forOwner(repository.owner)).request };
  };

  app.get('/internal/games/:gameId/source', async (context) => {
    const refused = refuseCaller(context);
    if (refused !== undefined) return refused;
    const originals = SourceOriginals.safeParse(context.req.query('originals'));
    if (!originals.success) return context.json({ error: 'invalid_request' }, 400);
    if (running >= MAX_AT_ONCE) return context.json({ error: 'source_busy' }, 503);
    running += 1;
    let handedOver = false;
    try {
      const gameId = context.req.param('gameId');
      const { manifest, contents } = await gameSource(await targetOf(gameId), gameId, originals.data);
      const archive = sourceArchive(manifest, contents, () => (running -= 1));
      handedOver = true;
      return context.body(archive, 200, { 'content-type': 'application/gzip' });
    } catch (error) {
      if (error instanceof SourceTooLargeError)
        return context.json({ error: 'source_too_large', message: error.message }, 413);
      return context.json({ error: 'source_unavailable' }, 503);
    } finally {
      if (!handedOver) running -= 1;
    }
  });

  app.get('/internal/games/:gameId/checkout', async (context) => {
    const refused = refuseCaller(context);
    if (refused !== undefined) return refused;
    try {
      const gameId = context.req.param('gameId');
      const repository = await repos.resolve(gameId);
      if (!checkouts || repository.path !== ROOT_GAME_PATH) return context.json({ error: 'checkout_not_kept' }, 404);
      return context.json(await checkouts(gameId, repository));
    } catch {
      return context.json({ error: 'checkout_unavailable' }, 503);
    }
  });

  app.get('/internal/games/:gameId/changes/:change', async (context) => {
    const refused = refuseCaller(context);
    if (refused !== undefined) return refused;
    const { gameId, change } = context.req.param();
    if (!/^[1-9]\d{0,9}$/u.test(change)) return context.json({ error: 'change_not_found' }, 404);
    try {
      const { request, repository } = await targetOf(gameId);
      const state = await changeState(request, repository, gameId, Number(change));
      return state ? context.json(state) : context.json({ error: 'change_not_found' }, 404);
    } catch {
      return context.json({ error: 'change_unavailable' }, 503);
    }
  });

  app.get('/internal/games/:gameId/commits/:sha', async (context) => {
    const refused = refuseCaller(context);
    if (refused !== undefined) return refused;
    const { gameId, sha } = context.req.param();
    const after = context.req.query('after');
    if (![sha, after ?? sha].every((id) => /^[0-9a-f]{40}$/u.test(id)))
      return context.json({ error: 'invalid_request' }, 400);
    try {
      const { request, repository } = await targetOf(gameId);
      return context.json(await commitPlace(request, repository, sha, after));
    } catch {
      return context.json({ error: 'commit_unavailable' }, 503);
    }
  });
}
