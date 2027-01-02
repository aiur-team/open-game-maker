import { resolve } from 'node:path';

import { profileSchema } from '@ogm/contracts';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { overlayFolder } from '../../outbox.js';
import { exportPortable } from '../../portable-export/bundle.js';
import { refuseSharedLinks } from '../../shared-links.js';

const usage = 'gm export --profile <profile> [--out <bundle-directory>] [--build-id <id>] [--save <gba-sram>]';

export const command: GmCommand = {
  name: 'export',
  summary: 'assemble a verified portable game bundle for one device profile',
  usage: '--profile <profile> [--out <bundle-directory>] [--build-id <id>] [--save <gba-sram>]',
  example: 'export --profile mini --out export/mini-draft',
  flags: {
    profile: { type: 'string', help: 'declared portable profile, such as mini' },
    out: { type: 'string', help: 'new directory for the portable bundle' },
    'build-id': { type: 'string', help: 'build identifier supplied by the publisher' },
    save: { type: 'string', help: 'optional 32 KiB raw SRAM file for a GBA cart' },
  },
  async run(ctx, args, flags) {
    if (args.length) throw new UsageError('Portable export takes no positional arguments', usage);
    const profile = profileSchema.safeParse(flags.profile);
    if (!profile.success) throw new UsageError('Select a supported profile with --profile', usage);
    const game = overlayFolder(ctx.cwd) ?? ctx.cwd;
    refuseSharedLinks(game);
    const value = (flag: string) => (typeof flags[flag] === 'string' ? flags[flag] : undefined);
    const typed = (path?: string) => (path === undefined ? undefined : resolve(ctx.cwd, path));
    try {
      const result = await exportPortable(
        { ...ctx, cwd: game },
        {
          profile: profile.data,
          out: typed(value('out')),
          buildId: value('build-id'),
          save: typed(value('save')),
        },
      );
      if (ctx.json) ctx.out(JSON.stringify({ ok: true, ...result }));
      else ctx.out(`Exported ${result.manifest.title} for ${profile.data} to ${result.outputDir}`);
      return EXIT.ok;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (ctx.json) ctx.out(JSON.stringify({ ok: false, error: message }));
      else ctx.err(message);
      return EXIT.failed;
    }
  },
};
