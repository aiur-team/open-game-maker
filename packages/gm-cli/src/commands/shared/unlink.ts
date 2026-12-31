import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { unlinkShared } from '../../shared-links.js';

const NAME = 'shared unlink';

export const command: GmCommand = {
  name: NAME,
  summary: 'put the shared packages back that this checkout pins, and drop builds made with the linked ones',
  flags: {},
  async run(ctx, args) {
    if (args.length) throw new UsageError(`gm ${NAME} takes no arguments`, `gm help ${NAME}`);
    const links = unlinkShared(ctx.cwd);
    ctx.out(links.length ? `unlinked ${links.join(', ')}; build again` : 'no links');
    return EXIT.ok;
  },
};
