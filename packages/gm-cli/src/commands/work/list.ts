import { gameId, openWork } from '../../account/tickets.js';
import { plain } from '../../account/sign-in.js';
import { EXIT, type GmCommand } from '../../command.js';

export const command: GmCommand = {
  name: 'work list',
  summary: 'the open tickets of your games in the app, with their state',
  usage: '[--game <game>]',
  flags: { game: { type: 'string', help: 'only this game, by its short name' } },
  async run(ctx, _args, flags) {
    const only = typeof flags.game === 'string' ? await gameId(ctx, flags.game) : undefined;
    const { work, stale } = await openWork(ctx);
    const rows = work.filter((row) => row.ticket === row.number && (only === undefined || row.gameId === only));
    for (const row of rows.slice(0, ctx.limit))
      ctx.out(
        ctx.json
          ? JSON.stringify(row)
          : `#${row.number}  ${plain(row.state)} ${row.percent}%  ${plain(row.gameTitle)}: ${plain(row.title)}`,
      );
    if (rows.length > ctx.limit) ctx.err(`+${rows.length - ctx.limit} more  (--limit ${rows.length})`);
    if (stale) ctx.err('the app could not read everything; the list may be incomplete');
    return EXIT.ok;
  },
};
