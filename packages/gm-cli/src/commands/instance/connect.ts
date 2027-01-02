import { UsageError, type GmCommand } from '../../command.js';
import { SETUP_FLAGS, setUpInstance } from '../../instance-setup.js';

export const command: GmCommand = {
  name: 'instance connect',
  summary: "upload the instance's repository that setup made without a GitHub account",
  usage: '[--app <address>] [--name <name>] [--org <organization>] [--dir <dir>]',
  example: 'instance connect --org my-studio',
  flags: SETUP_FLAGS,
  async run(ctx, args, flags) {
    if (args.length > 0) throw new UsageError('gm instance connect takes only flags', 'gm help instance connect');
    return setUpInstance(ctx, flags, true);
  },
};
