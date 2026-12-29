import type { Branch } from '@ogm/contracts';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { atStoredCommit, noSuchCommit } from '../releases/repository-commit.js';
import { resolveSceneryCommit } from '../scenery/source.js';

/**
 * The commit a new version of a repository-backed game forks from: the parent's checkout head, or its recorded fork
 * point when the parent's ref is gone. A game with no folder has none.
 */
export async function forkGitShaFor(deps: AppDeps, game: GameRow, parent: Branch): Promise<string | undefined> {
  const daemon = daemonRowForGame(deps.db, game.id);
  if (game.githubPath != null && !daemon) throw new HttpError(503, 'branch_source_unavailable');
  if (!daemon || game.githubPath == null) return undefined;
  const ref = parent.name === 'main' ? 'HEAD' : parent.gitRef;
  try {
    return await resolveSceneryCommit(daemon.checkoutPath, game.githubPath, ref);
  } catch (error) {
    const fallback = parent.forkPoint?.gitSha;
    if (!fallback || !noSuchCommit(error)) throw new HttpError(503, 'branch_source_unavailable');
    try {
      const { checkoutPath } = daemon;
      const path = game.githubPath;
      return await atStoredCommit(deps, game, fallback, (sha) => resolveSceneryCommit(checkoutPath, path, sha));
    } catch {
      throw new HttpError(503, 'branch_source_unavailable');
    }
  }
}
