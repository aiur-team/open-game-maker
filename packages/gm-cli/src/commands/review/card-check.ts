import { resolve } from 'node:path';
import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { checkReviewCard } from '../../review-card-evidence.js';

export const command: GmCommand = {
  name: 'review card-check',
  summary: 'verify the creator’s quotes and any approved comparison on a staged review card',
  usage: '<card.json> [--games-root <Open-Games checkout>]',
  flags: { 'games-root': { type: 'string', help: 'trusted Open-Games checkout with its origin/main ref' } },
  async run(ctx, args, flags) {
    if (args.length !== 1) throw new UsageError('provide a staged card.json', 'gm help review card-check');
    try {
      const root = flags['games-root'];
      ctx.out(
        JSON.stringify(
          await checkReviewCard(
            ctx,
            resolve(ctx.cwd, args[0]!),
            typeof root === 'string' ? resolve(ctx.cwd, root) : undefined,
          ),
        ),
      );
    } catch (error) {
      if (error instanceof CommandError) throw error;
      throw new CommandError('cannot verify staged review card or its GitHub feedback source');
    }
    return EXIT.ok;
  },
};
