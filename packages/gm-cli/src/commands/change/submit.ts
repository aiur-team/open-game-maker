import type { GmCommand } from '../../command.js';
import { submitChange } from '../../game-source/change.js';

export const command: GmCommand = {
  name: 'change submit',
  summary: 'hand in what you changed in a game that gm game open got; run again, it replaces that change',
  usage: '--title "<what changed>" [--description "<text>"] [--ticket <number>] [--change <number>]',
  example: 'change submit --title "Higher jump" --ticket 12',
  flags: {
    title: { type: 'string', help: 'what changed, in one line' },
    description: { type: 'string', help: 'why, and how you tested it' },
    ticket: { type: 'number', help: 'the ticket of the game it belongs to; without one it gets its own' },
    change: { type: 'number', help: 'an open change from another folder that this one replaces' },
  },
  run: submitChange,
};
