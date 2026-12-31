import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { assetFolders } from '../../asset-game-paths.js';
import { printJson } from '../../context.js';
import { readLock } from '../../lock.js';
import { handoffRefusals, inputSpec, pinInputs } from './lineage/inputs.js';

const USAGE = '<card-id>... --route <local|mock-broker|route>';

export const command: GmCommand = {
  name: 'sprite-forge handoff',
  summary: 'check pack cards before a generation tool sends them to a provider, and print them as receipt inputs',
  usage: USAGE,
  example: 'sprite-forge handoff t1:kenney-tiny-dungeon/tiles/tile_0084@1.0 --route mock-broker',
  flags: {
    route: { type: 'string', help: 'where the model runs: local, mock-broker, or the named remote route' },
  },
  async run(ctx, args, flags) {
    if (args.length === 0) throw new UsageError('name at least one card', `gm sprite-forge handoff ${USAGE}`);
    if (typeof flags.route !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(flags.route)) {
      throw new UsageError('--route must name the provider route', `gm sprite-forge handoff ${USAGE}`);
    }
    const specs = args.map((value) => inputSpec(value, 'reference'));
    if (specs.some((spec) => spec.id.startsWith('t3:'))) {
      throw new UsageError(
        'handoff checks library cards; a game file reaches a provider only through its sources',
        'gm assets why <id>',
      );
    }
    const refusals = await handoffRefusals(
      ctx,
      specs.map((spec) => spec.id),
      { route: flags.route, model: true },
    );
    /* Refuse before any byte leaves: the caller sends nothing when this exits non-zero. */
    if (refusals.length > 0) {
      for (const refusal of refusals) ctx.err(refusal);
      return EXIT.failed;
    }
    const { inputs } = await pinInputs(ctx, specs, await readLock(assetFolders(ctx.cwd).metadata));
    if (ctx.json) printJson(ctx, { inputs });
    else for (const input of inputs) ctx.out(JSON.stringify(input));
    return EXIT.ok;
  },
};
