import { userRequest } from '../../account/client.js';
import { GAME_FLAG, good, ticketOf } from '../../account/tickets.js';
import { EXIT, type GmCommand } from '../../command.js';

export const command: GmCommand = {
  name: 'work finish',
  summary: 'close a ticket you claimed as done; it publishes nothing',
  usage: '<ticket> [--game <game>]',
  flags: GAME_FLAG,
  async run(ctx, args, flags) {
    const { number, path } = await ticketOf(ctx, 'work finish', args, flags.game);
    const finished = good(await userRequest(ctx, `${path}/finish`, { method: 'POST' }));
    ctx.out(ctx.json ? JSON.stringify(finished) : `#${number} is done`);
    return EXIT.ok;
  },
};
