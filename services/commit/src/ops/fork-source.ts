import { ROOT_GAME_PATH } from '@ogm/contracts';

import { refused } from '../result.js';
import type { CommitResult, GameRepository } from '../types.js';
import type { OperationContext } from './context.js';
import { readGameFolder, type FolderEntry } from './game-folder.js';
import type { ExtractCommitOp } from './operation-types.js';
import { storedCommit } from './stored-commit.js';

export type ForkSource = {
  repository: GameRepository;
  sha: string;
  entries: FolderEntry[];
  /** It builds only from the root of a repository of its own, so its copy needs one too. */
  ownRepository: boolean;
};

/** An import puts one of these beside the game: its overlay, its build recipe or where it came from. */
const IMPORT_FILES = ['ogm/gm.manifest.json', '.ogm-build.json', 'ogm.import-recipe.json'];
const OWN_CORE_FILES = ['vendor/core.json', 'vendor/core-packages.json'];

/**
 * The release a fork copies, or why it cannot be copied, in words its maker reads. A game made elsewhere is copied only
 * when the API says that its recorded terms allow it. Without our core, a repository of its own counts as made
 * elsewhere too, except for a commit from before one of our games moved there.
 */
export async function readForkSource(
  from: NonNullable<ExtractCommitOp<'create_game'>['from']>,
  context: OperationContext,
): Promise<ForkSource | Extract<CommitResult, { ok: false }>> {
  const refuse = (...reason: Parameters<typeof refused>) => refused(...reason) as Extract<CommitResult, { ok: false }>;
  const repository = await context.repos.resolve(from.gameId);
  const { request } = await context.app.forOwner(repository.owner);
  const { sha, keeps } = await storedCommit(context, request, from.gameId, repository, from.sha);
  const { entries, truncated } = await readGameFolder({ request, repository, sha, gamePath: repository.path });
  if (truncated) return refuse('size', 'source game folder is too large to fork');

  const paths = new Set(entries.map(({ path }) => path));
  const alone = repository.path === ROOT_GAME_PATH;
  const imported = IMPORT_FILES.some((path) => paths.has(path));
  const ownCore = OWN_CORE_FILES.some((path) => paths.has(path));
  if (from.copyAllowed !== true && (imported || (alone && !ownCore && !keeps)))
    return refuse(
      'rights',
      'This game was made by someone else, and its author’s terms aren’t recorded here yet, so it can’t be forked.',
    );
  return { repository, sha, entries, ownRepository: alone && (imported || ownCore) };
}
