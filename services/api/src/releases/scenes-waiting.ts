import { buildDir } from '@ogm/games-host/layout';

import type { AppDeps } from '../app/types.js';
import { lacksScene } from '../scenes/packaged-pool.js';
import type { ReleaseRuntime } from './service.js';

/**
 * For the publish step: whether the creator finished a scene that this build doesn't hold, so that other players get it
 * only with another build (#3949). It is a note beside the changelog, so scenes that can't be read leave it out.
 */
export async function scenesWaiting(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  { gameId, buildId }: { gameId: string; buildId: string },
): Promise<boolean> {
  try {
    const manifest = await runtime.source.manifest(gameId, buildId);
    return await lacksScene(deps, gameId, buildDir(deps.config.gamesRoot, gameId, buildId), manifest);
  } catch (error) {
    deps.log({
      event: 'release.scenes_waiting_unavailable',
      gameId,
      buildId,
      reason: error instanceof Error ? error.message : 'unknown',
    });
    return false;
  }
}
