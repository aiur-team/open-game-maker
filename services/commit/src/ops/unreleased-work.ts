import { refused } from '../result.js';
import type { CommitResult, GameRepository } from '../types.js';

/**
 * Unreleased work stays in the studio while everyone can read the game's repository, because it can't be taken back
 * from there (#4912). The API tells which work that is; whether the repository is public is asked of GitHub.
 */
export function keptFromPublic(repository: GameRepository, unreleased?: true): CommitResult | undefined {
  if (!unreleased || repository.visibility !== 'public') return undefined;
  return refused('denylist', 'everyone can read this repository, so unreleased work stays in the studio');
}
