import { createHash } from 'node:crypto';
import type { Context } from 'hono';

import type { ApiBindings } from '../app/types.js';
import { accessGeneration } from '../games/access-generation.js';
import type { GameRow } from '../games/games.js';
import { recentCompletions } from './completions.js';

type Work = { workers: readonly object[]; daemonUnavailable: boolean; trackerStale: boolean; aiur?: string };

/**
 * Answers a game's list of running work, with what finished lately, the access the list was read under and which state of
 * the work it is (#4809). History and access are taken when this is called, before the read, so rights that change
 * meanwhile never count for the list. The revision is a hash of what the list itself says: it tells its reader nothing new.
 */
export function workAnswer(c: Context<ApiBindings>, game: GameRow) {
  const history = game.slug ? recentCompletions(c.get('deps').db, game.slug) : { cursor: 0, completed: [] };
  const access = { access_generation: accessGeneration(c, game) };
  return (work: Work) => {
    const said = JSON.stringify([work.workers, work.daemonUnavailable, work.trackerStale]);
    const revision = createHash('sha256').update(said).digest('base64url');
    return c.json({ ...work, ...history, ...access, revision });
  };
}
