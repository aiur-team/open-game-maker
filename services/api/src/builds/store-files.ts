import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { buildDir } from '@ogm/games-host/layout';

import type { AppDeps } from '../app/types.js';
import type { prepareBuildArchive } from './build-validation.js';
import { completeBuildCache } from './cache-plan.js';
import { writePendingDisplay } from './display-images.js';

export const displayQueue = (deps: AppDeps) => join(deps.config.gamesRoot, '.display-pending');
export const displayMarker = (deps: AppDeps, buildId: string) => join(displayQueue(deps), buildId);

/** Puts a checked build where it is served from. Nothing points at it yet; `last` can still stop it. */
export async function storeBuildFiles(
  deps: AppDeps,
  build: {
    gameId: string;
    buildId: string;
    previousBuildId: string | null;
    files: string;
    manifest: Awaited<ReturnType<typeof prepareBuildArchive>>;
  },
  last: () => Promise<void> = async () => undefined,
): Promise<void> {
  const { files, manifest, ...ids } = build;
  const root = deps.config.gamesRoot;
  const target = buildDir(root, build.gameId, build.buildId);
  await mkdir(join(root, build.gameId), { recursive: true });
  await completeBuildCache({
    ...{ root, files, ...ids, sdkVersion: manifest.sdk, privateAssets: true, uiLibrary: manifest.uiLibrary },
  });
  await last();
  await rename(files, target);
  await writePendingDisplay(target, manifest);
}

/** Notes that the build's display images are to be made; the sweep makes those that nobody else does. */
export async function queueDisplayImages(deps: AppDeps, gameId: string, buildId: string): Promise<void> {
  await mkdir(displayQueue(deps), { recursive: true });
  await writeFile(displayMarker(deps, buildId), JSON.stringify({ gameId, buildId }));
}
