import { rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { playerVersionSchema } from '@ogm/contracts/handheld';

import { UsageError, type GmCommand } from '../../command.js';
import { firmwareFlag, readFirmware, reportLayout, stageHandheld } from '../../handheld/cli.js';
import { finishLayout, installPlayer } from '../../handheld/layout.js';
import { stagePlayerPackage } from '../../handheld/player.js';
import { validateLayout } from '../../handheld/validate.js';

const USAGE = 'gm export handheld validate-player --fw <firmware> <player.zip|pkg-dir> [--out <pkg-dir>]';

export const command: GmCommand = {
  name: 'export handheld validate-player',
  summary: 'Validate a Player package and optionally extract it',
  usage: '--fw <firmware> <player.zip|pkg-dir> [--out <pkg-dir>] [--version <version>]',
  flags: {
    fw: firmwareFlag,
    out: { type: 'string', help: 'publish the verified extracted Player package to this directory' },
    version: { type: 'string', help: 'require the package to match this release version' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1) throw new UsageError('Provide exactly one Player package directory or ZIP', USAGE);
    const fw = readFirmware(flags.fw, USAGE);
    const expected = flags.version === undefined ? undefined : playerVersionSchema.safeParse(flags.version);
    if (expected && !expected.success) throw new UsageError('Invalid Player version', USAGE);
    const source = resolve(ctx.cwd, args[0]!);
    const output = typeof flags.out === 'string' ? resolve(ctx.cwd, flags.out) : undefined;
    let scratch: string | undefined;
    try {
      scratch = await stageHandheld(output);
      const pkg = join(scratch, 'pkg');
      const sd = join(scratch, 'sd');
      const files = await stagePlayerPackage(source, pkg);
      const playerVersion = await installPlayer(fw, pkg, sd);
      if (expected && playerVersion !== expected.data) {
        return reportLayout(ctx, files, [{ code: 'version', path: 'runtime/', detail: `expected ${expected.data}` }]);
      }
      await finishLayout(sd, fw);
      const problems = await validateLayout(sd, fw);
      if (output && !problems.length) await rename(pkg, output);
      return reportLayout(ctx, files, problems, { playerVersion });
    } catch (error) {
      return reportLayout(ctx, [], [{ code: 'player', path: '.', detail: (error as Error).message }]);
    } finally {
      if (scratch) await rm(scratch, { recursive: true, force: true });
    }
  },
};
