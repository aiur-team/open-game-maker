import { resolve } from 'node:path';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { validateIdentity } from '../../screenshot-freshness.js';
import { captureHostedScreenshot } from '../../screenshot-host-capture.js';
import { screenshotGame } from '../../screenshot-live.js';

export const command: GmCommand = {
  name: 'qa screenshot-capture',
  summary: 'capture private screenshot evidence from a published build',
  usage: '<slug> <build-id> <sha> --out <private directory>',
  flags: { out: { type: 'string', help: 'private screenshot root' } },
  async run(ctx, args, flags) {
    if (args.length !== 3 || typeof flags.out !== 'string')
      throw new UsageError('slug, build id, sha and out are required', 'gm help qa screenshot-capture');
    const [slug, buildId, sha] = args as [string, string, string];
    validateIdentity(slug, buildId, sha);
    const game = await screenshotGame(ctx, slug);
    if (game?.build?.id !== buildId || game.build.gitSha !== sha)
      throw new Error('requested build and SHA do not match the serving build');
    const listed = game.visibility === 'listed' && game.releaseState === 'released';
    await captureHostedScreenshot(ctx, resolve(ctx.cwd, flags.out), slug, game.gameId, game.build, listed);
    ctx.out(`captured ${slug} ${buildId}`);
    return EXIT.ok;
  },
};
