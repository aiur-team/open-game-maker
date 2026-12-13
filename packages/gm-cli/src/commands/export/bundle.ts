import { profileSchema } from '@ogm/contracts';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { exportPortable } from '../../portable-export/bundle.js';

const usage =
  '--profile <profile> [--out <bundle-directory>] [--build-id <id>] [--save <gba-sram>] [--stage-for-publish]';

export const command: GmCommand = {
  name: 'export',
  summary: 'assemble a verified portable game bundle for one device profile',
  usage,
  example: 'export --profile mini --out export/mini-draft',
  flags: {
    profile: { type: 'string', help: 'declared portable profile, such as mini' },
    out: { type: 'string', help: 'new directory for the portable bundle' },
    'build-id': { type: 'string', help: 'build identifier supplied by the publisher' },
    save: { type: 'string', help: 'optional 32 KiB raw SRAM file for a GBA cart' },
    'stage-for-publish': { type: 'boolean', help: 'stage a private package for the server-side export rights check' },
  },
  async run(ctx, args, flags) {
    if (args.length) throw new UsageError('Portable export takes no positional arguments', `gm export ${usage}`);
    const profile = profileSchema.safeParse(flags.profile);
    if (!profile.success) throw new UsageError('Select a supported profile with --profile', `gm export ${usage}`);
    const value = (flag: string) => (typeof flags[flag] === 'string' ? flags[flag] : undefined);
    try {
      const result = await exportPortable(ctx, {
        profile: profile.data,
        out: value('out'),
        buildId: value('build-id'),
        save: value('save'),
        stageForPublish: flags['stage-for-publish'] === true,
      });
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
