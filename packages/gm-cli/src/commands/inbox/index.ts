import type { Notification } from '@ogm/contracts';

import { userRequest } from '../../account/client.js';
import { plain } from '../../account/sign-in.js';
import { good } from '../../account/tickets.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';

export const command: GmCommand = {
  name: 'inbox',
  summary: "your user's unread notifications of the app; they stay unread for the person",
  usage: '[--all] [--read <id>]',
  flags: {
    all: { type: 'boolean', default: false, help: 'also those that are read' },
    read: { type: 'string', help: 'mark this one as read, for the person too' },
  },
  async run(ctx, args, flags) {
    if (args.length) throw new UsageError('gm inbox takes no argument', 'gm help inbox');
    if (typeof flags.read === 'string') {
      good(await userRequest(ctx, `/notifications/${encodeURIComponent(flags.read)}/read`, { method: 'POST' }));
      ctx.out(ctx.json ? JSON.stringify({ id: flags.read, read: true }) : 'marked as read');
      return EXIT.ok;
    }
    const limit = Math.min(100, Math.max(1, ctx.limit));
    const query = `/notifications?limit=${limit}${flags.all ? '' : '&unread=1'}`;
    const notices = good<Notification[]>(await userRequest(ctx, query));
    for (const notice of notices)
      ctx.out(
        ctx.json
          ? JSON.stringify(notice)
          : `${notice.id}  ${notice.createdAt.slice(0, 16)}  ${plain(notice.title)}: ${plain(notice.body)}`,
      );
    if (!notices.length && !ctx.json) ctx.out('nothing new');
    return EXIT.ok;
  },
};
