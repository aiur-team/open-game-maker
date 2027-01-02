import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

import { parseReplay } from '@gm/host';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { overlayFolder } from '../../outbox.js';

export const command: GmCommand = {
  name: 'replay',
  summary: 'replay a recorded deterministic game session and check its state fingerprints',
  usage: '<file> [--dist <build directory>]',
  example: 'replay assets-local/reports/session.json --dist games/blobs/dist',
  flags: {
    dist: { type: 'string', help: 'built game directory (default dist beside the replay file, then in the overlay)' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1)
      throw new UsageError('one replay file is required', 'gm replay <file> [--dist <build directory>]');
    const file = resolve(ctx.cwd, args[0]!);
    if (!existsSync(file))
      throw new UsageError(`replay file not found: ${relative(ctx.cwd, file)}`, 'gm replay <file>');
    let replay;
    try {
      replay = parseReplay(JSON.parse(readFileSync(file, 'utf8')));
    } catch (error) {
      const cause = error instanceof Error ? error.message.split('\n')[0] : String(error);
      throw new UsageError(`invalid replay file: ${cause}`, 'gm replay <file>');
    }
    if (!replay.meta.replayable) throw new CommandError('replay is marked non-replayable');
    const beside = resolve(dirname(file), 'dist');
    const overlay = existsSync(resolve(beside, 'index.html')) ? null : overlayFolder(ctx.cwd);
    const standard = overlay ? resolve(overlay, 'dist') : beside;
    const dist = resolve(ctx.cwd, typeof flags.dist === 'string' ? flags.dist : standard);
    if (!existsSync(resolve(dist, 'index.html')))
      throw new UsageError(
        `no built game in ${relative(ctx.cwd, dist) || '.'}`,
        'gm replay <file> --dist <build directory>',
      );
    const verify = await import('@ogm/gm-verify');
    const result = await verify.replaySessionBuild(replay, { dist, software: ctx.config.verifySoftwareGl });
    if (ctx.json) printJson(ctx, { game: replay.meta.game, buildId: replay.meta.buildId, ...result });
    else if (result.mismatch)
      ctx.err(
        `state mismatch at tick ${result.mismatch.tick}: expected ${result.mismatch.expected}, got ${result.mismatch.actual}`,
      );
    else
      ctx.out(
        `replay matched ${result.matched} state keyframe${result.matched === 1 ? '' : 's'} for ${replay.meta.game}`,
      );
    return result.mismatch ? EXIT.failed : EXIT.ok;
  },
};
