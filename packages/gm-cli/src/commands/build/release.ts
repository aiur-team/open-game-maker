import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { askBuilds, studioHost, whoAsks } from '../../studio-host.js';

export const command: GmCommand = {
  name: 'build release',
  summary: 'give players a held build that passed its input check',
  usage: '<build-id>',
  example: 'build release build_01',
  flags: {},
  async run(ctx, args) {
    const [id] = args;
    if (!id || args.length > 1) throw new UsageError('gm build release takes one build id', 'gm build pending');
    const path = `${encodeURIComponent(id)}/release`;
    const answer = await askBuilds<{ publishResult: string; held?: boolean; errors: string[] }>(
      studioHost(ctx),
      path,
      whoAsks(),
    );
    const { held, errors } = answer;
    /* A private game's players get its newest build without a version. */
    const publishResult = answer.publishResult === 'skipped_private' ? 'published' : answer.publishResult;
    if (ctx.json) printJson(ctx, answer);
    else if (publishResult === 'published') ctx.out(`released ${id}`);
    else if (held)
      for (const line of [`${id} could not be released now and stays held; try again`, ...errors]) ctx.err(line);
    else if (publishResult === 'pending') ctx.out(`${id} is no longer held and waits for its release check`);
    else for (const line of [`${id} was not released: ${publishResult}`, ...errors]) ctx.err(line);
    return publishResult === 'published' ? EXIT.ok : publishResult === 'pending' ? EXIT.host : EXIT.failed;
  },
};
