import { resolve } from 'node:path';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { showImportRun, stateDirectoryFlag } from '../../external-import/flow-cli.js';
import { inspectImportStatus } from '../../external-import/import.js';

export const command: GmCommand = {
  name: 'games import-status',
  summary: 'inspect a standalone external game import record',
  usage: '--checkout <path> | --run <run-id> [--state-dir <dir>]',
  flags: {
    checkout: { type: 'string', help: 'standalone imported checkout' },
    run: { type: 'string', help: 'saved URL import run ID' },
    'state-dir': stateDirectoryFlag,
  },
  async run(ctx, args, flags) {
    const { run, checkout } = flags;
    if (args.length || (typeof run === 'string') === (typeof checkout === 'string'))
      throw new UsageError('choose exactly one of --checkout and --run', 'gm help games import-status');
    if (typeof run === 'string') return showImportRun(ctx, run, flags['state-dir']);
    if (typeof checkout !== 'string' || flags['state-dir'] !== undefined)
      throw new UsageError('--state-dir requires --run', 'gm help games import-status');
    const result = inspectImportStatus(resolve(ctx.cwd, checkout), ctx.env ?? {});
    if (ctx.json) printJson(ctx, result);
    else
      ctx.out(
        `${result.status} (${result.freshness}): ${result.fork.repository} (upstream ${result.upstream.revision}, fork ${result.fork.head})`,
      );
    return EXIT.ok;
  },
};
