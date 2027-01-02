import { mkdir, realpath, rmdir, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import type { DesignDoc } from '@ogm/contracts';
import { buildDir } from '@ogm/games-host/layout';

import type { AppDeps } from '../app/types.js';
import { startDesignFile } from '../design/base-doc.js';
import { publishedSnapshotWithRelease } from '../design/published-snapshot.js';
import { getDesignRuntime } from '../design/routes.js';

/** The design a release is played with: that of its build, with what was changed after it. */
export async function releasedDesign(
  deps: AppDeps,
  release: { id: string; gameId: string; buildId: string },
): Promise<DesignDoc> {
  const { source } = getDesignRuntime(deps);
  return (await publishedSnapshotWithRelease(deps, source, release.gameId, release.buildId, release.id)).design.doc;
}

/** The copy's first build is the original's own. `design` is what that one was released with, where the copy starts. */
export async function aliasArtifact(
  gamesRoot: string,
  { artifactPath }: { artifactPath: string },
  { gameId, buildId, design }: { gameId: string; buildId: string; design: DesignDoc },
): Promise<() => Promise<void>> {
  const source = await realpath(artifactPath);
  const target = buildDir(gamesRoot, gameId, buildId);
  const start = startDesignFile(gamesRoot, gameId, buildId);
  const gameDirectory = dirname(target);
  const cleanup = async () => {
    for (const path of [target, start])
      await unlink(path).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      });
    await rmdir(gameDirectory).catch((error: unknown) => {
      if (!['ENOENT', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    });
  };
  await mkdir(gameDirectory, { recursive: true });
  try {
    await writeFile(start, JSON.stringify(design), { flag: 'wx' });
    await symlink(source, target, 'dir');
  } catch (error) {
    await cleanup();
    throw error;
  }
  return cleanup;
}
