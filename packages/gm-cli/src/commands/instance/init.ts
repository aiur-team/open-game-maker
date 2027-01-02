import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { isEmptyDirectory } from '../../filesystem.js';
import { writeInstance } from '../../instance-template.js';

export const command: GmCommand = {
  name: 'instance init',
  summary: 'initialize an instance repository with games and shared packages',
  usage: '<dir>',
  example: 'instance init my-games',
  flags: {},
  async run(ctx, args) {
    if (args.length !== 1) throw new UsageError('gm instance init needs a directory', 'gm help instance init');
    const destination = resolve(ctx.cwd, args[0]!);
    if (existsSync(destination) && !isEmptyDirectory(destination)) {
      throw new UsageError(`destination is not empty: ${destination}`, 'choose an empty directory');
    }

    writeInstance(destination);

    ctx.out(`initialized ${destination}. Next: cd ${destination} && pnpm install`);
    ctx.emit('instance.init', { path: destination });
    return EXIT.ok;
  },
};
