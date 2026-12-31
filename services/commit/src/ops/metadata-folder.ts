import { ASSET_CHOICE_FILES, gameSourcePath, isEditorSave, ROOT_GAME_PATH } from '@ogm/contracts';

import { GitHubRequestError } from '../github-request.js';
import type { GameRepository, GitHubRequest } from '../types.js';

/** Where a game keeps the files we add to it: its own folder, or `ogm/` in an imported game's repository. */
export async function metadataFolder(request: GitHubRequest, repository: GameRepository, ref: string): Promise<string> {
  if (repository.path !== ROOT_GAME_PATH) return repository.path;
  try {
    await request('GET /repos/{owner}/{repo}/contents/{path}', {
      owner: repository.owner,
      repo: repository.name,
      path: gameSourcePath('ogm', 'gm.manifest.json'),
      ref,
    });
    return 'ogm';
  } catch (error) {
    if (error instanceof GitHubRequestError && error.status === 404) return ROOT_GAME_PATH;
    throw error;
  }
}

/** In the order of `ASSET_CHOICE_FILES`. */
export function assetChoicePaths(folder: string) {
  const [allow, rules, dislikes, scope, decisions] = ASSET_CHOICE_FILES;
  const at = (file: string) => gameSourcePath(folder, file);
  return [at(allow), at(rules), at(dislikes), at(scope), at(decisions)] as const;
}

const isAssetChoice = (path: string): boolean =>
  ASSET_CHOICE_FILES.some((file) => path === file || path === `ogm/${file}`);

/**
 * Whether a file of a game, named from its folder, holds what its makers keep saving beside the design: asset choices,
 * scenes, presets and fights. The studio reads them from its own store or from `main`, whichever build is open, so a new
 * one never stands in the way of a save, a change or an earlier version.
 */
export const isSavedBesideDesign = (path: string): boolean => isAssetChoice(path) || isEditorSave(path);
