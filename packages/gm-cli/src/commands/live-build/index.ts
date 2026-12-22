import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { overlayDirectory } from '@ogm/contracts/overlay-layout';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { buildLiveSnapshot } from '../../live-build.js';
import { gameDir, gameMetadataDir, workspaceRoot } from '../../outbox.js';
import { forkBuildRecipe } from '../../fork-build.js';

export const command: GmCommand = {
  name: 'live-build',
  summary: 'build a completed snapshot for a live prototype',
  usage: '',
  flags: {},
  async run(ctx, args) {
    if (args.length) throw new UsageError('gm live-build takes no arguments', 'gm help live-build');
    const root = workspaceRoot(ctx.cwd, ctx.env ?? {});
    const recipeDir = overlayDirectory(root) ?? root;
    const rootRecipe = forkBuildRecipe(recipeDir, recipeDir);
    const game = gameDir(ctx.cwd, root);
    const metadata = gameMetadataDir(ctx.cwd, root);
    if (
      (!rootRecipe &&
        !existsSync(join(metadata, 'gm.manifest.json')) &&
        !existsSync(join(metadata, 'manifest.json'))) ||
      !existsSync(join(metadata, 'package.json'))
    )
      throw new UsageError('not inside a game folder', 'run gm live-build from the game folder');
    try {
      const env =
        game === root
          ? { ...ctx.env, OGM_ASSETS_ROOT: ctx.assetsRoot ?? undefined, OGM_BLOB_ROOT: ctx.blobRoot ?? undefined }
          : (ctx.env ?? {});
      await buildLiveSnapshot(game, env, game === root ? rootRecipe : null, game === root, ctx.err);
    } catch (error) {
      throw new CommandError(error instanceof Error ? error.message : String(error));
    }
    ctx.out('live build ready');
    return EXIT.ok;
  },
};
