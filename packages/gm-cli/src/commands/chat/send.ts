import { randomUUID } from 'node:crypto';

import { userRequest } from '../../account/client.js';
import { gameId, good, lines, ticketOf } from '../../account/tickets.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';

/** The agent of a game thinks for up to a minute, after the message before it. */
const REPLY_MS = 150_000;

export const command: GmCommand = {
  name: 'chat send',
  summary: "write in your user's chat with the agent of a game and print the reply, or to a ticket",
  usage: '<game> "<text>" [--ticket <number>]',
  example: 'chat send star-garden "What is left to do?"',
  flags: { ticket: { type: 'number', help: 'write to whoever works on this ticket; no reply is printed' } },
  async run(ctx, args, flags) {
    const [game, text] = args;
    if (args.length !== 2 || !text?.trim())
      throw new UsageError('gm chat send takes a game and one text in quotes', 'gm help chat send');
    const id = randomUUID();
    if (flags.ticket !== undefined) {
      const { number, path } = await ticketOf(ctx, 'chat send', [String(flags.ticket)], game);
      const sent = good(await userRequest(ctx, `${path}/conversation`, { body: { id, text } }));
      ctx.out(ctx.json ? JSON.stringify(sent) : `sent to #${number}`);
      return EXIT.ok;
    }
    const path = `/games/${encodeURIComponent(await gameId(ctx, game!))}/conversation/messages?branch=main`;
    const call = { body: { requestId: id, message: text }, timeoutMs: REPLY_MS };
    const turn = good<{ reply: string | null }>(await userRequest(ctx, path, call));
    if (ctx.json) ctx.out(JSON.stringify(turn));
    else lines(turn.reply ?? '(no reply yet: gm chat read shows it)').forEach((line) => ctx.out(line));
    return EXIT.ok;
  },
};
