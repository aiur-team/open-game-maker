import { UsageError, type GmCommand } from '../../command.js';
import { SETUP_FLAGS, setUpInstance } from '../../instance-setup.js';

export const command: GmCommand = {
  name: 'instance setup',
  summary: "make the instance's private repository on GitHub, or only here without an account",
  usage: '[--app <address>] [--name <name>] [--org <organization>] [--dir <dir>]',
  example: 'instance setup --app https://play.example.com',
  flags: SETUP_FLAGS,
  async run(ctx, args, flags) {
    if (args.length > 0) throw new UsageError('gm instance setup takes only flags', 'gm help instance setup');
    return setUpInstance(ctx, flags);
  },
};
