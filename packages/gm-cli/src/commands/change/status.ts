import type { GmCommand } from '../../command.js';
import { changeStatus } from '../../game-source/change.js';

export const command: GmCommand = {
  name: 'change status',
  summary: 'where a change stands; exits 1 when it needs you, 3 while checks run, 4 when it was closed',
  usage: '[<change>] [--game <game>]',
  flags: { game: { type: 'string', help: 'the game, by its short name; needed outside its folder' } },
  run: changeStatus,
};
