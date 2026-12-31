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

/** Reads a version at its last commit, or where it started: the checkout of a shared repository may lack the former. */
export async function atVersion<T>(
  deps: AppDeps,
  game: GameRow,
  version: { gitSha: string | null; forkGitSha: string | null },
  read: (sha: string) => Promise<T>,
): Promise<T> {
  const tried = [version.gitSha, version.forkGitSha].filter((sha) => sha !== null);
  for (const [index, sha] of tried.entries())
    try {
      return await (index < tried.length - 1 ? read(sha) : atStoredCommit(deps, game, sha, read));
    } catch (error) {
      if (index === tried.length - 1 || !noSuchCommit(error)) throw error;
    }
  throw new Error('the version has no commit');
}

export function noSuchCommit(error: unknown): boolean {
  const { stderr } = error as { stderr?: Buffer | string };
  return !!stderr && String(stderr).includes('Needed a single revision');
}
