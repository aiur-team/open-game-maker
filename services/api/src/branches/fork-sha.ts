import type { Branch } from '@ogm/contracts';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { gameCheckout } from '../game-source/game-checkout.js';
import { atStoredCommit, noSuchCommit } from '../releases/repository-commit.js';
import { resolveSceneryCommit } from '../scenery/source.js';

/**
 * The commit a new version of a repository-backed game forks from: the parent's checkout head, or its recorded fork
 * point when the parent's ref is gone. A game with no folder has none.
 */
export async function forkGitShaFor(deps: AppDeps, game: GameRow, parent: Branch): Promise<string | undefined> {
  if (game.githubPath == null) return undefined;
  const target = await gameCheckout(deps, game, { fresh: true });
  if (!target) throw new HttpError(503, 'branch_source_unavailable');
  const { checkout, path } = target;
  const ref = parent.name === 'main' ? 'HEAD' : parent.gitRef;
  try {
    return await resolveSceneryCommit(checkout, path, ref);
  } catch (error) {
    const fallback = parent.forkPoint?.gitSha;
    if (!fallback || !noSuchCommit(error)) throw new HttpError(503, 'branch_source_unavailable');
    try {
      return await atStoredCommit(deps, game, fallback, (sha) => resolveSceneryCommit(checkout, path, sha));
    } catch {
      throw new HttpError(503, 'branch_source_unavailable');
    }
  }
}
