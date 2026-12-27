import { resolve } from 'node:path';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { enclosingGame } from '../../layers.js';
import { linkShared } from '../../shared-links.js';

const NAME = 'shared link';

export const command: GmCommand = {
  name: NAME,
  summary: 'try a local change of a shared package in this game; checks and publishing refuse until it is undone',
  usage: '<@gm/name> --from <checkout>',
  example: 'shared link @gm/pack-example --from ../studio-open-games',
  flags: {
    from: { type: 'string', help: 'local checkout of the repository that holds the package: the instance or core' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1 || typeof flags.from !== 'string')
      throw new UsageError(`gm ${NAME} needs a package and --from <checkout>`, `gm help ${NAME}`);
    const game = enclosingGame(ctx.cwd);
    if (!game) throw new UsageError('not inside a game', `run gm ${NAME} in the game's folder`);
    const from = resolve(ctx.cwd, flags.from);
    await linkShared(game, args[0]!, from);
    ctx.out(`${args[0]} in this checkout is now the local build of ${from}; run this again after each change there`);
    ctx.out('gm check, gm publish and gm export refuse here until gm shared unlink');
    return EXIT.ok;
  },
};
