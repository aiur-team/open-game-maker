import { Hono } from 'hono';

import { actorFromPrincipal } from '../accounts/actor.js';
import { requirePrincipal } from '../app/principal.js';
import { passToStudio } from '../app/studio-pass.js';
import type { ApiBindings } from '../app/types.js';
import { forkTree } from '../forks/fork-tree.js';
import { listForks } from '../forks/service.js';

export const prefix = '/api/v1/games';

/**
 * Prod only (#5279): the published copies of a game, from the rows that came with each game's promotion. Makers get the
 * studio's answer first, which has their drafts and offers. Copying a game and offering changes back need the studio,
 * so this answer leads to neither.
 */
export default new Hono<ApiBindings>().get('/:gameId/forks', passToStudio, (c) => {
  c.header('Cache-Control', 'no-store');
  const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
  const gameId = c.req.param('gameId');
  const deps = c.get('deps');
  const all = listForks(deps, gameId, actor);
  // Also somebody's own copy has nothing to play here before it is published.
  const result = { ...all, forks: all.forks.filter((fork) => fork.published) };
  const noCopying = { forkReleaseId: null, forkRefusal: null, forkTerms: null, canOffer: false, offers: [] };
  return c.json({ ...result, ...forkTree(deps, gameId, actor, result.forks, []), ...noCopying });
});
