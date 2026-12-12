import { resolve } from 'node:path';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { inspectImportStatus } from '../../external-import/import.js';

export const command: GmCommand = {
  name: 'games import-status',
  summary: 'inspect a standalone external game import record',
  usage: '--checkout <path>',
  flags: { checkout: { type: 'string', help: 'standalone imported checkout' } },
  async run(ctx, args, flags) {
    if (args.length || typeof flags.checkout !== 'string')
      throw new UsageError('checkout is required', 'gm help games import-status');
    const result = inspectImportStatus(resolve(ctx.cwd, flags.checkout), ctx.env ?? {});
    if (ctx.json) printJson(ctx, result);
    else
      ctx.out(
        `${result.status} (${result.freshness}): ${result.fork.repository} (upstream ${result.upstream.revision}, fork ${result.fork.head})`,
      );
    return EXIT.ok;
  },
};
