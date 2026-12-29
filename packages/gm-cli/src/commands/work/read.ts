import { userRequest } from '../../account/client.js';
import { plain } from '../../account/sign-in.js';
import { GAME_FLAG, good, lines, ticketOf } from '../../account/tickets.js';
import { EXIT, type GmCommand } from '../../command.js';

type Detail = {
  title: string;
  status: string;
  summary: string | null;
  issueUrl: string | null;
  plan?: { included: string[]; excluded: string[]; acceptance: string[] };
};
type Message = { text: string; at?: string; actor?: string };

export const command: GmCommand = {
  name: 'work read',
  summary: 'one ticket of the app: what it asks for, where it stands and its messages',
  usage: '<ticket> [--game <game>] [--limit <messages>]',
  example: 'work read 12 --game star-garden',
  flags: GAME_FLAG,
  async run(ctx, args, flags) {
    const { number, path } = await ticketOf(ctx, 'work read', args, flags.game);
    const [detail, chat] = await Promise.all([
      userRequest(ctx, `${path}/detail`).then((answer) => good<Detail>(answer)),
      userRequest(ctx, `${path}/conversation?limit=${Math.min(200, Math.max(1, ctx.limit))}`).then((answer) =>
        good<{ messages: Message[]; older?: string }>(answer),
      ),
    ]);
    if (ctx.json) {
      ctx.out(JSON.stringify({ ...detail, ...chat }));
      return EXIT.ok;
    }
    ctx.out(`#${number} ${plain(detail.title)}  (${plain(detail.status)})`);
    if (detail.issueUrl) ctx.out(plain(detail.issueUrl));
    if (detail.summary) lines(detail.summary).forEach((line) => ctx.out(line));
    const { included = [], excluded = [], acceptance = [] } = detail.plan ?? {};
    for (const [name, items] of Object.entries({ included, 'left out': excluded, 'done when': acceptance }))
      for (const item of items) ctx.out(`${name}: ${plain(item)}`);
    if (chat.older) ctx.out('(older messages: --limit 200)');
    for (const { text, at, actor } of chat.messages) {
      /* The app says who wrote only where it is the creator. */
      ctx.out(`${at?.slice(0, 16) ?? '-'}${actor === 'creator' ? ' the creator:' : ''}`);
      lines(text).forEach((line) => ctx.out(`  ${line}`));
    }
    return EXIT.ok;
  },
};
