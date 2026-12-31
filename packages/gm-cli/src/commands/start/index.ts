import type { GmCommand } from '../../command.js';
import { startGame } from '../../start-game.js';

export const command: GmCommand = {
  name: 'start',
  summary: 'make or open a game on this machine: checks Node, installs the skills, says what to do next',
  usage: '[<folder>] [--engine 3d|2d|multiplayer]',
  example: 'start my-game --engine 2d',
  flags: {
    engine: {
      type: 'string',
      help: 'for a new game: 3d (three.js, the default), 2d (Phaser) or multiplayer (Phaser with rooms)',
    },
  },
  run: (ctx, args, flags) => startGame(ctx, args, flags),
};
