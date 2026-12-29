import { logout } from '../../account/sign-in.js';
import type { GmCommand } from '../../command.js';

export const command: GmCommand = {
  name: 'logout',
  summary: 'end the sign-in of this computer, for every agent on it',
  flags: {},
  run: (ctx) => logout(ctx),
};
