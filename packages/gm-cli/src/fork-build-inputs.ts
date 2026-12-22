import { existsSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

import { CommandError } from './command.js';
import { stagePublishAssets, stagingError } from './publish-assets.js';

export const AIUR_RUNTIME_DIRS = ['.aiur-runtime', 'logs'];
export const AIUR_LOCAL_SETTINGS = '.claude/settings.local.json';

/** Keep other worker runtime data and host asset roots outside the fork's build sandbox. */
export function forkBuildDeniedPaths(
  game: string,
  repository: string,
  scratch: string,
  env: NodeJS.ProcessEnv,
  historyRoot: string | undefined,
): string[] {
  const gm = join(game, '.gm');
  const denied = readdirSync(gm)
    .map((name) => join(gm, name))
    .filter((path) => path !== scratch);
  if (historyRoot) denied.push(historyRoot);
  const roots = game === repository ? [game] : [game, repository];
  for (const root of roots) {
    denied.push(...['.claude', '.codex', '.agents'].map((name) => join(root, name, 'skills')).filter(existsSync));
    denied.push(...[...AIUR_RUNTIME_DIRS, AIUR_LOCAL_SETTINGS].map((name) => join(root, name)).filter(existsSync));
  }
  // The package's scratch is in ogm/.gm. The fork root's runtime and installed daemon config are host-only.
  if (repository !== game) denied.push(...['.gm', '.aiur'].map((name) => join(repository, name)).filter(existsSync));
  for (const value of [env.OGM_ASSETS_ROOT, env.OGM_BLOB_ROOT, env.GM_ASSET_CACHE_DIR]) {
    if (!value) continue;
    const path = resolve(game, value);
    const roots = existsSync(path) ? [path, realpathSync(path)] : [path];
    for (const root of roots) {
      const fromRoot = relative(root, repository);
      if (!fromRoot || (fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot)))
        throw new CommandError('fork workspace overlaps a protected asset directory');
      denied.push(root);
    }
  }
  return denied;
}

/** Stage rights-checked assets into the sandbox using lock metadata from the package and bytes from the fork. */
export async function stageForkAssetInputs(game: string, repository: string, scratch: string, env: NodeJS.ProcessEnv) {
  const stagedAssets = join(scratch, 'assets');
  const assetCache = join(scratch, 'asset-cache');
  mkdirSync(assetCache);
  try {
    await stagePublishAssets(
      repository,
      stagedAssets,
      env.OGM_ASSETS_ROOT ? resolve(game, env.OGM_ASSETS_ROOT) : null,
      null,
      undefined,
      undefined,
      null,
      game,
    );
  } catch (error) {
    throw new CommandError(stagingError(error));
  }
  return { stagedAssets, assetCache };
}
