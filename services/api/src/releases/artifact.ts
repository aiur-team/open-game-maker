import { existsSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { BadId, buildDir, lookupBuildFile } from '@ogm/games-host/layout';

import type { AppDeps } from '../app/types.js';
import { PublishFailure, uploadOrServeLocally } from '../builds/publish-failure.js';
import { goesToProduction } from '../promotions/players.js';
import { ReleaseError } from './errors.js';

export async function requireReleaseArtifact(
  deps: AppDeps,
  build: { gameId: string; id: string; artifactPath: string },
): Promise<void> {
  // A missing root may mean the artifact volume is offline. Retry without ruling out individual releases.
  const root = await realpath(deps.config.gamesRoot).catch(() => {
    throw new ReleaseError('artifact_unavailable', 502);
  });
  try {
    const directory = buildDir(root, build.gameId, build.id);
    const actual = await realpath(directory);
    const recorded = await realpath(build.artifactPath);
    if (actual !== recorded || dirname(dirname(actual)) !== root) throw new ReleaseError('artifact_missing', 409);

    const entry = await lookupBuildFile(actual, 'index.html');
    if (!('path' in entry) || !(await stat(entry.path)).isFile() || !(await stat(join(actual, '.complete'))).isFile())
      throw new ReleaseError('artifact_missing', 409);
  } catch (error) {
    if (error instanceof ReleaseError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (error instanceof BadId || code === 'ENOENT' || code === 'ENOTDIR' || code === 'ERR_INVALID_ARG_VALUE')
      throw new ReleaseError('artifact_missing', 409);
    throw new ReleaseError('artifact_unavailable', 502);
  }
}

const hasCachePlan = (deps: AppDeps, { gameId, id }: { gameId: string; id: string }): boolean =>
  existsSync(join(buildDir(deps.config.gamesRoot, gameId, id), 'assets', 'cache-plan.json'));

/** Whether a rollback to this build can go live, asked before anything is written to the game's repository. */
export async function requireWayBack(deps: AppDeps, build: Parameters<typeof requireReleaseArtifact>[1]) {
  await requireReleaseArtifact(deps, build);
  // A build from before cache plans can't be sent to the server that players use.
  if (goesToProduction(deps, build.gameId) && !hasCachePlan(deps, build)) throw new ReleaseError('build_too_old', 409);
}

/**
 * Put a version's files on the CDN before it becomes the live one (#3324). A new build is uploaded when it is made; an
 * older one that a maker, or a failed check, goes back to may never have been. The bytes come from this host, their
 * only true copy. When the store fails, the version goes live from this host; a build that is wrong in itself does not.
 */
export async function uploadReleaseArtifact<T extends { gameId: string; id: string }>(
  deps: AppDeps,
  build: T,
  goingBack = false,
): Promise<T> {
  const directory = buildDir(deps.config.gamesRoot, build.gameId, build.id);
  // A build from before cache plans has no list of its files to upload; frames get it from the games host.
  if (!hasCachePlan(deps, build)) return build;
  try {
    await uploadOrServeLocally(deps, directory, build.gameId, build.id, goingBack);
  } catch (error) {
    if (error instanceof PublishFailure) throw new ReleaseError(error.message, 502);
    throw error;
  }
  return build;
}
