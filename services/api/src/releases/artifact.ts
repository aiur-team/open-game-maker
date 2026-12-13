import { realpath, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { BadId, buildDir, lookupBuildFile } from '@ogm/games-host/layout';

import type { AppDeps } from '../app/types.js';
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
