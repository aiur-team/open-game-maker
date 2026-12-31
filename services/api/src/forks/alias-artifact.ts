import { mkdir, realpath, rmdir, symlink, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';

import { buildDir } from '@ogm/games-host/layout';

export async function aliasArtifact(
  gamesRoot: string,
  sourceArtifactPath: string,
  gameId: string,
  buildId: string,
): Promise<() => Promise<void>> {
  const source = await realpath(sourceArtifactPath);
  const target = buildDir(gamesRoot, gameId, buildId);
  const gameDirectory = dirname(target);
  await mkdir(gameDirectory, { recursive: true });
  await symlink(source, target, 'dir');
  return async () => {
    await unlink(target).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    });
    await rmdir(gameDirectory).catch((error: unknown) => {
      if (!['ENOENT', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    });
  };
}
