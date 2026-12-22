import { profileSchema } from '@ogm/contracts';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { findControlsGame } from '../../controls-manifest.js';
import { overlayFolder } from '../../outbox.js';
import { checkPortable } from '../../portable-check.js';

const HELP = 'gm help check portable';

export const command: GmCommand = {
  name: 'check portable',
  summary: 'check whether game source can claim a portable profile',
  usage: '[--profile <profile>] [--json]',
  example: 'check portable --profile mini --json',
  flags: {
    profile: { type: 'string', help: `check one profile (${profileSchema.options.join(', ')})` },
  },
  async run(ctx, args, flags) {
    if (args.length > 0) throw new UsageError(`unexpected argument ${args[0]}`, HELP);
    const profile = profileSchema.optional().safeParse(flags.profile);
    if (!profile.success) throw new UsageError(profile.error.issues[0]?.message ?? 'invalid portable profile', HELP);
    const result = checkPortable(overlayFolder(ctx.cwd) ?? findControlsGame(ctx.cwd) ?? ctx.cwd, profile.data);
    if (ctx.json) ctx.out(JSON.stringify(result));
    else {
      for (const { code, file, line, message, profile: scope, severity } of result.findings) {
        const location = line === undefined ? file : `${file}:${line}`;
        ctx.err(`${location}: ${severity} ${code}${scope ? ` [${scope}]` : ''}: ${message}`);
      }
      if (result.ok) ctx.out(`portable checks passed for ${result.profiles.join(', ')}`);
    }
    return result.ok ? EXIT.ok : EXIT.failed;
  },
};
