import { createHash } from 'node:crypto';
import type { Context } from 'hono';

import type { ApiBindings } from '../app/types.js';
import { accessGeneration } from '../games/access-generation.js';
import type { GameRow } from '../games/games.js';

type Work = { workers: readonly object[]; daemonUnavailable: boolean; trackerStale: boolean };

/**
 * Adds to a game's list of running work the access it was read under and which state of the work it is (#4809). The
 * access is taken when this is called, before the read, so rights that change meanwhile never count for the list. The
 * revision is a hash of what the list itself says, so it tells its reader nothing new.
 */
export function workFrame(c: Context<ApiBindings>, game: GameRow) {
  const access = { access_generation: accessGeneration(c, game) };
  return <A extends Work>(answer: A) => {
    const { workers, daemonUnavailable, trackerStale } = answer;
    const said = JSON.stringify([workers, daemonUnavailable, trackerStale]);
    return { ...answer, ...access, revision: createHash('sha256').update(said).digest('base64url') };
  };
}
