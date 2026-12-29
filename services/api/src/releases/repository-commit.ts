import { homedir } from 'node:os';

import { missingEntry, movedCommit, readRepoMove, RepoMoveError } from '@ogm/game-repo-template/release-commit-map';

import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';

/**
 * Reads a stored commit in the checkout of the game's current repository. A game that moved to its own repository has
 * new commit ids there; the host's release commit map translates the old ones. What the operator has to correct is
 * logged, because the callers answer a viewer.
 */
export async function atStoredCommit<T>(
  { config, log }: AppDeps,
  game: Pick<GameRow, 'id' | 'githubOwner' | 'githubRepo'>,
  stored: string,
  read: (sha: string) => Promise<T>,
): Promise<T> {
  try {
    const move = readRepoMove(homedir(), game.id, {
      owner: game.githubOwner ?? config.instanceRepo.owner,
      name: game.githubRepo ?? config.instanceRepo.name,
    });
    const sha = movedCommit(move, stored);
    try {
      return await read(sha);
    } catch (error) {
      if (move && sha === stored && noSuchCommit(error)) throw missingEntry(move, stored);
      throw error;
    }
  } catch (error) {
    if (error instanceof RepoMoveError) log({ event: 'release-commit-map', gameId: game.id, message: error.message });
    throw error;
  }
}

export function noSuchCommit(error: unknown): boolean {
  const { stderr } = error as { stderr?: Buffer | string };
  return !!stderr && String(stderr).includes('Needed a single revision');
}
