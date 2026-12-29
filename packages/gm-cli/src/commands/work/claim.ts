import { userRequest } from '../../account/client.js';
import { GAME_FLAG, good, sameGame, ticketOf } from '../../account/tickets.js';
import { EXIT, type GmCommand } from '../../command.js';

export const command: GmCommand = {
  name: 'work claim',
  summary: 'take a ticket, so that nobody else works on it; every agent on this computer shares the claim',
  usage: '<ticket> [--game <game>]',
  flags: GAME_FLAG,
  async run(ctx, args, flags) {
    const { number, path } = await ticketOf(ctx, 'work claim', args, flags.game);
    const claimed = good(await userRequest(ctx, `${path}/claim`, { method: 'POST' }));
    ctx.out(
      ctx.json ? JSON.stringify(claimed) : `#${number} is yours; next: gm work start ${number}${sameGame(flags.game)}`,
    );
    return EXIT.ok;
  },
};
