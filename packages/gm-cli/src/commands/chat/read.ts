import { userRequest } from '../../account/client.js';
import { gameId, good, lines } from '../../account/tickets.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';

type Turn = { message: string; sentAt: string; reply: string | null };

export const command: GmCommand = {
  name: 'chat read',
  summary: "your user's chat with the agent of a game, newest last (a ticket's messages: gm work read)",
  usage: '<game> [--limit <messages>]',
  example: 'chat read star-garden',
  flags: {},
  async run(ctx, args) {
    if (args.length !== 1) throw new UsageError('gm chat read takes the short name of a game', 'gm whoami');
    const id = encodeURIComponent(await gameId(ctx, args[0]!));
    const answer = await userRequest(ctx, `/games/${id}/conversation/messages?branch=main`);
    const { messages } = good<{ messages: Turn[] }>(answer);
    const shown = messages.slice(-Math.max(1, ctx.limit));
    if (shown.length < messages.length)
      ctx.err(`+${messages.length - shown.length} older  (--limit ${messages.length})`);
    for (const turn of shown) {
      if (ctx.json) {
        ctx.out(JSON.stringify(turn));
        continue;
      }
      ctx.out(`${turn.sentAt.slice(0, 16)}`);
      lines(turn.message).forEach((line) => ctx.out(`  you: ${line}`));
      if (turn.reply) lines(turn.reply).forEach((line) => ctx.out(`  agent: ${line}`));
    }
    return EXIT.ok;
  },
};
