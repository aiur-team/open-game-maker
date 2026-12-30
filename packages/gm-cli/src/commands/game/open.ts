import type { GmCommand } from '../../command.js';
import { openGame } from '../../game-source/open.js';

export const command: GmCommand = {
  name: 'game open',
  summary: 'get the source of a game you may edit; in a folder that has it, put your work on main as it is now',
  usage: '[<game>] [--dir <folder>]',
  example: 'game open star-garden',
  flags: { dir: { type: 'string', help: 'where to put it, instead of a folder with the name of the game' } },
  run: (ctx, args, flags) => openGame(ctx, args, flags),
};
