import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { forkImport } from '../../external-import/import.js';

export const command: GmCommand = {
  name: 'games import',
  summary: 'fork an external game at a reviewed upstream pin',
  usage: '--recipe <file> --owner <github-owner> --checkout <new-path> [--name <fork-name>]',
  flags: {
    recipe: { type: 'string', help: 'operator-reviewed local JSON import recipe' },
    owner: { type: 'string', help: 'GitHub account or organization that will own the fork' },
    name: { type: 'string', help: 'fork repository name (default the upstream name)' },
    checkout: { type: 'string', help: 'new standalone checkout outside any existing repository' },
  },
  async run(ctx, args, flags) {
    if (
      args.length ||
      typeof flags.recipe !== 'string' ||
      typeof flags.owner !== 'string' ||
      typeof flags.checkout !== 'string'
    )
      throw new UsageError('recipe, owner and checkout are required', 'gm help games import');
    let input: unknown;
    try {
      input = JSON.parse(readFileSync(resolve(ctx.cwd, flags.recipe), 'utf8'));
    } catch {
      throw new CommandError('cannot read the import recipe as JSON');
    }
    const result = await forkImport(input, flags.owner, resolve(ctx.cwd, flags.checkout), {
      env: ctx.env,
      name: typeof flags.name === 'string' ? flags.name : undefined,
    });
    if (ctx.json) printJson(ctx, result);
    else
      ctx.out(`forked ${result.fork.repository} at ${result.upstream.revision}; build it with gm games import-build`);
    return EXIT.ok;
  },
};
