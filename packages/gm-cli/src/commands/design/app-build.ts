import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { workspaceRoot } from '../../outbox.js';
import { buildAppForParity } from '../../look/parity-app-build.js';

export const command: GmCommand = {
  name: 'design app-build',
  summary: 'build the app and record its source revision for design parity',
  usage: '',
  flags: {},
  async run(ctx, args) {
    if (args.length) throw new UsageError('app-build takes no arguments', 'gm help design app-build');
    await buildAppForParity(ctx, workspaceRoot(ctx.cwd));
    return EXIT.ok;
  },
};
