import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { askBuilds, studioHost } from '../../studio-host.js';

type Pending = {
  game: string | null;
  gameId: string;
  buildId: string;
  createdAt: string;
  inputCheck: string;
  reason?: string;
  held: { by: string; at: string } | null;
};

export const command: GmCommand = {
  name: 'build pending',
  summary: 'list every build of every game that waits for its input check or its release',
  usage: '',
  example: 'build pending',
  flags: {},
  async run(ctx, args) {
    if (args.length) throw new UsageError(`unexpected argument ${args[0]}`, 'gm help build pending');
    const { builds } = await askBuilds<{ builds: Pending[] }>(studioHost(ctx), 'pending');
    if (ctx.json) printJson(ctx, { builds });
    else if (!builds.length) ctx.out('no build waits');
    else
      for (const { game, gameId, buildId, createdAt, inputCheck, reason, held } of builds) {
        const state = `input check: ${inputCheck}${reason ? ` (${reason})` : ''}`;
        const hold = held ? `, held by ${held.by} since ${held.at}` : '';
        ctx.out(`${game ?? gameId} ${buildId} of ${createdAt}: ${state}${hold}`);
      }
    return EXIT.ok;
  },
};
