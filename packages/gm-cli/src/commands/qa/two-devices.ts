import { shellCheckCommand } from '../../shell-check.js';

export const command = shellCheckCommand(
  'two-devices',
  'play with one account on a second device while the first is open; fail when its saves fail',
);
