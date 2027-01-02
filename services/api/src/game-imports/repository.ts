import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { isQaUser } from '../auth/qa-accounts.js';
import { provisionWithRetry } from '../game-creation/resume.js';
import { createGameRow, findGame, type GameRow } from '../games/games.js';
import { GameCopyRunning, provisioningFailure } from '../games/provision-failure.js';
import { giveAgentAccess } from './agent-access.js';
import { requireImportable } from './github.js';
import { importedCopy, recordImport } from './origin.js';

/** `my-cool_game` reads "My Cool Game" until its maker gives it another title. */
const titleOf = (repository: string): string =>
  repository
    .split('/')[1]!
    .split(/[-_.\s]+/u)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(' ') || 'Imported game';

/** An invitation can run out before the agent account accepts it, so the commit service sends another. */
async function inviteAgain(deps: AppDeps, game: GameRow, importFrom: string): Promise<void> {
  try {
    const { id, title, repoVisibility: visibility } = game;
    await deps.registry.repoProvisioner!.provision({
      ...{ id, title, slug: game.slug!, visibility },
      ownRepository: true,
      importFrom,
    });
  } catch (error) {
    throw provisioningFailure(deps, game.id, error);
  }
}

/** Gives a game its copy, and the agent account access to it, when either is still missing. */
async function finishImport(deps: AppDeps, unfinished: GameRow, repository: string) {
  const copied = unfinished.repoUrl !== null;
  const game = copied ? unfinished : await provisionWithRetry(deps, unfinished);
  const at = { owner: game.githubOwner!, repo: game.githubRepo! };
  let agentAccess = await giveAgentAccess(deps, at);
  if (copied && agentAccess === 'missing') {
    await inviteAgain(deps, game, repository);
    agentAccess = await giveAgentAccess(deps, at);
  }
  return { game, agentAccess };
}

/**
 * Copies a public GitHub repository into the studio's account as a new private game of `ownerId` (#4030). The game has
 * no folder, its repository is its own, and the fleet picks the port and the checkout when the first job starts, as for
 * every new game. The same person importing the same repository again gets the same game, finished if it was not.
 * `state` says `copying` while the commit service is still at it. `countNew` runs for a new game, and may refuse it.
 */
export async function importRepository(
  deps: AppDeps,
  input: { ownerId: string; repository: string; title?: string | undefined; countNew: () => void },
) {
  const { ownerId, repository } = input;
  // QA removes its games by their folder, and no repository can be deleted.
  if (isQaUser(deps.db, ownerId))
    throw new HttpError(403, 'import_test_account', 'A test account can’t import a game.');
  if (!deps.registry.repoProvisioner)
    throw new HttpError(503, 'repo_provisioner_unavailable', 'This studio can’t import games yet.');

  let game = importedCopy(deps.db, ownerId, repository);
  let created = false;
  if (!game) {
    const found = await requireImportable(deps, repository);
    const title = input.title ?? titleOf(found.repository);
    // Nothing waits between looking and writing, so two requests at once make one game.
    game = deps.sqlite
      .transaction(() => {
        const other = importedCopy(deps.db, ownerId, repository);
        if (other) return other;
        input.countNew();
        const row = createGameRow(deps.db, { ownerId, title, repoVisibility: 'private' });
        recordImport(deps.db, row.id, repository);
        created = true;
        return row;
      })
      .immediate();
  }
  try {
    return { ...(await finishImport(deps, game, repository)), created, state: 'ready' as const };
  } catch (error) {
    if (!(error instanceof GameCopyRunning)) throw error;
    return { game: findGame(deps.db, game.id), created, agentAccess: 'unknown' as const, state: 'copying' as const };
  }
}
