import { loginWithKey } from '../../account/access-key.js';
import { login } from '../../account/sign-in.js';
import { UsageError, type GmCommand } from '../../command.js';

export const command: GmCommand = {
  name: 'login',
  summary: 'sign this computer in to an Open Game Maker app, once for every agent on it',
  usage: '[--app <address>] [--wait] [--for-cloud] [--key]',
  example: 'login --app https://app.example',
  flags: {
    app: { type: 'string', help: 'the address of the app, needed the first time' },
    wait: { type: 'boolean', help: 'wait until the person approved the link that gm login showed, and finish' },
    'for-cloud': { type: 'boolean', help: 'make a token to store as a secret in a cloud service, shown once' },
    key: { type: 'boolean', help: 'store an access key made in the app; reads it from standard input, or asks for it' },
  },
  async run(ctx, args, flags) {
    /* Never repeated: it may be a key. */
    if (args.length > 0)
      throw new UsageError(
        'gm login takes no argument, and a key given as one can be read by others on this computer',
        'gm login --key, which reads it from standard input or asks for it',
      );
    return flags.key === true ? loginWithKey(ctx, flags) : login(ctx, flags);
  },
};
