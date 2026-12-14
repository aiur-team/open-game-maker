import { resolve } from 'node:path';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { buildImport } from '../../external-import/import.js';

export const command: GmCommand = {
  name: 'games import-build',
  summary: 'run a reviewed import recipe and record the artifact',
  usage:
    '--checkout <path> --sandbox <native-codex-binary> [--toolchain <dir>...] [--corepack-cache <dir>] [--pnpm-store <dir>] [--npm-cache <dir>]',
  flags: {
    checkout: { type: 'string', help: 'standalone imported checkout' },
    sandbox: { type: 'string', help: 'installed native Codex Linux sandbox binary' },
    toolchain: { type: 'string', multiple: true, help: 'trusted toolchain directory to copy into the sandbox' },
    'corepack-cache': { type: 'string', help: 'trusted offline Corepack cache to copy into the sandbox' },
    'pnpm-store': { type: 'string', help: 'trusted offline pnpm store to copy into the sandbox' },
    'npm-cache': { type: 'string', help: 'trusted offline npm cache to copy into the sandbox' },
  },
  async run(ctx, args, flags) {
    if (args.length || typeof flags.checkout !== 'string' || typeof flags.sandbox !== 'string')
      throw new UsageError('checkout and native sandbox binary are required', 'gm help games import-build');
    const result = await buildImport(resolve(ctx.cwd, flags.checkout), ctx.env ?? {}, {
      sandboxBinary: flags.sandbox,
      toolchains: Array.isArray(flags.toolchain) ? (flags.toolchain as string[]) : [],
      corepackCache: typeof flags['corepack-cache'] === 'string' ? flags['corepack-cache'] : undefined,
      pnpmStore: typeof flags['pnpm-store'] === 'string' ? flags['pnpm-store'] : undefined,
      npmCache: typeof flags['npm-cache'] === 'string' ? flags['npm-cache'] : undefined,
      protectedRoots: [ctx.assetsRoot, ctx.blobRoot].filter((root): root is string => root != null),
    });
    if (ctx.json) printJson(ctx, result);
    else ctx.out(`built ${result.fork.repository} at ${result.sourceRevision}; artifact ${result.artifact?.sha256}`);
    return EXIT.ok;
  },
};
