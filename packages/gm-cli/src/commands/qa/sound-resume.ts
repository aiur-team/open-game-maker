import { shellCheckCommand } from '../../shell-check.js';

export const command = shellCheckCommand(
  'sound-resume',
  'stop the app sound during play, tap the game, and fail when it stays silent for 2 s',
);
