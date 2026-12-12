import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson, requireAssetsRoot } from '../../context.js';
import { runTaxonomyThumbnailBackfill } from '../../packs/taxonomy-thumbnail-backfill.js';

export const command: GmCommand = {
  name: 'packs thumbnails',
  summary: 'build thumbnails for all catalogue taxonomy nodes',
  usage: '[--json]',
  example: 'packs thumbnails --json',
  flags: {},
  async run(ctx, args) {
    if (args.length) throw new UsageError('no pack or path arguments are needed', 'gm help packs thumbnails');
    const result = await runTaxonomyThumbnailBackfill(ctx, requireAssetsRoot(ctx));
    if (ctx.json) printJson(ctx, result);
    else {
      ctx.out(
        `${result.nodes} nodes, ${result.scenes} scenes, ${result.grids} grids, ${result.reused} reused, ${result.missing.length} without media`,
      );
      for (const node of result.missing) ctx.out(`  ${node.join(' / ')}`);
    }
    return EXIT.ok;
  },
};
