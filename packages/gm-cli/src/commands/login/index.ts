import { login } from '../../account/sign-in.js';
import type { GmCommand } from '../../command.js';

export const command: GmCommand = {
  name: 'login',
  summary: 'sign this computer in to an Open Game Maker app, once for every agent on it',
  usage: '[--app <address>] [--wait] [--for-cloud]',
  example: 'login --app https://app.example',
  flags: {
    app: { type: 'string', help: 'the address of the app, needed the first time' },
    wait: { type: 'boolean', help: 'wait until the person approved the link that gm login showed, and finish' },
    'for-cloud': { type: 'boolean', help: 'make a token to store as a secret in a cloud service, shown once' },
  },
  run: (ctx, _args, flags) => login(ctx, flags),
};
