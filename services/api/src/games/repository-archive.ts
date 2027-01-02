import { ROOT_GAME_PATH } from '@ogm/contracts';

import { commitService } from '../app/commit-service.js';
import type { AppDeps } from '../app/types.js';
import { importedFrom } from '../game-imports/origin.js';
import type { GameRow } from './games.js';

/**
 * A deleted game's own repository is archived, and reopened when the game comes back (#4708). A fork or an import has
 * one too, whatever New Game does (#4714). The commit service leaves every repository it did not make alone. The game is already
 * hidden, so a failure is logged; the same request tries again.
 */
export async function archiveGameRepository(deps: AppDeps, game: GameRow, archived: boolean): Promise<void> {
  const maybeOurs =
    deps.config.newGameOwnRepository || game.forkedFromGameId !== null || importedFrom(deps.db, game.id);
  if (!maybeOurs || game.githubPath !== ROOT_GAME_PATH || game.repoUrl === null) return;
  const commit = commitService(deps);
  try {
    if (!commit) throw new Error('commit service is not configured');
    const response = await fetch(`${commit.baseUrl}/internal/commit`, {
      method: 'POST',
      headers: { authorization: `Bearer ${commit.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'archive_game_repository', gameId: game.id, archived }),
      signal: AbortSignal.timeout(20_000),
    });
    const result = (await response.json().catch(() => null)) as { ok?: unknown } | null;
    if (!response.ok || result?.ok !== true) throw new Error(`commit service answered ${response.status}`);
  } catch (error) {
    deps.log({ event: 'game-repository-archive-failed', gameId: game.id, archived, error: (error as Error).message });
  }
}
