import { userRequest } from '../../account/client.js';
import { GAME_FLAG, good, ticketOf } from '../../account/tickets.js';
import { EXIT, type GmCommand } from '../../command.js';
import { printPreload } from '../../skills/preload.js';

export const command: GmCommand = {
  name: 'work start',
  summary: "print the skills of a ticket's roles, for the agent or subagent that does it",
  usage: '<ticket> [--game <game>] [--max-bytes <n>]',
  example: 'work start 12 --game star-garden',
  flags: {
    ...GAME_FLAG,
    'max-bytes': { type: 'number', help: 'name the skills that do not fit instead of printing them' },
  },
  async run(ctx, args, flags) {
    const { number, path } = await ticketOf(ctx, 'work start', args, flags.game);
    const { labels, title } = good<{ labels: string[]; title: string }>(await userRequest(ctx, `${path}/labels`));
    printPreload(ctx, { labels, ticket: number, title, maxBytes: flags['max-bytes'] as number | undefined });
    return EXIT.ok;
  },
};
