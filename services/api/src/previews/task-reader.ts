import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { buildDir } from '@ogm/games-host/layout';
import type { AppDeps } from '../app/types.js';

// The background sweep must not renew access tokens or write to preview JSON.
export async function readPreviewTaskRefs(
  deps: AppDeps,
  gameId: string,
): Promise<{ ticket: string; buildId: string }[]> {
  buildDir(deps.config.gamesRoot, gameId, 'preview-check');
  const root = join(deps.config.gamesRoot, '.previews', gameId);
  const read = async (directory: string, pattern: RegExp) => {
    const names = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const refs = await Promise.all(
      names
        .filter((name) => pattern.test(name))
        .map(async (name) => {
          try {
            const value = JSON.parse(await readFile(join(directory, name), 'utf8')) as Record<string, unknown>;
            if (
              value.gameId !== gameId ||
              typeof value.ticket !== 'string' ||
              !/^[1-9]\d{0,15}$/u.test(value.ticket) ||
              typeof value.buildId !== 'string' ||
              !/^preview-[0-9a-f-]{36}$/u.test(value.buildId)
            )
              return null;
            return { ticket: value.ticket, buildId: value.buildId };
          } catch {
            return null;
          }
        }),
    );
    return refs.filter((ref) => ref !== null);
  };
  return [
    ...(await read(root, /^[1-9]\d{0,15}\.json$/u)),
    ...(await read(join(root, '.history'), /^preview-[0-9a-f-]{36}\.json$/u)),
  ];
}
