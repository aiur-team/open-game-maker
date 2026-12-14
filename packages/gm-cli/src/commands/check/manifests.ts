import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { checkPublishManifests } from '../../publish-assets.js';

export const command: GmCommand = {
  name: 'check manifests',
  summary: 'verify, offline, that every asset manifest gm publish stages parses with its schema',
  usage: '[--json]',
  example: 'check manifests',
  flags: {},
  async run(ctx, args) {
    if (args.length > 0) throw new UsageError(`unexpected argument ${args[0]}`, 'gm help check manifests');
    const error = await checkPublishManifests(ctx.cwd);
    if (ctx.json) ctx.out(JSON.stringify({ ok: error === null, errors: error ? [error] : [] }));
    else if (error) ctx.err(error);
    return error === null ? EXIT.ok : EXIT.failed;
  },
};
