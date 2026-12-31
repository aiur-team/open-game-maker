import { setTimeout as pause } from 'node:timers/promises';

import { userRequest } from '../../account/client.js';
import { plain } from '../../account/sign-in.js';
import { GAME_FLAG, good, lines, ticketOf } from '../../account/tickets.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';

type State = {
  status: 'open' | 'answered' | 'dismissed' | 'withdrawn';
  answer?: { option: string; label: string; text: string };
};
const PAUSE_MS = 10_000;

export const command: GmCommand = {
  name: 'review answer',
  summary: "the owner's answer to what gm review ask asked; exits 3 while there is none, 4 when there will be none",
  usage: '<ticket> <id> [--game <game>] [--wait <seconds>]',
  flags: { ...GAME_FLAG, wait: { type: 'number', default: 0, help: 'wait this long for it' } },
  async run(ctx, args, flags) {
    const [ticket, id] = args;
    if (args.length !== 2 || !/^\w+$/u.test(id!))
      throw new UsageError('it takes the ticket and the id that gm review ask printed', 'gm help review answer');
    const { path } = await ticketOf(ctx, 'review answer', [ticket!], flags.game);
    const until = Date.now() + (flags.wait as number) * 1000;
    let state: State;
    for (;;) {
      state = good<State>(await userRequest(ctx, `${path}/reviews/${id}`));
      const left = until - Date.now();
      if (state.status !== 'open' || left <= 0) break;
      await pause(Math.min(PAUSE_MS, left));
    }
    const { status, answer } = state;
    if (ctx.json) ctx.out(JSON.stringify(state));
    else if (answer) {
      ctx.out(`the owner chose ${answer.option}, ${plain(answer.label)}`);
      lines(answer.text).forEach((line) => ctx.out(line));
    } else ctx.out(status === 'open' ? 'no answer yet' : `${status}: there will be no answer`);
    return answer ? EXIT.ok : status === 'open' ? EXIT.timeout : EXIT.moot;
  },
};
