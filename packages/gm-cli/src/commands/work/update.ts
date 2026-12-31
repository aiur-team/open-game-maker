import { userRequest } from '../../account/client.js';
import { GAME_FLAG, good, ticketOf } from '../../account/tickets.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';

export const command: GmCommand = {
  name: 'work update',
  summary: 'say how far a ticket you claimed is; the app shows it to the creator',
  usage: '<ticket> --percent <n> --reason "<what works now>" [--game <game>]',
  example: 'work update 12 --percent 40 --reason "The jump works"',
  flags: {
    ...GAME_FLAG,
    percent: { type: 'number', help: 'your honest estimate, 0 to 100' },
    reason: { type: 'string', help: 'one short sentence, at most 200 characters' },
  },
  async run(ctx, args, flags) {
    const { percent, reason } = flags as { percent?: number; reason?: string };
    if (percent === undefined || percent > 100 || !reason?.trim() || reason.trim().length > 200)
      throw new UsageError('--percent takes 0 to 100 and --reason one short sentence', 'gm help work update');
    const { number, path } = await ticketOf(ctx, 'work update', args, flags.game);
    const saved = good(await userRequest(ctx, `${path}/progress`, { body: { percent, reason: reason.trim() } }));
    ctx.out(ctx.json ? JSON.stringify(saved) : `#${number} is at ${percent}%`);
    return EXIT.ok;
  },
};
