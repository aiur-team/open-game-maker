import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { askBuilds, studioHost, whoAsks } from '../../studio-host.js';

export const command: GmCommand = {
  name: 'build hold',
  summary: 'keep a build that waits for its input check or its release from becoming a version',
  usage: '<build-id>',
  example: 'build hold build_01',
  flags: {},
  async run(ctx, args) {
    const [id] = args;
    if (!id || args.length > 1) throw new UsageError('gm build hold takes one build id', 'gm build pending');
    const answer = await askBuilds<{ buildId: string }>(studioHost(ctx), `${encodeURIComponent(id)}/hold`, whoAsks());
    if (ctx.json) printJson(ctx, answer);
    else ctx.out(`held ${id}; release it with gm build release ${id}`);
    return EXIT.ok;
  },
};
